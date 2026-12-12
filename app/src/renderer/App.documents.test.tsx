import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CanvasRow, DocRow } from "../main/view";
import type { PreferencesSnapshot } from "../main/preferences";

// The documents panel on the canvas page: Show documents and ⇧⌘D, what it shows and remembers, Hide UI, doan open --doc
// and the app control actions. Hooks run as plain state.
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
    useSyncExternalStore: <T,>(_subscribe: unknown, get: () => T) => get(),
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
      self.canvasTouch = vi.fn(() => () => {});
      self.controlFacts = vi.fn(() => null);
      self.openCanvas = vi.fn((_root: string, _row: unknown, _at: unknown, options?: { opened?: () => void }) => options?.opened?.());
      harness.controller = self;
    }
  },
}));
vi.mock("./thumbnails", () => ({ useThumbnailHub: () => null, useThumbnails: () => ({ thumbnails: new Map(), onVisible: vi.fn() }) }));

const { App } = await import("./App");
const { ShellSidebar } = await import("./ShellSidebar");
const { DocumentsPanel } = await import("./DocumentsPanel");
const { initialCanvasState } = await import("./CanvasController");

const rowA: CanvasRow = { path: ".doan/canvases/a.html", id: "a", url: "u-a" };
const PREFS: PreferencesSnapshot = { preferences: { v: 1, notifications: { enabled: true, approval: true, finished: true, failed: true }, newConversation: { provider: "codex" }, updates: { autoCheck: true }, canvas: { frameLabels: true } }, notice: null };
let listeners: Record<string, (...args: never[]) => void>;
let readUiState: (state: unknown) => void;
let doan: Record<string, ReturnType<typeof vi.fn>>;
let tree: ReactNode;

function reset() {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = [];
  listeners = {};
  harness.toast.show.mockClear();
  const on = (name: string) => vi.fn((listener: (...args: never[]) => void) => { listeners[name] = listener; return () => {}; });
  doan = {
    onFolders: on("folders"), onViewCommand: on("view"), onMenuCommand: on("menu"), onConversationEvent: on("conversation"), onConversationStage: on("stage"), onConversationTasks: on("tasks"), onConversationBoundary: on("boundary"), onConversationListChanged: on("conversationList"), listConversations: vi.fn(async () => []), readConversation: vi.fn(async () => ({ error: "not_found" })), onOpenAddProjects: on("openAddProjects"),
    onOpenSettingsPage: on("openSettingsPage"), onNotificationClick: on("notificationClick"),
    getPulling: vi.fn(async () => []), onPullChanged: vi.fn(() => () => {}), onWorkChanged: on("work"), onConversationWorkChanged: on("conversationWork"), getConversationWork: vi.fn(async () => []), onMcpConnectors: on("mcp"), onExportRunning: on("exportRunning"), onBoardExportRunning: on("boardExportRunning"), onPrototypeReveal: on("prototypeReveal"), onPrototypeLastUsed: on("prototypeLastUsed"), onFullScreen: on("fullScreen"), getWork: vi.fn(async () => []), onOpenLink: on("openLink"), onQuitting: vi.fn(() => () => {}), openLinksReady: vi.fn(async () => {}), onOpenRequest: on("openRequest"), onControlRequest: on("control"), onControlCancelled: vi.fn(() => () => {}), controlDecision: vi.fn(async () => {}), onConversationHandoff: on("handoff"), onFoldersRemoved: on("foldersRemoved"), answerOpenRequest: vi.fn(async () => {}),
    homeDirectory: vi.fn(async () => "/Users/ada"), startOnboardingSession: vi.fn(async () => ({ ok: true, result: { sessionId: "s", completed: true } })), readBuddyIntro: vi.fn(async () => false),
    readUiState: vi.fn(() => new Promise(resolve => { readUiState = resolve; })), saveUiState: vi.fn(async () => true), setSidebarState: vi.fn(async () => {}), setMenuState: vi.fn(async () => {}),
    readPreferences: vi.fn(async () => PREFS), savePreferences: vi.fn(async () => null),
    readShellActivity: vi.fn(async () => []), setSelection: vi.fn(async () => {}), documentShown: vi.fn(async () => {}), showCanvas: vi.fn(async () => true), retryReadState: vi.fn(async () => null), onReadStateProblem: vi.fn(() => () => {}), onFoldersSaveFailed: vi.fn(() => () => {}), openSettings: vi.fn(async () => true),
    inspect: vi.fn(() => new Promise(() => {})),
  };
  vi.stubGlobal("window", { doan, addEventListener: vi.fn(), removeEventListener: vi.fn() });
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

const LAYOUT = { type: "layout", href: "u-a", height: 100, viewport: 100, frames: [{ id: "cart", x: 0, y: 0, width: 10, height: 10 }], truncated: false };
const SPEC: DocRow = { path: ".doan/canvases/a.spec.md", title: "Checkout spec", url: "http://127.0.0.1/t/x/_doan/doc/k/a.spec.md", rev: 0 };
const PAY: DocRow = { path: ".doan/canvases/a.pay.md", title: "Payment errors", url: "http://127.0.0.1/t/x/_doan/doc/k/a.pay.md", rev: 0 };
const rowB: CanvasRow = { path: ".doan/canvases/b.html", id: "b", url: "u-b" };
const listing = (docs: DocRow[] | undefined) => [{ path: "/w/a", kind: "list", servedRev: 0, canvases: [{ ...rowA, ...(docs ? { docs } : {}) }, rowB] }] as never;

async function canvasPage(docs: DocRow[] | undefined = [SPEC, PAY]) {
  render();
  readUiState({ screen: "home", expanded: {}, lastByRoot: {}, home: {} }); await Promise.resolve(); await Promise.resolve(); render();
  listeners.folders!(listing(docs)); render();
  find<{ worktree(root: string): void }>(ShellSidebar)[0]!.props.worktree("/w/a"); render();
  harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: rowA.path, row: rowA }, shown: rowA.path, status: null, layout: LAYOUT });
  render();
  for (let i = 0; i < 4; i++) await Promise.resolve();
  render();
}
type PanelProps = Parameters<typeof DocumentsPanel>[0];
const panel = () => find<PanelProps>(DocumentsPanel)[0]?.props;
const pane = () => all(tree).find(element => "viewport" in element.props)!.props as { documents: { open: boolean; show(): void; changed?: boolean } | null };
const menu = (name: string) => { listeners.menu!(name as never); render(); };
const lastMenu = () => doan.setMenuState!.mock.calls.at(-1)![0] as Record<string, unknown>;
const lastShown = () => doan.documentShown!.mock.calls.at(-1)![0] as unknown;
async function control(action: Record<string, unknown>) {
  // Main admits the request at its begin phase; the renderer then applies it.
  doan.controlDecision!.mockReset().mockImplementation(async () => true);
  listeners.control!({ id: "op", nonce: "n", action } as never); render();
  for (let i = 0; i < 3; i++) { await Promise.resolve(); render(); }
  return doan.controlDecision!.mock.calls.map(call => call[0] as { phase: string; status: string; data?: unknown }).find(call => call.phase === "complete");
}

test("a canvas with documents gets Show documents, folded until the person opens it; a canvas without has neither", async () => {
  await canvasPage();
  expect(pane().documents).toEqual({ open: false, show: expect.any(Function) });
  expect(panel()?.open).toBe(false);
  expect(lastMenu()).toMatchObject({ documentsAvailable: true });
  expect(lastMenu()).not.toHaveProperty("documentsOpen");
  // Folded: main hears the canvas with no document.
  expect(lastShown()).toEqual({ root: "/w/a", canvas: rowA.path, doc: null });
  listeners.folders!(listing(undefined)); render();
  expect(pane().documents).toBeNull();
  expect(panel()).toBeUndefined();
  expect(lastMenu()).not.toHaveProperty("documentsAvailable");
});

test("⇧⌘D shows the first document and saves the panel open for every canvas; again folds it", async () => {
  await canvasPage();
  menu("toggleDocuments");
  expect(panel()).toMatchObject({ open: true, shown: SPEC, docs: [SPEC, PAY] });
  expect(pane().documents?.open).toBe(true);
  expect(lastMenu()).toMatchObject({ documentsAvailable: true, documentsOpen: true });
  expect(lastShown()).toEqual({ root: "/w/a", canvas: rowA.path, doc: SPEC.path });
  expect(doan.saveUiState!.mock.calls.at(-1)![0]).toMatchObject({ documents: { open: true } });
  menu("toggleDocuments");
  expect(panel()?.open).toBe(false);
  expect(lastShown()).toEqual({ root: "/w/a", canvas: rowA.path, doc: null });
});

// Show documents goes away as the panel opens: focus on it moves to Hide documents, as with Show UI; elsewhere it stays.
test("⇧⌘D with focus on Show documents moves it to Hide documents; focus elsewhere stays", async () => {
  await canvasPage();
  const showButton = Object.assign(new HTMLElement(), { closest: (selector: string) => selector.includes('[data-panel-target="documents"]') ? {} : null });
  const hide = { focus: vi.fn() };
  const querySelector = vi.fn((selector: string) => selector === ".doan-docs-panel .doan-panel-hide" ? hide : null);
  vi.stubGlobal("document", { ...document, activeElement: showButton, querySelector });
  menu("toggleDocuments");
  expect(panel()?.open).toBe(true);
  expect(hide.focus).toHaveBeenCalledTimes(1);
  menu("toggleDocuments");
  vi.stubGlobal("document", { ...document, activeElement: Object.assign(new HTMLElement(), { closest: () => null }), querySelector });
  menu("toggleDocuments");
  expect(panel()?.open).toBe(true);
  expect(hide.focus).toHaveBeenCalledTimes(1);
});

test("the chosen document is remembered for the canvas by path, whatever the order", async () => {
  await canvasPage();
  menu("toggleDocuments");
  panel()!.onChoose(PAY.path); render();
  expect(panel()?.shown).toBe(PAY);
  listeners.folders!(listing([PAY, SPEC])); render();
  expect(panel()?.shown.path).toBe(PAY.path);
  expect(harness.toast.show).not.toHaveBeenCalled();
});

test("the shown document leaving the tags: the toast names it and the next one shows; the last one leaving closes the panel and keeps it saved open", async () => {
  await canvasPage();
  menu("toggleDocuments");
  listeners.folders!(listing([PAY])); render();
  expect(harness.toast.show).toHaveBeenCalledWith("Checkout spec is no longer bound to this canvas.");
  expect(panel()?.shown.path).toBe(PAY.path);
  listeners.folders!(listing([])); render();
  expect(harness.toast.show).toHaveBeenLastCalledWith("Payment errors is no longer bound to this canvas.");
  expect(panel()).toBeUndefined();
  expect(pane().documents).toBeNull();
  expect(doan.saveUiState!.mock.calls.at(-1)![0]).toMatchObject({ documents: { open: true } });
});

test("Hide UI folds the documents panel with the other columns and Show UI brings it back", async () => {
  await canvasPage();
  menu("toggleDocuments");
  menu("toggleSidebar");
  menu("toggleUi");
  expect(panel()?.open).toBe(false);
  expect(lastMenu()).toMatchObject({ uiHidden: true });
  menu("toggleUi");
  expect(panel()?.open).toBe(true);
});

test("doan open --doc unfolds the panel on that document and answers shown; a document the listing does not bind answers missing", async () => {
  await canvasPage();
  listeners.openRequest!({ id: "o1", root: "/w/a", canvas: rowA.path, doc: PAY.path, expires: Date.now() + 5_000 } as never); render();
  expect(doan.answerOpenRequest).toHaveBeenLastCalledWith({ id: "o1", kind: "opened", frame: "none", doc: "shown" });
  harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: rowA.path, row: rowA }, shown: rowA.path, status: null, layout: LAYOUT }); render();
  expect(panel()).toMatchObject({ open: true, shown: PAY });
  listeners.openRequest!({ id: "o2", root: "/w/a", canvas: rowA.path, doc: ".doan/canvases/gone.md", expires: Date.now() + 5_000 } as never); render();
  expect(doan.answerOpenRequest).toHaveBeenLastCalledWith({ id: "o2", kind: "opened", frame: "none", doc: "missing" });
});

test("doan_get_view reports the documents panel and its document; doan_change_panels shows a bound document and refuses another", async () => {
  await canvasPage();
  const folded = await control({ kind: "read_view" });
  expect(folded?.data).toMatchObject({ panels: { documents: false }, doc: null });
  expect(await control({ kind: "panels", doc: { root: "/w/a", path: ".doan/canvases/gone.md" } })).toMatchObject({ status: "blocked", data: { reason: "doc_not_attached" } });
  expect(panel()?.open).toBe(false);
  expect(await control({ kind: "panels", doc: { root: "/w/a", path: PAY.path } })).toMatchObject({ status: "completed" });
  expect(panel()).toMatchObject({ open: true, shown: PAY });
  expect((await control({ kind: "read_view" }))?.data).toMatchObject({ panels: { documents: true }, doc: { path: PAY.path, title: PAY.title } });
  expect(await control({ kind: "panels", documents: false })).toMatchObject({ status: "completed" });
  expect(panel()?.open).toBe(false);
});

test("doan_change_panels on a canvas without documents refuses to unfold the panel", async () => {
  await canvasPage([]);
  expect(await control({ kind: "panels", documents: true })).toMatchObject({ status: "blocked", data: { reason: "doc_not_attached" } });
});

test("a remembered document that left while another canvas was shown hands over without a toast", async () => {
  await canvasPage();
  menu("toggleDocuments");
  panel()!.onChoose(PAY.path); render();
  const rowBDocs = { ...rowB, docs: [SPEC] };
  const both = (docsA: DocRow[]) => [{ path: "/w/a", kind: "list", servedRev: 0, canvases: [{ ...rowA, docs: docsA }, rowBDocs] }] as never;
  listeners.folders!(both([SPEC, PAY])); render();
  harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: rowB.path, row: rowBDocs }, shown: rowB.path, status: null, layout: LAYOUT }); render();
  listeners.folders!(both([SPEC])); render();
  harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: rowA.path, row: rowA }, shown: rowA.path, status: null, layout: LAYOUT }); render();
  expect(panel()?.shown.path).toBe(SPEC.path);
  expect(harness.toast.show).not.toHaveBeenCalled();
});

test("the documents column is out of reach under the problem overlay", async () => {
  await canvasPage();
  menu("toggleDocuments");
  expect(panel()?.covered).toBe(false);
  // A source repository gone missing puts the problem overlay over the canvas page, the documents column included.
  listeners.folders!([{ path: "/w/a", kind: "list", servedRev: 0, sources: [{ remote: "acme/web", state: "missing", scope: [] }], canvases: [{ ...rowA, docs: [SPEC, PAY] }, rowB] }] as never); render();
  expect(panel()?.covered).toBe(true);
});

test("a canvas on screen getting its first document shows Show documents only, even with the panel saved open", async () => {
  await canvasPage();
  menu("toggleDocuments");
  // The agent removes the last document, then binds one again.
  listeners.folders!(listing([])); render();
  listeners.folders!(listing([PAY])); render();
  expect(panel()?.open).toBe(false);
  expect(pane().documents).toEqual({ open: false, show: expect.any(Function) });
  expect(lastShown()).toEqual({ root: "/w/a", canvas: rowA.path, doc: null });
  expect(doan.saveUiState!.mock.calls.at(-1)![0]).toMatchObject({ documents: { open: true } });
  // Show documents unfolds it on this canvas, the saved value already open.
  pane().documents!.show(); render();
  expect(panel()).toMatchObject({ open: true, shown: PAY });
});

test("another canvas that already has documents opens the panel as saved", async () => {
  await canvasPage();
  menu("toggleDocuments");
  const rowBDocs = { ...rowB, docs: [SPEC] };
  listeners.folders!([{ path: "/w/a", kind: "list", servedRev: 0, canvases: [{ ...rowA, docs: [SPEC, PAY] }, rowBDocs] }] as never); render();
  harness.setState!({ ...initialCanvasState(), open: { folder: "/w/a", canvas: rowB.path, row: rowBDocs }, shown: rowB.path, status: null, layout: LAYOUT }); render();
  expect(panel()).toMatchObject({ open: true, shown: SPEC });
});

test("doan_change_panels on a canvas without documents refuses folding or resizing the panel too", async () => {
  await canvasPage([]);
  expect(await control({ kind: "panels", documents: false })).toMatchObject({ status: "blocked", data: { reason: "doc_not_attached" } });
  expect(await control({ kind: "panels", documentsWidth: 400 })).toMatchObject({ status: "blocked", data: { reason: "doc_not_attached" } });
});

// Stage 2 find: ⌘F searches the area touched last; Find in document always searches the document. One bar at a time.
const FindBarType = (await import("./FindBar")).FindBar;
const boardBar = () => (all(tree).find(element => "viewport" in element.props)!.props as { findBar: ReactElement<{ target: string }> | null }).findBar;
const docBar = () => (panel()?.findBar ?? null) as ReactElement<{ target: string }> | null;

test("⌘F finds on the board until the documents panel is touched, then in the document; touching the board takes it back", async () => {
  await canvasPage();
  menu("toggleDocuments");
  menu("find");
  expect(boardBar()?.type).toBe(FindBarType);
  expect(boardBar()?.props.target).toBe("canvas");
  expect(docBar()).toBeNull();
  expect(panel()!.findOpen).toBe(false);
  panel()!.onTouch(); render();
  menu("find");
  expect(boardBar()).toBeNull();
  expect(docBar()?.props.target).toBe("document");
  expect(panel()!.findOpen).toBe(true);
  // A press or a wheel on the board (the canvas's own messages) makes it the board again.
  const press = harness.controller!.canvasTouch!.mock.calls.at(-1)![0] as () => void;
  press(); render();
  menu("find");
  expect(boardBar()?.props.target).toBe("canvas");
  expect(docBar()).toBeNull();
});

test("Find in document opens the document's bar whatever was touched, and a second press closes it", async () => {
  await canvasPage();
  menu("toggleDocuments");
  panel()!.onFind(); render();
  expect(docBar()?.props.target).toBe("document");
  expect(boardBar()).toBeNull();
  panel()!.onFind(); render();
  expect(docBar()).toBeNull();
});

test("Esc in the document closes its bar first, then sends focus to the board", async () => {
  await canvasPage();
  menu("toggleDocuments");
  panel()!.onFind(); render();
  const focus = vi.fn();
  const pane = all(tree).find(element => "viewport" in element.props)!.props as { viewport: { current: { focus?: () => void } } };
  pane.viewport.current.focus = focus;
  panel()!.onEscape(); render();
  expect(docBar()).toBeNull();
  expect(focus).not.toHaveBeenCalled();
  panel()!.onEscape(); render();
  expect(focus).toHaveBeenCalled();
});

test("⌘F with the documents panel folded finds on the board even after the document was touched", async () => {
  await canvasPage();
  menu("toggleDocuments");
  panel()!.onTouch(); render();
  menu("toggleDocuments");
  menu("find");
  expect(boardBar()?.props.target).toBe("canvas");
});

// A problem document has no page to search: ⌘F goes to the board, and a bar already open on the document closes.
const PROBLEM: DocRow = { path: SPEC.path, title: SPEC.title, problem: "missing" };

test("⌘F finds on the board when the shown document is a problem with no page, even after it was touched", async () => {
  await canvasPage([PROBLEM, PAY]);
  menu("toggleDocuments");
  panel()!.onTouch(); render();
  menu("find");
  expect(boardBar()?.props.target).toBe("canvas");
  expect(docBar()).toBeNull();
});

// A page that read the file but draws nothing (too large, not text, failed) counts as a problem document.
test("⌘F finds on the board when the shown document's page draws nothing, and an open document bar closes", async () => {
  await canvasPage();
  menu("toggleDocuments");
  panel()!.onFind(); render();
  expect(docBar()?.props.target).toBe("document");
  (pane() as unknown as { viewport: { current: { focus?: () => void } } }).viewport.current.focus = vi.fn();
  panel()!.onFindable(false); render();
  expect(docBar()).toBeNull();
  panel()!.onTouch(); render();
  menu("find");
  expect(boardBar()?.props.target).toBe("canvas");
  expect(docBar()).toBeNull();
});

test("the document's bar closes when its document turns into a problem, and focus goes to the board", async () => {
  await canvasPage();
  menu("toggleDocuments");
  panel()!.onFind(); render();
  expect(docBar()?.props.target).toBe("document");
  const focus = vi.fn();
  (pane() as unknown as { viewport: { current: { focus?: () => void } } }).viewport.current.focus = focus;
  vi.stubGlobal("document", { ...document, activeElement: document.body });
  listeners.folders!(listing([PROBLEM, PAY])); render();
  expect(docBar()).toBeNull();
  expect(boardBar()).toBeNull();
  expect(panel()!.findOpen).toBe(false);
  expect(focus).toHaveBeenCalledTimes(1);
});

test("a document turning into a problem leaves focus alone when it was somewhere else", async () => {
  await canvasPage();
  menu("toggleDocuments");
  panel()!.onFind(); render();
  const focus = vi.fn();
  (pane() as unknown as { viewport: { current: { focus?: () => void } } }).viewport.current.focus = focus;
  vi.stubGlobal("document", { ...document, activeElement: {} });
  listeners.folders!(listing([PROBLEM, PAY])); render();
  expect(docBar()).toBeNull();
  expect(focus).not.toHaveBeenCalled();
});

// Stage 2 marks: Show documents carries a document's change and shows the first changed document in doan:doc order.
test("Show documents with a changed document is badged and shows the first changed one in meta order", async () => {
  const NOTES: DocRow = { path: ".doan/canvases/a.notes.md", title: "Notes", url: "http://127.0.0.1/t/x/_doan/doc/k/a.notes.md", rev: 0 };
  await canvasPage([SPEC, { ...PAY, unseen: "new" }, { ...NOTES, unseen: "changed" }]);
  expect(pane().documents).toEqual({ open: false, show: expect.any(Function), changed: true });
  pane().documents!.show(); render();
  expect(panel()!.open).toBe(true);
  expect(panel()!.shown.path).toBe(PAY.path);
});

test("Show documents without a changed document keeps the remembered one", async () => {
  await canvasPage([SPEC, PAY]);
  pane().documents!.show(); render();
  expect(panel()!.shown.path).toBe(SPEC.path);
  expect(pane().documents).toEqual({ open: true, show: expect.any(Function) });
});

// The window's own keydown sees the menu's ⌘F before the accelerator runs: a shortcut is no touch of the board.
// The find area's listeners are the window's passive capture ones.
const windowListener = (name: string) => (window.addEventListener as unknown as ReturnType<typeof vi.fn>).mock.calls
  .filter(call => call[0] === name && (call[2] as { capture?: boolean; passive?: boolean } | undefined)?.passive === true && (call[2] as { capture?: boolean }).capture === true).at(-1)![1] as (event: object) => void;

test("the ⌘F keypress outside the documents column leaves the document as the area touched last", async () => {
  await canvasPage();
  menu("toggleDocuments");
  panel()!.onTouch(); render();
  windowListener("keydown")({ target: {}, key: "f", metaKey: true, ctrlKey: false });
  windowListener("keydown")({ target: {}, key: "f", metaKey: false, ctrlKey: true });
  menu("find");
  expect(docBar()?.props.target).toBe("document");
  // A plain key outside the column is a touch of the board.
  windowListener("keydown")({ target: {}, key: "a", metaKey: false, ctrlKey: false });
  menu("find");
  expect(boardBar()?.props.target).toBe("canvas");
});

// Showing a problem document clears nothing, so it neither badges Show documents nor takes its press.
test("Show documents' badge and jump count only documents whose dot showing clears", async () => {
  const GONE: DocRow = { path: ".doan/canvases/a.gone.md", title: "Gone", problem: "missing", unseen: "new" };
  await canvasPage([SPEC, GONE]);
  expect(pane().documents).toEqual({ open: false, show: expect.any(Function) });
  pane().documents!.show(); render();
  expect(panel()!.shown.path).toBe(SPEC.path);
});
