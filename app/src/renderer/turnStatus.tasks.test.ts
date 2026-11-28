import { describe, expect, test } from "vitest";
import type { ConversationEvent, LiveTask, StageSignal, TasksSignal, TurnStage } from "../main/conversation/types";
import { threadItems } from "./threadItems";
import { activityRun, nextAnnouncement, newerTasks, settle, statusKey, subagentWait, threadTurn, turnAnnouncement, turnOf, turnStatus, turnText, type TurnStatus } from "./turnStatus";
import { backgroundText, endedFacts, expandedFacts, liveFacts, reportText, taskEndAnnouncement, taskName, toolUsesText } from "./taskView";

const ROOT = "/Users/ada/code/doan";
let seq = 0;
const ev = (turnId: string, payload: Record<string, unknown>): ConversationEvent => ({ v: 1, conversationId: "c1", seq: ++seq, turnId, at: "2026-11-06T10:00:00.000Z", ...payload } as ConversationEvent);
const turn = (id: string) => [ev(id, { type: "user.message", text: "Fix the header", anchors: [] }), ev(id, { type: "turn.started" })];
const agent = (turnId: string, callId: string, summary = "Explore") => ev(turnId, { type: "activity", kind: "other", summary, callId });
// An undefined in the patch drops that field.
const task = (patch: { [K in keyof LiveTask]?: LiveTask[K] | undefined } = {}): LiveTask => Object.fromEntries(Object.entries({ taskId: "k1", toolUseId: "tool-1", description: "Explore the settings screens", kind: "agent", subagentType: "Explore", startedAt: 0, backgrounded: false, turnId: "t1", ...patch }).filter(([, value]) => value !== undefined)) as unknown as LiveTask;
const signal = (turnId: string, stage: TurnStage, at: number): StageSignal => ({ conversationId: "c1", turnId, seq: at, rev: at, stage });
const statusOf = (events: ConversationEvent[], tasks: readonly LiveTask[], stage: StageSignal | null = null) => {
  const turnInfo = turnOf(events, true)!;
  return turnStatus(threadItems(events, ROOT, true), turnInfo, stage, ROOT, false, subagentWait(events, turnInfo.turnId, tasks));
};

describe("lastSeq", () => {
  test("a task record does not age the turn's stage, as canvas.drawn and activity.result do not", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "read", path: "a.ts", summary: "Read" })];
    const before = turnOf(events, true)!.lastSeq;
    events.push(ev("t1", { type: "task.done", taskId: "b1", kind: "command", description: "", status: "completed" }));
    expect(turnOf(events, true)!.lastSeq).toBe(before);
  });
});

describe("a row drawn after the main agent's last activity", () => {
  const command = (turnId: string, taskId: string) => ev(turnId, { type: "task.done", taskId, kind: "command", description: "", status: "completed" });
  test("does not hide its streaming reply or its running tool; the running row stays the step's", () => {
    seq = 0;
    const replying = [...turn("t1"), ev("t1", { type: "message.delta", messageId: "m1", text: "Looking" }), command("t1", "b1"), ev("t1", { type: "message.delta", messageId: "m1", text: " now" })];
    expect(statusOf(replying, [])).toEqual({ kind: "reply" });
    seq = 0;
    const reading = [...turn("t1"), ev("t1", { type: "activity", kind: "read", path: "a.ts", summary: "Read" }), command("t1", "b1")];
    const status = statusOf(reading, []);
    expect(status).toMatchObject({ kind: "tool", text: "Reading a.ts" });
    const rows = activityRun(threadItems(reading, ROOT, true), status, null);
    expect(rows.find(item => item.kind === "activity")).toMatchObject({ running: true, head: "Reading a.ts" });
  });
});

describe("waiting on subagents", () => {
  test("Claude: while the running tool is the Agent call of a running foreground subagent, the stage counts that turn's subagents", () => {
    seq = 0;
    const events = [...turn("t1"), agent("t1", "tool-1"), agent("t1", "tool-2")];
    const tasks = [task(), task({ taskId: "k2", toolUseId: "tool-2" })];
    expect(statusOf(events, tasks)).toEqual({ kind: "subagents", count: 2 });
    // Without its task the Agent call reads as today.
    expect(statusOf(events, [])).toMatchObject({ kind: "tool", text: "Explore" });
  });

  test("a later tool of the main agent, thinking or a reply shows as today", () => {
    seq = 0;
    const events = [...turn("t1"), agent("t1", "tool-1"), ev("t1", { type: "activity", kind: "read", path: "a.ts", summary: "Read" })];
    expect(statusOf(events, [task()])).toMatchObject({ kind: "tool", text: "Reading a.ts" });
    seq = 0;
    const thinking = [...turn("t1"), agent("t1", "tool-1")];
    expect(statusOf(thinking, [task()], signal("t1", { kind: "thinking" }, seq))).toEqual({ kind: "thinking" });
    thinking.push(ev("t1", { type: "message.delta", messageId: "m1", text: "Still" }));
    expect(statusOf(thinking, [task()])).toEqual({ kind: "reply" });
  });

  test("one of two parallel subagents ended: its row replaced the last step and the stage still waits on the other", () => {
    seq = 0;
    const events = [...turn("t1"), agent("t1", "tool-1"), agent("t1", "tool-2"),
      ev("t1", { type: "task.done", taskId: "k2", toolUseId: "tool-2", kind: "agent", description: "Run", status: "completed" })];
    expect(statusOf(events, [task()])).toEqual({ kind: "subagents", count: 1 });
  });

  test("a backgrounded subagent never makes the turn wait: the main agent goes on", () => {
    seq = 0;
    const events = [...turn("t1"), agent("t1", "tool-1")];
    expect(statusOf(events, [task({ backgrounded: true })], signal("t1", { kind: "general" }, seq))).toEqual({ kind: "general" });
  });

  test("N counts only running subagents this turn started; commands and another turn's tasks are not counted", () => {
    seq = 0;
    const events = [...turn("t1"), agent("t1", "tool-1")];
    const tasks = [task(), task({ taskId: "k0", toolUseId: "tool-0", turnId: "t0", backgrounded: true }), task({ taskId: "b1", toolUseId: undefined, kind: "command", backgrounded: true }),
      task({ taskId: "k3", toolUseId: "tool-3", backgrounded: true })];
    expect(statusOf(events, tasks)).toEqual({ kind: "subagents", count: 2 });
  });

  test("Codex: while its subagents run and no step of its own runs, the general stage waits on them", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "command", summary: "" })];
    const codex = [task({ taskId: "th-1", toolUseId: undefined, description: "colors", subagentType: undefined })];
    expect(statusOf(events, codex, signal("t1", { kind: "general" }, seq))).toEqual({ kind: "subagents", count: 1 });
    expect(statusOf(events, codex, signal("t1", { kind: "tool", activity: "read", summary: "Reading files" }, seq))).toMatchObject({ kind: "tool" });
  });

  test("threadTurn reads the waiting stage from the tasks it is given", () => {
    seq = 0;
    const events = [...turn("t1"), agent("t1", "tool-1")];
    const items = threadItems(events, ROOT, true);
    expect(threadTurn(events, items, true, null, ROOT, false, undefined, [task()])?.status).toEqual({ kind: "subagents", count: 1 });
    expect(threadTurn(events, items, true, null, ROOT)?.status).toMatchObject({ kind: "tool" });
  });

  test("the words: the count on screen, none for the screen reader, so a count change is not read again", () => {
    const one: TurnStatus = { kind: "subagents", count: 1 }, two: TurnStatus = { kind: "subagents", count: 2 };
    expect(turnText(one, "Claude Code")).toBe("Claude Code is waiting on 1 subagent");
    expect(turnText(two, "Codex")).toBe("Codex is waiting on 2 subagents");
    expect(turnAnnouncement(one, "Claude Code")).toBe("Claude Code is waiting on subagents");
    expect(turnAnnouncement(two, "Claude Code")).toBe(turnAnnouncement(one, "Claude Code"));
    expect(statusKey(one)).not.toBe(statusKey(two));
    // A count change settles like any other stage change.
    const shown = settle(null, one, 0);
    expect(settle(shown, two, 10)).toMatchObject({ shown: one, pending: two });
  });
});

describe("newerTasks", () => {
  const set = (rev: number, tasks: LiveTask[] = []): TasksSignal => ({ conversationId: "c1", rev, tasks });
  test("the higher rev wins in any order, across turns; an equal rev keeps the held one", () => {
    const held = set(5, [task()]);
    expect(newerTasks(null, held)).toBe(held);
    expect(newerTasks(held, set(4))).toBe(held);
    expect(newerTasks(held, set(5))).toBe(held);
    const empty = set(6);
    expect(newerTasks(held, empty)).toBe(empty);
  });
});

describe("screen reader on task ends", () => {
  const ended = (description: string, status: "completed" | "failed" | "stopped", kind: "agent" | "command" = "agent") => ({ kind, description, status });
  test("one end names the task and its result; a command by its kind", () => {
    expect(taskEndAnnouncement([ended("Explore the settings screens", "completed")])).toBe("Explore the settings screens finished.");
    expect(taskEndAnnouncement([ended("Run the header tests", "failed")])).toBe("Run the header tests failed.");
    expect(taskEndAnnouncement([ended("Explore the settings screens", "stopped")])).toBe("Explore the settings screens stopped.");
    expect(taskEndAnnouncement([ended("", "completed", "command")])).toBe("Background command finished.");
  });

  test("several ends in one render are one sentence: one status counted, mixed listed as finished, failed, stopped", () => {
    expect(taskEndAnnouncement([ended("a", "completed"), ended("b", "completed")])).toBe("2 tasks finished.");
    expect(taskEndAnnouncement([ended("a", "failed"), ended("b", "completed")])).toBe("2 tasks ended: 1 finished, 1 failed.");
    expect(taskEndAnnouncement([ended("a", "stopped"), ended("b", "completed"), ended("c", "stopped")])).toBe("3 tasks ended: 1 finished, 2 stopped.");
  });

  test("the status region: a phase change wins over ends in the same render; ends show while the phase stays; nothing new keeps the text", () => {
    const working = { key: "Claude Code is working", text: "Claude Code is working" };
    let shown = nextAnnouncement(null, working, null);
    expect(shown).toMatchObject(working);
    shown = nextAnnouncement(shown, working, { id: "ends:k1", text: "Explore finished." });
    expect(shown.text).toBe("Explore finished.");
    expect(nextAnnouncement(shown, working, null)).toBe(shown);
    const line = { key: "background", text: "2 background tasks are still running." };
    shown = nextAnnouncement(shown, line, { id: "ends:k2", text: "Run failed." });
    expect(shown).toMatchObject(line);
    // The line's count changes as tasks end, but the line is read once, as it appears; only the end is read then.
    shown = nextAnnouncement(shown, { key: "background", text: "1 background task is still running." }, { id: "ends:k2", text: "Run failed." });
    expect(shown.text).toBe("Run failed.");
    expect(nextAnnouncement(shown, { key: "background", text: "1 background task is still running." }, null)).toBe(shown);
    // Another task's end with the same sentence is a new announcement.
    const again = nextAnnouncement(shown, { key: "background", text: "1 background task is still running." }, { id: "ends:k3", text: "Run failed." });
    expect(again).not.toBe(shown);
    expect(again.id).not.toBe(shown.id);
  });
});

describe("task facts", () => {
  test("the name: a command by its kind, an agent by its description", () => {
    expect(taskName({ kind: "command", description: "" })).toBe("Background command");
    expect(taskName({ kind: "agent", description: "colors" })).toBe("colors");
    expect(taskName({ kind: "agent", description: "" })).toBe("Subagent");
    expect(toolUsesText(1)).toBe("1 tool use");
    expect(toolUsesText(0)).toBe("0 tool uses");
    expect(toolUsesText(14)).toBe("14 tool uses");
  });

  test("a task indicator: type, tool uses, time on the screen clock and the current tool; unknown values are absent, never 0", () => {
    expect(liveFacts(task({ toolUses: 3, tool: "Read", startedAt: 1000 }), 25_000)).toEqual({ type: "Explore", count: "3 tool uses", time: "24s", tool: "Read" });
    expect(liveFacts(task({ toolUses: 0, startedAt: 0 }), 60_000)).toEqual({ type: "Explore", count: "0 tool uses", time: "1m 0s" });
    expect(liveFacts(task({ kind: "command", description: "", subagentType: undefined, startedAt: 0 }), 65_000)).toEqual({ time: "1m 5s" });
    expect(liveFacts(task({ description: "colors", subagentType: undefined, startedAt: 0 }), 22_000)).toEqual({ time: "22s" });
  });

  test("an ended row: Failed and Stopped say so, Done is the icon alone; no tool; the time only when known", () => {
    const base = { taskId: "k1", kind: "agent" as const, description: "Run the header tests", subagentType: "general-purpose" };
    expect(endedFacts({ ...base, status: "completed", toolUses: 4, durationMs: 31_000 })).toEqual({ type: "general-purpose", count: "4 tool uses", time: "31s" });
    expect(endedFacts({ ...base, status: "failed", toolUses: 5, durationMs: 64_000 })).toEqual({ state: "Failed", type: "general-purpose", count: "5 tool uses", time: "1m 4s" });
    expect(endedFacts({ taskId: "x", kind: "agent", description: "colors", status: "stopped" })).toEqual({ state: "Stopped" });
  });

  test("the expanded row lists every known fact: Task or, for Codex, Name; Type; Tool uses; Time; Result", () => {
    expect(expandedFacts({ taskId: "k1", kind: "agent", description: "Explore the settings screens", subagentType: "Explore", status: "completed", toolUses: 14, durationMs: 201_000 }, "claude")).toEqual([
      { label: "Task", value: "Explore the settings screens" }, { label: "Type", value: "Explore subagent" }, { label: "Tool uses", value: "14" }, { label: "Time", value: "3m 21s" }, { label: "Result", value: "Done" }]);
    expect(expandedFacts({ taskId: "b1", kind: "command", description: "", status: "failed", durationMs: 120_000 }, "claude")).toEqual([
      { label: "Task", value: "Background command" }, { label: "Type", value: "Command" }, { label: "Time", value: "2m 0s" }, { label: "Result", value: "Failed" }]);
    expect(expandedFacts({ taskId: "th-1", kind: "agent", description: "colors", status: "stopped" }, "codex")).toEqual([
      { label: "Name", value: "colors" }, { label: "Type", value: "Subagent" }, { label: "Result", value: "Stopped" }]);
  });

  test("the report marker and the background line's sentence", () => {
    expect(reportText({ kind: "agent", description: "Explore the settings screens", status: "completed" })).toBe("Explore the settings screens finished");
    expect(reportText({ kind: "agent", description: "Run the header tests", status: "failed" })).toBe("Run the header tests failed");
    expect(reportText({ kind: "command", description: "", status: "stopped" })).toBe("Background command stopped");
    expect(backgroundText(1, "Claude Code")).toBe("1 background task is still running. Claude Code reports when it finishes.");
    expect(backgroundText(2, "Claude Code")).toBe("2 background tasks are still running. Claude Code reports when they finish.");
    expect(backgroundText(0, "Claude Code")).toBe("Background work is still running. Claude Code reports when it finishes.");
  });
});
