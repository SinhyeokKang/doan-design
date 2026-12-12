import type { CanvasRow } from "../main/view";

function fileNameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function canvasLabel(row: CanvasRow): string {
  return canvasStem(row.path);
}

// Every canvas name the app shows goes through this one rule.
export function canvasStem(path: string): string {
  const fileName = fileNameOf(path);
  const stem = fileName.toLowerCase().endsWith(".html") ? fileName.slice(0, -".html".length) : fileName;
  return stem === "" ? fileName : stem;
}

// A frame is named by its title, else its id (PRODUCT §5 item 2 'Prototype window'); a blank title is no title. Every frame name the
// app shows goes through these two.
export function frameTitle(title: string | undefined): string | undefined {
  return title?.trim() || undefined;
}

export function frameName(frame: { id: string; title?: string | undefined }): string {
  return frameTitle(frame.title) ?? frame.id;
}

// The name a label, a drawer row or a Quick Open line shows.
export function frameShownName(frame: { id: string; title?: string | undefined }): string {
  return frameName(frame) || "(no id)";
}

// `parent` is the nearest enclosing frame's index in the same list. Ancestors come first in document order, so one
// that is not an earlier frame (a parent left out of the list) makes the frame top-level.
function parentOf(frames: readonly { parent?: number }[], index: number): number | undefined {
  const parent = frames[index]?.parent;
  return parent !== undefined && Number.isInteger(parent) && parent >= 0 && parent < index ? parent : undefined;
}

// Siblings count from 1 in document order: `2`, then `2.1` under it. Every surface numbers frames this way.
export function frameNumbers(frames: readonly { parent?: number }[]): string[] {
  const numbers: string[] = [];
  const children = new Map<number | undefined, number>();
  frames.forEach((_, index) => {
    const parent = parentOf(frames, index);
    const count = (children.get(parent) ?? 0) + 1;
    children.set(parent, count);
    numbers.push(parent === undefined ? `${count}` : `${numbers[parent]}.${count}`);
  });
  return numbers;
}

export function frameDepths(frames: readonly { parent?: number }[]): number[] {
  const depths: number[] = [];
  frames.forEach((_, index) => {
    const parent = parentOf(frames, index);
    depths.push(parent === undefined ? 0 : depths[parent]! + 1);
  });
  return depths;
}

// Outermost first.
export function frameAncestors(frames: readonly { parent?: number }[], index: number): number[] {
  const ancestors: number[] = [];
  for (let at = parentOf(frames, index); at !== undefined; at = parentOf(frames, at)) ancestors.push(at);
  return ancestors.reverse();
}

// WAI-ARIA APG Tree View. A longer buffer searches from the current row inclusive, so typing "ab" stays on "abacus"
// rather than jumping to "abbey".
export function typeaheadNext(visibleKeys: readonly string[], currentIndex: number, buffer: string): number | null {
  const count = visibleKeys.length;
  if (buffer === "" || count === 0) return null;
  const lower = visibleKeys.map((key) => key.toLowerCase());
  const needle = buffer.toLowerCase();
  const search = (prefix: string, from: number): number | null => {
    for (let step = 0; step < count; step += 1) {
      const index = (from + step) % count;
      if (lower[index]?.startsWith(prefix)) return index;
    }
    return null;
  };
  // Code points, not UTF-16 units: an emoji is one typed character.
  const chars = [...needle];
  const first = chars[0] ?? "";
  if (chars.every((char) => char === first)) return search(first, currentIndex + 1);
  return search(needle, Math.max(currentIndex, 0));
}

// The moved canvas's row keeps its state, and the folders it moved into open.
export function moveExpanded(paths: readonly string[], from: string, to: string): string[] {
  const next = new Set(paths.filter(path => path !== from));
  const parts = to.split("/");
  for (let i = 2; i < parts.length; i++) next.add(parts.slice(0, i).join("/"));
  if (paths.includes(from)) next.add(to);
  return [...next];
}

export function rowProblem(row: CanvasRow): { sentence: string } | null {
  if (!row.error) return null;
  return { sentence: "Can’t read this canvas. Run doan check in a terminal." };
}
