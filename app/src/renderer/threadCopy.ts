import { refreshCanvasAnchor } from "../main/conversation/canvasAnchors";
import { chipLabel, type FrameName } from "../main/conversation/messageText";
import { parseReplyAnchor, type ReplyAnchor } from "../main/conversation/replyAnchor";
import type { CanvasRow } from "../main/view";
import { normalize, textSegments } from "./anchorField";
import { canvasLabel } from "./canvasTree";
import { trimBlankLines } from "./composerLists";
import type { DockedDraft } from "./dockedRules";
import type { ThreadItem } from "./threadItems";

export interface CopyCanvas {
  openCanvasId: string | null;
  frames: readonly FrameName[] | undefined;
  rows: readonly CanvasRow[];
}

// The link's text is agent output and never names the chip. A chip into the open canvas takes its frame titles while it has a
// layout; otherwise the titles of the one list row with the link's canvas id, else the id itself.
export function replyChipView(link: ReplyAnchor, canvas: CopyCanvas): {
  kind: "frame" | "element"; label: string; title: string; canvasName: string | null; ariaLabel: string; same: boolean;
} {
  const same = canvas.openCanvasId !== null && canvas.openCanvasId === link.canvas;
  const rows = canvas.rows.filter(row => row.id !== undefined && row.id === link.canvas);
  const row = rows.length === 1 ? rows[0] : undefined;
  const frames = same && canvas.frames !== undefined ? canvas.frames : row?.frames ?? [];
  const view = chipLabel(link.kind === "frame" ? { frame: { id: link.id } } : { element: { doanId: link.id } }, frames);
  const kind = view.kind === "frame" ? "frame" : "element";
  if (same) return { kind, label: view.label, title: view.title, canvasName: null, ariaLabel: `Show ${view.label} on canvas`, same };
  const canvasName = row ? canvasLabel(row) : link.canvas;
  return { kind, label: view.label, title: view.title, canvasName, ariaLabel: `Open ${canvasName} and show ${view.label}`, same };
}

function findInlineCodeEnd(text: string, start: number, ticks: number): number {
  let i = start;
  while (i < text.length) {
    if (text[i] === "`") {
      let run = 0;
      while (i + run < text.length && text[i + run] === "`") run++;
      if (run === ticks) return i + run;
      i += run;
    } else {
      i++;
    }
  }
  return -1;
}

function skipOptionalTitle(text: string, start: number): number {
  let i = start;
  while (i < text.length && (text[i] === " " || text[i] === "\t")) i++;
  if (i < text.length && text[i] === ")") return i;
  const open = text[i];
  if (open !== "\"" && open !== "'" && open !== "(") return -1;
  const close = open === "(" ? ")" : open;
  i++;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) { i += 2; continue; }
    if (ch === "\n") return -1;
    if (ch === close) {
      i++;
      while (i < text.length && (text[i] === " " || text[i] === "\t")) i++;
      return i < text.length && text[i] === ")" ? i : -1;
    }
    i++;
  }
  return -1;
}

function labelEnd(text: string, start: number): number {
  let i = start + 1;
  let bracketDepth = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) { i += 2; continue; }
    if (ch === "[") { bracketDepth++; i++; continue; }
    if (ch === "]") {
      if (bracketDepth === 0) return i;
      bracketDepth--;
      i++;
      continue;
    }
    i++;
  }
  return -1;
}

const DEFINITION = /^ {0,3}\[([^\]]+)\]:[ \t]*(?:<([^<>\n]*)>|(\S+))/;
const referenceKey = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();

// Link reference definitions, first one per label; only `doan:` ones keep an href, so an earlier other link still wins.
function doanDefinitions(text: string): Map<string, string | null> {
  const definitions = new Map<string, string | null>();
  let pos = 0;
  while (pos < text.length) {
    const fence = fenceEnd(text, pos);
    if (fence !== -1) { pos = fence; continue; }
    const nextNl = text.indexOf("\n", pos);
    const row = text.slice(pos, nextNl === -1 ? text.length : nextNl);
    const definition = DEFINITION.exec(row);
    if (definition) {
      const key = referenceKey(definition[1]!), href = definition[2] ?? definition[3]!;
      if (key !== "" && !definitions.has(key)) definitions.set(key, href.startsWith("doan:") ? href : null);
    }
    pos = nextNl === -1 ? text.length : nextNl + 1;
  }
  return definitions;
}

function matchDoanLink(text: string, start: number, definitions: Map<string, string | null>): { end: number; label: string; href: string } | null {
  if (text[start] !== "[") return null;
  const i = labelEnd(text, start);
  if (i === -1) return null;
  const label = text.slice(start + 1, i);
  if (text[i + 1] === "(") {
    const inline = inlineDestination(text, i + 2);
    return inline ? { ...inline, label } : null;
  }
  // Full [text][ref], collapsed [text][] and shortcut [text] references.
  let key = label, end = i + 1;
  if (text[i + 1] === "[") {
    const refEnd = labelEnd(text, i + 1);
    if (refEnd !== -1) {
      if (refEnd > i + 2) key = text.slice(i + 2, refEnd);
      end = refEnd + 1;
    }
  }
  const href = definitions.get(referenceKey(key));
  return href ? { end, label, href } : null;
}

function inlineDestination(text: string, hrefStart: number): { end: number; href: string } | null {
  if (text.startsWith("<doan:", hrefStart)) {
    const close = /^<([^<>\n]*)>/.exec(text.slice(hrefStart));
    if (!close) return null;
    const closeAt = skipOptionalTitle(text, hrefStart + close[0].length);
    return closeAt === -1 ? null : { end: closeAt + 1, href: close[1]! };
  }
  if (!text.startsWith("doan:", hrefStart)) return null;
  let j = hrefStart;
  let parenDepth = 0;
  while (j < text.length) {
    const ch = text[j];
    if (ch === "\n" || ch === "\r") return null;
    if (ch === " " || ch === "\t") {
      if (parenDepth !== 0) return null;
      const closeAt = skipOptionalTitle(text, j);
      if (closeAt === -1) return null;
      return { end: closeAt + 1, href: text.slice(hrefStart, j) };
    }
    if (ch === "(") { parenDepth++; j++; continue; }
    if (ch === ")") {
      if (parenDepth === 0) return { end: j + 1, href: text.slice(hrefStart, j) };
      parenDepth--;
      j++;
      continue;
    }
    j++;
  }
  return null;
}

const QUOTES = /^(?: {0,3}> ?)*/;
const quoteDepth = (quotes: string) => quotes.split(">").length - 1;

// Fences inside block quotes and list items render as code too. The quote markers must go on through the fence (fenced
// code has no lazy lines); a fence indented 4+ (in a list item, or an indented code block) ends at a row indented under 2.
function fenceEnd(text: string, start: number): number {
  const lineEnd = text.indexOf("\n", start);
  const line = text.slice(start, lineEnd === -1 ? text.length : lineEnd);
  const quotes = QUOTES.exec(line)![0];
  const open = /^( *)(`{3,}|~{3,})/.exec(line.slice(quotes.length));
  if (!open) return -1;
  const mark = open[2]!;
  if (mark[0] === "`" && line.slice(quotes.length + open[0].length).includes("`")) return -1;
  const depth = quoteDepth(quotes), deep = open[1]!.length >= 4;
  let pos = lineEnd === -1 ? text.length : lineEnd + 1;
  while (pos < text.length) {
    const nextNl = text.indexOf("\n", pos);
    const row = text.slice(pos, nextNl === -1 ? text.length : nextNl);
    const rowQuotes = QUOTES.exec(row)![0];
    const rest = row.slice(rowQuotes.length);
    if (quoteDepth(rowQuotes) < depth || (deep && rest.trim() !== "" && rest.search(/\S/) < 2)) return pos;
    pos = nextNl === -1 ? text.length : nextNl + 1;
    const close = /^ *(`{3,}|~{3,})[ \t]*\r?$/.exec(rest)?.[1];
    if (close && close[0] === mark[0] && close.length >= mark.length) break;
  }
  return pos;
}

const AUTOLINK = /<(doan:[^\s<>]*)>/y;

function copyLink(href: string, label: string, canvas: CopyCanvas): string {
  const parsed = parseReplyAnchor(href);
  if (!parsed) return label;
  const view = replyChipView(parsed, canvas);
  return view.canvasName ? `${view.label} · ${view.canvasName}` : view.label;
}

export function formatAgentCopyText(text: string, canvas: CopyCanvas): string | null {
  if (text.trim() === "") return null;
  let out = "";
  let i = 0;
  let lineStart = true;
  const definitions = doanDefinitions(text);
  while (i < text.length) {
    if (lineStart) {
      const end = fenceEnd(text, i);
      if (end !== -1) {
        out += text.slice(i, end);
        i = end;
        lineStart = true;
        continue;
      }
      // A definition line is not a link; it stays as written.
      const lineEnd = text.indexOf("\n", i);
      if (DEFINITION.test(text.slice(i, lineEnd === -1 ? text.length : lineEnd))) {
        out += text.slice(i, lineEnd === -1 ? text.length : lineEnd + 1);
        i = lineEnd === -1 ? text.length : lineEnd + 1;
        continue;
      }
    }
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length) {
      const next = text[i + 1]!;
      out += ch + next;
      lineStart = next === "\n";
      i += 2;
      continue;
    }
    if (ch === "!" && text[i + 1] === "[") {
      out += "![";
      lineStart = false;
      i += 2;
      continue;
    }
    if (ch === "`") {
      let ticks = 0;
      while (i + ticks < text.length && text[i + ticks] === "`") ticks++;
      const end = findInlineCodeEnd(text, i + ticks, ticks);
      if (end !== -1) {
        out += text.slice(i, end);
        lineStart = text[end - 1] === "\n";
        i = end;
      } else {
        out += text.slice(i, i + ticks);
        lineStart = false;
        i += ticks;
      }
      continue;
    }
    // An autolink shows its address as the link text.
    AUTOLINK.lastIndex = i;
    const autolink = ch === "<" ? AUTOLINK.exec(text) : null;
    if (autolink) {
      out += copyLink(autolink[1]!, autolink[1]!, canvas);
      lineStart = false;
      i += autolink[0].length;
      continue;
    }
    if (ch === "[") {
      const link = matchDoanLink(text, i, definitions);
      if (link) {
        out += copyLink(link.href, link.label, canvas);
        lineStart = false;
        i = link.end;
        continue;
      }
    }
    out += ch;
    lineStart = ch === "\n";
    i++;
  }
  return out.trim() === "" ? null : out;
}

export function formatUserCopyText(
  entry: Pick<Extract<ThreadItem, { kind: "user" }>, "parts" | "anchors">,
  frames: readonly FrameName[] | undefined,
  rows: readonly CanvasRow[],
): string | null {
  if (entry.parts.length === 0) return null;
  const out = entry.parts.map(part => {
    if ("text" in part) return part.text;
    const sent = part.anchor >= 1 ? entry.anchors[part.anchor - 1] : undefined;
    if (!sent) return `{{${part.anchor}}}`;
    return chipLabel(refreshCanvasAnchor(sent, rows), frames).label;
  }).join("");
  return out.trim() === "" ? null : out;
}

export function formatQuoteText(text: string): string {
  const cleaned = trimBlankLines(text.replace(/\r\n?/g, "\n"));
  if (cleaned === "") return "";
  return `${cleaned.split("\n").map(line => (line.trim() === "" ? ">" : `> ${line}`)).join("\n")}\n\n`;
}

export function appendQuoteToDraft(draft: DockedDraft, quote: string): DockedDraft {
  const base = normalize(draft.segments);
  if (quote === "") return { ...draft, segments: base };
  if (base.length === 0) return { ...draft, segments: normalize(textSegments(quote)) };
  const last = base[base.length - 1]!;
  let separator = "\n\n";
  if (last.kind === "text") {
    if (last.text.endsWith("\n\n")) separator = "";
    else if (last.text.endsWith("\n")) separator = "\n";
  }
  return {
    ...draft,
    segments: normalize([...base, ...textSegments(`${separator}${quote}`)]),
  };
}
