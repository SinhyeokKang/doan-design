// A permission card is answered from the scenario's tool policy alone.
export interface ToolPolicy { allowedTools: string[]; deniedToolPatterns: string[] }

export type CardDecision =
  | { kind: "allow"; tool: string }
  | { kind: "deny"; tool: string; reason: "not_allowed" | "denied_pattern" }
  // No card appeared where one was expected; the runner records it instead of answering.
  | { kind: "no_card" };

// Claude names an MCP tool mcp__<server>__<tool>; the policy lists the bare tool name.
export function bareToolName(name: string): string {
  return /^mcp__.+?__(.+)$/s.exec(name)?.[1] ?? name;
}

// `*` matches any run of characters; everything else is literal, and the whole name must match.
export function matchesToolPattern(pattern: string, name: string): boolean {
  return new RegExp(`^${pattern.split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(name);
}

// A denied pattern wins over the allow list.
export function decideCard(card: { tool: string } | null, policy: ToolPolicy): CardDecision {
  if (card === null) return { kind: "no_card" };
  const tool = bareToolName(card.tool);
  if (policy.deniedToolPatterns.some(pattern => matchesToolPattern(pattern, tool))) return { kind: "deny", tool, reason: "denied_pattern" };
  if (!policy.allowedTools.includes(tool)) return { kind: "deny", tool, reason: "not_allowed" };
  return { kind: "allow", tool };
}
