import { clipText } from "../canvasScript";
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

const COUNT = /^(?:0|[1-9][0-9]*)$/;
const NUMBER = /^-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:e[+-]?[0-9]+)?$/i;

// "invalid" (the selector threw), a match count, or "1 x y width height" for the one match's box in viewport CSS px.
// null for an answer main cannot read.
export function parseTargetAnswer(answer: unknown): TargetAnswer | null {
  if (typeof answer !== "string" || answer.length > PLAY_ANSWER_LIMIT) return null;
  if (answer === "invalid") return { error: "selector_invalid" };
  const [count = "", ...fields] = answer.split(" ");
  if (!COUNT.test(count)) return null;
  if (count !== "1") return fields.length > 0 ? null : { error: count === "0" ? "selector_not_found" : "selector_ambiguous" };
  if (fields.length !== 4 || !fields.every(field => NUMBER.test(field))) return null;
  const values = fields.map(Number);
  if (!values.every(value => Math.abs(value) <= PLAY_COORDINATE_LIMIT)) return null;
  const [x = 0, y = 0, width = 0, height = 0] = values;
  return width < 0 || height < 0 ? null : { box: { x, y, width, height } };
}

const controls = (text: string) => text.replace(/\p{Cc}/gu, "");

// JSON `null` (nothing at the point) or `[tag, id or null, text]`. A forged answer only misdescribes its own hit, so one
// main cannot read is no hit.
export function parseHitAnswer(answer: unknown): PlayHit | null {
  if (typeof answer !== "string" || answer.length > PLAY_ANSWER_LIMIT) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 3) return null;
  const [tag, id, text]: unknown[] = parsed;
  if (typeof tag !== "string" || (id !== null && typeof id !== "string") || typeof text !== "string") return null;
  const name = clipText(controls(tag), HIT_TAG_LIMIT);
  if (name === "") return null;
  // Line breaks and indentation of the element's source become single spaces before the cut, so the 24 units are words.
  const words = text.replace(/(?!\s)\p{Cc}/gu, "").replace(/\s+/g, " ").trim();
  return { tag: name, id: id === null ? null : clipText(controls(id), HIT_ID_LIMIT), text: clipText(words, HIT_TEXT_LIMIT) };
}
