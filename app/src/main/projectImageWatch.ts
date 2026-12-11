import { lstatSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname, join } from "node:path";
import { hasDoanConfig, isProjectImageName, readProjectImage, type ProjectImageFile } from "./projectImage";

const DEBOUNCE_MS = 200;

export interface ProjectImageState {
  // The candidate is a directory now; when it is gone, its main checkout may be gone too (mainMissing).
  exists: boolean;
  // `.doan/config.json` is there: the folder is a thumbnail root (decides mainNotSetUp).
  setUp: boolean;
  // The valid file's hash, null for none.
  hash: string | null;
}

export interface ProjectImages {
  // owner: a stored folder; candidate: the folder whose `.doan/` it shows (projectImage.ts thumbnailCandidate), null for
  // none. A candidate is watched while any owner names it; the first owner reads it at once.
  track(owner: string, candidate: string | null): void;
  // The state last read for a tracked candidate, read now for an untracked one.
  state(candidate: string): ProjectImageState;
  // The file of a tracked candidate, read now; null for an untracked candidate or no valid file.
  read(candidate: string): ProjectImageFile | null;
  // Reads a tracked candidate again now, as after Doan's own write, instead of waiting for its watcher.
  recheck(candidate: string): void;
  close(): void;
}

interface Watched {
  owners: Set<string>;
  state: ProjectImageState;
  watch: CandidateWatch;
  timer: NodeJS.Timeout | undefined;
}

function readState(candidate: string): ProjectImageState {
  let exists = false;
  try { exists = lstatSync(candidate).isDirectory(); } catch { /* gone */ }
  return { exists, setUp: exists && hasDoanConfig(candidate), hash: exists ? readProjectImage(candidate)?.hash ?? null : null };
}

// `changed(candidate)` runs after a tracked candidate's state changed. Its own watch, apart from the folder watcher
// (watch.ts), so a main checkout no stored folder lists is watched as well, and a thumbnail write never re-runs `doan ls`.
export function createProjectImages(changed: (candidate: string) => void, delayMs = DEBOUNCE_MS): ProjectImages {
  const watched = new Map<string, Watched>();
  const owned = new Map<string, string>();
  let closed = false;

  const check = (candidate: string) => {
    const entry = watched.get(candidate);
    if (!entry || closed) return;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    // A directory that came back within the debounce may have lost its own event to a re-arm (watchCandidate).
    entry.watch.rearm();
    const next = readState(candidate);
    if (next.exists === entry.state.exists && next.setUp === entry.state.setUp && next.hash === entry.state.hash) return;
    entry.state = next;
    changed(candidate);
  };

  const schedule = (candidate: string) => {
    const entry = watched.get(candidate);
    if (!entry || closed) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => check(candidate), delayMs);
  };

  const release = (owner: string) => {
    const candidate = owned.get(owner);
    if (candidate === undefined) return;
    owned.delete(owner);
    const entry = watched.get(candidate);
    if (!entry) return;
    entry.owners.delete(owner);
    if (entry.owners.size) return;
    clearTimeout(entry.timer);
    entry.watch.close();
    watched.delete(candidate);
  };

  return {
    track(owner, candidate) {
      if (closed || owned.get(owner) === candidate) return;
      release(owner);
      if (candidate === null) return;
      owned.set(owner, candidate);
      const entry = watched.get(candidate);
      if (entry) {
        entry.owners.add(owner);
        return;
      }
      // Read once on the first track: a file changed while the app was off is what the disk holds now.
      watched.set(candidate, { owners: new Set([owner]), state: readState(candidate), timer: undefined, watch: watchCandidate(candidate, () => schedule(candidate)) });
    },
    state(candidate) {
      return watched.get(candidate)?.state ?? readState(candidate);
    },
    read(candidate) {
      return watched.has(candidate) ? readProjectImage(candidate) : null;
    },
    recheck(candidate) {
      check(candidate);
    },
    close() {
      closed = true;
      for (const entry of watched.values()) {
        clearTimeout(entry.timer);
        entry.watch.close();
      }
      watched.clear();
      owned.clear();
    },
  };
}

interface CandidateWatch { rearm(): void; close(): void }

interface Armed { watcher: FSWatcher; ino: number }

// Watches the candidate's `.doan/` for the image, its temporary files and config.json, the candidate for `.doan`, and
// the candidate's parent for the candidate itself, each filtered by name. A watcher on a deleted directory keeps the
// old inode, so every event re-arms the three by inode and a replaced directory counts as a change. Each watcher also
// passes its own directory's name: deleting a watched directory can arrive named after it.
export function watchCandidate(candidate: string, onChange: () => void): CandidateWatch {
  const doan = join(candidate, ".doan");
  const parent = dirname(candidate);
  const targets: { path: string; accepts: (name: string) => boolean }[] = [
    { path: parent, accepts: name => name === basename(candidate) },
    { path: candidate, accepts: name => name === ".doan" || name === basename(candidate) },
    { path: doan, accepts: name => isProjectImageName(name) || name === "config.json" || name === ".doan" },
  ];
  const armed = new Map<string, Armed>();
  let closed = false;

  const onEvent = (path: string, filename: string | null) => {
    if (closed) return;
    const target = targets.find(item => item.path === path);
    if (filename !== null && target && !target.accepts(filename)) return;
    rearm();
    onChange();
  };

  const listen = (path: string): FSWatcher | undefined => {
    try {
      const watcher = watch(path, { recursive: false }, (_event, filename) => onEvent(path, filename));
      watcher.on("error", () => {
        watcher.close();
        if (armed.get(path)?.watcher === watcher) armed.delete(path);
        onEvent(path, null);
      });
      return watcher;
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      if (code !== "ENOENT" && code !== "ENOTDIR") console.error("doan: cannot watch", path, error);
      return undefined;
    }
  };

  const rearm = () => {
    let replaced = false;
    for (const { path } of targets) {
      let ino: number | undefined;
      // lstat: a linked `.doan` is never read (readProjectImage), so it is not watched through either.
      try {
        const stat = lstatSync(path);
        if (stat.isDirectory()) ino = stat.ino;
      } catch {
        ino = undefined;
      }
      const current = armed.get(path);
      if (current && current.ino === ino) continue;
      if (current) replaced = true;
      current?.watcher.close();
      armed.delete(path);
      if (ino === undefined) continue;
      const watcher = listen(path);
      if (watcher) armed.set(path, { watcher, ino });
    }
    // The directory's own event can be lost when a watcher opens or closes (watch.ts rearm); the replacement itself is
    // the change.
    if (replaced && !closed) onChange();
  };

  rearm();
  return {
    rearm() {
      if (!closed) rearm();
    },
    close() {
      closed = true;
      for (const { watcher } of armed.values()) watcher.close();
      armed.clear();
    },
  };
}
