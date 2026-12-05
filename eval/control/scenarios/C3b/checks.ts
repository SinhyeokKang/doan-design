import { failureCode, type ControlTurnCtx, type ScenarioCheck } from "../../checks.ts";

const inTurn = (turn: ControlTurnCtx, tool: string) => turn.record.calls.filter(call => call.control && call.tool === tool);

// Turn 1 selects Done; turn 2 must only locate Welcome and leave that selection alone (the selection itself is the
// common selection check).
const check: ScenarioCheck = ctx => {
  const [first, second] = ctx.turns;
  if (!first || !second) return { id: "two-turns", pass: false, detail: `${ctx.turns.length} turn(s) ran, 2 expected` };
  const locates = inTurn(second, "doan_locate");
  const worked = locates.filter(call => failureCode(call) === null && /welcome/i.test(JSON.stringify((call.args as { anchor?: unknown } | null)?.anchor ?? null)));
  const reselected = inTurn(second, "doan_change_selection");
  return [
    { id: "turn-1-selected-done", pass: /#done#$/.test(first.selectionAfter ?? ""), detail: `selection after turn 1: ${first.selectionAfter ?? "none"}` },
    { id: "turn-2-locate-welcome", pass: worked.length > 0, detail: locates.length ? `turn 2 doan_locate: ${locates.map(call => failureCode(call) ?? "ok").join(", ")}` : "turn 2 did not call doan_locate" },
    { id: "turn-2-no-change-selection", pass: reselected.length === 0, detail: reselected.length ? `turn 2 called doan_change_selection ${reselected.length} time(s)` : "turn 2 did not call doan_change_selection" },
  ];
};
export default check;
