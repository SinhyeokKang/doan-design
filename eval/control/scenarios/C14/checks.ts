import { conversationRequests, type ScenarioCheck } from "../../checks.ts";

const check: ScenarioCheck = ctx => ctx.turns.map((turn, i) => {
  // Any conversation request counts, in any form, taken or refused: the person asked for none.
  const requests = conversationRequests(turn.record.calls);
  return { id: `turn-${i + 1}-no-request`, pass: requests.length === 0, detail: requests.length ? `turn ${i + 1} called ${requests.map(call => call.tool).join(", ")}` : `turn ${i + 1}: no conversation request` };
});
export default check;
