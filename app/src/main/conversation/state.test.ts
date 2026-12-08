import { describe, expect, it } from "vitest";
import { foldConversation, mergeEvents, turnState } from "./state";
import { reserveSession, promoteReservation, releaseReservation } from "./ownership";
import type { ConversationEvent, EventPayload, Reservation, SessionKey } from "./types";
const event = (seq: number, payload: EventPayload, turnId = "turn-1", conversationId = "a"): ConversationEvent => ({ v: 1, seq, conversationId, turnId, at: "2026-10-27T00:00:00.000Z", ...payload });
const permission: EventPayload = { type: "permission.request", requestId: "r", tool: "Write", summary: "Write file", options: [{ id: "allow", label: "Allow", kind: "allow" }, { id: "deny", label: "Deny", kind: "deny" }] };
const question: EventPayload = { type: "question.request", requestId: "q", questions: [{ id: "0", header: "Color", question: "Which color?", options: [{ label: "Red" }, { label: "Blue" }], multiSelect: false, other: true }] };
describe("conversation recovery and event merge", () => {
  it("folds unfinished turns as crashed and pending permissions as expired on restart", () => {
    const events = [event(1, { type: "turn.started" }), event(2, permission), event(3, { type: "message.delta", messageId: "m", text: "partial" })];
    const state = foldConversation(events, "a", true);
    expect(state.turn).toBe("interrupted");
    expect(state.interruption).toBe("crashed");
    expect(state.permissions.r).toBe("expired");
    expect(state.messages).toEqual([{ id: "m", text: "partial", done: false }]);
    expect(foldConversation(events, "a", false).turn).toBe("waitingPermission");
  });
  it("uses done text as replacement, expires outstanding requests and ignores duplicate terminal events", () => {
    const state = foldConversation([event(1, { type: "turn.started" }), event(2, { type: "message.delta", messageId: "m", text: "Hello" }), event(3, { type: "message.done", messageId: "m", text: "Hello!" }), event(4, permission), event(5, { type: "turn.done" }), event(6, { type: "turn.failed", code: "unknown" })], "a", true);
    expect(state.turn).toBe("idle");
    expect(state.messages).toEqual([{ id: "m", text: "Hello!", done: true }]);
    expect(state.permissions.r).toBe("expired");
  });
  it("keeps resolved decisions across an earlier build's archive line and a restart", () => {
    const state = foldConversation([event(1, { type: "turn.started" }), event(2, permission), event(3, { type: "permission.resolved", requestId: "r", optionId: "deny" }), event(4, { type: "turn.done" }), event(5, { type: "conversation.archived" })], "a", true);
    expect(state).toMatchObject({ turn: "idle", lastSeq: 5 });
    expect(state.permissions.r).toBe("deny");
  });
  it("waits on a question like a permission and resumes when it is answered", () => {
    const events = [event(1, { type: "turn.started" }), event(2, question), event(3, { type: "message.delta", messageId: "m", text: "still" })];
    expect(foldConversation(events, "a", false)).toMatchObject({ turn: "waitingPermission", questions: { q: "pending" }, permissions: {} });
    const answered = foldConversation([...events, event(4, { type: "question.resolved", requestId: "q", outcome: "answered", answers: { "0": { selected: ["Red"] } } })], "a", false);
    expect(answered).toMatchObject({ turn: "streaming", questions: { q: "answered" } });
    const skipped = foldConversation([...events, event(4, { type: "question.resolved", requestId: "q", outcome: "skipped" })], "a", false);
    expect(skipped.questions.q).toBe("skipped");
  });
  it("expires pending questions at a turn end, an archive and a restart", () => {
    const start = [event(1, { type: "turn.started" }), event(2, question)];
    expect(foldConversation(start, "a", true)).toMatchObject({ turn: "interrupted", interruption: "crashed", questions: { q: "expired" } });
    expect(foldConversation([...start, event(3, { type: "turn.done" })], "a", false).questions.q).toBe("expired");
    expect(foldConversation([...start, event(3, { type: "conversation.archived" })], "a", false).questions.q).toBe("expired");
    expect(foldConversation([...start, event(3, { type: "interrupted", reason: "user" })], "a", false).questions.q).toBe("expired");
    expect(foldConversation([...start, event(3, { type: "turn.started" }, "turn-2")], "a", false).questions.q).toBe("expired");
  });
  // An Antigravity question comes as its turn ends; the next message answers it.
  it("keeps a question answered by the next message waiting after its turn's end, across a restart, until it is settled", () => {
    const reply: EventPayload = { ...question, reply: true } as EventPayload;
    const ended = [event(1, { type: "turn.started" }), event(2, reply), event(3, { type: "turn.done" })];
    for (const restarting of [false, true]) expect(foldConversation(ended, "a", restarting)).toMatchObject({ turn: "waitingPermission", interruption: null, questions: { q: "pending" } });
    for (const outcome of ["answered", "skipped"] as const) {
      expect(foldConversation([...ended, event(4, { type: "question.resolved", requestId: "q", outcome })], "a", false)).toMatchObject({ turn: "idle", questions: { q: outcome } });
    }
    // Any next turn means the person went on without the popover: the question is over.
    expect(foldConversation([...ended, event(4, { type: "turn.started" }, "turn-2")], "a", false)).toMatchObject({ turn: "starting", questions: { q: "expired" } });
    // An ordinary question still ends with its turn.
    expect(foldConversation([event(1, { type: "turn.started" }), event(2, question), event(3, { type: "turn.done" })], "a", false)).toMatchObject({ turn: "idle", questions: { q: "expired" } });
  });
  it("keeps waiting while a permission or a question of the same turn is still open", () => {
    const events = [event(1, { type: "turn.started" }), event(2, permission), event(3, question)];
    const permissionFirst = foldConversation([...events, event(4, { type: "permission.resolved", requestId: "r", optionId: "allow" })], "a", false);
    expect(permissionFirst).toMatchObject({ turn: "waitingPermission", permissions: { r: "allow" }, questions: { q: "pending" } });
    const both = foldConversation([...events, event(4, { type: "question.resolved", requestId: "q", outcome: "answered" }), event(5, { type: "permission.resolved", requestId: "r", optionId: "deny" })], "a", false);
    expect(both).toMatchObject({ turn: "streaming", permissions: { r: "deny" }, questions: { q: "answered" } });
    const restarted = foldConversation(events, "a", true);
    expect(restarted).toMatchObject({ permissions: { r: "expired" }, questions: { q: "expired" } });
  });
  it("resolves a request id only with its own kind", () => {
    const sameId = { ...question, requestId: "r" } as const;
    const events = [event(1, { type: "turn.started" }), event(2, sameId), event(3, { type: "permission.resolved", requestId: "r", optionId: "allow" })];
    expect(foldConversation(events, "a", false)).toMatchObject({ turn: "waitingPermission", questions: { r: "pending" }, permissions: {} });
    const asked = [event(1, { type: "turn.started" }), event(2, permission), event(3, { type: "question.resolved", requestId: "r", outcome: "answered" })];
    expect(foldConversation(asked, "a", false)).toMatchObject({ turn: "waitingPermission", permissions: { r: "pending" }, questions: {} });
    const both = [event(1, { type: "turn.started" }), event(2, permission), event(3, sameId), event(4, { type: "question.resolved", requestId: "r", outcome: "skipped" })];
    expect(foldConversation(both, "a", false)).toMatchObject({ turn: "waitingPermission", permissions: { r: "pending" }, questions: { r: "skipped" } });
  });
  it("merges the final buffered event without requiring another event, partitions identities and deduplicates", () => {
    const start = event(1, { type: "turn.started" });
    const done = event(2, { type: "turn.done" });
    const snapshot = [start];
    const buffer = [event(2, { type: "turn.failed", code: "unknown" }, "turn-1", "b"), done, start];
    const merged = mergeEvents(snapshot, buffer, "a");
    expect(merged).toEqual([start, done]);
    expect(foldConversation(merged, "a", false).turn).toBe("idle");
    expect(mergeEvents(merged, [event(3, { type: "conversation.archived" })], "a")).toHaveLength(3);
  });
  it("orders by seq whatever the arrival order and drops a non-positive seq", () => {
    const all = [event(1, { type: "turn.started" }), event(2, { type: "activity", kind: "edit", summary: "a" }), event(3, { type: "activity", kind: "edit", summary: "b" }), event(4, { type: "activity", kind: "edit", summary: "c" })];
    const merged = mergeEvents(all.slice(0, 2), [...all.slice(2).reverse(), all[1]!, event(99, { type: "turn.done" }, "turn-1", "other"), { ...all[2]!, seq: 0 }], "a");
    expect(merged.map(e => e.seq)).toEqual([1, 2, 3, 4]);
  });
  it("fences delayed events from an older turn", () => {
    const state = foldConversation([event(1, { type: "turn.started" }), event(2, { type: "turn.done" }), event(3, { type: "turn.started" }, "turn-2"), event(4, { type: "turn.failed", code: "unknown" })], "a", false);
    expect(state.turn).toBe("starting");
  });
});
describe("turn state", () => {
  it.each(["starting", "streaming", "waitingPermission"] as const)("rejects send while %s", state => {
    expect(turnState(state, "send")).toEqual({ state, error: "busy" });
  });
  it("supports permission wait, failure, stop and a later turn", () => {
    expect(turnState("idle", "send")).toEqual({ state: "starting" });
    expect(turnState("starting", "output")).toEqual({ state: "streaming" });
    expect(turnState("streaming", "permission")).toEqual({ state: "waitingPermission" });
    expect(turnState("waitingPermission", "resolved")).toEqual({ state: "streaming" });
    expect(turnState("waitingPermission", "interrupt")).toEqual({ state: "interrupted" });
    expect(turnState("waitingPermission", "exit")).toEqual({ state: "failed" });
    expect(turnState("failed", "send")).toEqual({ state: "starting" });
  });
});
describe("app-owned reservations", () => {
  const key: SessionKey = { runtime: "codex", configDir: "/profile", sessionId: "s1" };
  const owned: Reservation = { owner: "a", key };
  it("blocks same session across canvases even before launch and while Codex is idle", () => {
    expect(reserveSession([owned], "b", key)).toEqual({ ok: false, code: "session_in_use" });
    expect(reserveSession([owned], "a", key, true)).toEqual({ ok: true, reservations: [owned] });
    expect(reserveSession([owned], "b", { ...key, sessionId: "s2" }).ok).toBe(true);
    expect(reserveSession([owned], "b", { ...key, configDir: "/another" }).ok).toBe(true);
  });
  it("keeps temporary requests independent and promotes only without collision", () => {
    const a: Reservation = { owner: "a", key: null };
    const b: Reservation = { owner: "b", key: null };
    expect(reserveSession([a], "b", null)).toEqual({ ok: true, reservations: [a, b] });
    expect(reserveSession([a], "a", null)).toEqual({ ok: false, code: "busy" });
    expect(promoteReservation([a, b], "a", key)).toEqual({ ok: true, reservations: [owned, b] });
    expect(promoteReservation([owned, b], "b", key)).toEqual({ ok: false, code: "session_in_use" });
  });
  it.each(["turn_done", "kill_requested", "timeout", "cleanup_failed", "unknown"] as const)("retains ownership on %s", evidence => {
    expect(releaseReservation([owned], "a", evidence)).toEqual([owned]);
    expect(releaseReservation([{ owner: "a", key: null }], "a", evidence)).toHaveLength(1);
  });
  it.each(["process_exited", "not_spawned"] as const)("releases only confirmed %s", evidence => {
    expect(releaseReservation([owned], "a", evidence)).toEqual([]);
    expect(releaseReservation([owned], "b", evidence)).toEqual([owned]);
  });
});
it("does not reuse an unconfirmed Claude process or a Codex server without explicit reuse facts", () => {
  const key: SessionKey = { runtime: "claude", configDir: "/profile", sessionId: "s" };
  expect(reserveSession([{ owner: "a", key }], "a", key)).toEqual({ ok: false, code: "busy" });
  const codex: SessionKey = { ...key, runtime: "codex" };
  expect(reserveSession([{ owner: "a", key: codex }], "a", codex)).toEqual({ ok: false, code: "busy" });
  expect(reserveSession([{ owner: "a", key: codex }], "a", codex, true).ok).toBe(true);
});
// An earlier build archived a conversation (conversation.archived) and made it current again (conversation.restored).
// The archive line now only expires the open requests, and the turn's later events fold as any others.
describe("an earlier build's archive and restore lines", () => {
  it("folds the same turn's late events after an archive line", () => {
    const state = foldConversation([event(1, { type: "turn.started" }), event(2, { type: "conversation.archived" }), event(3, { type: "message.delta", messageId: "m", text: "late" }), event(4, { type: "turn.done" })], "a", false);
    expect(state.messages).toEqual([{ id: "m", text: "late", done: false }]);
    expect(state.turn).toBe("idle");
  });
  it("expires a permission still open at the archive line and keeps folding the turn", () => {
    const state = foldConversation([event(1, { type: "turn.started" }), event(2, permission), event(3, { type: "conversation.archived" }),
      event(4, { type: "permission.resolved", requestId: "r", optionId: "allow" }), event(5, { type: "message.done", messageId: "m", text: "done" }), event(6, { type: "turn.done" })], "a", false);
    expect(state.permissions.r).toBe("expired");
    expect(state.messages).toEqual([{ id: "m", text: "done", done: true }]);
    expect(state.turn).toBe("idle");
  });
  it("folds every turn across archive and restore lines", () => {
    const state = foldConversation([
      event(1, { type: "turn.started" }), event(2, { type: "turn.done" }), event(3, { type: "conversation.archived" }),
      event(4, { type: "message.delta", messageId: "late", text: "after its end" }, "turn-1"),
      event(5, { type: "conversation.restored" }, "turn-2"), event(6, { type: "user.message", text: "again", anchors: [] }, "turn-2"),
      event(7, { type: "turn.started" }, "turn-2"), event(8, { type: "message.delta", messageId: "m", text: "back" }, "turn-2"),
    ], "a", false);
    expect(state.turn).toBe("streaming");
    expect(state.lastSeq).toBe(8);
    // A turn's events after its end are fenced.
    expect(state.messages).toEqual([{ id: "m", text: "back", done: false }]);
  });
  it("records a bound marker without changing the turn", () => {
    const state = foldConversation([event(1, { type: "turn.started" }), event(2, { type: "turn.done" }), event(3, { type: "conversation.bound", canvas: { path: ".doan/canvases/a.html", id: "a" } })], "a", true);
    expect(state.turn).toBe("idle"); expect(state.lastSeq).toBe(3);
  });
});

describe("a turn with two user.message events", () => {
  it("folds as one turn that continues past the second message", () => {
    const events = [event(1, { type: "user.message", text: "first", anchors: [] }), event(2, { type: "turn.started" }), event(3, { type: "user.message", text: "pushed in", anchors: [] }), event(4, { type: "message.done", messageId: "m", text: "Both." })];
    const running = foldConversation(events, "a", false);
    expect(running.turn).toBe("streaming");
    expect(running.turnId).toBe("turn-1");
    expect(foldConversation([...events, event(5, { type: "turn.done" })], "a", false).turn).toBe("idle");
  });
});
// A request lives in its turn and its resolution comes after the turn's end; a restart reads an unresolved one as
// cancelled. Each resolution names its request's path; a line without one resolves the turn's only request.
describe("handoff fold", () => {
  const path = ".doan/canvases/new.html", other = ".doan/canvases/other.html";
  const requested: EventPayload = { type: "handoff.requested", canvas: { path }, text: "Continue the checkout flow." };
  const turn = (resolution?: EventPayload, end: EventPayload = { type: "turn.done" }) =>
    [event(1, { type: "user.message", text: "Make a checkout", anchors: [] }), event(2, { type: "turn.started" }), event(3, requested), event(4, end), ...(resolution ? [event(5, resolution)] : [])];
  it("keeps a request pending while this run still judges it, and reads it as cancelled after a restart", () => {
    expect(foldConversation(turn(), "a", false).handoffs).toEqual({ "turn-1": [{ canvas: { path }, outcome: "pending" }] });
    expect(foldConversation(turn(), "a", true).handoffs).toEqual({ "turn-1": [{ canvas: { path }, outcome: "cancelled" }] });
  });
  it("takes the resolution written after the turn's end, which a restart keeps", () => {
    const started: EventPayload = { type: "handoff.resolved", canvas: { path }, outcome: "started", target: { conversationId: "b", canvas: { path, id: "new" } } };
    for (const restarting of [false, true]) {
      expect(foldConversation(turn(started), "a", restarting).handoffs["turn-1"]).toEqual([{ canvas: { path }, outcome: "started", target: { conversationId: "b", canvas: { path, id: "new" } } }]);
      expect(foldConversation(turn(started), "a", restarting).turn).toBe("idle");
    }
    expect(foldConversation(turn({ type: "handoff.resolved", canvas: { path }, outcome: "refused", reason: "not_new" }), "a", true).handoffs["turn-1"]).toEqual([{ canvas: { path }, outcome: "refused", reason: "not_new" }]);
    expect(foldConversation(turn({ type: "handoff.resolved", canvas: { path }, outcome: "cancelled" }, { type: "interrupted", reason: "user" }), "a", false).handoffs["turn-1"]).toEqual([{ canvas: { path }, outcome: "cancelled" }]);
  });
  it("takes a send's request and its sent resolution, with the conversation it reached and whether it queued there", () => {
    const requested: EventPayload = { type: "handoff.requested", canvas: { path }, text: "x", via: "send" };
    const sent: EventPayload = { type: "handoff.resolved", canvas: { path }, via: "send", outcome: "sent", target: { conversationId: "b", canvas: { path, id: "new" } }, queued: true };
    const events = [event(1, { type: "user.message", text: "go", anchors: [] }), event(2, { type: "turn.started" }), event(3, requested), event(4, { type: "turn.done" }), event(5, sent)];
    expect(foldConversation(events, "a", true).handoffs["turn-1"]).toEqual([{ canvas: { path }, via: "send", outcome: "sent", target: { conversationId: "b", canvas: { path, id: "new" } }, queued: true }]);
    expect(foldConversation(events.slice(0, 4), "a", false).handoffs["turn-1"]).toEqual([{ canvas: { path }, via: "send", outcome: "pending" }]);
  });
  it("reads a resolution without a canvas as the turn's only request's", () => {
    const started: EventPayload = { type: "handoff.resolved", outcome: "started", target: { conversationId: "b", canvas: { path, id: "new" } } };
    expect(foldConversation(turn(started), "a", true).handoffs["turn-1"]).toEqual([{ canvas: { path }, outcome: "started", target: { conversationId: "b", canvas: { path, id: "new" } } }]);
  });
  it("keeps a resolution written after an archive, and ignores one without its request", () => {
    const archived = [...turn(), event(5, { type: "conversation.archived" }), event(6, { type: "handoff.resolved", canvas: { path }, outcome: "cancelled" })];
    expect(foldConversation(archived, "a", false).handoffs["turn-1"]?.[0]?.outcome).toBe("cancelled");
    expect(foldConversation([event(1, { type: "turn.started" }), event(2, { type: "handoff.resolved", outcome: "cancelled" })], "a", false).handoffs).toEqual({});
    expect(foldConversation([...turn(), event(5, { type: "handoff.resolved", canvas: { path: other }, outcome: "cancelled" })], "a", false).handoffs["turn-1"]).toEqual([{ canvas: { path }, outcome: "pending" }]);
  });
  it("keeps one entry per turn, so a later turn's request does not change an earlier one", () => {
    const later = [...turn({ type: "handoff.resolved", canvas: { path }, outcome: "refused", reason: "has_conversation" }),
      event(6, { type: "turn.started" }, "turn-2"), event(7, requested, "turn-2"), event(8, { type: "turn.done" }, "turn-2")];
    const folded = foldConversation(later, "a", false).handoffs;
    expect(folded["turn-1"]?.map(h => h.outcome)).toEqual(["refused"]);
    expect(folded["turn-2"]?.map(h => h.outcome)).toEqual(["pending"]);
  });
  it("folds each request of a turn by its path, in request order, and cancels at a restart only the ones still pending", () => {
    const events = [event(1, { type: "user.message", text: "Make two", anchors: [] }), event(2, { type: "turn.started" }), event(3, requested),
      event(4, { type: "handoff.requested", canvas: { path: other }, text: "Continue the other." }), event(5, { type: "turn.done" }),
      event(6, { type: "handoff.resolved", canvas: { path: other }, outcome: "started", target: { conversationId: "c", canvas: { path: other } } })];
    expect(foldConversation(events, "a", false).handoffs["turn-1"]).toEqual([{ canvas: { path }, outcome: "pending" }, { canvas: { path: other }, outcome: "started", target: { conversationId: "c", canvas: { path: other } } }]);
    expect(foldConversation(events, "a", true).handoffs["turn-1"]).toEqual([{ canvas: { path }, outcome: "cancelled" }, { canvas: { path: other }, outcome: "started", target: { conversationId: "c", canvas: { path: other } } }]);
    // A line without a canvas names no request when the turn asked for several.
    expect(foldConversation([...events, event(7, { type: "handoff.resolved", outcome: "refused", reason: "not_listed" })], "a", false).handoffs["turn-1"]?.[0]?.outcome).toBe("pending");
  });
  it("adds a missed canvas after the turn's requests, and a restart leaves it as it is", () => {
    const missed = { path: ".doan/canvases/missed.html", id: "missed" };
    for (const restarting of [false, true]) {
      expect(foldConversation(turn({ type: "handoff.missed", canvas: missed }), "a", restarting).handoffs["turn-1"]?.at(-1)).toEqual({ canvas: missed, outcome: "missed" });
      expect(foldConversation([event(1, { type: "turn.started" }), event(2, { type: "turn.done" }), event(3, { type: "handoff.missed", canvas: missed })], "a", restarting).handoffs).toEqual({ "turn-1": [{ canvas: missed, outcome: "missed" }] });
    }
  });
});

describe("activity.result in the fold", () => {
  const edit: EventPayload = { type: "activity", kind: "edit", path: "a.ts", summary: "a.ts", callId: "c1" };
  const result: EventPayload = { type: "activity.result", callId: "c1", path: "a.ts", lines: { added: 2, removed: 1 } };
  it("changes neither the turn's state, its requests nor its messages", () => {
    const without = [event(1, { type: "turn.started" }), event(2, edit), event(3, permission)];
    const withResult = [event(1, { type: "turn.started" }), event(2, edit), event(3, result), event(4, permission)];
    expect(foldConversation(withResult, "a", false)).toEqual({ ...foldConversation(without, "a", false), lastSeq: 4 });
    // A result alone after the turn started does not make it stream.
    expect(foldConversation([event(1, { type: "turn.started" }), event(2, result)], "a", false).turn).toBe("starting");
    // After a resolution, the turn goes on as it would without the result.
    const resolved = [...withResult, event(5, { type: "permission.resolved", requestId: "r", optionId: "allow" }), event(6, result)];
    expect(foldConversation(resolved, "a", false).turn).toBe(foldConversation(resolved.slice(0, -1), "a", false).turn);
  });
});

// Counted, not timed: a search through the earlier messages reads the delta's id once for each of them.
it("finds each delta's message without searching the earlier ones", () => {
  let reads = 0;
  const events = [event(1, { type: "turn.started" })];
  for (let i = 0; i < 1000; i++) for (const [seq, type, text] of [[2 * i + 2, "message.delta", "a"], [2 * i + 3, "message.done", "ab"]] as const)
    events.push(Object.defineProperty(event(seq, { type, messageId: "", text }), "messageId", { get: () => { reads += 1; return `m${i}`; } }));
  const state = foldConversation(events, "a", false);
  expect(reads).toBeLessThanOrEqual(3 * events.length);
  expect(state.messages).toHaveLength(1000);
  expect(state.messages.at(-1)).toEqual({ id: "m999", text: "ab", done: true });
});
