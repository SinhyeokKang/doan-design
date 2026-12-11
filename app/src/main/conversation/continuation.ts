import type { ConnectionJudgment, ConversationOwner, Provider } from "../agentAuth/types";
import type { BoundaryKind } from "./commandRecords";
import type { ModelOption } from "./models";
import { messageCommand } from "./providerCommands";
import type { ConversationMetadata } from "./store";
import type { ConversationEvent } from "./types";

// A conversation another sign-in started goes on in a new session of the current one, whose first prompt carries an
// excerpt of the earlier messages (PRODUCT 'Resume and permissions'). Nothing here is stored but continuedTurns.
export const EXCERPT_LIMITS = { total: 16_000, item: 3_000 };
export const CONTINUED_TURNS_LIMIT = 64;

function cut(text: string, room: number): string {
  if (text.length <= room) return text;
  // Never split a surrogate pair.
  const end = /[\uD800-\uDBFF]/.test(text[room - 2] ?? "") ? room - 2 : room - 1;
  return `${text.slice(0, Math.max(0, end))}…`;
}

// The record after the last clear: the person's messages ({{n}} read as a canvas reference), messages from other
// conversations, each turn's last answer, and the edited paths. Tool output, activity, permissions, questions and
// attachments stay out. Newest items are kept first within the limits; the result reads oldest first.
export function continuationExcerpt(events: readonly ConversationEvent[], boundaries: readonly { turnId: string; kind: BoundaryKind }[], limits = EXCERPT_LIMITS): string {
  const cleared = new Set(boundaries.filter(b => b.kind === "cleared").map(b => b.turnId));
  let from = 0;
  for (let n = events.length - 1; n >= 0; n--) if (cleared.has(events[n]!.turnId)) { from = n + 1; break; }
  const items: string[] = [], answers = new Map<string, number>(), edited = new Set<string>();
  for (const event of events.slice(from)) {
    if (event.type === "user.message") items.push(event.origin ? `From another conversation: ${event.text}` : `User: ${event.text.replace(/\{\{[1-9][0-9]*\}\}/g, "[canvas reference]")}`);
    else if (event.type === "message.done") {
      const at = answers.get(event.turnId), item = `Agent: ${event.text}`;
      if (at === undefined) { answers.set(event.turnId, items.length); items.push(item); } else items[at] = item;
    } else if (event.type === "activity" && event.kind === "edit" && event.path) edited.add(event.path);
  }
  if (edited.size) items.push(`Files the agent edited: ${[...edited].join(", ")}`);
  const kept: string[] = [];
  let used = 0;
  for (const item of items.reverse()) {
    const gap = kept.length ? 2 : 0, room = limits.total - used - gap;
    if (room < 2) break;
    const text = cut(cut(item, limits.item), room);
    kept.push(text); used += gap + text.length;
  }
  return kept.reverse().join("\n\n");
}

// The judgement of a stored conversation on the current sign-in: another account, organization or profile (a staged
// replacement's included) or an unprovable sign-in continues it.
export function continuationDecision(judgment: Exclude<ConnectionJudgment, { decision: "resume" }>): string {
  if (judgment.decision === "reauth") return "not_logged_in";
  if (["account_mismatch", "workspace_mismatch", "account_unverifiable", "profile_mismatch"].includes(judgment.cause)) return "continue";
  return ["busy", "session_in_use"].includes(judgment.cause) ? judgment.cause : ["sign_out_failed", "unverified"].includes(judgment.cause) ? "not_logged_in" : "session_unavailable";
}

// Whether the next prompt carries the excerpt again: from the last continued turn on, no turn that carried it (a
// message, not a command) has ended done with an answer. A continued turn missing from the history counts as not.
export function needsExcerpt(provider: Provider, events: readonly ConversationEvent[], continuedTurns: readonly string[] | undefined): boolean {
  const last = continuedTurns?.at(-1);
  if (last === undefined) return false;
  const from = events.findIndex(e => e.turnId === last);
  if (from === -1) return true;
  const carried = new Set<string>(), answered = new Set<string>(), opened = new Set<string>();
  for (const event of events.slice(from)) {
    if (event.type === "user.message" && !opened.has(event.turnId)) { opened.add(event.turnId); if (messageCommand(provider, event) === null) carried.add(event.turnId); }
    if (event.type === "message.done" && carried.has(event.turnId)) answered.add(event.turnId);
    if (event.type === "turn.done" && answered.has(event.turnId)) return false;
  }
  return true;
}

// The accepted continuation: session and owner move together, and the turn joins continuedTurns (the oldest drop past
// the limit, losing only their boundary line).
export function withContinuation(metadata: ConversationMetadata, next: { sessionId: string; configDir: string; cwd: string; owner: Extract<ConversationOwner, { kind: "doan" }>; turnId: string }): ConversationMetadata {
  const continuedTurns = [...metadata.continuedTurns ?? [], next.turnId].slice(-CONTINUED_TURNS_LIMIT);
  return { ...metadata, owner: next.owner, session: { ...metadata.session, sessionId: next.sessionId, configDir: next.configDir, cwd: next.cwd }, continuedTurns };
}

// The continuation boundaries a read draws, for the continued turns found in the history; continuedEmpty when nothing
// before the turn would go into an excerpt. One pass: a read runs for every open thread.
export function continuedBoundaries(events: readonly ConversationEvent[], continuedTurns: readonly string[] | undefined, boundaries: readonly { turnId: string; kind: BoundaryKind }[]): { turnId: string; kind: BoundaryKind }[] {
  const wanted = new Set(continuedTurns ?? []);
  if (!wanted.size) return [];
  const cleared = new Set(boundaries.filter(b => b.kind === "cleared").map(b => b.turnId)), found: { turnId: string; kind: BoundaryKind }[] = [];
  let content = false, clearing: string | null = null;
  for (const event of events) {
    // A clear turn's own events come before the reset of what an excerpt would hold.
    if (clearing !== null && event.turnId !== clearing) { content = false; clearing = null; }
    if (wanted.has(event.turnId)) { wanted.delete(event.turnId); found.push({ turnId: event.turnId, kind: content ? "continued" : "continuedEmpty" }); }
    if (cleared.has(event.turnId)) clearing = event.turnId;
    else if (event.type === "user.message" || event.type === "message.done" || (event.type === "activity" && event.kind === "edit" && event.path)) content = true;
  }
  return found;
}

// The model a continued turn sends: the stored one when the current account lists it (or no list was read), else the
// account default. Claude's stored `default` alias is always the default.
export function continuedChoice(stored: { model?: string; effort?: string }, listed: readonly ModelOption[] | undefined): { model?: string; effort?: string } {
  if (!stored.model || !listed || stored.model === "default" || listed.some(m => m.id === stored.model)) return { ...stored.model ? { model: stored.model } : {}, ...stored.effort ? { effort: stored.effort } : {} };
  return {};
}
