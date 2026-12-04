import { copiedPath } from "../renderer/sidebarRowActions";
import type { FolderEntry } from "./view";

export type CopyPathResult = { kind: "success" } | { kind: "error"; message: string } | { kind: "stale" };

// The canvas row menu's Copy path: `{root, path}` names a canvas the shell lists now in a registered root, else the
// clipboard is left alone (`stale`). Success only once the write settled (POSTMORTEM 2026-10-23).
export async function copyCanvasPath(entries: readonly FolderEntry[], value: unknown, write: (text: string) => Promise<void> | void): Promise<CopyPathResult> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { kind: "stale" };
  const { root, path } = value as Record<string, unknown>;
  if (typeof root !== "string" || typeof path !== "string" || Object.keys(value).length !== 2) return { kind: "stale" };
  const entry = entries.find(item => item.path === root);
  if (entry?.kind !== "list" || !entry.canvases.some(row => row.path === path)) return { kind: "stale" };
  try {
    await write(copiedPath(entry.git, path));
    return { kind: "success" };
  } catch (error) {
    return { kind: "error", message: error instanceof Error ? error.message : String(error) };
  }
}
