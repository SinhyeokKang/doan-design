import { posix } from "node:path";
import { canvasKind } from "../formats/canvasPath";

export interface DesignChange {
  // Something other than a listed canvas or a document changed, so every open canvas reloads.
  bumpServed: boolean;
  // Repo-relative canvas paths (as in CanvasRow.path) whose own row revision moves.
  revPaths: string[];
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
// redraws only itself (docChanges), and any other `.md` reloads nothing.
export function classifyDesignChange(names: readonly string[] | null): DesignChange {
  if (names === null) return { bumpServed: true, revPaths: [] };
  const unique = [...new Set(names)];
  const canvases = unique.filter(canvasName);
  const docs = unique.filter(name => !canvasName(name) && docName(name));
  const saved = [...canvases, ...docs];
  const bumpServed = unique.some((name) => !canvasName(name) && !docName(name) && !tempSibling(name, saved));
  return { bumpServed, revPaths: canvases };
}

// Of the changed names, the documents some listed canvas binds get a new revision (the page fetches them again): a name
// that is the document, or a folder above it (a wiped and recreated directory whose files' own events can be lost).
// `doan ls` runs again when such a document came or went, when a folder above it changed, or when it has a problem other
// than missing (it may be readable now); a content change alone needs no listing, since titles never come from the
// content. `names` null: a change whose names are unknown (a served folder replaced), read as every folder changing.
// `exists` answers for a listed path.
export function docChanges(names: readonly string[] | null, listed: readonly { path: string; problem?: string }[], exists: (path: string) => boolean): { revs: string[]; reread: boolean } {
  const problems = new Map<string, string | undefined>();
  for (const doc of listed) if (!problems.has(doc.path) || doc.problem !== undefined) problems.set(doc.path, doc.problem);
  if (names === null) return { revs: [...problems.keys()], reread: problems.size > 0 };
  const changed = new Set(names);
  const folders = [...changed].map(name => `${name}/`);
  const revs: string[] = [];
  let reread = false;
  for (const [path, problem] of problems) {
    const itself = changed.has(path);
    if (!itself && !folders.some(folder => path.startsWith(folder))) continue;
    revs.push(path);
    if (!itself || (problem !== undefined && problem !== "missing") || exists(path) === (problem === "missing")) reread = true;
  }
  return { revs, reread };
}
