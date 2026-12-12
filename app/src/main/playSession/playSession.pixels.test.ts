import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron, type ElectronApplication } from "playwright";
import { rolldown } from "rolldown";
import { afterAll, beforeAll, expect, test } from "vitest";
import { closeElectron } from "../../../runtime/electronDom";
import { rememberApp } from "../../../runtime/harness";
import * as runtimeWindows from "../../../runtime/windows";
import { PLAY_IDLE_MS } from "./sessions";

// Sessions run real canvases in hidden offscreen windows; input, out-of-process frames and capture are Chromium's, so
// this runs the bundled main code in the app's Electron against canvases from a local server.

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
let app: ElectronApplication | undefined;
let dir = "";

const MAIN = `
const { app, BrowserWindow, session } = require("electron");
const { mock } = require("node:test");
const http = require("node:http");
const { createPlaySessions, PLAY_WINDOW_TITLE, RENDER_JOB_LIMIT_MS, createRenderLock, createWindowRenderer } = require("./play.cjs");
app.dock?.hide();
app.on("window-all-closed", () => {});
const pages = new Map();
app.whenReady().then(() => {
  const server = http.createServer((req, res) => {
    const page = pages.get(new URL(req.url, "http://x").pathname);
    if (page === undefined) { res.writeHead(404); res.end(); return; }
    setTimeout(() => {
      res.writeHead(200, { "content-type": "text/html", "access-control-allow-origin": "*", "cache-control": "no-store" });
      res.end(page.html);
    }, page.delay);
  });
  server.listen(0, "127.0.0.1", () => {
    const base = "http://127.0.0.1:" + server.address().port;
    const ROOT = "/repo";
    let listed = [];
    let loading = false;
    let offset = 0;
    let next = 0;
    const entries = () => [loading ? { kind: "loading", path: ROOT } : { kind: "list", path: ROOT, canvases: listed, servedRev: 0 }];
    const lock = createRenderLock();
    const renderer = createWindowRenderer(lock);
    const deny = (target) => {
      target.setPermissionRequestHandler((_c, _p, callback) => callback(false));
      target.setPermissionCheckHandler(() => false);
      target.on("will-download", (event) => event.preventDefault());
    };
    const plays = createPlaySessions({ entries, lock, denyPermissions: deny, now: () => Date.now() + offset });
    // A stand-in for the person's prototype window, to see that sessions leave it alone.
    const human = new BrowserWindow({ show: false, title: "Prototype", width: 400, height: 500, webPreferences: { partition: "doan-prototype", sandbox: true } });
    human.loadURL("data:text/html,<title>Prototype</title>human");
    // \`delay\`: how long the server holds the canvas back, so its session's open runs that long.
    globalThis.doanList = (html, id, delay = 0) => {
      const name = "/c" + next++ + ".html";
      pages.set(name, { html, delay });
      const path = ".doan/canvases" + name;
      listed.push({ path, url: base + name, width: 1440, ...(id === null ? {} : { id: id ?? "canvas-" + next }) });
      return path;
    };
    // Hold the next real capture at the lock so the following action is certainly waiting in the session queue.
    function holdRender(id) {
      const entered = Promise.withResolvers(), release = Promise.withResolvers();
      const hold = lock.hold;
      lock.hold = run => {
        lock.hold = hold;
        return hold(async () => { entered.resolve(); await release.promise; return run(); });
      };
      return { entered: entered.promise, release: release.resolve, result: plays.renderPlay(id) };
    }
    globalThis.doanQueuedDeadline = async id => {
      const leading = holdRender(id);
      await leading.entered;
      let early = null;
      let queued;
      mock.timers.enable({ apis: ["setTimeout"] });
      try {
        queued = plays.actPlay(id, { kind: "click", selector: "#next" }).then(r => { early = r; return r; });
        mock.timers.tick(RENDER_JOB_LIMIT_MS);
        await new Promise(resolve => setImmediate(resolve));
        const beforeRelease = early;
        mock.timers.reset();
        leading.release();
        const rendered = await leading.result;
        const action = await queued;
        const after = await plays.actPlay(id, { kind: "viewport", width: 390, height: 844 });
        return { beforeRelease, rendered: rendered.ok, action, frame: after.frame };
      } finally { mock.timers.reset(); leading.release(); }
    };
    globalThis.doanRemainingDeadline = async id => {
      const leading = holdRender(id);
      await leading.entered;
      const acceptedAt = performance.now();
      let elapsed = 0;
      const clock = mock.method(performance, "now", () => acceptedAt + elapsed);
      mock.timers.enable({ apis: ["setTimeout"] });
      const second = holdRender(id);
      let early = null;
      const done = second.result.then(r => { early = r; });
      try {
        elapsed = RENDER_JOB_LIMIT_MS - 1000;
        mock.timers.tick(elapsed);
        leading.release();
        const rendered = await leading.result;
        await second.entered;
        elapsed += 1000;
        mock.timers.tick(1000);
        await new Promise(resolve => setImmediate(resolve));
        return { rendered: rendered.ok, early, available: plays.hasSession(id) };
      } finally {
        mock.timers.reset();
        clock.mock.restore();
        leading.release();
        second.release();
        await done;
      }
    };
    globalThis.doanCloseWithWork = async id => {
      const leading = holdRender(id);
      await leading.entered;
      try {
        const action = plays.actPlay(id, { kind: "click", selector: "#next" });
        let closed = false;
        const close = plays.closePlay(id).then(() => { closed = true; });
        const late = await plays.actPlay(id, { kind: "click", selector: "#next" });
        const beforeRelease = { closed, available: plays.hasSession(id) };
        leading.release();
        const rendered = await leading.result;
        const accepted = await action;
        await close;
        return { beforeRelease, rendered: rendered.ok, accepted, late, windows: windows().length };
      } finally { leading.release(); }
    };
    globalThis.doanDelay = (path, delay) => { const page = pages.get(path.slice(".doan/canvases".length)); if (page) page.delay = delay; };
    globalThis.doanUnlist = (path) => { listed = listed.filter((row) => row.path !== path); plays.listChanged(); };
    globalThis.doanMove = (path, to) => { listed = listed.map((row) => row.path === path ? { ...row, path: to } : row); plays.listChanged(); };
    globalThis.doanLoading = (value) => { loading = value; plays.listChanged(); };
    globalThis.doanOpen = (path, frame, width, height) => plays.openPlay(ROOT, path, frame, { width, height });
    globalThis.doanAct = (id, action) => plays.actPlay(id, action);
    globalThis.doanClose = (id) => plays.closePlay(id);
    globalThis.doanAdvance = (ms) => { offset += ms; plays.expire(); };
    // Quit as index.ts begins it, a play request right after, then the app's own quit.
    // Quit as index.ts begins it while one session is still opening, a play request right after, then the app's own
    // quit. Each quit stage reached goes to stderr, so a quit that never ends says where it stopped.
    globalThis.doanQuitWhileOpening = async (slow, path) => {
      for (const stage of ["before-quit", "will-quit", "quit"]) app.on(stage, () => process.stderr.write("doan-quit-stage " + stage + "\\n"));
      const opening = plays.openPlay(ROOT, slow, "a", { width: 390, height: 844 });
      await new Promise((resolve) => setTimeout(resolve, 500));
      plays.quit();
      const late = await plays.openPlay(ROOT, path, "a", { width: 390, height: 844 });
      const opened = await opening;
      setTimeout(() => app.quit(), 100);
      return { late, opened, windows: windows().length };
    };
    // A play render broken once it holds the render lock: the session's canvas leaves the list, or its host process
    // dies. Then whether the lock is free for the next render.
    globalThis.doanBreakRender = async (id, path, how) => {
      const rendering = plays.renderPlay(id);
      for (const started = Date.now(); !lock.busy() && Date.now() - started < 10000;) await new Promise((resolve) => setTimeout(resolve, 5));
      const held = lock.busy();
      if (how === "unlist") { listed = listed.filter((row) => row.path !== path); plays.listChanged(); }
      else for (const w of windows()) process.kill(w.webContents.getOSProcessId(), "SIGKILL");
      const result = await Promise.race([rendering, new Promise((resolve) => setTimeout(() => resolve({ ok: false, code: "still rendering" }), 40000))]);
      const name = "/c" + next++ + ".html";
      pages.set(name, { html: '<!doctype html><div id="t" data-doan-id="t" style="width: 10px; height: 10px; background: red"></div>', delay: 0 });
      const after = await renderer.render(base + name, 100, { element: "t" });
      return { held, result: result.ok ? "ok" : result.code, after: after.ok ? "ok" : after.code };
    };
    // Whether the host of every play window still holds the last render's image.
    globalThis.doanHostImages = () => Promise.all(windows().map((w) => w.webContents.executeJavaScript("globalThis.doanImage != null")));
    globalThis.doanPlayWindowTitle = PLAY_WINDOW_TITLE;
    const windows = () => BrowserWindow.getAllWindows().filter((w) => w.getTitle() === PLAY_WINDOW_TITLE);
    globalThis.doanWindows = () => windows().map((w) => {
      const prefs = w.webContents.getLastWebPreferences();
      return {
        visible: w.isVisible(), focused: w.isFocused(), defaultSession: w.webContents.session === session.defaultSession,
        prototypeSession: w.webContents.session === session.fromPartition("doan-prototype"),
        prefs: { sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration, preload: prefs.preload ?? null, offscreen: w.webContents.isOffscreen() },
      };
    });
    globalThis.doanState = () => ({
      focused: BrowserWindow.getFocusedWindow()?.id ?? null, active: app.isActive(),
      human: { url: human.webContents.getURL(), bounds: human.getBounds(), visible: human.isVisible(), title: human.getTitle() },
    });
    // Kills the canvas frame processes of every play window, never a host's.
    globalThis.doanKillCanvases = () => {
      let killed = 0;
      for (const w of windows()) {
        const host = w.webContents.getOSProcessId();
        for (const frame of w.webContents.mainFrame.frames) {
          if (frame.osProcessId > 0 && frame.osProcessId !== host) { process.kill(frame.osProcessId, "SIGKILL"); killed++; }
        }
      }
      return killed;
    };
    const decode = async (result, points) => {
      const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
      try {
        await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent("<!doctype html>"));
        const tiles = result.tiles.map((tile) => ({ x: tile.x, y: tile.y, png: tile.png.toString("base64") }));
        return await win.webContents.executeJavaScript("(async () => { const tiles = " + JSON.stringify(tiles) + ";" +
          "const canvas = new OffscreenCanvas(" + result.width + ", " + result.height + "), g = canvas.getContext('2d');" +
          "for (const tile of tiles) { const bytes = Uint8Array.from(atob(tile.png), (c) => c.charCodeAt(0));" +
          "const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); g.drawImage(bitmap, tile.x, tile.y); }" +
          "const data = g.getImageData(0, 0, " + result.width + ", " + result.height + ").data, at = (x, y) => Array.from(data.slice((y * " + result.width + " + x) * 4, (y * " + result.width + " + x) * 4 + 4));" +
          "return " + JSON.stringify(points) + ".map(([x, y]) => at(x, y)); })()");
      } finally { win.destroy(); }
    };
    globalThis.doanRender = async (id, points) => {
      const result = await plays.renderPlay(id);
      if (!result.ok) return result;
      return { ok: true, width: result.width, height: result.height, pixels: await decode(result, points) };
    };
    // A long Export as WebP and a play render at once, the play render second; then the same export alone.
    globalThis.doanExportWhileRender = async (html, id) => {
      const name = "/c" + next++ + ".html";
      pages.set(name, { html, delay: 0 });
      const exporting = renderer.render(base + name, 4000, { frame: "big" });
      await new Promise((resolve) => setTimeout(resolve, 300));
      const during = await plays.renderPlay(id);
      const first = await exporting;
      const alone = await renderer.render(base + name, 4000, { frame: "big" });
      return { during: during.ok ? "ok" : during.code, first: first.ok ? first.webp.toString("base64") : first.code, alone: alone.ok ? alone.webp.toString("base64") : alone.code };
    };
  });
});
`;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "doan-play-pixels-"));
  const entry = join(dir, "entry.ts");
  await writeFile(entry, [
    `export { createPlaySessions, PLAY_WINDOW_TITLE } from ${JSON.stringify(here("./playWindow.ts"))};`,
    `export { RENDER_JOB_LIMIT_MS, createRenderLock, createWindowRenderer } from ${JSON.stringify(here("../renderWindow.ts"))};`,
  ].join("\n"));
  const bundle = await rolldown({ input: entry, platform: "node", external: ["electron"], logLevel: "silent" });
  const { output } = await bundle.generate({ format: "cjs" });
  await writeFile(join(dir, "play.cjs"), output[0].code);
  await writeFile(join(dir, "main.cjs"), MAIN);
  const executablePath = createRequire(import.meta.url)("electron") as unknown as string;
  const args = [join(dir, "main.cjs"), `--user-data-dir=${join(dir, "user-data")}`, "--use-mock-keychain", "--force-device-scale-factor=1"];
  app = rememberApp(await _electron.launch({ executablePath, args, timeout: 30_000 }));
  for (const started = Date.now(); await app.evaluate(() => typeof (globalThis as { doanRender?: unknown }).doanRender) !== "function";) {
    if (Date.now() - started > 30_000) throw new Error("the play harness did not start");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}, 90_000);
afterAll(async () => { await closeElectron(app ?? null, dir); }, 30_000);

type Failed = { ok: false; code: string };
type Opened = { ok: true; session: string; frame: string; viewport: { width: number; height: number } } | Failed;
type Rendered = { ok: true; width: number; height: number; pixels: number[][] } | Failed;
type Harness = Record<string, (...args: never[]) => unknown>;

function call<T>(name: string, ...args: unknown[]): Promise<T> {
  return app!.evaluate((_electron, [name, args]) => ((globalThis as unknown as Harness)[name] as (...args: unknown[]) => T)(...args), [name, args] as const) as Promise<T>;
}
const list = (html: string, id?: string | null, delay = 0) => call<string>("doanList", html, id, delay);
const open = (path: string, frame: string, width = 390, height = 844) => call<Opened>("doanOpen", path, frame, width, height);
const render = (session: string, points: [number, number][] = []) => call<Rendered>("doanRender", session, points);
const playWindows = () => call<Array<{ visible: boolean; focused: boolean; defaultSession: boolean; prototypeSession: boolean; prefs: Record<string, unknown> }>>("doanWindows");

function session(opened: Opened): string {
  expect(opened).toMatchObject({ ok: true });
  return (opened as { session: string }).session;
}
// Closes every session a test left open, so the next test starts at none.
async function closeAll(...ids: string[]) {
  for (const id of ids) await call("doanClose", id);
}
const opaque = (pixel: number[] | undefined, channel: 0 | 1 | 2) =>
  pixel !== undefined && pixel[3] === 255 && pixel[channel]! > 180 && [0, 1, 2].filter(other => other !== channel).every(other => pixel[other]! < 120);

const PHONE = `<!doctype html><meta charset="utf-8"><style>html, body { margin: 0; } section { width: 390px; height: 844px; background: rgb(0, 255, 0); } header { height: 60px; background: rgb(255, 0, 0); }</style>
<section data-doan-frame="a" data-doan-prototype="390x844"><header></header></section>
<section data-doan-frame="b" data-doan-prototype="390x844" style="background: rgb(0, 0, 255)"></section>`;

test("a session opens at the given viewport and renders its run's first state", { timeout: 60_000 }, async () => {
  const path = await list(PHONE);
  const opened = await open(path, "a");
  expect(opened).toMatchObject({ ok: true, frame: "a", viewport: { width: 390, height: 844 } });
  const id = session(opened);
  const rendered = await render(id, [[10, 10], [10, 400], [389, 843]]);
  expect(rendered).toMatchObject({ ok: true, width: 390, height: 844 });
  const pixels = (rendered as { pixels: number[][] }).pixels;
  expect(opaque(pixels[0], 0)).toBe(true);
  expect(opaque(pixels[1], 1)).toBe(true);
  expect(opaque(pixels[2], 1)).toBe(true);
  // Rendering twice gives the same state: the capture's viewport changes are undone.
  expect(await render(id, [[10, 10], [10, 400]])).toEqual({ ...rendered, pixels: pixels.slice(0, 2) });
  await closeAll(id);
});

test("a session window is hidden, titled Doan play, sandboxed, without preload, in its own memory partition", { timeout: 60_000 }, async () => {
  expect(runtimeWindows.PLAY_WINDOW_TITLE).toBe(await app!.evaluate(() => (globalThis as unknown as { doanPlayWindowTitle: string }).doanPlayWindowTitle));
  const id = session(await open(await list(PHONE), "a"));
  const windows = await playWindows();
  expect(windows).toEqual([{ visible: false, focused: false, defaultSession: false, prototypeSession: false, prefs: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: null, offscreen: true } }]);
  await closeAll(id);
  expect(await playWindows()).toEqual([]);
});

test("a third session closes the idle session used longest ago", { timeout: 90_000 }, async () => {
  const path = await list(PHONE);
  const a = session(await open(path, "a"));
  const b = session(await open(path, "a"));
  expect(await render(a)).toMatchObject({ ok: true });
  const c = session(await open(path, "b"));
  expect(await render(b)).toEqual({ ok: false, code: "session_not_found" });
  expect(await render(a)).toMatchObject({ ok: true });
  expect(await playWindows()).toHaveLength(2);
  await closeAll(a, c);
});

test("a new session is busy while both sessions are running", { timeout: 90_000 }, async () => {
  const slow = await list(PHONE, undefined, 3000);
  const openingA = open(slow, "a");
  const openingB = open(slow, "a");
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(await open(await list(PHONE), "a")).toEqual({ ok: false, code: "busy" });
  const a = session(await openingA);
  const b = session(await openingB);
  await closeAll(a, b);
});

test("a session idle for five minutes closes; one used meanwhile stays", { timeout: 60_000 }, async () => {
  const path = await list(PHONE);
  const idle = session(await open(path, "a"));
  const used = session(await open(path, "a"));
  await call("doanAdvance", PLAY_IDLE_MS - 1000);
  expect(await render(used)).toMatchObject({ ok: true });
  await call("doanAdvance", 1000);
  expect(await render(idle)).toEqual({ ok: false, code: "session_not_found" });
  expect(await render(used)).toMatchObject({ ok: true });
  expect(await playWindows()).toHaveLength(1);
  await closeAll(used);
});

test("a canvas leaving the list closes its sessions; a list being read or a moved canvas keeps them", { timeout: 60_000 }, async () => {
  const path = await list(PHONE, "moving");
  const id = session(await open(path, "a"));
  await call("doanLoading", true);
  await call("doanLoading", false);
  await call("doanMove", path, ".doan/canvases/moved.html");
  expect(await render(id)).toMatchObject({ ok: true });
  await call("doanUnlist", ".doan/canvases/moved.html");
  expect(await render(id)).toEqual({ ok: false, code: "session_not_found" });
  expect(await playWindows()).toEqual([]);
});

test("a killed canvas process fails the next request with render_failed and closes the session", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(PHONE), "a"));
  expect(await call<number>("doanKillCanvases")).toBeGreaterThan(0);
  expect(await render(id)).toEqual({ ok: false, code: "render_failed" });
  expect(await render(id)).toEqual({ ok: false, code: "session_not_found" });
  expect(await playWindows()).toEqual([]);
});

test("a canvas that never answers again fails within the step limit and the session closes", { timeout: 60_000 }, async () => {
  const opening = Date.now();
  const hangs = await list(`<!doctype html><section data-doan-frame="a" data-doan-prototype="390x844"></section><script>setTimeout(() => { for (;;) {} }, 4000);</script>`);
  const id = session(await open(hangs, "a"));
  await new Promise(resolve => setTimeout(resolve, Math.max(0, opening + 5000 - Date.now())));
  const started = Date.now();
  expect(await render(id)).toEqual({ ok: false, code: "render_failed" });
  expect(Date.now() - started).toBeLessThan(6000);
  expect(await render(id)).toEqual({ ok: false, code: "session_not_found" });
  expect(await playWindows()).toEqual([]);
});

test("a first run that fails leaves no session", { timeout: 60_000 }, async () => {
  const path = await list(PHONE);
  expect(await open(path, "absent")).toEqual({ ok: false, code: "target_not_found" });
  expect(await open(".doan/canvases/nowhere.html", "a")).toEqual({ ok: false, code: "canvas_not_found" });
  const stuck = await list(`<!doctype html><section data-doan-frame="a" data-doan-prototype="390x844"></section><script>for (;;) {}</script>`);
  expect(await open(stuck, "a")).toEqual({ ok: false, code: "render_failed" });
  expect(await playWindows()).toEqual([]);
});

test("a play render waits for no export: it is busy while one runs, and the export is byte for byte as alone", { timeout: 120_000 }, async () => {
  const id = session(await open(await list(PHONE), "a"));
  const big = `<!doctype html><style>body { margin: 0; } #big { width: 4000px; height: 4000px; background: linear-gradient(45deg, red, blue); }</style><div id="big" data-doan-frame="big"></div>`;
  const result = await call<{ during: string; first: string; alone: string }>("doanExportWhileRender", big, id);
  expect(result.during).toBe("busy");
  expect(result.first).not.toBe("busy");
  expect(result.first).toBe(result.alone);
  await closeAll(id);
});

test("sessions change neither the focused window, the app's activation nor the person's prototype window", { timeout: 60_000 }, async () => {
  const before = await call<object>("doanState");
  const path = await list(PHONE);
  const a = session(await open(path, "a"));
  const b = session(await open(path, "b"));
  expect(await render(a)).toMatchObject({ ok: true });
  expect(await render(b)).toMatchObject({ ok: true });
  expect(await call<object>("doanState")).toEqual(before);
  await closeAll(a, b);
  expect(await call<object>("doanState")).toEqual(before);
});

test("a play render broken by its canvas leaving the list frees the render lock", { timeout: 90_000 }, async () => {
  const path = await list(PHONE);
  const id = session(await open(path, "a", 4000, 6000));
  expect(await call("doanBreakRender", id, path, "unlist")).toEqual({ held: true, result: "render_failed", after: "ok" });
});

test("a play render broken by its host process dying frees the render lock", { timeout: 90_000 }, async () => {
  const path = await list(PHONE);
  const id = session(await open(path, "a", 4000, 6000));
  expect(await call("doanBreakRender", id, path, "kill")).toEqual({ held: true, result: "render_failed", after: "ok" });
  expect(await playWindows()).toEqual([]);
});

test("a session's host keeps no image once a render answered", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(PHONE), "a"));
  expect(await render(id)).toMatchObject({ ok: true });
  expect(await call("doanHostImages")).toEqual([false]);
  await closeAll(id);
});

// ── Actions and links ──

type Acted = { ok: true; frame: string; viewport: { width: number; height: number }; hit: { tag: string; id: string | null; text: string } | null; link: { goto: string | null; outcome: string } | null } | Failed;
const act = (session: string, action: object) => call<Acted>("doanAct", session, action);
// The text of `#mirror`, which the canvas keeps in step with what the test needs to read back.
const mirror = async (session: string) => {
  const read = await act(session, { kind: "hover", selector: "#mirror" });
  expect(read).toMatchObject({ ok: true, hit: { tag: "p" } });
  return (read as { hit: { text: string } }).hit.text;
};

const APP = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>
html, body { margin: 0; }
section { position: relative; width: 100%; height: 100%; background: rgb(0, 255, 0); overflow: hidden; }
@media (min-width: 600px) { section { background: rgb(0, 0, 255); } }
header { position: fixed; top: 0; left: 0; right: 0; height: 40px; background: rgb(255, 0, 0); z-index: 5; }
.at { position: absolute; left: 20px; width: 150px; height: 30px; margin: 0; }
#modal { display: none; position: absolute; left: 200px; top: 60px; width: 100px; height: 100px; background: rgb(255, 0, 255); }
#modal.open { display: block; }
#cover { top: 140px; height: 40px; background: rgb(255, 255, 0); z-index: 2; }
#tip { display: none; position: absolute; left: 200px; top: 200px; width: 80px; height: 40px; background: rgb(0, 255, 255); }
#hover:hover + #tip { display: block; }
#list { position: absolute; left: 20px; top: 300px; width: 150px; height: 100px; overflow: auto; }
#list div { height: 100px; } #list div:nth-child(1) { background: rgb(255, 128, 0); } #list div:nth-child(6) { background: rgb(128, 0, 255); }
#far { top: 2000px; }
</style>
<section data-doan-frame="a" data-doan-prototype="390x844"><header></header>
  <button class="at" id="open" style="top: 60px">Open</button><div id="modal"></div>
  <button class="at" id="under" style="top: 140px">Under</button><div class="at" id="cover" data-doan-id="cover">Covering it</div>
  <button class="at" id="hover" style="top: 200px">Hover</button><div id="tip"></div>
  <div id="list"><div></div><div></div><div></div><div></div><div></div><div></div></div>
  <form class="at" style="top: 420px"><input id="name" autocomplete="off"><input id="second" autocomplete="off"><button id="send">Send</button></form>
  <p class="at" id="mirror" style="top: 470px"></p>
  <button class="at" id="next" style="top: 520px" data-doan-goto="b">Next</button>
  <button class="at" id="again" style="top: 560px" data-doan-goto="a">Again</button>
  <button class="at" id="ghost" style="top: 600px" data-doan-goto="ghost">Ghost</button>
  <button class="at" id="empty" style="top: 640px" data-doan-goto="">Empty</button>
  <button class="at" id="later" style="top: 680px">Later</button>
  <button class="at" id="forge" style="top: 720px">Forge</button>
  <button class="at" id="flood" style="top: 760px">Flood</button>
  <button class="at" id="far">Far</button>
</section>
<section data-doan-frame="b" data-doan-prototype="390x844" style="background: rgb(0, 0, 0)">
  <button class="at" id="back" style="top: 60px" data-doan-goto="a">Back</button>
</section>
<script>
const $ = (id) => document.getElementById(id);
const show = (text) => { $("mirror").textContent = text; };
$("open").addEventListener("click", () => $("modal").classList.add("open"));
$("under").addEventListener("click", () => show("under"));
$("cover").addEventListener("click", () => show("cover"));
$("name").addEventListener("input", () => show($("name").value));
$("second").addEventListener("focus", () => show("second focused"));
document.querySelector("form").addEventListener("submit", (event) => { event.preventDefault(); show("submitted " + $("name").value); });
$("later").addEventListener("click", () => setTimeout(() => $("next").click(), 1000));
// The first run of a session is gen 1; a later run that posts it is an older generation's link.
$("forge").addEventListener("click", () => parent.postMessage({ gen: 1, goto: "b" }, "*"));
$("flood").addEventListener("click", () => { for (let i = 0; i < 1000; i++) parent.postMessage({ gen: 1, goto: "ghost" }, "*"); });
</script>`;

test("a queued action expires at its acceptance deadline and cannot click after the preceding render", async () => {
  const id = session(await open(await list(APP), "a"));
  try {
    const expired = { ok: false, code: "render_failed" };
    expect(await call("doanQueuedDeadline", id)).toEqual({ beforeRelease: expired, action: expired, rendered: true, frame: "a" });
  } finally { await closeAll(id); }
});

test("a render starting late has only the remaining budget and a running timeout closes its session", async () => {
  const id = session(await open(await list(PHONE), "a"));
  try {
    expect(await call("doanRemainingDeadline", id)).toEqual({ rendered: true, early: { ok: false, code: "render_failed" }, available: false });
  } finally { await closeAll(id); }
});

test("close drains an already queued click behind a render and refuses later input immediately", async () => {
  const id = session(await open(await list(APP), "a"));
  try {
    expect(await call("doanCloseWithWork", id)).toMatchObject({
      beforeRelease: { closed: false, available: false }, rendered: true,
      accepted: { ok: true, frame: "b", link: { outcome: "moved" } }, late: { ok: false, code: "session_not_found" }, windows: 0,
    });
  } finally { await closeAll(id); }
});

test("a click opens a modal the render shows", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(APP), "a"));
  expect(await act(id, { kind: "click", selector: "#open" })).toEqual({ ok: true, frame: "a", viewport: { width: 390, height: 844 }, hit: { tag: "button", id: null, text: "Open" }, link: null });
  const rendered = await render(id, [[250, 110]]);
  expect((rendered as { pixels: number[][] }).pixels[0]!.slice(0, 3).map(v => v > 180)).toEqual([true, false, true]);
  await closeAll(id);
});

test("a covered target's input goes to what covers it, and hit names that element", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(APP), "a"));
  expect(await act(id, { kind: "click", selector: "#under" })).toMatchObject({ ok: true, hit: { tag: "div", id: "cover", text: "Covering it" } });
  expect(await mirror(id)).toBe("cover");
  await closeAll(id);
});

test("a selector must match exactly one element inside the playing frame and be on screen", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(APP), "a"));
  expect(await act(id, { kind: "click", selector: "[[" })).toEqual({ ok: false, code: "selector_invalid" });
  expect(await act(id, { kind: "click", selector: "#nope" })).toEqual({ ok: false, code: "selector_not_found" });
  expect(await act(id, { kind: "click", selector: "#back" })).toEqual({ ok: false, code: "selector_not_found" });
  expect(await act(id, { kind: "click", selector: "button" })).toEqual({ ok: false, code: "selector_ambiguous" });
  expect(await act(id, { kind: "click", selector: "#far" })).toEqual({ ok: false, code: "target_hidden" });
  expect(await act(id, { kind: "key", key: "Meta+q" })).toEqual({ ok: false, code: "bad_action" });
  // None of these closed the session.
  expect(await act(id, { kind: "click", selector: "#open" })).toMatchObject({ ok: true });
  await closeAll(id);
});

test("typed Korean and emoji land as typed; Enter submits and Tab moves focus", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(APP), "a"));
  expect(await act(id, { kind: "type", selector: "#name", text: "한글 abc 😀" })).toMatchObject({ ok: true, hit: { tag: "input" } });
  expect(await mirror(id)).toBe("한글 abc 😀");
  expect(await act(id, { kind: "click", selector: "#name" })).toMatchObject({ ok: true });
  expect(await act(id, { kind: "key", key: "Enter" })).toMatchObject({ ok: true, hit: null });
  expect(await mirror(id)).toBe("submitted 한글 abc 😀");
  expect(await act(id, { kind: "click", selector: "#name" })).toMatchObject({ ok: true });
  expect(await act(id, { kind: "key", key: "Tab" })).toMatchObject({ ok: true });
  expect(await mirror(id)).toBe("second focused");
  await closeAll(id);
});

test("a hovered tooltip shows in the render", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(APP), "a"));
  expect(await act(id, { kind: "hover", selector: "#hover" })).toMatchObject({ ok: true, hit: { tag: "button", text: "Hover" } });
  const rendered = await render(id, [[240, 220]]);
  expect((rendered as { pixels: number[][] }).pixels[0]!.slice(0, 3).map(v => v > 180)).toEqual([false, true, true]);
  await closeAll(id);
});

test("an inner scroll moves its content and the fixed header stays", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(APP), "a"));
  const before = await render(id, [[30, 310], [10, 10]]);
  expect(await act(id, { kind: "scroll", selector: "#list", dx: 0, dy: 500 })).toMatchObject({ ok: true, hit: { tag: "div" } });
  const after = await render(id, [[30, 310], [10, 10]]);
  const [first, header] = (before as { pixels: number[][] }).pixels;
  const [scrolled, headerAfter] = (after as { pixels: number[][] }).pixels;
  expect(first!.slice(0, 3).map(v => v > 100)).toEqual([true, true, false]);
  expect(scrolled!.slice(0, 3).map(v => v > 100)).toEqual([true, false, true]);
  expect(opaque(header, 0)).toBe(true);
  expect(opaque(headerAfter, 0)).toBe(true);
  expect(await act(id, { kind: "scroll", dx: 0, dy: 100 })).toMatchObject({ ok: true, hit: null });
  await closeAll(id);
});

test("a viewport change keeps typed text and an open modal, and media queries follow it", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(APP), "a"));
  await act(id, { kind: "type", selector: "#name", text: "kept" });
  await act(id, { kind: "click", selector: "#open" });
  expect(await act(id, { kind: "viewport", width: 768, height: 1024 })).toEqual({ ok: true, frame: "a", viewport: { width: 768, height: 1024 }, hit: null, link: null });
  const rendered = await render(id, [[700, 1000], [250, 110]]);
  expect(rendered).toMatchObject({ ok: true, width: 768, height: 1024 });
  const [wide, modal] = (rendered as { pixels: number[][] }).pixels;
  expect(opaque(wide, 2)).toBe(true);
  expect(modal!.slice(0, 3).map(v => v > 180)).toEqual([true, false, true]);
  expect(await mirror(id)).toBe("kept");
  await closeAll(id);
});

test("links move, restart, or answer why not, keeping the viewport", { timeout: 90_000 }, async () => {
  const id = session(await open(await list(APP), "a", 400, 800));
  await act(id, { kind: "type", selector: "#name", text: "gone after restart" });
  expect(await act(id, { kind: "click", selector: "#again" })).toMatchObject({ ok: true, frame: "a", viewport: { width: 400, height: 800 }, link: { goto: "a", outcome: "restarted" } });
  expect(await mirror(id)).toBe("");
  expect(await act(id, { kind: "click", selector: "#ghost" })).toMatchObject({ ok: true, frame: "a", link: { goto: "ghost", outcome: "not_listed" } });
  expect(await act(id, { kind: "click", selector: "#empty" })).toMatchObject({ ok: true, frame: "a", link: { goto: "", outcome: "empty" } });
  expect(await act(id, { kind: "click", selector: "#next" })).toEqual({ ok: true, frame: "b", viewport: { width: 400, height: 800 }, hit: { tag: "button", id: null, text: "Next" }, link: { goto: "b", outcome: "moved" } });
  expect(await act(id, { kind: "click", selector: "#back" })).toMatchObject({ ok: true, frame: "a", viewport: { width: 400, height: 800 }, link: { goto: "a", outcome: "moved" } });
  expect(await render(id)).toMatchObject({ ok: true, width: 400, height: 800 });
  await closeAll(id);
});

test("a frame a load handler adds is a link's target", { timeout: 60_000 }, async () => {
  const late = await list(`<!doctype html><meta charset="utf-8"><style>html, body { margin: 0; } section { width: 390px; height: 844px; }</style>
<section data-doan-frame="a" data-doan-prototype="390x844"><button id="go" data-doan-goto="late">Go</button></section>
<script>addEventListener("load", () => { const added = document.createElement("section"); added.setAttribute("data-doan-frame", "late"); added.setAttribute("data-doan-prototype", "390x844"); document.body.append(added); });</script>`);
  const id = session(await open(late, "a"));
  expect(await act(id, { kind: "click", selector: "#go" })).toMatchObject({ ok: true, frame: "late", link: { goto: "late", outcome: "moved" } });
  await closeAll(id);
});

test("a link the canvas follows a second after the action shows in the next result",{ timeout: 60_000 }, async () => {
  const id = session(await open(await list(APP), "a"));
  expect(await act(id, { kind: "click", selector: "#later" })).toMatchObject({ ok: true, frame: "a", link: null });
  await new Promise(resolve => setTimeout(resolve, 2500));
  // A render takes no links itself: frame b shows only because the idle session followed the link meanwhile.
  const rendered = await render(id, [[300, 400]]);
  expect(rendered).toMatchObject({ ok: true });
  expect((rendered as { pixels: number[][] }).pixels[0]!.slice(0, 3).every(v => v < 60)).toBe(true);
  expect(await act(id, { kind: "scroll", dx: 0, dy: 1 })).toMatchObject({ ok: true, frame: "b", link: { goto: "b", outcome: "moved" } });
  await closeAll(id);
});

test("an older generation's link is ignored, and a flood of links leaves the session working", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(APP), "a"));
  expect(await act(id, { kind: "click", selector: "#flood" })).toMatchObject({ ok: true, frame: "a", link: { goto: "ghost", outcome: "not_listed" } });
  expect(await act(id, { kind: "click", selector: "#again" })).toMatchObject({ ok: true, link: { outcome: "restarted" } });
  expect(await act(id, { kind: "click", selector: "#forge" })).toMatchObject({ ok: true, frame: "a", link: null });
  expect(await act(id, { kind: "click", selector: "#open" })).toMatchObject({ ok: true, frame: "a" });
  await closeAll(id);
});

test("a canvas that leaves the list while a link moves closes the session", { timeout: 60_000 }, async () => {
  const path = await list(APP, undefined, 0);
  const id = session(await open(path, "a"));
  await call("doanDelay", path, 3000);
  const moving = act(id, { kind: "click", selector: "#next" });
  await new Promise(resolve => setTimeout(resolve, 1000));
  await call("doanUnlist", path);
  expect(await moving).toEqual({ ok: false, code: "render_failed" });
  expect(await act(id, { kind: "scroll", dx: 0, dy: 1 })).toEqual({ ok: false, code: "session_not_found" });
});

const fixture = JSON.parse(readFileSync(new URL("../../../../schema/fixtures/prototype-links/clicks.json", import.meta.url), "utf8")) as { cases: { name: string; html: string; playing: string; click: string; posts: { goto: string | null } | null }[] };
// Reachable by a selector in the playing frame: no shadow root, nested iframe, zero-size link or link outside the frame.
const REACHABLE = ["plain-click", "click-on-child-of-link", "stop-propagation-on-element", "stop-immediate-propagation-in-window-capture", "prevent-default-on-element",
  "prevent-default-in-document-bubble", "prevent-default-in-window-bubble", "prevent-default-in-window-capture", "nearest-link-wins", "link-on-playing-frame-element",
  "link-in-frame-nested-in-playing-frame", "link-to-playing-frame-itself", "no-link", "value-200-units", "value-201-units", "empty-value", "value-naming-no-frame", "decoded-value-and-uppercase-name"];

test("the shared click fixture's reachable cases give the prototype window's link outcomes", { timeout: 180_000 }, async () => {
  for (const name of REACHABLE) {
    const sample = fixture.cases.find(candidate => candidate.name === name)!;
    const id = session(await open(await list(`<!doctype html><meta charset="utf-8">${sample.html}`), sample.playing));
    const value = sample.posts?.goto;
    const listed = value !== undefined && value !== null && sample.html.includes(`data-doan-frame="${value.replaceAll("&", "&amp;")}"`);
    const outcome = sample.posts === null ? null : value === "" ? "empty" : !listed ? "not_listed" : value === sample.playing ? "restarted" : "moved";
    const acted = await act(id, { kind: "click", selector: sample.click });
    expect(acted, name).toMatchObject({ ok: true, link: outcome === null ? null : { goto: value, outcome } });
    await closeAll(id);
  }
});

const KEYS = `<!doctype html><meta charset="utf-8"><style>
html, body { margin: 0; } section { position: relative; width: 390px; height: 844px; background: rgb(0, 255, 0); }
.at { position: absolute; left: 20px; width: 150px; height: 30px; margin: 0; }
#box { top: 140px; height: 100px; overflow: auto; } #box div { height: 2000px; }
</style>
<section data-doan-frame="k" data-doan-prototype="390x844">
  <input class="at" id="one" style="top: 20px" autocomplete="off"><input class="at" id="two" style="top: 60px" autocomplete="off">
  <button class="at" id="press" style="top: 100px">Press</button>
  <div class="at" id="box" tabindex="0"><div></div></div>
  <p class="at" id="mirror" style="top: 300px"></p><p class="at" id="keys" style="top: 340px"></p>
</section>
<script>
const $ = (id) => document.getElementById(id);
const show = (text) => { $("mirror").textContent = text; };
$("one").addEventListener("focus", () => show("one focused"));
$("two").addEventListener("focus", () => show("two focused"));
$("one").addEventListener("input", () => show($("one").value));
$("press").addEventListener("click", () => show("pressed"));
$("box").addEventListener("scroll", () => show("scrolled"));
document.addEventListener("keydown", (event) => { $("keys").textContent += event.key + ";"; });
</script>`;

test("Shift+Tab, Backspace, Space and ArrowDown act as typed keys on the focused element", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(KEYS), "k"));
  await act(id, { kind: "click", selector: "#two" });
  expect(await act(id, { kind: "key", key: "Shift+Tab" })).toMatchObject({ ok: true });
  expect(await mirror(id)).toBe("one focused");
  await act(id, { kind: "type", selector: "#one", text: "abc" });
  expect(await act(id, { kind: "key", key: "Backspace" })).toMatchObject({ ok: true });
  expect(await mirror(id)).toBe("ab");
  await act(id, { kind: "click", selector: "#two" });
  await act(id, { kind: "key", key: "Tab" });
  expect(await act(id, { kind: "key", key: "Space" })).toMatchObject({ ok: true });
  expect(await mirror(id)).toBe("pressed");
  await act(id, { kind: "click", selector: "#box" });
  expect(await act(id, { kind: "key", key: "ArrowDown" })).toMatchObject({ ok: true });
  expect(await mirror(id)).toBe("scrolled");
  await closeAll(id);
});

// Pins what a key does as a session's first action, before any click gave the canvas document focus.
test("a first key without a click reaches the canvas document", { timeout: 60_000 }, async () => {
  const id = session(await open(await list(KEYS), "k"));
  expect(await act(id, { kind: "key", key: "Tab" })).toMatchObject({ ok: true });
  const keys = await act(id, { kind: "hover", selector: "#keys" });
  expect(keys).toMatchObject({ ok: true, hit: { text: "Tab;" } });
  expect(await mirror(id)).toBe("one focused");
  await closeAll(id);
});

// Last: it ends the harness.
test("open sessions, one still opening, do not hold up quit, and no session opens once quit began", { timeout: 60_000 }, async () => {
  const path = await list(`<!doctype html><section data-doan-frame="a" data-doan-prototype="390x844"></section><script>addEventListener("beforeunload", (e) => { e.preventDefault(); e.returnValue = ""; });</script>`);
  const slow = await list(PHONE, undefined, 3000);
  session(await open(path, "a"));
  const stages: string[] = [];
  app!.process().stderr?.on("data", (chunk: Buffer) => { for (const match of String(chunk).matchAll(/doan-quit-stage (\S+)/g)) stages.push(match[1]!); });
  const exited = new Promise<void>(resolve => app!.process().once("exit", () => resolve()));
  expect(await call("doanQuitWhileOpening", slow, path)).toEqual({ late: { ok: false, code: "render_failed" }, opened: { ok: false, code: "render_failed" }, windows: 0 });
  await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error(`the app did not quit; quit stages reached: ${stages.join(", ") || "none"}`)), 15_000))]);
});
