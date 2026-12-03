// Keep aligned with docs/ARCHITECTURE.md §14 and .agents/skills/agent-eval/SKILL.md so rounds stay comparable.
// node eval/run.ts [--scenarios W1,R2] [--agents claude,codex] [--repeat N] [--round <name>] [--no-judge] | --self-test [--scenarios <ids>]
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { assertRealState, realState } from "../app/runtime/real-state.ts";
import { agentCommand, agentEnvironment, cliProvenance, isolateUserInstructions, killRunning, registeredCodexMcpServers, runProcess, readAgentTranscript } from "./lib/agent.ts";
import { LOG_BYTES, readArtifact } from "./lib/artifact.ts";
import { parseArgs, type Agent, type Options } from "./lib/args.ts";
import { readCallLog } from "./lib/call-log.ts";
import { createContext, judgeMaterial, sh } from "./lib/context.ts";
import { buildJudgePrompt, checkList, finalResult, fixtureProblem, judgeCommand, judgeFor, judgeNeeded, parseJudgement, trimGuideBodies, type JudgeCell, type Judgement } from "./lib/judge.ts";
import { runLanes } from "./lib/lanes.ts";
import { summary, type RoundMeta, type RunRecord } from "./lib/record.ts";
import { loadScenario, renderPrompt, scenarioIds, selectIds, type LoadedScenario } from "./lib/scenario.ts";
import type { Check, Checks } from "./lib/types.ts";
import { fakeAppErrors } from "./lib/socket.ts";
import { claudeFinal, lastErrorLine, usageLimitOf } from "./lib/usage-limit.ts";
import { copyRepo, keepCodexSessions, keepOnboardingLog, outsideCodexSandbox, prepareWorkspace, type Workspace } from "./lib/workspace.ts";

const ROOT = dirname(import.meta.dirname);
const SCENARIOS = join(ROOT, "eval/scenarios");
// The CLI bundled in the app, so agents see what users get (SKILL.md 'Requirements').
const PACKAGED_CLI = join(ROOT, "app/dist/mac-arm64/Doan.app/Contents/Resources/bin/doan");
const STUB = join(ROOT, "app/src/main/onboarding/SKILL.md");
const GUIDE = join(ROOT, "cli/internal/cli/skill.md");

const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

async function runChecks(scenario: LoadedScenario, ctx: ReturnType<typeof createContext>): Promise<Check[]> {
  try {
    const checks: Checks = (await import(join(scenario.dir, "checks.ts"))).default;
    return checkList(checks(ctx));
  } catch (error) {
    return [{ id: "checks_error", pass: false, detail: (error as Error).stack ?? String(error) }];
  }
}


// Whether a Claude or Codex process stopped at its usage limit, from the parts usageLimitOf reads; an unreadable log is no limit.
function hitLimit(kind: Agent, exitCode: number | null, stdoutPath: string, stderrPath: string): boolean {
  try {
    const read = (path: string) => readArtifact(path, LOG_BYTES).toString("utf8");
    return kind === "claude"
      ? usageLimitOf({ kind, exitCode, finalEvent: claudeFinal(read(stdoutPath)) })
      : usageLimitOf({ kind, exitCode, stderrTail: lastErrorLine(read(stderrPath)) });
  } catch {
    return false;
  }
}

async function judge(agent: Agent, prompt: string, dir: string): Promise<{ judgement: Judgement | null | "usage_limit"; raw: string }> {
  const judgeAgent = judgeFor(agent);
  // The judge's Codex home holds links to the user's sign-in while the other lane's Codex agents run.
  const cwd = outsideCodexSandbox("doan-eval-judge-");
  try {
    const outFile = join(dir, "judge-last-message.txt");
    const { cmd, args } = judgeCommand(judgeAgent, prompt, outFile);
    const env = isolateUserInstructions(judgeAgent, agentEnvironment(process.env), join(cwd, "codex-home"));
    const stdoutPath = join(dir, "judge-stdout.log"), stderrPath = join(dir, "judge-stderr.log");
    const result = await runProcess({ cmd, args, cwd, env, timeoutSec: 600, stdoutPath, stderrPath });
    const bytes = existsSync(outFile) ? readArtifact(outFile, 1 << 20) : readArtifact(stdoutPath, LOG_BYTES);
    const raw = bytes.toString("utf8");
    // The Claude judge prints plain text, so its whole stdout is its result.
    const limited = judgeAgent === "claude"
      ? usageLimitOf({ kind: "claude", exitCode: result.code, finalEvent: { isError: result.code !== 0, text: readArtifact(stdoutPath, LOG_BYTES).toString("utf8") } })
      : hitLimit("codex", result.code, stdoutPath, stderrPath);
    return { judgement: limited ? "usage_limit" : result.timedOut ? null : parseJudgement(raw), raw };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export interface RoundSetup { options: Options; cli: string; stub: string; meta: RoundMeta; out: string }

// limited: the providers a usage limit has stopped this round (runLanes); checked again before the judge.
export async function realRun(setup: RoundSetup, scenario: LoadedScenario, agent: Agent, n: number, limited: ReadonlySet<Agent> = new Set()): Promise<RunRecord> {
  const name = `${scenario.id}-${agent}${setup.options.repeat > 1 ? `-${n}` : ""}`;
  const dir = join(setup.out, name);
  mkdirSync(dir, { recursive: true });
  const ws = await prepareWorkspace({ scenario, agent, cli: setup.cli, stub: setup.stub });
  try {
    const resolutionPath = join(ws.base, "resolved-doan.txt");
    const quote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
    // Only accept a provenance report from a shell that could also append invocation evidence.
    const writable = ws.doanLog ? `: >> ${quote(ws.doanLog)} && ` : "";
    const prompt = `Evaluation setup: before doing the task, run\n${writable}command -v doan > ${quote(resolutionPath)}${scenario.shellCli ? "" : " || true"}\nfrom your shell without changing PATH. This records ${scenario.shellCli ? "the executable used for this run" : "that doan is absent from PATH (an empty file is expected)"}.\n\n` + renderPrompt(scenario.promptTemplate, ws.repo);
    writeFileSync(join(dir, "prompt.txt"), prompt);
    const { cmd, args } = agentCommand(agent, prompt, agent === "codex" ? registeredCodexMcpServers(ws.env, ws.cwd) : [], scenario.git);
    console.log(`start ${name} (${ws.cwd})`);
    const startedAt = new Date().toISOString();
    const proc = await runProcess({ cmd, args, cwd: ws.cwd, env: ws.env, timeoutSec: scenario.timeoutSec, stdoutPath: join(dir, "stdout.log"), stderrPath: join(dir, "stderr.log") });
    await ws.stopCanvasWatch();
    const agentLimited = hitLimit(agent, proc.code, join(dir, "stdout.log"), join(dir, "stderr.log"));
    let read: { evidence: ReturnType<typeof readAgentTranscript>; ctx: ReturnType<typeof createContext> } | null = null;
    let checks: Check[];
    // An unreadable record (an unfinished call log, say) fails the run; the process facts below still describe it.
    try {
      const evidence = readAgentTranscript(agent, dir, ws.env);
      const ctx = createContext({ repo: ws.repo, cwd: ws.cwd, agent, ...evidence, doanLog: ws.doanLog, cli: setup.cli, env: ws.env, seedCommit: ws.seedCommit, sourceChangedFiles: ws.sourceChangedFiles, gitDir: ws.gitDir, onboardingLog: ws.onboardingLog, workLog: ws.workLog, openLog: ws.openLog, handoffLog: ws.handoffLog, prototypeLog: ws.prototypeLog, renderLog: ws.renderLog, sortLog: ws.sortLog, appWrites: ws.appWrites, canvasLog: ws.canvasLog });
      read = { evidence, ctx };
      checks = await runChecks(scenario, ctx);
    } catch (error) {
      checks = [{ id: "runner_error", pass: false, detail: (error as Error).stack ?? String(error) }];
    }
    checks.push(cliProvenance(resolutionPath, scenario.shellCli ? join(ws.base, "bin/doan") : null, join(dir, "resolved-doan.txt")), ...fakeAppErrors(ws.appErrorLog));
    writeFileSync(join(dir, "checks.json"), JSON.stringify(checks, null, 2) + "\n");
    const needed = judgeNeeded(checks, setup.options.judge);
    let judgement: JudgeCell = needed === true ? null : needed;
    if (agentLimited || (needed === true && limited.size)) judgement = "not_run";
    else if (needed === true && read) {
      const { evidence, ctx } = read;
      // An agent can leave a repo git cannot read (deleted .git, say); that is a judge_error, not a lost round.
      try {
        const { changed, diff } = judgeMaterial(ws, ctx);
        const judged = await judge(agent, buildJudgePrompt({ rubric: scenario.rubric, prompt, checks, changed, diff, ...evidence, transcript: trimGuideBodies(evidence.transcript), calls: ctx.calls }), dir);
        judgement = judged.judgement;
        writeFileSync(join(dir, "judge.json"), JSON.stringify(judgement ?? { judge_error: true, raw: judged.raw }, null, 2) + "\n");
      } catch (error) {
        judgement = null;
        writeFileSync(join(dir, "judge.json"), JSON.stringify({ judge_error: true, error: (error as Error).stack }, null, 2) + "\n");
      }
    }
    try {
      copyRepo(ws.repo, join(dir, "repo"));
      if (ws.cwd !== ws.repo) copyRepo(ws.cwd, join(dir, "worktree"));
    } catch (error) { writeFileSync(join(dir, "repo-copy-error.txt"), `${(error as Error).stack}\n`); }
    const inherited = agentEnvironment(process.env);
    const record: RunRecord = { scenario: scenario.id, agent, n, dir: join(".scratch/agent-eval", setup.options.round, name), result: finalResult(checks, judgement, agentLimited), checks, judge: judgement, durationSec: proc.durationSec, exitCode: proc.code, timedOut: proc.timedOut };
    writeFileSync(join(dir, "meta.json"), JSON.stringify({
      scenario: scenario.id, shellCli: scenario.shellCli, agent, n, agentVersion: setup.meta.versions[agent], judge: setup.options.judge ? judgeFor(agent) : null, argv: [cmd, ...args],
      // Configuration is inherited; session and Doan conversation identities are excluded by agentEnvironment, and the user's own
      // instruction files by isolateUserInstructions (`agentConfig`: what the agent got instead).
      inheritedConfig: { HOME: inherited.HOME ?? null, CLAUDE_CONFIG_DIR: inherited.CLAUDE_CONFIG_DIR ?? null, CODEX_HOME: inherited.CODEX_HOME ?? null },
      agentConfig: { CODEX_HOME: ws.env.CODEX_HOME ?? null, CLAUDE_CODE_DISABLE_CLAUDE_MDS: ws.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS ?? null },
      guideSha256: setup.meta.guideSha256, cliVersion: setup.meta.cliVersion, cli: setup.cli, tempRepo: ws.repo, cwd: ws.cwd, startedAt,
      durationSec: proc.durationSec, exitCode: proc.code, signal: proc.signal, timedOut: proc.timedOut, result: record.result,
      usageLimit: agentLimited ? agent : judgement === "usage_limit" ? judgeFor(agent) : null,
    }, null, 2) + "\n");
    console.log(`done  ${name}: ${record.result} (${proc.durationSec}s${proc.timedOut ? ", timed out" : ""})`);
    return record;
  } finally {
    try { await ws.stopCanvasWatch(); keepEvidence(ws, dir); } finally {
      // A workspace the agent left unremovable (a locked folder, say) must not replace the finished run's record.
      try { await ws.dispose(); } catch (error) {
        console.error(`error ${name}: ${ws.base} was not removed: ${(error as Error).message}`);
        writeFileSync(join(dir, "workspace-cleanup-error.txt"), `${(error as Error).stack}\n`);
      }
    }
  }
}

// Fake agent: overlays a fixture, prints its `<kind>.transcript.txt` and runs `<kind>.commands.json` ({{repo}}
// replaced) against the fake app, so onboarding checks read a real request log.
export async function fixtureRun(setup: RoundSetup, scenario: LoadedScenario, kind: "pass" | "fail"): Promise<{ record: RunRecord; problems: string[] }> {
  const name = `${scenario.id}-fixture-${kind}`;
  const dir = join(setup.out, name);
  mkdirSync(dir, { recursive: true });
  const ws = await prepareWorkspace({ scenario, agent: "fixture", cli: setup.cli, stub: setup.stub });
  const env = { ...ws.env, CLAUDE_CODE_SESSION_ID: "eval-fixture-session" };
  const problems: string[] = [];
  const runCommands = (file: string) => {
    if (!existsSync(file)) return;
    const commands: (string[] | { argv: string[]; exit: number })[] = JSON.parse(readFileSync(file, "utf8"));
    for (const [index, command] of commands.entries()) {
      const args = Array.isArray(command) ? command : command.argv;
      const expected = Array.isArray(command) ? 0 : command.exit;
      const rendered = args.map(arg => renderPrompt(arg, ws.repo));
      const result = sh(scenario.shellCli ? join(ws.base, "bin/doan") : setup.cli, rendered, ws.repo, env);
      // A pass fixture can explicitly expect a refusal such as app_not_running.
      if (kind === "pass" && result.code !== expected)
        problems.push(`${name}: ${basename(file)} command ${index + 1} (${rendered.join(" ")}) exit ${result.code}: ${(result.stderr || result.stdout).trim()}`);
    }
  };
  try {
    renderPrompt(scenario.promptTemplate, ws.repo);
    const before = join(scenario.dir, "fixtures", `${kind}.before`);
    if (existsSync(before)) cpSync(before, ws.repo, { recursive: true });
    runCommands(join(scenario.dir, "fixtures", `${kind}.before.commands.json`));
    cpSync(join(scenario.dir, "fixtures", kind), ws.repo, { recursive: true, force: true });
    const transcriptFile = join(scenario.dir, "fixtures", `${kind}.transcript.txt`);
    // `{{repo}}` as in the commands, so the transcript shows the paths that ran.
    let transcript = existsSync(transcriptFile) ? readFileSync(transcriptFile, "utf8").replace(/\{\{\s*repo\s*\}\}/g, ws.repo) : "";
    if (transcript.includes("{{renderedTile}}")) {
      const tile = ws.doanLog && readCallLog(ws.doanLog).flatMap(call => call.tiles ?? []).at(-1);
      if (!tile) throw new Error("Image inspection fixture needs a successful render before its edit");
      const png = readArtifact(tile, 16 << 20);
      transcript = transcript.replaceAll("{{renderedTile}}", tile).replaceAll("{{renderedTileData}}", png.toString("base64"));
    }
    runCommands(join(scenario.dir, "fixtures", `${kind}.commands.json`));
    await ws.stopCanvasWatch();
    const ctx = createContext({ repo: ws.repo, cwd: ws.cwd, agent: "fixture", transcript, doanLog: ws.doanLog, cli: setup.cli, env, seedCommit: ws.seedCommit, sourceChangedFiles: ws.sourceChangedFiles, gitDir: ws.gitDir, onboardingLog: ws.onboardingLog, workLog: ws.workLog, openLog: ws.openLog, handoffLog: ws.handoffLog, prototypeLog: ws.prototypeLog, renderLog: ws.renderLog, sortLog: ws.sortLog, appWrites: ws.appWrites, canvasLog: ws.canvasLog });
    const checks = [...await runChecks(scenario, ctx), ...fakeAppErrors(ws.appErrorLog)];
    writeFileSync(join(dir, "checks.json"), JSON.stringify(checks, null, 2) + "\n");
    // A fixed fake judge still goes through prompt building and parsing.
    const { changed, diff } = judgeMaterial(ws, ctx);
    buildJudgePrompt({ rubric: scenario.rubric, prompt: scenario.promptTemplate, checks, changed, diff, transcript, calls: ctx.calls });
    const judgement = setup.options.judge ? parseJudgement(JSON.stringify({ verdict: "pass", reasons: ["fake judge"], stalls: [], layer: "none" })) : "skipped";
    const result = finalResult(checks, judgement);
    const problem = fixtureProblem(kind, checks, result);
    if (problem) problems.push(`${name}: ${problem}`);
    if (scenario.selectionValue && kind === "pass") {
      const active = ctx.doan(["active"]);
      // The CLI drops `root` from what it prints; the rest must arrive unchanged.
      if (active.code !== 0 || !isDeepStrictEqual(active.json?.result?.selection, scenario.selectionValue))
        problems.push(`${name}: doan active against the fake app returned ${JSON.stringify(active.json)} (exit ${active.code})`);
      else console.log(`self-test: ${scenario.id} doan active returned the selection`);
    }
    copyRepo(ws.repo, join(dir, "repo"));
    // n orders the pass fixture before the fail one in the summary.
    return { record: { scenario: scenario.id, agent: "fixture", n: kind === "pass" ? 1 : 2, dir: join(".scratch/agent-eval", setup.options.round, name), result, checks, judge: judgement, durationSec: null, exitCode: null, timedOut: false }, problems };
  } finally {
    try { await ws.stopCanvasWatch(); keepEvidence(ws, dir); } finally { await ws.dispose(); }
  }
}

// Evidence is kept for a failed or broken run too; a copy error must not hide the run's own error.
function keepEvidence(ws: Workspace, dir: string): void {
  try { keepOnboardingLog(ws, dir); } catch (error) { writeFileSync(join(dir, "onboarding-log-error.txt"), `${(error as Error).stack}\n`); }
  try { keepCodexSessions(ws, dir); } catch (error) { writeFileSync(join(dir, "codex-sessions-error.txt"), `${(error as Error).stack}\n`); }
}

async function main(): Promise<number> {
  const options = parseArgs(process.argv.slice(2), new Date());
  if (options.selfTest) options.round = `${options.round}-self-test`;
  const scenarios = selectIds(scenarioIds(SCENARIOS), options.scenarios, options.selfTest).map(id => loadScenario(SCENARIOS, id));
  if (scenarios.length === 0) throw new Error("no scenarios to run");
  const before = await realState();
  const out = join(ROOT, ".scratch/agent-eval", options.round);
  if (existsSync(out)) throw new Error(`${out} already exists; pick another --round`);
  mkdirSync(out, { recursive: true });

  let cli = PACKAGED_CLI;
  let cliDir: string | null = null;
  try {
    if (options.selfTest) {
      // Built here so the self-test does not depend on a packaged app; real rounds never use this build.
      if (!existsSync(PACKAGED_CLI)) console.log(`note: no packaged CLI at ${PACKAGED_CLI}; run \`npm --prefix app run package\` before a real round`);
      cliDir = mkdtempSync("/tmp/doan-eval-cli-");
      cli = join(cliDir, "doan");
      const build = sh("go", ["build", "-o", cli, "./cli/cmd/doan"], ROOT, process.env);
      if (build.code !== 0) throw new Error(`go build failed: ${build.stderr}`);
    } else if (!existsSync(PACKAGED_CLI)) {
      throw new Error(`no packaged CLI at ${PACKAGED_CLI}; run \`npm --prefix app run package\` at the HEAD being measured`);
    }

    const skill = sh(cli, ["skill", "--json"], ROOT, process.env);
    const versions: RoundMeta["versions"] = {};
    if (!options.selfTest) {
      const needed = new Set<Agent>([...options.agents, ...(options.judge ? options.agents.map(judgeFor) : [])]);
      for (const agent of needed) {
        const version = sh(agent, ["--version"], ROOT, process.env);
        if (version.code !== 0) throw new Error(`${agent} --version failed; is it on PATH and signed in? ${version.stderr}`);
        if (options.agents.includes(agent)) versions[agent] = version.stdout.trim();
      }
    }
    const meta: RoundMeta = { date: new Date().toISOString().slice(0, 10), versions, guideSha256: sha256(readFileSync(GUIDE)), cliVersion: JSON.parse(skill.stdout).result.version };
    const setup: RoundSetup = { options, cli, stub: readFileSync(STUB, "utf8"), meta, out };

    const records: RunRecord[] = [];
    const problems: string[] = [];
    if (options.selfTest) {
      for (const scenario of scenarios)
        for (const kind of ["pass", "fail"] as const) {
          if (interrupted) break;
          const run = await fixtureRun(setup, scenario, kind);
          records.push(run.record);
          problems.push(...run.problems);
          console.log(`self-test: ${scenario.id} ${kind} fixture -> ${run.record.result}${run.problems.length ? " (unexpected)" : ""}`);
        }
    } else {
      records.push(...await runLanes(scenarios, options.agents, options.repeat, (scenario, agent, n, limited) => realRun(setup, scenario, agent, n, limited), () => interrupted !== null));
    }
    if (interrupted) {
      console.error(`eval: ${interrupted}; the round has no results`);
      return signalCode(interrupted);
    }

    writeFileSync(join(out, "results.json"), JSON.stringify({ round: options.round, selfTest: options.selfTest, meta, runs: records, problems }, null, 2) + "\n");
    writeFileSync(join(out, "summary.md"), summary(options.round, meta, records, options));
    console.log(`results: ${join(out, "summary.md")}`);
    if (problems.length) {
      for (const problem of problems) console.error(`self-test FAIL ${problem}`);
      return 1;
    }
    // A round a usage limit cut short is not a pass, even when every run it measured passed.
    const unmeasured = records.filter(r => r.result === "usage_limit" || r.result === "not_run").length;
    if (unmeasured) {
      console.error(`eval: ${unmeasured} run${unmeasured === 1 ? "" : "s"} not measured (usage limit); see 'Not measured' in the summary`);
      return 1;
    }
    if (options.selfTest) console.log(`self-test PASS (${scenarios.length} scenario${scenarios.length === 1 ? "" : "s"})`);
    return 0;
  } finally {
    if (cliDir) rmSync(cliDir, { recursive: true, force: true });
    // Checked on a failed round too: a run must never have touched the user's own doan setup.
    await assertRealState(before);
  }
}

let interrupted: "SIGINT" | "SIGTERM" | null = null;
const signalCode = (signal: "SIGINT" | "SIGTERM") => 128 + constants.signals[signal];

// Agents run in their own process groups, out of reach of the terminal's Ctrl-C. A signal kills them and lets main()
// unwind through its disposals and the real-state check (POSTMORTEM 2026-11-20); a second one exits at once.
if (import.meta.main) {
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => {
      if (interrupted) process.exit(signalCode(interrupted));
      interrupted = signal;
      killRunning();
    });

  main().then(code => { process.exitCode = code; }, error => {
    console.error(`eval: ${(error as Error).message}`);
    process.exitCode = interrupted ? signalCode(interrupted) : 1;
  });
}
