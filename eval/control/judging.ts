import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONTROL_LAYERS, buildControlJudgePrompt } from "../lib/judge.ts";
import { runJudge } from "../lib/judge-run.ts";
import { toControlJudgeInput } from "./judge-input.ts";
import type { CheckResult } from "./checks.ts";
import type { NormalizedTurn, Provider } from "./normalize.ts";
import { withJudge, type Classified, type ControlJudgeCell, type Outcome } from "./outcome.ts";
import type { LoadedControlScenario } from "./scenario.ts";

export type { ControlJudgeCell };

// Like /agent-eval: a failed automatic check already decides the run, so the judge is not called for it; a run that
// measured nothing has nothing to judge.
export function judgeStep(outcome: Outcome, judge: boolean): true | "skipped" | "auto_fail" | "not_judged" {
  if (!judge) return "skipped";
  if (outcome === "fail") return "auto_fail";
  return outcome === "pass" ? true : "not_judged";
}

export async function judgeControlRun(scenario: LoadedControlScenario, provider: Provider, run: { outcome: Outcome; checks: readonly CheckResult[]; turns: readonly NormalizedTurn[]; received?: readonly NormalizedTurn[]; dir: string }): Promise<ControlJudgeCell> {
  const step = judgeStep(run.outcome, true);
  if (step !== true) return step;
  mkdirSync(run.dir, { recursive: true });
  try {
    const prompt = buildControlJudgePrompt(toControlJudgeInput({ rubric: scenario.rubric, checks: [...run.checks], prompts: scenario.prompts, turns: run.turns, received: run.received ?? [] }));
    const judged = await runJudge(provider, prompt, run.dir, CONTROL_LAYERS);
    writeFileSync(join(run.dir, "judge.json"), JSON.stringify(judged.judgement ?? { judge_error: true, raw: judged.raw }, null, 2) + "\n");
    return judged.judgement;
  } catch (error) {
    writeFileSync(join(run.dir, "judge.json"), JSON.stringify({ judge_error: true, error: (error as Error).stack }, null, 2) + "\n");
    return null;
  }
}

// Records the judge cell and makes the run's outcome the final one (withJudge). run.json is written before this, so it
// keeps the checks' own outcome; results.json and the summary hold the final one.
export function applyJudge(record: { outcome: Classified; judge?: ControlJudgeCell | undefined }, cell: ControlJudgeCell): void {
  record.judge = cell;
  record.outcome = withJudge(record.outcome, cell);
}

export async function judgeRecord(scenario: LoadedControlScenario, provider: Provider, record: { outcome: Classified; checks: readonly CheckResult[]; turns: readonly { normalized: NormalizedTurn }[]; received?: readonly { normalized: NormalizedTurn }[]; dir: string; judge?: ControlJudgeCell | undefined }): Promise<void> {
  applyJudge(record, await judgeControlRun(scenario, provider, { outcome: record.outcome.outcome, checks: record.checks, turns: record.turns.map(turn => turn.normalized), received: (record.received ?? []).map(turn => turn.normalized), dir: record.dir }));
}
