import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { UsageEntry, UsageWindow } from "../main/agentAuth/usageTypes";

// The button's state (subscription, reads, the minute tick, rows coming and going, the last provider leaving,
// a canvas press, folding) with hooks as plain state.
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
    useState: (initial: unknown) => {
      const index = hooks.cursor++;
      if (!(index in hooks.states)) hooks.states[index] = typeof initial === "function" ? (initial as () => unknown)() : initial;
      return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? (next as (value: unknown) => unknown)(hooks.states[index]) : next; }];
    },
    useRef: (value: unknown) => { const index = hooks.refCursor++; if (!(index in hooks.refs)) hooks.refs[index] = { current: value }; return hooks.refs[index]; },
    useEffect: effect, useLayoutEffect: effect,
    useId: () => ":u1:",
  };
});
vi.mock("react-dom", async original => ({ ...await original<typeof import("react-dom")>(), flushSync: (run: () => void) => run() }));
const { AgentUsageButton } = await import("./AgentUsageButton");
const { holdHeaderNoDrag } = await import("./headerNoDrag");
type ViewProps = import("./AgentUsageButton").UsageViewProps;

const NOW = Date.UTC(2026, 10, 5, 12, 0, 0);
const MIN = 60_000;
const win = (over: Partial<UsageWindow> = {}): UsageWindow => ({ id: "five_hour", label: "5-hour", usedPercent: 42, resetsAt: NOW + 130 * MIN, ...over });
const ok = (provider: UsageEntry["provider"], over: Partial<UsageEntry> = {}): UsageEntry => ({ provider, reading: { status: "ok", windows: [win()], readAt: NOW - 30_000 }, inFlight: false, ...over });

let doan: { onAgentUsage: ReturnType<typeof vi.fn>; readAgentUsage: ReturnType<typeof vi.fn> };
let deliver: (entries: UsageEntry[]) => void;
let unsubscribe: ReturnType<typeof vi.fn>;
let observed: (() => void) | null;
beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = [];
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  unsubscribe = vi.fn(); observed = null;
  doan = {
    onAgentUsage: vi.fn((listener: (entries: UsageEntry[]) => void) => { deliver = listener; return unsubscribe; }),
    readAgentUsage: vi.fn(async () => []),
  };
  vi.stubGlobal("window", { doan });
  // A focused window: the activation hand-off focuses once and waits for nothing.
  vi.stubGlobal("document", { hasFocus: () => true, querySelectorAll: () => [] });
  vi.stubGlobal("ResizeObserver", class { constructor(run: () => void) { observed = run; } observe() {} disconnect() { observed = null; } });
  vi.stubGlobal("getComputedStyle", () => ({ paddingRight: "8px" }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const openSettings = vi.fn(() => true);
let pressListener: (() => void) | null = null;
const canvasPress = vi.fn((listener: () => void) => { pressListener = listener; return () => { pressListener = null; }; });
// Renders, runs the effects that render scheduled, and renders again until nothing is pending.
function render(): ViewProps | null {
  let view: ReactElement<ViewProps> | null = null;
  for (let pass = 0; pass < 5; pass++) {
    hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0;
    view = AgentUsageButton({ openSettings, canvasPress }) as ReactElement<ViewProps> | null;
    if (!hooks.pending.length) break;
    for (const run of hooks.pending.splice(0)) run();
  }
  return view?.props ?? null;
}
// The trigger the view would mount, inside a header whose tabs end `modesRight` and whose own right edge is 952.
function mountButton(view: ViewProps, modesRight = 660, anchor: unknown = null) {
  const tab = { focus: vi.fn() };
  const declared = new Map<string, string>();
  const style = { setProperty: (name: string, value: string) => { declared.set(name, value); }, removeProperty: (name: string) => { declared.delete(name); }, getPropertyValue: (name: string) => declared.get(name) ?? "" };
  const header = {
    style,
    getBoundingClientRect: () => ({ right: 952 }),
    querySelector: (selector: string) => selector === ".shell-modes" ? { getBoundingClientRect: () => ({ right: modesRight }) } : selector === '.shell-modes [aria-current="page"]' ? tab : selector === ".update-anchor" ? anchor : null,
  };
  const button = { closest: (selector: string) => selector === "header" ? header : null, isConnected: true, focus: vi.fn() };
  (view.buttonRef as (node: unknown) => void)(button);
  return { header, tab, button };
}
const closeEvent = () => ({ preventDefault: vi.fn() });

test("subscribes to usage once, draws nothing without a provider with usage, and unsubscribes", () => {
  expect(render()).toBeNull();
  expect(doan.onAgentUsage).toHaveBeenCalledOnce();
  deliver([{ provider: "antigravity", inFlight: false }]);
  expect(render()!.rings.map(ring => ring.provider)).toEqual(["antigravity"]);
  deliver([ok("claude")]);
  expect(render()!.rings.map(ring => ring.provider)).toEqual(["claude"]);
  for (const effect of hooks.effects) effect?.cleanup?.();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

test("opening reads with the open trigger; closing reads nothing", () => {
  deliver = () => {}; render(); deliver([ok("claude"), ok("codex")]);
  let view = render()!;
  expect(view.open).toBe(false);
  view.onOpenChange(true);
  view = render()!;
  expect(view.open).toBe(true);
  expect(doan.readAgentUsage).toHaveBeenCalledWith("open");
  view.onOpenChange(false);
  expect(render()!.open).toBe(false);
  expect(doan.readAgentUsage).toHaveBeenCalledOnce();
});

test("Refresh usage reads with the refresh trigger on every press while the rows keep their values", () => {
  render(); deliver([ok("claude")]);
  let view = render()!; view.onOpenChange(true); view = render()!;
  view.onRefresh(); view.onRefresh();
  expect(doan.readAgentUsage.mock.calls).toEqual([["open"], ["refresh"], ["refresh"]]);
  deliver([ok("claude", { inFlight: true })]);
  view = render()!;
  expect(view.busy).toBe(true);
  expect(view.rows[0]).toMatchObject({ read: "Updating", windows: [{ text: "42% used · resets in 2h 10m" }] });
});

test("Agent settings closes the popover, keeps Radix from taking focus back and opens Settings > Agents", () => {
  render(); deliver([ok("claude")]);
  let view = render()!; mountButton(view); view.onOpenChange(true); view = render()!;
  view.onSettings();
  view = render()!;
  expect(view.open).toBe(false);
  expect(openSettings).toHaveBeenCalledOnce();
  const event = closeEvent(); view.onCloseAutoFocus(event as unknown as Event);
  expect(event.preventDefault).toHaveBeenCalled();
});

test("Agent settings on a locked page opens nothing and returns focus to the button", () => {
  render(); deliver([ok("claude")]);
  let view = render()!; const { button } = mountButton(view); view.onOpenChange(true); view = render()!;
  const body = {};
  vi.stubGlobal("document", { body, activeElement: body });
  openSettings.mockReturnValueOnce(false);
  view.onSettings();
  view = render()!;
  expect(view.open).toBe(false);
  const event = closeEvent(); view.onCloseAutoFocus(event as unknown as Event);
  expect(button.focus).toHaveBeenCalledOnce();
});

test("redraws when a window's reset time passes while closed, with the delay kept under the timer limit", () => {
  const timeout = vi.spyOn(globalThis, "setTimeout");
  render(); deliver([ok("claude", { reading: { status: "ok", windows: [win({ usedPercent: 95, resetsAt: NOW + 5 * MIN })], readAt: NOW } }), ok("codex", { reading: { status: "ok", windows: [win({ resetsAt: NOW + 30 * 24 * 60 * MIN })], readAt: NOW } })]);
  expect(render()!.rings[0]).toMatchObject({ value: 95, full: true });
  expect(timeout.mock.calls.some(([, delay]) => delay === 5 * MIN)).toBe(true);
  vi.advanceTimersByTime(5 * MIN);
  expect(render()!.rings[0]).toMatchObject({ value: null, full: false });
  // The 30-day window is past setTimeout's 2^31 − 1 ms; an overflowing delay would fire at once and spin.
  expect(timeout.mock.calls.every(([, delay]) => typeof delay !== "number" || delay <= 2 ** 31 - 1)).toBe(true);
  expect(vi.getTimerCount()).toBe(1);
});

test("a reset past the timer limit is waited for again after the capped timer fires, and redraws when it passes", () => {
  const CAP = 2 ** 31 - 1, resetsAt = NOW + 30 * 24 * 60 * MIN;
  render(); deliver([ok("codex", { reading: { status: "ok", windows: [win({ usedPercent: 95, resetsAt })], readAt: NOW } })]);
  expect(render()!.rings[0]).toMatchObject({ value: 95 });
  vi.advanceTimersByTime(CAP);
  render();
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(resetsAt - Date.now());
  expect(render()!.rings[0]).toMatchObject({ value: null });
});

// Radix's non-modal popover hands focus back only when nothing was pressed outside; its close focus runs a tick
// after the press, so the press's own focus is already in place.
test("Escape or an outside press on a blank area returns focus to the button", () => {
  const body = {};
  vi.stubGlobal("document", { body, activeElement: body });
  render(); deliver([ok("claude")]);
  let view = render()!; const { button } = mountButton(view); view.onOpenChange(true); view = render()!;
  view.onOpenChange(false); view = render()!;
  const event = closeEvent(); view.onCloseAutoFocus(event as unknown as Event);
  expect(event.preventDefault).toHaveBeenCalled();
  expect(button.focus).toHaveBeenCalledOnce();
});

// Focus handed back after a pointer press must not open the button's tooltip; Escape keeps it, as the shared
// tooltip does on a keyboard return.
test("focus handed back after an outside press does not open the button's tooltip; after Escape it may", () => {
  const body = {};
  vi.stubGlobal("document", { body, activeElement: body });
  render(); deliver([ok("claude")]);
  let view = render()!; const { button } = mountButton(view); view.onOpenChange(true); view = render()!;
  // As in the DOM, focus() fires the button's focus handler before it returns.
  let focusEvent = closeEvent();
  button.focus.mockImplementation(() => view.onButtonFocus(focusEvent as never));
  view.onPointerDownOutside();
  view.onOpenChange(false); view = render()!;
  view.onCloseAutoFocus(closeEvent() as unknown as Event);
  expect(button.focus).toHaveBeenCalledOnce();
  expect(focusEvent.preventDefault).toHaveBeenCalled();
  const later = closeEvent(); view.onButtonFocus(later as never);
  expect(later.preventDefault).not.toHaveBeenCalled();
  view.onOpenChange(true); view = render()!;
  focusEvent = closeEvent();
  view.onOpenChange(false); view = render()!;
  view.onCloseAutoFocus(closeEvent() as unknown as Event);
  expect(button.focus).toHaveBeenCalledTimes(2);
  expect(focusEvent.preventDefault).not.toHaveBeenCalled();
});

test("an outside press that focused another control keeps focus there", () => {
  const field = {};
  vi.stubGlobal("document", { body: {}, activeElement: field });
  render(); deliver([ok("claude")]);
  let view = render()!; const { button } = mountButton(view); view.onOpenChange(true); view = render()!;
  view.onOpenChange(false); view = render()!;
  const event = closeEvent(); view.onCloseAutoFocus(event as unknown as Event);
  expect(event.preventDefault).toHaveBeenCalled();
  expect(button.focus).not.toHaveBeenCalled();
});

test("opening puts focus on the popover body", () => {
  render(); deliver([ok("claude")]);
  const view = render()!;
  const list = { focus: vi.fn() };
  (view.listRef as (node: unknown) => void)(list);
  const event = closeEvent(); view.onOpenAutoFocus(event as unknown as Event);
  expect(event.preventDefault).toHaveBeenCalled();
  expect(list.focus).toHaveBeenCalled();
});

test("updates relative times every minute only while open", () => {
  render(); deliver([ok("claude")]);
  let view = render()!;
  vi.advanceTimersByTime(2 * MIN);
  expect(render()!.rows[0]!.read).toBe("Updated 2m ago");
  // One timer waits for the window's reset; the minute tick comes and goes with the popover.
  expect(vi.getTimerCount()).toBe(1);
  view = render()!; view.onOpenChange(true); render();
  expect(vi.getTimerCount()).toBe(2);
  vi.advanceTimersByTime(MIN);
  expect(render()!.rows[0]!.read).toBe("Updated 3m ago");
  view = render()!; view.onOpenChange(false); render();
  expect(vi.getTimerCount()).toBe(1);
});

test("a provider signing out loses its row and one signing in starts at Reading usage", () => {
  render(); deliver([ok("claude"), ok("codex")]);
  let view = render()!; view.onOpenChange(true); view = render()!;
  deliver([ok("claude")]);
  view = render()!;
  expect(view.rows.map(row => row.provider)).toEqual(["claude"]);
  expect(view.open).toBe(true);
  deliver([ok("claude"), { provider: "copilot", inFlight: true }]);
  view = render()!;
  expect(view.rows.map(row => [row.provider, row.note?.text ?? null])).toEqual([["claude", null], ["copilot", "Reading usage"]]);
});

test("when the last provider signs out the popover closes and focus goes to the current header tab", () => {
  render(); deliver([ok("claude")]);
  let view = render()!; const { tab } = mountButton(view); view.onOpenChange(true); view = render()!;
  deliver([]);
  expect(render()).toBeNull();
  expect(tab.focus).toHaveBeenCalledOnce();
  deliver([ok("codex")]);
  expect(render()!.open).toBe(false);
});

// A usage push can sign the last provider out while the window is behind; activation then restores the gone popover's
// focus to the first control (POSTMORTEM 2026-11-17 'Window activation put focus on Hide sidebar'), so the hand-off to
// the current tab is made again.
test("when the last provider signs out with the window in the background, the current tab takes focus again on activation", () => {
  render(); deliver([ok("claude")]);
  let view = render()!; const { tab } = mountButton(view); view.onOpenChange(true); view = render()!;
  const target = Object.assign(new EventTarget(), { doan });
  vi.stubGlobal("window", target);
  vi.stubGlobal("document", { hasFocus: () => false, querySelectorAll: () => [] });
  deliver([]);
  expect(render()).toBeNull();
  expect(tab.focus).toHaveBeenCalledOnce();
  target.dispatchEvent(new Event("focus"));
  vi.runAllTimers();
  expect(tab.focus).toHaveBeenCalledTimes(3);
});

test("a press in the canvas closes it and keeps focus in the canvas", () => {
  render(); deliver([ok("claude")]);
  let view = render()!; mountButton(view); view.onOpenChange(true); view = render()!;
  expect(pressListener).not.toBeNull();
  pressListener!();
  view = render()!;
  expect(view.open).toBe(false);
  const event = closeEvent(); view.onCloseAutoFocus(event as unknown as Event);
  expect(event.preventDefault).toHaveBeenCalled();
  expect(pressListener).toBeNull();
});

test("folds when the header's free end is too narrow for every ring", () => {
  render(); deliver([ok("claude"), ok("codex"), ok("grok"), ok("copilot")]);
  let view = render()!;
  expect(view.folded).toBe(false);
  mountButton(view, 952 - 8 - 100);
  view = render()!;
  expect(view.folded).toBe(true);
  expect(observed).not.toBeNull();
  (view.buttonRef as (node: unknown) => void)(null);
  expect(observed).toBeNull();
});

// The update button sits after Agent usage (8 from it), so the fold measures up to the button's start and
// re-measures when it appears, changes or goes.
test("the fold leaves room for the header's update button and re-measures when it changes", () => {
  const targets: unknown[] = [];
  vi.stubGlobal("ResizeObserver", class { constructor(run: () => void) { observed = run; } observe(target: unknown) { targets.push(target); } disconnect() { observed = null; } });
  vi.stubGlobal("getComputedStyle", (element: { margin?: string }) => ({ paddingRight: "8px", marginLeft: element.margin ?? "0px" }));
  render(); deliver([ok("claude"), ok("codex"), ok("grok"), ok("copilot")]);
  let view = render()!;
  // Four rings need 8 + 4·24 + 3·4 + 8 = 124 beside the tabs; the header's end leaves 952 − 8 − 800 = 144. An empty
  // anchor (no update) takes no room.
  let shown = false;
  const anchor = { margin: "8px", getBoundingClientRect: () => shown ? { left: 952 - 8 - 120, right: 952 - 8, width: 120 } : { left: 0, right: 0, width: 0 } };
  mountButton(view, 800, anchor);
  expect(targets).toContain(anchor);
  view = render()!;
  expect(view.folded).toBe(false);
  // The button appears, 120 wide: the rings end at 952 − 8 − 120 − 8.
  shown = true; observed!();
  view = render()!;
  expect(view.folded).toBe(true);
  shown = false; observed!();
  view = render()!;
  expect(view.folded).toBe(false);
});

// Electron ignored an app-region change made through a .top:has() rule, so the open popover sets no-drag inline
// on the header and takes it off when it closes.
test("the header is no-drag inline while the popover is open, and drags again once it closes", () => {
  render(); deliver([ok("claude")]);
  let view = render()!;
  const { header } = mountButton(view);
  const region = () => header.style.getPropertyValue("-webkit-app-region");
  expect(region()).toBe("");
  view.onOpenChange(true);
  view = render()!;
  expect(region()).toBe("no-drag");
  view.onOpenChange(false);
  render();
  expect(region()).toBe("");
});

// The last provider signing out under the open popover removes the button; Restart to Update's popover still
// holds the header, so it stays no-drag until that one lets go.
test("Agent usage going away while open keeps the header no-drag while the update popover holds it", () => {
  render(); deliver([ok("claude")]);
  let view = render()!;
  const { header } = mountButton(view);
  const region = () => header.style.getPropertyValue("-webkit-app-region");
  const update = holdHeaderNoDrag(header as unknown as HTMLElement, {});
  view.onOpenChange(true); view = render()!;
  expect(region()).toBe("no-drag");
  deliver([]);
  expect(render()).toBeNull();
  expect(region()).toBe("no-drag");
  update();
  expect(region()).toBe("");
});

// Restart to Update's popover open under the same header keeps it no-drag after this one closes; unmounting while
// open lets it drag again.
test("closing this popover while the update popover is open keeps the header no-drag", () => {
  render(); deliver([ok("claude")]);
  let view = render()!;
  const { header } = mountButton(view);
  const region = () => header.style.getPropertyValue("-webkit-app-region");
  view.onOpenChange(true); view = render()!;
  const update = holdHeaderNoDrag(header as unknown as HTMLElement, {});
  view.onOpenChange(false); view = render()!;
  expect(region()).toBe("no-drag");
  update();
  expect(region()).toBe("");
  view.onOpenChange(true); render();
  for (const effect of hooks.effects) effect?.cleanup?.();
  expect(region()).toBe("");
});
