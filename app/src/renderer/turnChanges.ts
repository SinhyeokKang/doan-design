import type { StoredProvider } from "../main/agentAuth/types";
import type { EditLines } from "../main/conversation/types";
import { canvasKind } from "../formats/canvasPath";

// An ended turn's edit by its shown path (activityPath). untracked: no call id, as in history from before counts.
// running: no result and nothing of its turn after it, in a turn that did not end done (a Stop or a crash).
export interface TurnEdit { path: string; lines?: EditLines; untracked?: true; running?: true }
export interface TurnFile { path: string; canvas: boolean; lines?: EditLines }
// lines: the known counts' sum, absent when none is known.
export interface TurnChanges { files: TurnFile[]; lines?: EditLines }

// Claude Code and Codex write a result for every applied edit, so there an edit with none was denied or failed. The
// others can apply an edit without one (Copilot past its count limits, Grok Build, Antigravity), so theirs all count.
export const reportsEveryEdit = (provider: StoredProvider): boolean => provider === "claude" || provider === "codex";

const add = (a: EditLines | undefined, b: EditLines): EditLines => ({ added: (a?.added ?? 0) + b.added, removed: (a?.removed ?? 0) + b.removed });

export function turnChanges(edits: readonly TurnEdit[], everyEdit: boolean): TurnChanges | null {
  const files = new Map<string, TurnFile>();
  let total: EditLines | undefined;
  for (const edit of edits) {
    if (everyEdit && !edit.lines && !edit.untracked && !edit.running) continue;
    const file = files.get(edit.path) ?? { path: edit.path, canvas: canvasKind(edit.path) !== null };
    files.set(edit.path, file);
    if (edit.lines) { file.lines = add(file.lines, edit.lines); total = add(total, edit.lines); }
  }
  if (files.size === 0) return null;
  return { files: [...files.values()], ...(total ? { lines: total } : {}) };
}
