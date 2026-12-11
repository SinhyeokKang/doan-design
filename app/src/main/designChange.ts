import { posix } from "node:path";
import { canvasKind } from "../formats/canvasPath";

export interface DesignChange {
  // Something other than a listed canvas or a document changed, so every open canvas reloads.
  bumpServed: boolean;
  // Repo-relative canvas paths (as in CanvasRow.path) whose own row revision moves.
  revPaths: string[];
  // Repo-relative `.md` paths that changed; only the shell knows which a canvas binds (docChanges).
  docPaths: string[];
}

// The decision is made from names alone, before `doan ls` runs, so a file that
// later turns out not to be listed only costs a row revision nobody reads.
const canvasName = (name: string) => canvasKind(name) !== null;
// As `doan check` reads a document: `.md` as written, so `.MD` is no document and still reloads.
const docName = (name: string) => name.endsWith(".md");

// Agents' atomic writes leave temp names beside the file (`<name>.tmp.<pid>.<hex>`, `.<name>.tmp-<pid>`, `<name>.tmp`).
// One counts as part of the canvas or document save only when that file is in the same set; alone it bumps (one more reload).
function tempSibling(name: string, saved: readonly string[]): boolean {
  const dir = posix.dirname(name);
  const base = posix.basename(name).toLowerCase().replace(/^\./, "");
  return saved.some((file) => posix.dirname(file) === dir && base.startsWith(`${posix.basename(file).toLowerCase()}.tmp`));
}

// `names` are repo-relative (`.doan/canvases/a.html`, `.doan/ds/a.html`, a served `docs/a.md`) as the watcher reports
// them; `null` is an event without a name, which could be anything. A `.md` never reloads a canvas: a bound document
// redraws only itself, and any other `.md` reloads nothing.
export function classifyDesignChange(names: readonly string[] | null): DesignChange {
  if (names === null) return { bumpServed: true, revPaths: [], docPaths: [] };
  const unique = [...new Set(names)];
  const canvases = unique.filter(canvasName);
  const docs = unique.filter(name => !canvasName(name) && docName(name));
  const saved = [...canvases, ...docs];
  const bumpServed = unique.some((name) => !canvasName(name) && !docName(name) && !tempSibling(name, saved));
  return { bumpServed, revPaths: canvases, docPaths: docs };
}

// Of the changed `.md` paths, the documents some listed canvas binds get a new revision (the page fetches them again).
// `doan ls` runs again only when such a document came or went, which is all its listing can tell: titles never come from
// the content. `exists` answers for a listed path.
export function docChanges(docPaths: readonly string[], listed: readonly { path: string; problem?: string }[], exists: (path: string) => boolean): { revs: string[]; reread: boolean } {
  const bound = new Map<string, boolean>();
  for (const doc of listed) bound.set(doc.path, (bound.get(doc.path) ?? false) || doc.problem === "missing");
  const revs: string[] = [];
  let reread = false;
  for (const path of new Set(docPaths)) {
    const missing = bound.get(path);
    if (missing === undefined) continue;
    revs.push(path);
    if (exists(path) === missing) reread = true;
  }
  return { revs, reread };
}
