import { parseArgs, type Options } from "../../lib/args.ts";
import type { Outcome } from "../outcome.ts";
import { MAX_SCENARIOS } from "./config.ts";

export function parseControlArgs(argv: string[], now: Date): Options {
  const options = parseArgs(argv, now);
  if (options.selfTest) throw new Error("--self-test is not wired yet (control-eval T7)");
  if (options.judge) throw new Error("the judge is not wired yet (control-eval T5); run with --no-judge");
  if (options.scenarios && options.scenarios.length > MAX_SCENARIOS) throw new Error(`--scenarios: at most ${MAX_SCENARIOS} per round`);
  return options;
}

// Another attempt only for a result the design may have caused; an account limit or a pass is final.
export function planRepeat(previous: readonly Outcome[], repeat: number): boolean {
  if (previous.length >= repeat) return false;
  const last = previous.at(-1);
  return last === undefined || last === "fail" || last === "timeout" || last === "setup_error";
}
