import assert from "node:assert/strict";
import { test } from "node:test";
import type { Agent } from "./args.ts";
import type { JudgeCell, Result } from "./judge.ts";
import { runLanes } from "./lanes.ts";
import type { RunRecord } from "./record.ts";

const scenarios = [{ id: "A" }, { id: "B" }, { id: "C" }];
const record = (scenario: string, agent: Agent, n: number, result: Result, judge: JudgeCell = "skipped"): RunRecord =>
  ({ scenario, agent, n, dir: `${scenario}-${agent}-${n}`, result, checks: [], judge, durationSec: 1, exitCode: 0, timedOut: false });
const outcome = (runs: RunRecord[]) => runs.map(run => `${run.scenario}/${run.agent}/${run.n}:${run.result}`);

test("every repetition runs, ordered by scenario, when nothing hits a limit", async () => {
  const runs = await runLanes(scenarios.slice(0, 2), ["claude", "codex"], 2, async (scenario, agent, n) => record(scenario.id, agent, n, "pass"));
  assert.deepEqual(outcome(runs), [
    "A/claude/1:pass", "A/claude/2:pass", "A/codex/1:pass", "A/codex/2:pass",
    "B/claude/1:pass", "B/claude/2:pass", "B/codex/1:pass", "B/codex/2:pass",
  ]);
});

test("an agent's limit stops both lanes; the rest are not_run", async () => {
  const runs = await runLanes(scenarios, ["claude", "codex"], 1, async (scenario, agent, n) => {
    // Let the other lane's run settle first, so the order does not depend on timers.
    await Promise.resolve();
    return record(scenario.id, agent, n, scenario.id === "A" && agent === "claude" ? "usage_limit" : "pass", scenario.id === "A" && agent === "claude" ? "not_run" : "skipped");
  });
  assert.deepEqual(outcome(runs), ["A/claude/1:usage_limit", "A/codex/1:pass", "B/claude/1:not_run", "B/codex/1:not_run", "C/claude/1:not_run", "C/codex/1:not_run"]);
  const notRun = runs.find(run => run.result === "not_run")!;
  assert.deepEqual([notRun.judge, notRun.checks, notRun.dir, notRun.exitCode], ["not_run", [], "", null]);
});

test("a judge's limit is the judge's provider: the other lane sees it before its judge and both stop", async () => {
  const seen: string[] = [];
  const runs = await runLanes(scenarios.slice(0, 2), ["claude", "codex"], 1, async (scenario, agent, n, limited) => {
    // The Codex lane's first run is still going when the Claude lane's Claude judge hits the limit.
    if (agent === "codex") await new Promise(resolve => setImmediate(resolve));
    seen.push(`${scenario.id}/${agent}:${[...limited].join(",")}`);
    if (agent === "claude" && scenario.id === "A") return record("A", "claude", n, "usage_limit", "usage_limit");
    return record(scenario.id, agent, n, limited.size ? "not_run" : "pass", limited.size ? "not_run" : "skipped");
  });
  assert.deepEqual(seen, ["A/claude:", "A/codex:claude"]);
  assert.deepEqual(outcome(runs), ["A/claude/1:usage_limit", "A/codex/1:not_run", "B/claude/1:not_run", "B/codex/1:not_run"]);
});

test("a run already going finishes, and the limit is checked when the next repetition starts", async () => {
  let release!: () => void;
  const codexRunning = new Promise<void>(resolve => { release = resolve; });
  const started: string[] = [];
  const runs = await runLanes(scenarios.slice(0, 2), ["claude", "codex"], 2, async (scenario, agent, n) => {
    started.push(`${scenario.id}/${agent}/${n}`);
    if (agent === "codex") { await codexRunning; return record(scenario.id, agent, n, "pass"); }
    release();
    return record(scenario.id, agent, n, "usage_limit", "not_run");
  });
  assert.deepEqual(started, ["A/claude/1", "A/codex/1"]);
  assert.deepEqual(outcome(runs), [
    "A/claude/1:usage_limit", "A/claude/2:not_run", "A/codex/1:pass", "A/codex/2:not_run",
    "B/claude/1:not_run", "B/claude/2:not_run", "B/codex/1:not_run", "B/codex/2:not_run",
  ]);
});

test("both providers limited still leaves every repetition recorded once", async () => {
  const runs = await runLanes(scenarios, ["claude", "codex"], 1, async (scenario, agent, n) => record(scenario.id, agent, n, "usage_limit", "not_run"));
  assert.deepEqual(outcome(runs), ["A/claude/1:usage_limit", "A/codex/1:usage_limit", "B/claude/1:not_run", "B/codex/1:not_run", "C/claude/1:not_run", "C/codex/1:not_run"]);
});

test("a run that throws is a failed run and its lane goes on", async () => {
  const runs = await runLanes(scenarios.slice(0, 2), ["codex"], 1, async (scenario, agent, n) => {
    if (scenario.id === "A") throw new Error("workspace broke");
    return record(scenario.id, agent, n, "pass");
  });
  assert.deepEqual(outcome(runs), ["A/codex/1:fail", "B/codex/1:pass"]);
  assert.equal(runs[0]!.checks[0]!.id, "runner_error");
});

test("a stopped round starts no further repetition", async () => {
  let stop = false;
  const runs = await runLanes(scenarios, ["claude"], 1, async (scenario, agent, n) => { stop = true; return record(scenario.id, agent, n, "pass"); }, () => stop);
  assert.deepEqual(outcome(runs), ["A/claude/1:pass"]);
});
