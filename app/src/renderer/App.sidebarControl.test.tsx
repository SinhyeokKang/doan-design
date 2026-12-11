import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CanvasRow, FolderEntry } from "../main/view";
import type { PreferencesSnapshot } from "../main/preferences";

// doan_change_sidebar in the window: each field goes through the person's own sidebar path, and refusals follow the
// person's rules (page locks, Settings, not ready). Hooks run as plain state.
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
  toast: { toast: null, element: null, show: vi.fn(), showIn: vi.fn(), action: vi.fn(), setModal: vi.fn() },
}));
// The App clock reads document and native visibility, which these harnesses do not stub.
vi.mock("./visibleClock", () => ({ useVisibleClock: () => Date.now() }));
vi.mock("./Toast", () => ({ useToast: () => harness.toast }));
vi.mock("./agentSignIn", () => ({
  agentSignIn: () => ({ state: { auth: undefined }, subscribe: () => () => {}, onToast: () => () => {}, windowFocused: vi.fn() }),
}));
vi.mock("./CanvasController", async original => ({
  ...await original<typeof import("./CanvasController")>(),
  CanvasController: class {
    constructor(_viewport: unknown, _board: unknown, _overlay: unknown, setState: (state: unknown) => void) {
      harness.setState = setState;
      const self = this as unknown as Record<string, ReturnType<typeof vi.fn>>;
      for (const name of ["dispose", "setFrameLabels", "command", "updateEntries", "setWorkspaceActive", "setCanvasPage", "setCovered", "setTool", "restoreTool", "openCanvas", "cancelWorkspaceOpen", "remember", "onPicked", "onElementTree", "requestElementTree", "previewElement", "selectElement", "pick", "cancelPick", "onCapture", "startCapture", "cancelCapture", "locate", "dropPendingLocate", "settleFit"]) self[name] = vi.fn();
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
const { ProjectSettingsPage } = await import("./ProjectSettingsPage");

const rowA: CanvasRow = { path: ".doan/canvases/a.html", id: "a", url: "u-a" }, rowB: CanvasRow = { path: ".doan/canvases/flows/b.html", id: "b", url: "u-b" };
const listed = (path: string): FolderEntry => ({ path, kind: "list", servedRev: 0, canvases: [rowA, rowB] });
const PREFS: PreferencesSnapshot = { preferences: { v: 1, notifications: { enabled: true, approval: true, finished: true, failed: true }, newConversation: { provider: "codex" }, updates: { autoCheck: true }, canvas: { frameLabels: true } }, notice: null };
const HEADING = ".workspace .problem-overlay h2", COMPOSER = ".workspace .ov-main .composer-input", AREA = ".workspace .doan-canvas-panel .area";
let listeners: Record<string, (...args: never[]) => void>;
let readUiState: (state: unknown) => void;
let doan: Record<string, ReturnType<typeof vi.fn>>;
let tree: ReactNode;
let focused: string[];
const BODY = { name: "body" };

function reset() {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = [];
  listeners = {}; focused = [];
  harness.toast.show.mockClear();
  const on = (name: string) => vi.fn((listener: (...args: never[]) => void) => { listeners[name] = listener; return () => {}; });
  doan = {
    onFolders: on("folders"), onViewCommand: on("view"), onMenuCommand: on("menu"), onConversationEvent: on("conversation"), onConversationStage: on("stage"), onConversationTasks: on("tasks"), onConversationBoundary: on("boundary"), onConversationListChanged: on("conversationList"), listConversations: vi.fn(async () => []), readConversation: vi.fn(async () => ({ error: "not_found" })), onOpenAddProjects: on("openAddProjects"),
    onOpenSettingsPage: on("openSettingsPage"), onNotificationClick: on("notificationClick"),
    getPulling: vi.fn(async () => []), onPullChanged: vi.fn(() => () => {}), onWorkChanged: on("work"), onConversationWorkChanged: on("conversationWork"), getConversationWork: vi.fn(async () => []), onMcpConnectors: on("mcp"), onExportRunning: on("exportRunning"), onBoardExportRunning: on("boardExportRunning"), onPrototypeReveal: on("prototypeReveal"), onPrototypeLastUsed: on("prototypeLastUsed"), onFullScreen: on("fullScreen"), getWork: vi.fn(async () => []), onOpenLink: on("openLink"), onQuitting: vi.fn(() => () => {}), openLinksReady: vi.fn(async () => {}), onOpenRequest: on("openRequest"), onControlRequest: on("control"), onControlCancelled: vi.fn(() => () => {}), controlDecision: vi.fn(async () => true), onConversationHandoff: on("handoff"), onFoldersRemoved: on("foldersRemoved"), answerOpenRequest: vi.fn(async () => {}),
    homeDirectory: vi.fn(async () => "/Users/ada"), startOnboardingSession: vi.fn(async () => ({ ok: true, result: { sessionId: "s", completed: true } })), readBuddyIntro: vi.fn(async () => false),
    readUiState: vi.fn(() => new Promise(resolve => { readUiState = resolve; })), saveUiState: vi.fn(async () => true), setSidebarState: vi.fn(async () => {}), setMenuState: vi.fn(async () => {}),
    readPreferences: vi.fn(async () => PREFS), savePreferences: vi.fn(async () => null),
    readShellActivity: vi.fn(async () => []), setSelection: vi.fn(async () => {}), documentShown: vi.fn(async () => {}), openSettings: vi.fn(async () => true),
    reopenFolder: vi.fn(async () => {}), revealProject: vi.fn(async () => {}), removeProjects: vi.fn(async () => ({ kind: "removed" })), reorderProjects: vi.fn(async () => true), showCanvas: vi.fn(async () => true), retryReadState: vi.fn(async () => null), onReadStateProblem: vi.fn(() => () => {}), onFoldersSaveFailed: vi.fn(() => () => {}),
  };
  vi.stubGlobal("window", { doan, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("getComputedStyle", () => ({ visibility: "visible", paddingRight: "0" }));
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => { run(); return 0; });
  dom(null);
}
beforeEach(reset);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

// A fake element that records its focus; `inside` names the classes of the elements it sits in.
function element(name: string, inside: string[] = [], connected = true) {
  return Object.assign(new (globalThis.HTMLElement as unknown as new () => object)(), {
    name, isConnected: connected, focus: () => focused.push(name), matches: () => false, getClientRects: () => [{}], getAttribute: () => null, toggleAttribute: vi.fn(),
    closest: (selector: string) => inside.some(name => selector.includes(name)) ? {} : null,
  });
}
// The document as App reads it: the focused element and the nodes its selectors find (heading, composer, canvas area).
function dom(active: unknown, extra: Record<string, unknown> = {}) {
  const nodes: Record<string, unknown> = { [HEADING]: element("heading", ["problem-overlay", "workspace"]), [COMPOSER]: element("composer", ["ov-main", "workspace"]), [AREA]: element("area", ["doan-canvas-panel", "workspace"]), ...extra };
  vi.stubGlobal("document", { documentElement: { setAttribute: vi.fn(), removeAttribute: vi.fn(), style: { setProperty: vi.fn() } }, addEventListener: vi.fn(), removeEventListener: vi.fn(), activeElement: active ?? BODY, body: BODY, hasFocus: () => true, querySelector: (selector: string) => nodes[selector] ?? null, querySelectorAll: () => [] });
}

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
function folders(entries: FolderEntry[], focus?: { from: string; root: string }) { listeners.folders!(entries as never, focus as never); render(); }
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); render(); };

type Sidebar = { cards: { key: string }[]; projects: Record<string, { expanded: boolean; folders?: string[]; sort?: Record<string, string> }>; collapseAll: { collapsible: boolean; collapsed: number } };
const sidebar = () => find<Sidebar>(ShellSidebar)[0]!.props;
const control = async (id: string, action: Record<string, unknown>) => { listeners.control!({ id, nonce: "n", action: { kind: "sidebar", ...action } } as never); await flush(); };
const outcome = (id: string) => doan.controlDecision!.mock.calls.map(([value]) => value as { id: string; phase: string; status?: string; data?: unknown }).find(value => value.id === id && value.phase === "complete");
const lastSnapshot = () => doan.setSidebarState!.mock.lastCall?.[0] as { cards: { roots: string[]; expanded: boolean; folders: string[]; sort: { path: string; order: string; own: boolean }[] }[]; reorderable: boolean; collapsible: boolean };

async function listedApp(read = true) {
  render(); folders([listed("/w/a"), listed("/w/b"), listed("/w/c")]);
  if (read) { readUiState({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: {} }); await flush(); }
}

test("before ui-state is read every field is not ready, and nothing changes", async () => {
  await listedApp(false);
  await control("s", { root: "/w/a", sort: { path: ".doan/canvases", order: "name" } });
  expect(outcome("s")).toMatchObject({ status: "blocked", data: { reason: "not_ready" } });
  expect(doan.controlDecision).not.toHaveBeenCalledWith(expect.objectContaining({ id: "s", phase: "begin" }));
});

test("sort, expansion and folders change the sidebar as the person's paths do, and the snapshot follows", async () => {
  await listedApp();
  await control("s", { root: "/w/a", expanded: true, folders: { paths: [".doan/canvases/flows"], open: true }, sort: { path: ".doan/canvases", order: "name" } });
  expect(outcome("s")).toMatchObject({ status: "completed", data: { expanded: true, folders: { paths: [".doan/canvases/flows"], open: true }, order: "name", own: true } });
  expect(sidebar().projects["/w/a"]).toMatchObject({ expanded: true, folders: [".doan/canvases/flows"], sort: { ".doan/canvases": "name" } });
  expect(lastSnapshot().cards[0]).toMatchObject({ roots: ["/w/a"], expanded: true, folders: [".doan/canvases/flows"], sort: expect.arrayContaining([{ path: ".doan/canvases", order: "name", own: true }]) });
  await control("only", { root: "/w/a", sort: { path: ".doan/canvases", order: "name" } });
  expect(outcome("only")?.data).toEqual({ order: "name", own: true });
});

test("Collapse all folds as the button does, counts for the status line, and refuses when nothing is unfolded", async () => {
  await listedApp();
  await control("open", { root: "/w/b", expanded: true });
  const before = sidebar().collapseAll.collapsed;
  await control("c", { collapseAll: true });
  expect(outcome("c")).toMatchObject({ status: "completed", data: { collapsed: true } });
  expect(sidebar().projects["/w/b"]?.expanded).toBe(false);
  expect(sidebar().collapseAll.collapsed).toBe(before + 1);
  await control("again", { collapseAll: true });
  expect(outcome("again")).toMatchObject({ status: "blocked", data: { reason: "nothing_to_collapse" } });
});

test("slot is the card's final place: moving the first card to place 1 inserts after the second", async () => {
  await listedApp();
  await control("m", { root: "/w/a", slot: 1 });
  expect(doan.reorderProjects).toHaveBeenCalledExactlyOnceWith(["/w/b", "/w/a", "/w/c"]);
  expect(outcome("m")).toMatchObject({ status: "completed", data: { moved: true } });
  await control("same", { root: "/w/b", slot: 1 });
  expect(outcome("same")).toMatchObject({ status: "completed", data: { moved: false } });
  expect(doan.reorderProjects).toHaveBeenCalledTimes(1);
});

test("on Settings every field waits for the person to leave", async () => {
  await listedApp();
  listeners.openSettingsPage!({} as never); render();
  await control("e", { root: "/w/a", expanded: true });
  await control("c", { collapseAll: true });
  for (const id of ["e", "c"]) expect(outcome(id), id).toMatchObject({ status: "blocked", data: { reason: "ui_busy", waitingFor: "settings" } });
});

test("Project Settings shows the tree: unlocked it takes every field; its page lock still folds but refuses sort and slot", async () => {
  await listedApp();
  listeners.control!({ id: "page", nonce: "n", action: { kind: "project_settings", root: "/w/a" } } as never); await flush();
  await control("free", { root: "/w/a", sort: { path: ".doan/canvases", order: "name" } });
  expect(outcome("free")).toMatchObject({ status: "completed" });
  (find<{ onState(state: { locked: boolean }): void }>(ProjectSettingsPage)[0]!.props.onState)({ locked: true }); render();
  await control("fold", { root: "/w/b", expanded: true });
  expect(outcome("fold")).toMatchObject({ status: "completed" });
  await control("sort", { root: "/w/a", sort: { path: ".doan/canvases", order: "edited" } });
  await control("move", { root: "/w/a", slot: 2 });
  for (const id of ["sort", "move"]) expect(outcome(id), id).toMatchObject({ status: "blocked", data: { reason: "ui_busy", waitingFor: "project_settings" } });
  expect(sidebar().projects["/w/a"]?.sort).toEqual({ ".doan/canvases": "name" });
  expect(lastSnapshot().reorderable).toBe(false);
});
