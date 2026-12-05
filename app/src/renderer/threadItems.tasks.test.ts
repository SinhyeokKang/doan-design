import { describe, expect, test } from "vitest";
import type { ConversationEvent } from "../main/conversation/types";
import { threadItems, type ThreadItem } from "./threadItems";

// Ended subagent and background-command rows (task.done) in the thread: where they go, what they replace, and the
// marker a report turn opens with.

const ROOT = "/Users/ada/code/doan";
let seq = 0;
const ev = (turnId: string, payload: Record<string, unknown>): ConversationEvent => ({ v: 1, conversationId: "c1", seq: ++seq, turnId, at: "2026-11-01T00:00:00Z", ...payload } as ConversationEvent);
const turn = (id: string, text = "Fix the header") => [ev(id, { type: "user.message", text, anchors: [] }), ev(id, { type: "turn.started" })];
const read = (turnId: string, path: string) => ev(turnId, { type: "activity", kind: "read", path, summary: "Read" });
const agent = (turnId: string, callId: string, summary: string) => ev(turnId, { type: "activity", kind: "other", summary, callId });
const done = (turnId: string, task: Record<string, unknown>) => ev(turnId, { type: "task.done", kind: "agent", status: "completed", description: "", ...task });
const shape = (items: readonly ThreadItem[]) => items.map(item => item.kind === "activity" ? `activity:${item.steps.map(step => step.verb).join("|")}`
  : item.kind === "task" ? `task:${item.task.taskId}:${item.task.status}` : item.kind === "report" ? `report:${item.task.description}:${item.task.status}` : item.kind);

describe("ended task rows", () => {
  test("a record replaces its Agent step by call id and breaks the step group there", () => {
    seq = 0;
    const events = [...turn("t1"), read("t1", "a.ts"), agent("t1", "tool-1", "Explore the settings screens"), read("t1", "b.ts"),
      done("t1", { taskId: "k1", toolUseId: "tool-1", description: "Explore the settings screens", subagentType: "Explore", toolUses: 14, durationMs: 201_000 }),
      ev("t1", { type: "turn.done" })];
    const items = threadItems(events, ROOT, true);
    expect(shape(items)).toEqual(["user", "activity:Read", "task:k1:completed", "activity:Read", "noReply"]);
    expect(items[2]).toEqual({ kind: "task", key: "Tt1:k1", seq: 6, task: { taskId: "k1", kind: "agent", description: "Explore the settings screens", subagentType: "Explore", status: "completed", toolUses: 14, durationMs: 201_000 } });
    // Each group counts only its own steps.
    expect(items[1]).toMatchObject({ head: "Read a.ts" });
    expect(items[3]).toMatchObject({ head: "Read b.ts" });
  });

  test("an Agent call without a record stays a step, also after a restart while it ran", () => {
    seq = 0;
    const events = [...turn("t1"), read("t1", "a.ts"), agent("t1", "tool-1", "Explore the settings screens"), agent("t1", "tool-2", "Run the header tests")];
    expect(shape(threadItems(events, ROOT, true))).toEqual(["user", "activity:Read|Explore the settings screens|Run the header tests"]);
    // The app quit while both ran: no record, the folded turn keeps them as steps.
    expect(shape(threadItems(events, ROOT, false))).toEqual(["user", "activity:Read|Explore the settings screens|Run the header tests", "end"]);
  });

  test("after a restart a recorded task comes back in its place and an unrecorded one stays a step", () => {
    seq = 0;
    const events = [...turn("t1"), agent("t1", "tool-1", "Explore the settings screens"), agent("t1", "tool-2", "Run the header tests"),
      ev("t1", { type: "message.done", messageId: "m1", text: "Two agents are on it." }), ev("t1", { type: "turn.done" }),
      done("t1", { taskId: "k1", toolUseId: "tool-1", description: "Explore the settings screens" })];
    expect(shape(threadItems(events, ROOT, false))).toEqual(["user", "task:k1:completed", "activity:Run the header tests", "agent"]);
  });

  test("records written after the turn's end, in either order, still replace their steps", () => {
    seq = 0;
    const events = [...turn("t1"), agent("t1", "tool-1", "Explore"), agent("t1", "tool-2", "Run"), ev("t1", { type: "turn.done" }),
      done("t1", { taskId: "k2", toolUseId: "tool-2", description: "Run", status: "failed" }),
      done("t1", { taskId: "k1", toolUseId: "tool-1", description: "Explore", status: "stopped" })];
    const items = threadItems(events, ROOT, true);
    expect(shape(items)).toEqual(["user", "task:k1:stopped", "task:k2:failed", "noReply"]);
  });

  test("a record only matches an Agent call of its own turn", () => {
    seq = 0;
    const events = [...turn("t1"), agent("t1", "tool-1", "Explore"), ev("t1", { type: "turn.done" }), ...turn("t2"), agent("t2", "tool-1", "Explore again"),
      done("t2", { taskId: "k9", toolUseId: "tool-1", description: "Explore again" }), ev("t2", { type: "turn.done" })];
    expect(shape(threadItems(events, ROOT, true))).toEqual(["user", "activity:Explore", "noReply", "user", "task:k9:completed", "noReply"]);
  });

  test("a command row (no Agent call) ending in its turn goes where its record is, between the steps", () => {
    seq = 0;
    const events = [...turn("t1"), read("t1", "a.ts"), done("t1", { taskId: "b1", kind: "command" }), read("t1", "b.ts"), ev("t1", { type: "turn.done" })];
    expect(shape(threadItems(events, ROOT, true))).toEqual(["user", "activity:Read", "task:b1:completed", "activity:Read", "noReply"]);
  });

  test("a command row recorded after its turn ended goes after that turn's last step or row, not at the thread's end", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "command", summary: "" }), ev("t1", { type: "message.done", messageId: "m1", text: "The watcher is running." }),
      ev("t1", { type: "turn.done" }), ...turn("t2", "Now the footer"), ev("t2", { type: "message.done", messageId: "m1", text: "Done." }),
      done("t1", { taskId: "b1", kind: "command", durationMs: 120_000 }), ev("t2", { type: "turn.done" })];
    expect(shape(threadItems(events, ROOT, true))).toEqual(["user", "activity:Ran a command", "task:b1:completed", "agent", "user", "agent"]);
  });

  test("a late command row of a turn with no steps goes after that turn's first item", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "message.done", messageId: "m1", text: "On it." }), ev("t1", { type: "turn.done" }),
      done("t1", { taskId: "b1", kind: "command" })];
    expect(shape(threadItems(events, ROOT, true))).toEqual(["user", "task:b1:completed", "agent"]);
  });

  test("a record without a duration runs from the start this window saw to the record's time; the record's own wins", () => {
    seq = 0;
    const start = Date.parse("2026-11-01T00:00:00Z");
    const events = [...turn("t1"), { ...done("t1", { taskId: "x1", description: "colors" }), at: "2026-11-01T00:00:22Z" }, done("t1", { taskId: "x2", description: "fonts", durationMs: 5000 })];
    const starts = new Map([["x1", start], ["x2", start - 60_000]]);
    const tasks = threadItems(events, ROOT, true, undefined, starts).filter(item => item.kind === "task");
    expect(tasks.map(item => item.kind === "task" && item.task.durationMs)).toEqual([22_000, 5000]);
    // No start seen: no time, never one made up.
    expect(threadItems(events, ROOT, true).find(item => item.kind === "task")).not.toHaveProperty("task.durationMs");
  });

  test("a second record of the same task is ignored", () => {
    seq = 0;
    const events = [...turn("t1"), agent("t1", "tool-1", "Explore"), done("t1", { taskId: "k1", toolUseId: "tool-1", description: "Explore" }),
      done("t1", { taskId: "k1", toolUseId: "tool-1", description: "Explore", status: "stopped" })];
    expect(shape(threadItems(events, ROOT, true))).toEqual(["user", "task:k1:completed"]);
  });
});

describe("report turns", () => {
  test("a report turn opens with a marker per task by its status, no person bubble, and no crash fold of the turn before", () => {
    seq = 0;
    const events = [...turn("t1"), agent("t1", "tool-1", "Explore the settings screens"), agent("t1", "tool-2", "Run the header tests"),
      ev("t1", { type: "message.done", messageId: "m1", text: "Two agents are on it." }), ev("t1", { type: "turn.done" }),
      done("t1", { taskId: "k1", toolUseId: "tool-1", description: "Explore the settings screens" }),
      ev("r1", { type: "turn.started", report: { taskIds: ["k1"] } }), ev("r1", { type: "message.done", messageId: "m1", text: "The header wraps." }), ev("r1", { type: "turn.done" }),
      done("t1", { taskId: "k2", toolUseId: "tool-2", description: "Run the header tests", status: "failed" }),
      ev("r2", { type: "turn.started", report: { taskIds: ["k2"] } }), ev("r2", { type: "message.done", messageId: "m1", text: "Two snapshots differ." })];
    const items = threadItems(events, ROOT, true);
    expect(shape(items)).toEqual(["user", "task:k1:completed", "task:k2:failed", "agent", "report:Explore the settings screens:completed", "agent", "report:Run the header tests:failed", "agent"]);
    expect(items[4]).toEqual({ kind: "report", key: "rr1:k1", task: { kind: "agent", description: "Explore the settings screens", status: "completed" } });
  });

  test("the marker comes from the record even when it is written after the report turn started; a stopped command is named by its kind", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "turn.done" }), ev("r1", { type: "turn.started", report: { taskIds: ["b1", "unknown"] } }),
      done("t1", { taskId: "b1", kind: "command", status: "stopped" })];
    const items = threadItems(events, ROOT, true);
    expect(items.filter(item => item.kind === "report")).toEqual([{ kind: "report", key: "rr1:b1", task: { kind: "command", description: "", status: "stopped" } }]);
  });

  test("a report turn that fails ends after its marker", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "turn.done" }), done("t1", { taskId: "k1", description: "Explore" }),
      ev("r1", { type: "turn.started", report: { taskIds: ["k1"] } }), ev("r1", { type: "turn.failed", code: "unknown" })];
    expect(shape(threadItems(events, ROOT, true)).slice(-2)).toEqual(["report:Explore:completed", "end"]);
  });
});
