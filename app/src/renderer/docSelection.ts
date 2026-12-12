// Which document the documents panel shows for a canvas. Pure: the caller keeps the remembered path per root and canvas
// path for this run (POSTMORTEM 2026-11-01) and the canvas's previous document list.

export interface DocSelection {
  // null: no document is left and the panel closes; the saved open flag stays.
  path: string | null;
  // The remembered document that left the canvas's documents, for the toast.
  dropped?: string;
}

// The remembered document while it is still bound, matched by path so a new order keeps it; else the first document.
// When the remembered one leaves, the next one that stays after it in `previous`, else the last one left.
export function docSelection(docs: readonly { path: string }[], remembered: string | undefined, previous: readonly { path: string }[] = docs): DocSelection {
  const paths = new Set(docs.map(doc => doc.path));
  const first = { path: docs[0]?.path ?? null };
  if (remembered === undefined) return first;
  if (paths.has(remembered)) return { path: remembered };
  const at = previous.findIndex(doc => doc.path === remembered);
  if (at < 0) return first;
  const next = previous.slice(at + 1).find(doc => paths.has(doc.path))?.path ?? docs.at(-1)?.path ?? null;
  return { path: next, dropped: remembered };
}
