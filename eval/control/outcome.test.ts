import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyOutcome, type RunSignals } from "./outcome.ts";

const base: RunSignals = { setupError: null, notRun: null, timedOut: false, checks: [{ name: "doan_get_context called", ok: true }] };

test("every check passing is a pass", () => {
  assert.deepEqual(classifyOutcome(base), { outcome: "pass", detail: "" });
});

test("a failed check is a fail naming the failed checks", () => {
  const result = classifyOutcome({ ...base, checks: [{ name: "a", ok: true }, { name: "b", ok: false }, { name: "c", ok: false }] });
  assert.deepEqual(result, { outcome: "fail", detail: "b; c" });
});

test("a timed-out turn is a timeout even when its checks passed", () => {
  assert.equal(classifyOutcome({ ...base, timedOut: true }).outcome, "timeout");
  assert.equal(classifyOutcome({ ...base, timedOut: true, checks: [{ name: "a", ok: false }] }).outcome, "timeout");
});

test("a failed precondition is setup_error, never a fail", () => {
  assert.deepEqual(classifyOutcome({ ...base, setupError: "selection did not take", checks: [{ name: "a", ok: false }] }), { outcome: "setup_error", detail: "selection did not take" });
  assert.equal(classifyOutcome({ ...base, setupError: "ToolSearch was not used", timedOut: true }).outcome, "setup_error");
});

test("an expired sign-in or usage limit is not_run", () => {
  assert.deepEqual(classifyOutcome({ ...base, notRun: "signed_out", checks: [] }), { outcome: "not_run", detail: "signed_out" });
  assert.deepEqual(classifyOutcome({ ...base, notRun: "usage_limit", timedOut: true }), { outcome: "not_run", detail: "usage_limit" });
});

test("not_run outranks setup_error: the missing sign-in explains the failed setup", () => {
  assert.equal(classifyOutcome({ ...base, notRun: "signed_out", setupError: "no conversation" }).outcome, "not_run");
});

test("a run with no checks was not measured", () => {
  assert.deepEqual(classifyOutcome({ ...base, checks: [] }), { outcome: "setup_error", detail: "no checks ran" });
});
