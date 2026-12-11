import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { CanvasRow, FolderEntry } from "../main/view";
import type { PreferencesSnapshot } from "../main/preferences";

// The size bubble's Add to message on the canvas page: availability, the chip it puts in the panel's composer,
// the folded panel it unfolds, and where focus goes. Hooks run as plain state.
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
      for (const name of ["dispose", "setFrameLabels", "command", "updateEntries", "setWorkspaceActive", "setCanvasPage", "setCovered", "setTool", "restoreTool", "openCanvas", "cancelWorkspaceOpen", "remember", "onPicked", "onElementTree", "requestElementTree", "previewElement", "selectElement", "pick", "cancelPick", "onCapture", "startCapture", "cancelCapture", "locate", "dropPendingLocate", "settleFit", "bubblePlayButton", "bubbleReturns", "toolbarEscape"]) self[name] = vi.fn();
      self.openWorkspace = vi.fn((root: string, done: (root: string) => void) => done(root));
      self.showOverview = vi.fn((done: () => void) => done());
      self.destination = vi.fn((root: string) => ({ root }));
      self.currentView = vi.fn(() => ({ scale: 1, x: 0, y: 0 }));
      self.memory = vi.fn(() => ({}));
      self.canvasPress = vi.fn(() => () => {});
      harness.controller = self;
    }
  },
}));
vi.mock("./thumbnails", () => ({ useThumbnailHub: () => null, useThumbnails: () => ({ thumbnails: new Map(), onVisible: vi.fn() }) }));

const { App } = await import("./App");
const { ShellSidebar } = await import("./ShellSidebar");
const { ConversationPanel } = await import("./ConversationPanel");
const { CanvasConversation } = await import("./CanvasConversationPanel");
const { initialCanvasState } = await import("./CanvasController");
const { BubbleAdd } = await import("./BubbleAdd");
const { BoardContextMenu } = await import("./BoardContextMenu");
const { ADD_TO_MESSAGE_CAPTURING, ADD_TO_MESSAGE_OUTSIDE_FRAMES, ADD_TO_MESSAGE_UNAVAILABLE, ANCHOR_LIMIT_TEXT } = await import("./canvasPicker");

const rowA: CanvasRow = { path: ".doan/canvases/a.html", id: "a", url: "u-a" };
const PREFS: PreferencesSnapshot = { preferences: { v: 1, notifications: { enabled: true, approval: true, finished: true, failed: true }, newConversation: { provider: "codex" }, updates: { autoCheck: true }, canvas: { frameLabels: true } }, notice: null };
let listeners: Record<string, (...args: never[]) => void>;
let windowListeners: Record<string, (event: never) => void>;
let readUiState: (state: unknown) => void;
let doan: Record<string, ReturnType<typeof vi.fn>>;
let tree: ReactNode;

function reset() {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = [];
  listeners = {}; windowListeners = {};
  harness.toast.show.mockClear(); harness.signIn.windowFocused.mockClear();
  const on = (name: string) => vi.fn((listener: (...args: never[]) => void) => { listeners[name] = listener; return () => {}; });
  doan = {
    onFolders: on("folders"), onViewCommand: on("view"), onMenuCommand: on("menu"), onConversationEvent: on("conversation"), onConversationStage: on("stage"), onConversationTasks: on("tasks"), onConversationBoundary: on("boundary"), onConversationListChanged: on("conversationList"), listConversations: vi.fn(async () => []), readConversation: vi.fn(async () => ({ error: "not_found" })), onOpenAddProjects: on("openAddProjects"),
    onOpenSettingsPage: on("openSettingsPage"), onNotificationClick: on("notificationClick"),
    getPulling: vi.fn(async () => []), onPullChanged: vi.fn(() => () => {}), onWorkChanged: on("work"), onConversationWorkChanged: on("conversationWork"), getConversationWork: vi.fn(async () => []), onMcpConnectors: on("mcp"), onExportRunning: on("exportRunning"), onBoardExportRunning: on("boardExportRunning"), onPrototypeReveal: on("prototypeReveal"), onPrototypeLastUsed: on("prototypeLastUsed"), onFullScreen: on("fullScreen"), getWork: vi.fn(async () => []), onOpenLink: on("openLink"), onQuitting: vi.fn(() => () => {}), openLinksReady: vi.fn(async () => {}), onOpenRequest: on("openRequest"), onControlRequest: vi.fn(() => () => {}), onControlCancelled: vi.fn(() => () => {}), controlDecision: vi.fn(async () => {}), onConversationHandoff: on("handoff"), onFoldersRemoved: on("foldersRemoved"), answerOpenRequest: vi.fn(async () => {}),
    homeDirectory: vi.fn(async () => "/Users/ada"), startOnboardingSession: vi.fn(async () => ({ ok: true, result: { sessionId: "s", completed: true } })), readBuddyIntro: vi.fn(async () => false),
    readUiState: vi.fn(() => new Promise(resolve => { readUiState = resolve; })), saveUiState: vi.fn(async () => true), setSidebarState: vi.fn(async () => {}), setMenuState: vi.fn(async () => {}),
    readPreferences: vi.fn(async () => PREFS), savePreferences: vi.fn(async () => null),
    readShellActivity: vi.fn(async () => []), setSelection: vi.fn(async () => {}), documentShown: vi.fn(async () => {}), showCanvas: vi.fn(async () => true), retryReadState: vi.fn(async () => null), onReadStateProblem: vi.fn(() => () => {}), onFoldersSaveFailed: vi.fn(() => () => {}), openSettings: vi.fn(async () => true),
  };
  vi.stubGlobal("window", { doan, addEventListener: (name: string, listener: (event: never) => void) => { windowListeners[name] = listener; }, removeEventListener: vi.fn() });
  vi.stubGlobal("document", { documentElement: { setAttribute: vi.fn(), removeAttribute: vi.fn(), style: { setProperty: vi.fn() } }, addEventListener: vi.fn(), removeEventListener: vi.fn(), activeElement: null, body: {}, querySelector: () => null, querySelectorAll: () => [], hasFocus: () => true });
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => { run(); return 0; });
  vi.stubGlobal("HTMLElement", class {});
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
function folders(entries: FolderEntry[]) { listeners.folders!(entries as never); render(); }
const clearController = () => { for (const mock of Object.values(harness.controller!)) if (vi.isMockFunction(mock)) mock.mockClear(); };


type Panel = { open: boolean; width: number; onHide(): void; onResize(width: number | undefined): void };
const panel = () => find<Panel>(ConversationPanel)[0]?.props;
const pane = () => all(tree).find(element => typeof element.type === "function" && element.type.name === "CanvasPane")?.props as unknown as ToolsProps;
const flushAll = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); render(); };

type ToolsProps = { picking: boolean; picker: { enabled: boolean; reason: string | null; onToggle(): void; button?: { current: unknown } } };
type Link = { insert: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn>; composing: ReturnType<typeof vi.fn>; element: ReturnType<typeof vi.fn> };
type ConversationProps = { composerLink: { current: unknown } };
type BubbleProps = { inspectButton: { current: unknown }; host: unknown; enabled: boolean; reason: string | null; button: { current: unknown }; onEscape(event: unknown): void };
type BubbleAddHook = { host(element: unknown): void; onAdd(): void; button(): unknown; onFocusLost(): void };
const rowB: CanvasRow = { path: ".doan/canvases/b.html", id: "b", url: "u-b" };
const LAYOUT = { type: "layout", href: "u-a", height: 100, viewport: 100, frames: [{ id: "cart", x: 0, y: 0, width: 10, height: 10 }], truncated: false };
// A selected element in the frame `cart`, and the anchor a pick of it makes.
const SELECTION = { tag: "button", frame: { id: "cart", title: "Cart" }, frameIndex: 0, element: { doanId: "pay", selector: '[data-doan-id="pay"]', html: "<button>Pay</button>", text: "Pay" }, path: [] };
const ANCHOR = { frame: { id: "cart", title: "Cart" }, element: { doanId: "pay", selector: '[data-doan-id="pay"]', text: "Pay", tag: "button" } };
const NOTE = { tag: "p", element: { selector: "body > p:nth-of-type(1)", html: "<p>Note</p>" }, path: [] };
const element = (name: string) => Object.assign(new (globalThis.HTMLElement as unknown as new () => object)(), { name, isConnected: true, focus: vi.fn() });
const focusMoved = (target: unknown) => windowListeners.focusin?.({ target } as never);
const hook = () => (harness.controller as unknown as { bubbleAdd: BubbleAddHook }).bubbleAdd;
const bubble = () => find<BubbleProps>(BubbleAdd)[0]?.props;
const HOST = { name: "the bubble's host" };
const rowSummary = (patch: Record<string, unknown> = {}) => ({ conversationId: "c1", canvas: { path: rowA.path, id: "a" }, title: "Payment copy", owner: "doan", provider: "claude",
  fromHome: false, phase: "ended", unseen: false, queued: 0, working: false, lastActivityAt: "2026-11-01T00:00:00.000Z", preview: "", ...patch });
// The list is what App reads; a patch naming only `selection` stands for a one-item list, as the controller keeps them.
const withList = <T extends { selection?: unknown }>(state: T, patch: { selections?: unknown }) => ({ ...state, selections: patch.selections ?? (state.selection ? [state.selection] : []) });
function canvas(patch: Record<string, unknown> = {}) {
  harness.setState!(withList({ ...initialCanvasState(), open: { folder: "/w/a", canvas: rowA.path, row: rowA }, shown: rowA.path, status: null, layout: LAYOUT, selection: SELECTION, ...patch }, patch));
  render();
}

// The canvas page of /w/a's canvas a with an element in a frame selected, the bubble's host handed over, and the
// panel's composer field registered.
async function bubbleWithComposer(options: { panel?: boolean; composing?: boolean } = {}) {
  vi.stubGlobal("Node", class {});
  render();
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, home: {}, rightPanel: { open: options.panel ?? true } }); await Promise.resolve(); await Promise.resolve(); render();
  folders([{ path: "/w/a", kind: "list", servedRev: 0, canvases: [rowA, rowB] }]);
  find<{ worktree(root: string): void }>(ShellSidebar)[0]!.props.worktree("/w/a"); render();
  canvas();
  await flushAll();
  hook().host(HOST); render();
  const field = { name: "field" };
  const link: Link = { insert: vi.fn(() => "inserted"), focus: vi.fn(), composing: vi.fn(() => options.composing ?? false), element: vi.fn(() => field) };
  find<ConversationProps>(CanvasConversation)[0]!.props.composerLink.current = link;
  harness.controller!.pick!.mockReturnValue(true);
  return { link, field };
}

test("Add to message waits for the controller's host, then renders into it with the selection's availability", async () => {
  render();
  expect(find(BubbleAdd)).toHaveLength(0);
  await bubbleWithComposer();
  expect(bubble()).toMatchObject({ host: HOST, enabled: true, reason: null });
});

test("rendering the portal needs no read of the controller's native Play button", async () => {
  await bubbleWithComposer();
  const play = harness.controller!.bubblePlayButton!;
  play.mockClear();
  render();
  expect(play).not.toHaveBeenCalled();
});

test("a press with the panel open puts the selection's chip at the field's caret, focus first, and leaves the selection alone", async () => {
  const { link } = await bubbleWithComposer();
  clearController();
  hook().onAdd(); render();
  expect(link.insert).toHaveBeenCalledExactlyOnceWith(ANCHOR);
  expect(link.focus).toHaveBeenCalledOnce();
  expect(link.focus.mock.invocationCallOrder[0]).toBeLessThan(link.insert.mock.invocationCallOrder[0]!);
  for (const name of ["pick", "cancelPick", "setTool", "cancelCapture"]) expect(harness.controller![name], name).not.toHaveBeenCalled();
  // Pressing again adds the same chip again: the draft counts one place for both (PRODUCT §5 item 6).
  hook().onAdd(); render();
  expect(link.insert).toHaveBeenCalledTimes(2);
});

// A folded panel's composer is mounted but inert, so a focus call in the press itself would fail: the chip goes in
// after the commit that unfolds the panel.
test("a press with the panel folded unfolds it, then focuses the field and puts the chip in once it shows", async () => {
  const { link } = await bubbleWithComposer({ panel: false });
  expect(panel()?.open).toBe(false);
  let openAtInsert: boolean | undefined;
  link.insert.mockImplementation(() => { openAtInsert = panel()?.open; return "inserted"; });
  hook().onAdd();
  expect(link.insert).not.toHaveBeenCalled();
  expect(link.focus).not.toHaveBeenCalled();
  render();
  expect(panel()?.open).toBe(true);
  expect(openAtInsert).toBe(true);
  expect(link.insert).toHaveBeenCalledExactlyOnceWith(ANCHOR);
  expect(link.focus.mock.invocationCallOrder[0]).toBeLessThan(link.insert.mock.invocationCallOrder[0]!);
  render();
  expect(link.insert).toHaveBeenCalledOnce();
});

// ARCHITECTURE §3: a pending pick or Add carries a FocusIntent.
test("a waiting chip still goes in after focus moved elsewhere, but focus stays where the person put it", async () => {
  const { link } = await bubbleWithComposer({ panel: false });
  hook().onAdd();
  focusMoved({ name: "a menu" });
  render();
  expect(link.insert).toHaveBeenCalledExactlyOnceWith(ANCHOR);
  expect(link.focus).not.toHaveBeenCalled();
});

test("a waiting chip is dropped when another canvas opens or the composer stops taking input", async () => {
  for (const change of [{ open: { folder: "/w/a", canvas: rowB.path, row: rowB }, shown: rowB.path }, { unlisted: true }]) {
    reset();
    const { link } = await bubbleWithComposer({ panel: false });
    hook().onAdd();
    harness.setState!(withList({ ...initialCanvasState(), open: { folder: "/w/a", canvas: rowA.path, row: rowA }, shown: rowA.path, status: null, layout: LAYOUT, selection: SELECTION, ...change }, {}));
    render();
    expect(link.insert, JSON.stringify(change)).not.toHaveBeenCalled();
    expect(link.focus, JSON.stringify(change)).not.toHaveBeenCalled();
  }
});

test("a composing field gets the chip, which waits for the composition to end, and no focus call", async () => {
  const { link } = await bubbleWithComposer({ composing: true });
  link.insert.mockReturnValue("pending");
  hook().onAdd(); render();
  expect(link.insert).toHaveBeenCalledExactlyOnceWith(ANCHOR);
  expect(link.focus).not.toHaveBeenCalled();
});

// The press is the host's native click, so Enter, Space and a click on an unavailable button all arrive as onAdd.
test("unavailable, it gives its reason and a press does nothing", async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ capturing: true }, ADD_TO_MESSAGE_CAPTURING],
    [{ selection: NOTE }, ADD_TO_MESSAGE_OUTSIDE_FRAMES],
    [{ status: "failed", layout: null }, ADD_TO_MESSAGE_UNAVAILABLE],
    [{ unlisted: true }, "This canvas isn’t listed in a, so its conversation can’t continue."],
  ];
  for (const [patch, reason] of cases) {
    reset();
    const { link } = await bubbleWithComposer();
    canvas(patch);
    expect(bubble(), reason).toMatchObject({ enabled: false, reason });
    hook().onAdd(); render();
    expect(link.insert, reason).not.toHaveBeenCalled();
    expect(link.focus, reason).not.toHaveBeenCalled();
  }
});

test("32 places in the draft give the limit reason", async () => {
  await bubbleWithComposer();
  const run = find<{ run: { store: { setDrafts(change: (drafts: Map<string, unknown>) => Map<string, unknown>): void }; composerKey(): string | null } }>(CanvasConversation)[0]!.props.run;
  const segments = Array.from({ length: 32 }, (_, i) => ({ kind: "chip", anchor: { frame: { id: `f${i}` } } }));
  run.store.setDrafts(drafts => new Map(drafts).set(run.composerKey()!, { segments, preset: null, shape: "capsule", attachments: [] }));
  render();
  expect(bubble()).toMatchObject({ enabled: false, reason: ANCHOR_LIMIT_TEXT });
});

test("the tooltip's Escape goes to the controller's tooltip Escape", async () => {
  await bubbleWithComposer();
  const event = { key: "Escape" };
  bubble()!.onEscape(event);
  expect(harness.controller!.toolbarEscape).toHaveBeenCalledExactlyOnceWith(event);
});

test("the bubble going with focus on Add to message hands it to the toolbar's Picker", async () => {
  await bubbleWithComposer();
  const picker = element("Picker");
  pane().picker.button!.current = picker;
  hook().onFocusLost();
  expect(picker.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
});

// An agent's write can reload the canvas and lose the selection while the prototype window is in front; activation then
// restores the gone bubble button's focus to the first control (POSTMORTEM 2026-11-17 'Window activation put focus on
// Hide sidebar'), so the hand-off is made again, unless the selection, and with it the bubble's button, came back.
test.each(["Play", "Add to message"] as const)("the bubble going with focus on %s while the window is in the background hands focus again on activation", async which => {
  await bubbleWithComposer();
  const picker = element("Picker"), toolbarPlay = element("toolbar Play");
  pane().picker.button!.current = picker;
  (pane() as unknown as { player: { button: { current: unknown } } }).player.button.current = toolbarPlay;
  const target = which === "Play" ? toolbarPlay : picker;
  const lose = () => (which === "Play" ? (harness.controller as unknown as { bubblePlay: { onFocusLost(): void } }).bubblePlay : hook()).onFocusLost();
  Object.assign(document, { hasFocus: () => false });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    lose();
    expect(target.focus).toHaveBeenCalledOnce();
    windowListeners.focus!(new Event("focus") as never);
    vi.runAllTimers();
    expect(target.focus).toHaveBeenCalledTimes(3);
    // The selection came back before activation and the controller returned focus to the bubble's own button.
    target.focus.mockClear();
    lose();
    const back = { ...element(which), closest: () => null };
    if (which === "Play") harness.controller!.bubblePlayButton!.mockReturnValue(back);
    else bubble()!.button.current = back;
    harness.controller!.bubbleReturns!.mockReturnValue(1);
    windowListeners.focus!(new Event("focus") as never);
    vi.runAllTimers();
    expect(target.focus).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

// A reload that drops Play but finds the selection again returns focus to Add to message (Play no longer applies), so
// any bubble button shown again ends the toolbar's hand-off, whichever hand-off activation replays first.
test("the toolbar Play's hand-off is not made again once Add to message shows again instead of Play", async () => {
  await bubbleWithComposer();
  const toolbarPlay = element("toolbar Play");
  (pane() as unknown as { player: { button: { current: unknown } } }).player.button.current = toolbarPlay;
  Object.assign(document, { hasFocus: () => false });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    (harness.controller as unknown as { bubblePlay: { onFocusLost(): void } }).bubblePlay.onFocusLost();
    expect(toolbarPlay.focus).toHaveBeenCalledOnce();
    bubble()!.button.current = { ...element("Add to message"), closest: () => null };
    harness.controller!.bubbleReturns!.mockReturnValue(1);
    windowListeners.focus!(new Event("focus") as never);
    vi.runAllTimers();
    expect(toolbarPlay.focus).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

// The reload lost the selection for good, and then an agent's `doan open --element` selected another element: the bubble
// shows again, but nothing returned focus to it, so activation would restore the gone Play without the hand-off.
test("the toolbar Play's hand-off is made again when the bubble shows again for another selection with no focus return", async () => {
  await bubbleWithComposer();
  const toolbarPlay = element("toolbar Play");
  (pane() as unknown as { player: { button: { current: unknown } } }).player.button.current = toolbarPlay;
  Object.assign(document, { hasFocus: () => false });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    (harness.controller as unknown as { bubblePlay: { onFocusLost(): void } }).bubblePlay.onFocusLost();
    bubble()!.button.current = { ...element("Add to message"), closest: () => null };
    windowListeners.focus!(new Event("focus") as never);
    vi.runAllTimers();
    expect(toolbarPlay.focus).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});

test("the controller reads App's Add to message button", async () => {
  await bubbleWithComposer();
  const add = element("Add to message");
  bubble()!.button.current = add;
  expect(hook().button()).toBe(add);
});

// A pick clears the selection, so the bubble button goes and the controller hands focus to the toolbar; a cancel
// then sends focus to the composer field, never to the hidden button or the page body.
test.each([["Add to message", "open"], ["Add to message", "folded"], ["Play", "open"], ["Play", "folded"], ["Show inspector", "open"]] as const)(
  "a pick started with ⌘L from the bubble's %s, panel %s, ends in the composer field when cancelled", async (which, shown) => {
    const { link, field } = await bubbleWithComposer({ panel: shown === "open" });
    const NodeClass = class {};
    vi.stubGlobal("Node", NodeClass);
    vi.stubGlobal("HTMLElement", class extends NodeClass {});
    const doc = document as { activeElement: unknown };
    const focusable = (name: string, connected = true) => {
      const node: { name: string; isConnected: boolean; focus: ReturnType<typeof vi.fn> } = Object.assign(new (globalThis.HTMLElement as unknown as new () => object)(), { name, isConnected: connected, focus: vi.fn(() => { doc.activeElement = node; }) });
      return node;
    };
    // The toolbar sits in the canvas area, where a pick leaves focus.
    const picker = focusable("Picker"), toolbarPlay = focusable("toolbar Play");
    pane().picker.button!.current = picker;
    (pane() as unknown as { player: { button: { current: unknown } } }).player.button.current = toolbarPlay;
    const viewport = (all(tree).find(element => "viewport" in (element.props as object))!.props as { viewport: { current: Record<string, unknown> } }).viewport;
    viewport.current.contains = (node: unknown) => node === picker || node === toolbarPlay;
    viewport.current.focus = vi.fn();
    // A hidden button refuses focus; the cleared selection hides the bubble that holds Add to message.
    const bubbleButton = { ...focusable(which, which === "Add to message"), focus: vi.fn(), closest: (selector: string) => selector === "[hidden]" ? {} : null };
    Object.setPrototypeOf(bubbleButton, (globalThis.HTMLElement as unknown as { prototype: object }).prototype);
    if (which === "Show inspector") {
      bubble()!.inspectButton.current = bubbleButton;
      const header = focusable("header Show inspector");
      const query = document.querySelector.bind(document);
      Object.assign(document, { querySelector: (selector: string) => selector === '.doan-canvas-head .doan-panel-show[data-panel-target="inspector"]' ? header : query(selector) });
    } else if (which === "Add to message") bubble()!.button.current = bubbleButton;
    else harness.controller!.bubblePlayButton!.mockReturnValue(bubbleButton);
    doc.activeElement = bubbleButton;
    // The field takes focus only once its column is not inert.
    link.focus.mockImplementation(() => { if (panel()?.open) doc.activeElement = field; });
    listeners.menu!("pickFromCanvas" as never); render();
    expect(harness.controller!.pick, `${which} ${shown}`).toHaveBeenCalledOnce();
    // The pick cleared the selection: the bubble went, and if its button still had focus the controller handed it on.
    if (doc.activeElement === bubbleButton) {
      const hooks = harness.controller as unknown as { bubbleAdd: BubbleAddHook; bubblePlay: { onFocusLost(): void }; bubbleInspect: { onFocusLost(): void } };
      (which === "Add to message" ? hooks.bubbleAdd : which === "Play" ? hooks.bubblePlay : hooks.bubbleInspect).onFocusLost();
      focusMoved(doc.activeElement);
    }
    harness.controller!.bubblePlayButton!.mockReturnValue(null);
    harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: rowA.path, row: rowA }, shown: rowA.path, status: null, layout: LAYOUT, picking: true });
    render();
    (harness.controller!.onPicked!.mock.calls[0]![0] as (result: unknown) => void)({ kind: "cancelled" });
    expect((doc.activeElement as { name?: string } | null)?.name, `${which} ${shown}`).toBe(field.name);
    expect(bubbleButton.focus, `${which} ${shown}`).not.toHaveBeenCalled();
  });

// The same conversation's composer, or none: a chip for one the panel no longer shows is dropped.
test("a waiting chip is dropped when the panel's conversation changes on the same canvas", async () => {
  doan.listConversations!.mockResolvedValue([rowSummary(), rowSummary({ conversationId: "c2", title: "Header copy", lastActivityAt: "2026-10-31T00:00:00.000Z" })]);
  const { link } = await bubbleWithComposer({ panel: false });
  const run = find<{ run: { composerKey(): string | null; target(): unknown; request(target: unknown, conversationId: string, scroll: null): void } }>(CanvasConversation)[0]!.props.run;
  const before = run.composerKey();
  expect(before).toBe("conversation:c1");
  hook().onAdd();
  run.request(run.target(), "c2", null);
  render();
  expect(run.composerKey()).not.toBe(before);
  expect(link.insert).not.toHaveBeenCalled();
  expect(link.focus).not.toHaveBeenCalled();
});

// The board menu the controller opens (BoardContextMenu): App's items for the selection, each through the existing path.
type BoardMenuHook = { open(at: { x: number; y: number }): void; close(): void };
type BoardMenuProps = { open: boolean; at: unknown; label: string; locked: boolean; items: { id: string; label: string; reason: string | null }[][]; setOpen(open: boolean): void; returnFocus(): unknown; choose(id: string): (() => void) | undefined };
const boardMenuHook = () => (harness.controller as unknown as { boardMenu: BoardMenuHook }).boardMenu;
const boardMenu = () => find<BoardMenuProps>(BoardContextMenu)[0]?.props;
const labels = () => boardMenu()!.items.map(group => group.map(item => item.reason === null ? item.label : `${item.label} (${item.reason})`));

test("the board menu opens where the controller says, named and filled for the selection", async () => {
  await bubbleWithComposer();
  expect(boardMenu()).toMatchObject({ open: false });
  boardMenuHook().open({ x: 300, y: 200 }); render();
  expect(boardMenu()).toMatchObject({ open: true, at: { x: 300, y: 200 }, label: "pay menu", locked: false });
  expect(labels()).toEqual([["Add to message", "Zoom to selection"], ["Export as WebP…"]]);
  boardMenuHook().close(); render();
  expect(boardMenu()?.open).toBe(false);
});

test("closing it tells the controller and gives focus back to the canvas area", async () => {
  await bubbleWithComposer();
  harness.controller!.boardMenuClosed = vi.fn();
  boardMenuHook().open({ x: 300, y: 200 }); render();
  boardMenu()!.setOpen(false); render();
  expect(boardMenu()?.open).toBe(false);
  expect(harness.controller!.boardMenuClosed).toHaveBeenCalledOnce();
  const area = pane() as unknown as { viewport: { current: unknown } };
  expect(boardMenu()!.returnFocus()).toBe(area.viewport.current);
});

test("Add to message waits for the menu to close, then takes the size bubble's path: focus first, then the chip", async () => {
  const { link } = await bubbleWithComposer();
  boardMenuHook().open({ x: 300, y: 200 }); render();
  const after = boardMenu()!.choose("add");
  expect(link.insert).not.toHaveBeenCalled();
  after!(); render();
  expect(link.insert).toHaveBeenCalledExactlyOnceWith(ANCHOR);
  expect(link.focus.mock.invocationCallOrder[0]).toBeLessThan(link.insert.mock.invocationCallOrder[0]!);
});

test("Add to message gives the bubble's reason and an anchor at the limit's", async () => {
  await bubbleWithComposer();
  canvas({ capturing: true });
  boardMenuHook().open({ x: 300, y: 200 }); render();
  expect(labels()[0]).toEqual([`Add to message (${ADD_TO_MESSAGE_CAPTURING})`, "Zoom to selection"]);
  canvas({ selection: NOTE });
  expect(labels()[0]).toEqual([`Add to message (${ADD_TO_MESSAGE_OUTSIDE_FRAMES})`, "Zoom to selection"]);
});

test("Zoom to selection runs the ⇧2 command, and Play prototype the size bubble's play", async () => {
  await bubbleWithComposer();
  doan.playPrototype = vi.fn();
  const marked = { ...LAYOUT, frames: [{ id: "cart", x: 0, y: 0, width: 10, height: 10, prototype: "390x844" }] };
  canvas({ layout: marked, selection: { tag: "section", frame: { id: "cart", title: "Cart" }, frameIndex: 0, path: [] } });
  boardMenuHook().open({ x: 300, y: 200 }); render();
  expect(labels()).toEqual([["Add to message", "Zoom to selection"], ["Play prototype"], ["Export as WebP…", "Export prototype…"]]);
  clearController();
  expect(boardMenu()!.choose("zoom")).toBeUndefined();
  expect(harness.controller!.command).toHaveBeenCalledExactlyOnceWith("zoomSelection");
  expect(boardMenu()!.choose("play")).toBeUndefined();
  expect(doan.playPrototype).toHaveBeenCalledExactlyOnceWith({ root: "/w/a", path: rowA.path, frame: "cart", mark: "390x844" });
});

test("a modal or another page over the canvas locks it", async () => {
  await bubbleWithComposer();
  boardMenuHook().open({ x: 300, y: 200 }); render();
  expect(boardMenu()?.locked).toBe(false);
  listeners.openSettingsPage!({} as never); render();
  expect(boardMenu()?.locked).toBe(true);
});

// The board menu's exports: main's save panel and run (BB's board IPC), the canvas Export's toasts with the name kept
// at the ask, and "Exporting" on the item from main's running event to the reply.
describe("board exports", () => {
  const FRAME_SELECTION = { tag: "section", frame: { id: "cart", title: "Cart" }, frameIndex: 0, path: [{ label: "cart", selector: '[data-doan-frame="cart"]' }] };
  const MARKED = { ...LAYOUT, frames: [{ id: "cart", x: 0, y: 0, width: 10, height: 10, prototype: "390x844" }] };
  const pending = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
  const reasons = () => Object.fromEntries(boardMenu()!.items.flat().map(item => [item.id, item.reason]));
  const lastToast = () => harness.toast.show.mock.lastCall as unknown[] | undefined;
  const setup = async (selection: unknown = SELECTION, layout: unknown = LAYOUT) => {
    await bubbleWithComposer();
    doan.revealExport = vi.fn(async () => {});
    canvas({ selection, layout });
    boardMenuHook().open({ x: 300, y: 200 }); render();
  };

  test("Export as WebP… asks main with the selection's anchor and tag, and its result toasts under the name kept at the ask", async () => {
    await setup();
    const reply = pending<unknown>();
    doan.exportWebp = vi.fn(() => reply.promise);
    expect(boardMenu()!.choose("webp")).toBeUndefined();
    expect(doan.exportWebp).toHaveBeenCalledExactlyOnceWith({ root: "/w/a", path: rowA.path, anchor: { doanId: "pay", selector: '[data-doan-id="pay"]' }, tag: "button" });
    // The selection moves on while the save panel is open; the toast still names what was exported.
    canvas({ selection: FRAME_SELECTION });
    reply.resolve({ kind: "exported", reveal: "r-9" });
    await flushAll();
    expect(lastToast()?.slice(0, 2)).toEqual(["Exported “pay”.", "Show in Finder"]);
    (lastToast()![2] as () => void)();
    expect(doan.revealExport).toHaveBeenCalledExactlyOnceWith("r-9");
  });

  test("a failed or refused export toasts its reason; a cancelled panel and a broken channel do as the canvas Export does", async () => {
    await setup();
    for (const [reply, text] of [
      [{ kind: "failed", reason: "notFound" }, "Couldn’t export “pay”. It isn’t there when the canvas file first opens, as after a click that shows it. Export the frame that holds it, or ask your agent to show it without a click."],
      [{ kind: "failed", reason: "busy" }, "Couldn’t export “pay”. Another export is running. Try again when it ends."],
    ] as const) {
      doan.exportWebp = vi.fn(async () => reply);
      boardMenu()!.choose("webp");
      await flushAll();
      expect(lastToast()).toEqual([text]);
    }
    harness.toast.show.mockClear();
    doan.exportWebp = vi.fn(async () => ({ kind: "cancelled" }));
    boardMenu()!.choose("webp");
    await flushAll();
    expect(harness.toast.show).not.toHaveBeenCalled();
    doan.exportWebp = vi.fn(async () => { throw new Error("ipc"); });
    boardMenu()!.choose("webp");
    await flushAll();
    expect(lastToast()).toEqual(["Couldn’t export “pay”. Try again."]);
  });

  test("the item reads Exporting from main's running event until the reply, for that canvas and kind only", async () => {
    await setup(FRAME_SELECTION, MARKED);
    const reply = pending<unknown>();
    doan.exportWebp = vi.fn(() => reply.promise);
    boardMenu()!.choose("webp");
    expect(reasons()).toMatchObject({ webp: null, prototype: null });
    listeners.boardExportRunning!({ root: "/w/b", path: rowA.path, kind: "webp" } as never); render();
    expect(reasons().webp).toBeNull();
    listeners.boardExportRunning!({ root: "/w/a", path: rowA.path, kind: "webp" } as never); render();
    expect(reasons()).toMatchObject({ webp: "Exporting", prototype: null });
    reply.resolve({ kind: "exported", reveal: "r-1" });
    await flushAll();
    expect(reasons()).toMatchObject({ webp: null, prototype: null });
  });

  test("a refusal because one already runs leaves that one's Exporting", async () => {
    await setup();
    doan.exportWebp = vi.fn(() => new Promise(() => {}));
    boardMenu()!.choose("webp");
    listeners.boardExportRunning!({ root: "/w/a", path: rowA.path, kind: "webp" } as never); render();
    doan.exportWebp = vi.fn(async () => ({ kind: "refused", reason: "exporting" }));
    boardMenu()!.choose("webp");
    await flushAll();
    expect(reasons().webp).toBe("Exporting");
  });

  test("Export prototype… asks main for the frame and toasts as the prototype window's Export", async () => {
    await setup(FRAME_SELECTION, MARKED);
    const reply = pending<unknown>();
    doan.exportBoardPrototype = vi.fn(() => reply.promise);
    expect(boardMenu()!.choose("prototype")).toBeUndefined();
    expect(doan.exportBoardPrototype).toHaveBeenCalledExactlyOnceWith({ root: "/w/a", path: rowA.path, frame: "cart" });
    listeners.boardExportRunning!({ root: "/w/a", path: rowA.path, kind: "prototype" } as never); render();
    expect(reasons()).toMatchObject({ webp: null, prototype: "Exporting" });
    canvas({ selection: SELECTION });
    reply.resolve({ kind: "exported", external: 0, reveal: "p-1" });
    await flushAll();
    expect(lastToast()?.slice(0, 2)).toEqual(["Exported “Cart”. The file also contains the rest of the canvas.", "Show in Finder"]);
    (lastToast()![2] as () => void)();
    expect(doan.revealExport).toHaveBeenCalledExactlyOnceWith("p-1");
  });

  // One lock per canvas in main: a refused request of the other kind must not leave its name for the next run.
  test("a WebP request refused while a prototype export runs leaves its name to no later run", async () => {
    vi.useFakeTimers();
    try {
      await setup(FRAME_SELECTION, MARKED);
      const prototype = pending<unknown>();
      doan.exportBoardPrototype = vi.fn(() => prototype.promise);
      boardMenu()!.choose("prototype");
      listeners.boardExportRunning!({ root: "/w/a", path: rowA.path, kind: "prototype" } as never); render();
      doan.exportWebp = vi.fn(async () => ({ kind: "refused", reason: "exporting" }));
      boardMenu()!.choose("webp");
      await vi.advanceTimersByTimeAsync(0); render();
      expect(lastToast()).toEqual(["Couldn’t export “Cart”. Another export is running. Try again when it ends."]);
      prototype.resolve({ kind: "cancelled" });
      await vi.advanceTimersByTimeAsync(0); render();
      canvas({ selection: SELECTION, layout: MARKED });
      doan.exportWebp = vi.fn(() => new Promise(() => {}));
      boardMenu()!.choose("webp");
      listeners.boardExportRunning!({ root: "/w/a", path: rowA.path, kind: "webp" } as never); render();
      harness.toast.show.mockClear();
      vi.advanceTimersByTime(1000);
      expect(lastToast()).toEqual(["Exporting “pay”"]);
    } finally { vi.useRealTimers(); }
  });

  test("an Export prototype… refused while a WebP export runs says another export is running, and the WebP run keeps its name", async () => {
    vi.useFakeTimers();
    try {
      await setup(FRAME_SELECTION, MARKED);
      doan.exportWebp = vi.fn(() => new Promise(() => {}));
      boardMenu()!.choose("webp");
      listeners.boardExportRunning!({ root: "/w/a", path: rowA.path, kind: "webp" } as never); render();
      doan.exportBoardPrototype = vi.fn(async () => ({ kind: "refused", reason: "exporting" }));
      boardMenu()!.choose("prototype");
      await vi.advanceTimersByTimeAsync(0); render();
      expect(lastToast()).toEqual(["Couldn’t export “Cart”. Another export is running. Try again when it ends."]);
      harness.toast.show.mockClear();
      vi.advanceTimersByTime(1000);
      expect(lastToast()).toEqual(["Exporting “Cart”"]);
      expect(reasons()).toMatchObject({ webp: "Exporting", prototype: null });
    } finally { vi.useRealTimers(); }
  });

  test("a run past a second shows the canvas Export's progress toast under the kept name", async () => {
    vi.useFakeTimers();
    try {
      await setup();
      doan.exportWebp = vi.fn(() => new Promise(() => {}));
      boardMenu()!.choose("webp");
      canvas({ selection: FRAME_SELECTION });
      listeners.boardExportRunning!({ root: "/w/a", path: rowA.path, kind: "webp" } as never); render();
      harness.toast.show.mockClear();
      vi.advanceTimersByTime(1000);
      expect(lastToast()).toEqual(["Exporting “pay”"]);
    } finally { vi.useRealTimers(); }
  });
});

describe("multi-target WebP export", () => {
  const FRAME_A = { tag: "section", frame: { id: "sign-in", title: "Sign in" }, frameIndex: 0, path: [{ label: "sign-in", selector: '[data-doan-frame="sign-in"]' }] };
  const FRAME_B = { tag: "section", frame: { id: "sign-up", title: "Sign up" }, frameIndex: 1, path: [{ label: "sign-up", selector: '[data-doan-frame="sign-up"]' }] };
  const DIVIDER = { tag: "hr", frame: { id: "sign-up", title: "Sign up" }, frameIndex: 1, element: { doanId: "divider", selector: "#divider", html: "<hr>" }, path: [] };
  const pending = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
  const reasons = () => Object.fromEntries(boardMenu()!.items.flat().map(item => [item.id, item.reason]));
  const lastToast = () => harness.toast.show.mock.lastCall as unknown[] | undefined;

  async function setupMulti(selections = [FRAME_A, FRAME_B, DIVIDER]) {
    await bubbleWithComposer();
    doan.revealExport = vi.fn(async () => {});
    canvas({ selection: selections.at(-1), selections });
    boardMenuHook().open({ x: 300, y: 200 }); render();
  }

  test("sends batch targets in chosen order, shows N-of-M progress after 1 s updating in place, and reveals on success", async () => {
    vi.useFakeTimers();
    try {
      await setupMulti();
      const reply = pending<unknown>();
      doan.exportWebp = vi.fn(() => reply.promise);
      expect(boardMenu()!.choose("webp")).toBeUndefined();
      expect(doan.exportWebp).toHaveBeenCalledExactlyOnceWith({
        root: "/w/a",
        path: rowA.path,
        targets: [
          { anchor: { frame: "sign-in", selector: '[data-doan-frame="sign-in"]' }, tag: "section" },
          { anchor: { frame: "sign-up", selector: '[data-doan-frame="sign-up"]' }, tag: "section" },
          { anchor: { doanId: "divider", selector: "#divider" }, tag: "hr" },
        ],
      });
      // Selection moves on before running starts: snapshots of names at the ask are kept.
      canvas({ selection: FRAME_A, selections: [FRAME_A] });
      listeners.boardExportRunning!({ root: "/w/a", path: rowA.path, kind: "webp", progress: { index: 1, total: 3 } } as never); render();
      expect(reasons().webp).toBe("Exporting");
      vi.advanceTimersByTime(500);
      listeners.boardExportRunning!({ root: "/w/a", path: rowA.path, kind: "webp", progress: { index: 2, total: 3 } } as never); render();
      expect(harness.toast.show).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(lastToast()).toEqual(["Exporting 2 of 3"]);
      listeners.boardExportRunning!({ root: "/w/a", path: rowA.path, kind: "webp", progress: { index: 3, total: 3 } } as never); render();
      expect(lastToast()).toEqual(["Exporting 3 of 3"]);

      reply.resolve({ kind: "done", items: [{ kind: "exported" }, { kind: "exported" }, { kind: "exported" }], reveal: "r-batch" });
      await vi.advanceTimersByTimeAsync(0); render();
      expect(reasons().webp).toBeNull();
      expect(lastToast()?.slice(0, 2)).toEqual(["Exported 3 as WebP.", "Show in Finder"]);
      (lastToast()![2] as () => void)();
      expect(doan.revealExport).toHaveBeenCalledExactlyOnceWith("r-batch");
    } finally { vi.useRealTimers(); }
  });

  test("toasts partial failures with Show in Finder, all-same failure without a button, cancelled with nothing, and broken IPC as failed", async () => {
    await setupMulti();
    doan.exportWebp = vi.fn(async () => ({
      kind: "done",
      items: [{ kind: "exported" }, { kind: "failed", reason: "tooLarge" }, { kind: "failed", reason: "empty" }],
      reveal: "r-part",
    }));
    boardMenu()!.choose("webp");
    await flushAll();
    expect(lastToast()?.slice(0, 2)).toEqual([
      "Exported 1 of 3. Couldn’t export “Sign up”. It’s wider or taller than 8,191 px, the most a WebP image can hold at 2×. Couldn’t export “divider”. It has no size when the canvas file first opens. Export the frame that holds it instead.",
      "Show in Finder",
    ]);

    doan.exportWebp = vi.fn(async () => ({
      kind: "done",
      items: [{ kind: "failed", reason: "renderFailed" }, { kind: "failed", reason: "renderFailed" }, { kind: "failed", reason: "renderFailed" }],
    }));
    boardMenu()!.choose("webp");
    await flushAll();
    expect(lastToast()).toEqual(["Couldn’t export 3 as WebP. Doan couldn’t draw the canvas. Try again."]);

    harness.toast.show.mockClear();
    doan.exportWebp = vi.fn(async () => ({ kind: "cancelled" }));
    boardMenu()!.choose("webp");
    await flushAll();
    expect(harness.toast.show).not.toHaveBeenCalled();

    doan.exportWebp = vi.fn(async () => { throw new Error("ipc"); });
    boardMenu()!.choose("webp");
    await flushAll();
    expect(lastToast()).toEqual(["Couldn’t export 3 as WebP. Try again."]);
  });

  test("a refused batch while another export runs preserves the running item state", async () => {
    await setupMulti();
    doan.exportWebp = vi.fn(() => new Promise(() => {}));
    boardMenu()!.choose("webp");
    listeners.boardExportRunning!({ root: "/w/a", path: rowA.path, kind: "webp", progress: { index: 1, total: 3 } } as never); render();
    doan.exportWebp = vi.fn(async () => ({ kind: "refused", reason: "exporting" }));
    boardMenu()!.choose("webp");
    await flushAll();
    expect(reasons().webp).toBe("Exporting");
    expect(lastToast()).toEqual(["Couldn’t export 3 as WebP. Another export is running. Try again when it ends."]);
  });
});

describe("multi-select Add to message and polite status", () => {
  const FRAME_A = { tag: "section", frame: { id: "sign-in", title: "Sign in" }, frameIndex: 0, path: [{ label: "sign-in", selector: '[data-doan-frame="sign-in"]' }] };
  const FRAME_B = { tag: "section", frame: { id: "sign-up", title: "Sign up" }, frameIndex: 1, path: [{ label: "sign-up", selector: '[data-doan-frame="sign-up"]' }] };
  const NOTE = { tag: "p", element: { selector: "p.note", html: "<p>note</p>", text: "note" }, path: [{ label: "p", selector: "p.note" }] };

  test("adds chippable targets in selection order via insertMany and toasts skipped notes", async () => {
    const { link } = await bubbleWithComposer();
    const insertMany = vi.fn(() => "inserted");
    (link as Record<string, unknown>).insertMany = insertMany;
    canvas({ selection: NOTE, selections: [FRAME_A, FRAME_B, NOTE] });
    expect(bubble()!.enabled).toBe(true);
    hook().onAdd(); render();
    expect(insertMany).toHaveBeenCalledExactlyOnceWith([
      { frame: { id: "sign-in", title: "Sign in" } },
      { frame: { id: "sign-up", title: "Sign up" } },
    ]);
    expect(harness.toast.show).toHaveBeenCalledWith("1 of 3 selected wasn’t added. Only frames and what’s in them can go in a message.");
  });

  test("disables Add to message when all selected items are notes outside frames", async () => {
    await bubbleWithComposer();
    canvas({ selection: NOTE, selections: [NOTE, { ...NOTE, element: { selector: "p.note2", html: "<p>2</p>" } }] });
    expect(bubble()!.enabled).toBe(false);
    expect(bubble()!.reason).toBe(ADD_TO_MESSAGE_OUTSIDE_FRAMES);
  });

  test("does not focus a composing composer during multi Add to message", async () => {
    const { link } = await bubbleWithComposer({ composing: true });
    const insertMany = vi.fn(() => "pending");
    (link as Record<string, unknown>).insertMany = insertMany;
    canvas({ selection: FRAME_B, selections: [FRAME_A, FRAME_B] });
    hook().onAdd(); render();
    expect(insertMany).toHaveBeenCalledOnce();
    expect(link.focus).not.toHaveBeenCalled();
  });

  test("announces 'N selected' in the polite status whenever the selection list changes, including same-count replacement", async () => {
    await bubbleWithComposer();
    const statusText = () => {
      const live = all(tree).find(el => el.props["aria-live"] === "polite" && el.props.role === "status");
      return typeof live?.props.children === "string" ? live.props.children : "";
    };
    const CHILD_A = { tag: "button", frame: { id: "sign-in", title: "Sign in" }, frameIndex: 0, element: { selector: "#cta", html: "<button>Go</button>", text: "Go" }, path: [{ label: "sign-in", selector: '[data-doan-frame="sign-in"]' }, { label: "button", selector: "#cta" }] };
    canvas({ selection: FRAME_B, selections: [FRAME_A, FRAME_B] });
    const first = statusText();
    expect(first.trim()).toBe("2 selected");
    // Shift-click replaces FRAME_A with its child (count stays 2): status must announce again (alternating nbsp).
    canvas({ selection: CHILD_A, selections: [FRAME_B, CHILD_A] });
    const second = statusText();
    expect(second.trim()).toBe("2 selected");
    expect(second).not.toBe(first);
  });
});
