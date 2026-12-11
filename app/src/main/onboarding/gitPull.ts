import { spawn } from "node:child_process";
import { lstatSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { drainOutput, OwnedGroup } from "../conversation/process";
import { spawnOptions } from "../platform";
import { readRegularFileSync } from "../regularFile";
import { configEntries, gitDirs, type ConfigEntry } from "./gitConfig";

// The project menu's Pull (PRODUCT §3 Out of scope 6): a fetch of the upstream branch, then a fast-forward only. The
// repository's own code never runs: hooks, fsmonitor and ext are overridden, and a local config that runs a program
// is refused before git starts (POSTMORTEM 2026-10-25 'Eval inspection executed repository-configured helpers').

export const FETCH_TIMEOUT_MS = 120_000;
const OUTPUT_LIMIT = 64 * 1024;
const MAX_INCLUDE_DEPTH = 10;
const MAX_INCLUDE_READS = 64;

export type PullFailureCode = "no_upstream" | "diverged" | "local_changes" | "repository_unreachable" | "remote_missing" | "upstream_gone"
  | "timed_out" | "locked" | "git_missing" | "repository_config" | "pull_failed";
// Why Pull does not run now: also the menu's reasons, besides the page lock.
export type PullRefusal = "unavailable" | "missing" | "loading" | "pulling" | "otherPulling" | "working" | "waiting" | "detached";
// `key`: the first refused setting, absent when the config could not be read whole. `lock`: the lock file git named.
export type PullOutcome =
  | { kind: "pulled"; count: number; upstream: string }
  | { kind: "upToDate"; upstream: string }
  | { kind: "failed"; code: PullFailureCode; branch?: string; remote?: string; remoteBranch?: string; upstream?: string; lock?: string; key?: string }
  | { kind: "refused"; reason: PullRefusal };

export type PullStep =
  | { kind: "head" } | { kind: "upstream" } | { kind: "merge" }
  | { kind: "fetch"; remote: string; ref: string }
  | { kind: "count"; before: string | null };

// cloneArgs' overrides, and no submodule update from the fast-forward's checkout. The worktree goes only through -C, and
// the remote after `--`, so neither is an option.
export function gitArgs(top: string, step: PullStep): string[] {
  const base = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "protocol.ext.allow=never", "-c", "submodule.recurse=false", "-C", top];
  switch (step.kind) {
    case "head": return [...base, "rev-parse", "--verify", "-q", "HEAD"];
    case "upstream": return [...base, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"];
    // --no-stat: a diffstat can run a repository's textconv.
    case "merge": return [...base, "merge", "--ff-only", "--no-autostash", "--no-stat", "@{upstream}"];
    case "fetch": return [...base, "fetch", "--no-recurse-submodules", "--", step.remote, step.ref];
    case "count": return [...base, "rev-list", "--count", step.before === null ? "HEAD" : `${step.before}..HEAD`];
  }
}

// Settings git or Git LFS documents as naming a program to run, and those that move where the fast-forward writes.
// Allowed: a credential helper by bare name (git-credential-<name> from the person's PATH) and the standard Git LFS
// filter lines exactly as `git lfs install` writes them.
const LFS_FILTERS = new Map<string, readonly string[]>([
  ["clean", ["git-lfs clean -- %f"]],
  ["smudge", ["git-lfs smudge -- %f", "git-lfs smudge --skip -- %f"]],
  ["process", ["git-lfs filter-process", "git-lfs filter-process --skip"]],
]);
const GIT_TRUE = ["true", "yes", "on", "1"];
export function unsafeRepoConfig(entries: readonly ConfigEntry[]): string | null {
  for (const { section, subsection, key, value, name } of entries) {
    const lfs = section === "lfs" && subsection !== null;
    const unsafe =
      (section === "core" && subsection === null && ["sshcommand", "gitproxy", "askpass", "alternaterefscommand", "worktree"].includes(key)) ||
      (section === "core" && subsection === null && key === "bare" && GIT_TRUE.includes(value.toLowerCase())) ||
      (section === "remote" && subsection !== null && ["uploadpack", "receivepack", "vcs"].includes(key)) ||
      (section === "filter" && subsection !== null && LFS_FILTERS.has(key) && !LFS_FILTERS.get(key)!.includes(value.trim())) ||
      (section === "gpg" && key === "program") ||
      (section === "credential" && key === "helper" && value !== "" && !/^[A-Za-z0-9][\w.-]*$/.test(value)) ||
      (section === "lfs" && subsection === null && key === "standalonetransferagent" && value !== "") ||
      (lfs && /^customtransfer\./i.test(subsection) && key === "path") ||
      (lfs && /^extension\./i.test(subsection) && (key === "clean" || key === "smudge"));
    if (unsafe) return name;
  }
  return null;
}

const ACCESS = [
  /authentication failed/i, /could not read (username|password)/i, /terminal prompts disabled/i, /permission denied/i,
  /could not read from remote repository/i, /host key verification failed/i, /could not resolve (host|hostname)/i, /failed to connect/i,
  /unable to access/i, /connection (timed out|refused|reset|closed)/i, /operation timed out/i, /\b40[13]\b/, /early eof/i,
  /remote end hung up/i, /unexpected disconnect/i,
];
const MISSING = [/does not appear to be a git repository/i, /repository not found/i, /repository '.*' not found/i];

export function pullFailure(step: "fetch" | "merge", exitCode: number | null, stderr: string, timedOut: boolean): { code: PullFailureCode; lock?: string } {
  if (timedOut) return { code: "timed_out" };
  if (exitCode === null) return { code: "git_missing" };
  const lock = /Unable to create '(.+?\.lock)': File exists/.exec(stderr);
  if (lock) return { code: "locked", lock: lock[1]! };
  if (/no upstream configured|no tracking information/i.test(stderr)) return { code: "no_upstream" };
  if (step === "merge") {
    if (/not possible to fast-forward/i.test(stderr)) return { code: "diverged" };
    if (/would be overwritten by merge/i.test(stderr)) return { code: "local_changes" };
    return { code: "pull_failed" };
  }
  if (/couldn't find remote ref/i.test(stderr)) return { code: "upstream_gone" };
  if (MISSING.some(pattern => pattern.test(stderr))) return { code: "remote_missing" };
  if (ACCESS.some(pattern => pattern.test(stderr))) return { code: "repository_unreachable" };
  return { code: "pull_failed" };
}

// The directory holding `.git` at or above a registered root, read without git.
export function worktreeTop(root: string): string | null {
  for (let at = resolve(root); ; at = dirname(at)) {
    try { lstatSync(join(at, ".git")); return at; } catch { /* keep looking */ }
    if (dirname(at) === at) return null;
  }
}

export type RepoRead =
  | { ok: true; gitDir: string; commonDir: string; head: { branch: string } | { detached: true }; entries: ConfigEntry[] }
  | { ok: false; reason: "not_repository" | "unreadable" };

const errorCode = (error: unknown) => typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";

// Every local config file git reads for this worktree: the common config, the worktree's config.worktree, and what
// they include, conditional includes too, since this reader does not judge their conditions.
export function readRepoConfig(top: string, home: string): RepoRead {
  const dirs = gitDirs(top);
  if (!("gitDir" in dirs)) return dirs;
  let headText: string;
  try { headText = readRegularFileSync(join(dirs.gitDir, "HEAD")); } catch { return { ok: false, reason: "unreadable" }; }
  const ref = /^ref: refs\/heads\/(.+)$/.exec(headText.split("\n", 1)[0]!.replace(/\r$/, ""));
  const entries: ConfigEntry[] = [];
  let reads = 0;
  const read = (file: string, chain: string[], optional: boolean): boolean => {
    let text: string;
    try { text = readRegularFileSync(file); }
    catch (error) { return optional && errorCode(error) === "ENOENT"; }
    const parsed = configEntries(text);
    if (!parsed) return false;
    for (const entry of parsed) {
      entries.push(entry);
      if (entry.key !== "path" || !((entry.section === "include" && entry.subsection === null) || entry.section === "includeif")) continue;
      // `%(prefix)/` points under git's installation, outside the files this reader can vouch for.
      if ((entry.value.startsWith("~") && !entry.value.startsWith("~/")) || entry.value.startsWith("%(prefix)/")) return false;
      const path = entry.value.startsWith("~/") ? join(home, entry.value.slice(2)) : isAbsolute(entry.value) ? resolve(entry.value) : resolve(dirname(file), entry.value);
      if (chain.length >= MAX_INCLUDE_DEPTH || chain.includes(path) || ++reads > MAX_INCLUDE_READS) return false;
      // git skips a missing include, so it adds nothing.
      if (!read(path, [...chain, path], true)) return false;
    }
    return true;
  };
  const common = join(dirs.commonDir, "config"), worktree = join(dirs.gitDir, "config.worktree");
  if (!read(common, [common], false)) return { ok: false, reason: "unreadable" };
  if (!read(worktree, [worktree], true)) return { ok: false, reason: "unreadable" };
  return { ok: true, gitDir: dirs.gitDir, commonDir: dirs.commonDir, head: ref ? { branch: ref[1]! } : { detached: true }, entries };
}

export interface GitProcess {
  exit: Promise<number | null>;
  // Resolves after the group is gone and its output has drained.
  gone: Promise<void>;
  stop(): void;
  stdout(): string;
  // Main-only: classified, never shown, as it can name a URL with a token.
  stderr(): string;
}
export type GitSpawn = (command: string, args: string[], env: Record<string, string>) => GitProcess;

// A detached group, as spawnClone: a stop ends git and the ssh or helpers it started.
export const spawnGit: GitSpawn = (command, args, env) => {
  const child = spawn(command, args, { env, cwd: env.HOME ?? env.USERPROFILE ?? "/", ...spawnOptions(), stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "";
  child.stdout!.setEncoding("utf8"); child.stderr!.setEncoding("utf8");
  child.stdout!.on("data", (chunk: string) => { out = (out + chunk).slice(-OUTPUT_LIMIT); });
  child.stderr!.on("data", (chunk: string) => { err = (err + chunk).slice(-OUTPUT_LIMIT); });
  let release!: () => void;
  const groupGone = new Promise<void>(resolve => { release = resolve; });
  const group = child.pid ? new OwnedGroup(child.pid, undefined, undefined, release) : null;
  const exit = new Promise<number | null>(resolve => {
    child.once("error", () => { resolve(null); if (group) group.childExited(); else release(); });
    child.once("exit", code => { resolve(code); group?.childExited(); });
  });
  const gone = Promise.all([groupGone, exit.then(drainOutput(child.stdout!, child.stderr!))]).then(() => {});
  return { exit, gone, stop: () => { void group?.stop(); }, stdout: () => out, stderr: () => err };
};

export interface PullRequest {
  git: string; env: Record<string, string>; top: string; home: string;
  fetchTimeoutMs?: number; spawn?: GitSpawn;
  // Aborted on quit: a fetch stops, a fast-forward that started finishes.
  signal?: AbortSignal;
}

// The config as git will read it, or why Pull refuses it.
function checkedConfig(request: PullRequest): Extract<RepoRead, { ok: true }> | PullOutcome {
  const repo = readRepoConfig(request.top, request.home);
  if (!repo.ok) return { kind: "failed", code: repo.reason === "unreadable" ? "repository_config" : "pull_failed" };
  const key = unsafeRepoConfig(repo.entries);
  return key === null ? repo : { kind: "failed", code: "repository_config", key };
}

// Relative entries would resolve helpers and remote programs against the repository git runs in.
function absolutePath(env: Record<string, string>): Record<string, string> {
  return env.PATH === undefined ? env : { ...env, PATH: env.PATH.split(delimiter).filter(entry => entry !== "" && isAbsolute(entry)).join(delimiter) };
}

export async function runPull(request: PullRequest): Promise<PullOutcome> {
  const stopped: PullOutcome = { kind: "failed", code: "pull_failed" };
  if (request.signal?.aborted) return stopped;
  const repo = checkedConfig(request);
  if (!("ok" in repo)) return repo;
  if ("detached" in repo.head) return { kind: "refused", reason: "detached" };
  const branch = repo.head.branch;
  // The last value wins, as in git.
  const setting = (name: string) => repo.entries.filter(entry => entry.section === "branch" && entry.subsection === branch && entry.key === name).at(-1)?.value;
  const remote = setting("remote"), ref = setting("merge");
  if (!remote || !ref) return { kind: "failed", code: "no_upstream", branch };
  const remoteBranch = ref.replace(/^refs\/heads\//, "");
  // English messages, so pullFailure can read them.
  const env = { ...absolutePath(request.env), LC_ALL: "C" };
  const start = request.spawn ?? spawnGit;
  const git = async (step: PullStep, limitMs?: number) => {
    const run = start(request.git, gitArgs(request.top, step), env);
    let timedOut = false;
    const stop = () => { timedOut = true; run.stop(); };
    const timer = limitMs === undefined ? undefined : setTimeout(stop, limitMs);
    if (limitMs !== undefined) request.signal?.addEventListener("abort", stop, { once: true });
    const code = await run.exit;
    clearTimeout(timer);
    request.signal?.removeEventListener("abort", stop);
    // Whatever the step left in its group (a credential cache daemon, ssh) goes with it.
    run.stop();
    await run.gone;
    return { code, timedOut, stdout: run.stdout().trim(), stderr: run.stderr() };
  };
  const failed = (step: "fetch" | "merge", result: { code: number | null; timedOut: boolean; stderr: string }, upstream?: string): PullOutcome =>
    ({ kind: "failed", ...pullFailure(step, result.code, result.stderr, result.timedOut), branch, remote, remoteBranch, ...(upstream ? { upstream } : {}) });

  const before = await git({ kind: "head" });
  if (before.code === null) return failed("fetch", before);
  const from = before.code === 0 ? before.stdout : null;
  // A quit is checked between steps too: its abort may have come before this step's listener existed.
  if (request.signal?.aborted) return stopped;
  const fetched = await git({ kind: "fetch", remote, ref }, request.fetchTimeoutMs ?? FETCH_TIMEOUT_MS);
  if (fetched.code !== 0 || fetched.timedOut) return failed("fetch", fetched);
  const named = await git({ kind: "upstream" });
  if (named.code !== 0) return failed("merge", named);
  const upstream = named.stdout;
  // The shared config can change during a long fetch (an agent in another worktree), so it is judged again.
  const again = checkedConfig(request);
  if (!("ok" in again)) return again;
  if (request.signal?.aborted) return stopped;
  const merged = await git({ kind: "merge" });
  if (merged.code !== 0) return failed("merge", merged, upstream);
  const after = await git({ kind: "head" });
  if (after.code !== 0) return failed("merge", after, upstream);
  if (after.stdout === from) return { kind: "upToDate", upstream };
  const counted = await git({ kind: "count", before: from });
  const count = Number(counted.stdout);
  if (counted.code !== 0 || !Number.isInteger(count)) return failed("merge", counted, upstream);
  return { kind: "pulled", count, upstream };
}

export interface PullKey { common: string; top: string }

// One pull per repository: linked worktrees share its remote-tracking refs and FETCH_HEAD.
export class PullRunner {
  private readonly running = new Map<string, { top: string; controller: AbortController; done: Promise<unknown> }>();
  constructor(private readonly changed?: () => void) {}
  pulling(): PullKey[] { return [...this.running].map(([common, item]) => ({ common, top: item.top })); }
  run(key: PullKey, work: (signal: AbortSignal) => Promise<PullOutcome>): Promise<PullOutcome> | "busy" {
    if (this.running.has(key.common)) return "busy";
    const controller = new AbortController();
    const done = work(controller.signal).finally(() => { this.running.delete(key.common); this.changed?.(); });
    this.running.set(key.common, { top: key.top, controller, done });
    this.changed?.();
    return done;
  }
  async quit(): Promise<void> {
    const items = [...this.running.values()];
    for (const item of items) item.controller.abort();
    await Promise.allSettled(items.map(item => item.done));
  }
}
