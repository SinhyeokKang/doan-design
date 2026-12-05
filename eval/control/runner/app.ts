import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import type { ElectronApplication, Page } from "../../../app/node_modules/playwright";
import { cardTool, decideCard, type ProviderCard, type ToolPolicy } from "../cards.ts";
import type { Provider } from "../normalize.ts";
import type { LoadedControlScenario, PanelName } from "../scenario.ts";
import { readSelection, selectionKey } from "./selection.ts";
import { teeLine } from "./tee.ts";

const { _electron }: typeof import("../../../app/node_modules/playwright") = createRequire(new URL("../../../app/package.json", import.meta.url))("playwright");

export interface AppLaunch { electron: string; appDir: string; profile: string; env: Record<string, string>; teeDir: string; logFile: string }
export interface Session { app: ElectronApplication; page: Page; call<T = unknown>(name: string, ...args: unknown[]): Promise<T> }

// Thrown from inside a turn loop when the runner must stop at once (a signal, a Keychain prompt).
export class Abort extends Error { cleanup: import("./cleanup.ts").CleanupReport | null = null; }

// Playwright's Electron launch always installs SIGINT/SIGTERM handlers that kill the app and exit the process, which
// would skip the runner's restore; only the handlers marked here stay.
export const RUNNER_SIGNAL = Symbol("control-eval signal handler");
export function keepRunnerSignalHandlers(): void {
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    for (const listener of process.listeners(signal)) if (!(RUNNER_SIGNAL in listener)) process.removeListener(signal, listener);
}

export async function launchApp(launch: AppLaunch): Promise<Session> {
  const app = await _electron.launch({
    executablePath: launch.electron, env: launch.env, timeout: 60_000,
    args: [launch.appDir, `--user-data-dir=${launch.profile}`, "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
  });
  keepRunnerSignalHandlers();
  for (const stream of [app.process().stdout, app.process().stderr]) stream?.on("data", chunk => void appendFile(launch.logFile, chunk).catch(() => {}));
  const page = await app.firstWindow();
  await page.waitForFunction(() => "doan" in window, null, { timeout: 60_000 });
  // The window stays out of the person's way: hidden app, window shown without focus.
  await app.evaluate(({ app, BrowserWindow }) => { app.hide(); for (const win of BrowserWindow.getAllWindows()) win.showInactive(); });
  await installHooks(app, launch.teeDir);
  const call = <T,>(name: string, ...args: unknown[]) => page.evaluate(([name, args]) => (window as unknown as { doan: Record<string, (...a: unknown[]) => unknown> }).doan[name as string]!(...(args as unknown[])), [name, args] as const) as Promise<T>;
  return { app, page, call };
}

// The spawn tee and the window-call counter live in the app's main process. teeLine's own source is evaluated there so
// the line format has one definition.
async function installHooks(app: ElectronApplication, teeDir: string): Promise<void> {
  await app.evaluate(({ app, BrowserWindow }, [dir, source]) => {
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
    const getBuiltin = (process as unknown as { getBuiltinModule(name: string): unknown }).getBuiltinModule;
    const cp = getBuiltin("node:child_process") as typeof import("node:child_process");
    const fs = getBuiltin("node:fs") as typeof import("node:fs");
    const path = getBuiltin("node:path") as typeof import("node:path");
    fs.mkdirSync(dir, { recursive: true });
    const spawn = cp.spawn;
    (cp as { spawn: unknown }).spawn = function (this: unknown, command: unknown, argv: unknown) {
      // eslint-disable-next-line prefer-rest-params
      const child = (spawn as (...a: unknown[]) => import("node:child_process").ChildProcess).apply(this, arguments as unknown as unknown[]);
      const names = [String(command), ...(Array.isArray(argv) ? argv.map(String) : [])].map(x => path.basename(x));
      const kind = names.includes("codex") ? "codex" : names.includes("claude") ? "claude" : null;
      if (!kind) return child;
      const file = path.join(dir, `${kind}-${child.pid}.jsonl`);
      const put = (direction: string, text: string) => {
        for (const raw of text.split("\n")) {
          let message: unknown;
          try { message = JSON.parse(raw); } catch { continue; }
          if (typeof message !== "object" || message === null) continue;
          const row = line(kind, direction, message, Date.now());
          if (row) fs.appendFileSync(file, JSON.stringify(row) + "\n", { mode: 0o600 });
        }
      };
      let pending = "";
      child.stdout?.on("data", (chunk: Buffer) => { pending += String(chunk); const end = pending.lastIndexOf("\n"); if (end >= 0) { put("out", pending.slice(0, end)); pending = pending.slice(end + 1); } });
      if (child.stdin) {
        const write = child.stdin.write.bind(child.stdin) as (...a: unknown[]) => boolean;
        (child.stdin as { write: unknown }).write = (chunk: unknown, ...rest: unknown[]) => { put("in", String(chunk)); return write(chunk, ...rest); };
      }
      return child;
    };
    (getBuiltin("node:module") as { syncBuiltinESMExports(): void }).syncBuiltinESMExports();
  }, [teeDir, teeLine.toString()] as const);
}

export async function raiseCount(session: Session): Promise<number> {
  return session.app.evaluate(() => (globalThis as unknown as { __ceRaises?: string[] }).__ceRaises?.length ?? 0);
}

export async function closeApp(session: Session | null): Promise<void> {
  if (!session) return;
  await session.app.evaluate(({ app }) => app.quit()).catch(() => {});
  await Promise.race([session.app.close().catch(() => {}), new Promise(resolve => setTimeout(resolve, 15_000))]);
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

export interface PreStateTarget { runtimeFile: string; root: string; seed: string; projectName: string }

// The scenario's opening state, made the way a person makes it; null on success, otherwise why it did not take.
export async function applyPreState(page: Page, scenario: LoadedControlScenario, target: PreStateTarget): Promise<string | null> {
  const { preState } = scenario;
  try {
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
    const selection = await readSelection(target.runtimeFile, target.root);
    const want = preState.selection;
    if (!want) return selection === null ? null : `a selection is set (${selectionKey(selection)}) where none was wanted`;
    if (selection?.canvas.path !== preState.canvas || selection.frame?.id !== want.frame) return `selection is ${selectionKey(selection)}, wanted frame ${want.frame}`;
    if (want.element && !selection.element) return `selection is the frame, wanted element ${want.element}`;
    return null;
  } catch (error) {
    return (error as Error).message.split("\n")[0]!;
  }
}

// ---- one turn ----

export interface CardRecord { tool: string; summary: string; decision: string; answered: string | null }
export interface TurnDrive { startedAt: number; endedAt: number; timedOut: boolean; terminal: string | null; cards: CardRecord[]; questions: number; error: string | null }

interface PendingPermission { requestId: string; tool: string; summary: string; options: { id: string; kind: string }[] }
interface Event { type: string; requestId?: string }
interface ReadReply { events?: Event[]; pendingPermission?: PendingPermission; error?: string }

const TERMINAL = new Set(["turn.done", "turn.failed", "turn.stopped"]);

export interface TurnRequest {
  session: Session; provider: Provider; conversationId: string | null; onConversation: (id: string) => void; root: string; text: string; canvas: { path: string; id: string } | null;
  model: string; effort: string; permissionMode: "default" | "plan"; policy: ToolPolicy; timeoutMs: number; abort: () => string | null;
}

// Starts (or continues) the conversation and answers every card from the policy until the turn ends.
export async function driveTurn(request: TurnRequest): Promise<TurnDrive & { conversationId: string | null }> {
  const { session, provider } = request;
  const startedAt = Date.now();
  const drive: TurnDrive & { conversationId: string | null } = { startedAt, endedAt: startedAt, timedOut: false, terminal: null, cards: [], questions: 0, error: null, conversationId: request.conversationId };
  const read = async () => session.call<ReadReply>("readConversation", { conversationId: drive.conversationId });
  let terminalsBefore = 0;
  if (drive.conversationId === null) {
    const sent = await session.call<{ conversationId?: string; error?: string } | null>("startConversation", {
      root: request.root, mode: "new", runtime: provider, text: request.text, permissionMode: request.permissionMode, model: request.model, effort: request.effort,
      ...(request.canvas ? { canvas: request.canvas } : {}),
    });
    if (!sent?.conversationId) { drive.error = `start failed: ${sent?.error ?? JSON.stringify(sent)}`; return drive; }
    drive.conversationId = sent.conversationId;
    request.onConversation(sent.conversationId);
  } else {
    terminalsBefore = ((await read()).events ?? []).filter(e => TERMINAL.has(e.type)).length;
    const sent = await session.call<{ error?: string } | undefined>("sendConversation", { conversationId: drive.conversationId, text: request.text, model: request.model, effort: request.effort, permissionMode: request.permissionMode });
    if (sent && "error" in sent && sent.error) { drive.error = `send failed: ${sent.error}`; return drive; }
  }
  const seen = new Set<string>();
  for (;;) {
    const reason = request.abort();
    if (reason) throw new Abort(reason);
    const reply = await read();
    const pending = reply.pendingPermission;
    if (pending && !seen.has(pending.requestId)) {
      seen.add(pending.requestId);
      const card: ProviderCard = provider === "claude" ? { provider, tool: pending.tool } : { provider, tool: pending.tool, summary: pending.summary };
      const decision = decideCard(cardTool(card), request.policy);
      const option = pending.options.find(o => o.kind === (decision.kind === "allow" ? "allow" : "deny"));
      drive.cards.push({ tool: pending.tool, summary: pending.summary.split("\n")[0]!.slice(0, 200), decision: decision.kind === "deny" ? `deny:${decision.reason}` : decision.kind, answered: option?.id ?? null });
      if (option) await session.call("answerConversationPermission", { conversationId: drive.conversationId, requestId: pending.requestId, optionId: option.id });
    }
    const events = reply.events ?? [];
    // A question has no policy answer; the turn is stopped and the question counted.
    const question = events.filter(e => e.type === "question.request").at(-1);
    if (question?.requestId && !seen.has(`q:${question.requestId}`)) {
      seen.add(`q:${question.requestId}`);
      drive.questions++;
      await session.call("interruptConversation", { conversationId: drive.conversationId });
    }
    const terminals = events.filter(e => TERMINAL.has(e.type));
    if (terminals.length > terminalsBefore) {
      const rows = await session.call<{ conversationId: string; working: boolean }[] | { error: string }>("listConversations", { root: request.root });
      const row = Array.isArray(rows) ? rows.find(r => r.conversationId === drive.conversationId) : undefined;
      if (!row?.working) { drive.terminal = terminals.at(-1)!.type; break; }
    }
    if (Date.now() - startedAt > request.timeoutMs) {
      drive.timedOut = true;
      await session.call("interruptConversation", { conversationId: drive.conversationId }).catch(() => {});
      await sleep(3_000);
      break;
    }
    await sleep(500);
  }
  drive.endedAt = Date.now();
  return drive;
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
