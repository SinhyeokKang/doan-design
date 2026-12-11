import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conversationHandler } from "./ipc";
import { ConversationService, type OpenRunner, type Prepare, type Runner } from "./service";
import { ConversationStore } from "./store";
import { DraftStore } from "./drafts";
import type { Anchor, Canvas } from "./types";

// Every way a message goes out (start, send, queue and its flush, Send now, a scheduled send) carries the document the
// main window's panel showed when the person pressed Send, in the prompt and in the message record.
const paths: string[] = [];
afterEach(() => { vi.restoreAllMocks(); paths.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })); });

const OLD = ".doan/canvases/checkout-flow.html";

const NOW = Date.parse("2026-11-13T07:00:00.000Z"), RESET = NOW + 3_600_000;
function setup(limit = false) {
  const dir = mkdtempSync(join(tmpdir(), "doan-viewing-send-")); paths.push(dir);
  const store = new ConversationStore(dir); const runners: Runner[] = [];
  const open = vi.fn<OpenRunner>(async input => {
    const runner: Runner = { sessionId: input.sessionId ?? `s${runners.length + 1}`, send: vi.fn(async () => {}), answer: () => false, stop: vi.fn(async () => {}), close: vi.fn(async () => {}) };
    runners.push(runner); return runner;
  });
  const owner = { kind: "doan" as const, provider: "claude" as const, connectionId: "c", accountId: "a", workspaceId: "o", profile: "p" };
  const prepare = vi.fn<Prepare>(async (_request, stored) => ({ runtime: "claude" as const, configDir: "/profile", cwd: "/repo", command: "/fake", env: {}, owner, ...(stored ? { sessionId: stored.session.sessionId } : {}) }));
  const listed: Canvas[] = [{ path: OLD, id: "checkout" }];
  const draftsDir = join(dir, "conversations");
  const drafts = new DraftStore(draftsDir);
  let unreadable = false, now = NOW;
  const timers = new Set<{ at: number; run: () => void }>();
  const clock = { now: () => now, setTimer: (run: () => void, ms: number) => { const timer = { at: now + ms, run }; timers.add(timer); return timer; }, clearTimer: (timer: unknown) => { timers.delete(timer as { at: number; run: () => void }); } };
  const windows = [{ id: "five_hour", label: "5-hour", periodMins: 300, usedPercent: 100, resetsAt: RESET, limited: true as const }];
  const service = new ConversationService(store, prepare, open, () => {}, undefined, 10_000, () => { if (unreadable) throw new Error("unknown"); return listed; }, () => {},
    { drafts, ...(limit ? { limitWindows: async () => windows, clock } : {}) });
  if (limit) service.connectionChanged("claude", "c");
  const advance = (ms: number) => { now += ms; for (const timer of [...timers].sort((a, b) => a.at - b.at)) if (timer.at <= now && timers.has(timer)) { timers.delete(timer); timer.run(); } };
  const shown: { value: { path: string; title: string } | undefined } = { value: undefined };
  const base = conversationHandler(service, () => [{ path: "/repo", kind: "list", canvases: listed }]);
  const handle = (allowed: boolean, method: Parameters<typeof base>[1], raw: unknown) => base(allowed, method, raw, undefined, root => root === "/repo" ? shown.value : undefined);
  const move = (to: string) => { listed.splice(0, listed.length, { path: to, id: "checkout" }); };
  const userMessages = (id: string) => store.read(id).filter(e => e.type === "user.message");
  const prompts = () => runners.flatMap(r => vi.mocked(r.send).mock.calls.map(call => call[0]));
  const start = async (text = "x", anchors: Anchor[] = []) => (await handle(true, "start", { root: "/repo", mode: "newDesign", runtime: "claude", text, anchors }) as { conversationId: string }).conversationId;
  const failList = (on: boolean) => { unreadable = on; };
  return { service, store, handle, open, runners, listed, move, userMessages, prompts, start, failList, advance, shown, draftsDir };
}

const SPEC = { path: ".doan/canvases/checkout.spec.md", title: "Checkout spec" };
const OTHER = { path: ".doan/canvases/checkout.copy.md", title: "Copy" };

describe("viewing at Send", () => {
  it("a start carries the shown document in the prompt's context and the message record", async () => {
    const h = setup(); h.shown.value = SPEC;
    const id = await h.start("Build this");
    expect(h.prompts()[0]).toContain(`"viewing":{"doc":{"path":"${SPEC.path}","title":"${SPEC.title}"}}`);
    expect(h.userMessages(id)[0]).toMatchObject({ viewing: SPEC });
  });

  it("a send with the panel folded carries none", async () => {
    const h = setup();
    const id = await h.start();
    h.service.receive(id, { type: "turn.done" }); h.open.mock.calls[0]![2]();
    await h.handle(true, "send", { conversationId: id, text: "next", anchors: [] });
    await vi.waitFor(() => expect(h.userMessages(id)).toHaveLength(2));
    expect(h.userMessages(id)[1]).not.toHaveProperty("viewing");
    expect(h.prompts().at(-1)).not.toContain("\"viewing\"");
  });

  it("a queued message keeps the document shown when it was queued, not when the queue goes out", async () => {
    const h = setup();
    const id = await h.start();
    h.shown.value = SPEC;
    await h.handle(true, "queue", { conversationId: id, text: "one", anchors: [] });
    h.shown.value = OTHER;
    h.service.receive(id, { type: "turn.done" }); h.open.mock.calls[0]![2]();
    await vi.waitFor(() => expect(h.userMessages(id)).toHaveLength(2));
    expect(h.userMessages(id)[1]).toMatchObject({ text: "one", viewing: SPEC });
    expect(h.prompts().at(-1)).toContain(SPEC.path);
    expect(h.prompts().at(-1)).not.toContain(OTHER.path);
  });

  it("a message sent now into the running turn keeps its queue-time document", async () => {
    const h = setup();
    const id = await h.start();
    const steer = vi.fn(async (_prompt: string, _turnId: string, _messageId: string) => {});
    h.runners[0]!.steer = steer;
    h.shown.value = SPEC;
    const queued = await h.handle(true, "queue", { conversationId: id, text: "now", anchors: [] }) as { itemId: string };
    h.shown.value = undefined;
    const sent = h.handle(true, "sendQueuedNow", { conversationId: id, itemId: queued.itemId });
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce());
    expect(steer.mock.calls[0]![0]).toContain(SPEC.path);
    h.open.mock.calls[0]![0].steerConsumed!(steer.mock.calls[0]![2]);
    await sent;
    expect(h.userMessages(id).at(-1)).toMatchObject({ text: "now", viewing: SPEC });
  });

  it("a scheduled send keeps the document shown at Send", async () => {
    const h = setup(true);
    const id = await h.start();
    h.service.receive(id, { type: "activity", kind: "read", summary: "Reading files" });
    h.service.receive(id, { type: "turn.failed", code: "rate_limited", detail: "Rate limited" }); h.service.refreshed("/repo");
    await vi.waitFor(() => expect(h.service.list("/repo")[0]).toMatchObject({ limitResetsAt: new Date(RESET).toISOString(), working: false }));
    h.shown.value = SPEC;
    expect(await h.handle(true, "send", { conversationId: id, text: "later", anchors: [] })).toEqual({ scheduled: expect.anything() });
    h.shown.value = OTHER;
    h.open.mock.calls[0]![2]();
    h.advance(2 * 3_600_000);
    await vi.waitFor(() => expect(h.userMessages(id)).toHaveLength(2));
    expect(h.userMessages(id)[1]).toMatchObject({ text: "later", viewing: SPEC });
  });

  it("the prompt and the record carry the same bounded title", async () => {
    const h = setup(); h.shown.value = { path: SPEC.path, title: "Spec\u202e title\n" };
    const id = await h.start("Build this");
    expect(h.userMessages(id)[0]).toMatchObject({ viewing: { path: SPEC.path, title: "Spec  title" } });
    expect(h.prompts()[0]).toContain(`"title":"Spec  title"`);
  });
});

describe("viewing kept in drafts.json", () => {
  // A title doan ls lists can keep format characters (U+200B) that the prompt drops; the queue must store what its reader
  // accepts, or the restart finds the conversation's drafts damaged and the queued message is lost.
  it("a queued message with a format character in the title reads back after a restart", async () => {
    const h = setup(true);
    const id = await h.start();
    h.shown.value = { path: SPEC.path, title: "API​spec" };
    await h.handle(true, "queue", { conversationId: id, text: "queued", anchors: [] });
    expect(new DraftStore(h.draftsDir).inspect(id).draft).toMatchObject({ text: "queued" });
  });

  it("a scheduled message with a format character in the title reads back after a restart", async () => {
    const h = setup(true);
    const id = await h.start();
    h.service.receive(id, { type: "activity", kind: "read", summary: "Reading files" });
    h.service.receive(id, { type: "turn.failed", code: "rate_limited", detail: "Rate limited" }); h.service.refreshed("/repo");
    await vi.waitFor(() => expect(h.service.list("/repo")[0]).toMatchObject({ limitResetsAt: new Date(RESET).toISOString(), working: false }));
    h.shown.value = { path: SPEC.path, title: "API\u200bspec" };
    expect(await h.handle(true, "send", { conversationId: id, text: "later", anchors: [] })).toEqual({ scheduled: expect.anything() });
    expect(new DraftStore(h.draftsDir).inspect(id).draft).toMatchObject({ text: "later" });
  });
});
