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

// Mirrors ConversationThread's replyChipView so copied text matches the visible chip label.
function replyChipCopyLabel(link: ReplyAnchor, canvas: CopyCanvas): string {
  const same = canvas.openCanvasId !== null && canvas.openCanvasId === link.canvas;
  const rows = canvas.rows.filter(row => row.id !== undefined && row.id === link.canvas);
  const row = rows.length === 1 ? rows[0] : undefined;
  const frames = same && canvas.frames !== undefined ? canvas.frames : row?.frames ?? [];
  const view = chipLabel(
    link.kind === "frame" ? { frame: { id: link.id } } : { element: { doanId: link.id } },
    frames,
  );
  if (same) return view.label;
  const canvasName = row ? canvasLabel(row) : link.canvas;
  return `${view.label} · ${canvasName}`;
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

function matchDoanLink(text: string, start: number): { end: number; label: string; href: string } | null {
  if (text[start] !== "[") return null;
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) { i += 2; continue; }
    if (ch === "\n" || ch === "[") return null;
    if (ch === "]") break;
    i++;
  }
  if (i >= text.length || text[i] !== "]" || text[i + 1] !== "(") return null;
  const label = text.slice(start + 1, i);
  const hrefStart = i + 2;
  if (!text.startsWith("doan:", hrefStart)) return null;
  let j = hrefStart;
  while (j < text.length) {
    const ch = text[j];
    if (ch === "\n" || ch === " " || ch === "\t") return null;
    if (ch === ")") return { end: j + 1, label, href: text.slice(hrefStart, j) };
    j++;
  }
  return null;
}

// Rewrites only doan: reply chip links outside fenced code blocks and inline code spans.
export function formatAgentCopyText(text: string, canvas: CopyCanvas): string | null {
  if (text.trim() === "") return null;
  let out = "";
  let i = 0;
  let lineStart = true;
  while (i < text.length) {
    if (lineStart) {
      const rest = text.slice(i);
      const fence = /^( {0,3})(`{3,}|~{3,})/.exec(rest);
      const lineEnd = text.indexOf("\n", i);
      const afterLine = lineEnd === -1 ? text.length : lineEnd + 1;
      const info = text.slice(i + (fence ? fence[0].length : 0), lineEnd === -1 ? text.length : lineEnd);
      if (fence && (fence[2]![0] === "~" || !info.includes("`"))) {
        const mark = fence[2]!;
        let pos = afterLine;
        while (pos < text.length) {
          const nextNl = text.indexOf("\n", pos);
          const rowEnd = nextNl === -1 ? text.length : nextNl;
          const row = text.slice(pos, rowEnd);
          pos = nextNl === -1 ? text.length : nextNl + 1;
          const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(row)?.[1];
          if (close && close[0] === mark[0] && close.length >= mark.length) break;
        }
        out += text.slice(i, pos);
        i = pos;
        lineStart = true;
        continue;
      }
    }
    const ch = text[i]!;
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
    if (ch === "[") {
      const link = matchDoanLink(text, i);
      if (link) {
        const parsed = parseReplyAnchor(link.href);
        out += parsed ? replyChipCopyLabel(parsed, canvas) : link.label;
        lineStart = false;
        i = link.end;
        continue;
      }
    }
    out += ch;
    lineStart = ch === "\n";
    i++;
  }
  return out;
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
  if (quote === "") return { ...draft, segments: normalize(draft.segments) };
  if (draft.segments.length === 0) return { ...draft, segments: normalize(textSegments(quote)) };
  const last = draft.segments[draft.segments.length - 1]!;
  let separator = "\n\n";
  if (last.kind === "text") {
    if (last.text.endsWith("\n\n")) separator = "";
    else if (last.text.endsWith("\n")) separator = "\n";
  }
  return {
    ...draft,
    segments: normalize([...draft.segments, ...textSegments(`${separator}${quote}`)]),
  };
}
