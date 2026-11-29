import { BrowserWindow, webFrameMain, type FrameCreatedDetails, type WebContents, type WebFrameMain } from "electron";
import { canvasKind } from "../formats/canvasPath";
import type { AnchorRequest } from "../renderer/selection";
import { parseDocumentHeight, parseMeasure, renderRect, WEBP_SIDE_LIMIT } from "./renderRect";
import type { FolderEntry } from "./view";

// A frame or element of a freshly loaded canvas as a 2× lossless WebP with transparency, for Export as WebP… and
// `doan export --webp`. Its own window and lock, apart from the thumbnails', so an export never waits behind thumbnails
// and a stuck export never blocks them.

// The CLI names a frame or data-doan-id that the file holds once; the app menu names the selection's anchor.
export type RenderTarget = { frame: string } | { element: string } | { anchor: AnchorRequest };
export type RenderFailure = "busy" | "canvas_not_found" | "target_not_found" | "target_empty" | "target_too_large" | "render_failed";
export type RenderResult = { ok: true; webp: Buffer; width: number; height: number } | { ok: false; code: RenderFailure };
export interface Renderer {
  // One render at a time: a request while one runs answers `busy`.
  render(url: string, width: number, target: RenderTarget): Promise<RenderResult>;
  busy(): boolean;
  // For good, at quit: a running job ends and later renders fail without opening a window.
  close(): void;
}

export const RENDER_WINDOW_TITLE = "Doan render";
// Fixed whatever the display's scale; forced through CDP before the canvas loads.
export const RENDER_SCALE = 2;
// An 8,191 CSS px square takes about 13 s.
export const RENDER_JOB_LIMIT_MS = 30_000;
export const RENDER_LOAD_LIMIT_MS = 8000;
export const RENDER_SETTLE_MS = 500;
// Each script main runs in the canvas. A render succeeds only when every one answered within it: a canvas that blocks
// its renderer answers nothing, and its pixels are not proof of a render.
export const RENDER_ANSWER_LIMIT_MS = 2000;
const FIRST_VIEWPORT_HEIGHT = 800;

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
export const READ_HEIGHT = `(async () => { try { return "" + +document.documentElement.scrollHeight; } catch { return null; } })()`;
// The out-of-process canvas frame paints on its own schedule, so each band also waits for its frames, not the host's
// alone.
export const WAIT_FRAMES = `(async () => { try { ${TWO_FRAMES} return "painted"; } catch { return null; } })()`;

// Finds the target ("none" when there is none), hides everything outside its subtree and answers its border box in the
// iframe's viewport px with its outline and computed box-shadow. A CLI id must name one element; an anchor resolves as a
// reload re-finds the selection (canvasScript.ts `resolve`).
export function prepareScript(target: RenderTarget): string {
  const want = "anchor" in target ? { anchor: target.anchor } : "frame" in target ? { frame: target.frame } : { element: target.element };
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
  const visible = getComputedStyle(target).visibility === "visible";
  for (const el of document.querySelectorAll("*")) if (!target.contains(el)) el.setAttribute("data-doan-render-outside", "");
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("[data-doan-render-outside],[data-doan-render-outside]::before,[data-doan-render-outside]::after{visibility:hidden !important}html,body{background:transparent !important}");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  if (visible) target.style.setProperty("visibility", "visible", "important");
  ${TWO_FRAMES}
  const r = target.getBoundingClientRect(), style = getComputedStyle(target);
  const outline = style.outlineStyle === "none" ? 0 : +parseFloat(style.outlineWidth) || 0;
  return +r.x + " " + +r.y + " " + +r.width + " " + +r.height + " " + outline + " " + (+parseFloat(style.outlineOffset) || 0) + "\\n" + style.boxShadow;
} catch { return null; } })()`;
}

// Host scripts: the stitched image lives in the host document, never in the canvas, which could change it.
const sizeScript = (height: number) => `(async () => { document.querySelector("iframe").style.height = "${height}px"; ${TWO_FRAMES} return true; })()`;
const imageScript = (width: number, height: number) => `globalThis.doanImage = new OffscreenCanvas(${width}, ${height}); true`;
// Moves the band's top to the host viewport's top: an out-of-process iframe paints only near the host viewport.
const shiftScript = (shift: number) => `document.querySelector("iframe").style.marginTop = "${-shift}px"; true`;
const HOST_WAIT = `(async () => { ${TWO_FRAMES} return true; })()`;
const drawScript = (png: string, y: number) => `(async () => {
  const bytes = Uint8Array.from(atob(${JSON.stringify(png)}), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  globalThis.doanImage.getContext("2d").drawImage(bitmap, 0, ${y});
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

// `RIFF`, the RIFF size covering the rest of the file, `WEBP`.
export function isWebp(bytes: Buffer): boolean {
  return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" && bytes.readUInt32LE(4) + 8 === bytes.length;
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

const failed = (code: RenderFailure = "render_failed"): RenderResult => ({ ok: false, code });

async function job(window: BrowserWindow, url: string, width: number, target: RenderTarget, live: () => boolean, answerLimitMs: number): Promise<RenderResult> {
  await window.loadURL(hostPage());
  if (!live()) return failed();
  const contents = window.webContents;
  contents.debugger.attach("1.3");
  const cdp = (method: string, params: object): Promise<unknown> => contents.debugger.sendCommand(method, params);
  const metrics = (viewportWidth: number, height: number) => cdp("Emulation.setDeviceMetricsOverride", { width: viewportWidth, height, deviceScaleFactor: RENDER_SCALE, mobile: false });
  await metrics(width, FIRST_VIEWPORT_HEIGHT);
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

  await contents.executeJavaScript(frameScript(url, width, FIRST_VIEWPORT_HEIGHT));
  const outer = outerFrame(contents, outerFrameId);
  if (!going() || outer === undefined) return failed();
  const height = parseDocumentHeight(await answer(outer, READ_HEIGHT, answerLimitMs));
  if (!going() || height === null) return failed();
  await contents.executeJavaScript(sizeScript(height));
  const reply = await answer(outer, prepareScript(target), answerLimitMs);
  if (!going()) return failed();
  if (reply === "none") return failed("target_not_found");
  const measured = parseMeasure(reply);
  if (measured === null) return failed();
  const area = renderRect(measured, RENDER_SCALE, WEBP_SIDE_LIMIT, { width, height });
  if (area.kind !== "area") return failed(area.kind);

  await contents.executeJavaScript(imageScript(area.width, area.height));
  const viewportWidth = Math.max(width, Math.ceil(area.clip.x + area.clip.width));
  for (const band of area.bands) {
    await contents.executeJavaScript(shiftScript(band.shift));
    await metrics(viewportWidth, band.viewportHeight);
    await contents.executeJavaScript(HOST_WAIT);
    if (await answer(outer, WAIT_FRAMES, answerLimitMs) === NO_ANSWER || !going()) return failed();
    const shot: unknown = await cdp("Page.captureScreenshot", { format: "png", clip: { x: area.clip.x, y: band.clipY, width: area.clip.width, height: band.height, scale: 1 }, fromSurface: true });
    const png: unknown = typeof shot === "object" && shot !== null ? Reflect.get(shot, "data") : undefined;
    if (!going() || typeof png !== "string") return failed();
    await contents.executeJavaScript(drawScript(png, band.drawY));
    if (!going()) return failed();
  }
  const encoded: unknown = await contents.executeJavaScript(ENCODE);
  if (!going() || typeof encoded !== "string") return failed();
  const webp = Buffer.from(encoded, "base64");
  return isWebp(webp) ? { ok: true, webp, width: area.width, height: area.height } : failed();
}

export function createWindowRenderer(jobLimitMs = RENDER_JOB_LIMIT_MS, answerLimitMs = RENDER_ANSWER_LIMIT_MS): Renderer {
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
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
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
