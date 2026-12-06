import { CANVAS_DIRS } from "../formats/canvasPath";

// A group directory or a folder below it, with no segment starting with a dot and no empty segment, and not a canvas file.
const FOLDER = /^\.doan\/(canvases|ds)(\/[^/.][^/]*)*$/;
const GROUPS: readonly string[] = Object.values(CANVAS_DIRS);

// Judged as typed, never cleaned, so `..` or `//` cannot name another folder; one leading `./` and one trailing slash go.
// Repo-relative only: the tool's paths come from doan_get_context's sidebar section.
export function sidebarSortPath(path: string): string | null {
  const relative = (path.startsWith("./") ? path.slice(2) : path).replace(/\/$/, "");
  return FOLDER.test(relative) && !relative.endsWith(".html") && !relative.includes("\\") ? relative : null;
}

// A group shows whenever its root's list was read, empty or not; a folder only while a listed row sits below it.
export function sortShown(entry: { kind: string; canvases?: readonly { path: string }[] }, path: string): boolean {
  if (entry.kind !== "list") return false;
  return GROUPS.includes(path) || (entry.canvases ?? []).some(row => row.path.startsWith(`${path}/`));
}
