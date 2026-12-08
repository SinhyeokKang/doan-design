import type { McpSnapshot } from "./mcpConnectors/service";

// Exposes endpoint identity without URL authentication, queries or fragments.
function publicEndpoint(value: string): string {
  try { const url = new URL(value); url.username = ""; url.password = ""; url.search = ""; url.hash = ""; return url.href; }
  catch { return "Unavailable endpoint"; }
}

// Keeps connector readiness while withholding URL authentication fields.
export function publicConnectorFacts(snapshot: McpSnapshot | null) {
  if (!snapshot) return null;
  return { ...snapshot, servers: snapshot.servers.map(server => ({ ...server, url: publicEndpoint(server.url) })),
    antigravity: { ...snapshot.antigravity, servers: snapshot.antigravity.servers.map(server => ({ ...server, target: publicEndpoint(server.target) })) } };
}
