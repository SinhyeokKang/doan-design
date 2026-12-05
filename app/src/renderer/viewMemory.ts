import type { FolderEntry } from "../main/view";
import type { CanvasState } from "./CanvasController";
import type { Rect, Size, View } from "./viewport";

// `viewportLeft`: the canvas area's left edge on the page when the view was left, null before it was measured.
export interface RememberedView {
  view: View;
  viewportLeft: number | null;
}

// Per worktree root: each canvas's last view, and the canvas last shown there (what reentering the root opens).
export interface ViewMemory {
  views: Map<string, Map<string, RememberedView>>;
  lastPath: Map<string, string>;
}

export function emptyViewMemory(): ViewMemory {
  return { views: new Map(), lastPath: new Map() };
}

// A hand-over view (header worktree switch) wins; a frame or element target opens at the fit its jump follows.
export function initialView(input: { keepView?: View | undefined; target: boolean; remembered?: RememberedView | undefined; fit: View; viewportLeft: number | null }): { view: View; firstFit: boolean; checkEmpty: boolean } {
  if (input.keepView) return { view: input.keepView, firstFit: false, checkEmpty: false };
  if (input.target || !input.remembered) return { view: input.fit, firstFit: true, checkEmpty: false };
  const { view, viewportLeft } = input.remembered;
  // The view is relative to the area, so the edge's move since the leave is taken off, as viewportResized does.
  const shift = viewportLeft === null || input.viewportLeft === null ? 0 : input.viewportLeft - viewportLeft;
  return { view: { ...view, x: view.x - shift }, firstFit: false, checkEmpty: true };
}

// A first Fit still waiting for settleFit is provisional: the person never saw it.
export function shouldRecord(input: { hasFrame: boolean; status: CanvasState["status"]; firstFitPending: boolean }): boolean {
  return input.hasFrame && input.status !== "noWidth" && input.status !== "failed" && input.status !== "loading" && !input.firstFitPending;
}

export function showsAnyFrame(view: View, frames: readonly Rect[], viewport: Size): boolean {
  return frames.some(frame => {
    const left = frame.x * view.scale + view.x, top = frame.y * view.scale + view.y;
    return left < viewport.width && left + frame.width * view.scale > 0 && top < viewport.height && top + frame.height * view.scale > 0;
  });
}

// A root still loading or in a problem state, or a list that could not read a folder, may yet show its canvases.
export function prunedViewMemory(memory: ViewMemory, entries: readonly FolderEntry[]): ViewMemory {
  const next = emptyViewMemory();
  const listedPaths = (root: string): Set<string> | null | undefined => {
    const entry = entries.find(entry => entry.path === root);
    if (!entry) return undefined;
    return entry.kind === "list" && !entry.unreadableFolder ? new Set(entry.canvases.map(row => row.path)) : null;
  };
  for (const [root, views] of memory.views) {
    const paths = listedPaths(root);
    if (paths !== undefined) next.views.set(root, new Map([...views].filter(([path]) => paths === null || paths.has(path))));
  }
  for (const [root, path] of memory.lastPath) {
    const paths = listedPaths(root);
    if (paths !== undefined && (paths === null || paths.has(path))) next.lastPath.set(root, path);
  }
  return next;
}

// The new path's own memory belongs to a canvas no longer there, so it is replaced even when `from` had none.
export function movedViewMemory(memory: ViewMemory, root: string, from: string, to: string): ViewMemory {
  const next = { views: new Map(memory.views), lastPath: new Map(memory.lastPath) };
  const views = memory.views.get(root);
  if (views) {
    const moved = new Map(views);
    const item = moved.get(from);
    moved.delete(from);
    moved.delete(to);
    if (item) moved.set(to, item);
    next.views.set(root, moved);
  }
  if (next.lastPath.get(root) === from) next.lastPath.set(root, to);
  return next;
}

export function forgetPath(memory: ViewMemory, root: string, path: string): ViewMemory {
  const views = memory.views.get(root);
  if (!views?.has(path)) return memory;
  const next = { views: new Map(memory.views), lastPath: memory.lastPath };
  const kept = new Map(views);
  kept.delete(path);
  next.views.set(root, kept);
  return next;
}
