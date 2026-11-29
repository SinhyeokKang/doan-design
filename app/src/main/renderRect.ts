import { MAX_FRAME_BOTTOM, type Rect, type Size } from "./thumbnailRect";

export interface Outsets { top: number; right: number; bottom: number; left: number }
// The target's border box in document CSS px, and how far its own outer box-shadow and outline paint past it.
export interface Measured extends Rect { outsets: Outsets }
// One capture of a target taller than a band: the iframe moves up by `shift` so the band starts at the host viewport's
// top, the viewport takes `viewportHeight`, and the capture at `clipY` is drawn at `drawY` device px in the image.
export interface Band { shift: number; viewportHeight: number; clipY: number; height: number; drawY: number }
export type RenderArea =
  | { kind: "area"; clip: Rect; width: number; height: number; bands: Band[] }
  | { kind: "target_empty" }
  | { kind: "target_too_large" };

// A side of a WebP holds at most 16,383 px, so at 2× a target's side holds at most this many CSS px.
export const WEBP_SIDE_LIMIT = 8191;
// A larger single capture can come back partly empty with no error (tile memory); 1,000 CSS px bands stitch whole.
export const BAND_HEIGHT = 1000;
// "x y width height outlineWidth outlineOffset", a newline, then the computed box-shadow.
const MAX_MEASURE_LENGTH = 2048;
const MAX_HEIGHT_LENGTH = 32;
const NONE: Outsets = { top: 0, right: 0, bottom: 0, left: 0 };

const widest = (a: Outsets, b: Outsets): Outsets =>
  ({ top: Math.max(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom), left: Math.max(a.left, b.left) });

// Chrome's computed box-shadow: comma-separated shadows of a colour and px lengths (x, y, blur, spread), `inset` last.
// Each paints blur + spread past the box, moved by its offsets.
export function shadowOutsets(boxShadow: string): Outsets {
  let out = NONE;
  for (const shadow of boxShadow.split(/,(?![^(]*\))/)) {
    if (/\binset\b/.test(shadow)) continue;
    const lengths = (shadow.replace(/[a-z-]+\([^()]*\)/gi, " ").match(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?px/gi) ?? []).map(parseFloat);
    if (lengths.length < 2) continue;
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    const reach = Math.max(0, blur) + spread;
    out = widest(out, { top: Math.max(0, reach - y), right: Math.max(0, reach + x), bottom: Math.max(0, reach + y), left: Math.max(0, reach - x) });
  }
  return out;
}

// The canvas can forge this answer; a measurement only bounds what main captures from its own window.
export function parseMeasure(answer: unknown): Measured | null {
  if (typeof answer !== "string" || answer.length > MAX_MEASURE_LENGTH) return null;
  const cut = answer.indexOf("\n");
  if (cut < 0) return null;
  const fields = answer.slice(0, cut).split(" ");
  if (fields.length !== 6 || fields.includes("")) return null;
  const [x = 0, y = 0, width = 0, height = 0, outlineWidth = 0, outlineOffset = 0] = fields.map(Number);
  if (![x, y, width, height, outlineWidth, outlineOffset].every(Number.isFinite) || width < 0 || height < 0 || outlineWidth < 0) return null;
  const outline = outlineWidth > 0 ? Math.max(0, outlineWidth + outlineOffset) : 0;
  return { x, y, width, height, outsets: widest(shadowOutsets(answer.slice(cut + 1)), { top: outline, right: outline, bottom: outline, left: outline }) };
}

// The canvas document's height for the render iframe, capped as the board caps its own.
export function parseDocumentHeight(answer: unknown): number | null {
  if (typeof answer !== "string" || answer.length > MAX_HEIGHT_LENGTH || !/^\d+(\.\d+)?$/.test(answer)) return null;
  const height = Number(answer);
  return height > 0 ? Math.min(height, MAX_FRAME_BOTTOM) : null;
}

// The capture rectangle for a measured target: widened by its outsets, cut to the canvas (`bounds`, what the board
// shows), checked against `limit` CSS px a side, snapped outward to device pixels and split into bands.
export function renderRect(rect: Measured, scale: number, limit: number, bounds: Size): RenderArea {
  const { x, y, width, height, outsets } = rect;
  if (![x, y, width, height, outsets.top, outsets.right, outsets.bottom, outsets.left].every(Number.isFinite) || width <= 0 || height <= 0) return { kind: "target_empty" };
  const left = Math.max(0, x - outsets.left), top = Math.max(0, y - outsets.top);
  const right = Math.min(bounds.width, x + width + outsets.right), bottom = Math.min(bounds.height, y + height + outsets.bottom);
  if (right <= left || bottom <= top) return { kind: "target_empty" };
  if (right - left > limit || bottom - top > limit) return { kind: "target_too_large" };
  const snap = (value: number, round: (n: number) => number) => round(value * scale) / scale;
  const clip = { x: snap(left, Math.floor), y: snap(top, Math.floor), width: 0, height: 0 };
  clip.width = snap(right, Math.ceil) - clip.x;
  clip.height = snap(bottom, Math.ceil) - clip.y;
  const bands: Band[] = [];
  for (let offset = 0; offset < clip.height; offset += BAND_HEIGHT) {
    const bandHeight = Math.min(BAND_HEIGHT, clip.height - offset), at = clip.y + offset, shift = Math.floor(at);
    bands.push({ shift, viewportHeight: Math.ceil(at - shift + bandHeight), clipY: at - shift, height: bandHeight, drawY: Math.round(offset * scale) });
  }
  return { kind: "area", clip, width: Math.round(clip.width * scale), height: Math.round(clip.height * scale), bands };
}
