import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationStore } from "./store";
import { ConversationService, type OpenRunner, type Prepare, type Runner } from "./service";
import { DraftStore } from "./drafts";
import type { EventPayload, LiveTask, TaskDone, TasksSignal } from "./types";
import type { TaskEnded } from "./tasks";

// The service side of subagent tasks: the live set's push and read snapshot, task.done written under the spawning turn
// outside receive's fence, the report turn Claude Code opens, and a send that goes into a process whose input is open.
const paths: string[] = [];
afterEach(() => { vi.restoreAllMocks(); paths.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })); });
type Hooks = Parameters<OpenRunner>[0];
type Fake = Runner & { holdInput: Mock<() => boolean>; releaseInput: Mock<() => void>; inputOpen: Mock<() => boolean>; endAfterTurn: Mock<() => "term">; send: Mock<Runner["send"]>; close: Mock<(stopped?: boolean) => Promise<void>> };
type Run = { input: Hooks; emit: (event: EventPayload) => void; exited: () => void; runner: Fake };
function harness() {
  const dir = mkdtempSync(join(tmpdir(), "doan-tasks-")); paths.push(dir);
  const store = new ConversationStore(dir), runs: Run[] = [], signals: TasksSignal[] = [];
  const open = vi.fn<OpenRunner>(async (input, emit, exited) => {
    const runner: Fake = { sessionId: input.sessionId ?? `s${runs.length + 1}`, send: vi.fn<Runner["send"]>(async () => {}), answer: () => false, stop: vi.fn(async () => {}), close: vi.fn<(stopped?: boolean) => Promise<void>>(async () => {}),
      endAfterTurn: vi.fn(() => "term" as const), holdInput: vi.fn(() => false), releaseInput: vi.fn<() => void>(), inputOpen: vi.fn(() => false) };
    runs.push({ input, emit, exited, runner }); return runner;
  });
  const owner = { kind: "doan" as const, provider: "claude" as const, connectionId: "conn", accountId: "acct", workspaceId: "org", profile: "claude" };
  const prepare = vi.fn<Prepare>(async (_request, stored) => ({ runtime: "claude", configDir: "/profile", cwd: "/repo", command: "/fake", env: {}, owner, ...(stored ? { sessionId: stored.session.sessionId } : {}) }));
  const drafts = new DraftStore(join(dir, "conversations"));
  const service = new ConversationService(store, prepare, open, () => {}, () => undefined, 10_000, () => [], () => {}, { drafts }, () => {}, () => {}, () => {}, () => {}, () => {}, signal => signals.push(signal));
  const start = async (request: { model?: string } = {}) => (await service.start({ root: "/repo", mode: "newDesign", runtime: "claude", text: "hello", anchors: [], ...request })).conversationId;
  const turns = (id: string) => store.read(id).filter(e => e.type === "turn.started").map(e => e.turnId);
  const summary = (id: string) => service.list("/repo").find(s => s.conversationId === id)!;
  return { service, store, runs, open, prepare, signals, start, turns, summary };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const task = (taskId: string, turnId: string): LiveTask => ({ taskId, description: "Read the files", kind: "agent", startedAt: 1, backgrounded: true, turnId });
const ended = (taskId: string, turnId: string, status: TaskDone["status"] = "completed"): TaskEnded => ({ turnId, event: { type: "task.done", taskId, description: "Read the files", kind: "agent", status } });
const records = (h: ReturnType<typeof harness>, id: string) => h.store.read(id).filter(e => e.type === "task.done");

describe("the live task set", () => {
  it("is pushed only when it changed, and the empty set goes out when the last row goes", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    h.runs[0]!.input.tasks!({ tasks: [task("t1", turn!)], done: [], changed: true });
    h.runs[0]!.input.tasks!({ tasks: [task("t1", turn!)], done: [], changed: false });
    expect(h.signals).toEqual([{ conversationId: id, rev: 1, tasks: [task("t1", turn!)] }]);
    expect(h.service.read(id).tasks).toEqual(h.signals[0]);
    h.runs[0]!.input.tasks!({ tasks: [], done: [], changed: true });
    expect(h.signals.at(-1)).toEqual({ conversationId: id, rev: 2, tasks: [] });
    expect(h.service.read(id).tasks).toEqual({ conversationId: id, rev: 2, tasks: [] });
  });
  it("is read as the empty set at rev 0 before any push", async () => {
    const h = harness(); const id = await h.start();
    expect(h.service.read(id).tasks).toEqual({ conversationId: id, rev: 0, tasks: [] });
  });
  it("counts rev across conversations and runs", async () => {
    const h = harness(); const a = await h.start(), b = await h.start();
    h.runs[0]!.input.tasks!({ tasks: [task("t1", "x")], done: [], changed: true });
    h.runs[1]!.input.tasks!({ tasks: [task("t2", "y")], done: [], changed: true });
    h.runs[0]!.input.tasks!({ tasks: [], done: [], changed: true });
    expect(h.signals.map(s => [s.conversationId, s.rev])).toEqual([[a, 1], [b, 2], [a, 3]]);
  });
  it("is not pushed or kept for a deleted conversation", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    h.runs[0]!.input.tasks!({ tasks: [task("t1", turn!)], done: [], changed: true });
    h.runs[0]!.emit({ type: "turn.done" });
    h.service.delete(id);
    const pushed = h.signals.length;
    h.runs[0]!.input.tasks!({ tasks: [], done: [], changed: true });
    h.runs[0]!.exited();
    expect(h.signals).toHaveLength(pushed);
  });
  it("goes out empty once the process is gone with rows still shown", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    h.runs[0]!.input.tasks!({ tasks: [task("t1", turn!)], done: [], changed: true });
    h.runs[0]!.emit({ type: "turn.done" }); h.runs[0]!.exited();
    expect(h.signals.at(-1)).toEqual(expect.objectContaining({ conversationId: id, tasks: [] }));
    expect(h.service.read(id).tasks).toEqual(h.signals.at(-1));
  });
});

describe("task.done records", () => {
  it("are written under the turn that started the task, in the turn and after it ended", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    h.runs[0]!.input.tasks!({ tasks: [], done: [ended("t1", turn!)], changed: true });
    h.runs[0]!.emit({ type: "turn.done" });
    h.runs[0]!.input.tasks!({ tasks: [], done: [ended("t2", turn!, "failed")], changed: false });
    expect(records(h, id).map(e => [e.turnId, e.type === "task.done" && e.taskId, e.type === "task.done" && e.status])).toEqual([[turn, "t1", "completed"], [turn, "t2", "failed"]]);
  });
  it("stay with the spawning turn when a next send runs on the same process", async () => {
    const h = harness(); const id = await h.start(); const [first] = h.turns(id);
    h.runs[0]!.emit({ type: "turn.done" });
    h.runs[0]!.runner.holdInput.mockReturnValue(true);
    await h.service.send(id, "meanwhile", []); await tick();
    const [, second] = h.turns(id);
    expect(second).toBeDefined();
    h.runs[0]!.input.tasks!({ tasks: [], done: [ended("t1", first!)], changed: false });
    expect(records(h, id).map(e => e.turnId)).toEqual([first]);
  });
  it("are dropped for a deleted conversation and during a quit", async () => {
    const h = harness(); const a = await h.start(), b = await h.start();
    for (const run of h.runs) run.emit({ type: "turn.done" });
    const append = vi.spyOn(h.store, "append");
    h.service.delete(a);
    h.runs[0]!.input.tasks!({ tasks: [], done: [ended("t1", "x")], changed: false });
    await h.service.quit();
    h.runs[1]!.input.tasks!({ tasks: [], done: [ended("t2", "y")], changed: false });
    expect(append).not.toHaveBeenCalled();
    expect(records(h, b)).toEqual([]);
  });
  it("a failed write drops that record only and never closes the runner", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    h.runs[0]!.emit({ type: "turn.done" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(h.store, "append").mockImplementationOnce(() => { throw new Error("disk full"); });
    h.runs[0]!.input.tasks!({ tasks: [], done: [ended("t1", turn!), ended("t2", turn!)], changed: false });
    expect(h.runs[0]!.runner.close).not.toHaveBeenCalled();
    expect(h.runs[0]!.runner.stop).not.toHaveBeenCalled();
    expect(records(h, id).map(e => e.type === "task.done" && e.taskId)).toEqual(["t2"]);
  });
});

describe("a report turn", () => {
  it("is recorded with no person message, naming the task ids that opened it, and runs as a turn", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const report = h.runs[0]!.input.reportTurn!(["t1"]);
    expect(typeof report).toBe("string");
    const started = h.store.read(id).filter(e => e.turnId === report);
    expect(started.map(e => e.type)).toEqual(["turn.started"]);
    expect(started[0]).toEqual(expect.objectContaining({ type: "turn.started", report: { taskIds: ["t1"] } }));
    expect(h.summary(id).working).toBe(true);
    h.runs[0]!.emit({ type: "message.done", messageId: "m", text: "The command finished." });
    h.runs[0]!.emit({ type: "turn.done" });
    expect(h.store.read(id).filter(e => e.turnId === report).map(e => e.type)).toEqual(["turn.started", "message.done", "turn.done"]);
    expect(h.store.read(id).filter(e => e.type === "user.message")).toHaveLength(1);
    expect(h.summary(id).working).toBe(false);
  });
  it("clears a shown suggestion and the background line when it starts", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    h.runs[0]!.input.suggested!("check the output");
    h.runs[0]!.input.backgroundChanged!(true);
    expect(h.summary(id).suggestion).toBe("check the output");
    expect(h.summary(id).background).toBeDefined();
    h.runs[0]!.input.reportTurn!(["t1"]);
    expect(h.summary(id).suggestion).toBeUndefined();
    expect(h.summary(id).background).toBeUndefined();
  });
  it("hands the background line to itself when it ends with work still running", async () => {
    const h = harness(); const id = await h.start(); const [first] = h.turns(id);
    h.runs[0]!.emit({ type: "turn.done" });
    h.runs[0]!.input.backgroundChanged!(true, first);
    expect(h.summary(id).background).toEqual({ turnId: first });
    const report = h.runs[0]!.input.reportTurn!(["t1"])!;
    h.runs[0]!.emit({ type: "turn.done" });
    h.runs[0]!.input.backgroundChanged!(true, report);
    expect(h.summary(id).background).toEqual({ turnId: report });
    // A late report for an earlier turn does not take it back.
    h.runs[0]!.input.backgroundChanged!(true, first);
    expect(h.summary(id).background).toEqual({ turnId: report });
  });
  it("comes after the record of the task that opened it", async () => {
    const h = harness(); const id = await h.start(); const [first] = h.turns(id);
    h.runs[0]!.emit({ type: "turn.done" });
    h.runs[0]!.input.tasks!({ tasks: [], done: [ended("t1", first!)], changed: false });
    const report = h.runs[0]!.input.reportTurn!(["t1"]);
    const types = h.store.read(id).map(e => [e.type, e.turnId]);
    expect(types.slice(-2)).toEqual([["task.done", first], ["turn.started", report]]);
  });
  it("is not taken while a turn runs, once the conversation is deleted, or during a quit", async () => {
    const h = harness(); const a = await h.start(), b = await h.start();
    expect(h.runs[0]!.input.reportTurn!(["t1"])).toBeUndefined();
    for (const run of h.runs) run.emit({ type: "turn.done" });
    h.service.delete(a);
    expect(h.runs[0]!.input.reportTurn!(["t1"])).toBeUndefined();
    await h.service.quit();
    expect(h.runs[1]!.input.reportTurn!(["t2"])).toBeUndefined();
    expect(h.turns(b)).toHaveLength(1);
  });
  it("a send while it runs is queued, as for any running turn", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    h.runs[0]!.input.reportTurn!(["t1"]);
    h.service.queue(id, { text: "and then?", anchors: [] });
    expect(h.summary(id).queued).toBe(1);
  });
});

describe("a send while background work runs", () => {
  it("goes into the open process as a new turn, without ending it", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    h.runs[0]!.runner.holdInput.mockReturnValue(true);
    await h.service.send(id, "meanwhile", []); await tick();
    expect(h.open).toHaveBeenCalledOnce();
    expect(h.runs[0]!.runner.endAfterTurn).not.toHaveBeenCalled();
    const [, second] = h.turns(id);
    expect(h.runs[0]!.runner.send.mock.lastCall?.[1]).toBe(second);
  });
  it("opens a new process as before when the send changes the permission mode", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    h.runs[0]!.runner.holdInput.mockReturnValue(true);
    const sending = h.service.send(id, "carefully now", [], { permissionMode: "acceptEdits" });
    await tick();
    expect(h.runs[0]!.runner.endAfterTurn).toHaveBeenCalled();
    h.runs[0]!.exited();
    await sending; await tick();
    expect(h.open).toHaveBeenCalledTimes(2);
  });
  it("opens a new process when the held one is gone by the time a handoff's judgement lets the send go", async () => {
    const h = harness(); const id = await h.start();
    expect(h.service.requestHandoff({ root: "/repo", handoff: h.open.mock.calls[0]![0].env.DOAN_HANDOFF!, path: ".doan/canvases/b.html", text: "go on" })).toBeNull();
    h.runs[0]!.emit({ type: "turn.done" });
    h.runs[0]!.runner.holdInput.mockReturnValue(true);
    const sending = h.service.send(id, "meanwhile", []);
    await tick();
    h.runs[0]!.exited();
    h.service.refreshed("/repo");
    await sending; await tick();
    expect(h.open).toHaveBeenCalledTimes(2);
    expect(h.runs[1]!.runner.send).toHaveBeenCalled();
  });
  it("releases the held input when the send is refused before it runs", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    h.runs[0]!.runner.holdInput.mockReturnValue(true);
    h.prepare.mockRejectedValueOnce(new Error("not_logged_in"));
    await expect(h.service.send(id, "meanwhile", [])).rejects.toThrow("not_logged_in");
    expect(h.runs[0]!.runner.releaseInput).toHaveBeenCalled();
  });
});

// A done turn's open Claude process: background work runs and no turn does.
function opened(h: ReturnType<typeof harness>, run = 0, hold = true) {
  const runner = h.runs[run]!.runner;
  runner.inputOpen.mockReturnValue(true); runner.holdInput.mockReturnValue(hold);
  return runner;
}
const record = { name: "a.png", size: 3, kind: "image" as const, path: "/Users/me/a.png" };

describe("a send that cannot go into the open process", () => {
  it("is refused as deferred, leaving the process and its work, when it carries attachments", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    h.runs[0]!.emit({ type: "turn.done" }); h.runs[0]!.input.backgroundChanged!(true, turn);
    const runner = opened(h);
    await expect(h.service.send(id, "look at this", [], { attachments: [record] })).rejects.toThrow("deferred");
    expect(runner.endAfterTurn).not.toHaveBeenCalled();
    expect(runner.holdInput).not.toHaveBeenCalled();
    expect(h.summary(id).background).toEqual({ turnId: turn });
  });
  it("is refused as deferred when it changes the permission mode", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h);
    await expect(h.service.send(id, "carefully", [], { permissionMode: "acceptEdits" })).rejects.toThrow("deferred");
    expect(runner.endAfterTurn).not.toHaveBeenCalled();
  });
  it("is refused as deferred while the open input waits for a report turn", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h, 0, false);
    await expect(h.service.send(id, "meanwhile", [])).rejects.toThrow("deferred");
    expect(runner.endAfterTurn).not.toHaveBeenCalled();
  });
  it("is refused as deferred when the MCP connectors changed since the process opened", async () => {
    const h = harness(); let generation = 1;
    h.prepare.mockImplementation(async (_request, stored) => ({ runtime: "claude", configDir: "/profile", cwd: "/repo", command: "/fake", env: {}, mcp: { generation: () => generation, labels: () => ({}) }, ...(stored ? { sessionId: stored.session.sessionId } : {}) }));
    const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h); generation = 2;
    await expect(h.service.send(id, "use the new server", [])).rejects.toThrow("deferred");
    expect(runner.endAfterTurn).not.toHaveBeenCalled();
    expect(runner.holdInput).not.toHaveBeenCalled();
  });
  it("reuses the process for a send with unchanged settings whose effort is the model's default", async () => {
    const h = harness(); const id = await h.start({ model: "opus" });
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h);
    await h.service.send(id, "meanwhile", [], { defaultEffort: "high" }); await tick();
    expect(runner.endAfterTurn).not.toHaveBeenCalled();
    expect(h.open).toHaveBeenCalledOnce();
  });
  it("as a queue going out after a report turn, keeps waiting until the process ends, then goes in a new one", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h);
    h.runs[0]!.input.reportTurn!(["t1"]);
    h.service.queue(id, { text: "and then?", anchors: [] });
    h.service.setPermissionMode(id, "acceptEdits");
    h.runs[0]!.emit({ type: "turn.done" }); await tick(); await tick();
    expect(runner.endAfterTurn).not.toHaveBeenCalled();
    expect(h.summary(id).queued).toBe(1);
    expect(h.summary(id).working).toBe(true);
    expect(h.open).toHaveBeenCalledOnce();
    h.runs[0]!.exited();
    await vi.waitFor(() => expect(h.open).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(h.runs[1]!.runner.send).toHaveBeenCalled());
    expect(h.summary(id).queued).toBe(0);
  });
});

describe("a held send refused before it runs", () => {
  it("returns the input when a check refuses it", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h);
    await expect(h.service.send(id, "/clear", [{ frame: { id: "f1" } }])).rejects.toThrow("bad_request");
    expect(runner.holdInput.mock.calls.length).toBe(runner.releaseInput.mock.calls.length);
  });
  it("leaves the done turn and its background line as they were", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    h.runs[0]!.emit({ type: "turn.done" }); h.runs[0]!.input.backgroundChanged!(true, turn);
    opened(h);
    h.prepare.mockRejectedValueOnce(new Error("cli_missing"));
    await expect(h.service.send(id, "meanwhile", [])).rejects.toThrow("cli_missing");
    expect(h.summary(id).background).toEqual({ turnId: turn });
    expect(typeof h.runs[0]!.input.reportTurn!(["t1"])).toBe("string");
  });
  it("takes a report turn that opens while it is prepared, and the send is deferred behind it", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    opened(h);
    let ready!: () => void;
    const original = h.prepare.getMockImplementation()!;
    h.prepare.mockImplementationOnce(async (...args) => { await new Promise<void>(resolve => { ready = resolve; }); return original(...args); });
    const sending = h.service.send(id, "meanwhile", []).then(() => "sent", (e: unknown) => e instanceof Error ? e.message : e);
    await tick();
    const report = h.runs[0]!.input.reportTurn!(["t1"]);
    expect(typeof report).toBe("string");
    ready();
    expect(await sending).toBe("deferred");
    expect(h.store.read(id).filter(e => e.type === "user.message")).toHaveLength(1);
  });
});

describe("index reads around task records", () => {
  it("never throw into the runner", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(h.store, "list").mockImplementation(() => { throw new Error("index unreadable"); });
    expect(() => h.runs[0]!.input.tasks!({ tasks: [task("t1", turn!)], done: [ended("t1", turn!)], changed: true })).not.toThrow();
  });
});

describe("a project's Stop and remove", () => {
  it("closes the running turn's process as a Stop, so its open tasks are recorded stopped", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    const removing = h.service.interruptProjectTurn(id, turn!).catch(() => {});
    await tick();
    expect(h.runs[0]!.runner.close).toHaveBeenCalledWith(true);
    h.runs[0]!.exited(); await removing;
  });
});
