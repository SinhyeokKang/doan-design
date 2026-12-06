import { canvasStem, frameTitle } from "../../renderer/canvasTree";
import { canvasKind } from "../../formats/canvasPath";
import { CANVAS_ID } from "./replyAnchor";
import type { Anchor } from "./types";

// Shared by main and the renderer: this module must import nothing but types and pure helpers, because a renderer value
// import that reaches prompt.ts pulls in ajv and leaves the built window blank (POSTMORTEM 2026-10-30).

// UTF-16 code units, matching renderer string lengths; these are input bounds, not model budgets.
export const LIMITS = { text: 32_768, anchors: 32, selector: 2_048, excerpt: 2_048, label: 512, path: 4_096, attachments: 10 };

// An element chip quotes at most this much of its doan-id or text; the chip's title carries the whole of it.
export const CHIP_TEXT_MAX = 40;

// A message split at its {{n}} markers. Only a marker that names one of `count` anchors is a chip; anything else,
// {{0}} or {{n}} past the anchors included, stays text.
export type MessagePart = { text: string } | { n: number };
export function splitMarkers(text: string, count: number): MessagePart[] {
  const parts: MessagePart[] = [];
  let rest = "";
  let last = 0;
  for (const match of text.matchAll(/\{\{([1-9][0-9]*)\}\}/g)) {
    const n = Number(match[1]);
    if (n > count) continue;
    rest += text.slice(last, match.index);
    if (rest) parts.push({ text: rest });
    rest = "";
    parts.push({ n });
    last = match.index + match[0].length;
  }
  rest += text.slice(last);
  if (rest) parts.push({ text: rest });
  return parts;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export function string(value: unknown, limit: number, empty = false): value is string {
  return typeof value === "string" && (empty || value.length > 0) && value.length <= limit && !value.includes("\0");
}
export function optional(value: unknown, limit: number): boolean { return value === undefined || string(value, limit, true); }
function keys(value: Record<string, unknown>, allowed: string[]): boolean { return Object.keys(value).every(key => allowed.includes(key)); }
// The one anchor rule: main validates sends with it, and the renderer judges a pasted chip by it.
export function validAnchor(value: unknown): value is Anchor {
  // canvasKind's listing rule is stricter than store.ts validCanvas's path check; importing store here would be a cycle.
  if (isRecord(value) && value.canvas !== undefined) {
    return keys(value, ["canvas"]) && isRecord(value.canvas) && keys(value.canvas, ["path", "id"]) && string(value.canvas.path, LIMITS.path) &&
      canvasKind(value.canvas.path) !== null && string(value.canvas.id, LIMITS.label) && CANVAS_ID.test(value.canvas.id);
  }
  if (!isRecord(value) || !keys(value, ["frame", "element", "point"]) || (!value.frame && !value.element && !value.point)) return false;
  if (value.element && value.point) return false;
  if (value.frame !== undefined && (!isRecord(value.frame) || !keys(value.frame, ["id", "title"]) || !string(value.frame.id, LIMITS.label) || !optional(value.frame.title, LIMITS.label))) return false;
  if (value.element !== undefined && (!isRecord(value.element) || !keys(value.element, ["doanId", "selector", "text", "tag"]) ||
      !string(value.element.selector, LIMITS.selector) || !optional(value.element.doanId, LIMITS.label) || !optional(value.element.text, LIMITS.excerpt) || !optional(value.element.tag, LIMITS.label))) return false;
  if (value.point !== undefined && (!isRecord(value.point) || !keys(value.point, ["frameId", "dx", "dy"]) ||
      !optional(value.point.frameId, LIMITS.label) || typeof value.point.dx !== "number" || !Number.isFinite(value.point.dx) || typeof value.point.dy !== "number" || !Number.isFinite(value.point.dy))) return false;
  return true;
}
export interface FrameName { id: string; title?: string }
export interface ChipLabel { kind: "frame" | "element" | "point" | "canvas"; label: string; title: string }

// People read roles, not tags; a class-derived name is never used.
const ELEMENT_NAMES: Record<string, string> = {
  h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
  a: "link", img: "image", input: "field", textarea: "field", select: "field", button: "button",
};
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
const cut = (value: string) => (value.length > CHIP_TEXT_MAX ? `${value.slice(0, CHIP_TEXT_MAX - 1)}…` : value);

// The open canvas's frame list names a frame when it has one; otherwise the title the anchor carried, then its id.
function frameName(id: string, carried: string | undefined, frames: readonly FrameName[]): string {
  return oneLine(frameTitle(frames.find(frame => frame.id === id)?.title) ?? frameTitle(carried) ?? "") || id;
}

export function chipLabel(anchor: Anchor, frames: readonly FrameName[] = []): ChipLabel {
  if (anchor.canvas) return { kind: "canvas", label: canvasStem(anchor.canvas.path), title: anchor.canvas.path };
  const frameId = anchor.frame?.id ?? anchor.point?.frameId;
  const inFrame = frameId === undefined ? "" : ` · in ${frameId}`;
  if (anchor.element) {
    const tag = anchor.element.tag?.toLowerCase();
    const name = tag ? ELEMENT_NAMES[tag] ?? tag : "element";
    const raw = tag ?? name;
    const doanId = anchor.element.doanId, text = anchor.element.text === undefined ? "" : oneLine(anchor.element.text);
    if (doanId) return { kind: "element", label: `${name} ${cut(doanId)}`, title: `Element · ${raw} ${doanId}${inFrame}` };
    if (text) return { kind: "element", label: `${name} “${cut(text)}”`, title: `Element · ${raw} “${text}”${inFrame}` };
    return { kind: "element", label: name, title: `Element · ${raw}${inFrame}` };
  }
  if (anchor.point) {
    const { dx, dy } = anchor.point;
    if (frameId === undefined) return { kind: "point", label: "Point", title: `Point (${dx}, ${dy})` };
    return { kind: "point", label: `Point in ${frameName(frameId, anchor.frame?.title, frames)}`, title: `Point · ${frameId} (${dx}, ${dy})` };
  }
  const id = anchor.frame?.id ?? "";
  return { kind: "frame", label: frameName(id, anchor.frame?.title, frames), title: `Frame · ${id}` };
}

// A list item's leading whitespace and marker: "- ", "* " or a 1 to 3 digit number and ". ". A longer number is not a
// marker, so a line that starts with a year ("2026. 11. 19.") stays text. The composer's lists read the same rule.
export const LIST_MARKER = /^([ \t]*)([-*] |\d{1,3}\. )/;

// A title or queue row reads the words, not the list: each line's marker and the spaces before it go. Lines end at a
// line feed only, as in the composer and the bubble; a regex `m` flag would also start a line after U+2028 or U+2029.
export function plainTitle(text: string): string {
  return text.split("\n").map(line => line.replace(LIST_MARKER, "")).join("\n");
}

// The one-line form of a message for titles, previews, the queue and notifications: list markers go, each chip marker
// reads as its chip's name, and line breaks and space runs read as one space. A marker without an anchor stays.
export function messageLine(text: string, anchors: readonly Anchor[], frames: readonly FrameName[] = []): string {
  const line = splitMarkers(plainTitle(text), anchors.length).map(part => ("n" in part ? chipLabel(anchors[part.n - 1]!, frames).label : part.text)).join("");
  return oneLine(line).slice(0, LIMITS.label);
}
