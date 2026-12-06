import { describe, expect, it } from "vitest";
import type { Anchor } from "../main/conversation/types";
import type { SelectionView } from "./selection";
import { boardPointToApp, canStartSelectionDrag, pointerDropAction, type SelectionDragInput } from "./selectionDrag";
import { boardToScreen, screenToBoard } from "./viewport";

const frameSelection = (id: string, extra: Partial<SelectionView> = {}): SelectionView => ({
  tag: "section",
  path: [{ label: `section`, selector: `[data-doan-frame="${id}"]` }],
  frame: { id, title: "Login" },
  frameIndex: 0,
  ...extra,
});

const elementSelection = (frameId: string | undefined, selector = "#cta"): SelectionView => ({
  tag: "button",
  path: [
    ...(frameId !== undefined ? [{ label: "section", selector: `[data-doan-frame="${frameId}"]` }] : []),
    { label: "button#cta", selector },
  ],
  ...(frameId !== undefined ? { frame: { id: frameId, title: "Card" }, frameIndex: 1 } : {}),
  element: { selector, html: "<button id='cta'>Save</button>", text: "Save" },
});

const readyState = (over: Partial<SelectionDragInput> = {}): SelectionDragInput => ({
  tool: "select",
  selection: elementSelection("login"),
  picking: false,
  capturing: false,
  reanchor: false,
  markHidden: false,
  altHeld: false,
  spaceHeld: false,
  ...over,
});

describe("canStartSelectionDrag", () => {
  it("allows Select with a selected frame or an element inside a frame", () => {
    expect(canStartSelectionDrag(readyState({ selection: frameSelection("login") }))).toBe(true);
    expect(canStartSelectionDrag(readyState({ selection: elementSelection("login") }))).toBe(true);
  });

  it("allows an element inside a nested frame", () => {
    const nested = elementSelection("inner-card", "[data-doan-frame='inner-card'] > .btn");
    expect(canStartSelectionDrag(readyState({ selection: nested }))).toBe(true);
  });

  it("rejects empty selection, outside-frame selection, and empty frame id", () => {
    expect(canStartSelectionDrag(readyState({ selection: null }))).toBe(false);
    expect(canStartSelectionDrag(readyState({ selection: elementSelection(undefined) }))).toBe(false);
    expect(canStartSelectionDrag(readyState({ selection: elementSelection("") }))).toBe(false);
    expect(canStartSelectionDrag(readyState({ selection: frameSelection("") }))).toBe(false);
  });

  it.each<[string, Partial<SelectionDragInput>]>([
    ["hand tool", { tool: "hand" }],
    ["picker active", { picking: true }],
    ["capture area active", { capturing: true }],
    ["reanchoring after reload", { reanchor: true }],
    ["selection mark hidden", { markHidden: true }],
    ["Alt held (measuring)", { altHeld: true }],
    ["Space held (panning)", { spaceHeld: true }],
  ])("rejects when %s", (_, over) => {
    expect(canStartSelectionDrag(readyState(over))).toBe(false);
  });

  it("allows a multi-selection when at least one item can be a chip, and rejects when none can", () => {
    expect(canStartSelectionDrag(readyState({ selection: elementSelection(undefined), selections: [frameSelection("login"), elementSelection(undefined)] }))).toBe(true);
    expect(canStartSelectionDrag(readyState({ selection: elementSelection(undefined), selections: [elementSelection(undefined), elementSelection("")] }))).toBe(false);
    expect(canStartSelectionDrag(readyState({ selection: null, selections: [] }))).toBe(false);
  });
});

describe("boardPointToApp", () => {
  it.each([
    { name: "50% zoom with positive pan", view: { x: 40, y: 80, scale: 0.5 }, vp: { left: 236, top: 112 }, board: { x: 200, y: 120 } },
    { name: "100% zoom with zero pan", view: { x: 0, y: 0, scale: 1 }, vp: { left: 200, top: 64 }, board: { x: 315, y: 240 } },
    { name: "200% zoom with negative pan", view: { x: -120, y: -45, scale: 2 }, vp: { left: 236, top: 112 }, board: { x: 410.5, y: 225.25 } },
  ])("maps board coordinates to app viewport coordinates at $name", ({ view, vp, board }) => {
    const app = boardPointToApp(board, view, vp);
    const screen = boardToScreen(view, board);
    expect(app).toEqual({ x: vp.left + screen.x, y: vp.top + screen.y });
    // Exact inverse of boardPointAt (screenToBoard after subtracting viewportRect origin).
    const roundTrip = screenToBoard(view, { x: app.x - vp.left, y: app.y - vp.top });
    expect(roundTrip.x).toBeCloseTo(board.x, 10);
    expect(roundTrip.y).toBeCloseTo(board.y, 10);
  });
});

describe("pointerDropAction", () => {
  const anchor: Anchor = { frame: { id: "login" }, element: { selector: "#cta", tag: "button" } };

  it("shows caret bar, copy cursor, and inserts at caret over composer text", () => {
    expect(pointerDropAction(true, true, { take: anchor })).toEqual({
      display: "caret",
      cursor: "copy",
      action: "insertAtCaret",
      reason: null,
    });
  });

  it("hides caret bar, keeps copy cursor, and inserts at current caret over composer padding/tool row", () => {
    expect(pointerDropAction(true, false, { take: anchor })).toEqual({
      display: "card",
      cursor: "copy",
      action: "insertAtCurrent",
      reason: null,
    });
  });

  it("shows refused state with default cursor and reason when composer refuses with a reason", () => {
    const reason = "A message can point at up to 32 places. Remove one to add another.";
    expect(pointerDropAction(true, true, { refused: reason })).toEqual({
      display: "refused",
      cursor: "default",
      action: "none",
      reason,
    });
    expect(pointerDropAction(true, false, { refused: reason })).toEqual({
      display: "refused",
      cursor: "default",
      action: "none",
      reason,
    });
  });

  it("treats silent refusal (refused: null, e.g. wrong canvas) as outside with grabbing cursor", () => {
    expect(pointerDropAction(true, true, { refused: null })).toEqual({
      display: "outside",
      cursor: "grabbing",
      action: "none",
      reason: null,
    });
  });

  it("returns outside with grabbing cursor and no drop outside the composer", () => {
    expect(pointerDropAction(false, false, { take: anchor })).toEqual({
      display: "outside",
      cursor: "grabbing",
      action: "none",
      reason: null,
    });
    expect(pointerDropAction(false, false, { refused: "Read-only" })).toEqual({
      display: "outside",
      cursor: "grabbing",
      action: "none",
      reason: null,
    });
  });
});
