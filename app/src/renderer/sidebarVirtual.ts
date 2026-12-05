// The sidebar's virtual list (PRODUCT §5 item 1): it draws only the rows near its view, the pinned rows always.
// `gap`: the row's own space above and below its measured content (its wrapper's padding).
export interface VirtualRow { key: string; gap: number }

// Each row's top, then the total. A measurement is keyed by the row's identity, so it follows the row when it moves.
export function rowOffsets<R extends VirtualRow>(rows: readonly R[], measured: ReadonlyMap<string, number>, estimate: (row: R) => number): number[] {
  const offsets = [0];
  let at = 0;
  for (const row of rows) { at += row.gap + (measured.get(row.key) ?? estimate(row)); offsets.push(at); }
  return offsets;
}

// The rows crossing [scrollTop − overscan, scrollTop + viewport + overscan), `end` exclusive; a row that only touches
// an edge is out.
export function visibleRange(offsets: readonly number[], scrollTop: number, viewportHeight: number, overscanPx: number): { start: number; end: number } {
  const count = offsets.length - 1, top = scrollTop - overscanPx, bottom = scrollTop + viewportHeight + overscanPx;
  // The first row ending below `top`, then the first row starting at or below `bottom`.
  const first = (test: (index: number) => boolean) => { let low = 0, high = count; while (low < high) { const mid = (low + high) >> 1; if (test(mid)) high = mid; else low = mid + 1; } return low; };
  const start = first(index => offsets[index + 1]! > top);
  return { start, end: Math.max(start, first(index => offsets[index]! >= bottom)) };
}

// Rows drawn wherever the view is: focus and Tab need the roving and focused rows, an open menu its row, a drag its
// row's pointer capture, and the viewed canvas's conversation list its pointer and focus holds.
export function pinnedRows(rows: { roving?: string | null | undefined; focused?: string | null | undefined; menu?: string | null | undefined; dragged?: string | null | undefined; viewed?: readonly string[] }): Set<string> {
  return new Set([rows.roving, rows.focused, rows.menu, rows.dragged, ...rows.viewed ?? []].filter((key): key is string => !!key));
}

// aria-posinset and aria-setsize over every row, drawn or not: a row's siblings are the rows of its level under the same
// parent, the nearest row above of a lower level.
export function ariaPosition(rows: readonly { key: string; level: number }[]): Map<string, { posinset: number; setsize: number }> {
  const positions = new Map<string, { posinset: number; setsize: number }>();
  // One open sibling set per level, deepest last.
  const open: { level: number; members: { posinset: number; setsize: number }[] }[] = [];
  const close = (above: number) => { while (open.length && open.at(-1)!.level > above) { const set = open.pop()!; for (const member of set.members) member.setsize = set.members.length; } };
  for (const row of rows) {
    close(row.level);
    let set = open.at(-1);
    if (set?.level !== row.level) { set = { level: row.level, members: [] }; open.push(set); }
    const position = { posinset: set.members.length + 1, setsize: 0 };
    set.members.push(position);
    positions.set(row.key, position);
  }
  close(-Infinity);
  return positions;
}

// The keys of `before` that kept their order among each other in `now` (a longest run in the same relative order); the
// rest moved, or left. Null when nothing moved or left.
export function keptOrder(before: readonly string[], now: ReadonlyMap<string, number>): Set<string> | null {
  const places = before.map(key => now.get(key));
  if (places.every((at, index) => at !== undefined && (index === 0 || at > places[index - 1]!))) return null;
  // Patience sorting: `tails[l]` ends the best run of length l + 1; `back` links each index to its run's previous one.
  const tails: number[] = [], back: number[] = new Array(before.length).fill(-1);
  places.forEach((at, index) => {
    if (at === undefined) return;
    let low = 0, high = tails.length;
    while (low < high) { const mid = (low + high) >> 1; if (places[tails[mid]!]! < at) low = mid + 1; else high = mid; }
    if (low > 0) back[index] = tails[low - 1]!;
    tails[low] = index;
  });
  const kept = new Set<string>();
  for (let index = tails.at(-1) ?? -1; index >= 0; index = back[index]!) kept.add(before[index]!);
  return kept;
}

// Whether a render kept every item and offset of the layout drawn before: true for a render a scroll alone caused.
export function sameLayout(before: { keys: readonly string[]; offsets: readonly number[] }, items: readonly { key: string }[], offsets: readonly number[]): boolean {
  if (before.keys.length !== items.length || before.offsets.length !== offsets.length) return false;
  for (let index = 0; index < items.length; index++) if (before.keys[index] !== items[index]!.key) return false;
  for (let index = 0; index < offsets.length; index++) if (before.offsets[index] !== offsets[index]) return false;
  return true;
}
