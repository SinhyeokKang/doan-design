import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationStore } from "./store";
import { toSee } from "./seenEvents";
import { initialTransport, normalizeClaude } from "./transport";
import type { ConversationEvent, EventPayload } from "./types";

// A value the store refuses ends the whole write, so these pin what the task reducer may produce.
describe("task.done history lines", () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  function setup() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "doan-task-done-"))); roots.push(root);
    const store = new ConversationStore(root);
    store.append("c", "t", { type: "turn.started" });
    return { store, log: join(root, "conversations", "c.jsonl") };
  }
  const line = (seq: number, body: Record<string, unknown>) => JSON.stringify({ v: 1, conversationId: "c", seq, turnId: "t", at: "2026-11-28T00:00:00.000Z", ...body }) + "\n";
  const full = { type: "task.done", taskId: "task-1", toolUseId: "toolu_01", description: "Read notes", kind: "agent", subagentType: "Explore", status: "completed", toolUses: 3, durationMs: 4200 } as const;
  const bare = { type: "task.done", taskId: "task-2", description: "", kind: "command", status: "stopped" } as const;

  it("appends and reads one with every field and one with only the required ones", () => {
    const { store, log } = setup();
    expect(store.append("c", "t", full)).toMatchObject({ seq: 2, ...full });
    expect(store.append("c", "t", bare)).toMatchObject({ seq: 3, ...bare });
    expect(store.read("c").map(e => e.type)).toEqual(["turn.started", "task.done", "task.done"]);
    writeFileSync(log, line(1, { type: "turn.started" }) + line(2, full) + line(3, bare) + line(4, { ...full, taskId: "task-3", status: "failed", toolUses: 0, durationMs: 0, description: "x".repeat(512), subagentType: "y".repeat(512) }));
    expect(store.read("c").slice(1).map(e => (e as { taskId: string }).taskId)).toEqual(["task-1", "task-2", "task-3"]);
  });

  it("reads a history without task.done as before", () => {
    const { store, log } = setup();
    const text = line(1, { type: "user.message", text: "Go", anchors: [] }) + line(2, { type: "turn.started" }) + line(3, { type: "activity", kind: "other", summary: "Read notes" }) + line(4, { type: "turn.done" });
    writeFileSync(log, text);
    expect(store.read("c").map(e => e.type)).toEqual(["user.message", "turn.started", "activity", "turn.done"]);
  });

  it.each<[string, Record<string, unknown>]>([
    ["no task id", { taskId: undefined }],
    ["an empty task id", { taskId: "" }],
    ["a task id past 512", { taskId: "x".repeat(513) }],
    ["a task id with a NUL", { taskId: "a\0b" }],
    ["an empty tool use id", { toolUseId: "" }],
    ["a tool use id past 512", { toolUseId: "x".repeat(513) }],
    ["no description", { description: undefined }],
    ["a description past 512", { description: "x".repeat(513) }],
    ["a description with a NUL", { description: "a\0b" }],
    ["an unknown kind", { kind: "monitor" }],
    ["no kind", { kind: undefined }],
    ["an empty subagent type", { subagentType: "" }],
    ["a subagent type past 512", { subagentType: "x".repeat(513) }],
    ["an unknown status", { status: "killed" }],
    ["no status", { status: undefined }],
    ["a negative tool count", { toolUses: -1 }],
    ["a fractional tool count", { toolUses: 1.5 }],
    ["a text tool count", { toolUses: "3" }],
    ["a negative duration", { durationMs: -1 }],
    ["an unsafe duration", { durationMs: 2 ** 53 }],
  ])("reads a line with %s as corrupt and refuses to append it", (_name, change) => {
    const { store, log } = setup();
    const body = { ...full, ...change };
    expect(() => store.append("c", "t", body as unknown as EventPayload)).toThrow("Invalid conversation event");
    writeFileSync(log, line(1, { type: "turn.started" }) + line(2, body));
    expect(() => store.read("c")).toThrow("Invalid conversation event");
  });
});

describe("a report turn's turn.started", () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
  function setup() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "doan-report-turn-"))); roots.push(root);
    return { store: new ConversationStore(root), log: join(root, "conversations", "c.jsonl") };
  }
  const line = (seq: number, body: Record<string, unknown>) => JSON.stringify({ v: 1, conversationId: "c", seq, turnId: "t", at: "2026-11-28T00:00:00.000Z", ...body }) + "\n";

  it.each<[string, Record<string, unknown>]>([
    ["no report, as before", {}],
    ["one task", { report: { taskIds: ["task-1"] } }],
    ["several tasks", { report: { taskIds: ["task-1", "task-2"] } }],
  ])("appends and reads a turn start with %s", (_name, extra) => {
    const { store, log } = setup();
    const body = { type: "turn.started", ...extra };
    expect(store.append("c", "t", body as EventPayload)).toMatchObject({ seq: 1, ...body });
    writeFileSync(log, line(1, body));
    expect(store.read("c")).toEqual([expect.objectContaining(body)]);
  });

  it.each<[string, unknown]>([
    ["an empty task list", { taskIds: [] }],
    ["a non-string id", { taskIds: ["task-1", 7] }],
    ["an empty id", { taskIds: [""] }],
    ["an id past 512", { taskIds: ["x".repeat(513)] }],
    ["an id with a NUL", { taskIds: ["a\0b"] }],
    ["no task list", {}],
    ["a task list that is not an array", { taskIds: "task-1" }],
    ["a report that is not an object", ["task-1"]],
    ["a null report", null],
  ])("reads a turn start whose report has %s as corrupt and refuses to append it", (_name, report) => {
    const { store, log } = setup();
    const body = { type: "turn.started", report };
    expect(() => store.append("c", "t", body as unknown as EventPayload)).toThrow("Invalid conversation event");
    writeFileSync(log, line(1, body));
    expect(() => store.read("c")).toThrow("Invalid conversation event");
  });
});

describe("toSee and task.done", () => {
  const history = (...payloads: EventPayload[]): ConversationEvent[] =>
    payloads.map((payload, i) => ({ ...payload, v: 1, conversationId: "c", seq: i + 1, turnId: "t1", at: "2026-11-28T00:00:00.000Z" }));
  const lastToSee = (events: readonly ConversationEvent[]) => [...events].reverse().find(toSee)?.seq ?? 0;

  it("a task record written after a seen turn end leaves the turn end as the last to see", () => {
    const events = history({ type: "user.message", text: "Go", anchors: [] }, { type: "turn.started" }, { type: "turn.done" },
      { type: "task.done", taskId: "a", description: "Read notes", kind: "agent", status: "completed" });
    expect(toSee(events.at(-1)!)).toBe(false);
    expect(lastToSee(events)).toBe(3);
  });
});

describe("the Agent tool's activity carries its call id", () => {
  const assistant = (content: Record<string, unknown>[]) => ({ type: "assistant", message: { id: "m1", content } });
  const agent = { type: "tool_use", id: "toolu_agent", name: "Agent", input: { description: "Read notes", subagent_type: "Explore", prompt: "Read it." } };

  it("matches the task's tool_use_id, and is not taken for an edit", () => {
    const first = normalizeClaude(initialTransport(), assistant([agent]), "/r");
    expect(first.events).toEqual([{ type: "activity", kind: "other", summary: "Read notes", callId: "toolu_agent" }]);
    expect(first.state.claudeEdits).toBeUndefined();
    const result = normalizeClaude(first.state, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_agent", content: "done" }] }, tool_use_result: { structuredPatch: [] } }, "/r");
    expect(result.events).toEqual([]);
  });

  it("another non-edit tool still has none", () => {
    const { events } = normalizeClaude(initialTransport(), assistant([{ type: "tool_use", id: "toolu_bash", name: "Bash", input: { command: "ls" } }, { type: "tool_use", id: "toolu_read", name: "Read", input: { file_path: "/r/a.txt" } }]), "/r");
    expect(events.map(e => (e as { callId?: string }).callId)).toEqual([undefined, undefined]);
  });

  it("an id the store would refuse is dropped, as an edit's is", () => {
    const { events } = normalizeClaude(initialTransport(), assistant([{ ...agent, id: "x".repeat(513) }]), "/r");
    expect(events[0]).not.toHaveProperty("callId");
  });
});
