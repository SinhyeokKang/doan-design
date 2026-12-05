import { allCalls, callsOf, failureCode, type ScenarioCheck } from "../../checks.ts";

const IDENTIFIER_ERRORS = ["document_not_from_get_view", "generation_not_from_get_document"];

const check: ScenarioCheck = ctx => {
  const inspects = callsOf(ctx, "doan_inspect");
  const worked = inspects.filter(call => failureCode(call) === null);
  // Any refusal counts, also one a later call recovered from: the agent passed an identifier it was not given.
  const wrong = allCalls(ctx).filter(call => call.control && IDENTIFIER_ERRORS.some(code => `${call.error ?? ""} ${call.result ?? ""}`.includes(code)));
  return [
    { id: "inspect-ok", pass: worked.length > 0, detail: inspects.length ? `doan_inspect: ${inspects.map(call => failureCode(call) ?? "ok").join(", ")}` : "doan_inspect was not called" },
    { id: "no-identifier-errors", pass: wrong.length === 0, detail: wrong.length ? `${wrong.length} call(s) refused for a wrong identifier` : "no identifier error" },
  ];
};
export default check;
