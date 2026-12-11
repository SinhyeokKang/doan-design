import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  states: [] as unknown[], refs: [] as { current: unknown }[], effects: [] as ({ deps: unknown[] | undefined; cleanup?: () => void } | undefined)[],
  pending: [] as (() => void)[], cursor: 0, refCursor: 0, effectCursor: 0,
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
    useCallback: <T,>(callback: T) => callback,
  };
});
// A portal renders in place here, so the header actions it places are in the tree.
vi.mock("react-dom", async original => ({ ...await original<typeof import("react-dom")>(), createPortal: (children: ReactNode) => children }));

function all(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...Object.values(node.props).flatMap(value => Array.isArray(value) || isValidElement(value) ? all(value as ReactNode) : [])];
}
const words = (node: unknown): string => Array.isArray(node) ? node.map(words).join("") : typeof node === "string" || typeof node === "number" ? String(node) : isValidElement<Record<string, unknown>>(node) ? words(node.props.children) : "";
let tree: ReactNode;
function run(make: () => ReactNode): ReactNode {
  hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.pending = [];
  tree = make();
  for (const effect of hooks.pending) effect();
  return tree;
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const unmount = () => { for (const slot of hooks.effects) slot?.cleanup?.(); };
const button = (label: string) => { const found = all(tree).find(element => element.type === "button" && (element.props["aria-label"] === label || words(element.props.children) === label)); if (!found) throw new Error(`no button ${label}`); return found; };
const click = (label: string) => (button(label).props.onClick as () => void)();
const text = () => words(all(tree).filter(element => typeof element.type === "string").map(element => element.props.children));
function resetHooks() { hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = []; }

// Settings > About (PRODUCT §5 item 0 'About').
const { SettingsAbout } = await import("./SettingsAbout");
const { AlertIcon } = await import("./AlertIcon");
import type { AboutRead } from "../main/about";
import { DEFAULT_PREFERENCES, type PreferencesPatch, type PreferencesSnapshot, type PreferencesWriteReply } from "../main/preferences";
import type { UpdateSnapshot, UpdateState } from "../main/update/types";

const READ: AboutRead = { version: "0.1.0", cli: { path: "/Applications/Doan.app/Contents/Resources/bin/doan", version: "0.1.0" }, tools: [
  { provider: "claude", cli: "found", installed: "2.1.330", support: "supported" }, { provider: "codex", cli: "found", installed: "0.157.0", support: "unsupported" },
  { provider: "grok", cli: "missing", installed: null, support: "unknown" }, { provider: "antigravity", cli: "missing", installed: null, support: "unknown" },
  { provider: "copilot", cli: "found", installed: null, support: "unknown" }], setup: { home: "/Users/you", items: [] } };
let doan: Record<string, ReturnType<typeof vi.fn>>;
let windowListeners: Record<string, () => void>;
let reply: (value: AboutRead | null) => void;
let push: (snapshot: UpdateSnapshot) => void;
let unsubscribe: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetHooks(); windowListeners = {};
  unsubscribe = vi.fn();
  doan = { startConversation: vi.fn(), sendConversation: vi.fn(), readAbout: vi.fn(() => new Promise(resolve => { reply = resolve; })), copyAbout: vi.fn(async () => ({ kind: "success" })),
    onUpdate: vi.fn((listener: (snapshot: UpdateSnapshot) => void) => { push = listener; return unsubscribe; }),
    checkForUpdates: vi.fn(async () => {}), installUpdate: vi.fn(async () => ({ kind: "allowed" })), openReleaseNotes: vi.fn(async () => true) };
  vi.stubGlobal("window", { doan, addEventListener: (name: string, listener: () => void) => { windowListeners[name] = listener; }, removeEventListener: vi.fn() });
});
// Nothing on the Settings page may start or send a conversation.
afterEach(() => { expect(doan.startConversation).not.toHaveBeenCalled(); expect(doan.sendConversation).not.toHaveBeenCalled(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const actions = {} as HTMLElement;
let preferences: PreferencesSnapshot | null = { preferences: DEFAULT_PREFERENCES, notice: null };
let save: ReturnType<typeof vi.fn>;
beforeEach(() => { preferences = { preferences: DEFAULT_PREFERENCES, notice: null }; save = vi.fn(async (patch: PreferencesPatch) => ({ ok: true, snapshot: { preferences: { ...DEFAULT_PREFERENCES, ...patch }, notice: null } })); });
const render = () => run(() => SettingsAbout({ actions, preferences, save: save as unknown as (patch: PreferencesPatch) => Promise<PreferencesWriteReply | null> }));
const row = (id: string) => all(tree).find(element => element.props["data-about"] === id)!;

test("rows say Checking while About is read on entry, then show versions and support", async () => {
  render();
  expect(doan.readAbout).toHaveBeenCalledTimes(1);
  for (const id of ["version", "cli", "claude", "codex"]) expect(words(row(id).props.children), id).toContain("Checking");
  expect(all(row("cli").props.children as ReactNode).some(element => element.props.role === "status")).toBe(true);
  reply(READ); await flush(); render();
  expect(words(row("cli").props.children)).toContain("/Applications/Doan.app/Contents/Resources/bin/doan");
  expect(words(row("claude").props.children)).toContain("2.1.330");
  expect(all(row("claude").props.children as ReactNode).find(element => String(element.props.className).startsWith("ob-chip"))!.props.className).toBe("ob-chip ok");
  expect(all(row("codex").props.children as ReactNode).find(element => String(element.props.className).startsWith("ob-chip"))!.props.className).toBe("ob-chip warn");
  expect(words(row("antigravity").props.children)).toContain("Not installed");
  for (const copy of ["Doan", "Agent tools", "The command-line tools Doan runs for your agent connections."]) expect(text()).toContain(copy);
});

test("a row whose version couldn’t be read says so with Retry, which reads About again", async () => {
  render();
  reply({ ...READ, cli: { ...READ.cli, version: null } }); await flush(); render();
  expect(words(row("cli").props.children)).toContain("Couldn’t read the doan command’s version.");
  expect(words(row("copilot").props.children)).toContain("Couldn’t read the version.");
  const retries = all(tree).filter(element => element.type === "button" && words(element.props.children) === "Retry");
  expect(retries).toHaveLength(2);
  (retries[0]!.props.onClick as () => void)();
  expect(doan.readAbout).toHaveBeenCalledTimes(2);
});

// A focus re-read keeps the shown versions, and a read in flight is not started again.
test("returning to the window reads About again without Checking; a focus during a read starts no other", async () => {
  render();
  windowListeners.focus!();
  expect(doan.readAbout).toHaveBeenCalledTimes(1);
  reply(READ); await flush(); render();
  windowListeners.focus!(); render();
  expect(doan.readAbout).toHaveBeenCalledTimes(2);
  expect(words(row("claude").props.children)).toContain("2.1.330");
  expect(words(row("claude").props.children)).not.toContain("Checking");
  windowListeners.focus!();
  expect(doan.readAbout).toHaveBeenCalledTimes(2);
  reply({ ...READ, tools: READ.tools!.map(tool => tool.provider === "claude" ? { ...tool, installed: "2.1.400" } : tool) }); await flush(); render();
  expect(words(row("claude").props.children)).toContain("2.1.400");
});

test("Copy details asks main to copy, then reads Copied for a moment", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  render();
  click("Copy details");
  expect(doan.copyAbout).toHaveBeenCalledWith();
  await flush(); render();
  expect(button("Copied").props["aria-live"]).toBe("polite");
  vi.advanceTimersByTime(2000); render();
  expect(button("Copy details")).toBeDefined();
  doan.copyAbout!.mockResolvedValueOnce({ kind: "error", message: "The clipboard is busy." });
  click("Copy details"); await flush(); render();
  expect(text()).toContain("Couldn’t copy the details.");
});

// The setup notice sits in the doan command row, as static text with selectable paths.
const ALL = ["claude", "codex", "grok", "antigravity", "copilot"] as const;
const notice = () => all(row("cli").props.children as ReactNode).find(element => String(element.props.className).includes("doan-notice"));
const extra = () => all(row("cli").props.children as ReactNode).find(element => element.props.className === "doan-preference-row-extra" && element !== undefined);

test("every agent set up: the doan command row has no notice", async () => {
  render(); reply(READ); await flush(); render();
  expect(notice()).toBeUndefined();
  expect(extra()).toBeUndefined();
});

test("skipped items: a warning notice with an aria-hidden icon, one line per item in About's order, paths as code", async () => {
  render();
  reply({ ...READ, setup: { home: "/Users/you", items: [
    { target: "codex-rule", path: "/Users/you/.codex/rules/doan.rules", providers: ["codex"], reason: "write-failed", cause: "permission", at: "/Users/you/.codex/rules", code: "EACCES" },
    { target: "system-cli", path: "/usr/local/bin/doan", providers: [...ALL], reason: "admin-cancelled", rcFile: "~/.zshrc" },
  ] } });
  await flush(); render();
  const box = notice()!;
  expect(box.props.className).toBe("doan-notice warning setup-notice");
  const inside = all(box.props.children as ReactNode);
  // AlertIcon draws CircleAlert with aria-hidden.
  expect(inside.filter(element => element.type === AlertIcon)).toHaveLength(1);
  expect(inside.some(element => element.props.role !== undefined || element.props["aria-live"] !== undefined)).toBe(false);
  expect(inside.some(element => element.type === "button")).toBe(false);
  expect(words(inside.find(element => element.props.className === "ob-notice-title")!.props.children)).toBe("Doan couldn’t set up every agent");
  const items = inside.filter(element => element.props.className === "setup-notice-item");
  expect(items.map(item => words(item.props.children))).toEqual([
    "All agents — ~/.local/bin isn’t on your shell’s PATH, and adding doan to /usr/local/bin was cancelled. Add this line to ~/.zshrc, then open a new terminal:export PATH=\"$HOME/.local/bin:$PATH\"",
    "Codex — Doan couldn’t write ~/.codex/rules/doan.rules (permission denied). Make ~/.codex/rules writable, then reopen Doan.",
  ]);
  expect(all(items[0]!.props.children as ReactNode).filter(element => element.type === "code").map(element => [words(element.props.children), element.props.className])).toEqual([
    ["~/.local/bin", undefined], ["/usr/local/bin", undefined], ["~/.zshrc", undefined], ['export PATH="$HOME/.local/bin:$PATH"', "setup-notice-command"],
  ]);
  expect(all(items[0]!.props.children as ReactNode).find(element => element.props.className === "setup-notice-agents")).toBeDefined();
});

test("a copy that doesn’t set up agents: a neutral notice with the same icon, its sentence as the body", async () => {
  render();
  reply({ ...READ, setup: { home: "/Users/you", items: [{ target: "copy", path: "/Users/you/Downloads/Doan.app", providers: [...ALL], reason: "not-eligible", eligibility: "outside-applications" }] } });
  await flush(); render();
  const box = notice()!;
  expect(box.props.className).toBe("doan-notice setup-notice");
  const inside = all(box.props.children as ReactNode);
  // Every notice carries the icon; a neutral one takes the notice's ink, not a tone.
  expect(inside.filter(element => element.type === AlertIcon)).toHaveLength(1);
  expect(words(inside.find(element => element.props.className === "ob-notice-title")!.props.children)).toBe("This copy doesn’t set up agents or update");
  expect(words(inside.find(element => element.props.className === "ob-notice-body")!.props.children)).toBe("It isn’t directly in the Applications folder. Open the Doan in Applications so your agents can use it.");
});

// Windows: a run that put Doan on the user Path says, in the doan command row, that open terminals keep the old one.
const newTerminal = () => all(row("cli").props.children as ReactNode).find(element => element.props["data-about"] === "new-terminal");
test("a run that added the user Path: the doan command row says to open a new terminal, beside any notice", async () => {
  render(); reply({ ...READ, setup: { home: "C:\\Users\\you", items: [], pathAdded: true } }); await flush(); render();
  expect(notice()).toBeUndefined();
  const line = newTerminal()!;
  expect(words(line.props.children)).toBe("To use doan in a terminal that was already open, open a new one.");
  expect(all(line.props.children as ReactNode).filter(element => element.type === "code").map(element => words(element.props.children))).toEqual(["doan"]);
  expect(line.props.role).toBeUndefined();
  windowListeners.focus!(); reply({ ...READ, setup: { home: "C:\\Users\\you", items: [{ target: "codex-rule", path: "C:\\Users\\you\\.codex\\rules\\doan.rules", providers: ["codex"], reason: "write-failed", cause: "permission", at: "C:\\Users\\you\\.codex\\rules", code: "EACCES" }], pathAdded: true } }); await flush(); render();
  expect(notice()).toBeDefined();
  expect(newTerminal()).toBeDefined();
});

test("a run that left the user Path alone has no new-terminal line", async () => {
  render(); reply(READ); await flush(); render();
  expect(newTerminal()).toBeUndefined();
});

test("while About is read (setup may still be running), the row shows Checking and no notice", () => {
  render();
  expect(words(row("cli").props.children)).toContain("Checking");
  expect(notice()).toBeUndefined();
});

// The Version row and the automatic-check row come from main's update push (UpdateSnapshot), not from the About read.
const NOON = new Date(2026, 10, 8, 14, 41).getTime();
// "today" is judged against the clock, so a test that reads it pins the clock to later that same day.
const onNoonDay = () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOON + 30 * 60_000); };
const snap = (state: UpdateState, over: Partial<UpdateSnapshot> = {}): UpdateSnapshot =>
  ({ version: "0.1.0", state, eligibility: { kind: "enabled" }, gate: { kind: "allowed" }, autoCheck: true, lastCheckedAt: NOON, ...over });
const READY: UpdateState = { kind: "ready", version: "0.1.1" };
const live = () => words(all(tree).find(element => element.props.className === "ob-live" && element.props.role === "status")?.props.children).replace(/​/g, "");
const liveRaw = () => words(all(tree).find(element => element.props.className === "ob-live")?.props.children);
const autoRow = () => all(tree).find(element => element.props.className === "doan-preference-row" && all(element.props.children as ReactNode).some(child => child.props.role === "switch"));
const toggle = () => all(tree).find(element => element.props.role === "switch")!;
const description = () => words(all(row("version").props.children as ReactNode).find(element => element.props.className === "doan-preference-row-description")?.props.children);
const rowButtons = () => all(row("version").props.children as ReactNode).filter(element => element.type === "button");
const BLOCKED_READ = "Can’t restart yet. A conversation is running or waiting for your answer. Restart after it finishes, or Doan updates when you quit.";

test("the Version row shows the pushed update state and its actions; the About read never changes it", async () => {
  render();
  expect(doan.onUpdate).toHaveBeenCalledOnce();
  // Before the first push the row waits without a live role: the page's live region reads results only.
  expect(all(row("version").props.children as ReactNode).find(element => element.props.className === "settings-loading")!.props.role).toBeUndefined();
  push(snap(READY)); render();
  reply({ ...READ, version: "9.9.9" }); await flush(); render();
  expect(words(row("version").props.children)).toContain("Version");
  expect(description()).toBe("0.1.0 · Doan 0.1.1 is ready. Restart now, or Doan installs it when you quit.");
  expect(text()).not.toContain("9.9.9");
  expect(rowButtons().map(element => [words(element.props.children), element.props["data-ui-variant"], element.props["data-ui-size"]])).toEqual([
    ["Release Notes ↗", "subtle", "sm"], ["Restart to Update", "prominent", "sm"]]);
  // The Doan section order: Version, automatic checks, then the doan command.
  const order = all(tree).filter(element => element.props.className === "doan-preference-row").map(element => element.props["data-about"] ?? (element === autoRow() ? "auto" : "?"));
  expect(order.slice(0, 3)).toEqual(["version", "auto", "cli"]);
  unmount();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

test("a failed About read keeps the Version and automatic-check rows; only the doan command and Agent tools go", async () => {
  onNoonDay();
  render(); push(snap({ kind: "upToDate", manual: false })); render();
  reply(null); await flush(); render();
  expect(text()).toContain("Couldn’t read the versions.");
  expect(description()).toBe("0.1.0 · Up to date, last checked today at 2:41 PM");
  expect(autoRow()).toBeDefined();
  expect(all(tree).some(element => element.props["data-about"] === "cli")).toBe(false);
  expect(text()).not.toContain("Agent tools");
  expect(text()).toContain("Doan");
});

test("the row's actions ask main: Check for Updates, Retry, Release Notes and Restart to Update", async () => {
  render(); push(snap({ kind: "idle" })); render();
  click("Check for Updates");
  expect(doan.checkForUpdates).toHaveBeenCalledTimes(1);
  push(snap({ kind: "failed", code: "offline", stage: "check" })); render();
  expect(button("Retry checking for updates").props.children).toBe("Retry");
  click("Retry checking for updates");
  expect(doan.checkForUpdates).toHaveBeenCalledTimes(2);
  push(snap(READY)); render();
  click("Release Notes ↗");
  expect(doan.openReleaseNotes).toHaveBeenCalledTimes(1);
  click("Restart to Update");
  expect(doan.installUpdate).toHaveBeenCalledTimes(1);
});

// The pressed check keeps its button mounted and focusable while main checks, busy with the spinner inside.
test("a manual check keeps Check for Updates in place, busy and aria-disabled with the spinner inside; a press does nothing", () => {
  onNoonDay();
  render(); push(snap({ kind: "checking", manual: true, last: { kind: "upToDate", manual: true } })); render();
  expect(all(row("version").props.children as ReactNode).some(element => element.props.className === "settings-loading")).toBe(false);
  const check = button("Check for Updates");
  expect(check.props).toMatchObject({ "aria-disabled": true, "aria-busy": true, "data-ui-variant": "subtle" });
  expect(check.props.disabled).toBeUndefined();
  expect(all(check.props.children as ReactNode).some(element => element.props.className === "doan-spinner")).toBe(true);
  expect(description()).toBe("0.1.0 · Up to date, last checked today at 2:41 PM");
  click("Check for Updates");
  expect(doan.checkForUpdates).not.toHaveBeenCalled();
});

test("downloading draws a progressbar named by the state text, with the percent beside it hidden from readers", () => {
  render(); push(snap({ kind: "downloading", version: "0.1.1", percent: 42 })); render();
  const bar = all(row("version").props.children as ReactNode).find(element => element.props.role === "progressbar")!;
  expect(bar.props).toMatchObject({ className: "usage-bar update-bar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": 42 });
  const state = all(row("version").props.children as ReactNode).find(element => element.props.id === bar.props["aria-labelledby"])!;
  expect(words(state.props.children)).toBe("0.1.0 · Downloading Doan 0.1.1");
  const percent = all(row("version").props.children as ReactNode).find(element => element.props.className === "settings-value")!;
  expect(percent.props).toMatchObject({ "aria-hidden": "true", children: "42%" });
});

test("a failure puts its line under the row, without a live role", () => {
  render(); push(snap({ kind: "failed", code: "offline", stage: "download", version: "0.1.1" })); render();
  expect(description()).toBe("0.1.0 · Couldn’t download Doan 0.1.1.");
  const line = all(row("version").props.children as ReactNode).find(element => String(element.props.className) === "settings-msg error selectable")!;
  expect(words(line.props.children)).toBe("Couldn’t reach GitHub. Check your internet connection, then try again.");
  expect(line.props.role).toBeUndefined();
  expect(button("Retry downloading Doan 0.1.1")).toBeDefined();
});

test("blocked: the reason is a notice under the row with a title, and stopped adds the error line", () => {
  render(); push(snap(READY, { gate: { kind: "blocked", reason: "conversation" } })); render();
  expect(description()).toBe("0.1.0 · Doan 0.1.1 is ready.");
  const box = all(row("version").props.children as ReactNode).find(element => element.props.className === "doan-notice")!;
  const inside = all(box.props.children as ReactNode);
  expect(inside.some(element => element.type === AlertIcon)).toBe(true);
  expect(words(inside.find(element => element.props.className === "ob-notice-title")!.props.children)).toBe("Can’t restart yet");
  expect(words(inside.find(element => element.props.className === "ob-notice-body")!.props.children)).toBe("A conversation is running or waiting for your answer. Restart after it finishes, or Doan updates when you quit.");
  expect(box.props.role).toBeUndefined();
  push(snap({ kind: "restartAborted", version: "0.1.1" })); render();
  expect(words(all(row("version").props.children as ReactNode).find(element => String(element.props.className) === "settings-msg error selectable")!.props.children)).toBe("Couldn’t restart Doan. Try again, or quit and open it again.");
});

test("a copy that doesn’t update: the row says so with no action, and there is no automatic-check row", () => {
  render(); push(snap({ kind: "idle" }, { eligibility: { kind: "disabled", reason: "outside-applications" } })); render();
  expect(description()).toBe("0.1.0 · This copy doesn’t update.");
  expect(rowButtons()).toHaveLength(0);
  expect(all(row("version").props.children as ReactNode).some(element => element.props.className === "doan-preference-row-trailing")).toBe(false);
  expect(autoRow()).toBeUndefined();
});

// The page's one live region reads a result once: never the first read, never progress (the MCP Connectors rule).
test("the live region reads results, not the first push or progress, and reads a repeated result again", () => {
  render();
  push(snap({ kind: "upToDate", manual: true })); render();
  expect(live()).toBe("");
  push(snap({ kind: "checking", manual: true, last: { kind: "upToDate", manual: true } })); render();
  expect(live()).toBe("");
  push(snap({ kind: "upToDate", manual: true })); render();
  expect(live()).toBe("Doan is up to date.");
  const first = liveRaw();
  push(snap({ kind: "checking", manual: true, last: { kind: "upToDate", manual: true } })); render();
  push(snap({ kind: "upToDate", manual: true })); render();
  expect(live()).toBe("Doan is up to date.");
  expect(liveRaw()).not.toBe(first);
  push(snap({ kind: "downloading", version: "0.1.1", percent: 0 })); render();
  push(snap({ kind: "downloading", version: "0.1.1", percent: 42 })); render();
  expect(live()).toBe("Doan is up to date.");
  push(snap(READY)); render();
  expect(live()).toBe("Doan 0.1.1 is ready.");
  // A gate change is not news.
  const ready = liveRaw();
  push(snap(READY, { gate: { kind: "blocked", reason: "conversation" } })); render();
  expect(liveRaw()).toBe(ready);
});

test("Restart to Update answered blocked reads the reason; allowed reads nothing", async () => {
  render(); push(snap(READY)); render();
  doan.installUpdate!.mockResolvedValueOnce({ kind: "blocked", reason: "conversation" });
  click("Restart to Update"); await flush(); render();
  expect(live()).toBe(BLOCKED_READ);
  const once = liveRaw();
  doan.installUpdate!.mockResolvedValueOnce({ kind: "blocked", reason: "conversation" });
  click("Restart to Update"); await flush(); render();
  expect(live()).toBe(BLOCKED_READ);
  expect(liveRaw()).not.toBe(once);
  click("Restart to Update"); await flush(); render();
  expect(live()).toBe(BLOCKED_READ);
});

test("the automatic-check switch shows the pushed choice and saves a change; a failed save keeps it, says so and retries", async () => {
  render(); push(snap({ kind: "upToDate", manual: false })); render();
  expect(toggle().props).toMatchObject({ "aria-checked": true, "aria-label": "Check for updates automatically", className: "doan-switch" });
  expect(words(autoRow()!.props.children)).toContain("Checks GitHub when Doan opens and every 6 hours, and downloads in the background. When off, a downloaded update still installs when you quit.");
  (toggle().props.onClick as () => void)();
  expect(save).toHaveBeenLastCalledWith({ updates: { autoCheck: false } });
  await flush(); render();
  expect(text()).not.toContain("Couldn’t save");
  push(snap({ kind: "upToDate", manual: false }, { autoCheck: false })); render();
  expect(toggle().props["aria-checked"]).toBe(false);
  save.mockResolvedValueOnce({ ok: false, reason: "write_failed", snapshot: { preferences: { ...DEFAULT_PREFERENCES, updates: { autoCheck: false } }, notice: null } });
  (toggle().props.onClick as () => void)(); await flush(); render();
  expect(toggle().props["aria-checked"]).toBe(false);
  const line = all(autoRow()!.props.children as ReactNode).find(element => String(element.props.className) === "settings-msg error selectable")!;
  expect(words(line.props.children)).toBe("Couldn’t save your automatic-check choice. Your last saved choice still applies.");
  expect(line.props.role).toBeUndefined();
  expect(live()).toBe("Couldn’t save your automatic-check choice. Your last saved choice still applies.");
  // DESIGN 'Accessible names': named by its word, described by the line.
  const retry = all(autoRow()!.props.children as ReactNode).find(element => element.type === "button" && words(element.props.children) === "Retry")!;
  expect(retry.props["aria-label"]).toBeUndefined();
  expect(retry.props["aria-describedby"]).toBe(all(autoRow()!.props.children as ReactNode).find(element => words(element.props.children) === "Couldn’t save your automatic-check choice. Your last saved choice still applies." && element.type === "span")!.props.id);
  (retry.props.onClick as () => void)();
  expect(save).toHaveBeenLastCalledWith({ updates: { autoCheck: true } });
  await flush(); render();
  expect(all(autoRow()!.props.children as ReactNode).some(element => String(element.props.className) === "settings-msg error selectable")).toBe(false);
});

// The switch shows main's push, which comes only after the save; a second press before it would save the same value.
test("a press while the automatic-check save is pending saves nothing more; after main answers, a press saves again", async () => {
  render(); push(snap({ kind: "upToDate", manual: false })); render();
  let answer: (reply: unknown) => void = () => {};
  save.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  (toggle().props.onClick as () => void)(); render();
  (toggle().props.onClick as () => void)(); render();
  expect(save).toHaveBeenCalledOnce();
  expect(save).toHaveBeenLastCalledWith({ updates: { autoCheck: false } });
  push(snap({ kind: "upToDate", manual: false }, { autoCheck: false }));
  answer({ ok: true, snapshot: { preferences: { ...DEFAULT_PREFERENCES, updates: { autoCheck: false } }, notice: null } }); await flush(); render();
  (toggle().props.onClick as () => void)();
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith({ updates: { autoCheck: true } });
  // A failed save's Retry is pending the same way: the switch waits for its answer.
  await flush(); render();
  save.mockResolvedValueOnce(null);
  (toggle().props.onClick as () => void)(); await flush(); render();
  save.mockClear();
  save.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  // DESIGN 'Accessible names': named by its word, described by the line.
  const retry = all(autoRow()!.props.children as ReactNode).find(element => element.type === "button" && words(element.props.children) === "Retry")!;
  expect(retry.props["aria-label"]).toBeUndefined();
  expect(retry.props["aria-describedby"]).toBe(all(autoRow()!.props.children as ReactNode).find(element => words(element.props.children) === "Couldn’t save your automatic-check choice. Your last saved choice still applies." && element.type === "span")!.props.id);
  (retry.props.onClick as () => void)(); render();
  (toggle().props.onClick as () => void)();
  expect(save).toHaveBeenCalledOnce();
});

test("the switch waits for preferences and stays off a newer preferences file, whose notice the page shows", () => {
  preferences = null;
  render(); push(snap({ kind: "idle" })); render();
  expect(toggle().props.disabled).toBe(true);
  preferences = { preferences: DEFAULT_PREFERENCES, notice: "newer" };
  render();
  expect(toggle().props.disabled).toBe(true);
  expect(text()).toContain("These settings were saved by a newer version of Doan");
});

test("a restart main holds back for a conversation reads the reason, not ready again", () => {
  render(); push(snap(READY)); render();
  push(snap({ kind: "restarting", version: "0.1.1" })); render();
  push(snap(READY, { gate: { kind: "blocked", reason: "conversation" } })); render();
  expect(live()).toBe(BLOCKED_READ);
});

// Release Notes ↗ that main could not open puts the shared error line under the row (no role) and the page's live region reads
// it once. Release Notes ↗ is the retry.
const NOTES_FAILED = "Couldn’t open the release notes in your browser. Try again, or find Doan 0.1.1 on GitHub Releases.";
const errorLines = () => all(row("version").props.children as ReactNode).filter(element => String(element.props.className) === "settings-msg error selectable");
const notesLine = () => errorLines().find(element => words(element.props.children).startsWith("Couldn’t open the release notes"));

test("Release Notes ↗ answered false or refused shows the line under the row and reads it; the same failure reads again", async () => {
  render(); push(snap(READY)); render();
  doan.openReleaseNotes!.mockResolvedValueOnce(false);
  click("Release Notes ↗"); await flush(); render();
  const line = notesLine()!;
  expect(words(line.props.children)).toBe(NOTES_FAILED);
  expect(line.props.role).toBeUndefined();
  expect(all(line.props.children as ReactNode).some(element => element.type === AlertIcon)).toBe(true);
  expect(live()).toBe(NOTES_FAILED);
  const once = liveRaw();
  doan.openReleaseNotes!.mockRejectedValueOnce(new Error("no handler"));
  click("Release Notes ↗"); await flush(); render();
  expect(words(notesLine()!.props.children)).toBe(NOTES_FAILED);
  expect(live()).toBe(NOTES_FAILED);
  expect(liveRaw()).not.toBe(once);
  // No other button: the row keeps its two.
  expect(rowButtons().map(element => words(element.props.children))).toEqual(["Release Notes ↗", "Restart to Update"]);
});

test("the line goes when the next press succeeds", async () => {
  render(); push(snap(READY)); render();
  doan.openReleaseNotes!.mockResolvedValueOnce(false);
  click("Release Notes ↗"); await flush(); render();
  expect(notesLine()).toBeDefined();
  click("Release Notes ↗"); await flush(); render();
  expect(notesLine()).toBeUndefined();
});

test("the line goes when the update's kind or version changes, and stays through a gate change or the same state", async () => {
  render(); push(snap(READY)); render();
  const fail = async () => { doan.openReleaseNotes!.mockResolvedValueOnce(false); click("Release Notes ↗"); await flush(); render(); };
  await fail();
  push(snap(READY, { gate: { kind: "blocked", reason: "conversation" } })); render();
  expect(notesLine()).toBeDefined();
  push(snap(READY)); render();
  expect(notesLine()).toBeDefined();
  push(snap({ kind: "ready", version: "0.1.2" })); render();
  expect(notesLine()).toBeUndefined();
  await fail();
  expect(words(notesLine()!.props.children)).toBe("Couldn’t open the release notes in your browser. Try again, or find Doan 0.1.2 on GitHub Releases.");
  push(snap({ kind: "restartAborted", version: "0.1.2" })); render();
  expect(notesLine()).toBeUndefined();
  // A failed download names its version too; progress after Retry is a new kind.
  push(snap({ kind: "failed", code: "offline", stage: "download", version: "0.1.1" })); render();
  await fail();
  expect(words(notesLine()!.props.children)).toBe(NOTES_FAILED);
  push(snap({ kind: "downloading", version: "0.1.1", percent: 3 })); render();
  push(snap({ kind: "failed", code: "offline", stage: "download", version: "0.1.1" })); render();
  expect(notesLine()).toBeUndefined();
});

test("an earlier press that answers late does not replace a later press's result", async () => {
  render(); push(snap(READY)); render();
  const answers: ((opened: boolean) => void)[] = [];
  doan.openReleaseNotes!.mockImplementation(() => new Promise<boolean>(resolve => { answers.push(resolve); }));
  click("Release Notes ↗"); click("Release Notes ↗");
  answers[1]!(false); await flush(); render();
  answers[0]!(true); await flush(); render();
  expect(words(notesLine()!.props.children)).toBe(NOTES_FAILED);
  click("Release Notes ↗"); click("Release Notes ↗");
  answers[3]!(true); await flush(); render();
  answers[2]!(false); await flush(); render();
  expect(notesLine()).toBeUndefined();
});

test("a press whose state changed before main answered shows nothing", async () => {
  render(); push(snap(READY)); render();
  let answer: (opened: boolean) => void = () => {};
  doan.openReleaseNotes!.mockImplementationOnce(() => new Promise<boolean>(resolve => { answer = resolve; }));
  click("Release Notes ↗");
  push(snap({ kind: "ready", version: "0.1.2" })); render();
  answer(false); await flush(); render();
  expect(notesLine()).toBeUndefined();
  expect(live()).not.toContain("release notes");
});

// The slot can already hold the blocked notice and a row error; the Release Notes line, the answer to the latest
// press, comes last.
test("under the row: the notice, then the row's error, then the Release Notes line", async () => {
  render(); push(snap({ kind: "restartAborted", version: "0.1.1" }, { gate: { kind: "blocked", reason: "conversation" } })); render();
  doan.openReleaseNotes!.mockResolvedValueOnce(false);
  click("Release Notes ↗"); await flush(); render();
  const extra = all(row("version").props.children as ReactNode).find(element => element.props.className === "doan-preference-row-extra")!;
  const order = all(extra.props.children as ReactNode).filter(element => element.props.className === "doan-notice" || String(element.props.className) === "settings-msg error selectable")
    .map(element => element.props.className === "doan-notice" ? "notice" : words(element.props.children));
  expect(order).toEqual(["notice", "Couldn’t restart Doan. Try again, or quit and open it again.", NOTES_FAILED]);
  // A failed install has no notice: its error, then the line.
  push(snap({ kind: "failed", code: "installFailed", stage: "install", version: "0.1.1" })); render();
  doan.openReleaseNotes!.mockResolvedValueOnce(false);
  click("Release Notes ↗"); await flush(); render();
  expect(errorLines().map(element => words(element.props.children))).toEqual([
    "Doan couldn’t replace the app in the Applications folder. Try again, or ask an administrator if your account can’t change apps there.", NOTES_FAILED]);
});

// Read-only text is selectable (the `selectable` class); buttons and headings are not.
const classes = (element: ReactElement<Record<string, unknown>> | undefined) => String(element?.props.className ?? "").split(" ");
const selectableIn = (node: ReactNode, match: (element: ReactElement<Record<string, unknown>>) => boolean) => {
  const found = all(node).filter(match);
  expect(found.length).toBeGreaterThan(0);
  for (const element of found) expect(classes(element)).toContain("selectable");
};
const errorTexts = () => all(tree).filter(element => element.type === "p" && classes(element).includes("settings-msg") && classes(element).includes("error"));

test("selectable: the Version state text, the update notice body and the row's error and Release Notes lines", async () => {
  render(); push(snap({ kind: "restartAborted", version: "0.1.1" }, { gate: { kind: "blocked", reason: "conversation" } })); render();
  doan.openReleaseNotes!.mockResolvedValueOnce(false);
  click("Release Notes ↗"); await flush(); render();
  const version = row("version").props.children as ReactNode;
  selectableIn(version, element => element.props.id === "id");
  selectableIn(version, element => classes(element).includes("update-reason-body"));
  selectableIn(version, element => element.type === "p" && classes(element).includes("error"));
  expect(errorLines()).toHaveLength(2);
  for (const button of all(version).filter(element => element.type === "button")) expect(classes(button)).not.toContain("selectable");
});

test("selectable: the doan command path, the agent tool values, and the setup notice body", async () => {
  render();
  reply({ ...READ, setup: { home: "/Users/you", items: [{ target: "copy", path: "/Users/you/Downloads/Doan.app", providers: [...ALL], reason: "not-eligible", eligibility: "outside-applications" }] } });
  await flush(); render();
  selectableIn(row("cli").props.children as ReactNode, element => classes(element).includes("doan-preference-row-description"));
  selectableIn(row("claude").props.children as ReactNode, element => classes(element).includes("settings-value"));
  selectableIn(row("cli").props.children as ReactNode, element => classes(element).includes("setup-notice-body"));
  for (const heading of all(tree).filter(element => element.type === "h2")) expect(classes(heading)).not.toContain("selectable");
});

test("selectable: a version read error row, a failed read, a failed copy and a failed auto-check save", async () => {
  render(); push(snap({ kind: "upToDate", manual: false })); render();
  reply({ ...READ, cli: { ...READ.cli, version: null } }); await flush(); render();
  selectableIn(row("cli").props.children as ReactNode, element => element.type === "p" && classes(element).includes("error"));
  for (const retry of all(row("cli").props.children as ReactNode).filter(element => element.type === "button")) expect(classes(retry)).not.toContain("selectable");

  doan.copyAbout!.mockResolvedValueOnce({ kind: "error", message: "The clipboard is busy." });
  click("Copy details"); await flush(); render();
  save.mockResolvedValueOnce({ ok: false, reason: "write_failed", snapshot: { preferences: DEFAULT_PREFERENCES, notice: null } });
  (toggle().props.onClick as () => void)(); await flush(); render();
  selectableIn(autoRow()!.props.children as ReactNode, element => element.type === "p" && classes(element).includes("error"));
  // Copy failed and auto-check failed lines are every error line on the page except the row error above.
  for (const line of errorTexts()) expect(classes(line)).toContain("selectable");
  expect(errorTexts().length).toBeGreaterThanOrEqual(3);

  resetHooks(); render(); reply(null); await flush(); render();
  selectableIn(tree, element => element.type === "p" && words(element.props.children) === "Couldn’t read the versions.");
});

// DESIGN 'Busy action' (the list Retry's model): Retry keeps its line and focus while the read or save is out.
const retryButtons = () => all(tree).filter(element => element.type === "button" && words(element.props.children) === "Retry");
test("the versions Retry keeps the failed line while About is read again, busy, with no Checking rows under it", async () => {
  render(); push(snap({ kind: "upToDate", manual: false })); render();
  reply(null); await flush(); render();
  const retry = retryButtons()[0]!;
  expect(all(tree).find(element => element.props.id === retry.props["aria-describedby"])).toBeDefined();
  (retry.props.onClick as () => void)(); render();
  expect(doan.readAbout).toHaveBeenCalledTimes(2);
  expect(text()).toContain("Couldn’t read the versions.");
  expect(retryButtons()[0]!.props).toMatchObject({ "aria-busy": true, "aria-disabled": true });
  expect(all(tree).some(element => element.props["data-about"] === "cli")).toBe(false);
  (retryButtons()[0]!.props.onClick as () => void)();
  expect(doan.readAbout).toHaveBeenCalledTimes(2);
  reply(null); await flush(); render();
  expect(retryButtons()[0]!.props["aria-busy"]).toBeUndefined();
  (retryButtons()[0]!.props.onClick as () => void)(); render();
  reply(READ); await flush(); render();
  expect(text()).not.toContain("Couldn’t read the versions.");
  expect(words(row("cli").props.children)).toContain("/Applications/Doan.app/Contents/Resources/bin/doan");
});

test("a version row's Retry keeps its line while About is read again, busy, instead of Checking", async () => {
  render();
  reply({ ...READ, cli: { ...READ.cli, version: null } }); await flush(); render();
  (retryButtons()[0]!.props.onClick as () => void)(); render();
  expect(words(row("cli").props.children)).toContain("Couldn’t read the doan command’s version.");
  expect(words(row("cli").props.children)).not.toContain("Checking");
  for (const retry of retryButtons()) expect(retry.props).toMatchObject({ "aria-busy": true, "aria-disabled": true });
});

test("the automatic-check Retry keeps its line while the save is out, busy", async () => {
  render(); push(snap({ kind: "upToDate", manual: false })); render();
  save.mockResolvedValueOnce({ ok: false, reason: "write_failed", snapshot: { preferences: DEFAULT_PREFERENCES, notice: null } });
  (toggle().props.onClick as () => void)(); await flush(); render();
  let answer!: (value: unknown) => void;
  save.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  const retry = () => all(autoRow()!.props.children as ReactNode).find(element => element.type === "button" && words(element.props.children) === "Retry")!;
  (retry().props.onClick as () => void)(); render();
  expect(words(autoRow()!.props.children)).toContain("Couldn’t save your automatic-check choice.");
  expect(retry().props).toMatchObject({ "aria-busy": true, "aria-disabled": true });
  answer({ ok: true, snapshot: { preferences: DEFAULT_PREFERENCES, notice: null } }); await flush(); render();
  expect(words(autoRow()!.props.children)).not.toContain("Couldn’t save");
});
