import { describe, expect, it } from "vitest";
import { claudeTaskFrame, codexTaskFrame, dropOpenTasks, initialTasks, liveTasks, stopOpenTasks, topLevelAlive, type TaskState } from "./tasks";
import type { TaskDone } from "./types";
import captured from "./fixtures/claude-tasks.json";

type Frame = Record<string, unknown>;
const started = (id: string, o: Frame = {}): Frame => ({
  type: "system", subtype: "task_started", task_id: id, tool_use_id: `tool-${id}`, description: `Desc ${id}`, task_type: "local_agent",
  subagent_type: "Explore", is_backgrounded: false, session_id: "s", ...o,
});
const progress = (id: string, tools: number, o: Frame = {}): Frame => ({
  type: "system", subtype: "task_progress", task_id: id, tool_use_id: `tool-${id}`, description: "Reading a.txt",
  usage: { total_tokens: 10, tool_uses: tools, duration_ms: 100 * tools }, last_tool_name: "Read", session_id: "s", ...o,
});
const updated = (id: string, patch: Frame, o: Frame = {}): Frame => ({ type: "system", subtype: "task_updated", task_id: id, patch, session_id: "s", ...o });
const notified = (id: string, status: string, o: Frame = {}): Frame => ({
  type: "system", subtype: "task_notification", task_id: id, tool_use_id: `tool-${id}`, status, output_file: "/tmp/out", summary: "The subagent's result",
  usage: { total_tokens: 99, tool_uses: 3, duration_ms: 4200 }, session_id: "s", ...o,
});
const entry = (id: string, o: Frame = {}): Frame => ({ task_id: id, task_type: "local_agent", description: `Desc ${id}`, ...o });
const level = (...tasks: Frame[]): Frame => ({ type: "system", subtype: "background_tasks_changed", tasks, session_id: "s" });

// Folds Claude frames through the reducer; every frame here is a task frame.
function run(frames: readonly Frame[], state: TaskState = initialTasks(), turnId = "t1", now = 1000): { state: TaskState; done: TaskDone[] } {
  const done: TaskDone[] = [];
  for (const raw of frames) {
    const step = claudeTaskFrame(state, raw, { turnId, now });
    expect(step, JSON.stringify(raw)).not.toBeNull();
    state = step!.state; done.push(...step!.done.map(ended => ended.event));
  }
  return { state, done };
}

describe("Claude task reducer", () => {
  it("a foreground subagent: a row from its start, numbers from progress, one record from its notification", () => {
    const a = run([started("a"), progress("a", 1), progress("a", 2, { last_tool_name: "Bash" })]);
    expect(liveTasks(a.state)).toEqual([{ taskId: "a", toolUseId: "tool-a", description: "Desc a", kind: "agent", subagentType: "Explore", toolUses: 2, tool: "Bash", startedAt: 1000, backgrounded: false, turnId: "t1" }]);
    const b = run([updated("a", { status: "completed", end_time: 5 }), notified("a", "completed")], a.state);
    expect(liveTasks(b.state)).toEqual([]);
    expect(b.done).toEqual([{ type: "task.done", taskId: "a", toolUseId: "tool-a", description: "Desc a", kind: "agent", subagentType: "Explore", status: "completed", toolUses: 3, durationMs: 4200 }]);
  });

  it("an unknown number stays absent, apart from zero", () => {
    expect(liveTasks(run([started("a")]).state)[0]).not.toHaveProperty("toolUses");
    expect(liveTasks(run([started("a"), progress("a", 0)]).state)[0]).toMatchObject({ toolUses: 0 });
    const { done } = run([started("a"), progress("a", 2), notified("a", "failed", { usage: undefined })]);
    expect(done).toEqual([expect.objectContaining({ status: "failed", toolUses: 2 })]);
    // A time the provider leaves out is main's own, start to end (the same now here).
    expect(done[0]!.durationMs).toBe(0);
  });

  it("parallel starts keep their start order and each ends with its own status, out of order", () => {
    const both = run([started("a"), started("b"), progress("b", 1), progress("a", 4)]);
    expect(liveTasks(both.state).map(t => [t.taskId, t.toolUses])).toEqual([["a", 4], ["b", 1]]);
    const first = run([updated("b", { status: "failed" }), notified("b", "failed", { usage: { total_tokens: 1, tool_uses: 1, duration_ms: 900 } })], both.state);
    expect(liveTasks(first.state).map(t => t.taskId)).toEqual(["a"]);
    const second = run([notified("a", "completed")], first.state);
    expect([...first.done, ...second.done].map(d => [d.taskId, d.status, d.toolUses, d.durationMs])).toEqual([["b", "failed", 1, 900], ["a", "completed", 3, 4200]]);
    expect(liveTasks(second.state)).toEqual([]);
  });

  it("the progress description is a step phrase and never replaces the task's description", () => {
    expect(liveTasks(run([started("a"), progress("a", 1, { description: "Running Wait 6 seconds" })]).state)[0]!.description).toBe("Desc a");
  });

  describe("level signal and task_* in either order give the same list", () => {
    const bg = { is_backgrounded: true };
    it("a background subagent: level first (as observed) or task_started first", () => {
      const levelFirst = run([level(entry("a")), started("a", bg), progress("a", 2)]);
      const startFirst = run([started("a", bg), level(entry("a")), progress("a", 2)]);
      expect(liveTasks(levelFirst.state)).toEqual(liveTasks(startFirst.state));
      expect(liveTasks(levelFirst.state)).toEqual([expect.objectContaining({ taskId: "a", description: "Desc a", backgrounded: true, toolUses: 2 })]);
    });
    it("a background command: level first or task_started first", () => {
      const levelFirst = run([level(entry("c", { task_type: "local_bash" })), started("c", { ...bg, task_type: "local_bash", subagent_type: undefined })]);
      const startFirst = run([started("c", { ...bg, task_type: "local_bash", subagent_type: undefined }), level(entry("c", { task_type: "local_bash" }))]);
      expect(liveTasks(levelFirst.state)).toEqual(liveTasks(startFirst.state));
      expect(liveTasks(levelFirst.state)).toEqual([expect.objectContaining({ taskId: "c", kind: "command", backgrounded: true })]);
    });
    // 2.1.332 ends with task_updated → task_notification → empty level; 2.1.284 sends the empty level 2-3 ms before them.
    it("the last end: notification before the empty level (2.1.332) or after it (2.1.284)", () => {
      const open = run([level(entry("a")), started("a", bg), progress("a", 2)]);
      const newer = run([updated("a", { status: "completed" }), notified("a", "completed"), level()], open.state);
      const older = run([level(), updated("a", { status: "completed" }), notified("a", "completed")], open.state);
      expect(older.done).toEqual(newer.done);
      expect(liveTasks(older.state)).toEqual(liveTasks(newer.state));
      expect(liveTasks(older.state)).toEqual([]);
    });
    it("leaving the level alone ends nothing: the row runs until its notification", () => {
      const open = run([level(entry("a")), started("a", bg), level()]);
      expect(liveTasks(open.state).map(t => t.taskId)).toEqual(["a"]);
      expect(open.done).toEqual([]);
      expect(topLevelAlive(open.state)).toBe(false);
    });
  });

  describe("late frames by run_id", () => {
    it("a frame naming an earlier run than the row's is dropped (2.1.332)", () => {
      const open = run([started("a", { run_id: "r2" }), progress("a", 5, { run_id: "r1" })]);
      expect(liveTasks(open.state)[0]).not.toHaveProperty("toolUses");
      const late = run([notified("a", "completed", { run_id: "r1" })], open.state);
      expect(late.done).toEqual([]);
      expect(liveTasks(late.state).map(t => t.taskId)).toEqual(["a"]);
      const own = run([progress("a", 1, { run_id: "r2" }), notified("a", "completed", { run_id: "r2" })], late.state);
      expect(own.done.map(d => d.taskId)).toEqual(["a"]);
    });
    it("a level entry naming an earlier run changes nothing", () => {
      const open = run([started("a", { run_id: "r2", is_backgrounded: false }), level(entry("a", { run_id: "r1", ambient: true }))]);
      expect(liveTasks(open.state).map(t => t.taskId)).toEqual(["a"]);
    });
    it("without run_id (2.1.284) nothing is filtered", () => {
      const { state } = run([started("a"), progress("a", 5), progress("a", 2)]);
      expect(liveTasks(state)[0]!.toolUses).toBe(2);
    });
  });

  it("a task ends once: a second notification and later frames of an ended task change nothing", () => {
    const first = run([started("a", { is_backgrounded: true }), notified("a", "stopped")]);
    const again = run([notified("a", "completed"), started("a", { is_backgrounded: true }), progress("a", 9), level(entry("a"))], first.state);
    expect(first.done.map(d => d.status)).toEqual(["stopped"]);
    expect(again.done).toEqual([]);
    expect(liveTasks(again.state)).toEqual([]);
  });

  it("a notification for a task never seen records nothing and keeps a late level entry from opening it", () => {
    const { state, done } = run([notified("x", "completed"), level(entry("x"))]);
    expect(done).toEqual([]);
    expect(liveTasks(state)).toEqual([]);
  });

  it("a status outside completed, failed and stopped ends the row without a record", () => {
    const { state, done } = run([started("a"), notified("a", "killed")]);
    expect(done).toEqual([]);
    expect(liveTasks(state)).toEqual([]);
  });

  it("an ambient task is never a row, a record or top-level work", () => {
    const open = run([level(entry("w", { ambient: true })), started("w", { is_backgrounded: true, ambient: true })]);
    expect(liveTasks(open.state)).toEqual([]);
    expect(topLevelAlive(open.state)).toBe(false);
    expect(run([notified("w", "completed")], open.state).done).toEqual([]);
  });

  it("an unknown task_type is not shown or recorded, but is top-level background work", () => {
    const open = run([level(entry("m", { task_type: "monitor" })), started("m", { task_type: "monitor", is_backgrounded: true })]);
    expect(liveTasks(open.state)).toEqual([]);
    expect(topLevelAlive(open.state)).toBe(true);
    expect(run([notified("m", "completed")], open.state).done).toEqual([]);
  });

  describe("work inside a subagent", () => {
    it("parent_task_id (2.1.332): no row and no record; it keeps the level but is not top-level work", () => {
      const open = run([started("a", { is_backgrounded: true }), level(entry("a")), started("c", { task_type: "local_bash", is_backgrounded: true, parent_task_id: "a" }), level(entry("a"), entry("c", { task_type: "local_bash", parent_task_id: "a" }))]);
      expect(liveTasks(open.state).map(t => t.taskId)).toEqual(["a"]);
      const subagentDone = run([notified("a", "completed"), level(entry("c", { task_type: "local_bash", parent_task_id: "a" }))], open.state);
      expect(liveTasks(subagentDone.state)).toEqual([]);
      expect(topLevelAlive(subagentDone.state)).toBe(false);
      expect(run([notified("c", "completed")], subagentDone.state).done).toEqual([]);
    });
    it("owned_by_subagent (2.1.284, no parent_task_id): hidden once its start says so, in either order", () => {
      const levelFirst = run([level(entry("d", { task_type: "local_bash" }))]);
      expect(topLevelAlive(levelFirst.state)).toBe(true);
      const owned = run([started("d", { task_type: "local_bash", is_backgrounded: true, owned_by_subagent: true })], levelFirst.state);
      expect(liveTasks(owned.state)).toEqual([]);
      expect(topLevelAlive(owned.state)).toBe(false);
      const startFirst = run([started("d", { task_type: "local_bash", is_backgrounded: true, owned_by_subagent: true }), level(entry("d", { task_type: "local_bash" }))]);
      expect(liveTasks(startFirst.state)).toEqual([]);
      expect(topLevelAlive(startFirst.state)).toBe(false);
      expect(run([notified("d", "completed")], owned.state).done).toEqual([]);
    });
  });

  describe("commands", () => {
    const bash = { task_type: "local_bash", subagent_type: undefined, description: "sleep 8 && echo SECRET" };
    it("a foreground command (past about 3 s) is no row; one moved to the background becomes one", () => {
      const fg = run([started("f", { ...bash, is_backgrounded: false })]);
      expect(liveTasks(fg.state)).toEqual([]);
      const moved = run([updated("f", { is_backgrounded: true })], fg.state);
      expect(liveTasks(moved.state)).toEqual([expect.objectContaining({ taskId: "f", kind: "command", backgrounded: true })]);
      expect(run([notified("f", "completed")], fg.state).done).toEqual([]);
    });
    it("a background command keeps neither its text nor its description, and has only main's time without usage", () => {
      const open = run([level(entry("g", { task_type: "local_bash", description: "sleep 8 && echo SECRET" })), started("g", { ...bash, is_backgrounded: true })]);
      expect(liveTasks(open.state)).toEqual([{ taskId: "g", toolUseId: "tool-g", description: "", kind: "command", startedAt: 1000, backgrounded: true, turnId: "t1" }]);
      const { done } = run([notified("g", "completed", { usage: undefined, summary: 'Background command "sleep 8 && echo SECRET" completed (exit code 0)' })], open.state);
      expect(done).toEqual([{ type: "task.done", taskId: "g", toolUseId: "tool-g", description: "", kind: "command", status: "completed", durationMs: 0 }]);
      expect(JSON.stringify(done)).not.toContain("SECRET");
    });
  });

  describe("text bounds", () => {
    it("an empty description stays empty", () => {
      expect(liveTasks(run([started("a", { description: "" })]).state)[0]!.description).toBe("");
      expect(liveTasks(run([started("a", { description: 7 })]).state)[0]!.description).toBe("");
    });
    it("a long description, subagent type and tool are escaped like other stored text and cut to 512", () => {
      const long = `\0${"x".repeat(600)}`;
      const { state, done } = run([started("a", { description: long, subagent_type: long }), progress("a", 1, { last_tool_name: long }), notified("a", "completed")]);
      const expected = `<U+0000>${"x".repeat(600)}`.slice(0, 512);
      expect(done[0]).toMatchObject({ description: expected, subagentType: expected });
      expect(liveTasks(run([started("a", { description: long }), progress("a", 1, { last_tool_name: long })]).state)[0]).toMatchObject({ description: expected, tool: expected });
      expect(state).toBeDefined();
    });
    it("an MCP tool shows its tool name alone, never the server's", () => {
      expect(liveTasks(run([started("a"), progress("a", 1, { last_tool_name: "mcp__doan-notion__search" })]).state)[0]!.tool).toBe("search");
    });
    it("an empty subagent type is left out", () => {
      expect(liveTasks(run([started("a", { subagent_type: "" })]).state)[0]).not.toHaveProperty("subagentType");
    });
  });

  it("a row keeps the turn and time it started in, and its record names that turn, while later frames come in a report turn", () => {
    const open = run([level(entry("a")), started("a", { is_backgrounded: true })], initialTasks(), "t1", 1000);
    expect(liveTasks(run([progress("a", 3)], open.state, "t2", 9000).state)[0]).toMatchObject({ turnId: "t1", startedAt: 1000 });
    const step = claudeTaskFrame(open.state, notified("a", "completed"), { turnId: "t2", now: 9000 })!;
    expect(step.done.map(ended => [ended.turnId, ended.event.taskId])).toEqual([["t1", "a"]]);
    expect(stopOpenTasks(run([started("b")], initialTasks(), "t3").state).done.map(ended => ended.turnId)).toEqual(["t3"]);
  });

  it("changed says whether the visible list changed", () => {
    let state = initialTasks();
    const step = (raw: Frame) => { const s = claudeTaskFrame(state, raw, { turnId: "t1", now: 1 })!; state = s.state; return s.changed; };
    expect(step(started("a"))).toBe(true);
    expect(step(progress("a", 1))).toBe(true);
    expect(step(progress("a", 1))).toBe(false);
    expect(step(started("h", { task_type: "monitor" }))).toBe(false);
    expect(step(level(entry("h", { task_type: "monitor" })))).toBe(false);
    expect(step(notified("a", "completed"))).toBe(true);
  });

  it("returns null for a frame that is not a task frame", () => {
    for (const raw of [{ type: "system", subtype: "init" }, { type: "assistant", message: { content: [] } }, null, "x", { type: "result" }]) {
      expect(claudeTaskFrame(initialTasks(), raw, { turnId: "t1", now: 1 })).toBeNull();
    }
  });

  describe("tasks ending without a notification", () => {
    const open = () => run([started("a"), progress("a", 2), started("b", { is_backgrounded: true }), level(entry("b")), started("c", { task_type: "local_bash", is_backgrounded: true, parent_task_id: "b" })]);
    it("Doan stopped it: every open row is recorded as stopped, with the numbers it had and no duration", () => {
      const { state } = open();
      const step = stopOpenTasks(state);
      expect(step.done.map(ended => ended.event)).toEqual([
        { type: "task.done", taskId: "a", toolUseId: "tool-a", description: "Desc a", kind: "agent", subagentType: "Explore", status: "stopped", toolUses: 2 },
        { type: "task.done", taskId: "b", toolUseId: "tool-b", description: "Desc b", kind: "agent", subagentType: "Explore", status: "stopped" },
      ]);
      expect(step.changed).toBe(true);
      expect(liveTasks(step.state)).toEqual([]);
      expect(topLevelAlive(step.state)).toBe(false);
      expect(run([notified("a", "completed"), notified("b", "stopped")], step.state).done).toEqual([]);
    });
    it("any other end: every open row goes, with no record", () => {
      const { state } = open();
      const step = dropOpenTasks(state);
      expect(step.done).toEqual([]);
      expect(step.changed).toBe(true);
      expect(liveTasks(step.state)).toEqual([]);
      expect(topLevelAlive(step.state)).toBe(false);
      expect(run([notified("a", "completed")], step.state).done).toEqual([]);
    });
    it("with nothing open, neither changes anything", () => {
      expect(stopOpenTasks(initialTasks())).toMatchObject({ done: [], changed: false });
      expect(dropOpenTasks(initialTasks())).toMatchObject({ done: [], changed: false });
    });
  });
});

// Frame orders from the batch A review (R-A), each fed to the reducer as written.
describe("review round 1 frame orders", () => {
  const bg = { is_backgrounded: true };
  describe("a late or ended level entry never flips topLevelAlive", () => {
    it("a level naming an earlier run keeps the task's last valid entry", () => {
      const levelOnly = run([level(entry("a", { run_id: "r2" })), level(entry("a", { run_id: "r1" }))]);
      expect(topLevelAlive(levelOnly.state)).toBe(true);
      const open = run([started("a", { ...bg, run_id: "r2" }), level(entry("a", { run_id: "r2" })), level(entry("a", { run_id: "r1" }))]);
      expect(liveTasks(open.state).map(t => t.taskId)).toEqual(["a"]);
      expect(topLevelAlive(open.state)).toBe(true);
    });
    it("a level that still holds an ended or dropped task does not count it", () => {
      const ended = run([started("a"), notified("a", "completed"), level(entry("a"))]);
      expect(liveTasks(ended.state)).toEqual([]);
      expect(topLevelAlive(ended.state)).toBe(false);
      const dropped = run([level(entry("b"))], dropOpenTasks(run([started("b", bg), level(entry("b"))]).state).state);
      expect(topLevelAlive(dropped.state)).toBe(false);
      const closing = run([started("c", bg), level(entry("c")), notified("c", "completed")]);
      expect(topLevelAlive(closing.state)).toBe(false);
    });
    it("a real empty level (2.1.284) still gives false while the row waits for its notification", () => {
      const open = run([started("a", bg), level(entry("a")), level()]);
      expect(topLevelAlive(open.state)).toBe(false);
      expect(liveTasks(open.state)).toHaveLength(1);
    });
  });

  it("a newer run's status-only patch moves the row to that run, so the older run's end is late", () => {
    const open = run([started("a", { run_id: "r1" }), updated("a", { status: "running" }, { run_id: "r2" })]);
    const stale = run([notified("a", "completed", { run_id: "r1" })], open.state);
    expect(stale.done).toEqual([]);
    expect(liveTasks(stale.state).map(t => t.taskId)).toEqual(["a"]);
    const real = run([notified("a", "failed", { run_id: "r2" })], stale.state);
    expect(real.done.map(d => [d.taskId, d.status])).toEqual([["a", "failed"]]);
  });

  describe("a task known ambient stays hidden in either order", () => {
    it("task_started ambient, then a level entry without the flag, then its notification", () => {
      const steps = [started("a", { ambient: true }), level(entry("a")), notified("a", "completed", { ambient: true })];
      const open = run(steps.slice(0, 2));
      expect(liveTasks(open.state)).toEqual([]);
      expect(topLevelAlive(open.state)).toBe(false);
      expect(run(steps.slice(2), open.state).done).toEqual([]);
    });
    it("a level entry first, then task_started ambient", () => {
      const open = run([level(entry("a")), started("a", { ambient: true })]);
      expect(liveTasks(open.state)).toEqual([]);
      expect(topLevelAlive(open.state)).toBe(false);
    });
    it("only the notification says ambient", () => {
      const open = run([started("a", bg), level(entry("a"))]);
      expect(run([notified("a", "completed", { ambient: true })], open.state).done).toEqual([]);
    });
  });

  it("a background command seen in the level stays a row when its registration says foreground, in either order", () => {
    const bash = { task_type: "local_bash", subagent_type: undefined, is_backgrounded: false };
    const levelFirst = run([level(entry("c", { task_type: "local_bash" })), started("c", bash)]);
    const startFirst = run([started("c", bash), level(entry("c", { task_type: "local_bash" }))]);
    expect(liveTasks(levelFirst.state)).toEqual(liveTasks(startFirst.state));
    expect(liveTasks(levelFirst.state)).toEqual([expect.objectContaining({ taskId: "c", kind: "command", backgrounded: true })]);
    const end = notified("c", "completed", { usage: undefined });
    expect(run([end], levelFirst.state).done).toEqual(run([end], startFirst.state).done);
    expect(run([end], levelFirst.state).done).toHaveLength(1);
  });

  // 2.1.284 names work inside a subagent only on its task_started, so its level entry can open a row first.
  it("Doan's stop records no task whose task_started never came", () => {
    const child = run([level(entry("a")), started("a", bg), level(entry("a"), entry("d", { task_type: "local_bash" }))]);
    expect(stopOpenTasks(child.state).done.map(ended => ended.event.taskId)).toEqual(["a"]);
  });
});

// Doan's stop at any point after a top-level task showed records it, where the level entry already tells it runs on the
// main thread (2.1.332+: entries carry run_id, and work inside a subagent carries parent_task_id).
describe("Doan's stop between a task's first level entry and its task_started", () => {
  const frames = (captured as Record<string, Frame[]>)["background-command"]!;
  const firstLevel = frames.findIndex(f => f.subtype === "background_tasks_changed");
  const start = frames.findIndex(f => f.subtype === "task_started");
  const stopAfter = (index: number) => {
    let state = initialTasks();
    for (const raw of frames.slice(0, index + 1)) state = claudeTaskFrame(state, raw, { turnId: "t1", now: 1 })?.state ?? state;
    return { shown: liveTasks(state).map(t => t.taskId), done: stopOpenTasks(state).done.map(ended => [ended.event.taskId, ended.event.kind, ended.event.status]) };
  };

  it("the 2.1.332 background command is recorded as stopped right after its first level entry, as right after its task_started", () => {
    expect(firstLevel).toBeLessThan(start);
    expect(stopAfter(firstLevel)).toEqual({ shown: ["btask0056"], done: [["btask0056", "command", "stopped"]] });
    expect(stopAfter(start)).toEqual({ shown: ["btask0056"], done: [["btask0056", "command", "stopped"]] });
  });

  it("a 2.1.332 level entry of work inside a subagent is still never recorded", () => {
    const { state } = run([started("a", { is_backgrounded: true, run_id: "r1" }), level(entry("a", { run_id: "r1" }), entry("c", { task_type: "local_bash", run_id: "r2", parent_task_id: "a" }))]);
    expect(stopOpenTasks(state).done.map(ended => ended.event.taskId)).toEqual(["a"]);
  });

  // Documented limit: a 2.1.284 entry has no run_id and no parent_task_id, so a top-level task stopped before its
  // task_started cannot be told from work inside a subagent and goes without a record.
  it("a 2.1.284 level entry stopped before its task_started goes without a record", () => {
    const { state } = run([level(entry("c", { task_type: "local_bash" }))]);
    expect(liveTasks(state).map(t => t.taskId)).toEqual(["c"]);
    expect(stopOpenTasks(state).done).toEqual([]);
  });
});

describe("Codex subagent reducer", () => {
  const at = { turnId: "t1", now: 2000, sessionId: "main" };
  const activity = (method: string, kind: string, o: Frame = {}, threadId = "main"): Frame => ({
    method, params: { threadId, turnId: "turn-1", item: { type: "subAgentActivity", id: kind === "started" ? "act-1" : `subagent-${kind}-1`, kind, agentThreadId: "agent-1", agentPath: "/root/colors", ...o } },
  });
  function fold(frames: readonly Frame[], state: TaskState = initialTasks()) {
    const done: TaskDone[] = [];
    for (const raw of frames) {
      const step = codexTaskFrame(state, raw, at);
      expect(step, JSON.stringify(raw)).not.toBeNull();
      state = step!.state; done.push(...step!.done.map(ended => ended.event));
    }
    return { state, done };
  }

  it("started → a row named by the agent path's last segment, with no tool count", () => {
    const { state } = fold([activity("item/started", "started"), activity("item/completed", "started")]);
    expect(liveTasks(state)).toEqual([{ taskId: "agent-1", description: "colors", kind: "agent", startedAt: 2000, backgrounded: false, turnId: "t1" }]);
  });

  it("completed → recorded once as completed, with no number or duration", () => {
    const open = fold([activity("item/started", "started")]);
    const ended = fold([activity("item/started", "completed"), activity("item/completed", "completed")], open.state);
    expect(ended.done).toEqual([{ type: "task.done", taskId: "agent-1", description: "colors", kind: "agent", status: "completed" }]);
    expect(liveTasks(ended.state)).toEqual([]);
  });

  it("interrupted → stopped", () => {
    const open = fold([activity("item/completed", "started")]);
    expect(fold([activity("item/completed", "interrupted")], open.state).done).toEqual([expect.objectContaining({ taskId: "agent-1", status: "stopped" })]);
  });

  it("interacted changes nothing, and an end of an agent never started records nothing", () => {
    const open = fold([activity("item/completed", "started"), activity("item/completed", "interacted")]);
    expect(liveTasks(open.state)).toHaveLength(1);
    expect(fold([activity("item/completed", "completed", { agentThreadId: "agent-9" })]).done).toEqual([]);
  });

  it("a long or odd agent path is bounded like other stored text", () => {
    const { state } = fold([activity("item/started", "started", { agentPath: `/root/${"\0".padEnd(600, "y")}` })]);
    expect(liveTasks(state)[0]!.description).toBe(`<U+0000>${"y".repeat(599)}`.slice(0, 512));
    expect(liveTasks(fold([activity("item/started", "started", { agentPath: "" })]).state)[0]!.description).toBe("");
  });

  it("returns null for another thread's item, another item type or another method", () => {
    expect(codexTaskFrame(initialTasks(), activity("item/started", "started", {}, "agent-1"), at)).toBeNull();
    expect(codexTaskFrame(initialTasks(), { method: "item/started", params: { threadId: "main", item: { type: "commandExecution", id: "x" } } }, at)).toBeNull();
    expect(codexTaskFrame(initialTasks(), { method: "turn/completed", params: { threadId: "main" } }, at)).toBeNull();
    expect(codexTaskFrame(initialTasks(), activity("item/started", "started", { agentThreadId: "" }), at)).toBeNull();
  });

  it("Doan's stop records an open Codex row as stopped", () => {
    const open = fold([activity("item/started", "started")]);
    expect(stopOpenTasks(open.state).done).toEqual([{ turnId: "t1", event: { type: "task.done", taskId: "agent-1", description: "colors", kind: "agent", status: "stopped" } }]);
  });
});

// The spawning turn of top-level work, read apart from what the thread shows: a hidden task type counts for the work's
// lifetime, and a report turn opens only for work a reportable turn started.
describe("top-level work by the turn that started it", () => {
  const bash = (id: string, o: Frame = {}): Frame => entry(id, { task_type: "local_bash", ...o });
  it("filters the live top-level work by its spawning turn, hidden task types included", () => {
    let state = run([level(entry("m1", { task_type: "monitor" }))], initialTasks(), "person").state;
    state = run([level(entry("m1", { task_type: "monitor" }), bash("b1"))], state, "agent").state;
    expect(liveTasks(state).map(t => t.taskId)).toEqual(["b1"]);
    expect(topLevelAlive(state)).toBe(true);
    expect(topLevelAlive(state, turn => turn === "person")).toBe(true);
    expect(topLevelAlive(state, turn => turn === "nobody")).toBe(false);
  });
  it("names each top-level task that ended with the turn that started it, hidden ones too, and never work inside a subagent", () => {
    let state = initialTasks();
    state = claudeTaskFrame(state, level(entry("m1", { task_type: "monitor" })), { turnId: "person", now: 1 })!.state;
    state = claudeTaskFrame(state, level(entry("m1", { task_type: "monitor" }), bash("b1")), { turnId: "agent", now: 2 })!.state;
    state = claudeTaskFrame(state, started("s1", { owned_by_subagent: true, task_type: "local_bash" }), { turnId: "person", now: 3 })!.state;
    const inner = claudeTaskFrame(state, notified("s1", "completed", { owned_by_subagent: true }), { turnId: "person", now: 4 })!;
    expect(inner.finished ?? []).toEqual([]);
    const agent = claudeTaskFrame(inner.state, notified("b1", "completed"), { turnId: "person", now: 5 })!;
    expect(agent.finished).toEqual([{ taskId: "b1", turnId: "agent" }]);
    const monitor = claudeTaskFrame(agent.state, notified("m1", "completed"), { turnId: "person", now: 6 })!;
    expect(monitor.finished).toEqual([{ taskId: "m1", turnId: "person" }]);
  });
});

// A Claude task's time stays in its record: the provider's when it gives one, otherwise main's own from the row's start
// to its end. A Codex row records no time (counted on screen only).
describe("a recorded task's time", () => {
  const bg = { is_backgrounded: true, task_type: "local_bash" };
  it("is measured from the row's start to its notification when the provider gives none (a command)", () => {
    const state = claudeTaskFrame(initialTasks(), started("c", bg), { turnId: "t1", now: 1000 })!.state;
    const step = claudeTaskFrame(state, notified("c", "completed", { usage: undefined }), { turnId: "t1", now: 7400 })!;
    expect(step.done[0]!.event).toMatchObject({ taskId: "c", kind: "command", durationMs: 6400 });
  });
  it("is the provider's when it gives one", () => {
    const state = claudeTaskFrame(initialTasks(), started("a"), { turnId: "t1", now: 1000 })!.state;
    const step = claudeTaskFrame(state, notified("a", "completed"), { turnId: "t1", now: 99_000 })!;
    expect(step.done[0]!.event.durationMs).toBe(4200);
  });
  it("is measured to Doan's stop for an open row", () => {
    const state = claudeTaskFrame(initialTasks(), started("a", { is_backgrounded: true }), { turnId: "t1", now: 1000 })!.state;
    expect(stopOpenTasks(state, 3500).done[0]!.event).toMatchObject({ taskId: "a", status: "stopped", durationMs: 2500 });
  });
  it("is never recorded for a Codex row", () => {
    const at = { turnId: "t1", sessionId: "thread", now: 1000 };
    const item = (kind: string) => ({ method: kind === "started" ? "item/started" : "item/completed", params: { threadId: "thread", turnId: "n", item: { type: "subAgentActivity", kind, agentThreadId: "sub", agentPath: "/root/colors" } } });
    const state = codexTaskFrame(initialTasks(), item("started"), at)!.state;
    expect(codexTaskFrame(state, item("completed"), { ...at, now: 5000 })!.done[0]!.event).not.toHaveProperty("durationMs");
    expect(stopOpenTasks(state, 5000).done[0]!.event).not.toHaveProperty("durationMs");
  });
});
