import { beforeEach, describe, expect, test, vi } from "vitest";
import type { ConversationSummary } from "../../main/conversation/summary";
import type { Canvas } from "../../main/conversation/types";
import { prototypeConversationScope, prototypeListElsewhere, prototypeListRows, type PlayingCanvas, type ScopedConversation } from "../../main/prototype/conversationScope";
import type { PrototypeView } from "../../main/prototype/ipc";
import { createPrototypeShowing } from "../../main/prototype/showing";
import type { FolderEntry } from "../../main/view";
import { PrototypeConversationRun, type PrototypeConversationCalls } from "./conversationRun";

// Main's playing canvas moves at once while the window's view of it can arrive late and coalesced
// (A, B, A shows as one A), so the two disagree for a while.

const ROOT = "/w/acme";
const A: Canvas = { id: "a", path: ".doan/canvases/a.html" }, B: Canvas = { id: "b", path: ".doan/canvases/b.html" };
const ENTRIES: FolderEntry[] = [{ kind: "list", path: ROOT, servedRev: 0, canvases: [{ ...A, url: "http://x/a" }, { ...B, url: "http://x/b" }] as never }];
const playingOf = (canvas: Canvas): PlayingCanvas => ({ root: ROOT, canvas: { id: canvas.id! }, path: canvas.path });
const summary = (conversationId: string, canvas: Canvas): ConversationSummary => ({
  conversationId, canvas, title: conversationId, owner: "doan", provider: "claude", fromHome: false, phase: "ended",
  unseen: false, queued: 0, working: false, lastActivityAt: "2026-11-01T12:00:00.000Z", preview: "",
});
const view = (canvas: Canvas, gen: number): PrototypeView => ({
  gen, root: ROOT, path: canvas.path, canvasId: canvas.id!, frame: "f", title: "F", canvas: canvas.id!, phase: "ready", mode: "fit",
  run: { url: `http://x/${canvas.id}`, markWidth: 390, markHeight: 844 }, frames: [{ id: "f", title: "F", size: "390x844", number: 1 }],
  gotos: [], canGoBack: false, canGoForward: false, previousStopped: false, panel: { open: true, width: 280 }, canvasRow: "present",
});
const draft = (text: string) => ({ segments: [{ kind: "text" as const, text }], preset: null, attachments: [], shape: "capsule" as const });
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

let playing: PlayingCanvas;
let generation: number;
let all: ConversationSummary[];
// Main answers a list from the target and the index as they are when the request arrives; delivery waits for a test.
let replies: { payload: unknown; deliver: () => void }[];
let listChanged: (change: { root: string }) => void;
let showing: ReturnType<typeof createPrototypeShowing>;
let run: PrototypeConversationRun;

function play(canvas: Canvas) { playing = playingOf(canvas); generation++; }
function list(payload: unknown): unknown {
  const indexed: ScopedConversation[] = all.map(c => ({ conversationId: c.conversationId, root: ROOT, ...(c.canvas ? { canvas: c.canvas } : {}) }));
  if (!prototypeConversationScope("list", payload, playing, indexed, ENTRIES)) return { error: prototypeListElsewhere(payload, playing) ? "not_playing" : "bad_request" };
  return prototypeListRows(all, playing, ENTRIES);
}

beforeEach(() => {
  vi.stubGlobal("window", {});
  playing = playingOf(A); generation = 1; all = []; replies = [];
  const on = () => () => {};
  showing = createPrototypeShowing({
    playing: () => playing, generation: () => generation, entries: () => ENTRIES,
    conversations: () => all.map(c => ({ conversationId: c.conversationId, root: ROOT, ...(c.canvas ? { canvas: c.canvas } : {}) })),
  });
  const calls = {
    onConversationEvent: on, onConversationStage: on, onConversationTasks: on, onConversationBoundary: on, onWorkChanged: on, onTargetEntry: on, onComposerSettings: on, 
    onConversationListChanged: (listener: typeof listChanged) => { listChanged = listener; return () => {}; },
    listConversations: (payload: unknown) => {
      const reply = list(payload);
      return new Promise(resolve => replies.push({ payload, deliver: () => resolve(reply) }));
    },
    setShowing: async (conversationId: string | null) => showing.set("prototype", { conversationId }),
    getWork: async () => [], rememberedConversation: async () => null, conversationListed: async () => null, readTargetEntry: async () => null, readComposerSettings: async () => null,
    readConversation: async ({ conversationId }: { conversationId: string }) => ({ events: [], lastSeq: 0, conversationId }),
    takeConversationDraft: async () => null, markConversationSeen: async () => {},
    conversationResumeTarget: async () => ({ available: false as const, reason: "no_record" as const }), scheduledMessages: async () => [],
    removeAttachment: async () => true, releaseAttachments: async () => true,
  };
  run = new PrototypeConversationRun(calls as unknown as PrototypeConversationCalls, { changed: () => {}, notice: () => {}, focused: () => true });
  run.connect();
});

async function deliver(index: number) { replies[index]!.deliver(); await flush(); }

test("a list read while main already plays another canvas keeps the conversation the window shows and its draft", async () => {
  all = [summary("ca", A), summary("cb", B)];
  run.setView(view(A, 1));
  await deliver(0);
  expect(run.shown()).toEqual({ kind: "conversation", conversationId: "ca" });
  run.store.setDrafts(drafts => new Map(drafts).set("conversation:ca", draft("keep me")));

  play(B);
  listChanged({ root: ROOT });
  await deliver(1);
  expect(run.shown()).toEqual({ kind: "conversation", conversationId: "ca" });
  expect(run.run.view()).toMatchObject({ kind: "conversation", conversationId: "ca" });
  expect(run.store.drafts.get("conversation:ca")).toEqual(draft("keep me"));
  expect(replies[1]!.payload).toEqual({ root: ROOT, canvas: A });

  run.setView(view(B, 2));
  expect(replies[2]!.payload).toEqual({ root: ROOT, canvas: B });
  await deliver(2);
  expect(run.shown()).toEqual({ kind: "conversation", conversationId: "cb" });
  expect(run.store.drafts.get("conversation:ca")).toEqual(draft("keep me"));
});

// List changes answered "not_playing" while main played B are read again with the view of A, in either order.
test.each(["before", "after"] as const)("list changes answered while main played another canvas are read again with the next view (answer %s the view)", async order => {
  all = [summary("old", A)];
  run.setView(view(A, 1));
  await deliver(0);
  play(B);
  listChanged({ root: ROOT });
  if (order === "before") await deliver(1);
  play(A);
  all = [summary("new", A)];
  run.setView(view(A, 3));
  if (order === "after") await deliver(1);
  expect(replies).toHaveLength(3);
  expect(replies[2]!.payload).toEqual({ root: ROOT, canvas: A });
  await deliver(2);
  expect(run.shown()).toEqual({ kind: "conversation", conversationId: "new" });
});

test("a read of the canvas from before A, B, A that answers last does not replace the newer list or drop its draft", async () => {
  all = [summary("old", A)];
  run.setView(view(A, 1));
  play(B);
  run.setView(view(B, 2));
  play(A);
  all = [summary("new", A)];
  run.setView(view(A, 3));
  expect(replies).toHaveLength(3);
  await deliver(2);
  expect(run.shown()).toEqual({ kind: "conversation", conversationId: "new" });
  run.store.setDrafts(drafts => new Map(drafts).set("conversation:new", draft("unsent")));

  await deliver(1);
  await deliver(0);
  expect(run.shown()).toEqual({ kind: "conversation", conversationId: "new" });
  expect(run.store.drafts.get("conversation:new")).toEqual(draft("unsent"));
});

test("the open panel's conversation stays reported to main after A, B, A reached the window as one view of A", async () => {
  all = [summary("ca", A)];
  run.setView(view(A, 1));
  await deliver(0);
  expect(showing.shown()).toBe("ca");

  // Main counted two changes of the playing canvas; the window saw only the last view, of A again.
  play(B);
  play(A);
  run.setView(view(A, 3));
  await flush();
  expect(run.run.view()).toMatchObject({ kind: "conversation", conversationId: "ca" });
  expect(showing.shown()).toBe("ca");
});

// main sends this window only the playing canvas's events and task sets, and reads only its conversations
// (prototypeConversationScope "read"), so a conversation is read again once its canvas plays again.
describe("a conversation whose canvas plays again", () => {
  const at = "2026-11-01T12:00:00.000Z";
  const started = { v: 1, conversationId: "ca", seq: 1, type: "turn.started", turnId: "t1", at };
  const ended = { v: 1, conversationId: "ca", seq: 2, type: "task.done", turnId: "t1", at, taskId: "k1", kind: "command", description: "", status: "completed" };
  const running = { taskId: "k1", description: "", kind: "command", startedAt: 0, backgrounded: true, turnId: "t1" };
  let history: unknown[];
  let set: { conversationId: string; rev: number; tasks: unknown[] };
  let reads: string[];
  beforeEach(() => {
    history = [started]; set = { conversationId: "ca", rev: 1, tasks: [running] }; reads = [];
    // The window's calls are fixed at construction, so the read is swapped on the same object.
    (run as unknown as { calls: { readConversation: (payload: { conversationId: string }) => Promise<unknown> } }).calls.readConversation = async payload => {
      reads.push(payload.conversationId);
      const indexed: ScopedConversation[] = all.map(c => ({ conversationId: c.conversationId, root: ROOT, ...(c.canvas ? { canvas: c.canvas } : {}) }));
      if (!prototypeConversationScope("read", payload, playing, indexed, ENTRIES)) return { error: "bad_request" };
      return { events: history, lastSeq: (history.at(-1) as { seq: number }).seq, tasks: set };
    };
    all = [summary("ca", A), summary("cb", B)];
  });
  const shownRead = async () => { run.setView(view(A, generation)); await deliver(replies.length - 1); await flush(); };

  test("A, B, A: it reads again on the way back, never while B plays, and the refused read leaves nothing in error", async () => {
    await shownRead();
    expect(run.store.tasksOf("ca")).toHaveLength(1);
    play(B);
    run.setView(view(B, generation));
    await deliver(replies.length - 1);
    await flush();
    expect(reads.filter(id => id === "ca")).toHaveLength(1);
    // The task ended while B played; main sent this window nothing of it.
    history = [started, ended]; set = { conversationId: "ca", rev: 2, tasks: [] };
    play(A);
    await shownRead();
    expect(run.store.thread("ca")?.read).toBe("ready");
    expect(run.store.thread("ca")?.events.map(e => e.seq)).toEqual([1, 2]);
    expect(run.store.tasksOf("ca")).toEqual([]);
  });

  test("A, B, A reaching the window as one view of A (same canvas, new play) reads again too", async () => {
    await shownRead();
    play(B);
    history = [started, ended]; set = { conversationId: "ca", rev: 2, tasks: [] };
    play(A);
    run.setView(view(A, generation));
    await flush();
    expect(run.store.thread("ca")?.events.map(e => e.seq)).toEqual([1, 2]);
    expect(run.store.tasksOf("ca")).toEqual([]);
  });

  test("a first read still out when the canvas plays again is followed by this play's read, so its late answer is not the last word", async () => {
    // The first read's answer is the snapshot main had when asked, delivered only when the test says.
    const calls = (run as unknown as { calls: { readConversation: (payload: { conversationId: string }) => Promise<unknown> } }).calls;
    const answer = calls.readConversation;
    let release!: () => void;
    let first = true;
    calls.readConversation = async payload => {
      const reply = await answer(payload);
      if (!first) return reply;
      first = false;
      return new Promise(resolve => { release = () => resolve(reply); });
    };
    await shownRead();
    expect(run.store.thread("ca")?.read).toBe("loading");
    play(B);
    run.setView(view(B, generation));
    await deliver(replies.length - 1);
    // The task ended while B played; main sent this window nothing of it.
    history = [started, ended]; set = { conversationId: "ca", rev: 2, tasks: [] };
    play(A);
    await shownRead();
    release();
    await flush();
    await flush();
    expect(run.store.thread("ca")?.read).toBe("ready");
    expect(run.store.thread("ca")?.events.map(e => e.seq)).toEqual([1, 2]);
    expect(run.store.tasksOf("ca")).toEqual([]);
  });

  test("a read again that main refuses because it moved on keeps what the window had, and the next play reads", async () => {
    await shownRead();
    // main already plays B while the window's view is a new play of A.
    play(B);
    play(A);
    const gen = generation;
    play(B);
    run.setView(view(A, gen));
    await flush();
    expect(run.store.thread("ca")?.read).toBe("ready");
    expect(run.store.tasksOf("ca")).toHaveLength(1);
    history = [started, ended]; set = { conversationId: "ca", rev: 2, tasks: [] };
    play(A);
    run.setView(view(A, generation));
    await flush();
    expect(run.store.thread("ca")?.read).toBe("ready");
    expect(run.store.tasksOf("ca")).toEqual([]);
  });
});
