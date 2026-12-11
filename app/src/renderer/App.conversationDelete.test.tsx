import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CanvasRow, FolderEntry } from "../main/view";
import type { PreferencesSnapshot } from "../main/preferences";

// A title menu row's Delete asks in the alert; the store's deleting mark pairs with exactly one of
// deleted/cancelled, and runs are cleaned after main deletes. Hooks run as plain state.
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
    useMemo: <T,>(factory: () => T) => factory(),
    useCallback: <T,>(callback: T) => callback,
  };
});
const harness = vi.hoisted(() => ({
  controller: null as null | Record<string, ReturnType<typeof vi.fn>>,
  setState: null as null | ((state: unknown) => void),
  toast: { toast: null, element: null, show: vi.fn(), action: vi.fn(), setModal: vi.fn() },
  signIn: { onToast: null as null | ((toast: { text: string; action: { label: string; target: unknown } | null }) => void), windowFocused: vi.fn() },
}));
// The App clock reads document and native visibility, which these harnesses do not stub.
vi.mock("./visibleClock", () => ({ useVisibleClock: () => Date.now() }));
vi.mock("./Toast", () => ({ useToast: () => harness.toast }));
vi.mock("./agentSignIn", () => ({
  agentSignIn: () => ({ state: { auth: undefined }, subscribe: () => () => {}, onToast: (listener: typeof harness.signIn.onToast) => { harness.signIn.onToast = listener; return () => {}; }, windowFocused: harness.signIn.windowFocused }),
}));
vi.mock("./CanvasController", async original => ({
  ...await original<typeof import("./CanvasController")>(),
  CanvasController: class {
    constructor(_viewport: unknown, _board: unknown, _overlay: unknown, setState: (state: unknown) => void) {
      harness.setState = setState;
      const self = this as unknown as Record<string, ReturnType<typeof vi.fn>>;
      for (const name of ["dispose", "setFrameLabels", "command", "updateEntries", "setWorkspaceActive", "setCanvasPage", "setCovered", "setTool", "restoreTool", "openCanvas", "cancelWorkspaceOpen", "remember", "onPicked", "onElementTree", "requestElementTree", "previewElement", "selectElement", "onCapture", "pick", "cancelPick", "locate", "dropPendingLocate", "settleFit"]) self[name] = vi.fn();
      self.openWorkspace = vi.fn((root: string, done: (root: string) => void) => done(root));
      self.showOverview = vi.fn((done: () => void) => done());
      self.destination = vi.fn((root: string) => ({ root }));
      self.currentView = vi.fn(() => ({ scale: 1, x: 0, y: 0 }));
      self.memory = vi.fn(() => ({}));
      harness.controller = self;
    }
  },
}));
const focused = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock("./chipField", async original => ({ ...await original<typeof import("./chipField")>(), focusFieldEnd: (field: unknown) => { focused.calls.push(field); } }));
vi.mock("./thumbnails", () => ({ useThumbnailHub: () => null, useThumbnails: () => ({ thumbnails: new Map(), onVisible: vi.fn() }) }));

const { App } = await import("./App");
const { ShellSidebar } = await import("./ShellSidebar");
const { ProjectOverview } = await import("./ProjectOverview");
const { CanvasConversationTitle } = await import("./CanvasConversationPanel");
const { ConversationDeleteDialog } = await import("./ConversationDeleteDialog");
const { ControlBatchDialog } = await import("./ControlBatchDialog");
const { CanvasConversations } = await import("./RightPanel");
const { OverviewRun } = await import("./overviewRun");
const { CanvasRun } = await import("./canvasRun");
const { HomeRun } = await import("./homeRun");
const { ConversationStore } = await import("./conversationStore");
const { initialCanvasState } = await import("./CanvasController");

const rowA: CanvasRow = { path: ".doan/canvases/a.html", id: "a", url: "u-a" };
const listed = (path: string): FolderEntry => ({ path, kind: "list", servedRev: 0, canvases: [rowA] });
const PREFS: PreferencesSnapshot = { preferences: { v: 1, notifications: { enabled: true, approval: true, finished: true, failed: true }, newConversation: { provider: "codex" }, updates: { autoCheck: true }, canvas: { frameLabels: true } }, notice: null };
let listeners: Record<string, (...args: never[]) => void>;
let readUiState: (state: unknown) => void;
let doan: Record<string, ReturnType<typeof vi.fn>>;
let tree: ReactNode;
let calls: string[];
const FIELDS: Record<string, { field: string }> = { ".workspace .ov-main .composer-input": { field: "overview" }, ".doan-conv-panel .composer-input": { field: "canvas" } };
// The canvas panel's title menu trigger, where focus goes after the shown conversation is deleted.
const TITLE_TRIGGER = ".doan-conv-panel .doan-conv-title .ov-title";

function reset() {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = [];
  listeners = {}; calls = []; focused.calls.length = 0;
  FIELDS[TITLE_TRIGGER] = { field: "title", focus: vi.fn() } as never;
  harness.toast.show.mockClear(); harness.toast.setModal.mockClear();
  const on = (name: string) => vi.fn((listener: (...args: never[]) => void) => { listeners[name] = listener; return () => {}; });
  doan = {
    onFolders: on("folders"), onViewCommand: on("view"), onMenuCommand: on("menu"), onConversationEvent: on("conversation"), onConversationStage: on("stage"), onConversationTasks: on("tasks"), onConversationBoundary: on("boundary"), onConversationListChanged: on("conversationList"), listConversations: vi.fn(async () => []), readConversation: vi.fn(() => new Promise(() => {})), takeConversationDraft: vi.fn(async () => null), onOpenAddProjects: on("openAddProjects"),
    onOpenSettingsPage: on("openSettingsPage"), onNotificationClick: on("notificationClick"),
    getPulling: vi.fn(async () => []), onPullChanged: vi.fn(() => () => {}), onWorkChanged: on("work"), onConversationWorkChanged: on("conversationWork"), getConversationWork: vi.fn(async () => []), onMcpConnectors: on("mcp"), onExportRunning: on("exportRunning"), onBoardExportRunning: on("boardExportRunning"), onPrototypeReveal: on("prototypeReveal"), onPrototypeLastUsed: on("prototypeLastUsed"), onFullScreen: on("fullScreen"), getWork: vi.fn(async () => []), onOpenLink: on("openLink"), onQuitting: on("quitting"), openLinksReady: vi.fn(async () => {}), onOpenRequest: on("openRequest"), onControlRequest: on("control"), onControlCancelled: vi.fn(() => () => {}), controlDecision: vi.fn(async () => {}), onConversationHandoff: on("handoff"), onFoldersRemoved: on("foldersRemoved"), answerOpenRequest: vi.fn(async () => {}),
    homeDirectory: vi.fn(async () => "/Users/ada"), startOnboardingSession: vi.fn(async () => ({ ok: true, result: { sessionId: "s", completed: true } })), readBuddyIntro: vi.fn(async () => false),
    readUiState: vi.fn(() => new Promise(resolve => { readUiState = resolve; })), saveUiState: vi.fn(async () => true), setSidebarState: vi.fn(async () => {}), setMenuState: vi.fn(async () => {}),
    readPreferences: vi.fn(async () => PREFS), savePreferences: vi.fn(async () => null),
    readShellActivity: vi.fn(async () => []), setSelection: vi.fn(async () => {}), documentShown: vi.fn(async () => {}), showCanvas: vi.fn(async () => true), retryReadState: vi.fn(async () => null), onReadStateProblem: vi.fn(() => () => {}), onFoldersSaveFailed: vi.fn(() => () => {}), openSettings: vi.fn(async () => true), markConversationSeen: vi.fn(async () => {}),
  };
  vi.stubGlobal("window", { doan, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("document", { documentElement: { setAttribute: vi.fn(), removeAttribute: vi.fn(), style: { setProperty: vi.fn() } }, addEventListener: vi.fn(), removeEventListener: vi.fn(), activeElement: null, body: {}, querySelector: (selector: string) => FIELDS[selector] ?? null, querySelectorAll: () => [], hasFocus: () => true });
  vi.stubGlobal("getComputedStyle", () => ({ visibility: "visible" }));
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => { run(); return 0; });
  vi.stubGlobal("HTMLElement", class {});
  // The order of the deleting mark, main's call and the cleanups.
  for (const [type, names] of [[ConversationStore, ["startDelete", "cancelDelete", "deleted"]], [OverviewRun, ["deleted", "sync"]], [CanvasRun, ["deleted", "sync"]], [HomeRun, ["deleted"]]] as const) {
    for (const name of names) {
      const proto = type.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
      const original = (proto[name] as { original?: (...args: unknown[]) => unknown }).original ?? proto[name]!;
      const wrapped = function (this: unknown, ...args: unknown[]) { calls.push(`${type.name}.${name}`); return original.apply(this, args); };
      (wrapped as unknown as { original: unknown }).original = original;
      proto[name] = wrapped;
    }
  }
}
beforeEach(reset);
afterEach(() => vi.unstubAllGlobals());

function render(): ReactNode {
  for (let round = 0; round < 20; round++) {
    hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.pending = []; hooks.dirty = false;
    tree = App();
    const pane = all(tree).find(element => "viewport" in (element.props as object))?.props as Record<string, { current: unknown }> | undefined;
    for (const ref of [pane?.viewport, pane?.board, pane?.overlay, pane?.dragLayer]) if (ref && !ref.current) ref.current = {};
    for (const run of hooks.pending) run();
    if (!hooks.dirty) return tree;
  }
  throw new Error("App did not settle");
}
function all(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...Object.values(node.props).flatMap(value => Array.isArray(value) || isValidElement(value) ? all(value as ReactNode) : [])];
}
const find = <P,>(type: unknown) => all(tree).filter(element => element.type === type) as unknown as ReactElement<P>[];
const flushAll = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); render(); };
const summary = (conversationId: string, patch: Record<string, unknown> = {}) => ({ conversationId, title: `Title ${conversationId}`, owner: "doan", provider: "claude",
  fromHome: true, phase: "ended", unseen: false, queued: 0, working: false, lastActivityAt: "2026-11-01T00:00:00.000Z", preview: "", ...patch });
const onCanvas = (conversationId: string, patch: Record<string, unknown> = {}) => summary(conversationId, { canvas: { path: rowA.path, id: "a" }, fromHome: false, ...patch });
type Target = { conversationId: string; root: string; title: string; provider: string; from: "overview" | "canvas" };
type Overview = { run: InstanceType<typeof OverviewRun>; onDeleteConversation(target: Target, trigger: unknown): void };
type Title = { run: InstanceType<typeof CanvasRun>; onDelete(target: Target, trigger: unknown): void };
type Dialog = { view: { title: string; body: string }; reason: string | null; pending: boolean; cancel(): void; confirm(): void };
const overview = () => find<Overview>(ProjectOverview)[0]?.props;
const title = () => find<Title>(CanvasConversationTitle)[0]?.props;
const dialog = () => find<Dialog>(ConversationDeleteDialog)[0]?.props;
function trigger() {
  return { isConnected: true, focus: vi.fn(), closest: (selector: string) => selector === ".workspace" ? {} : null, matches: () => false, getClientRects: () => [{}] };
}
function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const target = (conversationId: string, from: "overview" | "canvas" = "overview"): Target => ({ conversationId, root: "/w/a", title: `Title ${conversationId}`, provider: "claude", from });

// c1's ending is unseen, so the first entry of the run reopens it rather than starting fresh
// (PRODUCT §5 item 3 'Which conversation shows').
async function openOverview(list: unknown[] = [summary("c1", { unseen: true }), summary("c2")]) {
  doan.listConversations!.mockResolvedValue(list);
  render();
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, home: {}, conversationByRoot: { "/w/a": "c1" } }); await flushAll();
  listeners.folders!([listed("/w/a")] as never); render();
  find<{ worktree(root: string): void }>(ShellSidebar)[0]!.props.worktree("/w/a"); render();
  await flushAll();
  expect(overview()!.run.view("/w/a")).toEqual({ kind: "conversation", conversationId: "c1" });
}
// The canvas page on a, its panel showing c1 (the most recent on a), with c2 also on a.
async function openCanvasPanel(list: unknown[] = [onCanvas("c1", { lastActivityAt: "2026-11-01T00:02:00.000Z" }), onCanvas("c2")]) {
  doan.listConversations!.mockResolvedValue(list);
  render();
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, home: {}, rightPanel: { open: true, width: 400 } }); await flushAll();
  listeners.folders!([listed("/w/a")] as never); render();
  find<{ worktree(root: string): void }>(ShellSidebar)[0]!.props.worktree("/w/a"); render();
  harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: rowA.path, row: rowA }, shown: rowA.path, status: null, message: "", layout: { frames: [], width: 800 } });
  render(); await flushAll();
  expect(title()!.run.view()).toMatchObject({ kind: "conversation", conversationId: "c1" });
}
const ask = (t: Target, button = trigger()) => { (t.from === "overview" ? overview()!.onDeleteConversation : title()!.onDelete)(t, button); render(); return button; };

test("Delete asks first: the alert names the conversation and its provider, and Cancel deletes nothing and returns focus to the trigger", async () => {
  await openOverview();
  const button = ask(target("c2"));
  expect(dialog()!.view).toEqual({ title: "Delete “Title c2”?", body: "Doan deletes this conversation from this device. Claude Code’s own session files stay. You can’t undo this." });
  expect(dialog()!.pending).toBe(false);
  expect(dialog()!.reason).toBeNull();
  // The alert is a modal: the toast holds its timer and other modals stay closed.
  expect(harness.toast.setModal).toHaveBeenLastCalledWith(true);
  dialog()!.cancel(); render();
  expect(dialog()).toBeUndefined();
  expect(doan.deleteConversation).toBeUndefined();
  expect(button.focus).toHaveBeenCalledOnce();
});

test("the alert says an unsent draft or a returned queue is discarded too", async () => {
  await openOverview([summary("c1", { unseen: true }), summary("c2", { returnedDraft: true }), summary("c3")]);
  ask(target("c2"));
  expect(dialog()!.view.body).toMatch(/ Its unsent message is discarded too\.$/);
  dialog()!.cancel(); render();
  overview()!.run.store.setDrafts(drafts => new Map(drafts).set("conversation:c3", { segments: [{ kind: "text", text: "x" }], preset: null, attachments: [], shape: "capsule" } as never)); render();
  ask(target("c3"));
  expect(dialog()!.view.body).toMatch(/ Its unsent message is discarded too\.$/);
  dialog()!.cancel(); render();
  ask(target("c1"));
  expect(dialog()!.view.body).not.toContain("unsent");
});

test("a conversation that starts working while the alert is open makes Delete unavailable with the reason", async () => {
  await openOverview();
  ask(target("c2"));
  doan.listConversations!.mockResolvedValue([summary("c1"), summary("c2", { working: true, phase: "running" })]);
  listeners.conversationList!({ root: "/w/a" } as never); await flushAll();
  expect(dialog()!.reason).toBe("The agent is working on this conversation.");
});

test("deleting the shown Overview conversation: mark, main, every run's cleanup, the new conversation state, no toast, focus to its composer", async () => {
  await openOverview();
  const reply = deferred<undefined>();
  doan.deleteConversation = vi.fn(() => { calls.push("main"); return reply.promise; });
  ask(target("c1"));
  calls.length = 0;
  dialog()!.confirm(); render();
  expect(dialog()!.pending).toBe(true);
  // A second press while the request is out sends nothing more.
  dialog()!.confirm(); render();
  expect(doan.deleteConversation).toHaveBeenCalledOnce();
  expect(doan.deleteConversation).toHaveBeenCalledWith({ conversationId: "c1" });
  expect(calls).toEqual(["ConversationStore.startDelete", "main"]);
  reply.resolve(undefined); await flushAll();
  expect(calls.filter(call => !call.endsWith(".sync"))).toEqual(["ConversationStore.startDelete", "main", "OverviewRun.deleted", "CanvasRun.deleted", "HomeRun.deleted", "ConversationStore.deleted"]);
  expect(overview()!.run.store.deleting("c1")).toBe(false);
  expect(overview()!.run.view("/w/a").kind).toBe("new");
  expect(dialog()).toBeUndefined();
  expect(harness.toast.show).not.toHaveBeenCalled();
  expect(focused.calls).toEqual([FIELDS[".workspace .ov-main .composer-input"]]);
});

// ui-state's conversationByCanvas forgets a deleted conversation on every canvas that remembers it.
test("a deleted conversation leaves the canvas conversation memory; a refused deletion keeps it", async () => {
  doan.listConversations!.mockResolvedValue([summary("c1"), summary("c2")]);
  render();
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, home: {}, conversationByRoot: { "/w/a": "c1" }, conversationByCanvas: { "/w/a": { a: "c1", b: "c2" } } }); await flushAll();
  listeners.folders!([{ ...listed("/w/a"), canvases: [rowA, { path: ".doan/canvases/b.html", id: "b", url: "u-b" }] }] as never); render();
  find<{ worktree(root: string): void }>(ShellSidebar)[0]!.props.worktree("/w/a"); render();
  await flushAll();
  const memories = () => doan.saveUiState!.mock.calls.map(([state]) => (state as { conversationByCanvas?: unknown }).conversationByCanvas);
  const saved = () => memories().at(-1);
  doan.deleteConversation = vi.fn(async () => ({ error: "busy" }));
  ask(target("c2")); dialog()!.confirm(); await flushAll();
  expect(memories().length).toBeGreaterThan(0);
  expect(memories().every(memory => JSON.stringify(memory) === JSON.stringify({ "/w/a": { a: "c1", b: "c2" } }))).toBe(true);
  doan.deleteConversation = vi.fn(async () => undefined);
  ask(target("c2")); dialog()!.confirm(); await flushAll();
  expect(saved()).toEqual({ "/w/a": { a: "c1" } });
});

test("deleting a conversation that was not shown leaves the screen and returns focus to the trigger", async () => {
  await openOverview();
  doan.deleteConversation = vi.fn(async () => undefined);
  const button = ask(target("c2"));
  dialog()!.confirm(); await flushAll();
  expect(overview()!.run.view("/w/a")).toEqual({ kind: "conversation", conversationId: "c1" });
  expect(harness.toast.show).not.toHaveBeenCalled();
  expect(focused.calls).toEqual([]);
  expect(button.focus).toHaveBeenCalledOnce();
});

test.each([
  ["busy", { error: "busy" }, "Couldn’t delete “Title c1”. The agent started working on it."],
  ["unknown", { error: "unknown" }, "Couldn’t delete “Title c1”. Try again."],
  ["bad_request", { error: "bad_request" }, "Couldn’t delete “Title c1”. Try again."],
  ["a rejected call", "reject", "Couldn’t delete “Title c1”. Try again."],
])("refused (%s): the mark is cancelled, the runs read again, the toast says why and focus goes to the trigger", async (_name, answer, text) => {
  await openOverview();
  vi.spyOn(console, "error").mockImplementation(() => {});
  doan.deleteConversation = vi.fn(() => answer === "reject" ? Promise.reject(new Error("gone")) : Promise.resolve(answer));
  const button = ask(target("c1"));
  calls.length = 0;
  dialog()!.confirm(); await flushAll();
  expect(calls.slice(0, 4)).toEqual(["ConversationStore.startDelete", "ConversationStore.cancelDelete", "OverviewRun.sync", "CanvasRun.sync"]);
  expect(calls).not.toContain("ConversationStore.deleted");
  expect(calls).not.toContain("OverviewRun.deleted");
  expect(overview()!.run.store.deleting("c1")).toBe(false);
  expect(overview()!.run.view("/w/a")).toEqual({ kind: "conversation", conversationId: "c1" });
  expect(dialog()).toBeUndefined();
  expect(harness.toast.show).toHaveBeenCalledOnce();
  expect(harness.toast.show).toHaveBeenCalledWith(text);
  expect(focused.calls).toEqual([]);
  expect(button.focus).toHaveBeenCalledOnce();
});

test("not_found cleans up as a deletion and says it was already deleted", async () => {
  await openOverview();
  doan.deleteConversation = vi.fn(async () => ({ error: "not_found" }));
  ask(target("c1"));
  calls.length = 0;
  dialog()!.confirm(); await flushAll();
  expect(calls.filter(call => !call.endsWith(".sync"))).toEqual(["ConversationStore.startDelete", "OverviewRun.deleted", "CanvasRun.deleted", "HomeRun.deleted", "ConversationStore.deleted"]);
  expect(overview()!.run.view("/w/a").kind).toBe("new");
  expect(harness.toast.show).toHaveBeenCalledWith("“Title c1” was already deleted.");
  // The shown conversation is gone and the screen is the new conversation state: focus goes to its composer.
  expect(focused.calls).toEqual([FIELDS[".workspace .ov-main .composer-input"]]);
});

test("deleting the shown conversation from its Title menu shows the next one and focuses the title menu button", async () => {
  await openCanvasPanel();
  doan.deleteConversation = vi.fn(async () => undefined);
  ask(target("c1", "canvas"));
  dialog()!.confirm(); await flushAll();
  expect(title()!.run.view()).toMatchObject({ kind: "conversation", conversationId: "c2" });
  doan.listConversations!.mockResolvedValue([onCanvas("c2")]);
  listeners.conversationList!({ root: "/w/a" } as never); await flushAll();
  expect(title()!.run.view()).toMatchObject({ kind: "conversation", conversationId: "c2" });
  expect(harness.toast.show).not.toHaveBeenCalled();
  expect(focused.calls).toEqual([]);
  expect((FIELDS[TITLE_TRIGGER] as unknown as { focus: ReturnType<typeof vi.fn> }).focus).toHaveBeenCalledOnce();
});

test("deleting the last conversation of the canvas leaves the new conversation state, focus on the title menu button", async () => {
  await openCanvasPanel([onCanvas("c1")]);
  doan.deleteConversation = vi.fn(async () => undefined);
  ask(target("c1", "canvas"));
  dialog()!.confirm(); await flushAll();
  expect(title()!.run.view()).toMatchObject({ kind: "new" });
  expect(focused.calls).toEqual([]);
  expect((FIELDS[TITLE_TRIGGER] as unknown as { focus: ReturnType<typeof vi.fn> }).focus).toHaveBeenCalledOnce();
});

// A busy dialog refuses its cancel: cancelling would stop nothing, and a second request for the same
// conversation would share the store's one deleting mark.
test("while its request is out the alert refuses Cancel and Escape, and stays until main answers", async () => {
  await openOverview();
  const reply = deferred<undefined>();
  doan.deleteConversation = vi.fn(() => reply.promise);
  const button = ask(target("c1"));
  dialog()!.confirm(); render();
  // Through the drawn alert: its Cancel button and its cancel event (Escape, a link's dismissal).
  const drawn = ConversationDeleteDialog(dialog() as never);
  const cancelButton = all(drawn).find(element => element.type === "button" && element.props["children"] === "Cancel")!;
  (cancelButton.props["onClick"] as () => void)();
  (drawn.props["onCancel"] as (event: unknown) => void)({ preventDefault: () => {} });
  render();
  expect(dialog()?.pending).toBe(true);
  expect(button.focus).not.toHaveBeenCalled();
  reply.resolve(undefined); await flushAll();
  expect(dialog()).toBeUndefined();
  expect(overview()!.run.view("/w/a").kind).toBe("new");
  expect(focused.calls).toEqual([FIELDS[".workspace .ov-main .composer-input"]]);
});

// main answers busy for a refusal while the app quits too: after its quitting push the refusal shows no toast,
// and the mark is still cancelled.
test("a refusal after main said the app is quitting shows no toast", async () => {
  await openOverview();
  doan.deleteConversation = vi.fn(async () => ({ error: "busy" }));
  listeners.quitting!(true as never);
  ask(target("c1"));
  calls.length = 0;
  dialog()!.confirm(); await flushAll();
  expect(calls.slice(0, 2)).toEqual(["ConversationStore.startDelete", "ConversationStore.cancelDelete"]);
  expect(overview()!.run.store.deleting("c1")).toBe(false);
  expect(dialog()).toBeUndefined();
  expect(harness.toast.show).not.toHaveBeenCalled();
});

// A throw in any cleanup must still end the deleting mark and close the alert, which refuses its cancel while
// busy and would otherwise hold the window until a reload.
test("a cleanup that throws after a deletion still ends the mark and closes the alert", async () => {
  await openOverview();
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  doan.deleteConversation = vi.fn(async () => undefined);
  const deleted = vi.spyOn(OverviewRun.prototype, "deleted").mockImplementationOnce(() => { throw new Error("broken run"); });
  try {
    ask(target("c2"));
    dialog()!.confirm(); await flushAll();
    expect(overview()!.run.store.deleting("c2")).toBe(false);
    expect(dialog()).toBeUndefined();
    expect(error).toHaveBeenCalled();
  } finally { deleted.mockRestore(); }
});
test("a re-read that throws after a refusal still ends the mark, closes the alert and shows the toast", async () => {
  await openOverview();
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  doan.deleteConversation = vi.fn(async () => ({ error: "busy" }));
  ask(target("c1"));
  const sync = vi.spyOn(OverviewRun.prototype, "sync").mockImplementation(() => { throw new Error("broken read"); });
  try {
    dialog()!.confirm(); await flushAll();
  } finally { sync.mockRestore(); }
  render();
  expect(overview()!.run.store.deleting("c1")).toBe(false);
  expect(dialog()).toBeUndefined();
  expect(harness.toast.show).toHaveBeenCalledWith("Couldn’t delete “Title c1”. The agent started working on it.");
  expect(error).toHaveBeenCalled();
});

test.each([["a refusal", true], ["Cancel", false]])("canvas panel, %s: focus returns to the panel's title trigger", async (_name, confirm) => {
  await openCanvasPanel();
  doan.deleteConversation = vi.fn(async () => ({ error: "busy" }));
  const button = ask(target("c1", "canvas"));
  if (confirm) { dialog()!.confirm(); await flushAll(); } else { dialog()!.cancel(); render(); }
  expect(dialog()).toBeUndefined();
  expect(title()!.run.view()).toMatchObject({ kind: "conversation", conversationId: "c1" });
  expect(button.focus).toHaveBeenCalledOnce();
  expect(focused.calls).toEqual([]);
  expect(harness.toast.show).toHaveBeenCalledTimes(confirm ? 1 : 0);
});

// A Conversations list row's Delete takes the title menu's confirmation; focus goes to the target the list
// computed before the alert opened, and Cancel or Escape returns it to that Delete.
type ListFocus = { kind: "row"; key: string } | { kind: "title" };
type ListProps = { list: unknown; onDelete(item: { key: string; conversationId: string; title: string; provider: string }, button: unknown, after: ListFocus): void };
const canvasList = () => find<ListProps>(CanvasConversations)[0]?.props;
function listTargets() {
  const row = { isConnected: true, focus: vi.fn() }, head = { isConnected: true, focus: vi.fn() };
  FIELDS['.ov-right .cv-row[data-key="c3"]'] = row as never;
  FIELDS[".ov-right .rp-head"] = head as never;
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  return { row, head };
}
const fromList = (conversationId: string, after: ListFocus, button = trigger()) => {
  const item = (canvasList()!.list as { key: string; conversationId: string; title: string; provider: string }[]).find(row => row.conversationId === conversationId)!;
  canvasList()!.onDelete(item, button, after); render();
  return button;
};

test("a Conversations list row's Delete asks first, deletes through main, and sends focus to the target the list gave", async () => {
  const { row, head } = listTargets();
  try {
    await openOverview([summary("c1", { unseen: true }), onCanvas("c2"), summary("c3", { canvas: { path: ".doan/canvases/b.html" }, fromHome: false })]);
    doan.deleteConversation = vi.fn(async () => undefined);
    const button = fromList("c2", { kind: "row", key: "c3" });
    expect(dialog()!.view.title).toBe("Delete “Title c2”?");
    dialog()!.confirm(); await flushAll();
    expect(doan.deleteConversation).toHaveBeenCalledWith({ conversationId: "c2" });
    expect(dialog()).toBeUndefined();
    expect(row.focus).toHaveBeenCalledOnce();
    expect(head.focus).not.toHaveBeenCalled();
    expect(button.focus).not.toHaveBeenCalled();
    expect(focused.calls).toEqual([]);
    expect(harness.toast.show).not.toHaveBeenCalled();
    // main's list change after the deletion takes the row out, as for a title menu's Delete.
    doan.listConversations!.mockResolvedValue([summary("c1"), summary("c3", { canvas: { path: ".doan/canvases/b.html" }, fromHome: false })]);
    listeners.conversationList!({ root: "/w/a" } as never); await flushAll();
    expect((canvasList()!.list as { conversationId: string }[]).map(item => item.conversationId)).not.toContain("c2");
  } finally { delete FIELDS['.ov-right .cv-row[data-key="c3"]']; delete FIELDS[".ov-right .rp-head"]; }
});

test("the last Conversations list row's deletion sends focus to the panel title", async () => {
  const { head } = listTargets();
  try {
    await openOverview([summary("c1", { unseen: true }), onCanvas("c2")]);
    doan.deleteConversation = vi.fn(async () => undefined);
    fromList("c2", { kind: "title" });
    dialog()!.confirm(); await flushAll();
    expect(head.focus).toHaveBeenCalledOnce();
  } finally { delete FIELDS['.ov-right .cv-row[data-key="c3"]']; delete FIELDS[".ov-right .rp-head"]; }
});

test.each([["a refusal", true], ["Cancel", false]])("Conversations list, %s: the row stays and focus returns to its Delete", async (_name, confirm) => {
  const { row, head } = listTargets();
  try {
    await openOverview([summary("c1", { unseen: true }), onCanvas("c2")]);
    doan.deleteConversation = vi.fn(async () => ({ error: "busy" }));
    const button = fromList("c2", { kind: "title" });
    if (confirm) { dialog()!.confirm(); await flushAll(); } else { dialog()!.cancel(); render(); }
    expect(dialog()).toBeUndefined();
    expect(button.focus).toHaveBeenCalledOnce();
    expect(row.focus).not.toHaveBeenCalled();
    expect(head.focus).not.toHaveBeenCalled();
    expect((canvasList()!.list as { conversationId: string }[]).map(item => item.conversationId)).toContain("c2");
    expect(harness.toast.show).toHaveBeenCalledTimes(confirm ? 1 : 0);
    if (confirm) expect(harness.toast.show).toHaveBeenCalledWith("Couldn’t delete “Title c2”. The agent started working on it.");
  } finally { delete FIELDS['.ov-right .cv-row[data-key="c3"]']; delete FIELDS[".ov-right .rp-head"]; }
});

// The row the list chose left too before focus moved: focus goes to the panel title, not to the deleted row's
// Delete, which would drop focus to the page.
test("a Conversations list deletion whose next row also left sends focus to the panel title", async () => {
  const { row, head } = listTargets();
  delete FIELDS['.ov-right .cv-row[data-key="c3"]'];
  try {
    await openOverview([summary("c1", { unseen: true }), onCanvas("c2")]);
    doan.deleteConversation = vi.fn(async () => undefined);
    const button = fromList("c2", { kind: "row", key: "c3" });
    dialog()!.confirm(); await flushAll();
    expect(row.focus).not.toHaveBeenCalled();
    expect(button.focus).not.toHaveBeenCalled();
    expect(head.focus).toHaveBeenCalledOnce();
  } finally { delete FIELDS[".ov-right .rp-head"]; }
});

// The Overview's Conversations list holds project rows too. Deleting the shown conversation's row resets the main
// column to the new conversation state, and focus stays in the list it was pressed in, as in the sidebar.
test("the shown project conversation's row: the new conversation state, focus to the next row, not the composer", async () => {
  const { head } = listTargets();
  const next = { isConnected: true, focus: vi.fn() };
  FIELDS['.ov-right .cv-row[data-key="c2"]'] = next as never;
  try {
    await openOverview([summary("c1", { unseen: true }), summary("c2")]);
    expect((canvasList()!.list as { key: string; kind: string }[]).map(row => [row.key, row.kind])).toEqual([["c1", "project"], ["c2", "project"]]);
    doan.deleteConversation = vi.fn(async () => undefined);
    fromList("c1", { kind: "row", key: "c2" });
    dialog()!.confirm(); await flushAll();
    expect(doan.deleteConversation).toHaveBeenCalledWith({ conversationId: "c1" });
    expect(overview()!.run.view("/w/a").kind).toBe("new");
    expect(next.focus).toHaveBeenCalledOnce();
    expect(head.focus).not.toHaveBeenCalled();
    expect(focused.calls).toEqual([]);
    expect(harness.toast.show).not.toHaveBeenCalled();
  } finally { delete FIELDS['.ov-right .cv-row[data-key="c2"]']; delete FIELDS['.ov-right .cv-row[data-key="c3"]']; delete FIELDS[".ov-right .rp-head"]; }
});

test("the shown project conversation's row, the list's only one: the new conversation state, focus to the panel title", async () => {
  const { head } = listTargets();
  try {
    await openOverview([summary("c1", { unseen: true })]);
    doan.deleteConversation = vi.fn(async () => undefined);
    fromList("c1", { kind: "title" });
    dialog()!.confirm(); await flushAll();
    expect(overview()!.run.view("/w/a").kind).toBe("new");
    expect(head.focus).toHaveBeenCalledOnce();
    expect(focused.calls).toEqual([]);
  } finally { delete FIELDS['.ov-right .cv-row[data-key="c3"]']; delete FIELDS[".ov-right .rp-head"]; }
});

// The viewed canvas's conversation rows in the sidebar.
type SidebarTarget = { conversationId: string; root: string; title: string; provider: string; from: "sidebar"; after: string; canvasRow: string };
type SidebarConversations = { shown: string | null; folded: boolean; fold(folded: boolean): void; open(root: string, row: CanvasRow, conversationId: string): void; remove(target: SidebarTarget, trash: unknown): void };
const sidebarConversations = () => find<{ conversations: SidebarConversations; open(root: string, row: CanvasRow, listed?: boolean): void }>(ShellSidebar)[0]!.props;
const ROW_KEY = `/w/a\n${rowA.path}`;
const conversationKey = (conversationId: string) => `${ROW_KEY}\n${conversationId}`;
const treeItem = (key: string) => `.shell-side [role="treeitem"][data-key="${key}"]`;
const fromSidebar = (conversationId: string, after: string, button = trigger()) => {
  sidebarConversations().conversations.remove({ conversationId, root: "/w/a", title: `Title ${conversationId}`, provider: "claude", from: "sidebar", after, canvasRow: ROW_KEY }, button); render();
  return button;
};
function sidebarTargets() {
  const next = { isConnected: true, focus: vi.fn() }, canvasRow = { isConnected: true, focus: vi.fn() };
  FIELDS[treeItem(conversationKey("c3"))] = next as never;
  FIELDS[treeItem(ROW_KEY)] = canvasRow as never;
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  return { next, canvasRow, cleanup: () => { delete FIELDS[treeItem(conversationKey("c3"))]; delete FIELDS[treeItem(ROW_KEY)]; } };
}
const three = () => [onCanvas("c1", { lastActivityAt: "2026-11-01T00:02:00.000Z" }), onCanvas("c2", { lastActivityAt: "2026-11-01T00:01:00.000Z" }), onCanvas("c3")];

test("a sidebar conversation row's Delete asks first and sends focus to the row the sidebar gave, even for the shown conversation", async () => {
  const { next, cleanup } = sidebarTargets();
  try {
    await openCanvasPanel(three());
    doan.deleteConversation = vi.fn(async () => undefined);
    const button = fromSidebar("c1", conversationKey("c3"));
    expect(dialog()!.view.title).toBe("Delete “Title c1”?");
    dialog()!.confirm(); await flushAll();
    expect(doan.deleteConversation).toHaveBeenCalledWith({ conversationId: "c1" });
    expect(next.focus).toHaveBeenCalledOnce();
    expect((FIELDS[TITLE_TRIGGER] as unknown as { focus: ReturnType<typeof vi.fn> }).focus).not.toHaveBeenCalled();
    expect(button.focus).not.toHaveBeenCalled();
  } finally { cleanup(); }
});

test("a sidebar Delete whose next row also left sends focus to the canvas row", async () => {
  const { next, canvasRow, cleanup } = sidebarTargets();
  delete FIELDS[treeItem(conversationKey("c3"))];
  try {
    await openCanvasPanel(three());
    doan.deleteConversation = vi.fn(async () => undefined);
    fromSidebar("c2", conversationKey("c3"));
    dialog()!.confirm(); await flushAll();
    expect(next.focus).not.toHaveBeenCalled();
    expect(canvasRow.focus).toHaveBeenCalledOnce();
  } finally { cleanup(); }
});

test.each([["a refusal", true], ["Cancel", false]])("sidebar Delete, %s: focus returns to the row's Delete", async (_name, confirm) => {
  const { next, canvasRow, cleanup } = sidebarTargets();
  try {
    await openCanvasPanel(three());
    doan.deleteConversation = vi.fn(async () => ({ error: "busy" }));
    const button = fromSidebar("c2", conversationKey("c3"));
    if (confirm) { dialog()!.confirm(); await flushAll(); } else { dialog()!.cancel(); render(); }
    expect(dialog()).toBeUndefined();
    expect(button.focus).toHaveBeenCalledOnce();
    expect(next.focus).not.toHaveBeenCalled();
    expect(canvasRow.focus).not.toHaveBeenCalled();
  } finally { cleanup(); }
});

test("the sidebar's alert reads the same unavailable reason while the conversation works", async () => {
  await openCanvasPanel([onCanvas("c1", { lastActivityAt: "2026-11-01T00:02:00.000Z" }), onCanvas("c2", { phase: "running", working: true })]);
  fromSidebar("c2", ROW_KEY);
  expect(dialog()!.reason).toBe("The agent is working on this conversation.");
});

// The canvas page on a with its panel folded, showing c1 (the most recent; nothing waits for an answer).
async function openCanvasFolded(list: unknown[]) {
  doan.listConversations!.mockResolvedValue(list);
  render();
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, home: {}, rightPanel: { open: false, width: 400 } }); await flushAll();
  listeners.folders!([listed("/w/a")] as never); render();
  find<{ worktree(root: string): void }>(ShellSidebar)[0]!.props.worktree("/w/a"); render();
  harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: rowA.path, row: rowA }, shown: rowA.path, status: null, message: "", layout: { frames: [], width: 800 } });
  render(); await flushAll();
}
const panelOpen = () => (doan.saveUiState!.mock.lastCall?.[0] as { rightPanel?: { open: boolean } }).rightPanel?.open;

test("the sidebar lists the canvas's conversations with the one the folded panel would show as current", async () => {
  await openCanvasFolded(three());
  expect(sidebarConversations().conversations.shown).toBe("c1");
  expect(sidebarConversations().conversations.folded).toBe(false);
});

test("a conversation row unfolds the panel on that conversation without a move, so Back/Forward gain nothing", async () => {
  await openCanvasFolded(three());
  harness.controller!.openCanvas!.mockClear();
  sidebarConversations().conversations.open("/w/a", rowA, "c2"); render(); await flushAll();
  expect(panelOpen()).toBe(true);
  expect(sidebarConversations().conversations.shown).toBe("c2");
  expect(harness.controller!.openCanvas).not.toHaveBeenCalled();
  // The row already shown only unfolds.
  sidebarConversations().conversations.open("/w/a", rowA, "c2"); render(); await flushAll();
  expect(sidebarConversations().conversations.shown).toBe("c2");
  expect(harness.controller!.openCanvas).not.toHaveBeenCalled();
});

// The sidebar says whether the pressed row's list shows: App follows what the row shows, not its own guess.
test("with the list unfolded the viewed canvas row's press keeps the panel; folded, its slot opens the conversation it stands for", async () => {
  await openCanvasFolded([onCanvas("c1", { lastActivityAt: "2026-11-01T00:02:00.000Z" }), onCanvas("c2", { unseen: true })]);
  sidebarConversations().open("/w/a", rowA, true); render(); await flushAll();
  expect(panelOpen()).toBe(false);
  expect(sidebarConversations().conversations.shown).toBe("c1");
  sidebarConversations().conversations.fold(true); render();
  sidebarConversations().open("/w/a", rowA); render(); await flushAll();
  // A conversation started in the canvas panel answers the row's slot (sidebarRowRequest's scope is the slot's).
  expect(panelOpen()).toBe(true);
  expect(sidebarConversations().conversations.shown).toBe("c2");
});

test("a canvas row whose list shows elsewhere (held above it) uses its own slot, though it is the viewed canvas", async () => {
  await openCanvasFolded([onCanvas("c1", { lastActivityAt: "2026-11-01T00:02:00.000Z" }), onCanvas("c2", { unseen: true })]);
  sidebarConversations().open("/w/a", rowA, false); render(); await flushAll();
  expect(panelOpen()).toBe(true);
  expect(sidebarConversations().conversations.shown).toBe("c2");
});

// POSTMORTEM 2026-11-20 'The prototype hid an unread ending': a refused seen write leaves the shown ending eligible, so the
// next check sends the same end again instead of leaving the unread mark until the next turn end.
test.each([
  ["the Overview", () => openOverview(), () => overview()!.run.focusChanged()],
  ["the canvas panel", () => openCanvasPanel([onCanvas("c1", { lastActivityAt: "2026-11-01T00:02:00.000Z", unseen: true }), onCanvas("c2")]), () => title()!.run.focusChanged()],
] as const)("a refused seen mark in %s is sent again for the same end on the next check", async (_name, open, check) => {
  const ev = (conversationId: string, seq: number, payload: Record<string, unknown>) => ({ v: 1, conversationId, seq, turnId: "t1", at: "2026-11-01T00:00:00.000Z", ...payload });
  doan.readConversation!.mockImplementation(async ({ conversationId }: { conversationId: string }) => ({
    events: [ev(conversationId, 1, { type: "user.message", text: "Draw it", anchors: [] }), ev(conversationId, 2, { type: "turn.started" }), ev(conversationId, 3, { type: "turn.done" })], lastSeq: 3, turn: "idle",
  }));
  doan.markConversationSeen!.mockResolvedValueOnce({ error: "unknown" });
  await open();
  expect(doan.markConversationSeen).toHaveBeenCalledOnce();
  const sent = doan.markConversationSeen!.mock.calls[0]![0];
  await flushAll();
  check(); await flushAll();
  expect(doan.markConversationSeen).toHaveBeenCalledTimes(2);
  expect(doan.markConversationSeen!.mock.calls[1]![0]).toEqual(sent);
  check(); await flushAll();
  expect(doan.markConversationSeen).toHaveBeenCalledTimes(2);
});

// Main's reply can arrive after the person moved to another app; activation then restores the focus the window had
// before (POSTMORTEM 2026-11-17 'Window activation put focus on Hide sidebar'), so the move is made again then, to the
// field the selector finds at that time.
test("a deletion that ends with the window in the background focuses the composer again on activation", async () => {
  await openOverview();
  const reply = deferred<undefined>();
  doan.deleteConversation = vi.fn(() => reply.promise);
  ask(target("c1"));
  dialog()!.confirm(); render();
  const win = Object.assign(new EventTarget(), { doan });
  vi.stubGlobal("window", win);
  Object.assign(document, { hasFocus: () => false });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    reply.resolve(undefined); await flushAll();
    const composer = ".workspace .ov-main .composer-input", first = FIELDS[composer];
    expect(focused.calls).toEqual([first]);
    const redrawn = { field: "redrawn overview" };
    FIELDS[composer] = redrawn;
    win.dispatchEvent(new Event("focus"));
    vi.runAllTimers();
    expect(focused.calls).toEqual([first, redrawn, redrawn]);
    FIELDS[composer] = first!;
  } finally { vi.useRealTimers(); }
});


test("batch deletion preserves the new composer's draft while the list drops a confirmed conversation", async () => {
  await openOverview();
  const store = overview()!.run.store, reply = deferred<unknown>();
  const draft = (text: string) => ({ segments: [{ kind: "text" as const, text }], preset: null, attachments: [], shape: "capsule" as const });
  const kept = draft("New conversation draft");
  store.setDrafts(drafts => new Map(drafts).set("root:/w/a", kept).set("conversation:c1", draft("Deleted conversation draft")));
  doan.controlConfirmBatch = vi.fn(() => reply.promise);
  doan.controlDecision = vi.fn(() => reply.promise.then(() => true));
  listeners.control!({ id: "batch", nonce: "private", action: { kind: "confirm_batch", resource: "conversation", root: "/w/a", targets: [{ id: "c1", label: "Title c1", detail: "Claude Code" }] } } as never); render();
  find<{ confirm(): void }>(ControlBatchDialog)[0]!.props.confirm(); render();
  doan.listConversations!.mockResolvedValue([summary("c2")]);
  listeners.conversationList!({ root: "/w/a" } as never); await flushAll();
  expect(store.drafts.get("root:/w/a")).toBe(kept);
  reply.resolve({ operationId: "batch", status: "completed", data: { items: [{ conversationId: "c1", outcome: "deleted" }] } }); await flushAll();
  expect(store.drafts.get("conversation:c1")).toBeUndefined();
  expect(store.drafts.get("root:/w/a")).toBe(kept);
  expect(store.deleting("c1")).toBe(false);
});
