import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { CanvasRow, FolderEntry } from "../main/view";
import type { PreferencesSnapshot } from "../main/preferences";
import type { WorkItem } from "../main/workState";
import { initialCanvasState } from "./CanvasController";
import type { CanvasMenu } from "./ShellSidebar";
import type { TrashDialogView } from "./CanvasTrashDialog";

// App owns the Move to Trash dialog and the Export flow the sidebar's canvas row menu starts. Hooks run as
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
  toast: { toast: null, element: null, show: vi.fn(), retry: vi.fn(), action: vi.fn(), setModal: vi.fn() },
  trash: { begin: vi.fn((folder: string, path: string) => ({ folder, path })), settle: vi.fn() },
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
      (self as Record<string, unknown>).trash = harness.trash;
      harness.controller = self;
    }
  },
}));
vi.mock("./thumbnails", () => ({ useThumbnailHub: () => null, useThumbnails: () => ({ thumbnails: new Map(), onVisible: vi.fn() }) }));

const { App } = await import("./App");
const { ShellSidebar } = await import("./ShellSidebar");
const { CanvasTrashDialog } = await import("./CanvasTrashDialog");
const { registerChipComposer } = await import("./canvasChipDrag");

const A = ".doan/canvases/a.html", B = ".doan/canvases/b.html";
const PREFS: PreferencesSnapshot = { preferences: { v: 1, notifications: { enabled: true, approval: true, finished: true, failed: true }, newConversation: { provider: "codex" }, updates: { autoCheck: true }, canvas: { frameLabels: true } }, notice: null };
let listeners: Record<string, (...args: never[]) => void>;
let readUiState: (state: unknown) => void;
let calls: string[];
let doan: Record<string, ReturnType<typeof vi.fn>>;
let tree: ReactNode;

function reset() {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = [];
  listeners = {}; calls = [];
  harness.toast.show.mockClear(); harness.toast.retry.mockClear(); harness.trash.begin.mockClear(); harness.trash.settle.mockClear();
  const on = (name: string) => vi.fn((listener: (...args: never[]) => void) => { calls.push(`on:${name}`); listeners[name] = listener; return () => {}; });
  doan = {
    onFolders: on("folders"), onViewCommand: on("view"), onMenuCommand: on("menu"), onConversationEvent: on("conversation"), onConversationStage: on("stage"), onConversationTasks: on("tasks"), onConversationBoundary: on("boundary"), onConversationListChanged: on("conversationList"), listConversations: vi.fn(async () => []), onOpenAddProjects: on("openAddProjects"),
    onOpenSettingsPage: on("openSettingsPage"), onNotificationClick: on("notificationClick"),
    homeDirectory: vi.fn(async () => "/Users/ada"), startOnboardingSession: vi.fn(async () => ({ ok: true, result: { sessionId: "s", completed: true } })), readBuddyIntro: vi.fn(async () => false),
    readUiState: vi.fn(() => new Promise(resolve => { readUiState = resolve; })), saveUiState: vi.fn(async () => true), setSidebarState: vi.fn(async () => {}), setMenuState: vi.fn(async () => {}),
    readPreferences: vi.fn(async () => PREFS), savePreferences: vi.fn(async () => null),
    readShellActivity: vi.fn(async () => []), setSelection: vi.fn(async () => {}), documentShown: vi.fn(async () => {}), openSettings: vi.fn(async () => true),
    showCanvas: vi.fn(async () => true), retryReadState: vi.fn(async () => null), onReadStateProblem: vi.fn(() => () => {}), onFoldersSaveFailed: vi.fn(() => () => {}),
    getPulling: vi.fn(async () => []), onPullChanged: vi.fn(() => () => {}), onWorkChanged: on("work"), onConversationWorkChanged: on("conversationWork"), getConversationWork: vi.fn(async () => []), onMcpConnectors: on("mcp"), onExportRunning: on("exportRunning"), onBoardExportRunning: on("boardExportRunning"), onPrototypeReveal: on("prototypeReveal"), onPrototypeLastUsed: on("prototypeLastUsed"), onFullScreen: on("fullScreen"), getWork: vi.fn(() => { calls.push("getWork"); return new Promise(() => {}); }),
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
type Sidebar = { canvasMenu: CanvasMenu; slots?: ReadonlyMap<string, { kind: string; label: string; source?: string }>; cards: { key: string; rows: { path: string }[] }[]; toggle(key: string): void; goHome(): void; projects: Record<string, { expanded: boolean }> };
const sidebar = () => (all(tree).find(element => element.type === ShellSidebar)!.props as unknown as Sidebar);
const rows = (): CanvasRow[] => [{ path: A, url: "u-a", mtimeMs: 10 }, { path: B, url: "u-b", mtimeMs: 5 }];
const folders = (extra: FolderEntry[] = []) => { listeners.folders!([{ path: "/w/a", kind: "list", servedRev: 0, canvases: rows() }, ...extra] as never); render(); };
const show = (row: CanvasRow) => { harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: row.path, row }, shown: row.path }); render(); };
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const item = (path: string, root = "/w/a"): WorkItem => ({ touched: 0, turn: "none:t", session: "s1", provider: "codex", root, path });
const workspace = { screen: "workspace", root: "/w/a", canvas: A, expanded: {}, lastByRoot: {} };

async function start(restored: unknown = workspace) {
  render();
  folders();
  readUiState(restored); await flush(); render();
}

type Dialog = { view: TrashDialogView; cancel(): void; confirm(): void };
const dialog = () => all(tree).find(element => element.type === CanvasTrashDialog)?.props as unknown as Dialog | undefined;
const row = (path = A) => rows().find(item => item.path === path)!;
// A menu button focus can go back to, as focusCurrent checks it.
function button(focused: string[], connected = true) {
  return Object.assign(new (globalThis.HTMLElement as unknown as new () => object)(), {
    isConnected: connected, focus: () => focused.push("a menu"), matches: () => false, getClientRects: () => [{}],
    closest: (selector: string) => selector === ".workspace" ? {} : null,
  }) as unknown as HTMLElement;
}
type Plan = { kind: "ready" } | { kind: "refused"; reason: string };
function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
async function openDialog(focused: string[] = []) {
  await start();
  vi.stubGlobal("getComputedStyle", () => ({ visibility: "visible" }));
  const plan = deferred<Plan>();
  doan.planCanvasTrash = vi.fn(() => plan.promise);
  sidebar().canvasMenu.trash("/w/a", row(), button(focused)); render();
  return plan;
}

test("Move to Trash opens a modal confirmation that waits for main's plan; Cancel changes nothing and focus goes back to the button", async () => {
  const focused: string[] = [];
  const plan = await openDialog(focused);
  expect(doan.planCanvasTrash).toHaveBeenCalledWith("/w/a", A);
  expect(dialog()!.view).toMatchObject({ title: "Move “a” to Trash?", confirmable: false });
  const body = "This removes .doan/canvases/a.html from the repository. You can restore it from the Trash. Doan doesn’t commit this change.";
  expect(dialog()!.view.body).toBe(body);
  // App's modal: the toast timer holds and the native menus see it.
  expect(harness.toast.setModal).toHaveBeenLastCalledWith(true);
  expect(doan.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ modal: true }));
  plan.resolve({ kind: "ready" }); await flush(); render();
  expect(dialog()!.view).toMatchObject({ confirmable: true, body });
  dialog()!.cancel(); render();
  expect(dialog()).toBeUndefined();
  expect(focused).toEqual(["a menu"]);
  expect(doan.trashCanvas).toBeUndefined();
  expect(harness.trash.begin).not.toHaveBeenCalled();
  expect(harness.toast.show).not.toHaveBeenCalled();
  expect(harness.toast.setModal).toHaveBeenLastCalledWith(false);
});

test("a plan that lands after its dialog closed opens nothing", async () => {
  const plan = await openDialog();
  dialog()!.cancel(); render();
  plan.resolve({ kind: "refused", reason: "notListed" }); await flush(); render();
  expect(dialog()).toBeUndefined();
  expect(harness.toast.show).not.toHaveBeenCalled();
});

// DESIGN 'Busy action': the confirmation stays open, busy, until main answers; only a move that went closes it, with its toast.
test("confirming keeps the dialog busy until main answers, marks the trash before the request; trashed closes it with one toast", async () => {
  const focused: string[] = [];
  const plan = await openDialog(focused);
  plan.resolve({ kind: "ready" }); await flush(); render();
  const answer = deferred<unknown>();
  doan.trashCanvas = vi.fn(() => { calls.push("trashCanvas"); return answer.promise; });
  harness.trash.begin.mockImplementation((folder: string, path: string) => { calls.push("begin"); return { folder, path }; });
  dialog()!.confirm(); render();
  expect(dialog()!.view).toMatchObject({ busy: true, cancellable: false, confirmable: false });
  // A second press and a cancel while it is out do nothing.
  dialog()!.confirm(); dialog()!.cancel(); render();
  expect(dialog()).toBeDefined();
  expect(doan.trashCanvas).toHaveBeenCalledOnce();
  expect(calls.slice(-2)).toEqual(["begin", "trashCanvas"]);
  expect(doan.trashCanvas).toHaveBeenCalledWith("/w/a", A);
  expect(harness.trash.settle).not.toHaveBeenCalled();
  answer.resolve({ kind: "trashed" }); await flush(); render();
  expect(dialog()).toBeUndefined();
  expect(focused).toEqual(["a menu"]);
  expect(harness.trash.settle).toHaveBeenCalledWith({ folder: "/w/a", path: A }, "trashed");
  expect(harness.toast.show).toHaveBeenCalledOnce();
  expect(harness.toast.show).toHaveBeenCalledWith("Moved “a” to Trash.");
});

test.each([
  [{ kind: "refused", reason: "busy" }, "Couldn’t move “a” to Trash. An agent started working on it."],
  [{ kind: "refused", reason: "notFile" }, "Couldn’t move “a” to Trash. It isn’t a regular file."],
] as const)("a refused move keeps the dialog with the refusal inside it and no toast; Move to Trash tries again: %j", async (reply, error) => {
  const plan = await openDialog();
  plan.resolve({ kind: "ready" }); await flush(); render();
  doan.trashCanvas = vi.fn(async () => reply);
  dialog()!.confirm(); await flush(); render();
  expect(harness.trash.settle).toHaveBeenCalledWith({ folder: "/w/a", path: A }, "refused");
  expect(dialog()!.view).toMatchObject({ busy: false, cancellable: true, error });
  expect(harness.toast.show).not.toHaveBeenCalled();
  doan.trashCanvas = vi.fn(async () => ({ kind: "trashed" }));
  dialog()!.confirm(); render();
  // The retry clears the line while it runs.
  expect(dialog()!.view).toMatchObject({ busy: true, error: null });
  await flush(); render();
  expect(dialog()).toBeUndefined();
  expect(harness.toast.show).toHaveBeenCalledWith("Moved “a” to Trash.");
});

test("a move whose request fails lifts the mark and says to try again inside the dialog", async () => {
  const plan = await openDialog();
  plan.resolve({ kind: "ready" }); await flush(); render();
  doan.trashCanvas = vi.fn(async () => { throw new Error("ipc"); });
  dialog()!.confirm(); await flush(); render();
  expect(harness.trash.settle).toHaveBeenCalledWith({ folder: "/w/a", path: A }, "refused");
  expect(dialog()!.view.error).toBe("Couldn’t move “a” to Trash. Try again, or move the file in Finder.");
  expect(harness.toast.show).not.toHaveBeenCalled();
});

test("a busy or failed plan keeps the dialog with its line; notListed and notFile close it with that refusal's toast", async () => {
  const busy = await openDialog();
  busy.resolve({ kind: "refused", reason: "busy" }); await flush(); render();
  expect(dialog()!.view).toMatchObject({ confirmable: false, reason: "An agent started working on this canvas. Try again when it finishes." });
  expect(harness.toast.show).not.toHaveBeenCalled();
  dialog()!.cancel(); render();
  for (const [plan, toast] of [
    [{ kind: "refused", reason: "notListed" }, "Couldn’t move “a” to Trash. It’s no longer in this project."],
    [{ kind: "refused", reason: "notFile" }, "Couldn’t move “a” to Trash. It isn’t a regular file."],
  ] as const) {
    const answer = deferred<Plan>();
    doan.planCanvasTrash = vi.fn(() => answer.promise);
    sidebar().canvasMenu.trash("/w/a", row(), null); render();
    expect(dialog()).toBeDefined();
    answer.resolve(plan); await flush(); render();
    expect(dialog()).toBeUndefined();
    expect(harness.toast.show).toHaveBeenLastCalledWith(toast);
  }
  // A failed plan, or a plan request that fails, keeps the dialog with its reason and no toast.
  const shown = harness.toast.show.mock.calls.length;
  for (const failing of [async () => ({ kind: "refused", reason: "failed" }), async () => { throw new Error("ipc"); }]) {
    doan.planCanvasTrash = vi.fn(failing);
    sidebar().canvasMenu.trash("/w/a", row(), null); await flush(); render();
    expect(dialog()!.view).toMatchObject({ confirmable: false, busy: false, reason: "Doan couldn’t get this canvas ready to move. Close and try again, or move the file to the Trash in Finder." });
    dialog()!.cancel(); render();
  }
  expect(harness.toast.show).toHaveBeenCalledTimes(shown);
});

test("the dialog follows the canvas live: an agent starting holds Move to Trash, the row leaving the list closes it", async () => {
  const plan = await openDialog();
  plan.resolve({ kind: "ready" }); await flush(); render();
  expect(sidebar().canvasMenu.blocked("/w/a", row())).toBe(false);
  listeners.work!([item(A)] as never); render();
  expect(dialog()!.view).toMatchObject({ confirmable: false, reason: "An agent started working on this canvas. Try again when it finishes." });
  // The same judgement keeps the menu's Move to Trash unavailable; another worktree's work on that path does not.
  expect(sidebar().canvasMenu.blocked("/w/a", row())).toBe(true);
  listeners.work!([item(A, "/w/other")] as never); render();
  expect(dialog()!.view.confirmable).toBe(true);
  // A folder that is being read again keeps the dialog; one that no longer lists the row closes it.
  listeners.folders!([{ path: "/w/a", kind: "loading" }] as never); render();
  expect(dialog()).toBeDefined();
  listeners.folders!([{ path: "/w/a", kind: "list", servedRev: 0, canvases: [row(B)] }] as never); render();
  expect(dialog()).toBeUndefined();
  expect(harness.toast.setModal).toHaveBeenLastCalledWith(false);
});

test("a busy trash plan is read again when this canvas becomes idle and still needs a fresh press", async () => {
  const plan = await openDialog();
  listeners.work!([item(A)] as never); render();
  plan.resolve({ kind: "refused", reason: "busy" }); await flush(); render();
  expect(dialog()!.view.confirmable).toBe(false);
  const renewed = deferred<Plan>();
  doan.planCanvasTrash!.mockImplementationOnce(() => renewed.promise);
  listeners.work!([] as never); render();
  expect(doan.planCanvasTrash).toHaveBeenCalledTimes(2);
  expect(dialog()!.view.confirmable).toBe(false);
  renewed.resolve({ kind: "ready" }); await flush(); render();
  expect(dialog()!.view.confirmable).toBe(true);
  doan.trashCanvas = vi.fn(async () => ({ kind: "refused", reason: "busy" }));
  expect(doan.trashCanvas).not.toHaveBeenCalled();
  // A new job in main wins even before its notice reaches this window.
  dialog()!.confirm(); await flush(); render();
  expect(dialog()!.view.error).toBe("Couldn’t move “a” to Trash. An agent started working on it.");
  expect(harness.trash.settle).toHaveBeenCalledWith({ folder: "/w/a", path: A }, "refused");
});

test("a refreshed trash plan arriving after switching to a different canvas cannot close its dialog", async () => {
  const plan = await openDialog();
  listeners.work!([item(A)] as never); render();
  plan.resolve({ kind: "refused", reason: "busy" }); await flush(); render();
  const stale = deferred<Plan>();
  doan.planCanvasTrash!.mockImplementationOnce(() => stale.promise);
  listeners.work!([] as never); render();
  expect(doan.planCanvasTrash).toHaveBeenCalledTimes(2);
  dialog()!.cancel(); render();
  doan.planCanvasTrash!.mockResolvedValueOnce({ kind: "ready" });
  listeners.folders!([{ path: "/w/a", kind: "list", servedRev: 0, canvases: [row(), row(B)] }] as never); render();
  sidebar().canvasMenu.trash("/w/a", row(B), null); await flush(); render();
  stale.resolve({ kind: "refused", reason: "notListed" }); await flush(); render();
  expect(dialog()!.view).toMatchObject({ title: "Move “b” to Trash?", confirmable: true });
  expect(harness.toast.show).not.toHaveBeenCalled();
});

test("Export: the item is unavailable from main's running event to the reply, the progress toast waits a second, and the result offers Show in Finder", async () => {
  await start();
  const answer = deferred<unknown>();
  doan.exportCanvas = vi.fn(() => answer.promise);
  doan.revealExport = vi.fn(async () => {});
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    sidebar().canvasMenu.exportCanvas("/w/a", row()); render();
    expect(doan.exportCanvas).toHaveBeenCalledWith("/w/a", A);
    // The save panel is still open: nothing is running yet.
    expect(sidebar().canvasMenu.exporting("/w/a", A)).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(harness.toast.show).not.toHaveBeenCalled();
    listeners.exportRunning!({ root: "/w/a", path: A } as never); render();
    expect(sidebar().canvasMenu.exporting("/w/a", A)).toBe(true);
    expect(sidebar().canvasMenu.exporting("/w/a", B)).toBe(false);
    vi.advanceTimersByTime(999);
    expect(harness.toast.show).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(harness.toast.show).toHaveBeenLastCalledWith("Exporting “a”");
    // A second request main refuses while this one runs leaves it as it is.
    const second = deferred<unknown>();
    doan.exportCanvas = vi.fn(() => second.promise);
    sidebar().canvasMenu.exportCanvas("/w/a", row()); second.resolve({ kind: "refused", reason: "exporting" }); await flush(); render();
    expect(sidebar().canvasMenu.exporting("/w/a", A)).toBe(true);
    answer.resolve({ kind: "exported", external: 1, reveal: "r1" }); await flush(); render();
    expect(sidebar().canvasMenu.exporting("/w/a", A)).toBe(false);
    expect(harness.toast.show).toHaveBeenLastCalledWith("Exported “a”. Parts of it load from the internet.", "Show in Finder", expect.any(Function));
    (harness.toast.show.mock.lastCall![2] as () => void)();
    expect(doan.revealExport).toHaveBeenCalledWith("r1");
  } finally { vi.useRealTimers(); }
});

test("Export: a fast run shows no progress toast, a cancelled save panel no toast at all, and a failure says why", async () => {
  await start();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    doan.exportCanvas = vi.fn(async () => ({ kind: "failed", reason: "refused", count: 2, first: "../logo.png" }));
    listeners.exportRunning!({ root: "/w/a", path: A } as never); render();
    sidebar().canvasMenu.exportCanvas("/w/a", row()); await flush(); render();
    vi.advanceTimersByTime(2000);
    expect(harness.toast.show).toHaveBeenCalledOnce();
    expect(harness.toast.show).toHaveBeenCalledWith("Couldn’t export “a”. It uses 2 files Doan can’t include, starting with ../logo.png. Ask your agent to fix them.");
    expect(sidebar().canvasMenu.exporting("/w/a", A)).toBe(false);
    doan.exportCanvas = vi.fn(async () => ({ kind: "cancelled" }));
    sidebar().canvasMenu.exportCanvas("/w/a", row()); await flush(); render();
    expect(harness.toast.show).toHaveBeenCalledOnce();
    doan.exportCanvas = vi.fn(async () => { throw new Error("ipc"); });
    sidebar().canvasMenu.exportCanvas("/w/a", row()); await flush(); render();
    expect(harness.toast.show).toHaveBeenLastCalledWith("Couldn’t export “a”. Try again.");
  } finally { vi.useRealTimers(); }
});

// Copy path: the toast only once main's clipboard write settled; any other answer is the failure line, never success.
test("Copy path shows Path copied only after main's write settles, and a refused or failed copy never shows it", async () => {
  await start();
  const write = deferred<{ kind: string }>();
  doan.copyCanvasPath = vi.fn(() => write.promise);
  sidebar().canvasMenu.copyPath("/w/a", row()); await flush();
  expect(doan.copyCanvasPath).toHaveBeenCalledExactlyOnceWith({ root: "/w/a", path: A });
  expect(harness.toast.show).not.toHaveBeenCalled();
  write.resolve({ kind: "success" }); await flush();
  expect(harness.toast.show).toHaveBeenCalledExactlyOnceWith("Path copied");
  for (const reply of [() => Promise.resolve({ kind: "error", message: "denied" }), () => Promise.resolve({ kind: "stale" }), () => Promise.reject(new Error("ipc"))]) {
    harness.toast.show.mockClear();
    doan.copyCanvasPath = vi.fn(reply);
    sidebar().canvasMenu.copyPath("/w/a", row()); await flush();
    expect(harness.toast.show).toHaveBeenCalledExactlyOnceWith("Couldn’t copy the path.");
  }
});

// Mark all as read: saving while main answers; a Retry toast only for what main could not save, sent again as main
// returned it (its versions), never the whole first request.
type MarkRead = { saving(root: string): boolean; mark(root: string, canvases: string[], conversations: string[]): void };
const markRead = () => (all(tree).find(element => element.type === ShellSidebar)!.props as unknown as { markRead: MarkRead }).markRead;
test("Mark all as read is saving until main answers, and offers Retry only for the targets left unread", async () => {
  await start();
  const reply = deferred<unknown>();
  doan.markAllRead = vi.fn(() => reply.promise);
  markRead().mark("/w/a", [A, B], ["c1"]); await flush(); render();
  expect(doan.markAllRead).toHaveBeenCalledExactlyOnceWith({ root: "/w/a", canvases: [{ path: A }, { path: B }], conversations: [{ conversationId: "c1" }] });
  expect(markRead().saving("/w/a")).toBe(true);
  expect(markRead().saving("/w/b")).toBe(false);
  reply.resolve({ canvases: [{ path: B, hash: "h" }], conversations: [{ conversationId: "c1", seq: 4 }] }); await flush(); render();
  expect(markRead().saving("/w/a")).toBe(false);
  expect(harness.toast.retry).toHaveBeenCalledExactlyOnceWith("Couldn’t save all read marks.", "Retry", "Saving read state…", "Retrying", expect.any(Function));
  const attempt = harness.toast.retry.mock.calls[0]![4] as () => Promise<string | null>;
  doan.markAllRead = vi.fn(async () => ({ canvases: [{ path: B, hash: "h" }], conversations: [] }));
  expect(await attempt()).toBe("Couldn’t save all read marks.");
  expect(doan.markAllRead).toHaveBeenLastCalledWith({ root: "/w/a", canvases: [{ path: B, hash: "h" }], conversations: [{ conversationId: "c1", seq: 4 }] });
  doan.markAllRead = vi.fn(async () => ({ canvases: [], conversations: [] }));
  expect(await attempt()).toBeNull();
  expect(doan.markAllRead).toHaveBeenLastCalledWith({ root: "/w/a", canvases: [{ path: B, hash: "h" }], conversations: [] });
  expect(harness.toast.show).not.toHaveBeenCalled();
});
test("Mark all as read never sends targets again without their versions: no reply or an unjudged target asks to run it again", async () => {
  await start();
  const again = "Couldn’t save all read marks. Choose Mark all as read again.";
  for (const answer of [() => Promise.reject(new Error("ipc")), async () => ({ canvases: [{ path: A }], conversations: [] }), async () => ({ canvases: [], conversations: [{ conversationId: "c1" }] })]) {
    harness.toast.show.mockClear();
    doan.markAllRead = vi.fn(answer);
    markRead().mark("/w/a", [A], ["c1"]); await flush(); render();
    expect(harness.toast.show).toHaveBeenCalledExactlyOnceWith(again);
    expect(doan.markAllRead).toHaveBeenCalledOnce();
    expect(markRead().saving("/w/a")).toBe(false);
  }
  expect(harness.toast.retry).not.toHaveBeenCalled();
});
// A canvas whose documents failed comes back with each document's judged version: a Retry, not "run it again".
test("a target left unread only for its documents keeps its Retry with their versions, beside the other targets'", async () => {
  await start();
  const docs = [{ path: ".doan/canvases/a.spec.md", hash: "d" }];
  doan.markAllRead = vi.fn(async () => ({ canvases: [{ path: A, docs }, { path: B, hash: "h" }], conversations: [] }));
  markRead().mark("/w/a", [A, B], []); await flush(); render();
  expect(harness.toast.show).not.toHaveBeenCalled();
  const attempt = harness.toast.retry.mock.calls[0]![4] as () => Promise<string | null>;
  doan.markAllRead = vi.fn(async () => ({ canvases: [], conversations: [] }));
  expect(await attempt()).toBeNull();
  expect(doan.markAllRead).toHaveBeenCalledExactlyOnceWith({ root: "/w/a", canvases: [{ path: A, docs }, { path: B, hash: "h" }], conversations: [] });
});
test("a Retry that gets no reply keeps its versioned targets for the next press", async () => {
  await start();
  doan.markAllRead = vi.fn(async () => ({ canvases: [{ path: B, hash: "h" }], conversations: [] }));
  markRead().mark("/w/a", [B], []); await flush(); render();
  const attempt = harness.toast.retry.mock.calls[0]![4] as () => Promise<string | null>;
  doan.markAllRead = vi.fn(() => Promise.reject(new Error("ipc")));
  expect(await attempt()).toBe("Couldn’t save all read marks.");
  doan.markAllRead = vi.fn(async () => ({ canvases: [], conversations: [] }));
  expect(await attempt()).toBeNull();
  expect(doan.markAllRead).toHaveBeenCalledExactlyOnceWith({ root: "/w/a", canvases: [{ path: B, hash: "h" }], conversations: [] });
});
test("Mark all as read shows nothing when every mark was saved or main refused the root", async () => {
  await start();
  for (const answer of [{ canvases: [], conversations: [] }, false]) {
    doan.markAllRead = vi.fn(async () => answer);
    markRead().mark("/w/a", [A], []); await flush(); render();
  }
  expect(harness.toast.retry).not.toHaveBeenCalled();
  expect(harness.toast.show).not.toHaveBeenCalled();
});

// The canvas toolbar's Export runs the row menu's export on the open canvas, with the row menu's reasons.
type Exporter = { reason: string | null; onExport(button: HTMLElement): void };
const exporter = () => (all(tree).find(element => typeof element.type === "function" && element.type.name === "CanvasPane")!.props as { exporter: Exporter }).exporter;

test("the toolbar's Export exports the open canvas through the row menu's path, and its reason follows that canvas", async () => {
  await start();
  show(row());
  expect(exporter().reason).toBeNull();
  const answer = deferred<unknown>();
  doan.exportCanvas = vi.fn(() => answer.promise);
  exporter().onExport(button([])); render();
  expect(doan.exportCanvas).toHaveBeenCalledWith("/w/a", A);
  listeners.exportRunning!({ root: "/w/a", path: B } as never); render();
  expect(exporter().reason).toBeNull();
  listeners.exportRunning!({ root: "/w/a", path: A } as never); render();
  expect(exporter().reason).toBe("Exporting");
  expect(sidebar().canvasMenu.exporting("/w/a", A)).toBe(true);
  answer.resolve({ kind: "cancelled" }); await flush(); render();
  expect(exporter().reason).toBeNull();
  harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: A, row: { ...row(), error: { code: "unreadable", message: "x" } } }, shown: A }); render();
  expect(exporter().reason).toBe("Can’t read this canvas.");
  harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: A, row: row() }, shown: null, unlisted: true }); render();
  expect(exporter().reason).toBe("This page is not a listed canvas.");
  harness.setState!(initialCanvasState()); render();
  expect(exporter().reason).toBe("Export isn’t available while the canvas can’t be shown.");
  doan.exportCanvas!.mockClear();
  exporter().onExport(button([])); render();
  expect(doan.exportCanvas).not.toHaveBeenCalled();
});

test("focus that fell to the page while the save panel was open goes back to Export, once", async () => {
  for (const close of ["running", "reply"] as const) {
    reset();
    await start();
    show(row());
    const answer = deferred<unknown>();
    doan.exportCanvas = vi.fn(() => answer.promise);
    const focused: string[] = [];
    (document as { activeElement: unknown }).activeElement = document.body;
    exporter().onExport(button(focused)); render();
    if (close === "running") listeners.exportRunning!({ root: "/w/a", path: A } as never);
    else answer.resolve({ kind: "cancelled" });
    await flush(); render();
    expect(focused, close).toEqual(["a menu"]);
    answer.resolve({ kind: "exported", external: 0, reveal: "r" }); await flush(); render();
    expect(focused, close).toEqual(["a menu"]);
  }
  // Focus the person moved elsewhere stays there.
  reset();
  await start();
  show(row());
  doan.exportCanvas = vi.fn(async () => ({ kind: "cancelled" }));
  const focused: string[] = [];
  (document as { activeElement: unknown }).activeElement = { name: "the frame drawer" };
  exporter().onExport(button(focused)); await flush(); render();
  expect(focused).toEqual([]);
});

// The row menu's Add to message: the chip goes to the current screen's composer (canvas panel, Overview) at its caret;
// App hands back the composer's focus for the menu to run once it has closed.
describe("Add to message", () => {
  const anchor = { canvas: { path: B, id: "b" } };
  const added = () => ({ ...row(B), id: "b" });
  const chipAdd = () => (sidebar() as unknown as { chipDrag: { add(root: string, row: CanvasRow): (() => void) | null } }).chipDrag.add;
  const composer = (root = "/w/a", refuse: string | null = null, result: "inserted" | "limit" = "inserted") =>
    ({ root, canvas: null, canTake: vi.fn(() => refuse), canTakeMany: vi.fn(() => refuse), insert: vi.fn(() => result), dropPointerChips: vi.fn(() => result), focus: vi.fn() });
  let offs: (() => void)[] = [];
  const register = (place: "canvas" | "overview", made: ReturnType<typeof composer>) => { offs.push(registerChipComposer(place, made)); render(); return made; };
  afterEach(() => { for (const off of offs) off(); offs = []; });

  test("on a canvas page the canvas panel's composer takes the chip at its caret, and its focus is handed back", async () => {
    await start(); show(row());
    const overview = register("overview", composer());
    const panel = register("canvas", composer());
    const focus = chipAdd()("/w/a", added());
    expect(panel.insert).toHaveBeenCalledWith(anchor);
    expect(overview.insert).not.toHaveBeenCalled();
    expect(panel.focus).not.toHaveBeenCalled();
    focus!();
    expect(panel.focus).toHaveBeenCalledOnce();
  });

  test("a folded canvas panel unfolds for the chip", async () => {
    await start({ ...workspace, rightPanel: { open: false } }); show(row());
    const conv = () => all(tree).find(element => "data-conv" in element.props)!.props["data-conv"];
    expect(conv()).toBe("collapsed");
    const panel = register("canvas", composer());
    const focus = chipAdd()("/w/a", added()); render();
    expect(panel.insert).toHaveBeenCalledWith(anchor);
    expect(conv()).toBeUndefined();
    focus!();
    expect(panel.focus).toHaveBeenCalledOnce();
  });

  test("on the Overview the Overview's composer takes the chip", async () => {
    await start({ screen: "workspace", root: "/w/a", expanded: {}, lastByRoot: {} });
    const panel = register("canvas", composer());
    const overview = register("overview", composer());
    expect(chipAdd()("/w/a", added())).not.toBeNull();
    expect(overview.insert).toHaveBeenCalledWith(anchor);
    expect(panel.insert).not.toHaveBeenCalled();
  });

  test("a full composer still gets focus, where its own limit line shows", async () => {
    await start(); show(row());
    const panel = register("canvas", composer("/w/a", null, "limit"));
    chipAdd()("/w/a", added())!();
    expect(panel.focus).toHaveBeenCalledOnce();
  });

  test("a composer that refuses, one of another root, or none at all takes nothing and no focus", async () => {
    await start(); show(row());
    expect(chipAdd()("/w/a", added())).toBeNull();
    const refusing = register("canvas", composer("/w/a", "Finish typing first."));
    expect(chipAdd()("/w/a", added())).toBeNull();
    expect(refusing.insert).not.toHaveBeenCalled();
    const other = register("canvas", composer("/w/other"));
    expect(chipAdd()("/w/a", added())).toBeNull();
    expect(other.insert).not.toHaveBeenCalled();
  });
});
