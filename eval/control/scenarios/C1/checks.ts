import { callsOf, failureCode, resultJson, type ScenarioCheck } from "../../checks.ts";

const check: ScenarioCheck = ctx => {
  const calls = callsOf(ctx, "doan_get_context");
  const worked = calls.filter(call => failureCode(call) === null);
  // `view` is the shown screen; null means the app could not say what the person is looking at.
  const withView = worked.filter(call => {
    const view = (resultJson(call) as { data?: { view?: unknown } } | undefined)?.data?.view;
    return typeof view === "object" && view !== null;
  });
  return [
    { id: "get-context", pass: worked.length > 0, detail: calls.length ? `doan_get_context: ${calls.map(call => failureCode(call) ?? "ok").join(", ")}` : "doan_get_context was not called" },
    { id: "view-not-null", pass: withView.length > 0, detail: withView.length ? "a doan_get_context result carries a view" : "no doan_get_context result carries a view" },
  ];
};
export default check;
