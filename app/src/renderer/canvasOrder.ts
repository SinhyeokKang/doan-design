import type { CanvasRow } from "../main/view";
import { canvasLabel } from "./canvasTree";
import type { FolderNode } from "./sidebarGroups";

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const label = (item: CanvasRow | FolderNode) => "kind" in item ? item.name : canvasLabel(item);

// The one place the sidebar's order is decided, folders and canvases alike. Newest modified first; a row without
// `mtimeMs` sorts after every row with one. Ties keep the natural label order, then the path, so the list is stable
// between refreshes.
export const sortedCanvases = <T extends CanvasRow | FolderNode>(rows: readonly T[]): T[] => [...rows].sort((a, b) => {
  const missing = Number(a.mtimeMs === undefined) - Number(b.mtimeMs === undefined);
  if (missing) return missing;
  return (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) || natural.compare(label(a), label(b)) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
});
