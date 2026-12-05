import type { FolderEntry } from "../main/view";
import { groupProjects } from "./homeCards";

const lastCommon = (all: readonly FolderEntry[]) => new Map(all.flatMap(entry => entry.lastCommon ? [[entry.path, entry.lastCommon]] : []));

// `slot` is a place among the shown cards (`visibleKeys`): before card `slot`, or the end at its length. The order is
// built from every saved root, hidden auto-registered worktrees included, so they move with their project.
export function moveProject(all: readonly FolderEntry[], visibleKeys: readonly string[], fromKey: string, slot: number): string[] {
  const order = all.map(entry => entry.path);
  const from = visibleKeys.indexOf(fromKey);
  if (from === -1 || slot === from || slot === from + 1) return order;
  const cards = groupProjects(all, lastCommon(all));
  const moving = cards.find(card => card.key === fromKey)?.rows.map(row => row.path) ?? [];
  if (!moving.length) return order;
  const rest = order.filter(path => !moving.includes(path));
  const anchorKey = visibleKeys[slot];
  const anchor = anchorKey === undefined ? undefined : cards.find(card => card.key === anchorKey)?.rows[0]?.path;
  const at = anchor === undefined ? rest.length : rest.indexOf(anchor);
  return [...rest.slice(0, at), ...moving, ...rest.slice(at)];
}

interface Span { top: number; bottom: number }

// `blocks`: each shown project's row with its open child rows, in client coordinates. A place shows only where its
// edge is in `view` (the sidebar's scrolled area); null hides the line, and auto-scroll brings the edge in.
export function projectDropSlot(pointer: { x: number; y: number }, column: Span & { left: number; right: number }, view: Span, blocks: readonly Span[], from: number): number | null {
  if (pointer.x < column.left || pointer.x > column.right || pointer.y < column.top || pointer.y > column.bottom || !blocks.length) return null;
  const edge = (slot: number) => slot < blocks.length ? blocks[slot]!.top : blocks[blocks.length - 1]!.bottom;
  const shown = (slot: number) => edge(slot) >= view.top && edge(slot) <= view.bottom;
  let slot: number | null = blocks.findIndex(block => pointer.y < block.bottom);
  if (slot === -1) slot = blocks.length;
  else if (pointer.y >= blocks[slot]!.top) {
    const block = blocks[slot]!, before = shown(slot), after = shown(slot + 1);
    slot = before && after ? (pointer.y < (block.top + block.bottom) / 2 ? slot : slot + 1) : before ? slot : after ? slot + 1 : null;
  }
  if (slot === null || !shown(slot) || slot === from || slot === from + 1) return null;
  return slot;
}

export type DragState =
  | { phase: "idle" }
  | { phase: "pressed" | "dragging"; key: string; pointerId: number; x: number; y: number; keys: readonly string[] };
export type DragEvent =
  // `keys`: the shown project keys; `onControl`: the press is on the chevron, worktree switch or menu button.
  | { type: "press"; key: string; pointerId: number; x: number; y: number; button: number; ctrlKey: boolean; onControl: boolean; menuOpen: boolean; keys: readonly string[]; locked: boolean; settled: boolean }
  | { type: "move"; pointerId: number; x: number; y: number; buttons: number }
  | { type: "release"; pointerId: number }
  | { type: "cancel"; reason: "escape" | "lostCapture" | "blur" | "hideSidebar" | "lock" | "collapseAll" }
  | { type: "projects"; keys: readonly string[] };
export interface DragStep { state: DragState; outcome: "none" | "click" | "start" | "drop" | "cancel"; key?: string; suppressClick: boolean }

export const IDLE: DragState = { phase: "idle" };
const THRESHOLD = 4;

// A started drag always ends with its click suppressed, so dropping in place or cancelling never acts as a row click.
export function projectDrag(state: DragState, event: DragEvent): DragStep {
  const stay: DragStep = { state, outcome: "none", suppressClick: false };
  const cancel: DragStep = { state: IDLE, outcome: "cancel", suppressClick: state.phase === "dragging" };
  switch (event.type) {
    case "press": {
      // A release Chrome never delivered leaves the earlier drag behind; the next press ends it.
      if (state.phase !== "idle") return cancel;
      if (event.button !== 0 || event.ctrlKey || event.onControl || event.menuOpen || event.keys.length < 2 || event.locked || !event.settled) return stay;
      return { state: { phase: "pressed", key: event.key, pointerId: event.pointerId, x: event.x, y: event.y, keys: event.keys }, outcome: "none", suppressClick: false };
    }
    case "move":
      if (state.phase === "idle" || event.pointerId !== state.pointerId) return stay;
      if ((event.buttons & 1) === 0) return cancel;
      if (state.phase === "pressed" && Math.hypot(event.x - state.x, event.y - state.y) > THRESHOLD) return { state: { ...state, phase: "dragging" }, outcome: "start", suppressClick: false };
      return stay;
    case "release":
      if (state.phase === "idle" || event.pointerId !== state.pointerId) return stay;
      return state.phase === "pressed" ? { state: IDLE, outcome: "click", suppressClick: false } : { state: IDLE, outcome: "drop", key: state.key, suppressClick: true };
    case "cancel":
      return state.phase === "idle" ? stay : cancel;
    case "projects": {
      if (state.phase === "idle") return stay;
      const same = event.keys.length === state.keys.length && state.keys.every(key => event.keys.includes(key));
      return same ? stay : cancel;
    }
  }
}

// As groupRoots: a reading root without a last project key may still join any card.
export function cardsSettled(all: readonly FolderEntry[]): boolean {
  return !all.some(entry => entry.kind === "loading" && !entry.lastCommon);
}
