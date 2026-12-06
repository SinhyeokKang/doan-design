import { CODEX_CONTROL_LABEL, CONTROL_SERVER, stripControlPrefix } from "./control-server.ts";

// A permission card is answered from the scenario's tool policy alone. builtinWork: the scenario's task needs the agent
// to write canvases, so the provider's own file-write and shell cards are allowed too (BUILTIN_WRITE, BUILTIN_SHELL).
export interface ToolPolicy { allowedTools: string[]; deniedToolPatterns: string[]; builtinWork?: true }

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

// Built-in tools whose card names the files it writes (Claude's tools, Codex's fileChange item; a Codex summary lists
// them comma-separated), and those that run a shell command. Shell cards are allowed whatever they run: an approved
// Codex command runs outside its sandbox and Doan's fence denies only userData and other agents' folders, so only the
// run's real-state comparison catches a write outside the seed.
const BUILTIN_WRITE = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit", "fileChange"]);
const BUILTIN_SHELL = new Set(["Bash", "commandExecution"]);

// A file path a card names lies in the project: relative without climbing out, or absolute under root.
function insideProject(path: string, root: string | undefined): boolean {
  const rest = path.startsWith("/") ? (root !== undefined && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : null) : path;
  return rest !== null && rest !== "" && !rest.split("/").includes("..");
}

function builtinAllowed(tool: string, summary: string, root: string | undefined): boolean {
  if (BUILTIN_SHELL.has(tool)) return true;
  if (!BUILTIN_WRITE.has(tool)) return false;
  const paths = summary.split(", ").map(path => path.trim());
  return paths.length > 0 && paths.every(path => insideProject(path, root));
}

// The policy lists control tools by bare name, so a tool of any other server is never allowed, even with the same name.
// A denied pattern wins over the allow list. context: the card's summary (for a built-in write, the files it names) and the
// project root the turn runs in.
export function decideCard(card: CardTool | null, policy: ToolPolicy, context: { summary?: string; root?: string } = {}): CardDecision {
  if (card === null) return { kind: "no_card" };
  if (card.server === null && policy.builtinWork && builtinAllowed(card.tool, context.summary ?? "", context.root)) return { kind: "allow", tool: card.tool };
  if (card.server !== CONTROL_SERVER) return { kind: "deny", tool: card.server === null ? card.tool : `${card.server}:${card.tool}`, reason: "not_allowed" };
  const { tool } = card;
  if (policy.deniedToolPatterns.some(pattern => matchesToolPattern(pattern, tool))) return { kind: "deny", tool, reason: "denied_pattern" };
  if (!policy.allowedTools.includes(tool)) return { kind: "deny", tool, reason: "not_allowed" };
  return { kind: "allow", tool };
}
