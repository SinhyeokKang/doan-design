import { readRegularFileSync } from "../regularFile";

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

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function emptyConfig(configState: "missing" | "invalid"): ParsedAntigravityMcpConfig {
  return { configState, servers: [], activeServers: {} };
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
    const url = [entry.url, entry.serverUrl, entry.httpUrl].find(nonBlankString);
    if (url !== undefined) {
      servers.push({ name, transport: "http", target: url });
    } else if (nonBlankString(entry.command)) {
      const args = Array.isArray(entry.args) ? entry.args.filter(arg => typeof arg === "string") : [];
      servers.push({ name, transport: "stdio", target: [entry.command, ...args].join(" ") });
    } else {
      continue;
    }
    active.push([name, entry]);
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
