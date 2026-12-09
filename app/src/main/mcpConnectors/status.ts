import type { McpFacts } from "./state";

// null: unreadable, shown as Couldn’t check rather than guessed.

// `claude mcp get <name>` has no JSON option. An unknown name exits 1; a registered one prints a block headed
// `<name>:` whose Status line says whether its sign-in works (the command also health-checks the server).
export function parseClaudeMcpGet(name: string, output: string, exitCode: number): McpFacts | null {
  if (exitCode === 1) return output.trim().startsWith(`No MCP server named "${name}".`) ? { registered: false } : null;
  const lines = output.split("\n").map(line => line.trim());
  if (exitCode !== 0 || lines[0] !== `${name}:`) return null;
  const status = lines.find(line => line.startsWith("Status:"))?.slice("Status:".length).trim();
  if (status === "✔ Connected") return { registered: true, authenticated: true };
  if (status === "! Needs authentication") return { registered: true, authenticated: false };
  return null;
}

// The URL of a registered server's `claude mcp get <name>` block (exit 0, headed `<name>:`), whatever its Status
// line says. null: no such block or no URL line (a stdio server).
export function claudeMcpGetUrl(name: string, output: string): string | null {
  const lines = output.split("\n").map(line => line.trim());
  if (lines[0] !== `${name}:`) return null;
  return lines.find(line => line.startsWith("URL:"))?.slice("URL:".length).trim() || null;
}

// A server a provider's list names. url is null for one that is not a remote server (a stdio command); authenticated
// is null when its status says neither signed in nor signed out.
export interface ListedServer { name: string; url: string | null; authenticated: boolean | null }

// `claude mcp list` also holds claude.ai connectors and the person's own servers, so only doan- lines are read. A doan-
// line in another shape makes the whole list unreadable, so a sign-out never skips one of Doan's servers silently.
export function parseClaudeMcpList(output: string, exitCode: number): ListedServer[] | null {
  if (exitCode !== 0) return null;
  const servers: ListedServer[] = [];
  for (const line of output.split("\n").map(text => text.trim())) {
    if (!line.startsWith("doan-")) continue;
    const found = /^(doan-[a-z0-9][a-z0-9-]*): (https:\/\/\S+) \(HTTP\) - (\S.*)$/.exec(line);
    if (!found) return null;
    const status = found[3]!.trim();
    servers.push({ name: found[1]!, url: found[2]!, authenticated: status === "✔ Connected" ? true : status === "! Needs authentication" ? false : null });
  }
  return servers;
}

// `codex mcp list --json`: every registered server with its URL and auth_status. authenticated is null for a status Doan
// does not know (bearer tokens, unsupported), which reads as Couldn’t check rather than as signed out.
export function codexMcpServers(text: string): ListedServer[] | null {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(value)) return null;
  const servers: ListedServer[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null || typeof item.name !== "string" || !item.name) return null;
    const url = typeof item.transport === "object" && item.transport !== null && typeof item.transport.url === "string" ? item.transport.url : null;
    servers.push({ name: item.name, url, authenticated: item.auth_status === "o_auth" ? true : item.auth_status === "not_logged_in" ? false : null });
  }
  return servers;
}

// `grok mcp list --json`: every registered server with its URL. It says nothing about sign-in, so authenticated is always
// null; grokMcpDoctor reads that. Doan registers only URL servers, so a server with none (a stdio command) is unreadable.
export function grokMcpServers(text: string): ListedServer[] | null {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(value)) return null;
  const servers: ListedServer[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null || typeof item.name !== "string" || !item.name || typeof item.url !== "string") return null;
    servers.push({ name: item.name, url: item.url, authenticated: null });
  }
  return servers;
}

export interface GrokRun { stdout: string; stderr: string; code: number | null }

// Grok reports no auth state, only a failed handshake whose detail names the cause: "Auth required" with no token,
// "Auth error" with one it cannot use. Any other failure (network, server, a new wording) is unreadable.
const AUTH_FAILURE = /\bAuth (?:required|error)\b/;

// `grok mcp doctor <name> --json` starts that server alone and reports one entry: healthy (exit 0) or failing (exit 1).
// An unknown name prints nothing on stdout and says so on stderr.
export function grokMcpDoctor(name: string, run: GrokRun): McpFacts | null {
  if (run.code === 1 && !run.stdout.trim()) return run.stderr.trim().split("\n")[0] === `MCP server '${name}' not found.` ? { registered: false } : null;
  let value: unknown;
  try { value = JSON.parse(run.stdout); } catch { return null; }
  if (typeof value !== "object" || value === null || !("servers" in value) || !Array.isArray(value.servers) || value.servers.length !== 1) return null;
  const server: unknown = value.servers[0];
  if (typeof server !== "object" || server === null || !("name" in server) || server.name !== name || !("healthy" in server) || !("checks" in server) || !Array.isArray(server.checks)) return null;
  if (server.healthy === true) return run.code === 0 ? { registered: true, authenticated: true } : null;
  if (server.healthy !== false || run.code !== 1) return null;
  const failed = server.checks.filter((check: unknown) => typeof check !== "object" || check === null || !("passed" in check) || check.passed !== true);
  const auth = failed.length === 1 && typeof failed[0] === "object" && failed[0] !== null && failed[0].label === "handshake failed" &&
    typeof failed[0].detail === "string" && AUTH_FAILURE.test(failed[0].detail);
  return auth ? { registered: true, authenticated: false } : null;
}

// One server's status: the list says whether it is registered, and only then its doctor whether it is signed in.
export function grokMcpStatus(name: string, list: { stdout: string; code: number | null }, doctor: GrokRun | null): McpFacts | null {
  const servers = list.code === 0 ? grokMcpServers(list.stdout) : null;
  if (!servers) return null;
  if (!servers.some(server => server.name === name)) return { registered: false };
  const facts = doctor && grokMcpDoctor(name, doctor);
  return facts?.registered ? facts : null;
}
