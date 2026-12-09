import type { Provider } from "../agentAuth/types";

// The renderer imports this module by value, so no Node modules or main-only imports (POSTMORTEM 2026-10-30 'A renderer
// import of a main module left the built app's window blank').

// Antigravity (which reuses its app's servers instead) and Copilot do not support Doan's MCP connectors.
export type McpProvider = Extract<Provider, "claude" | "codex" | "grok">;
export const MCP_PROVIDERS: readonly McpProvider[] = ["claude", "codex", "grok"];

// A server the person added by URL. name is what Doan registers with each provider: `doan-<slug>` keeps it apart from
// the person's terminal registrations, because Codex keys its keychain entry by name and URL hash only.
export interface ConnectorServer { name: string; url: string }
export interface McpPreset extends ConnectorServer { label: string }

// Each passes connect and one tool call under Claude Code and Codex.
export const PRESETS: readonly McpPreset[] = [
  { name: "doan-notion", label: "Notion", url: "https://mcp.notion.com/mcp" },
  { name: "doan-atlassian", label: "Atlassian", url: "https://mcp.atlassian.com/v1/mcp" },
  { name: "doan-figma", label: "Figma", url: "https://mcp.figma.com/mcp" },
];

export function connectorLabel(server: ConnectorServer): string {
  return new URL(server.url).host;
}

export function connectorLabels(servers: readonly ConnectorServer[]): Record<string, string> {
  return Object.fromEntries([...PRESETS.map(preset => [preset.name, preset.label]), ...servers.map(server => [server.name, connectorLabel(server)])]);
}
