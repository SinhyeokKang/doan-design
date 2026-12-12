import { findMatches, findText, type FindPiece } from "../main/canvasScript";
import { DOC_FIND_MAX } from "./protocol";

// Find inside the document page: the board's folding (canvasScript findText: case, NFC, whitespace runs, no-break
// spaces), matched per block, painted with CSS Custom Highlights so the drawn document is never changed. A diagram's
// labels are not counted: they are mermaid's drawing, not the document's text.

const ALL = "doan-find";
const CURRENT = "doan-find-current";
// The find bar covers the top of the document area (16 + 32 + 8, DESIGN's bar): a match under it is not in view.
const TOP_CLEAR = 56;
const BOTTOM_CLEAR = 8;

let query: string | null = null;
let ranges: Range[] = [];
let current = -1;
let accentSheet: CSSStyleSheet | null = null;

export interface DocFindAnswer { query: string; total: number; current: number }

function blockOf(element: Element, root: Element, blocks: Map<Element, Element>): Element {
  const known = blocks.get(element);
  if (known !== undefined) return known;
  const block = element === root || !getComputedStyle(element).display.startsWith("inline") ? element : blockOf(element.parentElement ?? root, root, blocks);
  blocks.set(element, block);
  return block;
}

function collect(root: HTMLElement, wanted: string): Range[] {
  const found: Range[] = [];
  const blocks = new Map<Element, Element>();
  let block: Element | null = null;
  let nodes: Text[] = [];
  let pieces: FindPiece[] = [];
  const flush = () => {
    if (nodes.length > 0 && found.length < DOC_FIND_MAX) {
      for (const match of findMatches(findText(pieces), wanted, DOC_FIND_MAX - found.length)) {
        const start = nodes[match.start[0]], end = nodes[match.end[0]];
        if (start === undefined || end === undefined) continue;
        const range = document.createRange();
        range.setStart(start, match.start[1]);
        range.setEnd(end, match.end[1]);
        found.push(range);
      }
    }
    nodes = [];
    pieces = [];
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null && found.length < DOC_FIND_MAX; node = walker.nextNode()) {
    const holder = node.parentElement;
    if (holder === null || holder.closest(".doan-mermaid") !== null) continue;
    const own = blockOf(holder, root, blocks);
    if (own !== block) { flush(); block = own; }
    nodes.push(node as Text);
    pieces.push({ text: (node as Text).data, pre: /^(pre|pre-wrap|break-spaces)$/.test(getComputedStyle(holder).whiteSpace) });
  }
  flush();
  return found;
}

function paint(): void {
  CSS.highlights.set(ALL, new Highlight(...ranges.filter((_, index) => index !== current)));
  const shown = ranges[current];
  CSS.highlights.set(CURRENT, shown === undefined ? new Highlight() : new Highlight(shown));
}

// Moves the view only for a match not already whole in view below the bar.
function reveal(): void {
  const range = ranges[current];
  if (range === undefined) return;
  const box = range.getBoundingClientRect();
  if (box.top >= TOP_CLEAR && box.bottom <= innerHeight - BOTTOM_CLEAR && box.left >= 0 && box.right <= innerWidth) return;
  range.startContainer.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
  const after = range.getBoundingClientRect();
  if (after.top < TOP_CLEAR || after.bottom > innerHeight - BOTTOM_CLEAR) window.scrollBy(0, after.top - (TOP_CLEAR + (innerHeight - TOP_CLEAR - BOTTOM_CLEAR - after.height) / 2));
}

const answer = (): DocFindAnswer | null => query === null ? null : { query, total: ranges.length, current };

// The window's accent as the board paints its matches (styles.css .find-hit: 20 % and 55 %); "" keeps doc.css's.
function setAccent(accent: string): void {
  if (accent === "") return;
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(accent);
  if (hex === null) return;
  const [r, g, b] = hex.slice(1).map(part => parseInt(part, 16));
  if (accentSheet === null) {
    accentSheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, accentSheet];
  }
  accentSheet.replaceSync(`::highlight(${ALL}) { background-color: rgba(${r}, ${g}, ${b}, 0.2); } ::highlight(${CURRENT}) { background-color: rgba(${r}, ${g}, ${b}, 0.55); }`);
}

export function docFind(root: HTMLElement, text: string, accent: string): DocFindAnswer {
  setAccent(accent);
  query = text;
  ranges = collect(root, findText([{ text, pre: false }]).text);
  current = ranges.length > 0 ? 0 : -1;
  paint();
  reveal();
  return { query, total: ranges.length, current };
}

export function docFindStep(direction: 1 | -1): DocFindAnswer | null {
  if (query === null) return null;
  if (ranges.length > 0) {
    current = current < 0 ? (direction === 1 ? 0 : ranges.length - 1) : (current + direction + ranges.length) % ranges.length;
    paint();
    reveal();
  }
  return answer();
}

// After a redraw the find runs again over the new text, keeping the current match's place where it still can.
export function docFindAgain(root: HTMLElement | null): DocFindAnswer | null {
  if (query === null) return null;
  ranges = root === null ? [] : collect(root, findText([{ text: query, pre: false }]).text);
  current = ranges.length === 0 ? -1 : Math.min(Math.max(current, 0), ranges.length - 1);
  paint();
  return answer();
}

export function docFindClear(): void {
  query = null;
  ranges = [];
  current = -1;
  CSS.highlights.delete(ALL);
  CSS.highlights.delete(CURRENT);
}
