import type { Rect } from "../thumbnailRect";

// The canvas answers both in its own main world, so either can be forged; main bounds the whole answer before reading it.
export const PLAY_ANSWER_LIMIT = 2048;
// A coordinate or size past this is not a box on any canvas (MAX_FRAME_BOTTOM is 200,000).
export const PLAY_COORDINATE_LIMIT = 10_000_000;
export const HIT_TAG_LIMIT = 64;
export const HIT_ID_LIMIT = 200;
export const HIT_TEXT_LIMIT = 24;

export type TargetAnswer = { box: Rect } | { error: "selector_invalid" | "selector_not_found" | "selector_ambiguous" };

export interface PlayHit {
  tag: string;
  id: string | null;
  text: string;
}

// "invalid" (the selector threw), a match count, or "1 x y width height" for the one match's box in viewport CSS px.
// null for an answer main cannot read.
export function parseTargetAnswer(_answer: unknown): TargetAnswer | null {
  return undefined as never;
}

// JSON `null` (nothing at the point) or `[tag, id or null, text]`. A forged answer only misdescribes its own hit, so one
// main cannot read is no hit.
export function parseHitAnswer(_answer: unknown): PlayHit | null {
  return undefined as never;
}
