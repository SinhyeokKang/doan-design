import { lstat, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { keychainItems, keychainState } from "../../app/runtime/real-state.ts";

// What a changed real-state key is about: a path, or a Keychain item as `service|account`, with its modification time when known.
export type Subject = { path: string; modifiedMs?: number } | { keychainItem: string; modifiedMs?: number };
export interface RealStateFacts {
  before: Record<string, string>;
  after: Record<string, string>;
  window: { startMs: number; endMs: number };
  /** A user Doan.app (not the runner's) that was running during the run. */
  userAppPid?: number;
  /** Per changed key; a key missing here falls back to the path its name carries. */
  subjects?: Record<string, Subject[]>;
}
export interface RealStateVerdict { verdict: "pass" | "fail" | "undetermined"; reasons: string[] }

export function changedKeys(before: Record<string, string>, after: Record<string, string>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => before[key] !== after[key]).sort();
}

// Keys from app/runtime/real-state.ts are a path, optionally followed by `:<what was compared>`; `keychain:` keys carry none.
// A `<dir>/doan*:names` key compares the names in `<dir>`, so it points at that folder.
export function keyPath(key: string): string | undefined {
  if (!key.startsWith("/")) return undefined;
  const path = key.replace(/:[^/]*$/, "");
  return key.endsWith(":names") ? dirname(path) : path;
}

const name = (subject: Subject) => "path" in subject ? subject.path : `Keychain item ${subject.keychainItem}`;
const when = (subject: Subject) => subject.modifiedMs === undefined ? "" : ` changed at ${new Date(subject.modifiedMs).toISOString()}`;

export function judgeRealState(facts: RealStateFacts): RealStateVerdict {
  const { startMs, endMs } = facts.window;
  const failed: string[] = [];
  const undetermined: string[] = [];
  for (const key of changedKeys(facts.before, facts.after)) {
    const path = keyPath(key);
    const subjects = facts.subjects?.[key] ?? (path ? [{ path }] : []);
    // A difference nothing can be attributed to is never taken as another process's change.
    if (subjects.length === 0) { failed.push(`${key}: changed with no path or Keychain item to attribute it to`); continue; }
    if (subjects.every(subject => subject.modifiedMs !== undefined && (subject.modifiedMs < startMs || subject.modifiedMs > endMs))) {
      undetermined.push(`${key}: ${subjects.map(s => name(s) + when(s)).join(", ")}, outside the run window`);
    } else if (facts.userAppPid !== undefined) {
      undetermined.push(`${key}: ${subjects.map(name).join(", ")} changed while a user Doan.app (pid ${facts.userAppPid}) was running`);
    } else {
      failed.push(`${key}: ${subjects.map(name).join(", ")} changed during the run`);
    }
  }
  if (failed.length > 0) return { verdict: "fail", reasons: [...failed, ...undetermined] };
  return undetermined.length > 0 ? { verdict: "undetermined", reasons: undetermined } : { verdict: "pass", reasons: [] };
}

// Items whose compared identity differs between two `security dump-keychain` outputs; a provider item's refresh is not one.
export function keychainSubjects(beforeDump: string, afterDump: string): Subject[] {
  const before = new Set(keychainState(beforeDump));
  const after = new Set(keychainState(afterDump));
  const identity = (entry: string) => entry.split("|").slice(0, 2).join("|");
  const changed = new Set([...before].filter(entry => !after.has(entry)).concat([...after].filter(entry => !before.has(entry))).map(identity));
  const items = keychainItems(afterDump);
  return [...changed].sort().map(keychainItem => {
    const modified = items.find(item => `${item.service ?? ""}|${item.account ?? ""}` === keychainItem)?.modified;
    const parts = modified?.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/);
    if (!parts) return { keychainItem };
    const [year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0] = parts.slice(1).map(Number);
    return { keychainItem, modifiedMs: Date.UTC(year, month - 1, day, hour, minute, second) };
  });
}

// A directory's own mtime misses nested rewrites, so every mtime in its tree is collected.
async function treeMtimes(path: string): Promise<number[]> {
  const info = await lstat(path);
  if (!info.isDirectory()) return [info.mtimeMs];
  const children = await Promise.all((await readdir(path)).map(name => treeMtimes(join(path, name)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  })));
  return [info.mtimeMs, ...children.flat()];
}

// I/O edge: the evidence mtime of each changed key's path; absent paths and pathless keys carry none.
// Any mtime inside the window is reported, so a later outside write cannot hide one the run made.
export async function observeSubjects(keys: string[], window: RealStateFacts["window"]): Promise<Record<string, Subject[]>> {
  const result: Record<string, Subject[]> = {};
  for (const key of keys) {
    const path = keyPath(key);
    if (!path) continue;
    try {
      // Only the folder's own entries matter to a names key; walking it would read every app's Application Support.
      const mtimes = key.endsWith(":names") ? [(await lstat(path)).mtimeMs] : await treeMtimes(path);
      result[key] = [{ path, modifiedMs: mtimes.find(ms => ms >= window.startMs && ms <= window.endMs) ?? Math.max(...mtimes) }];
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; result[key] = [{ path }]; }
  }
  return result;
}
