import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cleanupAfterRun, type CleanupSteps } from "./cleanup.ts";
import { EFFORT, MODELS, MAX_SCENARIOS, SNAPSHOT_FILES, mainCheckoutFrom, profilePaths } from "./config.ts";
import { planRepeat, parseControlArgs } from "./plan.ts";
import { preflightProblems, type PreflightFacts } from "./preflight.ts";
import { selectionKey } from "./selection.ts";
import { restoreSnapshot, takeSnapshot } from "./snapshot.ts";
import { callerTurnFiles, startedConversationFiles, teeFirstTime, teeLine, teeTextBetween } from "./tee.ts";

test("models live in one place: Claude haiku and Codex gpt-6-luna at high effort", () => {
  assert.deepEqual(MODELS, { claude: "haiku", codex: "gpt-6-luna" });
  assert.equal(EFFORT, "high");
  assert.deepEqual(SNAPSHOT_FILES, ["folders.json", "auto-folders.json", "canvas-seen.json", "onboarding.json", "preferences.json", "ui-state.json"]);
});

test("the main checkout is the parent of git's common dir, from a worktree or the main checkout itself", () => {
  assert.equal(mainCheckoutFrom("/Users/x/code/doan-design/.git", "/Users/x/orca/ws/ce-b4"), "/Users/x/code/doan-design");
  assert.equal(mainCheckoutFrom(".git", "/Users/x/code/doan-design"), "/Users/x/code/doan-design");
  assert.throws(() => mainCheckoutFrom("/Users/x/bare.git", "/Users/x"), /common dir/);
  assert.deepEqual(profilePaths("/m"), {
    root: "/m/.scratch/control-eval", profile: "/m/.scratch/control-eval/profile", home: "/m/.scratch/control-eval/home",
    seed: "/m/.scratch/control-eval/seed", snapshot: "/m/.scratch/control-eval/snapshot",
    electron: "/m/app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
  });
});

test("arguments follow eval/run.ts, the judge and the self-test included", () => {
  const now = new Date(2026, 11, 6, 1, 2, 3);
  assert.deepEqual(parseControlArgs(["--scenarios", "C1", "--agents", "claude", "--no-judge"], now),
    { scenarios: ["C1"], agents: ["claude"], repeat: 1, round: "20261206-010203", selfTest: false, judge: false });
  assert.equal(parseControlArgs(["--scenarios", "C1"], now).judge, true);
  assert.equal(parseControlArgs(["--self-test"], now).selfTest, true);
  assert.throws(() => parseControlArgs(["--bogus", "--no-judge"], now), /unknown argument/);
  const many = Array.from({ length: MAX_SCENARIOS + 1 }, (_, i) => `C${i + 1}`).join(",");
  assert.throws(() => parseControlArgs(["--scenarios", many, "--no-judge"], now), new RegExp(`at most ${MAX_SCENARIOS}`));
});

test("--repeat runs a scenario again only after a fail, timeout or setup_error, up to N attempts", () => {
  assert.equal(planRepeat([], 3), true);
  assert.equal(planRepeat(["fail"], 3), true);
  assert.equal(planRepeat(["fail", "timeout"], 3), true);
  assert.equal(planRepeat(["fail", "setup_error", "fail"], 3), false);
  assert.equal(planRepeat(["pass"], 3), false);
  assert.equal(planRepeat(["not_run"], 3), false);
  assert.equal(planRepeat(["fail"], 1), false);
});

const goodFacts = (over: Partial<PreflightFacts> = {}): PreflightFacts => ({
  seed: "/m/seed", folders: ["/m/seed"], conversations: 0,
  claudeSettings: { permissions: { allow: [] }, disableClaudeAiConnectors: true },
  models: { claude: ["default", "haiku", "sonnet"] }, agents: ["claude"], ...over,
});

test("preflight passes a profile with only the seed, no conversations, the connector opt-out and the run's model listed", () => {
  assert.deepEqual(preflightProblems(goodFacts()), []);
});

test("preflight refuses another registered project and says how to fix it", () => {
  const problems = preflightProblems(goodFacts({ folders: ["/m/seed", "/Users/x/code/real"] }));
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /exactly \[\/m\/seed\]/);
  assert.match(problems[0]!, /prepare-profile\.mjs|remove the other projects/);
  assert.equal(preflightProblems(goodFacts({ folders: [] })).length, 1);
  assert.equal(preflightProblems(goodFacts({ folders: null })).length, 1);
});

test("preflight refuses leftover conversations, a missing connector opt-out and ENABLE_TOOL_SEARCH", () => {
  assert.match(preflightProblems(goodFacts({ conversations: 2 })).join("\n"), /2 conversations/);
  assert.match(preflightProblems(goodFacts({ conversations: null })).join("\n"), /conversations/);
  assert.match(preflightProblems(goodFacts({ claudeSettings: { permissions: {} } })).join("\n"), /disableClaudeAiConnectors/);
  assert.match(preflightProblems(goodFacts({ claudeSettings: null })).join("\n"), /disableClaudeAiConnectors/);
  assert.match(preflightProblems(goodFacts({ claudeSettings: { disableClaudeAiConnectors: true, env: { ENABLE_TOOL_SEARCH: "false" } } })).join("\n"), /ENABLE_TOOL_SEARCH/);
});

test("preflight refuses a signed-out provider or a model missing from its list, for the agents of the round only", () => {
  assert.match(preflightProblems(goodFacts({ models: { claude: { error: "signed out" } } })).join("\n"), /claude.*sign in again/);
  assert.match(preflightProblems(goodFacts({ models: { claude: ["sonnet"] } })).join("\n"), /haiku.*not in the claude model list/);
  assert.match(preflightProblems(goodFacts({ models: {} })).join("\n"), /claude/);
  assert.deepEqual(preflightProblems(goodFacts({ models: { claude: ["haiku"], codex: { error: "quota" } } })), []);
  assert.match(preflightProblems(goodFacts({ agents: ["claude", "codex"], models: { claude: ["haiku"], codex: ["gpt-5.6-luna"] } })).join("\n"), /gpt-6-luna/);
});

test("a selection key names the canvas, frame and element only, so html and text changes do not count", () => {
  assert.equal(selectionKey(null), null);
  assert.equal(selectionKey(undefined), null);
  assert.equal(selectionKey({ root: "/r", canvas: { path: ".doan/canvases/a.html" } }), ".doan/canvases/a.html##");
  assert.equal(selectionKey({ root: "/r", canvas: { path: ".doan/canvases/a.html", id: "a" }, frame: { id: "welcome", title: "Welcome" } }), ".doan/canvases/a.html#welcome#");
  assert.equal(selectionKey({ root: "/r", canvas: { path: "p" }, frame: { id: "w" }, element: { selector: "button", html: "<button>x</button>", text: "x" } }),
    selectionKey({ root: "/r", canvas: { path: "p" }, frame: { id: "w" }, element: { selector: "button", html: "<button>y</button>" } }));
});

test("the tee writes Claude frames of both directions except stream events", () => {
  assert.deepEqual(teeLine("claude", "out", { type: "system", subtype: "init", model: "m" }, 5), { t: 5, dir: "out", frame: { type: "system", subtype: "init", model: "m" } });
  assert.deepEqual(teeLine("claude", "in", { type: "user", message: {} }, 6), { t: 6, dir: "in", frame: { type: "user", message: {} } });
  assert.equal(teeLine("claude", "out", { type: "stream_event", event: {} }, 7), null);
});

test("the tee writes raw Codex JSON-RPC messages with the time added, except text deltas", () => {
  assert.deepEqual(teeLine("codex", "in", { method: "turn/start", id: 3, params: { model: "gpt-6-luna", effort: "high" } }, 9),
    { t: 9, method: "turn/start", id: 3, params: { model: "gpt-6-luna", effort: "high" } });
  assert.deepEqual(teeLine("codex", "out", { id: 3, result: { turn: {} } }, 10), { t: 10, id: 3, result: { turn: {} } });
  assert.equal(teeLine("codex", "out", { method: "item/agentMessage/delta", params: { delta: "x" } }, 11), null);
  // The hook evaluates this function's own source inside the app's main process, so it must stand alone.
  assert.doesNotMatch(teeLine.toString(), /\bimport\b|require\(/);
});

test("teeTextBetween keeps the lines of one turn's time window across tee files, in time order", () => {
  const a = [JSON.stringify({ t: 1, dir: "out", frame: { type: "x" } }), JSON.stringify({ t: 20, dir: "out", frame: { type: "late" } })].join("\n");
  const b = [JSON.stringify({ t: 5, dir: "out", frame: { type: "y" } }), "{broken", ""].join("\n");
  assert.deepEqual(teeTextBetween([a, b], 2, 10).split("\n").map(line => JSON.parse(line).frame.type), ["y"]);
  assert.deepEqual(teeTextBetween([a, b], 0, 30).split("\n").map(line => JSON.parse(line).t), [1, 5, 20]);
  assert.equal(teeTextBetween([], 0, 1), "");
});

test("a snapshot restores changed and added allow-listed files, deletes the snapshot and leaves other files alone", async () => {
  const root = await mkdtemp(join(tmpdir(), "doan-control-snap-"));
  const profile = join(root, "profile"), snapshot = join(root, "snapshot");
  try {
    await mkdir(join(profile, "agent-auth"), { recursive: true });
    await writeFile(join(profile, "folders.json"), '["/seed"]');
    await writeFile(join(profile, "ui-state.json"), "{}");
    await writeFile(join(profile, "agent-auth", "token"), "before");
    const taken = await takeSnapshot(profile, snapshot);
    assert.deepEqual(Object.keys(taken.files).sort(), [...SNAPSHOT_FILES].sort());
    assert.equal(taken.files["preferences.json"], null);
    await writeFile(join(profile, "folders.json"), '["/seed","/other"]');
    await writeFile(join(profile, "preferences.json"), "{}");
    await writeFile(join(profile, "agent-auth", "token"), "refreshed");
    const restored = await restoreSnapshot(profile, snapshot);
    assert.deepEqual(restored, { ok: true, mismatches: [] });
    assert.equal(await readFile(join(profile, "folders.json"), "utf8"), '["/seed"]');
    await assert.rejects(stat(join(profile, "preferences.json")), { code: "ENOENT" });
    assert.equal(await readFile(join(profile, "agent-auth", "token"), "utf8"), "refreshed");
    await assert.rejects(stat(snapshot), { code: "ENOENT" });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("takeSnapshot refuses to overwrite a leftover snapshot", async () => {
  const root = await mkdtemp(join(tmpdir(), "doan-control-snap-"));
  try {
    await mkdir(join(root, "profile"));
    await takeSnapshot(join(root, "profile"), join(root, "snapshot"));
    await assert.rejects(takeSnapshot(join(root, "profile"), join(root, "snapshot")), /leftover snapshot/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

function fakeSteps(over: Partial<CleanupSteps> = {}, calls: string[] = []): CleanupSteps {
  return {
    closeApp: async () => { calls.push("close"); },
    appAlive: async () => { calls.push("alive?"); return false; },
    restore: async () => { calls.push("restore"); return { ok: true, mismatches: [] }; },
    resetSeed: async () => { calls.push("seed"); },
    compareRealState: async () => { calls.push("real-state"); return { verdict: "pass", reasons: [] }; },
    ...over,
  };
}

test("cleanup closes the app, restores, resets the seed and compares real-state, in that order", async () => {
  const calls: string[] = [];
  const report = await cleanupAfterRun(fakeSteps({}, calls));
  assert.deepEqual(calls, ["close", "alive?", "restore", "seed", "real-state"]);
  assert.deepEqual(report, { restored: true, snapshotKept: false, realState: { verdict: "pass", reasons: [] }, problems: [] });
});

test("cleanup still runs after a mid-run exception, and the exception is rethrown after it", async () => {
  const calls: string[] = [];
  const { runGuarded } = await import("./cleanup.ts");
  await assert.rejects(runGuarded(async () => { calls.push("body"); throw new Error("renderer crashed"); }, fakeSteps({}, calls)), /renderer crashed/);
  assert.deepEqual(calls, ["body", "close", "alive?", "restore", "seed", "real-state"]);
});

test("an app still alive after close is never restored under: the snapshot stays and the run reports it", async () => {
  const calls: string[] = [];
  const report = await cleanupAfterRun(fakeSteps({ appAlive: async () => { calls.push("alive?"); return true; } }, calls));
  assert.deepEqual(calls, ["close", "alive?", "seed", "real-state"]);
  assert.equal(report.restored, false);
  assert.equal(report.snapshotKept, true);
  assert.match(report.problems.join("\n"), /still running.*not restored/);
});

test("a failing cleanup step is reported and does not skip the steps after it", async () => {
  const calls: string[] = [];
  const report = await cleanupAfterRun(fakeSteps({
    closeApp: async () => { calls.push("close"); throw new Error("close timed out"); },
    restore: async () => { calls.push("restore"); return { ok: false, mismatches: ["folders.json"] }; },
    resetSeed: async () => { calls.push("seed"); throw new Error("git failed"); },
  }, calls));
  assert.deepEqual(calls, ["close", "alive?", "restore", "seed", "real-state"]);
  assert.equal(report.restored, false);
  assert.match(report.problems.join("\n"), /close timed out/);
  assert.match(report.problems.join("\n"), /folders\.json/);
  assert.match(report.problems.join("\n"), /git failed/);
  const unknown = await cleanupAfterRun(fakeSteps({ appAlive: async () => { throw new Error("pgrep failed"); } }));
  assert.equal(unknown.restored, false);
  assert.equal(unknown.snapshotKept, true);
});

// Live run: a SIGINT mid-turn let Playwright's own handler kill the app and exit, leaving the lock and the snapshot.
test("after a launch only the runner's marked SIGINT/SIGTERM/SIGHUP handlers stay", async () => {
  const { keepRunnerSignalHandlers, RUNNER_SIGNAL } = await import("./app.ts");
  const foreign = () => {};
  const ours = Object.assign(() => {}, { [RUNNER_SIGNAL]: true });
  const before = { SIGINT: process.listeners("SIGINT"), SIGTERM: process.listeners("SIGTERM"), SIGHUP: process.listeners("SIGHUP") };
  try {
    process.on("SIGINT", foreign);
    process.on("SIGINT", ours);
    process.on("SIGTERM", foreign);
    process.on("SIGHUP", foreign);
    keepRunnerSignalHandlers();
    assert.deepEqual(process.listeners("SIGINT"), [ours]);
    assert.deepEqual(process.listeners("SIGTERM"), []);
    assert.deepEqual(process.listeners("SIGHUP"), []);
  } finally {
    process.removeListener("SIGINT", ours);
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) for (const listener of before[signal]) process.on(signal, listener);
  }
});

// --repeat retries a failed scenario; read as a pass rate, a pass after a retry would hide the failures, so the
// summary shows every attempt.
test("the round summary lists the attempts of each scenario and agent", async () => {
  const { summaryMarkdown } = await import("./round.ts");
  const run = (scenario: string, attempt: number, outcome: string) => ({ scenario, provider: "claude", attempt, outcome: { outcome, detail: "", limit: null }, realState: { verdict: "pass", reasons: [] } });
  const text = summaryMarkdown("r", [run("C1", 1, "fail"), run("C1", 2, "timeout"), run("C1", 3, "pass"), run("C2", 1, "pass")] as never, []);
  assert.match(text, /## Attempts/);
  assert.match(text, /- C1-claude: 3 attempts \(fail, timeout, pass\)/);
  assert.match(text, /- C2-claude: 1 attempt \(pass\)/);
});

// R3: a usage limit ends that provider's round; later runs are recorded without a launch and the round exits 1.
test("after a usage-limit run the provider's later runs are skipped as not_run and every not_run is a round problem", async () => {
  const { runProblems, skippedRun, usageLimited } = await import("./round.ts");
  const run = (outcome: string, detail: string) => ({ outcome: { outcome, detail, limit: null }, cleanup: { restored: true, snapshotKept: false, realState: { verdict: "pass", reasons: [] }, problems: [] }, realState: { verdict: "pass", reasons: [] } });
  assert.equal(usageLimited(run("not_run", "usage_limit") as never), true);
  assert.equal(usageLimited(run("not_run", "signed_out") as never), false);
  assert.equal(usageLimited(run("fail", "usage_limit") as never), false);
  const skipped = skippedRun("C4", "codex", 1, "/out/C4-codex");
  assert.deepEqual([skipped.outcome.outcome, skipped.outcome.detail, skipped.turns.length, skipped.skipped], ["not_run", "usage_limit", 0, "an earlier codex run hit its usage limit"]);
  assert.match(runProblems("C4", "codex", skipped).join("\n"), /C4-codex: not_run \(usage_limit\)/);
  assert.match(runProblems("C2", "claude", run("not_run", "signed_out") as never).join("\n"), /C2-claude: not_run \(signed_out\)/);
  assert.deepEqual(runProblems("C1", "claude", run("pass", "") as never), []);
});

// R3: Playwright installs its own SIGINT/SIGTERM/SIGHUP handlers during launch; one firing there would exit without restoring.
test("once refused, a handler other than the runner's is never added for SIGINT, SIGTERM or SIGHUP", async () => {
  const { refuseForeignSignalHandlers, RUNNER_SIGNAL } = await import("./app.ts");
  const before = { SIGINT: process.listeners("SIGINT"), SIGTERM: process.listeners("SIGTERM"), SIGHUP: process.listeners("SIGHUP") };
  const foreign = () => {};
  const ours = Object.assign(() => {}, { [RUNNER_SIGNAL]: true });
  const restore = refuseForeignSignalHandlers();
  try {
    process.on("SIGINT", foreign);
    process.addListener("SIGTERM", foreign);
    process.prependListener("SIGHUP", foreign);
    process.on("SIGINT", ours);
    process.on("exit", foreign);
    assert.deepEqual(process.listeners("SIGINT").filter(l => !before.SIGINT.includes(l)), [ours]);
    assert.deepEqual(process.listeners("SIGTERM").filter(l => !before.SIGTERM.includes(l)), []);
    assert.deepEqual(process.listeners("SIGHUP").filter(l => !before.SIGHUP.includes(l)), []);
    assert.ok(process.listeners("exit").includes(foreign));
  } finally {
    restore();
    process.removeListener("SIGINT", ours);
    process.removeListener("exit", foreign);
  }
});

test("teeFirstTime is the time of a tee file's first line, or null", () => {
  assert.equal(teeFirstTime('{"t":5,"dir":"out"}\n{"t":9}\n'), 5);
  assert.equal(teeFirstTime('{"t":7}'), 7);
  assert.equal(teeFirstTime(""), null);
  assert.equal(teeFirstTime("not json\n"), null);
});

const claudeInit = (t: number) => JSON.stringify({ t, dir: "out", frame: { type: "system", subtype: "init" } });
const claudeControl = (t: number) => JSON.stringify({ t, dir: "in", frame: { type: "control_request", request: { subtype: "initialize" } } });
const codexTurn = (t: number) => JSON.stringify({ t, method: "turn/start", params: {} });
const codexRead = (t: number) => JSON.stringify({ t, method: "account/rateLimits/read", params: {} });

test("a started conversation is a provider process with a turn start, begun after the run's turn ended", () => {
  const files = new Map([
    ["claude-1.jsonl", `${claudeInit(10)}\n`],
    // A model or skill listing, or a usage read: a provider spawn with no turn of its own.
    ["claude-2.jsonl", `${claudeControl(110)}\n`],
    ["claude-3.jsonl", `${claudeInit(120)}\n`],
  ]);
  assert.deepEqual(startedConversationFiles(files, "claude", new Set(), 100), ["claude-3.jsonl"]);
  assert.deepEqual(startedConversationFiles(new Map([["codex-4.jsonl", `${codexRead(110)}\n`], ["codex-5.jsonl", `${codexTurn(130)}\n`]]), "codex", new Set(), 100), ["codex-5.jsonl"]);
});

test("the run's turn keeps its own process and drops spawns with no turn and processes begun between its turns", () => {
  const files = new Map([
    ["codex-1.jsonl", `${codexTurn(10)}\n${codexTurn(300)}\n`],
    ["codex-2.jsonl", `${codexRead(250)}\n`],
    // A started conversation that began after the runner's scan of turn 1 and before turn 2.
    ["codex-3.jsonl", `${codexTurn(240)}\n`],
    ["codex-4.jsonl", `${codexTurn(150)}\n`],
    ["codex-5.jsonl", `${codexTurn(500)}\n`],
  ]);
  assert.deepEqual(callerTurnFiles(files, "codex", new Set(["codex-4.jsonl"]), { previousEnd: 200, startedAt: 280, endedAt: 400 }), ["codex-1.jsonl"]);
  // A Claude turn's own process begins after the turn started.
  const claude = new Map([["claude-1.jsonl", `${claudeInit(10)}\n`], ["claude-6.jsonl", `${claudeInit(290)}\n`]]);
  assert.deepEqual(callerTurnFiles(claude, "claude", new Set(), { previousEnd: 200, startedAt: 280, endedAt: 400 }), ["claude-1.jsonl", "claude-6.jsonl"]);
});
