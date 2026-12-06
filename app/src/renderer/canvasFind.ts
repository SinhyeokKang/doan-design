import type { CanvasTool } from "./canvasTool";
import { MAX_FIND_QUERY, type CanvasFrameRect, type CanvasRect, type FindMatch } from "./canvasMessage";

// The count shows totals above this as "99+".
const SHOWN_TOTAL = 99;

// Null finds nothing: an empty or blank query.
export function findQuery(raw: string): string | null {
  if (raw.trim() === "") return null;
  if (raw.length <= MAX_FIND_QUERY) return raw;
  const last = raw.charCodeAt(MAX_FIND_QUERY - 1);
  return raw.slice(0, last >= 0xd800 && last <= 0xdbff ? MAX_FIND_QUERY - 1 : MAX_FIND_QUERY);
}

// `current` -1 is no current match. Wraps at either end, in document order.
export function stepMatch(current: number, total: number, direction: 1 | -1): number {
  if (total <= 0) return -1;
  if (current < 0 || current >= total) return direction === 1 ? 0 : total - 1;
  return (current + direction + total) % total;
}

// After a re-find the place is kept, or moved to the last match when the count shrank below it.
export function clampMatch(current: number, total: number): number {
  if (total <= 0) return -1;
  return Math.min(Math.max(current, 0), total - 1);
}

export function matchBounds(rects: readonly CanvasRect[]): CanvasRect | null {
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map(rect => rect.x)), top = Math.min(...rects.map(rect => rect.y));
  const right = Math.max(...rects.map(rect => rect.x + rect.width)), bottom = Math.max(...rects.map(rect => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// The find bar's count: "3/12", "0/0", "3/99+".
export function findCount(current: number, total: number): string {
  if (total <= 0) return "0/0";
  return `${current + 1}/${total > SHOWN_TOTAL ? `${SHOWN_TOTAL}+` : total}`;
}

// The status sentence a screen reader reads once per settled result.
export function findStatus(current: number, total: number, frame: string | null): string {
  if (total <= 0) return "No results";
  const place = total > SHOWN_TOTAL ? `${current + 1} of more than ${SHOWN_TOTAL}` : `${current + 1} of ${total}`;
  return frame === null ? place : `${place}, in ${frame}`;
}

// Named as the canvas tree names a frame (canvasTree.ts frameLabel): its trimmed title, else its id.
export function findFrameName(frames: readonly Pick<CanvasFrameRect, "id" | "title">[], id: string | null): string | null {
  if (id === null) return null;
  const frame = frames.find(item => item.id === id);
  return frame === undefined ? null : frame.title?.trim() || frame.id;
}

// ⌘Return selects as a ⌘-click would, so only where a ⌘-click selects: the Select tool, inside a frame.
export function canSelectMatch(tool: CanvasTool, match: FindMatch | undefined): boolean {
  return tool === "select" && match !== undefined && match.frame !== null;
}
