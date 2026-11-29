import type { CanvasRow } from "../main/view";
import { CANVAS_DIRS, canvasDir, type CanvasKind } from "../formats/canvasPath";
import { effectiveOrder, sortedCanvases } from "./canvasOrder";
import type { SortOrders } from "../restore/uiState";

// Ids are fixed so a saved closed state survives a label or order change.
export type GroupId = CanvasKind;
export type ClosedGroups = Partial<Record<GroupId, false>>;

// A subfolder of a canvas directory, built from the canvas paths below it, so an empty folder never shows. `rows`: every
// canvas below it at any depth (its count and its closed slot); `mtimeMs`: the newest of theirs.
export interface FolderNode {
  kind: "folder";
  path: string;
  name: string;
  open: boolean;
  rows: CanvasRow[];
  children: SidebarNode[];
  mtimeMs?: number;
}
export type SidebarNode = FolderNode | CanvasRow;

export interface SidebarGroup {
  id: GroupId;
  label: string;
  empty: string;
  open: boolean;
  rows: CanvasRow[];
  nodes: SidebarNode[];
}

// Design system first: it is short and rarely changes, so many canvases never push it down.
const GROUPS: readonly { id: GroupId; label: string; empty: string }[] = [
  { id: "ds", label: "Design system", empty: "No design system yet" },
  { id: "canvases", label: "Canvases", empty: "No canvases yet" },
];

const isFolder = (node: SidebarNode): node is FolderNode => "kind" in node;

// A group's canvases as a tree, each level ordered by sortedCanvases in its folder's effective order (the group directory
// for the top level). A folder is closed unless its path is in `open`.
export function folderTree(rows: readonly CanvasRow[], open: readonly string[] = [], sort?: SortOrders): SidebarNode[] {
  // One pass a level, each row pushed once, so a folder of thousands of canvases stays linear.
  const build = (base: string, items: readonly CanvasRow[]): SidebarNode[] => {
    const nodes: SidebarNode[] = [], below = new Map<string, { rows: CanvasRow[]; newest?: number }>();
    for (const row of items) {
      const rest = row.path.startsWith(`${base}/`) ? row.path.slice(base.length + 1) : "", slash = rest.indexOf("/");
      if (slash < 0) { nodes.push(row); continue; }
      const name = rest.slice(0, slash), folder = below.get(name) ?? { rows: [] };
      folder.rows.push(row);
      if (row.mtimeMs !== undefined && (folder.newest === undefined || row.mtimeMs > folder.newest)) folder.newest = row.mtimeMs;
      below.set(name, folder);
    }
    for (const [name, { rows: inside, newest }] of below) {
      const path = `${base}/${name}`;
      nodes.push({ kind: "folder", path, name, open: open.includes(path), rows: inside, children: build(path, inside), ...(newest === undefined ? {} : { mtimeMs: newest }) });
    }
    return sortedCanvases(nodes, effectiveOrder(base, sort));
  };
  const kind = rows.map(row => canvasDir(row.path)).find(dir => dir !== null);
  return kind ? build(CANVAS_DIRS[kind], rows) : sortedCanvases(rows, effectiveOrder(CANVAS_DIRS.canvases, sort));
}

// A missing closed flag is open.
export function sidebarGroups(rows: readonly CanvasRow[], closed?: ClosedGroups, open: readonly string[] = [], sort?: SortOrders): SidebarGroup[] {
  return GROUPS.map(group => {
    const inGroup = rows.filter(row => (canvasDir(row.path) === "ds" ? "ds" : "canvases") === group.id);
    return { ...group, open: closed?.[group.id] !== false, rows: inGroup, nodes: folderTree(inGroup, open, sort) };
  });
}

// `depth` 1 is a row directly in its group; `parent` is its folder's path, null in the group itself.
export type SidebarItem = { kind: "head"; group: SidebarGroup }
  | { kind: "folder"; group: SidebarGroup; folder: FolderNode; depth: number; parent: string | null }
  | { kind: "canvas"; group: SidebarGroup; row: CanvasRow; depth: number; parent: string | null };

// Keyboard movement and the status slot's `shown` both read this, so a row in a closed group or folder is off screen for both.
export function visibleItems(groups: readonly SidebarGroup[]): SidebarItem[] {
  const walk = (group: SidebarGroup, nodes: readonly SidebarNode[], depth: number, parent: string | null): SidebarItem[] => nodes.flatMap(node => isFolder(node)
    ? [{ kind: "folder", group, folder: node, depth, parent } as SidebarItem, ...(node.open ? walk(group, node.children, depth + 1, node.path) : [])]
    : [{ kind: "canvas", group, row: node, depth, parent } as SidebarItem]);
  return groups.flatMap(group => [{ kind: "head", group } as SidebarItem, ...(group.open ? walk(group, group.nodes, 1, null) : [])]);
}

// As the APG tree pattern. An open empty group has nothing to enter.
export function headArrow(group: SidebarGroup, key: "ArrowLeft" | "ArrowRight"): "toggle" | "firstRow" | "project" | null {
  if (key === "ArrowRight") return !group.open ? "toggle" : group.nodes.length ? "firstRow" : null;
  return group.open ? "toggle" : "project";
}

// As headArrow; a folder always has a row below it.
export function folderArrow(folder: FolderNode, key: "ArrowLeft" | "ArrowRight"): "toggle" | "firstChild" | "parent" {
  if (key === "ArrowRight") return folder.open ? "firstChild" : "toggle";
  return folder.open ? "toggle" : "parent";
}

// The folder's path, then every folder below it (Option-click, Option+→/←).
export function folderPaths(folder: FolderNode, deep: boolean): string[] {
  return [folder.path, ...(deep ? folder.children.filter(isFolder).flatMap(child => folderPaths(child, true)) : [])];
}

// Open folders are the stored ones; no list when none is open.
export function withFolders(open: readonly string[] | undefined, paths: readonly string[], value: boolean): string[] | undefined {
  const next = value ? [...open ?? [], ...paths.filter(path => !open?.includes(path))] : (open ?? []).filter(path => !paths.includes(path));
  return next.length ? next : undefined;
}

export interface ShownCanvas { root: string; path: string }

// The group and every folder above a newly shown canvas; nothing while the same canvas stays shown, so a group or folder the
// person closed stays closed.
export function foldersToOpen(previous: ShownCanvas | null, next: ShownCanvas | null): { group: GroupId; folders: string[] } | null {
  if (!next || (previous?.root === next.root && previous.path === next.path)) return null;
  const group = canvasDir(next.path) === "ds" ? "ds" : "canvases", base = CANVAS_DIRS[group];
  if (!next.path.startsWith(`${base}/`)) return { group, folders: [] };
  const segments = next.path.slice(base.length + 1).split("/").slice(0, -1);
  return { group, folders: segments.map((_, index) => `${base}/${segments.slice(0, index + 1).join("/")}`) };
}

// No field at all when every group is open.
export function openGroup(closed: ClosedGroups | undefined, id: GroupId): ClosedGroups | undefined {
  const { [id]: _, ...rest } = closed ?? {};
  return Object.keys(rest).length ? rest : undefined;
}

export function toggleGroup(closed: ClosedGroups | undefined, id: GroupId): ClosedGroups | undefined {
  return closed?.[id] === false ? openGroup(closed, id) : { ...closed, [id]: false };
}

export function countDescription(count: number): string {
  return `${count} ${count === 1 ? "canvas" : "canvases"}`;
}
