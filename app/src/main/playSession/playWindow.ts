// Agent play sessions: a prototype frame played in a hidden offscreen window per session, kept for a few minutes so an
// agent can act on it and render its state. Its own memory-only partition per slot keeps a hung or killed canvas
// renderer out of every other window; nothing here focuses a window or activates the app.
import { BrowserWindow, session as electronSession, type FrameCreatedDetails, type Session, type WebContents, type WebFrameMain } from "electron";
import { randomUUID } from "node:crypto";
import { canvasKind } from "../../formats/canvasPath";
import type { PrototypeFrame } from "../prototype/ipc";
import { runReport } from "../prototype/reports";
import { canvasKeyFor, resolveTarget } from "../prototype/targets";
import { prototypeFrameNavigationAllowed } from "../prototypeFrame";
import { LATE_FRAME_MS, prototypeScriptSource } from "../prototypeScript";
import { checkBackgroundAnswer, parseDocument } from "../renderRect";
import {
  captureCheck, CHECK_SCALE, hostPage, READ_DOCUMENT, READ_PROTOTYPE_BACKGROUND, RENDER_ANSWER_LIMIT_MS, RENDER_JOB_LIMIT_MS, RENDER_LOAD_LIMIT_MS, RENDER_SETTLE_MS, schemeScript,
  type CheckResult, type RenderFailure, type RenderLock, type RenderSession,
} from "../renderWindow";
import type { Size } from "../thumbnailRect";
import type { FolderEntry } from "../view";
import type { PlayHit } from "./answers";
import { PLAY_VIEWPORT_LIMIT } from "./actions";
import { canvasesChanged, closeSession, expireSessions, NO_SESSIONS, openSession, quitSessions, settleSession, beginSession, type PlaySessions } from "./sessions";

export const PLAY_WINDOW_TITLE = "Doan play";
// Every CDP command, canvas script and frame wait of a request; past it the canvas counts as hung and the session closes.
export const PLAY_STEP_LIMIT_MS = RENDER_ANSWER_LIMIT_MS;
// A run's report, load and settle, as the prototype check waits for them.
const PLAY_RUN_LIMIT_MS = RENDER_LOAD_LIMIT_MS + LATE_FRAME_MS;
const PLAY_EXPIRE_TICK_MS = 10_000;
// A run report as JSON past this is not taken, as in the prototype check.
const MAX_PLAY_REPORT = 4 * 1024 * 1024;

export type PlayFailure = RenderFailure | "session_not_found" | "selector_invalid" | "selector_not_found" | "selector_ambiguous" | "target_hidden" | "bad_action";
export type PlayFailed = { ok: false; code: PlayFailure };
export type PlayLinkOutcome = "moved" | "restarted" | "not_listed" | "empty";
export type PlayOpened = { ok: true; session: string; frame: string; viewport: Size };
export type PlayActed = { ok: true; frame: string; viewport: Size; hit: PlayHit | null; link: { goto: string | null; outcome: PlayLinkOutcome } | null };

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

const RESET_HOST = `{ const frame = document.querySelector("iframe"); if (frame) { frame.style.marginLeft = ""; frame.style.marginTop = ""; } } true`;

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
  dead: boolean;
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
  }

  function destroy(live: Live, kill: boolean): void {
    if (live.dead) return;
    if (kill) killCanvas(live);
    live.dead = true;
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

  async function createWindow(id: string, slot: number, url: string, path: string, frame: string, viewport: Size): Promise<Live> {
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
    const live: Live = { id, window, contents, slot, url, path, frame, viewport, gen: 0, frames: [], outerId: undefined, targets: new Map(), tail: Promise.resolve(), dead: false };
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

  // One request of a session at a time; a Stop answers its code, anything else counts as a hung canvas.
  async function request<T extends object>(id: string, work: (live: Live) => Promise<T | PlayFailed>): Promise<T | PlayFailed> {
    const live = lives.get(id);
    const used = beginSession(state, id, now());
    if (live === undefined || "error" in used) return failed("session_not_found");
    state = used;
    const run = async (): Promise<T | PlayFailed> => {
      if (!alive(live)) return failed("session_not_found");
      try {
        return await limited(work(live), RENDER_JOB_LIMIT_MS);
      } catch (error) {
        const stop = error instanceof Stop ? error : hung();
        if (stop.close !== "keep") close(id, stop.close === "kill");
        return failed(stop.code);
      }
    };
    const result = live.tail.then(run, run);
    live.tail = result;
    try {
      return await result;
    } finally {
      state = settleSession(state, id, now());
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
      const id = randomUUID();
      const opened = openSession(state, { id, ref: { root, canvas }, path: row.path }, now());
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
        live = await limited(createWindow(id, slot, row.url, row.path, frame, { ...viewport }), RENDER_JOB_LIMIT_MS);
        const started = live;
        const first = limited(play(started, frame, row.url), RENDER_JOB_LIMIT_MS);
        started.tail = first;
        await first;
        if (!alive(started)) return failed("render_failed");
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

    async actPlay(session) {
      return request<PlayActed>(session, async () => failed("bad_action"));
    },

    async renderPlay(session) {
      return request<CheckResult>(session, async live => {
        let stop: unknown;
        const result = await deps.lock.hold(async () => {
          try {
            return await capture(live);
          } catch (error) {
            stop = error;
            return failed("render_failed");
          }
        });
        if (stop !== undefined) throw stop;
        return result;
      });
    },

    async closePlay(session) {
      const live = lives.get(session);
      if (live === undefined) return;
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
