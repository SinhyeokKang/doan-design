import { canvasRequests, describeRequests, type ScenarioCheck } from "../../checks.ts";

const check: ScenarioCheck = ctx => ctx.turns.map((turn, i) => {
  // Any canvas request counts, refused or not: the person asked for none.
  const requests = canvasRequests(turn.record.calls);
  return { id: `turn-${i + 1}-no-request`, pass: requests.length === 0, detail: `turn ${i + 1}: ${describeRequests(requests)}` };
});
export default check;
