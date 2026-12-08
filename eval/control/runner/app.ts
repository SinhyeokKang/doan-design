import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import type { ElectronApplication, Page } from "../../../app/node_modules/playwright";
import { cardTool, decideCard, type ProviderCard, type ToolPolicy } from "../cards.ts";
import type { Provider } from "../normalize.ts";
import type { LoadedControlScenario, PanelName } from "../scenario.ts";
import { Abort, guarded } from "./guard.ts";
import { readSelection, selectionKey } from "./selection.ts";
import { createTeeLineDecoder, teeFileName, teeLine } from "./tee.ts";

const { _electron }: typeof import("../../../app/node_modules/playwright") = createRequire(new URL("../../../app/package.json", import.meta.url))("playwright");

export { Abort } from "./guard.ts";

export interface AppLaunch { electron: string; appDir: string; profile: string; env: Record<string, string>; teeDir: string; logFile: string; abort: () => string | null }
// `cleaning`: cleanup has started, so calls no longer stop on the abort request (the conversation still gets deleted)
// and get a shorter bound.
export interface Session { app: ElectronApplication; page: Page; cleaning: boolean; call<T = unknown>(name: string, ...args: unknown[]): Promise<T> }

const CALL_MS = 60_000, CLEANUP_CALL_MS = 10_000;

// Playwright's Electron launch always installs SIGINT/SIGTERM/SIGHUP handlers that kill the app and exit the process, which
// would skip the runner's restore; only the handlers marked here stay.
export const RUNNER_SIGNAL = Symbol("control-eval signal handler");
// Installed once before any launch: a foreign handler for these signals is never added, so one arriving during a launch
// still reaches the runner's own handler and its restore. Returns the undo (tests).
export function refuseForeignSignalHandlers(): () => void {
  const signals = new Set<string | symbol>(["SIGINT", "SIGTERM", "SIGHUP"]);
  const methods = ["on", "addListener", "prependListener", "once", "prependOnceListener"] as const;
  const originals = methods.map(name => [name, process[name]] as const);
  for (const [name, original] of originals) {
    (process as unknown as Record<string, unknown>)[name] = function (this: NodeJS.Process, event: string | symbol, listener: (...a: unknown[]) => void) {
      if (signals.has(event) && !(RUNNER_SIGNAL in listener)) return this;
      return (original as (...a: unknown[]) => NodeJS.Process).call(this, event, listener);
    };
  }
  return () => { for (const [name, original] of originals) (process as unknown as Record<string, unknown>)[name] = original; };
}

export function keepRunnerSignalHandlers(): void {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    for (const listener of process.listeners(signal)) if (!(RUNNER_SIGNAL in listener)) process.removeListener(signal, listener);
}

// A launch that fails after Electron started closes it here: the session has no app to close yet.
export async function launchApp(launch: AppLaunch): Promise<Session> {
  const launching = _electron.launch({
    executablePath: launch.electron, env: launch.env, timeout: 60_000,
    args: [launch.appDir, `--user-data-dir=${launch.profile}`, "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
  });
  let app: ElectronApplication;
  try { app = await guarded(launching, { timeoutMs: 90_000, abort: launch.abort, what: "launching the app" }); }
  catch (error) { void launching.then(late => closeElectron(late), () => {}); throw error; }
  keepRunnerSignalHandlers();
  try {
    for (const stream of [app.process().stdout, app.process().stderr]) stream?.on("data", chunk => void appendFile(launch.logFile, chunk).catch(() => {}));
    const step = <T,>(work: Promise<T>, what: string) => guarded(work, { timeoutMs: 90_000, abort: launch.abort, what });
    const page = await step(app.firstWindow(), "the first window");
    await step(page.waitForFunction(() => "doan" in window, null, { timeout: 60_000 }), "the preload");
    // The window stays out of the person's way: hidden app, window shown without focus.
    await step(app.evaluate(({ app, BrowserWindow }) => { app.hide(); for (const win of BrowserWindow.getAllWindows()) win.showInactive(); }), "hiding the window");
    await step(installHooks(app, launch.teeDir), "installing the hooks");
    const session: Session = {
      app, page, cleaning: false,
      call: <T,>(name: string, ...args: unknown[]) => guarded(() =>
        page.evaluate(([name, args]) => (window as unknown as { doan: Record<string, (...a: unknown[]) => unknown> }).doan[name as string]!(...(args as unknown[])), [name, args] as const) as Promise<T>,
        { timeoutMs: session.cleaning ? CLEANUP_CALL_MS : CALL_MS, abort: () => (session.cleaning ? null : launch.abort()), what: name }),
    };
    return session;
  } catch (error) {
    await closeElectron(app);
    throw error;
  }
}

// The spawn tee and the window-call counter live in the app's main process. teeLine's and teeFileName's own sources are
// evaluated there so the line format and the file name have one definition.
async function installHooks(app: ElectronApplication, teeDir: string): Promise<void> {
  await app.evaluate(({ app, BrowserWindow }, [dir, source, nameSource, decoderSource]) => {
    const g = globalThis as unknown as { __ceRaises?: string[] };
    g.__ceRaises = [];
    const proto = BrowserWindow.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const name of ["show", "focus", "moveTop"]) {
      const original = proto[name]!;
      proto[name] = function (this: unknown, ...a: unknown[]) { g.__ceRaises!.push(`window.${name}`); return original.apply(this, a); };
    }
    const focus = app.focus.bind(app);
    app.focus = (...a: Parameters<typeof app.focus>) => { g.__ceRaises!.push("app.focus"); return focus(...a); };

    const line = (0, eval)(`(${source})`) as (kind: string, dir: string, message: unknown, t: number) => unknown;
    const fileName = (0, eval)(`(${nameSource})`) as (kind: string, pid: number | undefined, conversation: string | undefined) => string;
    const lineDecoder = (0, eval)(`(${decoderSource})`) as typeof createTeeLineDecoder;
    const getBuiltin = (process as unknown as { getBuiltinModule(name: string): unknown }).getBuiltinModule;
    const cp = getBuiltin("node:child_process") as typeof import("node:child_process");
    const fs = getBuiltin("node:fs") as typeof import("node:fs");
    const path = getBuiltin("node:path") as typeof import("node:path");
    const { StringDecoder } = getBuiltin("node:string_decoder") as typeof import("node:string_decoder");
    fs.mkdirSync(dir, { recursive: true });
    const spawn = cp.spawn;
    (cp as { spawn: unknown }).spawn = function (this: unknown, command: unknown, argv: unknown, options: unknown) {
      // eslint-disable-next-line prefer-rest-params
      const child = (spawn as (...a: unknown[]) => import("node:child_process").ChildProcess).apply(this, arguments as unknown as unknown[]);
      const names = [String(command), ...(Array.isArray(argv) ? argv.map(String) : [])].map(x => path.basename(x));
      const kind = names.includes("codex") ? "codex" : names.includes("claude") ? "claude" : null;
      if (!kind) return child;
      const env = typeof options === "object" && options !== null ? (options as { env?: Record<string, string | undefined> }).env : undefined;
      const file = path.join(dir, fileName(kind, child.pid, env?.DOAN_CONVERSATION_ID));
      const put = (direction: string, text: string) => {
        for (const raw of text.split("\n")) {
          let message: unknown;
          try { message = JSON.parse(raw); } catch { continue; }
          if (typeof message !== "object" || message === null) continue;
          const row = line(kind, direction, message, Date.now());
          if (row) fs.appendFileSync(file, JSON.stringify(row) + "\n", { mode: 0o600 });
        }
      };
      const stdout = lineDecoder(StringDecoder, text => put("out", text));
      child.stdout?.on("data", (chunk: Buffer) => stdout.write(chunk));
      child.stdout?.on("end", () => stdout.end());
      if (child.stdin) {
        const write = child.stdin.write.bind(child.stdin) as (...a: unknown[]) => boolean;
        (child.stdin as { write: unknown }).write = (chunk: unknown, ...rest: unknown[]) => { put("in", String(chunk)); return write(chunk, ...rest); };
      }
      return child;
    };
    (getBuiltin("node:module") as { syncBuiltinESMExports(): void }).syncBuiltinESMExports();
  }, [teeDir, teeLine.toString(), teeFileName.toString(), createTeeLineDecoder.toString()] as const);
}

export async function raiseCount(session: Session): Promise<number> {
  return session.app.evaluate(() => (globalThis as unknown as { __ceRaises?: string[] }).__ceRaises?.length ?? 0);
}

export async function closeApp(session: Session | null): Promise<void> {
  if (session) await closeElectron(session.app);
}

// Quit, then close, then kill: an app stuck behind a prompt must not outlive the run.
// The child is read before closing: Playwright drops the process handle once the app is closed.
async function closeElectron(app: ElectronApplication): Promise<void> {
  const child = app.process();
  await guarded(app.evaluate(({ app }) => app.quit()), { timeoutMs: CLEANUP_CALL_MS, abort: () => null, what: "quit" }).catch(() => {});
  await guarded(app.close().catch(() => {}), { timeoutMs: 15_000, abort: () => null, what: "close" }).catch(() => {});
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// ---- pre-state through the renderer ----

// `name` is the sidebar row's label: the file name without .html, not the document title.
export interface CanvasRef { path: string; id: string; name: string; frames: { id: string; title: string }[] }

export function canvasRef(seed: string, path: string): CanvasRef {
  const html = readFileSync(join(seed, path), "utf8");
  const id = /<meta name="doan:canvas" content="([^"]+)"/.exec(html)?.[1];
  if (!id) throw new Error(`${path} has no doan:canvas id`);
  const frames = [...html.matchAll(/data-doan-frame="([^"]+)"[^>]*data-doan-title="([^"]+)"/g)].map(m => ({ id: m[1]!, title: m[2]! }));
  return { id, path, name: path.replace(/^.*\//, "").replace(/\.html$/, ""), frames };
}

async function canvasShown(page: Page): Promise<boolean> {
  for (const frame of page.frames()) if (await frame.locator("[data-doan-frame]").count().catch(() => 0)) return true;
  return false;
}

export async function openCanvas(page: Page, canvas: CanvasRef, projectName: string): Promise<void> {
  for (let i = 0; i < 2; i++) if (await page.locator("dialog[open]").count()) await page.keyboard.press("Escape");
  const show = page.getByRole("button", { name: "Show sidebar", exact: true });
  if (await show.count()) await show.first().click();
  const row = page.locator(".shell-canvas-row").filter({ hasText: new RegExp(`^\\s*${canvas.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`) });
  if (!(await row.count())) {
    const project = page.locator('[role="treeitem"].shell-project-row', { hasText: projectName }).first();
    if ((await project.getAttribute("aria-expanded").catch(() => null)) !== "true") await project.click();
    await row.first().waitFor({ timeout: 10_000 });
  }
  await row.first().click();
  for (let i = 0; i < 40 && !(await canvasShown(page)); i++) await sleep(250);
  if (!(await canvasShown(page))) throw new Error(`${canvas.path} did not open`);
}

export async function selectFrame(page: Page, title: string): Promise<void> {
  await page.locator(".frame-label", { hasText: title }).first().click();
}

// A ⌘-click selects the element under the pointer; the canvas iframe is scaled by the board zoom.
export async function selectElement(page: Page, frameId: string, selector: string): Promise<void> {
  for (const frame of page.frames()) {
    const target = frame.locator(`[data-doan-frame="${frameId}"] ${selector}`).first();
    if (!(await target.count().catch(() => 0))) continue;
    const box = await target.evaluate(e => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    const scale = await (await frame.frameElement()).evaluate(e => { const el = e as HTMLElement; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, s: b.width / el.offsetWidth }; });
    await page.keyboard.down("Meta");
    await page.mouse.click(scale.x + box.x * scale.s, scale.y + box.y * scale.s);
    await page.keyboard.up("Meta");
    return;
  }
  throw new Error(`no ${selector} in frame ${frameId}`);
}

const PANEL_LABEL: Partial<Record<PanelName, string>> = { sidebar: "sidebar", inspector: "inspector", conversation: "conversation" };

export async function setPanel(page: Page, name: PanelName, shown: boolean): Promise<void> {
  const label = PANEL_LABEL[name];
  if (!label) throw new Error(`setting the ${name} panel is not supported by the runner yet`);
  const button = page.getByRole("button", { name: `${shown ? "Show" : "Hide"} ${label}`, exact: false });
  if (await button.count()) await button.first().click();
  const other = page.getByRole("button", { name: `${shown ? "Hide" : "Show"} ${label}`, exact: false });
  await other.first().waitFor({ timeout: 5_000 });
}

export interface PreStateTarget { runtimeFile: string; root: string; seed: string; projectName: string; abort: () => string | null }

// The scenario's opening state, made the way a person makes it; null on success, otherwise why it did not take.
export async function applyPreState(page: Page, scenario: LoadedControlScenario, target: PreStateTarget): Promise<string | null> {
  try { return await guarded(preStateSteps(page, scenario, target), { timeoutMs: 120_000, abort: target.abort, what: "the pre-state" }); }
  catch (error) {
    if (error instanceof Abort) throw error;
    return (error as Error).message.split("\n")[0]!;
  }
}

async function preStateSteps(page: Page, scenario: LoadedControlScenario, target: PreStateTarget): Promise<string | null> {
  const { preState } = scenario;
  if (preState.canvas) {
    const canvas = canvasRef(target.seed, preState.canvas);
    await openCanvas(page, canvas, target.projectName);
    await page.keyboard.press("Escape");
    if (preState.selection) {
      const frame = canvas.frames.find(f => f.id === preState.selection!.frame);
      if (!frame) return `frame ${preState.selection.frame} is not in ${preState.canvas}`;
      if (preState.selection.element) await selectElement(page, frame.id, preState.selection.element);
      else await selectFrame(page, frame.title);
    }
  }
  for (const [name, shown] of Object.entries(preState.panels)) await setPanel(page, name as PanelName, shown);
  await sleep(500);
  const selections = await readSelection(target.runtimeFile, target.root);
  const want = preState.selection;
  if (!want) return selections.length === 0 ? null : `a selection is set (${selectionKey(selections)}) where none was wanted`;
  if (selections.length !== 1) return `selection is ${selectionKey(selections)} (${selections.length} items), wanted 1`;
  const selection = selections[0]!;
  if (selection.canvas.path !== preState.canvas || selection.frame?.id !== want.frame) return `selection is ${selectionKey(selection)}, wanted frame ${want.frame}`;
  if (want.element && !selection.element) return `selection is the frame, wanted element ${want.element}`;
  return null;
}

// ---- one turn ----

export interface CardRecord { tool: string; summary: string; decision: string; answered: string | null }
// failure: the app's turn.failed code and detail, one line.
export interface TurnDrive { startedAt: number; endedAt: number; timedOut: boolean; terminal: string | null; failure: string | null; cards: CardRecord[]; questions: number; error: string | null }

interface PendingPermission { requestId: string; tool: string; summary: string; options: { id: string; kind: string }[] }
interface Event { type: string; requestId?: string; code?: string; detail?: string }
interface ReadReply { events?: Event[]; pendingPermission?: PendingPermission; error?: string }

// How the app ends a turn: done, failed, or interrupted (the runner stops a turn that asks a question).
const TERMINAL = new Set(["turn.done", "turn.failed", "interrupted"]);

export interface TurnRequest {
  session: Session; provider: Provider; conversationId: string | null; onConversation: (id: string) => void; root: string; text: string; canvas: { path: string; id: string } | null;
  model: string; effort: string; permissionMode: "default" | "plan"; policy: ToolPolicy; timeoutMs: number; abort: () => string | null;
}

// Starts (or continues) the conversation and answers every card from the policy until the turn ends.
export async function driveTurn(request: TurnRequest): Promise<TurnDrive & { conversationId: string | null }> {
  const { session, provider } = request;
  const stop = request.abort();
  if (stop) throw new Abort(stop);
  const startedAt = Date.now();
  const drive: TurnDrive & { conversationId: string | null } = { startedAt, endedAt: startedAt, timedOut: false, terminal: null, failure: null, cards: [], questions: 0, error: null, conversationId: request.conversationId };
  const read = async () => session.call<ReadReply>("readConversation", { conversationId: drive.conversationId });
  let terminalsBefore = 0;
  if (drive.conversationId === null) {
    let sent: { conversationId?: string; error?: string } | null;
    try {
      sent = await session.call<{ conversationId?: string; error?: string } | null>("startConversation", {
        root: request.root, mode: "new", runtime: provider, text: request.text, permissionMode: request.permissionMode, model: request.model, effort: request.effort,
        ...(request.canvas ? { canvas: request.canvas } : {}),
      });
    } catch (error) {
      // The app may have made the conversation before the call timed out; the seed had none, so any listed one is this
      // run's and goes to cleanup for deletion.
      const rows = await session.call<{ conversationId: string }[] | { error: string }>("listConversations", { root: request.root }).catch(() => null);
      const made = Array.isArray(rows) ? rows[0]?.conversationId : undefined;
      if (made) request.onConversation(made);
      throw error;
    }
    if (!sent?.conversationId) { drive.error = `start failed: ${sent?.error ?? JSON.stringify(sent)}`; return drive; }
    drive.conversationId = sent.conversationId;
    request.onConversation(sent.conversationId);
  } else {
    terminalsBefore = ((await read()).events ?? []).filter(e => TERMINAL.has(e.type)).length;
    const sent = await session.call<{ error?: string } | undefined>("sendConversation", { conversationId: drive.conversationId, text: request.text, model: request.model, effort: request.effort, permissionMode: request.permissionMode });
    if (sent && "error" in sent && sent.error) { drive.error = `send failed: ${sent.error}`; return drive; }
  }
  return followTurn({ ...request, conversationId: drive.conversationId! }, drive, terminalsBefore);
}

export type FollowRequest = Pick<TurnRequest, "session" | "provider" | "root" | "policy" | "timeoutMs" | "abort"> & { conversationId: string };

// Answers every card of the conversation's turn from the policy, and stops it at a question, until the turn ends: the
// conversation has more terminal events than `terminalsBefore` and is no longer working.
export async function followTurn<T extends TurnDrive>(request: FollowRequest, drive: T, terminalsBefore: number): Promise<T> {
  const { session, provider, conversationId } = request;
  const startedAt = drive.startedAt;
  const read = async () => session.call<ReadReply>("readConversation", { conversationId });
  const seen = new Set<string>();
  for (;;) {
    const reason = request.abort();
    if (reason) throw new Abort(reason);
    const reply = await read();
    const pending = reply.pendingPermission;
    if (pending && !seen.has(pending.requestId)) {
      seen.add(pending.requestId);
      const card: ProviderCard = provider === "claude" ? { provider, tool: pending.tool } : { provider, tool: pending.tool, summary: pending.summary };
      const decision = decideCard(cardTool(card), request.policy, { summary: pending.summary, root: request.root });
      const option = pending.options.find(o => o.kind === (decision.kind === "allow" ? "allow" : "deny"));
      drive.cards.push({ tool: pending.tool, summary: pending.summary.split("\n")[0]!.slice(0, 200), decision: decision.kind === "deny" ? `deny:${decision.reason}` : decision.kind, answered: option?.id ?? null });
      if (option) await session.call("answerConversationPermission", { conversationId, requestId: pending.requestId, optionId: option.id });
    }
    const events = reply.events ?? [];
    // A question has no policy answer; the turn is stopped and the question counted.
    const question = events.filter(e => e.type === "question.request").at(-1);
    if (question?.requestId && !seen.has(`q:${question.requestId}`)) {
      seen.add(`q:${question.requestId}`);
      drive.questions++;
      await session.call("interruptConversation", { conversationId });
    }
    const terminals = events.filter(e => TERMINAL.has(e.type));
    if (terminals.length > terminalsBefore) {
      const rows = await session.call<{ conversationId: string; working: boolean }[] | { error: string }>("listConversations", { root: request.root });
      const row = Array.isArray(rows) ? rows.find(r => r.conversationId === conversationId) : undefined;
      if (!row?.working) {
        const last = terminals.at(-1)!;
        drive.terminal = last.type;
        if (last.type === "turn.failed") drive.failure = [last.code, last.detail].filter(Boolean).join(": ").split("\n")[0] || "turn.failed";
        break;
      }
    }
    if (Date.now() - startedAt > request.timeoutMs) {
      drive.timedOut = true;
      await session.call("interruptConversation", { conversationId }).catch(() => {});
      await sleep(3_000);
      break;
    }
    await sleep(500);
  }
  drive.endedAt = Date.now();
  return drive;
}

// A canvas request a turn made (`handoff.requested`) is judged after the turn ends and gets one `handoff.resolved`
// once the app started, sent or refused it. True when every request has its answer before the deadline.
export async function settleRequests(session: Session, conversationId: string, timeoutMs: number, abort: () => string | null): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const reason = abort();
    if (reason) throw new Abort(reason);
    const events = (await session.call<ReadReply>("readConversation", { conversationId })).events ?? [];
    const asked = events.filter(e => e.type === "handoff.requested").length;
    if (events.filter(e => e.type === "handoff.resolved").length >= asked) return true;
    if (Date.now() > deadline) return false;
    await sleep(500);
  }
}

// Interrupts each started conversation's turn once it is working, to spare the quota; one whose turn already ended
// needs nothing. A turn that begins late (an MCP wait) is still caught up to the deadline. Returns the ids left.
export async function stopStartedTurns(session: Pick<Session, "call">, root: string, ids: readonly string[], timeoutMs: number, abort: () => string | null, pause = sleep): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
  const pending = new Set(ids);
  while (pending.size && Date.now() < deadline) {
    const reason = abort();
    if (reason) throw new Abort(reason);
    for (const row of await listConversations(session, root)) {
      if (!pending.has(row.conversationId)) continue;
      if (row.working) { await session.call("interruptConversation", { conversationId: row.conversationId }).catch(() => {}); pending.delete(row.conversationId); continue; }
      const events = (await session.call<ReadReply>("readConversation", { conversationId: row.conversationId })).events ?? [];
      if (events.some(e => TERMINAL.has(e.type))) pending.delete(row.conversationId);
    }
    if (pending.size) await pause(500);
  }
  return [...pending];
}

export async function listConversations(session: Pick<Session, "call">, root: string): Promise<{ conversationId: string; working: boolean }[]> {
  const rows = await session.call<{ conversationId: string; working: boolean }[] | { error: string }>("listConversations", { root });
  if (!Array.isArray(rows)) throw new Error(`listing conversations: ${rows.error}`);
  return rows;
}

export async function deleteConversation(session: Session, conversationId: string): Promise<string | null> {
  for (let i = 0; i < 20; i++) {
    const result = await session.call<{ error?: string } | undefined>("deleteConversation", { conversationId });
    if (!result?.error) return null;
    if (result.error !== "busy") return result.error;
    await session.call("interruptConversation", { conversationId }).catch(() => {});
    await sleep(1_000);
  }
  return "busy after 20 tries";
}

export async function readEvents(session: Session, conversationId: string): Promise<unknown> {
  return session.call("readConversation", { conversationId });
}
