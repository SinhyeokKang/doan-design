import { canvasExportReason } from "./canvasRowMenu";
import type { CanvasTool } from "./canvasTool";
import type { MenuPoint } from "./contextMenu";
import { EXPORT_UNPLAYABLE } from "./prototype/view";
import { playTooltip, sizeBubblePlay, type PlayState } from "./prototypePlay";
import type { SelectionView } from "./selection";

// The board's right-click menu: its items come from app state only, never from a canvas message.

export type BoardMenuItemId = "add" | "zoom" | "play" | "webp" | "prototype";
export interface BoardMenuItem { id: BoardMenuItemId; label: string; reason: string | null }

export interface BoardMenuState extends Omit<PlayState, "selection"> {
  unlisted: boolean;
  // The size bubble's Add to message (bubbleAddAvailability).
  add: { enabled: boolean; reason: string | null };
  // An export of the open canvas running, per kind: one export of each at a time.
  exporting: { webp: boolean; prototype: boolean };
}

export const MULTI_PLAY_REASON = "Select one prototype frame to play it.";
export const MULTI_EXPORT_PROTOTYPE_REASON = "Select one prototype frame to export its prototype.";

function isMarkedFrame(target: SelectionView, layout: BoardMenuState["layout"]): boolean {
  const index = target.frameIndex;
  const own = index === undefined ? undefined : layout?.frames[index];
  return target.element === undefined && own !== undefined && own.id === target.frame?.id && own.prototype !== undefined;
}

// Groups in menu order, separated in the menu. Each unavailable item keeps its place with the reason its own action
// gives elsewhere: the bubble's Add to message and Play, the canvas row's Export…, the prototype window's Export.
export function boardMenuItems(targets: SelectionView | readonly SelectionView[], state: BoardMenuState): BoardMenuItem[][] {
  const list = Array.isArray(targets) ? targets : [targets];
  if (list.length === 0) return [];
  const row = state.open?.row ?? null;
  if (list.length > 1) {
    const marked = list.some(target => isMarkedFrame(target, state.layout));
    const groups: BoardMenuItem[][] = [[
      { id: "add", label: "Add to message", reason: state.add.enabled ? null : state.add.reason },
      { id: "zoom", label: "Zoom to selection", reason: null },
    ]];
    if (marked) groups.push([{ id: "play", label: "Play prototype", reason: MULTI_PLAY_REASON }]);
    const exports: BoardMenuItem[] = [{ id: "webp", label: "Export as WebP…", reason: canvasExportReason(row, state.exporting.webp, state.unlisted) }];
    if (marked) exports.push({ id: "prototype", label: "Export prototype…", reason: canvasExportReason(row, state.exporting.prototype, state.unlisted) ?? MULTI_EXPORT_PROTOTYPE_REASON });
    groups.push(exports);
    return groups;
  }
  const target = list[0]!;
  const play: PlayState = { ...state, selection: target, selections: [target] };
  const marked = isMarkedFrame(target, state.layout);
  const plays = sizeBubblePlay(play);
  const groups: BoardMenuItem[][] = [[
    { id: "add", label: "Add to message", reason: state.add.enabled ? null : state.add.reason },
    { id: "zoom", label: "Zoom to selection", reason: null },
  ]];
  if (marked) groups.push([{ id: "play", label: "Play prototype", reason: plays ? null : playTooltip(play) }]);
  const exports: BoardMenuItem[] = [{ id: "webp", label: "Export as WebP…", reason: canvasExportReason(row, state.exporting.webp, state.unlisted) }];
  if (marked) exports.push({ id: "prototype", label: "Export prototype…", reason: canvasExportReason(row, state.exporting.prototype, state.unlisted) ?? (plays ? null : EXPORT_UNPLAYABLE) });
  groups.push(exports);
  return groups;
}

// Right-clicking inside any selected node keeps the multi-selection.
export function contextKeeps<T>(
  targets: readonly T[],
  hit: T | null,
  contains: (ancestor: T, descendant: T) => boolean = (a, b) => a === b,
): boolean {
  if (hit === null || targets.length === 0) return false;
  return targets.some(target => target === hit || contains(target, hit));
}

// A later cursor reading may no longer be where the right-click was (as a click's focus check, ARCHITECTURE §3).
export const CONTEXT_CURSOR_MS = 500;

export interface ContextOpenState {
  // The canvas page itself, with no modal, locked page or problem overlay over it.
  page: boolean;
  // Another menu, popover or dialog is open.
  overlay: boolean;
  selected: boolean;
  refinding: boolean;
  tool: CanvasTool;
  spaceHeld: boolean;
  picking: boolean;
  capturing: boolean;
  textDragging: boolean;
  labelDragging: boolean;
}
export interface ContextCursor { point: MenuPoint | null; age: number; area: { left: number; top: number; right: number; bottom: number } }

// The board allows the menu now. The keyboard's opening needs only this: its point is computed, not read.
export function contextAllowed(state: ContextOpenState): boolean {
  if (!state.page || state.overlay || !state.selected || state.refinding) return false;
  return !(state.tool === "hand" || state.spaceHeld || state.picking || state.capturing || state.textDragging || state.labelDragging);
}

// A canvas can forge its request, so the menu opens only at a cursor main read inside the canvas area soon after.
export function contextOpens(state: ContextOpenState, cursor: ContextCursor): boolean {
  if (!contextAllowed(state)) return false;
  const { point, area } = cursor;
  if (point === null || cursor.age > CONTEXT_CURSOR_MS) return false;
  return point.x >= area.left && point.x < area.right && point.y >= area.top && point.y < area.bottom;
}

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

// The keyboard's menu: at the selection's start edge, 4 px below its size bubble (or below the selection when no bubble
// is drawn), at the area's bottom when the selection reaches past it; window coordinates.
export function keyboardMenuAt(selected: { left: number; top: number; right: number; bottom: number }, bubbleBottom: number | null, area: { left: number; top: number; right: number; bottom: number }): MenuPoint {
  const x = clamp(selected.left, area.left, area.right);
  if (selected.bottom > area.bottom) return { x, y: area.bottom };
  return { x, y: clamp((bubbleBottom ?? selected.bottom) + 4, area.top, area.bottom) };
}
