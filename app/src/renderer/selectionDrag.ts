import type { Anchor } from "../main/conversation/types";
import { targetAnchor } from "./canvasPicker";
import type { SelectionView } from "./selection";
import { boardToScreen, type Point, type View } from "./viewport";

export interface SelectionDragInput {
  tool: "select" | "hand";
  selection: SelectionView | null;
  selections?: readonly SelectionView[];
  picking: boolean;
  capturing: boolean;
  reanchor: boolean;
  markHidden: boolean;
  altHeld: boolean;
  spaceHeld: boolean;
}

export function canStartSelectionDrag(state: SelectionDragInput): boolean {
  if (state.tool !== "select") return false;
  if (state.picking || state.capturing || state.reanchor || state.markHidden || state.altHeld || state.spaceHeld) return false;
  if (state.selections !== undefined) return state.selections.some(item => targetAnchor(item)?.frame !== undefined);
  if (state.selection === null) return false;
  return targetAnchor(state.selection)?.frame !== undefined;
}

export function boardPointToApp(point: Point, view: View, viewportRect: { left: number; top: number }): Point {
  const screen = boardToScreen(view, point);
  return { x: viewportRect.left + screen.x, y: viewportRect.top + screen.y };
}

export type PointerDragCursor = "grabbing" | "copy" | "default";

export interface PointerDropDecision {
  display: "caret" | "card" | "refused" | "outside";
  cursor: PointerDragCursor;
  action: "insertAtCaret" | "insertAtCurrent" | "none";
  reason: string | null;
}

export function pointerDropAction(
  overComposer: boolean,
  overText: boolean,
  decision: { take: Anchor } | { take: readonly Anchor[] } | { refused: string | null },
): PointerDropDecision {
  if (!overComposer) return { display: "outside", cursor: "grabbing", action: "none", reason: null };
  if ("refused" in decision) {
    if (decision.refused === null) return { display: "outside", cursor: "grabbing", action: "none", reason: null };
    return { display: "refused", cursor: "default", action: "none", reason: decision.refused };
  }
  return overText
    ? { display: "caret", cursor: "copy", action: "insertAtCaret", reason: null }
    : { display: "card", cursor: "copy", action: "insertAtCurrent", reason: null };
}
