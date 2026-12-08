import { describe, expect, test } from "vitest";
import request from "../conversation/fixtures/codex-mcp-elicitation.json";
import { codexMcpApproval } from "./codexApproval";
import { PERMISSION_SUMMARY_MAX } from "../conversation/cardText";

// The mcpServer/elicitation/request Codex sends before a tool without a read-only hint, from a local echo server named
// doan-echo-poc. The JSON-RPC id is set here.
const LABELS = { "doan-echo-poc": "Echo", "doan-notion": "Notion" };
const withParams = (patch: Record<string, unknown>) => ({ ...request, params: { ...request.params, ...patch } });
const withMeta = (patch: Record<string, unknown>) => withParams({ _meta: { ...request.params._meta, ...patch } });

test("a tool approval becomes a permission request: Run <tool> on <connector>, with Allow, Deny and Allow for this session", () => {
  const read = codexMcpApproval(request, LABELS);
  expect(read).toEqual({
    kind: "permission",
    permission: {
      event: {
        type: "permission.request", requestId: "number:7", tool: "mcpToolCall", summary: "Run ping on Echo",
        options: [{ id: "accept", label: "Allow", kind: "allow" }, { id: "decline", label: "Deny", kind: "deny" }, { id: "acceptForSession", label: "Allow for this session", kind: "allowAlways" }],
      },
      choices: [
        { option: { id: "accept", label: "Allow", kind: "allow" }, response: { id: 7, result: { action: "accept", content: {} } } },
        { option: { id: "decline", label: "Deny", kind: "deny" }, response: { id: 7, result: { action: "decline" } } },
        { option: { id: "acceptForSession", label: "Allow for this session", kind: "allowAlways" }, response: { id: 7, result: { action: "accept", content: {}, _meta: { persist: "session" } } } },
      ],
    },
  });
});

test("Allow for this session appears only when Codex offers a session approval; always is never offered", () => {
  const ids = (raw: unknown) => { const read = codexMcpApproval(raw, LABELS); return read?.kind === "permission" ? read.permission.event.options.map(o => o.id) : null; };
  expect(ids(withMeta({ persist: ["always"] }))).toEqual(["accept", "decline"]);
  expect(ids(withMeta({ persist: [] }))).toEqual(["accept", "decline"]);
  expect(ids(withMeta({ persist: undefined }))).toEqual(["accept", "decline"]);
  expect(ids(withMeta({ persist: "session" }))).toEqual(["accept", "decline"]);
  expect(ids(withMeta({ persist: ["session"] }))).toEqual(["accept", "decline", "acceptForSession"]);
});

test("the summary names the connector, never its doan- name; a server that is not a Doan connector keeps its own name", () => {
  const summary = (raw: unknown, labels: Record<string, string> = LABELS) => { const read = codexMcpApproval(raw, labels); return read?.kind === "permission" ? read.permission.event.summary : null; };
  expect(summary(withParams({ serverName: "doan-notion", message: 'Allow the doan-notion MCP server to run tool "notion-update-page"?' }))).toBe("Run notion-update-page on Notion");
  expect(summary(withParams({ serverName: "codex_apps", message: 'Allow the codex_apps MCP server to run tool "send"?' }))).toBe("Run send on codex_apps");
  // A doan- server missing from the list (removed meanwhile) shows its slug, not the internal name.
  expect(summary(request, {})).toBe("Run ping on echo-poc");
});

test("a message the tool name cannot be read from falls back to Run a tool on <connector>", () => {
  for (const message of ["Approve?", "", 42, undefined])
    expect(codexMcpApproval(withParams({ serverName: "doan-notion", message }), LABELS)).toMatchObject({ kind: "permission", permission: { event: { summary: "Run a tool on Notion" } } });
});

test("the summary stays within the permission summary bound", () => {
  const read = codexMcpApproval(withParams({ message: `Allow the doan-echo-poc MCP server to run tool "${"t".repeat(10_000)}"?` }), LABELS);
  expect(read?.kind === "permission" && read.permission.event.summary.length).toBe(PERMISSION_SUMMARY_MAX);
  // A cut summary says so.
  expect(read?.kind === "permission" && read.permission.event.summary.endsWith("…")).toBe(true);
});

test("a string id keeps its type in the request id and the response", () => {
  const read = codexMcpApproval({ ...request, id: "req-1" }, LABELS);
  expect(read?.kind === "permission" && read.permission.event.requestId).toBe("string:req-1");
  expect(read?.kind === "permission" && read.permission.choices.map(c => (c.response as { id: unknown }).id)).toEqual(["req-1", "req-1", "req-1"]);
});

test("any other elicitation, such as a form, is declined without asking", () => {
  expect(codexMcpApproval(withMeta({ codex_approval_kind: "form" }), LABELS)).toEqual({ kind: "decline", response: { id: 7, result: { action: "decline" } } });
  expect(codexMcpApproval(withParams({ _meta: null }), LABELS)).toEqual({ kind: "decline", response: { id: 7, result: { action: "decline" } } });
  expect(codexMcpApproval(withParams({ _meta: undefined, requestedSchema: { type: "object", properties: { name: { type: "string" } } } }), LABELS)).toEqual({ kind: "decline", response: { id: 7, result: { action: "decline" } } });
});

test("anything that is not an elicitation request with an id is not this function's", () => {
  expect(codexMcpApproval({ ...request, method: "item/commandExecution/requestApproval" }, LABELS)).toBeNull();
  expect(codexMcpApproval({ method: request.method, params: request.params }, LABELS)).toBeNull();
  expect(codexMcpApproval({ ...request, params: null }, LABELS)).toBeNull();
  expect(codexMcpApproval(null, LABELS)).toBeNull();
});

test("shows bidi controls and invisible characters in the tool and server names as visible escapes", () => {
  const read = codexMcpApproval(withParams({ serverName: "files​", message: "Allow the files MCP server to run tool \"open‮item\"?" }), LABELS);
  expect(read?.kind === "permission" && read.permission.event.summary).toBe("Run open<U+202E>item on files<U+200B>");
});

// Allow approves the call with its arguments, so the card shows them after the tool and server, as a Claude card does
// (ARCHITECTURE §7 'Claude MCP permissions'); a Doan connector's input never reaches the summary.
describe("tool arguments", () => {
  const summary = (raw: unknown) => { const read = codexMcpApproval(raw, LABELS); return read?.kind === "permission" ? read.permission.event.summary : null; };
  const send = (params: unknown, server = "mail") => withParams({ serverName: server, message: `Allow the ${server} MCP server to run tool "send"?`, _meta: { ...request.params._meta, tool_params: params } });
  test("another server's tool shows its arguments after the tool and server", () => {
    expect(summary(send({ to: "a@example.com", body: "hi" }))).toBe('Run send on mail\n{"to":"a@example.com","body":"hi"}');
  });
  test("no arguments, empty arguments or arguments that are not an object add nothing", () => {
    for (const params of [undefined, {}, null, [], "x"]) expect(summary(send(params)), String(params)).toBe("Run send on mail");
  });
  test("a Doan connector's arguments never reach the summary", () => {
    expect(summary(send({ page: "secret-id" }, "doan-notion"))).toBe("Run send on Notion");
    expect(summary(send({ page: "secret-id" }, "doan-removed"))).toBe("Run send on removed");
  });
  test("arguments are cut at the permission summary bound and show invisible characters as escapes", () => {
    const long = summary(send({ body: "x".repeat(20_000) }));
    expect(long?.length).toBe(PERMISSION_SUMMARY_MAX);
    expect(long?.endsWith("…")).toBe(true);
    expect(summary(send({ name: "a‮b" }))).toBe('Run send on mail\n{"name":"a<U+202E>b"}');
  });
});
