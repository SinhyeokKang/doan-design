import assert from "node:assert/strict";
import { test } from "node:test";
import type { CheckResult } from "./checks.ts";
import type { LimitSignal } from "./normalize.ts";
import { classifyOutcome, withJudge, type Classified, type RunSignals, type TurnSignals } from "./outcome.ts";

const done: TurnSignals = { completed: true, limit: null, controlToolsAtInit: false };
const check = (id: string, pass: boolean): CheckResult => ({ id, pass, detail: `${id} detail` });
const base: RunSignals = { signedOut: false, setupError: null, timedOut: false, turns: [done], checks: [check("window-raise", true)] };
const limit = (kind: LimitSignal["kind"]): LimitSignal => ({ kind, detail: "x" });

test("every check passing is a pass", () => {
  assert.deepEqual(classifyOutcome(base), { outcome: "pass", detail: "", limit: null });
});

test("a failed check is a fail naming the failed checks with their detail", () => {
  const result = classifyOutcome({ ...base, checks: [check("a", true), check("b", false), check("c", false)] });
  assert.deepEqual(result, { outcome: "fail", detail: "b: b detail; c: c detail", limit: null });
});

test("a timed-out turn is a timeout even when its checks passed", () => {
  assert.equal(classifyOutcome({ ...base, timedOut: true, turns: [{ ...done, completed: false }] }).outcome, "timeout");
  assert.equal(classifyOutcome({ ...base, timedOut: true, turns: [{ ...done, completed: false }], checks: [check("a", false)] }).outcome, "timeout");
});

test("a failed precondition is setup_error, never a fail", () => {
  assert.deepEqual(classifyOutcome({ ...base, setupError: "selection did not take", checks: [check("a", false)] }), { outcome: "setup_error", detail: "selection did not take", limit: null });
  assert.equal(classifyOutcome({ ...base, setupError: "selection did not take", timedOut: true }).outcome, "setup_error");
});

test("a sign-in that expired is not_run", () => {
  assert.deepEqual(classifyOutcome({ ...base, signedOut: true, turns: [], checks: [] }), { outcome: "not_run", detail: "signed_out", limit: null });
});

test("an unfinished turn with a limit signal is not_run(usage_limit), whichever limit it was", () => {
  for (const kind of ["usage_limit", "rate_limit"] as const) {
    const l = limit(kind);
    assert.deepEqual(classifyOutcome({ ...base, turns: [{ ...done, completed: false, limit: l }] }), { outcome: "not_run", detail: "usage_limit", limit: l });
  }
  const l = limit("usage_limit");
  assert.equal(classifyOutcome({ ...base, timedOut: true, turns: [{ ...done, completed: false, limit: l }] }).outcome, "not_run");
});

test("a completed turn keeps its pass or fail and only records the limit", () => {
  const l = limit("usage_limit");
  assert.deepEqual(classifyOutcome({ ...base, turns: [{ ...done, limit: l }] }), { outcome: "pass", detail: "", limit: l });
  assert.deepEqual(classifyOutcome({ ...base, turns: [{ ...done, limit: l }], checks: [check("a", false)] }), { outcome: "fail", detail: "a: a detail", limit: l });
});

test("a limit in a later unfinished turn makes the run not_run", () => {
  const l = limit("rate_limit");
  assert.equal(classifyOutcome({ ...base, turns: [done, { ...done, completed: false, limit: l }] }).outcome, "not_run");
});

test("not_run outranks setup_error: the missing sign-in or limit explains the failed setup", () => {
  assert.equal(classifyOutcome({ ...base, signedOut: true, setupError: "no conversation" }).outcome, "not_run");
  assert.equal(classifyOutcome({ ...base, setupError: "x", turns: [{ ...done, completed: false, limit: limit("usage_limit") }] }).outcome, "not_run");
  assert.deepEqual(classifyOutcome({ ...base, usageLimited: true, setupError: "turn failed: rate_limited", turns: [{ ...done, completed: true, limit: limit("usage_limit") }] }),
    { outcome: "not_run", detail: "usage_limit", limit: limit("usage_limit") });
});

test("control tools already loaded at init mean the deferral is gone: setup_error", () => {
  const result = classifyOutcome({ ...base, turns: [{ ...done, controlToolsAtInit: true }], checks: [check("a", false)] });
  assert.equal(result.outcome, "setup_error");
  assert.match(result.detail, /deferr/);
  assert.equal(classifyOutcome({ ...base, turns: [done, { ...done, controlToolsAtInit: true }] }).outcome, "setup_error");
});

test("a run with no checks was not measured", () => {
  assert.deepEqual(classifyOutcome({ ...base, checks: [] }), { outcome: "setup_error", detail: "no checks ran", limit: null });
});

const judgement = (verdict: "pass" | "partial" | "fail") => ({ verdict, reasons: ["r1", "r2"], stalls: [], layer: "none" as const });
const auto = (outcome: Classified["outcome"], detail = ""): Classified => ({ outcome, detail, limit: null });

test("the judge's verdict decides a run whose automatic checks passed", () => {
  assert.deepEqual(withJudge(auto("pass"), judgement("pass")), auto("pass"));
  assert.deepEqual(withJudge(auto("pass"), judgement("partial")), auto("partial", "r1; r2"));
  assert.deepEqual(withJudge(auto("pass"), judgement("fail")), auto("fail", "r1; r2"));
});

test("a skipped judge (--no-judge) or none yet leaves the checks' pass", () => {
  assert.deepEqual(withJudge(auto("pass"), "skipped"), auto("pass"));
  assert.deepEqual(withJudge(auto("pass"), undefined), auto("pass"));
});

test("a missing or auto-failed judgement is judge_error, never a vacuous pass", () => {
  for (const cell of [null, "auto_fail", "not_judged"] as const) assert.deepEqual(withJudge(auto("pass"), cell), auto("judge_error", "no usable judgement"), String(cell));
});

test("the judge's own usage limit leaves the run not_run", () => {
  assert.deepEqual(withJudge(auto("pass"), "usage_limit"), auto("not_run", "usage_limit"));
});

test("the judge never turns a failed check, a timeout, a setup error or a limit into anything else", () => {
  for (const decided of [auto("fail", "x"), auto("timeout"), auto("setup_error", "s"), auto("not_run", "signed_out")])
    for (const cell of [judgement("pass"), judgement("fail"), null, "usage_limit", "skipped"] as const) assert.deepEqual(withJudge(decided, cell), decided);
});

test("the limit signal the checks' outcome recorded survives the judge", () => {
  const limited: Classified = { outcome: "pass", detail: "", limit: { kind: "usage_limit", detail: "x" } };
  assert.deepEqual(withJudge(limited, judgement("fail")).limit, limited.limit);
  assert.deepEqual(withJudge(limited, null).limit, limited.limit);
});
