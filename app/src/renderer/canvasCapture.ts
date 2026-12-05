import { READ_ONLY_REASON, type CanvasLoad, type Rect } from "./canvasPicker";
import { MAX_ATTACHMENTS } from "./homeComposer";
import type { Point } from "./viewport";

// Main checks the same minimum on `attachments:capture`, so a smaller area never leaves the renderer.
export const MIN_CAPTURE = 8;

export const CAPTURE_UNAVAILABLE = "Capture area isn’t available while the canvas can’t be shown.";
export const CAPTURE_LIMIT = `Only ${MAX_ATTACHMENTS} attachments can be added. Remove one to add another.`;

// null for a click or an area under MIN_CAPTURE on either side once clipped.
export function captureRect(start: Point, end: Point, bounds: { width: number; height: number }): Rect | null {
  if (![start.x, start.y, end.x, end.y].every(Number.isFinite)) return null;
  const clip = (value: number, size: number) => Math.round(Math.min(Math.max(value, 0), size));
  const left = clip(Math.min(start.x, end.x), bounds.width), right = clip(Math.max(start.x, end.x), bounds.width);
  const top = clip(Math.min(start.y, end.y), bounds.height), bottom = clip(Math.max(start.y, end.y), bounds.height);
  if (right - left < MIN_CAPTURE || bottom - top < MIN_CAPTURE) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// readOnly: the shown conversation can't continue, described by its notice's first sentence. First match wins.
export function captureAvailability(input: { canvas: CanvasLoad; composer: string | null; readOnly: { description: string } | null; attachments: number }): { enabled: boolean; reason: string | null; description?: string } {
  if (input.canvas !== "loaded") return { enabled: false, reason: CAPTURE_UNAVAILABLE };
  if (input.composer !== null) return { enabled: false, reason: input.composer };
  if (input.readOnly) return { enabled: false, reason: READ_ONLY_REASON, description: input.readOnly.description };
  if (input.attachments >= MAX_ATTACHMENTS) return { enabled: false, reason: CAPTURE_LIMIT };
  return { enabled: true, reason: null };
}
