import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, readlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const { bounded }: typeof import("./harness") = await import(new URL("./harness.ts", import.meta.url).href);
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
async function tree(path: string): Promise<unknown> {
  try {
    const info = await lstat(path);
    const meta = { mode: info.mode, ino: info.ino, dev: info.dev };
    if (info.isSymbolicLink()) return { ...meta, link: await readlink(path) };
    if (info.isDirectory()) return { ...meta, children: await Promise.all((await readdir(path)).sort().map(async name => [name, await tree(join(path, name))])) };
    return { ...meta, hash: hash(await readFile(path)) };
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
