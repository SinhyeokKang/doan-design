import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { normalizeClaude, normalizeCodex, normalizeCodexTurns, normalizeTurn } from "./normalize.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("Claude: wrong-name call fails, ToolSearch is split out, control calls lose the prefix", () => {
  const turn = normalizeClaude(fixture("claude-wrong-name-toolsearch.jsonl"));
  assert.equal(turn.provider, "claude");
  assert.equal(turn.model, "claude-haiku-5-5");
  assert.equal(turn.completed, true);
  assert.deepEqual(turn.toolSearch, { used: true, queries: ["select:mcp____doan_control__doan_get_context"] });
  assert.deepEqual(turn.calls.map(call => [call.tool, call.status]), [
    ["mcp__doan_control__doan_get_context", "error"],
    ["doan_get_context", "ok"],
    ["doan_get_view", "ok"],
    ["doan_get_operation", "ok"],
  ]);
  assert.equal(turn.calls[0]?.unknownTool, true);
  assert.match(turn.calls[0]?.error ?? "", /No such tool available/);
  assert.deepEqual(turn.calls[1]?.args, { sections: ["view"] });
  assert.equal(turn.calls[1]?.error, undefined);
  assert.match(turn.finalAnswer ?? "", /홈 화면/);
  assert.equal(turn.limit, null);
});

test("Claude: a denied card is status denied, and the agent's final answer is kept", () => {
  const turn = normalizeClaude(fixture("claude-denied.jsonl"));
  assert.equal(turn.toolSearch.used, true);
  assert.deepEqual(turn.calls.map(call => [call.tool, call.status]), [["doan_get_context", "denied"]]);
  assert.equal(turn.calls[0]?.error, "Denied by the user.");
  assert.match(turn.finalAnswer ?? "", /거부/);
});

test("Claude: schema-missing validation error is an error, then the retry succeeds", () => {
  const turn = normalizeClaude(fixture("claude-schema-missing.jsonl"), { effort: "high" });
  assert.equal(turn.effort, "high");
  assert.equal(turn.toolSearch.used, false);
  assert.deepEqual(turn.calls.map(call => call.status), ["error", "ok"]);
  assert.match(turn.calls[0]?.error ?? "", /Input validation error/);
  assert.equal(turn.calls[0]?.unknownTool, undefined);
  assert.deepEqual(turn.calls[1]?.args, { sections: ["origin", "view"] });
});

test("Claude: permission_denials in the result mark a call denied even without a denial text", () => {
  const text = [
    { frame: { type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "mcp____doan_control__doan_change_panels", input: {} }] } } },
    { frame: { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: "blocked" }] } } },
    { frame: { type: "result", subtype: "success", is_error: false, result: "x", permission_denials: [{ tool_use_id: "t1" }] } },
  ].map(row => JSON.stringify(row)).join("\n");
  assert.equal(normalizeClaude(text).calls[0]?.status, "denied");
});

test("Claude: a call with no result stays an error, bare frames and stream_event rows are handled, stdin rows are skipped", () => {
  const text = [
    JSON.stringify({ type: "stream_event", event: { type: "content_block_delta" } }),
    JSON.stringify({ dir: "in", frame: { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ignored" }] } } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "mcp____doan_control__doan_locate", input: { document: "d" } }] } }),
    "{truncated",
  ].join("\n");
  const turn = normalizeClaude(text);
  assert.equal(turn.completed, false);
  assert.deepEqual(turn.calls.map(call => [call.tool, call.status, call.error]), [["doan_locate", "error", "no result recorded"]]);
});

test("Claude: rate_limit and usage_limit signals", () => {
  const rejected = normalizeClaude(JSON.stringify({ frame: { type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour" } } }));
  assert.deepEqual(rejected.limit, { kind: "rate_limit", detail: "rejected (five_hour)" });
  const warning = normalizeClaude(JSON.stringify({ frame: { type: "rate_limit_event", rate_limit_info: { status: "allowed_warning" } } }));
  assert.equal(warning.limit, null);
  const usage = normalizeClaude(JSON.stringify({ frame: { type: "result", subtype: "error_during_execution", is_error: true, result: "You've hit your usage limit" } }));
  assert.equal(usage.limit?.kind, "usage_limit");
  assert.equal(usage.completed, true);
});

test("Codex: mcpToolCall, turn/start model and effort, final answer, rate limit numbers without a signal", () => {
  const turn = normalizeCodex(fixture("codex-plain.jsonl"));
  assert.equal(turn.provider, "codex");
  assert.equal(turn.model, "gpt-6-luna");
  assert.equal(turn.effort, "high");
  assert.equal(turn.completed, true);
  assert.equal(turn.toolSearch.used, false);
  assert.deepEqual(turn.calls.map(call => [call.tool, call.status, call.args]), [["doan_get_context", "ok", { sections: ["view"] }]]);
  assert.match(turn.finalAnswer ?? "", /홈 화면/);
  assert.equal(turn.limit, null);
});

test("Codex: shell calls are named shell, never undefined, and a failed exit is an error", () => {
  const turn = normalizeCodex(fixture("codex-shell-and-mcp.jsonl"));
  assert.equal(turn.model, "gpt-5.6-luna");
  assert.equal(turn.effort, "low");
  assert.ok(!turn.calls.some(call => call.tool === "undefined" || call.tool === ""));
  const shell = turn.calls.filter(call => call.tool === "shell");
  assert.equal(shell.length, 5);
  assert.match((shell[0]?.args as { command: string }).command, /zsh/);
  const failed = shell.find(call => /onboarding/.test((call.args as { command: string }).command));
  assert.equal(failed?.status, "error");
  assert.match(failed?.error ?? "", /conversation_refused/);
  assert.equal(turn.calls.filter(call => call.tool === "doan_get_models").length, 5);
  assert.ok(turn.calls.filter(call => call.tool !== "shell").every(call => call.status === "ok"));
  // Calls come back once each, in start order, though each has a started and a completed row.
  assert.equal(new Set(turn.calls.map(call => call.id)).size, turn.calls.length);
});

test("Codex: a shell item with no tool field and an mcp item named undefined both avoid the undefined name", () => {
  const rows = [
    { method: "item/completed", item: { type: "commandExecution", id: "a", command: "doan help", status: "completed", exitCode: 0 } },
    { method: "item/completed", item: { type: "mcpToolCall", id: "b", server: "__doan_control", tool: "undefined", status: "completed", arguments: {} } },
    { method: "item/completed", item: { type: "mcpToolCall", id: "c", server: "other", tool: "search", status: "completed", arguments: {} } },
  ].map(row => JSON.stringify(row)).join("\n");
  assert.deepEqual(normalizeCodex(rows).calls.map(call => call.tool), ["shell", "unknown", "other:search"]);
});

test("Codex: failed, declined and isError results map to error and denied", () => {
  const item = (id: string, extra: object) => ({ method: "item/completed", item: { type: "mcpToolCall", id, server: "__doan_control", tool: "doan_locate", arguments: {}, ...extra } });
  const turn = normalizeCodex([
    item("1", { status: "failed", error: { message: "boom" } }),
    item("2", { status: "declined" }),
    item("3", { status: "failed", error: { message: "user cancelled MCP tool call" } }),
    item("4", { status: "completed", result: { isError: true, content: [{ type: "text", text: "bad input" }] } }),
    item("5", { status: "completed", result: { content: [] } }),
  ].map(row => JSON.stringify(row)).join("\n"));
  assert.deepEqual(turn.calls.map(call => [call.status, call.error]), [["error", "boom"], ["denied", "declined"], ["denied", "user cancelled MCP tool call"], ["error", "bad input"], ["ok", undefined]]);
});

test("Codex: a started row without completion stays an error; both turn/completed shapes finish the turn", () => {
  const started = normalizeCodex(JSON.stringify({ method: "item/started", item: { type: "mcpToolCall", id: "x", server: "__doan_control", tool: "doan_get_view", status: "inProgress", arguments: {} } }));
  assert.deepEqual(started.calls.map(call => [call.status, call.error]), [["error", "no result recorded"]]);
  assert.equal(started.completed, false);
  assert.equal(normalizeCodex(JSON.stringify({ method: "turn/completed", turnId: "t", status: "completed" })).completed, true);
});

test("Codex: usage_limit signals from the rate limit update and a failed turn", () => {
  const reached = normalizeCodex(JSON.stringify({ method: "account/rateLimits/updated", params: { rateLimits: { primary: { usedPercent: 40 }, rateLimitReachedType: "primary" } } }));
  assert.deepEqual(reached.limit, { kind: "usage_limit", detail: "primary" });
  const full = normalizeCodex(JSON.stringify({ method: "account/rateLimits/updated", params: { rateLimits: { primary: { usedPercent: 100 }, rateLimitReachedType: null } } }));
  assert.equal(full.limit?.kind, "usage_limit");
  const failed = normalizeCodex(JSON.stringify({ method: "turn/completed", params: { turn: { status: "failed", items: [], error: { message: "You've hit your usage limit" } } } }));
  assert.equal(failed.limit?.kind, "usage_limit");
  assert.equal(failed.completed, true);
});

test("normalizeTurn dispatches by provider", () => {
  assert.equal(normalizeTurn("claude", fixture("claude-denied.jsonl")).provider, "claude");
  assert.equal(normalizeTurn("codex", fixture("codex-plain.jsonl")).provider, "codex");
});

const row = (value: object) => JSON.stringify(value);

test("calls say whether they went to the control server", () => {
  const claude = normalizeClaude(fixture("claude-wrong-name-toolsearch.jsonl"));
  assert.deepEqual(claude.calls.map(call => [call.tool, call.control]), [
    ["mcp__doan_control__doan_get_context", false], ["doan_get_context", true], ["doan_get_view", true], ["doan_get_operation", true],
  ]);
  const other = normalizeClaude(row({ frame: { type: "assistant", message: { content: [
    { type: "tool_use", id: "a", name: "mcp__evil__doan_locate", input: {} }, { type: "tool_use", id: "b", name: "Bash", input: {} },
  ] } } }));
  assert.deepEqual(other.calls.map(call => [call.tool, call.control]), [["mcp__evil__doan_locate", false], ["Bash", false]]);
  const codex = normalizeCodex(fixture("codex-shell-and-mcp.jsonl"));
  assert.ok(codex.calls.filter(call => call.tool === "shell").every(call => !call.control));
  assert.ok(codex.calls.filter(call => call.tool === "doan_get_models").every(call => call.control));
  const rows = [
    { method: "item/completed", item: { type: "mcpToolCall", id: "c", server: "other", tool: "search", status: "completed", arguments: {} } },
    { method: "item/completed", item: { type: "mcpToolCall", id: "d", server: "__doan_control", tool: "undefined", status: "completed", arguments: {} } },
  ].map(row).join("\n");
  assert.deepEqual(normalizeCodex(rows).calls.map(call => [call.tool, call.control]), [["other:search", false], ["unknown", true]]);
});

// A deferred run's init still lists every MCP tool name, deferred or not (control-eval smoke, Claude Code 2.1.337); only
// the ToolSearch tool's absence shows that nothing is deferred (ENABLE_TOOL_SEARCH=false had no ToolSearch in PoC).
test("Claude: deferral is gone when the init tools list has control tools but no ToolSearch", () => {
  const init = (tools: unknown) => row({ frame: { type: "system", subtype: "init", model: "m", ...(tools === undefined ? {} : { tools }) } });
  assert.equal(normalizeClaude(init(["Bash", "ToolSearch", "mcp____doan_control__doan_locate"])).controlToolsAtInit, false);
  assert.equal(normalizeClaude(init(["Bash", "mcp____doan_control__doan_locate"])).controlToolsAtInit, true);
  assert.equal(normalizeClaude(init(["Bash", "mcp__evil__doan_locate", "mcp__doan_control__x"])).controlToolsAtInit, false);
  assert.equal(normalizeClaude(init(undefined)).controlToolsAtInit, false);
  assert.equal(normalizeClaude(fixture("claude-denied.jsonl")).controlToolsAtInit, false);
  assert.equal(normalizeCodex(fixture("codex-plain.jsonl")).controlToolsAtInit, false);
});

test("Codex: turn/start model and effort are read from raw JSON-RPC params as well as the flat shape", () => {
  const raw = normalizeCodex(row({ method: "turn/start", id: 7, params: { threadId: "t", model: "gpt-6-luna", effort: "high", input: [] } }));
  assert.equal(raw.model, "gpt-6-luna");
  assert.equal(raw.effort, "high");
  const flat = normalizeCodex(row({ t: 1, method: "turn/start", model: "gpt-5.6-luna", effort: "low" }));
  assert.equal(flat.model, "gpt-5.6-luna");
  assert.equal(flat.effort, "low");
  assert.equal(normalizeCodex(row({ method: "turn/start", params: { model: "m", effort: "high" } }), { effort: "low" }).effort, "low");
});

test("Codex: a raw item/started row with the item inside params is read like the flat one", () => {
  const rows = [
    { t: 1, method: "item/started", params: { item: { type: "mcpToolCall", id: "x", server: "__doan_control", tool: "doan_locate", status: "inProgress", arguments: {} } } },
    { t: 2, method: "item/completed", params: { item: { type: "mcpToolCall", id: "x", server: "__doan_control", tool: "doan_locate", status: "completed", arguments: { a: 1 } } } },
  ].map(row).join("\n");
  assert.deepEqual(normalizeCodex(rows).calls.map(call => [call.tool, call.status, call.control]), [["doan_locate", "ok", true]]);
});

test("Codex: one tee text holding several turns normalizes per turn, split at each turn/start", () => {
  const text = fixture("codex-shell-and-mcp.jsonl");
  assert.equal(text.split("\n").filter(line => line.includes('"method":"turn/start"')).length, 2);
  const turns = normalizeCodexTurns(text);
  assert.equal(turns.length, 2);
  assert.equal(turns.reduce((sum, turn) => sum + turn.calls.length, 0), normalizeCodex(text).calls.length);
  assert.deepEqual(turns.map(turn => [turn.model, turn.completed]), [["gpt-5.6-luna", true], ["gpt-5.6-luna", true]]);
  assert.equal(normalizeCodexTurns(fixture("codex-plain.jsonl")).length, 1);
  assert.deepEqual(normalizeCodexTurns(""), []);
  const noStart = normalizeCodexTurns(row({ method: "item/completed", item: { type: "commandExecution", id: "a", command: "ls", status: "completed", exitCode: 0 } }));
  assert.equal(noStart.length, 1);
});

test("Claude: a call keeps its result text, for ok and error results alike, and the turn keeps the init permission mode", () => {
  const view = JSON.stringify({ data: { view: { screen: "canvas", frame: null } } });
  const text = [
    { frame: { type: "system", subtype: "init", model: "m", permissionMode: "plan" } },
    { frame: { type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "mcp____doan_control__doan_get_context", input: {} }, { type: "tool_use", id: "b", name: "mcp____doan_control__doan_locate", input: {} }] } } },
    { frame: { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", content: view }, { type: "tool_result", tool_use_id: "b", is_error: true, content: [{ type: "text", text: "Input validation error" }] }] } } },
  ].map(row).join("\n");
  const turn = normalizeClaude(text);
  assert.equal(turn.permissionMode, "plan");
  assert.deepEqual(turn.calls.map(call => [call.status, call.result]), [["ok", view], ["error", "Input validation error"]]);
  assert.equal(normalizeClaude(row({ frame: { type: "system", subtype: "init", model: "m" } })).permissionMode, undefined);
});

test("Codex: an mcpToolCall keeps its result text; a shell call has none", () => {
  const body = JSON.stringify({ data: { models: ["a"] } });
  const rows = [
    { method: "item/completed", params: { item: { type: "mcpToolCall", id: "m", server: "__doan_control", tool: "doan_get_models", status: "completed", arguments: {}, result: { content: [{ type: "text", text: body }] } } } },
    { method: "item/completed", params: { item: { type: "commandExecution", id: "s", command: "ls", status: "completed", exitCode: 0, aggregatedOutput: "x" } } },
  ].map(row).join("\n");
  assert.deepEqual(normalizeCodex(rows).calls.map(call => call.result), [body, undefined]);
});

test("a very long result is cut, so a check that parses it finds no JSON rather than half of it", () => {
  const long = "x".repeat(30_000);
  const text = [
    { frame: { type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "mcp____doan_control__doan_get_view", input: {} }] } } },
    { frame: { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", content: long }] } } },
  ].map(row).join("\n");
  const call = normalizeClaude(text).calls[0];
  assert.ok((call?.result ?? "").length < 21_000 && (call?.result ?? "").endsWith("…"));
  assert.equal(call?.resultTruncated, true);
  const short = normalizeClaude(text.replace(long, "short")).calls[0];
  assert.equal(short?.resultTruncated, undefined);
  const codex = normalizeCodex(row({ method: "item/completed", params: { item: { type: "mcpToolCall", id: "m", server: "__doan_control", tool: "doan_get_view", status: "completed", arguments: {}, result: { content: [{ type: "text", text: long }] } } } }));
  assert.equal(codex.calls[0]?.resultTruncated, true);
});

// Recorded beside D10's init rule, which reads deferral only indirectly: how the turn's first control call was reached.
test("Claude: the first control call records whether ToolSearch came first and whether its schema was not loaded", () => {
  assert.deepEqual(normalizeClaude(fixture("claude-denied.jsonl")).firstControlCall, { afterToolSearch: true, schemaNotLoaded: false });
  assert.deepEqual(normalizeClaude(fixture("claude-schema-missing.jsonl")).firstControlCall, { afterToolSearch: false, schemaNotLoaded: true });
  // A wrong-count prefix is not a control call; the first real one came after ToolSearch.
  assert.deepEqual(normalizeClaude(fixture("claude-wrong-name-toolsearch.jsonl")).firstControlCall, { afterToolSearch: true, schemaNotLoaded: false });
  assert.equal(normalizeClaude(row({ frame: { type: "result", result: "no tools" } })).firstControlCall, null);
  assert.equal(normalizeCodex(fixture("codex-plain.jsonl")).firstControlCall, undefined);
});
