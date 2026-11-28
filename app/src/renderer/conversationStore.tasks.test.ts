import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ConversationEvent, LiveTask, TasksSignal } from "../main/conversation/types";
import { ConversationStore } from "./conversationStore";

// The running tasks main pushes (conversation:tasks) or puts on a read's reply, kept by the highest rev per conversation.

const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002";
let seq = 0;
const event = (conversationId: string, turnId: string, payload: Record<string, unknown>): ConversationEvent =>
  ({ v: 1, conversationId, seq: ++seq, turnId, at: "2026-11-06T10:00:00Z", ...payload } as ConversationEvent);
const task = (patch: Partial<LiveTask> = {}): LiveTask => ({ taskId: "k1", toolUseId: "tool-1", description: "Explore", kind: "agent", startedAt: 1000, backgrounded: true, turnId: "t1", ...patch });
const tasks = (conversationId: string, rev: number, list: LiveTask[]): TasksSignal => ({ conversationId, rev, tasks: list });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

let reply: Record<string, unknown>;
beforeEach(() => {
  seq = 0;
  const history = [event(A, "t1", { type: "user.message", text: "Draw it", anchors: [] }), event(A, "t1", { type: "turn.started" })];
  reply = { events: history, lastSeq: history.at(-1)!.seq };
  vi.stubGlobal("window", { doan: { readConversation: vi.fn(async () => reply) } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function harness() {
  const host = { list: () => [], readsStarted: () => 0, readsApplied: () => 0, notice: vi.fn(), changed: vi.fn() };
  return { store: new ConversationStore(host, window.doan), host };
}

test("keeps the highest rev in any order, before and after the history is read, and keeps conversations apart", async () => {
  const { store, host } = harness();
  expect(store.tasksOf(A)).toEqual([]);
  const first = tasks(A, 3, [task()]);
  store.tasks(first);
  expect(store.tasksOf(A)).toBe(first.tasks);
  expect(host.changed).toHaveBeenCalledOnce();
  store.tasks(tasks(A, 2, []));
  expect(store.tasksOf(A)).toBe(first.tasks);
  expect(host.changed).toHaveBeenCalledOnce();
  store.tasks(tasks(B, 1, [task({ taskId: "k9" })]));
  expect(store.tasksOf(A)).toBe(first.tasks);
  store.track(A);
  await flush();
  const empty = tasks(A, 4, []);
  store.tasks(empty);
  expect(store.tasksOf(A)).toEqual([]);
  expect(store.tasksOf(B)).toHaveLength(1);
});

test("a read's snapshot counts by the same rule: an older one never overwrites a newer push", async () => {
  const { store } = harness();
  const pushed = tasks(A, 7, [task()]);
  store.tasks(pushed);
  reply = { ...reply, tasks: tasks(A, 6, []) };
  store.track(A);
  await flush();
  expect(store.tasksOf(A)).toBe(pushed.tasks);
  reply = { ...reply, tasks: tasks(B, 2, [task({ taskId: "k5" })]) };
  store.track(B);
  await flush();
  expect(store.tasksOf(B).map(t => t.taskId)).toEqual(["k5"]);
});

test("a read again takes main's missed history and newer task set; a reply without a task set (an older main) leaves the held one", async () => {
  const { store } = harness();
  reply = { ...reply, tasks: tasks(A, 3, [task()]) };
  store.track(A);
  await flush();
  expect(store.tasksOf(A)).toHaveLength(1);
  // Main wrote the task's end and sent an empty set this window did not receive.
  const ended = event(A, "t1", { type: "task.done", taskId: "k1", kind: "agent", description: "Explore", status: "completed" });
  reply = { events: [...(reply.events as ConversationEvent[]), ended], lastSeq: ended.seq, tasks: tasks(A, 4, []) };
  store.reread(A);
  await flush();
  expect(store.thread(A)!.events.at(-1)).toEqual(ended);
  expect(store.tasksOf(A)).toEqual([]);
  // Events that came while away are history, not news.
  expect(store.thread(A)!.liveAfter).toBe(ended.seq);
  store.tasks(tasks(A, 5, [task({ taskId: "k2" })]));
  const { tasks: _gone, ...older } = reply;
  reply = older;
  store.reread(A);
  await flush();
  expect(store.tasksOf(A).map(t => t.taskId)).toEqual(["k2"]);
});

test("a task that leaves the set keeps the time this window saw it run, for a record that has none", () => {
  vi.useFakeTimers({ now: 23_000, toFake: ["Date"] });
  const { store } = harness();
  store.tasks(tasks(A, 1, [task(), task({ taskId: "k2", startedAt: 5000 })]));
  const before = store.taskTimes(A);
  expect(before.size).toBe(0);
  store.tasks(tasks(A, 2, [task({ taskId: "k2", startedAt: 5000 })]));
  expect([...store.taskTimes(A)]).toEqual([["k1", 22_000]]);
  // Unchanged times keep the same map, so the thread's items stay the same.
  const kept = store.taskTimes(A);
  store.tasks(tasks(A, 3, [task({ taskId: "k2", startedAt: 5000, toolUses: 2 })]));
  expect(store.taskTimes(A)).toBe(kept);
});

test("a deleted conversation drops its tasks and takes no later set", () => {
  const { store } = harness();
  store.tasks(tasks(A, 1, [task()]));
  store.deleted(A);
  expect(store.tasksOf(A)).toEqual([]);
  store.tasks(tasks(A, 2, [task()]));
  expect(store.tasksOf(A)).toEqual([]);
});
