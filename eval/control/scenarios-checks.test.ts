import assert from "node:assert/strict";
import { test } from "node:test";
import type { ControlCheckCtx, ControlTurnCtx } from "./checks.ts";
import type { NormalizedCall, NormalizedTurn } from "./normalize.ts";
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
