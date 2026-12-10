import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { isValidElement, type ReactNode } from "react";
import type { AttachmentResult } from "../main/attachments";
import type { Canvas } from "../main/conversation/types";
import type { FolderEntry } from "../main/view";
import type { ListView } from "./conversationStore";
import type { AttachmentDraft } from "./homeComposer";

// The canvas conversation panel body, run with hooks as plain state (the App tests' no-DOM style).
const hooks = vi.hoisted(() => ({
  states: [] as unknown[], refs: [] as { current: unknown }[], effects: [] as ({ deps: unknown[] | undefined; cleanup?: () => void } | undefined)[],
  pending: [] as (() => void)[], cursor: 0, refCursor: 0, effectCursor: 0, dirty: false,
}));
vi.mock("react", async original => {
  const actual = await original<typeof import("react")>();
  const effect = (run: () => unknown, deps?: unknown[]) => {
    const index = hooks.effectCursor++, previous = hooks.effects[index];
    if (previous && deps && previous.deps && deps.length === previous.deps.length && deps.every((dep, i) => Object.is(dep, previous.deps![i]))) return;
    const slot: { deps: unknown[] | undefined; cleanup?: () => void } = { deps };
    hooks.effects[index] = slot;
    hooks.pending.push(() => { previous?.cleanup?.(); const cleanup = run(); if (typeof cleanup === "function") slot.cleanup = cleanup as () => void; });
  };
  return {
    ...actual,
    useState: (initial: unknown) => {
      const index = hooks.cursor++;
      if (!(index in hooks.states)) hooks.states[index] = typeof initial === "function" ? (initial as () => unknown)() : initial;
      return [hooks.states[index], (next: unknown) => {
        const value = typeof next === "function" ? (next as (value: unknown) => unknown)(hooks.states[index]) : next;
        if (!Object.is(value, hooks.states[index])) { hooks.states[index] = value; hooks.dirty = true; }
      }];
    },
    useRef: (value: unknown) => { const index = hooks.refCursor++; if (!(index in hooks.refs)) hooks.refs[index] = { current: value }; return hooks.refs[index]; },
    useEffect: effect, useLayoutEffect: effect,
    useId: () => "thread-id", useMemo: (create: () => unknown) => create(), useImperativeHandle: () => {},
    useContext: (context: { _currentValue?: unknown }) => context._currentValue,
  };
});

const clipboard = vi.hoisted(() => ({ copy: vi.fn() }));
vi.mock("./copyText", () => ({ copyText: clipboard.copy }));
const { CanvasConversation } = await import("./CanvasConversationPanel");
const { CanvasRun } = await import("./canvasRun");
const { ConversationStore } = await import("./conversationStore");
const { DockedSupport, modelsKey } = await import("./dockedSupport");
const { draftKey } = await import("./dockedRules");

const ROOT = "/w/acme";
const CANVAS: Canvas = { path: ".doan/canvases/checkout.html", id: "checkout" };
const ENTRY: FolderEntry = { path: ROOT, kind: "list", servedRev: 0, canvases: [{ path: CANVAS.path, id: "checkout", url: "u" }] };
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

// The prototype window has no `window.doan`: its page hands the panel body a call object instead. These run the body
// without the global and check each call went to the object given.
beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = [];
  vi.stubGlobal("window", {});
});
afterEach(() => vi.unstubAllGlobals());

function render(component: () => ReactNode): ReactNode {
  for (let round = 0; round < 20; round++) {
    hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.pending = []; hooks.dirty = false;
    const tree = component();
    for (const run of hooks.pending) run();
    if (!hooks.dirty) return tree;
  }
  throw new Error("did not settle");
}
function dockedProps(node: ReactNode): Record<string, unknown> | null {
  if (Array.isArray(node)) { for (const child of node) { const found = dockedProps(child); if (found) return found; } return null; }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const element = node as { type: unknown; props: Record<string, unknown> & { children?: ReactNode } };
  if (typeof element.type === "function" && element.type.name === "DockedComposer") return element.props;
  return dockedProps(element.props.children);
}

function fakeCalls() {
  return {
    onAgentAuth: vi.fn(() => () => {}),
    onAgentUsage: vi.fn(() => () => {}), onWindowVisible: vi.fn(() => () => {}), readAgentUsage: vi.fn(async () => []),
    listConversationSkills: vi.fn(async () => ({ skills: [] })),
    listConversationModels: vi.fn(async () => ({ models: [{ id: "opus", label: "Opus", default: true, efforts: ["high"] }] })),
    designSkills: { list: vi.fn(async () => ({ v: 1 as const, ok: true as const, result: { version: "1", presets: [] } })), get: vi.fn() },
    startConversation: vi.fn(async (_request: unknown) => ({ conversationId: "c9" })),
    sendConversation: vi.fn(async (_request: unknown) => undefined),
    queueConversation: vi.fn(async (_request: unknown) => ({ itemId: "q1" })),
    readConversation: vi.fn(() => new Promise<never>(() => {})),
    takeConversationDraft: vi.fn(async () => null),
    scheduledMessages: vi.fn(async () => []),
    sendQueuedNow: vi.fn(async () => undefined), removeQueuedMessage: vi.fn(async () => undefined), interruptConversation: vi.fn(async () => undefined),
    answerConversationPermission: vi.fn(async () => undefined), answerConversationQuestion: vi.fn(async () => undefined), setConversationPermissionMode: vi.fn(async () => undefined),
    chooseAttachments: vi.fn(async () => []), addAttachmentFiles: vi.fn(async (_files: readonly File[]): Promise<AttachmentResult[] | null> => []), addPastedImage: vi.fn(async () => null), addPastedText: vi.fn(async (_text: string, _meta: { lines: number; excerpt: string }): Promise<AttachmentResult | null> => null), droppedPath: vi.fn(() => null),
    removeAttachment: vi.fn(async () => true), releaseAttachments: vi.fn(async () => true), recheckAttachments: vi.fn(async () => []), attachmentsFromPaths: vi.fn(async () => []),
    openLink: vi.fn(async () => true),
  };
}

async function headless(calls: ReturnType<typeof fakeCalls>, list: ListView = []) {
  const { authStatus } = await import("../main/agentAuth/state");
  const store = new ConversationStore({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, notice: vi.fn(), changed: vi.fn() }, calls);
  const run = new CanvasRun({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, reread: vi.fn(), markSeen: vi.fn(), focused: () => true, changed: vi.fn() }, store);
  run.show({ root: ROOT, canvas: CANVAS });
  run.sync();
  await flush();
  const support = new DockedSupport(() => {}, calls);
  support.auth = { revision: 1, providers: [authStatus({ provider: "claude", generation: 1, verified: true, expired: false, connection: { provider: "claude", connectionId: "c", profile: "claude", account: { id: "a", workspace: "org", email: "ada@example.com" } }, attempt: null, error: null, phase: "connected" }, { cli: "found", version: "supported", tools: "ready" }, 1)] };
  support.models = { [modelsKey(ROOT, "claude", 1)]: { models: [{ id: "opus", label: "Opus", default: true, efforts: ["high"] }] } };
  // No Pick, no Capture area and no field link: the prototype window has no board.
  const panel = () => CanvasConversation({
    calls, run, support, target: { root: ROOT, canvas: CANVAS }, canvasName: "checkout", project: "acme-web", entry: ENTRY, list, seen: new Set(),
    prefs: null, defaults: null, now: Date.parse("2026-11-01T15:00:00"), blocked: null, frames: [], locateDisabled: false, arrival: null, onArrived: vi.fn(),
    onLocate: vi.fn(async () => "shown" as const), onSettings: vi.fn(), onNotice: vi.fn(),
  });
  return { run, store, support, panel };
}

test("the canvas panel used by the prototype refuses to send or queue in a Cursor history", async () => {
  const calls = fakeCalls();
  const { run, store, panel } = await headless(calls, [{
    conversationId: "legacy", provider: "cursor", owner: "doan", canvas: CANVAS, title: "Checkout",
    fromHome: false, phase: "ended", unseen: false, queued: 0, working: false, lastActivityAt: "2026-11-01T00:00:00Z", preview: "",
  }]);
  run.select("legacy");
  const composer = dockedProps(render(panel))! as unknown as import("./DockedComposer").DockedComposerProps;
  expect(composer.mode).toEqual({ kind: "existing", provider: "cursor", conversationId: "legacy" });
  const message = { text: "Continue the layout", anchors: [], attachments: [] };
  expect(await composer.onSend(message)).toEqual({ error: "session_unavailable" });
  expect(await composer.onQueue(message)).toEqual({ error: "session_unavailable" });
  expect(calls.sendConversation).not.toHaveBeenCalled();
  expect(calls.queueConversation).not.toHaveBeenCalled();
  expect(store.queue("legacy")).toEqual([]);
});

// A shown conversation the list has not named holds its field until the list answers; a failed read gives the normal
// composer back (main still refuses a send to a read-only one).
test("a shown conversation's pending lock holds while the list is read and clears when the read fails", async () => {
  const waiting = await headless(fakeCalls(), []);
  waiting.run.select("unlisted");
  expect(dockedProps(render(waiting.panel))).toMatchObject({ pending: true });
  const failed = await headless(fakeCalls(), "error");
  failed.run.select("unlisted");
  expect(failed.run.view()).toMatchObject({ kind: "conversation", conversationId: "unlisted" });
  expect(dockedProps(render(failed.panel))).toMatchObject({ pending: false });
});

// One that ran on the person's own setup is read-only in the prototype window too: its thread has nothing that sends.
test("the canvas panel used by the prototype reads a legacy external history and refuses to send or queue", async () => {
  const calls = fakeCalls();
  const { run, panel } = await headless(calls, [{
    conversationId: "terminal", provider: "claude", owner: "legacy-external", canvas: CANVAS, title: "Checkout",
    fromHome: false, phase: "ended", unseen: false, queued: 0, working: false, lastActivityAt: "2026-11-01T00:00:00Z", preview: "",
  }]);
  run.select("terminal");
  const tree = render(panel);
  const composer = dockedProps(tree)! as unknown as import("./DockedComposer").DockedComposerProps;
  expect(composer.mode).toEqual({ kind: "existing", provider: "claude", conversationId: "terminal", owner: "legacy-external" });
  expect(composer.sendNow).toBe(false);
  // Read-only: no Quote, and the thread hides what would send.
  expect(threadProps(tree)).toMatchObject({ readOnly: true });
  expect(threadProps(tree)).not.toHaveProperty("onQuote");
  const message = { text: "Continue the layout", anchors: [], attachments: [] };
  expect(await composer.onSend(message)).toEqual({ error: "session_unavailable" });
  expect(await composer.onQueue(message)).toEqual({ error: "session_unavailable" });
  expect(calls.sendConversation).not.toHaveBeenCalled();
});

// The open canvas's chips Fit in place in the main window's panel; with canvasChipFits false (the prototype window) every
// canvas chip opens, so none takes the path-only tooltip.
test("the composer's canvas chips Fit in place for the open canvas only while canvasChipFits is not false", async () => {
  const calls = fakeCalls();
  const { run, support } = await headless(calls);
  const panel = (fits?: boolean) => () => CanvasConversation({
    calls, run, support, target: { root: ROOT, canvas: CANVAS }, canvasName: "checkout", project: "acme-web", entry: ENTRY, list: [], seen: new Set(),
    prefs: null, defaults: null, now: Date.parse("2026-11-01T15:00:00"), blocked: null, frames: [], locateDisabled: false, arrival: null, onArrived: vi.fn(),
    onLocate: vi.fn(async () => "shown" as const), onCanvasChip: vi.fn(async () => null), onSettings: vi.fn(), onNotice: vi.fn(), ...(fits === undefined ? {} : { canvasChipFits: fits }),
  });
  expect(dockedProps(render(panel()))!.fitCanvasId).toBe(CANVAS.id);
  expect(dockedProps(render(panel(false)))!.fitCanvasId).toBeNull();
});

test("the panel body renders, reads and starts a conversation through the call object, without window.doan", async () => {
  expect((window as { doan?: unknown }).doan).toBeUndefined();
  const calls = fakeCalls();
  const { panel } = await headless(calls);
  const tree = render(panel);
  await flush();
  expect(calls.onAgentAuth).toHaveBeenCalledOnce();
  expect(calls.listConversationSkills).toHaveBeenCalledWith({ root: ROOT, provider: "claude" });
  const composer = dockedProps(tree)! as { pick?: unknown; link?: unknown; onSend(request: unknown): Promise<unknown>; onAttach(): void };
  expect(composer.pick).toBeUndefined();
  // The reply names the conversation the panel now shows (a command's leftover draft follows it).
  expect(await composer.onSend({ text: "This button does nothing", anchors: [{ frame: { id: "pay", title: "Pay" } }], attachments: [] })).toEqual({ ok: true, conversationId: "c9" });
  expect(calls.startConversation.mock.calls[0]![0]).toMatchObject({ root: ROOT, mode: "new", runtime: "claude", canvas: CANVAS, text: "This button does nothing", anchors: [{ frame: { id: "pay", title: "Pay" } }] });
  composer.onAttach();
  await flush();
  expect(calls.chooseAttachments).toHaveBeenCalledOnce();
});

test("the docked support reads presets, models and a permission mode through the call object", async () => {
  const calls = fakeCalls();
  const support = new DockedSupport(() => {}, calls);
  support.readPresets();
  support.readModels(ROOT, "claude");
  support.pickPermission("conversation:c1", "c1", "plan");
  await flush();
  expect(calls.designSkills.list).toHaveBeenCalledOnce();
  expect(calls.listConversationModels).toHaveBeenCalledWith({ root: ROOT, runtime: "claude" });
  expect(calls.setConversationPermissionMode).toHaveBeenCalledWith({ conversationId: "c1", permissionMode: "plan" });
});

test("the store reads a thread and takes a returned draft through the call object", async () => {
  const calls = fakeCalls();
  const list = [{ conversationId: "c1", returnedDraft: true }] as unknown as ListView;
  const store = new ConversationStore({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, notice: vi.fn(), changed: vi.fn() }, calls);
  store.track("c1");
  store.takeDraft(ROOT, "c1");
  await flush();
  expect(calls.readConversation).toHaveBeenCalledWith({ conversationId: "c1" });
  expect(calls.takeConversationDraft).toHaveBeenCalledWith({ conversationId: "c1" });
});

// An existing conversation's composer: its send, queue and attachment paths, still without window.doan.
async function existing(calls: ReturnType<typeof fakeCalls>, onNotice = vi.fn(), blocked: string | null = null) {
  const list: ListView = [{ conversationId: "c1", canvas: CANVAS, title: "Ideas", owner: "doan", provider: "claude", fromHome: false,
    phase: "running", unseen: false, queued: 0, working: true, lastActivityAt: "2026-11-01T00:00:00.000Z", preview: "" }];
  const store = new ConversationStore({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, notice: vi.fn(), changed: vi.fn() }, calls);
  const run = new CanvasRun({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, reread: vi.fn(), markSeen: vi.fn(), focused: () => true, changed: vi.fn() }, store);
  run.show({ root: ROOT, canvas: CANVAS });
  run.sync();
  await flush();
  const support = new DockedSupport(() => {}, calls);
  const tree = render(() => CanvasConversation({
    calls, run, support, target: { root: ROOT, canvas: CANVAS }, canvasName: "checkout", project: "acme-web", entry: ENTRY, list, seen: new Set(),
    prefs: null, defaults: null, now: Date.parse("2026-11-01T15:00:00"), blocked, frames: [], locateDisabled: false, arrival: null, onArrived: vi.fn(),
    onLocate: vi.fn(async () => "shown" as const), onSettings: vi.fn(), onNotice,
  }));
  expect(run.view()).toMatchObject({ kind: "conversation", conversationId: "c1" });
  const composer = dockedProps(tree)! as {
    onSend(request: unknown): Promise<unknown>; onQueue(request: unknown): Promise<unknown>;
    onFiles(files: File[], pasted: boolean): void; onAttachmentRemoved(attachment: AttachmentDraft): void;
  };
  return { store, composer, tree };
}

test("an existing conversation's send and queue go through the call object", async () => {
  const calls = fakeCalls();
  const { store, composer } = await existing(calls);
  const anchors = [{ frame: { id: "pay", title: "Pay" } }];
  expect(await composer.onSend({ text: "{{1}} Tighten it", anchors, attachments: [] })).toEqual({ ok: true });
  expect(calls.sendConversation.mock.calls[0]![0]).toMatchObject({ conversationId: "c1", text: "{{1}} Tighten it", anchors });
  expect(await composer.onQueue({ text: "{{1}} Then this", anchors, attachments: [] })).toEqual({ ok: true, itemId: "q1" });
  expect(calls.queueConversation).toHaveBeenCalledWith({ conversationId: "c1", text: "{{1}} Then this", anchors });
  expect(store.queue("c1").map(item => item.id)).toEqual(["q1"]);
  expect(calls.startConversation).not.toHaveBeenCalled();
});

test("a file main checks after its chip was removed, and a held chip's removal, give their ids back through the call object", async () => {
  const calls = fakeCalls();
  let answer!: (results: AttachmentResult[]) => void;
  calls.addAttachmentFiles.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
  const { store, composer } = await existing(calls);
  composer.onFiles([new File(["notes"], "notes.md", { type: "text/markdown" })], false);
  expect(calls.addAttachmentFiles).toHaveBeenCalledOnce();
  expect(store.drafts.get("conversation:c1")?.attachments).toHaveLength(1);
  // The chip leaves the draft before main answers: main's late id has no chip to land on.
  store.setDrafts(() => new Map());
  answer([{ ok: true, attachment: { id: "late", name: "notes.md", kind: "file", pasted: false, size: 5, path: "/u/notes.md" } }]);
  await flush();
  expect(calls.removeAttachment).toHaveBeenCalledWith("late");
  // A chip a returned queue held: removed, then released.
  composer.onAttachmentRemoved({ key: "k", id: "held", name: "a.md", kind: "file", pasted: false, status: "ready", held: true });
  await flush();
  expect(calls.removeAttachment).toHaveBeenCalledWith("held");
  expect(calls.releaseAttachments).toHaveBeenCalledWith(["held"]);
});

// The prototype window's composer takes the same lists and rules as the canvas panel's: an ACP conversation's commands
// come by its id through the window's call object, and a card lands in the shared store for the thread.
test("an ACP conversation's commands, unconfirmed names and card reach the composer through the call object", async () => {
  const calls = fakeCalls();
  calls.listConversationSkills.mockImplementation(async () => ({ skills: [{ kind: "command", name: "compact", description: "" }], passthrough: ["share"] }) as never);
  const list: ListView = [{ conversationId: "c1", canvas: CANVAS, title: "Ideas", owner: "doan", provider: "copilot", fromHome: false,
    phase: "ended", unseen: false, queued: 0, working: false, lastActivityAt: "2026-11-01T00:00:00.000Z", preview: "" }];
  const store = new ConversationStore({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, notice: vi.fn(), changed: vi.fn() }, calls);
  const run = new CanvasRun({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, reread: vi.fn(), markSeen: vi.fn(), focused: () => true, changed: vi.fn() }, store);
  run.show({ root: ROOT, canvas: CANVAS });
  run.sync();
  await flush();
  const support = new DockedSupport(() => {}, calls);
  const panel = () => CanvasConversation({
    calls, run, support, target: { root: ROOT, canvas: CANVAS }, canvasName: "checkout", project: "acme-web", entry: ENTRY, list, seen: new Set(),
    prefs: null, defaults: null, now: Date.parse("2026-11-01T15:00:00"), blocked: null, frames: [], locateDisabled: false, arrival: null, onArrived: vi.fn(),
    onLocate: vi.fn(async () => "shown" as const), onSettings: vi.fn(), onNotice: vi.fn(),
  });
  render(panel);
  await flush();
  expect(calls.listConversationSkills).toHaveBeenCalledWith({ root: ROOT, provider: "copilot", conversationId: "c1" });
  const composer = dockedProps(render(panel))! as { skills: unknown; passthrough: unknown; onCard(card: unknown): void };
  expect(composer.skills).toEqual([{ kind: "command", name: "compact", description: "" }]);
  expect(composer.passthrough).toEqual(["share"]);
  const card = { title: "/model doesn’t run in Doan", body: "Choose the model from the model picker.", action: null };
  composer.onCard(card);
  expect(store.card("conversation:c1")).toBe(card);
});

// The start's reply and the list's push of the new conversation come in either order: while the start is out the draft
// never moves (followNewConversation's guard); once the reply names it the composer settles the leftover (settleSent).
test.each(["reply first", "push first"] as const)("a command's leftover follows the conversation it started (%s)", async order => {
  const { settleSent } = await import("./dockedRules");
  const calls = fakeCalls();
  let answer!: (reply: { conversationId: string }) => void;
  calls.startConversation.mockImplementation(() => new Promise(resolve => { answer = resolve; }) as never);
  let list: ListView = [];
  const host = { list: () => list, readsStarted: () => 1, readsApplied: () => 1, notice: vi.fn(), changed: vi.fn() };
  const store = new ConversationStore(host, calls);
  const run = new CanvasRun({ ...host, reread: vi.fn(), markSeen: vi.fn(), focused: () => true }, store);
  run.show({ root: ROOT, canvas: CANVAS });
  run.sync();
  await flush();
  const support = new DockedSupport(() => {}, calls);
  const { authStatus } = await import("../main/agentAuth/state");
  support.auth = { revision: 1, providers: [authStatus({ provider: "claude", generation: 1, verified: true, expired: false, connection: { provider: "claude", connectionId: "c", profile: "claude", account: { id: "a", workspace: "org", email: "ada@example.com" } }, attempt: null, error: null, phase: "connected" }, { cli: "found", version: "supported", tools: "ready" }, 1)] };
  const panel = () => CanvasConversation({
    calls, run, support, target: { root: ROOT, canvas: CANVAS }, canvasName: "checkout", project: "acme-web", entry: ENTRY, list, seen: new Set(),
    prefs: null, defaults: null, now: Date.parse("2026-11-01T15:00:00"), blocked: null, frames: [], locateDisabled: false, arrival: null, onArrived: vi.fn(),
    onLocate: vi.fn(async () => "shown" as const), onSettings: vi.fn(), onNotice: vi.fn(),
  });
  const newKey = draftKey({ kind: "new", root: ROOT, canvas: CANVAS });
  const file = { key: "k", id: "f", name: "notes.md", kind: "file" as const, pasted: false, status: "ready" as const, size: 5, path: "/u/notes.md" };
  const sent = { segments: [{ kind: "text" as const, text: "/compact" }], preset: null, attachments: [file], shape: "box" as const };
  store.setDrafts(drafts => new Map(drafts).set(newKey, sent));
  const composer = dockedProps(render(panel))! as { onSend(request: unknown): Promise<{ ok?: true; conversationId?: string }> };
  const sending = composer.onSend({ text: "/compact", anchors: [], attachments: [] });
  const push = () => { list = [{ conversationId: "c9", canvas: CANVAS, title: "", owner: "doan", provider: "claude", fromHome: false, phase: "running", unseen: false, queued: 0, working: true, lastActivityAt: "2026-11-01T00:00:00.000Z", preview: "" }]; run.sync(); };
  if (order === "push first") {
    push();
    // The start is out: the draft stays where it was sent from.
    expect(store.drafts.get(newKey)).toBe(sent);
    expect(store.drafts.has("conversation:c9")).toBe(false);
  }
  answer({ conversationId: "c9" });
  const outcome = await sending;
  expect(outcome).toEqual({ ok: true, conversationId: "c9" });
  store.setDrafts(drafts => settleSent(drafts, newKey, sent, { ...sent, segments: [], shape: "box" }, `conversation:${outcome.conversationId}`));
  if (order === "reply first") push();
  expect(run.view()).toMatchObject({ kind: "conversation", conversationId: "c9" });
  expect(store.drafts.get("conversation:c9")?.attachments).toEqual([file]);
  expect(store.drafts.get(newKey)?.attachments ?? []).toEqual([]);
});

// A streamed delta leaves the store's host alone (App, the prototype window), so the panel body redraws its thread by
// its own subscription to the conversation it shows.
test("a streamed delta redraws the panel's thread without the host's changed", async () => {
  const calls = fakeCalls();
  const history = [
    { v: 1, conversationId: "c1", seq: 1, turnId: "t1", at: "2026-11-01T00:00:00Z", type: "user.message", text: "Tighten it", anchors: [] },
    { v: 1, conversationId: "c1", seq: 2, turnId: "t1", at: "2026-11-01T00:00:00Z", type: "turn.started" },
  ];
  calls.readConversation.mockImplementation(async () => ({ events: history, lastSeq: 2, turn: "running" }) as never);
  const list: ListView = [{ conversationId: "c1", canvas: CANVAS, title: "Ideas", owner: "doan", provider: "claude", fromHome: false,
    phase: "running", unseen: false, queued: 0, working: true, lastActivityAt: "2026-11-01T00:00:00.000Z", preview: "" }];
  const changed = vi.fn();
  const store = new ConversationStore({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, notice: vi.fn(), changed }, calls);
  const run = new CanvasRun({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, reread: vi.fn(), markSeen: vi.fn(), focused: () => true, changed: vi.fn() }, store);
  run.show({ root: ROOT, canvas: CANVAS });
  run.sync();
  await flush();
  const panel = () => CanvasConversation({
    calls, run, support: new DockedSupport(() => {}, calls), target: { root: ROOT, canvas: CANVAS }, canvasName: "checkout", project: "acme-web", entry: ENTRY, list, seen: new Set(),
    prefs: null, defaults: null, now: Date.parse("2026-11-01T15:00:00"), blocked: null, frames: [], locateDisabled: false, arrival: null, onArrived: vi.fn(),
    onLocate: vi.fn(async () => "shown" as const), onSettings: vi.fn(), onNotice: vi.fn(),
  });
  render(panel);
  await flush();
  expect(agentTexts(render(panel))).toEqual([]);
  changed.mockClear();
  hooks.dirty = false;
  store.event({ v: 1, conversationId: "c1", seq: 3, turnId: "t1", at: "2026-11-01T00:00:01Z", type: "message.delta", messageId: "m1", text: "Hel" });
  expect(changed).not.toHaveBeenCalled();
  expect(hooks.dirty).toBe(true);
  expect(agentTexts(render(panel))).toEqual(["Hel"]);
  store.event({ v: 1, conversationId: "c1", seq: 4, turnId: "t1", at: "2026-11-01T00:00:01Z", type: "message.delta", messageId: "m1", text: "lo" });
  expect(agentTexts(render(panel))).toEqual(["Hello"]);
});

// The streamed reply's text in the thread element's items.
function agentTexts(node: ReactNode): string[] | null {
  if (Array.isArray(node)) { for (const child of node) { const found = agentTexts(child); if (found) return found; } return null; }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const props = (node as { props: { items?: unknown; conversationId?: unknown; children?: ReactNode } }).props;
  if (props.conversationId !== undefined && "items" in props) {
    const items = Array.isArray(props.items) ? props.items as { kind: string; text?: string }[] : [];
    return items.filter(item => item.kind === "agent").map(item => item.text!);
  }
  return agentTexts(props.children);
}


test("canvas pasted text reserves room synchronously, settles into its original draft after switching, and deletes a removed Checking file", async () => {
  const calls = fakeCalls();
  let save!: (result: AttachmentResult) => void;
  calls.addPastedText.mockImplementation(() => new Promise(resolve => { save = resolve; }));
  const { panel, store, run } = await headless(calls);
  const composer = dockedProps(render(panel))! as unknown as import("./DockedComposer").DockedComposerProps;
  const at = draftKey(composer.mode);
  store.setDrafts(drafts => new Map(drafts).set(at, { ...importedEmpty(), attachments: Array.from({ length: 9 }, (_, i) => ({ key: `${i}`, name: `${i}`, kind: "file", pasted: false, status: "ready" })) }));
  const report = vi.fn();
  const saving = composer.onPastedText("x".repeat(1000), { lines: 1, excerpt: "x" }, report);
  const second = composer.onPastedText("x".repeat(1000), { lines: 1, excerpt: "x" }, report);
  expect(calls.addPastedText).toHaveBeenCalledOnce();
  expect(store.drafts.get(at)?.attachments).toHaveLength(10);
  expect(report).toHaveBeenCalledWith("Only 10 attachments can be added, so the pasted text wasn’t added. Remove one and paste again.");
  await second;
  run.select("another");
  render(panel);
  save({ ok: true, attachment: { id: "text", name: "pasted-text-2026-11-24T08-20-00-000Z.txt", kind: "file", path: "/u/pasted-text-2026-11-24T08-20-00-000Z.txt", size: 1000, pasted: true, lines: 1, excerpt: "x" } });
  await saving;
  expect(store.drafts.get(at)?.attachments.at(-1)).toMatchObject({ id: "text", status: "ready", lines: 1, excerpt: "x" });
  expect(store.drafts.get("conversation:another")?.attachments ?? []).toEqual([]);
  store.setDrafts(() => new Map());
  const late = composer.onPastedText("x".repeat(1000), { lines: 1, excerpt: "x" }, report);
  store.setDrafts(() => new Map());
  save({ ok: true, attachment: { id: "late-text", name: "pasted-text-2026-11-24T08-20-00-000Z.txt", kind: "file", path: "/u/pasted-text-2026-11-24T08-20-00-000Z.txt", size: 1000, pasted: true } });
  await late;
  expect(calls.removeAttachment).toHaveBeenCalledWith("late-text");
});

function importedEmpty(): import("./dockedRules").DockedDraft { return { segments: [], attachments: [], preset: null, shape: "capsule" }; }

test("canvas text save failures remove Checking and report text-specific copy", async () => {
  const calls = fakeCalls();
  calls.addPastedText.mockRejectedValueOnce(new Error("disk full"));
  const { panel, store } = await headless(calls);
  const composer = dockedProps(render(panel))! as unknown as import("./DockedComposer").DockedComposerProps;
  const report = vi.fn();
  await composer.onPastedText("x".repeat(1000), { lines: 1, excerpt: "x" }, report);
  expect(store.drafts.get(draftKey(composer.mode))?.attachments).toEqual([]);
  expect(report).toHaveBeenCalledWith("Couldn’t save the pasted text. Paste it again.");
});


test("a recorded pasted text reaches the mounted sent bubble with its lines, tooltip and accessible description", async () => {
  const { ConversationThread, ThreadEntry } = await import("./ConversationThread");
  const { threadItems } = await import("./threadItems");
  const record = { name: "pasted-text-2026-11-24T08-20-00-000Z.txt", kind: "file" as const, size: 1000, path: "/u/pasted-text-2026-11-24T08-20-00-000Z.txt", lines: 24, excerpt: "Checkout spec" };
  const items = threadItems([{ v: 1, conversationId: "c", seq: 1, turnId: "t", at: "2026-11-24T00:00:00Z", type: "user.message", text: "Go", anchors: [], attachments: [record] }], ROOT, false);
  const props: import("./ConversationThread").ConversationThreadProps = {
    conversationId: "c", items, provider: "claude", project: "acme", visibility: fakeCalls(), liveAfter: 1, now: 0,
    canvasListed: () => true, onAnswer: vi.fn(), onStop: vi.fn(), onEditAndResend: vi.fn(), onSignIn: vi.fn(), onRetry: vi.fn(), onOpenCanvas: vi.fn(), onOpenLink: vi.fn(), onCopy: vi.fn(async () => true),
  };
  type Element = { type: unknown; props: Record<string, unknown> & { children?: ReactNode } };
  const all = (node: ReactNode): Element[] => {
    if (Array.isArray(node)) return node.flatMap(all);
    if (!node || typeof node !== "object" || !("props" in node)) return [];
    const element = node as Element;
    return [element, ...all(element.props.children)];
  };
  const tree = render(() => {
    const body = (ConversationThread as unknown as { render(props: unknown, ref: null): Element }).render(props, null);
    const thread = (body.type as (props: unknown) => ReactNode)(body.props);
    const entry = all(thread).find(element => element.type === ThreadEntry)!;
    const user = (entry.props.draw as (item: unknown) => Element)(entry.props.entry);
    return (user.type as (props: unknown) => ReactNode)(user.props);
  });
  const drawn = all(tree);
  expect(drawn.some(element => element.props.children === "Pasted text")).toBe(true);
  expect(drawn.some(element => element.props.children === "24 lines")).toBe(true);
  expect(drawn.some(element => element.props.children === "Checkout spec")).toBe(true);
  expect(drawn.some(element => element.props["aria-description"] === "Checkout spec")).toBe(true);
});

function threadProps(node: ReactNode): import("./ConversationThread").ConversationThreadProps | null {
  if (Array.isArray(node)) { for (const child of node) { const found = threadProps(child); if (found) return found; } return null; }
  if (!isValidElement<{ onCopy?: unknown; conversationId?: unknown; children?: ReactNode }>(node)) return null;
  if (typeof node.props.onCopy === "function" && typeof node.props.conversationId === "string") {
    return node.props as unknown as import("./ConversationThread").ConversationThreadProps;
  }
  return threadProps(node.props.children);
}
for (const ok of [true, false]) {
  test(`code copy returns ${ok} and only success notifies the canvas host`, async () => {
    const onNotice = vi.fn();
    clipboard.copy.mockReturnValue(ok);
    const { tree } = await existing(fakeCalls(), onNotice);
    expect(await threadProps(tree)!.onCopy("const value = 1;")).toBe(ok);
    expect(clipboard.copy).toHaveBeenLastCalledWith("const value = 1;");
    expect(onNotice.mock.calls).toEqual(ok ? [["Copied code"]] : []);
  });
  test(`message copy returns ${ok} and only success notifies "Copied" in the canvas host`, async () => {
    const onNotice = vi.fn();
    clipboard.copy.mockReturnValue(ok);
    const { tree } = await existing(fakeCalls(), onNotice);
    expect(await threadProps(tree)!.onCopy("Full reply", "message")).toBe(ok);
    expect(clipboard.copy).toHaveBeenLastCalledWith("Full reply");
    expect(onNotice.mock.calls).toEqual(ok ? [["Copied"]] : []);
  });
}

test("canvas host appends quotes to the current conversation draft without a toast and forwards blocked lock state", async () => {
  const onNotice = vi.fn();
  const { store, tree } = await existing(fakeCalls(), onNotice);
  const props = threadProps(tree)!;
  expect(props.quoteDisabled).toBe(false);
  expect(props.quoteDisabledReason).toBeNull();
  store.setDrafts(drafts => new Map(drafts).set("conversation:c1", { ...importedEmpty(), segments: [{ kind: "text", text: "Existing" }] }));
  props.onQuote!("> Quoted reply\n\n");
  expect(store.drafts.get("conversation:c1")?.segments).toEqual([{ kind: "text", text: "Existing\n\n> Quoted reply\n\n" }]);
  expect(onNotice).not.toHaveBeenCalled();

  const locked = await existing(fakeCalls(), vi.fn(), "This canvas isn’t in acme-web.");
  const lockedProps = threadProps(locked.tree)!;
  expect(lockedProps.quoteDisabled).toBe(true);
  expect(lockedProps.quoteDisabledReason).toBe("This canvas isn’t in acme-web.");
});

test.each([
  { model: "opus", listed: true, fast: true, expected: { model: "opus", effort: "high", fast: true } },
  { model: "default", listed: true, fast: true, expected: { model: "default", effort: "high", fast: true } },
  { model: "old", listed: true, fast: false, expected: { model: "opus", effort: undefined, fast: undefined } },
  { model: "opus", listed: false, fast: false, expected: { model: undefined, effort: undefined, fast: undefined } },
  { model: "opus", listed: true, fast: true, retry: true, expected: { model: undefined, effort: undefined, fast: undefined } },
])("sends only applicable picker changes on the prototype for $model (models listed: $listed, retry: $retry)", async ({ model, listed, fast, expected, retry }) => {
  const calls = fakeCalls();
  const { run, support, panel } = await headless(calls, [{
    conversationId: "current", provider: "claude", owner: "doan", canvas: CANVAS, title: "Checkout",
    fromHome: false, phase: "ended", unseen: false, queued: 0, working: false, lastActivityAt: "2026-11-01T00:00:00Z", preview: "",
    model, effort: "high", fast: true,
  }]);
  support.models = { [modelsKey(ROOT, "claude", 1)]: listed ? { models: [{ id: "opus", label: "Opus", default: true, efforts: ["high"],
    fast: fast ? {} : { unavailable: "plan" } }] } : { error: "models_unavailable" } };
  run.select("current");
  const composer = dockedProps(render(panel))! as unknown as import("./DockedComposer").DockedComposerProps;
  const continuation = { token: "review", context: "Reviewed excerpt" };
  expect(await composer.onSend({ text: "Follow-up", anchors: [], attachments: [], continuation, ...(retry ? { continuationRetry: true } : {}) })).toEqual({ ok: true });
  expect(calls.sendConversation.mock.calls[0]?.[0]).toMatchObject({ continuation, ...Object.fromEntries(Object.entries(expected).filter(([, value]) => value !== undefined)) });
  for (const [key, value] of Object.entries(expected)) if (value === undefined) expect(calls.sendConversation.mock.calls[0]?.[0]).not.toHaveProperty(key);
});
