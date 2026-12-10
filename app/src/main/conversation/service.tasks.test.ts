import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { doanOwner } from "./owner.fixture";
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
  const texts = (id: string) => store.read(id).flatMap(e => e.type === "user.message" ? [e.text] : []);
  const rows = (id: string) => drafts.queued(id).map(item => item.text);
  return { service, store, runs, open, prepare, signals, start, turns, summary, drafts, texts, rows };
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
    opened(h);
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
    opened(h);
    await h.service.send(id, "meanwhile", []); await tick();
    expect(h.open).toHaveBeenCalledOnce();
    expect(h.runs[0]!.runner.endAfterTurn).not.toHaveBeenCalled();
    const [, second] = h.turns(id);
    expect(h.runs[0]!.runner.send.mock.lastCall?.[1]).toBe(second);
  });
  it("releases the held input when the send is refused before it runs", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    opened(h);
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
  it("is refused as deferred when the MCP connectors changed since the process opened", async () => {
    const h = harness(); let generation = 1;
    h.prepare.mockImplementation(async (_request, stored) => ({ runtime: "claude", owner: doanOwner("claude"), configDir: "/profile", cwd: "/repo", command: "/fake", env: {}, mcp: { generation: () => generation, labels: () => ({}) }, ...(stored ? { sessionId: stored.session.sessionId } : {}) }));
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
  it("takes a report turn that opens while it is prepared, and the send goes behind it", async () => {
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
    // It goes after the report turn, into the same process.
    expect(await sending).toBe("behind");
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

// A prepare that waits until released, for the next call only.
function slowPrepare(h: ReturnType<typeof harness>): () => void {
  let ready!: () => void;
  const original = h.prepare.getMockImplementation()!;
  h.prepare.mockImplementationOnce(async (...args) => { await new Promise<void>(resolve => { ready = resolve; }); return original(...args); });
  return () => ready();
}
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };
const failure = (e: unknown) => e instanceof Error ? { message: e.message, first: (e as { first?: boolean }).first } : e;

// The composer slot's background Stop pressed in another window while this window's send goes into the open process
// (reusing.stopped): the send is refused as deferred, queued as ipc does, and goes once the process is gone.
describe("a background Stop that arrives while a send goes into the open process", () => {
  it("defers the send, stops the work, and sends the message in a new process once the old one has gone", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    h.runs[0]!.emit({ type: "turn.done" }); h.runs[0]!.input.backgroundChanged!(true, turn);
    const runner = opened(h);
    // The process goes only once the send has passed its checks, so only the stop's mark keeps it out of the process.
    let exit!: () => void;
    vi.mocked(runner.stop).mockImplementation(() => new Promise<void>(resolve => { exit = () => { h.runs[0]!.exited(); resolve(); }; }));
    const release = slowPrepare(h);
    const sending = h.service.send(id, "meanwhile", []).then(() => "sent", failure);
    await tick();
    const stopping = h.service.interrupt(id, turn!);
    expect(runner.stop).toHaveBeenCalledOnce();
    expect(h.summary(id).background).toEqual({ turnId: turn, stopping: true });
    release();
    const outcome = await sending;
    expect(outcome).toMatchObject({ message: "deferred" });
    exit(); await stopping;
    // ipc.ts takes a deferred send into the queue as a row that waits for a new process.
    h.service.queueBehind(id, { text: "meanwhile", anchors: [] }, {}, { fresh: true, first: (outcome as { first?: boolean }).first === true });
    await settle();
    expect(runner.send).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(h.texts(id)).toEqual(["hello", "meanwhile"]));
    expect(h.open).toHaveBeenCalledTimes(2);
    expect(h.rows(id)).toEqual([]);
  });
});

describe("a report turn always takes the open process first", () => {
  it("is taken while a compatible queue going out is prepared, and the queue goes into the process after it", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h);
    h.runs[0]!.input.reportTurn!(["t1"]);
    h.service.queue(id, { text: "and then?", anchors: [] });
    const release = slowPrepare(h);
    h.runs[0]!.emit({ type: "turn.done" }); await settle();
    expect(typeof h.runs[0]!.input.reportTurn!(["t2"])).toBe("string");
    release(); await settle();
    expect(h.texts(id)).toEqual(["hello"]);
    expect(h.rows(id)).toEqual(["and then?"]);
    h.runs[0]!.emit({ type: "turn.done" }); await settle();
    expect(h.texts(id)).toEqual(["hello", "and then?"]);
    expect(runner.send).toHaveBeenCalledTimes(2);
  });
  it("leaves a prepared send to the queue when the input closed meanwhile, writing nothing into the closed process", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h);
    const release = slowPrepare(h);
    const sending = h.service.send(id, "meanwhile", []).then(() => "sent", failure);
    await tick();
    h.runs[0]!.input.reportTurn!(["t1"]); h.runs[0]!.emit({ type: "turn.done" });
    runner.holdInput.mockReturnValue(false); runner.inputOpen.mockReturnValue(false);
    release();
    expect(await sending).toMatchObject({ message: "deferred" });
    expect(h.texts(id)).toEqual(["hello"]);
    expect(runner.send).toHaveBeenCalledOnce();
  });
});

describe("a row waiting for a new process", () => {
  it("never goes into the process it waits out, even when a later report turn ends with work left", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h, 0, false);
    h.service.queueBehind(id, { text: "after the work", anchors: [] }, {}, { fresh: true });
    runner.holdInput.mockReturnValue(true);
    h.runs[0]!.input.reportTurn!(["t1"]); h.runs[0]!.emit({ type: "turn.done" }); await settle();
    expect(runner.send).toHaveBeenCalledOnce();
    expect(h.rows(id)).toEqual(["after the work"]);
    h.runs[0]!.exited(); await settle();
    expect(h.open).toHaveBeenCalledTimes(2);
    expect(h.texts(id)).toEqual(["hello", "after the work"]);
  });
  it("Send now stops the background work and sends it in a new process, the work recorded as stopped", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h);
    h.service.queueBehind(id, { text: "carefully", anchors: [] }, { permissionMode: "plan" }, { fresh: true });
    h.runs[0]!.input.reportTurn!(["t1"]);
    const itemId = h.drafts.queued(id)[0]!.itemId;
    const now = h.service.sendNow(id, itemId).catch(failure);
    await tick();
    expect(runner.stop).toHaveBeenCalled();
    h.runs[0]!.exited(); await now; await settle();
    expect(h.rows(id)).toEqual([]);
    expect(h.texts(id)).toEqual(["hello", "carefully"]);
    expect(h.open).toHaveBeenCalledTimes(2);
  });
  it("keeps every later send behind it, from any window", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h);
    h.service.queueBehind(id, { text: "first", anchors: [] }, {}, { fresh: true });
    expect(await h.service.send(id, "second", []).then(() => "sent", failure)).toMatchObject({ message: "deferred" });
    expect(runner.holdInput).not.toHaveBeenCalled();
    expect(runner.send).toHaveBeenCalledOnce();
  });
  it("is no reason to keep the conversation working once it is removed", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    opened(h);
    const { itemId } = h.service.queueBehind(id, { text: "later", anchors: [] }, {}, { fresh: true });
    expect(h.summary(id).working).toBe(true);
    h.service.removeQueued(id, itemId);
    expect(h.summary(id).working).toBe(false);
  });
  it("is not queued when the picks it needs cannot be saved", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    opened(h);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(h.store, "save").mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => h.service.queueBehind(id, { text: "plan it", anchors: [] }, { permissionMode: "plan" }, { fresh: true })).toThrow();
    expect(h.rows(id)).toEqual([]);
    expect(h.summary(id).working).toBe(false);
  });
});

describe("send order while a send goes into the open process", () => {
  it("a send that comes back deferred keeps its place ahead of rows queued after it", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    opened(h);
    const release = slowPrepare(h);
    const sending = h.service.send(id, "first", []).then(() => undefined, (e: unknown) => e);
    await tick();
    h.service.queue(id, { text: "second", anchors: [] });
    h.runs[0]!.input.reportTurn!(["t1"]);
    release();
    const error = await sending as Error & { first?: boolean };
    expect(error.message).toBe("behind");
    h.service.queueBehind(id, { text: "first", anchors: [] }, {}, { fresh: false, first: error.first === true });
    expect(h.rows(id)).toEqual(["first", "second"]);
  });
});

describe("the background line around a queue that cannot go in", () => {
  it("comes back when the queue going out at the turn's end is deferred", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    h.service.queue(id, { text: "look", anchors: [], attachments: [record] });
    const runner = h.runs[0]!.runner; runner.inputOpen.mockReturnValue(true); runner.holdInput.mockReturnValue(true);
    h.runs[0]!.emit({ type: "turn.done" }); h.runs[0]!.input.backgroundChanged!(true, turn);
    await settle();
    expect(h.rows(id)).toEqual(["look"]);
    expect(h.summary(id).background).toEqual({ turnId: turn });
  });
});

describe("held agent rows ahead of a person's row", () => {
  it("let the person's row start its turn once the process ends, and go after that turn ends done", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    opened(h);
    h.drafts.add(id, { itemId: "agent-1", text: "from another canvas", anchors: [], attachments: [], origin: { kind: "handoff", conversationId: "other", via: "send", chain: ["other"] } });
    h.service.queueBehind(id, { text: "mine", anchors: [], attachments: [record] }, {}, { fresh: true });
    h.runs[0]!.exited(); await settle();
    expect(h.texts(id)).toEqual(["hello", "mine"]);
    expect(h.rows(id)).toEqual(["from another canvas"]);
    h.runs[1]!.emit({ type: "turn.done" }); h.runs[1]!.exited(); await settle();
    expect(h.texts(id)).toEqual(["hello", "mine", "from another canvas"]);
  });
});

// Third review: a person's message and its settings stay right around rows that wait for a new process.
describe("rows around a waiting row", () => {
  const agentOrigin = { kind: "handoff" as const, conversationId: "other", via: "send" as const, chain: ["other"] };
  it("a send refused by the queue's limit changes no queued row's settings", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    opened(h);
    h.service.queueBehind(id, { text: "plan it", anchors: [] }, { permissionMode: "plan" }, { fresh: true });
    vi.spyOn(h.drafts, "add").mockImplementationOnce(() => { throw new Error("queue_limit"); });
    expect(() => h.service.queueBehind(id, { text: "full access", anchors: [] }, { permissionMode: "bypass" }, { fresh: true })).toThrow("queue_limit");
    expect(h.store.list().find(m => m.conversationId === id)?.permissionMode).toBe("plan");
    expect(h.rows(id)).toEqual(["plan it"]);
  });
  it("judges a row queued while only background work runs as a send: one with files waits for a new process, and its Send now stops the work", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h); Object.assign(runner, { steer: vi.fn(async () => {}) });
    h.service.queueBehind(id, { text: "plan it", anchors: [] }, { permissionMode: "plan" }, { fresh: true });
    const { itemId } = h.service.queue(id, { text: "with a file", anchors: [], attachments: [record] });
    h.runs[0]!.input.reportTurn!(["t1"]);
    const now = h.service.sendNow(id, itemId).catch(failure);
    await tick();
    expect(runner.stop).toHaveBeenCalled();
    expect(runner.steer).not.toHaveBeenCalled();
    h.runs[0]!.exited(); await now; await settle();
    expect(h.rows(id)).toEqual([]);
    expect(h.open).toHaveBeenCalledTimes(2);
  });
  it("keeps Send now a steer for a row queued while a report turn already runs", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h); Object.assign(runner, { steer: vi.fn(async () => {}) });
    h.runs[0]!.input.reportTurn!(["t1"]);
    const { itemId } = h.service.queue(id, { text: "also this", anchors: [] });
    void h.service.sendNow(id, itemId).catch(() => {});
    await tick();
    expect(runner.steer).toHaveBeenCalled();
    expect(runner.stop).not.toHaveBeenCalled();
  });
  it("sends the rows behind a removed waiting row into the process when they fit it", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = opened(h);
    const { itemId } = h.service.queueBehind(id, { text: "with a file", anchors: [], attachments: [record] }, {}, { fresh: true });
    h.service.queue(id, { text: "plain", anchors: [] });
    h.service.removeQueued(id, itemId); await settle();
    expect(h.texts(id)).toEqual(["hello", "plain"]);
    expect(runner.send).toHaveBeenCalledTimes(2);
    // The open process keeps its work: nothing asked it to end.
    expect(runner.endAfterTurn).not.toHaveBeenCalled();
  });
  it("keeps the conversation working while a row behind a removed one still waits, and sends it once the line's Stop ends the process", async () => {
    const h = harness(); const id = await h.start(); const [turn] = h.turns(id);
    h.runs[0]!.emit({ type: "turn.done" }); h.runs[0]!.input.backgroundChanged!(true, turn);
    const runner = opened(h);
    const { itemId } = h.service.queueBehind(id, { text: "first file", anchors: [], attachments: [record] }, {}, { fresh: true });
    h.service.queue(id, { text: "second file", anchors: [], attachments: [record] });
    h.service.removeQueued(id, itemId); await settle();
    expect(h.summary(id).working).toBe(true);
    expect(await h.service.send(id, "later", []).then(() => "sent", failure)).toMatchObject({ message: "deferred" });
    // The line's Stop waits for the group to go, as the real one does.
    vi.mocked(runner.stop).mockImplementation(async () => { h.runs[0]!.exited(); });
    await h.service.interrupt(id, turn); await settle();
    expect(runner.stop).toHaveBeenCalled();
    expect(h.texts(id)).toEqual(["hello", "second file"]);
  });
  it("lets a person's row past a held agent row start the person's turn before a later agent row, then sends the agent rows in arrival order", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    opened(h);
    h.drafts.add(id, { itemId: "agent-a", text: "agent A", anchors: [], attachments: [], origin: agentOrigin });
    h.runs[0]!.input.reportTurn!(["t1"]);
    h.drafts.add(id, { itemId: "agent-b", text: "agent B", anchors: [], attachments: [], origin: agentOrigin });
    (h.service as unknown as { armedAgents: Map<string, string> }).armedAgents.set("agent-b", id);
    h.service.queue(id, { text: "mine", anchors: [] });
    h.runs[0]!.emit({ type: "turn.done" }); await settle();
    expect(h.texts(id)).toEqual(["hello", "mine"]);
    expect(h.rows(id)).toEqual(["agent A", "agent B"]);
    h.runs[0]!.emit({ type: "turn.done" }); await settle();
    h.runs[0]!.emit({ type: "turn.done" }); await settle();
    expect(h.texts(id)).toEqual(["hello", "mine", "agent A", "agent B"]);
  });
});

// The bound alone needs no new process: a row that fits the process and arrives while its input waits for a report
// turn is a normal queued row.
describe("a send or row during the report bound", () => {
  const bound = (h: ReturnType<typeof harness>) => { const runner = opened(h, 0, false); Object.assign(runner, { steer: vi.fn(async () => {}) }); return runner; };
  it("a direct send that fits waits as a normal row, without ending the process", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = bound(h);
    expect(await h.service.send(id, "meanwhile", []).then(() => "sent", failure)).toMatchObject({ message: "behind" });
    expect(runner.endAfterTurn).not.toHaveBeenCalled();
  });
  it("its Send now steers into the report turn that opens", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = bound(h);
    const { itemId } = h.service.queueBehind(id, { text: "meanwhile", anchors: [] }, {}, { fresh: false }); await settle();
    h.runs[0]!.input.reportTurn!(["t1"]);
    void h.service.sendNow(id, itemId).catch(() => {});
    await tick();
    expect(runner.steer).toHaveBeenCalled();
    expect(runner.stop).not.toHaveBeenCalled();
  });
  it("goes into the process after the report turn that opens", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = bound(h);
    h.service.queueBehind(id, { text: "meanwhile", anchors: [] }, {}, { fresh: false }); await settle();
    h.runs[0]!.input.reportTurn!(["t1"]);
    runner.holdInput.mockReturnValue(true);
    h.runs[0]!.emit({ type: "turn.done" }); await settle();
    expect(h.texts(id)).toEqual(["hello", "meanwhile"]);
    expect(h.open).toHaveBeenCalledOnce();
  });
  it("goes in a new process when no report turn opens and the process ends", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    bound(h);
    h.service.queueBehind(id, { text: "meanwhile", anchors: [] }, {}, { fresh: false }); await settle();
    h.runs[0]!.exited(); await settle();
    expect(h.open).toHaveBeenCalledTimes(2);
    expect(h.texts(id)).toEqual(["hello", "meanwhile"]);
  });
  it("a Queue row that fits, behind a waiting row, keeps Send now a steer in the report turn", async () => {
    const h = harness(); const id = await h.start();
    h.runs[0]!.emit({ type: "turn.done" });
    const runner = bound(h);
    h.service.queueBehind(id, { text: "with a file", anchors: [], attachments: [record] }, {}, { fresh: true });
    const { itemId } = h.service.queue(id, { text: "plain", anchors: [] });
    h.runs[0]!.input.reportTurn!(["t1"]);
    void h.service.sendNow(id, itemId).catch(() => {});
    await tick();
    expect(runner.steer).toHaveBeenCalled();
    expect(runner.stop).not.toHaveBeenCalled();
  });
});
