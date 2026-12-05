import { describe, expect, test } from "vitest";
import { canCollapseAll, collapseTargets, isCollapseShortcut, keepPath } from "./collapseAll";
import type { ShortcutEvent } from "./canvasTool";
import type { FolderEntry } from "../main/view";
import type { HomeCard } from "./homeCards";
import type { ShellProject } from "../restore/uiState";
import { drawn, OPEN_SURFACES } from "./drawnTarget.test-support";

const row = (path: string) => ({ path, url: `u-${path}` });
const list = (path: string, canvases: string[]): FolderEntry => ({ path, kind: "list", servedRev: 0, canvases: canvases.map(row) });
// app: a two-worktree project (main /w/app, a linked /w/app-feature); its design system has a folder "inputs", its
// canvases a folder "flows" with "flows/checkout" below it.
const APP_CANVASES = [".doan/ds/colors.html", ".doan/ds/inputs/button.html", ".doan/canvases/home.html", ".doan/canvases/flows/checkout/pay.html", ".doan/canvases/flows/signup.html"];
const cards: HomeCard[] = [
  { key: "app", name: "app", rows: [list("/w/app", APP_CANVASES), list("/w/app-feature", APP_CANVASES)] },
  { key: "kit", name: "kit", rows: [list("/w/kit", [".doan/canvases/a.html", ".doan/canvases/docs/b.html"])] },
  { key: "broken", name: "broken", rows: [{ path: "/w/broken", kind: "error", message: "bad", config: "/w/broken/.doan/config.json" }] },
  { key: "gone", name: "gone", rows: [{ path: "/w/gone", kind: "notFound" }] },
  { key: "reading", name: "reading", rows: [{ path: "/w/reading", kind: "loading" }] },
];
const ALL_FOLDERS = [".doan/ds/inputs", ".doan/canvases/flows", ".doan/canvases/flows/checkout"];
// Everything unfolded, the problem projects' saved values included.
function unfolded(): Record<string, ShellProject> {
  return {
    app: { roots: ["/w/app", "/w/app-feature"], selectedRoot: "/w/app-feature", expanded: true, folders: [...ALL_FOLDERS] },
    kit: { roots: ["/w/kit"], expanded: true, folders: [".doan/canvases/docs"] },
    broken: { roots: ["/w/broken"], expanded: true, folders: [".doan/canvases/x"] },
    gone: { roots: ["/w/gone"], expanded: true },
    reading: { roots: ["/w/reading"], expanded: true },
  };
}
const byKey = (targets: ReturnType<typeof collapseTargets>) => Object.fromEntries(targets.map(target => [target.key, target]));

describe("keepPath", () => {
  test("a canvas keeps its project, its group and every folder above it", () => {
    expect(keepPath("canvas", "/w/app-feature", ".doan/canvases/flows/checkout/pay.html")).toEqual({ root: "/w/app-feature", group: "canvases", folders: [".doan/canvases/flows", ".doan/canvases/flows/checkout"] });
    expect(keepPath("canvas", "/w/app", ".doan/ds/colors.html")).toEqual({ root: "/w/app", group: "ds", folders: [] });
  });

  test("the Overview keeps only the loaded project row", () => {
    expect(keepPath("overview", "/w/app", ".doan/ds/colors.html")).toEqual({ root: "/w/app", folders: [] });
  });

  test("Home, Add Projects and Project Settings keep nothing, nor does a screen without a loaded project", () => {
    expect(keepPath("other", "/w/app", ".doan/ds/colors.html")).toBeNull();
    expect(keepPath("canvas", null, ".doan/ds/colors.html")).toBeNull();
    expect(keepPath("overview", null, undefined)).toBeNull();
  });
});

describe("collapseTargets", () => {
  test("on a canvas of a linked worktree, only the path to it stays: the same project's other group and folders fold too", () => {
    const keep = keepPath("canvas", "/w/app-feature", ".doan/canvases/flows/checkout/pay.html");
    const targets = byKey(collapseTargets(cards, unfolded(), "/w/app-feature", keep));
    expect(targets.app).toEqual({ key: "app", project: false, loaded: true, groups: ["ds"], folders: [".doan/ds/inputs"] });
    expect(targets.kit).toEqual({ key: "kit", project: true, loaded: false, groups: ["ds", "canvases"], folders: [".doan/canvases/docs"] });
  });

  test("on the Overview, the loaded project row stays open and everything inside it folds", () => {
    const targets = byKey(collapseTargets(cards, unfolded(), "/w/app", keepPath("overview", "/w/app", undefined)));
    expect(targets.app).toEqual({ key: "app", project: false, loaded: true, groups: ["ds", "canvases"], folders: ALL_FOLDERS });
    expect(targets.kit?.project).toBe(true);
  });

  test("on Home every depth folds, the loaded project's row included", () => {
    const targets = byKey(collapseTargets(cards, unfolded(), "/w/app", null));
    expect(targets.app).toEqual({ key: "app", project: true, loaded: true, groups: ["ds", "canvases"], folders: ALL_FOLDERS });
    expect(targets.kit).toEqual({ key: "kit", project: true, loaded: false, groups: ["ds", "canvases"], folders: [".doan/canvases/docs"] });
  });

  test("the loaded project is unfolded without `expanded` and still folds on Home", () => {
    const projects = { ...unfolded(), app: { roots: ["/w/app", "/w/app-feature"], expanded: false } };
    expect(byKey(collapseTargets(cards, projects, "/w/app", null)).app?.project).toBe(true);
  });

  test("problem, Missing and reading projects are no target, whatever they saved", () => {
    const targets = byKey(collapseTargets(cards, unfolded(), null, null));
    for (const key of ["broken", "gone", "reading"]) expect(targets[key], key).toBeUndefined();
  });

  test("open groups and folders hidden in a folded project fold too", () => {
    const projects = { ...unfolded(), kit: { roots: ["/w/kit"], expanded: false, folders: [".doan/canvases/docs"] } };
    expect(byKey(collapseTargets(cards, projects, null, null)).kit).toEqual({ key: "kit", project: false, loaded: false, groups: ["ds", "canvases"], folders: [".doan/canvases/docs"] });
  });

  test("nothing left to fold is an empty list", () => {
    const folded: Record<string, ShellProject> = {
      app: { roots: ["/w/app", "/w/app-feature"], expanded: false, collapsed: true, groups: { ds: false, canvases: false } },
      kit: { roots: ["/w/kit"], expanded: false, groups: { ds: false, canvases: false } },
    };
    expect(collapseTargets(cards, folded, "/w/app", null)).toEqual([]);
    // On a canvas the kept group and folders stay open and are no target.
    const onCanvas: Record<string, ShellProject> = { ...folded, app: { roots: ["/w/app", "/w/app-feature"], expanded: false, groups: { ds: false }, folders: [".doan/canvases/flows"] } };
    expect(collapseTargets(cards, onCanvas, "/w/app", keepPath("canvas", "/w/app", ".doan/canvases/flows/signup.html"))).toEqual([]);
  });
});

describe("canCollapseAll", () => {
  test("is true while an expanded row shows outside the kept path", () => {
    expect(canCollapseAll(cards, unfolded(), "/w/app", null)).toBe(true);
  });

  test("is false when only the kept path is open", () => {
    const projects: Record<string, ShellProject> = {
      app: { roots: ["/w/app", "/w/app-feature"], expanded: false, groups: { ds: false }, folders: [".doan/canvases/flows", ".doan/canvases/flows/checkout"] },
      kit: { roots: ["/w/kit"], expanded: false },
      broken: { roots: ["/w/broken"], expanded: true },
    };
    expect(canCollapseAll(cards, projects, "/w/app", keepPath("canvas", "/w/app", ".doan/canvases/flows/checkout/pay.html"))).toBe(false);
  });

  test("an open folder outside the path shows, even inside the kept group", () => {
    const projects: Record<string, ShellProject> = {
      app: { roots: ["/w/app", "/w/app-feature"], expanded: false, groups: { ds: false }, folders: [".doan/canvases/flows"] },
      kit: { roots: ["/w/kit"], expanded: false },
    };
    expect(canCollapseAll(cards, projects, "/w/app", keepPath("canvas", "/w/app", ".doan/canvases/home.html"))).toBe(true);
  });

  test("open groups and folders hidden in folded projects or closed parents do not show it", () => {
    const projects: Record<string, ShellProject> = {
      app: { roots: ["/w/app", "/w/app-feature"], expanded: false, groups: { ds: false, canvases: false }, folders: [...ALL_FOLDERS] },
      kit: { roots: ["/w/kit"], expanded: false, folders: [".doan/canvases/docs"] },
    };
    expect(canCollapseAll(cards, projects, "/w/app", keepPath("overview", "/w/app", undefined))).toBe(false);
    // A folder open below a closed folder is hidden too.
    const below: Record<string, ShellProject> = { ...projects, app: { roots: ["/w/app", "/w/app-feature"], expanded: false, groups: { ds: false }, folders: [".doan/canvases/flows/checkout"] } };
    expect(canCollapseAll(cards, below, "/w/app", keepPath("canvas", "/w/app", ".doan/canvases/home.html"))).toBe(false);
  });

  test("a problem project's saved expansion does not show it", () => {
    const projects: Record<string, ShellProject> = { broken: { roots: ["/w/broken"], expanded: true }, gone: { roots: ["/w/gone"], expanded: true } };
    expect(canCollapseAll(cards, projects, null, null)).toBe(false);
  });

  test("agrees with collapseTargets on whether anything outside the path shows", () => {
    const keep = keepPath("canvas", "/w/app-feature", ".doan/canvases/flows/checkout/pay.html");
    expect(canCollapseAll(cards, unfolded(), "/w/app-feature", keep)).toBe(true);
    expect(collapseTargets(cards, unfolded(), "/w/app-feature", keep).length).toBeGreaterThan(0);
  });
});

describe("isCollapseShortcut", () => {
  const key = (over: Partial<ShortcutEvent> = {}): ShortcutEvent => ({ type: "keydown", code: "KeyL", key: "¬", repeat: false, isComposing: false, keyCode: 76, defaultPrevented: false, metaKey: false, ctrlKey: false, altKey: true, shiftKey: false, target: null, ...over });
  const main = { modal: false, settings: false };
  const field = (tagName: string, editable = false) => ({ tagName, isContentEditable: editable });

  test("takes ⌥L by its code, whatever character the layout gives it", () => {
    expect(isCollapseShortcut(key(), main)).toBe(true);
    expect(isCollapseShortcut(key({ key: "l" }), main)).toBe(true);
    expect(isCollapseShortcut(key({ repeat: true }), main)).toBe(true);
  });

  test("refuses other modifiers and other keys", () => {
    expect(isCollapseShortcut(key({ altKey: false }), main)).toBe(false);
    expect(isCollapseShortcut(key({ metaKey: true }), main)).toBe(false);
    expect(isCollapseShortcut(key({ shiftKey: true }), main)).toBe(false);
    expect(isCollapseShortcut(key({ ctrlKey: true }), main)).toBe(false);
    expect(isCollapseShortcut(key({ code: "KeyK" }), main)).toBe(false);
    expect(isCollapseShortcut(key({ type: "keyup" }), main)).toBe(false);
  });

  test("leaves the key to a text field, an IME composition and a handled event", () => {
    for (const target of [field("INPUT"), field("TEXTAREA"), field("SELECT"), field("DIV", true)]) expect(isCollapseShortcut(key({ target }), main), target.tagName).toBe(false);
    expect(isCollapseShortcut(key({ isComposing: true }), main)).toBe(false);
    expect(isCollapseShortcut(key({ keyCode: 229 }), main)).toBe(false);
    expect(isCollapseShortcut(key({ defaultPrevented: true }), main)).toBe(false);
  });

  test.each(OPEN_SURFACES)("does nothing inside %s", (_, chain) => {
    expect(isCollapseShortcut(key({ target: drawn(chain) }), main)).toBe(false);
  });

  test("does nothing under a modal or first run, or on the Settings page", () => {
    expect(isCollapseShortcut(key(), { modal: true, settings: false })).toBe(false);
    expect(isCollapseShortcut(key(), { modal: false, settings: true })).toBe(false);
  });
});
