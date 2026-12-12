import type { CanvasRect } from "./canvasMessage";
import { FIT_INSET } from "./viewport";
import { OTHER_MODIFIER, PRIMARY } from "./windowPlatform";

export const FIND_EMPTY_REASON = "Type text to find.";
export const FIND_NONE_REASON = "No results.";
// Space kept between a match and the chrome it must clear.
const CHROME_GAP = 8;

// A request to the open bar: ⌘F (0) focuses and selects its text, ⌘G (1) and ⇧⌘G (-1) step. `seq` tells repeats apart.
export interface FindAsk { seq: number; step: 0 | 1 | -1 }
export type FindMenuAction = { kind: "open" | "ask"; step: 0 | 1 | -1 } | null;

// The find bar follows the canvas ID like the rest of the app: moving a canvas keeps it open; another ID at the same path closes it.
export function findHostKey(open: { folder: string; canvas: string; row: { id?: string } } | null): string | null {
  if (open === null) return null;
  return open.row.id ? JSON.stringify([open.folder, "id", open.row.id]) : JSON.stringify([open.folder, "path", open.canvas]);
}

export function findAllowed(state: { canvasPage: boolean; covered: boolean; modal: boolean; overlay: boolean; picking: boolean; capturing: boolean }): boolean {
  return state.canvasPage && !state.covered && !state.modal && !state.overlay && !state.picking && !state.capturing;
}

export interface SelectionHistoryAllowedInput {
  canvasPage: boolean;
  covered: boolean;
  modal: boolean;
  overlay: boolean;
  picking: boolean;
  capturing: boolean;
  tool: "select" | "hand";
  spaceDragging: boolean;
  textDragging: boolean;
  labelDragging: boolean;
  selectionDragging: boolean;
  reanchoring: boolean;
  pageLocked: boolean;
}

export function selectionHistoryAllowed(state: SelectionHistoryAllowedInput): boolean {
  return findAllowed(state)
    && state.tool === "select"
    && !state.spaceDragging
    && !state.textDragging
    && !state.labelDragging
    && !state.selectionDragging
    && !state.reanchoring
    && !state.pageLocked;
}

// ⌘F, ⌘G and ⇧⌘G search the area the person touched last (a click, scroll or key): the document only while the
// documents panel shows one, else the board.
export type FindTarget = "canvas" | "document";
export function findTarget(touched: FindTarget, documentShown: boolean): FindTarget {
  return touched === "document" && documentShown ? "document" : "canvas";
}

// A closed bar reopens for ⌘G only with a remembered query.
export function findMenuAction(name: "find" | "findNext" | "findPrevious", context: { allowed: boolean; open: boolean; remembered: string }): FindMenuAction {
  if (!context.allowed) return null;
  const step = name === "find" ? 0 : name === "findNext" ? 1 : -1;
  if (context.open) return { kind: "ask", step };
  if (step !== 0 && context.remembered.trim() === "") return null;
  return { kind: "open", step };
}

export type FindKey = "next" | "previous" | "select" | "close";

// Keys an IME is composing with are the IME's.
export function findKey(event: Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey" | "isComposing" | "keyCode">): FindKey | null {
  if (event.isComposing || event.keyCode === 229) return null;
  if (event.key === "Escape") return "close";
  if (event.key !== "Enter" || event[OTHER_MODIFIER] || event.altKey) return null;
  if (event[PRIMARY]) return "select";
  return event.shiftKey ? "previous" : "next";
}

// `total` null: no settled result for the typed text yet, so the buttons run the find.
export function findStepReason(value: string, total: number | null): string | null {
  if (value.trim() === "") return FIND_EMPTY_REASON;
  return total === 0 ? FIND_NONE_REASON : null;
}

// Canvas-area px a match is brought into: the fit inset, under the bar and the top column, over the tools.
export function findSafeArea(area: { width: number; height: number }, chrome: { bar: CanvasRect | null; top: CanvasRect | null; bottom: CanvasRect | null }): CanvasRect {
  const left = FIT_INSET.left, right = area.width - FIT_INSET.right;
  const top = Math.max(FIT_INSET.top, ...[chrome.bar, chrome.top].flatMap(rect => rect === null ? [] : [rect.y + rect.height + CHROME_GAP]));
  const bottom = Math.min(area.height - FIT_INSET.bottom, ...(chrome.bottom === null ? [] : [chrome.bottom.y - CHROME_GAP]));
  if (right <= left || bottom <= top) return { x: 0, y: 0, width: area.width, height: area.height };
  return { x: left, y: top, width: right - left, height: bottom - top };
}
