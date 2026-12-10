import type { ConversationEvent } from "./types";

export const CONTINUATION_CONTEXT_LIMIT = 12_000;
const EXCERPT_LIMIT = 3_000;

export interface ConversationContinuation {
  token: string;
  context: string;
}

// Returns the current session's boundary and the latest explicitly reviewed share inside that boundary.
export function continuationHistory(events: readonly ConversationEvent[]) {
  let review: Extract<ConversationEvent, { type: "turn.started" }> | undefined;
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]!;
    if (event.type !== "turn.started") continue;
    if (event.reviewedContext !== undefined) review ??= event;
    if (!event.continuation) continue;
    const previous = events[index - 1];
    const from = previous?.type === "user.message" && previous.turnId === event.turnId ? index - 1 : index;
    return { from, reviewSeq: review?.seq, context: review?.reviewedContext };
  }
  return undefined;
}

// Projects the visible history for the current provider session without changing stored events or their sequence numbers.
export function continuedEvents(events: ConversationEvent[], share: NonNullable<ReturnType<typeof continuationHistory>>): ConversationEvent[] {
  const earlierTurns = new Set(events.slice(0, share.from).map(event => event.turnId));
  return events.slice(share.from).filter(event => !earlierTurns.has(event.turnId)).map(event => {
    if (event.type !== "turn.started" || event.seq === share.reviewSeq || event.reviewedContext === undefined) return event;
    const { reviewedContext: _oldShare, ...visible } = event;
    return visible;
  });
}

// Drafts a bounded excerpt of the visible dialogue for review before it is shared.
export function continuationContext(events: readonly ConversationEvent[]): string {
  const excerpts: string[] = [];
  let remaining = CONTINUATION_CONTEXT_LIMIT;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.type !== "message.done" && (event.type !== "user.message" || event.origin)) continue;
    const text = (event.type === "user.message" ? event.text.replace(/\{\{[1-9][0-9]*\}\}/g, "[canvas reference]") : event.text).trim();
    if (!text) continue;
    const label = event.type === "user.message" ? "You" : "Agent";
    const limit = Math.min(EXCERPT_LIMIT, remaining - label.length - 4);
    if (limit < 1) break;
    const excerpt = `${label}: ${text.length > limit ? text.slice(0, limit - 1) + "…" : text}`;
    excerpts.push(excerpt);
    remaining -= excerpt.length + 2;
  }
  return excerpts.reverse().join("\n\n");
}
