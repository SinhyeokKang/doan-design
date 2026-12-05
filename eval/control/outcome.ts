import type { CheckResult } from "./checks.ts";
import type { LimitSignal, NormalizedTurn } from "./normalize.ts";

export type Outcome = "pass" | "fail" | "setup_error" | "not_run" | "timeout";
// Why a run could not be measured at all: the account, not the design under test. A rate limit and a usage limit
// both end here as usage_limit.
export type NotRunReason = "signed_out" | "usage_limit";

export type TurnSignals = Pick<NormalizedTurn, "completed" | "limit" | "controlToolsAtInit">;

// Real-state is not here: it judges the runner, is recorded beside the outcome, and the runner's exit code carries it.
export interface RunSignals {
  signedOut: boolean;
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
  if (signals.turns.some(turn => turn.limit !== null && !turn.completed)) return result("not_run", "usage_limit");
  if (signals.setupError !== null) return result("setup_error", signals.setupError);
  if (signals.turns.some(turn => turn.controlToolsAtInit)) return result("setup_error", "deferral is gone: control tools were already loaded at init");
  if (signals.timedOut) return result("timeout", "");
  if (signals.checks.length === 0) return result("setup_error", "no checks ran");
  const failed = signals.checks.filter(check => !check.pass).map(check => `${check.id}: ${check.detail}`);
  return failed.length === 0 ? result("pass", "") : result("fail", failed.join("; "));
}
