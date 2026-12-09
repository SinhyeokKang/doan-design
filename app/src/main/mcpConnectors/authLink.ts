// Each MCP server authorizes on its own host, so unlike claudeLink the host is not checked: the link must be an https
// PKCE code request that returns to the CLI's own loopback listener.
export function mcpAuthLink(raw: string): string | null {
  if (raw.length > 16384 || /\s/.test(raw) || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  const one = (name: string) => url.searchParams.getAll(name).length === 1 ? url.searchParams.get(name) ?? "" : "";
  const redirect = URL.canParse(one("redirect_uri")) ? new URL(one("redirect_uri")) : null;
  const port = Number(redirect?.port);
  // An empty user info ("https://@host") parses to empty fields, so the raw authority is checked too, as names.ts does.
  if (url.protocol !== "https:" || url.username || url.password || /^https:\/\/[^/?#]*@/i.test(raw) || url.hash || raw.includes("#") ||
      one("response_type") !== "code" || !/^\S{1,512}$/.test(one("code_challenge")) ||
      !redirect || redirect.protocol !== "http:" || (redirect.hostname !== "localhost" && redirect.hostname !== "127.0.0.1") ||
      !Number.isInteger(port) || port < 1024 || port > 65535 || redirect.pathname !== "/callback" || redirect.username || redirect.password) return null;
  return raw;
}

// `grok mcp login <name>` prints its prompt and then the link on stderr. Only a finished line is read: stderr arrives in
// pieces, and a link cut short could still pass the checks.
export function grokMcpLink(name: string, stderr: string): string | null {
  const lines = stderr.split("\n");
  const at = lines.findIndex(line => line.trim() === `Open this URL to sign in to MCP '${name}':`);
  if (at === -1 || at + 2 > lines.length - 1) return null;
  return mcpAuthLink(lines[at + 1]!.trim());
}
