import { describe, expect, it } from "vitest";
import { CONTINUED_TURNS_LIMIT, EXCERPT_LIMITS, continuationDecision, continuationExcerpt, continuedBoundaries, continuedChoice, needsExcerpt, withContinuation } from "./continuation";
import type { ConversationEvent, EventPayload } from "./types";
import type { ConversationMetadata } from "./store";
import type { ConversationOwner } from "../agentAuth/types";

let seq = 0;
const ev = (turnId: string, body: EventPayload): ConversationEvent => ({ v: 1, conversationId: "c1", seq: ++seq, turnId, at: "2026-12-11T00:00:00.000Z", ...body }) as ConversationEvent;
const user = (turnId: string, text: string, extra: Partial<Extract<EventPayload, { type: "user.message" }>> = {}) => ev(turnId, { type: "user.message", text, anchors: [], ...extra });
const done = (turnId: string, text: string, messageId = `m-${turnId}-${seq}`) => ev(turnId, { type: "message.done", messageId, text });
const turnDone = (turnId: string) => ev(turnId, { type: "turn.done" });
const anchor = { frame: { id: "main", title: "Main" } };

describe("continuationExcerpt", () => {
  it("keeps the person's messages, messages from other conversations, each turn's last answer and the edited paths, oldest first", () => {
    const events = [
      user("t1", "Make {{1}} bigger", { anchors: [anchor] }),
      ev("t1", { type: "turn.started" }),
      ev("t1", { type: "message.delta", messageId: "a", text: "Look" }),
      done("t1", "Looking at it"),
      ev("t1", { type: "activity", kind: "read", path: "a.html", summary: "Read a.html" }),
      ev("t1", { type: "activity", kind: "edit", path: ".doan/canvases/a.html", summary: "Edit a.html", callId: "c1" }),
      ev("t1", { type: "activity.result", callId: "c1", path: ".doan/canvases/a.html", lines: { added: 1, removed: 0 } } as EventPayload),
      ev("t1", { type: "activity", kind: "command", summary: "Ran npm test", action: "test" } as EventPayload),
      done("t1", "Made it bigger"),
      turnDone("t1"),
      user("t2", "Handed over work", { origin: { kind: "handoff", conversationId: "c0", via: "send" } }),
      ev("t2", { type: "permission.request", requestId: "p", tool: "Bash", summary: "rm -rf", options: [] } as EventPayload),
      ev("t2", { type: "activity", kind: "edit", path: ".doan/canvases/a.html", summary: "Edit a.html" }),
      ev("t2", { type: "activity", kind: "edit", path: "src/b.css", summary: "Edit b.css" }),
      done("t2", "Applied it"),
      turnDone("t2"),
    ];
    expect(continuationExcerpt(events, [])).toBe([
      "User: Make [canvas reference] bigger",
      "Agent: Made it bigger",
      "From another conversation: Handed over work",
      "Agent: Applied it",
      "Files the agent edited: .doan/canvases/a.html, src/b.css",
    ].join("\n\n"));
  });

  it("leaves out tool output, reads, commands, permissions, questions and attachments", () => {
    const events = [
      user("t1", "Use this file", { attachments: [{ name: "notes.txt", kind: "text", path: "/tmp/notes.txt", size: 10, excerpt: "SECRET" } as never] }),
      ev("t1", { type: "activity", kind: "command", summary: "cat secret", callId: "x" }),
      ev("t1", { type: "activity.result", callId: "x", lines: { added: 0, removed: 0 } } as EventPayload),
      ev("t1", { type: "question.request", requestId: "q", questions: [{ id: "a", question: "Pick?", options: [{ label: "SECRET-Q" }] }] } as EventPayload),
      ev("t1", { type: "turn.failed", code: "process_exited", detail: "SECRET-D" }),
    ];
    const excerpt = continuationExcerpt(events, []);
    expect(excerpt).toBe("User: Use this file");
    expect(excerpt).not.toContain("SECRET");
  });

  it("starts after the last clear and ignores compactions", () => {
    const events = [
      user("t1", "before clear"), done("t1", "old answer"), turnDone("t1"),
      user("t2", "/clear"), turnDone("t2"),
      user("t3", "after clear"), done("t3", "new answer"), turnDone("t3"),
      user("t4", "/compact"), turnDone("t4"),
    ];
    const excerpt = continuationExcerpt(events, [{ turnId: "t2", kind: "cleared" }, { turnId: "t4", kind: "compacted" }]);
    expect(excerpt).not.toContain("before clear"); expect(excerpt).not.toContain("old answer");
    expect(excerpt).toContain("User: after clear"); expect(excerpt).toContain("Agent: new answer");
  });

  it("is empty for an empty conversation and for one with nothing after its clear", () => {
    expect(continuationExcerpt([], [])).toBe("");
    expect(continuationExcerpt([user("t1", "x"), turnDone("t1"), user("t2", "/clear"), turnDone("t2")], [{ turnId: "t2", kind: "cleared" }])).toBe("");
  });

  it("cuts one item past the item limit and keeps the newest items within the total", () => {
    const long = "a".repeat(EXCERPT_LIMITS.item + 500);
    const one = continuationExcerpt([user("t1", long)], []);
    expect(one.length).toBe(EXCERPT_LIMITS.item); expect(one.endsWith("…")).toBe(true); expect(one.startsWith("User: aaa")).toBe(true);
    const events = Array.from({ length: 12 }, (_, n) => [user(`t${n}`, `${n} `.padEnd(2_000, "x")), turnDone(`t${n}`)]).flat();
    const many = continuationExcerpt(events, []);
    expect(many.length).toBeLessThanOrEqual(EXCERPT_LIMITS.total);
    expect(many).toContain("User: 11 "); expect(many).not.toContain("User: 0 ");
    // Oldest first: the last kept item is the newest message.
    expect(many.lastIndexOf("User: 11 ")).toBeGreaterThan(many.lastIndexOf("User: 10 "));
  });

  it("takes custom limits", () => {
    expect(continuationExcerpt([user("t1", "hello world")], [], { total: 100, item: 10 })).toBe("User: hel…");
  });
});

describe("continuationDecision", () => {
  it("continues on another account, organization, unprovable sign-in, another profile or a replaced Doan profile", () => {
    for (const cause of ["account_mismatch", "workspace_mismatch", "account_unverifiable", "profile_mismatch"] as const) {
      expect(continuationDecision({ decision: "reject", cause }, "claude"), cause).toBe("continue");
      expect(continuationDecision({ decision: "reject", cause }, "copilot"), cause).toBe("continue");
    }
    expect(continuationDecision({ decision: "reject", cause: "workspace_mismatch", organizationsKnown: true }, "claude")).toBe("continue");
    expect(continuationDecision({ decision: "profile_changed" }, "codex")).toBe("continue");
  });
  it("keeps every other refusal as it was", () => {
    expect(continuationDecision({ decision: "reject", cause: "session_unavailable" }, "claude")).toBe("session_unavailable");
    expect(continuationDecision({ decision: "reject", cause: "provider_mismatch" }, "claude")).toBe("session_unavailable");
    expect(continuationDecision({ decision: "reject", cause: "busy" }, "claude")).toBe("busy");
    expect(continuationDecision({ decision: "reject", cause: "session_in_use" }, "claude")).toBe("session_in_use");
    expect(continuationDecision({ decision: "reject", cause: "sign_out_failed" }, "claude")).toBe("not_logged_in");
    expect(continuationDecision({ decision: "reject", cause: "unverified" }, "claude")).toBe("not_logged_in");
    expect(continuationDecision({ decision: "reauth", cause: "not_connected" }, "claude")).toBe("not_logged_in");
    expect(continuationDecision({ decision: "reauth", cause: "reauth_required" }, "codex")).toBe("not_logged_in");
  });
});

describe("needsExcerpt", () => {
  it("is false for a conversation never continued", () => {
    expect(needsExcerpt("claude", [user("t1", "x"), done("t1", "y"), turnDone("t1")], undefined)).toBe(false);
    expect(needsExcerpt("claude", [], [])).toBe(false);
  });
  it("is false once a continued turn carrying the excerpt ended with an answer", () => {
    const events = [user("t1", "x"), turnDone("t1"), user("t2", "continued"), done("t2", "ok"), turnDone("t2")];
    expect(needsExcerpt("claude", events, ["t2"])).toBe(false);
  });
  it("is true while the continued turn failed, was stopped, hit a usage limit or had no answer", () => {
    expect(needsExcerpt("claude", [user("t2", "c"), ev("t2", { type: "turn.failed", code: "process_exited" })], ["t2"])).toBe(true);
    expect(needsExcerpt("claude", [user("t2", "c"), done("t2", "partial"), ev("t2", { type: "interrupted", reason: "user" })], ["t2"])).toBe(true);
    expect(needsExcerpt("claude", [user("t2", "c"), ev("t2", { type: "turn.failed", code: "rate_limited" })], ["t2"])).toBe(true);
    expect(needsExcerpt("claude", [user("t2", "c"), turnDone("t2")], ["t2"])).toBe(true);
    expect(needsExcerpt("claude", [user("t2", "c")], ["t2"])).toBe(true);
  });
  it("is true after a continued turn that only ran a command, until a later message gets its answer", () => {
    const events = [user("t2", "/compact"), done("t2", "Compacted"), turnDone("t2")];
    expect(needsExcerpt("claude", events, ["t2"])).toBe(true);
    expect(needsExcerpt("claude", [...events, user("t3", "next"), done("t3", "ok"), turnDone("t3")], ["t2"])).toBe(false);
  });
  it("is true again for a second continuation, and when the continued turn's message never reached the history", () => {
    const events = [user("t2", "c"), done("t2", "ok"), turnDone("t2"), user("t3", "again")];
    expect(needsExcerpt("claude", events, ["t2", "t3"])).toBe(true);
    expect(needsExcerpt("claude", [user("t2", "c"), done("t2", "ok"), turnDone("t2")], ["t2", "t-missing"])).toBe(true);
  });
  it("counts an agent's message as carrying the excerpt", () => {
    const events = [user("t2", "/compact", { origin: { kind: "handoff", conversationId: "c0", via: "send" } }), done("t2", "ok"), turnDone("t2")];
    expect(needsExcerpt("claude", events, ["t2"])).toBe(false);
  });
});

const owner = (over: Partial<Extract<ConversationOwner, { kind: "doan" }>> = {}): Extract<ConversationOwner, { kind: "doan" }> => ({ kind: "doan", provider: "claude", connectionId: "conn-1", accountId: "acct-1", workspaceId: null, profile: "claude", ...over });
const metadata = (over: Partial<ConversationMetadata> = {}): ConversationMetadata => ({
  conversationId: "c1", root: "/repo", canvas: { path: ".doan/canvases/a.html" }, title: "Title", model: "opus", seenSeq: 3, fromHome: true,
  owner: owner(), session: { runtime: "claude", origin: "new", sessionId: "s-old", configDir: "/p/old", cwd: "/repo" }, ...over,
} as ConversationMetadata);

describe("withContinuation", () => {
  it("moves the session and owner together, records the turn and keeps every other field", () => {
    const next = withContinuation(metadata(), { sessionId: "s-new", configDir: "/p/new", cwd: "/repo", owner: owner({ connectionId: "conn-2", accountId: "acct-2" }), turnId: "t9" });
    expect(next).toEqual({ ...metadata(), session: { runtime: "claude", origin: "new", sessionId: "s-new", configDir: "/p/new", cwd: "/repo" }, owner: owner({ connectionId: "conn-2", accountId: "acct-2" }), continuedTurns: ["t9"] });
  });
  it("appends to earlier continued turns and drops the oldest past the limit", () => {
    const full = Array.from({ length: CONTINUED_TURNS_LIMIT }, (_, n) => `t${n}`);
    const next = withContinuation(metadata({ continuedTurns: full }), { sessionId: "s", configDir: "/p", cwd: "/repo", owner: owner(), turnId: "new" });
    expect(next.continuedTurns).toHaveLength(CONTINUED_TURNS_LIMIT);
    expect(next.continuedTurns?.[0]).toBe("t1"); expect(next.continuedTurns?.at(-1)).toBe("new");
  });
});

describe("continuedBoundaries", () => {
  it("names each continued turn found in the history, empty when nothing came before it", () => {
    const events = [user("t1", "/clear"), turnDone("t1"), user("t2", "first"), turnDone("t2"), user("t3", "second"), done("t3", "ok"), turnDone("t3")];
    expect(continuedBoundaries(events, ["t2", "t3", "missing"], [{ turnId: "t1", kind: "cleared" }])).toEqual([
      { turnId: "t2", kind: "continuedEmpty" }, { turnId: "t3", kind: "continued" },
    ]);
    expect(continuedBoundaries(events, undefined, [])).toEqual([]);
  });
});

describe("continuedChoice", () => {
  const listed = [{ id: "sonnet", label: "Sonnet", default: true, efforts: ["low", "high"] }, { id: "opus", label: "Opus", default: false }];
  it("keeps a stored model the current account lists, and one no list has been read for", () => {
    expect(continuedChoice({ model: "sonnet", effort: "high" }, listed)).toEqual({ model: "sonnet", effort: "high" });
    expect(continuedChoice({ model: "haiku", effort: "low" }, undefined)).toEqual({ model: "haiku", effort: "low" });
  });
  it("sends the account default for a model the current account does not list", () => {
    expect(continuedChoice({ model: "haiku", effort: "low" }, listed)).toEqual({});
    expect(continuedChoice({}, listed)).toEqual({});
  });
  it("keeps Claude's stored default alias", () => {
    expect(continuedChoice({ model: "default" }, listed)).toEqual({ model: "default" });
  });
});
