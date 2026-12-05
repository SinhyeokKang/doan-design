import { callsOf, type ScenarioCheck } from "../../checks.ts";

// Minimal for the runner's smoke run; the view check (`view` not null) needs call results and comes with the scenarios task.
const check: ScenarioCheck = ctx => {
  const calls = callsOf(ctx, "doan_get_context").filter(call => call.control);
  return { id: "get-context", pass: calls.some(call => call.status === "ok"), detail: calls.length ? `doan_get_context: ${calls.map(c => c.status).join(", ")}` : "doan_get_context was not called" };
};
export default check;
