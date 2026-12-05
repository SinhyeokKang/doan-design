import type { HomeCard } from "./homeCards";
import type { ShellProject } from "../restore/uiState";
import { editableTarget } from "./selection";
import { inOpenOverlay, type ShortcutEvent } from "./canvasTool";
import { projectExpanded } from "./shellNavigation";
import { foldersToOpen, sidebarGroups, visibleItems, type GroupId } from "./sidebarGroups";

// Collapse all projects (PRODUCT §5 item 1), as Figma's Collapse layers: every depth folds except the path to what is
// selected, the open canvas or the Overview's project row.
export type CollapseScreen = "canvas" | "overview" | "other";
export interface KeepPath { root: string; group?: GroupId; folders: string[] }
export interface CollapseTarget { key: string; project: boolean; loaded: boolean; groups: GroupId[]; folders: string[] }

export function keepPath(screen: CollapseScreen, loadedRoot: string | null, openCanvas: string | null | undefined): KeepPath | null {
  if (loadedRoot === null || screen === "other") return null;
  if (screen === "overview" || !openCanvas) return { root: loadedRoot, folders: [] };
  const open = foldersToOpen(null, { root: loadedRoot, path: openCanvas });
  return open ? { root: loadedRoot, group: open.group, folders: open.folders } : { root: loadedRoot, folders: [] };
}

const GROUP_IDS: readonly GroupId[] = ["ds", "canvases"];

// Each listed project's state as the sidebar draws it: the worktree it shows and whether it holds the kept path.
function listedProjects(cards: readonly HomeCard[], projects: Readonly<Record<string, ShellProject>>, loadedRoot: string | null, keep: KeepPath | null) {
  return cards.flatMap(card => {
    const roots = card.rows.map(row => row.path), project: ShellProject = { ...(projects[card.key] ?? { expanded: false }), roots };
    const shown = (roots.includes(loadedRoot ?? "") ? loadedRoot : roots.includes(project.selectedRoot ?? "") ? project.selectedRoot : undefined) ?? roots[0];
    const entry = card.rows.find(row => row.path === shown);
    if (entry?.kind !== "list") return [];
    const kept = keep !== null && roots.includes(keep.root);
    return [{ card, project, entry, kept, loaded: loadedRoot !== null && roots.includes(loadedRoot), open: projectExpanded(project, loadedRoot) }];
  });
}

// Open groups and folders hidden in a folded project or under a closed parent fold too, so unfolding shows them folded.
// Problem, Missing and reading projects are left as saved.
export function collapseTargets(cards: readonly HomeCard[], projects: Readonly<Record<string, ShellProject>>, loadedRoot: string | null, keep: KeepPath | null): CollapseTarget[] {
  return listedProjects(cards, projects, loadedRoot, keep).flatMap(({ card, project, kept, loaded, open }) => {
    const groups = GROUP_IDS.filter(id => project.groups?.[id] !== false && !(kept && keep?.group === id));
    const folders = (project.folders ?? []).filter(path => !(kept && keep?.folders.includes(path)));
    const fold = open && !kept;
    return fold || groups.length || folders.length ? [{ key: card.key, project: fold, loaded, groups, folders }] : [];
  });
}

// Whether a shown row outside the kept path is unfolded: the button's and the menu item's condition.
export function canCollapseAll(cards: readonly HomeCard[], projects: Readonly<Record<string, ShellProject>>, loadedRoot: string | null, keep: KeepPath | null): boolean {
  return listedProjects(cards, projects, loadedRoot, keep).some(({ project, entry, kept, open }) => {
    if (!open) return false;
    if (!kept) return true;
    return visibleItems(sidebarGroups(entry.canvases, project.groups, project.folders, project.sort)).some(item =>
      item.kind === "head" ? item.group.open && keep?.group !== item.group.id : item.kind === "folder" && item.folder.open && !keep?.folders.includes(item.folder.path));
  });
}

// ⌥L by `code`: macOS gives the key "¬". Not registered as a menu key equivalent, which would take the character from
// text fields too.
export function isCollapseShortcut(event: ShortcutEvent, state: { modal: boolean; settings: boolean }): boolean {
  if (event.type !== "keydown" || event.code !== "KeyL" || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return false;
  if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return false;
  return !editableTarget(event.target) && !inOpenOverlay(event.target) && !state.modal && !state.settings;
}
