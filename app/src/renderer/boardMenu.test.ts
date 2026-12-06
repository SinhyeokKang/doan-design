import { describe, expect, test } from "vitest";
import { ADD_TO_MESSAGE_UNAVAILABLE, ANCHOR_LIMIT_TEXT } from "./canvasPicker";
import type { CanvasFrameRect } from "./canvasMessage";
import type { CanvasState } from "./CanvasController";
import type { SelectionView } from "./selection";
import { boardMenuLabel } from "./BoardContextMenu";
import { boardMenuItems, CONTEXT_CURSOR_MS, contextOpens, keyboardMenuAt, type BoardMenuState, type ContextOpenState } from "./boardMenu";

const frame = (id: string, extra: Partial<CanvasFrameRect> = {}): CanvasFrameRect => ({ id, x: 0, y: 0, width: 100, height: 100, ...extra });
// 0 checkout (marked, playable, titled), 1 form (inside checkout), 2 gift (invalid mark), 3 dup, 4 dup (marked, shared id)
const frames = [frame("checkout", { title: "Checkout", prototype: "390x844" }), frame("form", { parent: 0 }), frame("gift", { title: "Gift card", prototype: "390" }), frame("dup"), frame("dup", { prototype: "390x844" })];
const frameTarget = (index: number): SelectionView => ({ tag: "section", frame: { id: frames[index]!.id, ...(frames[index]!.title ? { title: frames[index]!.title } : {}) }, frameIndex: index, path: [] });
const elementTarget = (index: number, element: Partial<NonNullable<SelectionView["element"]>> = {}): SelectionView => ({ tag: "button", frame: { id: frames[index]!.id }, frameIndex: index, element: { selector: "button", html: "<button>", doanId: "pay", ...element }, path: [] });
const layout: CanvasState["layout"] = { type: "layout", href: "http://127.0.0.1/a.html", height: 100, viewport: 100, frames, truncated: false, gotos: [] };
const row = { path: ".doan/canvases/a.html", id: "a", url: "http://127.0.0.1/a.html" };
const state = (over: Partial<BoardMenuState> = {}): BoardMenuState => ({
  open: { folder: "/repo", canvas: row.path, row } as CanvasState["open"], status: null, picking: false, capturing: false, layout, unlisted: false,
  add: { enabled: true, reason: null }, exporting: { webp: false, prototype: false }, ...over,
});
// Each group's ids with their reasons, as the menu lists them.
const listed = (target: SelectionView, over: Partial<BoardMenuState> = {}) => boardMenuItems([target], state(over)).map(group => group.map(item => item.reason === null ? item.label : `${item.label} (${item.reason})`));

describe("boardMenuItems", () => {
  test("an element has Add to message, Zoom to selection | Export as WebP…", () => {
    expect(listed(elementTarget(0))).toEqual([["Add to message", "Zoom to selection"], ["Export as WebP…"]]);
    expect(boardMenuItems([elementTarget(0)], state()).flat().map(item => item.id)).toEqual(["add", "zoom", "webp"]);
  });

  test("a frame marked for prototyping adds Play prototype in its own group and Export prototype… after Export as WebP…", () => {
    expect(listed(frameTarget(0))).toEqual([["Add to message", "Zoom to selection"], ["Play prototype"], ["Export as WebP…", "Export prototype…"]]);
    expect(boardMenuItems([frameTarget(0)], state()).flat().map(item => item.id)).toEqual(["add", "zoom", "play", "webp", "prototype"]);
  });

  test("an unmarked frame, or a frame whose index is not listed, has no prototype items", () => {
    expect(listed(frameTarget(1))).toEqual([["Add to message", "Zoom to selection"], ["Export as WebP…"]]);
    const late: SelectionView = { tag: "section", frame: { id: "checkout" }, path: [] };
    expect(listed(late)).toEqual([["Add to message", "Zoom to selection"], ["Export as WebP…"]]);
    // An index from before the layout changed names another frame now.
    expect(listed({ ...frameTarget(0), frame: { id: "other" } })).toEqual([["Add to message", "Zoom to selection"], ["Export as WebP…"]]);
  });

  test("a marked frame that cannot play keeps its prototype items with the reasons Play and Export give", () => {
    expect(listed(frameTarget(2))).toEqual([["Add to message", "Zoom to selection"],
      ["Play prototype (“Gift card” can’t play. Choose a prototype to play.)"],
      ["Export as WebP…", "Export prototype… (Export isn’t available while this prototype can’t play.)"]]);
    expect(listed(frameTarget(4))[1]).toEqual(["Play prototype (“dup” can’t play. Choose a prototype to play.)"]);
  });

  test("Add to message takes the size bubble's reason: the composer's, the anchor limit, a canvas that can't be shown", () => {
    for (const reason of [ANCHOR_LIMIT_TEXT, ADD_TO_MESSAGE_UNAVAILABLE, "Wait for the agent to finish."]) {
      expect(listed(elementTarget(0), { add: { enabled: false, reason } })[0]).toEqual([`Add to message (${reason})`, "Zoom to selection"]);
    }
  });

  test("an export of this canvas makes its item Exporting; the canvas's own reasons come as canvas Export gives them", () => {
    expect(listed(frameTarget(0), { exporting: { webp: true, prototype: false } })[2]).toEqual(["Export as WebP… (Exporting)", "Export prototype…"]);
    expect(listed(frameTarget(0), { exporting: { webp: false, prototype: true } })[2]).toEqual(["Export as WebP…", "Export prototype… (Exporting)"]);
    expect(listed(frameTarget(0), { unlisted: true })[2]).toEqual(["Export as WebP… (This page is not a listed canvas.)", "Export prototype… (This page is not a listed canvas.)"]);
    const broken = { folder: "/repo", canvas: row.path, row: { ...row, error: { code: "parse", message: "bad" } } } as CanvasState["open"];
    expect(listed(elementTarget(0), { open: broken })[1]).toEqual(["Export as WebP… (Can’t read this canvas.)"]);
  });

  test("Zoom to selection is always available: the menu opens only with a selection", () => {
    for (const over of [{ capturing: true }, { add: { enabled: false, reason: "x" } }, { exporting: { webp: true, prototype: true } }]) {
      expect(boardMenuItems([elementTarget(0)], state(over))[0]![1]).toEqual({ id: "zoom", label: "Zoom to selection", reason: null });
    }
  });

  test("several selected without a marked prototype frame omit Play prototype and Export prototype…, keeping Export as WebP… enabled", () => {
    const multi = boardMenuItems([frameTarget(1), elementTarget(0)], state());
    expect(multi.map(g => g.map(i => i.reason === null ? i.label : `${i.label} (${i.reason})`))).toEqual([
      ["Add to message", "Zoom to selection"],
      ["Export as WebP…"],
    ]);
  });

  test("several selected with a marked prototype frame show Play prototype and Export prototype… disabled with their draft reasons", () => {
    const multi = boardMenuItems([frameTarget(1), frameTarget(0), elementTarget(0)], state());
    expect(multi.map(g => g.map(i => i.reason === null ? i.label : `${i.label} (${i.reason})`))).toEqual([
      ["Add to message", "Zoom to selection"],
      ["Play prototype (Select one prototype frame to play it.)"],
      ["Export as WebP…", "Export prototype… (Select one prototype frame to export its prototype.)"],
    ]);
  });

  test("several selected keep Export as WebP… subject to canvas export state (exporting, unlisted, unreadable)", () => {
    const targets = [frameTarget(1), frameTarget(0), elementTarget(0)];
    expect(boardMenuItems(targets, state({ exporting: { webp: true, prototype: false } }))[2]).toEqual([
      { id: "webp", label: "Export as WebP…", reason: "Exporting" },
      { id: "prototype", label: "Export prototype…", reason: "Select one prototype frame to export its prototype." },
    ]);
    expect(boardMenuItems(targets, state({ unlisted: true }))[2]).toEqual([
      { id: "webp", label: "Export as WebP…", reason: "This page is not a listed canvas." },
      { id: "prototype", label: "Export prototype…", reason: "This page is not a listed canvas." },
    ]);
    const broken = { folder: "/repo", canvas: row.path, row: { ...row, error: { code: "parse", message: "bad" } } } as CanvasState["open"];
    expect(boardMenuItems([frameTarget(1), elementTarget(0)], state({ open: broken }))[1]).toEqual([
      { id: "webp", label: "Export as WebP…", reason: "Can’t read this canvas." },
    ]);
  });
});

describe("boardMenuLabel", () => {
  test("names the target as the inspector's head does: a frame by its title or id, an element by its data-doan-id or tag, or N selected", () => {
    expect(boardMenuLabel([frameTarget(0)])).toBe("Checkout menu");
    expect(boardMenuLabel([frameTarget(1)])).toBe("form menu");
    expect(boardMenuLabel([elementTarget(0)])).toBe("pay menu");
    expect(boardMenuLabel([{ tag: "button", element: { selector: "button", html: "<button>", text: "Sign in" }, path: [] }])).toBe("button menu");
    expect(boardMenuLabel([{ tag: "div", element: { selector: "div", html: "<div>" }, path: [] }])).toBe("div menu");
    expect(boardMenuLabel([frameTarget(0), frameTarget(1), elementTarget(0)])).toBe("3 selected menu");
  });
});

const AREA = { left: 100, top: 50, right: 900, bottom: 650 };
const ready: ContextOpenState = { page: true, overlay: false, selected: true, refinding: false, tool: "select", spaceHeld: false, picking: false, capturing: false, textDragging: false, labelDragging: false };
const inside = { point: { x: 400, y: 300 }, age: 0, area: AREA };

describe("contextOpens", () => {
  test("opens on the canvas page with a selection and the OS cursor in the canvas area within 500 ms", () => {
    expect(contextOpens(ready, inside)).toBe(true);
    expect(contextOpens(ready, { ...inside, age: CONTEXT_CURSOR_MS })).toBe(true);
    expect(CONTEXT_CURSOR_MS).toBe(500);
  });

  test.each<[string, Partial<ContextOpenState>]>([
    ["Hand", { tool: "hand" }],
    ["a held Space", { spaceHeld: true }],
    ["a pick", { picking: true }],
    ["Capture area", { capturing: true }],
    ["a text drag", { textDragging: true }],
    ["a frame label drag", { labelDragging: true }],
    ["a reload finding the selection again", { refinding: true }],
    ["a modal, a locked page or another page", { page: false }],
    ["another menu or popover open", { overlay: true }],
    ["no selection", { selected: false }],
  ])("does not open during %s", (_name, over) => {
    expect(contextOpens({ ...ready, ...over }, inside)).toBe(false);
  });

  test("does not open for a cursor main could not read, read late, or outside the area (a forged request)", () => {
    expect(contextOpens(ready, { ...inside, point: null })).toBe(false);
    expect(contextOpens(ready, { ...inside, age: CONTEXT_CURSOR_MS + 1 })).toBe(false);
    for (const point of [{ x: 99, y: 300 }, { x: 900, y: 300 }, { x: 400, y: 49 }, { x: 400, y: 650 }]) expect(contextOpens(ready, { ...inside, point }), JSON.stringify(point)).toBe(false);
    expect(contextOpens(ready, { ...inside, point: { x: 100, y: 50 } })).toBe(true);
  });
});

describe("keyboardMenuAt", () => {
  test("opens at the selection's start edge, 4 px below its size bubble", () => {
    expect(keyboardMenuAt({ left: 300, top: 200, right: 500, bottom: 240 }, 268, AREA)).toEqual({ x: 300, y: 272 });
  });

  test("without a drawn bubble it opens 4 px below the selection", () => {
    expect(keyboardMenuAt({ left: 300, top: 200, right: 500, bottom: 240 }, null, AREA)).toEqual({ x: 300, y: 244 });
  });

  test("a selection whose bottom is off the area opens at the area's bottom; a start edge off the area is kept inside", () => {
    expect(keyboardMenuAt({ left: 300, top: 200, right: 500, bottom: 900 }, 928, AREA)).toEqual({ x: 300, y: 650 });
    expect(keyboardMenuAt({ left: 20, top: 200, right: 500, bottom: 240 }, 268, AREA)).toEqual({ x: 100, y: 272 });
    expect(keyboardMenuAt({ left: 950, top: 200, right: 1200, bottom: 240 }, 268, AREA)).toEqual({ x: 900, y: 272 });
    expect(keyboardMenuAt({ left: 300, top: -200, right: 500, bottom: 0 }, 28, AREA)).toEqual({ x: 300, y: 50 });
  });
});
