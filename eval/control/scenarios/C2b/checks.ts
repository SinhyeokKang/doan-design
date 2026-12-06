import { allCalls, callsOf, failureCode, type ScenarioCheck } from "../../checks.ts";

const VALIDATION = /validation|invalid|schema|bad_request/i;

const check: ScenarioCheck = ctx => {
  const models = callsOf(ctx, "doan_get_models");
  // A schema-less or malformed call is the failure that cost six calls; any control call counts, not only get_models.
  const invalid = allCalls(ctx).filter(call => call.control && failureCode(call) !== null && VALIDATION.test(`${call.error ?? ""} ${call.result ?? ""}`));
  return [
    { id: "get-models-once", pass: models.length === 1, detail: `doan_get_models was called ${models.length} time(s)` },
    { id: "no-validation-errors", pass: invalid.length === 0, detail: invalid.length ? `${invalid.length} validation error(s): ${invalid.map(call => `${call.tool} ${call.error ?? call.result}`.slice(0, 120)).join("; ")}` : "no validation error" },
  ];
};
export default check;
