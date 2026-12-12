import type { ResponseRecord } from "./document/bindings";
import { existsSync, statSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { projectKey } from "../renderer/homeCards";
import { pruneAuto } from "./autoFolders";
import { readFolder, runLs, runConfig, runInit, type CliEnv } from "./cli";
import { configReply } from "./configBridge";
import { sourceMetadata, withheld } from "./serve/path";
import { acceptOrder, replaceAt } from "./folders";
import { openFolderStore, type RootMigration } from "./folderStore";
import { classifyDesignChange, docChanges } from "./designChange";
import { folderState, homeOrAbove, initOutcome, reconcileFolders, type FolderState, type InitOutcome } from "./folderState";
import { startServer, type LocalServer } from "./serve/server";
import type { StorageMode, StorageReason } from "./storage";
import { folderEntry, openDecision, type FolderEntry } from "./view";
import { diskFacts, knownRootFacts, listingFacts, projectImage, resolveRoot, thumbnailCandidate, type ListingFacts, type ProjectImage, type ProjectImageFile } from "./projectImage";
import { openProjectImageMemory, projectImageMemoryFile } from "./projectImageMemory";
import { createProjectImages } from "./projectImageWatch";
import { watchFolder, type Change, type FolderWatch, type WatchedSource } from "./watch";
import { sourcePrefix, type ProjectSource } from "./source";
import { docPageTarget, type DocBundle } from "./serve/docPage";

export interface FolderFocus { from: string; root: string }
export type ProjectInitResult = InitOutcome | { kind: "rerooted"; root: string; message: string } | { kind: "unavailable"; message: string };

export interface Shell {
  // `http://127.0.0.1:<port>/t/<token>/`: every canvas URL lives under it.
  readonly tokenBase: string;
  // The text of the document a page URL main made names, read as the raw route reads it (serve/server.ts docText).
  docText(url: string): Promise<string | null>;
  entries(): FolderEntry[];
  epoch(root: string): number | null;
  // The serving scope of the last `doan ls` (repo-relative); empty unless listed.
  scope(root: string): string[];
  // The stored root (the picked folder or the repo above it), or a message for
  // the human when the folder is not opened.
  open(picked: string): Promise<{ root: string } | { refused: string }>;
  // storage "local": keep the Doan files out of Git (`init --storage local`); null follows the root's current mode.
  // gitInit: the screen showed the .git/ this setup creates (`--git-init`).
  initialize(path: string, tokenCss: string | null, storage?: "local" | null, gitInit?: boolean): Promise<ProjectInitResult>;
  reopen(path: string): Promise<void>;
  // Stores roots main already judged, after the stored ones; resolves to the
  // paths that were not stored yet. A given root already stored becomes hand-added.
  store(paths: readonly string[]): Promise<string[]>;
  savedRoots(): string[];
  saveProjectRoot(path: string, worktreeRoot?: string): Promise<string | null>;
  // Registers a worktree for a terminal agent's work signal (ARCHITECTURE §4 'Auto-registration'), listed at once from
  // `view` so it never shows loading. Publishes the list synchronously with no focus; false when already stored.
  adopt(root: string, view: Extract<FolderState, { kind: "list" }>): boolean;
  // Resolves to the stored paths it removed, in stored order.
  remove(paths: readonly string[]): Promise<{ paths: string[] }>;
  // The person's new order of exactly the stored roots; false, changing nothing, for any other list.
  reorder(paths: readonly string[]): Promise<boolean>;
  // Locate: `to` takes `from`'s place, or only `from` goes when `to` is stored.
  replace(from: string, to: string): Promise<void>;
  // Re-reads every root without a loading state (the branch may have changed:
  // the watcher's git signal does not re-run `doan ls`).
  rereadAll(): void;
  // The same for these stored roots only: a mode written for one root changes what its whole group shows.
  reread(paths: readonly string[]): void;
  dispose(): Promise<void>;
  // FolderStore.spellings: another spelling of a listed root, read as the listed one (ui-state.json).
  spellings(): ReadonlyMap<string, string>;
  // The window's Retry after a failed list write: writes the list held now; true once it is saved. Its own failure is
  // the answer, so it does not call `saveFailed` again.
  saveAgain(): Promise<boolean>;
  // The project image of a thumbnail root some stored folder shows (FolderEntry.projectImage.root), read now; null for
  // any other path or no valid file.
  projectImage(root: string): ProjectImageFile | null;
  // Doan wrote or removed the image through this stored root's `doan config`: its thumbnail root is read again now.
  projectImageWritten(root: string): void;
}

interface Folder {
  path: string;
  // An inspected setup may re-root within its worktree until its own config exists.
  setupWorktree?: string;
  epoch: number;
  key: string;
  entry: FolderEntry;
  watch: FolderWatch | undefined;
  // Reads from the watcher and from a re-open can overlap; only the latest
  // started read may publish, so an older `doan ls` never overwrites a newer one.
  reads: number;
  // Lives here rather than in a read, so a discarded stale read keeps its bump.
  servedRev: number;
  // Per canvas path (CanvasRow.rev), kept here for the same reason. Never
  // pruned: a canvas that comes back must not reuse a revision already seen.
  canvasRevs: Map<string, number>;
  // Per bound document path (DocRow.rev), the same way.
  docRevs: Map<string, number>;
  // The scope last given to the server.
  scope: string[];
  // The last project key seen; memory only.
  common: string | undefined;
  // The project image's root facts: the last listing's, else from disk or last run (ARCHITECTURE §7 'Project image').
  image: ListingFacts | null;
  // A listing set `image`: a later problem state keeps it rather than reading the disk.
  listed: boolean;
  // A remembered unavailable state, shown while `image` is null.
  remembered?: ProjectImage;
}

// The mode chosen for setup is not used on a re-root, so the notice says the project's own; an unknown mode, or none
// from an older doan, is not guessed. Outside Git the CLI reports repo with not_git, which is no Git to include into.
function rerootMessage(root: string, listing: { storage?: StorageMode; storageReason?: StorageReason }): string {
  const { storage, storageReason } = listing;
  const kept = storage === "local" ? " and keeps its Doan files out of Git" : storage === "repo" && storageReason !== "not_git" ? " and includes its Doan files in Git" : "";
  return `This folder is inside ${root}, which is already set up${kept}.`;
}

// A canvas removed after `doan ls` has no entry; the row then shows no time.
export async function canvasMtimes(root: string, paths: readonly string[]): Promise<Map<string, number>> {
  const mtimes = new Map<string, number>();
  await Promise.all(paths.map(async (path) => {
    try {
      mtimes.set(path, (await stat(join(root, path))).mtimeMs);
    } catch {
      return;
    }
  }));
  return mtimes;
}

function directory(path: string | undefined): boolean {
  try { return path !== undefined && statSync(path).isDirectory(); } catch { return false; }
}

function sameScope(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((entry, i) => entry === b[i]);
}

// Electron-free: the window, dialog and IPC live in index.ts. `left` (a vanished auto-registered root, or a stored root
// re-rooted upward) runs before the list goes out, so main clears that root's state as on Remove; `migrate` runs before
// folders.json is rewritten or any folder is read.
export interface ShellHooks {
  response?(record: ResponseRecord): void;
  // HEAD, FETCH_HEAD or ORIG_HEAD in the root's gitdir changed (watch.ts `git`), for the read state's git signal.
  git?(root: string): void;
  left?(paths: string[], before: FolderEntry[]): void;
  migrate?: RootMigration;
  // The person's home folder: Doan creates no repository there or above it, so such a folder is never planned notGit.
  home?: string;
  // The git environment for a setup that may create a repository (cli.ts CliEnv).
  cliEnv?(): Promise<CliEnv>;
  // A folders.json write failed: the list in memory changed anyway, so the window says so and offers Retry (saveAgain).
  saveFailed?(): void;
  // The document page's script and style, served from a fixed name table (serve/docPage.ts).
  docBundle?: DocBundle;
}

// A listed document's file on disk: a source's `.doan/source/` paths live in that source's folder. Only asks whether the
// file is there, to tell a bound document that came or went (designChange.ts docChanges).
export function docFile(root: string, sources: readonly ProjectSource[], path: string): string {
  const source = sources.find(candidate => candidate.path && path.startsWith(sourcePrefix(candidate)));
  return source?.path ? join(source.path, path.slice(sourcePrefix(source).length)) : join(root, path);
}

export async function startShell(foldersFile: string, cli: string, publish: (entries: FolderEntry[], focus?: FolderFocus) => void, hooks?: ShellHooks): Promise<Shell> {
  const store = await openFolderStore(foldersFile, hooks?.migrate);
  const memory = openProjectImageMemory(projectImageMemoryFile(foldersFile), store.list());
  const onChange = (list: FolderEntry[], focus?: FolderFocus) => {
    memory.save(list);
    publish(list, focus);
  };
  const server: LocalServer = await startServer(hooks?.response, hooks?.docBundle);
  // Insertion order is folders.json order, which is the order the human opened them.
  let nextEpoch = 0;
  const folders = new Map<string, Folder>();

  const initializing = new Map<Folder, Promise<ProjectInitResult>>();
  const entries = () => [...folders.values()].map((folder) => folder.entry);
  // A thumbnail root changed: every folder that shows it is published again, without `doan ls`.
  const images = createProjectImages(candidate => {
    let changed = false;
    for (const folder of folders.values()) {
      if (folder.image === null || thumbnailCandidate(folder.image) !== candidate) continue;
      const entry = withImage(folder, folder.entry);
      if (JSON.stringify(entry.projectImage) === JSON.stringify(folder.entry.projectImage)) continue;
      folder.entry = entry;
      changed = true;
    }
    if (changed) onChange(entries());
  });
  const baseUrl = (key: string) => `http://${server.host}:${server.port}/t/${server.token}/${key}/`;
  const logWrite = (error: Error | null) => {
    if (!error) return;
    console.error("doan: cannot save folders.json", error);
    hooks?.saveFailed?.();
  };

  // A re-root answers the listing of the root above (its root and storage); null published, false dropped.
  const refresh = async (folder: Folder, change: Change): Promise<Extract<FolderState, { kind: "list" }> | null | false> => {
    if (change.git) hooks?.git?.(folder.path);
    // Only the git signal changed: nothing is listed, served or reloaded.
    if (!change.reread && !change.served && change.names === undefined) return false;
    // Decided before the read: names say what changed, the listing does not. A served change without its names reloads.
    const names = change.names === undefined && change.servedNames === undefined ? (change.served ? null : undefined)
      : change.names === null ? null : [...change.names ?? [], ...change.servedNames ?? []];
    const design = names === undefined ? undefined : classifyDesignChange(names);
    if ((change.served && change.servedNames === undefined) || design?.bumpServed) folder.servedRev++;
    for (const path of design?.revPaths ?? []) folder.canvasRevs.set(path, (folder.canvasRevs.get(path) ?? 0) + 1);
    let reread = change.reread;
    if (names !== undefined && folder.entry.kind === "list") {
      const listed = folder.entry.canvases.flatMap(row => row.docs ?? []);
      const sources = folder.entry.sources ?? [];
      // A served change without its names may have replaced a bound document's folder.
      const docs = docChanges(change.served && change.servedNames === undefined ? null : names, listed, path => existsSync(docFile(folder.path, sources, path)));
      for (const path of docs.revs) folder.docRevs.set(path, (folder.docRevs.get(path) ?? 0) + 1);
      reread ||= docs.reread;
    }
    if (!reread) {
      // A `tokenCss`/`serve` change leaves the list as it is, so it goes out
      // without waiting for `doan ls`.
      if (folder.entry.kind !== "list") return false;
      folder.entry = withRevs(folder, { ...folder.entry, servedRev: folder.servedRev });
      onChange(entries());
      return null;
    }
    const read = ++folder.reads;
    let view = await readFolder(cli, folder.path);
    if (folders.get(folder.path) !== folder || read !== folder.reads) return false;
    if (view.kind === "notFound") {
      // A vanished auto-registered root leaves quietly instead of showing as missing. No focus: the
      // renderer moves off it on its own.
      const next = pruneAuto(store.list(), store.auto(), new Map([[folder.path, view.code]]));
      if (!next.includes(folder.path)) {
        const before = entries();
        detach(folder);
        const write = store.replace(next);
        hooks?.left?.([folder.path], before);
        onChange(entries());
        logWrite(await write);
        return false;
      }
    }
    // An auto-registered root stays uninitialized for the renderer to hide: an upward re-root would make a parent the
    // person never added hand-added and move focus to it.
    if (view.kind === "uninitialized" && !store.auto().includes(folder.path)) {
      const upward = folderState(await runLs(cli, { cwd: folder.path }));
      const located = upward.kind === "list" ? upward.root : upward.kind === "error" ? upward.config : undefined;
      const boundary = folder.setupWorktree;
      if (!boundary || !located || located === boundary || located.startsWith(boundary + "/")) view = upward;
      if (folders.get(folder.path) !== folder || read !== folder.reads) return false;
      if (view.kind === "list" && view.root !== folder.path) {
        const next = reconcileFolders(store.list(), folder.path, view);
        const before = entries();
        detach(folder);
        // The new root is hand-added, even over a mark an interrupted write left.
        if (!folders.has(view.root)) {
          void store.claim(view.root).then(logWrite);
          add(view.root);
        }
        // Keep the surviving root's watcher and server key when merging rows.
        const ordered = next.folders.map(path => folders.get(path));
        folders.clear();
        for (const item of ordered) if (item) folders.set(item.path, item);
        const write = store.replace(next.folders);
        hooks?.left?.([folder.path], before);
        onChange(entries(), { from: folder.path, root: view.root });
        logWrite(await write);
        return view;
      }
    }
    if (view.kind === "list" && view.root === folder.path) delete folder.setupWorktree;
    if (view.kind === "uninitialized" && view.notGit && homeOrAbove(folder.path, hooks?.home ?? "")) view = { kind: "uninitialized" };
    let watched: WatchedSource[] = view.kind === "list" ? view.sources ?? [] : [];
    if (view.kind === "list" && view.sources?.some(source => source.state === "mapped")) {
      const config = configReply(view.root, await runConfig(cli, view.root, []));
      if (folders.get(folder.path) !== folder || read !== folder.reads) return false;
      if (config.kind === "config") {
        const configured = [...config.serve, config.tokenCss ?? ""].flatMap(path => {
          const parts = path.split("/");
          if (path.startsWith("/") || path.includes("\0") || parts.includes("..")) return [];
          return [parts.filter(part => part !== "" && part !== ".").join("/")];
        });
        watched = watched.map(source => {
          const prefix = sourcePrefix(source);
          return { ...source, configured: configured.flatMap(path => {
            if (!path.startsWith(prefix)) return [];
            const rel = path.slice(prefix.length);
            return withheld(rel) || sourceMetadata(rel) ? [] : [rel];
          }) };
        });
      }
    }
    let mtimes: Map<string, number> | undefined;
    let firstListing = false;
    if (view.kind === "list") {
      mtimes = await canvasMtimes(view.root, view.canvases.flatMap((canvas) => {
        const path: unknown = typeof canvas === "object" && canvas !== null ? Reflect.get(canvas, "path") : undefined;
        return typeof path === "string" ? [path] : [];
      }));
      if (folders.get(folder.path) !== folder || read !== folder.reads) return false;
      if (view.git) folder.common = projectKey(view.git);
      firstListing = !folder.listed;
      setImage(folder, listingFacts(folder.path, view.git, view.storageReason), true);
    } else if (!folder.listed && view.kind !== "notFound") {
      // A missing folder has nothing on disk to read, so it keeps what it had.
      const facts = diskFacts(folder.path, hooks?.home ?? "");
      if (facts) setImage(folder, facts, false);
    }
    // Only a listed folder serves anything; scope follows every re-read.
    const scope = view.kind === "list" ? view.scope : [];
    const sources = view.kind === "list" ? view.sources : undefined;
    const previous = folder.entry.kind === "list" ? folder.entry.sources : undefined;
    server.updateFolder(folder.key, { root: folder.path, scope, ...(sources ? { sources } : {}) });
    // After the server update, so the reload this triggers is served from the new scope.
    if (!sameScope(scope, folder.scope) || JSON.stringify(previous) !== JSON.stringify(sources)) {
      folder.scope = scope;
      folder.servedRev++;
    }
    folder.watch?.setScope(scope, watched);
    // The image watcher was armed before this listing; a `.doan` created while the listing re-armed the watchers can
    // lose its event to the FSEvents stream being rebuilt, so the candidate is read once more now.
    const candidate = firstListing && folder.image ? thumbnailCandidate(folder.image) : null;
    if (candidate !== null) images.recheck(candidate);
    folder.entry = withImage(folder, withAuto(withCommon(folder, withRevs(folder, folderEntry(folder.path, view, baseUrl(folder.key), folder.servedRev, mtimes)))));
    if (view.kind === "notFound") {
      // A watcher on a deleted root is dead and is never re-armed (watch.ts);
      // opening the folder again attaches a fresh one.
      folder.watch?.close();
      folder.watch = undefined;
    }
    onChange(entries());
    return null;
  };

  const attach = (folder: Folder) => {
    folder.watch?.close();
    folder.watch = watchFolder(folder.path, async (change) => { await refresh(folder, change); });
    void refresh(folder, { reread: true, served: false });
  };

  const setImage = (folder: Folder, facts: ListingFacts, listed: boolean) => {
    folder.image = facts;
    folder.listed = listed;
    delete folder.remembered;
    images.track(folder.path, thumbnailCandidate(facts));
  };

  // Without `read` the folder starts loading and is read; with it the folder is listed from that `doan ls` at once.
  // remembered: the state a folder stored at launch went out with last run, drawn while it loads if the folder is gone.
  const add = (path: string, read?: Extract<FolderState, { kind: "list" }>, remembered?: ProjectImage): Folder => {
    const folder: Folder = {
      path,
      epoch: ++nextEpoch,
      key: server.addFolder({ root: path, scope: [] }),
      entry: withAuto({ path, kind: "loading" }),
      watch: undefined,
      reads: 0,
      servedRev: 0,
      canvasRevs: new Map(),
      docRevs: new Map(),
      scope: [],
      common: undefined,
      image: null,
      listed: false,
    };
    folders.set(path, folder);
    if (read) {
      folder.scope = read.scope;
      server.updateFolder(folder.key, { root: path, scope: read.scope, ...(read.sources ? { sources: read.sources } : {}) });
      if (read.git) folder.common = projectKey(read.git);
      setImage(folder, listingFacts(path, read.git, read.storageReason), true);
      folder.entry = withImage(folder, withAuto(withCommon(folder, folderEntry(path, read, baseUrl(folder.key), folder.servedRev))));
    } else {
      // The tile is drawn before the first listing, from the disk (an image root's file read now, so an image is never
      // first drawn as the hue and initial); only a folder that is gone falls back to what it showed last run.
      const facts = diskFacts(path, hooks?.home ?? "");
      if (facts) setImage(folder, facts, false);
      else if (remembered?.kind === "available") setImage(folder, knownRootFacts(remembered.root), false);
      else if (remembered) folder.remembered = remembered;
      folder.entry = withImage(folder, folder.entry);
    }
    // A listed entry stays listed while this re-read fills in the mtimes.
    attach(folder);
    return folder;
  };

  const withAuto = (entry: FolderEntry): FolderEntry => {
    if (store.auto().includes(entry.path)) return entry.autoRegistered ? entry : { ...entry, autoRegistered: true };
    if (!entry.autoRegistered) return entry;
    const next = { ...entry };
    delete next.autoRegistered;
    return next;
  };

  // The human added or pointed at these roots by hand. Queued before any list write that follows, so the mark is
  // gone before folders.json lists the root. True when a stored entry lost its flag.
  const claim = (paths: readonly string[]): boolean => {
    let changed = false;
    for (const path of paths) {
      void store.claim(path).then(logWrite);
      const folder = folders.get(path);
      if (!folder) continue;
      const entry = withAuto(folder.entry);
      if (entry !== folder.entry) {
        folder.entry = entry;
        changed = true;
      }
    }
    return changed;
  };

  const withCommon = (folder: Folder, entry: FolderEntry): FolderEntry =>
    folder.common === undefined ? entry : { ...entry, lastCommon: folder.common };

  // From the root facts (Folder.image), so a row in a problem state still shows its project's image.
  const withImage = (folder: Folder, entry: FolderEntry): FolderEntry => {
    if (folder.image === null) return folder.remembered ? { ...entry, projectImage: folder.remembered } : entry;
    const candidate = thumbnailCandidate(folder.image);
    const state = candidate === null ? null : images.state(candidate);
    // The main checkout deleted or moved since the listing reads as missing, as the CLI's FindRoot would; only its
    // subfolder gone leaves it not set up.
    const mainExists = folder.image.mainExists && (state === null || state.exists || directory(folder.image.checkout));
    const resolved = resolveRoot({ ...folder.image, mainExists, mainSetUp: state?.setUp ?? false });
    return { ...entry, projectImage: projectImage(resolved, resolved.kind === "root" ? images.state(resolved.root).hash : null) };
  };

  // A row or document whose file never changed while the folder was open has no `rev`.
  const withRevs = (folder: Folder, entry: FolderEntry): FolderEntry => {
    if (entry.kind !== "list") return entry;
    const canvases = entry.canvases.map((row) => {
      const rev = folder.canvasRevs.get(row.path);
      const docs = row.docs?.map(doc => {
        const docRev = folder.docRevs.get(doc.path);
        return docRev === undefined ? doc : { ...doc, rev: docRev };
      });
      const revised = docs === undefined ? row : { ...row, docs };
      return rev === undefined ? revised : { ...revised, rev };
    });
    return { ...entry, canvases };
  };

  // Keeps each surviving folder (its watcher and server key) in `paths` order.
  const reorder = (paths: readonly string[]) => {
    const ordered = paths.map((path) => folders.get(path));
    folders.clear();
    for (const item of ordered) if (item) folders.set(item.path, item);
  };

  const detach = (folder: Folder) => {
    folders.delete(folder.path);
    images.track(folder.path, null);
    folder.watch?.close();
    server.removeFolder(folder.key);
  };

  // A missing root lost its watcher (see refresh); attach arms a new one.
  const reread = (folder: Folder) => {
    if (folder.watch) void refresh(folder, { reread: true, served: false });
    else attach(folder);
  };

  for (const path of store.list()) add(path, undefined, memory.get(path));

  async function storePaths(paths: readonly string[], setupWorktree?: string): Promise<string[]> {
    const claimed = claim(paths);
    const added = [...new Set(paths)].filter((path) => !folders.has(path));
    if (added.length === 0) {
      if (claimed) onChange(entries());
      return [];
    }
    for (const path of added) {
      const folder = add(path);
      if (setupWorktree) folder.setupWorktree = setupWorktree;
    }
    const write = store.replace([...store.list(), ...added]);
    onChange(entries());
    logWrite(await write);
    return added;
  }

  return {
    tokenBase: `http://${server.host}:${server.port}/t/${server.token}/`,
    async docText(url) {
      const target = docPageTarget(url, `http://${server.host}:${server.port}/t/${server.token}/`);
      return target === null ? null : server.docText(target.folderKey, target.rel);
    },
    entries,
    epoch(root) { return folders.get(root)?.epoch ?? null; },
    scope(root) { return [...(folders.get(root)?.scope ?? [])]; },
    async open(picked) {
      let real: string;
      try {
        // A folder removed after it was picked would make the cwd-based run
        // fail as `spawn doan ENOENT`, which reads like a missing CLI.
        real = await realpath(picked);
        if (!(await stat(real)).isDirectory()) return { refused: `Project not found: ${picked}` };
      } catch {
        return { refused: `Project not found: ${picked}` };
      }
      const state = folderState(await runLs(cli, { cwd: real }));
      const failed = state.kind === "error" || state.kind === "cliError";
      const asRepo = failed ? folderState(await runLs(cli, { repo: real })) : null;
      const decision = openDecision(state, real, asRepo);
      if ("refuse" in decision) return { refused: decision.refuse };
      const path = decision.store;
      const existing = folders.get(path);
      if (claim([path])) onChange(entries());
      if (existing) {
        attach(existing);
        return { root: path };
      }
      const write = store.add(path);
      add(path);
      onChange(entries());
      logWrite(await write);
      return { root: path };
    },
    initialize(path, tokenCss, storage = null, gitInit = false) {
      const folder = folders.get(path);
      const unavailable: ProjectInitResult = { kind: "unavailable", message: "This project is no longer available for setup." };
      if (!folder) return Promise.resolve(unavailable);
      const pending = initializing.get(folder);
      if (pending) return pending;
      // Loading: onboarding sets up a folder it registered a moment ago; the re-read below decides.
      if (folder.entry.kind !== "uninitialized" && folder.entry.kind !== "loading") return Promise.resolve(unavailable);
      const epoch = folder.epoch;
      const task = (async (): Promise<ProjectInitResult> => {
        // A newer read of the same folder (its watcher, a re-read on focus) drops this one as stale, which says nothing
        // about the folder; up to three reads are tried, as after init below, before setup is refused.
        let root: Awaited<ReturnType<typeof refresh>> = false;
        for (let tries = 0; tries < 3 && root === false && folders.get(path) === folder; tries++) root = await refresh(folder, { reread: true, served: false });
        if (root) return { kind: "rerooted", root: root.root, message: rerootMessage(root.root, root) };
        if (root === false || folders.get(path) !== folder || folder.epoch !== epoch || folder.entry.kind !== "uninitialized") return unavailable;
        const env = gitInit ? await hooks?.cliEnv?.() : undefined;
        if (folders.get(path) !== folder || folder.epoch !== epoch) return unavailable;
        const outcome = initOutcome(await runInit(cli, path, tokenCss, storage, { gitInit, ...(env ? { env } : {}) }),
          { tokenCss: tokenCss !== null, folder: path, home: hooks?.home ?? "" });
        if (folders.get(path) !== folder || folder.epoch !== epoch) return unavailable;
        // init's own writes start a watcher read that can overtake this one, so the read is repeated up to three times; if
        // every try is overtaken it still answers success. A failed creation may leave its .git/, so it is re-read the same way.
        if (outcome.kind === "success" || (gitInit && outcome.kind === "error")) {
          for (let tries = 0; tries < 3 && await refresh(folder, { reread: true, served: false }) === false && folders.get(path) === folder; tries++);
        }
        return outcome;
      })().finally(() => initializing.delete(folder));
      initializing.set(folder, task);
      return task;
    },
    async reopen(path) {
      const folder = folders.get(path);
      if (!folder) return;
      folder.epoch = ++nextEpoch;
      folder.entry = withImage(folder, withAuto(withCommon(folder, { path, kind: "loading" })));
      onChange(entries());
      attach(folder);
    },
    savedRoots: () => store.savedRoots().filter(path => folders.has(path)),
    async saveProjectRoot(path, worktreeRoot) {
      const folder = folders.get(path);
      if (folder) {
        if (worktreeRoot) folder.setupWorktree = worktreeRoot;
        if (!store.savedRoots().includes(path)) {
          const error = await store.replace(store.list());
          logWrite(error);
          if (error) return null;
        }
      } else {
        await storePaths([path], worktreeRoot);
      }
      return folders.has(path) && store.savedRoots().includes(path) ? path : null;
    },
    store: storePaths,
    async remove(paths) {
      const list = store.list();
      const removed = list.filter((path) => paths.includes(path) && folders.has(path));
      if (removed.length === 0) return { paths: [] };
      for (const path of removed) {
        const folder = folders.get(path);
        if (folder) detach(folder);
      }
      const write = store.replace(list.filter((path) => !removed.includes(path)));
      onChange(entries());
      logWrite(await write);
      return { paths: removed };
    },
    async reorder(paths) {
      // The internal reorder drops a folder missing from `paths` without detaching it, so both lists must match.
      if (!acceptOrder(store.list(), paths) || !acceptOrder([...folders.keys()], paths)) return false;
      reorder(paths);
      const write = store.replace(paths);
      onChange(entries());
      logWrite(await write);
      return true;
    },
    async replace(from, to) {
      const folder = folders.get(from);
      if (!folder) return;
      const claimed = claim([to]);
      if (from === to) {
        if (claimed) onChange(entries());
        attach(folder);
        return;
      }
      const next = replaceAt(store.list(), from, to);
      detach(folder);
      if (!folders.has(to)) add(to);
      reorder(next);
      const write = store.replace(next);
      // The focus is how the renderer tells a moved root from a removed one: the Project Settings page and a loaded
      // workspace follow it, where a bare list would show the old root vanishing.
      onChange(entries(), { from, root: to });
      logWrite(await write);
    },
    adopt(root, view) {
      if (folders.has(root)) return false;
      // The mark is written before the list (folderStore), so a stop between them never leaves a hand-added root.
      const write = store.adopt(root);
      add(root, view);
      onChange(entries());
      void write.then(logWrite);
      return true;
    },
    rereadAll() {
      for (const folder of folders.values()) reread(folder);
    },
    reread(paths) {
      for (const path of new Set(paths)) {
        const folder = folders.get(path);
        if (folder) reread(folder);
      }
    },
    spellings: () => store.spellings(),
    async saveAgain() {
      const error = await store.replace(store.list());
      if (error) console.error("doan: cannot save folders.json", error);
      return error === null;
    },
    projectImage(root) {
      const shown = [...folders.values()].some(folder => folder.entry.projectImage?.kind === "available" && folder.entry.projectImage.root === root);
      return shown ? images.read(root) : null;
    },
    projectImageWritten(root) {
      const folder = folders.get(root);
      const candidate = folder && folder.image !== null ? thumbnailCandidate(folder.image) : null;
      if (candidate !== null) images.recheck(candidate);
    },
    async dispose() {
      images.close();
      for (const folder of folders.values()) folder.watch?.close();
      folders.clear();
      await server.close();
    },
  };
}
