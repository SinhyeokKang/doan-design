import type { FolderEntry } from "../main/view";
import type { ShellProject } from "../restore/uiState";

const hues = ["rose", "orange", "amber", "emerald", "teal", "sky", "indigo", "fuchsia"] as const;
export function projectHue(name: string): typeof hues[number] {
  let hash = 5381;
  for (const point of name.trim()) hash = ((hash * 33) ^ point.codePointAt(0)!) >>> 0;
  return hues[hash % hues.length]!;
}
// Shared by the sidebar and onboarding project cards.
export function projectInitial(name: string): string { return Array.from(name.trim())[0]?.toUpperCase() ?? "?"; }
export function projectExpanded(project: ShellProject, loaded: string | null): boolean {
  return project.expanded || (!project.collapsed && loaded !== null && project.roots.includes(loaded));
}
export interface Visit { root: string; canvas?: string }
export interface History { visits: Visit[]; cursor: number }
export const emptyHistory = (): History => ({ visits: [], cursor: -1 });
export function commitVisit(history: History, visit: Visit): History {
  const current = history.visits[history.cursor];
  if (current?.root === visit.root && current.canvas === visit.canvas) return history;
  const visits = [...history.visits.slice(0, history.cursor + 1), visit];
  return { visits, cursor: visits.length - 1 };
}
export function historyTarget(history: History, direction: -1 | 1, valid: (visit: Visit) => boolean): number | null {
  for (let index = history.cursor + direction; index >= 0 && index < history.visits.length; index += direction) if (valid(history.visits[index]!)) return index;
  return null;
}
// `gone` may already be out of `rows`. null: nothing in the group is left to go to (PRODUCT §5 item 1).
export function fallbackWorktree(rows: readonly FolderEntry[], gone: string, previous: string | null, path: string | null): Visit | null {
  const others = rows.filter(row => row.path !== gone);
  const main = others.flatMap(row => row.kind === "list" && row.git?.main !== undefined ? [row.git.main] : [])[0];
  const to = others.find(row => row.path === previous) ?? others.find(row => row.path === main) ?? others.find(row => row.kind === "list");
  if (!to) return null;
  return path !== null && to.kind === "list" && to.canvases.some(row => row.path === path) ? { root: to.path, canvas: path } : { root: to.path };
}
// Unread, it would be a problem row whose only way out is the whole group's Remove from Doan. A hand-added worktree
// keeps its problem rows.
export function shownFolders(entries: readonly FolderEntry[]): FolderEntry[] {
  return entries.filter(entry => entry.autoRegistered !== true || entry.kind === "list");
}
export interface ShellActivity { root: string; at?: number; incomplete: boolean }
export function selectProjectRoot(project: ShellProject, activity: readonly ShellActivity[], loaded: string | null): string | undefined {
  const selected = project.roots.includes(project.selectedRoot ?? "") ? project.selectedRoot : undefined;
  let root = selected ?? (loaded !== null && project.roots.includes(loaded) ? loaded : project.roots[0]);
  let at = selected && project.selectedAt !== undefined ? project.selectedAt : -Infinity;
  for (const candidate of project.roots) {
    const time = activity.find(item => item.root === candidate)?.at;
    if (time !== undefined && (time > at || (time === at && candidate === selected))) { root = candidate; at = time; }
  }
  return root;
}
export function reconcileProjects(saved: Record<string, ShellProject>, groups: readonly { key: string; roots: string[] }[]): Record<string, ShellProject> {
  return Object.fromEntries(groups.map(group => {
    const previous = Object.values(saved).filter(item => item.roots.some(root => group.roots.includes(root)));
    const candidates = previous.filter(item => item.selectedRoot && group.roots.includes(item.selectedRoot));
    candidates.sort((a, b) => (b.selectedAt ?? -Infinity) - (a.selectedAt ?? -Infinity) || group.roots.indexOf(a.selectedRoot!) - group.roots.indexOf(b.selectedRoot!));
    const selected = candidates[0];
    // Open is the default, so a rejoined group stays closed only where every earlier project had closed it.
    const groups = previous.length ? (["ds", "canvases"] as const).filter(id => previous.every(item => item.groups?.[id] === false)) : [];
    // A folder open in any earlier project stays open: it may exist on one branch only, and an extra open folder costs
    // nothing since closed is only the default.
    const folders = [...new Set(previous.flatMap(item => item.folders ?? []))];
    // A sort order stays only where every earlier project agrees, a missing order counting as a value.
    const keys = [...new Set(previous.flatMap(item => Object.keys(item.sort ?? {})))];
    const sort = Object.fromEntries(keys.flatMap(path => {
      const value = previous[0]?.sort?.[path];
      return value !== undefined && previous.every(item => item.sort?.[path] === value) ? [[path, value] as const] : [];
    }));
    // A folder update must not unfold a project folded by hand.
    const collapsed = previous.length > 0 && previous.every(item => item.collapsed);
    return [group.key, { roots: group.roots, expanded: previous.some(item => item.expanded), ...(collapsed ? { collapsed } : {}), ...(selected?.selectedRoot ? { selectedRoot: selected.selectedRoot, ...(selected.selectedAt !== undefined ? { selectedAt: selected.selectedAt } : {}) } : {}), ...(groups.length ? { groups: Object.fromEntries(groups.map(id => [id, false])) as NonNullable<ShellProject["groups"]> } : {}), ...(folders.length ? { folders } : {}), ...(Object.keys(sort).length ? { sort } : {}) }];
  }));
}

// Project Settings shows Home's sidebar, so there as on Home the row opens the Overview, never the last canvas;
// other pages go back to the loaded workspace as it was.
export function loadedProjectRow(at: { screen: string; overviewShown: boolean }): "enter" | "overview" | "slot" {
  if (at.screen === "home" || at.screen === "projectSettings") return "overview";
  if (at.screen !== "workspace") return "enter";
  return at.overviewShown ? "slot" : "overview";
}

export function projectsTab(screen: string): "leavePage" | "home" | "stay" {
  if (screen === "addProjects" || screen === "settings" || screen === "projectSettings") return "leavePage";
  return screen === "workspace" ? "home" : "stay";
}
