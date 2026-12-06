import type { Selection } from "../formats/types";
import type { CanvasRow } from "../main/view";
import type { CanvasRect, LayoutMessage, SelectionMessage, SelectTarget } from "./canvasMessage";
import { sameDocument, type CanvasViewUpdate } from "./canvasView";

// The rect stays in CanvasController so a pan or a scroll never re-renders React.
export type SelectionView = Omit<SelectTarget, "rect">;

export function lastSelection(items: readonly SelectionView[]): SelectionView | null {
  return items.at(-1) ?? null;
}

export function unionRect(rects: readonly CanvasRect[]): CanvasRect | null {
  if (rects.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const rect of rects) {
    if (rect.x < minX) minX = rect.x;
    if (rect.y < minY) minY = rect.y;
    if (rect.x + rect.width > maxX) maxX = rect.x + rect.width;
    if (rect.y + rect.height > maxY) maxY = rect.y + rect.height;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function escapeAction(count: number): "clear" | "select-parent" {
  return count > 1 ? "clear" : "select-parent";
}

export type ReloadToast = "none" | "some" | "all";

export function selectionAfterReload<T, U = T>(list: readonly T[], found: readonly (U | null)[]): { remaining: U[]; toast: ReloadToast } {
  const remaining = found.filter((item): item is U => item !== null);
  if (list.length === 0) return { remaining, toast: "none" };
  if (remaining.length === 0) return { remaining, toast: "all" };
  if (remaining.length < list.length) return { remaining, toast: "some" };
  return { remaining, toast: "none" };
}

export const SELECTION_LOST = "The selection is no longer in the canvas.";
export const SELECTION_CAP_TEXT = "You can select up to 32 at once. Shift-click a selected one to remove it.";

export function selectionLostSomeText(lost: number, total: number): string {
  return lost === 1
    ? `1 of ${total} selected is no longer in the canvas.`
    : `${lost} of ${total} selected are no longer in the canvas.`;
}

export function skippedChipsToast(skipped: number, total: number): string {
  return skipped === 1
    ? `1 of ${total} selected wasn’t added. Only frames and what’s in them can go in a message.`
    : `${skipped} of ${total} selected weren’t added. Only frames and what’s in them can go in a message.`;
}

// A toast, not a board notice: as one it stayed indefinitely and competed with the agent notice at the top centre.
export function noticeToast(previous: string, next: string): string | null {
  return next && next !== previous ? next : null;
}

export interface Expectation {
  href: string | null;
  height: number;
  seq: number;
}

function viewportCurrent(expected: Expectation, viewport: number): boolean {
  // 1px: the same rule as layoutHeight.
  return Math.abs(viewport - expected.height) <= 1;
}

// A message older than the last command the renderer sent is dropped. A rect measured at another iframe height is
// stale; a select still counts and its rect follows with the next layout.
export function acceptSelectionMessage(expected: Expectation, message: SelectionMessage): "drop" | "apply" | "applyWithoutRect" {
  if (expected.href === null || !sameDocument(expected.href, message.href)) return "drop";
  // A key is the person's intent whatever the canvas was doing.
  if (message.type === "key") return "apply";
  if (message.seq < expected.seq) return "drop";
  if (message.type === "clear" || viewportCurrent(expected, message.viewport)) return "apply";
  if (message.type === "hover") return "drop";
  if (message.refused !== undefined) return "apply";
  return message.targets.length === 0 ? "apply" : "applyWithoutRect";
}

// undefined: nothing to apply. null: the script lost the element.
export function selectedFromLayout(expected: Expectation, layout: LayoutMessage): CanvasRect | null | undefined {
  if (layout.selected === undefined || layout.seq === undefined || layout.seq < expected.seq) return undefined;
  if (layout.selected === null) return null;
  return viewportCurrent(expected, layout.viewport) ? layout.selected : undefined;
}

// undefined: nothing to apply. null: all selected elements were lost.
export function selectedRectsFromLayout(expected: Expectation, layout: LayoutMessage): CanvasRect[] | null | undefined {
  if (layout.selectedRects === undefined || layout.seq === undefined || layout.seq < expected.seq) return undefined;
  if (layout.selectedRects.length === 0) return null;
  return viewportCurrent(expected, layout.viewport) ? layout.selectedRects : undefined;
}

export type SelectionTrigger =
  | { kind: "reload"; idChanged?: boolean }
  | { kind: "moved" | "resize" | "none" | "errorLine" | "loadFailed" | "anchorLost" | "unlisted" | "otherCanvas" }
  | { kind: "clear"; reason: Extract<CanvasViewUpdate, { kind: "clear" }>["reason"] };

// A move is the same canvas reloaded at another path; a new id at the same path is another canvas.
export function selectionAfter(trigger: SelectionTrigger): { keep: boolean; mark: boolean; notice: boolean } {
  switch (trigger.kind) {
    case "reload": return trigger.idChanged ? { keep: false, mark: false, notice: false } : { keep: true, mark: false, notice: false };
    case "moved": return { keep: true, mark: false, notice: false };
    case "resize":
    case "none":
    case "errorLine": return { keep: true, mark: true, notice: false };
    case "anchorLost": return { keep: false, mark: false, notice: true };
    case "loadFailed":
    case "unlisted":
    case "otherCanvas":
    case "clear": return { keep: false, mark: false, notice: false };
  }
}

// root and canvas come from renderer state, never from the canvas; only app-socket selection schema fields go to main.
export function mainSelection(open: { folder: string; canvas: string; row: Pick<CanvasRow, "id"> }, view: SelectionView): Selection {
  const selection: Selection = { root: open.folder, canvas: { path: open.canvas } };
  if (open.row.id) selection.canvas.id = open.row.id;
  if (view.frame) selection.frame = view.frame.title === undefined ? { id: view.frame.id } : { id: view.frame.id, title: view.frame.title };
  if (view.element) selection.element = view.element;
  return selection;
}

// Without a selection or one being found, Esc and a blank click change nothing: no draft prompt, no preventDefault.
export function shouldGuardEscape(
  selection: SelectionView | readonly SelectionView[] | null,
  reanchor: AnchorRequest | readonly AnchorRequest[] | null,
): boolean {
  const hasSelection = Array.isArray(selection) ? selection.length > 0 : selection !== null;
  const hasReanchor = Array.isArray(reanchor) ? reanchor.length > 0 : reanchor !== null;
  return hasSelection || hasReanchor;
}

export interface AnchorRequest {
  frame?: string;
  doanId?: string;
  selector?: string;
}

export function anchorRequest(view: SelectionView): AnchorRequest {
  if (view.element) return view.element.doanId === undefined ? { selector: view.element.selector } : { doanId: view.element.doanId, selector: view.element.selector };
  const request: AnchorRequest = {};
  if (view.frame) request.frame = view.frame.id;
  const own = view.path.at(-1);
  if (own) request.selector = own.selector;
  return request;
}

export function anchorRequests(views: readonly SelectionView[]): AnchorRequest[] {
  return views.map(anchorRequest);
}

// Up to two decimals, trailing zeros dropped.
export function canvasPx(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export function sizeLabel(rect: CanvasRect): string {
  return `${canvasPx(rect.width)} × ${canvasPx(rect.height)}`;
}

// Esc in a text field belongs to the field.
export function editableTarget(target: unknown): boolean {
  if (typeof target !== "object" || target === null || !("tagName" in target)) return false;
  const { tagName } = target;
  return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT" || ("isContentEditable" in target && target.isContentEditable === true);
}
