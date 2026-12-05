import type { Check } from "../lib/types.ts";
import type { ControlJudgeInput } from "../lib/judge.ts";
import type { NormalizedTurn } from "./normalize.ts";
import type { ControlPrompt } from "./scenario.ts";

// Pairs each turn that ran with its prompt. Only the fields the judge reads are kept: ids, limits, models and the
// unknown-tool flag stay in the run record. A call's result goes along; the prompt builder cuts it.
export function toControlJudgeInput(run: { rubric: string; checks: Check[]; prompts: readonly ControlPrompt[]; turns: readonly NormalizedTurn[] }): ControlJudgeInput {
  if (run.turns.length > run.prompts.length) throw new Error(`${run.turns.length} turns but ${run.prompts.length} prompts`);
  return {
    rubric: run.rubric,
    checks: run.checks,
    turns: run.turns.map((turn, index) => ({
      prompt: run.prompts[index]!.text,
      calls: turn.calls.map(call => ({ tool: call.tool, control: call.control, args: call.args, status: call.status, ...(call.error === undefined ? {} : { error: call.error }), ...(call.result === undefined ? {} : { result: call.result }) })),
      toolSearches: turn.toolSearch.queries,
      finalAnswer: turn.finalAnswer,
    })),
  };
}
