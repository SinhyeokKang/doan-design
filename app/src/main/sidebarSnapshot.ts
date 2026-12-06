import type { SortOrder } from "../restore/uiState";
import { projectKey } from "../renderer/homeCards";
import { CANVAS_DIRS } from "../formats/canvasPath";
import { sidebarSortPath, sortShown } from "./sidebarSortPath";
import type { FolderEntry } from "./view";

// The renderer's sidebar, sent whenever it changes, and doan_get_context's sidebar section. `selectedRoot` is the worktree
// the card shows; its list decides `folders` and `sort`.
export type SidebarState = "listed" | "problem" | "loading";
export interface SidebarCardFacts { key: string; roots: string[]; selectedRoot: string; state: SidebarState; expanded: boolean; folders: string[]; sort: { path: string; order: SortOrder; own: boolean }[] }
export interface SidebarSnapshot { cards: SidebarCardFacts[]; reorderable: boolean; collapsible: boolean }
export type SidebarSection = ({ ready: true } & SidebarSnapshot) | { ready: false };

const ORDERS: readonly unknown[] = ["name", "name-desc", "edited"];
const GROUPS: readonly string[] = Object.values(CANVAS_DIRS);
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");

export const stateOf = (entry: FolderEntry): SidebarState => entry.kind === "list" ? "listed" : entry.kind === "loading" ? "loading" : "problem";

// Main takes no free text from the renderer: roots must be registered, a key one main can derive, and every path one its
// own list shows for the card's shown worktree; anything else is dropped. The state is main's own.
export function sidebarSection(snapshot: unknown, entries: readonly FolderEntry[]): SidebarSection {
  if (!record(snapshot) || !Array.isArray(snapshot.cards) || typeof snapshot.reorderable !== "boolean" || typeof snapshot.collapsible !== "boolean") return { ready: false };
  const byPath = new Map(entries.map(entry => [entry.path, entry]));
  const keys = new Set(entries.flatMap(entry => [entry.path, ...(entry.lastCommon ? [entry.lastCommon] : []), ...(entry.kind === "list" && entry.git ? [projectKey(entry.git)] : [])]));
  const cards = snapshot.cards.flatMap((card): SidebarCardFacts[] => {
    if (!record(card) || typeof card.key !== "string" || !keys.has(card.key) || !strings(card.roots) || typeof card.selectedRoot !== "string" || typeof card.expanded !== "boolean" || !strings(card.folders) || !Array.isArray(card.sort)) return [];
    const roots = card.roots.filter(root => byPath.has(root));
    if (!roots.length) return [];
    const selectedRoot = roots.includes(card.selectedRoot) ? card.selectedRoot : roots[0]!, entry = byPath.get(selectedRoot)!;
    const folders = card.folders.filter(path => !GROUPS.includes(path) && sidebarSortPath(path) === path && sortShown(entry, path));
    const sort = card.sort.flatMap(item => record(item) && typeof item.path === "string" && sidebarSortPath(item.path) === item.path && sortShown(entry, item.path) && ORDERS.includes(item.order) && typeof item.own === "boolean"
      ? [{ path: item.path, order: item.order as SortOrder, own: item.own }] : []);
    return [{ key: card.key, roots, selectedRoot, state: stateOf(entry), expanded: card.expanded, folders, sort }];
  });
  return { ready: true, cards, reorderable: snapshot.reorderable, collapsible: snapshot.collapsible };
}
