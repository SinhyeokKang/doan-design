import type { CanvasRow } from "../main/view";
import { CANVAS_DIRS, canvasDir } from "../formats/canvasPath";
import type { SortOrder, SortOrders } from "../restore/uiState";
import { canvasLabel } from "./canvasTree";
import type { FolderNode } from "./sidebarGroups";

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const label = (item: CanvasRow | FolderNode) => "kind" in item ? item.name : canvasLabel(item);
// Code-unit order, so a folder sorts before the canvas of its name (`inputs` < `inputs.html`).
const byPath = (a: { path: string }, b: { path: string }) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

// The one place the sidebar's order is decided, folders and canvases alike. Last edited: newest modified first, a row
// without `mtimeMs` after every row with one, ties by name. Name: the natural label (folder name or canvas stem, not the
// file name, so `foo` < `foo-bar`), then the path; it never reads times. Name descending reverses only the label, so a
// folder still comes before the canvas of its name.
export const sortedCanvases = <T extends CanvasRow | FolderNode>(rows: readonly T[], order: SortOrder = "edited"): T[] => [...rows].sort((a, b) => {
  if (order === "name") return natural.compare(label(a), label(b)) || byPath(a, b);
  if (order === "name-desc") return natural.compare(label(b), label(a)) || byPath(a, b);
  const missing = Number(a.mtimeMs === undefined) - Number(b.mtimeMs === undefined);
  if (missing) return missing;
  return (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) || natural.compare(label(a), label(b)) || byPath(a, b);
});

const isGroupDir = (path: string) => Object.values(CANVAS_DIRS).includes(path);
const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

// A folder's own saved order, else its nearest saved ancestor's up to its group directory, else last edited.
export function effectiveOrder(path: string, saved: Readonly<SortOrders> | undefined): SortOrder {
  for (let at = path; canvasDir(at) !== null; at = parentOf(at)) {
    if (saved && Object.hasOwn(saved, at)) return saved[at]!;
    if (isGroupDir(at)) break;
  }
  return "edited";
}

// Stores only a choice that differs from what the folder would inherit, so the saved orders stay small; the orders saved
// below it are left alone. No field when nothing is saved.
export function chooseOrder(saved: Readonly<SortOrders> | undefined, path: string, order: SortOrder): SortOrders | undefined {
  const inherited = isGroupDir(path) ? "edited" : effectiveOrder(parentOf(path), saved);
  const { [path]: _, ...rest } = saved ?? {};
  const next = order === inherited ? rest : { ...rest, [path]: order };
  return Object.keys(next).length ? next : undefined;
}
