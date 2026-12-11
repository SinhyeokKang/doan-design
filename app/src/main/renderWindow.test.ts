import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { forwardedMessage } from "../renderer/prototype/host";
import { LATE_FRAME_MS, prototypeScript } from "./prototypeScript";
import type { FolderEntry } from "./view";

const mocks = await vi.hoisted(async () => {
  const { EventEmitter } = await import("node:events");
  interface Frame {
    frameTreeNodeId: number; processId: number; routingId: number; parent: Frame | null; frames: Frame[];
    executeJavaScript: ReturnType<typeof vi.fn<(script: string) => Promise<unknown>>>;
  }
  const frames = new Map<string, Frame>();
  let nextId = 1;
  // What the canvas answers a script main runs in its frame.
  let canvas: (script: string, frame: Frame) => Promise<unknown> = async () => null;
  function frame(parent: Frame | null): Frame {
    const id = nextId++;
    const result: Frame = {
      frameTreeNodeId: id, processId: 10, routingId: id, parent, frames: [],
      executeJavaScript: vi.fn((script: string) => canvas(script, result)),
    };
    parent?.frames.push(result);
    frames.set(`10:${id}`, result);
    return result;
  }
  const setCanvas = (answer: typeof canvas) => { canvas = answer; };
  const webFrameMain = { fromId: (process: number, routing: number) => frames.get(`${process}:${routing}`) };
  // A lossless WebP header; the bytes after it do not matter to main.
  const webp = (body = 8) => {
    const out = Buffer.alloc(16 + body);
    out.write("RIFF", 0, "ascii");
    out.writeUInt32LE(out.length - 8, 4);
    out.write("WEBPVP8L", 8, "ascii");
    return out;
  };
  class Window extends EventEmitter {
    static instances: Window[] = [];
    // What the host's frame script resolves to, run when the iframe is made; a function runs at call time.
    static frame: (window: Window) => Promise<unknown> = async () => true;
    // The host's encoded image, as base64.
    static encoded: (script: string) => Promise<unknown> = async () => webp().toString("base64");
    // The CDP answers; a capture is a PNG for the host to draw.
    static cdp: (method: string, params: unknown) => Promise<unknown> = async (method) => (method === "Page.captureScreenshot" ? { data: "cG5n" } : {});
    static attach: () => void = () => {};
    destroyed = false;
    outer: Frame | undefined;
    mainFrame = frame(null);
    calls: string[] = [];
    hostScripts: string[] = [];
    debugger = Object.assign(new EventEmitter(), {
      attach: vi.fn((_version: string) => { this.calls.push("attach"); Window.attach(); }),
      // A child session's command is recorded with its session.
      sendCommand: vi.fn((method: string, params: unknown, sessionId?: string) => { this.calls.push(sessionId === undefined ? method : `${method}@${sessionId}`); return Window.cdp(method, params); }),
    });
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: this.mainFrame,
      debugger: this.debugger,
      executeJavaScript: vi.fn((script: string): Promise<unknown> => {
        if (script.includes("createElement(\"iframe\")")) {
          this.calls.push("frame");
          this.mainFrame.frames.length = 0;
          this.outer = frame(this.mainFrame);
          this.webContents.emit("frame-created", {}, { frame: this.outer });
          return Window.frame(this);
        }
        if (script.includes("convertToBlob")) { this.calls.push("encode"); return Window.encoded(script); }
        this.hostScripts.push(script);
        if (script.includes("drawImage")) this.calls.push("draw");
        else if (script.includes("requestAnimationFrame")) this.calls.push("host-wait");
        return Promise.resolve(true);
      }),
    });
    loadURL = vi.fn(async (_url: string) => {});
    destroy = vi.fn(() => {
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit("closed");
    });
    isDestroyed = () => this.destroyed;
    constructor(readonly options: unknown) {
      super();
      Window.instances.push(this);
    }
  }
  return { Window, frame, setCanvas, webFrameMain, webp };
});
vi.mock("electron", () => ({ BrowserWindow: mocks.Window, webFrameMain: mocks.webFrameMain }));

const { createRenderLock, createRenderTarget, createWindowRenderer, pickCheck, READ_PROTOTYPE_BACKGROUND, frameScript, hostPage, isPng, isWebp, prepareScript, prototypeReport, READ_DOCUMENT, RENDER_ANSWER_LIMIT_MS, RENDER_JOB_LIMIT_MS, RENDER_WINDOW_TITLE, WAIT_FRAMES } = await import("./renderWindow");
const URL_A = "http://127.0.0.1:1/t/tok/k/.doan/canvases/a.html";
const FRAME = { frame: "home" } as const;
type Window = InstanceType<typeof mocks.Window>;

// The canvas: its height, the target's measurement, and two painted frames.
function canvas(measure: unknown = "10 20 100 50 0 0 1 0 0 1 100 50\nnone", document: unknown = "2000\nnormal") {
  mocks.setCanvas(async (script) => {
    if (script === READ_DOCUMENT) return document;
    if (script === WAIT_FRAMES) return "painted";
    return measure;
  });
}

beforeEach(() => {
  mocks.Window.instances.length = 0;
  mocks.Window.frame = async () => true;
  mocks.Window.encoded = async () => mocks.webp().toString("base64");
  mocks.Window.cdp = async (method) => (method === "Page.captureScreenshot" ? { data: "cG5n" } : {});
  mocks.Window.attach = () => {};
  canvas();
});
afterEach(() => vi.useRealTimers());

function only(): Window {
  const window = mocks.Window.instances.at(-1);
  if (!window) throw new Error("no window");
  return window;
}
const cdpCalls = (window: Window, method: string) => window.debugger.sendCommand.mock.calls.filter(([name]) => name === method).map(([, params]) => params);
const gone = () => mocks.Window.instances.every(window => window.destroyed);

describe("a render", () => {
  test("renders the target at 2× in a hidden, isolated window and closes it", async () => {
    const result = await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME);
    expect(result).toEqual({ ok: true, webp: mocks.webp(), width: 200, height: 100 });
    const window = only();
    expect(window.options).toEqual({ show: false, title: RENDER_WINDOW_TITLE, useContentSize: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: { deviceScaleFactor: 2 } } });
    expect(window.loadURL).toHaveBeenCalledWith(hostPage());
    expect(window.webContents.executeJavaScript).toHaveBeenCalledWith(frameScript(URL_A, 1440, 800));
    expect(gone()).toBe(true);
  });

  test("forces 2× and a transparent default background before the canvas loads", async () => {
    await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME);
    const window = only();
    expect(window.calls.slice(0, 4)).toEqual(["attach", "Emulation.setDeviceMetricsOverride", "Emulation.setDefaultBackgroundColorOverride", "frame"]);
    expect(cdpCalls(window, "Emulation.setDeviceMetricsOverride")[0]).toEqual({ width: 800, height: 800, deviceScaleFactor: 2, mobile: false });
    expect(cdpCalls(window, "Emulation.setDefaultBackgroundColorOverride")).toEqual([{ color: { r: 0, g: 0, b: 0, a: 0 } }]);
  });

  test("captures PNG at the measured rectangle, after painted frames in the host and the canvas, and encodes in the host", async () => {
    await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME);
    const window = only();
    expect(cdpCalls(window, "Page.captureScreenshot")).toEqual([{ format: "png", clip: { x: 0, y: 0, width: 100, height: 50, scale: 1 }, fromSurface: true }]);
    expect(cdpCalls(window, "Emulation.setDeviceMetricsOverride").at(-1)).toEqual({ width: 100, height: 50, deviceScaleFactor: 2, mobile: false });
    const capture = window.calls.indexOf("Page.captureScreenshot");
    expect(window.calls.slice(capture - 2, capture)).toEqual(["Emulation.setDeviceMetricsOverride", "host-wait"]);
    expect(window.calls.slice(capture + 1)).toEqual(["draw", "encode"]);
    expect(window.outer?.executeJavaScript.mock.calls.map(([script]) => script)).toEqual([READ_DOCUMENT, prepareScript(FRAME), WAIT_FRAMES]);
  });

  test("a target taller than a band is captured band by band, each after painted frames on both sides", async () => {
    canvas("0 100 390 2500 0 0 1 0 0 1 390 2500\nnone", "5000\nnormal");
    const result = await createWindowRenderer(createRenderLock()).render(URL_A, 390, { element: "long" });
    expect(result).toMatchObject({ ok: true, width: 780, height: 5000 });
    const window = only();
    expect(cdpCalls(window, "Page.captureScreenshot").map(params => (params as { clip: { y: number; height: number } }).clip)).toEqual([
      { x: 0, y: 0, width: 390, height: 1000, scale: 1 }, { x: 0, y: 0, width: 390, height: 1000, scale: 1 }, { x: 0, y: 0, width: 390, height: 500, scale: 1 },
    ]);
    expect(cdpCalls(window, "Emulation.setDeviceMetricsOverride").slice(1)).toEqual([1000, 1000, 500].map(height => ({ width: 390, height, deviceScaleFactor: 2, mobile: false })));
    expect(window.outer?.executeJavaScript.mock.calls.filter(([script]) => script === WAIT_FRAMES)).toHaveLength(3);
    expect(window.calls.filter(call => call === "draw")).toHaveLength(3);
  });

  test.each([["the left", "10 20 100 50 0 0 1 0 0 1 100 50\nnone", "-10px"], ["the right", "19890 20 100 50 0 0 1 0 0 1 100 50\nnone", "-19890px"]])("a small target at %s end of a very wide board asks CDP only for a viewport around it", async (_end, measure, shift) => {
    canvas(measure);
    expect(await createWindowRenderer(createRenderLock()).render(URL_A, 20_000, FRAME)).toMatchObject({ ok: true, width: 200, height: 100 });
    const window = only();
    expect(cdpCalls(window, "Emulation.setDeviceMetricsOverride").map(params => (params as { width: number }).width)).toEqual([800, 100]);
    // The iframe keeps the board's own width; the host moves it across instead.
    expect(window.webContents.executeJavaScript).toHaveBeenCalledWith(frameScript(URL_A, 20_000, 800));
    expect(window.hostScripts.some(script => script.includes(`marginLeft = "${shift}"`))).toBe(true);
  });

  test("the host iframe takes the canvas root's color-scheme before the target is measured, so no opaque backdrop is drawn", async () => {
    canvas(undefined, "2000\ndark");
    expect(await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME)).toMatchObject({ ok: true });
    const window = only();
    const scheme = window.hostScripts.findIndex(script => script.includes('colorScheme = "dark"'));
    expect(scheme).toBeGreaterThan(-1);
    const host = window.webContents.executeJavaScript.mock.invocationCallOrder[window.webContents.executeJavaScript.mock.calls.findIndex(([script]) => script.includes('colorScheme = "dark"'))]!;
    const prepare = window.outer!.executeJavaScript.mock.invocationCallOrder[window.outer!.executeJavaScript.mock.calls.findIndex(([script]) => script === prepareScript(FRAME))]!;
    expect(host).toBeLessThan(prepare);
  });

  test("a canvas root with no color-scheme leaves the host iframe's alone", async () => {
    await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME);
    expect(only().hostScripts.some(script => script.includes("colorScheme"))).toBe(false);
  });

  test("each job gets a new window, closed when it ends", async () => {
    const renderer = createWindowRenderer(createRenderLock());
    await renderer.render(URL_A, 1440, FRAME);
    await renderer.render(URL_A, 1440, { element: "submit" });
    expect(mocks.Window.instances).toHaveLength(2);
    expect(gone()).toBe(true);
  });

  test("no script runs in a nested frame", async () => {
    mocks.Window.frame = async (window) => { mocks.frame(window.outer!); return true; };
    await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME);
    expect(only().outer?.frames[0]?.executeJavaScript).not.toHaveBeenCalled();
  });

  test("the window keeps its own title", async () => {
    await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME);
    const event = { preventDefault: vi.fn() };
    only().emit("page-title-updated", event, "Other", true);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });
});

describe("every failure ends the job, answers and leaves no window", () => {
  test.each([
    ["no target in the freshly loaded canvas", "none", "target_not_found"],
    ["a zero-size target", "10 20 0 50 0 0 1 0 0 1 0 50\nnone", "target_empty"],
    ["a side over 8,191 CSS px", "0 0 100 9000 0 0 1 0 0 1 100 9000\nnone", "target_too_large"],
    ["a forged measurement", "10 20 100 50 0 0 1 0 0 1 100 50", "render_failed"],
    ["a measurement that is not a string", { then: () => {} }, "render_failed"],
  ])("%s", async (_name, measure, code) => {
    canvas(measure, "20000\nnormal");
    expect(await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME)).toEqual({ ok: false, code });
    expect(gone()).toBe(true);
    expect(cdpCalls(only(), "Page.captureScreenshot")).toEqual([]);
  });

  test.each([
    ["the canvas frame fails to load", (window: Window) => window.webContents.emit("did-fail-load", {}, -105, "ERR", URL_A, false, window.outer!.processId, window.outer!.routingId)],
    ["the canvas frame answers 404", (window: Window) => window.webContents.emit("did-frame-navigate", {}, URL_A, 404, "Not Found", false, window.outer!.processId, window.outer!.routingId)],
  ])("%s", async (_name, fail) => {
    mocks.Window.frame = async (window) => { fail(window); return true; };
    expect(await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "render_failed" });
    expect(gone()).toBe(true);
    expect(only().outer?.executeJavaScript).not.toHaveBeenCalled();
  });

  test("a load that never ends still renders when the canvas answers", async () => {
    mocks.Window.frame = async () => false;
    expect(await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME)).toMatchObject({ ok: true });
  });

  test.each([
    ["its height", READ_DOCUMENT],
    ["its measurement", "prepare"],
    ["its painted frames", WAIT_FRAMES],
  ])("a canvas that never answers %s fails at the answer limit", async (_name, silent) => {
    vi.useFakeTimers();
    mocks.setCanvas(async (script) => {
      if (script === silent || (silent === "prepare" && script !== READ_DOCUMENT && script !== WAIT_FRAMES)) return new Promise(() => {});
      return script === READ_DOCUMENT ? "2000\nnormal" : script === WAIT_FRAMES ? "painted" : "10 20 100 50 0 0 1 0 0 1 100 50\nnone";
    });
    const result = createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME);
    await vi.advanceTimersByTimeAsync(RENDER_ANSWER_LIMIT_MS);
    expect(await result).toEqual({ ok: false, code: "render_failed" });
    expect(gone()).toBe(true);
  });

  test.each([null, true, "Painted", "painted "])("a band whose frames answer %j instead of painted is not captured", async painted => {
    mocks.setCanvas(async (script) => (script === READ_DOCUMENT ? "2000\nnormal" : script === WAIT_FRAMES ? painted : "10 20 100 50 0 0 1 0 0 1 100 50\nnone"));
    expect(await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "render_failed" });
    expect(cdpCalls(only(), "Page.captureScreenshot")).toEqual([]);
    expect(gone()).toBe(true);
  });

  test("a job past its whole limit fails and its window closes", async () => {
    vi.useFakeTimers();
    mocks.Window.cdp = async (method) => (method === "Page.captureScreenshot" ? new Promise(() => {}) : {});
    const result = createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME);
    await vi.advanceTimersByTimeAsync(RENDER_JOB_LIMIT_MS - 1);
    expect(only().destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ ok: false, code: "render_failed" });
    expect(gone()).toBe(true);
  });

  test("a window closed during the job ends it at once, and nothing more is sent", async () => {
    mocks.Window.frame = (window) => { window.destroy(); return new Promise(() => {}); };
    expect(await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "render_failed" });
    expect(only().outer?.executeJavaScript).not.toHaveBeenCalled();
    expect(cdpCalls(only(), "Page.captureScreenshot")).toEqual([]);
  });

  test("a renderer process gone during the job ends it", async () => {
    mocks.Window.frame = (window) => { window.webContents.emit("render-process-gone", {}, { reason: "crashed" }); return new Promise(() => {}); };
    expect(await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "render_failed" });
    expect(gone()).toBe(true);
  });

  test("a debugger that cannot attach or a failed CDP command fails the job", async () => {
    const renderer = createWindowRenderer(createRenderLock());
    mocks.Window.cdp = async () => { throw new Error("detached"); };
    expect(await renderer.render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "render_failed" });
    mocks.Window.cdp = async (method) => (method === "Page.captureScreenshot" ? { data: "cG5n" } : {});
    mocks.Window.attach = () => { throw new Error("taken"); };
    expect(await renderer.render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "render_failed" });
    expect(gone()).toBe(true);
  });

  test("bytes that are not a WebP are a failure", async () => {
    mocks.Window.encoded = async () => Buffer.from("not a webp at all").toString("base64");
    expect(await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "render_failed" });
    mocks.Window.encoded = async () => 42;
    expect(await createWindowRenderer(createRenderLock()).render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "render_failed" });
    expect(gone()).toBe(true);
  });

  test("a second request during a render is busy, and the first still finishes", async () => {
    let release = () => {};
    mocks.Window.frame = () => new Promise(resolve => { release = () => resolve(true); });
    const renderer = createWindowRenderer(createRenderLock());
    const first = renderer.render(URL_A, 1440, FRAME);
    await vi.waitFor(() => expect(only().outer).toBeDefined());
    expect(renderer.busy()).toBe(true);
    expect(await renderer.render(URL_A, 1440, { element: "submit" })).toEqual({ ok: false, code: "busy" });
    expect(mocks.Window.instances).toHaveLength(1);
    release();
    expect(await first).toMatchObject({ ok: true });
    expect(renderer.busy()).toBe(false);
    mocks.Window.frame = async () => true;
    expect(await renderer.render(URL_A, 1440, FRAME)).toMatchObject({ ok: true });
    expect(gone()).toBe(true);
  });

  test("close ends a running job, and later renders fail without opening a window", async () => {
    mocks.Window.frame = () => new Promise(() => {});
    const renderer = createWindowRenderer(createRenderLock());
    const running = renderer.render(URL_A, 1440, FRAME);
    await vi.waitFor(() => expect(mocks.Window.instances).toHaveLength(1));
    renderer.close();
    expect(await running).toEqual({ ok: false, code: "render_failed" });
    expect(await renderer.render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "render_failed" });
    expect(mocks.Window.instances).toHaveLength(1);
    expect(gone()).toBe(true);
  });
});

describe("createRenderTarget", () => {
  const ROOT = "/repo";
  const entries = (row: object): FolderEntry[] => [{ kind: "list", path: ROOT, canvases: [{ path: ".doan/canvases/a.html", url: URL_A, ...row }] } as unknown as FolderEntry];

  test("renders a listed canvas from its own URL and width", async () => {
    const render = vi.fn(async () => ({ ok: true as const, webp: mocks.webp(), width: 2, height: 2 }));
    const target = createRenderTarget(() => entries({ width: 1440 }), { render, busy: () => false, close: () => {} });
    expect(await target(ROOT, ".doan/canvases/a.html", { anchor: { doanId: "x" } })).toMatchObject({ ok: true });
    expect(render).toHaveBeenCalledWith(URL_A, 1440, { anchor: { doanId: "x" } });
  });

  test("a canvas main does not list is canvas_not_found, one without a width render_failed, both without a render", async () => {
    const render = vi.fn();
    expect(await createRenderTarget(() => entries({ width: 1440 }), { render, busy: () => false, close: () => {} })("/other", ".doan/canvases/a.html", FRAME)).toEqual({ ok: false, code: "canvas_not_found" });
    expect(await createRenderTarget(() => entries({ width: 1440 }), { render, busy: () => false, close: () => {} })(ROOT, ".doan/canvases/b.html", FRAME)).toEqual({ ok: false, code: "canvas_not_found" });
    expect(await createRenderTarget(() => entries({}), { render, busy: () => false, close: () => {} })(ROOT, ".doan/canvases/a.html", FRAME)).toEqual({ ok: false, code: "render_failed" });
    expect(render).not.toHaveBeenCalled();
  });
});

test("isWebp checks the RIFF…WEBP signature and the RIFF size", () => {
  expect(isWebp(mocks.webp())).toBe(true);
  expect(isWebp(Buffer.from("RIFF\u0000\u0000\u0000\u0000WEBP"))).toBe(false);
  const wrongSize = mocks.webp();
  wrongSize.writeUInt32LE(3, 4);
  expect(isWebp(wrongSize)).toBe(false);
  expect(isWebp(Buffer.from("RIFF....WAVEfmt "))).toBe(false);
  expect(isWebp(Buffer.alloc(0))).toBe(false);
  // Bytes whose low seven bits spell the tags, which an ASCII decode would accept.
  for (const index of [0, 3, 8, 11]) {
    const flipped = mocks.webp();
    flipped[index] = flipped[index]! | 0x80;
    expect(isWebp(flipped), String(index)).toBe(false);
  }
});

test("the host is a data: page whose CSP allows only local frames and inline style, with a transparent background", () => {
  const url = hostPage();
  const html = decodeURIComponent(url.slice("data:text/html;charset=utf-8,".length));
  expect(url.startsWith("data:text/html;charset=utf-8,")).toBe(true);
  expect(html).toContain(`content="default-src 'none'; frame-src http://127.0.0.1:*; style-src 'unsafe-inline'"`);
  expect(html).toContain("background:transparent");
  expect(html).not.toContain("<script");
});

test("the runtime probes count neither the render window nor the capture window as an app window", async () => {
  const runtime = await import("../../runtime/windows");
  expect(runtime.RENDER_WINDOW_TITLE).toBe(RENDER_WINDOW_TITLE);
  const titles = ["Doan", runtime.CAPTURE_WINDOW_TITLE, RENDER_WINDOW_TITLE, "Prototype"];
  const app = { evaluate: (callback: (electron: unknown, arg: unknown) => unknown, arg: unknown) =>
    Promise.resolve(callback({ BrowserWindow: { getAllWindows: () => titles.map(title => ({ getTitle: () => title })) } }, arg)) };
  expect(await runtime.appWindowCount(app as unknown as Parameters<typeof runtime.appWindowCount>[0])).toBe(2);
});

// The signature and an IHDR chunk (length, type, width and height big-endian, five more bytes, CRC); main reads no more.
function png(width: number, height: number): Buffer {
  const out = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(out, 0);
  out.writeUInt32BE(13, 8);
  out.write("IHDR", 12, "ascii");
  out.writeUInt32BE(width, 16);
  out.writeUInt32BE(height, 20);
  out[24] = 8;
  out[25] = 6;
  return out;
}

describe("isPng", () => {
  test("a PNG whose IHDR holds the expected size", () => {
    expect(isPng(png(300, 2), 300, 2)).toBe(true);
    expect(isPng(Buffer.concat([png(1, 1), Buffer.alloc(100)]), 1, 1)).toBe(true);
  });

  test("a size other than the expected tile's is not the tile", () => {
    expect(isPng(png(300, 2), 2, 300)).toBe(false);
    expect(isPng(png(300, 2), 301, 2)).toBe(false);
    expect(isPng(png(300, 2), 300, 3)).toBe(false);
  });

  test("a changed signature byte, chunk type or IHDR length is not a PNG", () => {
    for (const index of [0, 1, 4, 7]) {
      const bytes = png(10, 10);
      bytes[index] = bytes[index]! ^ 0x01;
      expect(isPng(bytes, 10, 10), String(index)).toBe(false);
    }
    const type = png(10, 10);
    type.write("IHDX", 12, "ascii");
    expect(isPng(type, 10, 10)).toBe(false);
    const length = png(10, 10);
    length.writeUInt32BE(14, 8);
    expect(isPng(length, 10, 10)).toBe(false);
  });

  test("bytes cut anywhere before the IHDR's end are not a PNG", () => {
    const whole = png(10, 10);
    for (let end = 0; end < whole.length; end++) expect(isPng(whole.subarray(0, end), 10, 10), String(end)).toBe(false);
  });
});

describe("prototypeReport", () => {
  const ready = { gen: 3, state: "ready", size: "390x844", frames: [{ id: "home", size: "390x844", index: 0 }], parents: [null], gotos: [] };
  const lost = (state: string) => ({ gen: 3, state, frames: [], parents: [], gotos: [] });

  test("the current gen's run report: ready, missing or duplicate", () => {
    expect(prototypeReport(ready, 3)).toBe("ready");
    expect(prototypeReport(lost("missing"), 3)).toBe("missing");
    expect(prototypeReport(lost("duplicate"), 3)).toBe("duplicate");
  });

  // The file's mark was already judged; the caller's W×H is drawn.
  test("an unmarked or invalid frame in the live document is drawn as ready", () => {
    expect(prototypeReport(lost("unmarked"), 3)).toBe("ready");
    expect(prototypeReport(lost("invalid"), 3)).toBe("ready");
  });

  test("another gen's report, a timeout and every message that is not a run report are ignored", () => {
    for (const message of [
      { ...ready, gen: 2 }, { ...ready, gen: 4 }, lost("timeout"), { gen: 3, state: "timeout" },
      { gen: 3, frames: [], parents: [], gotos: [] }, { gen: 3, goto: "home" }, { gen: 3, key: "z" },
      { ...ready, extra: 1 }, { ...ready, size: "390x0" }, { ...ready, gen: "3" }, lost("gone"),
      null, "ready", [ready], 3,
    ]) expect(prototypeReport(message, 3), JSON.stringify(message)).toBeNull();
  });

  // Same rule as the prototype window's host, so a canvas cannot pass one and fail the other.
  test("takes exactly the run reports the prototype window's host forwards for that gen", () => {
    const own = {};
    const messages: unknown[] = [
      ready, { ...ready, gen: 2 }, { ...ready, parents: [null, null], frames: [{ id: "a", size: "1x1", index: 1 }, { id: "b", size: "1x1", index: 0 }] },
      { ...ready, gotos: [{ value: "a", frames: ["a"] }] }, { ...ready, gotos: [{ value: "a", frames: [1] }] },
      ...["missing", "duplicate", "unmarked", "invalid", "timeout", "lost"].map(lost), { gen: 3, state: "timeout" },
      { gen: 3, frames: [], parents: [], gotos: [] }, { gen: 3, goto: "home" }, { gen: 3, key: "z" }, { gen: 0, state: "ready", size: "1x1", frames: [], parents: [], gotos: [] },
      { ...ready, extra: 1 }, { gen: 3, state: "missing", frames: [] }, null, [], "ready",
    ];
    for (const message of messages) {
      const forwarded = forwardedMessage({ source: own, origin: "null", data: message }, { gen: 3, window: own });
      const state = forwarded?.kind === "result" ? forwarded.message.state : null;
      const expected = state === null || state === "timeout" ? null : state === "missing" || state === "duplicate" ? state : "ready";
      expect(prototypeReport(message, 3), JSON.stringify(message)).toBe(expected);
    }
  });
});

describe("a prototype check", () => {
  const PROTOTYPE = { prototype: { frame: "p", width: 390, height: 844 } } as const;
  const attached = (window: Window, sessionId: string, type = "iframe") =>
    window.debugger.emit("message", {}, "Target.attachedToTarget", { sessionId, targetInfo: { type } }, undefined);
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));

  test("auto-attach waits each new target before the canvas frame is made", async () => {
    mocks.Window.frame = async () => null;
    await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, PROTOTYPE);
    const calls = only().calls;
    expect(calls).toContain("Target.setAutoAttach");
    expect(calls.indexOf("Target.setAutoAttach")).toBeLessThan(calls.indexOf("frame"));
    expect(cdpCalls(only(), "Target.setAutoAttach")).toEqual([{ autoAttach: true, waitForDebuggerOnStart: true, flatten: true }]);
  });

  test("an iframe target gets Page.enable, then the run's script, then is resumed; any other target is only resumed", async () => {
    let window: Window | undefined;
    mocks.Window.frame = async (current) => {
      window = current;
      attached(current, "s1");
      attached(current, "s2", "worker");
      await settle();
      return null;
    };
    await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, PROTOTYPE);
    const calls = window!.calls.filter(call => call.includes("@"));
    expect(calls.filter(call => call.endsWith("@s1"))).toEqual(["Page.enable@s1", "Page.addScriptToEvaluateOnNewDocument@s1", "Runtime.runIfWaitingForDebugger@s1"]);
    expect(calls.filter(call => call.endsWith("@s2"))).toEqual(["Runtime.runIfWaitingForDebugger@s2"]);
    const [source] = cdpCalls(window!, "Page.addScriptToEvaluateOnNewDocument") as { source: string }[];
    expect(source!.source).toContain(prototypeScript.toString());
    expect(source!.source).toContain(`(${JSON.stringify("p")}, 1, ${JSON.stringify(URL_A)})`);
  });

  test("a target whose setup fails is still resumed", async () => {
    let window: Window | undefined;
    mocks.Window.cdp = async (method) => { if (method === "Page.enable") throw new Error("gone"); return {}; };
    mocks.Window.frame = async (current) => { window = current; attached(current, "s1"); await settle(); return null; };
    await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, PROTOTYPE);
    expect(window!.calls.filter(call => call.endsWith("@s1"))).toEqual(["Page.enable@s1", "Runtime.runIfWaitingForDebugger@s1"]);
  });

  test("with no run report the check fails and its window closes", async () => {
    mocks.Window.frame = async () => null;
    expect(await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, PROTOTYPE)).toEqual({ ok: false, code: "render_failed" });
    expect(gone()).toBe(true);
  });

  test("a viewport past the side limit or no mark's size is refused without a window", async () => {
    const renderer = createWindowRenderer(createRenderLock());
    expect(await renderer.renderCheck(URL_A, 1440, { prototype: { frame: "p", width: 8192, height: 844 } })).toEqual({ ok: false, code: "target_too_large" });
    expect(await renderer.renderCheck(URL_A, 1440, { prototype: { frame: "p", width: 0, height: 844 } })).toEqual({ ok: false, code: "render_failed" });
    expect(mocks.Window.instances).toHaveLength(0);
  });

  test("the render waits as long for a late frame as the prototype script does", () => {
    const literal = /const LATE_FRAME_MS = ([0-9.e]+);/.exec(prototypeScript.toString());
    expect(Number(literal?.[1])).toBe(LATE_FRAME_MS);
  });

  test("the prototype background read is a canvas script", () => {
    expect(READ_PROTOTYPE_BACKGROUND).toContain("data-doan-proto-clear");
  });
});

// A tile is encoded as a PNG whose IHDR holds the size its script asks for.
function pngTiles() {
  mocks.Window.encoded = async (script) => {
    const size = /new OffscreenCanvas\((\d+), (\d+)\)/.exec(script);
    if (!script.includes("image/png") || size === null) return mocks.webp().toString("base64");
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
    png.writeUInt32BE(13, 8);
    png.write("IHDR", 12, "latin1");
    png.writeUInt32BE(Number(size[1]), 16);
    png.writeUInt32BE(Number(size[2]), 20);
    return png.toString("base64");
  };
}
const scaleOf = (window: Window) => (window.options as { webPreferences: { offscreen: { deviceScaleFactor: number } } }).webPreferences.offscreen.deviceScaleFactor;
const isPrepare = (script: string) => script.includes("data-doan-render-outside");
// The canvas answers each prepare with the next measurement, the last one again after that.
function measures(...answers: string[]) {
  let prepared = 0;
  mocks.setCanvas(async (script) => {
    if (script === READ_DOCUMENT) return "2000\nnormal";
    if (script === WAIT_FRAMES) return "painted";
    if (isPrepare(script)) return answers[Math.min(prepared++, answers.length - 1)];
    return "white";
  });
}
const SMALL = "10 20 100 50 0 0 1 0 0 1 100 50\nnone";

describe("pickCheck", () => {
  const tile = (width: number, height: number) => ({ png: Buffer.alloc(1), x: 0, y: 0, width, height });
  const oneX = { ok: true as const, tiles: [tile(100, 50)], width: 100, height: 50, scale: 1 as const };
  const twoX = { ok: true as const, tiles: [tile(200, 100)], width: 200, height: 100, scale: 2 as const };
  test("a 2× result that succeeded is the answer", () => {
    expect(pickCheck(oneX, twoX)).toBe(twoX);
  });
  test("a 2× attempt that failed, timed out or outgrew one tile gives the 1× result", () => {
    for (const code of ["render_failed", "target_too_large", "target_not_found", "target_empty", "busy"] as const)
      expect(pickCheck(oneX, { ok: false, code })).toBe(oneX);
  });
});

describe("a check of a frame or element up to 2×", () => {
  beforeEach(() => pngTiles());

  test("a target whose 2× image fits one tile is drawn again at 2×, in a second window opened after the first closed", async () => {
    measures(SMALL);
    let firstGone: boolean | undefined;
    mocks.Window.frame = async (window) => { if (window !== mocks.Window.instances[0]) firstGone = mocks.Window.instances[0]!.destroyed; return true; };
    const result = await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, FRAME, 2);
    expect(result).toMatchObject({ ok: true, width: 200, height: 100, scale: 2 });
    expect(result.ok && result.tiles.map(({ x, y, width, height }) => ({ x, y, width, height }))).toEqual([{ x: 0, y: 0, width: 200, height: 100 }]);
    expect(mocks.Window.instances.map(scaleOf)).toEqual([1, 2]);
    expect(firstGone).toBe(true);
    expect(cdpCalls(mocks.Window.instances[1]!, "Emulation.setDeviceMetricsOverride")[0]).toMatchObject({ deviceScaleFactor: 2 });
    expect(gone()).toBe(true);
  });

  test("both windows run under one hold of the lock, and another request meanwhile is busy", async () => {
    measures(SMALL);
    const lock = createRenderLock();
    const hold = vi.spyOn(lock, "hold");
    let release = () => {};
    mocks.Window.frame = (window) => window === mocks.Window.instances[1] ? new Promise(resolve => { release = () => resolve(true); }) : Promise.resolve(true);
    const renderer = createWindowRenderer(lock);
    const running = renderer.renderCheck(URL_A, 1440, FRAME, 2);
    await vi.waitFor(() => expect(mocks.Window.instances[1]?.outer).toBeDefined());
    expect(hold).toHaveBeenCalledOnce();
    expect(renderer.busy()).toBe(true);
    expect(await renderer.renderCheck(URL_A, 1440, { element: "submit" }, 2)).toEqual({ ok: false, code: "busy" });
    expect(await renderer.render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "busy" });
    release();
    expect(await running).toMatchObject({ ok: true, scale: 2 });
    expect(mocks.Window.instances).toHaveLength(2);
    expect(renderer.busy()).toBe(false);
  });

  test("a target whose 2× image would pass one tile is drawn once at 1×", async () => {
    measures("0 0 966.4 50 0 0 1 0 0 1 966.4 50\nnone");
    expect(await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, FRAME, 2)).toMatchObject({ ok: true, width: 967, height: 50, scale: 1 });
    expect(mocks.Window.instances.map(scaleOf)).toEqual([1]);
  });

  test("up to 1× (a v11 request) a small target is drawn once at 1×", async () => {
    measures(SMALL);
    expect(await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, FRAME)).toMatchObject({ ok: true, width: 100, height: 50, scale: 1 });
    expect(await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, FRAME, 1)).toMatchObject({ ok: true, width: 100, height: 50, scale: 1 });
    expect(mocks.Window.instances.map(scaleOf)).toEqual([1, 1]);
  });

  test("a 2× window whose canvas fails to load gives the 1× result", async () => {
    measures(SMALL);
    mocks.Window.frame = async (window) => {
      if (window === mocks.Window.instances[1]) window.webContents.emit("did-fail-load", {}, -105, "ERR", URL_A, false, window.outer!.processId, window.outer!.routingId);
      return true;
    };
    expect(await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, FRAME, 2)).toMatchObject({ ok: true, width: 100, height: 50, scale: 1 });
    expect(mocks.Window.instances).toHaveLength(2);
    expect(gone()).toBe(true);
  });

  test("a target measured past one tile in the 2× window gives the 1× result without capturing", async () => {
    measures(SMALL, "10 20 1000 50 0 0 1 0 0 1 1000 50\nnone");
    expect(await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, FRAME, 2)).toMatchObject({ ok: true, width: 100, height: 50, scale: 1 });
    expect(cdpCalls(mocks.Window.instances[1]!, "Page.captureScreenshot")).toEqual([]);
    expect(gone()).toBe(true);
  });

  test("a failed 1× render opens no 2× window", async () => {
    measures("none");
    expect(await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, FRAME, 2)).toEqual({ ok: false, code: "target_not_found" });
    expect(mocks.Window.instances).toHaveLength(1);
  });

  test("the 2× window ends at the job's one deadline and gives the 1× result", async () => {
    vi.useFakeTimers();
    measures(SMALL);
    // The 1× canvas loads in 20 s, so the 2× window has only what is left of the 30 s.
    mocks.Window.frame = (window) => window === mocks.Window.instances[0] ? new Promise(resolve => setTimeout(() => resolve(true), 20_000)) : new Promise(() => {});
    const running = createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, FRAME, 2);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.Window.instances[1]?.outer).toBeDefined();
    await vi.advanceTimersByTimeAsync(RENDER_JOB_LIMIT_MS - 20_000 - 1);
    expect(mocks.Window.instances[1]!.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await running).toMatchObject({ ok: true, width: 100, height: 50, scale: 1 });
    expect(gone()).toBe(true);
  });

  test("close destroys the open 2× window and no other window opens", async () => {
    measures(SMALL);
    mocks.Window.frame = (window) => window === mocks.Window.instances[1] ? new Promise(() => {}) : Promise.resolve(true);
    const renderer = createWindowRenderer(createRenderLock());
    const running = renderer.renderCheck(URL_A, 1440, FRAME, 2);
    await vi.waitFor(() => expect(mocks.Window.instances[1]?.outer).toBeDefined());
    renderer.close();
    expect(mocks.Window.instances[1]!.destroyed).toBe(true);
    await running;
    expect(mocks.Window.instances).toHaveLength(2);
    expect(await renderer.renderCheck(URL_A, 1440, FRAME, 2)).toEqual({ ok: false, code: "render_failed" });
    expect(mocks.Window.instances).toHaveLength(2);
  });

  test("a prototype up to 2× is still drawn once at 1×", async () => {
    mocks.Window.frame = async () => null;
    await createWindowRenderer(createRenderLock()).renderCheck(URL_A, 1440, { prototype: { frame: "p", width: 390, height: 844 } }, 2);
    expect(mocks.Window.instances.map(scaleOf)).toEqual([1]);
  });
});

describe("the render lock", () => {
  test("one job at a time across holders: another holder's job is busy and opens no window", async () => {
    const lock = createRenderLock();
    let release = (_value: { ok: true }) => {};
    const held = lock.hold(() => new Promise<{ ok: true }>(resolve => { release = resolve; }));
    expect(lock.busy()).toBe(true);
    expect(await createWindowRenderer(lock).render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "busy" });
    expect(await createWindowRenderer(lock).renderCheck(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "busy" });
    expect(await lock.hold(async () => ({ ok: true as const }))).toEqual({ ok: false, code: "busy" });
    expect(mocks.Window.instances).toHaveLength(0);
    release({ ok: true });
    expect(await held).toEqual({ ok: true });
    expect(lock.busy()).toBe(false);
    expect(await createWindowRenderer(lock).render(URL_A, 1440, FRAME)).toMatchObject({ ok: true });
  });

  test("a job that throws frees the lock and fails", async () => {
    const lock = createRenderLock();
    expect(await lock.hold(async () => { throw new Error("x"); })).toEqual({ ok: false, code: "render_failed" });
    expect(lock.busy()).toBe(false);
  });

  test("closed, every holder fails for good without a window; a renderer's close closes its lock", async () => {
    const lock = createRenderLock();
    lock.close();
    expect(await lock.hold(async () => ({ ok: true as const }))).toEqual({ ok: false, code: "render_failed" });
    expect(await createWindowRenderer(lock).render(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "render_failed" });
    const shared = createRenderLock();
    createWindowRenderer(shared).close();
    expect(await createWindowRenderer(shared).renderCheck(URL_A, 1440, FRAME)).toEqual({ ok: false, code: "render_failed" });
    expect(mocks.Window.instances).toHaveLength(0);
  });
});
