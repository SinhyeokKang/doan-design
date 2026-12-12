import type { ConversationSummary } from "../main/conversation/summary";
import type { PullRefusal } from "../main/onboarding/gitPull";
import type { FolderEntry, GitInfo } from "../main/view";

// What the project menu's Mark all as read would mark in one worktree: every unread canvas (or canvas with an unread
// document, which main marks with it) of the listing, folded or
// not, and every ended conversation with an unread ending that no seen mark is already on its way for. A worktree that
// could not be listed (the menu's repair target) is `unreadable`: its canvases are unknown, so nothing is marked there.
export type ReadTargets = { kind: "loading" } | { kind: "unreadable" } | { kind: "none" } | { kind: "ready"; canvases: string[]; conversations: string[] };

export function readTargets(entry: FolderEntry | undefined, conversations: readonly ConversationSummary[] | "loading" | "error", pending: ReadonlySet<string>): ReadTargets {
  if (!entry || entry.kind === "loading") return { kind: "loading" };
  // A problem worktree's conversation list is never read, so its loading must not hide the problem.
  if (entry.kind !== "list") return { kind: "unreadable" };
  if (conversations === "loading") return { kind: "loading" };
  const canvases = entry.canvases.filter(row => row.unseen !== undefined || row.docs?.some(doc => doc.unseen !== undefined)).map(row => row.path);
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

// The project menu's Pull: null where it is not drawn (no Git), else available or the first reason in this order. A
// problem other than Missing keeps Pull, since the fix may be a commit on the remote.
export type PullBlock = PullRefusal | "locked";
export function pullAvailability(input: {
  isGit: boolean; detached: boolean; rootState: "list" | "loading" | "missing" | "other";
  agentState: "working" | "waiting" | null; inFlight: "pulling" | "otherPulling" | null; locked: boolean;
}): { enabled: true } | { enabled: false; reason: PullBlock } | null {
  if (!input.isGit) return null;
  const reason: PullBlock | null = input.locked ? "locked" : input.rootState === "missing" ? "missing" : input.rootState === "loading" ? "loading"
    : input.inFlight ?? input.agentState ?? (input.detached ? "detached" : null);
  return reason ? { enabled: false, reason } : { enabled: true };
}

// The registered roots in the same Git worktree as `root`, by the top each listing's `rel` gives; a root without one
// stands alone.
export function worktreeMates(entries: readonly FolderEntry[], root: string): string[] {
  const top = (entry: FolderEntry | undefined) => {
    const rel = entry?.kind === "list" ? entry.git?.rel : undefined;
    if (!entry || rel === undefined) return null;
    let path = entry.path;
    if (rel !== "" && rel !== ".") for (let i = 0; i < rel.split("/").length; i++) path = path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));
    return path;
  };
  const mine = top(entries.find(entry => entry.path === root));
  return mine === null ? [root] : entries.filter(entry => top(entry) === mine).map(entry => entry.path);
}
