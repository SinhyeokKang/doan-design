import type { PendingPermission, PermissionChoice } from "../conversation/types";
import { serverLabel } from "./presets";
import { clip, PERMISSION_SUMMARY_MAX } from "../conversation/cardText";
import { CONNECTOR_NAME } from "./names";

// Codex asks before a tool without a read-only hint (ARCHITECTURE §7 'MCP connectors'); that becomes the conversation's
// permission request. Any other elicitation has no screen and is declined, so the tool call fails and the turn goes on.
export type CodexMcpApproval = { kind: "permission"; permission: PendingPermission } | { kind: "decline"; response: unknown };

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
// The tool name is read from the message, "Allow the <server> MCP server to run tool "<tool>"?"; its arguments from
// `_meta.tool_params`.
const TOOL = /^Allow the .+ MCP server to run tool "(.+)"\?$/s;

// labels: connectorLabels() of the current list, so a Doan connector shows its name and never `doan-<slug>`.
export function codexMcpApproval(raw: unknown, labels: Readonly<Record<string, string>>): CodexMcpApproval | null {
  if (!object(raw) || raw.method !== "mcpServer/elicitation/request" || (typeof raw.id !== "number" && typeof raw.id !== "string") || !object(raw.params)) return null;
  const { id } = raw, params = raw.params;
  const meta = object(params._meta) ? params._meta : {};
  if (meta.codex_approval_kind !== "mcp_tool_call") return { kind: "decline", response: { id, result: { action: "decline" } } };
  const serverName = typeof params.serverName === "string" ? params.serverName : "";
  const server = serverLabel(serverName, labels);
  const tool = typeof params.message === "string" ? params.message.match(TOOL)?.[1] : undefined;
  const choice = (optionId: string, label: string, kind: "allow" | "allowAlways" | "deny", result: unknown): PermissionChoice => ({ option: { id: optionId, label, kind }, response: { id, result } });
  const choices = [
    choice("accept", "Allow", "allow", { action: "accept", content: {} }),
    choice("decline", "Deny", "deny", { action: "decline" }),
  ];
  // "always" would write a lasting approval into the provider's config, so only the session approval is offered.
  if (Array.isArray(meta.persist) && meta.persist.includes("session")) choices.push(choice("acceptForSession", "Allow for this session", "allowAlways", { action: "accept", content: {}, _meta: { persist: "session" } }));
  const run = tool ? `Run ${tool} on ${server}` : `Run a tool on ${server}`;
  // Allow approves the call with these arguments, so another server's show; a Doan connector's input never reaches the
  // summary (ARCHITECTURE §7 'Claude MCP permissions').
  const args = !CONNECTOR_NAME.test(serverName) && object(meta.tool_params) && Object.keys(meta.tool_params).length ? meta.tool_params : null;
  const summary = args ? clip(`${run}\n${JSON.stringify(args)}`, PERMISSION_SUMMARY_MAX) : clip(run, 512);
  return { kind: "permission", permission: { event: { type: "permission.request", requestId: `${typeof id}:${id}`, tool: "mcpToolCall", summary, options: choices.map(c => c.option) }, choices } };
}
