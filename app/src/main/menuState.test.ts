import { describe, expect, test } from "vitest";
import { menuState, updateMenu } from "./menuState";

describe("menuState", () => {
  test("home: add project only; no Home, no canvas items", () => {
    expect(menuState("home", false)).toEqual({ addProject: true, home: false, canvasView: false, quickOpen: true, settings: true, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: true, toggleUi: false, toggleDocuments: false, collapseAll: false });
  });

  test("workspace without a canvas: Home, but no canvas items", () => {
    expect(menuState("workspace", false)).toEqual({ addProject: true, home: true, canvasView: false, quickOpen: true, settings: true, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: true, toggleUi: false, toggleDocuments: false, collapseAll: false });
  });

  test("workspace with a canvas: every canvas item", () => {
    expect(menuState("canvas", false)).toEqual({ addProject: true, home: true, canvasView: true, quickOpen: true, settings: true, newConversation: true, pickFromCanvas: false, find: true, toggleSidebar: true, toggleUi: true, toggleDocuments: false, collapseAll: false });
  });

  // Canvas conversations extend the Overview shortcut to the canvas page.
  test("New Conversation on Overview and canvas, never behind a modal or a lock", () => {
    expect(menuState("workspace", false, { wizardOpen: false, overview: true }).newConversation).toBe(true);
    expect(menuState("workspace", false, { wizardOpen: false }).newConversation).toBe(false);
    expect(menuState("canvas", false).newConversation).toBe(true);
    expect(menuState("canvas", true).newConversation).toBe(false);
    expect(menuState("canvas", false, { wizardOpen: false, locked: true }).newConversation).toBe(false);
    expect(menuState("workspace", true, { wizardOpen: false, overview: true }).newConversation).toBe(false);
    expect(menuState("workspace", false, { wizardOpen: false, overview: true, locked: true }).newConversation).toBe(false);
  });

  // Settings… is a page move, so a modal disables it too.
  test("an open modal disables everything, Settings… included", () => {
    for (const screen of ["home", "workspace", "canvas"] as const) {
      expect(menuState(screen, true)).toEqual({ addProject: false, home: false, canvasView: false, quickOpen: false, settings: false, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: false, toggleUi: false, toggleDocuments: false, collapseAll: false });
    }
  });
});

test("disables Settings while the wizard is open", () => {
  expect(menuState("canvas", false, { wizardOpen: true }).settings).toBe(false);
});

// The Add Projects page is a screen of its own; `choose` is its choose phase and `locked` its
// selecting and cloning phases, which nothing may leave.
describe("Add Projects page", () => {
  const main = { wizardOpen: false };
  test("Add Projects… only in the choose phase, where it opens Choose folder; Home and Quick Open stay; no canvas items", () => {
    expect(menuState("addProjects", false, { ...main, choose: true })).toEqual({ addProject: true, home: true, canvasView: false, quickOpen: true, settings: true, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: true, toggleUi: false, toggleDocuments: false, collapseAll: false });
    expect(menuState("addProjects", false, { ...main, choose: false })).toEqual({ addProject: false, home: true, canvasView: false, quickOpen: true, settings: true, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: true, toggleUi: false, toggleDocuments: false, collapseAll: false });
    expect(menuState("addProjects", false, main).addProject).toBe(false);
  });

  test("choose has no effect outside the page", () => {
    for (const screen of ["home", "workspace", "canvas"] as const) expect(menuState(screen, false, { ...main, choose: false }).addProject, screen).toBe(true);
  });

  test("locked disables every item that leaves the page, Settings… included", () => {
    const locked = { addProject: false, home: false, canvasView: false, quickOpen: false, settings: false, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: true, toggleUi: false, toggleDocuments: false, collapseAll: false };
    expect(menuState("addProjects", false, { ...main, choose: true, locked: true })).toEqual(locked);
    expect(menuState("addProjects", false, { ...main, locked: true })).toEqual(locked);
    expect(menuState("addProjects", false, { ...main, choose: true, locked: false }).addProject).toBe(true);
    expect(menuState("addProjects", false, { wizardOpen: true, locked: true }).settings).toBe(false);
  });

  test("an open modal disables the page's items as before", () => {
    const off = { addProject: false, home: false, canvasView: false, quickOpen: false, settings: true, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: false, toggleUi: false, toggleDocuments: false, collapseAll: false };
    expect(menuState("addProjects", true, { ...main, choose: true })).toEqual({ ...off, settings: false });
  });
});

// The Settings page is a screen of its own. Settings… there focuses the category
// title again, Add Projects… moves to the Add Projects page, and `locked` is the page's write or confirmation.
describe("settings page", () => {
  const main = { wizardOpen: false };
  test("Settings…, Add Projects…, Home and Quick Open stay; no canvas items", () => {
    expect(menuState("settings", false, main)).toEqual({ settings: true, addProject: true, home: true, canvasView: false, quickOpen: true, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: true, toggleUi: false, toggleDocuments: false, collapseAll: false });
    expect(menuState("settings", false, { ...main, choose: true })).toEqual({ settings: true, addProject: true, home: true, canvasView: false, quickOpen: true, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: true, toggleUi: false, toggleDocuments: false, collapseAll: false });
  });

  test("a locked Settings page disables everything that leaves it, Settings… included", () => {
    const off = { settings: false, addProject: false, home: false, canvasView: false, quickOpen: false, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: true, toggleUi: false, toggleDocuments: false, collapseAll: false };
    expect(menuState("settings", false, { ...main, locked: true })).toEqual(off);
    expect(menuState("settings", true, main)).toEqual({ ...off, toggleSidebar: false });
  });

  test("the Add Projects page's lock disables Settings… so the page cannot be left for Settings", () => {
    expect(menuState("addProjects", false, { ...main, choose: true, locked: true }).settings).toBe(false);
    expect(menuState("addProjects", false, { ...main, choose: true }).settings).toBe(true);
  });

  test("first run still disables Settings… on every screen, the Settings page included", () => {
    for (const screen of ["home", "workspace", "canvas", "addProjects", "settings"] as const) {
      expect(menuState(screen, false, { wizardOpen: true }).settings, screen).toBe(false);
    }
  });
});


// Pick from Canvas (⌘L) starts a pick, so it needs no selection, only the canvas page
// and an available picker.
test("Pick from Canvas is enabled on the canvas page with an available picker, without a selection", () => {
  const ready = { wizardOpen: false, pickerAvailable: true };
  expect(menuState("canvas", false, ready).pickFromCanvas).toBe(true);
  for (const screen of ["home", "workspace", "addProjects", "settings"] as const)
    expect(menuState(screen, false, ready).pickFromCanvas).toBe(false);
  for (const context of [{ wizardOpen: false }, { ...ready, pickerAvailable: false }, { ...ready, locked: true }])
    expect(menuState("canvas", false, context).pickFromCanvas).toBe(false);
  expect(menuState("canvas", true, ready).pickFromCanvas).toBe(false);
});

// Hide/Show Sidebar never leaves the screen, so a page lock keeps it; a modal or first
// run turns it off like every other main-window item.
test("Hide/Show Sidebar is off behind a modal and in first run, and on under a page lock", () => {
  for (const screen of ["home", "workspace", "canvas", "addProjects", "settings"] as const) {
    expect(menuState(screen, false).toggleSidebar, screen).toBe(true);
    expect(menuState(screen, false, { wizardOpen: false, locked: true }).toggleSidebar, screen).toBe(true);
    expect(menuState(screen, true).toggleSidebar, screen).toBe(false);
    expect(menuState(screen, false, { wizardOpen: true }).toggleSidebar, screen).toBe(false);
    expect(menuState(screen, true, { wizardOpen: false, locked: true }).toggleSidebar, screen).toBe(false);
  }
});

// View > Hide/Show UI acts on the canvas page's columns: on only there, off behind a modal, in first run, on the
// Overview and with the prototype window focused.
test("Hide/Show UI is on only on the canvas page", () => {
  expect(menuState("canvas", false).toggleUi).toBe(true);
  for (const screen of ["home", "workspace", "addProjects", "settings"] as const) expect(menuState(screen, false).toggleUi, screen).toBe(false);
  expect(menuState("canvas", false, { wizardOpen: false, overview: true }).toggleUi).toBe(false);
  expect(menuState("canvas", true).toggleUi).toBe(false);
  expect(menuState("canvas", false, { wizardOpen: true }).toggleUi).toBe(false);
  expect(menuState("canvas", false, { wizardOpen: false, prototypeFocused: true }).toggleUi).toBe(false);
});

// View > Show/Hide Documents: where Hide/Show UI is on, and only for a canvas with documents.
test("Show/Hide Documents is on only on the canvas page of a canvas with documents", () => {
  expect(menuState("canvas", false).toggleDocuments).toBe(false);
  expect(menuState("canvas", false, { wizardOpen: false, documentsAvailable: true }).toggleDocuments).toBe(true);
  expect(menuState("workspace", false, { wizardOpen: false, documentsAvailable: true }).toggleDocuments).toBe(false);
  expect(menuState("canvas", true, { wizardOpen: false, documentsAvailable: true }).toggleDocuments).toBe(false);
  expect(menuState("canvas", false, { wizardOpen: false, overview: true, documentsAvailable: true }).toggleDocuments).toBe(false);
  expect(menuState("canvas", false, { wizardOpen: true, documentsAvailable: true }).toggleDocuments).toBe(false);
});

// Doan > Check for Updates… / Restart to Update: its label and action come from the update view, and it is enabled
// like Settings…, since both open a page of the main window.
describe("the update item", () => {
  const CHECK = { label: "Check for Updates…", action: "check", enabled: true } as const;
  const RESTARTING = { label: "Restart to Update", action: "restart", enabled: false } as const;
  test("follows the update view where Settings… is enabled", () => {
    expect(updateMenu(CHECK, menuState("home", false))).toEqual(CHECK);
    expect(updateMenu({ ...CHECK, action: "openAbout" }, menuState("canvas", false))).toEqual({ ...CHECK, action: "openAbout" });
    expect(updateMenu(RESTARTING, menuState("home", false))).toEqual(RESTARTING);
  });
  test("is disabled during first run, behind a modal and on a locked page", () => {
    for (const enabled of [menuState("home", false, { wizardOpen: true }), menuState("home", true), menuState("settings", false, { wizardOpen: false, locked: true })]) {
      expect(updateMenu(CHECK, enabled)).toEqual({ ...CHECK, enabled: false });
    }
  });

  // The prototype window takes these keys only while it is focused; the main window's canvas, conversation, view and
  // navigation must not change behind it.
  test("with the prototype window focused, only app-level items stay on", () => {
    for (const screen of ["home", "workspace", "canvas", "addProjects", "settings"] as const) {
      expect(menuState(screen, false, { wizardOpen: false, overview: true, pickerAvailable: true, choose: true, prototypeFocused: true }), screen).toEqual({
        settings: true, addProject: false, home: false, canvasView: false, quickOpen: false, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: false, toggleUi: false, toggleDocuments: false, collapseAll: false,
      });
    }
  });
});


// View > Collapse All Projects folds the sidebar's tree, which stays on screen under a page lock and with the sidebar
// hidden; it needs something to fold (`collapsible`) and the project tree, so the Settings page turns it off while
// Project Settings (the "settings" screen with `projectSettings`) keeps it.
test("Collapse All Projects needs something to fold and the project tree, and is off behind a modal, in first run and with the prototype window focused", () => {
  const ready = { wizardOpen: false, collapsible: true };
  for (const screen of ["home", "workspace", "canvas", "addProjects"] as const) {
    expect(menuState(screen, false, ready).collapseAll, screen).toBe(true);
    expect(menuState(screen, false, { ...ready, locked: true }).collapseAll, screen).toBe(true);
    expect(menuState(screen, false, { wizardOpen: false }).collapseAll, screen).toBe(false);
    expect(menuState(screen, false, { ...ready, collapsible: false }).collapseAll, screen).toBe(false);
    expect(menuState(screen, true, ready).collapseAll, screen).toBe(false);
    expect(menuState(screen, false, { ...ready, wizardOpen: true }).collapseAll, screen).toBe(false);
    expect(menuState(screen, false, { ...ready, prototypeFocused: true }).collapseAll, screen).toBe(false);
  }
  expect(menuState("workspace", false, { ...ready, overview: true }).collapseAll).toBe(true);
  expect(menuState("settings", false, ready).collapseAll).toBe(false);
  expect(menuState("settings", false, { ...ready, projectSettings: true }).collapseAll).toBe(true);
  expect(menuState("settings", false, { ...ready, projectSettings: true, locked: true }).collapseAll).toBe(true);
  expect(menuState("settings", true, { ...ready, projectSettings: true }).collapseAll).toBe(false);
});

// Find…, Find Next and Find Previous drive the canvas find bar, so they need the canvas page itself.
test("Find is enabled only on the canvas page, free of overview, prototype focus, modal, lock and first run", () => {
  const ready = { wizardOpen: false };
  expect(menuState("canvas", false, ready).find).toBe(true);
  for (const screen of ["home", "workspace", "addProjects", "settings"] as const)
    expect(menuState(screen, false, ready).find, screen).toBe(false);
  expect(menuState("canvas", false, { ...ready, overview: true }).find).toBe(false);
  expect(menuState("canvas", false, { ...ready, prototypeFocused: true }).find).toBe(false);
  expect(menuState("canvas", true, ready).find).toBe(false);
  expect(menuState("canvas", false, { ...ready, locked: true }).find).toBe(false);
  expect(menuState("canvas", false, { wizardOpen: true }).find).toBe(false);
});
