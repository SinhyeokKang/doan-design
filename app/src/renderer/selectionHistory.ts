import type { ClearMessage, SelectMessage } from "./canvasMessage";
import { anchorRequests, type AnchorRequest } from "./selection";

// Capped per canvas in memory (Figma's reported 100-step undo depth).
export const SELECTION_HISTORY_LIMIT = 100;

export interface SelectionHistory {
  entries: AnchorRequest[][];
  index: number;
}

function cloneAnchors(anchors: readonly AnchorRequest[]): AnchorRequest[] {
  return anchors.map(anchor => ({ ...anchor }));
}

export function emptySelectionHistory(initial: readonly AnchorRequest[] = []): SelectionHistory {
  return { entries: [cloneAnchors(initial)], index: 0 };
}

export function sameAnchors(a: readonly AnchorRequest[], b: readonly AnchorRequest[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (left.frame !== right.frame || left.doanId !== right.doanId || left.selector !== right.selector) return false;
  }
  return true;
}

export function recordPerson(history: SelectionHistory, anchors: readonly AnchorRequest[]): SelectionHistory {
  const current = history.entries[history.index];
  if (current !== undefined && sameAnchors(current, anchors)) return history;
  const kept = history.entries.slice(0, history.index + 1);
  kept.push(cloneAnchors(anchors));
  const entries = kept.length > SELECTION_HISTORY_LIMIT ? kept.slice(kept.length - SELECTION_HISTORY_LIMIT) : kept;
  return { entries, index: entries.length - 1 };
}

// When an unrecorded change (agent, Hand, pick, reload) moved selection away from entries[index],
// the first Undo returns to entries[index] itself without stepping index back.
export function undoStep(history: SelectionHistory, current: readonly AnchorRequest[]): { anchors: AnchorRequest[]; index: number } | null {
  const at = history.entries[history.index];
  if (at === undefined) return null;
  if (!sameAnchors(current, at)) return { anchors: cloneAnchors(at), index: history.index };
  if (history.index <= 0) return null;
  const nextIndex = history.index - 1;
  return { anchors: cloneAnchors(history.entries[nextIndex]!), index: nextIndex };
}

export function redoStep(history: SelectionHistory): { anchors: AnchorRequest[]; index: number } | null {
  const nextIndex = history.index + 1;
  if (nextIndex >= history.entries.length) return null;
  return { anchors: cloneAnchors(history.entries[nextIndex]!), index: nextIndex };
}

export function historyReply(
  message: SelectMessage | ClearMessage,
  pending: { seq: number },
  current: readonly AnchorRequest[],
): "apply" | "skip" | "ignore" {
  if (message.seq !== pending.seq) return "ignore";
  if (message.type !== "select" || message.answer !== "select-anchor" || message.refused !== undefined) return "ignore";
  if (message.targets.length === 0) return "skip";
  if (sameAnchors(anchorRequests(message.targets), current)) return "skip";
  return "apply";
}
