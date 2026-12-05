import type { ConversationSummary } from "../main/conversation/summary";
import type { FolderEntry, GitInfo } from "../main/view";

// What the project menu's Mark all as read would mark in one worktree: every unread canvas of the listing, folded or
// not, and every ended conversation with an unread ending that no seen mark is already on its way for. A worktree that
// could not be listed (the menu's repair target) is `unreadable`: its canvases are unknown, so nothing is marked there.
export type ReadTargets = { kind: "loading" } | { kind: "unreadable" } | { kind: "none" } | { kind: "ready"; canvases: string[]; conversations: string[] };

export function readTargets(entry: FolderEntry | undefined, conversations: readonly ConversationSummary[] | "loading" | "error", pending: ReadonlySet<string>): ReadTargets {
  if (!entry || entry.kind === "loading") return { kind: "loading" };
  // A problem worktree's conversation list is never read, so its loading must not hide the problem.
  if (entry.kind !== "list") return { kind: "unreadable" };
  if (conversations === "loading") return { kind: "loading" };
  const canvases = entry.canvases.filter(row => row.unseen !== undefined).map(row => row.path);
  const ended = conversations === "error" ? [] : conversations.filter(c => c.phase === "ended" && c.unseen && !pending.has(c.conversationId)).map(c => c.conversationId);
  return canvases.length || ended.length ? { kind: "ready", canvases, conversations: ended } : { kind: "none" };
}

// How Mark all as read shows: null when it is not drawn (nothing unread, no save in flight), else why it cannot run now
// (reason) or null (reason) when it can.
export function markReadState(targets: ReadTargets, saving: boolean): { reason: string | null } | null {
  if (saving) return { reason: "Saving read state…" };
  if (targets.kind === "loading") return { reason: "Reading this worktree…" };
  if (targets.kind === "unreadable") return { reason: "Can’t read this worktree." };
  return targets.kind === "none" ? null : { reason: null };
}

// The canvas's path from the top of its Git worktree, so another checkout of the same repository finds it; outside Git
// (or from a doan without `rel`) from the registered folder. File names are kept as they are, never escaped.
export function copiedPath(git: Pick<GitInfo, "rel"> | undefined, path: string): string {
  const rel = git?.rel;
  return rel === undefined || rel === "" || rel === "." ? path : `${rel}/${path}`;
}
