import { MAX_FRAME_BOTTOM, type Rect, type Size } from "./thumbnailRect";

export interface Outsets { top: number; right: number; bottom: number; left: number }
// The target's border box in the iframe's viewport CSS px, and how far its own outer box-shadow and outline paint past
// it in the same space.
export interface Measured extends Rect { outsets: Outsets }
// One capture of a target taller than a band: the iframe moves up by `shift` so the band starts at the host viewport's
// top, the viewport takes `viewportHeight`, and the capture at `clipY` is drawn at `drawY` device px in the image.
export interface Band { shift: number; viewportHeight: number; clipY: number; height: number; drawY: number }
// `width`×`height` device px hold the target's whole rectangle; `clip` is the part of it inside the canvas, the only part
// the iframe paints. The iframe moves left by `shiftX` so the host viewport is `viewportWidth` wide around the target,
// and the clip captured at `clipX` is drawn at `drawX` device px. What lies outside the canvas stays transparent.
export type RenderArea =
  | { kind: "area"; width: number; height: number; clip: Rect; shiftX: number; clipX: number; viewportWidth: number; drawX: number; bands: Band[] }
  | { kind: "target_empty" }
  | { kind: "target_too_large" };

// A side of a WebP holds at most 16,383 px, so at 2× a target's side holds at most this many CSS px.
export const WEBP_SIDE_LIMIT = 8191;
// One side of a check tile: the largest square Claude Code sends unshrunk (2,576 px long side, 4,784 28 px patches);
// Codex keeps larger. Measurements and sources: ARCHITECTURE §3 'Frame and element WebP rendering'.
export const CHECK_TILE = 1932;
// A larger single capture can come back partly empty with no error (tile memory); 1,000 CSS px bands stitch whole.
export const BAND_HEIGHT = 1000;
// Twelve numbers, a newline, then the computed box-shadow. The canvas script refuses a longer shadow or answer before
// answering (renderWindow.ts prepareScript); main checks the whole answer again.
export const MAX_MEASURE_LENGTH = 2048;
export const MAX_SHADOW_LENGTH = 1792;
// "height", a newline, then the root's computed color-scheme.
const MAX_DOCUMENT_LENGTH = 128;
const NONE: Outsets = { top: 0, right: 0, bottom: 0, left: 0 };
const SCHEME_WORDS = new Set(["normal", "light", "dark", "only"]);

const widest = (a: Outsets, b: Outsets): Outsets =>
  ({ top: Math.max(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom), left: Math.max(a.left, b.left) });

// Chrome's computed box-shadow: comma-separated shadows of a colour and px lengths (x, y, blur, spread), `inset` last.
// Each paints blur + spread past the box, moved by its offsets.
export function shadowOutsets(boxShadow: string): Outsets {
  let out = NONE;
  for (const shadow of boxShadow.split(/,(?![^(]*\))/)) {
    if (/\binset\b/.test(shadow)) continue;
    const lengths = (shadow.replace(/[a-z-]+\([^()]*\)/gi, " ").match(/-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?px/gi) ?? []).map(parseFloat);
    if (lengths.length < 2) continue;
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    const reach = Math.max(0, blur) + spread;
    out = widest(out, { top: Math.max(0, reach - y), right: Math.max(0, reach + x), bottom: Math.max(0, reach + y), left: Math.max(0, reach - x) });
  }
  return out;
}

// The canvas can forge this answer; a measurement only bounds what main captures from its own window. The answer is
// "x y width height outlineWidth outlineOffset a b c d localWidth localHeight": the box on screen, the outline, the
// accumulated linear transform from the target's own box to the screen and that own box's size. The own box with its
// shadow and outline is projected through the transform; when the transform does not account for the box on screen,
// every side gets the largest outset at the transform's largest stretch.
export function parseMeasure(answer: unknown): Measured | null {
  if (typeof answer !== "string" || answer.length > MAX_MEASURE_LENGTH) return null;
  const cut = answer.indexOf("\n");
  if (cut < 0) return null;
  const fields = answer.slice(0, cut).split(" ");
  if (fields.length !== 12 || fields.includes("")) return null;
  const values = fields.map(Number);
  if (!values.every(Number.isFinite)) return null;
  const [x = 0, y = 0, width = 0, height = 0, outlineWidth = 0, outlineOffset = 0, a = 0, b = 0, c = 0, d = 0, localWidth = 0, localHeight = 0] = values;
  // No floor on the transform: a tiny scale is a real target, and one squashed to nothing measures 0 (target_empty).
  if (width < 0 || height < 0 || outlineWidth < 0 || localWidth < 0 || localHeight < 0) return null;
  const outline = outlineWidth > 0 ? Math.max(0, outlineWidth + outlineOffset) : 0;
  const own = widest(shadowOutsets(answer.slice(cut + 1)), { top: outline, right: outline, bottom: outline, left: outline });
  if (a === 1 && b === 0 && c === 0 && d === 1) return { x, y, width, height, outsets: own };
  const bounds = (left: number, top: number, right: number, bottom: number) => {
    const xs = [a * left + c * top, a * right + c * top, a * right + c * bottom, a * left + c * bottom];
    const ys = [b * left + d * top, b * right + d * top, b * right + d * bottom, b * left + d * bottom];
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  };
  const box = bounds(0, 0, localWidth, localHeight);
  const tolerance = Math.max(1, 0.02 * Math.max(width, height));
  if (Math.abs(box.maxX - box.minX - width) > tolerance || Math.abs(box.maxY - box.minY - height) > tolerance) {
    const sum = a * a + b * b + c * c + d * d, det = a * d - b * c;
    const stretch = Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2);
    const pad = Math.max(own.top, own.right, own.bottom, own.left) * stretch;
    return { x, y, width, height, outsets: { top: pad, right: pad, bottom: pad, left: pad } };
  }
  // Both boxes in the same space, so the own size's rounding (offsetWidth) cancels out of every side.
  const ink = bounds(-own.left, -own.top, localWidth + own.right, localHeight + own.bottom);
  return {
    x, y, width, height,
    outsets: { left: Math.max(0, box.minX - ink.minX), top: Math.max(0, box.minY - ink.minY), right: Math.max(0, ink.maxX - box.maxX), bottom: Math.max(0, ink.maxY - box.maxY) },
  };
}

// The canvas document's height for the render iframe, capped as the board caps its own, and its root's color-scheme for
// the host iframe; a scheme of anything but its keywords reads as normal.
export function parseDocument(answer: unknown): { height: number; colorScheme: string } | null {
  if (typeof answer !== "string" || answer.length > MAX_DOCUMENT_LENGTH) return null;
  const cut = answer.indexOf("\n");
  const text = cut < 0 ? "" : answer.slice(0, cut);
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const height = Number(text);
  if (!(height > 0)) return null;
  const words = answer.slice(cut + 1).split(" ");
  const known = words.length <= 3 && words.every(word => SCHEME_WORDS.has(word));
  return { height: Math.min(height, MAX_FRAME_BOTTOM), colorScheme: known ? words.join(" ") : "normal" };
}

// The image for a measured target: its whole rectangle with its outsets, checked against `limit` CSS px a side before
// anything is cut or snapped, then snapped outward to device pixels. Only the part inside the canvas (`bounds`, what the
// board shows) is captured, in bands; a target wholly outside it is target_empty.
export function renderRect(rect: Measured, scale: number, limit: number, bounds: Size): RenderArea {
  const { x, y, width, height, outsets } = rect;
  if (![x, y, width, height, outsets.top, outsets.right, outsets.bottom, outsets.left].every(Number.isFinite) || width <= 0 || height <= 0) return { kind: "target_empty" };
  const left = x - outsets.left, top = y - outsets.top, right = x + width + outsets.right, bottom = y + height + outsets.bottom;
  if (right - left > limit || bottom - top > limit) return { kind: "target_too_large" };
  const snap = (value: number, round: (n: number) => number) => round(value * scale) / scale;
  const image = { left: snap(left, Math.floor), top: snap(top, Math.floor), right: snap(right, Math.ceil), bottom: snap(bottom, Math.ceil) };
  const clipLeft = Math.max(image.left, 0), clipTop = Math.max(image.top, 0);
  const clipRight = Math.min(image.right, bounds.width), clipBottom = Math.min(image.bottom, bounds.height);
  if (clipRight <= clipLeft || clipBottom <= clipTop) return { kind: "target_empty" };
  const clip = { x: clipLeft, y: clipTop, width: clipRight - clipLeft, height: clipBottom - clipTop };
  const shiftX = Math.floor(clip.x), clipX = clip.x - shiftX;
  const drawTop = clip.y - image.top;
  const bands: Band[] = [];
  for (let offset = 0; offset < clip.height; offset += BAND_HEIGHT) {
    const bandHeight = Math.min(BAND_HEIGHT, clip.height - offset), at = clip.y + offset, shift = Math.floor(at);
    bands.push({ shift, viewportHeight: Math.ceil(at - shift + bandHeight), clipY: at - shift, height: bandHeight, drawY: Math.round((drawTop + offset) * scale) });
  }
  return {
    kind: "area", width: Math.round((image.right - image.left) * scale), height: Math.round((image.bottom - image.top) * scale),
    clip, shiftX, clipX, viewportWidth: Math.ceil(clipX + clip.width), drawX: Math.round((clip.x - image.left) * scale), bands,
  };
}

// A check is drawn at 2× only when its 2× image, outsets included and snapped, is one tile: an agent reads one image,
// and a larger target keeps native 1× pixels instead of a 2× raster cut down.
export function checkScale(rect: Measured, bounds: Size): 1 | 2 {
  const area = renderRect(rect, 2, WEBP_SIDE_LIMIT, bounds);
  return area.kind === "area" && area.width <= CHECK_TILE && area.height <= CHECK_TILE ? 2 : 1;
}

// The checked image cut row by row into tiles of at most `limit` px a side, positioned in the image.
export function checkTiles(rect: Size, limit: number): Rect[] {
  const tiles: Rect[] = [];
  for (let y = 0; y < rect.height; y += limit)
    for (let x = 0; x < rect.width; x += limit) tiles.push({ x, y, width: Math.min(limit, rect.width - x), height: Math.min(limit, rect.height - y) });
  return tiles;
}

// The canvas's computed background as it answered, never parsed: the host canvas's fillStyle ignores a bad one.
const MAX_BACKGROUND_LENGTH = 128;
export function checkBackgroundAnswer(answer: unknown): string | null {
  return typeof answer === "string" && answer.length <= MAX_BACKGROUND_LENGTH && /^[\x20-\x7e]*$/.test(answer) ? answer : null;
}

export type PrototypeViewport = { kind: "rect"; rect: Rect } | { kind: "target_too_large" } | { kind: "render_failed" };
// The CLI hands a mark's size (1–99999 a side, prototype/mark.ts); anything else is not a caller's value.
const MAX_MARK_SIDE = 99_999;
export function prototypeRenderViewport(width: number, height: number): PrototypeViewport {
  const side = (value: number) => Number.isInteger(value) && value >= 1 && value <= MAX_MARK_SIDE;
  if (!side(width) || !side(height)) return { kind: "render_failed" };
  if (width > WEBP_SIDE_LIMIT || height > WEBP_SIDE_LIMIT) return { kind: "target_too_large" };
  return { kind: "rect", rect: { x: 0, y: 0, width, height } };
}
