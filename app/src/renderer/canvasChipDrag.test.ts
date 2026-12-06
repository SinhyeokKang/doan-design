import { afterEach, describe, expect, it, vi } from "vitest";
import type { Anchor } from "../main/conversation/types";
import type { CanvasRow, FolderEntry } from "../main/view";
import { canvasChipTarget, type CanvasChipComposer } from "./canvasChip";
import {
  beginCanvasDrag, beginPointerChipDrag, CANVAS_DRAG_TYPE, cancelPointerChipDrag, canvasDragging, canvasDragOf, canvasDropDecision, chipComposer,
  dropPointerChipDrag, endCanvasDrag, movePointerChipDrag, onCanvasChips, pointerChipDragging, pointerDropTargetContains, registerChipComposer,
  type CanvasRowDrag, type ChipComposer,
} from "./canvasChipDrag";

// A DataTransfer as Chromium shows it during dragover: the types only, getData empty.
function transfer(types: string[] = []) {
  const data = new Map<string, string>(types.map(type => [type, ""]));
  return {
    get types() { return [...data.keys()]; },
    setData: vi.fn((type: string, value: string) => { data.set(type, value); }),
    getData: (type: string) => data.get(type) ?? "",
    setDragImage: vi.fn(),
    effectAllowed: "uninitialized" as DataTransfer["effectAllowed"],
    dropEffect: "none" as DataTransfer["dropEffect"],
    values: data,
  };
}
const asTransfer = (value: ReturnType<typeof transfer>) => value as unknown as DataTransfer;

const WEB = "/code/doan-web", SHOP = "/code/checkout-app";
const checkout: CanvasRow = { path: ".doan/canvases/checkout-flow.html", url: "u", id: "checkout" };
const entries: FolderEntry[] = [
  { path: WEB, kind: "list", servedRev: 0, canvases: [checkout] },
  { path: SHOP, kind: "list", servedRev: 0, canvases: [] },
];
const drag = (root = WEB): CanvasRowDrag => ({ root, path: checkout.path, id: "checkout", judge: composer => canvasChipTarget({ root, canvas: checkout, entries }, "canvas", composer) });
const composer = (root: string, reason: string | null = null, canvas: string | null = null): ChipComposer => ({ root, canvas, canTake: () => reason, canTakeMany: () => reason, insert: vi.fn(() => "inserted" as const), dropPointerChips: vi.fn(() => "inserted" as const), focus: vi.fn() });

afterEach(() => { endCanvasDrag(); cancelPointerChipDrag(); });

describe("the sidebar drag", () => {
  it("puts only Doan's marker on the transfer, copy only: no root, path or plain text", () => {
    const data = transfer();
    beginCanvasDrag(drag(), asTransfer(data));
    expect(data.types).toEqual([CANVAS_DRAG_TYPE]);
    expect(data.getData(CANVAS_DRAG_TYPE)).toBe("");
    expect(data.effectAllowed).toBe("copy");
    expect(JSON.stringify([...data.values])).not.toContain(WEB);
    expect(JSON.stringify([...data.values])).not.toContain("checkout");
  });

  it("keeps the drag in memory until it ends, and reads it back from the marker", () => {
    const started = drag();
    beginCanvasDrag(started, asTransfer(transfer()));
    expect(canvasDragging()).toBe(true);
    expect(canvasDragOf(asTransfer(transfer([CANVAS_DRAG_TYPE])))).toBe(started);
    endCanvasDrag();
    expect(canvasDragging()).toBe(false);
  });

  it("calls a marker without a drag in memory foreign, and any other drag none of its business", () => {
    expect(canvasDragOf(asTransfer(transfer([CANVAS_DRAG_TYPE])))).toBe("foreign");
    beginCanvasDrag(drag(), asTransfer(transfer()));
    expect(canvasDragOf(asTransfer(transfer(["Files"])))).toBeNull();
    expect(canvasDragOf(asTransfer(transfer(["text/plain"])))).toBeNull();
    expect(canvasDragOf(null)).toBeNull();
  });

  // A source row drawn again mid-drag may never get its dragend; a stale drag would leave the board shielded.
  it("ends on the window's dragend or drop, and at the next press or move when neither came", () => {
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    try {
      for (const type of ["dragend", "drop", "pointerdown", "pointermove", "mousemove"]) {
        beginCanvasDrag(drag(), asTransfer(transfer()));
        target.dispatchEvent(new Event(type));
        expect(canvasDragging(), type).toBe(false);
      }
    } finally { vi.unstubAllGlobals(); }
  });

  // Chromium sends no pointer or mouse moves while a drag runs, so the first one comes after it.
  it("ends on the first move after a drag whose source row was removed and whose drop missed every target", () => {
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    try {
      beginCanvasDrag(drag(), asTransfer(transfer()));
      expect(canvasDragging()).toBe(true);
      target.dispatchEvent(new Event("pointermove"));
      expect(canvasDragging()).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });

  it("tells listeners when a drag starts and ends", () => {
    const listener = vi.fn();
    const stop = onCanvasChips(listener);
    beginCanvasDrag(drag(), asTransfer(transfer()));
    endCanvasDrag();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    beginCanvasDrag(drag(), asTransfer(transfer()));
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe("the drop decision", () => {
  const anchor: Anchor = { canvas: { path: checkout.path, id: "checkout" } };

  it("gives the chip for a drag the composer takes", () => {
    beginCanvasDrag(drag(), asTransfer(transfer()));
    expect(canvasDropDecision(asTransfer(transfer([CANVAS_DRAG_TYPE])), composer(WEB))).toEqual({ anchor });
  });

  it("gives the menu's reason for a drag the composer refuses: another root, or the composer's own", () => {
    beginCanvasDrag(drag(), asTransfer(transfer()));
    expect(canvasDropDecision(asTransfer(transfer([CANVAS_DRAG_TYPE])), composer(SHOP))).toEqual({ refused: "Only canvases in checkout-app can go in this message." });
    expect(canvasDropDecision(asTransfer(transfer([CANVAS_DRAG_TYPE])), composer(WEB, "Finish typing first."))).toEqual({ refused: "Finish typing first." });
  });

  it("refuses a marker with no drag in memory, without a reason to show", () => {
    expect(canvasDropDecision(asTransfer(transfer([CANVAS_DRAG_TYPE])), composer(WEB))).toEqual({ refused: null });
  });

  it("leaves files and other drags alone", () => {
    beginCanvasDrag(drag(), asTransfer(transfer()));
    expect(canvasDropDecision(asTransfer(transfer(["Files"])), composer(WEB))).toBeNull();
  });
});

describe("composer registration", () => {
  it("keeps the latest composer of each place, and the earlier one again when the latest leaves", () => {
    const first = composer(WEB), second = composer(SHOP), overview = composer(WEB);
    const stopFirst = registerChipComposer("canvas", first);
    const stopSecond = registerChipComposer("canvas", second);
    const stopOverview = registerChipComposer("overview", overview);
    expect(chipComposer("canvas")).toBe(second);
    expect(chipComposer("overview")).toBe(overview);
    expect(chipComposer("home")).toBeNull();
    stopSecond();
    expect(chipComposer("canvas")).toBe(first);
    stopFirst(); stopOverview();
    expect(chipComposer("canvas")).toBeNull();
  });

  it("tells listeners when a composer comes or goes", () => {
    const listener = vi.fn();
    const stop = onCanvasChips(listener);
    const leave = registerChipComposer("home", composer(WEB));
    leave();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });

  it("judges a drag against the composer it is asked for", () => {
    const into: CanvasChipComposer = { root: SHOP, canTake: () => null };
    expect(drag().judge(into)).toBe("Only canvases in checkout-app can go in this message.");
  });
});

// A board frame label dragged toward the composer: the frame chip goes only into its own canvas's conversation panel.
describe("a frame label drag", () => {
  const FRAME: Anchor = { frame: { id: "plans", title: "Plans" } };
  const frameDrag = (path = checkout.path) => ({ root: WEB, path, frame: FRAME });
  const over = () => asTransfer(transfer([CANVAS_DRAG_TYPE]));

  it("puts only Doan's marker on the transfer: no root, path, id or title", () => {
    const data = transfer();
    beginCanvasDrag(frameDrag(), asTransfer(data));
    expect(data.types).toEqual([CANVAS_DRAG_TYPE]);
    expect(data.effectAllowed).toBe("copy");
    for (const secret of [WEB, checkout.path, "plans", "Plans"]) expect(JSON.stringify([...data.values])).not.toContain(secret);
  });

  it("gives the frame chip to its canvas's conversation panel composer", () => {
    beginCanvasDrag(frameDrag(), asTransfer(transfer()));
    expect(canvasDropDecision(over(), composer(WEB, null, checkout.path), "canvas")).toEqual({ anchor: FRAME });
  });

  it("refuses without a line another canvas's composer, another root's, the Overview's, Home's and no composer", () => {
    beginCanvasDrag(frameDrag(), asTransfer(transfer()));
    expect(canvasDropDecision(over(), composer(WEB, null, ".doan/canvases/other.html"), "canvas")).toEqual({ refused: null });
    expect(canvasDropDecision(over(), composer(SHOP, null, checkout.path), "canvas")).toEqual({ refused: null });
    expect(canvasDropDecision(over(), composer(WEB, null, null), "overview")).toEqual({ refused: null });
    expect(canvasDropDecision(over(), composer(WEB, null, null), "home")).toEqual({ refused: null });
    expect(canvasDropDecision(over(), null, "canvas")).toEqual({ refused: null });
  });

  it("gives the composer's own reason in its canvas: an IME, read-only, a pick, a send, the place limit", () => {
    beginCanvasDrag(frameDrag(), asTransfer(transfer()));
    expect(canvasDropDecision(over(), composer(WEB, "Finish typing first.", checkout.path), "canvas")).toEqual({ refused: "Finish typing first." });
  });

  it("leaves the sidebar row drag judged as before", () => {
    beginCanvasDrag(drag(), asTransfer(transfer()));
    expect(canvasDropDecision(over(), composer(WEB), "canvas")).toEqual({ anchor: { canvas: { path: checkout.path, id: "checkout" } } });
    expect(canvasDropDecision(over(), composer(WEB), "overview")).toEqual({ anchor: { canvas: { path: checkout.path, id: "checkout" } } });
  });
});

describe("pointer chip drag (separate from HTML5 canvasDragging)", () => {
  const ELEMENT: Anchor = { frame: { id: "plans", title: "Plans" }, element: { selector: "#cta", tag: "button", text: "Continue" } };
  const makeTarget = (over: {
    root?: string;
    canvas?: string | null;
    reason?: string | null;
    inert?: boolean;
    rootRect?: { left: number; top: number; right: number; bottom: number };
    fieldRect?: { left: number; top: number; right: number; bottom: number };
  } = {}) => {
    const r = over.rootRect ?? { left: 900, top: 600, right: 1200, bottom: 760 };
    const f = over.fieldRect ?? { left: 920, top: 620, right: 1180, bottom: 680 };
    const fieldNode = {
      getBoundingClientRect: () => ({ ...f, x: f.left, y: f.top, width: f.right - f.left, height: f.bottom - f.top }),
      contains: (node: unknown) => node === fieldNode,
    } as unknown as HTMLElement;
    const rootNode = {
      getBoundingClientRect: () => ({ ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }),
      closest: (sel: string) => (sel === "[inert]" && over.inert ? rootNode : null),
      contains: (node: unknown) => node === rootNode || node === fieldNode,
    } as unknown as HTMLElement;
    const showPointerDrop = vi.fn();
    const dropPointerChip = vi.fn(() => "inserted" as const);
    const setPointerRefusal = vi.fn();
    const insert = vi.fn(() => "inserted" as const);
    const focus = vi.fn();
    const comp: ChipComposer = {
      root: over.root ?? WEB,
      canvas: over.canvas === undefined ? checkout.path : over.canvas,
      canTake: () => over.reason ?? null,
      canTakeMany: () => over.reason ?? null,
      insert,
      dropPointerChips: vi.fn(() => "inserted" as const),
      focus,
      element: () => rootNode,
      fieldElement: () => fieldNode,
      showPointerDrop,
      dropPointerChip,
      setPointerRefusal,
    };
    return { comp, rootNode, fieldNode, showPointerDrop, dropPointerChip, setPointerRefusal, insert, focus };
  };

  it("keeps canvasDragging() false so .board-shield never covers the iframe", () => {
    beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });
    expect(pointerChipDragging()).toBe(true);
    expect(canvasDragging()).toBe(false);
    cancelPointerChipDrag();
    expect(pointerChipDragging()).toBe(false);
  });

  it("tracks caret over text, clears caret over card padding, and drops at the matching position", () => {
    const t = makeTarget();
    const stop = registerChipComposer("canvas", t.comp);
    const hitNode = { current: t.fieldNode as unknown };
    vi.stubGlobal("document", { elementFromPoint: () => hitNode.current });
    try {
      beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });

      // Over text field
      expect(movePointerChipDrag({ x: 960, y: 640 })).toEqual({ display: "caret", cursor: "copy", action: "insertAtCaret", reason: null });
      expect(t.showPointerDrop).toHaveBeenLastCalledWith({ x: 960, y: 640 });
      expect(t.setPointerRefusal).toHaveBeenLastCalledWith(null);
      expect(pointerDropTargetContains({ x: 960, y: 640 })).toBe(true);

      // Move to card padding (inside root, outside field) -> clears caret bar immediately
      hitNode.current = t.rootNode;
      expect(movePointerChipDrag({ x: 960, y: 720 })).toEqual({ display: "card", cursor: "copy", action: "insertAtCurrent", reason: null });
      expect(t.showPointerDrop).toHaveBeenLastCalledWith(null);

      // Drop on card padding -> inserts at current caret (point = null)
      expect(dropPointerChipDrag({ x: 960, y: 720 })).toEqual({ inserted: true });
      expect(t.dropPointerChip).toHaveBeenCalledWith(ELEMENT, null);
      expect(pointerChipDragging()).toBe(false);

      // Drop on text -> inserts at point
      hitNode.current = t.fieldNode;
      beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });
      expect(dropPointerChipDrag({ x: 960, y: 640 })).toEqual({ inserted: true });
      expect(t.dropPointerChip).toHaveBeenLastCalledWith(ELEMENT, { x: 960, y: 640 });
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  });

  it("shows refusal reason with default cursor and refuses drop without inserting", () => {
    const reason = "A message can point at up to 32 places. Remove one to add another.";
    const t = makeTarget({ reason });
    const stop = registerChipComposer("canvas", t.comp);
    vi.stubGlobal("document", { elementFromPoint: () => t.fieldNode });
    try {
      beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });
      expect(movePointerChipDrag({ x: 960, y: 640 })).toEqual({ display: "refused", cursor: "default", action: "none", reason });
      expect(t.showPointerDrop).toHaveBeenLastCalledWith(null);
      expect(t.setPointerRefusal).toHaveBeenLastCalledWith(reason);

      expect(dropPointerChipDrag({ x: 960, y: 640 })).toEqual({ inserted: false });
      expect(t.dropPointerChip).not.toHaveBeenCalled();
      expect(t.insert).not.toHaveBeenCalled();
      expect(t.setPointerRefusal).toHaveBeenLastCalledWith(null);
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  });

  it("treats collapsed panel ([inert]), modal occlusion (elementFromPoint outside root), and other canvas as outside", () => {
    const inertTarget = makeTarget({ inert: true });
    let stop = registerChipComposer("canvas", inertTarget.comp);
    vi.stubGlobal("document", { elementFromPoint: () => inertTarget.fieldNode });
    try {
      beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });
      expect(pointerDropTargetContains({ x: 960, y: 640 })).toBe(false);
      expect(movePointerChipDrag({ x: 960, y: 640 })).toEqual({ display: "outside", cursor: "grabbing", action: "none", reason: null });
      expect(dropPointerChipDrag({ x: 960, y: 640 })).toEqual({ inserted: false });
      expect(inertTarget.setPointerRefusal).toHaveBeenLastCalledWith(null);
    } finally {
      stop();
      vi.unstubAllGlobals();
    }

    // Covered by modal
    const modal = {} as Element;
    const activeTarget = makeTarget();
    stop = registerChipComposer("canvas", activeTarget.comp);
    vi.stubGlobal("document", { elementFromPoint: () => modal });
    try {
      beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });
      expect(pointerDropTargetContains({ x: 960, y: 640 })).toBe(false);
      expect(movePointerChipDrag({ x: 960, y: 640 })).toEqual({ display: "outside", cursor: "grabbing", action: "none", reason: null });
      expect(dropPointerChipDrag({ x: 960, y: 640 })).toEqual({ inserted: false });
    } finally {
      stop();
      vi.unstubAllGlobals();
    }

    // Other canvas -> silent refusal treated as outside (no reason line, grabbing cursor)
    const otherCanvasTarget = makeTarget({ canvas: ".doan/canvases/other.html" });
    stop = registerChipComposer("canvas", otherCanvasTarget.comp);
    vi.stubGlobal("document", { elementFromPoint: () => otherCanvasTarget.fieldNode });
    try {
      beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });
      expect(movePointerChipDrag({ x: 960, y: 640 })).toEqual({ display: "outside", cursor: "grabbing", action: "none", reason: null });
      expect(otherCanvasTarget.setPointerRefusal).toHaveBeenLastCalledWith(null);
      expect(dropPointerChipDrag({ x: 960, y: 640 })).toEqual({ inserted: false });
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  });

  it("cancels active pointer drag and notifies onCancel when the canvas composer unmounts", () => {
    const t = makeTarget();
    const stop = registerChipComposer("canvas", t.comp);
    const onCancel = vi.fn();
    beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT], onCancel });
    expect(pointerChipDragging()).toBe(true);
    stop();
    expect(pointerChipDragging()).toBe(false);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("drags and drops multiple anchors in order using canTakeMany and dropPointerChips", () => {
    const FRAME_A: Anchor = { frame: { id: "sign-in", title: "Sign in" } };
    const dropPointerChips = vi.fn(() => "inserted" as const);
    const canTakeMany = vi.fn(() => null);
    const t = makeTarget();
    const multiComp: ChipComposer = { ...t.comp, canTakeMany, dropPointerChips };
    const stop = registerChipComposer("canvas", multiComp);
    vi.stubGlobal("document", { elementFromPoint: () => t.fieldNode });
    try {
      beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [FRAME_A, ELEMENT] });
      expect(movePointerChipDrag({ x: 960, y: 640 })).toEqual({ display: "caret", cursor: "copy", action: "insertAtCaret", reason: null });
      expect(canTakeMany).toHaveBeenCalledWith([FRAME_A, ELEMENT]);
      expect(dropPointerChipDrag({ x: 960, y: 640 })).toEqual({ inserted: true });
      expect(dropPointerChips).toHaveBeenCalledWith([FRAME_A, ELEMENT], { x: 960, y: 640 });
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  });
});
