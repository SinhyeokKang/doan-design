// Agent play sessions: a prototype frame played in a hidden offscreen window per session, kept for a few minutes so an
// agent can act on it and render its state. Its own memory-only partition per slot keeps a hung or killed canvas
// renderer out of every other window; nothing here focuses a window or activates the app.
import { BrowserWindow, session as electronSession, type FrameCreatedDetails, type Session, type WebContents, type WebFrameMain } from "electron";
import { randomUUID } from "node:crypto";
import { canvasKind } from "../../formats/canvasPath";
import type { PrototypeFrame } from "../prototype/ipc";
import { framesReport, runReport } from "../prototype/reports";
import { canvasKeyFor, resolveTarget, type CanvasRef } from "../prototype/targets";
import { judgeGoto, type Resolve } from "../prototype/windowState";
import { prototypeFrameNavigationAllowed } from "../prototypeFrame";
import { LATE_FRAME_MS, prototypeScriptSource } from "../prototypeScript";
import { checkBackgroundAnswer, parseDocument } from "../renderRect";
import {
  captureCheck, CHECK_SCALE, hostPage, READ_DOCUMENT, READ_PROTOTYPE_BACKGROUND, RENDER_ANSWER_LIMIT_MS, RENDER_JOB_LIMIT_MS, RENDER_LOAD_LIMIT_MS, RENDER_SETTLE_MS, schemeScript,
  type CheckResult, type RenderFailure, type RenderLock, type RenderSession,
} from "../renderWindow";
import type { Size } from "../thumbnailRect";
import type { FolderEntry } from "../view";
import { inputPoint, parsePlayAction, PLAY_VIEWPORT_LIMIT, type PlayAction, type PlayKey } from "./actions";
import { parseHitAnswer, parseTargetAnswer, PLAY_ANSWER_LIMIT, HIT_ID_LIMIT, HIT_TAG_LIMIT, type PlayHit } from "./answers";
import { beginSession, canvasesChanged, closeSession, expireSessions, NO_SESSIONS, openSession, quitSessions, settleSession, type PlaySessions } from "./sessions";

export const PLAY_WINDOW_TITLE = "Doan play";
// Every CDP command, canvas script and frame wait of a request; past it the canvas counts as hung and the session closes.
export const PLAY_STEP_LIMIT_MS = RENDER_ANSWER_LIMIT_MS;
// A run's report, load and settle, as the prototype check waits for them.
const PLAY_RUN_LIMIT_MS = RENDER_LOAD_LIMIT_MS + LATE_FRAME_MS;
const PLAY_EXPIRE_TICK_MS = 10_000;
// How often an idle session takes the links its canvas followed by itself (a timer, a delayed click).
const PLAY_POLL_MS = 250;
// Links the host keeps between two reads; more are dropped there.
export const PLAY_GOTO_QUEUE = 8;
// A run report as JSON past this is not taken, as in the prototype check.
const MAX_PLAY_REPORT = 4 * 1024 * 1024;

export type PlayFailure = RenderFailure | "session_not_found" | "selector_invalid" | "selector_not_found" | "selector_ambiguous" | "target_hidden" | "bad_action";
export type PlayFailed = { ok: false; code: PlayFailure };
export type PlayLinkOutcome = "moved" | "restarted" | "not_listed" | "empty";
export type PlayOpened = { ok: true; session: string; frame: string; viewport: Size };
export type PlayLink = { goto: string | null; outcome: PlayLinkOutcome };
export type PlayActed = { ok: true; frame: string; viewport: Size; hit: PlayHit | null; link: PlayLink | null };

export interface PlaySessionsDeps {
  entries(): readonly FolderEntry[];
  // The render lock every renderer holds: a play render is one more render job.
  lock: RenderLock;
  // The same permission, device and download denials as the default session.
  denyPermissions(target: Session): void;
  now?(): number;
}

export interface PlaySessionManager {
  openPlay(root: string, path: string, frame: string, viewport: Size): Promise<PlayOpened | PlayFailed>;
  actPlay(session: string, action: unknown): Promise<PlayActed | PlayFailed>;
  renderPlay(session: string): Promise<CheckResult | PlayFailed>;
  hasSession(session: string): boolean;
  closePlay(session: string): Promise<void>;
  // After every canvas list refresh.
  listChanged(): void;
  // Closes the sessions idle for PLAY_IDLE_MS; a timer runs it, and tests call it with their own clock.
  expire(): void;
  // For good, at quit: every session closes and openPlay is refused.
  quit(): void;
}

// Ends a request with `code`; `close` also closes the session, killing its canvas process when the canvas may be hung.
class Stop extends Error {
  constructor(readonly code: PlayFailure, readonly close: "keep" | "close" | "kill") {
    super(code);
  }
}
const hung = () => new Stop("render_failed", "kill");
const failed = (code: PlayFailure): PlayFailed => ({ ok: false, code });

// A canvas-sized value never crosses to main: the host keeps the run's frame list as capped JSON.
function frameScript(url: string, viewport: Size, gen: number): string {
  return `new Promise((resolve) => {
  for (const old of document.querySelectorAll("iframe")) old.remove();
  globalThis.doanGotos = [];
  globalThis.doanFrames = null;
  const frame = document.createElement("iframe");
  frame.sandbox = "allow-scripts allow-forms";
  frame.style.width = "${viewport.width}px";
  frame.style.height = "${viewport.height}px";
  let report = null, loaded = false, done = false;
  const finish = (value) => { if (!done) { done = true; removeEventListener("message", listen); resolve(value); } };
  const settle = () => { if (report !== null && loaded) setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => finish(report))), ${RENDER_SETTLE_MS}); };
  const listen = (event) => {
    if (report !== null || event.source === null || event.source !== frame.contentWindow || event.origin !== "null") return;
    const data = event.data;
    if (typeof data !== "object" || data === null || Array.isArray(data) || data.gen !== ${gen} || !("state" in data)) return;
    let text = null;
    try { text = JSON.stringify(data); } catch {}
    if (typeof text !== "string" || text.length > ${MAX_PLAY_REPORT}) return;
    report = text;
    settle();
  };
  addEventListener("message", listen);
  setTimeout(() => finish(null), ${PLAY_RUN_LIMIT_MS});
  frame.onload = () => { if (!loaded) { loaded = true; settle(); } };
  frame.src = ${JSON.stringify(url)};
  document.body.append(frame);
})`;
}

// The host's link listener, as renderer/prototype/host.ts filters: the current iframe's own window at a sandboxed
// canvas's opaque origin, and only the exact link and frame-list shapes. Main judges every field again.
const LISTEN = `globalThis.doanGotos = [];
globalThis.doanFrames = null;
addEventListener("message", (event) => {
  const frame = document.querySelector("iframe");
  if (frame === null || event.source === null || event.source !== frame.contentWindow || event.origin !== "null") return;
  const data = event.data;
  if (typeof data !== "object" || data === null || Array.isArray(data) || typeof data.gen !== "number") return;
  const keys = Object.keys(data);
  if (keys.length === 2 && keys.includes("goto")) {
    const goto = data.goto;
    if ((goto === null || (typeof goto === "string" && goto.length <= 200)) && globalThis.doanGotos.length < ${PLAY_GOTO_QUEUE}) globalThis.doanGotos.push({ gen: data.gen, goto });
  } else if (keys.length === 4 && keys.includes("frames") && keys.includes("parents") && keys.includes("gotos")) {
    let text = null;
    try { text = JSON.stringify(data); } catch {}
    if (typeof text === "string" && text.length <= ${MAX_PLAY_REPORT}) globalThis.doanFrames = text;
  }
});
true`;
const TAKE_LINKS = `(() => { const taken = JSON.stringify({ gotos: globalThis.doanGotos.splice(0), frames: globalThis.doanFrames }); globalThis.doanFrames = null; return taken; })()`;
const RESIZE = (viewport: Size) => `{ const frame = document.querySelector("iframe"); frame.style.width = "${viewport.width}px"; frame.style.height = "${viewport.height}px"; } true`;
// Two animation frames and the settle time, capped: an off-screen frame may get no animation frames (POSTMORTEM 2026-10-26).
const SETTLE = `new Promise((resolve) => { let done = false; const end = () => { if (!done) { done = true; resolve("settled"); } };
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(end, ${RENDER_SETTLE_MS}))); setTimeout(end, ${RENDER_SETTLE_MS * 3}); })`;

// The one element the selector matches inside the playing frame, as parseTargetAnswer reads it.
function targetScript(frame: string, selector: string): string {
  return `(async () => { try {
  const frames = Array.prototype.filter.call(document.querySelectorAll("[data-doan-frame]"), (el) => el.getAttribute("data-doan-frame") === ${JSON.stringify(frame)});
  if (frames.length !== 1) return "0";
  let found;
  try { found = frames[0].querySelectorAll(${JSON.stringify(selector)}); } catch { return "invalid"; }
  if (found.length !== 1) return String(found.length);
  const r = found[0].getBoundingClientRect();
  const num = (value) => { const n = +value; return n === n && n !== 1 / 0 && n !== -1 / 0 ? n : 0; };
  return "1 " + num(r.x) + " " + num(r.y) + " " + num(r.width) + " " + num(r.height);
} catch { return null; } })()`;
}

// What is at the point before the input, cut a unit past main's limits so main's own cut sees the whole pair.
function hitScript(x: number, y: number): string {
  return `(async () => { try {
  const el = document.elementFromPoint(${x}, ${y});
  if (el === null) return "null";
  const id = el.getAttribute("data-doan-id");
  const text = String(el.textContent ?? "").slice(0, 2000).replace(/\\s+/g, " ").trim().slice(0, 48);
  const answer = JSON.stringify([String(el.localName).slice(0, ${HIT_TAG_LIMIT + 1}), id === null ? null : id.slice(0, ${HIT_ID_LIMIT + 1}), text]);
  return answer.length > ${PLAY_ANSWER_LIMIT} ? null : answer;
} catch { return null; } })()`;
}

// CDP key events for each key a session takes; a key without text is a raw key down, as Chromium's own input sends it.
const KEYS: Record<PlayKey, { key: string; code: string; keyCode: number; text?: string; shift?: true }> = {
  Enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  "Shift+Tab": { key: "Tab", code: "Tab", keyCode: 9, shift: true },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  Home: { key: "Home", code: "Home", keyCode: 36 },
  End: { key: "End", code: "End", keyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", keyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", keyCode: 34 },
};

// Also drops the capture's W×H image, which the host would otherwise keep until the session closes.
const RESET_HOST = `{ globalThis.doanImage = null; const frame = document.querySelector("iframe"); if (frame) { frame.style.marginLeft = ""; frame.style.marginTop = ""; } } true`;

function limited<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(hung()), ms); });
  return Promise.race([work.catch((error: unknown) => { throw error instanceof Stop ? error : hung(); }), limit]).finally(() => clearTimeout(timer));
}

interface Live {
  readonly id: string;
  readonly window: BrowserWindow;
  readonly contents: WebContents;
  readonly slot: number;
  readonly ref: CanvasRef;
  url: string;
  path: string;
  frame: string;
  viewport: Size;
  gen: number;
  frames: PrototypeFrame[];
  // The host's direct child of the current run, bound when the frame script creates it.
  outerId: number | undefined;
  // CDP sessions of the attached canvas frames and the run each was created for.
  readonly targets: Map<string, number>;
  tail: Promise<unknown>;
  // Requests queued or running; the poll takes links only when there are none.
  pending: number;
  closing: boolean;
  // A link the poll applied since the last action's answer.
  link: PlayLink | null;
  poll: NodeJS.Timeout | undefined;
  dead: boolean;
  // Resolves when the session closes, so work that holds the render lock never outlives it.
  readonly ended: Promise<void>;
  end(): void;
}

export function createPlaySessions(deps: PlaySessionsDeps): PlaySessionManager {
  const now = deps.now ?? Date.now;
  let state: PlaySessions = NO_SESSIONS;
  const lives = new Map<string, Live>();
  const prepared = new Set<string>();
  let ticker: NodeJS.Timeout | undefined;

  const alive = (live: Live) => !live.dead && !live.window.isDestroyed() && !live.contents.isDestroyed();

  // A hung renderer would be reused by the next window of its partition, so the canvas frames' processes go; never the
  // host page's.
  function killCanvas(live: Live): void {
    // Also called from render-process-gone, where a throw would be an uncaught main-process error.
    try {
      if (!alive(live)) return;
      const host = live.contents.getOSProcessId();
      for (const frame of live.contents.mainFrame.frames) {
        try {
          const pid = frame.osProcessId;
          if (pid > 0 && pid !== host) process.kill(pid, "SIGKILL");
        } catch {
          // The frame or its process is already gone.
        }
      }
    } catch {
      // The host's frame tree is already gone with its process.
    }
  }

  function destroy(live: Live, kill: boolean): void {
    if (live.dead) return;
    if (kill) killCanvas(live);
    live.dead = true;
    live.end();
    clearInterval(live.poll);
    lives.delete(live.id);
    if (!live.window.isDestroyed()) live.window.destroy();
    if (lives.size === 0 && ticker !== undefined) {
      clearInterval(ticker);
      ticker = undefined;
    }
  }

  function close(id: string, kill = false): void {
    state = closeSession(state, id).state;
    const live = lives.get(id);
    if (live !== undefined) destroy(live, kill);
  }

  function closeAll(ids: readonly string[]): void {
    for (const id of ids) {
      const live = lives.get(id);
      if (live !== undefined) destroy(live, false);
    }
  }

  const outer = (live: Live): WebFrameMain | undefined => {
    try {
      return live.contents.mainFrame.frames.find(frame => frame.frameTreeNodeId === live.outerId);
    } catch {
      return undefined;
    }
  };

  const cdp = (live: Live, method: string, params: object, sessionId?: string): Promise<unknown> => {
    if (!alive(live)) return Promise.reject(hung());
    return limited(live.contents.debugger.sendCommand(method, params, sessionId), PLAY_STEP_LIMIT_MS);
  };
  const metrics = (live: Live, width: number, height: number) =>
    cdp(live, "Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: CHECK_SCALE, mobile: false });
  // The host is main's own page: no canvas runs in it, so it answers unless its process is gone.
  const host = (live: Live, script: string, ms = PLAY_STEP_LIMIT_MS): Promise<unknown> => {
    if (!alive(live)) return Promise.reject(hung());
    return limited(live.contents.executeJavaScript(script), ms);
  };
  const ask = (live: Live, script: string): Promise<unknown> => {
    const frame = outer(live);
    if (!alive(live) || frame === undefined) return Promise.reject(hung());
    return limited(frame.executeJavaScript(script), PLAY_STEP_LIMIT_MS);
  };

  async function createWindow(id: string, slot: number, ref: CanvasRef, url: string, path: string, frame: string, viewport: Size): Promise<Live> {
    // No `persist:` prefix: memory only. One partition per slot, so sessions never share a canvas renderer.
    const partition = `doan-play-${slot}`;
    if (!prepared.has(partition)) {
      deps.denyPermissions(electronSession.fromPartition(partition));
      prepared.add(partition);
    }
    // No preload, so the page has no IPC; the app-wide `web-contents-created` handlers gate navigation and new windows.
    const window = new BrowserWindow({
      show: false,
      title: PLAY_WINDOW_TITLE,
      useContentSize: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition, offscreen: { deviceScaleFactor: CHECK_SCALE } },
    });
    window.on("page-title-updated", event => event.preventDefault());
    const contents = window.webContents;
    let end = () => {};
    const ended = new Promise<void>(resolve => { end = resolve; });
    const live: Live = { id, window, contents, slot, ref, url, path, frame, viewport, gen: 0, frames: [], outerId: undefined, targets: new Map(), tail: Promise.resolve(), pending: 0, closing: false, link: null, poll: undefined, dead: false, ended, end };
    lives.set(id, live);
    contents.on("render-process-gone", () => close(id, true));
    contents.on("frame-created", (_event: Electron.Event, { frame: created }: FrameCreatedDetails) => {
      if (live.outerId === undefined && created?.parent === contents.mainFrame) live.outerId = created.frameTreeNodeId;
    });
    // As the prototype window: the run's frame may only be (re)loaded by the host, to the run's URL.
    contents.on("will-frame-navigate", details => {
      if (!prototypeFrameNavigationAllowed(details, live.url)) details.preventDefault();
    });
    await limited(window.loadURL(hostPage()), PLAY_RUN_LIMIT_MS);
    const dbg = contents.debugger;
    dbg.attach("1.3");
    // Each canvas frame is attached paused and gets the run's script before its own. Nothing here is awaited by a
    // request: a hung canvas process can block these commands forever.
    dbg.on("message", (_event, method: string, params: { sessionId?: string; targetInfo?: { type?: string } }, sessionId?: string) => {
      if (sessionId || typeof params.sessionId !== "string") return;
      const child = params.sessionId;
      if (method === "Target.detachedFromTarget") {
        live.targets.delete(child);
        return;
      }
      if (method !== "Target.attachedToTarget") return;
      const run = { gen: live.gen, frame: live.frame, url: live.url };
      void (async () => {
        try {
          if (params.targetInfo?.type === "iframe") {
            live.targets.set(child, run.gen);
            // Without Page.enable the added script does not run.
            await dbg.sendCommand("Page.enable", {}, child);
            await dbg.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: prototypeScriptSource(run.frame, run.gen, run.url) }, child);
          }
        } catch {
          // A target gone mid-setup; the run times out in the host.
        } finally {
          await dbg.sendCommand("Runtime.runIfWaitingForDebugger", {}, child).catch(() => undefined);
        }
      })();
    });
    await cdp(live, "Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    await cdp(live, "Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
    // An out-of-process frame paints and takes input only near the host viewport, so the host is the run's viewport.
    await metrics(live, viewport.width, viewport.height);
    await host(live, LISTEN);
    return live;
  }

  // A new run of `frame` (a new generation) in a fresh iframe at the session's viewport.
  async function play(live: Live, frame: string, url: string): Promise<void> {
    live.gen += 1;
    live.frame = frame;
    live.url = url;
    live.frames = [];
    live.outerId = undefined;
    const gen = live.gen;
    const text = await host(live, frameScript(url, live.viewport, gen), PLAY_RUN_LIMIT_MS + PLAY_STEP_LIMIT_MS);
    if (typeof text !== "string" || outer(live) === undefined) throw new Stop("render_failed", "kill");
    let message: unknown;
    try { message = JSON.parse(text); } catch { throw new Stop("render_failed", "kill"); }
    const report = runReport(message);
    if (report === null || report.gen !== gen || report.state === "timeout") throw new Stop("render_failed", "kill");
    // The file's mark was judged before the session opened, so an unmarked or invalid frame plays at the caller's size.
    if (report.state === "missing" || report.state === "duplicate") throw new Stop("target_not_found", "close");
    live.frames = report.frames;
  }

  // Runs `work` after everything queued on the session; a Stop answers its code, anything else counts as a hung canvas.
  function enqueue<T extends object>(live: Live, work: (live: Live) => Promise<T | PlayFailed>): Promise<T | PlayFailed> {
    const deadline = performance.now() + RENDER_JOB_LIMIT_MS;
    let expired = false;
    let waitingTimer: NodeJS.Timeout;
    const waitingLimit = new Promise<PlayFailed>(resolve => {
      waitingTimer = setTimeout(() => {
        expired = true;
        resolve(failed("render_failed"));
      }, RENDER_JOB_LIMIT_MS);
    });
    const run = async (): Promise<T | PlayFailed> => {
      clearTimeout(waitingTimer);
      const remaining = deadline - performance.now();
      if (expired || remaining <= 0) return failed("render_failed");
      if (!alive(live)) return failed("session_not_found");
      try {
        return await limited(work(live), remaining);
      } catch (error) {
        const stop = error instanceof Stop ? error : hung();
        if (stop.close !== "keep") close(live.id, stop.close === "kill");
        return failed(stop.code);
      }
    };
    const result = live.tail.then(run, run);
    // A queued timeout settles the caller early. Later requests and close still wait for the preceding work.
    live.tail = result;
    return Promise.race([result, waitingLimit]);
  }

  // One request of a session at a time; it counts as use, which the poll does not.
  async function request<T extends object>(id: string, work: (live: Live) => Promise<T | PlayFailed>): Promise<T | PlayFailed> {
    const live = lives.get(id);
    const used = beginSession(state, id, now());
    if (live === undefined || live.closing || "error" in used) return failed("session_not_found");
    state = used;
    live.pending += 1;
    try {
      return await enqueue(live, work);
    } finally {
      live.pending -= 1;
      state = settleSession(state, id, now());
    }
  }

  // Judges the links the canvas posted, in order, as the prototype window does, and plays where they lead. Answers the
  // last link that was not stale.
  async function takeLinks(live: Live): Promise<PlayLink | null> {
    const text = await host(live, TAKE_LINKS);
    let taken: unknown;
    try { taken = typeof text === "string" ? JSON.parse(text) : null; } catch { taken = null; }
    if (typeof taken !== "object" || taken === null) throw hung();
    const frames: unknown = Reflect.get(taken, "frames");
    let listed = null;
    try { listed = typeof frames === "string" ? framesReport(JSON.parse(frames)) : null; } catch { listed = null; }
    if (listed !== null && listed.gen === live.gen) live.frames = listed.frames;
    const gotos: unknown = Reflect.get(taken, "gotos");
    let link: PlayLink | null = null;
    for (const message of Array.isArray(gotos) ? gotos : []) {
      if (typeof message !== "object" || message === null) continue;
      const gen: unknown = Reflect.get(message, "gen"), goto: unknown = Reflect.get(message, "goto");
      if (typeof gen !== "number" || (goto !== null && typeof goto !== "string")) continue;
      const resolve: Resolve = (ref, lastPath) => resolveTarget(ref, deps.entries(), lastPath ?? live.path);
      const judged = judgeGoto({ ready: true, gen: live.gen, target: { ...live.ref, frame: live.frame }, frames: live.frames }, { gen, goto }, resolve);
      if (judged.outcome === "stale") continue;
      // A root still being read drops the link, as the prototype window does; a gone canvas ends the session.
      if (judged.outcome === "gone") {
        if (resolve(live.ref).kind === "unknown") continue;
        throw new Stop("target_not_found", "close");
      }
      link = { goto, outcome: judged.outcome };
      if (judged.outcome === "moved" || judged.outcome === "restarted") {
        live.path = judged.resolved.path;
        await play(live, judged.target.frame, judged.resolved.url);
      }
    }
    return link;
  }

  function poll(live: Live): void {
    if (live.pending > 0 || live.dead) return;
    live.pending += 1;
    void enqueue(live, async () => {
      const link = await takeLinks(live);
      if (link !== null) live.link = link;
      return { ok: true };
    }).finally(() => { live.pending -= 1; });
  }

  const canvasTarget = (live: Live): string => {
    for (const [target, gen] of live.targets) if (gen === live.gen) return target;
    throw hung();
  };
  const mouse = (live: Live, params: object) => cdp(live, "Input.dispatchMouseEvent", params, canvasTarget(live));

  // Where the selector's element is on screen and what is there now, before the input.
  async function point(live: Live, selector: string): Promise<{ x: number; y: number; hit: PlayHit | null }> {
    const target = parseTargetAnswer(await ask(live, targetScript(live.frame, selector)));
    if (target === null) throw new Stop("render_failed", "keep");
    if ("error" in target) throw new Stop(target.error, "keep");
    const at = inputPoint(target.box, live.viewport);
    if (at === "target_hidden") throw new Stop("target_hidden", "keep");
    return { ...at, hit: parseHitAnswer(await ask(live, hitScript(at.x, at.y))) };
  }

  async function click(live: Live, x: number, y: number): Promise<void> {
    await mouse(live, { type: "mouseMoved", x, y });
    await mouse(live, { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await mouse(live, { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  }

  async function perform(live: Live, action: PlayAction): Promise<PlayHit | null> {
    switch (action.kind) {
      case "viewport": {
        live.viewport = { width: action.width, height: action.height };
        await host(live, RESIZE(live.viewport));
        await metrics(live, action.width, action.height);
        return null;
      }
      case "key": {
        const key = KEYS[action.key];
        const base = { key: key.key, code: key.code, windowsVirtualKeyCode: key.keyCode, nativeVirtualKeyCode: key.keyCode, modifiers: key.shift ? 8 : 0 };
        const target = canvasTarget(live);
        await cdp(live, "Input.dispatchKeyEvent", { ...base, type: key.text === undefined ? "rawKeyDown" : "keyDown", ...(key.text === undefined ? {} : { text: key.text }) }, target);
        await cdp(live, "Input.dispatchKeyEvent", { ...base, type: "keyUp" }, target);
        return null;
      }
      case "scroll": {
        const at = action.selector === undefined ? { x: live.viewport.width / 2, y: live.viewport.height / 2, hit: null } : await point(live, action.selector);
        await mouse(live, { type: "mouseMoved", x: at.x, y: at.y });
        await mouse(live, { type: "mouseWheel", x: at.x, y: at.y, deltaX: action.dx, deltaY: action.dy });
        return at.hit;
      }
      case "hover": {
        const at = await point(live, action.selector);
        await mouse(live, { type: "mouseMoved", x: at.x, y: at.y });
        return at.hit;
      }
      case "click":
      case "type": {
        const at = await point(live, action.selector);
        await click(live, at.x, at.y);
        if (action.kind === "type") await cdp(live, "Input.insertText", { text: action.text }, canvasTarget(live));
        return at.hit;
      }
    }
  }

  async function capture(live: Live): Promise<CheckResult> {
    const canvas = outer(live);
    if (canvas === undefined) throw hung();
    const document = parseDocument(await ask(live, READ_DOCUMENT));
    if (document === null) throw new Stop("render_failed", "keep");
    // A cleared root would otherwise show the opaque backdrop behind the iframe.
    await host(live, schemeScript(document.colorScheme === "normal" ? "" : document.colorScheme));
    const background = checkBackgroundAnswer(await ask(live, READ_PROTOTYPE_BACKGROUND));
    const session: RenderSession = {
      contents: live.contents,
      cdp: (method, params) => cdp(live, method, params),
      metrics: (width, height) => metrics(live, width, height),
      outer: () => outer(live),
      going: () => alive(live),
      answerLimitMs: PLAY_STEP_LIMIT_MS,
      scale: CHECK_SCALE,
    };
    const { width, height } = live.viewport;
    try {
      const result = await captureCheck(session, canvas, { x: 0, y: 0, width, height, outsets: { top: 0, right: 0, bottom: 0, left: 0 } }, live.viewport, background);
      // Its only failure past the measure is a canvas that stopped painting or answering.
      if (!result.ok && result.code === "render_failed") throw hung();
      return result;
    } finally {
      // The capture moved the iframe and the host viewport band by band.
      if (alive(live)) {
        await host(live, RESET_HOST).catch(() => undefined);
        await metrics(live, width, height).catch(() => undefined);
      }
    }
  }

  function expire(): void {
    const step = expireSessions(state, now());
    state = step.state;
    closeAll(step.closed);
  }

  return {
    async openPlay(root, path, frame, viewport) {
      const side = (value: number) => Number.isInteger(value) && value >= 1 && value <= PLAY_VIEWPORT_LIMIT;
      if (!side(viewport.width) || !side(viewport.height)) return failed("render_failed");
      const entry = deps.entries().find(candidate => candidate.path === root);
      const row = entry?.kind === "list" ? entry.canvases.find(candidate => candidate.path === path) : undefined;
      if (entry?.kind !== "list" || row === undefined || canvasKind(row.path) === null) return failed("canvas_not_found");
      const canvas = canvasKeyFor(row, entry.canvases);
      if (canvas === null) return failed("canvas_not_found");
      const ref = { root, canvas };
      const id = randomUUID();
      const opened = openSession(state, { id, ref, path: row.path }, now());
      if ("error" in opened) return failed(opened.error === "busy" ? "busy" : "render_failed");
      state = opened.state;
      closeAll(opened.closed);
      const taken = new Set([...lives.values()].map(live => live.slot));
      const slot = [...Array(taken.size + 1).keys()].find(candidate => !taken.has(candidate)) ?? taken.size;
      if (ticker === undefined) {
        ticker = setInterval(expire, PLAY_EXPIRE_TICK_MS);
        ticker.unref();
      }
      let live: Live | undefined;
      try {
        live = await limited(createWindow(id, slot, ref, row.url, row.path, frame, { ...viewport }), RENDER_JOB_LIMIT_MS);
        const started = live;
        const first = limited(play(started, frame, row.url), RENDER_JOB_LIMIT_MS);
        started.tail = first;
        await first;
        if (!alive(started)) return failed("render_failed");
        started.poll = setInterval(() => poll(started), PLAY_POLL_MS);
        return { ok: true, session: id, frame, viewport: { ...started.viewport } };
      } catch (error) {
        const stop = error instanceof Stop ? error : hung();
        // A first run that failed leaves no session.
        close(id, stop.close === "kill");
        return failed(stop.code === "target_not_found" ? "target_not_found" : "render_failed");
      } finally {
        state = settleSession(state, id, now());
      }
    },

    async actPlay(session, value) {
      return request<PlayActed>(session, async live => {
        const parsed = parsePlayAction(value);
        if ("error" in parsed) throw new Stop(parsed.error, "keep");
        // A link followed before the action moves first, as it would have in the prototype window.
        const before = await takeLinks(live);
        const hit = await perform(live, parsed.action);
        if (await ask(live, SETTLE) !== "settled") throw hung();
        const after = await takeLinks(live);
        const link = after ?? before ?? live.link;
        live.link = null;
        return { ok: true, frame: live.frame, viewport: { ...live.viewport }, hit, link };
      });
    },

    async renderPlay(session) {
      return request<CheckResult>(session, async live => {
        let stop: unknown;
        // As the render window's `stopped`: a host call of a closed session may never settle, and the lock must not
        // stay held behind it.
        const result = await deps.lock.hold(async () => {
          let timer: NodeJS.Timeout | undefined;
          const stopped = Promise.race([live.ended, new Promise<void>(resolve => { timer = setTimeout(resolve, RENDER_JOB_LIMIT_MS); })]).then(() => {
            throw hung();
          });
          try {
            return await Promise.race([capture(live), stopped]);
          } catch (error) {
            stop = error;
            return failed("render_failed");
          } finally {
            clearTimeout(timer);
          }
        });
        if (stop !== undefined) throw stop;
        return result;
      });
    },

    hasSession(session) {
      const live = lives.get(session);
      return live !== undefined && !live.closing;
    },

    async closePlay(session) {
      const live = lives.get(session);
      if (live === undefined) return;
      live.closing = true;
      const run = () => close(session);
      await live.tail.then(run, run);
    },

    listChanged() {
      const step = canvasesChanged(state, (ref, lastPath) => resolveTarget(ref, deps.entries(), lastPath));
      state = step.state;
      closeAll(step.closed);
    },

    expire,

    quit() {
      const step = quitSessions(state);
      state = step.state;
      closeAll(step.closed);
      for (const live of [...lives.values()]) destroy(live, false);
    },
  };
}
