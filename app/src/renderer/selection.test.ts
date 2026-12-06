import { describe, expect, test } from "vitest";
import type { HoverMessage, LayoutMessage, SelectMessage, SelectTarget } from "./canvasMessage";
import { acceptSelectionMessage, anchorRequest, anchorRequests, canvasPx, editableTarget, escapeAction, lastSelection, mainSelection, noticeToast, SELECTION_CAP_TEXT, SELECTION_LOST, selectionLostSomeText, skippedChipsToast, selectedFromLayout, selectedRectsFromLayout, selectionAfter, selectionAfterReload, selectionList, shouldGuardEscape, sizeLabel, unionRect, type SelectionList, type SelectionView } from "./selection";

const HREF = "http://127.0.0.1:4000/t/tok/key/.doan/canvases/a.html";
const rect = { x: 1, y: 2, width: 3, height: 4 };
const expected = { href: HREF, height: 150, seq: 5 };
const hover = (over: Partial<HoverMessage> = {}): HoverMessage => ({ type: "hover", href: HREF, seq: 5, viewport: 150, rect, ...over });
const view: SelectionView = {
  tag: "span",
  frame: { id: "hero", title: "Hero", implements: "app/src/renderer/App.tsx" },
  frameIndex: 1,
  element: { doanId: "cta", selector: '[data-doan-id="cta"]', html: "<span>x</span>", text: "x" },
  path: [{ label: "hero", selector: '[data-doan-frame="hero"]' }, { label: "cta", selector: '[data-doan-id="cta"]', doanId: "cta" }],
  interactive: "control",
};
const selectTarget: SelectTarget = { rect, ...view };
const select = (over: Partial<SelectMessage> = {}): SelectMessage => ({ type: "select", href: HREF, seq: 5, viewport: 150, targets: [selectTarget], target: selectTarget, ...over });
const layout = (over: Partial<LayoutMessage> = {}): LayoutMessage => ({ type: "layout", href: HREF, height: 900, viewport: 150, frames: [], truncated: false, gotos: [], seq: 5, selected: rect, ...over });

describe("acceptSelectionMessage", () => {
  test("drops anything from another document or before the first layout", () => {
    expect(acceptSelectionMessage(expected, hover({ href: "http://127.0.0.1:4000/t/tok/key/.doan/canvases/b.html" }))).toBe("drop");
    expect(acceptSelectionMessage({ ...expected, href: null }, select())).toBe("drop");
    expect(acceptSelectionMessage(expected, { type: "key", href: "http://127.0.0.1:4000/t/tok/key/.doan/canvases/b.html", seq: 5, viewport: 150, key: "Escape" })).toBe("drop");
  });

  test("treats a fragment change as the same document", () => {
    expect(acceptSelectionMessage(expected, hover({ href: `${HREF}#x` }))).toBe("apply");
  });

  test("drops a message older than the renderer's last command (a select after Esc)", () => {
    expect(acceptSelectionMessage(expected, select({ seq: 4 }))).toBe("drop");
    expect(acceptSelectionMessage(expected, hover({ seq: 4 }))).toBe("drop");
    expect(acceptSelectionMessage(expected, { type: "clear", href: HREF, seq: 4, viewport: 150 })).toBe("drop");
  });

  test("takes the current seq and a newer one from a human click", () => {
    expect(acceptSelectionMessage(expected, select())).toBe("apply");
    expect(acceptSelectionMessage(expected, select({ seq: 6 }))).toBe("apply");
  });

  test("drops a hover but keeps a select without its rect when measured at another viewport", () => {
    expect(acceptSelectionMessage(expected, hover({ viewport: 152 }))).toBe("drop");
    expect(acceptSelectionMessage(expected, hover({ viewport: 151 }))).toBe("apply");
    expect(acceptSelectionMessage(expected, select({ viewport: 900 }))).toBe("applyWithoutRect");
    expect(acceptSelectionMessage(expected, select({ viewport: 900, target: null }))).toBe("apply");
  });

  test("never drops a clear for its viewport or a key for its seq or viewport", () => {
    expect(acceptSelectionMessage(expected, { type: "clear", href: HREF, seq: 6, viewport: 900 })).toBe("apply");
    expect(acceptSelectionMessage(expected, { type: "key", href: HREF, seq: 0, viewport: 900, key: "Escape" })).toBe("apply");
  });
});

describe("selectedFromLayout", () => {
  test("ignores a layout without a selection", () => {
    const { seq: _seq, selected: _selected, ...plain } = layout();
    expect(selectedFromLayout(expected, plain)).toBeUndefined();
  });

  test("ignores a selected rect sent before the renderer's last command (Esc then a late layout)", () => {
    expect(selectedFromLayout(expected, layout({ seq: 4 }))).toBeUndefined();
    expect(selectedFromLayout(expected, layout({ seq: 4, selected: null }))).toBeUndefined();
  });

  test("reports a lost element as null whatever the viewport", () => {
    expect(selectedFromLayout(expected, layout({ selected: null, viewport: 900 }))).toBeNull();
  });

  test("returns the rect only when measured at the current iframe height", () => {
    expect(selectedFromLayout(expected, layout())).toEqual(rect);
    expect(selectedFromLayout(expected, layout({ viewport: 152 }))).toBeUndefined();
  });
});

// Window hiding never reaches the renderer; a reload or crash is main's to clear.
describe("selectionAfter", () => {
  test("a reload keeps the selection and hides the mark until the anchor answer", () => {
    expect(selectionAfter({ kind: "reload" })).toEqual({ keep: true, mark: false, notice: false });
  });

  test("a lost anchor clears with the notice", () => {
    expect(selectionAfter({ kind: "anchorLost" })).toEqual({ keep: false, mark: false, notice: true });
  });

  test("a failed load, an unlisted document, another canvas or a closed canvas clears", () => {
    for (const kind of ["loadFailed", "unlisted", "otherCanvas"] as const) expect(selectionAfter({ kind })).toEqual({ keep: false, mark: false, notice: false });
    expect(selectionAfter({ kind: "clear", reason: "missing" })).toEqual({ keep: false, mark: false, notice: false });
  });

  test("a reload that changed the canvas id at the same path clears without a notice", () => {
    expect(selectionAfter({ kind: "reload", idChanged: true })).toEqual({ keep: false, mark: false, notice: false });
    expect(selectionAfter({ kind: "reload", idChanged: false })).toEqual({ keep: true, mark: false, notice: false });
  });

  test("a move to another path reanchors like a reload", () => {
    expect(selectionAfter({ kind: "moved" })).toEqual({ keep: true, mark: false, notice: false });
  });

  test("a duplicated id clears", () => {
    expect(selectionAfter({ kind: "clear", reason: "duplicateId" })).toEqual({ keep: false, mark: false, notice: false });
  });

  test("a closed, missing or uninitialized project clears", () => {
    for (const reason of ["closed", "notFound", "uninitialized"] as const) expect(selectionAfter({ kind: "clear", reason })).toEqual({ keep: false, mark: false, notice: false });
  });

  test("a transient error line, a resize or nothing keeps everything", () => {
    expect(selectionAfter({ kind: "errorLine" })).toEqual({ keep: true, mark: true, notice: false });
    expect(selectionAfter({ kind: "none" })).toEqual({ keep: true, mark: true, notice: false });
    expect(selectionAfter({ kind: "resize" })).toEqual({ keep: true, mark: true, notice: false });
  });

  test("the notice text is the design's", () => {
    expect(SELECTION_LOST).toBe("The selection is no longer in the canvas.");
  });
});

describe("mainSelection", () => {
  const open = { folder: "/repo", canvas: ".doan/canvases/a.html", row: { id: "a" } };

  test("takes root and canvas from renderer state and only schema fields from the canvas", () => {
    expect(mainSelection(open, view)).toEqual({
      root: "/repo",
      canvas: { path: ".doan/canvases/a.html", id: "a" },
      frame: { id: "hero", title: "Hero" },
      element: { doanId: "cta", selector: '[data-doan-id="cta"]', html: "<span>x</span>", text: "x" },
    });
  });

  test("leaves out a missing canvas id, frame or element", () => {
    const { element: _element, ...frameOnly } = view;
    expect(mainSelection({ ...open, row: {} }, frameOnly)).toEqual({ root: "/repo", canvas: { path: ".doan/canvases/a.html" }, frame: { id: "hero", title: "Hero" } });
    const { frame: _frame, frameIndex: _index, ...elementOnly } = view;
    expect(mainSelection({ ...open, row: { id: "" } }, elementOnly)).toEqual({ root: "/repo", canvas: { path: ".doan/canvases/a.html" }, element: view.element });
  });
});

describe("anchorRequest", () => {
  test("names an element by its doanId and selector", () => {
    expect(anchorRequest(view)).toEqual({ doanId: "cta", selector: '[data-doan-id="cta"]' });
  });

  test("names a frame by its id and its own path selector", () => {
    const { element: _element, ...frameOnly } = view;
    expect(anchorRequest({ ...frameOnly, path: [{ label: "hero", selector: "body > section:nth-of-type(2)" }] })).toEqual({ frame: "hero", selector: "body > section:nth-of-type(2)" });
  });
});

describe("sizeLabel", () => {
  test("shows canvas px, rounded to two decimals", () => {
    expect(sizeLabel({ x: 0, y: 0, width: 252, height: 32 })).toBe("252 × 32");
    expect(sizeLabel({ x: 0, y: 0, width: 60.5, height: 18.333333 })).toBe("60.5 × 18.33");
  });
});

describe("canvasPx", () => {
  test("gives the size label's numbers for the size label's inputs", () => {
    expect([252, 32, 60.5, 18.333333].map(canvasPx)).toEqual(["252", "32", "60.5", "18.33"]);
  });
});

describe("editableTarget", () => {
  test("is true for text inputs and contenteditable only", () => {
    for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) expect(editableTarget({ tagName, isContentEditable: false })).toBe(true);
    expect(editableTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(editableTarget({ tagName: "BUTTON", isContentEditable: false })).toBe(false);
    expect(editableTarget(null)).toBe(false);
    expect(editableTarget({})).toBe(false);
  });
});


describe("shouldGuardEscape", () => {
  test("guards only while a selection exists or is being found again", () => {
    expect(shouldGuardEscape(null, null)).toBe(false);
    expect(shouldGuardEscape(view, null)).toBe(true);
    expect(shouldGuardEscape(null, { doanId: "cta", selector: '[data-doan-id="cta"]' })).toBe(true);
    expect(shouldGuardEscape(null, {})).toBe(true);
  });
});

// The selection-lost line is an event: one toast, once, so nothing lingers to compete with the agent notice.
test("the selection-lost notice is shown as a toast once, when it appears", () => {
  expect(noticeToast("", SELECTION_LOST)).toBe(SELECTION_LOST);
  expect(noticeToast(SELECTION_LOST, SELECTION_LOST)).toBeNull();
  expect(noticeToast(SELECTION_LOST, "")).toBeNull();
  expect(noticeToast("", "")).toBeNull();
});

describe("selectionList and lastSelection", () => {
  const second: SelectionView = { ...view, tag: "button" };

  test("tracks the ordered list and exposes the last selection (or null when empty)", () => {
    const empty: SelectionList = selectionList([]);
    expect(empty).toEqual({ items: [], last: null });
    expect(lastSelection([])).toBeNull();

    const one = selectionList([view]);
    expect(one).toEqual({ items: [view], last: view });
    expect(lastSelection([view])).toBe(view);

    const two = selectionList([view, second]);
    expect(two).toEqual({ items: [view, second], last: second });
    expect(lastSelection([view, second])).toBe(second);
  });
});

describe("selectionAfterReload", () => {
  const a: SelectionView = { ...view, tag: "section" };
  const b: SelectionView = { ...view, tag: "button" };
  const c: SelectionView = { ...view, tag: "p" };

  test("returns none when nothing was lost or the list was empty", () => {
    expect(selectionAfterReload([], [])).toEqual({ remaining: [], toast: "none" });
    expect(selectionAfterReload([a, b], [a, b])).toEqual({ remaining: [a, b], toast: "none" });
  });

  test("returns some when only part of the selection was lost (filtered or positional nulls)", () => {
    expect(selectionAfterReload([a, b, c], [a, c])).toEqual({ remaining: [a, c], toast: "some" });
    expect(selectionAfterReload([a, b, c], [a, null, c])).toEqual({ remaining: [a, c], toast: "some" });
  });

  test("returns all when every selected item was lost", () => {
    expect(selectionAfterReload([a, b], [])).toEqual({ remaining: [], toast: "all" });
    expect(selectionAfterReload([a, b], [null, null])).toEqual({ remaining: [], toast: "all" });
  });
});

describe("multi-select helpers", () => {
  test("anchorRequests maps each view in order", () => {
    const frameOnly: SelectionView = { tag: "section", frame: { id: "hero" }, path: [{ label: "hero", selector: '[data-doan-frame="hero"]' }] };
    expect(anchorRequests([view, frameOnly])).toEqual([
      { doanId: "cta", selector: '[data-doan-id="cta"]' },
      { frame: "hero", selector: '[data-doan-frame="hero"]' },
    ]);
  });

  test("shouldGuardEscape accepts arrays and treats empty arrays as no selection", () => {
    expect(shouldGuardEscape([], [])).toBe(false);
    expect(shouldGuardEscape([view], null)).toBe(true);
    expect(shouldGuardEscape([], [{ frame: "hero" }])).toBe(true);
  });

  test("selectedRectsFromLayout returns the rect array at the current viewport or null when all lost", () => {
    const rects = [rect, { x: 10, y: 20, width: 30, height: 40 }];
    expect(selectedRectsFromLayout(expected, layout({ selectedRects: rects }))).toEqual(rects);
    expect(selectedRectsFromLayout(expected, layout({ selectedRects: [] }))).toBeNull();
    expect(selectedRectsFromLayout(expected, layout({ selectedRects: rects, viewport: 900 }))).toBeUndefined();
    expect(selectedRectsFromLayout(expected, layout({ seq: 4, selectedRects: rects }))).toBeUndefined();
  });

  test("acceptSelectionMessage applies refused cap even when the viewport differs", () => {
    expect(acceptSelectionMessage(expected, { type: "select", href: HREF, seq: 5, viewport: 900, targets: [], target: null, refused: "cap" })).toBe("apply");
  });
});

describe("unionRect", () => {
  test("returns null for an empty list and the rect itself for one item", () => {
    expect(unionRect([])).toBeNull();
    expect(unionRect([{ x: 40, y: 60, width: 200, height: 280 }])).toEqual({ x: 40, y: 60, width: 200, height: 280 });
  });

  test("returns the bounding box enclosing all clipped rects, including zero-size rects", () => {
    expect(unionRect([
      { x: 40, y: 60, width: 200, height: 280 },
      { x: 620, y: 60, width: 200, height: 280 },
    ])).toEqual({ x: 40, y: 60, width: 780, height: 280 });
    expect(unionRect([
      { x: 10, y: 20, width: 0, height: 0 },
      { x: 100, y: 50, width: 40, height: 30 },
    ])).toEqual({ x: 10, y: 20, width: 130, height: 60 });
    expect(unionRect([{ x: 10, y: 20, width: 0, height: 0 }])).toEqual({ x: 10, y: 20, width: 0, height: 0 });
  });
});

describe("escapeAction", () => {
  test("steps to parent for 1 item and clears all for 2 or more", () => {
    expect(escapeAction(0)).toBe("select-parent");
    expect(escapeAction(1)).toBe("select-parent");
    expect(escapeAction(2)).toBe("clear");
    expect(escapeAction(32)).toBe("clear");
  });
});

describe("multi-select toast copy", () => {
  test("matches the confirmed draft wording with singular and plural forms", () => {
    expect(SELECTION_CAP_TEXT).toBe("You can select up to 32 at once. Shift-click a selected one to remove it.");
    expect(selectionLostSomeText(1, 5)).toBe("1 of 5 selected is no longer in the canvas.");
    expect(selectionLostSomeText(2, 5)).toBe("2 of 5 selected are no longer in the canvas.");
    expect(skippedChipsToast(1, 4)).toBe("1 of 4 selected wasn’t added. Only frames and what’s in them can go in a message.");
    expect(skippedChipsToast(2, 4)).toBe("2 of 4 selected weren’t added. Only frames and what’s in them can go in a message.");
  });
});
