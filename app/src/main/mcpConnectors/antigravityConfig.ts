import { randomUUID } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { removePlaintextFile } from "../agentAuth/storage";
import { readRegularFileSync } from "../regularFile";
import { relInside } from "../serve/path";

export const ANTIGRAVITY_USER_CONFIG_REL = ".gemini/config/mcp_config.json";
export const ANTIGRAVITY_PROFILE_CONFIG_REL = ".gemini/config/mcp_config.json";
export const ANTIGRAVITY_PROFILE_TOKENS_REL = ".gemini/antigravity-cli/mcp_oauth_tokens.json";
export const ANTIGRAVITY_APP_TOKENS_REL = ".gemini/antigravity/mcp_oauth_tokens.json";
export const ANTIGRAVITY_CLI_TOKENS_REL = ".gemini/antigravity-cli/mcp_oauth_tokens.json";

export type AntigravityMcpConfigState = "ok" | "missing" | "empty" | "invalid";
export type AntigravityMcpTransport = "http" | "stdio";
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
    const profileEntry = { ...entry };
    let url: string | undefined;
    // Drop unusable URL fields from the copied config too, so agy can use a valid alias or command.
    for (const key of ["url", "serverUrl", "httpUrl"]) {
      const value = entry[key];
      if (validHttpUrl(value)) url ??= value;
      else delete profileEntry[key];
    }
    if (url !== undefined) {
      servers.push({ name, transport: "http", target: url });
    } else if (nonBlankString(entry.command)) {
      const args = Array.isArray(entry.args) ? entry.args.filter(arg => typeof arg === "string") : [];
      servers.push({ name, transport: "stdio", target: [entry.command, ...args].join(" ") });
    } else {
      continue;
    }
    active.push([name, profileEntry]);
  }
  return { configState: servers.length ? "ok" : "empty", servers, activeServers: Object.fromEntries(active) };
}

export function buildProfileMcpConfig(parsed: ParsedAntigravityMcpConfig): string {
  return JSON.stringify({ mcpServers: parsed.activeServers });
}

export function pickAntigravityTokenSource({ app, cli }: { app: boolean; cli: boolean }): "app" | "cli" | null {
  if (app) return "app";
  return cli ? "cli" : null;
}

export function readAntigravityMcpConfig(configPath: string): ParsedAntigravityMcpConfig {
  let text: string;
  try {
    text = readRegularFileSync(configPath);
  } catch (error) {
    return emptyConfig(error instanceof Error && "code" in error && error.code === "ENOENT" ? "missing" : "invalid");
  }
  return parseAntigravityMcpConfig(text);
}

function profilePaths({ profileDir, userDataDir }: ClearAntigravityMcpProfileOptions) {
  const base = resolve(profileDir);
  const authRoot = join(resolve(userDataDir), "agent-auth");
  const profiles = join(authRoot, "profiles");
  if (dirname(base) !== profiles) throw new Error("Antigravity profile must be under agent-auth/profiles");
  const configPath = join(base, ANTIGRAVITY_PROFILE_CONFIG_REL);
  const tokensPath = join(base, ANTIGRAVITY_PROFILE_TOKENS_REL);
  // Check outer parents first, so even lstat on a descendant cannot follow a symlinked parent.
  for (const dir of [authRoot, profiles, base, join(base, ".gemini"), dirname(configPath), dirname(tokensPath)]) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error(`Unsafe symlinked or non-directory profile parent: ${dir}`);
  }
  return { authRoot, configPath, tokensPath };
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

function resolveTokenCandidate(candidatePath: string, realUserData: string): string | null {
  try {
    const real = realpathSync.native(candidatePath);
    if (relInside(realUserData, real) !== null) {
      throw new Error(`Antigravity MCP token source resolves inside userDataDir: ${candidatePath}`);
    }
    return statSync(real).isFile() ? real : null;
  } catch (error) {
    if (absent(error)) return null;
    throw error;
  }
}

export function clearAntigravityMcpProfile(options: ClearAntigravityMcpProfileOptions): void {
  const { authRoot, configPath, tokensPath } = profilePaths(options);
  removePlaintextFile(configPath, authRoot);
  removePlaintextFile(tokensPath, authRoot);
}

export function syncAntigravityMcpProfile(options: SyncAntigravityMcpProfileOptions): SyncAntigravityMcpProfileResult {
  const { realHome, userDataDir, enabled } = options;
  const { authRoot, configPath, tokensPath } = profilePaths(options);
  const parsed = enabled ? readAntigravityMcpConfig(antigravityUserConfigPath(realHome)) : null;
  if (parsed?.configState !== "ok") {
    removePlaintextFile(tokensPath, authRoot);
    writeProfileFileAtomic(configPath, authRoot, "{}");
    return { parsed, tokenSource: null };
  }

  mkdirSync(authRoot, { recursive: true, mode: 0o700 });
  const realUserData = realpathSync.native(userDataDir);
  const appReal = resolveTokenCandidate(join(realHome, ANTIGRAVITY_APP_TOKENS_REL), realUserData);
  const cliReal = appReal === null ? resolveTokenCandidate(join(realHome, ANTIGRAVITY_CLI_TOKENS_REL), realUserData) : null;
  const tokenSource = pickAntigravityTokenSource({ app: appReal !== null, cli: cliReal !== null });
  const target = appReal ?? cliReal;

  if (target === null) removePlaintextFile(tokensPath, authRoot);
  else replaceSymlinkAtomic(target, tokensPath, authRoot);
  writeProfileFileAtomic(configPath, authRoot, buildProfileMcpConfig(parsed));
  return { parsed, tokenSource };
}
