import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron, type ElectronApplication } from "playwright";
import { rolldown } from "rolldown";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { RenderTarget } from "./renderWindow";

// What a render holds comes from Chromium's cascade, color scheme, transforms and compositing, which no fake
// reproduces, so this runs the real renderer (bundled) in the app's Electron against canvases from a local server.

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
let app: ElectronApplication | undefined;
let dir = "";

const MAIN = `
const { app, BrowserWindow } = require("electron");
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
  app = await _electron.launch({ executablePath, args: [join(dir, "main.cjs"), `--user-data-dir=${join(dir, "user-data")}`, "--use-mock-keychain"], timeout: 30_000 });
  for (const started = Date.now(); await app.evaluate(() => typeof (globalThis as { doanRender?: unknown }).doanRender) !== "function";) {
    if (Date.now() - started > 30_000) throw new Error("the render harness did not start");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}, 90_000);
afterAll(async () => {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
}, 30_000);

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

test.each(["light", "dark", "light dark"])("empty parts stay transparent with color-scheme: %s, and controls keep their own colors", { timeout: 60_000 }, async scheme => {
  const html = page(`:root { color-scheme: ${scheme}; } #t { width: 120px; height: 60px; padding: 10px; box-sizing: border-box; } button { width: 60px; height: 30px; border: 0; }`, `<div id="t" data-doan-id="t"><button>Go</button></div>`);
  const rendered = await render(html, 300, { element: "t" }, [[200, 100], [40, 40]]);
  expect(rendered).toMatchObject({ ok: true, width: 240, height: 120 });
  expect(alpha(rendered, 0)).toBe(0);
  expect(alpha(rendered, 1)).toBe(255);
  // The button's own scheme color: light buttons are light, dark ones dark.
  const red = rendered.ok ? rendered.pixels[1]![0]! : -1;
  if (scheme === "dark") expect(red).toBeLessThan(128); else if (scheme === "light") expect(red).toBeGreaterThan(128);
});

// Scaled 2×: the 20 px box is 40 px and its 10 px shadow 20 px, so every side gets the largest outset at that scale,
// 20 px: 80 × 80 CSS px, with the shadow's last column at the right edge and nothing at the left one.
test("a scaled target's own shadow is inside the image at its scale", { timeout: 60_000 }, async () => {
  const style = `#wrap { position: absolute; left: 100px; top: 100px; transform: scale(2); transform-origin: 0 0; }
#t { width: 20px; height: 20px; background: rgb(255, 0, 0); box-shadow: 10px 0 0 rgb(0, 0, 255); outline: 3px solid rgb(0, 255, 0); outline-offset: 2px; }`;
  const rendered = await render(page(style, `<div id="wrap"><div id="t" data-doan-id="t"></div></div>`), 400, { element: "t" }, [[159, 80], [0, 80]]);
  expect(rendered).toMatchObject({ ok: true, width: 160, height: 160 });
  expect(opaque(rendered, 0, 2)).toBe(true);
  expect(alpha(rendered, 1)).toBe(0);
});

test("a rotated target's own shadow and outline are inside the image", { timeout: 60_000 }, async () => {
  const style = `#wrap { position: absolute; left: 100px; top: 100px; transform: rotate(30deg); }
#t { width: 20px; height: 20px; background: rgb(255, 0, 0); box-shadow: 10px 0 0 rgb(0, 0, 255); outline: 3px solid rgb(0, 255, 0); outline-offset: 2px; }`;
  const rendered = await render(page(style, `<div id="wrap"><div id="t" data-doan-id="t"></div></div>`), 400, { element: "t" });
  expect(rendered.ok).toBe(true);
  // Nothing the target paints touches the image's edge, so nothing was cut.
  expect(rendered.ok && rendered.edge).toBe(0);
});
