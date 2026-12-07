import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { canvasKind } from "../formats/canvasPath";
import { thumbnailGarbage, thumbnailKey, thumbnailStale, tokenSignature, type ThumbnailMeta, type TokenFile } from "./thumbnailCache";
import { sourcePrefix, type ProjectSource } from "./source";
import { initialThumbnailQueue, thumbnailQueue, type ThumbnailQueueEvent } from "./thumbnailQueue";
import type { AttachmentOwner } from "./attachmentHandlers";
import type { Capturer } from "./thumbnailWindow";
import type { CanvasRow, FolderEntry } from "./view";

// `pending` is answered later with `thumbnails:changed`; `unavailable`: no `doan:width`, not listed, or a failed capture
// until the canvas changes.
export type ThumbnailReply = { kind: "ready"; png: Uint8Array } | { kind: "pending" } | { kind: "unavailable" };
export interface ThumbnailTarget { root: string; path: string }

export interface ThumbnailDeps {
  // `<userData>/thumbnails`; created on the first write.
  dir: string;
  appVersion: string;
  entries(): FolderEntry[];
  // Serving scope of a listed root (Shell.scope).
  scope(root: string): readonly string[];
  capturer: Capturer;
  changed(target: ThumbnailTarget): void;
  // Tests only: a smaller served walk limit.
  walkLimit?: number;
}

export interface Thumbnails {
  // `viewer` is the window asking; a canvas counts as visible while any window shows it.
  get(root: string, path: string, visible: boolean, viewer: AttachmentOwner): Promise<ThumbnailReply>;
  visible(root: string, path: string, visible: boolean, viewer: AttachmentOwner): void;
  // A closed window reports nothing more, so what it showed stops counting as visible.
  viewerClosed(viewer: AttachmentOwner): void;
  // Every folder update: forgets canvases that left the list, re-checks a folder whose served files changed or only the
  // rows whose revision moved, and cleans the cache once per start (`trim`, then `sweep`).
  entriesChanged(entries: readonly FolderEntry[]): void;
  // Removed projects lose their cache files; `before` is the list before removal.
  removed(roots: readonly string[], before: readonly FolderEntry[]): Promise<void>;
  pause(): void;
  resume(): void;
  dispose(): void;
}

const isTemp = (name: string) => name.endsWith(".tmp");

// Entries visited for one folder's served signature (50,000 take about 0.6 s). A folder serving more counts as changed
// at every launch and served revision: a signature of part of it would miss an edit made while Doan was closed.
const SERVED_WALK_LIMIT = 50_000;

// Canvases are tracked by their own mtime and size; every other served file
// can restyle all of them.
const isCanvas = (path: string) => canvasKind(path) !== null;

// Every non-canvas file the folder serves, its linked sources' under their served prefix, or null past `limit`
// entries in all. Symlinked directories are not entered, so a link cycle cannot run the walk forever.
async function servedFiles(root: string, scope: readonly string[], sources: readonly ProjectSource[], limit: number): Promise<TokenFile[] | null> {
  const files = new Map<string, TokenFile>();
  let visited = 0;
  const visit = async (base: string, prefix: string, path: string, enter: boolean): Promise<boolean> => {
    if (++visited > limit) return false;
    let info;
    try {
      info = await stat(join(base, path));
    } catch {
      return true;
    }
    const key = prefix + path;
    if (info.isFile()) {
      if (isCanvas(key) || files.has(key)) return true;
      files.set(key, { path: key, mtimeMs: info.mtimeMs, size: info.size });
      return true;
    }
    if (!info.isDirectory() || !enter) return true;
    let names;
    try {
      names = await readdir(join(base, path), { withFileTypes: true });
    } catch {
      return true;
    }
    for (const name of names) {
      if (!await visit(base, prefix, `${path}/${name.name}`, name.isDirectory())) return false;
    }
    return true;
  };
  for (const entry of scope) if (!await visit(root, "", entry, true)) return null;
  for (const source of sources) {
    const prefix = sourcePrefix(source);
    // Linking, unlinking or moving a source changes what its URLs serve before any of its files change. The newline
    // keeps this key apart from every served file's.
    const link = `${prefix}\n${source.state}\n${source.path ?? ""}`;
    files.set(link, { path: link, mtimeMs: 0, size: 0 });
    if (source.state !== "mapped" || source.path === undefined) continue;
    for (const entry of source.scope) if (!await visit(source.path, prefix, entry, true)) return null;
  }
  return [...files.values()];
}

function parseMeta(text: string): ThumbnailMeta | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const mtimeMs: unknown = Reflect.get(value, "mtimeMs");
  const size: unknown = Reflect.get(value, "size");
  const appVersion: unknown = Reflect.get(value, "appVersion");
  const tokens: unknown = Reflect.get(value, "tokens");
  if (typeof mtimeMs !== "number" || typeof size !== "number" || typeof appVersion !== "string" || typeof tokens !== "string") return null;
  return { mtimeMs, size, appVersion, tokens };
}

function listedRow(entries: readonly FolderEntry[], target: ThumbnailTarget): CanvasRow | undefined {
  const entry = entries.find((candidate) => candidate.path === target.root);
  return entry?.kind === "list" ? entry.canvases.find((row) => row.path === target.path) : undefined;
}

export function createThumbnails(deps: ThumbnailDeps): Thumbnails {
  let queue = initialThumbnailQueue;
  // Keys asked for this session, so a change can be told to the renderer.
  const known = new Map<string, ThumbnailTarget>();
  // What the cache file, or the attempt now running or last failed, describes.
  const basis = new Map<string, ThumbnailMeta>();
  // The windows showing each key. A visibility update can arrive while get is awaiting the cache.
  const visibility = new Map<string, Set<AttachmentOwner>>();
  const see = (key: string, viewer: AttachmentOwner, visible: boolean): boolean => {
    const viewers = visibility.get(key) ?? new Set<AttachmentOwner>();
    if (visible) viewers.add(viewer); else viewers.delete(viewer);
    if (viewers.size > 0) visibility.set(key, viewers); else visibility.delete(key);
    return viewers.size > 0;
  };
  // Keys of roots gone from the list, until removed takes them: the shell sends the list before main calls removed, and a
  // missing root's `before` entry lists no canvases.
  const departed = new Map<string, Set<string>>();
  // Per root, the servedRev and row revisions of the last update.
  const revs = new Map<string, { served: number; rows: Map<string, number | undefined> }>();
  // One served signature per folder and served revision.
  const signatures = new Map<string, { rev: number; value: Promise<string> }>();
  // Cache writes and removals of one key run one after another, so a removal
  // cannot finish while a write it overtook still makes files.
  const locks = new Map<string, Promise<void>>();
  let running = false;
  let trimmed = false;
  let swept = false;
  let disposed = false;
  // Startup collection may overlap a cache write from an already-loaded root.
  const activeTemps = new Set<string>();

  const writeAtomic = async (path: string, bytes: Uint8Array | string): Promise<void> => {
    const temp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
    activeTemps.add(temp);
    try {
      await writeFile(temp, bytes, { flag: "wx" });
      await rename(temp, path);
    } catch (error) {
      await unlink(temp).catch(() => {});
      throw error;
    } finally {
      activeTemps.delete(temp);
    }
  };

  const serial = (key: string, task: () => Promise<void>): Promise<void> => {
    const next = (locks.get(key) ?? Promise.resolve()).then(task);
    const settled = next.catch(() => {});
    locks.set(key, settled);
    void settled.then(() => { if (locks.get(key) === settled) locks.delete(key); });
    return next;
  };

  const dispatch = (event: ThumbnailQueueEvent) => {
    queue = thumbnailQueue(queue, event);
    if (queue.active !== null && !running && !disposed) void run(queue.active);
  };

  // Token CSS and other served files restyle the folder's canvases while the canvas files stay put; the watcher bumps
  // `servedRev` for each served change, so the walk runs once per revision.
  const tokens = (root: string): Promise<string> => {
    const entry = deps.entries().find((candidate) => candidate.path === root);
    const listed = entry?.kind === "list" ? entry : undefined;
    const rev = listed?.servedRev;
    const cached = signatures.get(root);
    if (rev !== undefined && cached?.rev === rev) return cached.value;
    const value = servedFiles(root, deps.scope(root), listed?.sources ?? [], deps.walkLimit ?? SERVED_WALK_LIMIT).then((files) => (files === null ? randomBytes(32).toString("hex") : tokenSignature(files)));
    if (rev !== undefined) signatures.set(root, { rev, value });
    return value;
  };

  const current = async (target: ThumbnailTarget): Promise<ThumbnailMeta | null> => {
    try {
      const info = await stat(join(target.root, target.path));
      return { mtimeMs: info.mtimeMs, size: info.size, appVersion: deps.appVersion, tokens: await tokens(target.root) };
    } catch {
      return null;
    }
  };

  const files = (key: string) => ({ png: join(deps.dir, `${key}.png`), json: join(deps.dir, `${key}.json`) });

  const readCache = async (key: string): Promise<{ meta: ThumbnailMeta; png: Uint8Array } | null> => {
    try {
      const meta = parseMeta(await readFile(files(key).json, "utf8"));
      return meta === null ? null : { meta, png: await readFile(files(key).png) };
    } catch {
      return null;
    }
  };

  // PNG first: a meta without its image is never read as fresh.
  const writeCache = async (key: string, png: Buffer, meta: ThumbnailMeta) => {
    await mkdir(deps.dir, { recursive: true });
    await writeAtomic(files(key).png, png);
    await writeAtomic(files(key).json, `${JSON.stringify(meta)}\n`);
  };

  const run = async (key: string) => {
    running = true;
    const target = known.get(key);
    const row = target === undefined ? undefined : listedRow(deps.entries(), target);
    let png: Buffer | null = null;
    // A job with nothing to capture when it starts (no width, no file, or forgotten while get read the cache) made no
    // attempt, so it is not kept as failed: the next get decides again.
    let attempted = false;
    if (target !== undefined && row?.width !== undefined) {
      const meta = await current(target);
      if (meta !== null) {
        attempted = true;
        basis.set(key, meta);
        const captured = await deps.capturer.capture(row.url, row.width);
        png = captured;
        if (captured !== null) {
          await serial(key, async () => {
            // Forgotten while it ran: the capture shows an older canvas (queue
            // contract). Checked inside the lock, after any removal queued first.
            if (queue.activeStale || disposed) return;
            try {
              await writeCache(key, captured, meta);
            } catch (error) {
              console.error("doan: cannot save a thumbnail", error);
              png = null;
            }
          });
        }
      }
    }
    const stale = queue.activeStale;
    running = false;
    dispatch({ type: png === null && attempted ? "fail" : "done", key });
    if (target !== undefined && !stale && !disposed) deps.changed(target);
  };

  const forget = (key: string) => {
    basis.delete(key);
    dispatch({ type: "forget", key });
  };

  // `paths` limits the check to those canvases; without it, every canvas of the root.
  const recheck = async (root: string, paths?: ReadonlySet<string>) => {
    for (const [key, target] of known) {
      const before = basis.get(key);
      if (target.root !== root || (paths !== undefined && !paths.has(target.path))) continue;
      // Nothing captured to compare, and nothing queued: the renderer asks again only when told.
      if (before === undefined) {
        if (queue.active !== key && !queue.pending.some((job) => job.key === key)) deps.changed(target);
        continue;
      }
      const now = await current(target);
      if (basis.get(key) !== before) continue;
      if (now === null || thumbnailStale(before, now, deps.appVersion, now.tokens)) {
        forget(key);
        deps.changed(target);
      }
    }
  };

  const listedKeys = (entries: readonly FolderEntry[]) =>
    entries.flatMap((entry) => (entry.kind === "list" ? entry.canvases.map((row) => thumbnailKey(entry.path, row.path)) : []));

  // No root can reuse these: an inactive temp, or a key without both files, with unreadable meta or another app version.
  // Checked inside the key's lock, so a write in progress is never seen half done.
  const trim = async () => {
    let names: string[];
    try {
      names = await readdir(deps.dir);
    } catch {
      return;
    }
    const temps = names.filter(name => isTemp(name) && !activeTemps.has(join(deps.dir, name)));
    const keys = new Set(thumbnailGarbage(names, []).map((name) => name.slice(0, name.indexOf("."))));
    const unusable = async (key: string) => {
      try {
        await stat(files(key).png);
        const meta = parseMeta(await readFile(files(key).json, "utf8"));
        return meta === null || meta.appVersion !== deps.appVersion;
      } catch {
        return true;
      }
    };
    await Promise.all([
      ...temps.map((name) => unlink(join(deps.dir, name)).catch(() => {})),
      ...[...keys].map((key) => serial(key, async () => {
        if (await unusable(key)) await Promise.all([files(key).png, files(key).json].map((file) => unlink(file).catch(() => {})));
      })),
    ]);
  };

  // Every root listed in `entries`; the list is read again after the directory, so a canvas listed meanwhile keeps its
  // cache, and a root that stopped listing meanwhile puts the sweep off to a later update.
  const sweep = async (entries: readonly FolderEntry[]) => {
    let names: string[];
    try {
      names = await readdir(deps.dir);
    } catch {
      return;
    }
    const now = deps.entries();
    if (!now.every((entry) => entry.kind === "list")) {
      swept = false;
      return;
    }
    const garbage = thumbnailGarbage(names, [...listedKeys(entries), ...listedKeys(now)]);
    await Promise.all(garbage.map((name) => unlink(join(deps.dir, name)).catch(() => {})));
  };

  return {
    async get(root, path, visible, viewer) {
      const target = { root, path };
      const row = listedRow(deps.entries(), target);
      if (row?.width === undefined) return { kind: "unavailable" };
      const key = thumbnailKey(root, path);
      known.set(key, target);
      const shown = see(key, viewer, visible);
      if (queue.failed.includes(key)) return { kind: "unavailable" };
      if ((queue.active === key && !queue.activeStale) || queue.pending.some((job) => job.key === key)) {
        dispatch({ type: "visible", key, visible: shown });
        return { kind: "pending" };
      }
      const [now, cached] = await Promise.all([current(target), readCache(key)]);
      if (now === null) return { kind: "unavailable" };
      if (cached !== null && !thumbnailStale(cached.meta, now, deps.appVersion, now.tokens)) {
        basis.set(key, cached.meta);
        return { kind: "ready", png: cached.png };
      }
      dispatch({ type: "request", key, visible: visibility.has(key) });
      return { kind: "pending" };
    },
    visible(root, path, visible, viewer) {
      const key = thumbnailKey(root, path);
      if (!known.has(key) || listedRow(deps.entries(), { root, path }) === undefined) return;
      dispatch({ type: "visible", key, visible: see(key, viewer, visible) });
    },
    viewerClosed(viewer) {
      for (const [key, viewers] of [...visibility]) if (viewers.has(viewer) && !see(key, viewer, false)) dispatch({ type: "visible", key, visible: false });
    },
    entriesChanged(entries) {
      for (const [key, target] of known) {
        const entry = entries.find((candidate) => candidate.path === target.root);
        // A loading or problem row keeps its canvases; a gone root or canvas does not.
        if (entry === undefined || (entry.kind === "list" && !entry.canvases.some((row) => row.path === target.path))) {
          known.delete(key);
          visibility.delete(key);
          forget(key);
          if (entry === undefined) departed.set(target.root, (departed.get(target.root) ?? new Set()).add(key));
        }
      }
      for (const root of departed.keys()) if (entries.some((entry) => entry.path === root)) departed.delete(root);
      for (const entry of entries) {
        if (entry.kind !== "list") continue;
        const seen = revs.get(entry.path);
        revs.set(entry.path, { served: entry.servedRev, rows: new Map(entry.canvases.map((row) => [row.path, row.rev])) });
        if (seen === undefined) continue;
        if (seen.served !== entry.servedRev) {
          void recheck(entry.path);
          continue;
        }
        // The served signature still stands, so only these canvases can be stale.
        const moved = new Set(entry.canvases.filter((row) => seen.rows.get(row.path) !== row.rev).map((row) => row.path));
        if (moved.size > 0) void recheck(entry.path, moved);
      }
      for (const root of revs.keys()) if (!entries.some((entry) => entry.path === root)) revs.delete(root);
      for (const root of signatures.keys()) if (!entries.some((entry) => entry.path === root)) signatures.delete(root);
      // Once per start. Keys hash root and path, so a root that does not list yet hides which files are its own: what no
      // root can reuse goes once nothing is loading, the rest once every root lists.
      if (!trimmed && entries.every((entry) => entry.kind !== "loading")) {
        trimmed = true;
        void trim();
      }
      if (!swept && entries.every((entry) => entry.kind === "list")) {
        swept = true;
        void sweep(entries);
      }
    },
    async removed(roots, before) {
      const keys = before.flatMap((entry) => (entry.kind === "list" && roots.includes(entry.path) ? entry.canvases.map((row) => thumbnailKey(entry.path, row.path)) : []));
      for (const [key, target] of known) if (roots.includes(target.root)) keys.push(key);
      for (const root of roots) {
        keys.push(...departed.get(root) ?? []);
        departed.delete(root);
      }
      const unique = [...new Set(keys)];
      // Forget them all first: a write waiting for its lock then sees it is stale.
      for (const key of unique) {
        known.delete(key);
        visibility.delete(key);
        forget(key);
      }
      await Promise.all(unique.map((key) => serial(key, async () => {
        await Promise.all([files(key).png, files(key).json].map((file) => unlink(file).catch(() => {})));
      })));
    },
    pause: () => dispatch({ type: "pause" }),
    resume: () => dispatch({ type: "resume" }),
    dispose() {
      disposed = true;
      deps.capturer.close();
    },
  };
}
