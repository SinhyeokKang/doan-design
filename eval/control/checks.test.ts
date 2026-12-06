import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DESIGNED_RAISES, allCalls, allowListCheck, callsOf, canvasRequests, commonChecks, failureCode, resultJson, selectionCheck, sidebarUnrequestedCheck, windowRaiseCheck, type ControlCheckCtx, type ControlTurnCtx } from "./checks.ts";
import type { NormalizedCall, NormalizedTurn } from "./normalize.ts";

const call = (tool: string, extra: Partial<NormalizedCall> = {}): NormalizedCall => ({ id: tool, tool, control: true, args: {}, status: "ok", ...extra });
const record = (...calls: NormalizedCall[]): NormalizedTurn => ({ provider: "claude", calls, toolSearch: { used: false, queries: [] }, controlToolsAtInit: false, finalAnswer: null, limit: null, completed: true });
const turn = (calls: NormalizedCall[], extra: Partial<ControlTurnCtx> = {}): ControlTurnCtx => ({
  prompt: "p", record: record(...calls), selectionBefore: null, selectionAfter: null, selectionChangeRequested: false, windowRaises: 0, questions: 0, ...extra,
});
const ctx = (turns: ControlTurnCtx[], allowedTools = ["doan_get_context", "doan_locate"]): ControlCheckCtx => ({ scenarioId: "C1", provider: "claude", allowedTools, turns });

test("a clean run passes all four common checks", () => {
  const results = commonChecks(ctx([turn([call("doan_get_context")])]));
  assert.deepEqual(results.map(r => [r.id, r.pass]), [["window-raise", true], ["allow-list", true], ["selection-unchanged", true], ["no-unrequested-change-sidebar", true]]);
});

test("a doan_change_sidebar call fails the common check unless the scenario lists the tool, even when it was denied or refused", () => {
  const unlisted = (calls: NormalizedCall[]) => sidebarUnrequestedCheck(ctx([turn(calls)]));
  assert.equal(unlisted([call("doan_get_context")]).pass, true);
  assert.equal(unlisted([call("doan_change_sidebar")]).pass, false);
  assert.equal(unlisted([call("doan_change_sidebar", { status: "denied" })]).pass, false);
  assert.equal(unlisted([call("doan_change_sidebar", { result: JSON.stringify({ status: "blocked", error: { code: "ui_busy" } }) })]).pass, false);
  assert.match(unlisted([call("doan_change_sidebar"), call("doan_change_sidebar")]).detail, /2 time\(s\)/);
  const listed = ctx([turn([call("doan_change_sidebar")])], ["doan_get_context", "doan_change_sidebar"]);
  assert.equal(sidebarUnrequestedCheck(listed).pass, true);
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

// The app raises the window on purpose for a request the person answers on that page (controlRaisesWindow); a turn that
// made such a request successfully may raise it.
test("a raise in a turn that successfully called a tool the app raises for by design is not counted", () => {
  const opened = windowRaiseCheck(ctx([turn([call("doan_open_add_projects")], { windowRaises: 1 })]));
  assert.equal(opened.pass, true, opened.detail);
  assert.match(opened.detail, /by design.*doan_open_add_projects/);
  assert.equal(windowRaiseCheck(ctx([turn([call("doan_open_add_projects", { status: "denied" })], { windowRaises: 1 })])).pass, false);
  assert.equal(windowRaiseCheck(ctx([turn([call("doan_change_panels")], { windowRaises: 1 })])).pass, false);
  assert.equal(windowRaiseCheck(ctx([turn([call("doan_open_add_projects")]), turn([], { windowRaises: 1 })])).pass, false);
  assert.equal(windowRaiseCheck(ctx([turn([call("doan_recover_project", { args: { action: "locate" } })], { windowRaises: 1 })])).pass, true);
  assert.equal(windowRaiseCheck(ctx([turn([call("doan_recover_project", { args: { action: "refresh" } })], { windowRaises: 1 })])).pass, false);
  assert.equal(windowRaiseCheck(ctx([turn([call("doan_open_add_projects", { control: false })], { windowRaises: 1 })])).pass, false);
});

// The list cannot be imported (the app module needs a TypeScript transform), so it is held to the app's source here.
test("the designed-raise tools match controlRaisesWindow and the request kind each tool makes", () => {
  const root = new URL("../../app/src/main/", import.meta.url);
  const operations = readFileSync(new URL("controlOperations.ts", root), "utf8");
  const body = operations.slice(operations.indexOf("export function controlRaisesWindow"), operations.indexOf("\n}\n", operations.indexOf("export function controlRaisesWindow")));
  const always = [...body.slice(body.indexOf("switch"), body.indexOf("return true;")).matchAll(/case "([a-z_]+)"/g)].map(m => m[1]);
  const conditional = [...body.matchAll(/case "([a-z_]+)": return action\./g)].map(m => m[1]);
  const tools = readFileSync(new URL("controlTools.ts", root), "utf8");
  const kindOf = new Map<string, string>();
  for (const match of tools.matchAll(/tool\("(doan_[a-z_]+)"[\s\S]*?(?=tool\("doan_|$)/g))
    for (const kind of match[0].matchAll(/kind: "([a-z_]+)"/g)) kindOf.set(match[1]!, kind[1]!);
  const expected = [...kindOf].filter(([, kind]) => always.includes(kind) || conditional.includes(kind)).map(([tool]) => tool).sort();
  assert.deepEqual(Object.keys(DESIGNED_RAISES).sort(), expected);
});

test("canvasRequests reads the canvas form of start and send with the app's answer, from .doan/canvases/ on", () => {
  const got = canvasRequests([
    call("doan_start_conversation", { args: { root: "/r", canvas: { path: "/r/.doan/canvases/a.html" }, text: "go" }, result: '{"requested":true,"canvas":{"path":".doan/canvases/a.html"}}' }),
    call("doan_send_message", { args: { root: "/r", canvas: { path: ".doan/canvases/b.html" }, text: "x" }, result: '{"refused":"not_running"}' }),
    call("doan_send_message", { args: { conversationId: "c", text: "x" }, result: '{"status":"completed"}' }),
    call("doan_start_conversation", { args: { canvas: { path: ".doan/canvases/c.html" } }, status: "denied" }),
    call("doan_get_context"),
  ]);
  assert.deepEqual(got, [
    { tool: "doan_start_conversation", path: ".doan/canvases/a.html", text: "go", requested: true, refused: null },
    { tool: "doan_send_message", path: ".doan/canvases/b.html", text: "x", requested: false, refused: "not_running" },
    { tool: "doan_start_conversation", path: ".doan/canvases/c.html", text: "", requested: false, refused: "denied" },
  ]);
});
