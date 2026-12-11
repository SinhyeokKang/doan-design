import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, rename, rm, rmdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { drainOutput, OwnedGroup } from "../conversation/process";
import { launchEnv } from "../launchEnv";
import { findOnPath } from "./states";
import { PLATFORM, spawnOptions, type Platform } from "../platform";

// The one git run onboarding makes: the clone the user approved.
// Remotes are read from .git/config elsewhere; nothing here runs inside a repository that already exists.

export interface CloneProcess {
  exit: Promise<number | null>;
  // Resolves after the group is gone and its final diagnostics have drained or reached the pipe deadline.
  gone: Promise<void>;
  stop(): void;
  // The end of stderr, main-only: it is classified, never shown.
  stderr(): string;
}
export type CloneSpawn = (command: string, args: string[], env: Record<string, string>) => CloneProcess;
export type CloneResult =
  | { kind: "cloned"; destination: string }
  | { kind: "cancelled" }
  | { kind: "failed"; code: "repository_unreachable" | "clone_failed" | "destination_exists" }
  // The directories this run made and could not remove, for the user to remove.
  | { kind: "failed"; code: "cleanup_failed"; leftovers: string[] };

const STDERR_LIMIT = 64 * 1024;
const errno = (error: unknown) => typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
// Credentials and remote access go through the user's own helpers and SSH setup, never a prompt doan cannot show.
const ACCESS = [
  /repository not found/i, /authentication failed/i, /could not read (username|password)/i, /terminal prompts disabled/i,
  /permission denied/i, /could not read from remote repository/i, /host key verification failed/i, /could not resolve host/i,
  /failed to connect/i, /unable to access/i, /connection (timed out|refused|reset)/i, /operation timed out/i, /\b403\b/, /\b401\b/,
];

export function cloneFailure(stderr: string): "repository_unreachable" | "clone_failed" {
  return ACCESS.some(pattern => pattern.test(stderr)) ? "repository_unreachable" : "clone_failed";
}

// Hooks off (a fresh clone runs post-checkout), no submodules, and the URL after `--` so it is never an option.
export function cloneArgs(url: string, target: string): string[] {
  return ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "protocol.ext.allow=never",
    "clone", "--no-recurse-submodules", "--", url, target];
}

// Login-shell PATH finds the user's credential helpers, and their own SSH setup applies unchanged; otherwise only the
// launchd environment, plus DEVELOPER_DIR for locateGit's shim. Nothing can prompt: no terminal, stdin closed, no askpass.
export function cloneEnv(inherited: NodeJS.ProcessEnv, path: string): Record<string, string> {
  const git: Record<string, string> = {};
  for (const name of ["GIT_SSH_COMMAND", "DEVELOPER_DIR"]) { const value = inherited[name]; if (value !== undefined) git[name] = value; }
  return { ...launchEnv(inherited), ...git, PATH: path, GIT_TERMINAL_PROMPT: "0", SSH_ASKPASS_REQUIRE: "never", GCM_INTERACTIVE: "never" };
}

export interface GitLocation {
  // The login shell's PATH, or null when the shell could not be read.
  path: string | null;
  executable(path: string): boolean;
  realpath(path: string): string | null;
  // The active developer directory (`/var/db/xcode_select_link`, or DEVELOPER_DIR), never `xcode-select`.
  developerDir(): string | null;
}
// macOS /usr/bin/git is a shim that opens the Command Line Tools installer when no developer directory has git;
// that window must not appear from onboarding, so the shim counts as git only when its target exists.
export function locateGit(where: GitLocation): string | null {
  if (where.path === null) return null;
  const git = findOnPath(where.path, "git", where.executable);
  if (git === null) return null;
  if (where.realpath(git) !== "/usr/bin/git") return git;
  const developer = where.developerDir() ?? "/Library/Developer/CommandLineTools";
  return where.executable(join(developer, "usr/bin/git")) ? git : null;
}

// A detached group, like agent sign-ins: cancel stops the clone and anything it started, and `gone` waits for all.
export const spawnClone: CloneSpawn = (command, args, env) => {
  const child = spawn(command, args, { env, cwd: env.HOME ?? env.USERPROFILE ?? "/", ...spawnOptions(), stdio: ["ignore", "ignore", "pipe"] });
  let text = "";
  child.stderr!.setEncoding("utf8");
  child.stderr!.on("data", (chunk: string) => { text = (text + chunk).slice(-STDERR_LIMIT); });
  let release!: () => void;
  const groupGone = new Promise<void>(resolve => { release = resolve; });
  const group = child.pid ? new OwnedGroup(child.pid, undefined, undefined, release) : null;
  const exit = new Promise<number | null>(resolve => {
    child.once("error", () => { resolve(null); if (group) group.childExited(); else release(); });
    child.once("exit", code => { resolve(code); group?.childExited(); });
  });
  const gone = Promise.all([groupGone, exit.then(drainOutput(child.stderr!))]).then(() => {});
  return { exit, gone, stop: () => { void group?.stop(); }, stderr: () => text };
};

export interface CloneRequest {
  git: string; url: string; destination: string; env: Record<string, string>;
  signal: AbortSignal; spawn?: CloneSpawn;
  // Called once the clone sits at its destination: true takes it (no cancel applies after this), false means a cancel
  // came first.
  commit?: () => boolean;
  // A directory no fenced agent can write (agent-auth/tmp): a tree to remove is moved there first.
  aside?: string;
  platform?: Platform;
}

// A Full-access agent can write in the destination's parent and swap a folder of the tree for a link while a removal walks
// it, so the tree is moved aside first (POSTMORTEM 2026-11-26). There a failed removal leaves nothing the person must
// remove: Doan clears its temporary directory at a later start. A move across volumes fails, and the tree is removed in place.
async function remove(path: string, aside: string | undefined): Promise<string[]> {
  if (aside) {
    const moved = join(aside, `clone-${randomUUID()}`);
    const away = await mkdir(aside, { recursive: true, mode: 0o700 }).then(() => rename(path, moved)).then(() => true, () => false);
    if (away) { await rm(moved, { recursive: true, force: true }).catch(() => {}); return []; }
  }
  return rm(path, { recursive: true, force: true }).then(() => [], () => [path]);
}

// Windows rename never replaces a directory, not even an empty claim, but replaces a file (MoveFileEx with
// MOVEFILE_REPLACE_EXISTING). So there the exclusive mkdir claim stays, and the clone's top-level entries move into it,
// each to a name in a directory this run just made; nothing at the destination is ever a rename target.
// A fresh tree held open for a moment (Defender, a git helper) refuses a move with a sharing or access error: retried.
const MOVE_RETRY_MS = [100, 200, 400, 800, 1000, 1000, 1000];
const HELD = new Set(["EPERM", "EACCES", "EBUSY"]);
async function moveHeld(from: string, to: string, signal: AbortSignal): Promise<"moved" | "failed" | "cancelled"> {
  for (let attempt = 0; ; attempt++) {
    try { await rename(from, to); return "moved"; }
    catch (error) { if (!HELD.has(errno(error)) || attempt >= MOVE_RETRY_MS.length) return "failed"; }
    await delay(MOVE_RETRY_MS[attempt]);
    if (signal.aborted) return "cancelled";
  }
}

type WindowsPublish = { kind: "moved" } | { kind: "exists" | "failed" | "cancelled"; left: string[] };
async function publishWindows(temp: string, destination: string, signal: AbortSignal, aside: string | undefined): Promise<WindowsPublish> {
  try { await mkdir(destination); }
  catch (error) { return { kind: errno(error) === "EEXIST" ? "exists" : "failed", left: [] }; }
  const moved: string[] = [];
  let failure: "failed" | "cancelled" | null = signal.aborted ? "cancelled" : null;
  if (failure === null) {
    let names: string[] = [];
    try { names = await readdir(temp); } catch { failure = "failed"; }
    for (const name of names) {
      const result = await moveHeld(join(temp, name), join(destination, name), signal);
      if (result !== "moved") { failure = result; break; }
      moved.push(name);
    }
  }
  if (failure === null) {
    // The emptied temporary directory; one that cannot go yet stays for the user, the clone is already in place.
    await rmdir(temp).catch(error => { console.error(`doan: cannot remove the clone's emptied temporary folder (${errno(error) || "unknown"})`); });
    return { kind: "moved" };
  }
  // Undo: what this run moved goes back for the temporary directory's cleanup, or is removed where it is. The claim goes
  // only while empty; a competitor's files in it (ENOTEMPTY) stay.
  const left: string[] = [];
  for (const name of moved) {
    if (await rename(join(destination, name), join(temp, name)).then(() => false, () => true)) left.push(...await remove(join(destination, name), aside));
  }
  try { await rmdir(destination); }
  catch (error) { const code = errno(error); if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") left.push(destination); }
  return { kind: failure, left };
}

// Clones beside the destination, then claims it with an exclusive mkdir and renames over that empty directory (Windows:
// moves the entries into it, see publishWindows). The move publishes the clone: a cancel before it removes this
// run's files; after the commit the clone is never deleted.
export async function runClone(request: CloneRequest): Promise<CloneResult> {
  const parent = dirname(request.destination);
  let temp: string;
  try { temp = await mkdtemp(join(parent, `.${basename(request.destination)}.doan-clone-`)); }
  catch { return { kind: "failed", code: "clone_failed" }; }
  // Every path that could not be removed is reported, so the user learns all of them at once.
  const cleanup = async (result: CloneResult, path = temp, also: string[] = []): Promise<CloneResult> => {
    const leftovers = [...await remove(path, request.aside), ...also];
    return leftovers.length > 0 ? { kind: "failed", code: "cleanup_failed", leftovers } : result;
  };
  const cancelled: CloneResult = { kind: "cancelled" };
  if (request.signal.aborted) return cleanup(cancelled);
  const run = (request.spawn ?? spawnClone)(request.git, cloneArgs(request.url, temp), request.env);
  const stop = () => run.stop();
  request.signal.addEventListener("abort", stop, { once: true });
  const code = await run.exit;
  // Whatever the clone left in its group (a credential cache daemon) is this run's and must not hold it open.
  run.stop();
  await run.gone;
  request.signal.removeEventListener("abort", stop);
  // A clone that finished after the cancel was accepted is still discarded: the user asked for nothing to remain.
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- the signal can abort while the awaited step runs
  if (request.signal.aborted) return cleanup(cancelled);
  if (code !== 0) return cleanup({ kind: "failed", code: cloneFailure(run.stderr()) });
  try { await chmod(temp, 0o755); } catch { return cleanup({ kind: "failed", code: "clone_failed" }); }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- the signal can abort while the awaited step runs
  if (request.signal.aborted) return cleanup(cancelled);
  if ((request.platform ?? PLATFORM) === "win32") {
    const published = await publishWindows(temp, request.destination, request.signal, request.aside);
    if (published.kind === "cancelled") return cleanup(cancelled, temp, published.left);
    if (published.kind !== "moved") return cleanup({ kind: "failed", code: published.kind === "exists" ? "destination_exists" : "clone_failed" }, temp, published.left);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the signal can abort while the awaited step runs
    if (request.signal.aborted || (request.commit && !request.commit())) return cleanup(cancelled, request.destination);
    return { kind: "cloned", destination: request.destination };
  }
  try { await mkdir(request.destination); }
  catch (error) { return cleanup({ kind: "failed", code: errno(error) === "EEXIST" ? "destination_exists" : "clone_failed" }); }
  // Only the empty directory this run made. A competitor's files in it make rmdir fail (ENOTEMPTY) and stay, and the
  // destination is then taken; any other failure leaves this run's claim behind, which the user has to remove.
  const release = async (): Promise<{ taken: boolean; left: string[] }> => {
    try { await rmdir(request.destination); return { taken: false, left: [] }; }
    catch (error) {
      const code = errno(error);
      if (code === "ENOENT") return { taken: false, left: [] };
      return code === "ENOTEMPTY" || code === "EEXIST" ? { taken: true, left: [] } : { taken: false, left: [request.destination] };
    }
  };
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- the signal can abort while the awaited step runs
  if (request.signal.aborted) { const released = await release(); return cleanup(cancelled, temp, released.left); }
  try { await rename(temp, request.destination); }
  catch { const released = await release(); return cleanup({ kind: "failed", code: "destination_exists" }, temp, released.left); }
  // The cutoff: only a cancel accepted before this point can still remove the destination.
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- the signal can abort while the awaited step runs
  if (request.signal.aborted || (request.commit && !request.commit())) return cleanup(cancelled, request.destination);
  return { kind: "cloned", destination: request.destination };
}
