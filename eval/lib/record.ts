import { KNOWN_CONDITIONS } from "./known-conditions.ts";
import type { Agent, Options } from "./args.ts";
import type { JudgeCell, Result } from "./judge.ts";
import type { Check } from "./types.ts";
import type { RealStateVerdict } from "../../app/runtime/real-state.ts";

export interface RunRecord {
  scenario: string;
  agent: Agent | "fixture";
  n: number;
  dir: string;
  result: Result;
  checks: Check[];
  judge: JudgeCell;
  durationSec: number | null;
  exitCode: number | null;
  timedOut: boolean;
}

export interface RoundMeta { date: string; versions: Partial<Record<Agent, string>>; guideSha256: string; cliVersion: string }

const NAMES: Record<Agent, string> = { claude: "Claude Code", codex: "Codex" };

// One row for the month's results table in docs/usability-eval/rounds-<YYYY-MM>.md; Notes is left for the person recording it.
export function roundRow(meta: RoundMeta, runs: RunRecord[]): string {
  const agents = Object.entries(meta.versions).map(([agent, version]) => `${NAMES[agent as Agent]} ${version.match(/\d+\.\d+\.\d+\S*/)?.[0] ?? version}`).join(", ");
  const scenarios = [...new Set(runs.map(run => run.scenario))];
  const results = scenarios.map(scenario => {
    const mine = runs.filter(run => run.scenario === scenario);
    const agentsHere = [...new Set(mine.map(run => run.agent))];
    return `${scenario}: ${agentsHere.map(agent => `${agent} ${mine.filter(run => run.agent === agent).sort((a, b) => a.n - b.n).map(run => run.result).join("/")}`).join(", ")}`;
  }).join("; ");
  return `| ${meta.date} | ${agents} | ${meta.guideSha256.slice(0, 12)} | ${meta.cliVersion} | ${results} | |`;
}

const notMeasured = (run: RunRecord) => run.result === "usage_limit" || run.result === "not_run";

// One command per agent for the runs a limit left unmeasured, as many repeats as the most any scenario is missing.
export function rerunCommand(round: string, runs: RunRecord[], options: Pick<Options, "repeat" | "judge">): string[] {
  const missing = runs.filter(notMeasured);
  return [...new Set(missing.map(run => run.agent))].filter(agent => agent !== "fixture").map(agent => {
    const mine = missing.filter(run => run.agent === agent);
    const ids = [...new Set(mine.map(run => run.scenario))];
    const repeat = options.repeat > 1 ? Math.max(...ids.map(id => mine.filter(run => run.scenario === id).length)) : 1;
    return ["node eval/run.ts", `--scenarios ${ids.join(",")}`, `--agents ${agent}`, ...(repeat > 1 ? [`--repeat ${repeat}`] : []), ...(options.judge ? [] : ["--no-judge"]), `--round ${round}-rerun-${agent}`].join(" ");
  });
}

const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function summary(round: string, meta: RoundMeta, runs: RunRecord[], options: Pick<Options, "repeat" | "judge"> = { repeat: 1, judge: true }, realState?: RealStateVerdict): string {
  const condition = (run: RunRecord) => {
    const failed = run.checks.filter(check => !check.pass);
    if (run.result !== "fail" || run.timedOut || failed.length === 0) return undefined;
    return KNOWN_CONDITIONS.find(entry => entry.scenario === run.scenario && entry.agent === run.agent
      && failed.every(check => entry.expectedFailedChecks.includes(check.id)));
  };
  const judgeCell = (judge: RunRecord["judge"]) => typeof judge === "string" ? judge : judge === null ? "judge_error" : judge.verdict;
  const judgeOnlyPartial = (run: RunRecord) => run.result === "partial" && !run.timedOut
    && run.checks.length > 0 && run.checks.every(check => check.pass)
    && typeof run.judge === "object" && run.judge?.verdict === "partial";
  const lines = [
    `# agent-eval round ${round}`, "",
    "Row for the results table in docs/usability-eval/rounds-<YYYY-MM>.md:", "",
    "```", roundRow(meta, runs), "```", "",
    "## Runs", "",
    "| Scenario | Agent | n | Result | Failed checks | Judge | Layer | Seconds | Exit |",
    "|---|---|---|---|---|---|---|---|---|",
    ...runs.map(run => `| ${run.scenario} | ${run.agent} | ${run.n} | ${run.result} | ${cell(run.checks.filter(c => !c.pass).map(c => c.id).join(", "))} | ${judgeCell(run.judge)} | ${condition(run) ? "known" : typeof run.judge === "object" && run.judge ? run.judge.layer : ""} | ${run.durationSec ?? ""} | ${run.timedOut ? "timeout" : run.exitCode ?? ""} |`),
    "", ...runs.filter(run => condition(run)).map(run => `- ${run.scenario} / ${run.agent} #${run.n}: ${condition(run)!.note}; recorded result: ${run.result}.`),
  ];
  for (const [heading, description, group] of [
    ["Judge-only partials", "All automatic checks passed; only the judge scored these runs partial. Results are retained for review.", runs.filter(judgeOnlyPartial)],
    ["Issue candidates", "Every run that did not pass outside the known conditions and judge-only partials above, with what the checks and the judge saw. Confirm against the transcript before recording an issue.", runs.filter(run => run.result !== "pass" && !notMeasured(run) && !condition(run) && !judgeOnlyPartial(run))],
    ["Not measured", "Runs a usage limit stopped (usage_limit) or kept from starting or from their judge (not_run). The round exits 1 while any is left; fill them from the same package with the commands below.", runs.filter(notMeasured)],
  ] as const) {
    lines.push("", `## ${heading}`, "", description, "");
    if (group.length === 0) lines.push("None.");
    for (const run of group) {
      lines.push(`- **${run.scenario} / ${run.agent} #${run.n}** (${run.result}) — \`${run.dir}\``);
      for (const check of run.checks.filter(c => !c.pass)) lines.push(`  - check \`${check.id}\`: ${cell(check.detail)}`);
      if (typeof run.judge === "object" && run.judge) {
        for (const reason of run.judge.reasons) lines.push(`  - judge (${run.judge.layer}): ${cell(reason)}`);
        for (const stall of run.judge.stalls) lines.push(`  - stall: ${cell(stall)}`);
      }
    }
  }
  const reruns = rerunCommand(round, runs, options);
  if (reruns.length) lines.push("", "```", ...reruns, "```");
  if (realState) {
    const detail = realState.reasons.length ? `: ${realState.reasons.join("; ")}` : "";
    lines.push("", "## Real-state", "", `${realState.verdict}${detail}`);
  }
  return lines.join("\n") + "\n";
}
