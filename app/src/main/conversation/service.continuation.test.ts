import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationStore } from "./store";
import { ConversationService, resolveListedCanvas, type OpenRunner, type Prepare, type Runner } from "./service";
import { DraftStore } from "./drafts";
import type { ModelOption } from "./models";
import type { UsageWindow } from "../agentAuth/usageTypes";
import type { BoundarySignal, Canvas, EventPayload } from "./types";

// A conversation another sign-in started goes on in a new session of the current one: prepare says so (continued, no
// stored session), and the send records the switch, the excerpt and the boundary. prepare here is a fake that judges
// only the account, so every entry point can be driven without real profiles (account.test.ts runs the real one).
const paths: string[] = [];
afterEach(() => { vi.restoreAllMocks(); paths.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })); });
const NOW = Date.parse("2026-12-11T07:00:00.000Z"), MIN = 60_000, HOUR = 60 * MIN;

function fakeClock() {
  let now = NOW;
  const timers = new Set<{ at: number; run: () => void }>();
  return {
    now: () => now,
    setTimer: (run: () => void, ms: number) => { const timer = { at: now + Math.max(0, ms), run }; timers.add(timer); return timer; },
    clearTimer: (timer: unknown) => { timers.delete(timer as { at: number; run: () => void }); },
    advance(ms: number) { now += ms; for (const timer of [...timers].sort((a, b) => a.at - b.at)) if (timer.at <= now && timers.has(timer)) { timers.delete(timer); timer.run(); } },
  };
}
type Run = { emit: (event: EventPayload) => void; exited: () => void; runner: Runner; sessionId: string | undefined };
async function drain(): Promise<void> { for (let i = 0; i < 200; i++) await Promise.resolve(); }

function fixture(options: { models?: readonly ModelOption[] } = {}) {
  const provider = "claude" as const;
  const dir = mkdtempSync(join(tmpdir(), "doan-continue-")); paths.push(dir);
  const store = new ConversationStore(dir), runs: Run[] = [];
  const open = vi.fn<OpenRunner>(async (input, emit, exited) => {
    const runner: Runner = { sessionId: input.sessionId ?? `s${runs.length + 1}`, send: vi.fn(async () => {}), answer: () => false, stop: vi.fn(async () => {}), close: vi.fn(async () => {}) };
    runs.push({ emit, exited, runner, sessionId: input.sessionId }); return runner;
  });
  let account = { connectionId: "conn-1", accountId: "acct-1", configDir: "/profile-1" };
  const prepare = vi.fn<Prepare>(async (_request, stored, _use, reusing) => {
    const owner = { kind: "doan" as const, provider, connectionId: account.connectionId, accountId: account.accountId, workspaceId: null, profile: provider };
    const continued = !!stored && stored.owner.kind === "doan" && stored.owner.accountId !== account.accountId;
    if (continued && reusing) throw new Error("session_unavailable");
    return { runtime: provider, configDir: account.configDir, cwd: "/repo", command: "/fake", env: {}, owner,
      ...(continued ? { continued: true as const } : stored ? { sessionId: stored.session.sessionId } : {}) };
  });
  const listed: Canvas[] = [{ path: ".doan/canvases/a.html", id: "a" }, { path: ".doan/canvases/b.html", id: "b" }];
  const drafts = new DraftStore(join(dir, "conversations"));
  const clock = fakeClock();
  let windows: UsageWindow[] = [];
  const order: string[] = [], signals: BoundarySignal[] = [];
  const admit = (_root: string, canvas?: Canvas) => canvas ? resolveListedCanvas(canvas, listed) : undefined;
  const service = new ConversationService(store, prepare, open, event => { order.push(event.type); }, admit, 10_000, () => listed, () => {},
    { drafts, limitWindows: async () => windows, clock, ...(options.models ? { models: () => options.models } : {}) }, undefined, undefined, undefined, undefined,
    signal => { signals.push(signal); order.push(`boundary:${signal.kind}`); });
  service.connectionChanged(provider, account.connectionId);
  const prompt = (run: number, call = 0) => vi.mocked(runs[run]!.runner.send).mock.calls[call]![0];
  const texts = (id: string) => store.read(id).flatMap(e => e.type === "user.message" ? [e.text] : []);
  const start = async (canvas = ".doan/canvases/a.html", text = "make the hero") => (await service.start({ root: "/repo", mode: "new", runtime: provider, canvas: { path: canvas }, text, anchors: [] })).conversationId;
  // The turn answers and ends, and its Claude process exits.
  const answer = async (id: string, text: string, run = runs.length - 1) => {
    service.receive(id, { type: "message.delta", messageId: `m${run}`, text });
    service.receive(id, { type: "message.done", messageId: `m${run}`, text });
    service.receive(id, { type: "turn.done" }); runs[run]!.exited(); await drain();
  };
  // Another account signs in: auth stops the provider's runs first (agentAuth/manager.ts), then reports the connection.
  const switchAccount = async (next: { connectionId: string; accountId: string; configDir?: string }) => {
    await service.stopRuns(provider); for (const run of runs) run.exited(); await drain();
    account = { configDir: account.configDir, ...next };
    service.connectionChanged(provider, next.connectionId);
  };
  const setAccount = (next: { connectionId: string; accountId: string }) => { account = { ...account, ...next }; };
  return { dir, service, store, runs, open, prepare, drafts, clock, order, signals, prompt, texts, start, answer, switchAccount, setAccount,
    limit: (resetsAt: number) => { windows = [{ id: "primary", label: "Weekly", periodMins: 10080, usedPercent: 100, resetsAt, limited: true }]; },
    noLimit: () => { windows = []; } };
}
const metadata = (h: ReturnType<typeof fixture>, id: string) => h.store.list().find(m => m.conversationId === id)!;

describe("a person's send to a conversation another sign-in started", () => {
  it("goes on in the same conversation on a new session of the current sign-in, with the excerpt and a boundary", async () => {
    const h = fixture();
    const id = await h.start(); await h.answer(id, "Made the hero bigger");
    const before = metadata(h, id);
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2", configDir: "/profile-2" });
    h.order.length = 0;
    await h.service.send(id, "now the footer", []); await drain();
    const run = h.runs.length - 1;
    expect(h.runs[run]!.sessionId).toBeUndefined();
    const after = metadata(h, id);
    expect(after).toMatchObject({ conversationId: id, root: before.root, canvas: before.canvas, title: before.title,
      owner: { connectionId: "conn-2", accountId: "acct-2" }, session: { sessionId: h.runs[run]!.runner.sessionId, configDir: "/profile-2", cwd: "/repo", runtime: "claude" } });
    const turnId = h.store.read(id).at(-1)!.turnId;
    expect(after.continuedTurns).toEqual([turnId]);
    expect(h.signals).toEqual([{ conversationId: id, turnId, kind: "continued" }]);
    // The boundary goes out before the message, so the thread draws both in one render.
    expect(h.order.indexOf("boundary:continued")).toBeLessThan(h.order.indexOf("user.message"));
    const prompt = h.prompt(run);
    expect(prompt).toContain("previousConversation"); expect(prompt).toContain("make the hero"); expect(prompt).toContain("Made the hero bigger");
    expect(h.texts(id)).toEqual(["make the hero", "now the footer"]);
    // The history carries no new kind of event; a read rebuilds the boundary from the metadata.
    expect(h.store.read(id).map(e => e.type)).toEqual(["user.message", "turn.started", "message.delta", "message.done", "turn.done", "user.message", "turn.started"]);
    expect(h.service.read(id).commands.boundaries).toEqual([{ turnId, kind: "continued" }]);
  });

  it("puts the excerpt in again after a first turn that failed or was stopped, and stops once a turn carrying it is answered", async () => {
    const h = fixture();
    const id = await h.start(); await h.answer(id, "Made the hero");
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2" });
    await h.service.send(id, "first try", []); await drain();
    h.service.receive(id, { type: "turn.failed", code: "process_exited" }); h.runs.at(-1)!.exited(); await drain();
    await h.service.send(id, "second try", []); await drain();
    const second = h.runs.length - 1;
    expect(h.runs[second]!.sessionId).toBe(metadata(h, id).session.sessionId);
    expect(h.prompt(second)).toContain("previousConversation");
    await h.service.interrupt(id, h.store.read(id).at(-1)!.turnId); h.runs.at(-1)!.exited(); await drain();
    await h.service.send(id, "third try", []); await drain();
    expect(h.prompt(h.runs.length - 1)).toContain("previousConversation");
    await h.answer(id, "Done now");
    await h.service.send(id, "plain again", []); await drain();
    expect(h.prompt(h.runs.length - 1)).not.toContain("previousConversation");
    // One continuation, one boundary.
    expect(metadata(h, id).continuedTurns).toHaveLength(1);
    expect(h.signals).toHaveLength(1);
  });

  it("sends a first command as its own text without the excerpt, and the next message carries it", async () => {
    const h = fixture();
    const id = await h.start(); await h.answer(id, "Made the hero");
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2" });
    await h.service.send(id, "/compact", []); await drain();
    expect(h.prompt(h.runs.length - 1)).toBe("/compact");
    await h.answer(id, "Compacted");
    await h.service.send(id, "keep going", []); await drain();
    expect(h.prompt(h.runs.length - 1)).toContain("previousConversation");
  });

  it("continues again after a further account change, drawing a second boundary", async () => {
    const h = fixture();
    const id = await h.start(); await h.answer(id, "one");
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2" });
    await h.service.send(id, "on two", []); await drain(); await h.answer(id, "two");
    await h.switchAccount({ connectionId: "conn-3", accountId: "acct-1" });
    await h.service.send(id, "back on one", []); await drain();
    expect(h.runs.at(-1)!.sessionId).toBeUndefined();
    expect(metadata(h, id).continuedTurns).toHaveLength(2);
    expect(h.service.read(id).commands.boundaries.map(b => b.kind)).toEqual(["continued", "continued"]);
  });

  it("resumes the original session when the original account comes back before any continuation", async () => {
    const h = fixture();
    const id = await h.start(); await h.answer(id, "one");
    const session = metadata(h, id).session.sessionId;
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2" });
    await h.switchAccount({ connectionId: "conn-3", accountId: "acct-1" });
    await h.service.send(id, "same account again", []); await drain();
    expect(h.runs.at(-1)!.sessionId).toBe(session);
    expect(metadata(h, id).continuedTurns).toBeUndefined();
    expect(h.prompt(h.runs.length - 1)).not.toContain("previousConversation");
    expect(h.signals).toEqual([]);
  });

  it("refuses one of two sends from two windows at once as busy", async () => {
    const h = fixture();
    const id = await h.start(); await h.answer(id, "one");
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2" });
    const results = await Promise.allSettled([h.service.send(id, "from window one", []), h.service.send(id, "from window two", [])]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find(r => r.status === "rejected")).toMatchObject({ reason: new Error("busy") });
    expect(metadata(h, id).continuedTurns).toHaveLength(1);
  });

  it("draws no line and reads nothing out when the continued message never reached the history", async () => {
    const h = fixture();
    const id = await h.start(); await h.answer(id, "one");
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2" });
    vi.spyOn(h.store, "appendAll").mockImplementationOnce(() => { throw new Error("unknown"); });
    await expect(h.service.send(id, "lost", [])).rejects.toThrow("unknown");
    expect(h.signals).toEqual([]);
    expect(h.service.read(id).commands.boundaries).toEqual([]);
  });

  it("stops reading the history for the excerpt once a turn carrying it was answered", async () => {
    const h = fixture();
    const id = await h.start(); await h.answer(id, "one");
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2" });
    await h.service.send(id, "continued", []); await drain(); await h.answer(id, "two");
    await h.service.send(id, "learns it was answered", []); await drain(); await h.answer(id, "three");
    const read = vi.spyOn(h.store, "read");
    await h.service.send(id, "plain", []); await drain();
    expect(read).not.toHaveBeenCalled();
    expect(h.prompt(h.runs.length - 1)).not.toContain("previousConversation");
  });

  it("sends the account default when the stored model is not in the current account's list", async () => {
    const h = fixture({ models: [{ id: "sonnet", label: "Sonnet", default: true }] });
    const id = await h.start();
    h.store.save(h.store.list().map(m => m.conversationId === id ? { ...m, model: "opus-only-on-acct-1", effort: "high" } : m));
    await h.answer(id, "one");
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2" });
    await h.service.send(id, "keep going", []); await drain();
    const choice = vi.mocked(h.runs.at(-1)!.runner.send).mock.calls[0]![3];
    expect(choice?.model).toBeUndefined(); expect(choice?.effort).toBeUndefined();
    expect(metadata(h, id).model).toBeUndefined();
  });
});

describe("the other ways a message reaches a conversation another sign-in started", () => {
  it("continues for a queued message that goes out when the running turn ends", async () => {
    const h = fixture();
    const id = await h.start();
    h.service.queue(id, { text: "queued while running", anchors: [] });
    // The judgement prepare makes when the queue goes out is what counts: here it already sees the other account.
    h.setAccount({ connectionId: "conn-2", accountId: "acct-2" });
    await h.answer(id, "Made it", 0);
    expect(h.texts(id)).toEqual(["make the hero", "queued while running"]);
    expect(h.runs.at(-1)!.sessionId).toBeUndefined();
    expect(h.prompt(h.runs.length - 1)).toContain("previousConversation");
    expect(metadata(h, id).continuedTurns).toHaveLength(1);
  });

  it("schedules the usage-limit resend on the new connection and puts the excerpt in the resend", async () => {
    const h = fixture();
    const id = await h.start(); await h.answer(id, "Made the hero");
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2" });
    h.limit(NOW + HOUR);
    await h.service.send(id, "on the new account", []); await drain();
    h.service.receive(id, { type: "turn.failed", code: "rate_limited", detail: "You've hit your usage limit." }); h.runs.at(-1)!.exited();
    h.service.refreshed("/repo"); await drain();
    expect(h.service.scheduled(id).map(item => item.text)).toEqual(["on the new account"]);
    h.noLimit();
    h.clock.advance(HOUR + MIN); await drain();
    expect(h.texts(id)).toEqual(["make the hero", "on the new account", "on the new account"]);
    expect(h.prompt(h.runs.length - 1)).toContain("previousConversation");
    expect(metadata(h, id).continuedTurns).toHaveLength(1);
  });

  it("continues for another conversation agent's message, with the excerpt in its prompt", async () => {
    const h = fixture();
    const target = await h.start(".doan/canvases/b.html", "make the pricing table"); await h.answer(target, "Made the table");
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2" });
    const source = await h.start(".doan/canvases/a.html", "tell the pricing page");
    const sourceRun = h.runs.length - 1;
    const turnId = h.store.read(source).filter(e => e.type === "turn.started").at(-1)!.turnId;
    expect(h.service.requestCanvas(source, turnId, { root: "/repo", path: ".doan/canvases/b.html", text: "Use the new price.", via: "send" })).toBeNull();
    h.service.receive(source, { type: "turn.done" }); h.runs[sourceRun]!.exited(); await drain();
    const targetRun = h.runs.findIndex((run, n) => n > sourceRun && run.sessionId === undefined);
    expect(targetRun).toBeGreaterThan(sourceRun);
    const prompt = h.prompt(targetRun);
    expect(prompt).toContain("handoffText"); expect(prompt).toContain("previousConversation"); expect(prompt).toContain("Made the table");
    expect(metadata(h, target)).toMatchObject({ owner: { connectionId: "conn-2" }, continuedTurns: [expect.any(String)] });
  });
});

describe("reading a continued conversation", () => {
  it("keeps the boundary after a restart, rebuilt from the metadata", async () => {
    const h = fixture();
    const id = await h.start(); await h.answer(id, "one");
    await h.switchAccount({ connectionId: "conn-2", accountId: "acct-2" });
    await h.service.send(id, "two", []); await drain();
    const turnId = h.store.read(id).at(-1)!.turnId;
    const restarted = new ConversationService(new ConversationStore(h.dir), h.prepare, h.open, () => {});
    expect(restarted.read(id).commands.boundaries).toEqual([{ turnId, kind: "continued" }]);
    expect(restarted.read(id).events).toEqual(h.service.read(id).events);
  });
});
