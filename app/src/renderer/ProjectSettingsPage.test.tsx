import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  states: [] as unknown[], refs: [] as { current: unknown }[], effects: [] as ({ deps: unknown[] | undefined; cleanup?: () => void } | undefined)[],
  pending: [] as (() => void)[], callbacks: [] as { callback: unknown; deps: unknown[] }[], callbackCursor: 0, cursor: 0, refCursor: 0, effectCursor: 0,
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
    useId: () => "id",
    useState: (initial: unknown) => {
      const index = hooks.cursor++;
      if (!(index in hooks.states)) hooks.states[index] = typeof initial === "function" ? (initial as () => unknown)() : initial;
      return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? (next as (value: unknown) => unknown)(hooks.states[index]) : next; }];
    },
    useReducer: () => [0, () => {}],
    useRef: (value: unknown) => { const index = hooks.refCursor++; if (!(index in hooks.refs)) hooks.refs[index] = { current: value }; return hooks.refs[index]; },
    useEffect: effect, useLayoutEffect: effect,
    useMemo: <T,>(factory: () => T) => factory(),
    useCallback: (callback: unknown, deps: unknown[]) => {
      const index = hooks.callbackCursor++, previous = hooks.callbacks[index];
      if (previous && deps.length === previous.deps.length && deps.every((value, at) => Object.is(value, previous.deps[at]))) return previous.callback;
      hooks.callbacks[index] = { callback, deps }; return callback;
    },
  };
});
// A portal renders in place here, so the header actions it places are in the tree.
vi.mock("react-dom", async original => ({ ...await original<typeof import("react-dom")>(), createPortal: (children: ReactNode) => children }));
const copied = vi.hoisted(() => ({ text: [] as string[], ok: true }));
vi.mock("./copyText", () => ({ copyText: (text: string) => { copied.text.push(text); return copied.ok; } }));

function all(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...Object.values(node.props).flatMap(value => Array.isArray(value) || isValidElement(value) ? all(value as ReactNode) : [])];
}
const words = (node: unknown): string => Array.isArray(node) ? node.map(words).join("") : typeof node === "string" || typeof node === "number" ? String(node) : isValidElement<Record<string, unknown>>(node) ? words(node.props.children) : "";
let tree: ReactNode;
function run(make: () => ReactNode): ReactNode {
  hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.callbackCursor = 0; hooks.pending = [];
  tree = make();
  for (const effect of hooks.pending) effect();
  return tree;
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const unmount = () => { for (const slot of hooks.effects) slot?.cleanup?.(); };
const button = (label: string) => { const found = all(tree).find(element => element.type === "button" && (element.props["aria-label"] === label || words(element.props.children) === label)); if (!found) throw new Error(`no button ${label}`); return found; };
const click = (label: string) => (button(label).props.onClick as () => void)();
const text = () => words(all(tree).filter(element => typeof element.type === "string").map(element => element.props.children));
function resetHooks() { hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = []; hooks.callbacks = []; }

const { ProjectSettingsPage } = await import("./ProjectSettingsPage");
const { DropdownMenu } = await import("radix-ui");
const { File: FileIcon, Folder: FolderIcon } = await import("lucide-react");
const { SettingsDialog } = await import("./SettingsDialog");
const { AlertIcon } = await import("./AlertIcon");
import type { FolderEntry } from "../main/view";

const ROOT = "/Users/alex/code/acme-web";
const listed = (path = ROOT): FolderEntry => ({ path, kind: "list", servedRev: 0, canvases: [], git: { common: `${ROOT}/.git`, main: ROOT, branch: "main", worktrees: [] } });
const missing = (path = ROOT): FolderEntry => ({ path, kind: "notFound" });
const uninitialized = (path = ROOT): FolderEntry => ({ path, kind: "uninitialized" });
const configError = (message = "unexpected token } at line 4"): FolderEntry => ({ path: ROOT, kind: "error", message, config: `${ROOT}/.doan/config.json` });
const cliError = (): FolderEntry => ({ path: ROOT, kind: "cliError", reason: "timeout" });
const loading = (): FolderEntry => ({ path: ROOT, kind: "loading" });
const CONFIG = { kind: "config", root: ROOT, tokenCss: "src/styles/tokens.css", serve: ["src/components/ui", "public/fonts"], changed: false };
let doan: Record<string, ReturnType<typeof vi.fn>>;
let props: Parameters<typeof ProjectSettingsPage>[0];
beforeEach(() => {
  resetHooks();
  doan = {
    startConfigSession: vi.fn(async () => {}), endConfigSession: vi.fn(async () => {}),
    readConfig: vi.fn(async (root: string) => ({ ...CONFIG, root })),
    chooseConfigPath: vi.fn(async () => ({ kind: "selected", choiceId: "ch1", path: "design/brand" })),
    writeConfig: vi.fn(async (request: { root: string }) => ({ ...CONFIG, root: request.root, serve: ["src/components/ui", "public/fonts", "design/brand"], changed: true })),
    revealProject: vi.fn(async () => {}),
  };
  vi.stubGlobal("window", { doan });
  vi.stubGlobal("document", { activeElement: null, body: {}, hasFocus: () => true, addEventListener: vi.fn(), removeEventListener: vi.fn(), querySelector: () => null, querySelectorAll: () => [] });
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => { callback(); return 0; });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("HTMLButtonElement", class {});
  props = {
    header: "HEADER", sidebar: "SIDEBAR", root: ROOT, entries: [listed()], reroot: null, origin: { screen: "home" }, homeDirectory: "/Users/alex", arrival: null,
    onState: vi.fn(), onGone: vi.fn(), onRerooted: vi.fn(), onAction: vi.fn(), onRemove: vi.fn(),
  };
});
afterEach(() => vi.unstubAllGlobals());
const render = (next: Partial<typeof props> = {}) => { props = { ...props, ...next }; return run(() => ProjectSettingsPage(props)); };
// The first render starts the session and the read; a second one shows what the read returned.
const open = async (next: Partial<typeof props> = {}) => { render(next); await flush(); render(); };
const heading = () => all(tree).find(element => element.type === "h1")!;
const confirmation = () => all(tree).find(element => element.type === SettingsDialog);
const hasButton = (label: string) => all(tree).some(element => element.type === "button" && (element.props["aria-label"] === label || words(element.props.children) === label));
const classes = (element: ReactElement<Record<string, unknown>>) => String(element.props.className ?? "").split(" ");
const byClass = (name: string) => all(tree).filter(element => classes(element).includes(name));
const notice = () => byClass("doan-notice")[0];
const onState = () => (props.onState as ReturnType<typeof vi.fn>).mock.calls.map(call => (call[0] as { locked: boolean }).locked);
const labels = () => all(tree).filter(element => element.type === "button").map(element => words(element.props.children));
// A button the page may focus later, standing in for the DOM node.
const node = (alive = true) => Object.assign(new HTMLButtonElement(), { focus: vi.fn(), isConnected: alive, disabled: false, closest: () => null });
const focusOn = (element: unknown) => Object.assign(document, { activeElement: element });
// The row (container) that holds both, found by walking the rendered tree.
const holds = (container: ReactElement<Record<string, unknown>>, label: string) => all(container.props.children as ReactNode).some(element => element.type === "button" && words(element.props.children) === label);
const section = (title: string) => all(tree).find(element => element.type === "section" && all(element.props.children as ReactNode).some(child => child.type === "h2" && words(child.props.children) === title))!;
const statusIn = (container: ReactElement<Record<string, unknown>>) => all(container.props.children as ReactNode).filter(element => classes(element).includes("settings-saved")).map(element => words(element.props.children));

test("a healthy worktree: header, Token CSS, Shared with canvases and Remove from Doan; no Root row and no Done; a config session spans the page", async () => {
  await open();
  expect(doan.startConfigSession).toHaveBeenCalledTimes(1);
  expect(doan.readConfig).toHaveBeenCalledWith(ROOT);
  expect(words(heading().props.children)).toContain("acme-web");
  expect(words(heading().props.children)).toContain("main");
  expect(text()).toContain("~/code/acme-web");
  expect(text()).toContain("in this worktree. Commit it so your team gets these settings.");
  for (const copy of ["Token CSS", "The stylesheet canvases link for tokens.", "src/styles/tokens.css", "Shared with canvases", "src/components/ui", "public/fonts",
    "Files canvases in this worktree can read, besides .doan/canvases/, .doan/ds/, .doan/assets/ and the token CSS.", "Remove from Doan",
    "Files and Git worktrees stay on disk."]) expect(text()).toContain(copy);
  expect(text()).not.toContain("Root");
  expect(hasButton("Done")).toBe(false);
  for (const label of ["Show in Finder", "Change", "Clear", "Add file or folder", "Remove from Doan", "Remove src/components/ui from Shared with canvases", "Remove public/fonts from Shared with canvases"]) expect(hasButton(label), label).toBe(true);
  expect(all(tree).filter(element => element.type === "main")).toHaveLength(1);
  expect(all(tree).find(element => element.type === "main")!.props.className).toBe("home-panel settings-panel doan-scroll");
  unmount();
  expect(doan.endConfigSession).toHaveBeenCalledTimes(1);
});

test("the header and the sidebar are the shell's, around the white body", async () => {
  await open();
  expect((tree as ReactElement<{ children: ReactNode[] }>).props.children.slice(0, 2)).toEqual(["HEADER", "SIDEBAR"]);
});

test("Reading: the title and the spinner line, Show in Finder, and neither sections nor Remove", async () => {
  doan.readConfig!.mockImplementation(() => new Promise(() => {}));
  render(); await flush(); render();
  expect(text()).toContain("Reading settings");
  expect(text()).not.toContain("in this worktree. Commit it");
  expect(hasButton("Show in Finder")).toBe(true);
  for (const label of ["Remove from Doan", "Change", "Add file or folder"]) expect(hasButton(label), label).toBe(false);
  expect(byClass("project-settings-loading")[0]!.props.role).toBe("status");
  unmount();
});

test("Read failed: one error notice with main's reason and Retry, only the path in the header, and Remove from Doan stays", async () => {
  doan.readConfig!.mockResolvedValue({ kind: "error", message: "open ~/code/acme-web/.doan/config.json: permission denied" });
  await open();
  expect(byClass("doan-notice")).toHaveLength(1);
  expect(classes(notice()!)).toContain("error");
  expect(text()).toContain("Couldn’t read this worktree’s settings.");
  expect(words(byClass("project-settings-notice-reason")[0]!.props.children)).toBe("open ~/code/acme-web/.doan/config.json: permission denied");
  expect(text()).not.toContain("in this worktree. Commit it");
  expect(hasButton("Retry")).toBe(true);
  expect(hasButton("Remove from Doan")).toBe(true);
  expect(hasButton("Show in Finder")).toBe(true);
  for (const label of ["Change", "Add file or folder"]) expect(hasButton(label), label).toBe(false);
  unmount();
});

test("Read failed: Retry reads the settings again here, without asking App", async () => {
  doan.readConfig!.mockResolvedValueOnce({ kind: "error", message: "busy" });
  await open();
  click("Retry"); await flush(); render();
  expect(doan.readConfig).toHaveBeenCalledTimes(2);
  expect(props.onAction).not.toHaveBeenCalled();
  expect(text()).toContain("src/styles/tokens.css");
  expect(byClass("doan-notice")).toHaveLength(0);
  unmount();
});

// A retry read keeps the failed notice drawn, so the pressed Retry stays mounted with focus, busy with the spinner inside;
// another failure leaves it in place.
test("Read failed: while Retry's read is out the notice stays and Retry is busy and aria-disabled; a press does nothing", async () => {
  doan.readConfig!.mockResolvedValueOnce({ kind: "error", message: "busy" });
  await open();
  let answer: (reply: unknown) => void = () => {};
  doan.readConfig!.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  click("Retry"); await flush(); render();
  expect(text()).toContain("Couldn’t read this worktree’s settings.");
  expect(text()).not.toContain("Reading settings");
  const retry = () => all(tree).find(element => element.type === "button" && words(element.props.children) === "Retry")!;
  expect(retry().props).toMatchObject({ "aria-disabled": true, "aria-busy": true, "data-ui-variant": "panel" });
  expect(retry().props.disabled).toBeFalsy();
  expect(all(retry().props.children as ReactNode).some(element => element.props.className === "doan-spinner")).toBe(true);
  click("Retry");
  expect(doan.readConfig).toHaveBeenCalledTimes(2);
  answer({ kind: "error", message: "still busy" });
  await flush(); render();
  expect(text()).toContain("Couldn’t read this worktree’s settings.");
  expect(words(byClass("project-settings-notice-reason")[0]!.props.children)).toBe("still busy");
  expect(retry().props["aria-busy"]).toBeUndefined();
  unmount();
});

test("No token CSS and nothing shared: the empty guidance with Choose, and Add file or folder alone", async () => {
  doan.readConfig!.mockResolvedValue({ kind: "config", root: ROOT, tokenCss: null, serve: [], changed: false });
  await open();
  expect(text()).toContain("No token CSS.");
  expect(text()).toContain("won’t flag hardcoded colors.");
  expect(hasButton("Choose")).toBe(true);
  for (const label of ["Change", "Clear"]) expect(hasButton(label), label).toBe(false);
  expect(labels().filter(label => label === "Remove")).toHaveLength(0);
  expect(hasButton("Add file or folder")).toBe(true);
  unmount();
});

// One row per problem kind.
const PROBLEM_TILES: [string, () => FolderEntry, string, string[], boolean][] = [
  ["Missing", missing, "Doan can’t find this folder, so its settings can’t be read or changed.", ["Locate"], false],
  ["Not set up", uninitialized, "This folder isn’t set up for Doan yet, so it has no settings to change.", ["Set up"], true],
  ["Config error", configError, "Doan couldn’t read this folder’s configuration, so its settings can’t be changed.", ["Retry", "Details"], true],
  ["CLI error", cliError, "Doan couldn’t read this folder, so its settings can’t be read or changed.", ["Retry", "Details"], true],
];
test.each(PROBLEM_TILES)("%s: one notice with its recovery, Remove from Doan below, Show in Finder only when the folder is there", async (_name, make, sentence, actions, finder) => {
  await open({ entries: [make()] });
  expect(byClass("doan-notice")).toHaveLength(1);
  expect(words(notice()!.props.children)).toContain(sentence);
  for (const action of actions) expect(hasButton(action), action).toBe(true);
  expect(hasButton("Remove from Doan")).toBe(true);
  expect(hasButton("Show in Finder")).toBe(finder);
  for (const label of ["Token CSS", "Shared with canvases"]) expect(text()).not.toContain(label);
  expect(text()).not.toContain("in this worktree. Commit it");
  expect(doan.readConfig).not.toHaveBeenCalled();
  unmount();
});

test("Still reading: only the spinner line under the header, with neither Show in Finder nor Remove", async () => {
  await open({ entries: [loading()] });
  expect(text()).toContain("Reading settings");
  for (const label of ["Show in Finder", "Remove from Doan"]) expect(hasButton(label), label).toBe(false);
  expect(byClass("doan-notice")).toHaveLength(0);
  expect(doan.readConfig).not.toHaveBeenCalled();
  unmount();
});

test("a worktree still loading is read once it becomes a list", async () => {
  await open({ entries: [loading()] });
  render({ entries: [listed()] }); await flush(); render();
  expect(doan.readConfig).toHaveBeenCalledWith(ROOT);
  expect(text()).toContain("src/styles/tokens.css");
  unmount();
});

test("no recovery label ends with an ellipsis, in any state", async () => {
  for (const make of [listed, missing, uninitialized, configError, cliError, loading]) {
    resetHooks();
    await open({ entries: [make()] });
    for (const label of labels()) expect(label, `${make.name}: ${label}`).not.toMatch(/…$/);
    unmount();
  }
});

test("recovery buttons hand App the action, the root and a place for feedback", async () => {
  await open({ entries: [missing()] });
  click("Locate");
  expect(props.onAction).toHaveBeenLastCalledWith("locate", ROOT, expect.any(Function));
  render({ entries: [uninitialized()] }); render();
  click("Set up");
  expect(props.onAction).toHaveBeenLastCalledWith("setUp", ROOT, expect.any(Function));
  render({ entries: [cliError()] }); render();
  click("Retry");
  expect(props.onAction).toHaveBeenLastCalledWith("retry", ROOT, expect.any(Function));
  unmount();
});

test("a refused Locate says why under the notice, as an alert", async () => {
  await open({ entries: [missing()] });
  click("Locate");
  const [, , feedback] = (props.onAction as ReturnType<typeof vi.fn>).mock.lastCall!;
  (feedback as (text: string) => void)("That folder belongs to another repository. Choose acme-web’s folder."); render();
  const alert = all(tree).find(element => element.props.role === "alert")!;
  expect(words(alert.props.children)).toBe("That folder belongs to another repository. Choose acme-web’s folder.");
  // The next attempt clears it.
  click("Locate"); render();
  expect(all(tree).some(element => element.props.role === "alert")).toBe(false);
  unmount();
});

test("Config error: Details opens the error under the notice and closes it again", async () => {
  await open({ entries: [configError("~/code/acme-web/.doan/config.json: unexpected token } at line 4, column 3")] });
  expect(button("Details").props["aria-expanded"]).toBe(false);
  expect(text()).not.toContain("unexpected token");
  click("Details"); render();
  expect(button("Details").props["aria-expanded"]).toBe(true);
  expect(text()).toContain("unexpected token } at line 4, column 3");
  expect(props.onAction).not.toHaveBeenCalled();
  click("Details"); render();
  expect(text()).not.toContain("unexpected token");
  unmount();
});

// The disclosure's label shows its state with ▸/▾, as ErrorDetails does; the name stays "Details".
test("Details shows ▸ while closed and ▾ while open, and is named Details", async () => {
  await open({ entries: [configError("~/code/acme-web/.doan/config.json: unexpected token } at line 4, column 3")] });
  expect(button("Details").props["aria-label"]).toBe("Details");
  expect(words(button("Details").props.children)).toBe("Details ▸");
  click("Details"); render();
  expect(words(button("Details").props.children)).toBe("Details ▾");
  expect(words(button("Retry").props.children)).toBe("Retry");
  unmount();
});

test("CLI error: Details opens the CLI's message under the notice as text and closes it again", async () => {
  const reason = "doan: <b>read</b> \u001b[31mfailed\u001b[0m\n  second line\r\nthird";
  await open({ entries: [{ path: ROOT, kind: "cliError", reason }] });
  expect(button("Details").props["aria-expanded"]).toBe(false);
  expect(text()).not.toContain("failed");
  click("Details"); render();
  expect(button("Details").props["aria-expanded"]).toBe(true);
  expect(text()).toContain(reason);
  // The block holds the reason itself, line breaks included, as one text child.
  const block = all(tree).find(element => element.type === "pre");
  expect(block?.props.className).toBe("project-settings-details selectable");
  expect(block?.props.children).toBe(reason);
  expect(props.onAction).not.toHaveBeenCalled();
  click("Details"); render();
  expect(text()).not.toContain("failed");
  unmount();
});

test("Show in Finder reveals the worktree; Remove from Doan asks App to remove it", async () => {
  await open();
  click("Show in Finder");
  expect(doan.revealProject).toHaveBeenCalledWith(ROOT);
  click("Remove from Doan");
  expect(props.onRemove).toHaveBeenCalledTimes(1);
  unmount();
});

test("Remove from Doan and Show in Finder stay usable while a write is pending", async () => {
  doan.writeConfig!.mockImplementationOnce(() => new Promise(() => {}));
  await open();
  click("Clear"); render();
  expect(button("Remove from Doan").props.disabled).toBeFalsy();
  expect(button("Show in Finder").props.disabled).toBeFalsy();
  unmount();
});

test("Change picks, writes the choice and shows Saved in the Token CSS row", async () => {
  let finish: (value: unknown) => void = () => {};
  doan.writeConfig!.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await open();
  click("Change"); await flush(); render();
  expect(doan.chooseConfigPath).toHaveBeenCalledWith(ROOT, "tokenCss");
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "setTokenCss", choiceId: "ch1" });
  expect(statusIn(section("Token CSS"))).toEqual(["Saving"]);
  expect(statusIn(section("Shared with canvases"))).toEqual([]);
  for (const label of ["Change", "Clear", "Add file or folder"]) expect(button(label).props.disabled, label).toBe(true);
  finish({ ...CONFIG, tokenCss: "src/styles/brand.css", changed: true }); await flush(); render();
  expect(statusIn(section("Token CSS"))).toEqual(["Saved"]);
  expect(statusIn(section("Shared with canvases"))).toEqual([]);
  unmount();
});

test("Clear writes at once and shows Saved in the Token CSS row", async () => {
  doan.writeConfig!.mockResolvedValue({ kind: "config", root: ROOT, tokenCss: null, serve: ["src/components/ui", "public/fonts"], changed: true });
  doan.readConfig!.mockResolvedValueOnce({ ...CONFIG }).mockResolvedValue({ kind: "config", root: ROOT, tokenCss: null, serve: ["src/components/ui", "public/fonts"], changed: false });
  await open();
  click("Clear"); await flush(); render();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "clearTokenCss" });
  expect(hasButton("Choose")).toBe(true);
  expect(statusIn(section("Token CSS"))).toEqual(["Saved"]);
  unmount();
});

test("a Token CSS pick outside the worktree fails under the Token CSS row, not under Shared", async () => {
  doan.writeConfig!.mockResolvedValue({ kind: "error", message: "src/vendor/theme.css is outside this worktree" });
  await open();
  click("Change"); await flush(); render();
  const alert = (container: ReactElement<Record<string, unknown>>) => all(container.props.children as ReactNode).filter(element => element.props.role === "alert").map(element => words(element.props.children));
  expect(alert(section("Token CSS"))).toEqual(["src/vendor/theme.css is outside this worktree. Choose a CSS file inside acme-web."]);
  expect(alert(section("Shared with canvases"))).toEqual([]);
  expect(statusIn(section("Token CSS"))).toEqual([]);
  unmount();
});

test("Add file or folder asks first over the page: the title names the path, Cancel writes nothing", async () => {
  await open();
  click("Add file or folder"); await flush(); render();
  expect(doan.chooseConfigPath).toHaveBeenCalledWith(ROOT, "serve");
  const dialog = confirmation()!;
  // The title shows the path as code; the dialog's accessible name is the plain sentence.
  expect(dialog.props).toMatchObject({ label: "Share design/brand with canvases?", verb: "Share" });
  expect(words(dialog.props.title)).toBe("Share design/brand with canvases?");
  expect(all(dialog.props.title as ReactNode).some(element => element.type === "code" && element.props.children === "design/brand")).toBe(true);
  expect(words(dialog.props.description)).toBe("Canvases in this worktree will be able to read design/brand.");
  expect(doan.writeConfig).not.toHaveBeenCalled();
  (dialog.props.answer as (allow: boolean) => void)(false); render();
  expect(confirmation()).toBeUndefined();
  expect(doan.writeConfig).not.toHaveBeenCalled();
  expect(button("Add file or folder").props.disabled).toBe(false);
  unmount();
});

test("the Share confirmation shows a picked path inside the worktree repo-relative and one outside absolute (main answers absolute paths)", async () => {
  await open();
  for (const [picked, shown] of [[`${ROOT}/design/brand`, "design/brand"], ["/Users/alex/code/design-kit", "/Users/alex/code/design-kit"]] as const) {
    doan.chooseConfigPath!.mockResolvedValueOnce({ kind: "selected", choiceId: "ch1", path: picked });
    click("Add file or folder"); await flush(); render();
    const dialog = confirmation()!;
    expect(dialog.props.label).toBe(`Share ${shown} with canvases?`);
    expect(words(dialog.props.title)).toBe(`Share ${shown} with canvases?`);
    expect(all(dialog.props.title as ReactNode).some(element => element.type === "code" && element.props.children === shown)).toBe(true);
    expect(words(dialog.props.description)).toBe(`Canvases in this worktree will be able to read ${shown}.`);
    (dialog.props.answer as (allow: boolean) => void)(false); render();
  }
  expect(doan.writeConfig).not.toHaveBeenCalled();
  unmount();
});

test("Share writes the path and Saved shows beside Add file or folder, not in Token CSS", async () => {
  let finish: (value: unknown) => void = () => {};
  doan.writeConfig!.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await open();
  click("Add file or folder"); await flush(); render();
  doan.readConfig!.mockResolvedValue({ ...CONFIG, serve: [...CONFIG.serve, "design/brand"] });
  (confirmation()!.props.answer as (allow: boolean) => void)(true); render();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "addServe", choiceId: "ch1" });
  const addRow = () => all(tree).find(element => classes(element).includes("doan-preference-row-trailing") && holds(element, "Add file or folder"))!;
  expect(statusIn(addRow())).toEqual(["Saving"]);
  expect(statusIn(section("Token CSS"))).toEqual([]);
  finish({ ...CONFIG, serve: [...CONFIG.serve, "design/brand"], changed: true }); await flush(); render();
  expect(statusIn(addRow())).toEqual(["Saved"]);
  expect(statusIn(section("Token CSS"))).toEqual([]);
  expect(text()).toContain("design/brand");
  unmount();
});

test("a refused Shared write fails under the list, and an unavailable pick asks to choose again", async () => {
  doan.writeConfig!.mockResolvedValue({ kind: "error", message: "../design-kit is outside this worktree" });
  await open();
  click("Add file or folder"); await flush(); render();
  (confirmation()!.props.answer as (allow: boolean) => void)(true); await flush(); render();
  const alerts = (container: ReactElement<Record<string, unknown>>) => all(container.props.children as ReactNode).filter(element => element.props.role === "alert").map(element => words(element.props.children));
  expect(alerts(section("Shared with canvases"))).toEqual(["../design-kit is outside this worktree. Choose a file or folder inside acme-web."]);
  expect(alerts(section("Token CSS"))).toEqual([]);
  doan.chooseConfigPath!.mockResolvedValueOnce({ kind: "unavailable" });
  click("Add file or folder"); await flush(); render();
  expect(alerts(section("Shared with canvases"))).toEqual(["This worktree changed. Choose again."]);
  expect(text()).not.toContain("Home");
  unmount();
});

test("Remove writes the path out of the list", async () => {
  await open();
  click("Remove public/fonts from Shared with canvases"); await flush(); render();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "removeServe", path: "public/fonts" });
  unmount();
});

test("the page is locked while it picks, confirms or writes, and released after", async () => {
  let pick: (value: unknown) => void = () => {}, finish: (value: unknown) => void = () => {};
  doan.chooseConfigPath!.mockImplementationOnce(() => new Promise(resolve => { pick = resolve; }));
  doan.writeConfig!.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await open();
  expect(onState()).toEqual([]);
  click("Add file or folder"); render();
  expect(onState()).toEqual([true]);
  pick({ kind: "selected", choiceId: "ch1", path: "design/brand" }); await flush(); render();
  expect(onState()).toEqual([true]);
  (confirmation()!.props.answer as (allow: boolean) => void)(true); render();
  expect(onState()).toEqual([true]);
  finish({ ...CONFIG, changed: true }); await flush(); render();
  expect(onState()).toEqual([true, false]);
  unmount();
});

test("a cancelled pick or a cancelled confirmation releases the lock", async () => {
  doan.chooseConfigPath!.mockResolvedValueOnce({ kind: "cancelled" });
  await open();
  click("Add file or folder"); render(); await flush(); render();
  expect(onState()).toEqual([true, false]);
  click("Add file or folder"); await flush(); render();
  (confirmation()!.props.answer as (allow: boolean) => void)(false); render();
  expect(onState()).toEqual([true, false, true, false]);
  unmount();
});

test("leaving the page while locked releases the lock", async () => {
  doan.writeConfig!.mockImplementationOnce(() => new Promise(() => {}));
  await open();
  click("Clear"); render();
  expect(onState()).toEqual([true]);
  unmount();
  expect(onState()).toEqual([true, false]);
});

test("Show in Finder and Remove from Doan are not locked, but every control that writes is while a pick runs", async () => {
  let pick: (value: unknown) => void = () => {};
  doan.chooseConfigPath!.mockImplementationOnce(() => new Promise(resolve => { pick = resolve; }));
  await open();
  click("Add file or folder"); render();
  for (const label of ["Change", "Clear", "Add file or folder", "Remove public/fonts from Shared with canvases"]) expect(button(label).props.disabled, label).toBe(true);
  for (const label of ["Show in Finder", "Remove from Doan"]) expect(button(label).props.disabled, label).toBeFalsy();
  pick({ kind: "cancelled" }); await flush(); render();
  unmount();
});

// The controls behind the modal confirmation are drawn enabled, so the handlers refuse a press themselves rather than rely on
// the dialog's inertness. The page lock stays while it is open.
test("a press that reaches a control behind an open Share confirmation starts no pick and no write", async () => {
  await open();
  click("Add file or folder"); await flush(); render();
  expect(confirmation()).toBeDefined();
  doan.chooseConfigPath!.mockClear();
  for (const label of ["Change", "Add file or folder"]) { click(label); await flush(); render(); }
  expect(doan.chooseConfigPath).not.toHaveBeenCalled();
  for (const label of ["Clear", "Remove public/fonts from Shared with canvases"]) { click(label); await flush(); render(); }
  expect(doan.writeConfig).not.toHaveBeenCalled();
  // Answering the confirmation still writes.
  (confirmation()!.props.answer as (allow: boolean) => void)(true); await flush(); render();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "addServe", choiceId: "ch1" });
  unmount();
});

test("the controls behind an open Share confirmation are drawn enabled, and the lock stays", async () => {
  await open();
  click("Add file or folder"); await flush(); render();
  expect(confirmation()).toBeDefined();
  expect(onState()).toEqual([true]);
  for (const label of ["Change", "Clear", "Add file or folder", "Remove public/fonts from Shared with canvases", "Show in Finder", "Remove from Doan"]) expect(button(label).props.disabled, label).toBeFalsy();
  unmount();
});

// POSTMORTEM 2026-10-30: the confirmation is the rendered alertdialog, not a class of another component.
test("a completed write does not move focus behind an open confirmation", async () => {
  let finish: (value: unknown) => void = () => {};
  doan.writeConfig!.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await open();
  const change = { focus: vi.fn() };
  (button("Change").props.ref as { current: unknown }).current = change;
  focusOn(node(false));
  click("Clear"); render();
  focusOn(document.body);
  // SettingsDialog renders a dialog with role=alertdialog and no styling class to match.
  const guard = { role: "alertdialog", open: true };
  Object.assign(document, { querySelector: (selector: string) => selector === 'dialog[role="alertdialog"][open]' ? guard : null });
  finish({ ...CONFIG, tokenCss: null, changed: true }); await flush(); render();
  expect(button("Add file or folder").props.disabled).toBeFalsy();
  expect(change.focus).not.toHaveBeenCalled();
  unmount();
});

test("a button inside the open confirmation is never remembered as a place to return to", async () => {
  await open();
  const inside = Object.assign(node(), { closest: (selector: string) => selector === 'dialog[role="alertdialog"]' ? {} : null });
  focusOn(inside);
  click("Clear"); await flush(); render();
  focusOn(document.body); render();
  expect(inside.focus).not.toHaveBeenCalled();
  unmount();
});

test("a write that finishes while the confirmation is open (Share pressed, then more writing) keeps focus out until it closes", async () => {
  let finish: (value: unknown) => void = () => {};
  doan.writeConfig!.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await open();
  const add = { focus: vi.fn() };
  (button("Add file or folder").props.ref as { current: unknown }).current = add;
  const pressed = node(); focusOn(pressed);
  click("Add file or folder"); await flush(); render();
  const guard = { role: "alertdialog", open: true };
  Object.assign(document, { querySelector: (selector: string) => selector === 'dialog[role="alertdialog"][open]' ? guard : null });
  focusOn(document.body);
  (confirmation()!.props.answer as (allow: boolean) => void)(true); render();
  finish({ ...CONFIG, serve: [...CONFIG.serve, "design/brand"], changed: true }); await flush(); render();
  expect(add.focus).not.toHaveBeenCalled();
  unmount();
});

test("a confirmation open when the worktree turns into a problem is cancelled, and focus goes to the title", async () => {
  await open();
  click("Add file or folder"); await flush(); render();
  expect(confirmation()).toBeDefined();
  expect(onState()).toEqual([true]);
  const title = { focus: vi.fn() };
  (heading().props.ref as (node: unknown) => void)(title);
  render({ entries: [missing()] }); render();
  expect(confirmation()).toBeUndefined();
  expect(title.focus).toHaveBeenCalled();
  expect(onState()).toEqual([true, false]);
  expect(text()).toContain("Doan can’t find this folder");
  expect(doan.writeConfig).not.toHaveBeenCalled();
  unmount();
});

// The window is in the background (an agent's CLI changed the worktree) until a `focus` event is sent.
function inBackground() {
  const win = Object.assign(new EventTarget(), { doan });
  vi.stubGlobal("window", win);
  Object.assign(document, { hasFocus: () => false });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  return () => { win.dispatchEvent(new Event("focus")); vi.runAllTimers(); };
}

test("a confirmation cancelled by a background change focuses the title again when the window activates", async () => {
  // POSTMORTEM 2026-11-17: activation restores focus to the confirmation's button that went, and with it gone to
  // the first focusable control.
  await open();
  click("Add file or folder"); await flush(); render();
  const title = { focus: vi.fn() };
  (heading().props.ref as (node: unknown) => void)(title);
  const activate = inBackground();
  try {
    render({ entries: [missing()] }); render();
    expect(confirmation()).toBeUndefined();
    title.focus.mockClear();
    activate();
    expect(title.focus).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); unmount(); }
});

test("a redraw made in the background that took the focused control focuses the title again when the window activates", async () => {
  await open();
  const title = { focus: vi.fn() };
  (heading().props.ref as (node: unknown) => void)(title);
  focusOn(document.body);
  const activate = inBackground();
  try {
    render({ entries: [missing()] }); render();
    expect(title.focus).toHaveBeenCalledTimes(1);
    title.focus.mockClear();
    activate();
    expect(title.focus).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); unmount(); }
});

test("a picker answered after the worktree turned into a problem opens nothing", async () => {
  let pick: (value: unknown) => void = () => {};
  doan.chooseConfigPath!.mockImplementationOnce(() => new Promise(resolve => { pick = resolve; }));
  await open();
  click("Add file or folder"); render();
  render({ entries: [missing()] }); render();
  pick({ kind: "selected", choiceId: "ch1", path: "design/brand" }); await flush(); render();
  expect(confirmation()).toBeUndefined();
  expect(doan.writeConfig).not.toHaveBeenCalled();
  expect(onState().at(-1)).toBe(false);
  unmount();
});

test("a healthy worktree that turns missing switches the same page to its notice, then reads again once it is healthy", async () => {
  await open();
  render({ entries: [missing()] }); render();
  expect(props.onGone).not.toHaveBeenCalled();
  expect(hasButton("Locate")).toBe(true);
  expect(hasButton("Show in Finder")).toBe(false);
  render({ entries: [listed()] }); await flush(); render();
  expect(doan.readConfig).toHaveBeenCalledTimes(2);
  expect(text()).toContain("src/styles/tokens.css");
  unmount();
});

test("a worktree that leaves the list reports it once and drops an open confirmation", async () => {
  await open();
  click("Add file or folder"); await flush(); render();
  render({ entries: [] }); render();
  expect(props.onGone).toHaveBeenCalledTimes(1);
  expect(confirmation()).toBeUndefined();
  render({ entries: [] }); render({ entries: [] });
  expect(props.onGone).toHaveBeenCalledTimes(1);
  unmount();
});

test("a worktree that leaves the list reports it even while a write is pending", async () => {
  doan.writeConfig!.mockImplementationOnce(() => new Promise(() => {}));
  await open();
  click("Clear"); render();
  expect(onState()).toEqual([true]);
  render({ entries: [] }); render();
  expect(props.onGone).toHaveBeenCalledTimes(1);
  unmount();
});

test("Locate moving the worktree follows the reroot, reads the new root and tells App the new root and origin", async () => {
  const moved = "/Users/alex/code/acme-web-2";
  await open({ entries: [missing()], origin: { screen: "workspace", root: ROOT } });
  expect(doan.readConfig).not.toHaveBeenCalled();
  render({ entries: [listed(moved)], reroot: { from: ROOT, root: moved, seq: 1 } }); await flush(); render();
  expect(props.onGone).not.toHaveBeenCalled();
  expect(props.onRerooted).toHaveBeenCalledWith(moved, { screen: "workspace", root: moved });
  expect(doan.readConfig).toHaveBeenLastCalledWith(moved);
  expect(text()).toContain("~/code/acme-web-2");
  // Writes go to the new root.
  click("Clear"); await flush(); render();
  expect(doan.writeConfig).toHaveBeenLastCalledWith({ root: moved, op: "clearTokenCss" });
  unmount();
});

test("a reroot leaves a Home origin as it is", async () => {
  const moved = "/Users/alex/code/acme-web-2";
  await open({ entries: [missing()] });
  render({ entries: [listed(moved)], reroot: { from: ROOT, root: moved, seq: 1 } }); await flush(); render();
  expect(props.onRerooted).toHaveBeenCalledWith(moved, { screen: "home" });
  unmount();
});

test("arrival focuses the title a frame later, again for a repeated arrival, and never without one", async () => {
  await open();
  const title = { focus: vi.fn() };
  (heading().props.ref as (node: unknown) => void)(title);
  render(); expect(title.focus).not.toHaveBeenCalled();
  render({ arrival: { seq: 1 } }); expect(title.focus).toHaveBeenCalledTimes(1);
  render({ arrival: { seq: 1 } }); expect(title.focus).toHaveBeenCalledTimes(1);
  render({ arrival: { seq: 2 } }); expect(title.focus).toHaveBeenCalledTimes(2);
  unmount();
});

test("Retry or Locate that removes the focused button moves focus to the title", async () => {
  doan.readConfig!.mockResolvedValueOnce({ kind: "error", message: "busy" });
  await open();
  const title = { focus: vi.fn() };
  (heading().props.ref as (node: unknown) => void)(title);
  focusOn(document.body);
  click("Retry"); await flush(); render();
  expect(title.focus).toHaveBeenCalled();
  title.focus.mockClear();
  // Focus the user moved elsewhere on purpose stays.
  const elsewhere = node(); focusOn(elsewhere);
  render({ entries: [missing()] }); render();
  expect(title.focus).not.toHaveBeenCalled();
  unmount();
});

// Focus after a write: the pressed button, else the section's main button.
test("after Change the pressed button gets focus back", async () => {
  await open();
  const change = node(); focusOn(change);
  click("Change"); render(); await flush(); render();
  expect(change.focus).toHaveBeenCalled();
  unmount();
});

test("after Clear, focus goes to Choose, the Token CSS row's main button", async () => {
  doan.readConfig!.mockResolvedValueOnce({ ...CONFIG }).mockResolvedValue({ kind: "config", root: ROOT, tokenCss: null, serve: CONFIG.serve, changed: false });
  doan.writeConfig!.mockResolvedValue({ kind: "config", root: ROOT, tokenCss: null, serve: CONFIG.serve, changed: true });
  await open();
  // One ref serves Change and then Choose.
  const primary = { focus: vi.fn() };
  (button("Change").props.ref as { current: unknown }).current = primary;
  const clear = node(false); focusOn(clear);
  click("Clear"); render(); await flush(); render();
  expect(hasButton("Choose")).toBe(true);
  expect(primary.focus).toHaveBeenCalledTimes(1);
  expect(clear.focus).not.toHaveBeenCalled();
  unmount();
});

test("after removing a path, focus goes to the next path's Remove, not Add file or folder", async () => {
  await open();
  const removes = new Map<string, { focus: ReturnType<typeof vi.fn> }>();
  for (const path of CONFIG.serve) { const target = { focus: vi.fn() }; removes.set(path, target); (button(`Remove ${path} from Shared with canvases`).props.ref as (node: unknown) => void)(target); }
  const add = { focus: vi.fn() };
  (button("Add file or folder").props.ref as { current: unknown }).current = add;
  doan.writeConfig!.mockResolvedValue({ ...CONFIG, serve: ["public/fonts"], changed: true });
  doan.readConfig!.mockResolvedValue({ ...CONFIG, serve: ["public/fonts"], changed: false });
  focusOn(node(false));
  click("Remove src/components/ui from Shared with canvases"); render(); await flush(); render();
  expect(removes.get("public/fonts")!.focus).toHaveBeenCalledTimes(1);
  expect(add.focus).not.toHaveBeenCalled();
  unmount();
});

test("after removing the last path, focus goes to Add file or folder", async () => {
  doan.readConfig!.mockResolvedValueOnce({ ...CONFIG, serve: ["only/path"] }).mockResolvedValue({ ...CONFIG, serve: [] });
  doan.writeConfig!.mockResolvedValue({ ...CONFIG, serve: [], changed: true });
  await open();
  const add = { focus: vi.fn() };
  (button("Add file or folder").props.ref as { current: unknown }).current = add;
  focusOn(node(false));
  click("Remove only/path from Shared with canvases"); render(); await flush(); render();
  expect(add.focus).toHaveBeenCalledTimes(1);
  unmount();
});

test("closing the Share confirmation with Cancel returns focus to Add file or folder", async () => {
  await open();
  const add = node(); focusOn(add);
  (button("Add file or folder").props.ref as { current: unknown }).current = add;
  click("Add file or folder"); render(); await flush(); render();
  focusOn(document.body);
  (confirmation()!.props.answer as (allow: boolean) => void)(false); render();
  expect(add.focus).toHaveBeenCalledTimes(1);
  unmount();
});

test("after Share, focus returns to Add file or folder once the write has settled", async () => {
  await open();
  const add = node(); focusOn(add);
  (button("Add file or folder").props.ref as { current: unknown }).current = add;
  click("Add file or folder"); render(); await flush(); render();
  focusOn(document.body);
  (confirmation()!.props.answer as (allow: boolean) => void)(true); render(); await flush(); render();
  expect(add.focus).toHaveBeenCalledTimes(1);
  unmount();
});

// The write can settle after the person moved to another app; activation then restores the focus the window had before
// (POSTMORTEM 2026-11-17 'Window activation put focus on Hide sidebar'), so the return is made again on activation.
test("a write that settles with the window in the background returns focus again when the window activates", async () => {
  await open();
  const add = node(); focusOn(add);
  (button("Add file or folder").props.ref as { current: unknown }).current = add;
  click("Add file or folder"); render(); await flush(); render();
  focusOn(document.body);
  const activate = inBackground();
  try {
    (confirmation()!.props.answer as (allow: boolean) => void)(true); render(); await flush(); render();
    expect(add.focus).toHaveBeenCalledTimes(1);
    activate();
    expect(add.focus).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); unmount(); }
});

// A push can redraw the target row before activation; the replay finds the control as drawn then, not the one gone.
test("a write that settles in the background returns focus on activation to the control as drawn then", async () => {
  await open();
  const add = node(); focusOn(add);
  const ref = button("Add file or folder").props.ref as { current: unknown };
  ref.current = add;
  click("Add file or folder"); render(); await flush(); render();
  focusOn(document.body);
  const activate = inBackground();
  try {
    (confirmation()!.props.answer as (allow: boolean) => void)(true); render(); await flush(); render();
    expect(add.focus).toHaveBeenCalledTimes(1);
    const redrawn = node();
    add.isConnected = false; ref.current = redrawn;
    activate();
    expect(add.focus).toHaveBeenCalledTimes(1);
    expect(redrawn.focus).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); unmount(); }
});

test("a read in flight when the worktree turns into a config error leaves Retry usable", async () => {
  let answer: (value: unknown) => void = () => {};
  doan.readConfig!.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  render(); await flush(); render();
  expect(text()).toContain("Reading settings");
  render({ entries: [configError()] }); render();
  answer(CONFIG); await flush(); render();
  expect(button("Retry").props.disabled).toBe(false);
  unmount();
});

test("a picker answered after the worktree left the list opens no confirmation and keeps the page unlocked", async () => {
  let pick: (value: unknown) => void = () => {};
  doan.chooseConfigPath!.mockImplementationOnce(() => new Promise(resolve => { pick = resolve; }));
  await open();
  click("Add file or folder"); render();
  render({ entries: [] }); render();
  expect(props.onGone).toHaveBeenCalledTimes(1);
  pick({ kind: "selected", choiceId: "ch1", path: "design/brand" }); await flush(); render();
  expect(confirmation()).toBeUndefined();
  expect(onState().at(-1)).toBe(false);
  unmount();
});

test("a read answered as unavailable says the sentence once, with no reason line", async () => {
  doan.readConfig!.mockResolvedValue({ kind: "unavailable" });
  await open();
  expect(byClass("doan-notice")).toHaveLength(1);
  expect(words(notice()!.props.children).split("Couldn’t read this worktree’s settings.")).toHaveLength(2);
  expect(byClass("project-settings-notice-reason")).toHaveLength(0);
  expect(hasButton("Retry")).toBe(true);
  unmount();
});

test("settings left behind by a problem are not shown again while the healthy worktree is read anew", async () => {
  await open();
  render({ entries: [configError()] }); render();
  doan.readConfig!.mockImplementationOnce(() => new Promise(() => {}));
  render({ entries: [listed()] }); render();
  expect(text()).toContain("Reading settings");
  expect(text()).not.toContain("src/styles/tokens.css");
  unmount();
});

test("the lock is released through the latest onState when the page goes", async () => {
  doan.writeConfig!.mockImplementationOnce(() => new Promise(() => {}));
  await open();
  click("Clear"); render();
  const latest = vi.fn();
  render({ onState: latest });
  unmount();
  expect(latest).toHaveBeenCalledWith({ locked: false });
});

// PRODUCT §5 item 0 'Doan files'.
const radios = () => all(tree).filter(element => element.type === "input" && element.props.name === "project-settings-storage");
const chosen = () => radios().map(element => element.props.checked);
const closed = () => radios().map(element => element.props.disabled);
const press = (index: number) => { const input = { focus: vi.fn(), isConnected: true, disabled: false }; (radios()[index]!.props.onChange as (event: unknown) => void)({ currentTarget: input }); return input; };
const sectionTitles = () => all(tree).filter(element => element.type === "h2").map(element => words(element.props.children));
const withStorage = (facts: object) => (root: string) => Promise.resolve({ ...CONFIG, root, ...facts });

test("the Doan files section sits above Remove from Doan and shows the mode on disk, with the shipped path line in Git", async () => {
  doan.readConfig!.mockImplementation(withStorage({ storage: "repo" }));
  await open();
  expect(sectionTitles()).toEqual(["Source repositories", "Token CSS", "Shared with canvases", "Doan files", "Remove from Doan"]);
  expect(text()).toContain("Applies to every worktree of this project.");
  expect(text()).toContain("Include in Git");
  expect(text()).toContain("Keep out of Git (this Mac only)");
  expect(chosen()).toEqual([true, false]);
  expect(closed()).toEqual([false, false]);
  expect(text()).toContain("in this worktree. Commit it so your team gets these settings.");
  expect(text()).not.toContain("git rm -r --cached .doan");
});

test("an older doan reports no mode, so the section is not drawn", async () => {
  await open();
  expect(sectionTitles()).not.toContain("Doan files");
});

test("out of Git: the guidance with a Copy button and the path line on this Mac", async () => {
  doan.readConfig!.mockImplementation(withStorage({ storage: "local" }));
  copied.text = []; copied.ok = true;
  await open();
  expect(chosen()).toEqual([false, true]);
  expect(text()).toContain("in this worktree, on this Mac only.");
  expect(text()).not.toContain("Commit it so your team gets these settings.");
  expect(text()).toContain("was committed before, Git keeps tracking those files. To stop, run this in this project folder, then commit:");
  expect(text()).toContain("git rm -r --cached .doan");
  expect(text()).toContain("When teammates pull that commit, Git deletes ");
  expect(byClass("storage-guidance")[0]!.props.role).toBe("status");
  click("Copy command");
  render();
  expect(copied.text).toEqual(["git rm -r --cached .doan"]);
  expect(words(button("Copy command").props.children)).toBe("Copied");
});

test("a press writes at once and locks the page while Saving; Saved then says what changed outside Doan", async () => {
  doan.readConfig!.mockImplementation(withStorage({ storage: "repo" }));
  await open();
  let finish!: (reply: unknown) => void;
  doan.writeConfig!.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const input = press(1);
  render();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "setStorage", storage: "local" });
  expect(onState()).toEqual([true]);
  expect(chosen()).toEqual([false, true]);
  expect(closed()).toEqual([true, true]);
  expect(text()).toContain("Saving");
  // The guidance and the path line follow the mode on disk, so they change once the write is done.
  expect(text()).not.toContain("git rm -r --cached .doan");
  doan.readConfig!.mockImplementation(withStorage({ storage: "local" }));
  finish({ ...CONFIG, changed: true, storage: "local" });
  await flush(); render(); await flush(); render();
  expect(onState()).toEqual([true, false]);
  expect(text()).toContain("Saved");
  expect(text()).toContain("’s lines stay in .gitattributes.");
  expect(text()).not.toContain("two lines");
  expect(text()).toContain("git rm -r --cached .doan");
  expect(byClass("storage-result")[0]!.props.role).toBe("status");
  void input;
});

test("switching back into Git says the files now show in git status", async () => {
  doan.readConfig!.mockImplementation(withStorage({ storage: "local" }));
  await open();
  doan.writeConfig!.mockResolvedValueOnce({ ...CONFIG, changed: true, storage: "repo" });
  doan.readConfig!.mockImplementation(withStorage({ storage: "repo" }));
  press(0);
  await flush(); render(); await flush(); render();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "setStorage", storage: "repo" });
  expect(text()).toContain(".doan/ now shows in git status. When you commit it, your team gets it.");
});

test("a failed write puts its alert under the options and goes back to the mode on disk", async () => {
  doan.readConfig!.mockImplementation(withStorage({ storage: "repo" }));
  await open();
  doan.writeConfig!.mockResolvedValueOnce({ kind: "error", message: "Couldn’t update .git/info/exclude: permission denied." });
  press(1);
  await flush(); render();
  expect(chosen()).toEqual([true, false]);
  expect(closed()).toEqual([false, false]);
  const alert = all(tree).find(element => element.props.role === "alert")!;
  expect(words(alert.props.children)).toContain("Couldn’t update .git/info/exclude: permission denied.");
  expect(text()).not.toContain("Saved");
});

test("an option that cannot be chosen is disabled, with one reason each", async () => {
  // Outside Git, Keep out of Git is open (it asks first; see the tests below).
  doan.readConfig!.mockImplementation(withStorage({ storage: "unknown", storageReason: "git_unreadable" }));
  await open();
  expect(chosen()).toEqual([false, false]);
  expect(closed()).toEqual([true, true]);
  expect(byClass("storage-reason")[0]!.props.className).toBe("storage-reason warn");
  expect(text()).toContain("Doan couldn’t read this repository’s Git metadata, so it can’t tell whether these files are kept out of Git.");
  expect(text()).toContain("in this worktree.");
  expect(text()).not.toContain("Commit it so your team gets these settings.");
  resetHooks();
  doan.readConfig!.mockImplementation(withStorage({ storage: "repo", storageReason: "exclude_unwritable" }));
  await open();
  expect(closed()).toEqual([true, true]);
  expect(text()).toContain("in this repository, so this setting can’t change here.");
});

test("a worktree not set up in a project kept out of Git says why it has no Doan files", async () => {
  const other = `${ROOT}-feature`;
  const local: FolderEntry = { path: ROOT, kind: "list", servedRev: 0, canvases: [], storage: "local", git: { common: `${ROOT}/.git`, main: ROOT, branch: "main", worktrees: [ROOT, other] } };
  await open({ root: other, entries: [local, uninitialized(other)] });
  expect(words(notice()!.props.children)).toContain("This project keeps its Doan files out of Git, so this worktree doesn’t have them yet. Set it up to use Doan here.");
  expect(hasButton("Set up")).toBe(true);
  resetHooks();
  await open({ root: other, entries: [listed(), uninitialized(other)] });
  expect(words(notice()!.props.children)).toContain("This folder isn’t set up for Doan yet, so it has no settings to change.");
});

test("opening the page asks main to read the worktree's project again", async () => {
  await open();
  expect(doan.startConfigSession).toHaveBeenCalledWith(ROOT);
});

// ARCHITECTURE §7 'Settings IPC' 'Storage writes': a mode changed outside Doan reaches the listing (window focus, a
// group re-read); an open page reads its settings again, but never while its own write is in flight.
test("a listed mode change re-reads the settings of the open page, but not during its own write", async () => {
  const git = { common: `${ROOT}/.git`, main: ROOT, branch: "main", worktrees: [ROOT] };
  const at = (storage: "repo" | "local", storageReason?: "exclude_unwritable"): FolderEntry => ({ path: ROOT, kind: "list", servedRev: 0, canvases: [], git, storage, ...(storageReason ? { storageReason } : {}) });
  doan.readConfig!.mockImplementation(withStorage({ storage: "repo" }));
  await open({ entries: [at("repo")] });
  expect(doan.readConfig).toHaveBeenCalledTimes(1);
  render({ entries: [at("repo")] });
  expect(doan.readConfig).toHaveBeenCalledTimes(1);
  doan.readConfig!.mockImplementation(withStorage({ storage: "local" }));
  render({ entries: [at("local")] });
  await flush(); render();
  expect(doan.readConfig).toHaveBeenCalledTimes(2);
  expect(chosen()).toEqual([false, true]);
  render({ entries: [at("local", "exclude_unwritable")] });
  await flush(); render();
  expect(doan.readConfig).toHaveBeenCalledTimes(3);
  // Its own write: the entries change mid-write, and only the write's own read follows it.
  let finish!: (reply: unknown) => void;
  doan.writeConfig!.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  press(0);
  render();
  render({ entries: [at("repo")] });
  await flush();
  expect(doan.readConfig).toHaveBeenCalledTimes(3);
  doan.readConfig!.mockImplementation(withStorage({ storage: "repo" }));
  finish({ ...CONFIG, changed: true, storage: "repo" });
  await flush(); render(); await flush(); render();
  expect(doan.readConfig).toHaveBeenCalledTimes(4);
  expect(chosen()).toEqual([true, false]);
});

// A mode change that arrives while a write runs is read after that write, whether it succeeded or failed;
// the same listing arriving again afterwards reads nothing more.
test("a listed mode change during a write is read after the write, also when the write fails", async () => {
  const git = { common: `${ROOT}/.git`, main: ROOT, branch: "main", worktrees: [ROOT] };
  const at = (storage: "repo" | "local"): FolderEntry => ({ path: ROOT, kind: "list", servedRev: 0, canvases: [], git, storage });
  doan.readConfig!.mockImplementation(withStorage({ storage: "repo" }));
  await open({ entries: [at("repo")] });
  let finish!: (reply: unknown) => void;
  doan.writeConfig!.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  press(1);
  render();
  doan.readConfig!.mockImplementation(withStorage({ storage: "local" }));
  render({ entries: [at("local")] });
  await flush();
  expect(doan.readConfig).toHaveBeenCalledTimes(1);
  finish({ kind: "error", message: "Couldn’t update .git/info/exclude: permission denied." });
  await flush(); render(); await flush(); render();
  expect(doan.readConfig).toHaveBeenCalledTimes(2);
  expect(chosen()).toEqual([false, true]);
  render({ entries: [at("local")] });
  await flush();
  expect(doan.readConfig).toHaveBeenCalledTimes(2);
});

// The group re-read after a mode write reaches the open page as a listed change; a read for a change made elsewhere refreshes
// quietly, so the controls stay and the focus just returned to the chosen radio is not dropped.
test("a listed mode change refreshes the settings without disabling the controls", async () => {
  const git = { common: `${ROOT}/.git`, main: ROOT, branch: "main", worktrees: [ROOT] };
  const at = (storage: "repo" | "local"): FolderEntry => ({ path: ROOT, kind: "list", servedRev: 0, canvases: [], git, storage });
  doan.readConfig!.mockImplementation(withStorage({ storage: "repo" }));
  await open({ entries: [at("repo")] });
  let finish!: (reply: unknown) => void;
  doan.readConfig!.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render({ entries: [at("local")] });
  await flush(); render();
  expect(doan.readConfig).toHaveBeenCalledTimes(2);
  expect(closed()).toEqual([false, false]);
  expect(hasButton("Change")).toBe(true);
  expect(button("Change").props.disabled).toBe(false);
  finish({ ...CONFIG, root: ROOT, storage: "local" });
  await flush(); render();
  expect(chosen()).toEqual([false, true]);
});

// Read-only text a user may need to copy (paths, branch, reasons, commands) takes the `selectable` class; buttons and the
// title stay unselectable.
const selectable = (element: ReactElement<Record<string, unknown>>) => classes(element).includes("selectable");

test("selectable: the branch name, path line, token name and shared path of a healthy page, not the title or buttons", async () => {
  await open();
  const branchChip = byClass("shell-branch")[0]!;
  expect(selectable(all(branchChip.props.children as ReactNode).find(element => element.type === "span")!)).toBe(true);
  expect(byClass("settings-lead").every(selectable)).toBe(true);
  expect(byClass("project-settings-token-name").length).toBeGreaterThan(0);
  expect(byClass("project-settings-token-name").every(selectable)).toBe(true);
  expect(byClass("project-settings-path").length).toBeGreaterThan(0);
  expect(byClass("project-settings-path").every(selectable)).toBe(true);
  expect(selectable(heading())).toBe(false);
  expect(all(tree).filter(element => element.type === "button").some(selectable)).toBe(false);
  unmount();
});

test("selectable: the notice text with its reason, not the notice's buttons", async () => {
  doan.readConfig!.mockResolvedValue({ kind: "error", message: "open ~/code/acme-web/.doan/config.json: permission denied" });
  await open();
  const grow = byClass("project-settings-grow").filter(element => classes(element).includes("selectable"));
  expect(grow).toHaveLength(1);
  expect(words(grow[0]!.props.children)).toContain("Couldn’t read this worktree’s settings.");
  expect(all(tree).filter(element => element.type === "button").some(selectable)).toBe(false);
  unmount();
});

test("selectable: the Details block", async () => {
  await open({ entries: [{ path: ROOT, kind: "cliError", reason: "doan: failed" }] });
  click("Details"); render();
  expect(classes(all(tree).find(element => element.type === "pre")!)).toEqual(["project-settings-details", "selectable"]);
  unmount();
});

test("selectable: a refused Locate's alert under the notice", async () => {
  await open({ entries: [missing()] });
  click("Locate");
  const [, , feedback] = (props.onAction as ReturnType<typeof vi.fn>).mock.lastCall!;
  (feedback as (text: string) => void)("That folder belongs to another repository."); render();
  const alert = all(tree).find(element => element.props.role === "alert")!;
  expect(classes(alert)).toEqual(expect.arrayContaining(["settings-msg", "error", "project-settings-msg", "selectable"]));
  unmount();
});

test("selectable: a save error under a section", async () => {
  doan.writeConfig!.mockResolvedValue({ kind: "error", message: "src/vendor/theme.css is outside this worktree" });
  await open();
  click("Change"); await flush(); render();
  const alert = all(tree).find(element => element.props.role === "alert")!;
  expect(classes(alert)).toEqual(expect.arrayContaining(["settings-msg", "error", "selectable"]));
  unmount();
});

test("selectable: the Share confirmation's description path, not its title", async () => {
  await open();
  click("Add file or folder"); await flush(); render();
  const dialog = confirmation()!;
  const code = (node: unknown) => all(node as ReactNode).find(element => element.type === "code")!;
  expect(code(dialog.props.description).props.className).toBe("selectable");
  expect(code(dialog.props.title).props.className).toBeUndefined();
  (dialog.props.answer as (allow: boolean) => void)(false); render();
  unmount();
});

test("selectable: the untrack command and the copy-failed alert, not the Copy button", async () => {
  doan.readConfig!.mockImplementation(withStorage({ storage: "local" }));
  copied.text = []; copied.ok = false;
  await open();
  const command = all(tree).find(element => element.type === "code" && element.props.children === "git rm -r --cached .doan")!;
  expect(command.props.className).toBe("selectable");
  click("Copy command"); render();
  const failed = all(tree).find(element => element.type === "span" && element.props.role === "alert")!;
  expect(classes(failed)).toContain("selectable");
  expect(selectable(button("Copy command"))).toBe(false);
  copied.ok = true;
  unmount();
});

// Outside Git, Keep out of Git creates the repository, so that one press asks first with the Share confirmation's dialog;
// Create repository writes `--git-init`.
const OUTSIDE = { storage: "repo", storageReason: "not_git" };
const createDialog = () => all(tree).find(element => element.type === SettingsDialog && element.props.verb === "Create repository");
const answer = (allow: boolean) => (createDialog()!.props.answer as (allow: boolean) => void)(allow);
test("outside Git, Keep out of Git is open and says it creates the repository, as information", async () => {
  doan.readConfig!.mockImplementation(withStorage(OUTSIDE));
  await open();
  expect(closed()).toEqual([false, false]);
  expect(text()).toContain("This folder isn’t a Git repository. Choosing Keep out of Git creates one here.");
  const reason = byClass("storage-reason")[0]!;
  expect(reason.props.className).toBe("storage-reason");
  expect(all(reason.props.children as ReactNode).some(element => element.type === AlertIcon)).toBe(false);
});

test("pressing Keep out of Git outside Git asks first: nothing is written, Include in Git stays chosen and the page is locked", async () => {
  doan.readConfig!.mockImplementation(withStorage(OUTSIDE));
  await open();
  press(1); render();
  expect(doan.writeConfig).not.toHaveBeenCalled();
  expect(chosen()).toEqual([true, false]);
  expect(onState()).toEqual([true]);
  const dialog = createDialog()!;
  expect(dialog.props.label).toBe("Create a Git repository in ~/code/acme-web?");
  expect(words(dialog.props.title)).toBe("Create a Git repository in ~/code/acme-web?");
  expect(words(dialog.props.description)).toBe("Keep out of Git needs a Git repository. Doan will run git init here, then keep .doan/ out of it. Doan makes no commit, branch or remote, and the repository stays if you switch back to Include in Git.");
  expect(all(dialog.props.description as ReactNode).filter(element => element.type === "code").map(element => words(element.props.children))).toEqual(["git init", ".doan/"]);
});

test("Cancel (or Escape) writes nothing, releases the lock and returns focus to Include in Git", async () => {
  doan.readConfig!.mockImplementation(withStorage(OUTSIDE));
  await open();
  const repo = { focus: vi.fn() };
  (radios()[0]!.props.ref as (node: unknown) => void)(repo);
  press(1); render();
  answer(false); render(); render();
  expect(createDialog()).toBeUndefined();
  expect(doan.writeConfig).not.toHaveBeenCalled();
  expect(onState()).toEqual([true, false]);
  expect(repo.focus).toHaveBeenCalled();
});

test("Create repository writes with --git-init, and Saved says the repository was created", async () => {
  doan.readConfig!.mockImplementation(withStorage(OUTSIDE));
  await open();
  const local = { focus: vi.fn() };
  press(1); render();
  let finish!: (reply: unknown) => void;
  doan.writeConfig!.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  answer(true); render();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "setStorage", storage: "local", gitInit: true });
  expect(chosen()).toEqual([false, true]);
  expect(closed()).toEqual([true, true]);
  expect(text()).toContain("Saving");
  expect(onState()).toEqual([true]);
  (radios()[1]!.props.ref as (node: unknown) => void)(local);
  doan.readConfig!.mockImplementation(withStorage({ storage: "local" }));
  finish({ ...CONFIG, changed: true, storage: "local", repositoryCreated: true });
  await flush(); render(); await flush(); render(); render();
  expect(text()).toContain("Created a Git repository here. Doan’s lines stay in .gitattributes.");
  expect(text()).not.toContain("Choosing Keep out of Git creates one here.");
  expect(onState()).toEqual([true, false]);
  expect(local.focus).toHaveBeenCalled();
});

test("a failed creation shows the page's sentence with its command as code, and reads the folder again", async () => {
  doan.readConfig!.mockImplementation(withStorage(OUTSIDE));
  await open();
  press(1); render();
  const sentence = "Git isn’t installed, so Doan can’t create a repository here. Install the Command Line Tools with xcode-select --install, then choose Keep out of Git again.";
  doan.writeConfig!.mockResolvedValueOnce({ kind: "error", message: sentence });
  answer(true); render(); await flush(); render(); await flush(); render();
  expect(chosen()).toEqual([true, false]);
  const alert = all(tree).find(element => element.props.role === "alert")!;
  expect(words(alert.props.children)).toContain(sentence);
  expect(all(alert.props.children as ReactNode).filter(element => element.type === "code").map(element => words(element.props.children))).toEqual(["xcode-select --install"]);
  expect(doan.readConfig).toHaveBeenCalledTimes(2);
  // A .git it left makes the folder a repository: the reason goes and the next press switches at once.
  const left = `Couldn’t switch to Keep out of Git, and Doan couldn’t remove the Git repository it created at ${ROOT}/.git. Remove it or keep it, then try again.`;
  press(1); render();
  doan.writeConfig!.mockResolvedValueOnce({ kind: "error", message: left });
  doan.readConfig!.mockImplementation(withStorage({ storage: "repo" }));
  answer(true); render(); await flush(); render(); await flush(); render();
  expect(text()).not.toContain("Choosing Keep out of Git creates one here.");
  expect(words(all(tree).find(element => element.props.role === "alert")!.props.children)).toContain(left);
  press(1); render();
  expect(createDialog()).toBeUndefined();
  expect(doan.writeConfig).toHaveBeenLastCalledWith({ root: ROOT, op: "setStorage", storage: "local" });
});

test("the confirmation closes when the worktree goes Missing, is rerooted, or a re-read finds a repository", async () => {
  doan.readConfig!.mockImplementation(withStorage(OUTSIDE));
  await open();
  press(1); render();
  render({ entries: [missing()] }); render();
  expect(createDialog()).toBeUndefined();
  expect(onState().at(-1)).toBe(false);
  resetHooks();
  const git = { common: `${ROOT}/.git`, main: ROOT, worktrees: [ROOT] };
  const at = (facts: object): FolderEntry => ({ path: ROOT, kind: "list", servedRev: 0, canvases: [], git, ...facts });
  doan.readConfig!.mockImplementation(withStorage(OUTSIDE));
  await open({ entries: [at(OUTSIDE)] });
  press(1); render();
  expect(createDialog()).toBeDefined();
  doan.readConfig!.mockImplementation(withStorage({ storage: "repo" }));
  render({ entries: [at({ storage: "repo" })] }); await flush(); render(); render();
  expect(createDialog()).toBeUndefined();
  expect(doan.writeConfig).not.toHaveBeenCalled();
  expect(onState().at(-1)).toBe(false);
  resetHooks();
  const moved = `${ROOT}-moved`;
  doan.readConfig!.mockImplementation(withStorage(OUTSIDE));
  await open();
  press(1); render();
  render({ entries: [listed(moved)], reroot: { from: ROOT, root: moved, seq: 1 } }); render();
  expect(createDialog()).toBeUndefined();
});

test("in the home folder, Keep out of Git stays closed with its own reason", async () => {
  doan.readConfig!.mockImplementation(withStorage(OUTSIDE));
  await open({ root: "/Users/alex", entries: [listed("/Users/alex")] });
  expect(closed()).toEqual([false, true]);
  expect(text()).toContain("Doan doesn’t create a Git repository in your home folder.");
  expect(text()).not.toContain("Choosing Keep out of Git creates one here.");
  expect(all(byClass("storage-reason")[0]!.props.children as ReactNode).some(element => element.type === AlertIcon)).toBe(true);
});

// Source repositories.
const WEB = { name: "web", remote: "github.com/acme/web", state: "mapped" as const, path: "/Users/alex/code/web", scope: [] };
const MOBILE = { name: "mobile", remote: "github.com/acme/mobile", state: "mapped" as const, path: "/Users/alex/code/mobile", scope: [] };
const withSources = (...sources: (typeof WEB | Omit<typeof WEB, "state" | "path"> & { state: "not_mapped" | "missing" | "mismatch" | "mapped"; path?: string })[]): FolderEntry =>
  ({ ...listed(), ...(sources.length ? { sources } : {}) } as FolderEntry);
const configured = (...sources: { name?: string; remote: string }[]) => (root: string) => Promise.resolve({ ...CONFIG, root, ...(sources.length ? { sources } : {}) });
const sourceSection = () => section("Source repositories");
const sourceMenu = () => all(tree).find(element => element.props.open && element.props.repositories);

test("no source: the empty sentence and Add repository share one row, with the plural title and the new description", async () => {
  await open();
  expect(text()).toContain("No source repositories.");
  expect(text()).toContain("Canvases can use token CSS and assets from these repositories. Each Mac links its own copy.");
  expect(holds(byClass("doan-preference-row").find(row => holds(row, "Add repository"))!, "Add repository")).toBe(true);
  expect(all(sourceSection().props.children as ReactNode).some(element => classes(element).includes("settings-section-header") && holds(element, "Add repository"))).toBe(false);
});

test("v3 rows: name, then repository and folder; Add repository moves to the header; buttons name their source", async () => {
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }));
  await open({ entries: [withSources(WEB, { ...MOBILE, state: "not_mapped", path: undefined } as never)] });
  const header = all(sourceSection().props.children as ReactNode).find(element => classes(element).includes("settings-section-header"))!;
  expect(holds(header, "Add repository")).toBe(true);
  expect(text()).toContain("acme/web · ~/code/web");
  expect(text()).toContain("acme/mobile · Not linked on this Mac.");
  for (const label of ["Change folder for web", "Remove the web source", "Locate folder for mobile", "Remove the mobile source"]) expect(hasButton(label)).toBe(true);
  expect(hasButton("Change folder for mobile")).toBe(false);
});

test.each([
  { state: "mapped", line: "acme/web · ~/code/web", warning: false, label: "Change folder for acme/web", action: "Change" },
  { state: "missing", line: "acme/web · Folder not found at ~/code/web.", warning: true, label: "Locate folder for acme/web", action: "Locate folder" },
] as const)("an unnamed $state source uses the shared row and repository-named buttons", async ({ state, line, warning, label, action }) => {
  const v2 = { remote: WEB.remote, state, path: WEB.path, scope: [] };
  doan.readConfig!.mockImplementation(configured({ remote: v2.remote }));
  await open({ entries: [{ ...listed(), sources: [v2] } as FolderEntry] });
  expect(words(byClass("source-row-name")[0])).toBe("web");
  const sub = byClass("source-row-sub")[0]!;
  expect(words(sub)).toBe(line);
  expect(classes(sub).includes("warn")).toBe(warning);
  expect(classes(byClass("source-row-icon")[0]!).includes("warn")).toBe(warning);
  const buttons = all(byClass("source-row-actions")[0]!.props.children as ReactNode).filter(element => element.type === "button");
  expect(buttons.map(button => [words(button.props.children), button.props["aria-label"]])).toEqual([
    [action, label], ["Remove", "Remove the acme/web source"],
  ]);
});

test("Add repository with one repository adds it at once; Saving and Saved sit before it", async () => {
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }));
  doan.chooseConfigPath!.mockResolvedValue({ kind: "selected", choiceId: "s1", path: "/Users/alex/code/mobile", repositories: [{ remote: "acme/mobile", names: ["origin"] }] });
  let reply!: (value: unknown) => void;
  doan.writeConfig!.mockReturnValue(new Promise(resolve => { reply = resolve; }));
  await open({ entries: [withSources(WEB)] });
  click("Add repository");
  await flush();
  render();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "addSource", choiceId: "s1" });
  const header = () => all(sourceSection().props.children as ReactNode).find(element => classes(element).includes("settings-section-header"))!;
  expect(statusIn(header())).toEqual(["Saving"]);
  reply({ ...CONFIG, root: ROOT, changed: true, sources: [{ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }] });
  await flush();
  render();
  expect(statusIn(header())).toEqual(["Saved"]);
});

test("first source: Add repository on the empty row adds it", async () => {
  doan.chooseConfigPath!.mockResolvedValue({ kind: "selected", choiceId: "s1", path: "/source", repositories: [{ remote: "acme/web", names: ["origin"] }] });
  await open();
  click("Add repository");
  await flush();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "addSource", choiceId: "s1" });
});

test("several remotes open the menu, with remotes already in the project marked linked; a choice adds that remote", async () => {
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }));
  const repositories = [{ remote: "acme/web", names: ["origin"] }, { remote: "acme/web-legacy", names: ["legacy"] }];
  doan.chooseConfigPath!.mockResolvedValue({ kind: "selected", choiceId: "s2", path: "/Users/alex/code/web2", repositories });
  await open({ entries: [withSources(WEB)] });
  click("Add repository");
  await flush();
  render({ entries: [withSources(WEB)] });
  expect(sourceMenu()?.props.repositories).toEqual(repositories);
  expect(sourceMenu()?.props.linked).toEqual(["acme/web"]);
  expect(doan.writeConfig).not.toHaveBeenCalled();
  (sourceMenu()!.props.choose as (remote: string) => void)("acme/web-legacy");
  await flush();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "addSource", choiceId: "s2", remote: "acme/web-legacy" });
});

test("incomplete discovery opens the menu even for one known repository", async () => {
  doan.chooseConfigPath!.mockResolvedValue({ kind: "selected", choiceId: "s1", path: "/source", repositories: [{ remote: "acme/storefront", names: ["origin"] }], uncertain: true });
  await open();
  click("Add repository");
  await flush();
  render();
  expect(doan.writeConfig).not.toHaveBeenCalled();
  expect(sourceMenu()?.props.repositories).toEqual([{ remote: "acme/storefront", names: ["origin"] }]);
});

test("a folder whose only repository is already linked writes nothing and says so at the section foot", async () => {
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }));
  doan.chooseConfigPath!.mockResolvedValue({ kind: "selected", choiceId: "s3", path: "/Users/alex/code/web-copy", repositories: [{ remote: "acme/web", names: ["origin"] }] });
  await open({ entries: [withSources(WEB)] });
  click("Add repository");
  await flush();
  render({ entries: [withSources(WEB)] });
  expect(doan.writeConfig).not.toHaveBeenCalled();
  const alert = all(sourceSection().props.children as ReactNode).find(element => element.props.role === "alert")!;
  expect(words(alert.props.children)).toBe("acme/web is already linked as web. To use another folder for it, choose Change on its row.");
});

test("a refused write shows its sentence at the section foot, never over a row", async () => {
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }));
  doan.chooseConfigPath!.mockResolvedValue({ kind: "selected", choiceId: "s4", path: "/Users/alex/code/web/app", repositories: [{ remote: "acme/app", names: ["origin"] }] });
  doan.writeConfig!.mockResolvedValue({ kind: "error", message: "Source folder refused: source_overlap" });
  await open({ entries: [withSources(WEB)] });
  click("Add repository");
  await flush();
  render({ entries: [withSources(WEB)] });
  const alert = all(sourceSection().props.children as ReactNode).find(element => element.props.role === "alert")!;
  expect(words(alert.props.children)).toBe("The source folder can’t be inside another linked source folder or contain one.");
  expect(text()).toContain("acme/web · ~/code/web");
});

test("Change and Locate folder relink the pressed row by its repository, in v3 and v2", async () => {
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }));
  doan.chooseConfigPath!.mockResolvedValue({ kind: "selected", choiceId: "c1", path: "/Users/alex/code/mobile2", repositories: [{ remote: "acme/mobile", names: ["origin"] }, { remote: "acme/other", names: ["x"] }] });
  await open({ entries: [withSources(WEB, MOBILE)] });
  click("Change folder for mobile");
  await flush();
  render({ entries: [withSources(WEB, MOBILE)] });
  expect(sourceMenu()).toBeUndefined();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "setSource", choiceId: "c1", remote: MOBILE.remote });

  resetHooks();
  const v2 = { remote: "github.com/acme/web", state: "missing" as const, path: "/Users/alex/code/web", scope: [] };
  doan.readConfig!.mockImplementation(configured({ remote: v2.remote }));
  doan.writeConfig!.mockClear();
  await open({ entries: [{ ...listed(), sources: [v2] } as FolderEntry] });
  click("Locate folder for acme/web");
  await flush();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "setSource", choiceId: "c1", remote: "github.com/acme/web" });
});

test("a Change whose source changed repository while the folder sheet was open writes nothing", async () => {
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }));
  let pick!: (value: unknown) => void;
  doan.chooseConfigPath!.mockReturnValue(new Promise(resolve => { pick = resolve; }));
  await open({ entries: [withSources(WEB, MOBILE)] });
  click("Change folder for mobile");
  // Elsewhere, mobile is removed and another repository is added under the same name.
  const other = { ...MOBILE, remote: "github.com/other/mobile" };
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }, { name: "mobile", remote: other.remote }));
  render({ entries: [withSources(WEB, other)] });
  await flush();
  render({ entries: [withSources(WEB, other)] });
  pick({ kind: "selected", choiceId: "c2", path: "/Users/alex/code/mobile2", repositories: [{ remote: "acme/mobile", names: ["origin"] }] });
  await flush();
  render({ entries: [withSources(WEB, other)] });
  expect(doan.writeConfig).not.toHaveBeenCalled();
});

test("Remove asks with the source named and the paths pointing into it, then removes it by its identifier", async () => {
  doan.readConfig!.mockImplementation(root => Promise.resolve({ ...CONFIG, root, tokenCss: ".doan/sources/mobile/tokens.css", serve: [".doan/sources/mobile/icons"], sources: [{ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }] }));
  await open({ entries: [withSources(WEB, MOBILE)] });
  click("Remove the mobile source");
  render({ entries: [withSources(WEB, MOBILE)] });
  expect(onState()).toContain(true);
  const dialog = confirmation()!;
  expect(dialog.props.title).toBe("Remove the mobile source?");
  expect(dialog.props.description).toBe("Canvases will no longer load files from acme/mobile. The folder on disk stays. Token CSS and 1 shared path point into mobile; they will stop loading.");
  (dialog.props.answer as (allow: boolean) => void)(true);
  await flush();
  expect(doan.writeConfig).toHaveBeenCalledWith({ root: ROOT, op: "removeSource", source: "mobile" });
});

test("the confirmation closes when its source disappears, and a remove click while it is open writes nothing", async () => {
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }));
  await open({ entries: [withSources(WEB, MOBILE)] });
  click("Remove the mobile source");
  render({ entries: [withSources(WEB, MOBILE)] });
  click("Clear");
  expect(doan.writeConfig).not.toHaveBeenCalled();
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }));
  // The config read again (a change elsewhere) no longer has it.
  render({ entries: [withSources(WEB)] });
  render({ entries: [withSources(WEB)] });
  await flush();
  render({ entries: [withSources(WEB)] });
  expect(confirmation()).toBeUndefined();
});

test("the confirmation closes when another repository takes the source's name, and nothing is written", async () => {
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }));
  await open({ entries: [withSources(WEB, MOBILE)] });
  click("Remove the mobile source");
  render({ entries: [withSources(WEB, MOBILE)] });
  expect(confirmation()).toBeDefined();
  const other = { ...MOBILE, remote: "github.com/other/mobile" };
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }, { name: "mobile", remote: other.remote }));
  render({ entries: [withSources(WEB, other)] });
  render({ entries: [withSources(WEB, other)] });
  await flush();
  render({ entries: [withSources(WEB, other)] });
  expect(confirmation()).toBeUndefined();
  expect(doan.writeConfig).not.toHaveBeenCalled();
  // The listing joins rows by name and repository: the new mobile row does not take the old one's folder.
  expect(text()).toContain("other/mobile");
});

test("Dismiss is unavailable while a write runs, and after the write focus goes where the write's rule says", async () => {
  doan.readConfig!.mockImplementation(configured({ remote: WEB.remote }));
  const v2 = { remote: WEB.remote, state: "mapped" as const, path: WEB.path, scope: [] };
  doan.chooseConfigPath!.mockResolvedValue({ kind: "selected", choiceId: "s6", path: MOBILE.path, repositories: [{ remote: "acme/mobile", names: ["origin"] }] });
  doan.writeConfig!.mockResolvedValueOnce({ ...CONFIG, root: ROOT, changed: true, sources: [{ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }], guidance: "moved" });
  await open({ entries: [{ ...listed(), sources: [v2] } as FolderEntry] });
  click("Add repository");
  await flush();
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }));
  render({ entries: [withSources(WEB, MOBILE)] });
  await flush();
  render({ entries: [withSources(WEB, MOBILE)] });
  let reply!: (value: unknown) => void;
  doan.writeConfig!.mockReturnValueOnce(new Promise(resolve => { reply = resolve; }));
  doan.chooseConfigPath!.mockResolvedValue({ kind: "selected", choiceId: "c3", path: "/Users/alex/code/mobile2", repositories: [{ remote: "acme/mobile", names: ["origin"] }] });
  click("Change folder for mobile");
  await flush();
  render({ entries: [withSources(WEB, MOBILE)] });
  expect(button("Dismiss").props.disabled).toBe(true);
  reply({ ...CONFIG, root: ROOT, changed: true, sources: [{ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }] });
  await flush();
  render({ entries: [withSources(WEB, MOBILE)] });
  expect(button("Dismiss").props.disabled).toBe(false);
});

test("a storage switch in a v3 project shows its own line, not the v2→v3 guidance", async () => {
  const v3 = { storage: "repo", sources: [{ name: "web", remote: WEB.remote }] };
  doan.readConfig!.mockImplementation(withStorage(v3));
  await open({ entries: [withSources(WEB)] });
  doan.writeConfig!.mockResolvedValueOnce({ ...CONFIG, root: ROOT, changed: true, ...v3, storage: "local", guidance: "Doan files are now kept out of Git…" });
  doan.readConfig!.mockImplementation(withStorage({ ...v3, storage: "local" }));
  press(1);
  await flush(); render({ entries: [withSources(WEB)] }); await flush(); render({ entries: [withSources(WEB)] });
  expect(text()).toContain("’s lines stay in .gitattributes.");
  expect(text()).not.toContain("Source paths are now under");
});

test("v2→v3 guidance stays through the next write until Dismiss, which returns focus to Add repository", async () => {
  doan.readConfig!.mockImplementation(configured({ remote: WEB.remote }));
  const v2 = { remote: WEB.remote, state: "mapped" as const, path: WEB.path, scope: [] };
  doan.chooseConfigPath!.mockResolvedValue({ kind: "selected", choiceId: "s5", path: MOBILE.path, repositories: [{ remote: "acme/mobile", names: ["origin"] }] });
  const promoted = { ...CONFIG, root: ROOT, changed: true, sources: [{ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }], guidance: "Sources now have their own folders…" };
  doan.writeConfig!.mockResolvedValueOnce(promoted);
  await open({ entries: [{ ...listed(), sources: [v2] } as FolderEntry] });
  click("Add repository");
  await flush();
  doan.readConfig!.mockImplementation(configured({ name: "web", remote: WEB.remote }, { name: "mobile", remote: MOBILE.remote }));
  render({ entries: [withSources(WEB, MOBILE)] });
  await flush();
  render({ entries: [withSources(WEB, MOBILE)] });
  const guidance = () => text().includes("Source paths are now under .doan/sources/web/.");
  expect(guidance()).toBe(true);
  expect(text()).toContain("Canvases still use ../source/ and .doan/source/; change them to ../sources/web/ and .doan/sources/web/.");
  // A later write in the section keeps it.
  doan.writeConfig!.mockResolvedValueOnce({ ...promoted, guidance: undefined });
  click("Remove the mobile source");
  render({ entries: [withSources(WEB, MOBILE)] });
  (confirmation()!.props.answer as (allow: boolean) => void)(true);
  await flush();
  render({ entries: [withSources(WEB, MOBILE)] });
  expect(guidance()).toBe(true);
  const add = node();
  const addButton = all(tree).find(element => element.type === "button" && words(element.props.children) === "Add repository")!;
  (addButton.props.ref as (value: unknown) => void | { current: unknown }) && (typeof addButton.props.ref === "function" ? (addButton.props.ref as (value: unknown) => void)(add) : ((addButton.props.ref as { current: unknown }).current = add));
  click("Dismiss");
  render({ entries: [withSources(WEB, MOBILE)] });
  expect(guidance()).toBe(false);
  expect(add.focus).toHaveBeenCalled();
});


test("control sharing keeps the existing person confirmation and refuses a stale configuration", async () => {
  const begin = vi.fn(async () => true), finish = vi.fn(), waiting = vi.fn();
  await open({ control: { id: "stale", root: ROOT, expectedState: "stale", change: { kind: "serve_add" }, begin, finish, waiting } });
  expect(doan.chooseConfigPath).not.toHaveBeenCalled();
  expect(finish).toHaveBeenCalledWith(expect.objectContaining({ status: "blocked" }));
  finish.mockClear();
  render({ control: { id: "share", root: ROOT, expectedState: JSON.stringify([ROOT, CONFIG.tokenCss, CONFIG.serve, [], null, null]), change: { kind: "serve_add" }, begin, finish, waiting } });
  await flush(); render();
  expect(confirmation()?.props.verb).toBe("Share"); expect(doan.writeConfig).not.toHaveBeenCalled();
  (confirmation()!.props.answer as (allow: boolean) => void)(false); render();
  expect(doan.writeConfig).not.toHaveBeenCalled();
  expect(finish).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
});


test("control configuration admits a confirmed write once while the operation answer is pending", async () => {
  let admit!: (value: boolean) => void;
  const begin = vi.fn(() => new Promise<boolean>(resolve => { admit = resolve; })), finish = vi.fn();
  await open({ control: { id: "share", root: ROOT, expectedState: JSON.stringify([ROOT, CONFIG.tokenCss, CONFIG.serve, [], null, null]), change: { kind: "serve_add" }, begin, finish, waiting: () => {} } });
  await flush(); render();
  const answer = confirmation()!.props.answer as (allow: boolean) => void;
  answer(true); answer(true);
  expect(begin).toHaveBeenCalledTimes(1); expect(doan.writeConfig).not.toHaveBeenCalled();
  admit(true); await flush(); render();
  expect(doan.writeConfig).toHaveBeenCalledTimes(1);
  expect(finish).toHaveBeenCalledWith(expect.objectContaining({ status: "completed" }));
});

// POSTMORTEM 2026-12-05: a request the page never picked up still gets one terminal result when the page goes, or App
// refuses every later control request as busy.
test("leaving before the read answers, or from the problem view, cancels a control request the page never took", async () => {
  const STATE = JSON.stringify([ROOT, CONFIG.tokenCss, CONFIG.serve, [], null, null]);
  const request = (id: string) => ({ id, root: ROOT, expectedState: STATE, change: { kind: "token_clear" as const }, begin: vi.fn(async () => true), finish: vi.fn(), waiting: vi.fn() });
  doan.readConfig!.mockImplementation(() => new Promise(() => {}));
  const reading = request("reading");
  render({ control: reading }); await flush(); render();
  expect(reading.finish).not.toHaveBeenCalled();
  unmount();
  expect(reading.finish).toHaveBeenCalledExactlyOnceWith({ status: "cancelled" });
  expect(doan.writeConfig).not.toHaveBeenCalled();

  resetHooks();
  const problem = request("problem");
  render({ entries: [missing()], control: problem }); await flush(); render();
  unmount();
  expect(problem.finish).toHaveBeenCalledExactlyOnceWith({ status: "cancelled" });
});

test("a control request the page already answered is not answered again when the page goes", async () => {
  const finish = vi.fn();
  await open({ control: { id: "stale", root: ROOT, expectedState: "stale", change: { kind: "token_clear" }, begin: vi.fn(async () => true), finish, waiting: vi.fn() } });
  expect(finish).toHaveBeenCalledTimes(1);
  unmount();
  expect(finish).toHaveBeenCalledTimes(1);
});

test("a confirmed control write whose admission fails to answer is settled and writes nothing", async () => {
  const begin = vi.fn(async () => { throw new Error("reloaded"); }), finish = vi.fn();
  await open({ control: { id: "share", root: ROOT, expectedState: JSON.stringify([ROOT, CONFIG.tokenCss, CONFIG.serve, [], null, null]), change: { kind: "serve_add" }, begin, finish, waiting: () => {} } });
  await flush(); render();
  (confirmation()!.props.answer as (allow: boolean) => void)(true); await flush(); render();
  expect(doan.writeConfig).not.toHaveBeenCalled();
  expect(finish).toHaveBeenCalledTimes(1);
  expect(finish).toHaveBeenCalledWith(expect.objectContaining({ status: "blocked" }));
});

// Electron's Windows dialog cannot pick a file and a folder in one go: there the same button opens File… and Folder…,
// each its own dialog. The pick starts once the menu has given focus back to the button.
describe("Add file or folder on Windows", () => {
  const menu = () => all(tree).find(element => element.type === DropdownMenu.Root);
  const content = () => all(tree).find(element => element.type === DropdownMenu.Content)!;
  const item = (label: string) => all(tree).find(element => element.type === DropdownMenu.Item && words(element.props.children) === label)!;
  const SHARE = JSON.stringify([ROOT, CONFIG.tokenCss, CONFIG.serve, [], null, null]);
  beforeEach(() => { Object.assign(doan, { platform: "win32" }); });

  test("the shipped button, in place and named the same, opens a menu with File… and Folder…", async () => {
    await open();
    expect(button("Add file or folder").props.onClick).toBeUndefined();
    expect(menu()!.props.open).toBe(false);
    expect(content().props).toMatchObject({ className: "doan-floating doan-menu doan-folder-menu", "aria-label": "Add to Shared with canvases", align: "end", sideOffset: 4, collisionPadding: 8 });
    expect(all(tree).filter(element => element.type === DropdownMenu.Item).map(element => words(element.props.children))).toEqual(["File…", "Folder…"]);
    expect(all(item("File…").props.children as ReactNode).some(element => element.type === FileIcon)).toBe(true);
    expect(all(item("Folder…").props.children as ReactNode).some(element => element.type === FolderIcon)).toBe(true);
  });

  for (const [label, pick] of [["File…", "file"], ["Folder…", "folder"]] as const) test(`${label} opens its own dialog once focus is back on the button, then asks to share`, async () => {
    await open();
    const add = node(); (button("Add file or folder").props.ref as { current: unknown }).current = add;
    (menu()!.props.onOpenChange as (open: boolean) => void)(true); render();
    (item(label).props.onSelect as () => void)();
    (menu()!.props.onOpenChange as (open: boolean) => void)(false); render();
    expect(doan.chooseConfigPath).not.toHaveBeenCalled();
    const event = { preventDefault: vi.fn() };
    (content().props.onCloseAutoFocus as (event: unknown) => void)(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(add.focus).toHaveBeenCalled();
    expect(doan.chooseConfigPath).toHaveBeenCalledExactlyOnceWith(ROOT, "serve", pick);
    await flush(); render();
    expect(confirmation()?.props.verb).toBe("Share");
  });

  test("a menu closed with no pick opens no dialog", async () => {
    await open();
    (menu()!.props.onOpenChange as (open: boolean) => void)(true); render();
    (menu()!.props.onOpenChange as (open: boolean) => void)(false); render();
    const event = { preventDefault: vi.fn() };
    (content().props.onCloseAutoFocus as (event: unknown) => void)(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(doan.chooseConfigPath).not.toHaveBeenCalled();
  });

  test("an agent's request opens the menu for the person to pick; a close with no pick cancels it", async () => {
    const finish = vi.fn();
    await open({ control: { id: "share", root: ROOT, expectedState: SHARE, change: { kind: "serve_add" }, begin: vi.fn(async () => true), finish, waiting: vi.fn() } });
    await flush(); render();
    expect(menu()!.props.open).toBe(true);
    expect(doan.chooseConfigPath).not.toHaveBeenCalled();
    (menu()!.props.onOpenChange as (open: boolean) => void)(false); render();
    expect(finish).toHaveBeenCalledWith({ status: "cancelled" });
  });

  // As the source menu does: a request that ends blocked takes its menu with it, so no pick is left for it.
  test("an agent's request that ends blocked closes its menu", async () => {
    const finish = vi.fn();
    await open({ control: { id: "share", root: ROOT, expectedState: SHARE, change: { kind: "serve_add" }, begin: vi.fn(async () => true), finish, waiting: vi.fn() } });
    await flush(); render();
    expect(menu()!.props.open).toBe(true);
    delete props.control; render(); render();
    expect(finish).toHaveBeenCalledExactlyOnceWith({ status: "blocked", data: { reason: "config_changed_or_closed" } });
    expect(menu()!.props.open).toBe(false);
  });

  test("an agent's request goes on to the dialog the person picked", async () => {
    const finish = vi.fn();
    await open({ control: { id: "share", root: ROOT, expectedState: SHARE, change: { kind: "serve_add" }, begin: vi.fn(async () => true), finish, waiting: vi.fn() } });
    await flush(); render();
    (item("Folder…").props.onSelect as () => void)();
    (menu()!.props.onOpenChange as (open: boolean) => void)(false); render();
    (content().props.onCloseAutoFocus as (event: unknown) => void)({ preventDefault: vi.fn() });
    await flush(); render();
    expect(finish).not.toHaveBeenCalled();
    expect(doan.chooseConfigPath).toHaveBeenCalledExactlyOnceWith(ROOT, "serve", "folder");
    expect(confirmation()?.props.verb).toBe("Share");
  });
});

test("on macOS the same button opens the one combined dialog, with no menu", async () => {
  await open();
  expect(all(tree).some(element => element.type === DropdownMenu.Root && all(element.props.children as ReactNode).some(child => words(child.props.children) === "Add file or folder"))).toBe(false);
  click("Add file or folder");
  expect(doan.chooseConfigPath).toHaveBeenCalledExactlyOnceWith(ROOT, "serve");
});

// The ImageWell beside the title (design.md 'renderer — Project Settings ImageWell').
const { ProjectImageWell } = await import("./ProjectImageWell");
describe("the project image well", () => {
  const IMAGE = { kind: "available" as const, root: ROOT, path: `${ROOT}/.doan/thumbnail.png` };
  const withImage = (hash?: string): FolderEntry => ({ ...listed(), projectImage: { ...IMAGE, ...(hash ? { hash } : {}) } });
  const well = () => all(tree).find(element => element.type === ProjectImageWell)!;
  const wellProps = () => well().props as Parameters<typeof ProjectImageWell>[0];
  const header = () => all(tree).find(element => element.type === "header" && classes(element).includes("settings-header"))!;
  const failure = () => byClass("project-image-msg")[0];
  const drag = (types: { kind: string; type: string }[], files: { type: string; path: string; directory?: boolean }[] = []) => {
    const event = {
      preventDefault: vi.fn(), stopPropagation: vi.fn(),
      dataTransfer: { types: ["Files"], dropEffect: "copy", items: types.map(item => ({ ...item, webkitGetAsEntry: () => ({ isDirectory: files.find(file => file.type === item.type)?.directory ?? false }) })), files: files.map(file => ({ type: file.type, path: file.path })) },
    };
    return event;
  };
  beforeEach(() => {
    doan.writeProjectImage = vi.fn(async (request: { root: string }) => ({ kind: "thumbnail", root: request.root, path: IMAGE.path, cleared: false }));
    doan.chooseConfigPath = vi.fn(async () => ({ kind: "selected", choiceId: "img1", path: "/Users/alex/Desktop/cover.png" }));
    doan.droppedPath = vi.fn((file: { path: string }) => file.path);
  });

  test("sits outside the h1 in the title row; the h1, its id and the main's name are unchanged", async () => {
    await open({ entries: [withImage()] });
    const row = byClass("project-settings-title-row")[0]!;
    const children = all(row.props.children as ReactNode);
    expect(children.some(element => element.type === ProjectImageWell)).toBe(true);
    expect(children.some(element => element.type === "h1")).toBe(true);
    expect(heading().props.id).toBe("project-settings-title");
    expect(all(heading().props.children as ReactNode).some(element => classes(element).includes("shell-thumbnail"))).toBe(false);
    expect(words(heading().props.children)).toBe("acme-webmain");
    expect(all(tree).find(element => element.type === "main")!.props["aria-labelledby"]).toBe("project-settings-title");
  });

  test("an empty well adds an image; one with an image is the menu button", async () => {
    await open({ entries: [withImage()] });
    expect(wellProps().view).toMatchObject({ kind: "button", label: "Add project image", menu: false, disabled: false });
    render({ entries: [withImage("h1")] });
    expect(wellProps().view).toMatchObject({ kind: "button", label: "Project image", menu: true });
    expect(wellProps().root).toBe(ROOT);
  });

  test("a press picks a file with the page locked and the well busy, then writes it through the opened worktree", async () => {
    let pick!: (value: unknown) => void;
    doan.chooseConfigPath = vi.fn(() => new Promise(resolve => { pick = resolve; }));
    await open({ entries: [withImage()] });
    wellProps().onChoose(); render();
    expect(doan.chooseConfigPath).toHaveBeenCalledExactlyOnceWith(ROOT, "thumbnail");
    expect(wellProps().view).toMatchObject({ busy: true, disabled: true });
    expect(onState().at(-1)).toBe(true);
    pick({ kind: "selected", choiceId: "img1", path: "/Users/alex/Desktop/cover.png" }); await flush(); render();
    expect(doan.writeProjectImage).toHaveBeenCalledExactlyOnceWith({ root: ROOT, op: "setThumbnail", choiceId: "img1" });
    expect(wellProps().view).toMatchObject({ busy: false, disabled: false });
    expect(onState().at(-1)).toBe(false);
    expect(failure()).toBeUndefined();
  });

  test("a cancelled pick writes nothing", async () => {
    doan.chooseConfigPath = vi.fn(async () => ({ kind: "cancelled" }));
    await open({ entries: [withImage()] });
    wellProps().onChoose(); await flush(); render();
    expect(doan.writeProjectImage).not.toHaveBeenCalled();
    expect(failure()).toBeUndefined();
  });

  test("a refused image leaves its line in the header, under the lead, until the next action starts", async () => {
    doan.writeProjectImage = vi.fn(async () => ({ kind: "error", code: "image_too_large", message: "too large" }));
    await open({ entries: [withImage()] });
    wellProps().onChoose(); await flush(); render();
    expect(failure()!.props.role).toBe("alert");
    expect(words(failure()!.props.children)).toBe("Couldn’t use this image because it’s larger than 20 MB.");
    expect(all(header().props.children as ReactNode)).toContain(failure());
    doan.chooseConfigPath = vi.fn(() => new Promise(() => {}));
    wellProps().onChoose(); render();
    expect(failure()).toBeUndefined();
  });

  test("Remove Image clears the file with no confirmation; a failure says remove", async () => {
    doan.writeProjectImage = vi.fn(async () => ({ kind: "error", code: "thumbnail_write_failed", message: "permission denied" }));
    await open({ entries: [withImage("h1")] });
    wellProps().onRemove(); await flush(); render();
    expect(doan.writeProjectImage).toHaveBeenCalledExactlyOnceWith({ root: ROOT, op: "clearThumbnail" });
    expect(confirmation()).toBeUndefined();
    expect(words(failure()!.props.children)).toBe("Couldn’t remove the project image: permission denied");
  });

  test("the whole header takes one dragged image; the highlight is the well's; a drop writes the file's path", async () => {
    await open({ entries: [withImage()] });
    const over = drag([{ kind: "file", type: "image/png" }]);
    (header().props.onDragEnter as (event: unknown) => void)(over); render();
    (header().props.onDragOver as (event: unknown) => void)(over); render();
    expect(over.preventDefault).toHaveBeenCalled();
    expect(over.dataTransfer.dropEffect).toBe("copy");
    expect(wellProps().dropping).toBe(true);
    const dropped = drag([{ kind: "file", type: "image/png" }], [{ type: "image/png", path: "/Users/alex/Desktop/cover.png" }]);
    (header().props.onDrop as (event: unknown) => void)(dropped); await flush(); render();
    expect(dropped.preventDefault).toHaveBeenCalled();
    expect(wellProps().dropping).toBe(false);
    expect(doan.writeProjectImage).toHaveBeenCalledExactlyOnceWith({ root: ROOT, op: "setThumbnail", path: "/Users/alex/Desktop/cover.png" });
  });

  test("two files, a folder or another type are refused while dragging, with no highlight and nothing written", async () => {
    await open({ entries: [withImage()] });
    for (const types of [[{ kind: "file", type: "image/png" }, { kind: "file", type: "image/png" }], [{ kind: "file", type: "" }], [{ kind: "file", type: "image/svg+xml" }]]) {
      const over = drag(types);
      (header().props.onDragEnter as (event: unknown) => void)(over); render();
      (header().props.onDragOver as (event: unknown) => void)(over); render();
      expect(over.preventDefault).toHaveBeenCalled();
      expect(over.dataTransfer.dropEffect).toBe("none");
      expect(wellProps().dropping).toBe(false);
      (header().props.onDragLeave as (event: unknown) => void)(over); render();
    }
    const folder = drag([{ kind: "file", type: "image/png" }], [{ type: "image/png", path: "/Users/alex/Desktop/pics.png", directory: true }]);
    (header().props.onDrop as (event: unknown) => void)(folder); await flush(); render();
    expect(doan.writeProjectImage).not.toHaveBeenCalled();
  });

  test("an unavailable well takes no drop and opens nothing", async () => {
    await open({ entries: [{ ...listed(), projectImage: { kind: "unavailable", reason: "mainNotSetUp", main: "/Users/alex/code/acme" } }] });
    expect(wellProps().view).toMatchObject({ disabled: true, description: "Set up the main checkout (~/code/acme) to add a project image." });
    const over = drag([{ kind: "file", type: "image/png" }]);
    (header().props.onDragOver as (event: unknown) => void)(over); render();
    expect(over.dataTransfer.dropEffect).toBe("none");
    wellProps().onChoose(); await flush();
    expect(doan.chooseConfigPath).not.toHaveBeenCalledWith(ROOT, "thumbnail");
  });

  test("another section's write locks the well", async () => {
    let finish!: (value: unknown) => void;
    doan.writeConfig = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    await open({ entries: [withImage("h1")] });
    click("Clear"); render();
    expect(wellProps().view).toMatchObject({ disabled: true, busy: false });
    finish({ ...CONFIG, tokenCss: undefined }); await flush(); render();
    expect(wellProps().view).toMatchObject({ disabled: false });
  });

  test("a problem worktree never listed since launch shows the project's image from another worktree", async () => {
    const other = "/Users/alex/code/acme-web-login";
    await open({ entries: [{ ...missing(), lastCommon: `${ROOT}/.git` }, { ...listed(other), projectImage: { ...IMAGE, hash: "h1" } }] });
    expect(wellProps().view).toEqual({ kind: "static" });
    expect(wellProps().root).toBe(other);
  });

  test("a pick that ends after the page moved to another worktree leaves no focus to steal", async () => {
    let pick!: (value: unknown) => void;
    doan.chooseConfigPath = vi.fn(() => new Promise(resolve => { pick = resolve; }));
    const other = "/Users/alex/code/acme-web-login";
    const focus = vi.fn();
    await open({ entries: [withImage(), listed(other)] });
    wellProps().wellRef(Object.assign(new HTMLButtonElement(), { focus }) as unknown as HTMLButtonElement);
    wellProps().onChoose(); render();
    render({ entries: [withImage(), listed(other)], reroot: { from: ROOT, root: other, seq: 1 } }); render();
    pick({ kind: "cancelled" }); await flush(); render(); render();
    expect(focus).not.toHaveBeenCalled();
  });

  test("a problem worktree shows the image as a plain thumbnail", async () => {
    await open({ entries: [{ ...missing(), projectImage: { ...IMAGE, hash: "h1" } }] });
    expect(wellProps().view).toEqual({ kind: "static" });
  });

  // An agent's request (doan_change_project_config thumbnail_set / thumbnail_clear) writes through the well's own path.
  describe("from app control", () => {
    const stateWith = (hash: string | null) => JSON.stringify([ROOT, CONFIG.tokenCss, CONFIG.serve, [], null, hash]);
    const request = (change: { kind: "thumbnail_set"; path: string } | { kind: "thumbnail_clear" } | { kind: "token_choose" }, hash: string | null = "h1", begin = vi.fn(async () => true)) =>
      ({ id: `r-${change.kind}`, root: ROOT, expectedState: stateWith(hash), change, begin, finish: vi.fn(), waiting: vi.fn() });

    test("sets the image from the checked path with the well busy, and reports the written file and Doan files mode", async () => {
      let write!: (value: unknown) => void;
      doan.writeProjectImage = vi.fn(() => new Promise(resolve => { write = resolve; }));
      const control = request({ kind: "thumbnail_set", path: `${ROOT}/art/cover.png` });
      await open({ entries: [withImage("h1")], control }); await flush(); render();
      expect(control.begin).toHaveBeenCalledTimes(1);
      expect(doan.writeProjectImage).toHaveBeenCalledExactlyOnceWith({ root: ROOT, op: "setThumbnail", path: `${ROOT}/art/cover.png` });
      expect(wellProps().view).toMatchObject({ busy: true });
      expect(onState().at(-1)).toBe(true);
      const reply = { kind: "thumbnail", root: ROOT, path: IMAGE.path, cleared: false, storage: "local" };
      write(reply); await flush(); render();
      expect(control.finish).toHaveBeenCalledExactlyOnceWith({ status: "completed", data: reply });
      expect(wellProps().view).toMatchObject({ busy: false });
      expect(failure()).toBeUndefined();
    });

    test("clears the image", async () => {
      const control = request({ kind: "thumbnail_clear" });
      await open({ entries: [withImage("h1")], control }); await flush(); render();
      expect(doan.writeProjectImage).toHaveBeenCalledExactlyOnceWith({ root: ROOT, op: "clearThumbnail" });
      expect(control.finish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "completed" }));
    });

    test("an image changed meanwhile, such as by a git pull, refuses the request and writes nothing", async () => {
      const control = request({ kind: "thumbnail_clear" }, "h0");
      await open({ entries: [withImage("h1")], control }); await flush(); render();
      expect(doan.writeProjectImage).not.toHaveBeenCalled();
      expect(control.finish).toHaveBeenCalledExactlyOnceWith({ status: "blocked", data: { reason: "config_changed_or_busy" } });
    });

    test("a pending Token CSS pick is refused when only the image changes", async () => {
      doan.chooseConfigPath = vi.fn(() => new Promise(() => {}));
      const control = request({ kind: "token_choose" });
      await open({ entries: [withImage("h1")], control }); await flush(); render();
      expect(doan.chooseConfigPath).toHaveBeenCalledExactlyOnceWith(ROOT, "tokenCss");
      render({ entries: [withImage("h2")] }); render();
      expect(control.finish).toHaveBeenCalledExactlyOnceWith({ status: "blocked", data: { reason: "config_changed_or_closed" } });
    });

    test("the image this request writes arriving before the reply does not refuse it", async () => {
      let write!: (value: unknown) => void;
      doan.writeProjectImage = vi.fn(() => new Promise(resolve => { write = resolve; }));
      const control = request({ kind: "thumbnail_set", path: `${ROOT}/cover.png` });
      await open({ entries: [withImage("h1")], control }); await flush(); render();
      render({ entries: [withImage("h2")] }); render();
      expect(control.finish).not.toHaveBeenCalled();
      write({ kind: "thumbnail", root: ROOT, path: IMAGE.path, cleared: false }); await flush(); render();
      expect(control.finish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "completed" }));
      // The next request, read after the write, compares against the new image.
      const next = request({ kind: "thumbnail_clear" }, "h2");
      render({ control: next }); await flush(); render();
      expect(doan.writeProjectImage).toHaveBeenLastCalledWith({ root: ROOT, op: "clearThumbnail" });
      write({ kind: "thumbnail", root: ROOT, path: IMAGE.path, cleared: true }); await flush(); render();
      expect(next.finish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "completed" }));
    });

    test("is refused as busy while the well picks or writes", async () => {
      doan.chooseConfigPath = vi.fn(() => new Promise(() => {}));
      await open({ entries: [withImage("h1")] });
      wellProps().onChoose(); render();
      const control = request({ kind: "thumbnail_clear" });
      render({ control }); await flush(); render();
      expect(doan.writeProjectImage).not.toHaveBeenCalled();
      expect(control.finish).toHaveBeenCalledExactlyOnceWith({ status: "blocked", data: { reason: "config_changed_or_busy" } });
    });

    test("main refusing the write when it starts, such as for a file that became a link, writes nothing", async () => {
      const control = request({ kind: "thumbnail_set", path: `${ROOT}/cover.png` }, "h1", vi.fn(async () => false));
      await open({ entries: [withImage("h1")], control }); await flush(); render();
      expect(doan.writeProjectImage).not.toHaveBeenCalled();
      expect(control.finish).toHaveBeenCalledExactlyOnceWith({ status: "blocked", data: { reason: "request_expired_or_changed" } });
      expect(wellProps().view).toMatchObject({ busy: false });
    });

    test("a refused image reports the CLI's reply and shows the well's failure line", async () => {
      const reply = { kind: "error", code: "image_animated", message: "animated" };
      doan.writeProjectImage = vi.fn(async () => reply);
      const control = request({ kind: "thumbnail_set", path: `${ROOT}/cover.gif` });
      await open({ entries: [withImage("h1")], control }); await flush(); render();
      expect(control.finish).toHaveBeenCalledExactlyOnceWith({ status: "failed", data: reply });
      expect(words(failure()!.props.children)).toContain("animated");
    });

    test("a well that cannot change the image refuses the request", async () => {
      const control = request({ kind: "thumbnail_clear" }, null);
      await open({ entries: [{ ...listed(), projectImage: { kind: "unavailable", reason: "mainNotSetUp", main: "/Users/alex/code/acme" } }], control }); await flush(); render();
      expect(doan.writeProjectImage).not.toHaveBeenCalled();
      expect(control.finish).toHaveBeenCalledExactlyOnceWith({ status: "blocked", data: { reason: "image_unavailable" } });
    });
  });

  test("the menu closes when the file changes outside", async () => {
    await open({ entries: [withImage("h1")] });
    wellProps().onMenu(true, null); render();
    expect(wellProps().menu.open).toBe(true);
    render({ entries: [withImage("h2")] }); render();
    expect(wellProps().menu.open).toBe(false);
  });
});
