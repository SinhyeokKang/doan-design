import { describe, expect, it } from "vitest";
import type { Anchor } from "../main/conversation/types";
import { ANCHOR_LIMIT_TEXT } from "./canvasPicker";
import { CANVAS_CHIP_COMPOSING, CANVAS_CHIP_PICKING, CANVAS_CHIP_SENDING, chipFieldTakes, type CanvasChipScreen, type ChipFieldState } from "./canvasChip";
import { MAX_FRAMES, MAX_STRING, type CanvasFrameRect } from "./canvasMessage";
import { frameDrawerView } from "./frameDrawer";
import { frameDrop, labelDragging, labelPlacement, labelPress, labelsMeasured, labelParts, labelState, labelText, LABEL_GAP, LABEL_HEIGHT, LABEL_MIN_WIDTH, topFrames, type FrameChipComposer } from "./frameLabels";
import type { SelectionView } from "./selection";

const frame = (id: string, extra: Partial<CanvasFrameRect> = {}): CanvasFrameRect => ({ id, x: 0, y: 0, width: 390, height: 844, ...extra });
const PLAY = "390x844";

const drawerRows = (frames: CanvasFrameRect[]) =>
  frameDrawerView({ layout: { frames, truncated: false }, currentFrame: null, status: null, unlisted: false }).rows;

describe("topFrames", () => {
  it("keeps only frames without a parent, in document order with their own index", () => {
    const frames = [frame("cart"), frame("list", { parent: 0 }), frame("promo", { parent: 1 }), frame("empty"), frame("sum", { parent: 3 }), frame("desk")];
    expect(topFrames(frames).map(label => [label.index, label.frame.id])).toEqual([[0, "cart"], [3, "empty"], [5, "desk"]]);
  });

  it("is empty without frames", () => {
    expect(topFrames([])).toEqual([]);
  });

  it("lists all 1,000 top-level frames", () => {
    const frames = Array.from({ length: MAX_FRAMES }, (_, i) => frame(`f${i}`));
    const labels = topFrames(frames);
    expect(labels).toHaveLength(MAX_FRAMES);
    expect(labels.at(-1)?.index).toBe(MAX_FRAMES - 1);
  });

  it("keeps a cut frame and both frames that share an id, each with its own index", () => {
    const labels = topFrames([frame("a".repeat(MAX_STRING), { cut: true }), frame("twin"), frame("twin")]);
    expect(labels.map(label => label.index)).toEqual([0, 1, 2]);
    expect(labels[0]!.frame.cut).toBe(true);
  });

  it("marks the frames the drawer marks with Play, and only those", () => {
    const frames = [
      frame("play", { prototype: PLAY }),
      frame("plain"),
      frame("bad", { prototype: "{" }),
      frame("c".repeat(MAX_STRING), { prototype: PLAY, cut: true }),
      frame("twin", { prototype: PLAY }),
      frame("twin", { prototype: PLAY }),
      frame("", { prototype: PLAY }),
      frame("inner", { prototype: PLAY, parent: 0 }),
    ];
    const playable = new Map(topFrames(frames).map(label => [label.index, label.playable]));
    for (const row of drawerRows(frames)) if (playable.has(row.index)) expect(playable.get(row.index)).toBe(row.prototype);
    expect([...playable.values()]).toEqual([true, false, false, false, false, false, false]);
  });
});

describe("labelText", () => {
  it("is the drawer row's number and name", () => {
    const frames = [frame("cart", { title: "Cart — default" }), frame("list", { parent: 0 }), frame("empty", { title: "   " }), frame("", { title: "" }), frame("", { title: "Named" })];
    const rows = drawerRows(frames);
    for (const label of topFrames(frames)) expect(labelText(label)).toBe(`${rows[label.index]!.number}. ${rows[label.index]!.name}`);
    expect(topFrames(frames).map(labelText)).toEqual(["1. Cart — default", "3. empty", "4. (no id)", "5. Named"]);
  });

  it("skips the numbers of nested frames", () => {
    const frames = [frame("a"), frame("b", { parent: 0 }), frame("c", { parent: 1 }), frame("d")];
    expect(topFrames(frames).map(labelText)).toEqual(["1. a", "4. d"]);
  });

  it("names a cut frame by its cut id", () => {
    const id = "x".repeat(MAX_STRING);
    expect(labelText(topFrames([frame(id, { cut: true })])[0]!)).toBe(`1. ${id}`);
  });

  it("starts with the number, so an ellipsis at the end keeps it", () => {
    const long = "A very long frame name that will not fit on a narrow frame";
    expect(labelText(topFrames([frame("f"), frame("g", { title: long })])[1]!)).toMatch(/^2\. A very/);
  });
});

describe("labelParts", () => {
  it("splits the drawer words into the number, which an ellipsis never cuts, and the name", () => {
    const frames = [frame("cart", { title: "Cart" }), frame("list", { parent: 0 }), frame("", { title: "  " }), frame("x".repeat(MAX_STRING), { cut: true })];
    expect(topFrames(frames).map(labelParts)).toEqual([{ number: "1.", name: "Cart" }, { number: "3.", name: "(no id)" }, { number: "4.", name: "x".repeat(MAX_STRING) }]);
    for (const label of topFrames(frames)) expect(labelText(label)).toBe(`${labelParts(label).number} ${labelParts(label).name}`);
  });
});

describe("labelPlacement", () => {
  const rect = { x: 100, y: 200, width: 390, height: 844 };

  it.each([0.05, 0.25, 1, 2])("keeps the same height and follows the frame's top-left at %s", scale => {
    const view = { x: 30, y: 40, scale };
    const place = labelPlacement(rect, view);
    const width = rect.width * scale;
    if (width < LABEL_MIN_WIDTH) { expect(place).toBeNull(); return; }
    expect(place).toEqual({ x: 30 + 100 * scale, y: 40 + 200 * scale - LABEL_GAP - LABEL_HEIGHT, maxWidth: width });
  });

  it("shows a wide frame's label at 5 % with the same height", () => {
    // 1,200 board px is 60 screen px at 0.05: over the 56 px minimum.
    const wide = { x: 100, y: 200, width: 1200, height: 900 };
    expect(labelPlacement(wide, { x: 30, y: 40, scale: 0.05 })).toEqual({ x: 35, y: 40 + 10 - 22, maxWidth: 60 });
    expect(labelPlacement(rect, { x: 30, y: 40, scale: 0.05 })).toBeNull();
  });

  it("uses the draft's numbers", () => {
    expect([LABEL_GAP, LABEL_HEIGHT, LABEL_MIN_WIDTH]).toEqual([6, 16, 56]);
  });

  it("hides the label below the minimum width and shows it at it", () => {
    expect(labelPlacement({ x: 0, y: 0, width: 55.9, height: 10 }, { x: 0, y: 0, scale: 1 })).toBeNull();
    expect(labelPlacement({ x: 0, y: 0, width: 56, height: 10 }, { x: 0, y: 0, scale: 1 })).toEqual({ x: 0, y: -22, maxWidth: 56 });
    expect(labelPlacement({ x: 0, y: 0, width: 0, height: 0 }, { x: 0, y: 0, scale: 1 })).toBeNull();
  });

  it("leaves the screen with a frame partly off its left or top edge", () => {
    expect(labelPlacement({ x: -50, y: -10, width: 400, height: 300 }, { x: 0, y: 0, scale: 1 })).toEqual({ x: -50, y: -32, maxWidth: 400 });
  });

  it("takes a viewer's stage position and scale the same way", () => {
    const stage = { x: 24, y: 64, scale: 0.5 };
    expect(labelPlacement(rect, stage)).toEqual({ x: 74, y: 142, maxWidth: 195 });
  });
});

describe("labelsMeasured", () => {
  it("tells a layout not yet measured from one without frames", () => {
    expect(labelsMeasured([])).toBe(true);
    expect(labelsMeasured([frame("a", { width: 0, height: 0 }), frame("b", { width: 0, height: 0 })])).toBe(false);
    expect(labelsMeasured([frame("a", { width: 0, height: 0 }), frame("b")])).toBe(true);
  });
});

describe("labelPress", () => {
  it("selects the frame by its index and id in Select", () => {
    const labels = topFrames([frame("twin"), frame("twin"), frame("c".repeat(MAX_STRING), { cut: true })]);
    expect(labels.map(label => labelPress(label, "select"))).toEqual([
      { kind: "pick-frame", index: 0, id: "twin" },
      { kind: "pick-frame", index: 1, id: "twin" },
      { kind: "pick-frame", index: 2, id: "c".repeat(MAX_STRING) },
    ]);
  });

  it("adds the frame chip the frame pick reply makes in the Picker", () => {
    const [titled, bare] = topFrames([frame("cart", { title: "Cart" }), frame("empty")]);
    expect(labelPress(titled!, "pick")).toEqual({ kind: "chip", anchor: { frame: { id: "cart", title: "Cart" } } });
    expect(labelPress(bare!, "pick")).toEqual({ kind: "chip", anchor: { frame: { id: "empty" } } });
  });

  it("cuts the chip's id and title to MAX_STRING", () => {
    const [label] = topFrames([frame("i".repeat(MAX_STRING + 5), { title: "t".repeat(MAX_STRING + 5) })]);
    expect(labelPress(label!, "pick")).toEqual({ kind: "chip", anchor: { frame: { id: "i".repeat(MAX_STRING), title: "t".repeat(MAX_STRING) } } });
  });

  it("gives no chip for a frame without an id, and still selects it in Select", () => {
    const [label] = topFrames([frame("", { title: "Named" })]);
    expect(labelPress(label!, "pick")).toBeNull();
    expect(labelPress(label!, "select")).toEqual({ kind: "pick-frame", index: 0, id: "" });
  });
});

describe("labelState", () => {
  const frames = [frame("page"), frame("card", { parent: 0 }), frame("other")];
  const [page, other] = topFrames(frames);
  const select = (index: number, id: string, element?: SelectionView["element"]): SelectionView =>
    ({ tag: "div", path: [], frame: { id }, frameIndex: index, ...(element ? { element } : {}) });
  const none = { selection: [] as SelectionView[], hovered: null, marked: [] };

  it("is selected only when the frame itself is", () => {
    expect(labelState(page!, { ...none, selection: [select(0, "page")] }).selected).toBe(true);
    expect(labelState(page!, { ...none, selection: [select(0, "page", { selector: "#b", html: "<b></b>" })] }).selected).toBe(false);
    expect(labelState(page!, { ...none, selection: [select(1, "card")] }).selected).toBe(false);
    expect(labelState(other!, { ...none, selection: [select(0, "page")] }).selected).toBe(false);
  });

  it("is not selected by a stale index naming another frame", () => {
    expect(labelState(other!, { ...none, selection: [select(2, "page")] }).selected).toBe(false);
  });

  it("marks every selected top-level frame when given a selection list", () => {
    const list = [select(0, "page"), select(2, "other")];
    expect(labelState(page!, { ...none, selection: list }).selected).toBe(true);
    expect(labelState(other!, { ...none, selection: list }).selected).toBe(true);
    expect(labelState(page!, { ...none, selection: [select(0, "page", { selector: "#b", html: "<b></b>" }), select(2, "other")] }).selected).toBe(false);
  });

  it("follows the hovered frame, from the label or from inside the frame", () => {
    expect(labelState(page!, { ...none, hovered: 0 }).hover).toBe(true);
    expect(labelState(page!, { ...none, hovered: 1 }).hover).toBe(false);
    expect(labelState(other!, { ...none, hovered: 0 }).hover).toBe(false);
  });

  it("is marked while the working-frame marker or a jump highlight is on its frame, alongside a selection", () => {
    expect(labelState(page!, { ...none, marked: [0] }).marked).toBe(true);
    expect(labelState(page!, { ...none, marked: [1] }).marked).toBe(false);
    expect(labelState(other!, { selection: [select(2, "other")], hovered: 2, marked: [0, 2] })).toEqual({ selected: true, hover: true, marked: true });
    expect(labelState(page!, none)).toEqual({ selected: false, hover: false, marked: false });
  });
});

describe("labelDragging", () => {
  it("is a press up to 4 px and a drag past it", () => {
    expect(labelDragging({ x: 10, y: 10 }, { x: 14, y: 10 })).toBe(false);
    expect(labelDragging({ x: 10, y: 10 }, { x: 10, y: 6 })).toBe(false);
    expect(labelDragging({ x: 10, y: 10 }, { x: 14.1, y: 10 })).toBe(true);
    expect(labelDragging({ x: 10, y: 10 }, { x: 13, y: 13 })).toBe(true);
  });
});

describe("frameDrop", () => {
  const anchor: Anchor = { frame: { id: "cart", title: "Cart" } };
  const drag = { root: "/repo", path: "a.html", anchor };
  const field: ChipFieldState = { blocked: null, capturing: false, picking: false, composing: false, segments: [] };
  const composer = (over: Partial<ChipFieldState> = {}, place: Partial<FrameChipComposer> = {}): FrameChipComposer =>
    ({ root: "/repo", canvas: "a.html", canTake: next => chipFieldTakes({ ...field, ...over }, next), ...place });

  it("takes a drop on the same canvas's conversation composer", () => {
    expect(frameDrop(drag, "canvas", composer())).toEqual({ take: anchor });
  });

  it.each<[string, CanvasChipScreen, FrameChipComposer | null]>([
    ["another canvas", "canvas", composer({}, { canvas: "b.html" })],
    ["another worktree's same canvas", "canvas", composer({}, { root: "/other" })],
    ["the Overview", "overview", composer({}, { canvas: null })],
    ["Home", "home", composer({}, { canvas: null })],
    ["the prototype window", "prototype", composer()],
    ["no composer", "noComposer", null],
    ["a canvas page without a composer", "canvas", null],
  ])("refuses %s without a reason line", (_, screen, target) => {
    expect(frameDrop(drag, screen, target)).toEqual({ refused: null });
  });

  it("refuses a frame without an id", () => {
    expect(frameDrop({ ...drag, anchor: null }, "canvas", composer())).toEqual({ refused: null });
  });

  const read = "Read-only while the conversation is archived.";
  const full = Array.from({ length: 32 }, (_, i) => ({ kind: "chip" as const, anchor: { frame: { id: `f${i}` } } }));
  it.each<[string, Partial<ChipFieldState>, string]>([
    ["IME", { composing: true }, CANVAS_CHIP_COMPOSING],
    ["read-only", { blocked: read }, read],
    ["a pick", { picking: true }, CANVAS_CHIP_PICKING],
    ["sending", { blocked: CANVAS_CHIP_SENDING }, CANVAS_CHIP_SENDING],
    ["the 32-place limit", { segments: full }, ANCHOR_LIMIT_TEXT],
  ])("gives the canvas chip's reason during %s", (_, over, reason) => {
    expect(frameDrop(drag, "canvas", composer(over))).toEqual({ refused: reason });
  });

  it("accepts an element anchor inside a frame on the same canvas", () => {
    const elementAnchor: Anchor = { frame: { id: "cart", title: "Cart" }, element: { selector: "#buy", tag: "button", text: "Buy" } };
    expect(frameDrop({ root: "/repo", path: "a.html", anchor: elementAnchor }, "canvas", composer())).toEqual({ take: elementAnchor });
  });

  it("matches by open canvas path even when canvas ids are absent or duplicated across files", () => {
    const elementAnchor: Anchor = { frame: { id: "card" }, element: { selector: ".cta", tag: "button" } };
    expect(frameDrop({ root: "/repo", path: "dup/first.html", anchor: elementAnchor }, "canvas", composer({}, { canvas: "dup/first.html" }))).toEqual({ take: elementAnchor });
    expect(frameDrop({ root: "/repo", path: "dup/first.html", anchor: elementAnchor }, "canvas", composer({}, { canvas: "dup/second.html" }))).toEqual({ refused: null });
  });
});
