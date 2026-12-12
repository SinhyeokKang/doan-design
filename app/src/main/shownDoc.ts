import { validateActiveDoc } from "../formats/validate";
import type { ActiveDoc } from "../formats/types";
import type { Viewing } from "./conversation/prompt";
import type { FolderEntry } from "./view";

// What the main window's canvas page reports (preload `documentShown`): the canvas it shows and the document its open
// panel shows, null when the panel is folded or has nothing; or null for no canvas page. Main keeps only paths and reads
// the title from its own listing, so the renderer's report names a listed document or nothing.
export type ShownDocReport = { root: string; canvas: string; doc: string | null } | null;

const LIMIT = 8_192;

// undefined: malformed, which main reads as nothing shown.
export function shownDocReport(value: unknown): ShownDocReport | undefined {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== "canvas,doc,root") return undefined;
  const { root, canvas, doc } = value as Record<string, unknown>;
  if (typeof root !== "string" || typeof canvas !== "string" || (doc !== null && typeof doc !== "string")) return undefined;
  if (root.length > LIMIT || canvas.length > LIMIT || (doc !== null && doc.length > LIMIT)) return undefined;
  return { root, canvas, doc };
}

// The shown document as listed now, or null: one the listing no longer binds to that canvas is not shown.
export function listedShownDoc(report: ShownDocReport, entries: readonly FolderEntry[]): { root: string; path: string; title: string } | null {
  if (report === null || report.doc === null) return null;
  const entry = entries.find(item => item.path === report.root);
  if (entry?.kind !== "list") return null;
  const doc = entry.canvases.find(row => row.path === report.canvas)?.docs?.find(item => item.path === report.doc);
  return doc ? { root: report.root, path: doc.path, title: doc.title } : null;
}

// app-socket v15 `doc` for `root`: absent (undefined) while another root's canvas is shown, null when nothing is shown
// or the listed path does not fit v15's docPath (an absolute path, a URL, a colon).
export function activeDoc(report: ShownDocReport, entries: readonly FolderEntry[], root: string): ActiveDoc | null | undefined {
  if (report !== null && report.root !== root) return undefined;
  const shown = listedShownDoc(report, entries);
  if (shown === null) return null;
  const doc = { path: shown.path, title: shown.title };
  return validateActiveDoc(doc) ? doc : null;
}

// The turn prompt's `viewing` for a send in `root` from the main window, taken at Send (conversation/ipc.ts).
export function sendViewing(report: ShownDocReport, entries: readonly FolderEntry[], root: string): Viewing | undefined {
  const shown = listedShownDoc(report, entries);
  return shown !== null && shown.root === root ? { path: shown.path, title: shown.title } : undefined;
}
