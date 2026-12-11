import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeSync,
} from "node:fs";
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { ANTIGRAVITY_MCP_REUSE_MARKER } from "../agentAuth/fence";
import { validAuthId } from "../agentAuth/metadata";
import { removePlaintextFile } from "../agentAuth/storage";
import { readRegularFileNoFollowSync } from "../regularFile";
import { relInside } from "../serve/path";
import { PLATFORM, type Platform } from "../platform";

export const ANTIGRAVITY_USER_CONFIG_REL = ".gemini/config/mcp_config.json";
export const ANTIGRAVITY_PROFILE_CONFIG_REL = ".gemini/config/mcp_config.json";
export const ANTIGRAVITY_PROFILE_TOKENS_REL = ".gemini/antigravity-cli/mcp_oauth_tokens.json";
export const ANTIGRAVITY_APP_TOKENS_REL = ".gemini/antigravity/mcp_oauth_tokens.json";
export const ANTIGRAVITY_CLI_TOKENS_REL = ".gemini/antigravity-cli/mcp_oauth_tokens.json";

const MAX_CONFIG_BYTES = 16 * 1024 * 1024;
// macOS O_NOFOLLOW_ANY rejects symlinks at every path component, as in serve/server.ts; libuv reads the bit as something
// else on Windows, so it is 0 there.
const O_NOFOLLOW_ANY = PLATFORM === "darwin" ? 0x20000000 : 0;

export type AntigravityMcpConfigState = "ok" | "missing" | "empty" | "invalid";
export type AntigravityMcpTransport = "http";
export interface AntigravityMcpServerInfo {
  name: string;
  transport: AntigravityMcpTransport;
  target: string;
}
export interface AntigravityMcpSnapshot {
  enabled: boolean;
  configState: AntigravityMcpConfigState | null;
  servers: AntigravityMcpServerInfo[];
  configPath: string;
}

type ServerConfig = Record<string, unknown>;
// A real-HOME entry is copied into the profile only through these: the file is writable outside the Antigravity fence,
// so a field that can start a process (command, args, env, cwd) must not cross. The URL-server keys of agy 1.5.25's
// bundled MCP docs (url, legacy serverUrl, headers, disabled, variables, disabledTools), plus the httpUrl alias Doan lists.
const URL_SERVER_FIELDS = new Set(["url", "serverUrl", "httpUrl", "headers", "disabled", "disabledTools", "variables"]);
export interface ParsedAntigravityMcpConfig {
  configState: AntigravityMcpConfigState;
  servers: AntigravityMcpServerInfo[];
  activeServers: Record<string, ServerConfig>;
}

export interface SyncAntigravityMcpProfileOptions {
  profileDir: string;
  realHome: string;
  userDataDir: string;
  enabled: boolean;
  platform?: Platform;
}

export interface SyncAntigravityMcpProfileResult {
  parsed: ParsedAntigravityMcpConfig | null;
  tokenSource: "app" | "cli" | null;
}

export interface ClearAntigravityMcpProfileOptions {
  profileDir: string;
  userDataDir: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validHttpUrl(value: unknown): value is string {
  if (!nonBlankString(value)) return false;
  const protocol = URL.parse(value.trim())?.protocol;
  return protocol === "http:" || protocol === "https:";
}

function absent(error: unknown): boolean {
  const code = typeof error === "object" && error !== null ? (error as NodeJS.ErrnoException).code : undefined;
  return code === "ENOENT" || code === "ENOTDIR";
}

function emptyConfig(configState: "missing" | "invalid"): ParsedAntigravityMcpConfig {
  return { configState, servers: [], activeServers: {} };
}

export function antigravityUserConfigPath(realHome: string): string {
  return join(realHome, ANTIGRAVITY_USER_CONFIG_REL);
}

function normalizeJsonc(text: string): string {
  const parts: string[] = [];
  let start = text.startsWith("\uFEFF") ? 1 : 0;
  let inString = false;
  let previous = "";
  let pendingComma = -1;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (char === "\\") i++;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === " " || char === "\t" || char === "\r" || char === "\n") continue;

    const next = text[i + 1];
    if (char === "/" && (next === "/" || next === "*")) {
      // A comment separates tokens, so "tr/* comment */ue" must still fail JSON.parse.
      parts.push(text.slice(start, i), " ");
      if (next === "/") {
        i += 2;
        while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i++;
        i--;
      } else {
        const end = text.indexOf("*/", i + 2);
        if (end === -1) throw new SyntaxError("Unterminated block comment");
        i = end + 1;
      }
      start = i + 1;
      continue;
    }

    if (pendingComma >= 0 && (char === "]" || char === "}")) parts[pendingComma] = "";
    pendingComma = -1;
    if (char === "," && previous && previous !== "[" && previous !== "{" && previous !== ",") {
      parts.push(text.slice(start, i), ",");
      pendingComma = parts.length - 1;
      start = i + 1;
    }
    if (char === '"') inString = true;
    previous = char ?? "";
  }
  parts.push(text.slice(start));
  return parts.join("");
}

export function parseAntigravityMcpConfig(text: string | null): ParsedAntigravityMcpConfig {
  if (text === null) return emptyConfig("missing");
  let doc: unknown;
  try { doc = JSON.parse(normalizeJsonc(text)); } catch { return emptyConfig("invalid"); }
  if (!isObject(doc) || !isObject(doc.mcpServers)) return emptyConfig("invalid");

  const servers: AntigravityMcpServerInfo[] = [];
  const active: [string, ServerConfig][] = [];
  for (const [name, entry] of Object.entries(doc.mcpServers)) {
    if (!isObject(entry) || entry.disabled === true) continue;
    // Only URL_SERVER_FIELDS, so never a stdio server or a URL entry's command. Unusable URL fields go too, so agy can
    // use a valid alias.
    const profileEntry = Object.fromEntries(Object.entries(entry).filter(([key]) => URL_SERVER_FIELDS.has(key)));
    let url: string | undefined;
    for (const key of ["url", "serverUrl", "httpUrl"]) {
      const value = entry[key];
      if (validHttpUrl(value)) url ??= value;
      else delete profileEntry[key];
    }
    if (url === undefined) continue;
    servers.push({ name, transport: "http", target: url });
    active.push([name, profileEntry]);
  }
  return { configState: servers.length ? "ok" : "empty", servers, activeServers: Object.fromEntries(active) };
}

export function buildProfileMcpConfig(parsed: ParsedAntigravityMcpConfig): string {
  return JSON.stringify({ mcpServers: parsed.activeServers });
}

// The setting merge every agy launch runs on the profile copy (providers.ts): created empty when absent, and a copy an
// earlier build wrote with a stdio server or other fields is cut down to what a sync writes now, before agy reads it.
// Doan's own texts ("", the reset "{}" and a current sync, which this leaves unchanged) stay as they are.
export function mergeProfileMcpConfig(current: string | null): string | null {
  if (current === null) return "";
  const parsed = parseAntigravityMcpConfig(current);
  if (parsed.configState === "invalid") return current.trim() === "" || current === "{}" ? null : "{}";
  const next = buildProfileMcpConfig(parsed);
  return next === current ? null : next;
}

export function pickAntigravityTokenSource({ app, cli }: { app: boolean; cli: boolean }): "app" | "cli" | null {
  if (app) return "app";
  return cli ? "cli" : null;
}

function resolveOutsideUserData(path: string, realUserData: string): string {
  const real = realpathSync.native(path);
  if (relInside(realUserData, real) !== null) {
    throw new Error(`Antigravity MCP path resolves inside userDataDir: ${path}`);
  }
  return real;
}

function resolveUserDataDir(userDataDir: string): string {
  try { return realpathSync.native(userDataDir); }
  catch (error) {
    // First sync can run before Doan has created userData.
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return resolve(userDataDir);
    throw error;
  }
}

function readResolvedConfig(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | O_NOFOLLOW_ANY);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_CONFIG_BYTES) throw new Error("Invalid Antigravity MCP config file");
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    // Read at most the observed size even if the file grows after fstat.
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    return bytes.toString("utf8", 0, offset);
  } finally { closeSync(fd); }
}

export function readAntigravityMcpConfig(configPath: string, userDataDir: string): ParsedAntigravityMcpConfig {
  let text: string;
  try {
    const path = resolveOutsideUserData(configPath, resolveUserDataDir(userDataDir));
    text = readResolvedConfig(path);
  } catch (error) {
    return emptyConfig(error instanceof Error && "code" in error && error.code === "ENOENT" ? "missing" : "invalid");
  }
  return parseAntigravityMcpConfig(text);
}

function assertSafeProfileDirectory(dir: string): void {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error(`Unsafe symlinked or non-directory profile parent: ${dir}`);
}

function profileRoot({ profileDir, userDataDir }: ClearAntigravityMcpProfileOptions) {
  const base = resolve(profileDir);
  const authRoot = join(resolve(userDataDir), "agent-auth");
  const profiles = join(authRoot, "profiles");
  if (dirname(base) !== profiles) throw new Error("Antigravity profile must be under agent-auth/profiles");
  const name = basename(base);
  if (name !== "antigravity" && !(name.startsWith("antigravity-") && validAuthId(name))) throw new Error("Invalid Antigravity profile name");
  for (const dir of [authRoot, profiles, base]) assertSafeProfileDirectory(dir);
  return { authRoot, base, markerPath: join(base, ANTIGRAVITY_MCP_REUSE_MARKER) };
}

function profilePaths(options: ClearAntigravityMcpProfileOptions) {
  const root = profileRoot(options), { base } = root;
  return {
    ...root, geminiDir: join(base, ".gemini"), configPath: join(base, ANTIGRAVITY_PROFILE_CONFIG_REL),
    tokensPath: join(base, ANTIGRAVITY_PROFILE_TOKENS_REL),
  };
}

// Absence, or a marker that is not this connection's (other contents, a link, a special file, an unsafe parent), is no
// opt-in. Any other read failure throws: a passing EACCES or EMFILE must not read as the person turning reuse off.
export function hasAntigravityMcpOptIn(options: ClearAntigravityMcpProfileOptions, connectionId: string): boolean {
  try {
    const { markerPath } = profileRoot(options);
    return readRegularFileNoFollowSync(markerPath, 129).toString("utf8") === `${connectionId}\n`;
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code === undefined || code === "ELOOP" || absent(error)) return false;
    throw error;
  }
}

export function writeAntigravityMcpOptIn(options: ClearAntigravityMcpProfileOptions, connectionId: string): void {
  const { authRoot, markerPath } = profileRoot(options);
  writeProfileFileAtomic(markerPath, authRoot, `${connectionId}\n`);
}

function writeProfileFileAtomic(path: string, authRoot: string, text: string): void {
  mkdirSync(authRoot, { recursive: true, mode: 0o700 });
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = join(authRoot, `.mcp-config-${randomUUID()}.tmp`);
  try {
    const fd = openSync(temp, "wx", 0o600);
    const bytes = Buffer.from(text, "utf8");
    try {
      if (writeSync(fd, bytes) !== bytes.length) throw new Error("Incomplete write");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) removePlaintextFile(path, authRoot);
    renameSync(temp, path);
  } catch (error) {
    try { rmSync(temp, { force: true }); } catch { /* Best-effort cleanup of temp file. */ }
    throw error;
  }
}

function replaceSymlinkAtomic(target: string, linkPath: string, authRoot: string): void {
  const existing = lstatSync(linkPath, { throwIfNoEntry: false });
  if (existing?.isSymbolicLink() && readlinkSync(linkPath) === target) return;
  mkdirSync(dirname(linkPath), { recursive: true, mode: 0o700 });
  const temp = join(authRoot, `.mcp-tokens-${randomUUID()}.tmp`);
  try {
    symlinkSync(target, temp);
    if (existing?.isDirectory()) removePlaintextFile(linkPath, authRoot);
    renameSync(temp, linkPath);
  } catch (error) {
    try { rmSync(temp, { force: true }); } catch { /* Best-effort cleanup of temp symlink. */ }
    throw error;
  }
}

function replaceHardLinkAtomic(target: string, linkPath: string, authRoot: string): void {
  // bigint: a Windows file ID is 64-bit, past Number's exact range.
  const existing = lstatSync(linkPath, { bigint: true, throwIfNoEntry: false }), wanted = statSync(target, { bigint: true });
  if (existing?.isFile() && existing.dev === wanted.dev && existing.ino === wanted.ino) return;
  mkdirSync(dirname(linkPath), { recursive: true, mode: 0o700 });
  const temp = join(authRoot, `.mcp-tokens-${randomUUID()}.tmp`);
  try {
    linkSync(target, temp);
    if (existing?.isDirectory()) removePlaintextFile(linkPath, authRoot);
    renameSync(temp, linkPath);
  } catch (error) {
    try { rmSync(temp, { force: true }); } catch { /* Best-effort cleanup of temp link. */ }
    throw error;
  }
}

function resolveTokenCandidate(candidatePath: string, realUserData: string): string | null {
  try {
    const real = resolveOutsideUserData(candidatePath, realUserData);
    return statSync(real).isFile() ? real : null;
  } catch (error) {
    if (absent(error)) return null;
    throw error;
  }
}

function cleanProfileEntries({ authRoot, configPath, tokensPath, markerPath, geminiDir }: ReturnType<typeof profilePaths>, resetConfig: boolean): void {
  const errors: unknown[] = [];
  for (const path of resetConfig ? [tokensPath, configPath] : [markerPath, tokensPath, configPath]) {
    try {
      if (path !== markerPath) {
        assertSafeProfileDirectory(geminiDir);
        assertSafeProfileDirectory(dirname(path));
      }
      if (path === configPath && resetConfig) writeProfileFileAtomic(path, authRoot, "{}");
      else removePlaintextFile(path, authRoot);
    } catch (error) { errors.push(error); }
  }
  if (errors.length > 1) throw new AggregateError(errors, "Could not clean Antigravity MCP profile entries");
  if (errors.length === 1) throw errors[0];
}

export function clearAntigravityMcpProfile(options: ClearAntigravityMcpProfileOptions): void {
  cleanProfileEntries(profilePaths(options), false);
}

export function syncAntigravityMcpProfile(options: SyncAntigravityMcpProfileOptions): SyncAntigravityMcpProfileResult {
  const { realHome, userDataDir, enabled } = options;
  const paths = profilePaths(options);
  const parsed = enabled ? readAntigravityMcpConfig(antigravityUserConfigPath(realHome), userDataDir) : null;
  if (parsed?.configState !== "ok") {
    cleanProfileEntries(paths, true);
    return { parsed, tokenSource: null };
  }

  const { authRoot, configPath, tokensPath, geminiDir } = paths;
  assertSafeProfileDirectory(geminiDir);
  assertSafeProfileDirectory(dirname(configPath));
  assertSafeProfileDirectory(dirname(tokensPath));
  mkdirSync(authRoot, { recursive: true, mode: 0o700 });
  const realUserData = realpathSync.native(userDataDir);
  const appReal = resolveTokenCandidate(join(realHome, ANTIGRAVITY_APP_TOKENS_REL), realUserData);
  const cliReal = appReal === null ? resolveTokenCandidate(join(realHome, ANTIGRAVITY_CLI_TOKENS_REL), realUserData) : null;
  const tokenSource = pickAntigravityTokenSource({ app: appReal !== null, cli: cliReal !== null });
  const target = appReal ?? cliReal;

  if (target === null) removePlaintextFile(tokensPath, authRoot);
  // A Windows file symlink needs administrator rights or Developer Mode. A hard link behaves as the macOS symlink: agy's
  // in-place writes reach the user's file, and a save by rename replaces the link, whose refreshed token the next turn
  // start drops. Only where no hard link can be made (another volume) is the token copied each turn.
  else if ((options.platform ?? PLATFORM) === "win32") {
    try { replaceHardLinkAtomic(target, tokensPath, authRoot); }
    catch { writeProfileFileAtomic(tokensPath, authRoot, readRegularFileNoFollowSync(target, MAX_CONFIG_BYTES).toString("utf8")); }
  }
  else replaceSymlinkAtomic(target, tokensPath, authRoot);
  writeProfileFileAtomic(configPath, authRoot, buildProfileMcpConfig(parsed));
  return { parsed, tokenSource };
}
