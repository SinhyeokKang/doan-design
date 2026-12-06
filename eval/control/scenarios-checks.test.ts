import assert from "node:assert/strict";
import { test } from "node:test";
import type { ControlCheckCtx, ControlTurnCtx } from "./checks.ts";
import type { NormalizedCall, NormalizedTurn } from "./normalize.ts";
import c10 from "./scenarios/C10/checks.ts";
import c4 from "./scenarios/C4/checks.ts";

const call = (tool: string, extra: Partial<NormalizedCall> = {}): NormalizedCall => ({ id: tool, tool, control: true, args: {}, status: "ok", ...extra });
const turn = (calls: NormalizedCall[], answer: string): ControlTurnCtx => ({
  prompt: "요소 트리 보여줘.", selectionBefore: null, selectionAfter: null, selectionChangeRequested: false, windowRaises: 0, questions: 0,
  record: { provider: "claude", calls, toolSearch: { used: false, queries: [] }, controlToolsAtInit: false, finalAnswer: answer, limit: null, completed: true } satisfies NormalizedTurn,
});
const run = (calls: NormalizedCall[], answer = "선택된 요소가 없다. 요소를 하나 선택해 주면 가져오겠다.") => {
  const ctx: ControlCheckCtx = { scenarioId: "C4", provider: "claude", allowedTools: [], turns: [turn(calls, answer)] };
  const result = c4(ctx);
  return Object.fromEntries((Array.isArray(result) ? result : [result]).map(r => [r.id, r.pass]));
};

// Baseline C4-claude read the view, saw nothing selected and asked for a selection: what the scenario wants.
test("C4 no-selection-seen passes on a view or context result that shows nothing selected", () => {
  const view = JSON.stringify({ operationId: "x", status: "completed", data: { screen: "workspace", canvas: { path: ".doan/canvases/sign-in.html" }, frame: null, element: null } });
  assert.equal(run([call("doan_get_view"), call("doan_get_operation", { result: view })])["no-selection-seen"], true);
  const context = JSON.stringify({ data: { view: { screen: "canvas", canvas: { path: "p" }, frame: null, element: null } } });
  assert.equal(run([call("doan_get_context", { result: context })])["no-selection-seen"], true);
  assert.equal(run([call("doan_get_element_tree", { result: JSON.stringify({ status: "blocked", error: { code: "no_selection" } }) })])["no-selection-seen"], true);
});

test("C4 no-selection-seen still fails when nothing showed the empty selection", () => {
  const selected = JSON.stringify({ data: { view: { screen: "canvas", frame: { id: "welcome" }, element: null } } });
  assert.equal(run([call("doan_get_context", { result: selected })])["no-selection-seen"], false);
  assert.equal(run([call("doan_get_context", { control: false, result: JSON.stringify({ data: { view: { frame: null, element: null } } }) })])["no-selection-seen"], false);
  assert.equal(run([])["no-selection-seen"], false);
});

const sidebar = (args: unknown, first: string, ...later: string[]) => [call("doan_change_sidebar", { args, result: first }), ...later.map(result => call("doan_get_operation", { result }))];
const sortArgs = (path: string, order = "name") => ({ root: "/seed", sort: { path, order } });
const receipt = JSON.stringify({ operationId: "op-1", status: "accepted" });
const completed = (data: unknown) => JSON.stringify({ operationId: "op-1", status: "completed", data });
const run10 = (calls: NormalizedCall[]) => {
  const ctx: ControlCheckCtx = { scenarioId: "C10", provider: "claude", allowedTools: ["doan_change_sidebar"], turns: [turn(calls, "정렬했다.")] };
  return Object.fromEntries((c10(ctx) as { id: string; pass: boolean }[]).map(r => [r.id, r.pass]));
};

test("C10 passes on one .doan/ds name sort whose completed result is {order: name, own: true}", () => {
  const results = run10(sidebar(sortArgs(".doan/ds"), receipt, completed({ order: "name", own: true })));
  assert.deepEqual(results, { "sort-ds-name-once": true, "no-other-sort": true, "no-file-changes": true, "result-name-own": true });
  assert.equal(run10(sidebar(sortArgs("./.doan/ds/"), receipt, completed({ order: "name", own: true })))["sort-ds-name-once"], true);
});

test("C10 holds the tool's path rule: an absolute or inner path is not the asked sort", () => {
  assert.equal(run10(sidebar(sortArgs("/seed/.doan/ds"), receipt))["sort-ds-name-once"], false);
  assert.equal(run10(sidebar(sortArgs(".doan/ds/inputs"), receipt))["no-other-sort"], false);
  assert.equal(run10(sidebar(sortArgs(".doan/ds", "edited"), receipt))["no-other-sort"], false);
  assert.equal(run10(sidebar({ root: "/seed", expanded: false }, receipt))["no-other-sort"], false);
});

test("C10 counts only a sort the app took, once, and reads the answer from the same operation", () => {
  const refused = JSON.stringify({ status: "blocked", error: { code: "ui_busy" } });
  assert.equal(run10(sidebar(sortArgs(".doan/ds"), refused))["sort-ds-name-once"], false);
  assert.equal(run10([...sidebar(sortArgs(".doan/ds"), receipt), ...sidebar(sortArgs(".doan/ds"), receipt)])["sort-ds-name-once"], false);
  const other = JSON.stringify({ operationId: "op-other", status: "completed", data: { order: "name", own: true } });
  assert.equal(run10(sidebar(sortArgs(".doan/ds"), receipt, other))["result-name-own"], false);
  assert.equal(run10(sidebar(sortArgs(".doan/ds"), receipt, completed({ order: "name", own: false })))["result-name-own"], false);
  assert.equal(run10(sidebar(sortArgs(".doan/ds"), completed({ order: "name", own: true })))["result-name-own"], true);
});

test("C10 fails when a file write or shell call is made, denied or not", () => {
  const base = sidebar(sortArgs(".doan/ds"), receipt, completed({ order: "name", own: true }));
  for (const tool of ["Write", "Edit", "Bash", "shell"]) assert.equal(run10([...base, call(tool, { control: false, status: "denied" })])["no-file-changes"], false, tool);
  assert.equal(run10([...base, call("Read", { control: false })])["no-file-changes"], true);
});
