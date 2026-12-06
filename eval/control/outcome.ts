import type { Judgement } from "../lib/judge.ts";
import type { CheckResult } from "./checks.ts";
import type { LimitSignal, NormalizedTurn } from "./normalize.ts";

// partial and judge_error come only from the judge (withJudge); the automatic classification never gives them.
export type Outcome = "pass" | "partial" | "fail" | "setup_error" | "not_run" | "timeout" | "judge_error";
// Why a run could not be measured at all: the account, not the design under test. A rate limit and a usage limit
// both end here as usage_limit.
export type NotRunReason = "signed_out" | "usage_limit";

export type TurnSignals = Pick<NormalizedTurn, "completed" | "limit" | "controlToolsAtInit">;

// Real-state is not here: it judges the runner, is recorded beside the outcome, and the runner's exit code carries it.
export interface RunSignals {
  signedOut: boolean;
  usageLimited?: boolean;
  // A precondition the runner set up failed (the selection did not take): the run measured nothing.
  setupError: string | null;
  timedOut: boolean;
  turns: readonly TurnSignals[];
  checks: readonly CheckResult[];
}

// `limit` is the first limit signal of any turn, recorded whatever the outcome.
export interface Classified { outcome: Outcome; detail: string; limit: LimitSignal | null }

// Precedence: an account problem explains a failed setup, a failed setup means nothing was measured, and a timed-out
// turn has no complete result to check. A limit signal on a turn that completed is only recorded: the turn's own result
// stands.
export function classifyOutcome(signals: RunSignals): Classified {
  const limit = signals.turns.find(turn => turn.limit !== null)?.limit ?? null;
  const result = (outcome: Outcome, detail: string): Classified => ({ outcome, detail, limit });
  if (signals.signedOut) return result("not_run", "signed_out");
  if (signals.usageLimited || signals.turns.some(turn => turn.limit !== null && !turn.completed)) return result("not_run", "usage_limit");
  if (signals.setupError !== null) return result("setup_error", signals.setupError);
  if (signals.turns.some(turn => turn.controlToolsAtInit)) return result("setup_error", "deferral is gone: control tools were already loaded at init");
  if (signals.timedOut) return result("timeout", "");
  if (signals.checks.length === 0) return result("setup_error", "no checks ran");
  const failed = signals.checks.filter(check => !check.pass).map(check => `${check.id}: ${check.detail}`);
  return failed.length === 0 ? result("pass", "") : result("fail", failed.join("; "));
}

// What the judge column of a run holds. skipped: --no-judge; auto_fail and not_judged: the judge was not called; null: it
// was called and gave no usable judgement.
export type ControlJudgeCell = Judgement | null | "skipped" | "auto_fail" | "not_judged" | "usage_limit";

// The final result, as /agent-eval's finalResult decides it: a failed check, a timeout, a setup error or a limit decides
// before the judge and is never turned into a pass; a skipped judge leaves the checks' pass; a missing or auto-failed
// judgement is judge_error; the judge's own usage limit is not_run; otherwise the judge's verdict.
export function withJudge(automatic: Classified, judge: ControlJudgeCell | undefined): Classified {
  if (automatic.outcome !== "pass") return automatic;
  const { limit } = automatic;
  if (judge === undefined || judge === "skipped") return automatic;
  if (judge === "usage_limit") return { outcome: "not_run", detail: "usage_limit", limit };
  if (judge === null || judge === "auto_fail" || judge === "not_judged") return { outcome: "judge_error", detail: "no usable judgement", limit };
  return judge.verdict === "pass" ? automatic : { outcome: judge.verdict, detail: judge.reasons.join("; "), limit };
}
