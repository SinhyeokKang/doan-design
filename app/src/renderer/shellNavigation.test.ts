import { describe, expect, it } from "vitest";
import type { FolderEntry } from "../main/view";
import { commitVisit, emptyHistory, fallbackWorktree, historyTarget, loadedProjectRow, projectsTab, projectExpanded, projectHue, projectInitial, reconcileProjects, selectProjectRoot, shownFolders } from "./shellNavigation";
import { parseUiState } from "../restore/uiState";

describe("shell navigation", () => {
  it("hashes trimmed Unicode code points deterministically into eight colors", () => {
    expect(projectHue(" doan-design ")).toBe("indigo");
    expect(projectHue("malmoi")).toBe("indigo");
    for (const name of ["", " ", "한글", "😀", "x".repeat(10000)]) expect(projectHue(name)).toBe(projectHue(name.trim()));
    expect(projectHue("")).toBe("sky");
  });
  it("labels a thumbnail with the first code point of the trimmed name, upper-cased", () => {
    expect(projectInitial(" doan-design ")).toBe("D");
    expect(projectInitial("😀 smile")).toBe("😀");
    expect(projectInitial("ärger")).toBe("Ä");
    expect(projectInitial("한글")).toBe("한");
    expect(projectInitial("  ")).toBe("?");
  });
  it("forces only the viewed project open without changing saved intent", () => {
    expect(projectExpanded({ roots: ["a"], expanded: false }, "a")).toBe(true);
    expect(projectExpanded({ roots: ["a"], expanded: false }, "b")).toBe(false);
  });
  // The fold lives in memory only.
  it("keeps a hand-folded loaded project folded", () => {
    expect(projectExpanded({ roots: ["a"], expanded: false, collapsed: true }, "a")).toBe(false);
    expect(projectExpanded({ roots: ["a"], expanded: true, collapsed: true }, "b")).toBe(true);
    // A folder update reconciles the projects; it must not unfold the hand-folded one.
    expect(reconcileProjects({ p: { roots: ["a"], expanded: false, collapsed: true } }, [{ key: "p", roots: ["a", "b"] }]).p?.collapsed).toBe(true);
  });
  it("commits only a final destination and truncates forward history", () => {
    const a = { root: "a", canvas: ".doan/canvases/a.html" }, b = { root: "b" };
    const first = commitVisit(emptyHistory(), a);
    expect(commitVisit(first, a)).toBe(first);
    const second = commitVisit(first, b);
    expect(historyTarget(second, -1, () => true)).toBe(0);
    expect(historyTarget(second, 1, () => true)).toBeNull();
    expect(commitVisit({ ...second, cursor: 0 }, { root: "c" }).visits).toEqual([a, { root: "c" }]);
    expect(emptyHistory().visits).toEqual([]);
  });
  it("skips vanished destinations without treating transient errors as deletion", () => {
    let history = emptyHistory();
    for (const root of ["a", "gone", "c"]) history = commitVisit(history, { root });
    expect(historyTarget(history, -1, v => v.root !== "gone")).toBe(0);
    expect(historyTarget(history, -1, () => false)).toBeNull();
  });
  it("selects newest observed activity with user selection winning ties", () => {
    const memory = { roots: ["a", "b"], selectedRoot: "a", selectedAt: 10, expanded: false };
    expect(selectProjectRoot(memory, [{ root: "b", at: 11, incomplete: true }], null)).toBe("b");
    expect(selectProjectRoot(memory, [{ root: "b", at: 10, incomplete: false }], null)).toBe("a");
    expect(selectProjectRoot({ roots: ["a", "b"], expanded: false }, [], "b")).toBe("b");
    expect(selectProjectRoot({ roots: ["a", "b"], expanded: false }, [], null)).toBe("a");
  });
  it("rejoins path groups by membership and keeps the newest selection", () => {
    const saved = { a: { roots: ["a"], expanded: true, selectedRoot: "a", selectedAt: 2 }, b: { roots: ["b"], expanded: false, selectedRoot: "b", selectedAt: 3 } };
    expect(reconcileProjects(saved, [{ key: "common", roots: ["a", "b"] }])).toEqual({ common: { roots: ["a", "b"], expanded: true, selectedRoot: "b", selectedAt: 3 } });
    expect(reconcileProjects(saved, [])).toEqual({});
  });
  it("keeps a closed sidebar group closed across a folder update", () => {
    const saved = { common: { roots: ["a"], expanded: true, selectedRoot: "a", groups: { ds: false as const } } };
    expect(reconcileProjects(saved, [{ key: "common", roots: ["a", "b"] }]).common?.groups).toEqual({ ds: false });
    expect(reconcileProjects({ common: { roots: ["a"], expanded: true } }, [{ key: "common", roots: ["a"] }]).common).not.toHaveProperty("groups");
    // Rejoined projects keep a group closed only where every one of them had closed it; open is the default.
    const split = { a: { roots: ["a"], expanded: true, groups: { ds: false as const, canvases: false as const } }, b: { roots: ["b"], expanded: false, groups: { ds: false as const } } };
    expect(reconcileProjects(split, [{ key: "common", roots: ["a", "b"] }]).common?.groups).toEqual({ ds: false });
    expect(reconcileProjects({ ...split, b: { roots: ["b"], expanded: false } }, [{ key: "common", roots: ["a", "b"] }]).common).not.toHaveProperty("groups");
  });
  it("keeps open sidebar folders open across a folder update", () => {
    const saved = { common: { roots: ["a"], expanded: true, folders: [".doan/ds/inputs", ".doan/ds/feedback"] } };
    expect(reconcileProjects(saved, [{ key: "common", roots: ["a", "b"] }]).common?.folders).toEqual([".doan/ds/inputs", ".doan/ds/feedback"]);
    expect(reconcileProjects({ common: { roots: ["a"], expanded: true } }, [{ key: "common", roots: ["a"] }]).common).not.toHaveProperty("folders");
    // Rejoined projects keep a folder open where any one of them had opened it, so a folder on one branch keeps its state.
    const split = { a: { roots: ["a"], expanded: true, folders: [".doan/ds/inputs", ".doan/ds/feedback"] }, b: { roots: ["b"], expanded: false, folders: [".doan/ds/inputs", ".doan/ds/layout"] } };
    expect(reconcileProjects(split, [{ key: "common", roots: ["a", "b"] }]).common?.folders).toEqual([".doan/ds/inputs", ".doan/ds/feedback", ".doan/ds/layout"]);
    expect(reconcileProjects({ ...split, b: { roots: ["b"], expanded: false } }, [{ key: "common", roots: ["a", "b"] }]).common?.folders).toEqual([".doan/ds/inputs", ".doan/ds/feedback"]);
    expect(reconcileProjects({ a: { roots: ["a"], expanded: true }, b: { roots: ["b"], expanded: false } }, [{ key: "common", roots: ["a", "b"] }]).common).not.toHaveProperty("folders");
  });
  it("keeps sort orders across a folder update, a key only where every merged earlier project agrees", () => {
    const sort = { ".doan/ds": "name", ".doan/ds/inputs": "edited" } as const;
    expect(reconcileProjects({ common: { roots: ["a"], expanded: true, sort } }, [{ key: "common", roots: ["a", "b"] }]).common?.sort).toEqual(sort);
    expect(reconcileProjects({ common: { roots: ["a"], expanded: true } }, [{ key: "common", roots: ["a"] }]).common).not.toHaveProperty("sort");
    // A key the earlier projects disagree on, absence included, is dropped.
    const split = { a: { roots: ["a"], expanded: true, sort: { ".doan/ds": "name", ".doan/canvases": "name", ".doan/ds/inputs": "edited" } as const }, b: { roots: ["b"], expanded: false, sort: { ".doan/ds": "name", ".doan/canvases": "edited" } as const } };
    expect(reconcileProjects(split, [{ key: "common", roots: ["a", "b"] }]).common?.sort).toEqual({ ".doan/ds": "name" });
    expect(reconcileProjects({ ...split, b: { roots: ["b"], expanded: false } }, [{ key: "common", roots: ["a", "b"] }]).common).not.toHaveProperty("sort");
  });
});

describe("shell project persistence", () => {
  const parse = (shellProjects: unknown) => parseUiState(JSON.stringify({ screen: "home", expanded: { a: ["doan"] }, lastByRoot: {}, shellProjects }), ["a", "b"]);
  it("keeps legacy expansion and intersects roots while dropping invalid fields separately", () => {
    expect(parse({ common: { roots: ["a", "gone"], expanded: true, selectedRoot: "gone", selectedAt: 4 } })?.shellProjects).toEqual({ common: { roots: ["a"], expanded: true } });
    expect(parse({ bad: { roots: ["a"], expanded: "true" } })?.shellProjects).toEqual({});
    expect(parse({})?.expanded).toEqual({ a: ["doan"] });
  });
  it.each([0, 8.64e15, Date.now() + 100000])("accepts valid epoch %s", selectedAt => {
    expect(parse({ a: { roots: ["a"], selectedRoot: "a", selectedAt, expanded: false } })?.shellProjects?.a?.selectedAt).toBe(selectedAt);
  });
  it.each([-1, 1e300, null])("drops only invalid timestamp %s", selectedAt => {
    expect(parse({ a: { roots: ["a"], selectedRoot: "a", selectedAt, expanded: false } })?.shellProjects?.a).toEqual({ roots: ["a"], selectedRoot: "a", expanded: false });
  });
});

describe("ways back", () => {
  it("the loaded project's row opens its Overview from a canvas and from Home, keeps the slot rule on the Overview, and re-enters from a page", () => {
    expect(loadedProjectRow({ screen: "workspace", overviewShown: false })).toBe("overview");
    expect(loadedProjectRow({ screen: "workspace", overviewShown: true })).toBe("slot");
    expect(loadedProjectRow({ screen: "home", overviewShown: false })).toBe("overview");
    expect(loadedProjectRow({ screen: "addProjects", overviewShown: false })).toBe("enter");
    expect(loadedProjectRow({ screen: "settings", overviewShown: true })).toBe("enter");
  });
  // POSTMORTEM 2026-11-02: every screen the branch runs on is pinned.
  it("the loaded project's row opens its Overview from the Project Settings page", () => {
    expect(loadedProjectRow({ screen: "projectSettings", overviewShown: false })).toBe("overview");
  });
  it("the Projects tab leaves a page as before and goes Home from a workspace", () => {
    expect(projectsTab("addProjects")).toBe("leavePage");
    expect(projectsTab("settings")).toBe("leavePage");
    expect(projectsTab("projectSettings")).toBe("leavePage");
    expect(projectsTab("workspace")).toBe("home");
    expect(projectsTab("home")).toBe("stay");
  });
});

// PRODUCT §5 item 1: leaving a vanished or hidden auto worktree prefers the previous one, then the main checkout,
// then the first list; the same canvas there if listed, else its Overview.
describe("fallbackWorktree", () => {
  const P = ".doan/canvases/billing.html", Q = ".doan/canvases/other.html";
  const git = { common: "/repo/.git", main: "/w/main", worktrees: ["/w/main", "/w/b", "/w/c", "/w/gone"] };
  const list = (path: string, canvases: string[] = [P]): FolderEntry => ({ path, kind: "list", servedRev: 0, git, canvases: canvases.map(canvas => ({ path: canvas, url: `u-${canvas}` })) });
  const main = list("/w/main"), b = list("/w/b"), c = list("/w/c", [Q]), gone = list("/w/gone");
  it("goes to the worktree selected before, with the same canvas when it lists it", () => {
    expect(fallbackWorktree([main, b, c, gone], "/w/gone", "/w/b", P)).toEqual({ root: "/w/b", canvas: P });
  });
  it("opens that worktree's Overview when it does not list the path", () => {
    expect(fallbackWorktree([main, b, c, gone], "/w/gone", "/w/c", P)).toEqual({ root: "/w/c" });
  });
  it("from an Overview or Project Settings (no path), goes to that worktree's Overview", () => {
    expect(fallbackWorktree([main, b, gone], "/w/gone", "/w/b", null)).toEqual({ root: "/w/b" });
  });
  it("without a remembered selection, goes to the main checkout", () => {
    expect(fallbackWorktree([b, main, gone], "/w/gone", null, P)).toEqual({ root: "/w/main", canvas: P });
  });
  it("a remembered selection that is the vanished worktree itself or left the group falls through to the main checkout", () => {
    expect(fallbackWorktree([b, main, gone], "/w/gone", "/w/gone", P)).toEqual({ root: "/w/main", canvas: P });
    expect(fallbackWorktree([b, main, gone], "/w/gone", "/w/elsewhere", P)).toEqual({ root: "/w/main", canvas: P });
  });
  it("without the main checkout in the group, goes to the group's first list root", () => {
    const loading: FolderEntry = { path: "/w/l", kind: "loading" };
    expect(fallbackWorktree([gone, loading, c, b], "/w/gone", null, P)).toEqual({ root: "/w/c" });
  });
  it("the vanished worktree may be absent from the rows already; nothing else to go to is null", () => {
    expect(fallbackWorktree([b], "/w/gone", null, P)).toEqual({ root: "/w/b", canvas: P });
    expect(fallbackWorktree([gone], "/w/gone", null, P)).toBeNull();
    expect(fallbackWorktree([], "/w/gone", "/w/b", P)).toBeNull();
  });
});

// PRODUCT §5 item 1: an auto-registered worktree shows only while it is a list; a hand-added one keeps
// its problem rows.
describe("shownFolders", () => {
  const git = { common: "/repo/.git", main: "/w/main", worktrees: ["/w/main", "/w/auto"] };
  const main: FolderEntry = { path: "/w/main", kind: "list", servedRev: 0, git, canvases: [] };
  it("drops an auto-registered row that is not a list, whatever its state, and keeps the order of the rest", () => {
    const auto = (entry: FolderEntry): FolderEntry => ({ ...entry, autoRegistered: true });
    const listed = auto({ path: "/w/auto", kind: "list", servedRev: 0, git, canvases: [] });
    const hidden = [auto({ path: "/w/l", kind: "loading" }), auto({ path: "/w/u", kind: "uninitialized" }), auto({ path: "/w/e", kind: "error", message: "bad", config: "/w/e/.doan/config.json" }),
      auto({ path: "/w/c", kind: "cliError", reason: "x" }), auto({ path: "/w/n", kind: "notFound" })];
    const hand: FolderEntry[] = [{ path: "/w/hu", kind: "uninitialized" }, { path: "/w/hn", kind: "notFound" }, { path: "/w/hl", kind: "loading" }];
    expect(shownFolders([hidden[0]!, main, ...hidden.slice(1), hand[0]!, listed, ...hand.slice(1)])).toEqual([main, hand[0], listed, ...hand.slice(1)]);
  });
});
