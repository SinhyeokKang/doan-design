export type Outcome = "pass" | "fail" | "setup_error" | "not_run" | "timeout";
// Why a run could not be measured at all: the account, not the design under test.
export type NotRunReason = "signed_out" | "usage_limit";

export interface RunSignals {
  // A precondition failed (selection did not take, the deferred axis was not exercised): the run measured nothing.
  setupError: string | null;
  notRun: NotRunReason | null;
  timedOut: boolean;
  checks: { name: string; ok: boolean }[];
}

export interface Classified { outcome: Outcome; detail: string }

// Precedence: an account problem explains a failed setup, a failed setup means nothing was measured, and a timed-out
// turn has no complete result to check.
export function classifyOutcome(signals: RunSignals): Classified {
  if (signals.notRun !== null) return { outcome: "not_run", detail: signals.notRun };
  if (signals.setupError !== null) return { outcome: "setup_error", detail: signals.setupError };
  if (signals.timedOut) return { outcome: "timeout", detail: "" };
  if (signals.checks.length === 0) return { outcome: "setup_error", detail: "no checks ran" };
  const failed = signals.checks.filter(check => !check.ok).map(check => check.name);
  return failed.length === 0 ? { outcome: "pass", detail: "" } : { outcome: "fail", detail: failed.join("; ") };
}
