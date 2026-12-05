import { execFile } from "node:child_process";
import { lstat, open, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

export const LOCK_FILE = "control-eval.lock";
export interface LockRecord { pid: number; startedAt: number }
export interface LockFacts {
  lock: LockRecord | "absent" | "unreadable";
  /** The process now holding the lock's pid, when a lock was read. */
  owner?: { alive: boolean; startedAtMs?: number };
  /** Processes started with `--user-data-dir=<profile>`. */
  appPids: number[];
  leftoverSnapshot: boolean;
}
export type LockDecision =
  | { state: "free" }
  | { state: "restore-first" }
  // The record lets the runner remove the lock through releaseLock; acquireLock's O_EXCL still settles two runners racing for it.
  | { state: "stale"; lock: LockRecord; restoreFirst: boolean }
  | { state: "held"; pid: number }
  | { state: "app-alive"; pids: number[] }
  | { state: "unreadable" };

export function decideLock(facts: LockFacts): LockDecision {
  const { lock, owner } = facts;
  // ps reports start times to the second; a pid that started later than that belongs to another process (reuse).
  if (typeof lock === "object" && owner?.alive && (owner.startedAtMs === undefined || owner.startedAtMs < lock.startedAt + 1000)) return { state: "held", pid: lock.pid };
  // Restoring under a live app would be overwritten by it, so stop without restoring.
  if (facts.appPids.length > 0) return { state: "app-alive", pids: facts.appPids };
  if (lock === "unreadable") return { state: "unreadable" };
  if (typeof lock === "object") return { state: "stale", lock, restoreFirst: facts.leftoverSnapshot };
  return facts.leftoverSnapshot ? { state: "restore-first" } : { state: "free" };
}

export async function acquireLock(profile: string, startedAt = Date.now()): Promise<LockRecord> {
  const record = { pid: process.pid, startedAt };
  const file = await open(join(profile, LOCK_FILE), "wx");
  try { await file.writeFile(JSON.stringify(record)); } finally { await file.close(); }
  return record;
}

export async function releaseLock(profile: string, record: LockRecord): Promise<boolean> {
  const path = join(profile, LOCK_FILE);
  let current: unknown;
  try { current = JSON.parse(await readFile(path, "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
  if (!isRecord(current) || current.pid !== record.pid || current.startedAt !== record.startedAt) return false;
  await unlink(path);
  return true;
}

function isRecord(value: unknown): value is LockRecord {
  return typeof value === "object" && value !== null && Number.isInteger((value as Record<string, unknown>).pid) && Number.isFinite((value as Record<string, unknown>).startedAt);
}

const run = promisify(execFile);
// pgrep and ps exit 1 when nothing matches.
async function lines(cmd: string, args: string[]): Promise<string[]> {
  try { return (await run(cmd, args, { timeout: 5_000, killSignal: "SIGKILL", env: { ...process.env, LC_ALL: "C" } })).stdout.split("\n").map(line => line.trim()).filter(Boolean); }
  catch (error) { if ((error as { code?: unknown }).code === 1) return []; throw error; }
}

async function readLock(profile: string): Promise<LockFacts["lock"]> {
  let bytes: string;
  try { bytes = await readFile(join(profile, LOCK_FILE), "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent"; throw error; }
  try { const value: unknown = JSON.parse(bytes); return isRecord(value) ? { pid: value.pid, startedAt: value.startedAt } : "unreadable"; }
  catch { return "unreadable"; }
}

async function observeOwner(pid: number): Promise<NonNullable<LockFacts["owner"]>> {
  try { process.kill(pid, 0); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") return { alive: false }; }
  const started = Date.parse((await lines("ps", ["-o", "lstart=", "-p", String(pid)]))[0] ?? "");
  return Number.isNaN(started) ? { alive: true } : { alive: true, startedAtMs: started };
}

export async function observeLock(profile: string, snapshot: string): Promise<LockFacts> {
  const lock = await readLock(profile);
  const pattern = `--user-data-dir=${profile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`;
  const appPids = (await lines("pgrep", ["-f", "--", pattern])).map(Number).filter(pid => pid !== process.pid);
  let leftoverSnapshot = true;
  try { await lstat(snapshot); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; leftoverSnapshot = false; }
  return { lock, ...(typeof lock === "object" ? { owner: await observeOwner(lock.pid) } : {}), appPids, leftoverSnapshot };
}
