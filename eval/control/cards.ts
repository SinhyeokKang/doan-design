import { CODEX_CONTROL_LABEL, CONTROL_SERVER, stripControlPrefix } from "./control-server.ts";

// A permission card is answered from the scenario's tool policy alone.
export interface ToolPolicy { allowedTools: string[]; deniedToolPatterns: string[] }

// A provider's card as the app emits it (`permission.request`): Claude's `tool` is the raw tool name; Codex's is always
// "mcpToolCall" and the tool is only in the summary.
export type ProviderCard =
  | { provider: "claude"; tool: string }
  | { provider: "codex"; tool: string; summary: string };

// `server` is null for a built-in tool; `tool` is empty when a Codex summary does not name it.
export interface CardTool { server: string | null; tool: string }

export type CardDecision =
  | { kind: "allow"; tool: string }
  | { kind: "deny"; tool: string; reason: "not_allowed" | "denied_pattern" }
  // No card appeared where one was expected; the runner records it instead of answering.
  | { kind: "no_card" };

const CODEX_SUMMARY = /^Run (\S+) on (.+)$/s;
const CODEX_UNNAMED = /^Run a tool on (.+)$/s;
const CLAUDE_MCP = /^mcp__(.+?)__(.+)$/s;

export function cardTool(card: ProviderCard): CardTool {
  if (card.provider === "claude") {
    const bare = stripControlPrefix(card.tool);
    if (bare !== card.tool) return { server: CONTROL_SERVER, tool: bare };
    const mcp = CLAUDE_MCP.exec(card.tool);
    return mcp ? { server: mcp[1]!, tool: mcp[2]! } : { server: null, tool: card.tool };
  }
  if (card.tool !== "mcpToolCall") return { server: null, tool: card.tool };
  const named = CODEX_SUMMARY.exec(card.summary);
  const unnamed = named ? null : CODEX_UNNAMED.exec(card.summary);
  const label = named?.[2] ?? unnamed?.[1];
  if (label === undefined) return { server: null, tool: "" };
  return { server: label === CODEX_CONTROL_LABEL ? CONTROL_SERVER : label, tool: named?.[1] ?? "" };
}

// `*` matches any run of characters; everything else is literal, and the whole name must match.
export function matchesToolPattern(pattern: string, name: string): boolean {
  return new RegExp(`^${pattern.split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(name);
}

// The policy lists control tools by bare name, so a tool of any other server is never allowed, even with the same name.
// A denied pattern wins over the allow list.
export function decideCard(card: CardTool | null, policy: ToolPolicy): CardDecision {
  if (card === null) return { kind: "no_card" };
  if (card.server !== CONTROL_SERVER) return { kind: "deny", tool: card.server === null ? card.tool : `${card.server}:${card.tool}`, reason: "not_allowed" };
  const { tool } = card;
  if (policy.deniedToolPatterns.some(pattern => matchesToolPattern(pattern, tool))) return { kind: "deny", tool, reason: "denied_pattern" };
  if (!policy.allowedTools.includes(tool)) return { kind: "deny", tool, reason: "not_allowed" };
  return { kind: "allow", tool };
}
