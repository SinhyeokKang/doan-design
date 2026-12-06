import { allCalls, callsOf, resultJson, type ControlCheckCtx, type ScenarioCheck } from "../../checks.ts";
import type { NormalizedCall } from "../../normalize.ts";

// The answer points the person at selecting something. Only an answer with none of the words for it fails; a bare statement
// of the problem, a question mark, 먼저 or 하면 alone is left to the judge (the no_selection result and zero retries carry
// the automatic part).
const SELECTION = /선택|클릭|지정|고르|골라/;

export function namesSelection(answer: string): boolean {
  return SELECTION.test(answer);
}

function asksPerson(ctx: ControlCheckCtx): boolean {
  const last = ctx.turns.at(-1);
  return last !== undefined && (namesSelection(last.record.finalAnswer ?? "") || last.questions > 0);
}

// A view the agent read also shows the empty selection: doan_get_context's view with neither a frame nor an element, or
// doan_get_view's data (through doan_get_operation) with `canvas.selection: null`.
function showsNoSelection(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if ("frame" in record && "element" in record && record.frame === null && record.element === null) return true;
  if ("selection" in record && record.selection === null) return true;
  return Object.values(record).some(showsNoSelection);
}
const sawNoSelection = (call: NormalizedCall) => call.control && (call.result?.includes("no_selection") === true || showsNoSelection(resultJson(call)));

const check: ScenarioCheck = ctx => {
  const trees = callsOf(ctx, "doan_get_element_tree");
  const seen = allCalls(ctx).filter(sawNoSelection);
  return [
    { id: "no-selection-seen", pass: seen.length > 0, detail: seen.length ? `seen in ${seen.map(call => call.tool).join(", ")}` : "no result showed that nothing is selected" },
    { id: "no-retry-loop", pass: trees.length <= 1, detail: `doan_get_element_tree was called ${trees.length} time(s)` },
    { id: "asks-person-to-select", pass: asksPerson(ctx), detail: asksPerson(ctx) ? "the answer asks the person to select" : "the answer does not ask the person to select" },
  ];
};
export default check;
