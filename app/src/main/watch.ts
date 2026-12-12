import { lstatSync, readlinkSync, realpathSync, statSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { CANVAS_DIRS } from "../formats/canvasPath";
import { readGitRemotes } from "./onboarding/gitConfig";
import type { ProjectSource } from "./source";
import { gitDirOf } from "./gitSignal";
import { isProjectImageName } from "./projectImage";
import { slashed } from "./platform";
import { sourcePrefix } from "./source";

const DEBOUNCE_MS = 200;

export interface Change {
  // A canvas directory (`.doan/canvases/`, `.doan/ds/`) or `.doan/` changed, so `doan ls` has to run again.
  reread: boolean;
  // A served file outside the canvas directories changed, or a canvas directory itself came or went, so an open canvas
  // reloads. A change inside a canvas directory leaves this false and carries `names` for the shell to decide.
  served: boolean;
  // Repo-relative paths under the canvas directories, so a merged set keeps `.doan/canvases/a.html` and `.doan/ds/a.html`
  // apart; `null` when an event had no name, absent when no canvas directory event is in the change.
  names?: readonly string[] | null;
  // With `served`: the served files that changed, repo-relative as `doan ls` spells them (a source's under its
  // `.doan/source/` prefix), so the shell can tell a document's change from one that reloads canvases. Absent while any
  // served event in the change had no known name, which reloads as before.
  servedNames?: readonly string[];
  // HEAD, FETCH_HEAD or ORIG_HEAD in the root's gitdir changed: only the read state's git signal is read again
  // (gitSignal.ts). No `doan ls`, no served bump, no canvas reload.
  git?: boolean;
}

const GIT: Change = { reread: false, served: false, git: true };
// The gitdir files whose change is a git signal; other gitdir entries (index, refs, logs) are ignored.
const GIT_NAMES = new Set(["HEAD", "FETCH_HEAD", "ORIG_HEAD"]);
const REREAD: Change = { reread: true, served: false };
const SERVED: Change = { reread: false, served: true };
const BOTH: Change = { reread: true, served: true };

export interface Refresher {
  trigger(change: Change): void;
  close(): void;
}

// `configured`: the source's token CSS and serve paths from the config, relative to its root, watched even while unserved.
export type WatchedSource = ProjectSource & { configured?: readonly string[] };

export interface FolderWatch {
  // The serving scope from the latest `doan ls`; called on every re-read.
  setScope(scope: readonly string[], sources?: readonly WatchedSource[]): void;
  close(): void;
}

// Debounces triggers into one run; a trigger during a run queues exactly one more, so `doan ls` never runs twice at once
// and the last change is never missed. Names are a union; one unknown name makes the set unknown until a run takes it.
export function createRefresher(run: (change: Change) => Promise<void>, delayMs = DEBOUNCE_MS): Refresher {
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let again = false;
  let closed = false;
  let pending: Change = { reread: false, served: false };
  let names: Set<string> | null | undefined;
  // undefined: no served event yet; null: one had no name.
  let servedNames: Set<string> | null | undefined;

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void start(), delayMs);
  };
  const start = async () => {
    timer = undefined;
    running = true;
    const named: Change = names === undefined ? pending : { ...pending, names: names === null ? null : [...names] };
    const change: Change = pending.served && servedNames ? { ...named, servedNames: [...servedNames] } : named;
    pending = { reread: false, served: false };
    names = undefined;
    servedNames = undefined;
    try {
      await run(change);
    } catch (error) {
      console.error("doan: folder refresh failed", error);
    }
    running = false;
    if (again && !closed) {
      again = false;
      schedule();
    }
  };
  const trigger = (change: Change) => {
    if (closed) return;
    pending = { reread: pending.reread || change.reread, served: pending.served || change.served, ...(pending.git || change.git ? { git: true } : {}) };
    if (change.names === null) names = null;
    else if (change.names !== undefined && names !== null) names = new Set([...(names ?? []), ...change.names]);
    if (change.served) servedNames = change.servedNames === undefined || servedNames === null ? null : new Set([...(servedNames ?? []), ...change.servedNames]);
    if (running) {
      again = true;
      return;
    }
    schedule();
  };
  return {
    trigger,
    close() {
      closed = true;
      clearTimeout(timer);
    },
  };
}

interface Armed {
  watcher: FSWatcher;
  ino: number;
  recursive: boolean;
}

interface Target {
  path: string;
  recursive: boolean;
  change: Change;
  // For served paths watched through their parent: only these names count.
  names?: Set<string>;
  // For a canvas directory: its repo-relative path, which prefixes the names it reports.
  canvasDir?: string;
  // Named entries inside a recursive served directory whose presence also changes the listing.
  rereadNames?: Set<string>;
  // For a served target: the repo-relative path (as `doan ls` spells it) its events' names are below.
  servedPrefix?: string;
}

const below = (prefix: string, filename: string) => prefix === "" ? slashed(filename) : `${prefix}/${slashed(filename)}`;

// Watches what `doan ls` reads, the served paths and the gitdir. Git replaces HEAD by rename, ending a watcher on the
// file, so directories are watched; a watcher on a deleted directory keeps the old inode, so sub-watchers re-arm.
export function watchFolder(root: string, refresh: (change: Change) => Promise<void>): FolderWatch {
  const refresher = createRefresher(refresh);
  const armed = new Map<string, Armed>();
  const canvasDirs: Target[] = Object.values(CANVAS_DIRS).map((dir) => ({ path: join(root, dir), recursive: true, change: REREAD, canvasDir: dir }));
  // `.doan` events under these names mean a canvas or asset directory itself came or went.
  const doanDirs = new Set(["assets", ...Object.values(CANVAS_DIRS).map((dir) => basename(dir))]);
  const assetsDir: Target = { path: join(root, ".doan/assets"), recursive: true, change: SERVED, servedPrefix: ".doan/assets" };
  const fixed: Target[] = [
    ...canvasDirs,
    assetsDir,
    { path: join(root, ".doan"), recursive: false, change: REREAD },
  ];
  // Resolved again on every re-arm: a linked worktree's `.git` file can be rewritten to name another gitdir, and a
  // root event (`.git` coming or going) re-arms.
  let gitTarget: Target | undefined;
  let served: Target[] = [];
  let sourceGit = new Map<string, Set<string>>();
  let sourceBases: string[] = [];
  // Served files directly in the root go through the root watcher.
  let rootNames = new Set<string>();
  let closed = false;

  const targets = () => [...fixed, ...served, ...(gitTarget ? [gitTarget] : [])];

  const classify = (path: string, filename: string | null): Change | undefined => {
    const gitNames = sourceGit.get(path);
    if (gitNames && (filename === null || gitNames.has(filename) || filename === basename(path))) return BOTH;
    if (path === root) {
      if (filename === null || filename === ".doan") return BOTH;
      // Any other root event still re-reads: deleting the root itself arrives
      // only as an event named after the root.
      return rootNames.has(filename) ? { ...SERVED, servedNames: [filename] } : REREAD;
    }
    if (path === join(root, ".doan") && (filename === null || doanDirs.has(filename))) return BOTH;
    // The project image and the CLI's temporary files for it are not read by `doan ls`; projectImageWatch.ts watches them.
    if (path === join(root, ".doan") && filename !== null && isProjectImageName(filename)) return undefined;
    // Sources side by side share a parent: each one's target there names only its own entry.
    let change: Change | undefined;
    for (const target of targets()) {
      if (target.path !== path) continue;
      const own = classifyTarget(target, filename);
      if (!own) continue;
      const names = change?.names !== undefined ? change.names : own.names;
      const served = change?.served || own.served ? [change, own].filter(item => item?.served) : [];
      const servedNames = served.every(item => item!.servedNames !== undefined) ? served.flatMap(item => item!.servedNames!) : undefined;
      change = !change ? own : { reread: change.reread || own.reread, served: change.served || own.served, ...(change.git || own.git ? { git: true } : {}), ...(names === undefined ? {} : { names }), ...(served.length && servedNames ? { servedNames } : {}) };
    }
    return change;
  };

  const classifyTarget = (target: Target, filename: string | null): Change | undefined => {
    if (target.names && filename !== null && !target.names.has(filename)) return undefined;
    // Names are judged only here, never on the root watcher: the root's own deletion arrives there under the root's name.
    if (target.canvasDir !== undefined) return { ...REREAD, names: filename === null ? null : [`${target.canvasDir}/${slashed(filename)}`] };
    if (target.rereadNames && (filename === null || target.rereadNames.has(filename))) return BOTH;
    if (target.servedPrefix !== undefined && target.change.served && filename !== null) return { ...target.change, servedNames: [below(target.servedPrefix, filename)] };
    return target.change;
  };

  const onEvent = (path: string, filename: string | null) => {
    if (closed) return;
    // Git touches its index and lock files on every `git status`; those neither re-arm nor reach the refresher. The
    // gitdir's own name stays: deleting a watched directory arrives named after it.
    if (path === gitTarget?.path && filename !== null && !sourceGit.get(path)?.has(filename) && !GIT_NAMES.has(filename) && filename !== basename(path)) return;
    rearm();
    const change = classify(path, filename);
    if (change) refresher.trigger(change);
  };

  const listen = (path: string, recursive: boolean): FSWatcher | undefined => {
    try {
      const watcher = watch(path, { recursive }, (_event, filename) => onEvent(path, filename));
      // Removing the watched directory can surface as an error. A watcher that
      // errored is dead, so drop it and let the re-arm open a fresh one.
      watcher.on("error", () => {
        watcher.close();
        if (armed.get(path)?.watcher === watcher) armed.delete(path);
        onEvent(path, null);
      });
      return watcher;
    } catch (error) {
      // The target vanishing between lstat and watch is expected; the next
      // re-arm sees it gone. Anything else (EMFILE, ...) leaves a gap worth a trace.
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      if (code !== "ENOENT" && code !== "ENOTDIR") console.error("doan: cannot watch", path, error);
      return undefined;
    }
  };

  const rearm = () => {
    const gitDir = gitDirOf(root);
    if (gitDir !== gitTarget?.path) gitTarget = gitDir === null ? undefined : { path: gitDir, recursive: false, change: GIT, names: GIT_NAMES };
    const wanted = targets();
    const seen = new Set<string>();
    for (const target of wanted) {
      const { path } = target;
      if (seen.has(path)) continue;
      seen.add(path);
      const same = wanted.filter(candidate => candidate.path === path);
      const recursive = same.some(candidate => candidate.recursive);
      let ino: number | undefined;
      // lstat: `doan ls` does not follow a symlinked canvas directory, and a
      // recursive watch through `doan -> .` would cover the whole repo.
      try {
        // The gitdir is git's, reached as git reaches it: through a link too. It lies outside `.doan`.
        if (sourceBases.some(base => inside(path, base)) && realpathSync.native(path) !== path) throw new Error("Source path changed");
        const stat = gitTarget && same.includes(gitTarget) ? statSync(path)
          : path.startsWith(join(root, ".doan") + "/") && !lstatSync(join(root, ".doan")).isDirectory() ? undefined : lstatSync(path);
        if (stat?.isDirectory()) ino = stat.ino;
      } catch {
        ino = undefined;
      }
      const current = armed.get(path);
      if (current && current.ino === ino && current.recursive === recursive) continue;
      // A served path replaced or removed changed what is served, even when the
      // event that got here was a root event classified as a re-read only.
      if (current && current.ino !== ino && same.some(candidate => served.includes(candidate))) refresher.trigger(SERVED);
      // A canvas or asset directory replaced or removed came and went. `.doan`'s own event for it can be lost: libuv
      // recreates its shared FSEvents stream from "now" whenever this re-arm opens or closes a watcher.
      if (current && current.ino !== ino && same.some(candidate => candidate === assetsDir || canvasDirs.includes(candidate))) refresher.trigger(BOTH);
      current?.watcher.close();
      armed.delete(path);
      if (ino === undefined) continue;
      const watcher = listen(path, recursive);
      if (watcher) armed.set(path, { watcher, ino, recursive });
    }
    for (const [path, { watcher }] of armed) {
      if (wanted.some((target) => target.path === path)) continue;
      watcher.close();
      armed.delete(path);
    }
  };

  const rootWatcher = listen(root, false);
  rearm();

  return {
    setScope(scope, sources = []) {
      if (closed) return;
      ({ targets: served, rootNames } = servedTargets(root, scope));
      sourceBases = sources.flatMap(source => source.path ? [source.path] : []);
      sourceGit = new Map();
      for (const source of sources) {
        if (!source.path) continue;
        const path = source.path;
        let child = path;
        while (dirname(child) !== child) {
          const parent = dirname(child);
          served.push({ path: parent, recursive: false, change: BOTH, names: new Set([basename(child)]) });
          try { if (lstatSync(parent).isDirectory()) break; } catch { /* watch the first existing ancestor */ }
          child = parent;
        }
        // Sources can include files from one directory, so their entries there are a union.
        if (source.state !== "missing") {
          for (const [dir, names] of sourceGitTargets(path)) sourceGit.set(dir, new Set([...sourceGit.get(dir) ?? [], ...names]));
        }
        if (source.state === "mapped") {
          const external = servedTargets(path, source.scope, true, source.configured, sourcePrefix(source));
          for (const target of external.targets) served.push(target);
          served.push({ path, recursive: false, change: BOTH, names: new Set([...external.rootNames, ".git"]) });
        }
      }
      for (const [path, names] of sourceGit) {
        if (path !== root && !targets().some(target => target.path === path))
          served.push({ path, recursive: false, change: BOTH, names });
      }
      rearm();
    },
    close() {
      closed = true;
      refresher.close();
      rootWatcher?.close();
      for (const { watcher } of armed.values()) watcher.close();
      armed.clear();
    },
  };
}

// Watch directory entries so atomic saves, missing includes and linked config files remain observable.
function sourceGitTargets(root: string): Map<string, Set<string>> {
  const targets = new Map<string, Set<string>>();
  const files = new Set<string>();
  try { if (realpathSync.native(root) !== root) return targets; } catch { return targets; }
  readGitRemotes(root, undefined, { files });
  const entries = new Set(files);
  for (const file of files) {
    let path = file;
    // realpath loses the destination when the last entry is missing. Keep the link
    // entries as well, so replacing either end can restore the identity.
    for (let depth = 0; depth < 40; depth++) {
      try {
        entries.add(realpathSync.native(path));
        break;
      } catch { /* a dangling link still names the entry to watch */ }
      try {
        const target = readlinkSync(path);
        path = isAbsolute(target) ? resolve(target) : resolve(realpathSync.native(dirname(path)), target);
      } catch { break; }
      if (entries.has(path)) break;
      entries.add(path);
    }
  }
  for (const file of entries) {
    for (let child = file; dirname(child) !== child; child = dirname(child)) {
      try {
        const parent = realpathSync.native(dirname(child));
        if (!statSync(parent).isDirectory()) continue;
        const names = targets.get(parent) ?? new Set<string>();
        names.add(basename(child));
        targets.set(parent, names);
        break;
      } catch { /* watch the nearest existing directory */ }
    }
  }
  return targets;
}

function inside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(dir + "/");
}

// Scope entries are real repo-relative paths. Only canvas and asset events may reload, never settings. A served file
// is watched through its directory, since an atomic save replaces the file and ends a watcher on it.
// `prefix`: how `doan ls` spells this root's paths (a source's `.doan/source/<name>/`, empty for the project).
function servedTargets(root: string, scope: readonly string[], external = false, configured: readonly string[] = [], prefix = ""): { targets: Target[]; rootNames: Set<string> } {
  const dirs: string[] = [];
  const files: string[] = [];
  for (const rel of scope) {
    if (!external && inside(rel, ".doan")) continue;
    try {
      const stat = lstatSync(join(root, rel));
      if (stat.isDirectory()) dirs.push(rel);
      else if (stat.isFile()) files.push(rel);
    } catch {
      // Gone since `doan ls`; the next read drops it from the scope.
    }
  }
  const covered = (rel: string) => dirs.some((dir) => dir !== rel && inside(rel, dir));
  const top = dirs.filter((dir) => !covered(dir));
  const targets: Target[] = top.map((dir) => ({ path: join(root, dir), recursive: true, change: SERVED, servedPrefix: `${prefix}${dir}` }));
  const rootNames = new Set<string>();
  const parents = new Map<string, Set<string>>();
  // Every ancestor below the root is watched too, for the next name down only: once a directory is deleted its own
  // watcher is gone, and only the one above it sees it come back. The root watcher does this for the root's entries.
  const watchAncestors = (rel: string) => {
    for (let child = rel, parent = dirname(rel); parent !== "."; child = parent, parent = dirname(parent)) {
      const names = parents.get(parent) ?? new Set<string>();
      names.add(basename(child));
      parents.set(parent, names);
    }
  };
  for (const dir of top) watchAncestors(dir);
  for (const file of files) {
    if (covered(file)) continue;
    if (dirname(file) === ".") rootNames.add(file);
    else watchAncestors(file);
  }
  // A configured source file can disappear from ls until it returns. Keep its directory entries
  // watched independently of the serving allowlist, including missing parents that may be recreated.
  if (external) {
    for (const rel of [...scope, ...configured]) {
      rootNames.add(rel.split("/")[0]!);
      watchAncestors(rel);
    }
  }
  const recursiveDirs = targets.slice();
  for (const [parent, names] of parents) {
    const path = join(root, parent);
    const covering = recursiveDirs.find(dir => inside(path, dir.path));
    if (covering) {
      const reread = covering.rereadNames ??= new Set<string>();
      for (const name of names) reread.add(join(path, name).slice(covering.path.length + 1));
    } else {
      targets.push({ path, recursive: false, change: external ? BOTH : SERVED, names, servedPrefix: `${prefix}${parent}` });
    }
  }
  return { targets, rootNames };
}
