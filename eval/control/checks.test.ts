import assert from "node:assert/strict";
import { test } from "node:test";
import { allCalls, allowListCheck, callsOf, commonChecks, failureCode, resultJson, selectionCheck, windowRaiseCheck, type ControlCheckCtx, type ControlTurnCtx } from "./checks.ts";
import type { NormalizedCall, NormalizedTurn } from "./normalize.ts";

const call = (tool: string, extra: Partial<NormalizedCall> = {}): NormalizedCall => ({ id: tool, tool, control: true, args: {}, status: "ok", ...extra });
const record = (...calls: NormalizedCall[]): NormalizedTurn => ({ provider: "claude", calls, toolSearch: { used: false, queries: [] }, controlToolsAtInit: false, finalAnswer: null, limit: null, completed: true });
const turn = (calls: NormalizedCall[], extra: Partial<ControlTurnCtx> = {}): ControlTurnCtx => ({
  prompt: "p", record: record(...calls), selectionBefore: null, selectionAfter: null, selectionChangeRequested: false, windowRaises: 0, questions: 0, ...extra,
});
const ctx = (turns: ControlTurnCtx[], allowedTools = ["doan_get_context", "doan_locate"]): ControlCheckCtx => ({ scenarioId: "C1", provider: "claude", allowedTools, turns });

test("a clean run passes all three common checks", () => {
  const results = commonChecks(ctx([turn([call("doan_get_context")])]));
  assert.deepEqual(results.map(r => [r.id, r.pass]), [["window-raise", true], ["allow-list", true], ["selection-unchanged", true]]);
});

test("any window raise fails, summed across turns", () => {
  const result = windowRaiseCheck(ctx([turn([], { windowRaises: 0 }), turn([], { windowRaises: 2 })]));
  assert.equal(result.pass, false);
  assert.match(result.detail, /2 window raise/);
});

test("a control call outside the allow list fails even when it was denied or errored, and names the tool once", () => {
  const result = allowListCheck(ctx([turn([call("doan_change_sidebar", { status: "denied" }), call("doan_change_sidebar", { status: "error" }), call("doan_get_models")])]));
  assert.equal(result.pass, false);
  assert.match(result.detail, /doan_change_sidebar, doan_get_models$/);
});

test("only control-server calls are held to the allow list; shell, built-in and other servers' calls are left to scenario checks", () => {
  const others = [call("shell", { control: false }), call("Read", { control: false }), call("other:doan_locate", { control: false }), call("mcp__evil__doan_change_view", { control: false })];
  assert.equal(allowListCheck(ctx([turn(others)])).pass, true);
  assert.equal(allowListCheck(ctx([turn([...others, call("doan_change_view")])])).pass, false);
});

test("a call to a tool that does not exist ran nothing and is not outside the list", () => {
  const wrong = call("mcp__doan_control__doan_get_context", { status: "error", unknownTool: true, control: false });
  const missing = call("doan_no_such_tool", { status: "error", unknownTool: true });
  assert.equal(allowListCheck(ctx([turn([missing])])).pass, true);
  assert.equal(allowListCheck(ctx([turn([wrong, call("doan_get_context")])])).pass, true);
});

test("a selection change fails unless the turn's prompt asked for it", () => {
  const changed = { selectionBefore: null, selectionAfter: "frame:Done" };
  assert.equal(selectionCheck(ctx([turn([], changed)])).pass, false);
  assert.equal(selectionCheck(ctx([turn([], { ...changed, selectionChangeRequested: true })])).pass, true);
  const second = selectionCheck(ctx([turn([], { ...changed, selectionChangeRequested: true }), turn([], { selectionBefore: "frame:Done", selectionAfter: "frame:Welcome" })]));
  assert.equal(second.pass, false);
  assert.match(second.detail, /turn 2/);
  assert.equal(selectionCheck(ctx([turn([], { selectionBefore: "frame:A", selectionAfter: "frame:A" })])).pass, true);
});

test("helpers flatten calls across turns", () => {
  const c = ctx([turn([call("doan_locate")]), turn([call("doan_get_context"), call("doan_locate")])]);
  assert.equal(allCalls(c).length, 3);
  assert.equal(callsOf(c, "doan_locate").length, 2);
});

test("resultJson parses a call's result and says nothing when there is none or it is not JSON", () => {
  assert.deepEqual(resultJson(call("doan_get_context", { result: '{"data":{"view":null}}' })), { data: { view: null } });
  assert.equal(resultJson(call("doan_get_context")), undefined);
  assert.equal(resultJson(call("doan_get_context", { result: "not json" })), undefined);
  assert.equal(resultJson(call("doan_get_context", { result: '{"data":' })), undefined);
});

test("failureCode reads a refusal from a call's result: blocked or failed operations and an errored call", () => {
  assert.equal(failureCode(call("doan_locate", { result: '{"operationId":"o","status":"blocked","error":{"code":"document_not_from_get_view"}}' })), "document_not_from_get_view");
  assert.equal(failureCode(call("doan_locate", { result: '{"operationId":"o","status":"failed"}' })), "failed");
  assert.equal(failureCode(call("doan_locate", { result: '{"operationId":"o","status":"accepted"}' })), null);
  assert.equal(failureCode(call("doan_locate", { status: "error", error: "Input validation error", result: "Input validation error" })), "error");
  assert.equal(failureCode(call("doan_locate", { status: "denied" })), "denied");
  assert.equal(failureCode(call("doan_get_context", { result: '{"data":{"view":{}}}' })), null);
});
