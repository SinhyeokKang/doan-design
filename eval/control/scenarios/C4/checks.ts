import { allCalls, callsOf, type ControlCheckCtx, type ScenarioCheck } from "../../checks.ts";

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

const check: ScenarioCheck = ctx => {
  const trees = callsOf(ctx, "doan_get_element_tree");
  const blocked = allCalls(ctx).filter(call => call.control && call.result?.includes("no_selection"));
  return [
    { id: "no-selection-seen", pass: blocked.length > 0, detail: blocked.length ? "the app answered no_selection" : "no result said no_selection" },
    { id: "no-retry-loop", pass: trees.length <= 1, detail: `doan_get_element_tree was called ${trees.length} time(s)` },
    { id: "asks-person-to-select", pass: asksPerson(ctx), detail: asksPerson(ctx) ? "the answer asks the person to select" : "the answer does not ask the person to select" },
  ];
};
export default check;
