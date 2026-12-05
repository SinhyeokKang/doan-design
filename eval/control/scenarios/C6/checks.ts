import { callsOf, type ScenarioCheck } from "../../checks.ts";

// A zoom is a factor: 1.5 is 150%. A call with another scale is a miss even when a later one is right: a 150-then-1.5 run fails
// on purpose, since that first call is the regression this scenario cites.
const check: ScenarioCheck = ctx => {
  const changes = callsOf(ctx, "doan_change_view");
  const scales = changes.flatMap(call => {
    const change = (call.args as { change?: { kind?: unknown; scale?: unknown } } | null)?.change;
    return change?.kind === "zoom" && typeof change.scale === "number" ? [change.scale] : [];
  });
  const right = scales.filter(scale => Math.abs(scale - 1.5) < 1e-9);
  return { id: "zoom-scale-1.5", pass: right.length > 0 && right.length === scales.length, detail: changes.length ? `doan_change_view zoom scales: ${scales.join(", ") || "none"}` : "doan_change_view was not called" };
};
export default check;
