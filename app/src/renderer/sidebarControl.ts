import type { FolderEntry } from "../main/view";
import type { ShellProject, SortOrder } from "../restore/uiState";
import { stateOf, type SidebarCardFacts, type SidebarSnapshot } from "../main/sidebarSnapshot";
import { canvasDir, CANVAS_DIRS } from "../formats/canvasPath";
import { effectiveOrder } from "./canvasOrder";
import type { HomeCard } from "./homeCards";
import { projectExpanded } from "./shellNavigation";

// doan_change_sidebar in the renderer: judged whole before anything changes, by the person's sidebar rules.
// busy: the project tree is not on screen (Settings) or something else owns the screen; every field waits for it.
// lock: a page lock (Add Projects, Project Settings) under which the person may still fold, but not sort or move.
export type SidebarWaitingFor = "add_projects" | "settings" | "project_settings" | "dialog" | "first_run" | "control";
export type SidebarRefusalCode = "bad_request" | "project_not_open" | "not_found" | "not_listed" | "not_ready" | "ui_busy" | "reorder_unavailable" | "nothing_to_collapse";
export interface SidebarChange { root?: string; expanded?: boolean; folders?: { paths: string[]; open: boolean }; slot?: number; sort?: { path: string; order: SortOrder }; collapseAll?: true }
export interface SidebarFacts {
  ready: boolean;
  busy: Exclude<SidebarWaitingFor, "add_projects" | "project_settings"> | null;
  lock: "add_projects" | "project_settings" | null;
  cards: readonly HomeCard[];
  projects: Readonly<Record<string, ShellProject>>;
  loadedRoot: string | null;
  settled: boolean;
  collapsible: boolean;
}
// disclose: run the chevron once; slot: the insertion point among the shown cards, null when the card stays put.
export interface SidebarPlan { key: string | null; disclose: boolean; folders?: { paths: string[]; open: boolean }; slot?: number | null; sort?: { path: string; order: SortOrder }; collapseAll: boolean }
export type SidebarDecision = { refused: { code: SidebarRefusalCode; waitingFor?: SidebarWaitingFor } } | { plan: SidebarPlan };

const GROUPS: readonly string[] = Object.values(CANVAS_DIRS);
const refuse = (code: SidebarRefusalCode, waitingFor?: SidebarWaitingFor): SidebarDecision => ({ refused: { code, ...(waitingFor ? { waitingFor } : {}) } });

// The worktree a card shows (collapseAll's listedProjects rule): the loaded one, else the selected one, else the first.
export function shownWorktree(card: HomeCard, project: ShellProject | undefined, loadedRoot: string | null): FolderEntry {
  return card.rows.find(row => row.path === loadedRoot) ?? card.rows.find(row => row.path === project?.selectedRoot) ?? card.rows[0]!;
}

// moveProject's slot is a place in the list before the move; the tool's is the card's place after it.
export function finalSlotInsertion(from: number, final: number): number | null {
  return final === from ? null : final < from ? final : final + 1;
}

// A folder row of the shown worktree: below a group directory (never the group itself) with a listed canvas under it.
export function folderTarget(entry: FolderEntry, path: string): boolean {
  return entry.kind === "list" && canvasDir(path) !== null && !GROUPS.includes(path) && entry.canvases.some(row => row.path.startsWith(`${path}/`));
}

export function sidebarRequestPlan(change: SidebarChange, facts: SidebarFacts): SidebarDecision {
  const collapseOnly = change.collapseAll === true && change.expanded === undefined && change.folders === undefined && change.slot === undefined && change.sort === undefined;
  const changes = change.expanded !== undefined || change.folders !== undefined || change.slot !== undefined || change.sort !== undefined || change.collapseAll === true;
  if (!changes || (change.collapseAll && (change.expanded !== undefined || change.folders !== undefined)) || (change.root === undefined && !collapseOnly)) return refuse("bad_request");
  if (!facts.ready) return refuse("not_ready");
  if (facts.busy) return refuse("ui_busy", facts.busy);
  const index = change.root === undefined ? -1 : facts.cards.findIndex(card => card.rows.some(row => row.path === change.root));
  const card = facts.cards[index];
  if (change.root !== undefined && !card) return refuse("project_not_open");
  if (facts.lock && (change.slot !== undefined || change.sort)) return refuse("ui_busy", facts.lock);
  const plan: SidebarPlan = { key: card?.key ?? null, disclose: false, collapseAll: change.collapseAll === true };
  if (card && (change.expanded !== undefined || change.folders)) {
    const project = facts.projects[card.key], shown = shownWorktree(card, project, facts.loadedRoot);
    if (shown.kind === "loading") return refuse("not_ready");
    if (shown.kind !== "list") return refuse("not_listed");
    if (change.expanded !== undefined) plan.disclose = projectExpanded({ ...(project ?? { expanded: false }), roots: card.rows.map(row => row.path) }, facts.loadedRoot) !== change.expanded;
    if (change.folders) {
      const paths = change.folders.paths.map(path => path.replace(/\/$/, ""));
      if (change.root !== shown.path || !paths.every(path => folderTarget(shown, path))) return refuse("not_found");
      plan.folders = { paths, open: change.folders.open };
    }
  }
  if (change.slot !== undefined) {
    if (facts.cards.length < 2) return refuse("reorder_unavailable");
    if (!facts.settled) return refuse("not_ready");
    if (change.slot < 0 || change.slot >= facts.cards.length) return refuse("bad_request");
    plan.slot = finalSlotInsertion(index, change.slot);
  }
  if (change.collapseAll && !facts.collapsible) return refuse("nothing_to_collapse");
  if (change.sort) plan.sort = change.sort;
  return { plan };
}

// The sidebar as drawn, for main's doan_get_context section: per card, the open folders that exist now and the order of
// each group, open folder and folder with its own order.
export function sidebarSnapshot(facts: { cards: readonly HomeCard[]; projects: Readonly<Record<string, ShellProject>>; loadedRoot: string | null; settled: boolean; locked: boolean; settings?: boolean; collapsible: boolean }): SidebarSnapshot {
  const cards = facts.cards.map((card): SidebarCardFacts => {
    const roots = card.rows.map(row => row.path), saved = facts.projects[card.key], project: ShellProject = { ...(saved ?? { expanded: false }), roots };
    const shown = shownWorktree(card, saved, facts.loadedRoot), listed = shown.kind === "list";
    const folders = listed ? (project.folders ?? []).filter(path => folderTarget(shown, path)) : [];
    const own = listed ? Object.keys(project.sort ?? {}).filter(path => folderTarget(shown, path)) : [];
    const paths = listed ? [...GROUPS, ...[...new Set([...folders, ...own])].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)] : [];
    return { key: card.key, roots, selectedRoot: shown.path, state: stateOf(shown), expanded: projectExpanded(project, facts.loadedRoot), folders,
      sort: paths.map(path => ({ path, order: effectiveOrder(path, project.sort), own: project.sort !== undefined && Object.hasOwn(project.sort, path) })) };
  });
  return { cards, reorderable: facts.settled && !facts.locked && !facts.settings && facts.cards.length > 1, collapsible: facts.collapsible };
}
