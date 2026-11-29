import { expect, it } from "vitest";
import type { CanvasRow } from "../main/view";
import { sortedCanvases } from "./canvasOrder";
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
