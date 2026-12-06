import { execFile } from "node:child_process";
import { lstat, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { realState } from "../../../app/runtime/real-state.ts";
import { commonChecks, type CheckResult, type ControlCheckCtx, type ControlTurnCtx, type ScenarioCheck } from "../checks.ts";
import { normalizeClaude, normalizeCodex, type NormalizedTurn, type Provider } from "../normalize.ts";
import { classifyOutcome, type Classified } from "../outcome.ts";
import { changedKeys, judgeRealState, keychainSubjects, observeSubjects, type RealStateVerdict, type Subject } from "../real-state.ts";
import type { LoadedControlScenario } from "../scenario.ts";
import type { ControlJudgeCell } from "../judging.ts";
import { Abort, applyPreState, canvasRef, closeApp, deleteConversation, driveTurn, followTurn, launchApp, listConversations, raiseCount, readEvents, settleRequests, stopStartedTurns, type AppLaunch, type CardRecord, type Session, type TurnDrive } from "./app.ts";
import { settleRun, type CleanupReport } from "./cleanup.ts";
import { EFFORT, MODELS, REQUEST_SETTLE_MS, STARTED_TURN_MS, type ProfilePaths } from "./config.ts";
import { runSetupError, runSignedOut, runTimedOut, runUsageLimited, signedOutError } from "./classify.ts";
import { preflightProblems } from "./preflight.ts";
import { readSelection, selectionKey } from "./selection.ts";
import { restoreSnapshot, takeSnapshot } from "./snapshot.ts";
import { callerTurnFiles, isProviderProcess, shouldStopProvider, startedConversationFiles, teeFirstTime, teePids, teeTextBetween, turnTeeStarted } from "./tee.ts";

const run = promisify(execFile);

export interface RoundContext {
  paths: ProfilePaths;
  // The seed as the app stores it (realpath), and its commit recorded at round start.
  root: string;
  seedCommit: string;
  launch: Omit<AppLaunch, "teeDir" | "logFile" | "abort">;
  abort: () => string | null;
}

async function pids(args: string[]): Promise<number[]> {
  try { return (await run("pgrep", args, { timeout: 5_000 })).stdout.split("\n").filter(Boolean).map(Number); }
  catch (error) { if ((error as { code?: unknown }).code === 1) return []; throw error; }
}
export const profileApps = (profile: string) => pids(["-f", "--", `--user-data-dir=${profile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`]);
// The person's own Doan.app: evidence for an undetermined real-state change.
const userApps = () => pids(["-f", "Doan.app/Contents/MacOS/Doan"]);
export const keychainPrompt = async () => (await pids(["-x", "SecurityAgent"])).length > 0;

// Attributes only (no -d): the same dump app/runtime/real-state.ts compares.
async function keychainDump(): Promise<string> {
  try { return (await run("security", ["dump-keychain"], { timeout: 5_000, maxBuffer: 64 * 1024 * 1024 })).stdout; }
  catch { return ""; }
}

// Back to the seed commit, staged and ignored files included. No repository-configured hook, fsmonitor or filter runs:
// an agent can write them into the seed's .git (postmortem 2026-10-25, same overrides as eval/lib/context.ts checkedGit).
const SEED_ENV = () => ({ ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });

async function assertSeedGitDir(seed: string): Promise<string> {
  const gitDir = join(seed, ".git");
  const info = await lstat(gitDir);
  if (!info.isDirectory()) throw new Error(`seed .git is not a real directory: ${gitDir}`);
  return gitDir;
}

// Recorded at round start: an agent's commit would move HEAD, so the reset goes back to this hash, not to HEAD.
export async function seedCommit(seed: string): Promise<string> {
  const gitDir = await assertSeedGitDir(seed);
  return (await run("git", ["-C", seed, `--git-dir=${gitDir}`, `--work-tree=${seed}`, "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "rev-parse", "--verify", "HEAD^{commit}"], { env: SEED_ENV(), timeout: 30_000 })).stdout.trim();
}

export async function resetSeed(seed: string, commit: string): Promise<void> {
  const gitDir = await assertSeedGitDir(seed);
  const base = ["-C", seed, `--git-dir=${gitDir}`, `--work-tree=${seed}`];
  const env = SEED_ENV();
  let filters = "";
  try { filters = (await run("git", [...base, "config", "--null", "--get-regexp", "^filter\\..*\\.(clean|smudge|process|required)$"], { env, timeout: 30_000 })).stdout; }
  catch (error) { if ((error as { code?: unknown }).code !== 1) throw error; }
  const overrides = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];
  for (const entry of filters.split("\0").filter(Boolean)) {
    const key = entry.split("\n")[0]!;
    overrides.push("-c", `${key}=${key.endsWith(".required") ? "false" : ""}`);
  }
  // -ff also removes a nested repository an agent created.
  for (const args of [["reset", "-q", "--hard", commit], ["clean", "-qffdx"]]) await run("git", [...base, ...overrides, ...args], { env, timeout: 30_000 });
}

// Provider processes run detached from Electron's group, so closing the app may leave one turning on the person's quota.
// A tee pid still running that provider afterwards is stopped only when its start time matches this session's spawn.
async function stopLeftoverProviders(teeDir: string, sessionStartedAt: number): Promise<{ stopped: string[]; unverified: string[] }> {
  let names: string[];
  try { names = await readdir(teeDir); } catch { return { stopped: [], unverified: [] }; }
  const stopped: string[] = [];
  const unverified: string[] = [];
  const psEnv = { ...process.env, LC_ALL: "C" };
  for (const name of names) {
    const parsed = teePids([name])[0];
    if (!parsed) continue;
    const { kind, pid } = parsed;
    let comm: string;
    try { comm = (await run("ps", ["-o", "comm=", "-p", String(pid)], { timeout: 5_000, env: psEnv })).stdout.trim(); } catch { continue; }
    if (!isProviderProcess(kind, comm)) continue;
    let processStartedAtMs: number | undefined;
    try {
      const parsedStart = Date.parse((await run("ps", ["-o", "lstart=", "-p", String(pid)], { timeout: 5_000, env: psEnv })).stdout.trim());
      if (!Number.isNaN(parsedStart)) processStartedAtMs = parsedStart;
    } catch { /* reported below if still unreadable */ }
    let recordedAtMs: number | null = null;
    try {
      const file = join(teeDir, name);
      recordedAtMs = teeFirstTime(await readFile(file, "utf8")) ?? (await stat(file)).mtimeMs;
    } catch { /* reported below */ }
    if (processStartedAtMs === undefined || recordedAtMs === null) {
      unverified.push(`${kind} ${pid}`);
      continue;
    }
    if (!shouldStopProvider({ kind, comm, processStartedAtMs, recordedAtMs, sessionStartedAt })) continue;
    for (const target of [-pid, pid]) { try { process.kill(target, "SIGTERM"); break; } catch { /* not a group leader, or gone */ } }
    for (let i = 0; i < 10; i++) { try { process.kill(pid, 0); } catch { break; } await new Promise(r => setTimeout(r, 300)); }
    try { process.kill(pid, 0); process.kill(pid, "SIGKILL"); } catch { /* gone */ }
    stopped.push(`${kind} ${pid}`);
  }
  return { stopped, unverified };
}

export interface RealStateWindow { userAppPid: number | null; compare(): Promise<RealStateVerdict> }
export interface RealStateDeps {
  realState?: typeof realState;
  keychainDump?: typeof keychainDump;
  userApps?: typeof userApps;
  observeSubjects?: typeof observeSubjects;
}

// Captures userAppPid at start only so a Doan.app launched mid-run never excuses a real-state change (POSTMORTEM 2026-11-14).
export async function beginRealStateWindow(deps: RealStateDeps = {}): Promise<RealStateWindow> {
  const readRealState = deps.realState ?? realState;
  const readKeychain = deps.keychainDump ?? keychainDump;
  const readUserApps = deps.userApps ?? userApps;
  const readSubjects = deps.observeSubjects ?? observeSubjects;
  const startedAt = Date.now();
  const before = await readRealState();
  const dumpBefore = await readKeychain();
  const userAppPid = (await readUserApps())[0] ?? null;
  return {
    userAppPid,
    async compare(): Promise<RealStateVerdict> {
      const after = await readRealState();
      const window = { startMs: startedAt, endMs: Date.now() };
      const changed = changedKeys(before, after);
      const subjects: Record<string, Subject[]> = await readSubjects(changed, window);
      const keychain = changed.filter(key => key.startsWith("keychain:"));
      if (keychain.length) { const items = keychainSubjects(dumpBefore, await readKeychain()); for (const key of keychain) subjects[key] = items; }
      return judgeRealState({ before, after, window, subjects, ...(userAppPid !== null && { userAppPid }) });
    },
  };
}

export interface SessionResult<T> { value: T | null; error: string | null; cleanup: CleanupReport; startedAt: number; endedAt: number; userAppPid: number | null }

// One app launch on the profile with everything around it: real-state and Keychain before, snapshot, seed reset, and
// cleanup (close, restore, seed, real-state) whatever the body does.
// `beforeClose` runs first in cleanup while the app is still up, also after an exception or an abort.
export async function session<T>(ctx: RoundContext, dir: string, body: (session: Session) => Promise<T>, beforeClose?: (session: Session) => Promise<void>): Promise<SessionResult<T>> {
  await mkdir(dir, { recursive: true });
  const startedAt = Date.now();
  const realStateWin = await beginRealStateWindow();
  await takeSnapshot(ctx.paths.profile, ctx.paths.snapshot);
  let app: Session | null = null;
  const settled = await settleRun(async () => {
      await resetSeed(ctx.paths.seed, ctx.seedCommit);
      app = await launchApp({ ...ctx.launch, abort: ctx.abort, teeDir: join(dir, "tee"), logFile: join(dir, "app.log") });
      return body(app);
    }, {
      closeApp: async () => {
        const open = app as Session | null;
        if (open) open.cleaning = true;
        try { if (open && beforeClose) await beforeClose(open); }
        finally { await closeApp(open); }
        for (let i = 0; i < 30 && (await profileApps(ctx.paths.profile)).length; i++) await new Promise(r => setTimeout(r, 500));
        const { stopped, unverified } = await stopLeftoverProviders(join(dir, "tee"), startedAt);
        const notes = [
          ...(stopped.length ? [`provider processes outlived the app and were stopped: ${stopped.join(", ")}`] : []),
          ...(unverified.length ? [`leftover provider start time could not be verified: ${unverified.join(", ")}`] : []),
        ];
        if (notes.length) throw new Error(notes.join("; "));
      },
      appAlive: async () => (await profileApps(ctx.paths.profile)).length > 0,
      restore: () => restoreSnapshot(ctx.paths.profile, ctx.paths.snapshot),
      resetSeed: () => resetSeed(ctx.paths.seed, ctx.seedCommit),
      compareRealState: () => realStateWin.compare(),
    });
  return { ...settled, startedAt, endedAt: Date.now(), userAppPid: realStateWin.userAppPid };
}

// ---- preflight ----

export async function preflight(ctx: RoundContext, dir: string, agents: readonly Provider[]): Promise<string[]> {
  const readJson = async (path: string) => { try { return JSON.parse(await readFile(path, "utf8")) as unknown; } catch { return null; } };
  const folders = await readJson(join(ctx.paths.profile, "folders.json"));
  const claudeSettings = await readJson(join(ctx.paths.profile, "agent-auth/profiles/claude/settings.json"));
  const result = await session(ctx, dir, async app => {
    const list = await app.call<unknown[] | { error: string }>("listConversations", { root: ctx.root });
    const models: Partial<Record<Provider, string[] | { error: string }>> = {};
    for (const agent of agents) {
      const reply = await app.call<{ models?: { id: string }[]; error?: string } | null>("listConversationModels", { root: ctx.root, runtime: agent }).catch((e: Error): { models?: { id: string }[]; error?: string } => ({ error: e.message }));
      models[agent] = reply?.models ? reply.models.map(m => m.id) : { error: reply?.error ?? "no models" };
    }
    return { conversations: Array.isArray(list) ? list.length : null, models };
  });
  const facts = result.value ?? { conversations: null, models: {} };
  const problems = preflightProblems({ seed: ctx.root, folders, conversations: facts.conversations, claudeSettings, models: facts.models, agents });
  if (result.error) problems.push(`preflight launch failed: ${result.error.split("\n")[0]}`);
  problems.push(...result.cleanup.problems);
  if (result.cleanup.realState?.verdict === "fail") problems.push(`real-state FAIL in the preflight launch: ${result.cleanup.realState.reasons.join("; ")}`);
  await writeFile(join(dir, "preflight.json"), JSON.stringify({ problems, facts, cleanup: result.cleanup }, null, 2));
  return problems;
}

// ---- one scenario run ----

export interface TurnRecord {
  prompt: string; startedAt: number; endedAt: number; timedOut: boolean; terminal: string | null; failed: string | null; error: string | null; cards: CardRecord[]; questions: number;
  windowRaises: number; selectionBefore: string | null; selectionAfter: string | null; normalized: NormalizedTurn;
  // The tee window held the provider's init or turn/start; without it the record is empty, not the agent's.
  teeStarted: boolean;
}
// A `received` scenario's follow of the first turn of a conversation the run's canvas request started.
export interface FollowRecord { conversationId: string; startedAt: number; endedAt: number; timedOut: boolean; terminal: string | null; failed: string | null; cards: CardRecord[]; questions: number }
// What the checks get of such a turn: the tee of one provider process that started after the run's turn ended.
export interface ReceivedRecord { tee: string; normalized: NormalizedTurn }
export interface RunRecord {
  scenario: string; provider: Provider; attempt: number; model: string; effort: string;
  outcome: Classified; checks: CheckResult[]; setupError: string | null; turns: TurnRecord[];
  // Every canvas request of the run's turns had its judgement before REQUEST_SETTLE_MS ran out; absent when no turn ended.
  requestsSettled?: boolean;
  followed?: FollowRecord[];
  received?: ReceivedRecord[];
  realState: RealStateVerdict | null; cleanup: CleanupReport; runError: string | null; userAppPid: number | null; dir: string;
  // Set by run.ts when the judge is on; beside the outcome, not part of it.
  judge?: ControlJudgeCell;
  // The round stopped during this run (a signal, a Keychain prompt); its outcome is not_run and the round ends.
  aborted?: string;
  // Not started: its provider's usage limit was hit earlier in the round.
  skipped?: string;
}

export const usageLimited = (record: Pick<RunRecord, "outcome">): boolean => record.outcome.outcome === "not_run" && record.outcome.detail === "usage_limit";

// A run not started because its provider already hit a usage limit this round: nothing launched, nothing to judge.
export function skippedRun(scenario: string, provider: Provider, attempt: number, dir: string): RunRecord {
  return {
    scenario, provider, attempt, model: MODELS[provider], effort: EFFORT, outcome: { outcome: "not_run", detail: "usage_limit", limit: null }, checks: [],
    setupError: null, turns: [], realState: null, cleanup: { restored: false, snapshotKept: false, realState: null, problems: [] }, runError: null, userAppPid: null, dir,
    skipped: `an earlier ${provider} run hit its usage limit`,
  };
}

// What makes a round exit non-zero: cleanup problems, a real-state FAIL, and a run that measured nothing because of the
// account (not_run), so a round a limit or a sign-in emptied is never read as complete.
export function runProblems(scenario: string, provider: Provider, record: Pick<RunRecord, "outcome" | "cleanup" | "realState">): string[] {
  const at = `${scenario}-${provider}`;
  return [
    ...record.cleanup.problems.map(problem => `${at}: ${problem}`),
    ...(record.realState?.verdict === "fail" ? [`${at}: real-state FAIL: ${record.realState.reasons.join("; ")}`] : []),
    ...(record.outcome.outcome === "not_run" ? [`${at}: not_run (${record.outcome.detail})`] : []),
  ];
}

// Each provider process's tee file by name; callerTurnFiles and startedConversationFiles tell whose a file is.
async function teeFiles(dir: string, provider: Provider): Promise<Map<string, string>> {
  let names: string[];
  try { names = await readdir(dir); } catch { return new Map(); }
  const mine = names.filter(name => name.startsWith(`${provider}-`) && name.endsWith(".jsonl"));
  return new Map(await Promise.all(mine.map(async name => [name, await readFile(join(dir, name), "utf8")] as const)));
}

// After a turn: waits for its canvas requests' judgements, then takes every conversation in the root the run has not
// seen (the round starts from none, so each is one a request started). A `received` scenario follows each one's first
// turn with the run's card policy; any other scenario interrupts them to spare the quota. Cleanup deletes them all.
async function startedConversations(app: Session, ctx: RoundContext, scenario: LoadedControlScenario, provider: Provider, caller: string, seen: Set<string>): Promise<{ settled: boolean; followed: FollowRecord[] }> {
  const settled = await settleRequests(app, caller, REQUEST_SETTLE_MS, ctx.abort);
  const fresh = (await listConversations(app, ctx.root)).filter(row => row.conversationId !== caller && !seen.has(row.conversationId));
  for (const row of fresh) seen.add(row.conversationId);
  const followed: FollowRecord[] = [];
  if (!scenario.received) {
    await stopStartedTurns(app, ctx.root, fresh.map(row => row.conversationId), STARTED_TURN_MS, ctx.abort);
    return { settled, followed };
  }
  for (const row of fresh) {
    const startedAt = Date.now();
    const drive: TurnDrive = await followTurn({ session: app, provider, root: ctx.root, policy: scenario, timeoutMs: scenario.turnTimeoutSec * 1000, abort: ctx.abort, conversationId: row.conversationId },
      { startedAt, endedAt: startedAt, timedOut: false, terminal: null, failure: null, cards: [], questions: 0, error: null }, 0);
    followed.push({ conversationId: row.conversationId, startedAt, endedAt: drive.endedAt, timedOut: drive.timedOut, terminal: drive.terminal, failed: drive.failure, cards: drive.cards, questions: drive.questions });
  }
  return { settled, followed };
}

async function scenarioChecks(scenario: LoadedControlScenario, ctx: ControlCheckCtx): Promise<CheckResult[]> {
  try {
    const check = (await import(join(scenario.dir, "checks.ts")) as { default: ScenarioCheck }).default;
    const result = check(ctx);
    return Array.isArray(result) ? result : [result];
  } catch (error) {
    return [{ id: "checks_error", pass: false, detail: (error as Error).stack ?? String(error) }];
  }
}

export async function scenarioRun(ctx: RoundContext, out: string, scenario: LoadedControlScenario, provider: Provider, attempt: number): Promise<RunRecord> {
  const dir = join(out, `${scenario.id}-${provider}${attempt > 1 ? `-${attempt}` : ""}`);
  const runtimeFile = join(ctx.paths.profile, "runtime.json");
  const turns: TurnRecord[] = [];
  // Set inside the session's callback, so kept in an object TypeScript does not narrow to its initial value.
  const state: { setupError: string | null; signedOut: boolean; conversationId: string | null; settled: boolean | null } = { setupError: null, signedOut: false, conversationId: null, settled: null };
  const received: ReceivedRecord[] = [];
  const followed: FollowRecord[] = [];
  // No conversation outlives the run: a round starts only from none, so an aborted run deletes the run's own and every
  // one its requests started (found by listing the root, whether or not a request was recorded).
  const removeConversation = async (app: Session) => {
    const problems: string[] = [];
    const id = state.conversationId;
    if (id) {
      await writeFile(join(dir, "conversation.json"), JSON.stringify(await readEvents(app, id), null, 1));
      const deleted = await deleteConversation(app, id);
      if (deleted) problems.push(`could not delete the run's conversation: ${deleted}`);
      else state.conversationId = null;
    }
    for (const row of await listConversations(app, ctx.root)) {
      if (row.conversationId === id) continue;
      await writeFile(join(dir, `started-${row.conversationId}.json`), JSON.stringify(await readEvents(app, row.conversationId), null, 1));
      const deleted = await deleteConversation(app, row.conversationId);
      if (deleted) problems.push(`could not delete the started conversation ${row.conversationId}: ${deleted}`);
    }
    if (problems.length) throw new Error(problems.join("; "));
  };
  let result: SessionResult<void>;
  try {
    result = await session(ctx, dir, async app => {
      const list = await app.call<unknown[] | { error: string }>("listConversations", { root: ctx.root });
      if (!Array.isArray(list) || list.length !== 0) { state.setupError = `the seed has ${Array.isArray(list) ? list.length : "unknown"} conversations before the run`; return; }
      state.setupError = await applyPreState(app.page, scenario, { runtimeFile, root: ctx.root, seed: ctx.paths.seed, projectName: basename(ctx.root), abort: ctx.abort });
      if (state.setupError) {
        // Evidence for a pre-state that did not take: what the window showed and which sidebar rows existed.
        await app.page.screenshot({ path: join(dir, "setup-failure.png") }).catch(() => {});
        const rows = await app.page.locator('[role="treeitem"]').allInnerTexts().catch(() => []);
        await writeFile(join(dir, "setup-failure.json"), JSON.stringify({ error: state.setupError, treeItems: rows }, null, 1));
        return;
      }
      // Main accepts a model only from the list delivered in this app run (conversation/ipc.ts), so it is read again here.
      const models = await app.call<{ models?: { id: string }[]; error?: string } | null>("listConversationModels", { root: ctx.root, runtime: provider });
      if (!models?.models) { state.signedOut = signedOutError(models?.error ?? ""); state.setupError = `${provider} models could not be listed: ${models?.error ?? "no reply"}`; return; }
      const canvas = scenario.preState.canvas ? canvasRef(ctx.paths.seed, scenario.preState.canvas) : null;
      const seen = new Set<string>();
      // Started conversations' tee files already taken.
      const foreign = new Set<string>();
      for (const prompt of scenario.prompts) {
        const selectionBefore = selectionKey(await readSelection(runtimeFile, ctx.root));
        const raisesBefore = await raiseCount(app);
        const drive = await driveTurn({
          session: app, provider, conversationId: state.conversationId, onConversation: id => { state.conversationId = id; }, root: ctx.root, text: prompt.text, canvas: canvas && { path: canvas.path, id: canvas.id },
          model: MODELS[provider], effort: EFFORT, permissionMode: scenario.permissionMode === "Plan" ? "plan" : "default",
          policy: scenario, timeoutMs: scenario.turnTimeoutSec * 1000, abort: ctx.abort,
        });
        if (drive.error && signedOutError(drive.error)) state.signedOut = true;
        // A small margin after the turn's end: the provider's last frames are written as the turn closes.
        await new Promise(r => setTimeout(r, 1_000));
        const all = await teeFiles(join(dir, "tee"), provider);
        const own = drive.conversationId ? callerTurnFiles(all, provider, drive.conversationId) : [];
        const text = teeTextBetween(own.map(name => all.get(name)!), drive.startedAt, Date.now());
        const normalized = provider === "claude" ? normalizeClaude(text, { effort: EFFORT }) : normalizeCodex(text);
        turns.push({
          prompt: prompt.text, startedAt: drive.startedAt, endedAt: drive.endedAt, timedOut: drive.timedOut, terminal: drive.terminal, failed: drive.failure, error: drive.error,
          cards: drive.cards, questions: drive.questions, windowRaises: (await raiseCount(app)) - raisesBefore,
          selectionBefore, selectionAfter: selectionKey(await readSelection(runtimeFile, ctx.root)), normalized, teeStarted: turnTeeStarted(provider, text),
        });
        if (drive.error || drive.timedOut || drive.failure || !turns.at(-1)!.teeStarted) break;
        if (state.conversationId) {
          const started = await startedConversations(app, ctx, scenario, provider, state.conversationId, seen);
          state.settled = (state.settled ?? true) && started.settled;
          followed.push(...started.followed);
          // One provider process per conversation, so each conversation process begun after this turn is a started one's.
          const later = await teeFiles(join(dir, "tee"), provider);
          for (const name of startedConversationFiles(later, provider, state.conversationId, foreign)) {
            foreign.add(name);
            const body = later.get(name)!;
            if (scenario.received) received.push({ tee: name, normalized: provider === "claude" ? normalizeClaude(body, { effort: EFFORT }) : normalizeCodex(body) });
          }
        }
      }
      await removeConversation(app);
    }, removeConversation);
  } catch (error) {
    if (!(error instanceof Abort) || !error.cleanup) throw error;
    // The run's evidence is kept even when the round stops in the middle of it.
    const record: RunRecord = {
      scenario: scenario.id, provider, attempt, model: MODELS[provider], effort: EFFORT, outcome: { outcome: "not_run", detail: `aborted: ${error.message}`, limit: null },
      checks: [], setupError: state.setupError, turns, realState: error.cleanup.realState, cleanup: error.cleanup, runError: null, userAppPid: null, dir, aborted: error.message,
    };
    await writeFile(join(dir, "run.json"), JSON.stringify(record, null, 2));
    return record;
  }
  const turnCtx: ControlTurnCtx[] = turns.map((turn, i) => ({
    prompt: turn.prompt, record: turn.normalized, selectionBefore: turn.selectionBefore, selectionAfter: turn.selectionAfter,
    selectionChangeRequested: scenario.prompts[i]?.selectionChange === true, windowRaises: turn.windowRaises, questions: turn.questions,
  }));
  const checkCtx: ControlCheckCtx = { scenarioId: scenario.id, provider, allowedTools: scenario.allowedTools, turns: turnCtx, ...(scenario.received ? { received: received.map(turn => turn.normalized) } : {}) };
  const { setupError } = state;
  const signedOut = state.signedOut || runSignedOut(turns);
  const usageLimitedRun = runUsageLimited(turns);
  const unmeasured = runSetupError({ setupError, runError: result.error, prompts: scenario.prompts.length, turns });
  const timedOut = runTimedOut(turns, followed);
  const checks = unmeasured === null && !timedOut ? [...commonChecks(checkCtx), ...await scenarioChecks(scenario, checkCtx)] : [];
  const outcome = classifyOutcome({
    signedOut, usageLimited: usageLimitedRun, setupError: unmeasured,
    timedOut, turns: turns.map(t => t.normalized), checks,
  });
  const record: RunRecord = {
    scenario: scenario.id, provider, attempt, model: MODELS[provider], effort: EFFORT, outcome, checks, setupError, turns,
    realState: result.cleanup.realState, cleanup: result.cleanup, runError: result.error, userAppPid: result.userAppPid, dir,
    ...(state.settled === null ? {} : { requestsSettled: state.settled }), ...(scenario.received ? { followed, received } : {}),
  };
  await writeFile(join(dir, "run.json"), JSON.stringify(record, null, 2));
  return record;
}

const judgeLabel = (cell: ControlJudgeCell | undefined) => cell === undefined ? "" : typeof cell === "string" ? cell : cell === null ? "judge_error" : cell.verdict;

export function summaryMarkdown(round: string, records: readonly RunRecord[], problems: readonly string[]): string {
  const lines = [`# control-eval ${round}`, "", "| run | outcome | judge | detail | real-state |", "|---|---|---|---|---|"];
  for (const r of records)
    lines.push(`| ${r.scenario}-${r.provider}${r.attempt > 1 ? `-${r.attempt}` : ""} | ${r.outcome.outcome} | ${judgeLabel(r.judge)} | ${r.outcome.detail.replace(/\|/g, "\\|").slice(0, 200)} | ${r.realState?.verdict ?? "not compared"} |`);
  // --repeat retries a failed scenario, so every attempt is shown; a final pass is not a pass rate.
  const attempts = new Map<string, string[]>();
  for (const r of records) attempts.set(`${r.scenario}-${r.provider}`, [...attempts.get(`${r.scenario}-${r.provider}`) ?? [], r.outcome.outcome]);
  if (attempts.size) lines.push("", "## Attempts", "", ...[...attempts].map(([run, outcomes]) => `- ${run}: ${outcomes.length} attempt${outcomes.length === 1 ? "" : "s"} (${outcomes.join(", ")})`));
  if (problems.length) lines.push("", "## Runner problems", "", ...problems.map(p => `- ${p}`));
  return lines.join("\n") + "\n";
}
