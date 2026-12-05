import assert from "node:assert/strict";
import { test } from "node:test";
import { judgeStep } from "./judging.ts";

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
