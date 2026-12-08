import { expect, test, vi } from "vitest";
import type { ConversationEvent } from "../main/conversation/types";

// The composer, the answer popover and Send now each read the strip on every render of a long history; one fold per
// history is enough, since the store replaces the events array whenever it changes.
const folds = vi.hoisted(() => ({ count: 0 }));
vi.mock("../main/conversation/state", async original => {
  const actual = await original<typeof import("../main/conversation/state")>();
  return { ...actual, foldConversation: (...args: Parameters<typeof actual.foldConversation>) => { folds.count++; return actual.foldConversation(...args); } };
});
const { stripState } = await import("./conversationStrip");
const { composerTurn, waitingAsk } = await import("./dockedRules");
const { steerPhaseOf } = await import("./conversationStore");

const event = (seq: number, payload: Record<string, unknown>): ConversationEvent => ({ v: 1, conversationId: "c1", seq, turnId: "t1", at: "2026-12-08T00:00:00Z", ...payload } as ConversationEvent);

test("one events array is folded once, however many readers ask for its strip", () => {
  const events = [event(1, { type: "user.message", text: "Draw it.", anchors: [] }), event(2, { type: "turn.started" }), event(3, { type: "activity", summary: "Reading" })];
  folds.count = 0;
  const first = stripState(events);
  composerTurn(events, undefined, true); waitingAsk(events); steerPhaseOf(events, undefined, true); stripState(events);
  expect(folds.count).toBe(1);
  expect(stripState(events)).toBe(first);
});

test("a new array is folded again and reads its own events", () => {
  const before = [event(1, { type: "user.message", text: "Draw it.", anchors: [] }), event(2, { type: "turn.started" })];
  const after = [...before, event(3, { type: "turn.done" })];
  folds.count = 0;
  expect(stripState(before)).toEqual({ kind: "starting" });
  expect(stripState(after)).toEqual({ kind: "done" });
  expect(folds.count).toBe(2);
});
