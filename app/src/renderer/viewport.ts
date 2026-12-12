// screen = board * scale + (x, y), matching `translate(x, y) scale(s)` with `transform-origin: 0 0`, relative to the
// view container's top-left.

export interface View {
  x: number;
  y: number;
  scale: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Point, Size {}

// Screen px.
export interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ZoomLimits {
  min: number;
  max: number;
}

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 4;
export const ZOOM_LIMITS: ZoomLimits = { min: MIN_SCALE, max: MAX_SCALE };
export const ZOOM_STEP = 1.25;
// Cap per wheel event, so one notch of a mouse wheel cannot jump across the range.
export const WHEEL_ZOOM_MAX = 1.25;
// Bottom clears the floating toolbar (20 + 50 + 10). Top matches it, so the safe area's centre is the viewport's, which
// currentFrame reads: a jumped-to frame is then also the current one.
export const FIT_INSET: Inset = { top: 80, right: 32, bottom: 80, left: 32 };
export const FIT_SCALE_MAX = 1;
export const FIRST_LAYOUT_TIMEOUT_MS = 5000;

// A feel constant: a trackpad pinch (|dy| of a few px) moves smoothly while a mouse-wheel notch (|dy| 100) already
// hits WHEEL_ZOOM_MAX.
export const WHEEL_ZOOM_SENSITIVITY = 0.01;
// Chromium reports pixels (deltaMode 0); lines and pages only come from other sources, so these are rough conversions.
export const LINE_PX = 16;
export const PAGE_PX = 800;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function boardToScreen(view: View, point: Point): Point {
  return { x: point.x * view.scale + view.x, y: point.y * view.scale + view.y };
}

export function boardRectToScreen(view: View, rect: Rect): Rect {
  return { x: rect.x * view.scale + view.x, y: rect.y * view.scale + view.y, width: rect.width * view.scale, height: rect.height * view.scale };
}

export function screenToBoard(view: View, point: Point): Point {
  return { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale };
}

export function zoomAt(view: View, factor: number, point: Point, limits: ZoomLimits): View {
  if (!Number.isFinite(factor) || factor <= 0) return view;
  const scale = clamp(view.scale * factor, limits.min, limits.max);
  const ratio = scale / view.scale;
  return { x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio, scale };
}

export function panBy(view: View, dx: number, dy: number): View {
  return { x: view.x + dx, y: view.y + dy, scale: view.scale };
}

function fitScale(contentWidth: number, viewport: Size, inset: Inset): number {
  const wanted = contentWidth > 0 ? (viewport.width - inset.left - inset.right) / contentWidth : FIT_SCALE_MAX;
  return Math.max(MIN_SCALE, Math.min(FIT_SCALE_MAX, wanted));
}

// A window smaller than its insets clamps the size to 0, so content is centered on the top/left inset point rather
// than on a negative size.
export function safeArea(viewport: Size, inset: Inset): Rect {
  return {
    x: inset.left,
    y: inset.top,
    width: Math.max(0, viewport.width - inset.left - inset.right),
    height: Math.max(0, viewport.height - inset.top - inset.bottom),
  };
}

export function fitWidth(boardWidth: number, viewport: Size, inset: Inset): View {
  const scale = fitScale(boardWidth, viewport, inset);
  const safe = safeArea(viewport, inset);
  return { x: safe.x + (safe.width - boardWidth * scale) / 2, y: safe.y, scale };
}

// An element larger than the safe area is zoomed out until it fits whole, never in.
export function elementView(rect: Rect, viewport: Size, inset: Inset, current: View): View {
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return current;
  const safe = safeArea(viewport, inset);
  const fits = rect.width * current.scale <= safe.width && rect.height * current.scale <= safe.height;
  const scale = fits ? current.scale : Math.max(MIN_SCALE, Math.min(safe.width / rect.width, safe.height / rect.height));
  return {
    x: safe.x + safe.width / 2 - (rect.x + rect.width / 2) * scale,
    y: safe.y + safe.height / 2 - (rect.y + rect.height / 2) * scale,
    scale,
  };
}

// ⇧2: the selection fits whole, zooming in or out, unlike a frame jump, which keeps 100% as its ceiling.
export function selectionView(rect: Rect, viewport: Size, inset: Inset, current: View): View {
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return current;
  const safe = safeArea(viewport, inset);
  const sides = [rect.width > 0 ? safe.width / rect.width : Infinity, rect.height > 0 ? safe.height / rect.height : Infinity];
  const wanted = Math.min(...sides);
  const scale = Number.isFinite(wanted) ? clamp(wanted, MIN_SCALE, MAX_SCALE) : current.scale;
  return {
    x: safe.x + safe.width / 2 - (rect.x + rect.width / 2) * scale,
    y: safe.y + safe.height / 2 - (rect.y + rect.height / 2) * scale,
    scale,
  };
}

// Main checks the same minimum on `attachments:capture`, so a smaller area never leaves the renderer.
export const MIN_CAPTURE = 8;

// null for a click or an area under MIN_CAPTURE on either side once clipped.
export function captureRect(start: Point, end: Point, bounds: { width: number; height: number }): Rect | null {
  if (![start.x, start.y, end.x, end.y].every(Number.isFinite)) return null;
  const clip = (value: number, size: number) => Math.round(Math.min(Math.max(value, 0), size));
  const left = clip(Math.min(start.x, end.x), bounds.width), right = clip(Math.max(start.x, end.x), bounds.width);
  const top = clip(Math.min(start.y, end.y), bounds.height), bottom = clip(Math.max(start.y, end.y), bounds.height);
  if (right - left < MIN_CAPTURE || bottom - top < MIN_CAPTURE) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// The held Z's drag: the board under a screen rect fits as a selection does.
export function areaView(area: Rect, viewport: Size, inset: Inset, current: View): View {
  const at = screenToBoard(current, area);
  return selectionView({ ...at, width: area.width / current.scale, height: area.height / current.scale }, viewport, inset, current);
}

// A zero-size frame has no size to fit and keeps the scale the person already chose.
export function fitFrame(rect: Rect, viewport: Size, inset: Inset, current: View): View {
  const safe = safeArea(viewport, inset);
  const centerX = rect.x + rect.width / 2;
  if (rect.width <= 0 || rect.height <= 0) {
    const centerY = rect.y + rect.height / 2;
    return {
      x: safe.x + safe.width / 2 - centerX * current.scale,
      y: safe.y + safe.height / 2 - centerY * current.scale,
      scale: current.scale,
    };
  }
  const scale = fitScale(rect.width, viewport, inset);
  const x = safe.x + safe.width / 2 - centerX * scale;
  // A frame taller than the safe area is read from its top, not its middle.
  const y =
    rect.height * scale > safe.height
      ? safe.y - rect.y * scale
      : safe.y + safe.height / 2 - (rect.y + rect.height / 2) * scale;
  return { x, y, scale };
}

export interface WheelInput {
  dx: number;
  dy: number;
  ctrl: boolean;
  meta: boolean;
  deltaMode: number;
}

// `pan` is opposite to the wheel delta, as scrolling down moves the content up.
export type WheelAction = { zoom: number } | { pan: { dx: number; dy: number } };

function pixelScale(deltaMode: number): number {
  if (deltaMode === 1) return LINE_PX;
  if (deltaMode === 2) return PAGE_PX;
  return 1;
}

export function wheelAction(input: WheelInput): WheelAction {
  const scale = pixelScale(input.deltaMode);
  if (input.ctrl || input.meta) {
    // Infinite dy is kept: exp(±Infinity) is 0 or Infinity and the clamp below turns both into a valid factor.
    const dy = Number.isNaN(input.dy) ? 0 : input.dy * scale;
    return { zoom: clamp(Math.exp(-dy * WHEEL_ZOOM_SENSITIVITY), 1 / WHEEL_ZOOM_MAX, WHEEL_ZOOM_MAX) };
  }
  const finite = (delta: number): number => (Number.isFinite(delta) ? delta * scale : 0);
  return { pan: { dx: -finite(input.dx), dy: -finite(input.dy) } };
}

// Find's move: null while the match is already whole inside the safe area (screen px), otherwise the view that
// centres it there at the same zoom.
export function revealView(rect: Rect, safe: Rect, current: View): View | null {
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null;
  const shown = boardRectToScreen(current, rect);
  const inside = shown.x >= safe.x && shown.y >= safe.y && shown.x + shown.width <= safe.x + safe.width && shown.y + shown.height <= safe.y + safe.height;
  if (inside) return null;
  return {
    x: safe.x + safe.width / 2 - (rect.x + rect.width / 2) * current.scale,
    y: safe.y + safe.height / 2 - (rect.y + rect.height / 2) * current.scale,
    scale: current.scale,
  };
}
