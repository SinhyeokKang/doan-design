import assert from "node:assert/strict";
import { test } from "node:test";
import { applyJudge, judgeStep } from "./judging.ts";
import type { Classified, ControlJudgeCell } from "./outcome.ts";

test("only a run whose automatic checks all passed goes to the judge", () => {
  assert.equal(judgeStep("pass", true), true);
});

test("a failed run is not judged: its checks already decided it", () => {
  assert.equal(judgeStep("fail", true), "auto_fail");
});

test("a run that measured nothing is not judged", () => {
  for (const outcome of ["setup_error", "not_run", "timeout"] as const) assert.equal(judgeStep(outcome, true), "not_judged", outcome);
});

test("--no-judge skips the judge whatever the outcome", () => {
  for (const outcome of ["pass", "fail", "setup_error", "not_run", "timeout"] as const) assert.equal(judgeStep(outcome, false), "skipped", outcome);
});

test("applying a judge cell records it and replaces the run's outcome with the final one", () => {
  const record: { outcome: Classified; judge?: ControlJudgeCell } = { outcome: { outcome: "pass", detail: "", limit: null } };
  const judged = { verdict: "fail" as const, reasons: ["answer claims more than the calls show"], stalls: [], layer: "control" as const };
  applyJudge(record, judged);
  assert.equal(record.judge, judged);
  assert.deepEqual(record.outcome, { outcome: "fail", detail: "answer claims more than the calls show", limit: null });
  const errored: { outcome: Classified; judge?: ControlJudgeCell } = { outcome: { outcome: "pass", detail: "", limit: null } };
  applyJudge(errored, null);
  assert.equal(errored.judge, null);
  assert.equal(errored.outcome.outcome, "judge_error");
});
