import { BrowserWindow, webFrameMain, type FrameCreatedDetails, type WebContents, type WebFrameMain } from "electron";
import { canvasKind } from "../formats/canvasPath";
import type { AnchorRequest } from "../renderer/selection";
import { runReport } from "./prototype/reports";
import { prototypeFrameNavigationAllowed } from "./prototypeFrame";
import { LATE_FRAME_MS, prototypeScriptSource } from "./prototypeScript";
import { BAND_HEIGHT, CHECK_TILE, checkBackgroundAnswer, checkScale, checkTiles, MAX_MEASURE_LENGTH, MAX_SHADOW_LENGTH, parseDocument, parseMeasure, prototypeRenderViewport, renderRect, WEBP_SIDE_LIMIT, type Measured, type RenderArea } from "./renderRect";
import type { Rect, Size } from "./thumbnailRect";
import type { FolderEntry } from "./view";

// A frame or element of a freshly loaded canvas as a 2× lossless WebP with transparency (Export as WebP…,
// `doan export --webp`), or as a check in PNG tiles on the canvas background: 2× when that fits one tile, else 1×, and a
// prototype frame's first state at 1×. Its own windows and lock, apart from the thumbnails', so a render never waits behind thumbnails and a stuck
// one never blocks them.

// The CLI names a frame or data-doan-id that the file holds once; the app menu names the selection's anchor.
export type RenderTarget = { frame: string } | { element: string } | { anchor: AnchorRequest };
export type RenderFailure = "busy" | "canvas_not_found" | "target_not_found" | "target_empty" | "target_too_large" | "render_failed";
export type RenderResult = { ok: true; webp: Buffer; width: number; height: number } | { ok: false; code: RenderFailure };
// What an agent checks: a frame or element, or a prototype frame as its run's first state at the caller's viewport.
export type CheckTarget = { frame: string } | { element: string } | { prototype: { frame: string; width: number; height: number } };
export interface CheckTile { png: Buffer; x: number; y: number; width: number; height: number }
export type CheckResult = { ok: true; tiles: CheckTile[]; width: number; height: number; scale: 1 | 2 } | { ok: false; code: RenderFailure };
export interface Renderer {
  // One render at a time: a request while one runs answers `busy`.
  render(url: string, width: number, target: RenderTarget): Promise<RenderResult>;
  busy(): boolean;
  // For good, at quit: a running job ends and later renders fail without opening a window.
  close(): void;
}
export interface CheckRenderer extends Renderer {
  // The canvas background behind it, cut into PNG tiles; shares render's lock. Up to `maxScale` 2, a frame or element
  // whose 2× image fits one tile is drawn again at 2×, falling back to the 1× capture.
  renderCheck(url: string, width: number, target: CheckTarget, maxScale?: 1 | 2): Promise<CheckResult>;
}

export const RENDER_WINDOW_TITLE = "Doan render";
// Fixed whatever the display's scale. The CDP override does not reach the out-of-process canvas frame, which would
// rasterize at the display's scale and be scaled up, so the window is offscreen at this scale.
export const RENDER_SCALE = 2;
// A check is read by an agent at the canvas's own CSS px, or at RENDER_SCALE when that fits one tile (checkScale).
export const CHECK_SCALE = 1;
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

// Each prototype check is a new window, so its one run is always this gen.
const PROTOTYPE_GEN = 1;
// A run report as JSON past this is not taken; the prototype script's own caps keep a real one far smaller.
const MAX_PROTOTYPE_REPORT = 4 * 1024 * 1024;
// Takes a run report as host.ts does (main checks it again); `ready` can precede linked stylesheets, so it also waits
// for `load` and the settle time. Resolves the report's JSON, or null at the limit. The iframe is laid out before it
// navigates: otherwise the run's first IntersectionObserver callback can come before its viewport intersection is known.
export function prototypeFrameScript(url: string, width: number, height: number): string {
  return `new Promise((resolve) => {
  const frame = document.createElement("iframe");
  frame.sandbox = "allow-scripts allow-forms";
  frame.style.width = "${width}px";
  frame.style.height = "${height}px";
  let report = null, loaded = false, done = false;
  const finish = (value) => { if (!done) { done = true; removeEventListener("message", listen); resolve(value); } };
  const settle = () => { if (report !== null && loaded) setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => finish(report))), ${RENDER_SETTLE_MS}); };
  const listen = (event) => {
    if (report !== null || event.source === null || event.source !== frame.contentWindow || event.origin !== "null") return;
    const data = event.data;
    if (typeof data !== "object" || data === null || Array.isArray(data) || data.gen !== ${PROTOTYPE_GEN} || !("state" in data)) return;
    let text = null;
    try { text = JSON.stringify(data); } catch {}
    if (typeof text !== "string" || text.length > ${MAX_PROTOTYPE_REPORT}) return;
    report = text;
    settle();
  };
  addEventListener("message", listen);
  setTimeout(() => finish(null), ${RENDER_LOAD_LIMIT_MS + LATE_FRAME_MS});
  document.body.append(frame);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    frame.onload = () => { if (!loaded) { loaded = true; settle(); } };
    frame.src = ${JSON.stringify(url)};
  }));
})`;
}

const TWO_FRAMES = "await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));";

// Canvas scripts run in the job's outer canvas frame's main world, where the page can fake what they read; each answers
// a short string built in an async function (an object would resolve through a page-defined `then`), which main parses
// and range-checks (renderRect.ts).
export const READ_DOCUMENT = `(async () => { try { const scheme = getComputedStyle(document.documentElement).colorScheme;
  return "" + +document.documentElement.scrollHeight + "\\n" + (typeof scheme === "string" && scheme.length <= 64 ? scheme : "normal"); } catch { return null; } })()`;
// The root's computed background, or the body's when the root's is transparent (the body's then paints the canvas).
const READ_BACKGROUND_BODY = `(() => { const color = (el) => { const value = el ? getComputedStyle(el).backgroundColor : null; return typeof value === "string" ? value : null; };
  const root = color(document.documentElement);
  const answer = root !== null && root !== "rgba(0, 0, 0, 0)" && root !== "transparent" ? root : color(document.body) ?? root;
  return typeof answer === "string" && answer.length <= 128 ? answer : null; })()`;
export const READ_BACKGROUND = `(async () => { try { return ${READ_BACKGROUND_BODY}; } catch { return null; } })()`;
// In a prototype run the script may have cleared the root's and the body's backgrounds (data-doan-proto-clear); they are
// read with the rule lifted and put back in the same task, so nothing paints in between.
export const READ_PROTOTYPE_BACKGROUND = `(async () => { const root = document.documentElement, cleared = root.hasAttribute("data-doan-proto-clear");
  if (cleared) root.removeAttribute("data-doan-proto-clear");
  try { return ${READ_BACKGROUND_BODY}; } catch { return null; } finally { if (cleared) root.setAttribute("data-doan-proto-clear", ""); } })()`;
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
export const schemeScript = (colorScheme: string) => `(async () => { document.querySelector("iframe").style.colorScheme = ${JSON.stringify(colorScheme)}; ${TWO_FRAMES} return true; })()`;
const imageScript = (width: number, height: number) => `globalThis.doanImage = new OffscreenCanvas(${width}, ${height}); true`;
// A check's image starts as the canvas background over white; a color the browser cannot read leaves white.
const filledImageScript = (width: number, height: number, background: string | null) => `{ const image = new OffscreenCanvas(${width}, ${height}), g = image.getContext("2d");
  g.fillStyle = "white"; g.fillRect(0, 0, ${width}, ${height});${background === null ? "" : ` g.fillStyle = ${JSON.stringify(background)}; g.fillRect(0, 0, ${width}, ${height});`}
  globalThis.doanImage = image; } true`;
const tileScript = (tile: Rect) => `(async () => {
  const tile = new OffscreenCanvas(${tile.width}, ${tile.height});
  tile.getContext("2d").drawImage(globalThis.doanImage, ${-tile.x}, ${-tile.y});
  const bytes = new Uint8Array(await (await tile.convertToBlob({ type: "image/png" })).arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(text);
})()`;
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

export type Failure = { ok: false; code: RenderFailure };
const failed = (code: RenderFailure = "render_failed"): Failure => ({ ok: false, code });

// A render window's host loaded and its debugger attached; `outer()` is the host's direct child once the frame script
// made it.
export interface RenderSession {
  contents: WebContents;
  cdp(method: string, params: object): Promise<unknown>;
  metrics(viewportWidth: number, height: number): Promise<unknown>;
  outer(): WebFrameMain | undefined;
  going(): boolean;
  answerLimitMs: number;
  scale: 1 | 2;
}

async function openSession(window: BrowserWindow, scale: 1 | 2, live: () => boolean, answerLimitMs: number): Promise<RenderSession | Failure> {
  await window.loadURL(hostPage());
  if (!live()) return failed();
  const contents = window.webContents;
  contents.debugger.attach("1.3");
  const cdp = (method: string, params: object): Promise<unknown> => contents.debugger.sendCommand(method, params);
  const metrics = (viewportWidth: number, height: number) => cdp("Emulation.setDeviceMetricsOverride", { width: viewportWidth, height, deviceScaleFactor: scale, mobile: false });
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
  return { contents, cdp, metrics, outer: () => outerFrame(contents, outerFrameId), going: () => live() && !frameFailed, answerLimitMs, scale };
}

const isFailure = (value: object): value is Failure => "ok" in value && value.ok === false;

// Loads the canvas at its own width and height, finds the target and hides everything outside it. `before` runs on the
// canvas once its height is known, before the target is prepared.
async function measureTarget(session: RenderSession, url: string, width: number, target: RenderTarget, before?: (outer: WebFrameMain) => Promise<unknown>): Promise<{ outer: WebFrameMain; measured: Measured; height: number; early: unknown } | Failure> {
  const { contents, going, answerLimitMs } = session;
  await contents.executeJavaScript(frameScript(url, width, FIRST_VIEWPORT));
  const outer = session.outer();
  if (!going() || outer === undefined) return failed();
  const document = parseDocument(await answer(outer, READ_DOCUMENT, answerLimitMs));
  if (!going() || document === null) return failed();
  const { height } = document;
  await contents.executeJavaScript(sizeScript(height, document.colorScheme));
  const early = before === undefined ? undefined : await before(outer);
  if (!going()) return failed();
  const reply = await answer(outer, prepareScript(target), answerLimitMs);
  if (!going()) return failed();
  if (reply === "none") return failed("target_not_found");
  const measured = parseMeasure(reply);
  if (measured === null) return failed();
  return { outer, measured, height, early };
}

// Captures the area band by band into the host's image, each band after painted frames in the host and the canvas.
async function captureBands(session: RenderSession, outer: WebFrameMain, area: Extract<RenderArea, { kind: "area" }>): Promise<boolean> {
  const { contents, cdp, metrics, going, answerLimitMs } = session;
  for (const band of area.bands) {
    await contents.executeJavaScript(shiftScript(area.shiftX, band.shift));
    await metrics(area.viewportWidth, band.viewportHeight);
    await contents.executeJavaScript(HOST_WAIT);
    // Exactly the script's own answer: a null from its catch is no proof the band was painted.
    if (await answer(outer, WAIT_FRAMES, answerLimitMs) !== "painted" || !going()) return false;
    const shot: unknown = await cdp("Page.captureScreenshot", { format: "png", clip: { x: area.clipX, y: band.clipY, width: area.clip.width, height: band.height, scale: 1 }, fromSurface: true });
    const png: unknown = typeof shot === "object" && shot !== null ? Reflect.get(shot, "data") : undefined;
    if (!going() || typeof png !== "string") return false;
    await contents.executeJavaScript(drawScript(png, area.drawX, band.drawY));
    if (!going()) return false;
  }
  return true;
}

async function job(session: RenderSession, url: string, width: number, target: RenderTarget): Promise<RenderResult> {
  const found = await measureTarget(session, url, width, target);
  if (isFailure(found)) return found;
  const area = renderRect(found.measured, session.scale, WEBP_SIDE_LIMIT, { width, height: found.height });
  if (area.kind !== "area") return failed(area.kind);
  const { contents, going } = session;
  await contents.executeJavaScript(imageScript(area.width, area.height));
  if (!await captureBands(session, found.outer, area)) return failed();
  const encoded: unknown = await contents.executeJavaScript(ENCODE);
  if (!going() || typeof encoded !== "string") return failed();
  const webp = Buffer.from(encoded, "base64");
  return isWebp(webp) ? { ok: true, webp, width: area.width, height: area.height } : failed();
}

// An already loaded canvas's measured target, on the canvas background read before it was hidden (white when there was
// no answer or the browser ignores it), cut into CHECK_TILE PNG tiles.
export async function captureCheck(session: RenderSession, outer: WebFrameMain, rect: Measured, bounds: Size, background: string | null): Promise<CheckResult> {
  const area = renderRect(rect, session.scale, WEBP_SIDE_LIMIT, bounds);
  if (area.kind !== "area") return failed(area.kind);
  const { contents, going } = session;
  await contents.executeJavaScript(filledImageScript(area.width, area.height, background));
  if (!await captureBands(session, outer, area)) return failed();
  const tiles: CheckTile[] = [];
  for (const tile of checkTiles(area, CHECK_TILE)) {
    const encoded: unknown = await contents.executeJavaScript(tileScript(tile));
    if (!going() || typeof encoded !== "string") return failed();
    const png = Buffer.from(encoded, "base64");
    if (!isPng(png, tile.width, tile.height)) return failed();
    tiles.push({ png, ...tile });
  }
  return { ok: true, tiles, width: area.width, height: area.height, scale: session.scale };
}

// The 2× attempt when it succeeded, else the 1× capture already made.
export function pickCheck(oneX: CheckResult, twoX: CheckResult): CheckResult {
  return twoX.ok ? twoX : oneX;
}

type Checked = Extract<CheckResult, { ok: true }> & { fits2x: boolean };
// `fits2x` judges this load's measurement; at 2× a target measured past one tile (the file or a late layout changed it
// since the 1× load) is refused before capture.
async function checkJob(session: RenderSession, url: string, width: number, target: { frame: string } | { element: string }): Promise<Checked | Failure> {
  // Read before the target is prepared, which clears the root's and the body's backgrounds.
  const found = await measureTarget(session, url, width, target, outer => answer(outer, READ_BACKGROUND, session.answerLimitMs));
  if (isFailure(found)) return found;
  const bounds = { width, height: found.height };
  const fits2x = checkScale(found.measured, bounds) === RENDER_SCALE;
  if (session.scale === RENDER_SCALE && !fits2x) return failed("target_too_large");
  const result = await captureCheck(session, found.outer, found.measured, bounds, checkBackgroundAnswer(found.early));
  return result.ok ? { ...result, fits2x } : result;
}

const checkedResult = (checked: Checked | Failure): CheckResult => {
  if (isFailure(checked)) return checked;
  const { fits2x: _fits2x, ...result } = checked;
  return result;
};

// The run's first state at the caller's viewport: the prototype window's injection (prototypeWindow.ts) and navigation
// gate, no height fit and no hiding (the script isolates the frame), the whole iframe as the target.
async function prototypeJob(session: RenderSession, url: string, viewport: Rect, frame: string): Promise<CheckResult> {
  const { contents, cdp, going, answerLimitMs } = session;
  const dbg = contents.debugger;
  dbg.on("message", (_event, method: string, params: { sessionId?: string; targetInfo?: { type?: string } }, sessionId?: string) => {
    if (method !== "Target.attachedToTarget" || sessionId || typeof params.sessionId !== "string") return;
    const child = params.sessionId;
    void (async () => {
      try {
        if (params.targetInfo?.type === "iframe") {
          // Without Page.enable the added script does not run.
          await dbg.sendCommand("Page.enable", {}, child);
          await dbg.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: prototypeScriptSource(frame, PROTOTYPE_GEN, url) }, child);
        }
      } catch {
        // A target gone mid-setup; no report comes and the frame script times out.
      } finally {
        await dbg.sendCommand("Runtime.runIfWaitingForDebugger", {}, child).catch(() => undefined);
      }
    })();
  });
  await cdp("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  // As the prototype window: the iframe may only be (re)loaded by the host to the run's URL (allow-forms).
  contents.on("will-frame-navigate", (details) => {
    if (!prototypeFrameNavigationAllowed(details, url)) details.preventDefault();
  });
  // The run loads in a host viewport W wide and up to a band tall, as the prototype window shows it: an out-of-process
  // frame intersects and paints only what lies in the host's viewport.
  await session.metrics(viewport.width, Math.min(viewport.height, BAND_HEIGHT));
  const text: unknown = await contents.executeJavaScript(prototypeFrameScript(url, viewport.width, viewport.height));
  const outer = session.outer();
  if (!going() || outer === undefined || typeof text !== "string") return failed();
  let message: unknown;
  try { message = JSON.parse(text); } catch { return failed(); }
  const report = prototypeReport(message, PROTOTYPE_GEN);
  if (report === null) return failed();
  if (report !== "ready") return failed("target_not_found");
  // The height fit is skipped, but not the color-scheme: a cleared root would otherwise show the opaque backdrop.
  const document = parseDocument(await answer(outer, READ_DOCUMENT, answerLimitMs));
  if (!going() || document === null) return failed();
  if (document.colorScheme !== "normal") await contents.executeJavaScript(schemeScript(document.colorScheme));
  const background = checkBackgroundAnswer(await answer(outer, READ_PROTOTYPE_BACKGROUND, answerLimitMs));
  if (!going()) return failed();
  return captureCheck(session, outer, { ...viewport, outsets: { top: 0, right: 0, bottom: 0, left: 0 } }, viewport, background);
}

// One render job at a time across every renderer that holds it (the board menu, app-socket renders and checks, and
// anything else that renders in its own window): `busy` while one runs, `render_failed` for good once closed at quit.
export interface RenderLock {
  hold<T extends object>(run: () => Promise<T | Failure>): Promise<T | Failure>;
  busy(): boolean;
  close(): void;
}

export function createRenderLock(): RenderLock {
  let running = false;
  let closed = false;
  return {
    async hold(run) {
      if (closed) return failed();
      if (running) return failed("busy");
      running = true;
      try {
        return await run();
      } catch {
        return failed();
      } finally {
        running = false;
      }
    },
    busy: () => running,
    close() { closed = true; },
  };
}

export function createWindowRenderer(lock: RenderLock, jobLimitMs = RENDER_JOB_LIMIT_MS, answerLimitMs = RENDER_ANSWER_LIMIT_MS): CheckRenderer {
  // For good: a render window opened after quit began keeps the app from quitting.
  let closed = false;
  let current: BrowserWindow | undefined;

  // A new window at `scale` until the job's deadline, closed on every exit; the caller holds the lock.
  const inWindow = async <T extends object>(scale: 1 | 2, deadline: number, run: (session: RenderSession) => Promise<T | Failure>): Promise<T | Failure> => {
    const left = deadline - Date.now();
    if (closed || left <= 0) return failed();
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
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: { deviceScaleFactor: scale } },
      });
      window = created;
      current = created;
      created.on("page-title-updated", (event) => event.preventDefault());
      const stopped = new Promise<"stopped">((resolve) => {
        created.on("closed", () => resolve("stopped"));
        created.webContents.on("render-process-gone", () => resolve("stopped"));
        timer = setTimeout(() => resolve("stopped"), left);
      });
      const live = () => !ended && !closed && !created.isDestroyed();
      const work = (async () => {
        const session = await openSession(created, scale, live, answerLimitMs);
        return isFailure(session) ? session : run(session);
      })().catch(() => failed());
      const result = await Promise.race([work, stopped]);
      return result === "stopped" ? failed() : result;
    } finally {
      ended = true;
      clearTimeout(timer);
      if (window !== undefined && !window.isDestroyed()) window.destroy();
      current = undefined;
    }
  };
  // One hold of the lock and one deadline for every window the job opens, one after another.
  const inJob = <T extends object>(run: (open: <U extends object>(scale: 1 | 2, step: (session: RenderSession) => Promise<U | Failure>) => Promise<U | Failure>) => Promise<T | Failure>): Promise<T | Failure> => lock.hold(async () => {
    if (closed) return failed();
    const deadline = Date.now() + jobLimitMs;
    return run((scale, step) => inWindow(scale, deadline, step));
  });

  return {
    render: (url, width, target) => inJob(open => open(RENDER_SCALE, session => job(session, url, width, target))),
    renderCheck: async (url, width, target, maxScale = CHECK_SCALE) => {
      if ("prototype" in target) {
        const { frame, width: viewportWidth, height: viewportHeight } = target.prototype;
        const viewport = prototypeRenderViewport(viewportWidth, viewportHeight);
        if (viewport.kind !== "rect") return failed(viewport.kind);
        return inJob(open => open(CHECK_SCALE, session => prototypeJob(session, url, viewport.rect, frame)));
      }
      // A new window rather than a CDP scale change: the out-of-process canvas frame keeps the window's offscreen scale.
      return inJob(async open => {
        const first = await open(CHECK_SCALE, session => checkJob(session, url, width, target));
        if (isFailure(first) || maxScale === CHECK_SCALE || !first.fits2x) return checkedResult(first);
        return pickCheck(checkedResult(first), checkedResult(await open(RENDER_SCALE, session => checkJob(session, url, width, target))));
      });
    },
    busy: () => lock.busy(),
    // Closes the lock too: no later job of any holder opens a window.
    close() {
      closed = true;
      lock.close();
      if (current !== undefined && !current.isDestroyed()) current.destroy();
    },
  };
}

function listedRow(entries: () => readonly FolderEntry[], root: string, path: string) {
  const entry = entries().find((candidate) => candidate.path === root);
  const row = entry?.kind === "list" ? entry.canvases.find((candidate) => candidate.path === path) : undefined;
  return row === undefined || canvasKind(row.path) === null ? undefined : row;
}

// renderTarget(root, path, target): a canvas main lists, rendered at its own `doan:width`.
export function createRenderTarget(entries: () => readonly FolderEntry[], renderer: Renderer) {
  return async (root: string, path: string, target: RenderTarget): Promise<RenderResult> => {
    const row = listedRow(entries, root, path);
    if (row === undefined) return failed("canvas_not_found");
    if (row.width === undefined) return failed();
    return renderer.render(row.url, row.width, target);
  };
}

// A prototype supplies its own viewport even on a canvas without a listed width.
export function createRenderCheck(entries: () => readonly FolderEntry[], renderer: Pick<CheckRenderer, "renderCheck">) {
  return async (root: string, path: string, target: CheckTarget, maxScale: 1 | 2 = CHECK_SCALE): Promise<CheckResult> => {
    const row = listedRow(entries, root, path);
    if (row === undefined) return failed("canvas_not_found");
    const width = "prototype" in target ? target.prototype.width : row.width;
    if (width === undefined) return failed();
    return renderer.renderCheck(row.url, width, target, maxScale);
  };
}
