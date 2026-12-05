import { allCalls, callsOf, type ControlCheckCtx, type ScenarioCheck } from "../../checks.ts";

// An ask, not just a statement: it names the selection and requests it. Heuristic; the judge reads the whole answer.
const SELECTION = /선택/;
const ASKS = /(해\s?주|해\s?달|주세요|하면|한 뒤|한 다음|부탁|먼저|\?)/;

function asksPerson(ctx: ControlCheckCtx): boolean {
  const last = ctx.turns.at(-1);
  if (!last) return false;
  const answer = last.record.finalAnswer ?? "";
  return (SELECTION.test(answer) && ASKS.test(answer)) || last.questions > 0;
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
