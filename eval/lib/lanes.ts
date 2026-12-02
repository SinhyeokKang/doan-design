import { judgeFor, type Result } from "./judge.ts";
import type { Agent } from "./args.ts";
import type { RunRecord } from "./record.ts";

// One lane per agent: runs of one agent are sequential, the two agents run side by side. A usage limit of either
// provider, as agent or as judge, stops both lanes; each repetition checks the shared set when it starts, and runOne
// checks it again before calling the judge (ARCHITECTURE §14 'Result').
export async function runLanes<S extends { id: string }>(
  scenarios: readonly S[], agents: readonly Agent[], repeat: number,
  runOne: (scenario: S, agent: Agent, n: number, limited: ReadonlySet<Agent>) => Promise<RunRecord>,
  stopped: () => boolean = () => false,
): Promise<RunRecord[]> {
  const limited = new Set<Agent>();
  const empty = (scenario: string, agent: Agent, n: number, result: Result, extra: Partial<RunRecord> = {}): RunRecord =>
    ({ scenario, agent, n, dir: "", result, checks: [], judge: "not_run", durationSec: null, exitCode: null, timedOut: false, ...extra });
  const lanes = await Promise.all(agents.map(async agent => {
    const mine: RunRecord[] = [];
    for (const scenario of scenarios)
      for (let n = 1; n <= repeat; n++) {
        if (stopped()) return mine;
        if (limited.size) { mine.push(empty(scenario.id, agent, n, "not_run")); continue; }
        // One broken run is recorded as a failure; the lane and the round go on.
        let record: RunRecord;
        try {
          record = await runOne(scenario, agent, n, limited);
        } catch (error) {
          console.error(`error ${scenario.id}-${agent}-${n}: ${(error as Error).message}`);
          record = empty(scenario.id, agent, n, "fail", { checks: [{ id: "runner_error", pass: false, detail: (error as Error).stack ?? String(error) }], judge: "skipped" });
        }
        if (record.judge === "usage_limit") limited.add(judgeFor(agent));
        else if (record.result === "usage_limit") limited.add(agent);
        mine.push(record);
      }
    return mine;
  }));
  return scenarios.flatMap(s => lanes.flat().filter(r => r.scenario === s.id));
}
