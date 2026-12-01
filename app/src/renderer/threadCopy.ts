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

function matchDoanLink(text: string, start: number): { end: number; label: string; href: string } | null {
  if (text[start] !== "[") return null;
  let i = start + 1;
  let bracketDepth = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) { i += 2; continue; }
    if (ch === "[") { bracketDepth++; i++; continue; }
    if (ch === "]") {
      if (bracketDepth === 0) break;
      bracketDepth--;
      i++;
      continue;
    }
    i++;
  }
  if (i >= text.length || text[i] !== "]" || text[i + 1] !== "(") return null;
  const label = text.slice(start + 1, i);
  const hrefStart = i + 2;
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
      return { end: closeAt + 1, label, href: text.slice(hrefStart, j) };
    }
    if (ch === "(") { parenDepth++; j++; continue; }
    if (ch === ")") {
      if (parenDepth === 0) return { end: j + 1, label, href: text.slice(hrefStart, j) };
      parenDepth--;
      j++;
      continue;
    }
    j++;
  }
  return null;
}

export function formatAgentCopyText(text: string, canvas: CopyCanvas): string | null {
  if (text.trim() === "") return null;
  let out = "";
  let i = 0;
  let lineStart = true;
  while (i < text.length) {
    if (lineStart) {
      const lineEnd = text.indexOf("\n", i);
      const rowEnd = lineEnd === -1 ? text.length : lineEnd;
      const afterLine = lineEnd === -1 ? text.length : lineEnd + 1;
      const line = text.slice(i, rowEnd);
      const fence = /^( {0,3})(`{3,}|~{3,})/.exec(line);
      const info = fence ? line.slice(fence[0].length) : "";
      if (fence && (fence[2]![0] === "~" || !info.includes("`"))) {
        const mark = fence[2]!;
        let pos = afterLine;
        while (pos < text.length) {
          const nextNl = text.indexOf("\n", pos);
          const end = nextNl === -1 ? text.length : nextNl;
          const row = text.slice(pos, end);
          pos = nextNl === -1 ? text.length : nextNl + 1;
          const close = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/.exec(row)?.[1];
          if (close && close[0] === mark[0] && close.length >= mark.length) break;
        }
        out += text.slice(i, pos);
        i = pos;
        lineStart = true;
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
    if (ch === "[") {
      const link = matchDoanLink(text, i);
      if (link) {
        const parsed = parseReplyAnchor(link.href);
        if (parsed) {
          const view = replyChipView(parsed, canvas);
          out += view.canvasName ? `${view.label} · ${view.canvasName}` : view.label;
        } else {
          out += link.label;
        }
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
