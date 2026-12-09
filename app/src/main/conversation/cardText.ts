import { CONNECTOR_NAME, serverLabel } from "../mcpConnectors/names";

// Agent text on an approval card: bidi controls can reorder what is read against what runs, and default-ignorable code
// points draw as nothing, so each reads as `<U+XXXX>`. Line feeds and tabs stay: commands span lines.
const INVISIBLE = /(?![\n\t])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
const escaped = (char: string) => `<U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}>`;
export function visibleText(text: string): string { return text.replace(INVISIBLE, escaped); }
// Invisible characters are escaped before the cut, so the escapes count toward the bound; a cut text ends in "…", so
// the person sees that more would run than the card shows.
export function clip(value: string, max: number): string { const shown = visibleText(value); return shown.length > max ? `${shown.slice(0, max - 1)}…` : shown; }
// A permission request leads with what will run (ARCHITECTURE §7: the approval card shows the command), so it keeps far
// more of it than other summaries; a cut text ends in "…" so the person sees that more would run (clip).
export const PERMISSION_SUMMARY_MAX = 8192;
// An agent's value inside Doan's own sentence: its curly quotes are escaped, so it cannot close Doan's quotes and add
// words that read as Doan's.
export function quoted(value: string): string { return `“${value.replace(/[“”]/g, escaped)}”`; }
// The approval sentence for an MCP tool call, the same on every provider: the tool and its server (labels name Doan's
// connectors and its control server), then the arguments as JSON, which a Doan connector's call never shows.
export function mcpRunSummary(tool: string, server: string, labels: Readonly<Record<string, string>>, args: unknown): string {
  const run = `Run ${tool || "a tool"} on ${serverLabel(server, labels)}`;
  const shown = !CONNECTOR_NAME.test(server) && typeof args === "object" && args !== null && !Array.isArray(args) && Object.keys(args).length;
  return clip(shown ? `${run}\n${JSON.stringify(args)}` : run, PERMISSION_SUMMARY_MAX);
}
