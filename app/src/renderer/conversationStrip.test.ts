import { expect, test } from "vitest";
import type { ConversationEvent, EventPayload, FailureCode } from "../main/conversation/types";
import { asksPerson, focusAfterStop, stripErrorText, stripSendFailed, stripStacks, stripState, stripView, type StripContext, type StripState } from "./conversationStrip";

function events(...payloads: (EventPayload & { turnId?: string })[]): ConversationEvent[] {
  return payloads.map(({ turnId, ...payload }, i) => ({ ...payload, v: 1, conversationId: "c1", seq: i + 1, turnId: turnId ?? "t1", at: "2026-10-29T00:00:00Z" }) as ConversationEvent);
}
const started: EventPayload[] = [{ type: "user.message", text: "Draw it.", anchors: [] }, { type: "turn.started" }];
const ASK: EventPayload = {
  type: "permission.request", requestId: "r1", tool: "Edit", summary: "Edit .doan/canvases/design-system.html",
  options: [{ id: "d", label: "Deny", kind: "deny" }, { id: "aa", label: "Always allow", kind: "allowAlways" }, { id: "a", label: "Allow", kind: "allow" }],
};
const CTX: StripContext = { provider: "claude", project: "doan-design", branch: "main" };

test("an accepted conversation starts before its first event, and stays starting until output", () => {
  expect(stripState([])).toEqual({ kind: "starting" });
  expect(stripState(events(...started))).toEqual({ kind: "starting" });
  expect(stripView({ kind: "starting" }, CTX)).toEqual({
    title: "Starting Claude Code", body: "doan-design · main", live: "status", alertKey: null, actions: [{ command: "stop", label: "Stop" }],
  });
  expect(stripView({ kind: "starting" }, { ...CTX, branch: null }).body).toBe("doan-design");
});

test("working shows the last activity line and Stop; message output alone keeps the previous line", () => {
  const state = stripState(events(...started, { type: "activity", kind: "read", summary: "Reading tokens.css" }, { type: "activity", kind: "edit", summary: "Editing .doan/canvases/design-system.html" }, { type: "message.delta", messageId: "m", text: "…" }));
  expect(state).toEqual({ kind: "working", activity: "Editing .doan/canvases/design-system.html" });
  expect(stripView(state, CTX)).toEqual({
    title: "Claude Code is working", body: "Editing .doan/canvases/design-system.html", live: "status", alertKey: null, actions: [{ command: "stop", label: "Stop" }],
  });
  expect(stripState(events(...started, { type: "message.delta", messageId: "m", text: "Hi" }))).toEqual({ kind: "working", activity: null });
  expect(stripView({ kind: "working", activity: null }, CTX).body).toBeNull();
});

test("a permission request shows its summary and the provider's own choices in their order, then Stop, announced once", () => {
  const state = stripState(events(...started, ASK));
  expect(state).toEqual({ kind: "permission", requestId: "r1", summary: "Edit .doan/canvases/design-system.html", options: [{ id: "d", label: "Deny", kind: "deny" }, { id: "aa", label: "Always allow", kind: "allowAlways" }, { id: "a", label: "Allow", kind: "allow" }] });
  expect(stripView(state, CTX)).toEqual({
    title: "Claude Code needs your answer", body: "Edit .doan/canvases/design-system.html", live: "alert", alertKey: "r1",
    actions: [{ command: "answer", label: "Deny", optionId: "d", kind: "deny" }, { command: "answer", label: "Always allow", optionId: "aa", kind: "allowAlways" }, { command: "answer", label: "Allow", optionId: "a", kind: "allow" }, { command: "stop", label: "Stop" }],
  });
});

test("a choice that saves a rule keeps what it adds, so the strip can name it", () => {
  const ask: EventPayload = { ...ASK, options: [{ id: "always", label: "Allow with suggested permissions", kind: "allowAlways", detail: "Adds the allow rule Edit in this session." }] } as EventPayload;
  const view = stripView(stripState(events(...started, ask)), CTX);
  expect(view.actions[0]).toEqual({ command: "answer", label: "Allow with suggested permissions", optionId: "always", kind: "allowAlways", detail: "Adds the allow rule Edit in this session." });
});

test("an answered request returns to working; a second open request is shown after the first is answered", () => {
  expect(stripState(events(...started, { type: "activity", kind: "edit", summary: "Editing a" }, ASK, { type: "permission.resolved", requestId: "r1", optionId: "a" }))).toEqual({ kind: "working", activity: "Editing a" });
  const second: EventPayload = { ...ASK, requestId: "r2", summary: "Run npm test" } as EventPayload;
  expect(stripState(events(...started, ASK, second))).toMatchObject({ kind: "permission", requestId: "r1" });
  expect(stripState(events(...started, ASK, second, { type: "permission.resolved", requestId: "r1", optionId: "a" }))).toMatchObject({ kind: "permission", requestId: "r2", summary: "Run npm test" });
});

const failure = (code: FailureCode) => stripView(stripState(events(...started, { type: "turn.failed", code })), CTX);
const recover = [{ command: "editOnHome", label: "Edit on Home" }, { command: "dismiss", label: "Dismiss" }];

test("every turn.failed row has its draft wording and offers Edit on Home", () => {
  const rows: [FailureCode, string, string][] = [
    ["process_exited", "Claude Code stopped unexpectedly", "Edit your request on Home and send it again."],
    ["unknown", "Claude Code stopped unexpectedly", "Edit your request on Home and send it again."],
    ["not_logged_in", "Claude Code’s sign-in expired", "Edit your request on Home and choose another agent."],
    ["rate_limited", "Claude Code reached a usage limit", "Send again from Home after it resets."],
    ["session_unavailable", "Claude Code couldn’t continue", "Edit your request on Home and send it again."],
    ["session_in_use", "Claude Code couldn’t continue", "Edit your request on Home and send it again."],
    ["prompt_unread", "Claude Code didn’t pick up your message", "Edit your request on Home and send it again."],
  ];
  for (const [code, title, body] of rows) expect(failure(code)).toEqual({ title, body, live: "status", alertKey: null, actions: recover });
});

// The turn never started, so the strip says only the cause, with the model the error named.
test("a model the account does not have reads as that cause, and still offers Edit on Home", () => {
  const state = stripState(events(...started, { type: "turn.failed", code: "model_unavailable", model: "gpt-6-astra", detail: "The 'gpt-6-astra' model is not supported." }));
  expect(state).toEqual({ kind: "failed", code: "model_unavailable", model: "gpt-6-astra" });
  expect(stripView(state, { ...CTX, provider: "codex" })).toEqual({ title: "gpt-6-astra isn’t available for this account.", body: null, live: "status", alertKey: null, actions: recover });
});

test("failure codes without a row of their own read as an unexpected stop", () => {
  for (const code of ["runtime_unsupported", "cli_missing"] as const) expect(failure(code)).toMatchObject({ title: "Claude Code stopped unexpectedly", actions: recover });
});

test("stopped offers Edit on Home; a stop the person did not make says so", () => {
  const stopped = stripState(events(...started, { type: "activity", kind: "edit", summary: "x" }, { type: "interrupted", reason: "user" }));
  expect(stopped).toEqual({ kind: "interrupted", reason: "user" });
  expect(stripView(stopped, CTX)).toEqual({ title: "Stopped", body: "You stopped the agent.", live: "status", alertKey: null, actions: recover });
  expect(stripView({ kind: "interrupted", reason: "crashed" }, CTX).body).toBe("The agent stopped before it finished.");
});

// An agent's stop (`by`) reads apart from the person's Stop, and Stop's focus handoff is the person's own.
test("a stop another conversation's agent made says so and does not take Stop's focus", () => {
  const stopped = stripState(events(...started, { type: "interrupted", reason: "user", by: "c-other" }));
  expect(stopped).toEqual({ kind: "interrupted", reason: "user", by: "c-other" });
  expect(stripView(stopped, CTX)).toEqual({ title: "Stopped", body: "Another agent stopped this turn.", live: "status", alertKey: null, actions: recover });
  expect(focusAfterStop(stripView(stopped, CTX).actions, "c-other")).toBeNull();
  expect(focusAfterStop(stripView({ kind: "interrupted", reason: "user" }, CTX).actions)).toBe("dismiss");
});

// The agent of this conversation stopped its own turn: `by` is this conversation's id.
test("a stop the conversation's own agent made says so and does not take Stop's focus", () => {
  const stopped = stripState(events(...started, { type: "interrupted", reason: "user", by: "c1" }));
  expect(stopped).toEqual({ kind: "interrupted", reason: "user", by: "c1", self: true });
  expect(stripView(stopped, CTX).body).toBe("The agent stopped itself.");
  expect(focusAfterStop(stripView(stopped, CTX).actions, "c1")).toBeNull();
});

// A handoff's toast says where the work went (PRODUCT §5 item 2 'Handoff'), so Done names no canvas.
test("done says Done with Dismiss only", () => {
  const done = stripState(events(...started, { type: "turn.done" }));
  expect(done).toEqual({ kind: "done" });
  expect(stripView(done, CTX)).toEqual({ title: "Done", body: null, live: "status", alertKey: null, actions: [{ command: "dismiss", label: "Dismiss" }] });
});

test("events after a terminal event and from earlier turns do not change the state; a new turn restarts it", () => {
  expect(stripState(events(...started, { type: "turn.done" }, { type: "activity", kind: "edit", summary: "late" }))).toEqual({ kind: "done" });
  expect(stripState(events(...started, ASK, { type: "turn.failed", code: "process_exited" }))).toEqual({ kind: "failed", code: "process_exited" });
  const two = events(...started, { type: "turn.failed", code: "process_exited" }, { type: "turn.started", turnId: "t2" }, { type: "activity", kind: "read", summary: "Reading", turnId: "t2" }, { type: "activity", kind: "read", summary: "stale", turnId: "t1" });
  expect(stripState(two)).toEqual({ kind: "working", activity: "Reading" });
});

// The strip folds as main's foldConversation does: an earlier build's archive line expires the open requests.
test("the strip follows main's fold: an archive line expires open requests; a reused request id shows its open request", () => {
  expect(stripState(events(...started, ASK, { type: "conversation.archived" }))).toEqual({ kind: "working", activity: null });
  // A request id asked again after its answer shows the open request.
  const again = events(...started, ASK, { type: "permission.resolved", requestId: "r1", optionId: "a" }, { ...ASK, summary: "Edit .doan/canvases/cart.html" } as EventPayload);
  expect(stripState(again)).toMatchObject({ kind: "permission", requestId: "r1", summary: "Edit .doan/canvases/cart.html" });
});

test("each provider names itself", () => {
  expect(stripView({ kind: "working", activity: null }, { ...CTX, provider: "copilot" }).title).toBe("GitHub Copilot is working");
});


// A Deny can end the turn right after the answer; focus must not fall to the page when Stop goes.
test("focus stays on Stop while it is drawn; once a finished turn takes it away, focus goes to Dismiss", () => {
  const view = (state: StripState) => stripView(state, CTX).actions;
  expect(focusAfterStop(view({ kind: "working", activity: null }))).toBe("stop");
  expect(focusAfterStop(view({ kind: "permission", requestId: "r2", summary: "s", options: [{ id: "a", label: "Allow", kind: "allow" }] }))).toBe("stop");
  expect(focusAfterStop(view({ kind: "failed", code: "process_exited" }))).toBe("dismiss");
  expect(focusAfterStop(view({ kind: "interrupted", reason: "crashed" }))).toBe("dismiss");
  expect(focusAfterStop(stripView({ kind: "done" }, CTX).actions)).toBe("dismiss");
});

const QUESTION: EventPayload = { type: "question.request", requestId: "q1", questions: [
  { id: "0", header: "Layout", question: "Which layout should the settings header use?", options: [{ label: "Compact" }], multiSelect: false, other: true },
  { id: "1", header: "Sections", question: "Which sections?", options: [], multiSelect: false, other: true },
] };

test("a question shows its first sentence with Skip and Stop only, announced once; no control answers it here", () => {
  const state = stripState(events(...started, QUESTION));
  expect(state).toEqual({ kind: "question", requestId: "q1", question: "Which layout should the settings header use?" });
  expect(stripView(state, CTX)).toEqual({
    title: "Claude Code needs your answer", body: "Which layout should the settings header use?", live: "alert", alertKey: "q1",
    actions: [{ command: "skip", label: "Skip" }, { command: "stop", label: "Stop" }],
  });
});

test("questions and permission requests wait in one line: the oldest shows; each kind's resolution settles only its own", () => {
  expect(stripState(events(...started, ASK, QUESTION))).toMatchObject({ kind: "permission", requestId: "r1" });
  expect(stripState(events(...started, QUESTION, ASK))).toMatchObject({ kind: "question", requestId: "q1" });
  expect(stripState(events(...started, QUESTION, ASK, { type: "question.resolved", requestId: "q1", outcome: "skipped" }))).toMatchObject({ kind: "permission", requestId: "r1" });
  // A permission.resolved with the question's id leaves the question waiting.
  expect(stripState(events(...started, QUESTION, { type: "permission.resolved", requestId: "q1", optionId: "a" }))).toMatchObject({ kind: "question", requestId: "q1" });
  expect(stripState(events(...started, { type: "activity", kind: "edit", summary: "Editing a" }, QUESTION, { type: "question.resolved", requestId: "q1", outcome: "answered" }))).toEqual({ kind: "working", activity: "Editing a" });
  expect(stripState(events(...started, QUESTION, { type: "turn.done" }))).toEqual({ kind: "done" });
});

// An Antigravity question waits after its turn ended: Skip only, as no turn is left to stop.
test("a question answered by the next message waits after the turn's end with Skip alone", () => {
  const reply = { ...QUESTION, reply: true } as EventPayload;
  const state = stripState(events(...started, reply, { type: "turn.done" }));
  expect(state).toEqual({ kind: "question", requestId: "q1", question: "Which layout should the settings header use?", reply: true });
  expect(stripView(state, CTX).actions).toEqual([{ command: "skip", label: "Skip" }]);
  expect(stripState(events(...started, reply, { type: "turn.done" }, { type: "question.resolved", requestId: "q1", outcome: "skipped" }))).toEqual({ kind: "done" });
});

test("asksPerson: a permission request and a question both wait for the person", () => {
  expect(["permission", "question", "starting", "working", "done", "failed", "interrupted"].map(kind => asksPerson(kind as StripState["kind"]))).toEqual([true, true, false, false, false, false, false]);
});

// A Skip or a permission answer main did not take shows its line only while that same request is shown.
test("the strip's error line names the refused Skip or answer while its request is shown, and goes when the request changes or the turn ends", () => {
  const permission: StripState = { kind: "permission", requestId: "r1", summary: "Edit a", options: [] };
  const question: StripState = { kind: "question", requestId: "q1", question: "Which layout?" };
  expect(stripErrorText({ requestId: "q1", how: "skip" }, question)).toBe("Couldn’t skip the question. Try again.");
  expect(stripErrorText({ requestId: "r1", how: "answer" }, permission)).toBe("Couldn’t send your answer. Choose again.");
  expect(stripErrorText(null, permission)).toBeNull();
  // Another request is shown, or the turn moved on or ended.
  expect(stripErrorText({ requestId: "r1", how: "answer" }, { ...permission, requestId: "r2" })).toBeNull();
  expect(stripErrorText({ requestId: "q1", how: "skip" }, { ...question, requestId: "q2" })).toBeNull();
  for (const state of [{ kind: "working", activity: null }, { kind: "done" }, { kind: "failed", code: "unknown" }, { kind: "interrupted", reason: "user" }] as StripState[]) {
    expect(stripErrorText({ requestId: "r1", how: "answer" }, state)).toBeNull();
  }
});

test("a refusal fails the send, except a stale Skip", () => {
  expect(stripSendFailed("answer", null)).toBe(false);
  expect(stripSendFailed("skip", null)).toBe(false);
  expect(stripSendFailed("answer", "unknown")).toBe(true);
  expect(stripSendFailed("answer", "stale")).toBe(true);
  expect(stripSendFailed("skip", "unknown")).toBe(true);
  expect(stripSendFailed("skip", "stale")).toBe(false);
});

// The actions stay beside the text while its title and its body each keep their one line next to them (DESIGN 'Alignment').
test("the strip stacks its actions only when the icon, the wider text line and the action row do not fit on one line", () => {
  const fits = { content: 618, icon: 16, gap: 6, title: 205, body: 120, actions: 345 };
  expect(stripStacks(fits)).toBe(false);
  expect(stripStacks({ ...fits, actions: 618 - 16 - 6 - 205 - 6 })).toBe(false);
  expect(stripStacks({ ...fits, actions: 618 - 16 - 6 - 205 - 6 + 1 })).toBe(true);
  expect(stripStacks({ ...fits, actions: 633 })).toBe(true);
});

// A short title that fits beside the actions does not keep them there when the body beside them would be cut.
test("a body wider than its title stacks the actions when it would be cut beside them", () => {
  const stopped = { content: 380, icon: 16, gap: 6, title: 60, body: 160, actions: 208 };
  expect(stripStacks(stopped)).toBe(true);
  expect(stripStacks({ ...stopped, body: 380 - 16 - 6 - 6 - 208 })).toBe(false);
  expect(stripStacks({ ...stopped, body: 380 - 16 - 6 - 6 - 208 + 1 })).toBe(true);
});
