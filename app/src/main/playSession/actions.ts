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

export function parsePlayAction(_value: unknown): PlayActionResult {
  return undefined as never;
}

export function inputPoint(_box: Rect, _viewport: Size): { x: number; y: number } | "target_hidden" {
  return undefined as never;
}
