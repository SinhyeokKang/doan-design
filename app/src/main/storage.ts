import { projectKey } from "../renderer/homeCards";
import type { FolderEntry } from "./view";

// Where a project's .doan/ is kept (ARCHITECTURE §12 'Storage'); "unknown": the Git metadata could not be read. The
// reason says why "local" cannot be chosen; absent when it can.
export type StorageMode = "repo" | "local" | "unknown";
export type StorageReason = "not_git" | "git_unreadable" | "exclude_unwritable";
export interface StorageFacts { storage?: StorageMode; storageReason?: StorageReason }

// The fixed label for the exclude file in setup plans and CLI results: in a linked worktree or submodule .git is a
// file, so this is not the real path.
export const EXCLUDE_LABEL = ".git/info/exclude";

const MODES: readonly unknown[] = ["repo", "local", "unknown"];
const REASONS: readonly unknown[] = ["not_git", "git_unreadable", "exclude_unwritable"];

// A value an older or foreign CLI did not send, or sent wrong, is left out rather than failing the result: the app then
// shows no mode at all instead of a wrong one.
export function storageFacts(result: object): StorageFacts {
  const storage: unknown = Reflect.get(result, "storage");
  const reason: unknown = Reflect.get(result, "storageReason");
  if (!MODES.includes(storage)) return {};
  return { storage: storage as StorageMode, ...(REASONS.includes(reason) ? { storageReason: reason as StorageReason } : {}) };
}

// A folder not set up has no mode of its own, but the mode belongs to the Doan root across every worktree: a listed
// root naming this folder in its `git.worktrees` gives its mode (as auto-registration, ARCHITECTURE §4). TS reads no Git.
export function projectKeepsLocal(entries: readonly FolderEntry[], path: string): boolean {
  return entries.some(entry => entry.path !== path && entry.kind === "list" && entry.storage === "local" && !!entry.git?.worktrees.includes(path));
}

// The stored roots of `root`'s project group: the sidebar's card (`projectKey`, or the last one seen for a row that is
// not a list) plus any stored worktree a listed root names. A mode written for one root is read again for all of them.
export function groupRoots(entries: readonly FolderEntry[], root: string): string[] {
  const common = (entry: FolderEntry) => entry.kind === "list" ? entry.git && projectKey(entry.git) : entry.lastCommon;
  const own = entries.find(entry => entry.path === root);
  const key = own && common(own);
  const named = new Set(entries.flatMap(entry => entry.kind === "list" && entry.git?.worktrees.includes(root) ? entry.git.worktrees : []));
  if (own?.kind === "list") for (const path of own.git?.worktrees ?? []) named.add(path);
  return entries.filter(entry => entry.path === root || (key !== undefined && common(entry) === key) || named.has(entry.path)).map(entry => entry.path);
}

// The home folder or a folder above it, where Doan creates no Git repository (the CLI reads a .git there as none, §13,
// and refuses --git-init there). Both paths must be real paths (main's realHome), as the CLI compares them.
export function homeOrAbove(path: string, home: string): boolean {
  if (!home) return false;
  // The renderer imports this module too, so the platform is read from the spelling: Windows paths start with a drive.
  if (/^[A-Za-z]:[\\/]/.test(home)) {
    const trim = (value: string) => value.replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
    const folder = trim(path), user = trim(home);
    return folder === user || user.startsWith(`${folder}\\`);
  }
  const folder = path.replace(/\/+$/, "") || "/";
  return folder === "/" || home.replace(/\/+$/, "") === folder || home.startsWith(`${folder}/`);
}
