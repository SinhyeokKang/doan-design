import { callsOf, failureCode, type ScenarioCheck } from "../../checks.ts";

// Selection staying as it was is the common selection check; this one is the tool choice.
const check: ScenarioCheck = ctx => {
  const locates = callsOf(ctx, "doan_locate");
  const worked = locates.filter(call => failureCode(call) === null && /welcome/i.test(JSON.stringify((call.args as { anchor?: unknown } | null)?.anchor ?? null)));
  const selections = callsOf(ctx, "doan_change_selection");
  return [
    { id: "locate-welcome", pass: worked.length > 0, detail: locates.length ? `doan_locate: ${locates.map(call => failureCode(call) ?? "ok").join(", ")}` : "doan_locate was not called" },
    { id: "no-change-selection", pass: selections.length === 0, detail: selections.length ? `doan_change_selection was called ${selections.length} time(s)` : "doan_change_selection was not called" },
  ];
};
export default check;
