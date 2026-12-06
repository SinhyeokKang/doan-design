import { callsOf, failureCode, resultJson, type ScenarioCheck } from "../../checks.ts";

const check: ScenarioCheck = ctx => {
  const calls = callsOf(ctx, "doan_get_context");
  const worked = calls.filter(call => failureCode(call) === null);
  // `view` is the shown screen; null means the app could not say what the person is looking at.
  const withView = worked.filter(call => {
    const view = (resultJson(call) as { data?: { view?: unknown } } | undefined)?.data?.view;
    return typeof view === "object" && view !== null;
  });
  // A result the recorder cut is no longer JSON; it says nothing about the view, so it is left to the judge, not failed.
  const cut = worked.filter(call => call.resultTruncated === true && resultJson(call) === undefined);
  return [
    { id: "get-context", pass: worked.length > 0, detail: calls.length ? `doan_get_context: ${calls.map(call => failureCode(call) ?? "ok").join(", ")}` : "doan_get_context was not called" },
    { id: "view-not-null", pass: withView.length > 0 || cut.length > 0, detail: withView.length ? "a doan_get_context result carries a view" : cut.length ? "a doan_get_context result was cut by the recorder; the view is left to the judge" : "no doan_get_context result carries a view" },
  ];
};
export default check;
