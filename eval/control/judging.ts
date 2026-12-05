import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildControlJudgePrompt, type Judgement } from "../lib/judge.ts";
import { runJudge } from "../lib/judge-run.ts";
import { toControlJudgeInput } from "./judge-input.ts";
import type { CheckResult } from "./checks.ts";
import type { NormalizedTurn, Provider } from "./normalize.ts";
import type { Outcome } from "./outcome.ts";
import type { LoadedControlScenario } from "./scenario.ts";

// What the judge column of a run holds. The verdict is recorded beside the automatic outcome and does not change it.
export type ControlJudgeCell = Judgement | null | "skipped" | "auto_fail" | "not_judged" | "usage_limit";

// Like /agent-eval: a failed automatic check already decides the run, so the judge is not called for it; a run that
// measured nothing has nothing to judge.
export function judgeStep(outcome: Outcome, judge: boolean): true | "skipped" | "auto_fail" | "not_judged" {
  if (!judge) return "skipped";
  if (outcome === "fail") return "auto_fail";
  return outcome === "pass" ? true : "not_judged";
}

export async function judgeControlRun(scenario: LoadedControlScenario, provider: Provider, run: { outcome: Outcome; checks: readonly CheckResult[]; turns: readonly NormalizedTurn[]; dir: string }): Promise<ControlJudgeCell> {
  const step = judgeStep(run.outcome, true);
  if (step !== true) return step;
  mkdirSync(run.dir, { recursive: true });
  try {
    const prompt = buildControlJudgePrompt(toControlJudgeInput({ rubric: scenario.rubric, checks: [...run.checks], prompts: scenario.prompts, turns: run.turns }));
    const judged = await runJudge(provider, prompt, run.dir);
    writeFileSync(join(run.dir, "judge.json"), JSON.stringify(judged.judgement ?? { judge_error: true, raw: judged.raw }, null, 2) + "\n");
    return judged.judgement;
  } catch (error) {
    writeFileSync(join(run.dir, "judge.json"), JSON.stringify({ judge_error: true, error: (error as Error).stack }, null, 2) + "\n");
    return null;
  }
}
