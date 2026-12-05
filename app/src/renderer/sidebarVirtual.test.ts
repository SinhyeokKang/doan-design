import { describe, expect, test } from "vitest";
import { ariaPosition, keptOrder, pinnedRows, rowOffsets, sameLayout, visibleRange } from "./sidebarVirtual";

// The sidebar draws only the rows near its view (PRODUCT §5 item 1 keeps every rule); these are the parts with no DOM.
describe("rowOffsets", () => {
  const rows = [{ key: "a", gap: 0 }, { key: "b", gap: 4 }, { key: "c", gap: 8 }];
  test("stacks each row's gap and its measured height, else the estimate, ending with the total", () => {
    expect(rowOffsets(rows, new Map([["a", 32], ["c", 88]]), () => 32)).toEqual([0, 32, 68, 164]);
  });
  test("asks the estimate only for unmeasured rows, with the row itself", () => {
    const asked: string[] = [];
    rowOffsets(rows, new Map([["b", 40]]), row => { asked.push(row.key); return 30; });
    expect(asked).toEqual(["a", "c"]);
  });
  test("a measurement is keyed by the row's identity, so it follows the row to a new place", () => {
    expect(rowOffsets([rows[2]!, rows[0]!], new Map([["c", 88]]), () => 32)).toEqual([0, 96, 128]);
  });
  test("no rows: a total of zero", () => {
    expect(rowOffsets([], new Map(), () => 32)).toEqual([0]);
  });
});

describe("visibleRange", () => {
  // Ten 32px rows: 0, 32, …, 320.
  const offsets = Array.from({ length: 11 }, (_, index) => index * 32);
  test("the rows that cross the view, end exclusive", () => {
    expect(visibleRange(offsets, 0, 64, 0)).toEqual({ start: 0, end: 2 });
    expect(visibleRange(offsets, 40, 64, 0)).toEqual({ start: 1, end: 4 });
  });
  test("the overscan widens it by that many px on each side, within the rows", () => {
    expect(visibleRange(offsets, 128, 64, 64)).toEqual({ start: 2, end: 8 });
    expect(visibleRange(offsets, 0, 64, 1000)).toEqual({ start: 0, end: 10 });
  });
  test("a row that only touches an edge is out", () => {
    expect(visibleRange(offsets, 32, 32, 0)).toEqual({ start: 1, end: 2 });
  });
  test("a view scrolled past the rows, or above them, keeps a range inside the list", () => {
    expect(visibleRange(offsets, 900, 64, 0)).toEqual({ start: 10, end: 10 });
    expect(visibleRange(offsets, -50, 64, 0)).toEqual({ start: 0, end: 1 });
  });
  test("rows of different heights and an empty list", () => {
    expect(visibleRange([0, 32, 120, 152], 100, 40, 0)).toEqual({ start: 1, end: 3 });
    expect(visibleRange([0], 0, 500, 500)).toEqual({ start: 0, end: 0 });
  });
});

describe("pinnedRows", () => {
  test("holds the roving, focused, menu and dragged rows and the viewed canvas row with its list", () => {
    expect([...pinnedRows({ roving: "r", focused: "f", menu: "m", dragged: "d", viewed: ["v", "v#list"] })].sort()).toEqual(["d", "f", "m", "r", "v", "v#list"]);
  });
  test("leaves out what is absent and keeps one of each", () => {
    expect([...pinnedRows({ roving: "r", focused: "r", menu: null, dragged: undefined, viewed: [] })]).toEqual(["r"]);
    expect(pinnedRows({}).size).toBe(0);
  });
});

describe("ariaPosition", () => {
  const level = (rows: [string, number][]) => rows.map(([key, value]) => ({ key, level: value }));
  test("each row's place among the rows of its level under the same parent, counted over every row", () => {
    const rows = level([["p1", 1], ["ds", 2], ["b", 3], ["inputs", 3], ["a", 4], ["c1", 5], ["c2", 5], ["cv", 2], ["broken", 3], ["p2", 1], ["p3", 1], ["x", 2]]);
    const at = ariaPosition(rows);
    expect(rows.map(row => [row.key, at.get(row.key)?.posinset, at.get(row.key)?.setsize])).toEqual([
      ["p1", 1, 3], ["ds", 1, 2], ["b", 1, 2], ["inputs", 2, 2], ["a", 1, 1], ["c1", 1, 2], ["c2", 2, 2], ["cv", 2, 2], ["broken", 1, 1], ["p2", 2, 3], ["p3", 3, 3], ["x", 1, 1],
    ]);
  });
  test("a deeper level between siblings does not split them", () => {
    const at = ariaPosition(level([["h", 2], ["f", 3], ["in", 4], ["deep", 5], ["g", 3]]));
    expect([at.get("f"), at.get("g")]).toEqual([{ posinset: 1, setsize: 2 }, { posinset: 2, setsize: 2 }]);
  });
  test("no rows: nothing", () => {
    expect(ariaPosition([]).size).toBe(0);
  });
});

describe("keptOrder", () => {
  const at = (keys: string[]) => new Map(keys.map((key, index) => [key, index]));
  test("null when every key keeps its order, rows added between or not", () => {
    expect(keptOrder(["a", "b", "c"], at(["a", "x", "b", "c"]))).toBeNull();
  });
  test("a key moved far away, or a block moved, leaves the rest kept", () => {
    expect([...keptOrder(["a", "b", "c", "d", "e"], at(["d", "a", "b", "c", "e"]))!].sort()).toEqual(["a", "b", "c", "e"]);
    expect([...keptOrder(["p1", "h1", "p2", "h2", "x", "y"], at(["p2", "h2", "x", "y", "p1", "h1"]))!].sort()).toEqual(["h2", "p2", "x", "y"]);
  });
  test("a key that left is not kept", () => {
    expect([...keptOrder(["a", "b", "c"], at(["a", "c"]))!].sort()).toEqual(["a", "c"]);
  });
});

describe("sameLayout", () => {
  const items = (keys: string[]) => keys.map(key => ({ key }));
  test("a render that only scrolled keeps the same keys and offsets", () => {
    expect(sameLayout({ keys: ["a", "b"], offsets: [0, 32, 64] }, items(["a", "b"]), [0, 32, 64])).toBe(true);
  });
  test("a measurement, an item that opened or moved, or a new order is a change", () => {
    expect(sameLayout({ keys: ["a", "b"], offsets: [0, 32, 64] }, items(["a", "b"]), [0, 40, 72])).toBe(false);
    expect(sameLayout({ keys: ["a", "b"], offsets: [0, 32, 64] }, items(["a", "x", "b"]), [0, 32, 64, 96])).toBe(false);
    expect(sameLayout({ keys: ["a", "b"], offsets: [0, 32, 64] }, items(["b", "a"]), [0, 32, 64])).toBe(false);
  });
});
