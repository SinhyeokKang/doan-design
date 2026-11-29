import { describe, expect, it } from "vitest";
import type { CanvasRow } from "../main/view";
import { sortedCanvases } from "./canvasOrder";
import { countDescription, folderArrow, foldersToOpen, folderTree, headArrow, openGroup, sidebarGroups, toggleGroup, visibleItems, folderPaths, withFolders, type FolderNode, type SidebarNode } from "./sidebarGroups";

const row = (path: string): CanvasRow => ({ path, url: path });
const rows = [row(".doan/canvases/b.html"), row(".doan/ds/color.html"), row(".doan/canvases/a.html"), row(".doan/ds/button.html")];

it("splits rows into Design system first, then Canvases, keeping each group's given order and count", () => {
  const groups = sidebarGroups(rows);
  expect(groups.map(group => [group.id, group.label, group.open, group.rows.map(item => item.path)])).toEqual([
    ["ds", "Design system", true, [".doan/ds/color.html", ".doan/ds/button.html"]],
    ["canvases", "Canvases", true, [".doan/canvases/b.html", ".doan/canvases/a.html"]],
  ]);
});

it("keeps both groups when one or both are empty, each with its own empty line", () => {
  expect(sidebarGroups([row(".doan/canvases/a.html")]).map(group => [group.id, group.rows.length, group.empty])).toEqual([["ds", 0, "No design system yet"], ["canvases", 1, "No canvases yet"]]);
  expect(sidebarGroups([row(".doan/ds/a.html")]).map(group => [group.id, group.rows.length])).toEqual([["ds", 1], ["canvases", 0]]);
  expect(sidebarGroups([]).map(group => [group.id, group.rows.length])).toEqual([["ds", 0], ["canvases", 0]]);
});

it("judges the group by directory, not by a look-alike name", () => {
  const groups = sidebarGroups([row(".doan/canvases/ds/a.html"), row(".doan/ds/sub/a.html")]);
  expect(groups[0]!.rows.map(item => item.path)).toEqual([".doan/ds/sub/a.html"]);
  expect(groups[1]!.rows.map(item => item.path)).toEqual([".doan/canvases/ds/a.html"]);
});

it("reads only stored closed flags; a missing entry is open", () => {
  expect(sidebarGroups(rows, { ds: false }).map(group => group.open)).toEqual([false, true]);
  expect(sidebarGroups(rows, { canvases: false }).map(group => group.open)).toEqual([true, false]);
  expect(sidebarGroups(rows, {}).map(group => group.open)).toEqual([true, true]);
});

it("lists visible rows as heads plus the rows of open groups, the list keyboard moves and slots share", () => {
  const items = (closed?: { ds?: false; canvases?: false }) => visibleItems(sidebarGroups(rows, closed)).map(item => item.kind === "head" ? `head:${item.group.id}` : item.kind === "canvas" ? item.row.path : item.folder.path);
  // Each level of the tree is ordered by sortedCanvases (no mtime here, so by name).
  expect(items()).toEqual(["head:ds", ".doan/ds/button.html", ".doan/ds/color.html", "head:canvases", ".doan/canvases/a.html", ".doan/canvases/b.html"]);
  expect(items({ ds: false })).toEqual(["head:ds", "head:canvases", ".doan/canvases/a.html", ".doan/canvases/b.html"]);
  expect(items({ ds: false, canvases: false })).toEqual(["head:ds", "head:canvases"]);
  expect(visibleItems(sidebarGroups([])).map(item => item.kind)).toEqual(["head", "head"]);
});

it("follows the APG tree keys on a group head", () => {
  const [ds, canvases] = sidebarGroups(rows, { ds: false });
  // → opens a closed group, then moves to its first row; ← closes an open group, then moves to the project row.
  expect(headArrow(ds!, "ArrowRight")).toBe("toggle");
  expect(headArrow(canvases!, "ArrowRight")).toBe("firstRow");
  expect(headArrow(canvases!, "ArrowLeft")).toBe("toggle");
  expect(headArrow(ds!, "ArrowLeft")).toBe("project");
  // An open empty group has nowhere to go on →.
  const [empty] = sidebarGroups([]);
  expect(headArrow(empty!, "ArrowRight")).toBeNull();
  expect(headArrow(empty!, "ArrowLeft")).toBe("toggle");
});

it("opens the group of a newly shown canvas, and nothing while the same canvas stays shown", () => {
  expect(foldersToOpen(null, { root: "/a", path: ".doan/ds/color.html" })?.group ?? null).toBe("ds");
  expect(foldersToOpen({ root: "/a", path: ".doan/ds/color.html" }, { root: "/a", path: ".doan/ds/color.html" })?.group ?? null).toBeNull();
  // Moved between directories under the same id: a new path, so its new group opens.
  expect(foldersToOpen({ root: "/a", path: ".doan/canvases/color.html" }, { root: "/a", path: ".doan/ds/color.html" })?.group ?? null).toBe("ds");
  expect(foldersToOpen({ root: "/a", path: ".doan/ds/color.html" }, { root: "/b", path: ".doan/ds/color.html" })?.group ?? null).toBe("ds");
  expect(foldersToOpen({ root: "/a", path: ".doan/ds/color.html" }, { root: "/a", path: ".doan/canvases/x.html" })?.group ?? null).toBe("canvases");
  expect(foldersToOpen({ root: "/a", path: ".doan/ds/color.html" }, null)?.group ?? null).toBeNull();
});

it("stores only closed groups under fixed ids and drops the field when every group is open", () => {
  expect(toggleGroup(undefined, "ds")).toEqual({ ds: false });
  expect(toggleGroup({ ds: false }, "canvases")).toEqual({ ds: false, canvases: false });
  expect(toggleGroup({ ds: false }, "ds")).toBeUndefined();
  expect(toggleGroup({ ds: false, canvases: false }, "ds")).toEqual({ canvases: false });
  expect(openGroup({ ds: false, canvases: false }, "canvases")).toEqual({ ds: false });
  expect(openGroup({ ds: false }, "ds")).toBeUndefined();
  expect(openGroup(undefined, "ds")).toBeUndefined();
});

it("describes a head's count as canvases, singular for one", () => {
  expect(countDescription(0)).toBe("0 canvases");
  expect(countDescription(1)).toBe("1 canvas");
  expect(countDescription(5)).toBe("5 canvases");
});

// Folders (canvas-folders): a group's canvases as a tree of folder nodes built from their paths.
describe("folderTree", () => {
  const at = (path: string, mtimeMs?: number, extra: Partial<CanvasRow> = {}): CanvasRow => ({ path, url: path, ...(mtimeMs === undefined ? {} : { mtimeMs }), ...extra });
  // A readable outline: a folder as `name/ (count, open|closed)` with its children indented, a canvas by its stem.
  const outline = (nodes: readonly SidebarNode[], depth = 0): string[] => nodes.flatMap(node => "kind" in node
    ? [`${"  ".repeat(depth)}${node.name}/ (${node.rows.length}, ${node.open ? "open" : "closed"})`, ...outline(node.children, depth + 1)]
    : [`${"  ".repeat(depth)}${node.path.split("/").at(-1)!.replace(/\.html$/, "")}`]);

  it("lists a group without subfolders as its canvases, in the same order as before", () => {
    const rows = [at(".doan/ds/a.html", 1), at(".doan/ds/b.html", 3), at(".doan/ds/c.html", 2)];
    expect(folderTree(rows, [])).toEqual(sortedCanvases(rows));
  });

  it("builds one folder level, closed unless its path is open", () => {
    const rows = [at(".doan/ds/inputs/button.html", 5), at(".doan/ds/inputs/select.html", 4), at(".doan/ds/entity.html", 3)];
    expect(outline(folderTree(rows, []))).toEqual(["inputs/ (2, closed)", "  button", "  select", "entity"]);
    const [inputs] = folderTree(rows, [".doan/ds/inputs"]) as FolderNode[];
    expect(inputs).toMatchObject({ kind: "folder", path: ".doan/ds/inputs", name: "inputs", open: true, mtimeMs: 5 });
    expect(inputs!.rows.map(row => row.path)).toEqual([".doan/ds/inputs/button.html", ".doan/ds/inputs/select.html"]);
  });

  it("builds three folder levels; a folder counts every canvas below it, not its folders", () => {
    const rows = [at(".doan/canvases/admin/members/detail/profile.html", 4), at(".doan/canvases/admin/members/detail/history.html", 3), at(".doan/canvases/admin/members/list.html", 2), at(".doan/canvases/admin/home.html", 1)];
    expect(outline(folderTree(rows, [".doan/canvases/admin", ".doan/canvases/admin/members"]))).toEqual([
      "admin/ (4, open)", "  members/ (3, open)", "    detail/ (2, closed)", "      profile", "      history", "    list", "  home",
    ]);
  });

  it("keeps the same stem in different folders as separate rows", () => {
    const rows = [at(".doan/ds/inputs/button.html", 2), at(".doan/ds/legacy/button.html", 1), at(".doan/ds/button.html", 3)];
    expect(outline(folderTree(rows, []))).toEqual(["button", "inputs/ (1, closed)", "  button", "legacy/ (1, closed)", "  button"]);
  });

  it("mixes folders and canvases newest first, a folder taking the newest time below it", () => {
    const rows = [at(".doan/ds/top-old.html", 1), at(".doan/ds/inputs/a.html", 2), at(".doan/ds/inputs/deep/b.html", 9), at(".doan/ds/top-new.html", 5)];
    expect(outline(folderTree(rows, [])).filter(line => !line.startsWith(" "))).toEqual(["inputs/ (2, closed)", "top-new", "top-old"]);
    expect((folderTree(rows, [])[0] as FolderNode).mtimeMs).toBe(9);
  });

  it("moves a folder row when a canvas inside it changes", () => {
    const before = [at(".doan/ds/top.html", 5), at(".doan/ds/inputs/a.html", 2)];
    expect(outline(folderTree(before, [])).filter(line => !line.startsWith(" "))).toEqual(["top", "inputs/ (1, closed)"]);
    const after = [at(".doan/ds/top.html", 5), at(".doan/ds/inputs/a.html", 7)];
    expect(outline(folderTree(after, [])).filter(line => !line.startsWith(" "))).toEqual(["inputs/ (1, closed)", "top"]);
  });

  it("breaks equal times by natural name order (2 before 10) across folders and canvases", () => {
    const rows = [at(".doan/ds/page10.html", 1), at(".doan/ds/page2/a.html", 1), at(".doan/ds/page1.html", 1)];
    expect(outline(folderTree(rows, [])).filter(line => !line.startsWith(" "))).toEqual(["page1", "page2/ (1, closed)", "page10"]);
  });

  it("puts rows without a time last, a folder with no timed canvas below it among them", () => {
    const rows = [at(".doan/ds/b.html"), at(".doan/ds/later/x.html"), at(".doan/ds/timed.html", 1), at(".doan/ds/a.html")];
    expect(outline(folderTree(rows, [])).filter(line => !line.startsWith(" "))).toEqual(["timed", "a", "b", "later/ (1, closed)"]);
    expect((folderTree(rows, []).at(-1) as FolderNode).mtimeMs).toBeUndefined();
  });

  it("shows a canvas and a folder of the same name at one level as two rows", () => {
    const rows = [at(".doan/ds/inputs.html", 1), at(".doan/ds/inputs/a.html", 1)];
    const nodes = folderTree(rows, []);
    expect(nodes.map(node => "kind" in node ? `folder ${node.path}` : `canvas ${node.path}`).sort()).toEqual(["canvas .doan/ds/inputs.html", "folder .doan/ds/inputs"]);
  });

  it("takes folder names with spaces, Korean and long names as they are", () => {
    const long = "a-very-long-folder-name-that-will-never-fit-in-the-sidebar-at-its-default-width";
    const rows = [at(".doan/ds/form controls/a.html", 3), at(".doan/ds/입력/b.html", 2), at(`.doan/ds/${long}/c.html`, 1)];
    expect(folderTree(rows, []).map(node => "kind" in node ? node.name : "")).toEqual(["form controls", "입력", long]);
  });

  it("counts a canvas row with a read error in every folder above it", () => {
    const rows = [at(".doan/ds/table/data.html", 1), at(".doan/ds/table/broken.html", undefined, { error: { code: "read_failed", message: "Unreadable" } }), at(".doan/ds/table/sub/x.html", 2)];
    expect(outline(folderTree(rows, [".doan/ds/table"]))[0]).toBe("table/ (3, open)");
  });

  it("makes no folder row without a canvas below it: the list is built from canvas paths", () => {
    expect(folderTree([], [".doan/ds/empty"])).toEqual([]);
    expect(outline(folderTree([at(".doan/ds/a.html", 1)], [".doan/ds/unread"]))).toEqual(["a"]);
  });

  it("builds one folder of 200,000 canvases with its count and newest time", () => {
    const rows = Array.from({ length: 200_000 }, (_, index) => at(`.doan/ds/big/c${index}.html`, index));
    const [big] = folderTree(rows, []) as FolderNode[];
    expect(big).toMatchObject({ name: "big", mtimeMs: 199_999 });
    expect(big!.rows).toHaveLength(200_000);
  });

  it("places the tree in each group through sidebarGroups, both groups alike", () => {
    const groups = sidebarGroups([at(".doan/ds/inputs/a.html", 1), at(".doan/canvases/admin/b.html", 1), at(".doan/canvases/c.html", 2)], undefined, [".doan/canvases/admin"]);
    expect(groups.map(group => outline(group.nodes))).toEqual([["inputs/ (1, closed)", "  a"], ["c", "admin/ (1, open)", "  b"]]);
    // The group head still counts every canvas in the group.
    expect(groups.map(group => group.rows.length)).toEqual([1, 2]);
  });
});

describe("visible rows with folders", () => {
  const at = (path: string, mtimeMs: number): CanvasRow => ({ path, url: path, mtimeMs });
  const rows = [at(".doan/ds/inputs/button.html", 9), at(".doan/ds/inputs/deep/x.html", 8), at(".doan/ds/entity.html", 7), at(".doan/canvases/checkout.html", 1)];
  const lines = (open: readonly string[], closed?: { ds?: false; canvases?: false }) => visibleItems(sidebarGroups(rows, closed, open)).map(item =>
    item.kind === "head" ? `head:${item.group.id}` : `${item.depth} ${item.kind === "folder" ? `${item.folder.path}/` : item.row.path} <- ${item.parent ?? "group"}`);

  it("leaves out everything below a closed folder and gives each row its depth and parent folder", () => {
    expect(lines([])).toEqual(["head:ds", "1 .doan/ds/inputs/ <- group", "1 .doan/ds/entity.html <- group", "head:canvases", "1 .doan/canvases/checkout.html <- group"]);
    expect(lines([".doan/ds/inputs"])).toEqual([
      "head:ds", "1 .doan/ds/inputs/ <- group", "2 .doan/ds/inputs/button.html <- .doan/ds/inputs", "2 .doan/ds/inputs/deep/ <- .doan/ds/inputs", "1 .doan/ds/entity.html <- group",
      "head:canvases", "1 .doan/canvases/checkout.html <- group",
    ]);
    expect(lines([".doan/ds/inputs", ".doan/ds/inputs/deep"])).toContain("3 .doan/ds/inputs/deep/x.html <- .doan/ds/inputs/deep");
  });

  it("keeps an open folder's rows out while its parent folder or its group is closed", () => {
    expect(lines([".doan/ds/inputs/deep"])).not.toContain("3 .doan/ds/inputs/deep/x.html <- .doan/ds/inputs/deep");
    expect(lines([".doan/ds/inputs"], { ds: false })).toEqual(["head:ds", "head:canvases", "1 .doan/canvases/checkout.html <- group"]);
  });

  it("on a head, → goes to the first row of the tree, a folder included", () => {
    const [ds] = sidebarGroups([at(".doan/ds/inputs/a.html", 1)]);
    expect(headArrow(ds!, "ArrowRight")).toBe("firstRow");
  });
});

describe("folder row keys", () => {
  const folder = (open: boolean): FolderNode => ({ kind: "folder", path: ".doan/ds/inputs", name: "inputs", open, rows: [{ path: ".doan/ds/inputs/a.html", url: "a" }], children: [{ path: ".doan/ds/inputs/a.html", url: "a" }] });
  it("→ opens a closed folder, then moves to its first child; ← closes an open folder, then moves to its parent", () => {
    expect(folderArrow(folder(false), "ArrowRight")).toBe("toggle");
    expect(folderArrow(folder(true), "ArrowRight")).toBe("firstChild");
    expect(folderArrow(folder(true), "ArrowLeft")).toBe("toggle");
    expect(folderArrow(folder(false), "ArrowLeft")).toBe("parent");
  });

  it("opens or closes a folder with every folder below it (Option), keeping folders elsewhere", () => {
    const tree = folderTree([{ path: ".doan/ds/a/b/c/x.html", url: "x" }, { path: ".doan/ds/a/y/z.html", url: "z" }, { path: ".doan/ds/other/w.html", url: "w" }], []);
    const a = tree.find(node => "kind" in node && node.name === "a") as FolderNode;
    expect(folderPaths(a, false)).toEqual([".doan/ds/a"]);
    expect(withFolders([".doan/ds/other"], folderPaths(a, true), true)?.sort()).toEqual([".doan/ds/a", ".doan/ds/a/b", ".doan/ds/a/b/c", ".doan/ds/a/y", ".doan/ds/other"]);
    expect(withFolders([".doan/ds/a", ".doan/ds/a/b", ".doan/ds/a/y", ".doan/ds/other"], folderPaths(a, true), false)).toEqual([".doan/ds/other"]);
    // No field when nothing stays open.
    expect(withFolders([".doan/ds/a/b"], folderPaths(a, true), false)).toBeUndefined();
  });

  it("opens or closes single folders, dropping the list when it empties", () => {
    expect(withFolders(undefined, [".doan/ds/a"], true)).toEqual([".doan/ds/a"]);
    expect(withFolders([".doan/ds/a"], [".doan/ds/a"], true)).toEqual([".doan/ds/a"]);
    expect(withFolders([".doan/ds/a", ".doan/ds/b"], [".doan/ds/a"], false)).toEqual([".doan/ds/b"]);
    expect(withFolders([".doan/ds/a"], [".doan/ds/a"], false)).toBeUndefined();
  });
});

describe("foldersToOpen", () => {
  it("opens the group and every folder above a newly shown canvas", () => {
    expect(foldersToOpen(null, { root: "/a", path: ".doan/ds/inputs/deep/button.html" })).toEqual({ group: "ds", folders: [".doan/ds/inputs", ".doan/ds/inputs/deep"] });
    expect(foldersToOpen(null, { root: "/a", path: ".doan/canvases/checkout.html" })).toEqual({ group: "canvases", folders: [] });
  });
  it("opens nothing while the same canvas stays shown, so a folder the person closed stays closed", () => {
    const shown = { root: "/a", path: ".doan/ds/inputs/button.html" };
    expect(foldersToOpen(shown, { ...shown })).toBeNull();
    expect(foldersToOpen(shown, null)).toBeNull();
  });
  it("opens the new folders of the open canvas moved by its id to another folder", () => {
    expect(foldersToOpen({ root: "/a", path: ".doan/ds/inputs/button.html" }, { root: "/a", path: ".doan/ds/controls/button.html" })).toEqual({ group: "ds", folders: [".doan/ds/controls"] });
  });
});

// Sort (canvas-sort): each level takes its folder's effective order; the group directory decides the top level.
describe("folder sort orders", () => {
  const at = (path: string, mtimeMs: number): CanvasRow => ({ path, url: path, mtimeMs });
  const tree = [at(".doan/ds/b.html", 9), at(".doan/ds/a.html", 1), at(".doan/ds/inputs/z.html", 8), at(".doan/ds/inputs/y.html", 2), at(".doan/ds/inputs/deep/q.html", 7), at(".doan/ds/inputs/deep/p.html", 3)];
  const names = (nodes: readonly SidebarNode[]): unknown[] => nodes.map(node => "kind" in node ? [node.name, names(node.children)] : node.path.split("/").at(-1));
  const ds = (sort?: Record<string, "name" | "edited">) => names(sidebarGroups(tree, undefined, [], sort)[0]!.nodes);

  it("orders every level by last edited with no saved order", () => {
    expect(ds()).toEqual(["b.html", ["inputs", ["z.html", ["deep", ["q.html", "p.html"]], "y.html"]], "a.html"]);
  });
  it("orders every folder by name when only the group is set to name", () => {
    expect(ds({ ".doan/ds": "name" })).toEqual(["a.html", "b.html", ["inputs", [["deep", ["p.html", "q.html"]], "y.html", "z.html"]]]);
  });
  it("orders only below a middle folder set to last edited by last edited", () => {
    expect(ds({ ".doan/ds": "name", ".doan/ds/inputs": "edited" })).toEqual(["a.html", "b.html", ["inputs", ["z.html", ["deep", ["q.html", "p.html"]], "y.html"]]]);
  });
  it("orders the other group by its own saved order", () => {
    const groups = sidebarGroups([at(".doan/canvases/b.html", 2), at(".doan/canvases/a.html", 1), at(".doan/ds/d.html", 1), at(".doan/ds/c.html", 2)], undefined, [], { ".doan/canvases": "name" });
    expect(groups.map(group => names(group.nodes))).toEqual([["c.html", "d.html"], ["a.html", "b.html"]]);
  });
  it("takes the saved orders in folderTree too", () => {
    expect(names(folderTree(tree.filter(item => item.path.startsWith(".doan/ds/inputs/")), [], { ".doan/ds/inputs/deep": "name" }))).toEqual([["inputs", ["z.html", ["deep", ["p.html", "q.html"]], "y.html"]]]);
  });
});
