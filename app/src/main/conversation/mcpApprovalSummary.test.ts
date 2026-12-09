import { describe, expect, it } from "vitest";
import codexRequest from "./fixtures/codex-mcp-elicitation.json";
import grokMcp from "./fixtures/acp-grok-mcp-permission.json";
import antigravityMcp from "./fixtures/acp-antigravity-mcp-permission.json";
import { acpPermission } from "./acp";
import { claudePermissionSummary } from "./transport";
import { codexMcpApproval } from "../mcpConnectors/codexApproval";
import { PERMISSION_SUMMARY_MAX } from "./cardText";

// Every provider's MCP approval card reads the same sentence for the same call: the tool and its server, then another
// server's arguments as JSON (ARCHITECTURE §7 'Summaries').
type Labels = Readonly<Record<string, string>>;
const OPTIONS = [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }];
const acpSummary = (rawInput: Record<string, unknown>, labels: Labels, title: string) =>
  acpPermission({ sessionId: "session-1", toolCall: { toolCallId: "c", kind: "other", title, rawInput }, options: OPTIONS }, "r", "/repo", labels)?.event.summary;
const PROVIDERS: Record<string, (server: string, tool: string, args: Record<string, unknown>, labels: Labels) => string | undefined> = {
  claude: (server, tool, args, labels) => claudePermissionSummary(`mcp__${server}__${tool}`, args, "/repo", labels),
  codex: (server, tool, args, labels) => {
    const raw = { ...codexRequest, params: { ...codexRequest.params, serverName: server, message: `Allow the ${server} MCP server to run tool "${tool}"?`, _meta: { ...codexRequest.params._meta, tool_params: args } } };
    const read = codexMcpApproval(raw, labels);
    return read?.kind === "permission" ? read.permission.event.summary : undefined;
  },
  antigravity: (server, tool, args, labels) => acpSummary({ Arguments: args, ServerName: server, ToolName: tool }, labels, `MCP Tool ${tool}`),
  grok: (server, tool, args, labels) => acpSummary({ variant: "UseTool", tool_name: `${server}__${tool}`, tool_input: args }, labels, `${server}__${tool}`),
};
const LABELS = { "doan-notion": "Notion", doan_control: "Doan" };
const ARGS = { command: "rm -rf build", path: "a.md" };
const CASES: { name: string; server: string; tool: string; args: Record<string, unknown>; summary: string }[] = [
  { name: "a Doan connector by its label, never its input", server: "doan-notion", tool: "search", args: ARGS, summary: "Run search on Notion" },
  { name: "a Doan connector no longer listed by its slug", server: "doan-gone", tool: "search", args: ARGS, summary: "Run search on gone" },
  { name: "a doan- lookalike by its own name, with its arguments", server: "doan-notion_x", tool: "search", args: ARGS, summary: `Run search on doan-notion_x\n${JSON.stringify(ARGS)}` },
  { name: "Doan's own control server as Doan, with its arguments", server: "doan_control", tool: "doan_get_context", args: ARGS, summary: `Run doan_get_context on Doan\n${JSON.stringify(ARGS)}` },
  { name: "another server by its name, with its arguments", server: "notes-server", tool: "save_note", args: ARGS, summary: `Run save_note on notes-server\n${JSON.stringify(ARGS)}` },
  { name: "another server's call without arguments", server: "notes-server", tool: "save_note", args: {}, summary: "Run save_note on notes-server" },
];

describe.each(Object.entries(PROVIDERS))("%s MCP approval summary", (_provider, summaryOf) => {
  it.each(CASES)("names $name", ({ server, tool, args, summary }) => {
    expect(summaryOf(server, tool, args, LABELS)).toBe(summary);
  });
  it("cuts a long call at one bound", () => {
    const long = summaryOf("notes-server", "save_note", { body: "x".repeat(20_000) }, LABELS)!;
    expect(long).toHaveLength(PERMISSION_SUMMARY_MAX);
    expect(long.endsWith("…")).toBe(true);
  });
});

// Recorded session/request_permission frames for an MCP call with arguments (fixtures/README.md).
describe("recorded ACP MCP approvals", () => {
  const summaries = (requests: { params: Record<string, unknown> }[], labels: Labels) => requests.map(r => acpPermission(r.params, "r", "/repo", labels)?.event.summary);
  it("Grok Build names the tool and server from tool_name and shows tool_input, never a nested command first", () => {
    expect(summaries(grokMcp.requests, { doan_control: "Doan" })).toEqual([
      'Run doan_get_context on Doan\n{"title":"Weekly plan","command":"rm -rf build","path":"notes/plan.md"}',
      'Run doan_get_context on notes-server\n{"title":"Second","command":"echo hi","path":"b.md"}',
    ]);
  });
  it("Antigravity names the tool and server from ToolName and ServerName and shows Arguments", () => {
    expect(summaries(antigravityMcp.requests, { __doan_control: "Doan" })).toEqual([
      'Run save_note on Doan\n{"command":"rm -rf build","path":"notes/plan.md","title":"Weekly plan"}',
      'Run save_note on notes-server\n{"command":"echo hi","path":"b.md","title":"Second"}',
    ]);
  });
});
