import { createRequire } from "node:module";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron, type ElectronApplication } from "playwright";
import { rolldown } from "rolldown";
import { afterAll, beforeAll, expect, test } from "vitest";
import { closeElectron } from "../../../runtime/electronDom";
import * as runtimeWindows from "../../../runtime/windows";
import { PLAY_IDLE_MS } from "./sessions";

// Sessions run real canvases in hidden offscreen windows; input, out-of-process frames and capture are Chromium's, so
// this runs the bundled main code in the app's Electron against canvases from a local server.

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
let app: ElectronApplication | undefined;
let dir = "";

const MAIN = `
const { app, BrowserWindow, session } = require("electron");
const http = require("node:http");
const { createPlaySessions, PLAY_WINDOW_TITLE, createRenderLock, createWindowRenderer } = require("./play.cjs");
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
    globalThis.doanUnlist = (path) => { listed = listed.filter((row) => row.path !== path); plays.listChanged(); };
    globalThis.doanMove = (path, to) => { listed = listed.map((row) => row.path === path ? { ...row, path: to } : row); plays.listChanged(); };
    globalThis.doanLoading = (value) => { loading = value; plays.listChanged(); };
    globalThis.doanOpen = (path, frame, width, height) => plays.openPlay(ROOT, path, frame, { width, height });
    globalThis.doanAct = (id, action) => plays.actPlay(id, action);
    globalThis.doanClose = (id) => plays.closePlay(id);
    globalThis.doanAdvance = (ms) => { offset += ms; plays.expire(); };
    // Quit as index.ts begins it, a play request right after, then the app's own quit.
    globalThis.doanQuitThenOpen = async (path) => {
      plays.quit();
      const late = await plays.openPlay(ROOT, path, "a", { width: 390, height: 844 });
      setTimeout(() => app.quit(), 100);
      return late;
    };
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
    `export { createRenderLock, createWindowRenderer } from ${JSON.stringify(here("../renderWindow.ts"))};`,
  ].join("\n"));
  const bundle = await rolldown({ input: entry, platform: "node", external: ["electron"], logLevel: "silent" });
  const { output } = await bundle.generate({ format: "cjs" });
  await writeFile(join(dir, "play.cjs"), output[0].code);
  await writeFile(join(dir, "main.cjs"), MAIN);
  const executablePath = createRequire(import.meta.url)("electron") as unknown as string;
  const args = [join(dir, "main.cjs"), `--user-data-dir=${join(dir, "user-data")}`, "--use-mock-keychain", "--force-device-scale-factor=1"];
  app = await _electron.launch({ executablePath, args, timeout: 30_000 });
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
  expect(runtimeWindows.PLAY_WINDOW_TITLE).toBe("Doan play");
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

// Last: it ends the harness.
test("an open session does not hold up quit, and no session opens once quit began", { timeout: 60_000 }, async () => {
  const path = await list(`<!doctype html><section data-doan-frame="a" data-doan-prototype="390x844"></section><script>addEventListener("beforeunload", (e) => { e.preventDefault(); e.returnValue = ""; });</script>`);
  session(await open(path, "a"));
  const exited = new Promise<void>(resolve => app!.process().once("exit", () => resolve()));
  expect(await call("doanQuitThenOpen", path)).toEqual({ ok: false, code: "render_failed" });
  await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error("the app did not quit")), 15_000))]);
});
