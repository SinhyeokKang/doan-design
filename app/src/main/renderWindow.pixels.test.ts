import { createRequire } from "node:module";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron, type ElectronApplication } from "playwright";
import { rolldown } from "rolldown";
import { afterAll, beforeAll, expect, test } from "vitest";
import { closeElectron } from "../../runtime/electronDom";
import type { RenderTarget } from "./renderWindow";

// What a render holds comes from Chromium's cascade, color scheme, transforms and compositing, which no fake
// reproduces, so this runs the real renderer (bundled) in the app's Electron against canvases from a local server.

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
let app: ElectronApplication | undefined;
let dir = "";

const MAIN = `
const { app, BrowserWindow, nativeTheme } = require("electron");
const http = require("node:http");
const { createWindowRenderer } = require("./render.cjs");
app.dock?.hide();
app.on("window-all-closed", () => {});
const pages = new Map();
app.whenReady().then(() => {
  // Canvases load fonts and the like cross-origin from their sandboxed frame, as the app's server allows.
  const server = http.createServer((req, res) => {
    const html = pages.get(new URL(req.url, "http://x").pathname);
    if (html === undefined) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": "text/html", "access-control-allow-origin": "*" });
    res.end(html);
  });
  server.listen(0, "127.0.0.1", () => {
    const base = "http://127.0.0.1:" + server.address().port;
    const renderer = createWindowRenderer();
    let next = 0;
    globalThis.doanTheme = (source) => { nativeTheme.themeSource = source; };
    globalThis.doanRender = async (html, width, target, points) => {
      const name = "/c" + next++ + ".html";
      pages.set(name, html);
      const result = await renderer.render(base + name, width, target);
      if (!result.ok) return result;
      const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
      try {
        await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent("<!doctype html><!-- " + name + " -->"));
        const read = await win.webContents.executeJavaScript("(async () => { const bytes = Uint8Array.from(atob(" + JSON.stringify(result.webp.toString("base64")) + "), (c) => c.charCodeAt(0));" +
          "const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });" +
          "const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), g = canvas.getContext('2d'); g.drawImage(bitmap, 0, 0);" +
          "const data = g.getImageData(0, 0, bitmap.width, bitmap.height).data, at = (x, y) => Array.from(data.slice((y * bitmap.width + x) * 4, (y * bitmap.width + x) * 4 + 4));" +
          "let edge = 0; for (let x = 0; x < bitmap.width; x++) edge = Math.max(edge, data[x * 4 + 3], data[((bitmap.height - 1) * bitmap.width + x) * 4 + 3]);" +
          "for (let y = 0; y < bitmap.height; y++) edge = Math.max(edge, data[y * bitmap.width * 4 + 3], data[(y * bitmap.width + bitmap.width - 1) * 4 + 3]);" +
          "return { width: bitmap.width, height: bitmap.height, edge, pixels: " + JSON.stringify(points) + ".map(([x, y]) => at(x, y)) }; })()");
        return { ok: true, width: result.width, height: result.height, ...read };
      } finally { win.destroy(); }
    };
  });
});
`;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "doan-render-pixels-"));
  const bundle = await rolldown({ input: here("./renderWindow.ts"), platform: "node", external: ["electron"], logLevel: "silent" });
  const { output } = await bundle.generate({ format: "cjs" });
  await writeFile(join(dir, "render.cjs"), output[0].code);
  await writeFile(join(dir, "main.cjs"), MAIN);
  // The binary `require("electron")` names; a test never downloads it.
  const executablePath = createRequire(import.meta.url)("electron") as unknown as string;
  // A 1× display, as on CI and many external monitors: the image must not depend on the display's scale.
  const args = [join(dir, "main.cjs"), `--user-data-dir=${join(dir, "user-data")}`, "--use-mock-keychain", "--force-device-scale-factor=1"];
  app = await _electron.launch({ executablePath, args, timeout: 30_000 });
  for (const started = Date.now(); await app.evaluate(() => typeof (globalThis as { doanRender?: unknown }).doanRender) !== "function";) {
    if (Date.now() - started > 30_000) throw new Error("the render harness did not start");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}, 90_000);
// Reaps the process and removes the folder even when Electron does not close cleanly.
afterAll(async () => { await closeElectron(app ?? null, dir); }, 30_000);

type Rendered = { ok: false; code: string } | { ok: true; width: number; height: number; edge: number; pixels: number[][] };
const render = (html: string, width: number, target: RenderTarget, points: [number, number][] = []): Promise<Rendered> =>
  app!.evaluate((_electron, [html, width, target, points]) => (globalThis as unknown as { doanRender(...args: unknown[]): Promise<Rendered> }).doanRender(html, width, target, points), [html, width, target, points] as const);
const page = (style: string, body: string) => `<!doctype html><meta charset="utf-8"><style>html, body { margin: 0; } ${style}</style>${body}`;
const alpha = (rendered: Rendered, index: number) => (rendered.ok ? rendered.pixels[index]![3] : -1);
// The capture is in the display's color space, so a pure color reads close to, not exactly, its sRGB value.
const opaque = (rendered: Rendered, index: number, channel: 0 | 1 | 2) => {
  const pixel = rendered.ok ? rendered.pixels[index]! : [0, 0, 0, 0];
  return pixel[3] === 255 && pixel[channel]! > 180 && [0, 1, 2].filter(other => other !== channel).every(other => pixel[other]! < 120);
};

// A half CSS px line is one image column at 2×; a canvas drawn at the display's 1× and scaled up smears it over four.
test("a target is drawn at 2× on a 1× display, not scaled up from it", { timeout: 60_000 }, async () => {
  const style = `#t { width: 20px; height: 20px; background: rgb(0, 0, 255); } #t i { display: block; margin-left: 10px; width: .5px; height: 20px; background: rgb(0, 255, 0); }`;
  const rendered = await render(page(style, `<div id="t" data-doan-id="t"><i></i></div>`), 300, { element: "t" }, [[19, 10], [20, 10], [21, 10]]);
  expect(rendered).toMatchObject({ ok: true, width: 40, height: 40 });
  expect(opaque(rendered, 0, 2)).toBe(true);
  expect(opaque(rendered, 1, 1)).toBe(true);
  expect(opaque(rendered, 2, 2)).toBe(true);
});

test("a target partly outside the canvas keeps its whole size; what lies outside is transparent", { timeout: 60_000 }, async () => {
  const rendered = await render(page("#t { position: absolute; left: 250px; top: 10px; width: 100px; height: 20px; background: rgb(255, 0, 0); }", `<div id="t" data-doan-id="t"></div>`), 300, { element: "t" }, [[20, 20], [180, 20]]);
  expect(rendered).toMatchObject({ ok: true, width: 200, height: 40 });
  if (!rendered.ok) return;
  expect(opaque(rendered, 0, 0)).toBe(true);
  expect(rendered.pixels[1]![3]).toBe(0);
});

test("a side over 8,191 CSS px is refused even when most of it lies outside the canvas", { timeout: 60_000 }, async () => {
  expect(await render(page("#t { width: 9000px; height: 3px; background: red; }", `<div id="t" data-doan-id="t"></div>`), 300, { element: "t" })).toEqual({ ok: false, code: "target_too_large" });
});

test("a sibling's or an ancestor's pseudo-element over the target stays out, whatever its specificity", { timeout: 60_000 }, async () => {
  const style = `#frame { position: relative; width: 200px; height: 200px; }
#frame::after { content: ""; position: absolute; left: 0; top: 0; width: 200px; height: 200px; background: rgb(0, 128, 0); visibility: visible !important; }
#sib { position: absolute; left: 0; top: 0; width: 200px; height: 200px; visibility: visible !important; }
#frame #sib::before { content: ""; position: absolute; inset: 0; background: rgb(0, 0, 255); visibility: visible !important; z-index: 5; }
#t { position: absolute; left: 50px; top: 50px; width: 40px; height: 40px; border: 2px solid rgb(255, 0, 0); box-sizing: border-box; }
#t i { position: absolute; left: 4px; top: 4px; width: 4px; height: 4px; background: rgb(255, 0, 0); }
#t b { position: absolute; left: 20px; top: 20px; width: 4px; height: 4px; background: rgb(255, 0, 0); visibility: hidden; }`;
  const rendered = await render(page(style, `<div id="frame"><div id="t" data-doan-id="t"><i></i><b></b></div><div id="sib"></div></div>`), 300, { element: "t" }, [[40, 40], [1, 1], [16, 16], [48, 48]]);
  expect(rendered).toMatchObject({ ok: true, width: 80, height: 80 });
  // The empty middle, the target's own border, its visible child, its hidden child (children sit inside the 2 px border).
  expect(alpha(rendered, 0)).toBe(0);
  expect(opaque(rendered, 1, 0)).toBe(true);
  expect(opaque(rendered, 2, 0)).toBe(true);
  expect(alpha(rendered, 3)).toBe(0);
});

test.each(["light", "dark"].flatMap(theme => ["light", "dark", "light dark"].map(scheme => [theme, scheme] as const)))("with the app theme %s, empty parts stay transparent for color-scheme: %s, and controls keep their own colors", { timeout: 60_000 }, async (theme, scheme) => {
  await app!.evaluate((_electron, source) => (globalThis as unknown as { doanTheme(source: string): void }).doanTheme(source), theme);
  const html = page(`:root { color-scheme: ${scheme}; } #t { width: 120px; height: 60px; padding: 10px; box-sizing: border-box; } button { width: 60px; height: 30px; border: 0; }`, `<div id="t" data-doan-id="t"><button>Go</button></div>`);
  const rendered = await render(html, 300, { element: "t" }, [[200, 100], [40, 40]]);
  await app!.evaluate(() => (globalThis as unknown as { doanTheme(source: string): void }).doanTheme("system"));
  expect(rendered).toMatchObject({ ok: true, width: 240, height: 120 });
  expect(alpha(rendered, 0)).toBe(0);
  expect(alpha(rendered, 1)).toBe(255);
  // The button's own scheme color: light buttons are light, dark ones dark.
  const red = rendered.ok ? rendered.pixels[1]![0]! : -1;
  if (scheme === "dark") expect(red).toBeLessThan(128); else if (scheme === "light") expect(red).toBeGreaterThan(128);
});

// Scaled 2×: the 20 px box is 40 px, its 10 px shadow 20 px to the right and its 5 px outline 10 px around: 70 × 60 CSS px,
// with the shadow's last column at the right edge.
test("a scaled target's own shadow and outline are inside the image at its scale", { timeout: 60_000 }, async () => {
  const style = `#wrap { position: absolute; left: 100px; top: 100px; transform: scale(2); transform-origin: 0 0; }
#t { width: 20px; height: 20px; background: rgb(255, 0, 0); box-shadow: 10px 0 0 rgb(0, 0, 255); outline: 3px solid rgb(0, 255, 0); outline-offset: 2px; }`;
  const rendered = await render(page(style, `<div id="wrap"><div id="t" data-doan-id="t"></div></div>`), 400, { element: "t" }, [[139, 60]]);
  expect(rendered).toMatchObject({ ok: true, width: 140, height: 120 });
  expect(opaque(rendered, 0, 2)).toBe(true);
});

// The turned box's own rectangle with its outsets, projected: 35 × 30 CSS px turned 30° is about 45.3 × 43.5.
test("a rotated target's own shadow and outline are inside the image, which is no larger than they need", { timeout: 60_000 }, async () => {
  const style = `#wrap { position: absolute; left: 100px; top: 100px; transform: rotate(30deg); }
#t { width: 20px; height: 20px; background: rgb(255, 0, 0); box-shadow: 10px 0 0 rgb(0, 0, 255); outline: 3px solid rgb(0, 255, 0); outline-offset: 2px; }`;
  const rendered = await render(page(style, `<div id="wrap"><div id="t" data-doan-id="t"></div></div>`), 400, { element: "t" });
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  expect(rendered.width).toBeGreaterThanOrEqual(90);
  expect(rendered.width).toBeLessThanOrEqual(93);
  expect(rendered.height).toBeGreaterThanOrEqual(86);
  expect(rendered.height).toBeLessThanOrEqual(89);
});

test("a thin line turned a quarter is not too large: its blur pads it, not its length", { timeout: 60_000 }, async () => {
  const style = `#wrap { position: absolute; left: 200px; top: 200px; transform: rotate(90deg); }
#t { width: 300px; height: 1px; background: rgb(255, 0, 0); box-shadow: 0 0 16px rgb(255, 0, 0); }`;
  const rendered = await render(page(style, `<div id="wrap"><div id="t" data-doan-id="t"></div></div>`), 600, { element: "t" });
  expect(rendered.ok).toBe(true);
  if (!rendered.ok) return;
  // 1 + 2 × 16 CSS px across and 300 + 2 × 16 along, at 2×, plus a pixel for snapping.
  expect(rendered.width).toBeLessThanOrEqual(68);
  expect(rendered.height).toBeLessThanOrEqual(666);
  expect(rendered.height).toBeGreaterThanOrEqual(663);
});

test("a zoomed target's shadow is inside the image at its zoom", { timeout: 60_000 }, async () => {
  const style = `#t { width: 20px; height: 20px; background: rgb(255, 0, 0); box-shadow: 10px 0 0 rgb(0, 0, 255); }`;
  const rendered = await render(page(style, `<div style="zoom: 2"><div id="t" data-doan-id="t"></div></div>`), 400, { element: "t" }, [[119, 40], [100, 40]]);
  expect(rendered).toMatchObject({ ok: true, width: 120, height: 80 });
  expect(opaque(rendered, 0, 2)).toBe(true);
  expect(opaque(rendered, 1, 2)).toBe(true);
});

// A <use> draws a copy of what it references, which lies outside it in the document.
const SYMBOL = `<svg data-doan-id="svg" width="40" height="40" viewBox="0 0 10 10"><defs><symbol id="s" viewBox="0 0 10 10"><rect width="10" height="10" fill="rgb(255, 0, 0)"/></symbol></defs><use data-doan-id="use" href="#s" width="10" height="10"/></svg>`;
const SPRITE = `<svg style="position: absolute; width: 0; height: 0"><symbol id="i" viewBox="0 0 10 10"><rect width="10" height="10" fill="rgb(255, 0, 0)"/></symbol></svg>
<svg data-doan-id="svg" width="40" height="40"><use data-doan-id="use" href="#i" width="40" height="40"/></svg>`;
test.each([
  ["a symbol in its own svg", "use", SYMBOL], ["a symbol in its own svg", "svg", SYMBOL],
  ["a symbol in a separate sprite svg", "use", SPRITE], ["a symbol in a separate sprite svg", "svg", SPRITE],
])("an icon drawn by <use> from %s exports its pixels when the %s is selected", { timeout: 60_000 }, async (_name, selected, body) => {
  const rendered = await render(page("", body), 300, { element: selected }, [[40, 40]]);
  expect(rendered).toMatchObject({ ok: true, width: 80, height: 80 });
  expect(opaque(rendered, 0, 0)).toBe(true);
});

test("a shape a <use> copies still stays out where it draws itself outside the target", { timeout: 60_000 }, async () => {
  // The copy (red, from the <use>) lies under the original (blue), which is outside the target.
  const body = `<svg width="60" height="20"><use data-doan-id="use" href="#r" x="5" fill="rgb(255, 0, 0)"/><g fill="rgb(0, 0, 255)"><rect id="r" width="10" height="10"/></g></svg>`;
  const rendered = await render(page("", body), 300, { element: "use" }, [[6, 10], [16, 10]]);
  expect(rendered).toMatchObject({ ok: true, width: 20, height: 20 });
  expect(opaque(rendered, 0, 0)).toBe(true);
  expect(opaque(rendered, 1, 0)).toBe(true);
});

test.each([
  // offsetWidth rounds 4,095.5 to 4,096; scaled 2× the box is exactly the 8,191 CSS px limit.
  ["4,095.5 CSS px scaled 2×", "width: 4095.5px; height: 20px", 1000, 16_382, 80],
  ["20.75 CSS px scaled 2×", "width: 20.75px; height: 20.75px", 300, 83, 83],
])("a target of fractional width (%s) is its own size, not one rounded up", { timeout: 60_000 }, async (_name, size, width, imageWidth, imageHeight) => {
  const style = `#wrap { position: absolute; left: 0; top: 0; transform: scale(2); transform-origin: 0 0; } #t { ${size}; background: rgb(255, 0, 0); }`;
  expect(await render(page(style, `<div id="wrap"><div id="t" data-doan-id="t"></div></div>`), width, { element: "t" })).toMatchObject({ ok: true, width: imageWidth, height: imageHeight });
});

test("a 1,000,000 CSS px square at scale(.00002) renders at its 20 px on screen", { timeout: 60_000 }, async () => {
  const style = `#t { position: absolute; left: 0; top: 0; width: 1000000px; height: 1000000px; transform: scale(.00002); transform-origin: 0 0; background: rgb(255, 0, 0); }`;
  const rendered = await render(page(style, `<div id="t" data-doan-id="t"></div>`), 300, { element: "t" }, [[20, 20]]);
  expect(rendered).toMatchObject({ ok: true, width: 40, height: 40 });
  expect(opaque(rendered, 0, 0)).toBe(true);
});

test("a target folded to nothing with scaleX(0) is target_empty", { timeout: 60_000 }, async () => {
  const style = `#t { width: 20px; height: 20px; transform: scaleX(0); background: rgb(255, 0, 0); }`;
  expect(await render(page(style, `<div id="t" data-doan-id="t"></div>`), 300, { element: "t" })).toEqual({ ok: false, code: "target_empty" });
});

// The original the copy draws from is the copy's sibling, drawn by itself with an explicit visibility="visible"; it covers
// the copy's empty top-left corner. Copy at x + 10: its box is 10…30 × 0…20.
test("an original drawn beside the <use> that copies it stays out of the copy's empty parts", { timeout: 60_000 }, async () => {
  const body = `<svg width="60" height="30"><circle id="c" cx="10" cy="10" r="10" fill="rgb(255, 0, 0)" visibility="visible"/><use data-doan-id="use" href="#c" x="10"/></svg>`;
  const rendered = await render(page("", body), 300, { element: "use" }, [[2, 8], [20, 20]]);
  expect(rendered).toMatchObject({ ok: true, width: 40, height: 40 });
  expect(alpha(rendered, 0)).toBe(0);
  expect(opaque(rendered, 1, 0)).toBe(true);
});
