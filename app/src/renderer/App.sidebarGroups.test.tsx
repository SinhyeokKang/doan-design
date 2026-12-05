import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { CanvasRow, FolderEntry } from "../main/view";
import type { PreferencesSnapshot } from "../main/preferences";
import { initialCanvasState } from "./CanvasController";

// App keeps a project's closed groups in ui-state and opens the group of each newly shown canvas, with hooks as
// plain state so App's own wiring runs.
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
      for (const name of ["dispose", "command", "updateEntries", "setWorkspaceActive", "setCanvasPage", "setCovered", "setTool", "restoreTool", "openCanvas", "cancelWorkspaceOpen", "remember", "onPicked", "onElementTree", "requestElementTree", "previewElement", "selectElement", "onCapture", "pick", "cancelPick", "locate", "dropPendingLocate"]) self[name] = vi.fn();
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

const ds: CanvasRow = { path: ".doan/ds/color.html", id: "color", url: "u-color" };
const screen: CanvasRow = { path: ".doan/canvases/checkout.html", id: "checkout", url: "u-checkout" };
const PREFS: PreferencesSnapshot = { preferences: { v: 1, notifications: { enabled: true, approval: true, finished: true, failed: true }, newConversation: { provider: "codex" }, updates: { autoCheck: true } }, notice: null };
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
    onFolders: on("folders"), onViewCommand: on("view"), onMenuCommand: on("menu"), onConversationEvent: on("conversation"), onConversationStage: on("stage"), onConversationTasks: on("tasks"), onConversationBoundary: on("boundary"), onConversationListChanged: on("conversationList"), listConversations: vi.fn(async () => []), conversationResumeTarget: vi.fn(async () => ({ available: false, reason: "no_record" })), onOpenAddProjects: on("openAddProjects"),
    onOpenSettingsPage: on("openSettingsPage"), onNotificationClick: on("notificationClick"),
    onWorkChanged: on("work"), onConversationWorkChanged: on("conversationWork"), getConversationWork: vi.fn(async () => []), onMcpConnectors: on("mcp"), onExportRunning: on("exportRunning"), onBoardExportRunning: on("boardExportRunning"), onPrototypeReveal: on("prototypeReveal"), onPrototypeLastUsed: on("prototypeLastUsed"), onFullScreen: on("fullScreen"), getWork: vi.fn(async () => []), onOpenLink: on("openLink"), onQuitting: vi.fn(() => () => {}), openLinksReady: vi.fn(async () => {}), onOpenRequest: on("openRequest"), onControlRequest: vi.fn(() => () => {}), onControlCancelled: vi.fn(() => () => {}), controlDecision: vi.fn(async () => {}), onSortRequest: on("sortRequest"), answerSortRequest: vi.fn(async () => {}), onConversationHandoff: on("handoff"), onFoldersRemoved: on("foldersRemoved"), answerOpenRequest: vi.fn(async () => {}),
    homeDirectory: vi.fn(async () => "/Users/ada"), startOnboardingSession: vi.fn(async () => ({ ok: true, result: { sessionId: "s", completed: true } })), readBuddyIntro: vi.fn(async () => false),
    readUiState: vi.fn(() => new Promise(resolve => { readUiState = resolve; })), saveUiState: vi.fn(async () => true), setMenuState: vi.fn(async () => {}),
    readPreferences: vi.fn(async () => PREFS), savePreferences: vi.fn(async () => null),
    readShellActivity: vi.fn(async () => []), setSelection: vi.fn(async () => {}), showCanvas: vi.fn(async () => true), retryReadState: vi.fn(async () => null), onReadStateProblem: vi.fn(() => () => {}), onFoldersSaveFailed: vi.fn(() => () => {}), openSettings: vi.fn(async () => true),
  };
  vi.stubGlobal("window", { doan, addEventListener: (name: string, listener: (event: never) => void) => { windowListeners[name] = listener; }, removeEventListener: vi.fn() });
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
function folders(entries: FolderEntry[]) { listeners.folders!(entries as never); render(); }
type Sidebar = { projects: Record<string, { groups?: Record<string, false>; folders?: string[] }>; toggleGroup(key: string, group: "ds" | "canvases"): void; setFolders(key: string, paths: string[], open: boolean): void; cards: { key: string }[] };
const sidebar = () => (all(tree).find(element => element.type === ShellSidebar)!.props as unknown as Sidebar);
const saved = () => doan.saveUiState!.mock.lastCall?.[0] as { shellProjects?: Record<string, { groups?: Record<string, false>; folders?: string[] }> } | undefined;
const show = (row: CanvasRow | null) => { harness.setState!({ ...initialCanvasState(), open: row && { folder: "/w/a", canvas: row.path, row }, shown: row?.path ?? null }); render(); };

async function start(restored: unknown = null) {
  render();
  folders([{ path: "/w/a", kind: "list", servedRev: 0, canvases: [ds, screen] }]);
  readUiState(restored); await Promise.resolve(); await Promise.resolve(); render();
}

test("toggling a group stores only its closed flag for the project", async () => {
  await start();
  const key = sidebar().cards[0]!.key;
  sidebar().toggleGroup(key, "ds"); render();
  expect(sidebar().projects[key]?.groups).toEqual({ ds: false });
  expect(saved()?.shellProjects?.[key]?.groups).toEqual({ ds: false });
  sidebar().toggleGroup(key, "ds"); render();
  expect(sidebar().projects[key]).not.toHaveProperty("groups");
});

test("a newly shown canvas opens its group once; the person may close it again while it stays shown", async () => {
  await start();
  const key = sidebar().cards[0]!.key;
  sidebar().toggleGroup(key, "ds"); render();
  sidebar().toggleGroup(key, "canvases"); render();
  show(ds);
  expect(sidebar().projects[key]?.groups).toEqual({ canvases: false });
  expect(saved()?.shellProjects?.[key]?.groups).toEqual({ canvases: false });
  sidebar().toggleGroup(key, "ds"); render();
  show(ds);
  expect(sidebar().projects[key]?.groups).toEqual({ ds: false, canvases: false });
  // The same id moved to the other directory is a new shown path: its new group opens.
  show({ ...ds, path: ".doan/canvases/color.html" });
  expect(sidebar().projects[key]?.groups).toEqual({ ds: false });
});

test("a restart restores closed groups and opens the restored canvas's group", async () => {
  await start({ screen: "workspace", root: "/w/a", canvas: ds.path, expanded: {}, lastByRoot: {}, shellProjects: { "/w/a": { roots: ["/w/a"], expanded: true, groups: { ds: false, canvases: false } } } });
  expect(sidebar().projects["/w/a"]?.groups).toEqual({ ds: false, canvases: false });
  show(ds);
  expect(sidebar().projects["/w/a"]?.groups).toEqual({ canvases: false });
  // A folder update keeps what the person closed.
  folders([{ path: "/w/a", kind: "list", servedRev: 1, canvases: [ds, screen] }]);
  expect(sidebar().projects["/w/a"]?.groups).toEqual({ canvases: false });
});

// Folders (canvas-folders): open folders are stored per project like closed groups, and a newly shown canvas opens every
// folder above it.
const button: CanvasRow = { path: ".doan/ds/inputs/deep/button.html", id: "button", url: "u-button" };
async function startWithFolders(restored: unknown = null, canvases: CanvasRow[] = [ds, screen, button]) {
  render();
  folders([{ path: "/w/a", kind: "list", servedRev: 0, canvases }]);
  readUiState(restored); await Promise.resolve(); await Promise.resolve(); render();
}

test("opening and closing folders stores only the open ones for the project, with no field when none is open", async () => {
  await startWithFolders();
  const key = sidebar().cards[0]!.key;
  sidebar().setFolders(key, [".doan/ds/inputs", ".doan/ds/inputs/deep"], true); render();
  expect(sidebar().projects[key]?.folders).toEqual([".doan/ds/inputs", ".doan/ds/inputs/deep"]);
  expect(saved()?.shellProjects?.[key]?.folders).toEqual([".doan/ds/inputs", ".doan/ds/inputs/deep"]);
  sidebar().setFolders(key, [".doan/ds/inputs/deep"], false); render();
  expect(sidebar().projects[key]?.folders).toEqual([".doan/ds/inputs"]);
  sidebar().setFolders(key, [".doan/ds/inputs"], false); render();
  expect(sidebar().projects[key]).not.toHaveProperty("folders");
  expect(saved()?.shellProjects?.[key]).not.toHaveProperty("folders");
});

test("a newly shown canvas opens its group and every folder above it once; a folder closed while it stays shown stays closed", async () => {
  await startWithFolders();
  const key = sidebar().cards[0]!.key;
  sidebar().toggleGroup(key, "ds"); render();
  show(button);
  expect(sidebar().projects[key]).not.toHaveProperty("groups");
  expect(sidebar().projects[key]?.folders).toEqual([".doan/ds/inputs", ".doan/ds/inputs/deep"]);
  sidebar().setFolders(key, [".doan/ds/inputs"], false); render();
  show(button);
  expect(sidebar().projects[key]?.folders).toEqual([".doan/ds/inputs/deep"]);
  // The same id moved to another folder is a new shown path: its new folder opens.
  const moved = { ...button, path: ".doan/ds/controls/button.html" };
  folders([{ path: "/w/a", kind: "list", servedRev: 1, canvases: [ds, screen, moved] }]);
  show(moved);
  expect(sidebar().projects[key]?.folders).toContain(".doan/ds/controls");
});

test("a restart restores open folders and opens the restored canvas's folders", async () => {
  const other: CanvasRow = { path: ".doan/canvases/admin/list.html", id: "list", url: "u-list" };
  await startWithFolders({ screen: "workspace", root: "/w/a", canvas: button.path, expanded: {}, lastByRoot: {}, shellProjects: { "/w/a": { roots: ["/w/a"], expanded: true, folders: [".doan/canvases/admin"] } } }, [ds, screen, button, other]);
  expect(sidebar().projects["/w/a"]?.folders).toEqual([".doan/canvases/admin"]);
  show(button);
  expect([...sidebar().projects["/w/a"]!.folders!].sort()).toEqual([".doan/canvases/admin", ".doan/ds/inputs", ".doan/ds/inputs/deep"]);
});

test("a folder that left every worktree is forgotten; one still in another worktree or in a worktree not read yet stays", async () => {
  await startWithFolders({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { "/w/a": { roots: ["/w/a"], expanded: true, folders: [".doan/ds/inputs", ".doan/ds/inputs/deep"] } } });
  expect(sidebar().projects["/w/a"]?.folders).toEqual([".doan/ds/inputs", ".doan/ds/inputs/deep"]);
  // `deep` is gone, `inputs` stays through another canvas.
  folders([{ path: "/w/a", kind: "list", servedRev: 1, canvases: [ds, { ...button, path: ".doan/ds/inputs/button.html" }] }]);
  expect(sidebar().projects["/w/a"]?.folders).toEqual([".doan/ds/inputs"]);
  expect(saved()?.shellProjects?.["/w/a"]?.folders).toEqual([".doan/ds/inputs"]);
});

// A folder's open state is forgotten only from a complete view: every registered worktree of the project listed, none with a
// folder it could not read, and none with a canvas below the folder.
const GIT = { common: "/w/a/.git", main: "/w/a", worktrees: ["/w/a", "/w/b"] };
const inputsCanvas: CanvasRow = { path: ".doan/ds/inputs/select.html", id: "select", url: "u-select" };
const worktreeA = (): FolderEntry => ({ path: "/w/a", kind: "list", servedRev: 0, canvases: [ds, screen], git: { ...GIT, branch: "main" } });
const worktreeB = (canvases: CanvasRow[] = [inputsCanvas], extra: Partial<FolderEntry> = {}): FolderEntry => ({ path: "/w/b", kind: "list", servedRev: 0, canvases, git: { ...GIT, branch: "feature" }, autoRegistered: true, ...extra } as FolderEntry);
async function startTwoWorktrees() {
  render();
  folders([worktreeA(), worktreeB()]);
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { "/w/a/.git": { roots: ["/w/a", "/w/b"], expanded: true, folders: [".doan/ds/inputs"] } } });
  await Promise.resolve(); await Promise.resolve(); render();
  expect(sidebar().projects["/w/a/.git"]?.folders).toEqual([".doan/ds/inputs"]);
}

test("a worktree that fails to list and recovers keeps the open folders only it has", async () => {
  await startTwoWorktrees();
  // The auto-registered worktree turns into an error, so the sidebar hides it.
  folders([worktreeA(), { path: "/w/b", kind: "error", message: "bad", config: "/w/b/.doan/config.json", lastCommon: "/w/a/.git", autoRegistered: true }]);
  expect(sidebar().projects["/w/a/.git"]?.folders).toEqual([".doan/ds/inputs"]);
  folders([worktreeA(), worktreeB()]);
  expect(sidebar().projects["/w/a/.git"]?.folders).toEqual([".doan/ds/inputs"]);
  expect(saved()?.shellProjects?.["/w/a/.git"]?.folders).toEqual([".doan/ds/inputs"]);
});

test("a listing that left out a folder it could not read keeps the open folders", async () => {
  await startTwoWorktrees();
  folders([worktreeA(), worktreeB([], { unreadableFolder: true } as Partial<FolderEntry>)]);
  expect(sidebar().projects["/w/a/.git"]?.folders).toEqual([".doan/ds/inputs"]);
});

test("a folder deleted in every worktree is forgotten", async () => {
  await startTwoWorktrees();
  folders([worktreeA(), worktreeB([])]);
  expect(sidebar().projects["/w/a/.git"]).not.toHaveProperty("folders");
  expect(saved()?.shellProjects?.["/w/a/.git"]).not.toHaveProperty("folders");
});

// Before ui-state is read, the person's last open or close of each folder (and each automatic open) applies on top of the
// stored value, path by path.
const feedbackCanvas: CanvasRow = { path: ".doan/ds/feedback/toast.html", id: "toast", url: "u-toast" };
async function beforeRead() {
  render();
  folders([{ path: "/w/a", kind: "list", servedRev: 0, canvases: [ds, screen, button, feedbackCanvas] }]);
  return sidebar().cards[0]!.key;
}
const stored = (folders: string[]) => ({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { "/w/a": { roots: ["/w/a"], expanded: true, folders } } });
async function read(state: unknown) { readUiState(state); await Promise.resolve(); await Promise.resolve(); render(); }

test("a folder opened before the read keeps the stored open folders beside it", async () => {
  const key = await beforeRead();
  sidebar().setFolders(key, [".doan/ds/feedback"], true); render();
  await read(stored([".doan/ds/inputs"]));
  expect([...sidebar().projects[key]!.folders!].sort()).toEqual([".doan/ds/feedback", ".doan/ds/inputs"]);
  expect([...saved()!.shellProjects![key]!.folders!].sort()).toEqual([".doan/ds/feedback", ".doan/ds/inputs"]);
});

test("a folder closed before the read stays closed over the stored value and the shown canvas's automatic open", async () => {
  const key = await beforeRead();
  show(button);
  sidebar().setFolders(key, [".doan/ds/inputs"], false); render();
  await read(stored([".doan/ds/inputs", ".doan/ds/feedback"]));
  expect([...sidebar().projects[key]!.folders!].sort()).toEqual([".doan/ds/feedback", ".doan/ds/inputs/deep"]);
  expect([...saved()!.shellProjects![key]!.folders!].sort()).toEqual([".doan/ds/feedback", ".doan/ds/inputs/deep"]);
});

// Sort (canvas-sort): a project's sort orders are kept wherever App rebuilds the project by hand.
const SORT = { ".doan/ds": "name", ".doan/ds/inputs": "edited" } as const;
type Sorted = { projects: Record<string, { sort?: Record<string, string>; selectedRoot?: string }>; worktree(root: string): void };
const sorted = () => sidebar() as unknown as Sorted;
async function startSorted(project: Record<string, unknown> = {}, state: Record<string, unknown> = { screen: "home" }) {
  render();
  folders([worktreeA(), worktreeB()]);
  readUiState({ expanded: {}, lastByRoot: {}, ...state, shellProjects: { "/w/a/.git": { roots: ["/w/a", "/w/b"], expanded: true, sort: SORT, ...project } } });
  await Promise.resolve(); await Promise.resolve(); render();
}

test("a restart restores a project's sort orders", async () => {
  await startSorted();
  expect(sorted().projects["/w/a/.git"]?.sort).toEqual(SORT);
});

test("choosing another worktree keeps the project's sort orders", async () => {
  await startSorted();
  sorted().worktree("/w/b"); render();
  expect(sorted().projects["/w/a/.git"]?.selectedRoot).toBe("/w/b");
  expect(sorted().projects["/w/a/.git"]?.sort).toEqual(SORT);
  expect((saved()?.shellProjects?.["/w/a/.git"] as { sort?: unknown } | undefined)?.sort).toEqual(SORT);
});

test("matching the selection to the loaded worktree keeps the project's sort orders", async () => {
  await startSorted({ selectedRoot: "/w/b" }, { screen: "workspace", root: "/w/a" });
  expect(sorted().projects["/w/a/.git"]?.selectedRoot).toBe("/w/a");
  expect(sorted().projects["/w/a/.git"]?.sort).toEqual(SORT);
});

test("a folder's sort order is forgotten once the folder left every worktree; the group's stays", async () => {
  await startSorted();
  folders([worktreeA(), worktreeB([], { unreadableFolder: true } as Partial<FolderEntry>)]);
  expect(sorted().projects["/w/a/.git"]?.sort).toEqual(SORT);
  folders([worktreeA(), worktreeB([])]);
  expect(sorted().projects["/w/a/.git"]?.sort).toEqual({ ".doan/ds": "name" });
});

test("a sort order chosen or cleared before the read keeps the person's value for that key only", async () => {
  const { mergeShellProjects } = await import("./App");
  const read = { p: { roots: ["/w/a"], expanded: true, sort: { ".doan/ds": "name", ".doan/canvases": "name", ".doan/ds/inputs": "edited" } as const } };
  const untouched = { fold: new Set<string>(), groups: new Map(), folders: new Map() };
  // Chosen: the person's value for `.doan/ds/x`; cleared: `.doan/canvases` stays cleared; the rest is the read's.
  const current = { p: { roots: ["/w/a"], expanded: true, sort: { ".doan/ds/x": "name", ".doan/ds/inputs": "name" } as const } };
  const touched = { ...untouched, sort: new Map([["p", new Set([".doan/ds/x", ".doan/canvases"])]]) };
  expect(mergeShellProjects(read, current, touched).p?.sort).toEqual({ ".doan/ds": "name", ".doan/ds/inputs": "edited", ".doan/ds/x": "name" });
  // Nothing touched: the read's orders as they were.
  expect(mergeShellProjects(read, current, { ...untouched, sort: new Map() }).p?.sort).toEqual(read.p.sort);
  // Every key cleared: no field.
  expect(mergeShellProjects({ p: { roots: ["/w/a"], expanded: true, sort: { ".doan/ds": "name" } } }, { p: { roots: ["/w/a"], expanded: true } }, { ...untouched, sort: new Map([["p", new Set([".doan/ds"])]]) }).p).not.toHaveProperty("sort");
});

test("a project split off keeps the remaining project's folder state when the split-off worktree is listed first", async () => {
  render();
  const a = () => ({ ...worktreeA(), canvases: [ds, screen, inputsCanvas] }) as FolderEntry;
  folders([a(), worktreeB([])]);
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { "/w/a/.git": { roots: ["/w/a", "/w/b"], expanded: true, sort: SORT, folders: [".doan/ds/inputs"] } } });
  await Promise.resolve(); await Promise.resolve(); render();
  // B becomes its own repository with no canvases and comes first in the registry.
  const split: FolderEntry = { path: "/w/b", kind: "list", servedRev: 1, canvases: [], git: { common: "/w/b/.git", main: "/w/b", worktrees: ["/w/b"], branch: "main" } } as FolderEntry;
  folders([split, a()]);
  const project = sidebar().projects["/w/a/.git"] as { sort?: unknown; folders?: string[]; roots?: string[] };
  expect(project.roots).toEqual(["/w/a"]);
  expect(project.folders).toEqual([".doan/ds/inputs"]);
  expect(project.sort).toEqual(SORT);
  const stored = saved()?.shellProjects?.["/w/a/.git"] as { sort?: unknown; folders?: string[] } | undefined;
  expect(stored?.sort).toEqual(SORT);
  expect(stored?.folders).toEqual([".doan/ds/inputs"]);
});

test("a worktree whose first listing fails on a cold start keeps the project's folder state until it recovers", async () => {
  render();
  // B failed before it was ever classified, so it has no lastCommon and A's Git worktree list is the only link.
  const failed = { path: "/w/b", kind: "error", message: "bad", config: "/w/b/.doan/config.json", autoRegistered: true } as FolderEntry;
  const a = (servedRev: number) => ({ ...worktreeA(), servedRev }) as FolderEntry;
  folders([failed, a(0)]);
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { "/w/a/.git": { roots: ["/w/a", "/w/b"], expanded: true, sort: SORT, folders: [".doan/ds/inputs"] } } });
  await Promise.resolve(); await Promise.resolve(); render();
  const kept = () => {
    const project = sidebar().projects["/w/a/.git"] as { sort?: unknown; folders?: string[] };
    const stored = saved()?.shellProjects?.["/w/a/.git"] as { sort?: unknown; folders?: string[] } | undefined;
    expect([project.sort, project.folders, stored?.sort, stored?.folders]).toEqual([SORT, [".doan/ds/inputs"], SORT, [".doan/ds/inputs"]]);
  };
  kept();
  folders([failed, a(1)]);
  kept();
  folders([worktreeB(), a(2)]);
  kept();
});

// The Sort by menu and `doan sort` (canvas-sort): both save through the same choice.
type SortMenu = { projects: Record<string, { sort?: Record<string, string> }>; sort(key: string, path: string, order: "name" | "edited"): void; cards: { key: string }[] };
const sortMenu = () => sidebar() as unknown as SortMenu;
const storedSort = (key: string) => (saved()?.shellProjects?.[key] as { sort?: unknown } | undefined)?.sort;
const sortRequest = (request: Record<string, unknown>) => { listeners.sortRequest!({ id: "1", root: "/w/a", path: ".doan/ds", expires: Date.now() + 1000, ...request } as never); render(); };
const sortAnswers = () => doan.answerSortRequest!.mock.calls.map(call => call[0] as unknown);

test("choosing an order in a group or folder menu saves only what differs from what it inherits", async () => {
  await start();
  const key = sortMenu().cards[0]!.key;
  sortMenu().sort(key, ".doan/ds", "name"); render();
  expect(sortMenu().projects[key]?.sort).toEqual({ ".doan/ds": "name" });
  expect(storedSort(key)).toEqual({ ".doan/ds": "name" });
  // A folder choosing what its group already gives saves nothing of its own.
  sortMenu().sort(key, ".doan/ds/inputs", "name"); render();
  expect(sortMenu().projects[key]?.sort).toEqual({ ".doan/ds": "name" });
  sortMenu().sort(key, ".doan/ds/inputs", "edited"); render();
  expect(sortMenu().projects[key]?.sort).toEqual({ ".doan/ds": "name", ".doan/ds/inputs": "edited" });
  sortMenu().sort(key, ".doan/ds", "edited"); sortMenu().sort(key, ".doan/ds/inputs", "edited"); render();
  expect(sortMenu().projects[key]).not.toHaveProperty("sort");
  expect(storedSort(key)).toBeUndefined();
});

test("an order chosen before ui-state was read survives the read for that key; the read's other keys come in", async () => {
  render();
  folders([{ path: "/w/a", kind: "list", servedRev: 0, canvases: [ds, screen] }]);
  const key = sortMenu().cards[0]!.key;
  sortMenu().sort(key, ".doan/ds", "name"); render();
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { [key]: { roots: ["/w/a"], expanded: true, sort: { ".doan/ds": "edited", ".doan/canvases": "name" } } } });
  await Promise.resolve(); await Promise.resolve(); render();
  expect(sortMenu().projects[key]?.sort).toEqual({ ".doan/ds": "name", ".doan/canvases": "name" });
  expect(storedSort(key)).toEqual({ ".doan/ds": "name", ".doan/canvases": "name" });
});

test("a sort request applies the menu's choice, answers the order and whether the folder owns it, and a read changes nothing", async () => {
  await start();
  const key = sortMenu().cards[0]!.key;
  sortRequest({ order: "name" });
  expect(sortMenu().projects[key]?.sort).toEqual({ ".doan/ds": "name" });
  expect(storedSort(key)).toEqual({ ".doan/ds": "name" });
  sortRequest({ id: "2", path: ".doan/ds/inputs" });
  sortRequest({ id: "3", path: ".doan/ds/inputs", order: "name" });
  sortRequest({ id: "4", path: ".doan/ds/inputs", order: "edited" });
  sortRequest({ id: "5", path: ".doan/ds/inputs" });
  expect(sortAnswers()).toStrictEqual([
    { id: "1", kind: "sorted", order: "name", own: true },
    { id: "2", kind: "sorted", order: "name", own: false },
    { id: "3", kind: "sorted", order: "name", own: false },
    { id: "4", kind: "sorted", order: "edited", own: true },
    { id: "5", kind: "sorted", order: "edited", own: true },
  ]);
  expect(sortMenu().projects[key]?.sort).toEqual({ ".doan/ds": "name", ".doan/ds/inputs": "edited" });
  // It is a view setting: nothing moves, and no other window call is made.
  expect(harness.controller!.openCanvas).not.toHaveBeenCalled();
  expect(doan.showCanvas).not.toHaveBeenCalled();
});

test("a sort request for a worktree other than the shown one changes the project's orders", async () => {
  render();
  folders([worktreeA(), worktreeB()]);
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { "/w/a/.git": { roots: ["/w/a", "/w/b"], selectedRoot: "/w/a", expanded: true } } });
  await Promise.resolve(); await Promise.resolve(); render();
  sortRequest({ root: "/w/b", path: ".doan/ds/inputs", order: "name" });
  expect(sortAnswers()).toStrictEqual([{ id: "1", kind: "sorted", order: "name", own: true }]);
  expect(sortMenu().projects["/w/a/.git"]?.sort).toEqual({ ".doan/ds/inputs": "name" });
  expect((sortMenu().projects["/w/a/.git"] as { selectedRoot?: string }).selectedRoot).toBe("/w/a");
});

test("before ui-state was read, a cancelled startup restore included, a sort request answers starting and changes nothing", async () => {
  render();
  folders([{ path: "/w/a", kind: "list", servedRev: 0, canvases: [ds, screen] }]);
  const key = sortMenu().cards[0]!.key;
  // A navigation cancels the startup restore; the read is still pending.
  harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: screen.path, row: screen }, shown: screen.path }); render();
  sortRequest({ order: "name" });
  sortRequest({ id: "2" });
  expect(sortAnswers()).toStrictEqual([{ id: "1", kind: "busy", reason: "starting" }, { id: "2", kind: "busy", reason: "starting" }]);
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { [key]: { roots: ["/w/a"], expanded: true, sort: { ".doan/canvases": "name" } } } });
  await Promise.resolve(); await Promise.resolve(); render();
  expect(sortMenu().projects[key]?.sort).toEqual({ ".doan/canvases": "name" });
});

test("an expired sort request changes nothing and is not answered", async () => {
  await start();
  const key = sortMenu().cards[0]!.key;
  sortRequest({ order: "name", expires: Date.now() - 1 });
  expect(sortMenu().projects[key]).not.toHaveProperty("sort");
  expect(doan.answerSortRequest).not.toHaveBeenCalled();
});

test("a sort request while a dialog is open answers busy and leaves the dialog alone", async () => {
  await start();
  const key = sortMenu().cards[0]!.key;
  const dialog = { dispatchEvent: vi.fn() };
  const stubbed = document as unknown as { querySelectorAll(selector: string): unknown[] };
  const before = stubbed.querySelectorAll;
  stubbed.querySelectorAll = (selector: string) => selector === "dialog[open]" ? [dialog] : [];
  try {
    sortRequest({ order: "name" });
  } finally { stubbed.querySelectorAll = before; }
  expect(dialog.dispatchEvent).not.toHaveBeenCalled();
  expect(sortAnswers()).toStrictEqual([{ id: "1", kind: "busy", reason: "dialog" }]);
  expect(sortMenu().projects[key]).not.toHaveProperty("sort");
});

test("during first run a sort request answers busy and changes nothing", async () => {
  doan.startOnboardingSession!.mockResolvedValue({ ok: true, result: { sessionId: "s", completed: false } });
  await start();
  for (let i = 0; i < 5; i++) { await Promise.resolve(); render(); }
  sortRequest({ order: "name" });
  expect(sortAnswers()).toStrictEqual([{ id: "1", kind: "busy", reason: "first_run" }]);
  expect(Object.values((saved()?.shellProjects ?? {}) as Record<string, object>).some(project => "sort" in project)).toBe(false);
});

test("a sort request for a root the renderer's list does not have yet is left unanswered", async () => {
  await start();
  sortRequest({ root: "/w/z", order: "name" });
  expect(doan.answerSortRequest).not.toHaveBeenCalled();
});

// Requests can arrive before App renders again: each answer is judged from the orders its own save sees.
const sortRequestNoRender = (request: Record<string, unknown>) => listeners.sortRequest!({ id: "1", root: "/w/a", path: ".doan/ds", expires: Date.now() + 1000, ...request } as never);

test("a read right after a change, with no render between, answers the changed order", async () => {
  await start();
  sortRequestNoRender({ id: "1", order: "name" });
  sortRequestNoRender({ id: "2" });
  render();
  expect(sortAnswers()).toStrictEqual([{ id: "1", kind: "sorted", order: "name", own: true }, { id: "2", kind: "sorted", order: "name", own: true }]);
});

test("a child choosing its parent's new order, with no render between, owns nothing", async () => {
  await start();
  const key = sortMenu().cards[0]!.key;
  sortRequestNoRender({ id: "1", order: "name" });
  sortRequestNoRender({ id: "2", path: ".doan/ds/inputs", order: "name" });
  render();
  expect(sortAnswers()).toStrictEqual([{ id: "1", kind: "sorted", order: "name", own: true }, { id: "2", kind: "sorted", order: "name", own: false }]);
  expect(sortMenu().projects[key]?.sort).toEqual({ ".doan/ds": "name" });
});

test("a read right after the startup merge, before App renders it, answers the read orders", async () => {
  render();
  folders([{ path: "/w/a", kind: "list", servedRev: 0, canvases: [ds, screen] }]);
  const key = sortMenu().cards[0]!.key;
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, shellProjects: { [key]: { roots: ["/w/a"], expanded: true, sort: { ".doan/ds": "name" } } } });
  await Promise.resolve(); await Promise.resolve();
  sortRequestNoRender({ id: "1" });
  render();
  expect(sortAnswers()).toStrictEqual([{ id: "1", kind: "sorted", order: "name", own: true }]);
});

// PRODUCT §5 item 1: a sidebar reorder sends every saved root in the new order, a hidden auto-registered worktree with its
// project, and the menu's move flashes the moved row once main accepted it.
describe("reordering projects", () => {
  type Reorder = { reorder(key: string, slot: number, via: "pointer" | "menu"): Promise<boolean>; reorderable: boolean; highlight?: readonly string[] };
  const c = (path: string, common: string): FolderEntry => ({ path, kind: "list", servedRev: 0, canvases: [], git: { common, main: path, worktrees: [path] } });
  const hidden: FolderEntry = { path: "/w/a-wt", kind: "uninitialized", lastCommon: "/w/a/.git", autoRegistered: true };
  async function startThree() {
    render();
    folders([c("/w/a", "/w/a/.git"), hidden, c("/w/b", "/w/b/.git"), c("/w/c", "/w/c/.git")]);
    readUiState(null); await Promise.resolve(); await Promise.resolve(); render();
  }
  const props = () => sidebar() as unknown as Reorder & Sidebar;

  test("sends the new order of every saved root, the hidden worktree with its project", async () => {
    await startThree();
    doan.reorderProjects = vi.fn(async () => true);
    expect(props().cards.map(card => card.key)).toEqual(["/w/a/.git", "/w/b/.git", "/w/c/.git"]);
    expect(await props().reorder("/w/a/.git", 3, "pointer")).toBe(true);
    expect(doan.reorderProjects).toHaveBeenCalledExactlyOnceWith(["/w/b", "/w/c", "/w/a", "/w/a-wt"]);
    render();
    expect(props().highlight ?? []).toEqual([]);
  });

  test("a menu move flashes the moved project's rows once main accepted it, and a refused one does not", async () => {
    await startThree();
    doan.reorderProjects = vi.fn(async () => false);
    expect(await props().reorder("/w/c/.git", 1, "menu")).toBe(false);
    render();
    expect(props().highlight ?? []).toEqual([]);
    doan.reorderProjects = vi.fn(async () => true);
    expect(await props().reorder("/w/c/.git", 1, "menu")).toBe(true);
    expect(doan.reorderProjects).toHaveBeenCalledExactlyOnceWith(["/w/a", "/w/a-wt", "/w/c", "/w/b"]);
    render();
    expect(props().highlight).toEqual(["/w/c"]);
  });

  test("an in-place slot sends nothing", async () => {
    await startThree();
    doan.reorderProjects = vi.fn(async () => true);
    expect(await props().reorder("/w/b/.git", 2, "pointer")).toBe(false);
    expect(doan.reorderProjects).not.toHaveBeenCalled();
  });

  test("is not reorderable while a reading root has no project key yet", async () => {
    await startThree();
    expect(props().reorderable).toBe(true);
    folders([c("/w/a", "/w/a/.git"), c("/w/b", "/w/b/.git"), { path: "/w/new", kind: "loading" }]);
    expect(props().reorderable).toBe(false);
  });
});
