import { expect, it, vi } from "vitest";
import { ControlPages } from "./controlPages";

it("keeps later pages on the inspected set when live records change", () => {
  const pages = new ControlPages<{ id: string }>();
  let records = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const first = pages.read("owner", "query", () => records, 1);
  records = [{ id: "new" }, { id: "c" }];
  expect(first.items).toEqual([{ id: "a" }]);
  if (!first.nextCursor) throw new Error("missing continuation");
  const second = pages.read("owner", "query", () => records, 1, first.nextCursor);
  expect(second.items).toEqual([{ id: "b" }]);
  expect(() => pages.read("other", "query", () => records, 1, first.nextCursor!)).toThrow("cursor_stale");
  expect(() => pages.read("owner", "different", () => records, 1, first.nextCursor!)).toThrow("cursor_stale");
});

it("expires cursors explicitly instead of mixing an old page with a fresh query", () => {
  const pages = new ControlPages<number>();
  const first = pages.read("owner", "query", () => [1, 2], 1);
  if (!first.nextCursor) throw new Error("missing continuation");
  const now = Date.now(); const clock = vi.spyOn(Date, "now").mockReturnValue(now + 6 * 60_000);
  try { expect(() => pages.read("owner", "query", () => [9], 1, first.nextCursor!)).toThrow("cursor_stale"); }
  finally { clock.mockRestore(); }
});


it("refuses oversized snapshots and expires cursors when the retained query budget is reached", () => {
  const pages = new ControlPages<string>();
  expect(() => pages.read("owner", "oversized", () => ["x".repeat(16 * 1024 * 1024)], 1)).toThrow("result_limit");
  const row = "x".repeat(7 * 1024 * 1024), first = pages.read("owner", "first", () => [row, "tail"], 1);
  if (!first.nextCursor) throw new Error("missing continuation");
  for (let index = 0; index < 9; index++) pages.read("owner", `query-${index}`, () => [row], 1);
  expect(() => pages.read("owner", "first", () => [], 1, first.nextCursor!)).toThrow("cursor_stale");
});
