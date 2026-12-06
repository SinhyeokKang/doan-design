// node eval/control/run.ts [--scenarios C1,C3b] [--agents claude,codex] [--repeat N] [--round <name>] [--no-judge] [--self-test]
// Real Doan app conversations on the eval profile in the main checkout's .scratch/control-eval/ (docs/ARCHITECTURE.md §14 and the control-eval skill).
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync, chmodSync, mkdirSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { killRunning } from "../lib/agent.ts";
import { acquireLock, decideLock, observeLock, releaseLock, type LockRecord } from "./lock.ts";
import type { Provider } from "./normalize.ts";
import { judgeRecord, judgeStep } from "./judging.ts";
import type { Outcome } from "./outcome.ts";
import type { RealStateVerdict } from "./real-state.ts";
import { controlScenarioIds, loadControlScenario } from "./scenario.ts";
import { runSelfTest } from "./self-test.ts";
import { Abort, refuseForeignSignalHandlers, RUNNER_SIGNAL } from "./runner/app.ts";
import { mainCheckoutFrom, profilePaths, type ProfilePaths } from "./runner/config.ts";
import { parseControlArgs, planRepeat } from "./runner/plan.ts";
import { providerPath } from "./runner/toolpath.ts";
import { beginRealStateWindow, keychainPrompt, preflight, runProblems, seedCommit, scenarioRun, skippedRun, summaryMarkdown, usageLimited, type RealStateWindow, type RoundContext, type RunRecord } from "./runner/round.ts";
import { restoreSnapshot } from "./runner/snapshot.ts";

const run = promisify(execFile);
const ROOT = dirname(dirname(import.meta.dirname));
const SCENARIOS = join(import.meta.dirname, "scenarios");

type SignalName = "SIGINT" | "SIGTERM" | "SIGHUP";
let interrupted: SignalName | null = null;
let keychain = false;
const signalCode = (signal: SignalName) => 128 + constants.signals[signal];

// First signal marks the round interrupted and kills running detached judge groups; second exits at once.
export function createSignalHandler(deps: { killRunning: () => void; exit: (code: number) => void; onFirst: (signal: SignalName) => void }): (signal: SignalName) => void {
  let first: SignalName | null = null;
  return signal => {
    if (first) { deps.exit(signalCode(first)); return; }
    first = signal;
    deps.onFirst(signal);
    deps.killRunning();
  };
}

// Acquire the lock before creating the round folder so a held lock or live app never leaves an empty folder behind.
export async function prepareRoundDir(out: string, take: () => Promise<LockRecord>, release?: (lock: LockRecord) => Promise<unknown>): Promise<LockRecord> {
  if (existsSync(out)) throw new Error(`${out} already exists; pick another --round`);
  const lock = await take();
  try {
    mkdirSync(out, { recursive: true });
  } catch (error) {
    if (release) await release(lock).catch(() => {});
    throw error;
  }
  return lock;
}

export async function judgeWithRealState(
  runJudgeFn: () => Promise<void>,
  options: { abort: () => string | null; label: string; outcome: Outcome; startWindow?: () => Promise<RealStateWindow> },
): Promise<{ verdict: RealStateVerdict | null; problems: string[] }> {
  if (options.abort()) return { verdict: null, problems: [] };
  if (judgeStep(options.outcome, true) !== true) {
    await runJudgeFn();
    return { verdict: null, problems: [] };
  }
  const win = await (options.startWindow ?? beginRealStateWindow)();
  let verdict: RealStateVerdict | null = null;
  try {
    await runJudgeFn();
  } finally {
    verdict = await win.compare();
  }
  const problems = verdict.verdict === "fail" ? [`${options.label} (judge): real-state FAIL: ${verdict.reasons.join("; ")}`] : [];
  return { verdict, problems };
}

// The path on PATH, not its link target: Claude's real file is named by version, not `claude`.
async function which(name: string): Promise<string> {
  return (await run("/usr/bin/which", [name])).stdout.trim();
}

// Doan resolves tools through the login shell; this one only sets PATH (the PoC's fake shell).
function fakeShell(dir: string, path: string): string {
  const file = join(dir, "fake-shell");
  writeFileSync(file, `#!/bin/sh\nPATH=${path}; export PATH\neval "$2"\n`);
  chmodSync(file, 0o755);
  return file;
}

async function takeLock(paths: ProfilePaths): Promise<LockRecord> {
  const decision = decideLock(await observeLock(paths.profile, paths.snapshot));
  switch (decision.state) {
    case "held": throw new Error(`another round holds the eval profile (pid ${decision.pid})`);
    case "app-alive": throw new Error(`an app is running on the eval profile (pids ${decision.pids.join(", ")}); close it and run again`);
    case "unreadable": throw new Error(`the eval profile's lock file is unreadable; check ${paths.profile}/control-eval.lock`);
    case "stale":
      if (!(await releaseLock(paths.profile, decision.lock))) throw new Error("the stale lock changed while it was being released");
      if (decision.restoreFirst) await restoreLeftover(paths);
      break;
    case "restore-first": await restoreLeftover(paths); break;
    case "free": break;
  }
  return acquireLock(paths.profile);
}

async function restoreLeftover(paths: ProfilePaths): Promise<void> {
  const restored = await restoreSnapshot(paths.profile, paths.snapshot);
  if (!restored.ok) throw new Error(`the leftover snapshot did not restore cleanly (${restored.mismatches.join(", ")}); it is kept at ${paths.snapshot}`);
  console.log(`control-eval: restored a leftover snapshot from an interrupted round`);
}

async function main(): Promise<number> {
  const options = parseControlArgs(process.argv.slice(2), new Date());
  if (options.selfTest) {
    const result = await runSelfTest();
    for (const line of result.lines) console.log(line);
    for (const problem of result.problems) console.error(`self-test: ${problem}`);
    console.log(result.problems.length ? `self-test FAIL (${result.problems.length} problem(s))` : `self-test PASS (${result.scenarios} scenarios)`);
    return result.problems.length ? 1 : 0;
  }
  const ids = options.scenarios ?? controlScenarioIds(SCENARIOS);
  const scenarios = ids.map(id => loadControlScenario(SCENARIOS, id));
  const agents = options.agents as Provider[];
  const commonDir = (await run("git", ["rev-parse", "--git-common-dir"], { cwd: ROOT })).stdout.trim();
  const paths = profilePaths(mainCheckoutFrom(commonDir, ROOT));
  for (const path of [paths.profile, paths.home, paths.seed, paths.electron]) if (!existsSync(path)) throw new Error(`missing ${path} (see the control-eval skill, 'Requirements and hard rules')`);
  const out = join(ROOT, ".scratch/control-eval", options.round);
  const lock = await prepareRoundDir(out, () => takeLock(paths), record => releaseLock(paths.profile, record));
  const build = mkdtempSync(join(tmpdir(), "doan-control-eval-"));
  const problems: string[] = [];
  const records: RunRecord[] = [];
  const keychainWatch = setInterval(() => {
    void keychainPrompt().then(found => {
      if (found) {
        keychain = true;
        killRunning();
      }
    }, () => {});
  }, 1_000);
  try {
    console.log("control-eval: building the app and the CLI from this checkout");
    await run("npm", ["--prefix", join(ROOT, "app"), "run", "build"], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024, timeout: 600_000 });
    const cli = join(build, "doan");
    await run("go", ["build", "-o", cli, "./cli/cmd/doan"], { cwd: ROOT, timeout: 600_000 });
    const toolPath = providerPath(build, Object.fromEntries(await Promise.all(agents.map(async agent => [agent, await which(agent)] as const))));
    const env: Record<string, string> = {
      HOME: paths.home, SHELL: fakeShell(build, toolPath), USER: process.env.USER ?? "", LOGNAME: process.env.LOGNAME ?? "", TMPDIR: process.env.TMPDIR ?? tmpdir(),
      PATH: "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8", DOAN_CLI: cli, DOAN_RUNTIME: join(paths.profile, "runtime.json"),
      CODEX_HOME: join(paths.home, ".codex"), CLAUDE_CONFIG_DIR: join(paths.home, ".claude"),
    };
    const ctx: RoundContext = {
      paths, root: realpathSync(paths.seed), seedCommit: await seedCommit(paths.seed), launch: { electron: paths.electron, appDir: join(ROOT, "app"), profile: paths.profile, env },
      abort: () => (interrupted ? `interrupted by ${interrupted}` : keychain ? "a Keychain prompt appeared; it was not answered" : null),
    };
    const stop = ctx.abort();
    if (stop) throw new Abort(stop);
    const pre = await preflight(ctx, join(out, "preflight"), agents);
    if (pre.length) { for (const p of pre) console.error(`control-eval preflight: ${p}`); return 1; }
    const limited = new Set<Provider>();
    for (const scenario of scenarios)
      for (const agent of agents) {
        const outcomes: RunRecord["outcome"]["outcome"][] = [];
        while (planRepeat(outcomes, options.repeat)) {
          if (ctx.abort()) break;
          const record = limited.has(agent)
            ? skippedRun(scenario.id, agent, outcomes.length + 1, join(out, `${scenario.id}-${agent}`))
            : await scenarioRun(ctx, out, scenario, agent, outcomes.length + 1);
          if (usageLimited(record)) limited.add(agent);
          if (options.judge && !record.aborted && !record.skipped) {
            const judged = await judgeWithRealState(() => judgeRecord(scenario, agent, record), { abort: ctx.abort, label: `${scenario.id}-${agent}`, outcome: record.outcome.outcome });
            problems.push(...judged.problems);
            if (judged.verdict?.verdict === "undetermined") console.log(`control-eval: judge real-state undetermined: ${judged.verdict.reasons.join("; ")}`);
          }
          records.push(record);
          outcomes.push(record.outcome.outcome);
          console.log(`control-eval: ${scenario.id} ${agent}${outcomes.length > 1 ? ` (attempt ${outcomes.length})` : ""} -> ${record.outcome.outcome}${record.outcome.detail ? ` (${record.outcome.detail.slice(0, 160)})` : ""}; real-state ${record.realState?.verdict ?? "not compared"}`);
          problems.push(...runProblems(scenario.id, agent, record));
          if (record.realState?.verdict === "undetermined") console.log(`control-eval: real-state undetermined: ${record.realState.reasons.join("; ")}`);
        }
      }
    const stopped = ctx.abort();
    if (stopped) problems.push(`stopped: ${stopped}`);
  } catch (error) {
    if (!(error instanceof Abort)) throw error;
    problems.push(`stopped: ${error.message}`, ...(error.cleanup?.problems ?? []));
    console.log(`control-eval: real-state after the stop: ${error.cleanup?.realState?.verdict ?? "not compared"}`);
    if (error.cleanup?.realState?.verdict === "fail") problems.push(`real-state FAIL: ${error.cleanup.realState.reasons.join("; ")}`);
  } finally {
    clearInterval(keychainWatch);
    rmSync(build, { recursive: true, force: true });
    await releaseLock(paths.profile, lock);
    writeFileSync(join(out, "results.json"), JSON.stringify({ round: options.round, runs: records, problems }, null, 2) + "\n");
    writeFileSync(join(out, "summary.md"), summaryMarkdown(options.round, records, problems));
    console.log(`control-eval: results in ${join(out, "summary.md")}`);
  }
  for (const problem of problems) console.error(`control-eval: ${problem}`);
  if (interrupted) return signalCode(interrupted);
  // Real-state judges the runner, not the agent: a FAIL or a cleanup problem fails the command.
  return problems.length ? 1 : 0;
}

if (import.meta.main) {
  refuseForeignSignalHandlers();
  const handleSignal = createSignalHandler({
    killRunning,
    exit: code => process.exit(code),
    onFirst: signal => { interrupted = signal; },
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, Object.assign(() => handleSignal(signal), { [RUNNER_SIGNAL]: true }));
  main().then(code => { process.exitCode = code; }, error => {
    console.error(`control-eval: ${(error as Error).message}`);
    process.exitCode = interrupted ? signalCode(interrupted) : 1;
  });
}
