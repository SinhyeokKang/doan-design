import type { Rect, Size } from "../thumbnailRect";

// UTF-16 code units, as `String.length` counts them.
export const PLAY_SELECTOR_LIMIT = 1000;
export const PLAY_TEXT_LIMIT = 2000;
export const PLAY_SCROLL_LIMIT = 10_000;
export const PLAY_VIEWPORT_LIMIT = 8191;

// ⌘ and Ctrl chords are left out so a session's key never reaches an app shortcut.
export const PLAY_KEYS = ["Enter", "Escape", "Tab", "Shift+Tab", "Backspace", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"] as const;
export type PlayKey = (typeof PLAY_KEYS)[number];

export type PlayAction =
  | { kind: "click"; selector: string }
  | { kind: "type"; selector: string; text: string }
  | { kind: "key"; key: PlayKey }
  | { kind: "hover"; selector: string }
  | { kind: "scroll"; selector?: string; dx: number; dy: number }
  | { kind: "viewport"; width: number; height: number };

export type PlayActionResult = { action: PlayAction } | { error: "bad_action" | "selector_invalid" };

const BAD: PlayActionResult = { error: "bad_action" };

const exactKeys = (value: object, keys: readonly string[]) => {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every(key => own.includes(key));
};
const within = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
const isKey = (value: unknown): value is PlayKey => PLAY_KEYS.some(key => key === value);

// The selector's own syntax is judged in the canvas (querySelectorAll throws); only its length is judged here.
export function parsePlayAction(value: unknown): PlayActionResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return BAD;
  const fields: Record<string, unknown> = { ...value };
  const { kind, selector } = fields;
  const shape = (keys: readonly string[]) => exactKeys(value, ["kind", ...keys]);
  // Checked only after the shape, so a wrong field is bad_action before a bad selector is selector_invalid.
  const withSelector = (make: (selector: string) => PlayAction): PlayActionResult => {
    if (typeof selector !== "string") return BAD;
    return selector.length === 0 || selector.length > PLAY_SELECTOR_LIMIT ? { error: "selector_invalid" } : { action: make(selector) };
  };
  switch (kind) {
    case "click":
    case "hover": {
      if (!shape(["selector"])) return BAD;
      return withSelector(selector => ({ kind, selector }));
    }
    case "type": {
      const { text } = fields;
      if (!shape(["selector", "text"]) || typeof text !== "string" || text.length > PLAY_TEXT_LIMIT) return BAD;
      return withSelector(selector => ({ kind, selector, text }));
    }
    case "key": {
      const { key } = fields;
      return shape(["key"]) && isKey(key) ? { action: { kind, key } } : BAD;
    }
    case "scroll": {
      const { dx, dy } = fields;
      const targeted = "selector" in fields;
      if (!shape(targeted ? ["selector", "dx", "dy"] : ["dx", "dy"])) return BAD;
      if (!within(dx, -PLAY_SCROLL_LIMIT, PLAY_SCROLL_LIMIT) || !within(dy, -PLAY_SCROLL_LIMIT, PLAY_SCROLL_LIMIT)) return BAD;
      return targeted ? withSelector(selector => ({ kind, selector, dx, dy })) : { action: { kind, dx, dy } };
    }
    case "viewport": {
      const { width, height } = fields;
      if (!shape(["width", "height"]) || !within(width, 1, PLAY_VIEWPORT_LIMIT) || !within(height, 1, PLAY_VIEWPORT_LIMIT)) return BAD;
      return { action: { kind, width, height } };
    }
    default:
      return BAD;
  }
}

// The middle of the part of the box inside the viewport; the session never scrolls a target into view.
export function inputPoint(box: Rect, viewport: Size): { x: number; y: number } | "target_hidden" {
  const left = Math.max(box.x, 0), right = Math.min(box.x + box.width, viewport.width);
  const top = Math.max(box.y, 0), bottom = Math.min(box.y + box.height, viewport.height);
  if (box.width <= 0 || box.height <= 0 || right <= left || bottom <= top) return "target_hidden";
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}
