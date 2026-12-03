import { BrowserWindow, webFrameMain, type FrameCreatedDetails, type WebContents, type WebFrameMain } from "electron";
import { canvasKind } from "../formats/canvasPath";
import type { AnchorRequest } from "../renderer/selection";
import { runReport } from "./prototype/reports";
import { MAX_MEASURE_LENGTH, MAX_SHADOW_LENGTH, parseDocument, parseMeasure, renderRect, WEBP_SIDE_LIMIT } from "./renderRect";
import type { FolderEntry } from "./view";

// A frame or element of a freshly loaded canvas as a 2× lossless WebP with transparency, for Export as WebP… and
// `doan export --webp`. Its own window and lock, apart from the thumbnails', so an export never waits behind thumbnails
// and a stuck export never blocks them.

// The CLI names a frame or data-doan-id that the file holds once; the app menu names the selection's anchor.
export type RenderTarget = { frame: string } | { element: string } | { anchor: AnchorRequest };
export type RenderFailure = "busy" | "canvas_not_found" | "target_not_found" | "target_empty" | "target_too_large" | "render_failed";
export type RenderResult = { ok: true; webp: Buffer; width: number; height: number } | { ok: false; code: RenderFailure };
// What an agent checks: a frame or element, or a prototype frame as its run's first state at the caller's viewport.
export type CheckTarget = { frame: string } | { element: string } | { prototype: { frame: string; width: number; height: number } };
export interface CheckTile { png: Buffer; x: number; y: number; width: number; height: number }
export type CheckResult = { ok: true; tiles: CheckTile[]; width: number; height: number } | { ok: false; code: RenderFailure };
export interface Renderer {
  // One render at a time: a request while one runs answers `busy`.
  render(url: string, width: number, target: RenderTarget): Promise<RenderResult>;
  busy(): boolean;
  // For good, at quit: a running job ends and later renders fail without opening a window.
  close(): void;
}
export interface CheckRenderer extends Renderer {
  // At 1×, the canvas background behind it, cut into PNG tiles; shares render's lock.
  renderCheck(url: string, width: number, target: CheckTarget): Promise<CheckResult>;
}

export const RENDER_WINDOW_TITLE = "Doan render";
// Fixed whatever the display's scale. The CDP override does not reach the out-of-process canvas frame, which would
// rasterize at the display's scale and be scaled up, so the window is offscreen at this scale.
export const RENDER_SCALE = 2;
// An 8,191 CSS px square takes about 13 s.
export const RENDER_JOB_LIMIT_MS = 30_000;
export const RENDER_LOAD_LIMIT_MS = 8000;
export const RENDER_SETTLE_MS = 500;
// Each script main runs in the canvas. A render succeeds only when every one answered within it: a canvas that blocks
// its renderer answers nothing, and its pixels are not proof of a render.
export const RENDER_ANSWER_LIMIT_MS = 2000;
// The host viewport before the target is known; the iframe keeps the canvas's own width whatever the viewport's.
const FIRST_VIEWPORT = 800;

// As the capture window's host (thumbnailWindow.ts): no script runs in it but main's.
const HOST_CSP = "default-src 'none'; frame-src http://127.0.0.1:*; style-src 'unsafe-inline'";

// `overflow: hidden`, or a scrollbar paints a grey line at band edges.
export function hostPage(): string {
  const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${HOST_CSP}"><style>html,body{margin:0;overflow:hidden;background:transparent}iframe{display:block;border:0}</style>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

// A fresh sandboxed iframe per job; resolves true 500 ms after `load`, false at the load limit (the canvas may still
// answer).
export function frameScript(url: string, width: number, height: number): string {
  return `new Promise((resolve) => {
  const frame = document.createElement("iframe");
  frame.sandbox = "allow-scripts";
  frame.style.width = "${width}px";
  frame.style.height = "${height}px";
  let done = false;
  const finish = (loaded) => { if (!done) { done = true; resolve(loaded); } };
  setTimeout(() => finish(false), ${RENDER_LOAD_LIMIT_MS});
  frame.onload = () => setTimeout(() => finish(true), ${RENDER_SETTLE_MS});
  frame.src = ${JSON.stringify(url)};
  document.body.append(frame);
})`;
}

const TWO_FRAMES = "await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));";

// Canvas scripts run in the job's outer canvas frame's main world, where the page can fake what they read; each answers
// a short string built in an async function (an object would resolve through a page-defined `then`), which main parses
// and range-checks (renderRect.ts).
export const READ_DOCUMENT = `(async () => { try { const scheme = getComputedStyle(document.documentElement).colorScheme;
  return "" + +document.documentElement.scrollHeight + "\\n" + (typeof scheme === "string" && scheme.length <= 64 ? scheme : "normal"); } catch { return null; } })()`;
export const READ_BACKGROUND = "null";
// The out-of-process canvas frame paints on its own schedule, so each band also waits for its frames, not the host's
// alone.
export const WAIT_FRAMES = `(async () => { try { ${TWO_FRAMES} return "painted"; } catch { return null; } })()`;

// Finds the target ("none" when there is none), hides everything outside its subtree and answers twelve numbers (its box
// on screen, its outline, the accumulated linear transform from its own box to the screen, that own box's size) and its
// computed box-shadow (parseMeasure), or null for a shadow past MAX_SHADOW_LENGTH or an answer past MAX_MEASURE_LENGTH.
// A CLI id must name one element; an anchor resolves as a reload re-finds the selection (canvasScript.ts `resolve`).
// Hiding must beat the canvas's own rules: inline !important beats every stylesheet, opacity hides a non-ancestor's
// pseudo-elements and children too, and the pseudo-elements of ancestors take a rule whose :is() carries ID specificity.
// SVG resources never draw by themselves, and what a <use> in the target copies is drawn by that copy, so neither is
// touched; an original a <use> copies that draws by itself moves into a new <defs> where it is, so it keeps its id for the
// copy and draws nothing.
export function prepareScript(target: RenderTarget): string {
  const want = "anchor" in target ? { anchor: target.anchor } : "frame" in target ? { frame: target.frame } : { element: target.element };
  const outside = ":is(#doan-render-outside,[data-doan-render-outside])".repeat(8);
  return `(async () => { try {
  const want = ${JSON.stringify(want)};
  const named = (name, value) => Array.prototype.filter.call(document.querySelectorAll("[" + name + "]"), (el) => el.getAttribute(name) === value);
  const single = (name, value) => { const found = value === "" ? [] : named(name, value); return found.length === 1 ? found[0] : null; };
  let target = null;
  if (want.frame !== undefined) target = single("data-doan-frame", want.frame);
  else if (want.element !== undefined) target = single("data-doan-id", want.element);
  else {
    const anchor = want.anchor;
    if (anchor.doanId !== undefined) target = single("data-doan-id", anchor.doanId);
    if (target === null && anchor.selector !== undefined) { try { target = document.querySelector(anchor.selector); } catch {} }
    if (target === null && anchor.frame !== undefined) target = named("data-doan-frame", anchor.frame)[0] || null;
  }
  if (target === null) return "none";
  const SVG = "http://www.w3.org/2000/svg";
  const resources = new Set(["defs", "symbol", "clipPath", "mask", "pattern", "marker", "linearGradient", "radialGradient", "filter"]);
  const resource = (el) => { for (let node = el; node !== null; node = node.parentElement) if (node.namespaceURI === SVG && resources.has(node.localName)) return true; return false; };
  const copied = new Set();
  const keep = (source) => {
    if (resource(source) || source.contains(target) || !source.parentNode) return;
    const defs = document.createElementNS(SVG, "defs");
    source.parentNode.insertBefore(defs, source);
    defs.append(source);
  };
  const follow = (root) => {
    const uses = Array.from(root.querySelectorAll("use"));
    if (root.localName === "use") uses.push(root);
    for (const use of uses) {
      const href = use.getAttribute("href") || use.getAttributeNS("http://www.w3.org/1999/xlink", "href") || "";
      const source = href.startsWith("#") ? document.getElementById(href.slice(1)) : null;
      if (source === null || copied.has(source)) continue;
      keep(source);
      copied.add(source);
      for (const el of source.querySelectorAll("*")) copied.add(el);
      follow(source);
    }
  };
  follow(target);
  const visible = getComputedStyle(target).visibility === "visible";
  for (const el of document.querySelectorAll("*")) {
    if (target.contains(el) || copied.has(el) || resource(el)) continue;
    el.setAttribute("data-doan-render-outside", "");
    const style = el.style;
    if (!style) continue;
    style.setProperty("visibility", "hidden", "important");
    style.setProperty("transition", "none", "important");
    if (!el.contains(target)) style.setProperty("opacity", "0", "important");
  }
  for (const el of [document.documentElement, document.body]) if (el && el.style) el.style.setProperty("background", "transparent", "important");
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("${outside}::before,${outside}::after,${outside}::marker{visibility:hidden !important;transition:none !important}");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  if (visible) target.style.setProperty("visibility", "visible", "important");
  ${TWO_FRAMES}
  const r = target.getBoundingClientRect(), style = getComputedStyle(target), shadow = style.boxShadow;
  if (typeof shadow !== "string" || shadow.length > ${MAX_SHADOW_LENGTH}) return null;
  // Whatever the page returns, only primitive finite numbers reach the answer.
  const num = (value) => { const n = +value; return n === n && n !== 1 / 0 && n !== -1 / 0 ? n : 0; };
  const outline = style.outlineStyle === "none" ? 0 : +parseFloat(style.outlineWidth) || 0;
  let m = new DOMMatrix(), own = null;
  if (target.namespaceURI === SVG && target.ownerSVGElement && typeof target.getScreenCTM === "function" && typeof target.getBBox === "function") {
    const ctm = target.getScreenCTM(), box = target.getBBox();
    if (ctm && box) { m = new DOMMatrix([ctm.a, ctm.b, ctm.c, ctm.d, 0, 0]); own = [box.width, box.height]; }
  }
  if (own === null) {
    // translate, rotate, scale, then transform, as CSS applies them; zoom scales the box itself.
    for (let el = target; el !== null; el = el.parentElement) {
      const css = getComputedStyle(el);
      let step = new DOMMatrix();
      try {
        if (css.rotate && css.rotate !== "none") step = step.multiply(new DOMMatrix("rotate(" + css.rotate + ")"));
        if (css.scale && css.scale !== "none") step = step.multiply(new DOMMatrix("scale(" + css.scale.split(" ").slice(0, 2).join(",") + ")"));
        if (css.transform && css.transform !== "none") step = step.multiply(new DOMMatrix(css.transform));
      } catch {}
      const zoom = +css.zoom;
      if (zoom > 0 && zoom !== 1) step = step.scale(zoom);
      m = step.multiply(m);
    }
    const identity = num(m.a) === 1 && num(m.b) === 0 && num(m.c) === 0 && num(m.d) === 1;
    own = identity ? [r.width, r.height] : typeof target.offsetWidth === "number" ? [target.offsetWidth, target.offsetHeight] : [parseFloat(style.width), parseFloat(style.height)];
  }
  const values = [r.x, r.y, r.width, r.height, outline, parseFloat(style.outlineOffset), m.a, m.b, m.c, m.d, own[0], own[1]];
  let answer = "";
  for (let i = 0; i < 12; i++) answer += (i === 0 ? "" : " ") + num(values[i]);
  answer += "\\n" + shadow;
  return answer.length > ${MAX_MEASURE_LENGTH} ? null : answer;
} catch { return null; } })()`;
}

// Host scripts: the stitched image lives in the host document, never in the canvas, which could change it.
// The iframe takes the canvas root's color-scheme: when the two differ, Chromium paints an opaque backdrop behind the
// iframe.
const sizeScript = (height: number, colorScheme: string) => `(async () => { const frame = document.querySelector("iframe");
  frame.style.height = "${height}px";${colorScheme === "normal" ? "" : ` frame.style.colorScheme = ${JSON.stringify(colorScheme)};`} ${TWO_FRAMES} return true; })()`;
const imageScript = (width: number, height: number) => `globalThis.doanImage = new OffscreenCanvas(${width}, ${height}); true`;
// Moves the band's top left corner to the host viewport's: an out-of-process iframe paints only near the host viewport.
const shiftScript = (left: number, top: number) => `{ const frame = document.querySelector("iframe"); frame.style.marginLeft = "${-left}px"; frame.style.marginTop = "${-top}px"; } true`;
const HOST_WAIT = `(async () => { ${TWO_FRAMES} return true; })()`;
const drawScript = (png: string, x: number, y: number) => `(async () => {
  const bytes = Uint8Array.from(atob(${JSON.stringify(png)}), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  globalThis.doanImage.getContext("2d").drawImage(bitmap, ${x}, ${y});
  bitmap.close();
  return true;
})()`;
// Lossless (VP8L) with alpha at quality 1; nativeImage has no WebP output.
const ENCODE = `(async () => {
  const blob = await globalThis.doanImage.convertToBlob({ type: "image/webp", quality: 1 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(text);
})()`;

const RIFF = Buffer.from("RIFF", "latin1"), WEBP = Buffer.from("WEBP", "latin1");
// `RIFF`, the RIFF size covering the rest of the file, `WEBP`, compared as bytes.
export function isWebp(bytes: Buffer): boolean {
  return bytes.length >= 12 && bytes.subarray(0, 4).equals(RIFF) && bytes.subarray(8, 12).equals(WEBP) && bytes.readUInt32LE(4) + 8 === bytes.length;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), IHDR = Buffer.from("IHDR", "latin1");
// The signature, then an IHDR chunk of 13 bytes whose big-endian width and height are the tile's.
export function isPng(bytes: Buffer, width: number, height: number): boolean {
  return bytes.length >= 33 && bytes.subarray(0, 8).equals(PNG_SIGNATURE) && bytes.readUInt32BE(8) === 13 && bytes.subarray(12, 16).equals(IHDR)
    && bytes.readUInt32BE(16) === width && bytes.readUInt32BE(20) === height;
}

export type PrototypeReport = "ready" | "missing" | "duplicate";
// The prototype script's run report for `gen`, checked as the prototype window's host checks it (runReport). The file's
// mark was judged before the render, so an unmarked or invalid frame in the live document is drawn at the caller's size.
export function prototypeReport(message: unknown, gen: number): PrototypeReport | null {
  const report = runReport(message);
  if (report === null || report.gen !== gen || report.state === "timeout") return null;
  return report.state === "missing" || report.state === "duplicate" ? report.state : "ready";
}

const NO_ANSWER = Symbol("no answer");

function answer(frame: WebFrameMain, script: string, limitMs: number): Promise<unknown> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<typeof NO_ANSWER>((resolve) => { timer = setTimeout(() => resolve(NO_ANSWER), limitMs); });
  let reply: Promise<unknown>;
  try {
    reply = frame.executeJavaScript(script);
  } catch {
    clearTimeout(timer);
    return Promise.resolve(NO_ANSWER);
  }
  return Promise.race([reply.catch(() => NO_ANSWER), limit]).finally(() => clearTimeout(timer));
}

// Found again after load: a redirect can replace the frame-created object's renderer. A frame gone by now throws.
function outerFrame(contents: WebContents, outerFrameId: number | undefined): WebFrameMain | undefined {
  try {
    return contents.mainFrame.frames.find((frame) => frame.frameTreeNodeId === outerFrameId);
  } catch {
    return undefined;
  }
}

const failed = (code: RenderFailure = "render_failed"): { ok: false; code: RenderFailure } => ({ ok: false, code });

async function job(window: BrowserWindow, url: string, width: number, target: RenderTarget, live: () => boolean, answerLimitMs: number): Promise<RenderResult> {
  await window.loadURL(hostPage());
  if (!live()) return failed();
  const contents = window.webContents;
  contents.debugger.attach("1.3");
  const cdp = (method: string, params: object): Promise<unknown> => contents.debugger.sendCommand(method, params);
  const metrics = (viewportWidth: number, height: number) => cdp("Emulation.setDeviceMetricsOverride", { width: viewportWidth, height, deviceScaleFactor: RENDER_SCALE, mobile: false });
  await metrics(FIRST_VIEWPORT, FIRST_VIEWPORT);
  await cdp("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  if (!live()) return failed();
  let outerFrameId: number | undefined;
  let frameFailed = false;
  // Bind the host's direct child, not its URL: nested frames can use the same URL.
  contents.on("frame-created", (_event: Electron.Event, { frame }: FrameCreatedDetails) => {
    if (outerFrameId === undefined && frame?.parent === contents.mainFrame) outerFrameId = frame.frameTreeNodeId;
  });
  const fail = (isMainFrame: boolean, processId: number, routingId: number) => {
    if (isMainFrame || outerFrameId === undefined) return;
    if (webFrameMain.fromId(processId, routingId)?.frameTreeNodeId === outerFrameId) frameFailed = true;
  };
  contents.on("did-fail-load", (_event, _code, _text, _url, main, process, routing) => fail(main, process, routing));
  contents.on("did-frame-navigate", (_event, _url, code, _status, main, process, routing) => { if (code >= 400) fail(main, process, routing); });
  const going = () => live() && !frameFailed;

  await contents.executeJavaScript(frameScript(url, width, FIRST_VIEWPORT));
  const outer = outerFrame(contents, outerFrameId);
  if (!going() || outer === undefined) return failed();
  const document = parseDocument(await answer(outer, READ_DOCUMENT, answerLimitMs));
  if (!going() || document === null) return failed();
  const { height } = document;
  await contents.executeJavaScript(sizeScript(height, document.colorScheme));
  const reply = await answer(outer, prepareScript(target), answerLimitMs);
  if (!going()) return failed();
  if (reply === "none") return failed("target_not_found");
  const measured = parseMeasure(reply);
  if (measured === null) return failed();
  const area = renderRect(measured, RENDER_SCALE, WEBP_SIDE_LIMIT, { width, height });
  if (area.kind !== "area") return failed(area.kind);

  await contents.executeJavaScript(imageScript(area.width, area.height));
  for (const band of area.bands) {
    await contents.executeJavaScript(shiftScript(area.shiftX, band.shift));
    await metrics(area.viewportWidth, band.viewportHeight);
    await contents.executeJavaScript(HOST_WAIT);
    // Exactly the script's own answer: a null from its catch is no proof the band was painted.
    if (await answer(outer, WAIT_FRAMES, answerLimitMs) !== "painted" || !going()) return failed();
    const shot: unknown = await cdp("Page.captureScreenshot", { format: "png", clip: { x: area.clipX, y: band.clipY, width: area.clip.width, height: band.height, scale: 1 }, fromSurface: true });
    const png: unknown = typeof shot === "object" && shot !== null ? Reflect.get(shot, "data") : undefined;
    if (!going() || typeof png !== "string") return failed();
    await contents.executeJavaScript(drawScript(png, area.drawX, band.drawY));
    if (!going()) return failed();
  }
  const encoded: unknown = await contents.executeJavaScript(ENCODE);
  if (!going() || typeof encoded !== "string") return failed();
  const webp = Buffer.from(encoded, "base64");
  return isWebp(webp) ? { ok: true, webp, width: area.width, height: area.height } : failed();
}

export function createWindowRenderer(jobLimitMs = RENDER_JOB_LIMIT_MS, answerLimitMs = RENDER_ANSWER_LIMIT_MS): CheckRenderer {
  let running = false;
  // For good: a render window opened after quit began keeps the app from quitting.
  let closed = false;
  let current: BrowserWindow | undefined;

  return {
    async render(url, width, target) {
      if (closed) return failed();
      if (running) return failed("busy");
      running = true;
      let ended = false;
      let timer: NodeJS.Timeout | undefined;
      let window: BrowserWindow | undefined;
      try {
        // A new window per job, closed on every exit: a canvas that blocked its renderer leaves nothing for the next.
        // No preload, so the page has no IPC; the default session keeps the app's permission and download refusals,
        // and the app-wide `web-contents-created` handlers gate navigation and new windows.
        const created = new BrowserWindow({
          show: false,
          title: RENDER_WINDOW_TITLE,
          useContentSize: true,
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: { deviceScaleFactor: RENDER_SCALE } },
        });
        window = created;
        current = created;
        created.on("page-title-updated", (event) => event.preventDefault());
        const stopped = new Promise<"stopped">((resolve) => {
          created.on("closed", () => resolve("stopped"));
          created.webContents.on("render-process-gone", () => resolve("stopped"));
          timer = setTimeout(() => resolve("stopped"), jobLimitMs);
        });
        const live = () => !ended && !closed && !created.isDestroyed();
        const result = await Promise.race([job(created, url, width, target, live, answerLimitMs).catch(() => failed()), stopped]);
        return result === "stopped" ? failed() : result;
      } catch {
        return failed();
      } finally {
        ended = true;
        clearTimeout(timer);
        if (window !== undefined && !window.isDestroyed()) window.destroy();
        current = undefined;
        running = false;
      }
    },
    renderCheck: async () => failed(),
    busy: () => running,
    close() {
      closed = true;
      if (current !== undefined && !current.isDestroyed()) current.destroy();
    },
  };
}

// renderTarget(root, path, target): a canvas main lists, rendered at its own `doan:width`.
export function createRenderTarget(entries: () => readonly FolderEntry[], renderer: Renderer) {
  return async (root: string, path: string, target: RenderTarget): Promise<RenderResult> => {
    const entry = entries().find((candidate) => candidate.path === root);
    const row = entry?.kind === "list" ? entry.canvases.find((candidate) => candidate.path === path) : undefined;
    if (row === undefined || canvasKind(row.path) === null) return failed("canvas_not_found");
    if (row.width === undefined) return failed();
    return renderer.render(row.url, row.width, target);
  };
}

// renderCheck(root, path, target): a canvas main lists, checked at its own `doan:width`.
export function createRenderCheck(_entries: () => readonly FolderEntry[], _renderer: Pick<CheckRenderer, "renderCheck">) {
  return async (_root: string, _path: string, _target: CheckTarget): Promise<CheckResult> => failed();
}
