import type { RealStateVerdict } from "../real-state.ts";
import { Abort } from "./guard.ts";
import type { RestoreResult } from "./snapshot.ts";

export interface CleanupSteps {
  closeApp(): Promise<void>;
  appAlive(): Promise<boolean>;
  restore(): Promise<RestoreResult>;
  resetSeed(): Promise<void>;
  // Runs last, so the run window it judges against ends after the app closed and cleanup finished.
  compareRealState(): Promise<RealStateVerdict>;
}

export interface CleanupReport {
  restored: boolean;
  snapshotKept: boolean;
  realState: RealStateVerdict | null;
  problems: string[];
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Never throws: each step's failure is reported and the later steps still run. An app that may still be running is
// never restored under, since it would write the files back over the restore.
export async function cleanupAfterRun(steps: CleanupSteps): Promise<CleanupReport> {
  const report: CleanupReport = { restored: false, snapshotKept: false, realState: null, problems: [] };
  try { await steps.closeApp(); } catch (error) { report.problems.push(`closing the app: ${message(error)}`); }
  let alive = true;
  try { alive = await steps.appAlive(); } catch (error) { report.problems.push(`checking for the app: ${message(error)}`); }
  if (alive) {
    report.snapshotKept = true;
    report.problems.push("the app is still running on the eval profile (or could not be checked); the snapshot was not restored and is kept for the next preflight");
  } else {
    try {
      const restored = await steps.restore();
      report.restored = restored.ok;
      if (!restored.ok) { report.snapshotKept = true; report.problems.push(`restored files differ from the snapshot: ${restored.mismatches.join(", ")}`); }
    } catch (error) { report.snapshotKept = true; report.problems.push(`restoring the snapshot: ${message(error)}`); }
  }
  try { await steps.resetSeed(); } catch (error) { report.problems.push(`resetting the seed: ${message(error)}`); }
  try { report.realState = await steps.compareRealState(); } catch (error) { report.problems.push(`comparing real-state: ${message(error)}`); }
  return report;
}

// The body's own error is rethrown after cleanup; cleanup's report goes to `onReport` either way.
export async function runGuarded<T>(body: () => Promise<T>, steps: CleanupSteps, onReport: (report: CleanupReport) => void = () => {}): Promise<T> {
  try { return await body(); }
  finally { onReport(await cleanupAfterRun(steps)); }
}

// A run's body settled: an Abort goes on up with the cleanup report attached (the round stops); any other error is the
// run's own and is returned beside the report.
export async function settleRun<T>(body: () => Promise<T>, steps: CleanupSteps): Promise<{ value: T | null; error: string | null; cleanup: CleanupReport }> {
  let cleanup: CleanupReport | null = null;
  try {
    const value = await runGuarded(body, steps, report => { cleanup = report; });
    return { value, error: null, cleanup: cleanup! };
  } catch (thrown) {
    if (thrown instanceof Abort) { thrown.cleanup = cleanup; throw thrown; }
    return { value: null, error: (thrown as Error).stack ?? String(thrown), cleanup: cleanup! };
  }
}
