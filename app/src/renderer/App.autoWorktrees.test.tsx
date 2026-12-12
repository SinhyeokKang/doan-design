import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CanvasRow, FolderEntry, GitInfo } from "../main/view";
import type { PreferencesSnapshot } from "../main/preferences";
import type { WorkItem } from "../main/workState";
import { initialCanvasState } from "./CanvasController";
import type { ShellProject } from "../restore/uiState";

// PRODUCT §5 item 1: an auto-registered worktree that is not a list is hidden, and the worktree on screen that
// vanishes hands the screen to the one selected before it (else the main checkout). Hooks run as plain state.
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
      for (const name of ["dispose", "command", "updateEntries", "setWorkspaceActive", "setCanvasPage", "setCovered", "setTool", "restoreTool", "openCanvas", "cancelWorkspaceOpen", "remember", "onPicked", "onElementTree", "requestElementTree", "previewElement", "selectElement", "onCapture", "pick", "cancelPick", "locate", "dropPendingLocate", "setFrameLabels"]) self[name] = vi.fn();
      self.openWorkspace = vi.fn((root: string, done: (root: string) => void) => done(root));
      self.showOverview = vi.fn((done: () => void) => done());
      self.destination = vi.fn((root: string) => ({ root }));
      self.currentView = vi.fn(() => ({ scale: 1, x: 0, y: 0 }));
      self.memory = vi.fn(() => ({}));
      harness.controller = self;
    }
  },
}));
vi.mock("./thumbnails", () => ({ useThumbnailHub: () => null, useThumbnails: () => ({ thumbnails: new Map(), onVisible: vi.fn() }) }));

const { App } = await import("./App");
const { ShellSidebar } = await import("./ShellSidebar");
const { Home } = await import("./Home");
const { ProblemOverlay } = await import("./ProblemOverlay");
const { ProjectOverview } = await import("./ProjectOverview");
const { ProjectSettingsPage } = await import("./ProjectSettingsPage");
const { AddProjectsPage } = await import("./AddProjectsPage");

const PREFS: PreferencesSnapshot = { preferences: { v: 1, notifications: { enabled: true, approval: true, finished: true, failed: true }, newConversation: { provider: "codex" }, updates: { autoCheck: true }, canvas: { frameLabels: true } }, notice: null };
let listeners: Record<string, (...args: never[]) => void>;
let readUiState: (state: unknown) => void;
let getWork: (items: WorkItem[]) => void;
let calls: string[];
let doan: Record<string, ReturnType<typeof vi.fn>>;
let tree: ReactNode;

function reset() {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = [];
  listeners = {}; calls = [];
  harness.toast.show.mockClear();
  const on = (name: string) => vi.fn((listener: (...args: never[]) => void) => { calls.push(`on:${name}`); listeners[name] = listener; return () => {}; });
  doan = {
    onFolders: on("folders"), onViewCommand: on("view"), onMenuCommand: on("menu"), onConversationEvent: on("conversation"), onConversationStage: on("stage"), onConversationTasks: on("tasks"), onConversationBoundary: on("boundary"), onConversationListChanged: on("conversationList"), listConversations: vi.fn(async () => []), onOpenAddProjects: on("openAddProjects"),
    onOpenSettingsPage: on("openSettingsPage"), onNotificationClick: on("notificationClick"),
    homeDirectory: vi.fn(async () => "/Users/ada"), startOnboardingSession: vi.fn(async () => ({ ok: true, result: { sessionId: "s", completed: true } })), readBuddyIntro: vi.fn(async () => false),
    readUiState: vi.fn(() => new Promise(resolve => { readUiState = resolve; })), saveUiState: vi.fn(async () => true), setSidebarState: vi.fn(async () => {}), setMenuState: vi.fn(async () => {}),
    readPreferences: vi.fn(async () => PREFS), savePreferences: vi.fn(async () => null),
    readShellActivity: vi.fn(async () => []), setSelection: vi.fn(async () => {}), documentShown: vi.fn(async () => {}), openSettings: vi.fn(async () => true),
    showCanvas: vi.fn(async () => true), retryReadState: vi.fn(async () => null), onReadStateProblem: vi.fn(() => () => {}), onFoldersSaveFailed: vi.fn(() => () => {}),
    getPulling: vi.fn(async () => []), onPullChanged: vi.fn(() => () => {}), onWorkChanged: on("work"), onConversationWorkChanged: on("conversationWork"), getConversationWork: vi.fn(async () => []), onMcpConnectors: on("mcp"), onExportRunning: on("exportRunning"), onBoardExportRunning: on("boardExportRunning"), onPrototypeReveal: on("prototypeReveal"), onPrototypeLastUsed: on("prototypeLastUsed"), onFullScreen: on("fullScreen"), getWork: vi.fn(() => { calls.push("getWork"); return new Promise(resolve => { getWork = resolve; }); }),
    onOpenLink: on("openLink"), onQuitting: vi.fn(() => () => {}), openLinksReady: vi.fn(async () => { calls.push("openLinksReady"); }), onOpenRequest: on("openRequest"), onControlRequest: vi.fn(() => () => {}), onControlCancelled: vi.fn(() => () => {}), controlDecision: vi.fn(async () => {}), onConversationHandoff: on("handoff"), onFoldersRemoved: on("foldersRemoved"), answerOpenRequest: vi.fn(async () => {}),
  };
  vi.stubGlobal("window", { doan, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("document", { hasFocus: () => true, documentElement: { setAttribute: vi.fn(), removeAttribute: vi.fn(), style: { setProperty: vi.fn() } }, addEventListener: vi.fn(), removeEventListener: vi.fn(), activeElement: null, body: {}, querySelector: () => null, querySelectorAll: () => [] });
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
type Sidebar = { cards: { key: string; rows: { path: string }[] }[]; projects: Record<string, ShellProject>; loaded: string | null; worktree(root: string): void; projectSettings(root: string): void };
const sidebar = () => (all(tree).find(element => element.type === ShellSidebar)!.props as unknown as Sidebar);
const topBar = () => all(tree).find(element => "forward" in element.props && "previous" in element.props)!.props as { back: boolean; forward: boolean };
const home = () => all(tree).find(element => element.type === Home)?.props as { entries: FolderEntry[] } | undefined;
const projectPage = () => all(tree).find(element => element.type === ProjectSettingsPage)?.props as { root: string; entries: FolderEntry[] } | undefined;
const problem = () => all(tree).find(element => element.type === ProblemOverlay)?.props as { view: { entryKind?: string } } | undefined;
const overviewRoot = () => (all(tree).find(element => element.type === ProjectOverview)?.props as { root: string } | undefined)?.root;
const controller = () => harness.controller!;

const A = ".doan/canvases/a.html", B = ".doan/canvases/b.html", C = ".doan/canvases/c.html";
const MAIN = "/w/a", OTHER = "/w/b", W = "/w/wt", KEY = "/w/.git";
const git = (branch: string): GitInfo => ({ common: KEY, main: MAIN, branch, worktrees: [MAIN, OTHER, W] });
const row = (path: string, root: string): CanvasRow => ({ path, url: `u-${root}-${path}`, mtimeMs: 1 });
const list = (root: string, paths: string[], extra: Partial<FolderEntry> = {}): FolderEntry => ({ path: root, kind: "list", servedRev: 0, git: git(root.split("/").at(-1)!), canvases: paths.map(path => row(path, root)), ...extra } as FolderEntry);
const main = () => list(MAIN, [A, B]), other = () => list(OTHER, [A]), wt = () => list(W, [A, C], { autoRegistered: true });
const hiddenW = (kind: "uninitialized" | "loading" = "uninitialized"): FolderEntry => ({ path: W, kind, lastCommon: KEY, autoRegistered: true });
const folders = (entries: FolderEntry[]) => { listeners.folders!(entries as never); render(); };
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
// The controller opens a canvas at once, as the real one does for a listed row.
const opensAtOnce = () => controller().openCanvas!.mockImplementation((_root: unknown, _row: unknown, _to: unknown, target?: { opened?: () => void }) => target?.opened?.());
const show = (root: string, path: string) => { harness.setState!({ ...initialCanvasState(), open: { folder: root, canvas: path, row: row(path, root) }, shown: path }); render(); };
const showOverview = () => { harness.setState!(initialCanvasState()); render(); };
const enter = (root: string) => { sidebar().worktree(root); render(); };

async function start(entries: FolderEntry[] = [main(), other(), wt()], restored: unknown = null) {
  render();
  folders(entries);
  readUiState(restored); await flush(); render();
  getWork([]); await flush(); render();
  opensAtOnce();
}

test("registering a worktree for a terminal agent leaves the screen, the selected worktree and Back/Forward as they were", async () => {
  await start([main(), other()]);
  enter(MAIN); enter(OTHER); show(OTHER, A);
  const before = { back: topBar().back, forward: topBar().forward, loaded: sidebar().loaded, selected: sidebar().projects[KEY]?.selectedRoot };
  const calls = { canvas: controller().openCanvas!.mock.calls.length, workspace: controller().openWorkspace!.mock.calls.length, overview: controller().showOverview!.mock.calls.length };
  folders([main(), other(), wt()]);
  expect(sidebar().cards.find(card => card.key === KEY)!.rows.map(row => row.path)).toEqual([MAIN, OTHER, W]);
  expect({ back: topBar().back, forward: topBar().forward, loaded: sidebar().loaded, selected: sidebar().projects[KEY]?.selectedRoot }).toEqual(before);
  expect({ canvas: controller().openCanvas!.mock.calls.length, workspace: controller().openWorkspace!.mock.calls.length, overview: controller().showOverview!.mock.calls.length }).toEqual(calls);
  expect(home()).toBeUndefined();
  expect(before).toEqual({ back: true, forward: false, loaded: OTHER, selected: OTHER });
});

test("the worktree on screen leaving the list opens the same canvas in the worktree selected before it, and forgets the vanished one", async () => {
  await start();
  enter(OTHER); enter(W); show(W, A);
  controller().remember!.mockClear();
  folders([main(), other()]);
  expect(controller().openCanvas!).toHaveBeenLastCalledWith(OTHER, expect.objectContaining({ path: A }), undefined, expect.anything());
  expect(sidebar().loaded).toBe(OTHER);
  expect(home()).toBeUndefined();
  expect(sidebar().projects[KEY]?.selectedRoot).toBe(OTHER);
  expect(controller().remember!).toHaveBeenCalledWith(W, null);
  expect(harness.toast.show).not.toHaveBeenCalled();
});

test("a canvas the destination does not list opens the destination's Overview", async () => {
  await start();
  enter(MAIN); enter(W); show(W, C);
  folders([main(), other()]);
  expect(controller().openWorkspace!).toHaveBeenLastCalledWith(MAIN, expect.any(Function), false, undefined, true, undefined);
  expect(sidebar().loaded).toBe(MAIN);
  expect(home()).toBeUndefined();
  expect(harness.toast.show).not.toHaveBeenCalled();
});

test("hiding the worktree on screen (it can no longer be read) moves its Overview to the Overview of the worktree selected before", async () => {
  await start();
  enter(OTHER); enter(W); showOverview();
  folders([main(), other(), hiddenW()]);
  expect(controller().openWorkspace!).toHaveBeenLastCalledWith(OTHER, expect.any(Function), false, undefined, true, undefined);
  expect(sidebar().loaded).toBe(OTHER);
  expect(home()).toBeUndefined();
  expect(controller().remember!).toHaveBeenCalledWith(W, null);
});

test("without a remembered selection (the worktree was restored at launch), the main checkout takes the screen", async () => {
  await start([main(), other(), wt()], { screen: "workspace", root: W, canvas: A, expanded: {}, lastByRoot: {} });
  expect(sidebar().loaded).toBe(W);
  show(W, A);
  folders([other(), main()]);
  expect(controller().openCanvas!).toHaveBeenLastCalledWith(MAIN, expect.objectContaining({ path: A }), undefined, expect.anything());
  expect(sidebar().loaded).toBe(MAIN);
});

test("the worktree selected before goes on the screen even in a problem state", async () => {
  await start();
  enter(OTHER); enter(W); show(W, A);
  folders([main(), { path: OTHER, kind: "uninitialized", lastCommon: KEY }, wt()]);
  const workspaces = controller().openWorkspace!.mock.calls.length;
  folders([main(), { path: OTHER, kind: "uninitialized", lastCommon: KEY }]);
  expect(sidebar().loaded).toBe(OTHER);
  expect(home()).toBeUndefined();
  expect(overviewRoot()).toBe(OTHER);
  expect(problem()?.view.entryKind).toBe("uninitialized");
  expect(controller().openWorkspace!.mock.calls.length).toBe(workspaces);
});

test("the Project Settings page of the vanished worktree shows the destination's Project Settings", async () => {
  await start();
  enter(OTHER); enter(W);
  sidebar().projectSettings(W); render();
  expect(projectPage()?.root).toBe(W);
  folders([main(), other()]);
  expect(projectPage()?.root).toBe(OTHER);
  expect(home()).toBeUndefined();
});

test("Remove from Doan of the whole group still goes Home from the auto-registered worktree", async () => {
  await start();
  enter(OTHER); enter(W); show(W, A);
  folders([]);
  expect(home()).toBeDefined();
  expect(sidebar().loaded).toBeNull();
});

test("an auto-registered worktree that is not a list is absent from the group's lists, the problem rows and Home's cards", async () => {
  await start([main(), other(), hiddenW("loading")]);
  const shown = (entries: readonly FolderEntry[] | undefined) => entries?.map(entry => entry.path);
  expect(sidebar().cards.map(card => card.rows.map(row => row.path))).toEqual([[MAIN, OTHER]]);
  expect(shown(home()?.entries)).toEqual([MAIN, OTHER]);
  for (const kind of ["uninitialized", "error", "cliError", "notFound"] as const) {
    folders([main(), other(), { path: W, kind, lastCommon: KEY, autoRegistered: true, ...(kind === "error" ? { message: "bad" } : kind === "cliError" ? { reason: "x" } : {}) } as FolderEntry]);
    expect(sidebar().cards.map(card => card.rows.map(row => row.path))).toEqual([[MAIN, OTHER]]);
    expect(shown(home()?.entries)).toEqual([MAIN, OTHER]);
  }
  // A hand-added worktree keeps its problem row.
  folders([main(), other(), { path: W, kind: "uninitialized", lastCommon: KEY }]);
  expect(sidebar().cards.map(card => card.rows.map(row => row.path))).toEqual([[MAIN, OTHER, W]]);
  // The Project Settings page's worktree list is the group as shown.
  folders([main(), other(), hiddenW()]);
  sidebar().projectSettings(MAIN); render();
  expect(shown(projectPage()?.entries)).toEqual([MAIN, OTHER]);
  // Read again as a list, it shows at the end of the group.
  folders([main(), other(), wt()]);
  expect(sidebar().cards.map(card => card.rows.map(row => row.path))).toEqual([[MAIN, OTHER, W]]);
});

// `doan remove` takes the hidden worktree with the rest (cliRemove.ts); every menu's Remove from Doan does the same.
const confirmRemove = async () => {
  const button = all(tree).find(element => element.type === "button" && element.props["data-ui-variant"] === "prominent" && element.props.children === "Remove from Doan");
  (button!.props.onClick as () => void)(); await flush(); render();
};
test.each([
  ["the sidebar's project menu", () => { (sidebar() as unknown as { remove(roots: string[]): void }).remove([MAIN, OTHER]); }],
  ["the Project Settings page", () => { sidebar().projectSettings(MAIN); render(); (all(tree).find(element => element.type === ProjectSettingsPage)!.props as { onRemove(): void }).onRemove(); }],
  ["the problem overlay", () => {
    enter(MAIN);
    folders([{ path: MAIN, kind: "notFound", lastCommon: KEY }, other(), hiddenW()]);
    (all(tree).find(element => element.type === ProblemOverlay)!.props as { onAction(name: string): void }).onAction("remove");
  }],
])("Remove from Doan from %s takes the group's hidden auto-registered worktree too", async (_name, press) => {
  await start([main(), other(), hiddenW()]);
  doan.removeProjects = vi.fn(async () => ({ kind: "removed" }));
  press(); render();
  await confirmRemove();
  expect(doan.removeProjects).toHaveBeenCalledWith([MAIN, OTHER, W], true);
});

test("a hidden worktree added after the project dialog opens requires confirming the enlarged group", async () => {
  await start([main(), other()]);
  doan.removeProjects = vi.fn(async () => ({ kind: "removed" }));
  (sidebar() as unknown as { remove(roots: string[]): void }).remove([MAIN, OTHER]); render();
  folders([main(), other(), hiddenW()]);
  await confirmRemove();
  expect(doan.removeProjects).not.toHaveBeenCalled();
  expect(all(tree).find(el => el.props.id === "project-remove-body")?.props.children).toContain("3 worktrees");
  await confirmRemove();
  expect(doan.removeProjects).toHaveBeenCalledExactlyOnceWith([MAIN, OTHER, W], true);
});

test("a status-line removal still names and removes only its worktree when another joins the group", async () => {
  await start([main(), other()]);
  doan.removeProjects = vi.fn(async () => ({ kind: "removed" }));
  (sidebar() as unknown as { action(name: string, root: string): void }).action("remove", OTHER); render();
  folders([main(), other(), hiddenW()]);
  await confirmRemove();
  expect(doan.removeProjects).toHaveBeenCalledExactlyOnceWith([OTHER]);
});

test("a launch restore on an auto-registered worktree waits while it is read, though the row is hidden meanwhile", async () => {
  await start([main(), other(), hiddenW("loading")], { screen: "workspace", root: W, expanded: {}, lastByRoot: {} });
  expect(home()).toBeDefined();
  expect(sidebar().cards.map(card => card.rows.map(row => row.path))).toEqual([[MAIN, OTHER]]);
  folders([main(), other(), wt()]);
  expect(controller().openWorkspace!).toHaveBeenLastCalledWith(W, expect.any(Function));
  expect(sidebar().loaded).toBe(W);
});

// At a restart the auto-registered worktree is `loading`, hidden but not gone; its remembered canvas and the
// group's saved selection stay until it is read.
const loading = (root: string): FolderEntry => ({ path: root, kind: "loading", lastCommon: KEY });
const VIEW = { scale: 0.5, x: 12, y: -40 };
const homeRestore = { screen: "home", expanded: {}, lastByRoot: { [W]: { canvas: A, view: VIEW } }, shellProjects: { [KEY]: { roots: [MAIN, OTHER, W], expanded: true, selectedRoot: W, selectedAt: 5 } } };

test("a Home restore keeps the remembered canvas of an auto-registered worktree read after another root", async () => {
  await start([loading(MAIN), loading(OTHER), hiddenW("loading")], homeRestore);
  expect(controller().remember!).toHaveBeenCalledWith(W, { canvas: A, view: VIEW });
  folders([main(), loading(OTHER), hiddenW("loading")]);
  folders([main(), other(), wt()]);
  // The controller prunes its per-root memory against main's list, which still holds the hidden worktree.
  for (const [, listed] of controller().updateEntries!.mock.calls) expect((listed as FolderEntry[] | undefined)?.map(entry => entry.path)).toContain(W);
  expect(controller().remember!).not.toHaveBeenCalledWith(W, null);
  enter(W);
  expect(controller().openWorkspace!).toHaveBeenLastCalledWith(W, expect.any(Function), false);
  expect(sidebar().loaded).toBe(W);
});

test("a Home restore keeps the group's selected auto-registered worktree while it is read last", async () => {
  await start([main(), other(), hiddenW("loading")], homeRestore);
  expect(sidebar().projects[KEY]?.selectedRoot).toBe(W);
  folders([main(), other(), wt()]);
  expect(sidebar().projects[KEY]?.selectedRoot).toBe(W);
  expect(home()).toBeDefined();
});

// A page opened from the vanished worktree's workspace leaves for the worktree that took its place, as Locate
// moves the origin; Remove from Doan of the whole group still leaves for Home.
const leave = () => { (all(tree).find(element => "forward" in element.props && "previous" in element.props)!.props as { previous(): void }).previous(); render(); };
const pages = [
  ["Project Settings", () => { sidebar().projectSettings(W); render(); }],
  ["Add Projects", () => { listeners.openAddProjects!(); render(); }],
  ["Settings", () => { listeners.openSettingsPage!({} as never); render(); }],
] as const;
for (const [name, open] of pages) {
  test(`leaving the ${name} page opened from the vanished worktree's workspace enters the worktree selected before it`, async () => {
    await start();
    enter(OTHER); enter(W); show(W, A);
    open();
    expect(home()).toBeUndefined();
    folders([main(), other()]);
    leave();
    expect(home()).toBeUndefined();
    expect(sidebar().loaded).toBe(OTHER);
    expect(controller().openWorkspace!).toHaveBeenLastCalledWith(OTHER, expect.any(Function), false);
    expect(harness.toast.show).not.toHaveBeenCalled();
  });
  test(`leaving the ${name} page after Remove from Doan of the whole group goes Home`, async () => {
    await start();
    enter(OTHER); enter(W); show(W, A);
    open();
    folders([]);
    leave();
    expect(home()).toBeDefined();
    expect(sidebar().loaded).toBeNull();
  });
}

const savedState = () => doan.saveUiState!.mock.lastCall?.[0] as { expanded: Record<string, string[]>; conversationByRoot?: Record<string, string>; shellProjects?: Record<string, ShellProject> } | undefined;

// A navigation before the startup read cancels the restore; the read's sidebar memory is still merged, not dropped
// by the first save (POSTMORTEM 2026-11-01 'A ui-state save sent before the startup read').
test("a restore cancelled before the startup read still keeps the read's projects, expanded folders and last canvases", async () => {
  render();
  folders([main(), other(), wt()]);
  enter(MAIN);
  expect(doan.saveUiState).not.toHaveBeenCalled();
  readUiState({
    screen: "workspace", root: OTHER, expanded: { [OTHER]: [".doan/canvases"], [MAIN]: [".doan/ds"] }, lastByRoot: { [OTHER]: { canvas: A, view: VIEW } },
    shellProjects: { [KEY]: { roots: [MAIN, OTHER, W], expanded: true, selectedRoot: OTHER, selectedAt: 5, groups: { ds: false } }, "/gone": { roots: ["/x/gone"], expanded: true } },
  });
  await flush(); render();
  getWork([]); await flush(); render();
  expect(controller().remember!).toHaveBeenCalledWith(OTHER, { canvas: A, view: VIEW });
  const saved = savedState()!;
  expect(saved.expanded).toEqual({ [OTHER]: [".doan/canvases"], [MAIN]: [".doan/ds"] });
  // The person's own move keeps its selection; the read's fold state and closed groups join it.
  expect(saved.shellProjects?.[KEY]).toMatchObject({ roots: [MAIN, OTHER, W], expanded: true, selectedRoot: MAIN, groups: { ds: false } });
  expect(sidebar().loaded).toBe(MAIN);
});

test("a root removed before the startup read gets none of the read's sidebar memory back", async () => {
  render();
  folders([main(), other(), wt()]);
  enter(MAIN);
  folders([main(), wt()]);
  readUiState({ screen: "home", expanded: { [OTHER]: [".doan/canvases"] }, lastByRoot: { [OTHER]: { canvas: A, view: VIEW } }, shellProjects: { [KEY]: { roots: [MAIN, OTHER, W], expanded: true, selectedRoot: OTHER, selectedAt: 5 } } });
  await flush(); render();
  getWork([]); await flush(); render();
  expect(controller().remember!).not.toHaveBeenCalledWith(OTHER, { canvas: A, view: VIEW });
  expect(savedState()?.expanded[OTHER]).toBeUndefined();
  expect(savedState()?.shellProjects?.[KEY]?.roots).not.toContain(OTHER);
});

// Main replaces ui-state.json on each save, so a hidden root's memory must outlive the hide (ARCHITECTURE §7
// 'Auto-registered roots in the shell': per-root memory reads the unfiltered list).
test("hiding an auto-registered worktree keeps its per-root memory; leaving the list forgets it", async () => {
  await start([main(), other(), wt()], { screen: "home", expanded: { [W]: [".doan/canvases"] }, lastByRoot: {}, conversationByRoot: { [W]: "c-w" } });
  expect(savedState()?.expanded[W]).toEqual([".doan/canvases"]);
  folders([main(), other(), hiddenW()]);
  expect(savedState()?.expanded[W]).toEqual([".doan/canvases"]);
  expect(savedState()?.conversationByRoot?.[W]).toBe("c-w");
  folders([main(), other()]);
  expect(savedState()?.expanded[W]).toBeUndefined();
  expect(savedState()?.conversationByRoot?.[W]).toBeUndefined();
});

// PRODUCT §5 item 1: the loaded project's hand fold lasts while it stays loaded, whatever moves inside it.
const disclose = (key: string) => { (sidebar() as unknown as { disclose(key: string): void }).disclose(key); render(); };
test("a project folded by its chevron stays folded through a move inside it and the removal of another of its roots", async () => {
  await start();
  enter(MAIN); show(MAIN, A);
  disclose(KEY);
  expect(sidebar().projects[KEY]?.collapsed).toBe(true);
  enter(OTHER);
  expect(sidebar().loaded).toBe(OTHER);
  expect(sidebar().projects[KEY]?.collapsed).toBe(true);
  folders([main(), other()]);
  expect(sidebar().projects[KEY]?.collapsed).toBe(true);
  folders([other()]);
  expect(sidebar().projects[KEY]?.collapsed).toBe(true);
});

// PRODUCT §5 item 0 'New folder': the default location is the last registered project's parent, and an
// auto-registered worktree never adds a project.
test("the Add Projects page learns which listed roots are auto-registered", async () => {
  await start();
  listeners.openAddProjects!(); render();
  const props = all(tree).find(element => element.type === AddProjectsPage)!.props as { projects: string[]; autoRegistered: string[] };
  expect(props.projects).toEqual([MAIN, OTHER, W]);
  expect(props.autoRegistered).toEqual([W]);
});

// POSTMORTEM 2026-11-01: what the person changed before the startup read wins over what the read holds.
const readLater = async (state: unknown) => { readUiState(state); await flush(); render(); getWork([]); await flush(); render(); };
test("a project the person folded before the startup read stays folded when the read had it unfolded", async () => {
  render();
  folders([main(), other(), wt()]);
  enter(MAIN);
  disclose(KEY);
  await readLater({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { [KEY]: { roots: [MAIN, OTHER, W], expanded: true } } });
  expect(sidebar().projects[KEY]).toMatchObject({ expanded: false, collapsed: true });
});

test("a group the person closed before the startup read stays closed beside the read's closed groups", async () => {
  render();
  folders([main(), other(), wt()]);
  enter(MAIN);
  (sidebar() as unknown as { toggleGroup(key: string, id: string): void }).toggleGroup(KEY, "canvases"); render();
  await readLater({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { [KEY]: { roots: [MAIN, OTHER, W], expanded: false, groups: { ds: false } } } });
  expect(sidebar().projects[KEY]?.groups).toEqual({ ds: false, canvases: false });
});

// PRODUCT §5 item 1: opening a canvas opens its group, also when the read closed that group.
test("a canvas opened before the startup read keeps its group open though the read had it closed", async () => {
  const DS = ".doan/ds/color.html";
  render();
  folders([list(MAIN, [A, DS]), other(), wt()]);
  enter(MAIN); show(MAIN, DS);
  await readLater({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { [KEY]: { roots: [MAIN, OTHER, W], expanded: false, groups: { ds: false, canvases: false } } } });
  expect(sidebar().projects[KEY]?.groups).toEqual({ canvases: false });
});
