import { expect, it } from "vitest";
import type { CanvasRow } from "../main/view";
import { chooseOrder, effectiveOrder, sortedCanvases } from "./canvasOrder";
import { sidebarGroups, type FolderNode } from "./sidebarGroups";

const row = (path: string, mtimeMs?: number): CanvasRow => ({ path, url: path, ...(mtimeMs === undefined ? {} : { mtimeMs }) });
const paths = (rows: CanvasRow[]) => rows.map(item => item.path.split("/").at(-1));

it("lists the newest modified canvas first", () => {
  expect(paths(sortedCanvases([row(".doan/canvases/a.html", 1), row(".doan/canvases/b.html", 3), row(".doan/canvases/c.html", 2)]))).toEqual(["b.html", "c.html", "a.html"]);
});
it("puts canvases without an mtime after those with one", () => {
  expect(paths(sortedCanvases([row(".doan/canvases/a.html"), row(".doan/canvases/b.html", 0), row(".doan/canvases/c.html", 5)]))).toEqual(["c.html", "b.html", "a.html"]);
});
it("breaks ties by natural file stem, then path, and does not mutate the input", () => {
  const input = [row(".doan/canvases/page10.html", 1), row(".doan/canvases/page2.html", 1), row(".doan/canvases/x/page2.html", 1), row(".doan/canvases/m.html")];
  const before = [...input];
  expect(sortedCanvases(input).map(item => item.path)).toEqual([".doan/canvases/page2.html", ".doan/canvases/x/page2.html", ".doan/canvases/page10.html", ".doan/canvases/m.html"]);
  expect(input).toEqual(before);
});
it("breaks ties by the sidebar's label, whatever the extension's case", () => {
  // Under the collator `-` sorts before `.`, so comparing `b.HTML` unstripped would put `b-a` first.
  expect(paths(sortedCanvases([row(".doan/canvases/b-a.html", 1), row(".doan/canvases/b.HTML", 1)]))).toEqual(["b.HTML", "b-a.html"]);
});
it("orders both groups the same way", () => {
  const groups = sidebarGroups(sortedCanvases([row(".doan/ds/a.html", 1), row(".doan/ds/b.html", 2), row(".doan/canvases/c.html", 1), row(".doan/canvases/d.html", 2)]));
  expect(groups.map(group => paths(group.rows as CanvasRow[]))).toEqual([["b.html", "a.html"], ["d.html", "c.html"]]);
});
it("orders folder nodes by the same rule as canvases, a folder named by its folder name", () => {
  const folder = (path: string, mtimeMs?: number): FolderNode => ({ kind: "folder", path, name: path.split("/").at(-1)!, open: false, rows: [], children: [], ...(mtimeMs === undefined ? {} : { mtimeMs }) });
  const items = [row(".doan/ds/page10.html", 1), folder(".doan/ds/page2", 1), folder(".doan/ds/late"), row(".doan/ds/new.html", 4), folder(".doan/ds/newer", 5)];
  expect(sortedCanvases(items).map(item => item.path)).toEqual([".doan/ds/newer", ".doan/ds/new.html", ".doan/ds/page2", ".doan/ds/page10.html", ".doan/ds/late"]);
});

// Name order (canvas-sort): natural, case-insensitive, by folder name or canvas stem; never reads times.
const nameOrder = (items: (CanvasRow | FolderNode)[]) => sortedCanvases(items, "name").map(item => item.path);
const dir = (path: string, mtimeMs?: number): FolderNode => ({ kind: "folder", path, name: path.split("/").at(-1)!, open: false, rows: [], children: [], ...(mtimeMs === undefined ? {} : { mtimeMs }) });

it("orders numbered names by their numbers in name order", () => {
  const items = [row(".doan/ds/020-010b-products-detail.html", 9), row(".doan/ds/000-010-signin.html", 1), row(".doan/ds/010-050a-members.html", 5)];
  expect(nameOrder(items)).toEqual([".doan/ds/000-010-signin.html", ".doan/ds/010-050a-members.html", ".doan/ds/020-010b-products-detail.html"]);
  expect(nameOrder([row(".doan/ds/page10.html", 1), row(".doan/ds/page2.html", 0)])).toEqual([".doan/ds/page2.html", ".doan/ds/page10.html"]);
});
it("ignores case in name order", () => {
  expect(nameOrder([row(".doan/ds/Beta.html", 9), row(".doan/ds/alpha.html", 1), row(".doan/ds/Gamma.html", 5)])).toEqual([".doan/ds/alpha.html", ".doan/ds/Beta.html", ".doan/ds/Gamma.html"]);
});
it("treats names differing only in case as equal, then orders them by path", () => {
  expect(nameOrder([row(".doan/ds/a.html", 1), row(".doan/ds/A.html", 2)])).toEqual([".doan/ds/A.html", ".doan/ds/a.html"]);
  expect(nameOrder([row(".doan/ds/A.html", 2), row(".doan/ds/a.html", 1)])).toEqual([".doan/ds/A.html", ".doan/ds/a.html"]);
  // Equal labels fall back to the code-unit path order, so each upper-case name comes just before its lower-case twin.
  expect(nameOrder([row(".doan/ds/b.html"), row(".doan/ds/a.html"), row(".doan/ds/B.html"), row(".doan/ds/A.html")])).toEqual([".doan/ds/A.html", ".doan/ds/a.html", ".doan/ds/B.html", ".doan/ds/b.html"]);
});
it("puts a name before a longer name it prefixes, for canvases and folders", () => {
  expect(nameOrder([row(".doan/ds/foo-bar.html", 9), row(".doan/ds/foo.html", 1)])).toEqual([".doan/ds/foo.html", ".doan/ds/foo-bar.html"]);
  expect(nameOrder([row(".doan/ds/foo-bar.html", 9), dir(".doan/ds/foo", 1)])).toEqual([".doan/ds/foo", ".doan/ds/foo-bar.html"]);
});
it("puts a folder before the canvas of the same name", () => {
  expect(nameOrder([row(".doan/ds/inputs.html", 9), dir(".doan/ds/inputs", 1)])).toEqual([".doan/ds/inputs", ".doan/ds/inputs.html"]);
});
it("orders names with spaces and Korean naturally", () => {
  expect(nameOrder([row(".doan/ds/입력 폼.html", 9), row(".doan/ds/a b.html", 1), row(".doan/ds/a.html", 5), dir(".doan/ds/가나", 2)])).toEqual([".doan/ds/a.html", ".doan/ds/a b.html", ".doan/ds/가나", ".doan/ds/입력 폼.html"]);
});
it("places a row without an mtime at its name in name order", () => {
  expect(nameOrder([row(".doan/ds/c.html", 3), row(".doan/ds/b.html"), dir(".doan/ds/a")])).toEqual([".doan/ds/a", ".doan/ds/b.html", ".doan/ds/c.html"]);
});
it("gives the same name order whatever the input order or modified times", () => {
  const items = [row(".doan/ds/b.html", 1), dir(".doan/ds/a", 2), row(".doan/ds/A.html", 3), row(".doan/ds/c.html", 4)];
  const expected = nameOrder(items);
  expect(nameOrder([...items].reverse())).toEqual(expected);
  expect(nameOrder([items[2]!, items[0]!, items[3]!, items[1]!])).toEqual(expected);
  expect(nameOrder(items.map((item, index) => ({ ...item, mtimeMs: 100 - index })))).toEqual(expected);
});
it("keeps the last-edited order when the order is given explicitly", () => {
  expect(paths(sortedCanvases([row(".doan/canvases/a.html", 1), row(".doan/canvases/b.html", 3)], "edited"))).toEqual(["b.html", "a.html"]);
});

// Inheritance: a folder's own saved order, else its nearest saved ancestor's, else its group's, else last edited.
it("finds a folder's effective order from itself, its ancestors, its group, then the default", () => {
  expect(effectiveOrder(".doan/ds", undefined)).toBe("edited");
  expect(effectiveOrder(".doan/ds/inputs", { ".doan/ds": "name" })).toBe("name");
  expect(effectiveOrder(".doan/ds/inputs/deep", { ".doan/ds": "name", ".doan/ds/inputs": "edited" })).toBe("edited");
  expect(effectiveOrder(".doan/ds/other", { ".doan/ds": "name", ".doan/ds/inputs": "edited" })).toBe("name");
  expect(effectiveOrder(".doan/canvases/inputs", { ".doan/ds": "name" })).toBe("edited");
  // A sibling whose name extends this one is no ancestor.
  expect(effectiveOrder(".doan/ds/inputs-x", { ".doan/ds/inputs": "name" })).toBe("edited");
});
it("stores a choice only where it differs from the parent's effective order", () => {
  expect(chooseOrder(undefined, ".doan/ds", "name")).toEqual({ ".doan/ds": "name" });
  expect(chooseOrder(undefined, ".doan/ds", "edited")).toBeUndefined();
  expect(chooseOrder({ ".doan/ds": "name" }, ".doan/ds", "edited")).toBeUndefined();
  expect(chooseOrder({ ".doan/ds": "name" }, ".doan/ds/inputs", "edited")).toEqual({ ".doan/ds": "name", ".doan/ds/inputs": "edited" });
  expect(chooseOrder({ ".doan/ds": "name", ".doan/ds/inputs": "edited" }, ".doan/ds/inputs", "name")).toEqual({ ".doan/ds": "name" });
  expect(chooseOrder({ ".doan/ds": "name" }, ".doan/ds/inputs", "name")).toEqual({ ".doan/ds": "name" });
});
it("leaves saved orders below the changed folder alone", () => {
  const saved = { ".doan/ds": "name", ".doan/ds/inputs": "edited", ".doan/ds/inputs/deep": "name" } as const;
  expect(chooseOrder(saved, ".doan/ds/inputs", "name")).toEqual({ ".doan/ds": "name", ".doan/ds/inputs/deep": "name" });
  // Now equal to what it inherits, `inputs` keeps its saved order all the same.
  expect(chooseOrder(saved, ".doan/ds", "edited")).toEqual({ ".doan/ds/inputs": "edited", ".doan/ds/inputs/deep": "name" });
});

// Name descending: the natural label reversed; equal labels keep the path order, so a folder stays before its canvas.
const descOrder = (items: (CanvasRow | FolderNode)[]) => sortedCanvases(items, "name-desc").map(item => item.path);
it("reverses the natural name order, 10 before 2, and never reads times", () => {
  expect(descOrder([row(".doan/ds/Screen 2.html", 9), row(".doan/ds/Screen 10.html", 1), dir(".doan/ds/alpha", 5)])).toEqual([".doan/ds/Screen 10.html", ".doan/ds/Screen 2.html", ".doan/ds/alpha"]);
  expect(nameOrder([row(".doan/ds/Screen 2.html"), row(".doan/ds/Screen 10.html")])).toEqual([".doan/ds/Screen 2.html", ".doan/ds/Screen 10.html"]);
});
it("puts a folder before the canvas of the same name in name descending too", () => {
  expect(descOrder([row(".doan/ds/inputs.html", 9), dir(".doan/ds/inputs", 1), row(".doan/ds/a.html")])).toEqual([".doan/ds/inputs", ".doan/ds/inputs.html", ".doan/ds/a.html"]);
  expect(descOrder([row(".doan/ds/a.html"), row(".doan/ds/A.html")])).toEqual([".doan/ds/A.html", ".doan/ds/a.html"]);
});
it("inherits, stores and clears name descending like the other orders", () => {
  expect(effectiveOrder(".doan/ds/inputs/deep", { ".doan/ds": "name-desc" })).toBe("name-desc");
  expect(chooseOrder(undefined, ".doan/canvases", "name-desc")).toEqual({ ".doan/canvases": "name-desc" });
  expect(chooseOrder({ ".doan/ds": "name-desc" }, ".doan/ds/inputs", "name-desc")).toEqual({ ".doan/ds": "name-desc" });
  expect(chooseOrder({ ".doan/ds": "name-desc" }, ".doan/ds/inputs", "name")).toEqual({ ".doan/ds": "name-desc", ".doan/ds/inputs": "name" });
  expect(chooseOrder({ ".doan/ds": "name-desc", ".doan/ds/inputs": "name" }, ".doan/ds/inputs", "name-desc")).toEqual({ ".doan/ds": "name-desc" });
  expect(chooseOrder({ ".doan/ds": "name-desc" }, ".doan/ds", "edited")).toBeUndefined();
});
