import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, readFile, readlink } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const { bounded }: typeof import("./harness") = await import(new URL("./harness.ts", import.meta.url).href);
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
async function tree(path: string): Promise<unknown> {
  try {
    const info = await lstat(path);
    const meta = { mode: info.mode, ino: info.ino, dev: info.dev };
    if (info.isSymbolicLink()) return { ...meta, link: await readlink(path) };
    if (info.isDirectory()) return { ...meta, children: await Promise.all((await readdir(path)).sort().map(async name => [name, await tree(join(path, name))])) };
    if (!info.isFile()) return { ...meta, kind: info.isFIFO() ? "fifo" : info.isSocket() ? "socket" : "other" };
    // Open non-blocking without following links so a FIFO swapped in after lstat cannot block a libuv thread.
    const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    try {
      const opened = await handle.stat();
      if (!opened.isFile()) return { ...meta, kind: opened.isFIFO() ? "fifo" : opened.isSocket() ? "socket" : "other" };
      return { ...meta, hash: hash(await handle.readFile()) };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw error;
  }
}
async function key(path: string, toml: boolean): Promise<string> {
  let bytes: string;
  try { bytes = await readFile(path, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent-file"; throw error; }
  if (!toml) {
    const servers = JSON.parse(bytes).mcpServers;
    return hash(JSON.stringify(servers && Object.hasOwn(servers, "doan") ? { present: true, value: servers.doan } : { present: false }));
  }
  // Parse TOML rather than matching headers: quoted keys and nested tables are valid.
  // Only the selected key's digest leaves the subprocess; no config is logged.
  const result = await promisify(execFile)("python3.12", ["-c", 'import hashlib,json,sys,tomllib\nwith open(sys.argv[1],"rb") as f: servers=tomllib.load(f).get("mcp_servers",{}); v={"present":"doan" in servers,"value":servers.get("doan")}\nprint(hashlib.sha256(json.dumps(v,sort_keys=True,separators=(",",":")).encode()).hexdigest())', path], { timeout: 5_000, killSignal: "SIGKILL" });
  return result.stdout.trim();
}
// The whole MCP server table, not only the `doan` entry: MCP connector probes must show that the person's own
// terminal servers (and their names, which share Codex keyring accounts) are untouched.
async function servers(path: string, toml: boolean): Promise<string> {
  let bytes: string;
  try { bytes = await readFile(path, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent-file"; throw error; }
  if (!toml) return hash(JSON.stringify(JSON.parse(bytes).mcpServers ?? null));
  const result = await promisify(execFile)("python3.12", ["-c", 'import hashlib,json,sys,tomllib\nwith open(sys.argv[1],"rb") as f: v=tomllib.load(f).get("mcp_servers")\nprint(hashlib.sha256(json.dumps(v,sort_keys=True,separators=(",",":")).encode()).hexdigest())', path], { timeout: 5_000, killSignal: "SIGKILL" });
  return result.stdout.trim();
}
// The person's Claude Code rewrites settings.json on its own, so only the `Bash(doan …)` allow rules agent setup merges
// in are compared; every rule text Doan has written starts that way.
async function claudeAllow(path: string): Promise<string> {
  let bytes: string;
  try { bytes = await readFile(path, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent-file"; throw error; }
  let allow: unknown;
  try { allow = JSON.parse(bytes)?.permissions?.allow; } catch { return "unparsable"; }
  return hash(JSON.stringify(Array.isArray(allow) ? allow.filter(rule => typeof rule === "string" && rule.startsWith("Bash(doan ")).sort() : null));
}
// Names only: another copy of the app (an unisolated dev run, say) shows up as a new `doan*` folder, and
// hashing the folders' contents could outlast the snapshot bound.
async function siblings(support: string): Promise<string> {
  try { return hash(JSON.stringify((await readdir(support)).filter(name => /^doan/i.test(name)).sort())); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent"; throw error; }
}
// Agents and judges run on the person's sign-ins, so a token refresh by them or another session rewrites these in place:
// only presence and kind are compared, and nothing is read.
const AUTH_FILES = [".claude/.credentials.json", ".codex/auth.json", ".copilot/config.json", ".copilot/settings.json",
  ".local/bin/agy", ".config/gh/hosts.yml", ".gemini/antigravity-cli", ".gemini/config"];
async function kind(path: string): Promise<string> {
  try { const info = await lstat(path); return info.isSymbolicLink() ? "link" : info.isDirectory() ? "directory" : info.isFile() ? "file" : "other"; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent"; throw error; }
}
// Parses `security dump-keychain` without -d: attributes only, no secrets.
export function keychainItems(dump: string): { service: string | undefined; account: string | undefined; modified: string | undefined }[] {
  return dump.split(/^keychain: /m).filter(Boolean).map(block => ({ service: block.match(/"svce"<blob>="([^"]*)"/)?.[1],
    account: block.match(/"acct"<blob>="([^"]*)"/)?.[1], modified: block.match(/"mdat"<timedate>=\S+\s+"([^"\\]*)/)?.[1] }));
}
// A provider item's modification date moves on every token refresh, so only a doan item's is compared.
export function keychainState(dump: string): string[] {
  return keychainItems(dump).flatMap(({ service = "", account, modified }) => {
    if (/^doan/i.test(service)) return [[service, account, modified].join("|")];
    return /claude|codex|gemini|antigravity|copilot|gh:/i.test(service) ? [[service, account].join("|")] : [];
  }).sort();
}
async function dumpKeychain(): Promise<string> {
  return (await promisify(execFile)("security", ["dump-keychain"], { timeout: 5_000, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 })).stdout;
}
async function keychain(): Promise<string> {
  let dump: string;
  try { dump = await dumpKeychain(); }
  catch (error) { return `unavailable:${(error as NodeJS.ErrnoException).code ?? "error"}`; }
  return hash(JSON.stringify(keychainState(dump)));
}
// Codex keys MCP tokens by `<server name>|<URL hash>`, not by profile, so a Doan server named like a terminal one would
// share the person's token. Account names only, without modification dates: a terminal token refresh is not a change.
export async function codexMcpAccounts(): Promise<string[] | string> {
  let dump: string;
  try { dump = await dumpKeychain(); }
  catch (error) { return `unavailable:${(error as NodeJS.ErrnoException).code ?? "error"}`; }
  return keychainItems(dump).filter(item => item.service === "Codex MCP Credentials").map(item => item.account ?? "").sort();
}
// Every userData entry the app writes; real-state.test.ts fails when main joins a name to userData that is missing here.
export const USER_DATA = ["folders.json", "auto-folders.json", "runtime.json", "conversation-runtime.json", "onboarding.json", "ui-state.json", "preferences.json", "canvas-seen.json", "star-prompt.json",
  "agent-setup.json", "mcp-connectors.json", "mcp-connectors-pending.json", "thumbnails", "sessions.jsonl", "conversations", "attachments", "agent-auth",
  "agent-runtimes", "terminal", "gpu.log"];
// Legacy runtimes can be large. Metadata captures their removal without hashing their contents.
const METADATA_ONLY = new Set(["agent-runtimes"]);
async function metaTree(path: string): Promise<unknown> {
  try {
    const info = await lstat(path);
    const meta = { mode: info.mode, ino: info.ino, dev: info.dev, size: info.size, mtimeMs: info.mtimeMs };
    if (info.isSymbolicLink()) return { ...meta, link: await readlink(path) };
    if (info.isDirectory()) return { ...meta, children: await Promise.all((await readdir(path)).sort().map(async name => [name, await metaTree(join(path, name))])) };
    return meta;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw error;
  }
}
async function snapshot(): Promise<Record<string, string>> {
  const home = homedir();
  const result: Record<string, string> = {};
  // Agent setup (app/src/main/agentSetup) writes these when a packaged app in Applications launches.
  const agentSetup = [join(home, ".local/share/doan"), "/usr/local/bin/doan", join(home, ".codex/rules/doan.rules"), join(home, ".gemini/config/skills/doan")];
  const support = join(home, "Library/Application Support");
  for (const path of new Set([join(home, ".local/bin/doan"), join(home, ".agents/skills/doan"), join(home, ".claude/skills/doan"), ...agentSetup,
    ...(process.env.CLAUDE_CONFIG_DIR ? [join(process.env.CLAUDE_CONFIG_DIR, "skills/doan")] : []),
    ...USER_DATA.filter(name => !METADATA_ONLY.has(name)).map(name => join(support, "doan", name))])) result[path] = hash(JSON.stringify(await tree(path)));
  for (const name of METADATA_ONLY) result[`${join(support, "doan", name)}:meta`] = hash(JSON.stringify(await metaTree(join(support, "doan", name))));
  result[`${join(support, "doan*")}:names`] = await siblings(support);
  for (const path of new Set([join(home, ".claude/settings.json"), ...(process.env.CLAUDE_CONFIG_DIR ? [join(process.env.CLAUDE_CONFIG_DIR, "settings.json")] : [])]))
    result[`${path}:permissions.allow(doan)`] = await claudeAllow(path);
  const grokAuth = [join(home, ".grok/auth.json"), ...(process.env.GROK_HOME ? [join(process.env.GROK_HOME, "auth.json")] : [])];
  for (const path of new Set([...AUTH_FILES.map(rel => join(home, rel)), ...grokAuth])) result[`${path}:kind`] = await kind(path);
  result["keychain:provider-items"] = await keychain();
  result["keychain:codex-mcp-accounts"] = hash(JSON.stringify(await codexMcpAccounts()));
  for (const path of new Set([join(home, ".claude.json"), ...(process.env.CLAUDE_CONFIG_DIR ? [join(process.env.CLAUDE_CONFIG_DIR, ".claude.json")] : [])])) {
    result[`${path}:mcpServers.doan`] = await key(path, false);
    result[`${path}:mcpServers`] = await servers(path, false);
  }
  for (const path of new Set([join(home, ".codex/config.toml"), ...(process.env.CODEX_HOME ? [join(process.env.CODEX_HOME, "config.toml")] : [])])) {
    result[`${path}:mcp_servers.doan`] = await key(path, true);
    result[`${path}:mcp_servers`] = await servers(path, true);
  }
  return result;
}
export async function assertRealState(before: Record<string, string>): Promise<void> {
  const after = await realState();
  assert.deepEqual(after, before, "real onboarding state changed");
  for (const path of Object.keys(before)) console.log(`real-state: unchanged ${path}`);
}

export function realState(): Promise<Record<string, string>> {
  return bounded(snapshot(), 10_000, "real-state snapshot");
}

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

// Keys from realState() are a path, optionally followed by `:<what was compared>`; `keychain:` keys carry none.
// A `<dir>/doan*:names` key compares the names in `<dir>`, so it points at that folder.
export function keyPath(key: string): string | undefined {
  if (!key.startsWith("/")) return undefined;
  const path = key.replace(/:[^/]*$/, "");
  return key.endsWith(":names") ? dirname(path) : path;
}

const subjectName = (subject: Subject) => "path" in subject ? subject.path : `Keychain item ${subject.keychainItem}`;
const subjectWhen = (subject: Subject) => subject.modifiedMs === undefined ? "" : ` changed at ${new Date(subject.modifiedMs).toISOString()}`;

function isAppStatePath(path: string): boolean {
  const userData = join(homedir(), "Library/Application Support/doan");
  return path === userData || path.startsWith(`${userData}/`);
}

export function judgeRealState(facts: RealStateFacts): RealStateVerdict {
  const { startMs, endMs } = facts.window;
  const failed: string[] = [];
  const undetermined: string[] = [];
  for (const key of changedKeys(facts.before, facts.after)) {
    const path = keyPath(key);
    const subjects = facts.subjects?.[key] ?? (path ? [{ path }] : []);
    // A difference nothing can be attributed to is never taken as another process's change.
    if (subjects.length === 0) { failed.push(`${key}: changed with no path or Keychain item to attribute it to`); continue; }
    const appOwned = subjects.every(subject => "path" in subject && isAppStatePath(subject.path));
    if (subjects.every(subject => subject.modifiedMs !== undefined && (subject.modifiedMs < startMs || subject.modifiedMs > endMs))) {
      undetermined.push(`${key}: ${subjects.map(s => subjectName(s) + subjectWhen(s)).join(", ")}, outside the run window`);
    } else if (facts.userAppPid !== undefined && appOwned) {
      undetermined.push(`${key}: ${subjects.map(subjectName).join(", ")} changed while /Applications/Doan.app (pid ${facts.userAppPid}) was running`);
    } else {
      failed.push(`${key}: ${subjects.map(subjectName).join(", ")} changed during the run`);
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

async function keychainDump(): Promise<string> {
  try { return await dumpKeychain(); } catch { return ""; }
}

const INSTALLED_DOAN_EXE = "/Applications/Doan.app/Contents/MacOS/Doan";

// Only the installed /Applications/Doan.app on the person's own profile counts, never dist or isolated copies.
export function installedDoanPids(psOutput: string): number[] {
  return psOutput.split("\n").flatMap(line => {
    const match = line.trim().match(/^(\d+)\s+(.+)$/);
    if (!match) return [];
    const pid = Number(match[1]);
    const cmd = match[2]!;
    if (cmd !== INSTALLED_DOAN_EXE && !(cmd.startsWith(`${INSTALLED_DOAN_EXE} `) && !/\s--user-data-dir=/.test(cmd))) return [];
    return [pid];
  });
}

async function userApps(): Promise<number[]> {
  const { stdout } = await promisify(execFile)("ps", ["-axo", "pid=,command="], { timeout: 5_000 });
  return installedDoanPids(stdout);
}

export interface RealStateWindow { userAppPid: number | null; compare(): Promise<RealStateVerdict> }
export interface RealStateDeps {
  realState?: typeof realState;
  keychainDump?: typeof keychainDump;
  userApps?: typeof userApps;
  observeSubjects?: typeof observeSubjects;
}

// Captures userAppPid at start only so a Doan.app launched mid-run never excuses a real-state change (POSTMORTEM 2026-11-14).
export async function beginRealStateWindow(deps: RealStateDeps = {}): Promise<RealStateWindow> {
  const readRealState = deps.realState ?? realState;
  const readKeychain = deps.keychainDump ?? keychainDump;
  const readUserApps = deps.userApps ?? userApps;
  const readSubjects = deps.observeSubjects ?? observeSubjects;
  const startedAt = Date.now();
  const before = await readRealState();
  const dumpBefore = await readKeychain();
  const userAppPid = (await readUserApps())[0] ?? null;
  return {
    userAppPid,
    async compare(): Promise<RealStateVerdict> {
      const after = await readRealState();
      const window = { startMs: startedAt, endMs: Date.now() };
      const changed = changedKeys(before, after);
      const subjects: Record<string, Subject[]> = await readSubjects(changed, window);
      const keychain = changed.filter(key => key.startsWith("keychain:"));
      if (keychain.length) { const items = keychainSubjects(dumpBefore, await readKeychain()); for (const key of keychain) subjects[key] = items; }
      return judgeRealState({ before, after, window, subjects, ...(userAppPid !== null && { userAppPid }) });
    },
  };
}
