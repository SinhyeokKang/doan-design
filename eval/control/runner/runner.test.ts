import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cleanupAfterRun, type CleanupSteps } from "./cleanup.ts";
import { EFFORT, MODELS, MAX_SCENARIOS, SNAPSHOT_FILES, mainCheckoutFrom, profilePaths } from "./config.ts";
import { planRepeat, parseControlArgs } from "./plan.ts";
import { preflightProblems, type PreflightFacts } from "./preflight.ts";
import { readSelection, selectionKey } from "./selection.ts";
import type { Session } from "./app.ts";
import { restoreSnapshot, takeSnapshot } from "./snapshot.ts";
import { callerTurnFiles, startedConversationFiles, teeConversation, teeFileName, teeFirstTime, teeLine, teePids, teeTextBetween } from "./tee.ts";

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
  assert.equal(selectionKey([]), null);
  assert.equal(selectionKey({ root: "/r", canvas: { path: ".doan/canvases/a.html" } }), ".doan/canvases/a.html##");
  assert.equal(selectionKey({ root: "/r", canvas: { path: ".doan/canvases/a.html", id: "a" }, frame: { id: "welcome", title: "Welcome" } }), ".doan/canvases/a.html#welcome#");
  assert.equal(selectionKey({ root: "/r", canvas: { path: "p" }, frame: { id: "w" }, element: { selector: "button", html: "<button>x</button>", text: "x" } }),
    selectionKey({ root: "/r", canvas: { path: "p" }, frame: { id: "w" }, element: { selector: "button", html: "<button>y</button>" } }));
  const last = { canvas: { path: "p" }, frame: { id: "w" }, element: { selector: "#last", html: "<div>2</div>", text: "2" } };
  const firstA = { canvas: { path: "p" }, frame: { id: "w" }, element: { selector: "#first-a" } };
  const firstB = { canvas: { path: "p" }, frame: { id: "w" }, element: { selector: "#first-b" } };
  assert.equal(selectionKey([last]), "p#w##last");
  assert.notEqual(selectionKey([firstA, last]), selectionKey([firstB, last]));
});

test("readSelection queries app-socket v14 and returns the whole selections list", async () => {
  const { createServer } = await import("node:net");
  const dir = await mkdtemp("/tmp/doan-ce-sel-");
  const socketPath = join(dir, "app.sock");
  const runtimeFile = join(dir, "runtime.json");
  const seenRequests: unknown[] = [];
  let replyPayload: unknown = { v: 14, ok: true, result: {} };
  const server = createServer(conn => {
    let buf = "";
    conn.on("data", chunk => {
      buf += String(chunk);
      const end = buf.indexOf("\n");
      if (end < 0) return;
      seenRequests.push(JSON.parse(buf.slice(0, end)));
      conn.end(JSON.stringify(replyPayload) + "\n");
    });
  });
  await new Promise<void>(resolve => server.listen(socketPath, resolve));
  try {
    await writeFile(runtimeFile, JSON.stringify({ v: 1, socket: socketPath, token: "t".repeat(64) }));
    assert.deepEqual(await readSelection(runtimeFile, "/r"), []);
    const selections = [
      { canvas: { path: ".doan/canvases/a.html" }, frame: { id: "f1" }, element: { selector: "#a" } },
      { canvas: { path: ".doan/canvases/a.html" }, frame: { id: "f2" }, element: { selector: "#b", html: "<b>b</b>" } },
    ];
    replyPayload = { v: 14, ok: true, result: { selections } };
    assert.deepEqual(await readSelection(runtimeFile, "/r"), selections);
    assert.deepEqual(seenRequests, [
      { v: 14, token: "t".repeat(64), root: "/r" },
      { v: 14, token: "t".repeat(64), root: "/r" },
    ]);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});

test("closeApp clears its race timer once app.close settles", async () => {
  const { closeApp } = await import("./app.ts");
  const activeTimers = new Set<ReturnType<typeof setTimeout>>();
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    const id = realSetTimeout(...args);
    activeTimers.add(id);
    return id;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout> | undefined) => {
    if (id !== undefined) activeTimers.delete(id);
    return realClearTimeout(id);
  }) as typeof clearTimeout;
  try {
    const fakeApp = {
      process: () => ({ exitCode: 0, signalCode: null, kill: () => {} }),
      evaluate: async () => {},
      close: async () => {},
    };
    await closeApp({ app: fakeApp } as unknown as Session);
    assert.equal(activeTimers.size, 0);
  } finally {
    for (const id of activeTimers) realClearTimeout(id);
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }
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

const codexTurn = (t: number) => JSON.stringify({ t, method: "turn/start", params: {} });
const codexRead = (t: number) => JSON.stringify({ t, method: "account/rateLimits/read", params: {} });

test("a tee file names its conversation, and a spawn outside a conversation names none", () => {
  assert.equal(teeConversation("claude-12--0adb9a69-f22d-4527-9c11-c33946f81a5e.jsonl"), "0adb9a69-f22d-4527-9c11-c33946f81a5e");
  assert.equal(teeConversation("codex-7.jsonl"), null);
  assert.equal(teeFileName("codex", 7, "conv-1"), "codex-7--conv-1.jsonl");
  assert.equal(teeFileName("claude", 8, undefined), "claude-8.jsonl");
  // Only id characters reach the file name.
  assert.equal(teeFileName("claude", 9, "../x y"), "claude-9.jsonl");
  assert.deepEqual(teePids(["claude-12--abc.jsonl", "codex-7.jsonl"]), [{ kind: "claude", pid: 12 }, { kind: "codex", pid: 7 }]);
});

test("each conversation's tee is its own by id; spawns with no turn or no conversation belong to neither", () => {
  const files = new Map([
    ["codex-1--caller.jsonl", `${codexTurn(10)}\n${codexTurn(300)}\n`],
    ["codex-2.jsonl", `${codexRead(250)}\n`],
    ["codex-3--other.jsonl", `${codexTurn(240)}\n`],
    ["codex-4--other2.jsonl", `${codexRead(410)}\n`],
    ["codex-5--seen.jsonl", `${codexTurn(150)}\n`],
  ]);
  assert.deepEqual(callerTurnFiles(files, "codex", "caller"), ["codex-1--caller.jsonl"]);
  assert.deepEqual(startedConversationFiles(files, "codex", "caller", new Set(["codex-5--seen.jsonl"])), ["codex-3--other.jsonl"]);
});

// control-eval-hsct-261206-2 C15-claude: the receiving conversation's provider started 1.4 s before the runner saw the
// run's turn end (it polls every 500 ms), so attributing by start time put it in the run's turn and lost the received turn.
test("the real round's receiving conversation is attributed by its id, whatever its start time", async () => {
  const dir = join(import.meta.dirname, "fixtures/tee-identity");
  const files = new Map(await Promise.all((await readdir(dir)).map(async name => [name, await readFile(join(dir, name), "utf8")] as const)));
  const caller = "0adb9a69-f22d-4527-9c11-c33946f81a5e", turnEnded = 1796515758907;
  const receiver = "claude-63701--7076d6f5-97c3-472a-a2d1-a747e05a7cd3.jsonl";
  assert.ok(teeFirstTime(files.get(receiver)!)! < turnEnded);
  assert.deepEqual(callerTurnFiles(files, "claude", caller), ["claude-63489--0adb9a69-f22d-4527-9c11-c33946f81a5e.jsonl"]);
  assert.deepEqual(startedConversationFiles(files, "claude", caller, new Set()), [receiver]);
});

test("shouldStopProvider verifies process start time against session start and tee timestamp", async () => {
  const { shouldStopProvider } = await import("./tee.ts");
  assert.equal(shouldStopProvider({ kind: "claude", comm: "/opt/claude/2.1.0", processStartedAtMs: 100_000, recordedAtMs: 100_500, sessionStartedAt: 100_200 }), true);
  // PID reused after the tee's first line.
  assert.equal(shouldStopProvider({ kind: "claude", comm: "/opt/claude/2.1.0", processStartedAtMs: 105_000, recordedAtMs: 100_500, sessionStartedAt: 100_200 }), false);
  // Pre-existing provider session started before the eval session.
  assert.equal(shouldStopProvider({ kind: "claude", comm: "/opt/claude/2.1.0", processStartedAtMs: 90_000, recordedAtMs: 100_500, sessionStartedAt: 100_200 }), false);
  // Missing start time or tee time: refuse to guess and kill.
  assert.equal(shouldStopProvider({ kind: "claude", comm: "/opt/claude/2.1.0", processStartedAtMs: undefined, recordedAtMs: 100_500, sessionStartedAt: 100_200 }), false);
  assert.equal(shouldStopProvider({ kind: "claude", comm: "/opt/claude/2.1.0", processStartedAtMs: 100_000, recordedAtMs: null, sessionStartedAt: 100_200 }), false);
  // Unrelated command name.
  assert.equal(shouldStopProvider({ kind: "claude", comm: "/bin/sleep", processStartedAtMs: 100_000, recordedAtMs: 100_500, sessionStartedAt: 100_200 }), false);
});

test("createTeeLineDecoder preserves multibyte Korean characters split across stdout chunks", async () => {
  const { StringDecoder } = await import("node:string_decoder");
  const { createTeeLineDecoder } = await import("./tee.ts");
  const lines: string[] = [];
  const feed = createTeeLineDecoder(StringDecoder, text => { lines.push(text); });
  const payload = JSON.stringify({ text: "지금 내가 보고 있는 게 뭐야?" }) + "\n";
  const bytes = Buffer.from(payload, "utf8");
  // Split right inside the 3-byte UTF-8 sequence of '지'.
  const cut = bytes.indexOf(Buffer.from("지", "utf8")) + 1;
  feed.write(bytes.subarray(0, cut));
  feed.write(bytes.subarray(cut));
  feed.end();
  assert.deepEqual(lines, [payload.trimEnd()]);
  assert.ok(!lines[0]!.includes("\uFFFD"));
  // Evaluated inside main like teeLine, so it must stay self-contained.
  assert.doesNotMatch(createTeeLineDecoder.toString(), /\bimport\b|require\(/);
});

test("real-state window captures userAppPid at start only, never lowering a mid-run Doan.app launch to undetermined", async () => {
  const { homedir } = await import("node:os");
  const { beginRealStateWindow } = await import("./round.ts");
  let call = 0;
  const userApps = async () => (++call === 1 ? [] : [999]);
  const appKey = join(homedir(), "Library/Application Support/doan/ui-state.json");
  const claudeKey = join(homedir(), ".claude/skills/doan/SKILL.md");
  const snap = (key: string, val: string) => ({ [key]: val });
  let reads = 0;
  const win = await beginRealStateWindow({
    realState: async () => (++reads === 1 ? snap(appKey, "a") : snap(appKey, "b")),
    keychainDump: async () => "",
    userApps,
    observeSubjects: async (_changed, window) => ({ [appKey]: [{ path: appKey, modifiedMs: window.startMs }] }),
  });
  assert.equal(win.userAppPid, null);
  const verdict = await win.compare();
  assert.equal(verdict.verdict, "fail");

  let reads2 = 0;
  const withUserApp = await beginRealStateWindow({
    realState: async () => (++reads2 === 1 ? snap(appKey, "a") : snap(appKey, "b")),
    keychainDump: async () => "",
    userApps: async () => [123],
    observeSubjects: async (_changed, window) => ({ [appKey]: [{ path: appKey, modifiedMs: window.startMs }] }),
  });
  assert.equal(withUserApp.userAppPid, 123);
  assert.equal((await withUserApp.compare()).verdict, "undetermined");

  let reads3 = 0;
  const claudeWithUserApp = await beginRealStateWindow({
    realState: async () => (++reads3 === 1 ? snap(claudeKey, "a") : snap(claudeKey, "b")),
    keychainDump: async () => "",
    userApps: async () => [123],
    observeSubjects: async (_changed, window) => ({ [claudeKey]: [{ path: claudeKey, modifiedMs: window.startMs }] }),
  });
  assert.equal((await claudeWithUserApp.compare()).verdict, "fail");
});

test("prepareRoundDir takes the lock before creating the round directory and releases it if mkdir fails", async () => {
  const { prepareRoundDir } = await import("../run.ts");
  const root = await mkdtemp(join(tmpdir(), "doan-control-round-"));
  const out = join(root, "round-1");
  try {
    await assert.rejects(prepareRoundDir(out, async () => { throw new Error("held"); }), /held/);
    await assert.rejects(stat(out), { code: "ENOENT" });
    const blocker = join(root, "file");
    await writeFile(blocker, "x");
    let released = false;
    await assert.rejects(prepareRoundDir(join(blocker, "child"), async () => ({ pid: 2, startedAt: 2 }), async () => { released = true; }));
    assert.equal(released, true);
    const lock = await prepareRoundDir(out, async () => ({ pid: 1, startedAt: 1 }));
    assert.deepEqual(lock, { pid: 1, startedAt: 1 });
    assert.equal((await stat(out)).isDirectory(), true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("judgeWithRealState skips on abort, opens no window when no judge runs, and reports a judge real-state FAIL", async () => {
  const { judgeWithRealState } = await import("../run.ts");
  let called = false;
  let windows = 0;
  const startWindow = async () => {
    windows++;
    return {
      userAppPid: null,
      compare: async () => ({ verdict: "fail" as const, reasons: ["userData:ui-state.json changed"] }),
    };
  };
  const skipped = await judgeWithRealState(
    async () => { called = true; },
    { abort: () => "interrupted by SIGINT", label: "C1-claude", outcome: "pass", startWindow },
  );
  assert.equal(called, false);
  assert.equal(windows, 0);
  assert.deepEqual(skipped.problems, []);

  // auto_fail / not_judged never spawn a judge process, so they must not take a real-state snapshot.
  const noProcess = await judgeWithRealState(
    async () => { called = true; },
    { abort: () => null, label: "C1-claude", outcome: "fail", startWindow },
  );
  assert.equal(called, true);
  assert.equal(windows, 0);
  assert.deepEqual(noProcess.problems, []);

  called = false;
  const failed = await judgeWithRealState(
    async () => { called = true; },
    { abort: () => null, label: "C1-claude", outcome: "pass", startWindow },
  );
  assert.equal(called, true);
  assert.equal(windows, 1);
  assert.match(failed.problems.join("\n"), /C1-claude \(judge\): real-state FAIL/);
});

test("control-eval signal handler calls killRunning so a detached judge is stopped and later spawns are refused", async () => {
  const { createSignalHandler } = await import("../../lib/signals.ts");
  let killed = 0, exited: number | null = null, signalSeen: string | null = null;
  const onSignal = createSignalHandler({
    killRunning: () => { killed++; },
    exit: code => { exited = code; },
    onFirst: sig => { signalSeen = sig; },
  });
  onSignal("SIGINT");
  assert.equal(signalSeen, "SIGINT");
  assert.equal(killed, 1);
  assert.equal(exited, null);
  onSignal("SIGINT");
  assert.equal(exited, 130);
});

// A closed terminal hangs up twice: the shell, then the kernel as the session ends.
test("a repeated SIGHUP leaves the cleanup running; a later Ctrl-C still exits", async () => {
  const { createSignalHandler } = await import("../../lib/signals.ts");
  const exits: number[] = [];
  let kills = 0;
  const onSignal = createSignalHandler({ killRunning: () => { kills++; }, exit: code => { exits.push(code); }, onFirst: () => {} });
  onSignal("SIGHUP");
  onSignal("SIGHUP");
  assert.deepEqual([kills, exits], [1, []]);
  onSignal("SIGINT");
  assert.deepEqual(exits, [129]);
});
