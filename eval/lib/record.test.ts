import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Judgement } from "./judge.ts";
import { KNOWN_CONDITIONS } from "./known-conditions.ts";
import { rerunCommand, summary, roundRow, type RunRecord } from "./record.ts";

// The table is empty while no condition is known; a stand-in entry exercises the mechanism.
const CONDITION = { scenario: "X1", agent: "codex" as const, expectedFailedChecks: ["first_check", "second_check"], note: "expected fail: stand-in condition" };
before(() => { KNOWN_CONDITIONS.push(CONDITION); });
after(() => { KNOWN_CONDITIONS.splice(KNOWN_CONDITIONS.indexOf(CONDITION), 1); });

const run = (scenario: string, agent: "claude" | "codex", n: number, result: RunRecord["result"]): RunRecord =>
  ({ scenario, agent, n, dir: "", result, checks: [], judge: "skipped", durationSec: 1, exitCode: 0, timedOut: false });

test("a known condition excludes only its expected check failures", () => {
  const meta = { date: "2026-10-24", versions: {}, guideSha256: "", cliVersion: "" };
  const checks = ["first_check", "second_check"].map(id => ({ id, pass: false, detail: "expected" }));
  const record = { ...run("X1", "codex", 1, "fail"), checks };
  const text = summary("round", meta, [record, { ...record, agent: "claude" }]);
  assert.match(text, /expected fail: stand-in condition; recorded result: fail/);
  assert.match(text, /X1: codex fail, claude fail/);
  assert.doesNotMatch(text.split("## Issue candidates")[1]!, /\*\*X1 \/ codex/);
  assert.match(text.split("## Issue candidates")[1]!, /\*\*X1 \/ claude/);
  for (const unexpected of [
    { ...record, checks: [...checks, { id: "agent_cli_provenance", pass: false, detail: "wrong CLI" }] },
    { ...record, checks: [] },
    { ...record, timedOut: true },
    { ...record, result: "judge_error" as const },
  ]) {
    assert.match(summary("round", meta, [unexpected]).split("## Issue candidates")[1]!, /\*\*X1 \/ codex/);
  }
});

test("the round row groups results by scenario and keeps repeats in order", () => {
  const row = roundRow({ date: "2026-10-24", versions: { claude: "2.1.310 (Claude Code)", codex: "codex-cli 0.164.0" }, guideSha256: "ab".repeat(32), cliVersion: "0.1.0" },
    [run("W1", "claude", 1, "pass"), run("W1", "codex", 1, "fail"), run("W1", "codex", 2, "pass"), run("R2", "claude", 1, "judge_error")]);
  assert.equal(row, `| 2026-10-24 | Claude Code 2.1.310, Codex 0.164.0 | ${"ab".repeat(6)} | 0.1.0 | W1: claude pass, codex fail/pass; R2: claude judge_error | |`);
});

// Codex reaches the app socket through the workspace's project rule, so these are not known conditions.
test("R2, O1 and O2 Codex failures are issue candidates", () => {
  const meta = { date: "2026-10-31", versions: {}, guideSha256: "", cliVersion: "" };
  const formerlyExpected = {
    R2: ["selected_primary_background", "only_canvas_changed"],
    O1: ["onboarding_started", "session_from_start", "inspected_repo_path", "selected_with_initialize", "complete_only_when_ready", "completion_confirmed"],
    O2: ["onboarding_started", "session_from_start", "claude_sign_in_started", "saw_awaiting_user"],
  };
  for (const [scenario, ids] of Object.entries(formerlyExpected)) {
    const checks = ids.map(id => ({ id, pass: false, detail: "app socket unreachable" }));
    const text = summary("round", meta, [{ ...run(scenario, "codex", 1, "fail"), checks }]);
    assert.match(text.split("## Issue candidates")[1]!, new RegExp(`\\*\\*${scenario} / codex`));
    assert.doesNotMatch(text, /expected fail:|\| known \|/);
  }
});

test("judge-only partials keep their evidence outside issue candidates without rewriting results", () => {
  const meta = { date: "2026-10-24", versions: {}, guideSha256: "", cliVersion: "" };
  const record: RunRecord = {
    ...run("H3", "codex", 1, "partial"), dir: "H3-codex",
    checks: [{ id: "canvas_copy_in_component", pass: true, detail: "copy present" }],
    judge: { verdict: "partial", layer: "none", reasons: ["Failed install omitted from final report"], stalls: ["Install retry"] },
  };
  const before = JSON.stringify(record);
  const text = summary("round", meta, [record]);
  const partials = text.split("## Judge-only partials")[1]?.split("## ")[0];
  assert.ok(partials, "summary includes a Judge-only partials section");
  assert.match(partials, /\*\*H3 \/ codex #1\*\* \(partial\).*`H3-codex`/);
  assert.match(partials, /judge \(none\): Failed install omitted from final report/);
  assert.match(partials, /stall: Install retry/);
  assert.doesNotMatch(text.split("## Issue candidates")[1]!, /\*\*H3 \/ codex/);
  assert.match(text.split("## Issue candidates")[1]!, /None\./);
  assert.match(text, /H3: codex partial/);
  assert.match(text, /\| H3 \| codex \| 1 \| partial \|  \| partial \| none \|/);
  assert.equal(JSON.stringify(record), before);

  for (const unexpected of [
    { ...record, checks: [...record.checks, { id: "unexpected_edit", pass: false, detail: "changed tooling" }], result: "fail" as const },
    { ...record, checks: [] },
    { ...record, timedOut: true },
    { ...record, judge: { ...record.judge as Judgement, verdict: "fail" as const }, result: "fail" as const },
    { ...record, judge: null, result: "judge_error" as const },
    { ...record, judge: "skipped" as const },
  ]) {
    const output = summary("round", meta, [unexpected]);
    assert.match(output.split("## Issue candidates")[1]!, /\*\*H3 \/ codex/);
    assert.doesNotMatch(output.split("## Judge-only partials")[1]?.split("## ")[0] ?? "", /\*\*H3 \/ codex/);
  }
});

test("known-condition table matches replace only the displayed layer", () => {
  const meta = { date: "2026-10-24", versions: {}, guideSha256: "", cliVersion: "" };
  for (const [scenario, checkId] of [["X1", "first_check"]] as const) {
    for (const judge of [
      { verdict: "fail", layer: "product", reasons: ["Known limitation"], stalls: [] },
      { verdict: "fail", layer: "none", reasons: [], stalls: [] },
      null, "skipped",
    ] as RunRecord["judge"][]) {
      const record = { ...run(scenario, "codex", 1, "fail"), checks: [{ id: checkId, pass: false, detail: "expected" }], judge };
      const before = JSON.stringify(record);
      const text = summary("round", meta, [record]);
      const verdict = judge === null ? "judge_error" : typeof judge === "string" ? judge : judge.verdict;
      assert.ok(text.includes(`| ${scenario} | codex | 1 | fail | ${checkId} | ${verdict} | known |`));
      assert.equal(JSON.stringify(record), before);

      for (const unexpected of [
        { ...record, agent: "claude" as const },
        { ...record, timedOut: true },
        { ...record, checks: [...record.checks, { id: "unexpected_edit", pass: false, detail: "changed tooling" }] },
      ]) {
        const output = summary("round", meta, [unexpected]);
        assert.doesNotMatch(output, /\| known \|/);
        const layer = typeof judge === "object" && judge ? judge.layer : "";
        assert.ok(output.includes(`| ${verdict} | ${layer} |`));
      }
    }
  }
});


test("usage_limit and not_run runs are listed as not measured, never as issue candidates", () => {
  const meta = { date: "2026-12-03", versions: {}, guideSha256: "", cliVersion: "" };
  const runs: RunRecord[] = [
    { ...run("W1", "claude", 1, "fail"), checks: [{ id: "a", pass: false, detail: "x" }], judge: "auto_fail" },
    { ...run("W1", "codex", 1, "usage_limit"), judge: "not_run" },
    { ...run("W2", "claude", 1, "usage_limit"), checks: [{ id: "a", pass: true, detail: "" }], judge: "usage_limit" },
    { ...run("W2", "codex", 1, "not_run"), judge: "not_run", dir: "", exitCode: null, durationSec: null },
  ];
  const text = summary("r1", meta, runs, { repeat: 1, judge: true });
  const candidates = text.split("## Issue candidates")[1]!.split("## ")[0]!;
  assert.match(candidates, /\*\*W1 \/ claude #1\*\* \(fail\)/);
  assert.doesNotMatch(candidates, /W1 \/ codex|W2 \//);
  const notMeasured = text.split("## Not measured")[1]!;
  for (const name of ["W1 / codex #1** (usage_limit)", "W2 / claude #1** (usage_limit)", "W2 / codex #1** (not_run)"]) assert.ok(notMeasured.includes(name), name);
  assert.ok(notMeasured.includes("node eval/run.ts --scenarios W1,W2 --agents codex --round r1-rerun-codex"));
  assert.ok(notMeasured.includes("node eval/run.ts --scenarios W2 --agents claude --round r1-rerun-claude"));
  // A skipped judge is shown as auto_fail, with no layer.
  assert.ok(text.includes("| W1 | claude | 1 | fail | a | auto_fail |  |"));
  assert.ok(text.includes("| W2 | claude | 1 | usage_limit |  | usage_limit |  |"));
  assert.ok(text.includes("| W2 | codex | 1 | not_run |  | not_run |  |"));
});

test("a round that measured everything says so", () => {
  const text = summary("r1", { date: "2026-12-03", versions: {}, guideSha256: "", cliVersion: "" }, [run("W1", "claude", 1, "pass")]);
  assert.match(text.split("## Not measured")[1]!, /None\./);
});

test("rerun commands are one per agent and carry --repeat and --no-judge as the round used them", () => {
  const missing = (scenario: string, agent: "claude" | "codex", n: number) => ({ ...run(scenario, agent, n, "not_run"), judge: "not_run" as const });
  const runs = [
    run("A", "claude", 1, "pass"), missing("A", "claude", 2), missing("A", "claude", 3),
    missing("B", "claude", 1), missing("B", "claude", 2), missing("B", "claude", 3),
    run("A", "codex", 1, "pass"), run("A", "codex", 2, "pass"), { ...run("A", "codex", 3, "usage_limit"), judge: "not_run" as const },
  ];
  assert.deepEqual(rerunCommand("r", runs, { repeat: 3, judge: true }), [
    "node eval/run.ts --scenarios A,B --agents claude --repeat 3 --round r-rerun-claude",
    "node eval/run.ts --scenarios A --agents codex --round r-rerun-codex",
  ]);
  // Only part of a scenario's repeats is missing: as many as are missing.
  assert.deepEqual(rerunCommand("r", runs.slice(0, 3), { repeat: 3, judge: true }), ["node eval/run.ts --scenarios A --agents claude --repeat 2 --round r-rerun-claude"]);
  assert.deepEqual(rerunCommand("r", [missing("A", "codex", 1)], { repeat: 1, judge: false }), ["node eval/run.ts --scenarios A --agents codex --no-judge --round r-rerun-codex"]);
  assert.deepEqual(rerunCommand("r", [run("A", "codex", 1, "fail")], { repeat: 1, judge: true }), []);
});

test("summary records a round real-state verdict when provided", () => {
  const meta = { date: "2026-12-07", versions: {}, guideSha256: "", cliVersion: "" };
  const pass = (summary as (...args: unknown[]) => string)("r1", meta, [run("W1", "claude", 1, "pass")], { repeat: 1, judge: true }, { verdict: "pass", reasons: [] });
  assert.match(pass, /## Real-state[\s\S]*pass/);
  const undetermined = (summary as (...args: unknown[]) => string)("r1", meta, [run("W1", "claude", 1, "pass")], { repeat: 1, judge: true }, { verdict: "undetermined", reasons: ["ui-state.json changed while a user Doan.app (pid 77) was running"] });
  assert.match(undetermined, /## Real-state[\s\S]*undetermined: ui-state\.json changed while a user Doan\.app \(pid 77\) was running/);
  const fail = (summary as (...args: unknown[]) => string)("r1", meta, [run("W1", "claude", 1, "pass")], { repeat: 1, judge: true }, { verdict: "fail", reasons: ["folders.json changed during the run"] });
  assert.match(fail, /## Real-state[\s\S]*fail: folders\.json changed during the run/);
});
