import { describe, expect, test } from "vitest";
import { finalSlotInsertion, folderTarget, sidebarRequestPlan, sidebarSnapshot, type SidebarFacts, type SidebarChange } from "./sidebarControl";
import type { FolderEntry } from "../main/view";
import { groupProjects, type HomeCard } from "./homeCards";
import { moveProject } from "./projectOrder";
import type { ShellProject } from "../restore/uiState";

const list = (path: string, canvases: string[]): FolderEntry => ({ path, kind: "list", servedRev: 0, canvases: canvases.map(path => ({ path, url: `u-${path}` })) });
const APP = [".doan/ds/colors.html", ".doan/ds/inputs/button.html", ".doan/canvases/home.html", ".doan/canvases/flows/checkout/pay.html"];
// app: two worktrees whose feature worktree has a folder the main one lacks; kit: one root; broken and reading: problem
// and loading projects.
const cards: HomeCard[] = [
  { key: "app", name: "app", rows: [list("/w/app", APP), list("/w/app-feature", [...APP, ".doan/canvases/extra/x.html"])] },
  { key: "kit", name: "kit", rows: [list("/w/kit", [".doan/canvases/a.html"])] },
  { key: "broken", name: "broken", rows: [{ path: "/w/broken", kind: "error", message: "bad", config: "/w/broken/.doan/config.json" }] },
  { key: "reading", name: "reading", rows: [{ path: "/w/reading", kind: "loading" }] },
];
const projects: Record<string, ShellProject> = { app: { roots: ["/w/app", "/w/app-feature"], expanded: false }, kit: { roots: ["/w/kit"], expanded: true } };
const facts = (patch: Partial<SidebarFacts> = {}): SidebarFacts => ({ ready: true, busy: null, lock: null, cards, projects, loadedRoot: null, settled: true, collapsible: true, ...patch });
const plan = (change: SidebarChange, patch: Partial<SidebarFacts> = {}) => sidebarRequestPlan(change, facts(patch));
const refused = (code: string, waitingFor?: string) => ({ refused: { code, ...(waitingFor ? { waitingFor } : {}) } });

describe("slot: the final 0-based place among the shown cards", () => {
  test("a final place before or at the current one is the insertion point; a later one skips the moving card", () => {
    expect(finalSlotInsertion(0, 2)).toBe(3);
    expect(finalSlotInsertion(2, 0)).toBe(0);
    expect(finalSlotInsertion(1, 3)).toBe(4);
    expect(finalSlotInsertion(3, 1)).toBe(1);
    expect(finalSlotInsertion(2, 2)).toBeNull();
  });
  test("the same place completes unmoved; a move plans its insertion point", () => {
    expect(plan({ root: "/w/kit", slot: 1 })).toEqual({ plan: { key: "kit", disclose: false, slot: null, collapseAll: false } });
    expect(plan({ root: "/w/app", slot: 2 })).toEqual({ plan: { key: "app", disclose: false, slot: 3, collapseAll: false } });
    expect(plan({ root: "/w/broken", slot: 0 })).toEqual({ plan: { key: "broken", disclose: false, slot: 0, collapseAll: false } });
  });
  test("a non-shown worktree's root names its card", () => {
    expect(plan({ root: "/w/app-feature", slot: 3 })).toEqual({ plan: { key: "app", disclose: false, slot: 4, collapseAll: false } });
  });
  test("one project cannot move, unsettled cards are not ready yet, and a place past the end or below zero is a bad request", () => {
    expect(plan({ root: "/w/kit", slot: 0 }, { cards: [cards[1]!] })).toEqual(refused("reorder_unavailable"));
    expect(plan({ root: "/w/kit", slot: 0 }, { settled: false })).toEqual(refused("not_ready"));
    expect(plan({ root: "/w/kit", slot: 4 })).toEqual(refused("bad_request"));
    expect(plan({ root: "/w/kit", slot: -1 })).toEqual(refused("bad_request"));
  });
});

test("a final place moves a card whose hidden auto-registered worktree moves with it", () => {
  const worktree = (path: string, common: string): FolderEntry => ({ ...list(path, []), git: { common, main: path, worktrees: [path] } } as FolderEntry);
  const hidden: FolderEntry = { path: "/w/a-wt", kind: "uninitialized", lastCommon: "/w/a/.git", autoRegistered: true };
  const all = [worktree("/w/a", "/w/a/.git"), hidden, worktree("/w/b", "/w/b/.git"), worktree("/w/c", "/w/c/.git")];
  // The sidebar's cards leave the hidden worktree out.
  const shown = groupProjects(all.filter(entry => !entry.autoRegistered), new Map());
  const decided = sidebarRequestPlan({ root: "/w/a", slot: 1 }, facts({ cards: shown, projects: {} }));
  if (!("plan" in decided) || typeof decided.plan.slot !== "number") throw new Error("no move planned");
  expect(moveProject(all, shown.map(card => card.key), "/w/a/.git", decided.plan.slot)).toEqual(["/w/b", "/w/a", "/w/a-wt", "/w/c"]);
});

describe("locks and busy screens", () => {
  const everything: SidebarChange[] = [
    { root: "/w/kit", expanded: false }, { root: "/w/kit", folders: { paths: [".doan/canvases"], open: true } }, { root: "/w/kit", slot: 0 },
    { root: "/w/kit", sort: { path: ".doan/ds", order: "name" } }, { collapseAll: true },
  ];
  test("before ui-state is read every field is not ready yet", () => {
    for (const change of everything) expect(plan(change, { ready: false }), JSON.stringify(change)).toEqual(refused("not_ready"));
  });
  test("Settings, a dialog, first run and another control flow hide the tree or own the screen: every field is ui_busy with what holds it", () => {
    for (const busy of ["settings", "dialog", "first_run", "control"] as const)
      for (const change of everything) expect(plan(change, { busy }), `${busy} ${JSON.stringify(change)}`).toEqual(refused("ui_busy", busy));
  });
  test("an Add Projects or Project Settings page lock allows expansion, folders and Collapse all, but refuses sort and slot", () => {
    for (const lock of ["add_projects", "project_settings"] as const) {
      expect(plan({ root: "/w/kit", expanded: false }, { lock }), lock).toEqual({ plan: { key: "kit", disclose: true, collapseAll: false } });
      expect(plan({ root: "/w/app", folders: { paths: [".doan/canvases/flows"], open: true } }, { lock }), lock).toMatchObject({ plan: { key: "app" } });
      expect(plan({ collapseAll: true }, { lock }), lock).toEqual({ plan: { key: null, disclose: false, collapseAll: true } });
      expect(plan({ root: "/w/kit", slot: 0 }, { lock }), lock).toEqual(refused("ui_busy", lock));
      expect(plan({ root: "/w/kit", sort: { path: ".doan/ds", order: "name" } }, { lock }), lock).toEqual(refused("ui_busy", lock));
    }
  });
  test("one refused field changes nothing: the whole call is refused", () => {
    expect(plan({ root: "/w/kit", expanded: false, slot: 0 }, { lock: "add_projects" })).toEqual(refused("ui_busy", "add_projects"));
    expect(plan({ root: "/w/app", expanded: true, folders: { paths: [".doan/ds"], open: true } })).toEqual(refused("not_found"));
    expect(plan({ root: "/w/kit", expanded: false, slot: 9 })).toEqual(refused("bad_request"));
    expect(plan({ root: "/w/kit", sort: { path: ".doan/ds", order: "name" }, collapseAll: true }, { collapsible: false })).toEqual(refused("nothing_to_collapse"));
  });
});

describe("expansion and folders follow the shown worktree", () => {
  test("expanded discloses only when it differs from what shows; the loaded project shows open", () => {
    expect(plan({ root: "/w/kit", expanded: true })).toEqual({ plan: { key: "kit", disclose: false, collapseAll: false } });
    expect(plan({ root: "/w/app", expanded: true })).toEqual({ plan: { key: "app", disclose: true, collapseAll: false } });
    expect(plan({ root: "/w/app", expanded: true }, { loadedRoot: "/w/app" })).toEqual({ plan: { key: "app", disclose: false, collapseAll: false } });
  });
  test("a problem project has no chevron: expanded and folders are not listed; a loading one is not ready yet", () => {
    for (const [root, code] of [["/w/broken", "not_listed"], ["/w/reading", "not_ready"]] as const) {
      expect(plan({ root, expanded: true }), root).toEqual(refused(code));
      expect(plan({ root, folders: { paths: [".doan/canvases/x"], open: true } }), root).toEqual(refused(code));
    }
  });
  test("a root that is no card is not open", () => {
    expect(plan({ root: "/w/nowhere", expanded: true })).toEqual(refused("project_not_open"));
  });
  test("folders: a folder of the shown worktree opens, a closed parent stays as saved; a trailing slash is dropped", () => {
    expect(plan({ root: "/w/app", folders: { paths: [".doan/canvases/flows/checkout/", ".doan/ds/inputs"], open: true } }))
      .toEqual({ plan: { key: "app", disclose: false, folders: { paths: [".doan/canvases/flows/checkout", ".doan/ds/inputs"], open: true }, collapseAll: false } });
  });
  test("folders: a group directory, a canvas file, a missing folder and a root other than the shown worktree are not found", () => {
    for (const path of [".doan/ds", ".doan/canvases", ".doan/canvases/home.html", ".doan/canvases/nope", ".doan", ".doan/canvases/flo"])
      expect(plan({ root: "/w/app", folders: { paths: [path], open: true } }), path).toEqual(refused("not_found"));
    // The feature worktree has `extra`, but the card shows the main worktree.
    expect(plan({ root: "/w/app-feature", folders: { paths: [".doan/canvases/flows"], open: true } })).toEqual(refused("not_found"));
    expect(plan({ root: "/w/app-feature", folders: { paths: [".doan/canvases/flows"], open: true } }, { projects: { ...projects, app: { ...projects.app!, selectedRoot: "/w/app-feature" } } }))
      .toMatchObject({ plan: { key: "app" } });
  });
  test("folderTarget names a folder below a group with a listed canvas under it", () => {
    const entry = list("/w/app", APP);
    expect(folderTarget(entry, ".doan/ds/inputs")).toBe(true);
    expect(folderTarget(entry, ".doan/ds")).toBe(false);
    expect(folderTarget(entry, ".doan/ds/inputs/button.html")).toBe(false);
    expect(folderTarget({ path: "/w/r", kind: "loading" }, ".doan/ds/inputs")).toBe(false);
  });
});

describe("Collapse all", () => {
  test("Collapse all alone needs no root; nothing to fold is its own refusal", () => {
    expect(plan({ collapseAll: true })).toEqual({ plan: { key: null, disclose: false, collapseAll: true } });
    expect(plan({ collapseAll: true }, { collapsible: false })).toEqual(refused("nothing_to_collapse"));
  });
  test("Collapse all on Settings is ui_busy, as the button is unavailable there", () => {
    expect(plan({ collapseAll: true }, { busy: "settings", collapsible: false })).toEqual(refused("ui_busy", "settings"));
  });
  test("Collapse all with expansion or folders, a change without a root, or no change at all is a bad request", () => {
    expect(plan({ collapseAll: true, root: "/w/kit", expanded: true })).toEqual(refused("bad_request"));
    expect(plan({ collapseAll: true, root: "/w/kit", folders: { paths: [".doan/canvases"], open: false } })).toEqual(refused("bad_request"));
    expect(plan({ expanded: true })).toEqual(refused("bad_request"));
    expect(plan({ root: "/w/kit" })).toEqual(refused("bad_request"));
  });
});

test("sort is planned for the card of its root, whichever worktree shows", () => {
  expect(plan({ root: "/w/app-feature", sort: { path: ".doan/canvases/extra", order: "name-desc" } }))
    .toEqual({ plan: { key: "app", disclose: false, sort: { path: ".doan/canvases/extra", order: "name-desc" }, collapseAll: false } });
});

describe("sidebarSnapshot: the sidebar as the person sees it, in card order", () => {
  const saved: Record<string, ShellProject> = {
    app: { roots: ["/w/app", "/w/app-feature"], selectedRoot: "/w/app-feature", expanded: true,
      folders: [".doan/canvases/extra", ".doan/canvases/gone"], sort: { ".doan/ds": "name", ".doan/canvases/gone": "name", ".doan/canvases/flows/checkout": "edited" } },
    broken: { roots: ["/w/broken"], expanded: true, folders: [".doan/canvases/x"] },
  };
  const snapshot = sidebarSnapshot({ cards, projects: saved, loadedRoot: null, settled: true, locked: false, collapsible: true });
  test("each card gives its roots, shown worktree, state, expansion, open folders that still exist and the orders that apply", () => {
    expect(snapshot.cards.map(card => card.key)).toEqual(["app", "kit", "broken", "reading"]);
    expect(snapshot.cards[0]).toEqual({ key: "app", roots: ["/w/app", "/w/app-feature"], selectedRoot: "/w/app-feature", state: "listed", expanded: true,
      folders: [".doan/canvases/extra"],
      sort: [{ path: ".doan/ds", order: "name", own: true }, { path: ".doan/canvases", order: "edited", own: false },
        { path: ".doan/canvases/extra", order: "edited", own: false }, { path: ".doan/canvases/flows/checkout", order: "edited", own: true }] });
    expect(snapshot.cards[1]).toMatchObject({ key: "kit", selectedRoot: "/w/kit", state: "listed", expanded: false, folders: [] });
  });
  test("a problem or loading card keeps no folders or orders", () => {
    expect(snapshot.cards[2]).toEqual({ key: "broken", roots: ["/w/broken"], selectedRoot: "/w/broken", state: "problem", expanded: true, folders: [], sort: [] });
    expect(snapshot.cards[3]).toMatchObject({ state: "loading", folders: [], sort: [] });
  });
  test("reordering needs settled cards, more than one card, no page lock and no Settings page; collapsible is the button's", () => {
    expect(snapshot).toMatchObject({ reorderable: true, collapsible: true });
    expect(sidebarSnapshot({ cards, projects: saved, loadedRoot: null, settled: false, locked: false, collapsible: false })).toMatchObject({ reorderable: false, collapsible: false });
    expect(sidebarSnapshot({ cards, projects: saved, loadedRoot: null, settled: true, locked: true, collapsible: true }).reorderable).toBe(false);
    // As collapsible: the Settings page shows no project tree.
    expect(sidebarSnapshot({ cards, projects: saved, loadedRoot: null, settled: true, locked: false, settings: true, collapsible: false }).reorderable).toBe(false);
    expect(sidebarSnapshot({ cards: [cards[1]!], projects: saved, loadedRoot: null, settled: true, locked: false, collapsible: true }).reorderable).toBe(false);
  });
});
