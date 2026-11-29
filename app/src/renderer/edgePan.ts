import type { Point } from "./viewport";

// Window coordinates; right and bottom are exclusive, as in a DOMRect.
export interface Edges { left: number; top: number; right: number; bottom: number }
// Screen px per second (or per step for edgePanStep's result), in the view's pan direction.
export interface Velocity { dx: number; dy: number }

// Provisional: the person settles the value in the real app.
export const EDGE_PAN_SPEED = 400;
// A frame gap past this (a stalled tab, a debugger) moves no further than one long frame.
export const EDGE_PAN_MAX_STEP_MS = 50;

// The edge's last px counts as touching it, since a full-screen pointer cannot go past the screen's end. A pan stops on
// an axis once the range's frame end it would bring in is inside the area.
export function edgePanVelocity(pointer: Point | null, area: Edges, rangeFrame: Edges | null): Velocity {
  if (pointer === null || area.right <= area.left || area.bottom <= area.top) return { dx: 0, dy: 0 };
  let dx = axis(pointer.x, area.left, area.right);
  let dy = axis(pointer.y, area.top, area.bottom);
  if (rangeFrame !== null) {
    if ((dx > 0 && rangeFrame.left >= area.left) || (dx < 0 && rangeFrame.right <= area.right)) dx = 0;
    if ((dy > 0 && rangeFrame.top >= area.top) || (dy < 0 && rangeFrame.bottom <= area.bottom)) dy = 0;
  }
  return { dx, dy };
}

function axis(at: number, start: number, end: number): number {
  const before = at < start + 1, after = at >= end - 1;
  if (before === after) return 0;
  return before ? EDGE_PAN_SPEED : -EDGE_PAN_SPEED;
}

// To the area's last px, so the point stays on text the area shows.
export function clampToArea(pointer: Point, area: Edges): Point {
  return {
    x: Math.min(Math.max(pointer.x, area.left), Math.max(area.left, area.right - 1)),
    y: Math.min(Math.max(pointer.y, area.top), Math.max(area.top, area.bottom - 1)),
  };
}

export function edgePanStep(velocity: Velocity, elapsed: number): Velocity {
  if (!(elapsed > 0) || (velocity.dx === 0 && velocity.dy === 0)) return { dx: 0, dy: 0 };
  const seconds = Math.min(elapsed, EDGE_PAN_MAX_STEP_MS) / 1000;
  return { dx: velocity.dx * seconds, dy: velocity.dy * seconds };
}

// The last step toward the range's frame end goes only as far as that end reaching the area's side, so the pan stops on
// the stop place instead of past it.
export function stepToFrame(step: Velocity, area: Edges, rangeFrame: Edges | null): Velocity {
  if (rangeFrame === null) return step;
  return {
    dx: limit(step.dx, area.left - rangeFrame.left, rangeFrame.right - area.right),
    dy: limit(step.dy, area.top - rangeFrame.top, rangeFrame.bottom - area.bottom),
  };
}

// `before`/`after`: how far the frame's end reaches past the area's start/end side.
function limit(delta: number, before: number, after: number): number {
  if (delta > 0) return Math.min(delta, Math.max(0, before));
  if (delta < 0) return 0 - Math.min(-delta, Math.max(0, after));
  return 0;
}
