// How a provider names a tool of the app's control server. Cards and recorded calls both read it from here.
export const CONTROL_SERVER = "__doan_control";
// A Codex card's summary names the server by its display label (app/src/main/mcpConnectors/codexApproval.ts).
export const CODEX_CONTROL_LABEL = "Doan";
// Claude Code names an MCP tool mcp__<server>__<tool>; for the control server the server part starts with an underscore.
export const CLAUDE_CONTROL_PREFIX = `mcp__${CONTROL_SERVER}__`;

// Strip only the exact control prefix. A wrong-count prefix such as `mcp__doan_control__x`
// stays whole so it is never mistaken for a real control call.
export function stripControlPrefix(name: string): string {
  return name.startsWith(CLAUDE_CONTROL_PREFIX) ? name.slice(CLAUDE_CONTROL_PREFIX.length) : name;
}
