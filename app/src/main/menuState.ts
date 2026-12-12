import type { UpdateMenuView } from "./update/view";

export const SCREENS = ["home", "workspace", "canvas", "addProjects", "settings"] as const;
export type Screen = (typeof SCREENS)[number];

export interface MenuEnabled {
  settings: boolean;
  addProject: boolean;
  home: boolean;
  // Zoom In/Out, Actual Size, Fit, Reload Canvas.
  canvasView: boolean;
  // Go > Quick Open…: every screen, since it searches all projects.
  quickOpen: boolean;
  // File > New Conversation: a project Overview or canvas.
  newConversation: boolean;
  // Edit > Pick from Canvas: the canvas page with an available picker.
  pickFromCanvas: boolean;
  // Edit > Find…, Find Next, Find Previous: the canvas page, where the renderer opens or steps the find bar.
  find: boolean;
  // View > Hide/Show Sidebar: it never leaves the screen, so a page lock keeps it.
  toggleSidebar: boolean;
  // View > Hide/Show UI: the canvas page's sidebar, conversation panel and inspector together.
  toggleUi: boolean;
  // View > Show/Hide Documents: where Hide UI is, on a canvas with documents.
  toggleDocuments: boolean;
  // View > Collapse All Projects: the project tree has a shown row to fold (`collapsible`). It folds the sidebar's own
  // state, so a page lock and a hidden sidebar keep it; the Settings page, which has no project tree, does not.
  collapseAll: boolean;
}

// An open modal disables main-window actions so the window cannot act behind it; a `locked` page phase nothing may
// leave disables Settings… too. `prototypeFocused`: only app-level items stay, so nothing changes the main window behind it.
export function menuState(screen: Screen, modalOpen: boolean, context: { wizardOpen: boolean; choose?: boolean; locked?: boolean; overview?: boolean; pickerAvailable?: boolean; prototypeFocused?: boolean; collapsible?: boolean; projectSettings?: boolean; documentsAvailable?: boolean } = { wizardOpen: false }): MenuEnabled {
  const settings = !context.wizardOpen && !modalOpen && context.locked !== true;
  if (context.prototypeFocused === true) return { settings, addProject: false, home: false, canvasView: false, quickOpen: false, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar: false, toggleUi: false, toggleDocuments: false, collapseAll: false };
  const toggleSidebar = !context.wizardOpen && !modalOpen;
  const collapseAll = toggleSidebar && context.collapsible === true && (screen !== "settings" || context.projectSettings === true);
  if (modalOpen || context.locked === true) return { settings, addProject: false, home: false, canvasView: false, quickOpen: false, newConversation: false, pickFromCanvas: false, find: false, toggleSidebar, toggleUi: false, toggleDocuments: false, collapseAll };
  const toggleUi = !context.wizardOpen && screen === "canvas" && context.overview !== true;
  return { settings, toggleSidebar, collapseAll, toggleUi, toggleDocuments: toggleUi && context.documentsAvailable === true, addProject: screen !== "addProjects" || context.choose === true, home: screen !== "home", canvasView: screen === "canvas", quickOpen: true,
    newConversation: screen === "canvas" || (screen === "workspace" && context.overview === true),
    pickFromCanvas: screen === "canvas" && context.pickerAvailable === true,
    find: screen === "canvas" && context.overview !== true && !context.wizardOpen };
}

// Doan > Check for Updates… / Restart to Update. Its label and action are the update view's; like Settings… it opens
// a page of the main window (About, or the header popover), so it is off wherever Settings… is.
export function updateMenu(view: UpdateMenuView, enabled: MenuEnabled): UpdateMenuView {
  return { ...view, enabled: view.enabled && enabled.settings };
}
