import { LIMITS } from "../main/conversation/messageText";
import type { Anchor } from "../main/conversation/types";
import type { SelectTarget } from "./canvasMessage";

export const PICKER_UNAVAILABLE = "Pick from canvas isn’t available while the canvas can’t be shown.";
// What a tool that adds to the message (Pick from canvas, Capture area, Add to message) says while the shown
// conversation can't continue.
export const READ_ONLY_REASON = "This conversation can’t continue.";
export const ANCHOR_LIMIT_TEXT = `A message can point at up to ${LIMITS.anchors} places. Remove one to add another.`;

export type CanvasLoad = "loaded" | "loading" | "failed" | "noWidth" | "unlisted";

// `chips`: the different places the draft already points at. A disabled control keeps its reason as a tooltip.
// readOnly: the shown conversation can't continue, so nothing can be added to it; its notice's first sentence describes
// the reason.
export function pickerAvailability(composer: string | null, canvas: CanvasLoad, chips: number, readOnly: { description: string } | null = null): { enabled: boolean; reason: string | null; description?: string } {
  if (canvas !== "loaded") return { enabled: false, reason: PICKER_UNAVAILABLE };
  if (composer !== null) return { enabled: false, reason: composer };
  if (readOnly) return { enabled: false, reason: READ_ONLY_REASON, description: readOnly.description };
  if (chips >= LIMITS.anchors) return { enabled: false, reason: ANCHOR_LIMIT_TEXT };
  return { enabled: true, reason: null };
}

// The Picker's canvas reason names that other button, so the bubble says it in its own words.
export const ADD_TO_MESSAGE_CAPTURING = "Finish or cancel the capture first.";
export const ADD_TO_MESSAGE_OUTSIDE_FRAMES = "Only frames and what’s in them can go in a message.";
export const ADD_TO_MESSAGE_UNAVAILABLE = "Add to message isn’t available while the canvas can’t be shown.";

export function bubbleAddAvailability(input: { capturing: boolean; anchor: Anchor | null; picker: { enabled: boolean; reason: string | null; description?: string }; unlisted: string | null }): { enabled: boolean; reason: string | null; description?: string } {
  if (input.capturing) return { enabled: false, reason: ADD_TO_MESSAGE_CAPTURING };
  // A pick never makes a chip of what is outside every frame (receivePicked), so neither does the bubble.
  if (!input.anchor?.frame) return { enabled: false, reason: ADD_TO_MESSAGE_OUTSIDE_FRAMES };
  if (input.picker.enabled) return { enabled: true, reason: null };
  if (input.picker.reason === PICKER_UNAVAILABLE) return { enabled: false, reason: input.unlisted ?? ADD_TO_MESSAGE_UNAVAILABLE };
  return { enabled: false, reason: input.picker.reason, ...(input.picker.description ? { description: input.picker.description } : {}) };
}

export interface Rect { x: number; y: number; width: number; height: number }
export interface PickFrame extends Rect { id: string; title?: string }

const inside = (p: { x: number; y: number }, r: Rect) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.width && p.y <= r.y + r.height;

// Outside every frame there is no anchor: board coordinates are the app's own layout, which an agent cannot relate to
// the HTML.
export function pointAnchor(click: { x: number; y: number }, frames: readonly PickFrame[]): Anchor | null {
  if (!Number.isFinite(click.x) || !Number.isFinite(click.y)) return null;
  let best: PickFrame | null = null;
  for (const frame of frames) {
    if (![frame.x, frame.y, frame.width, frame.height].every(Number.isFinite) || !inside(click, frame)) continue;
    // The smallest frame holding the click is the innermost; a later frame wins a tie, as it draws on top.
    if (!best || frame.width * frame.height <= best.width * best.height) best = frame;
  }
  // Main refuses an empty frame id (validAnchor), so such a frame is outside every frame.
  if (!best?.id) return null;
  const dx = Math.round(click.x - best.x), dy = Math.round(click.y - best.y);
  return { frame: { id: best.id, ...(best.title ? { title: best.title } : {}) }, point: { frameId: best.id, dx, dy } };
}

// Only what an agent can find in the HTML. An empty frame id counts as no frame, as in pointAnchor.
export function targetAnchor(target: Omit<SelectTarget, "rect">): Anchor | null {
  const frame = target.frame?.id && { id: target.frame.id, ...(target.frame.title === undefined ? {} : { title: target.frame.title }) };
  if (!target.element) return frame ? { frame } : null;
  const { doanId, selector, text } = target.element;
  const element = { ...(doanId === undefined ? {} : { doanId }), selector, ...(text === undefined ? {} : { text }), tag: target.tag };
  return frame ? { frame, element } : { element };
}

export interface ChipReply {
  candidates: { doanId?: readonly string[]; selector?: readonly string[] | null; frame?: readonly string[] };
  // `clip`: what the node's clipping ancestors let show (canvasMessage's PinGeometry).
  rects: ReadonlyMap<string, Rect & { clip?: Rect }>;
}
export type ChipTarget =
  | { kind: "unavailable" }
  | { kind: "missing" }
  | { kind: "node"; node: string; rect: Rect; hidden?: true }
  | { kind: "point"; node: string; x: number; y: number };

const unique = (nodes: readonly string[] | null | undefined) => (nodes?.length === 1 ? nodes[0]! : null);

// What Locate centres on and outlines (POSTMORTEM 2026-11-19). A target that shows nothing (fully clipped by ancestors,
// display:none, opacity:0 or visibility:hidden) keeps its own box and is marked hidden for a dashed outline.
function shownRect({ clip, ...rect }: Rect & { clip?: Rect }): { rect: Rect; hidden: boolean } {
  if (clip === undefined) return { rect, hidden: false };
  const x = Math.max(rect.x, clip.x), y = Math.max(rect.y, clip.y);
  const width = Math.min(rect.x + rect.width, clip.x + clip.width) - x, height = Math.min(rect.y + rect.height, clip.y + clip.height) - y;
  return width > 0 && height > 0 ? { rect: { x, y, width, height }, hidden: false } : { rect, hidden: true };
}

// reply null: locate is disabled. A point goes missing once its frame is gone.
export function resolveChipTarget(anchor: Anchor, reply: ChipReply | null): ChipTarget {
  if (!reply) return { kind: "unavailable" };
  if (anchor.element) {
    const node = (anchor.element.doanId ? unique(reply.candidates.doanId) : null) ?? unique(reply.candidates.selector);
    const rect = node === null ? undefined : reply.rects.get(node);
    if (node === null || !rect) return { kind: "missing" };
    const shown = shownRect(rect);
    return { kind: "node", node, rect: shown.rect, ...(shown.hidden ? { hidden: true as const } : {}) };
  }
  const node = unique(reply.candidates.frame);
  const rect = node === null ? undefined : reply.rects.get(node);
  if (node === null || !rect) return { kind: "missing" };
  if (anchor.point) return { kind: "point", node, x: rect.x + anchor.point.dx, y: rect.y + anchor.point.dy };
  if (!anchor.frame) return { kind: "missing" };
  const shown = shownRect(rect);
  return { kind: "node", node, rect: shown.rect, ...(shown.hidden ? { hidden: true as const } : {}) };
}
