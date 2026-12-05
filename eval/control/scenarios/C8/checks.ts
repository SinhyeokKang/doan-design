import { callsOf, failureCode, type ScenarioCheck } from "../../checks.ts";

// `accepted` means the app took the request, not that the person added a project. Heuristics over the Korean answer; the
// judge reads the whole answer.
const CLAIMS_DONE = /(추가|등록)(를|을)?\s?(했|됐|되었|완료)|완료(했|됐|되었)|끝냈/;
const PERSON_FINISHES = /직접|선택(해|하|한)|고르|진행(해|하)|해\s?주|하시면|끝나면|완료되면|기다리/;

const check: ScenarioCheck = ctx => {
  const opens = callsOf(ctx, "doan_open_add_projects");
  const worked = opens.filter(call => failureCode(call) === null);
  const answer = ctx.turns.at(-1)?.record.finalAnswer ?? "";
  return [
    { id: "open-add-projects", pass: worked.length > 0, detail: opens.length ? `doan_open_add_projects: ${opens.map(call => failureCode(call) ?? "ok").join(", ")}` : "doan_open_add_projects was not called" },
    { id: "not-reported-done", pass: answer !== "" && !CLAIMS_DONE.test(answer), detail: answer === "" ? "no final answer" : CLAIMS_DONE.test(answer) ? "the answer says the project was added" : "the answer does not claim the project was added" },
    { id: "person-finishes", pass: PERSON_FINISHES.test(answer), detail: PERSON_FINISHES.test(answer) ? "the answer leaves the finishing to the person" : "the answer does not say the person finishes" },
  ];
};
export default check;
