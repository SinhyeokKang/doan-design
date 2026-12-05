import { expect, test } from "vitest";
import type { CanvasRow, FolderEntry } from "../main/view";
import { forgetPath, initialView, movedViewMemory, prunedViewMemory, showsAnyFrame, shouldRecord, type ViewMemory } from "./viewMemory";
import type { View } from "./viewport";

const fit: View = { x: 32, y: 80, scale: 0.5 };
const saved: View = { x: -300, y: -900, scale: 1.5 };
const viewport = { width: 1000, height: 800 };

test("a hand-over view wins over everything, with no first fit and no empty check", () => {
  const keep: View = { x: 5, y: 6, scale: 2 };
  expect(initialView({ keepView: keep, target: true, remembered: { view: saved, viewportLeft: 0 }, fit, viewportLeft: 0 }))
    .toEqual({ view: keep, firstFit: false, checkEmpty: false });
});

test("a frame or element target opens at the fit so the jump can follow, ignoring the memory", () => {
  expect(initialView({ target: true, remembered: { view: saved, viewportLeft: 0 }, fit, viewportLeft: 0 }))
    .toEqual({ view: fit, firstFit: true, checkEmpty: false });
});

test("a remembered view opens as it was left and asks for the empty check", () => {
  expect(initialView({ target: false, remembered: { view: saved, viewportLeft: 240 }, fit, viewportLeft: 240 }))
    .toEqual({ view: saved, firstFit: false, checkEmpty: true });
});

test("no memory opens at the fit and waits for the first fit", () => {
  expect(initialView({ target: false, fit, viewportLeft: 240 })).toEqual({ view: fit, firstFit: true, checkEmpty: false });
});

test("the area's left edge moving since the leave moves the view's x back by the same amount", () => {
  // The sidebar folded: the edge went from 240 to 0, so the board follows it 240 px to the left of where it was.
  expect(initialView({ target: false, remembered: { view: saved, viewportLeft: 240 }, fit, viewportLeft: 0 }).view).toEqual({ ...saved, x: saved.x + 240 });
  expect(initialView({ target: false, remembered: { view: saved, viewportLeft: 0 }, fit, viewportLeft: 240 }).view).toEqual({ ...saved, x: saved.x - 240 });
});

test("an unmeasured edge on either side applies no correction", () => {
  expect(initialView({ target: false, remembered: { view: saved, viewportLeft: null }, fit, viewportLeft: 240 }).view).toEqual(saved);
  expect(initialView({ target: false, remembered: { view: saved, viewportLeft: 240 }, fit, viewportLeft: null }).view).toEqual(saved);
});

test("the remembered view object is copied, not shared", () => {
  const remembered = { view: { ...saved }, viewportLeft: 0 };
  expect(initialView({ target: false, remembered, fit, viewportLeft: 0 }).view).not.toBe(remembered.view);
});

test("only a laid-out canvas with a settled view is recorded", () => {
  expect(shouldRecord({ hasFrame: true, status: null, firstFitPending: false })).toBe(true);
  expect(shouldRecord({ hasFrame: false, status: null, firstFitPending: false })).toBe(false);
  for (const status of ["noWidth", "failed", "loading"] as const) expect(shouldRecord({ hasFrame: true, status, firstFitPending: false })).toBe(false);
  // The first fit was never settled, so its provisional view is not what the person saw.
  expect(shouldRecord({ hasFrame: true, status: null, firstFitPending: true })).toBe(false);
});

test("a view shows frames that overlap the area and not those entirely outside it", () => {
  const frames = [{ x: 0, y: 0, width: 400, height: 300 }];
  expect(showsAnyFrame({ x: 0, y: 0, scale: 1 }, frames, viewport)).toBe(true);
  // Partly on screen counts.
  expect(showsAnyFrame({ x: -300, y: -200, scale: 1 }, frames, viewport)).toBe(true);
  expect(showsAnyFrame({ x: 1000, y: 0, scale: 1 }, frames, viewport)).toBe(false);
  expect(showsAnyFrame({ x: 0, y: -300, scale: 1 }, frames, viewport)).toBe(false);
  // Scale moves the frame on screen too.
  expect(showsAnyFrame({ x: 900, y: 0, scale: 0.1 }, [{ x: 0, y: 0, width: 4000, height: 300 }], viewport)).toBe(true);
});

test("one visible frame among many is enough, and no frames at all shows none", () => {
  const frames = [{ x: 5000, y: 5000, width: 10, height: 10 }, { x: 10, y: 10, width: 10, height: 10 }];
  expect(showsAnyFrame({ x: 0, y: 0, scale: 1 }, frames, viewport)).toBe(true);
  expect(showsAnyFrame({ x: 0, y: 0, scale: 1 }, [], viewport)).toBe(false);
});

const row = (path: string): CanvasRow => ({ path } as CanvasRow);
const list = (path: string, ...canvases: string[]): FolderEntry => ({ path, kind: "list", canvases: canvases.map(row) } as unknown as FolderEntry);
const other = (path: string, kind: string): FolderEntry => ({ path, kind } as unknown as FolderEntry);
const item = (view: View) => ({ view, viewportLeft: 0 });
const memory = (): ViewMemory => ({
  views: new Map([
    ["/w/a", new Map([["a1.html", item(saved)], ["a2.html", item(fit)]])],
    ["/w/b", new Map([["b1.html", item(saved)]])],
    ["/w/c", new Map([["c1.html", item(saved)]])],
    ["/w/d", new Map([["d1.html", item(saved)]])],
  ]),
  lastPath: new Map([["/w/a", "a1.html"], ["/w/b", "b1.html"]]),
});

test("pruning drops unregistered roots and canvases missing from a listed root", () => {
  const next = prunedViewMemory(memory(), [list("/w/a", "a1.html"), list("/w/b", "b1.html"), other("/w/c", "loading"), other("/w/d", "error")]);
  expect([...next.views.keys()].sort()).toEqual(["/w/a", "/w/b", "/w/c", "/w/d"]);
  expect([...(next.views.get("/w/a")?.keys() ?? [])]).toEqual(["a1.html"]);
  const gone = prunedViewMemory(memory(), [list("/w/a", "a1.html", "a2.html")]);
  expect([...gone.views.keys()]).toEqual(["/w/a"]);
  expect([...gone.lastPath.keys()]).toEqual(["/w/a"]);
});

test("pruning keeps the memory of a root that is loading or in a problem state", () => {
  const next = prunedViewMemory(memory(), [other("/w/a", "loading"), other("/w/b", "notFound")]);
  expect(next.views.get("/w/a")?.size).toBe(2);
  expect(next.views.get("/w/b")?.size).toBe(1);
  expect(next.lastPath.get("/w/a")).toBe("a1.html");
});

test("pruning keeps every canvas of a list that could not read one of its folders", () => {
  const partial = { ...list("/w/a", "a1.html"), unreadableFolder: true } as FolderEntry;
  expect(prunedViewMemory(memory(), [partial]).views.get("/w/a")?.size).toBe(2);
});

test("pruning does not mutate its input", () => {
  const before = memory();
  prunedViewMemory(before, []);
  expect(before.views.size).toBe(4);
});

test("a moved canvas takes its memory and last-canvas mark to the new path", () => {
  const next = movedViewMemory(memory(), "/w/a", "a1.html", "moved.html");
  expect(next.views.get("/w/a")?.has("a1.html")).toBe(false);
  expect(next.views.get("/w/a")?.get("moved.html")).toEqual(item(saved));
  expect(next.lastPath.get("/w/a")).toBe("moved.html");
  // Other roots and paths are untouched.
  expect(next.views.get("/w/b")).toEqual(memory().views.get("/w/b"));
  expect(next.lastPath.get("/w/b")).toBe("b1.html");
});

test("a move onto a path with a stale memory overwrites it", () => {
  const next = movedViewMemory(memory(), "/w/a", "a1.html", "a2.html");
  expect(next.views.get("/w/a")?.get("a2.html")).toEqual(item(saved));
  expect(next.views.get("/w/a")?.size).toBe(1);
});

test("a move of a canvas with no memory still clears the stale memory at the new path", () => {
  const next = movedViewMemory(memory(), "/w/a", "never-seen.html", "a2.html");
  expect(next.views.get("/w/a")?.has("a2.html")).toBe(false);
});

test("forgetting a path removes only that canvas's view and leaves the last-canvas mark for reentry", () => {
  const next = forgetPath(memory(), "/w/a", "a1.html");
  expect([...(next.views.get("/w/a")?.keys() ?? [])]).toEqual(["a2.html"]);
  expect(next.views.get("/w/b")?.size).toBe(1);
  expect(forgetPath(memory(), "/w/zzz", "x.html").views.size).toBe(4);
});
