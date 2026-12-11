import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { FolderEntry } from "../main/view";
import { CANVAS_CHIP_COMPOSING, CANVAS_CHIP_PICKING, CANVAS_CHIP_SENDING, canvasChipTarget } from "./canvasChip";
import { beginCanvasDrag, beginPointerChipDrag, CANVAS_DRAG_TYPE, cancelPointerChipDrag, chipComposer, dropPointerChipDrag, endCanvasDrag, movePointerChipDrag, pointerChipDragging } from "./canvasChipDrag";
import { ADD_TO_MESSAGE_CAPTURING, ANCHOR_LIMIT_TEXT } from "./canvasPicker";
import type { Anchor } from "../main/conversation/types";
import type { AuthSnapshot } from "../main/agentAuth/ipc";
import { authStatus } from "../main/agentAuth/state";
import type { AuthState, Provider } from "../main/agentAuth/types";
import { plainText, textSegments, type FieldSegment } from "./anchorField";
import * as Parts from "./ComposerParts";
import { DockedComposer, QueueRows, SEND_NOW_REFUSED_TEXT, type DockedComposerProps, type DockedOutcome, type DockedFieldLink } from "./DockedComposer";
import { canvasGoneText, draftKey, EMPTY_DRAFT, type DockedDraft, type DockedMode } from "./dockedRules";
import { emptyComposer, HeroComposer } from "./HomeComposerView";
import type { ModelPickerView } from "./homeComposer";
import { localClock, queueButtonHint, queueStatusLine } from "./limitReset";

// Hooks run as plain state so the composer's handlers can be called without a DOM (HomeComposerView.interaction).
const hooks = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: unknown }[], cursor: 0, refCursor: 0, effects: [] as (() => unknown)[] }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useId: () => "id",
  useReducer: () => [0, () => {}],
  useEffect: (effect: () => unknown) => { hooks.effects.push(effect); },
  useLayoutEffect: (effect: () => unknown) => { hooks.effects.push(effect); },
  useImperativeHandle: (ref: { current: unknown } | undefined, create: () => Record<string, unknown>) => {
    const handle = create();
    if (ref && "sendAll" in handle) ref.current = handle;
  },
  useRef: (value: unknown) => { const index = hooks.refCursor++; if (!(index in hooks.refs)) hooks.refs[index] = { current: value }; return hooks.refs[index]; },
  useState: (value: unknown) => { const index = hooks.cursor++; if (!(index in hooks.states)) hooks.states[index] = typeof value === "function" ? (value as () => unknown)() : value; return [hooks.states[index], (next: unknown) => { hooks.states[index] = typeof next === "function" ? (next as (v: unknown) => unknown)(hooks.states[index]) : next; }]; },
}));

function status(provider: Provider) {
  const state: AuthState = { provider, generation: 1, verified: true, expired: false, connection: { provider, connectionId: "c", profile: provider, account: { id: "a", workspace: "org", email: "ada@example.com" } }, attempt: null, error: null, phase: "connected" };
  return authStatus(state, { cli: "found", version: "supported", tools: "ready" }, 1);
}
const AUTH: AuthSnapshot = { revision: 1, providers: [status("claude")] };
const PICKER: ModelPickerView = { trigger: { provider: "claude", label: "Opus 5.5", ariaLabel: "Agent: Claude Code, model Opus 5.5", placeholder: false, isDefault: false }, groups: [], effort: null };
const A: DockedMode = { kind: "existing", conversationId: "a", provider: "claude" };
const B: DockedMode = { kind: "existing", conversationId: "b", provider: "claude" };

beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.effects = [];
  vi.stubGlobal("queueMicrotask", (run: () => void) => run());
  vi.stubGlobal("getComputedStyle", () => ({ lineHeight: "20px" }));
  // A focused window: the activation hand-off focuses once and waits for nothing.
  vi.stubGlobal("document", { hasFocus: () => true, querySelectorAll: () => [] });
});
afterEach(() => vi.unstubAllGlobals());

const PRIMITIVES = new Set<unknown>(Object.values(Parts));
function expand(type: unknown, props: Record<string, unknown>): ReactNode {
  if (typeof type === "function") return (type as (p: unknown) => ReactNode)(props);
  return (type as { render(p: unknown, ref: unknown): ReactNode }).render(props, props.ref ?? null);
}
function elements(node: ReactNode, withQueue = false): Record<string, unknown>[] {
  return Children.toArray(node).flatMap(child => {
    if (!isValidElement<{ children?: ReactNode; [key: string]: unknown }>(child)) return [];
    if (withQueue && child.type === QueueRows) return [child.props, ...elements(expand(child.type, child.props), true)];
    // QueueButtonLife's render prop exposes the real button refs without adding child hook slots to this harness.
    if (withQueue && typeof child.props.children === "function") {
      return elements((child.props.children as (life: () => void) => ReactNode)(() => {}), true);
    }
    // The field's own props (value, onChange, readOnly) are kept beside the element it draws.
    if (PRIMITIVES.has(child.type)) return [...(child.type === Parts.ComposerField ? [child.props] : []), ...elements(expand(child.type, child.props), withQueue)];
    return [child.props, ...elements(child.props.children, withQueue)];
  });
}
// The card's children as drawn, primitives not expanded: [type name, key] in order.
function cardChildren(root: ReactNode): [string, string | null][] {
  const card = Children.toArray((root as ReactElement<{ children: ReactNode }>).props.children).find(child => isValidElement(child) && child.type === Parts.ComposerCard) as ReactElement<{ children: ReactNode }>;
  return Children.toArray(card.props.children).filter(isValidElement).map(child => [typeof child.type === "string" ? child.type : (child.type as { displayName?: string; name?: string; render?: { name: string } }).render?.name ?? (child.type as { name: string }).name, child.key]);
}

function setup(patch: Partial<DockedComposerProps> = {}, drafts: [string, DockedDraft][] = []) {
  const store = { current: new Map<string, DockedDraft>(drafts) as ReadonlyMap<string, DockedDraft> };
  const send = vi.fn(async (_request: unknown): Promise<DockedOutcome> => ({ ok: true }));
  const queue = vi.fn(async (_request: unknown): Promise<DockedOutcome> => ({ ok: true }));
  const props: DockedComposerProps = {
    skills: [], onSkillsWanted: () => {},
    mode: A, project: "doan-design", homeDirectory: null, placeholder: "Reply, / for presets",
    drafts: store.current, onDrafts: update => { store.current = update(store.current); props.drafts = store.current; },
    auth: AUTH, picker: PICKER, provider: "claude", effort: null,
    onPickerOpen: vi.fn(), onPickModel: vi.fn(), onPickEffort: vi.fn(), onPickFast: vi.fn(), onSettings: vi.fn(),
    presets: undefined, suggested: [], onPresetsOpen: vi.fn(), onPresetsRetry: vi.fn(),
    thumbnails: {}, onAttach: vi.fn(), onPastedText: vi.fn(async () => true), onFiles: vi.fn(), onAttachmentRemoved: vi.fn(),
    turn: "idle", canvasGone: false, queued: [],
    onSend: send, onQueue: queue, onStop: vi.fn(), onRemoveQueued: vi.fn(async () => true),
    ...patch,
  };
  const draw = () => { hooks.cursor = 0; hooks.refCursor = 0; hooks.effects = []; return DockedComposer(props); };
  const render = (withQueue = false) => elements(draw(), withQueue);
  return { store, send, queue, props, draw, render };
}
const find = (tree: Record<string, unknown>[], test: (props: Record<string, unknown>) => boolean) => { const found = tree.find(test); if (!found) throw new Error("not found"); return found; };
const field = (tree: Record<string, unknown>[]) => find(tree, props => props["aria-label"] === "Message");
// ComposerField's props: its value as segments, onChange and readOnly.
const input = (tree: Record<string, unknown>[]) => find(tree, props => typeof props.onKey === "function" && "value" in props);
const type = (tree: Record<string, unknown>[], text: string) => (input(tree).onChange as (value: FieldSegment[]) => void)(textSegments(text));
const shownText = (tree: Record<string, unknown>[]) => plainText(input(tree).value as FieldSegment[]);
const button = (tree: Record<string, unknown>[], label: string) => find(tree, props => props["aria-label"] === label);
const enter = () => ({ key: "Enter", shiftKey: false, keyCode: 13, nativeEvent: { isComposing: false }, preventDefault: vi.fn() });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const draft = (text: string, shape: DockedDraft["shape"] = "capsule"): DockedDraft => ({ ...EMPTY_DRAFT, segments: textSegments(text), shape });
const draftText = (value: DockedDraft | undefined) => plainText(value?.segments ?? []);

test("the field is the same element, at the same place and with the same key, in both shapes", () => {
  const capsule = cardChildren(setup({}, [["conversation:a", draft("Short", "capsule")]]).draw());
  const box = cardChildren(setup({}, [["conversation:a", draft("Short", "box")]]).draw());
  expect(box).toEqual(capsule);
  expect(capsule.find(([name]) => name === "ComposerField")?.[1]).toBe(".$field");
});

test("typing a line break makes a box; the box stays when the text fits one line again, and only emptying returns to a capsule", () => {
  const { store, render } = setup();
  const change = (text: string) => type(render(), text);
  change("one");
  expect(store.current.get("conversation:a")?.shape).toBe("capsule");
  change("one\ntwo");
  expect(store.current.get("conversation:a")?.shape).toBe("box");
  change("one");
  expect(store.current.get("conversation:a")?.shape).toBe("box");
  change("");
  expect(store.current.get("conversation:a")?.shape).toBe("capsule");
});

test("a capsule whose text wraps at its own width becomes a box after the draw", () => {
  const { store, draw } = setup({}, [["conversation:a", draft("A long line that wraps in the capsule")]]);
  draw();
  hooks.refs[2]!.current = { element: () => ({ scrollHeight: 40 }) };
  for (const effect of hooks.effects) effect();
  expect(store.current.get("conversation:a")?.shape).toBe("box");
});

test("each conversation keeps its own draft, and a switch shows the other draft in the same render", () => {
  const { props, render } = setup({}, [["conversation:a", draft("For A")], ["conversation:b", draft("For B")]]);
  expect(shownText(render())).toBe("For A");
  props.mode = B;
  expect(shownText(render())).toBe("For B");
  expect(draftKey({ kind: "new", root: "/r" })).toBe("root:/r");
});

test("an accepted send empties the field, returns it to a capsule and keeps focus in it", async () => {
  const { store, send, render } = setup({}, [["conversation:a", draft("Make the header lighter", "box")]]);
  const focus = vi.fn();
  render();
  hooks.refs[2]!.current = { focus };
  (field(render()).onKeyDown as (event: unknown) => void)(enter());
  await flush();
  expect(send).toHaveBeenCalledWith({ text: "Make the header lighter", anchors: [], attachments: [] });
  expect(store.current.get("conversation:a")).toEqual(EMPTY_DRAFT);
  expect(focus).toHaveBeenCalled();
});

// A reply can come back after the person switched away; activation then restores the element focused before (POSTMORTEM
// 2026-11-17 'Window activation put focus on Hide sidebar'), so the field takes focus again, only while the same draft shows.
test("a send answered with the window in the background focuses the field again on activation, only while its draft shows", async () => {
  for (const [outcome, switched] of [[{ ok: true }, false], [{ error: "unknown" }, false], [{ ok: true }, true]] as const) {
    hooks.states = []; hooks.refs = [];
    let answer: (outcome: DockedOutcome) => void = () => {};
    const { props, render } = setup({ onSend: vi.fn(() => new Promise<DockedOutcome>(resolve => { answer = resolve; })) }, [["conversation:a", draft("Make the header lighter")]]);
    const focus = vi.fn();
    render();
    hooks.refs[2]!.current = { focus, composing: () => false };
    const win = new EventTarget();
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", { hasFocus: () => false, querySelectorAll: () => [] });
    (field(render()).onKeyDown as (event: unknown) => void)(enter());
    if (switched) { props.mode = B; render(); }
    answer(outcome);
    await flush();
    expect(focus).toHaveBeenCalledTimes(switched ? 0 : 1);
    win.dispatchEvent(new Event("focus"));
    await flush();
    expect(focus).toHaveBeenCalledTimes(switched ? 0 : 3);
  }
});

test("while the turn runs, Enter on an empty field does nothing, Stop stops, and text queues", async () => {
  const { send, queue, props, render, store } = setup({ turn: "running" });
  (field(render()).onKeyDown as (event: unknown) => void)(enter());
  expect(props.onStop).not.toHaveBeenCalled();
  (button(render(), "Stop").onClick as () => void)();
  expect(props.onStop).toHaveBeenCalledTimes(1);
  store.current = new Map([["conversation:a", draft("Also shorten the caption")]]); props.drafts = store.current;
  (button(render(), "Queue").onClick as () => void)();
  await flush();
  expect(queue).toHaveBeenCalledWith({ text: "Also shorten the caption", anchors: [], attachments: [] });
  expect(send).not.toHaveBeenCalled();
  expect(store.current.get("conversation:a")).toEqual(EMPTY_DRAFT);
});

// Holding: nothing runs to stop, so an empty field is a disabled Send; text queues by Enter and Control+Enter (no Send now
// while holding); queue rows bring Stop back.
test("while holding, an empty field is a disabled Send, text queues by Enter and Control+Enter, and queue rows show Stop", async () => {
  const { send, queue, props, render, store } = setup({ turn: "holding" });
  expect(() => button(render(), "Stop")).toThrow("not found");
  expect(button(render(), "Send").disabled).toBe(true);
  (field(render()).onKeyDown as (event: unknown) => void)(enter());
  await flush();
  expect(send).not.toHaveBeenCalled(); expect(queue).not.toHaveBeenCalled(); expect(props.onStop).not.toHaveBeenCalled();
  store.current = new Map([["conversation:a", draft("Also shorten the caption")]]); props.drafts = store.current;
  expect(button(render(), "Queue").disabled).toBe(false);
  (field(render()).onKeyDown as (event: unknown) => void)(enter());
  await flush();
  expect(queue).toHaveBeenCalledWith({ text: "Also shorten the caption", anchors: [], attachments: [] });
  store.current = new Map([["conversation:a", draft("And the footer")]]); props.drafts = store.current;
  (field(render()).onKeyDown as (event: unknown) => void)({ ...enter(), ctrlKey: true });
  await flush();
  expect(queue).toHaveBeenLastCalledWith({ text: "And the footer", anchors: [], attachments: [] });
  expect(send).not.toHaveBeenCalled();
  props.queued = [{ id: "q1", text: "Also shorten the caption" }];
  (button(render(), "Stop").onClick as () => void)();
  expect(props.onStop).toHaveBeenCalledTimes(1);
});

// POSTMORTEM 2026-10-24: a control that changes under focus decides where focus goes.
test("focus on Stop moves to the field when Stop becomes a disabled Send; focus elsewhere stays", () => {
  for (const focused of ["stop", "elsewhere"] as const) {
    hooks.states = []; hooks.refs = [];
    const { props, render } = setup({ turn: "running" });
    render();
    const slot = { tagName: "BUTTON" }, other = { tagName: "BUTTON" }, focus = vi.fn();
    hooks.refs[2]!.current = { focus, element: () => null, composing: () => false };
    hooks.refs[4]!.current = { querySelector: (selector: string) => selector === ".composer-send" ? slot : null };
    vi.stubGlobal("document", { activeElement: focused === "stop" ? slot : other, hasFocus: () => true });
    props.turn = "holding";
    render();
    for (const effect of hooks.effects) effect();
    expect(focus).toHaveBeenCalledTimes(focused === "stop" ? 1 : 0);
    // A later render with the same slot moves nothing again.
    focus.mockClear();
    render();
    for (const effect of hooks.effects) effect();
    expect(focus).not.toHaveBeenCalled();
  }
});

// The background line's Stop is the composer's slot; the host holds the press until main answers (useBackgroundStop).
describe("the slot's Stop of background work a done turn left running", () => {
  const work = (stopping = false) => ({ turnId: "t1", stopping });
  const fieldFocus = () => { const focus = vi.fn(); hooks.refs[2]!.current = { focus, element: () => null, composing: () => false }; return focus; };

  test("stops that turn's work, not the turn, and leaves focus on the slot", () => {
    for (const turn of ["idle", "holding"] as const) {
      hooks.states = []; hooks.refs = [];
      const onStopBackground = vi.fn();
      const { props, render } = setup({ turn, background: work(), onStopBackground, queued: turn === "holding" ? [{ id: "q1", text: "x" }] : [] });
      render();
      const focus = fieldFocus();
      const slot = button(render(), "Stop background work");
      expect(slot.disabled).toBe(false);
      (slot.onClick as () => void)();
      expect(onStopBackground).toHaveBeenCalledExactlyOnceWith("t1");
      expect(props.onStop).not.toHaveBeenCalled();
      expect(focus).not.toHaveBeenCalled();
    }
  });

  test("while stopping, a press does nothing", () => {
    const onStopBackground = vi.fn();
    const { props, render } = setup({ background: work(true), onStopBackground });
    const slot = button(render(), "Stopping background work");
    expect(slot["aria-disabled"]).toBe(true);
    expect(slot.disabled).toBeUndefined();
    (slot.onClick as () => void)();
    expect(onStopBackground).not.toHaveBeenCalled(); expect(props.onStop).not.toHaveBeenCalled();
  });

  test("typing while stopping makes the slot Send, which sends; Enter never stops", async () => {
    const onStopBackground = vi.fn();
    const { send, props, render, store } = setup({ background: work(true), onStopBackground });
    (field(render()).onKeyDown as (event: unknown) => void)(enter());
    store.current = new Map([["conversation:a", draft("Now the cart")]]); props.drafts = store.current;
    (button(render(), "Send").onClick as () => void)();
    await flush();
    expect(send).toHaveBeenCalledOnce();
    expect(onStopBackground).not.toHaveBeenCalled();
  });

  test("a report turn opening while stopping makes the slot the turn's Stop", () => {
    const onStopBackground = vi.fn();
    const { props, render } = setup({ background: work(true), onStopBackground });
    render();
    props.turn = "running";
    (button(render(), "Stop").onClick as () => void)();
    expect(props.onStop).toHaveBeenCalledOnce();
    expect(onStopBackground).not.toHaveBeenCalled();
  });

  // POSTMORTEM 2026-10-24 and 2026-11-17: the work ends and the slot becomes a disabled Send under focus.
  test("focus on the slot moves to the field when the work ends and the slot becomes a disabled Send", () => {
    const { props, render } = setup({ background: work(true), onStopBackground: vi.fn() });
    render();
    const slot = { tagName: "BUTTON" }, focus = fieldFocus();
    hooks.refs[4]!.current = { querySelector: (selector: string) => selector === ".composer-send" ? slot : null };
    vi.stubGlobal("document", { activeElement: slot, hasFocus: () => true });
    props.background = null;
    render();
    for (const effect of hooks.effects) effect();
    expect(focus).toHaveBeenCalledOnce();
  });

  // At the usage limit the idle slot is Queue, disabled on an empty field: a button that drops focus all the same.
  test("at the usage limit, focus on the slot moves to the field when the slot becomes a disabled Queue", () => {
    const { props, render } = setup({ background: work(true), onStopBackground: vi.fn(), limitResetsAt: new Date(Date.now() + 3_600_000).toISOString() });
    render();
    const slot = { tagName: "BUTTON" }, focus = fieldFocus();
    hooks.refs[4]!.current = { querySelector: (selector: string) => selector === ".composer-send" ? slot : null };
    vi.stubGlobal("document", { activeElement: slot, hasFocus: () => true });
    props.background = null;
    const tree = render();
    expect(button(tree, "Queue").disabled).toBe(true);
    for (const effect of hooks.effects) effect();
    expect(focus).toHaveBeenCalledOnce();
  });

  // Tab takes a shown suggestion, so Control+Tab (fieldTabKey) is the keyboard path from the field to the slot.
  test("with a suggestion shown, Tab takes it while Control+Tab moves focus from the field to the slot", () => {
    const tab = suggestionSetup({ background: work(), onStopBackground: vi.fn() });
    expect(button(tab.render(), "Stop background work").disabled).toBe(false);
    press(tab.render(), tabKey());
    expect(tab.handle.insertText).toHaveBeenCalledWith(SUGGESTION);

    hooks.states = []; hooks.refs = [];
    const onStopBackground = vi.fn();
    const ctrl = suggestionSetup({ background: work(), onStopBackground });
    expect(button(ctrl.render(), "Stop background work").disabled).toBe(false);
    const document: { activeElement: unknown; querySelectorAll: () => unknown[] } = { activeElement: null, querySelectorAll: () => [from, slot] };
    const from = { ownerDocument: document, tabIndex: 0 };
    const slot = { tabIndex: 0, closest: () => null, checkVisibility: () => true, focus: vi.fn(() => { document.activeElement = slot; }) };
    document.activeElement = from;
    const event = press(ctrl.render(), tabKey({ ctrlKey: true, currentTarget: from }));
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(ctrl.handle.insertText).not.toHaveBeenCalled();
    expect(slot.focus).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(slot);
    expect(onStopBackground).not.toHaveBeenCalled();
  });

  // The work can end with the window in the background; activation then focuses the field again (POSTMORTEM 2026-11-17).
  test("with the window in the background, the field takes focus again on activation", async () => {
    for (const limited of [false, true]) {
      hooks.states = []; hooks.refs = [];
      const { props, render } = setup({ background: work(true), onStopBackground: vi.fn(), ...limited ? { limitResetsAt: new Date(Date.now() + 3_600_000).toISOString() } : {} });
      render();
      const slot = { tagName: "BUTTON" }, focus = fieldFocus();
      hooks.refs[4]!.current = { querySelector: (selector: string) => selector === ".composer-send" ? slot : null };
      const win = new EventTarget();
      vi.stubGlobal("window", win);
      vi.stubGlobal("document", { activeElement: slot, hasFocus: () => false, querySelectorAll: () => [] });
      props.background = null;
      render();
      for (const effect of hooks.effects) effect();
      expect(focus, `limited=${limited}`).toHaveBeenCalledTimes(1);
      win.dispatchEvent(new Event("focus"));
      await flush();
      expect(focus, `limited=${limited}`).toHaveBeenCalledTimes(3);
    }
  });
});

// a queued message's files are drawn in the thread once Send now moves it there.
test("a queued message carries its files' names, sizes and kinds for the thread, apart from the ids main takes", async () => {
  const { queue, render, store, props } = setup({ turn: "running" });
  store.current = new Map([["conversation:a", { ...draft("With the notes"), attachments: [{ key: "k", id: "f", name: "notes.md", kind: "file", pasted: false, status: "ready", size: 4096, path: "/Users/ada/notes.md" }, { key: "d", id: "d", name: "references", kind: "directory", pasted: false, status: "ready", path: "/Users/ada/references" }] }]]); props.drafts = store.current;
  (button(render(), "Queue").onClick as () => void)();
  await flush();
  expect(queue).toHaveBeenCalledWith({ text: "With the notes", anchors: [], attachments: [{ id: "f" }, { id: "d" }], files: [{ name: "notes.md", size: 4096, kind: "file", path: "/Users/ada/notes.md" }, { name: "references", kind: "directory", path: "/Users/ada/references" }] });
});

test("an accepted send clears the notice an earlier refusal left", async () => {
  let reply: DockedOutcome = { error: "rate_limited" };
  const { props, render } = setup({ onSend: async () => reply }, [["conversation:a", draft("Draw it")]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  expect(render().some(item => item.children === "Claude Code reached a usage limit. Send again after it resets.")).toBe(true);
  reply = { ok: true };
  (button(render(), "Send").onClick as () => void)();
  await flush();
  props.turn = "waiting";
  expect(render().some(item => item.children === "Claude Code reached a usage limit. Send again after it resets.")).toBe(false);
});

// The provider's own state (Update) already says why the send failed; the refusal's notice beside it would repeat or
// contradict it, and it must not come back once the provider is fixed.
test("a refusal's notice goes once the provider's own reason shows, and stays gone after the fix", async () => {
  const onSend = vi.fn(async (): Promise<DockedOutcome> => ({ error: "session_unavailable" }));
  const { render, props } = setup({ onSend }, [["conversation:a", draft("Fix")]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  const notice = "This conversation’s session isn’t available, so it can’t continue here.";
  const generic = "Couldn’t send your message. Try again.";
  expect(render().some(item => item.children === notice)).toBe(true);
  const state: AuthState = { provider: "claude", generation: 1, verified: true, expired: false, connection: { provider: "claude", connectionId: "c", profile: "claude", account: { id: "a", workspace: "org", email: "ada@example.com" } }, attempt: null, error: null, phase: "connected" };
  props.auth = { revision: 2, providers: [authStatus(state, { cli: "found", version: "unsupported", tools: "ready" }, 1)] };
  const blocked = render();
  expect(blocked.some(item => item.children === "Claude Code needs an update.")).toBe(true);
  expect(blocked.some(item => item.children === notice || item.children === generic)).toBe(false);
  for (const effect of hooks.effects) effect();
  props.auth = AUTH;
  expect(render().some(item => item.children === notice || item.children === generic)).toBe(false);
});

const BLOCKED = "This canvas isn’t listed in doan-design, so its conversation can’t continue.";
const refuseBlocked = () => ({ kind: "blocked" as const, text: BLOCKED });
test("a refusal belongs to the draft it was sent from: another conversation does not show it", async () => {
  const { props, render } = setup({ refuse: refuseBlocked, onSend: async () => ({ error: "no_agent" }) }, [["conversation:a", draft("Draw it")], ["conversation:b", draft("Other")]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  expect(button(render(), "Send").disabled).toBe(true);
  props.mode = B;
  expect(render().some(item => item.children === BLOCKED)).toBe(false);
  expect(button(render(), "Send").disabled).toBe(false);
});

test("a send refused because the canvas is gone replaces the composer", async () => {
  const archived: DockedMode = { kind: "existing", conversationId: "a", provider: "claude" };
  const { draw, render } = setup({ mode: archived, onSend: async () => ({ error: "canvas_not_found" }) }, [["conversation:a", draft("Go back")]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  const shown = draw() as ReactElement<{ className: string }>;
  expect(shown.props.className).toBe("doan-notice");
});

test("attachment_missing marks the moved chip instead of a notice", async () => {
  const file = { key: "k1", id: "f1", name: "notes.md", kind: "file" as const, pasted: false, status: "ready" as const };
  const { store, render } = setup({ onSend: async () => ({ error: "attachment_missing", missing: ["f1"] }) }, [["conversation:a", { ...draft("See this", "box"), attachments: [file] }]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  expect(store.current.get("conversation:a")?.attachments[0]?.status).toBe("missing");
});

test("a reply that lands after a switch settles its own draft and leaves focus where the person is", async () => {
  let reply!: (outcome: DockedOutcome) => void;
  const { store, props, render } = setup({ onSend: () => new Promise(resolve => { reply = resolve; }) }, [["conversation:a", draft("For A")], ["conversation:b", draft("For B")]]);
  render();
  const focus = vi.fn();
  hooks.refs[2]!.current = { focus };
  (button(render(), "Send").onClick as () => void)();
  props.mode = B;
  expect(input(render()).readOnly).toBe(false);
  reply({ ok: true });
  await flush();
  expect(store.current.get("conversation:a")).toEqual(EMPTY_DRAFT);
  expect(draftText(store.current.get("conversation:b"))).toBe("For B");
  expect(focus).not.toHaveBeenCalled();
});

test("sends from two conversations stay pending independently, and each reply settles only its own draft", async () => {
  const replies = new Map<string, (outcome: DockedOutcome) => void>();
  const { props, store, render } = setup({ onSend: request => new Promise(resolve => { replies.set((request as { text: string }).text, resolve); }) }, [["conversation:a", draft("A")], ["conversation:b", draft("B")]]);
  (button(render(), "Send").onClick as () => void)();
  props.mode = B;
  (button(render(), "Send").onClick as () => void)();
  props.mode = A;
  expect(input(render()).readOnly).toBe(true);
  replies.get("B")!({ ok: true });
  await flush();
  expect(input(render()).readOnly).toBe(true);
  expect(store.current.get("conversation:b")).toEqual(EMPTY_DRAFT);
  replies.get("A")!({ ok: true });
  await flush();
  expect(input(render()).readOnly).toBe(false);
  expect(store.current.get("conversation:a")).toEqual(EMPTY_DRAFT);
});

test("chips the host adds turn a capsule into a box, and a draft the host changes drops its refusal", async () => {
  const { props, store, draw, render } = setup({ refuse: refuseBlocked, onSend: async () => ({ error: "no_agent" }) }, [["conversation:a", draft("Draw it")]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  expect(button(render(), "Send").disabled).toBe(true);
  const file = { key: "f", id: "f", name: "a.txt", kind: "file" as const, pasted: false, status: "ready" as const };
  store.current = new Map([["conversation:a", { ...draft("Draw it"), attachments: [file] }]]); props.drafts = store.current;
  draw();
  for (const effect of hooks.effects) effect();
  expect(store.current.get("conversation:a")?.shape).toBe("box");
  expect((draw() as ReactElement<{ "data-shape": string }>).props["data-shape"]).toBe("box");
  expect(button(render(), "Send").disabled).toBe(false);
});

test("a live blocking reason and its action show over an old error notice, and the field names only drawn ids", async () => {
  const { props, render } = setup({ onSend: async () => ({ error: "rate_limited" }) }, [["conversation:a", draft("A")]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  let tree = render();
  expect(tree.some(item => item.children === "Claude Code reached a usage limit. Send again after it resets.")).toBe(true);
  expect(field(tree)["aria-describedby"]).toBeUndefined();
  props.auth = { revision: 2, providers: [{ ...status("claude"), account: null }] };
  tree = render();
  const ids = String(field(tree)["aria-describedby"]).split(" ");
  expect(ids.every(id => tree.some(item => item.id === id))).toBe(true);
  expect(tree.some(item => item.children === "Open Agents settings")).toBe(true);
  props.auth = AUTH; props.turn = "waiting";
  tree = render();
  // While the request waits the slot is Stop, and the field names no reason line.
  expect(button(tree, "Stop")).toBeDefined();
  expect(field(tree)["aria-describedby"]).toBeUndefined();
});

test("the / list's closed state and highlight belong to the draft on screen", () => {
  pressDocument();
  const { props, render } = setup({}, [["conversation:a", draft("/po")], ["conversation:b", draft("/cr")]]);
  const escape = { key: "Escape", shiftKey: false, keyCode: 27, nativeEvent: { isComposing: false }, preventDefault: vi.fn() };
  (field(render()).onKeyDown as (event: unknown) => void)(escape);
  expect(field(render()).role).toBe("textbox");
  props.mode = B;
  render();
  for (const effect of hooks.effects) effect();
  expect(field(render()).role).toBe("combobox");
});

// the field holds chips as segments; they leave as markers and anchors.
test("a draft with chips sends numbered markers and its anchors, and Backspace at the start keeps the preset while chips remain", async () => {
  const payment = { frame: { id: "payment", title: "Payment" } };
  const preset = { id: "critique", title: "Critique the design", description: "", scope: "" };
  const segments: FieldSegment[] = [{ kind: "chip", anchor: payment }, { kind: "text", text: " feels crowded" }];
  const { send, render } = setup({ chipScope: "canvas:payment" }, [["conversation:a", { ...EMPTY_DRAFT, segments, preset, shape: "box" }]]);
  expect(input(render()).chipScope).toBe("canvas:payment");
  hooks.refs[2]!.current = { focus: vi.fn(), caretAtStart: () => true };
  const back = { key: "Backspace", shiftKey: false, keyCode: 8, nativeEvent: { isComposing: false }, preventDefault: vi.fn() };
  (field(render()).onKeyDown as (event: unknown) => void)(back);
  expect(back.preventDefault).not.toHaveBeenCalled();
  (field(render()).onKeyDown as (event: unknown) => void)(enter());
  await flush();
  expect(send).toHaveBeenCalledWith({ text: "Use the Doan design preset `critique` (Critique the design).\n\n{{1}} feels crowded", anchors: [payment], attachments: [] });
});

test("Overview's field takes no chips: chipScope defaults to null", () => {
  expect(input(setup().render()).chipScope).toBeNull();
});

// the field learns which draft it shows, so a switch ends the previous draft's undo history.
test("the field gets the draft key, which changes with the conversation while the element keeps its key", () => {
  const { props, render, draw } = setup({}, [["conversation:a", draft("")], ["conversation:b", draft("")]]);
  expect(input(render()).draftKey).toBe("conversation:a");
  props.mode = B;
  expect(input(render()).draftKey).toBe("conversation:b");
  expect(cardChildren(draw()).find(([name]) => name === "ComposerField")?.[1]).toBe(".$field");
});

// the canvas panel's composer states.
const CANVAS_A = { path: ".doan/canvases/a.html", id: "a" };
// Drawn text outside the agent menu, whose own note can read like a reason.
const has = (tree: Record<string, unknown>[], text: string) => tree.some(item => item.children === text && item.className !== "menu-note");

test("held, Send waits without a reason line while the draft is kept", () => {
  const { render } = setup({ mode: { kind: "new", root: "/w", canvas: CANVAS_A }, held: true }, [[draftKey({ kind: "new", root: "/w", canvas: CANVAS_A }), draft("Fix the totals")]]);
  expect(button(render(), "Send").disabled).toBe(true);
  expect(render().some(item => item.className === "composer-reason docked-reason")).toBe(false);
  expect(shownText(render())).toBe("Fix the totals");
});

test("locked, the field keeps the draft but takes no input, and the reason line says why", () => {
  const reason = "This canvas isn’t listed in acme-web, so its conversation can’t continue.";
  const { render } = setup({ unavailable: reason, locked: true }, [["conversation:a", draft("Tighten the totals")]]);
  expect(input(render()).readOnly).toBe(true);
  expect(shownText(render())).toBe("Tighten the totals");
  expect(has(render(), reason)).toBe(true);
  expect(button(render(), "Send").disabled).toBe(true);
  expect(button(render(), "Attach files or folders").disabled).toBe(true);
});

// A dropped or pasted file, shaped as the composer reads it.
const fileEvent = () => {
  const file = new File(["x"], "notes.md");
  return { preventDefault: vi.fn(), stopPropagation: vi.fn(),
    dataTransfer: { types: ["Files"], files: [file], items: [{ kind: "file", webkitGetAsEntry: () => ({ isDirectory: false }) }], dropEffect: "" },
    clipboardData: { files: [file], getData: () => "" } };
};
// A primitive's own props (elements() expands primitives into what they draw).
function primitive(node: ReactNode, type: unknown): Record<string, unknown> | null {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode; [key: string]: unknown }>(child)) continue;
    if (child.type === type) return child.props;
    const inner = primitive(PRIMITIVES.has(child.type) ? expand(child.type, child.props) : child.props.children, type);
    if (inner) return inner;
  }
  return null;
}

test("locked, Presets, a dropped file and a pasted file add nothing to the kept draft", () => {
  const reason = "Another canvas has the same ID, so this conversation can’t continue. Run doan check in a terminal to find it.";
  const onFiles = vi.fn();
  const { render, draw } = setup({ unavailable: reason, locked: true, onFiles }, [["conversation:a", draft("Tighten the totals")]]);
  expect(primitive(draw(), Parts.PresetsButton)?.disabled).toBe(true);
  ((draw() as ReactElement<Record<string, unknown>>).props.onDrop as (event: unknown) => void)(fileEvent());
  const paste = fileEvent();
  (input(render()).onPaste as (event: unknown) => void)(paste);
  expect(onFiles).not.toHaveBeenCalled();
  expect(paste.preventDefault).not.toHaveBeenCalled();
  expect(shownText(render())).toBe("Tighten the totals");
  const withFile = setup({ unavailable: reason, locked: true }, [["conversation:a", { ...draft("Tighten the totals"), attachments: [{ key: "k", id: "f", name: "notes.md", kind: "file", pasted: false, status: "ready", size: 4096 }] }]]);
  expect(primitive(withFile.draw(), Parts.ComposerChips)?.disabled).toBe(true);
});

test("unlocked, the same drop and paste reach the host as files", () => {
  const onFiles = vi.fn();
  const { render, draw } = setup({ onFiles }, [["conversation:a", draft("Tighten the totals")]]);
  expect(primitive(draw(), Parts.PresetsButton)?.disabled).toBe(false);
  ((draw() as ReactElement<Record<string, unknown>>).props.onDrop as (event: unknown) => void)(fileEvent());
  (input(render()).onPaste as (event: unknown) => void)(fileEvent());
  expect(onFiles).toHaveBeenCalledTimes(2);
});

test("an attachment refusal the host reports shows as the composer's notice and goes with the next edit", () => {
  let notice: (text: string) => void = () => {};
  const onAttach = vi.fn((report: (text: string) => void) => { notice = report; });
  const { render } = setup({ onAttach }, [["conversation:a", draft("Tighten the totals")]]);
  (button(render(), "Attach files or folders").onClick as () => void)();
  expect(onAttach).toHaveBeenCalledTimes(1);
  notice("brief.pdf wasn’t found, so it wasn’t attached.");
  const alert = find(render(), item => item.role === "alert");
  expect(alert.className).toBe("doan-notice error composer-notice");
  expect(has(render(), "brief.pdf wasn’t found, so it wasn’t attached.")).toBe(true);
  expect(render().some(item => item.children === "Retry")).toBe(false);
  type(render(), "Tighten the totals.");
  expect(has(render(), "brief.pdf wasn’t found, so it wasn’t attached.")).toBe(false);
});

// The host reports a refusal and changes the chips in the same batch, so the composer's shape follows the chips, and that
// alone must not drop the notice.
test("an attachment refusal stays when the host's chips turn the composer into a box or back into a capsule", () => {
  let notice: (text: string) => void = () => {};
  const file = { key: "f", id: "f", name: "a.txt", kind: "file" as const, pasted: false, status: "checking" as const };
  const { props, store, draw, render } = setup({ onAttach: report => { notice = report; } });
  (button(render(), "Attach files or folders").onClick as () => void)();
  notice("Only 10 attachments can be added. 1 was left out.");
  store.current = new Map([["conversation:a", { ...EMPTY_DRAFT, attachments: [file] }]]); props.drafts = store.current;
  draw();
  for (const effect of hooks.effects) effect();
  expect(store.current.get("conversation:a")?.shape).toBe("box");
  expect(has(render(), "Only 10 attachments can be added. 1 was left out.")).toBe(true);
  notice("a.txt wasn’t found, so it wasn’t attached.");
  store.current = new Map([["conversation:a", { ...store.current.get("conversation:a")!, attachments: [] }]]); props.drafts = store.current;
  draw();
  for (const effect of hooks.effects) effect();
  expect(store.current.get("conversation:a")?.shape).toBe("capsule");
  expect(has(render(), "a.txt wasn’t found, so it wasn’t attached.")).toBe(true);
});

test("a dropped or pasted file's refusal lands on the draft it was added to, even after a switch", () => {
  const reports: ((text: string) => void)[] = [];
  const onFiles = vi.fn((_files: File[], _pasted: boolean, report: (text: string) => void) => { reports.push(report); });
  const { props, render } = setup({ onFiles }, [["conversation:a", draft("For A")], ["conversation:b", draft("For B")]]);
  (input(render()).onPaste as (event: unknown) => void)(fileEvent());
  props.mode = B;
  reports[0]!("Only 10 attachments can be added.");
  expect(has(render(), "Only 10 attachments can be added.")).toBe(false);
  props.mode = A;
  expect(has(render(), "Only 10 attachments can be added.")).toBe(true);
});

// The reason line sits on the white column, not in a notice, so its buttons are subtle.
test("the reason line's buttons are subtle", async () => {
  const refuse = () => ({ kind: "blocked" as const, text: "No agent is ready to run.", action: { label: "Sign in to an agent", target: { section: "agents" as const } } });
  // Each composer below is a fresh one: the harness's hook slots are shared.
  hooks.states = []; hooks.refs = [];
  const blocked = setup({ refuse, onSend: async () => ({ error: "no_agent" }) }, [["conversation:a", draft("Draw it")]]);
  (button(blocked.render(), "Send").onClick as () => void)();
  await flush();
  expect(find(blocked.render(), item => item.children === "Sign in to an agent")["data-ui-variant"]).toBe("subtle");
  const startNew = () => ({ kind: "notice" as const, text: "This conversation’s session belongs to another account.", startNew: true });
  hooks.states = []; hooks.refs = [];
  const other = setup({ refuse: startNew, onStartNew: vi.fn(), onSend: async () => ({ error: "other_account" }) }, [["conversation:a", draft("Draw it")]]);
  (button(other.render(), "Send").onClick as () => void)();
  await flush();
  expect(find(other.render(), item => item.children === "Start a new conversation")["data-ui-variant"]).toBe("subtle");
});

test("a notice with Retry sends the same draft again", async () => {
  const send = vi.fn(async (): Promise<DockedOutcome> => ({ error: "rate_limited" }));
  const refuse = () => ({ kind: "notice" as const, text: "Couldn’t start with Codex: it is rate limited.", retry: true });
  const { render } = setup({ mode: { kind: "new", root: "/w", canvas: CANVAS_A }, refuse, onSend: send }, [[draftKey({ kind: "new", root: "/w", canvas: CANVAS_A }), draft("Fix")]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  // The notice's text can be selected and copied, as the Home composer's can; Retry stays a plain button.
  expect(find(render(), item => item.children === "Couldn’t start with Codex: it is rate limited.").className).toBe("grow-text selectable");
  // The docked composer sits on a white panel, so the notice keeps the inset fill and the panel Retry keeps its own.
  expect(find(render(), item => item.role === "alert").className).toBe("doan-notice error composer-notice");
  expect(find(render(), item => item.children === "Retry")["data-ui-variant"]).toBe("panel");
  (find(render(), item => item.children === "Retry").onClick as () => void)();
  await flush();
  expect(send).toHaveBeenCalledTimes(2);
});

test("a blocked refusal holds Send with its reason until the person edits the draft", async () => {
  const refuse = () => ({ kind: "blocked" as const, text: "No agent is ready to run.", action: { label: "Sign in to an agent", target: { section: "agents" as const } } });
  const { render } = setup({ refuse, onSend: async () => ({ error: "no_agent" }) }, [["conversation:a", draft("Draw it")]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  expect(has(render(), "No agent is ready to run.")).toBe(true);
  expect(has(render(), "Sign in to an agent")).toBe(true);
  expect(button(render(), "Send").disabled).toBe(true);
  type(render(), "Draw it now");
  expect(has(render(), "No agent is ready to run.")).toBe(false);
});

// The queue rule (not_running): the turn ended before the queue took the message.
test("a queue refused as not_running goes out as a send of the same message", async () => {
  const { props, store, send, queue, render } = setup({}, [["conversation:a", draft("Also this")]]);
  props.turn = "running";
  queue.mockResolvedValueOnce({ error: "not_running" });
  (button(render(), "Queue").onClick as () => void)();
  await flush();
  expect(queue).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ text: "Also this" }));
  expect(store.current.get("conversation:a")).toEqual(EMPTY_DRAFT);
});

test("with no ready agent a new conversation shows no reason line; Send is disabled and carries the reason", () => {
  const draftKeyNew = draftKey({ kind: "new", root: "/w" });
  const { render } = setup({ mode: { kind: "new", root: "/w" }, provider: null }, [[draftKeyNew, draft("Draw it")]]);
  expect(render().some(props => props.role === "status" && props.className === "composer-reason docked-reason")).toBe(false);
  // Unavailable but focusable, so its tooltip gives the reason (no native title).
  const send = button(render(), "Send");
  expect(send["aria-disabled"]).toBe(true);
  expect(send.disabled).toBeUndefined();
  expect(send.title).toBeUndefined();
  expect(send["aria-describedby"]).toBeTruthy();
  expect(render().find(props => props.id === send["aria-describedby"])?.children).toBe("No agent is ready to run.");
});

test("a chosen agent that cannot run still shows its line", () => {
  const draftKeyNew = draftKey({ kind: "new", root: "/w" });
  const { render } = setup({ mode: { kind: "new", root: "/w" }, provider: "claude", auth: { revision: 1, providers: [] } }, [[draftKeyNew, draft("Draw it")]]);
  expect(has(render(), "Claude Code can’t run right now. Choose another agent.")).toBe(true);
});

// A refusal goes to the composer's lasting live region; the same refusal again changes its text, so it is read again.
test("a repeated Send now refusal changes the composer's status text each time", () => {
  const { render } = setup({ turn: "running", sendNow: true, onSendQueuedNow: async () => {}, queued: [{ id: "q1", text: "Also this" }] });
  const announce = () => find(render(), props => typeof props.announce === "function").announce as (text: string) => void;
  const said = () => find(render(), props => props.className === "sr-only" && props.role === "status").children;
  const before = said();
  announce()(SEND_NOW_REFUSED_TEXT);
  const first = said();
  announce()(SEND_NOW_REFUSED_TEXT);
  const second = said();
  expect([before, first, second].map(text => String(text).trim())).toEqual(["", SEND_NOW_REFUSED_TEXT, SEND_NOW_REFUSED_TEXT]);
  expect(first).not.toBe(before);
  expect(second).not.toBe(first);
});

// A press outside the `/` list and its field closes it as Escape does; a press in the field or the list keeps it. A press in
// the canvas, which the app's document never sees, closes both preset lists through the canvas page's signal.
function pressDocument() {
  const listeners: ((event: { target: unknown }) => void)[] = [];
  vi.stubGlobal("document", {
    hasFocus: () => true, querySelectorAll: () => [],
    addEventListener: (type: string, listener: (event: { target: unknown }) => void, capture: boolean) => { if (type === "pointerdown" && capture) listeners.push(listener); },
    removeEventListener: (_type: string, listener: (event: { target: unknown }) => void) => { const at = listeners.indexOf(listener); if (at >= 0) listeners.splice(at, 1); },
  });
  return { listeners, press: (target: unknown) => { for (const listener of [...listeners]) listener({ target }); } };
}
const slashList = (tree: Record<string, unknown>[]) => find(tree, props => typeof props.className === "string" && props.className.includes("slash-popover"));
const runEffects = () => hooks.effects.map(effect => effect()).filter((cleanup): cleanup is () => void => typeof cleanup === "function");

test("a press outside the / list closes it for that draft until its field is empty; a press in the field or the list keeps it", () => {
  const { listeners, press } = pressDocument();
  const { props, store, render } = setup({}, [["conversation:a", draft("/po")], ["conversation:b", draft("/cr")]]);
  const text = {}, row = {}, chip = {};
  const tree = render();
  hooks.refs[2]!.current = { focus: vi.fn(), element: () => ({ contains: (node: unknown) => node === text }) };
  (slashList(tree).ref as { current: unknown }).current = { contains: (node: unknown) => node === row };
  let cleanups = runEffects();
  press(text); press(row);
  expect(field(render()).role).toBe("combobox");
  press(chip);
  expect(field(render()).role).toBe("textbox");
  expect(draftText(store.current.get("conversation:a"))).toBe("/po");
  cleanups.forEach(cleanup => cleanup());
  expect(listeners).toHaveLength(0);
  // Typing on keeps it closed; the other conversation's list is its own.
  type(render(), "/pol");
  expect(field(render()).role).toBe("textbox");
  props.mode = B;
  render(); cleanups = runEffects();
  expect(field(render()).role).toBe("combobox");
  cleanups.forEach(cleanup => cleanup());
  props.mode = A;
  type(render(), "");
  render(); runEffects().forEach(cleanup => cleanup());
  type(render(), "/");
  expect(field(render()).role).toBe("combobox");
});

test("the canvas's press signal closes the / list and the Presets popover", () => {
  pressDocument();
  const subscribers = new Set<() => void>();
  const canvasPress = vi.fn((listener: () => void) => { subscribers.add(listener); return () => { subscribers.delete(listener); }; });
  const { render } = setup({ canvasPress }, [["conversation:a", draft("/po")]]);
  const root = (tree: Record<string, unknown>[]) => find(tree, props => typeof props.onOpenChange === "function" && typeof props.open === "boolean");
  (root(render()).onOpenChange as (open: boolean) => void)(true);
  render();
  const cleanups = runEffects();
  expect(subscribers.size).toBe(2);
  for (const listener of [...subscribers]) listener();
  const tree = render();
  expect(field(tree).role).toBe("textbox");
  expect(root(tree).open).toBe(false);
  cleanups.forEach(cleanup => cleanup());
  expect(subscribers.size).toBe(0);
});

// Pick from canvas starts the same pick as the toolbar Picker and ⌘L, so its tooltip shows ⌘L; an unavailable Pick shows
// only its reason.
test("Pick from canvas shows ⌘L in its tooltip, and only the reason while unavailable", () => {
  const pickButton = (node: ReactNode): ReactElement<Record<string, unknown>> | null => {
    for (const child of Children.toArray(node)) {
      if (!isValidElement<Record<string, unknown>>(child)) continue;
      if (typeof child.type === "function" && child.type.name === "PickButton") return child;
      const found = pickButton(child.props.children as ReactNode);
      if (found) return found;
    }
    return null;
  };
  const tip = (pick: NonNullable<DockedComposerProps["pick"]>) => {
    const element = pickButton(setup({ pick }).draw())!;
    const drawn = (element.type as (props: unknown) => ReactNode)(element.props);
    return elements(drawn).find(props => typeof props.className === "string" ? props.className.includes("has-key") : false) ?? elements(drawn).at(-1)!;
  };
  const on = tip({ pressed: false, enabled: true, reason: null, onToggle: () => {} });
  expect(on.className).toBe("has-key");
  const kbd = elements(on.children as ReactNode).find(props => props.className === "doan-kbd");
  expect(kbd).toMatchObject({ "data-ui-variant": "on-prominent", "data-ui-size": "sm", children: "⌘L" });
  const off = tip({ pressed: false, enabled: false, reason: "Pick from canvas isn’t available while the canvas can’t be shown.", onToggle: () => {} });
  expect(off.className).toBeUndefined();
  expect(off.children).toBe("Pick from canvas isn’t available while the canvas can’t be shown.");
});


const queued = [{ id: "q1", text: "First" }, { id: "q2", text: "Second" }, { id: "q3", text: "Third" }];
const controlEnter = () => ({ ...enter(), ctrlKey: true, metaKey: false, altKey: false });
function pressControl(tree: Record<string, unknown>[], event = controlEnter()) {
  (field(tree).onKeyDown as (event: unknown) => void)(event);
  return event;
}
function shortcutSetup(patch: Partial<DockedComposerProps> = {}, text = "") {
  const activeElement = { name: "input" };
  vi.stubGlobal("document", { body: {}, activeElement, hasFocus: () => true });
  const result = setup({ turn: "running", sendNow: true, queued, onSendQueuedNow: vi.fn(async () => {}), ...patch }, [["conversation:a", draft(text)]]);
  return { ...result, render: () => result.render(true), activeElement };
}

test.each(["input", "body"])("Control+Enter sends rows once in order and preserves input focus after removal (focus: %s)", active => {
  const onSendQueuedNow = vi.fn(() => new Promise<void>(() => {}));
  const { render, props, activeElement } = shortcutSetup({ onSendQueuedNow });
  const tree = render();
  const focusInput = vi.fn(), focusRow = vi.fn();
  hooks.refs[2]!.current = { focus: focusInput, element: () => null };
  for (const row of tree.filter(item => (item["aria-label"] === undefined && item.children === "Send now") || item["aria-label"] === "Remove queued message")) {
    (row.ref as (node: unknown) => void)({ focus: focusRow });
  }
  if (active === "body") vi.stubGlobal("document", { body: document.body, activeElement: document.body, hasFocus: () => true });
  const event = pressControl(tree);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(onSendQueuedNow.mock.calls).toEqual([["q1"], ["q2"], ["q3"]]);
  pressControl(render());
  expect(onSendQueuedNow).toHaveBeenCalledTimes(3);
  props.queued = [];
  render();
  for (const effect of hooks.effects) effect();
  expect(focusRow).not.toHaveBeenCalled();
  expect(focusInput).toHaveBeenCalledTimes(active === "body" ? 1 : 0);
  if (active === "input") expect(document.activeElement).toBe(activeElement);
  expect(props.onStop).not.toHaveBeenCalled();
});

test("Control+Enter shows a refusal only under the middle row and still attempts the last row", async () => {
  const onSendQueuedNow = vi.fn(async (id: string) => id === "q2" ? { error: "not_running", turnRuns: true } : undefined);
  const { render } = shortcutSetup({ onSendQueuedNow });
  pressControl(render());
  await flush();
  expect(onSendQueuedNow.mock.calls).toEqual([["q1"], ["q2"], ["q3"]]);
  const rows = render().filter(item => item.role === "listitem");
  expect(rows.map(row => elements(row.children as ReactNode).some(item => item.children === SEND_NOW_REFUSED_TEXT))).toEqual([false, true, false]);
});

test("Control+Enter queues the draft then steers its item last and empties the field with focus kept", async () => {
  const calls: string[] = [];
  const { render, store } = shortcutSetup({
    onSendQueuedNow: vi.fn(async id => { calls.push(id); }),
    onQueue: vi.fn(async (): Promise<DockedOutcome> => { calls.push("queue"); return { ok: true, itemId: "q4" }; }),
  }, "Fourth");
  render();
  const focus = vi.fn(); hooks.refs[2]!.current = { focus };
  pressControl(render());
  await flush();
  expect(calls).toEqual(["q1", "q2", "q3", "queue", "q4"]);
  expect(store.current.get("conversation:a")).toEqual(EMPTY_DRAFT);
  expect(focus).toHaveBeenCalledOnce();
});

test("Control+Enter sends instead when queue says not_running and does not steer that draft", async () => {
  const onSendQueuedNow = vi.fn(async () => {});
  const { render, send, store } = shortcutSetup({ onSendQueuedNow, onQueue: async () => ({ error: "not_running" }) }, "Fourth");
  pressControl(render()); await flush();
  expect(send).toHaveBeenCalledWith({ text: "Fourth", anchors: [], attachments: [] });
  expect(onSendQueuedNow.mock.calls).toEqual([["q1"], ["q2"], ["q3"]]);
  expect(store.current.get("conversation:a")).toEqual(EMPTY_DRAFT);
});

test.each(["idle", "running"] as const)("Control+Enter falls back to Enter without Send now in %s", async turn => {
  const { render, props, send, queue } = shortcutSetup({ sendNow: false, turn }, "Reply");
  pressControl(render()); await flush();
  expect(turn === "idle" ? send : queue).toHaveBeenCalledOnce();
  expect(props.onSendQueuedNow).not.toHaveBeenCalled();
});

test("Control+Enter with an empty draft and queue does nothing, including Stop", async () => {
  const { render, props, send, queue } = shortcutSetup({ queued: [] });
  pressControl(render()); await flush();
  expect(send).not.toHaveBeenCalled(); expect(queue).not.toHaveBeenCalled();
  expect(props.onSendQueuedNow).not.toHaveBeenCalled(); expect(props.onStop).not.toHaveBeenCalled();
});

test.each(["composition", "229"])("Control+Enter ignores IME %s without consuming the key", async kind => {
  const { render, props, queue } = shortcutSetup({}, "한글");
  const event = controlEnter();
  if (kind === "composition") event.nativeEvent.isComposing = true; else event.keyCode = 229;
  pressControl(render(), event); await flush();
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(props.onSendQueuedNow).not.toHaveBeenCalled(); expect(queue).not.toHaveBeenCalled();
});

test("Control+Enter leaves a late queued item in its original conversation after switching", async () => {
  let resolve!: (outcome: DockedOutcome) => void;
  const pending = new Promise<DockedOutcome>(done => { resolve = done; });
  const { render, props, store } = shortcutSetup({ queued: [], onQueue: () => pending }, "For A");
  pressControl(render());
  props.mode = B; render();
  resolve({ ok: true, itemId: "q4" }); await flush();
  expect(props.onSendQueuedNow).not.toHaveBeenCalled();
  expect(store.current.get("conversation:a")).toEqual(EMPTY_DRAFT);
});

test("Control+Enter keeps an unavailable draft and its reason while sending existing rows", async () => {
  const { render, props, queue, store } = shortcutSetup({ locked: true, unavailable: "This page is not a listed canvas." }, "Fourth");
  pressControl(render()); await flush();
  expect(props.onSendQueuedNow).toHaveBeenCalledTimes(3);
  expect(queue).not.toHaveBeenCalled();
  expect(draftText(store.current.get("conversation:a"))).toBe("Fourth");
  expect(render().some(item => item.children === "This page is not a listed canvas.")).toBe(true);
});

test("Control+Enter keeps a draft refused by queue while existing rows go ahead", async () => {
  const { render, props, store } = shortcutSetup({ onQueue: async () => ({ error: "queue_limit" }) }, "Fourth");
  pressControl(render()); await flush();
  expect(props.onSendQueuedNow).toHaveBeenCalledTimes(3);
  expect(draftText(store.current.get("conversation:a"))).toBe("Fourth");
});

test("the field advertises Control+Enter only while Send now is available", () => {
  const { render, props } = shortcutSetup();
  expect(field(render())["aria-keyshortcuts"]).toBe("Control+Enter");
  props.sendNow = false;
  expect(field(render())["aria-keyshortcuts"]).toBeUndefined();
});

test("the preset list handles Control+Enter before the steer shortcut", () => {
  const { render, props, queue } = shortcutSetup({ presets: { v: 1, ok: true, result: { version: "1", presets: [{ id: "polish", title: "Polish", scope: "screen", description: "Polish it" }] } } }, "/pol");
  pressControl(render());
  expect(props.onSendQueuedNow).not.toHaveBeenCalled(); expect(queue).not.toHaveBeenCalled();
  expect(input(render()).value).toEqual([]);
});


test("Home Control+Enter still sends through its actual ComposerField", async () => {
  const memory = { current: { ...emptyComposer(), auth: AUTH, segments: textSegments("Draw a page") } };
  const start = vi.fn(async () => ({ ok: true as const }));
  const tree = elements(HeroComposer({
    entries: [{ kind: "list", path: "/project", servedRev: 0, canvases: [] }], homeDirectory: null,
    shellProjects: {}, loaded: null, select: null, prefs: {}, memory, working: new Set(), restore: null,
    greeting: "Start", start, addProjects: vi.fn(), openSettings: vi.fn(),
  }));
  pressControl(tree); await flush();
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ text: "Draw a page" }), expect.anything());
  expect(field(tree)["aria-keyshortcuts"]).toBeUndefined();
});

// The shortcut has no visible caption under the queue in any state; the field still names it to assistive tech.
const shortcutCaption = "Press Ctrl + Enter to send all now.";
test.each([
  {}, { queued: queued.slice(0, 1) }, { sendNow: false }, { queued: [] },
])("the queue shows no shortcut caption: %j", patch => {
  const { render } = shortcutSetup(patch);
  const tree = render();
  expect(tree.some(item => item.children === shortcutCaption)).toBe(false);
  expect(tree.some(item => String(item.className ?? "").split(" ").includes("queue-key"))).toBe(false);
});


test.each(["idle", "running"] as const)("Control+Enter without a Send now handler behaves like Enter in %s and advertises no shortcut", async turn => {
  const { render, props, send, queue } = shortcutSetup({ turn }, "Reply");
  delete props.onSendQueuedNow;
  const tree = render();
  expect(field(tree)["aria-keyshortcuts"]).toBeUndefined();
  pressControl(tree); await flush();
  expect(turn === "idle" ? send : queue).toHaveBeenCalledOnce();
  expect(turn === "idle" ? queue : send).not.toHaveBeenCalled();
});

// Keys go through ComposerField's own keydown (POSTMORTEM 2026-10-27 'typeahead'). The handle stands in for ChipField; its undo
// step, the caret, real keys and IME are checked in the real app.
const SUGGESTION = "Make the header lighter";
const HINT = "Press Tab or Right Arrow to use the suggestion.";
const arrowRight = (patch: Record<string, unknown> = {}) => ({ key: "ArrowRight", shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, keyCode: 39, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), ...patch });
const tabKey = (patch: Record<string, unknown> = {}) => arrowRight({ key: "Tab", keyCode: 9, ...patch });
// Tab takes the suggestion under the same conditions as Right Arrow.
const TAKE_KEYS = [["Right Arrow", arrowRight], ["Tab", tabKey]] as const;
const press = (tree: Record<string, unknown>[], event: ReturnType<typeof arrowRight>) => { (field(tree).onKeyDown as (event: unknown) => void)(event); return event; };
const attachment = { key: "k1", id: "f1", name: "notes.md", kind: "file" as const, pasted: false, status: "ready" as const };
function suggestionSetup(patch: Partial<DockedComposerProps> = {}, start: DockedDraft = EMPTY_DRAFT, opts: { focused?: boolean; composing?: boolean } = {}) {
  const result = setup({ suggestion: SUGGESTION, ...patch }, [["conversation:a", start]]);
  const element: { ownerDocument: { activeElement: unknown } } = { ownerDocument: { activeElement: null } };
  element.ownerDocument.activeElement = opts.focused === false ? null : element;
  const handle = {
    focus: vi.fn(), caretAtStart: () => true, composing: () => opts.composing ?? false, element: () => element,
    insertText: vi.fn((text: string) => type(result.render(), text)),
  };
  const attach = () => { hooks.refs[2]!.current = handle; };
  result.render();
  attach();
  const said = () => find(result.render(), props => props.className === "sr-only" && props.role === "status").children;
  const settle = () => { result.render(); for (const effect of hooks.effects) effect(); };
  return { ...result, handle, element, said, settle };
}

test("a suggestion shows in the placeholder's place and the field is described by the Tab or Right Arrow hint", () => {
  const { render } = suggestionSetup();
  const tree = render();
  expect(field(tree)["aria-placeholder"]).toBe(SUGGESTION);
  const ids = String(field(tree)["aria-describedby"]).split(" ");
  expect(ids.map(id => tree.find(item => item.id === id)?.children)).toContain(HINT);
  // No → glyph or extra line: the hint is the field's description only.
  expect(tree.some(item => typeof item.children === "string" && item.children.includes("→"))).toBe(false);
});

test("without a suggestion the field keeps the host's text and has no hint", () => {
  const { render } = suggestionSetup({ suggestion: null });
  const tree = render();
  expect(field(tree)["aria-placeholder"]).toBe("Reply, / for presets");
  expect(field(tree)["aria-describedby"]).toBeUndefined();
  expect(tree.some(item => item.children === HINT)).toBe(false);
});

test.each(TAKE_KEYS)("%s on the empty field puts the suggestion in it, keeps focus there and never sends", async (_name, takeKey) => {
  const { render, handle, send, queue, store } = suggestionSetup();
  const event = press(render(), takeKey());
  await flush();
  expect(event.preventDefault).toHaveBeenCalled();
  expect(handle.insertText).toHaveBeenCalledWith(SUGGESTION);
  expect(draftText(store.current.get("conversation:a"))).toBe(SUGGESTION);
  expect(handle.focus).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(queue).not.toHaveBeenCalled();
  // The suggestion stays the host's: emptying the field shows it again.
  type(render(), "");
  expect(field(render())["aria-placeholder"]).toBe(SUGGESTION);
});

test.each(TAKE_KEYS)("%s does not take the suggestion over typed text, a preset, a read-only field or an IME composition", (_name, takeKey) => {
  const typed = suggestionSetup({}, draft("Hi"));
  const event = press(typed.render(), takeKey());
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(typed.handle.insertText).not.toHaveBeenCalled();
  expect(field(typed.render())["aria-placeholder"]).toBe("Reply, / for presets");

  const preset = { id: "critique", title: "Critique the design", description: "", scope: "" };
  const withPreset = suggestionSetup({}, { ...EMPTY_DRAFT, preset, shape: "box" });
  press(withPreset.render(), takeKey());
  expect(withPreset.handle.insertText).not.toHaveBeenCalled();
  expect(field(withPreset.render())["aria-placeholder"]).toBe("Which canvas or screen? Add details…");

  const locked = suggestionSetup({ unavailable: "The project moved.", locked: true });
  press(locked.render(), takeKey());
  expect(locked.handle.insertText).not.toHaveBeenCalled();
  expect(field(locked.render())["aria-placeholder"]).toBe("Reply, / for presets");

  for (const composing of [takeKey({ nativeEvent: { isComposing: true } }), takeKey({ keyCode: 229 })]) {
    const ime = suggestionSetup();
    press(ime.render(), composing);
    expect(ime.handle.insertText).not.toHaveBeenCalled();
  }
  const fieldComposing = suggestionSetup({}, EMPTY_DRAFT, { composing: true });
  press(fieldComposing.render(), takeKey());
  expect(fieldComposing.handle.insertText).not.toHaveBeenCalled();

  for (const modifier of [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: true }]) {
    const moved = suggestionSetup();
    const keyEvent = press(moved.render(), takeKey({ ...modifier, currentTarget: { ownerDocument: { querySelectorAll: () => [] } } }));
    expect(moved.handle.insertText).not.toHaveBeenCalled();
    // Ctrl+Tab is the field's own focus move (ComposerParts fieldTabKey); every other modified key keeps the browser's.
    expect(keyEvent.preventDefault).toHaveBeenCalledTimes(_name === "Tab" && "ctrlKey" in modifier ? 1 : 0);
  }
});

test("Enter, Shift+Enter, Shift+Tab, the / list and Backspace's chip removal keep their meaning while a suggestion shows", async () => {
  const { render, handle, send, props, store } = suggestionSetup({}, { ...EMPTY_DRAFT, attachments: [attachment], shape: "box" });
  (field(render()).onKeyDown as (event: unknown) => void)(enter());
  (field(render()).onKeyDown as (event: unknown) => void)({ ...enter(), shiftKey: true });
  const tab = tabKey({ shiftKey: true });
  (field(render()).onKeyDown as (event: unknown) => void)(tab);
  await flush();
  // An attachment-only draft sends with Enter; the suggestion never goes with it.
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]![0]).toMatchObject({ attachments: [{ id: "f1" }] });
  expect(JSON.stringify(send.mock.calls[0]![0])).not.toContain(SUGGESTION);
  expect(tab.preventDefault).not.toHaveBeenCalled();
  expect(handle.insertText).not.toHaveBeenCalled();

  store.current = new Map([["conversation:a", { ...EMPTY_DRAFT, attachments: [attachment], shape: "box" }]]); props.drafts = store.current;
  const back = { key: "Backspace", shiftKey: false, keyCode: 8, nativeEvent: { isComposing: false }, preventDefault: vi.fn() };
  (field(render()).onKeyDown as (event: unknown) => void)(back);
  expect(back.preventDefault).toHaveBeenCalled();
  expect(props.onAttachmentRemoved).toHaveBeenCalledWith(attachment);

  type(render(), "/");
  expect(field(render()).role).toBe("combobox");
  press(render(), arrowRight());
  expect(handle.insertText).not.toHaveBeenCalled();
});

// The / list's own Tab (close until the field is empty) runs first; the field is not empty, so no suggestion goes in.
test("Tab with the / list open closes the list and leaves the suggestion out", () => {
  const { render, handle, store } = suggestionSetup();
  type(render(), "/");
  expect(field(render()).role).toBe("combobox");
  const event = press(render(), tabKey());
  expect(field(render()).role).not.toBe("combobox");
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(handle.insertText).not.toHaveBeenCalled();
  expect(draftText(store.current.get("conversation:a"))).toBe("/");
});

test.each(TAKE_KEYS)("%s on an attachment-only draft puts the suggestion in and keeps the attachments", (_name, takeKey) => {
  const { render, handle, store } = suggestionSetup({}, { ...EMPTY_DRAFT, attachments: [attachment], shape: "box" });
  expect(field(render())["aria-placeholder"]).toBe(SUGGESTION);
  press(render(), takeKey());
  expect(handle.insertText).toHaveBeenCalledWith(SUGGESTION);
  const stored = store.current.get("conversation:a");
  expect(draftText(stored)).toBe(SUGGESTION);
  expect(stored?.attachments).toEqual([attachment]);
});

test("a new suggestion for the same conversation is announced once while its empty field has focus", () => {
  const { props, said, settle } = suggestionSetup({ suggestion: null });
  settle();
  props.suggestion = SUGGESTION;
  settle();
  expect(said()).toBe(`Suggestion: ${SUGGESTION}`);
  props.suggestion = "Try a darker footer";
  settle();
  expect(said()).toBe("Suggestion: Try a darker footer");
});

test("a suggestion is not announced on the first list read, a switch, a refill after emptying, or without focus", () => {
  // The first read after a reload: the host knew no list before (undefined).
  const reload = suggestionSetup({ suggestion: undefined });
  reload.settle();
  reload.props.suggestion = SUGGESTION;
  reload.settle();
  expect(reload.said()).toBe("");

  // A switch shows the other conversation's suggestion.
  const switched = suggestionSetup({ suggestion: null });
  switched.settle();
  switched.props.mode = B; switched.props.suggestion = SUGGESTION;
  switched.settle();
  expect(switched.said()).toBe("");

  // Taken and then deleted: the same text shows again.
  const refill = suggestionSetup({ suggestion: SUGGESTION });
  refill.settle();
  press(refill.render(), arrowRight());
  refill.settle();
  type(refill.render(), "");
  refill.settle();
  expect(refill.said()).toBe("");

  // The field is not focused, or it holds text.
  const unfocused = suggestionSetup({ suggestion: null }, EMPTY_DRAFT, { focused: false });
  unfocused.settle();
  unfocused.props.suggestion = SUGGESTION;
  unfocused.settle();
  expect(unfocused.said()).toBe("");
  const typed = suggestionSetup({ suggestion: null }, draft("Hi"));
  typed.settle();
  typed.props.suggestion = SUGGESTION;
  typed.settle();
  expect(typed.said()).toBe("");
});

// A suggestion is plain text, so one that starts with / does not open the preset list when Right Arrow puts it in.
test("a suggestion that starts with / goes in as text and leaves the preset list closed", () => {
  const { render, handle } = suggestionSetup({ suggestion: "/compact the thread" });
  press(render(), arrowRight());
  expect(handle.insertText).toHaveBeenCalledWith("/compact the thread");
  // Effects of the render that drew the inserted text (React runs an earlier render's effects before the key).
  render();
  for (const effect of hooks.effects) effect();
  expect(field(render()).role).toBe("textbox");
  type(render(), "");
  render();
  for (const effect of hooks.effects) effect();
  type(render(), "/");
  expect(field(render()).role).toBe("combobox");
});

test("a skill ending at an anchor chip sends the same names as its field highlight", async () => {
  const segments: FieldSegment[] = [{ kind: "text", text: "/deploy" }, { kind: "chip", anchor: { frame: { id: "f" } } }];
  const { render, send } = setup({ skills: [{ kind: "skill", name: "deploy", description: "Deploy" }] }, [["conversation:a", { ...EMPTY_DRAFT, segments }]]);
  const tree = render();
  expect(input(tree).skillNames).toEqual(new Set(["deploy"]));
  (button(tree, "Send").onClick as () => void)(); await flush();
  expect(send.mock.calls[0]?.[0]).toMatchObject({ text: "Use the project skill `deploy`.\n\n/deploy{{1}}" });
});

// At the usage limit, Send is Queue though no turn runs, and a press hands the message to main's send, which queues it for the
// reset. Waiting rows have a status line; no Send now, so Control+Enter acts as Enter.
const IN_3H = () => new Date(Date.now() + 3 * 3_600_000).toISOString();
const scheduleLine = (tree: Record<string, unknown>[]) => find(tree, props => props.className === "queue-schedule");
const lineText = (tree: Record<string, unknown>[]) => {
  const region = scheduleLine(tree);
  const text = elements(region.children as ReactNode).find(props => typeof props.children === "string")?.children;
  return text ?? null;
};

test("at the usage limit, Send is Queue with the reset in its description, and a press goes to main's send", async () => {
  const resetsAt = IN_3H();
  const { send, queue, render, store } = setup({ limitResetsAt: resetsAt }, [["conversation:a", draft("Also shorten the caption")]]);
  const hint = queueButtonHint(resetsAt, Date.now(), localClock())!;
  const queueButton = button(render(), "Queue");
  expect(queueButton.disabled).toBe(false);
  expect(queueButton.title).toBeUndefined();
  expect(find(render(), props => props.className === "sr-only" && props.children === hint.description).id).toBe(queueButton["aria-describedby"]);
  // The tooltip names the reset; without the limit it is the plain label.
  expect(render().some(props => props.children === hint.tip)).toBe(true);
  (queueButton.onClick as () => void)();
  await flush();
  expect(send).toHaveBeenCalledWith({ text: "Also shorten the caption", anchors: [], attachments: [] });
  expect(queue).not.toHaveBeenCalled();
  expect(store.current.get("conversation:a")).toEqual(EMPTY_DRAFT);
});

test("at the usage limit an empty field is a disabled Queue", () => {
  const { render } = setup({ limitResetsAt: IN_3H() });
  expect(button(render(), "Queue").disabled).toBe(true);
  expect(() => button(render(), "Send")).toThrow("not found");
});

test("scheduled rows show the status line, Sending once the reset passed, and the empty region otherwise", () => {
  const resetsAt = IN_3H();
  const { render, props } = setup({ queued: [{ id: "q1", text: "Also" }], scheduledFor: resetsAt });
  expect(scheduleLine(render())).toMatchObject({ role: "status" });
  expect(lineText(render())).toBe(queueStatusLine(resetsAt, Date.now(), localClock()).text);
  props.scheduledFor = new Date(Date.now() - 1000).toISOString();
  expect(lineText(render())).toBe("Sending");
  expect(elements(scheduleLine(render()).children as ReactNode).some(item => item.className === "doan-spinner")).toBe(true);
  // After the reset passed the slot stays Queue, its tooltip the plain label.
  expect(button(render(), "Queue")["aria-describedby"]).toBeUndefined();
  expect(render().some(props => typeof props.children === "string" && props.children.startsWith("Queue — "))).toBe(false);
  props.scheduledFor = null; props.queued = [];
  expect(scheduleLine(render()).children).toBeFalsy();
});

test("with scheduled rows and no Send now, Control+Enter adds the draft as another row through main's send", async () => {
  const { render, send, queue, props } = shortcutSetup({ turn: "idle", sendNow: false, scheduledFor: IN_3H(), limitResetsAt: IN_3H(), queued: [{ id: "q1", text: "First" }] }, "Second");
  expect(field(render())["aria-keyshortcuts"]).toBeUndefined();
  pressControl(render()); await flush();
  expect(send).toHaveBeenCalledOnce();
  expect(queue).not.toHaveBeenCalled();
  expect(props.onSendQueuedNow).not.toHaveBeenCalled();
});

test("an earlier usage-limit refusal under the card goes once the limit state appears", async () => {
  const onSend = vi.fn(async (): Promise<DockedOutcome> => ({ error: "rate_limited" }));
  const { render, props } = setup({ onSend }, [["conversation:a", draft("Fix")]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  const text = "Claude Code reached a usage limit. Send again after it resets.";
  expect(render().some(item => item.children === text)).toBe(true);
  props.limitResetsAt = IN_3H();
  expect(render().some(item => item.children === text)).toBe(false);
});

test("a start refused by the usage limit names the reset main gave", async () => {
  const resetsAt = IN_3H();
  const onSend = vi.fn(async (): Promise<DockedOutcome> => ({ error: "rate_limited", resetsAt }));
  const mode: DockedMode = { kind: "new", root: "/w" };
  const { render } = setup({ mode, onSend }, [[draftKey(mode), draft("Fix")]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  const hint = queueButtonHint(resetsAt, Date.now(), localClock())!;
  const phrase = hint.description.replace(/^Sends when the limit resets /, "").replace(/\.$/, "");
  expect(render().some(item => item.children === `Claude Code reached a usage limit. Send again after it resets ${phrase}.`)).toBe(true);
});

// The composer draws again when the reset passes, so the line turns to Sending without another prop change.
test("on a fake clock, the reset timer redraws the status line as Sending", () => {
  vi.useFakeTimers({ now: Date.parse("2026-11-13T05:00:00.000Z"), toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const resetsAt = "2026-11-13T06:00:00.000Z";
    const { render } = setup({ queued: [{ id: "q1", text: "Also" }], scheduledFor: resetsAt });
    expect(lineText(render())).toMatch(/^Sends when the limit resets /);
    const before = [...hooks.states];
    for (const effect of hooks.effects) effect();
    vi.advanceTimersByTime(3_600_000);
    expect(hooks.states).toEqual(before);
    vi.advanceTimersByTime(1);
    expect(hooks.states).not.toEqual(before);
    expect(lineText(render())).toBe("Sending");
  } finally { vi.useRealTimers(); }
});


// DESIGN 'Busy action' (the list Retry's model): the notice's Retry stays, busy, while the send it started is out.
test("the notice's Retry is busy while its send is out and described by the notice", async () => {
  let answer!: (outcome: DockedOutcome) => void;
  const send = vi.fn(async (): Promise<DockedOutcome> => ({ error: "rate_limited" }));
  const refuse = () => ({ kind: "notice" as const, text: "Couldn’t start with Codex: it is rate limited.", retry: true });
  const { render } = setup({ mode: { kind: "new", root: "/w", canvas: CANVAS_A }, refuse, onSend: send }, [[draftKey({ kind: "new", root: "/w", canvas: CANVAS_A }), draft("Fix")]]);
  (button(render(), "Send").onClick as () => void)();
  await flush();
  const retry = find(render(), item => item.children === "Retry");
  expect(retry["aria-label"]).toBeUndefined();
  expect(find(render(), item => item.id === retry["aria-describedby"]).children).toBe("Couldn’t start with Codex: it is rate limited.");
  send.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  (retry.onClick as () => void)();
  const busy = find(render(), item => item["aria-busy"] === true && String(item["aria-describedby"] ?? "").endsWith("-notice"));
  expect(busy["aria-disabled"]).toBe(true);
  expect(has(render(), "Couldn’t start with Codex: it is rate limited.")).toBe(true);
  answer({ error: "rate_limited" });
  await flush();
  expect(find(render(), item => item.children === "Retry")["aria-busy"]).toBeUndefined();
});

// DESIGN 'Busy action': the preset list's Retry keeps its notice and itself while the read the host started is out.
test("the preset popover's Retry stays, busy and described by the notice, until the read answers", async () => {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  const failed = { v: 1, ok: false, error: { code: "cli_error", reason: "failed", message: "", nextSteps: [] } } as never;
  let answer!: (ok: boolean) => void;
  const onPresetsRetry = vi.fn(() => new Promise<boolean>(resolve => { answer = resolve; }));
  const { render } = setup({ presets: failed, onPresetsRetry });
  const retry = find(render(), item => item.children === "Retry" && typeof item.onClick === "function");
  const text = "Doan couldn’t read the design presets: the doan command stopped without a result. You can still send without one.";
  expect(find(render(), item => item.id === retry["aria-describedby"]).children).toBe(text);
  (retry.onClick as (event: unknown) => void)({});
  expect(onPresetsRetry).toHaveBeenCalledTimes(1);
  const busy = find(render(), item => item["aria-busy"] === true && item["aria-describedby"] === retry["aria-describedby"]);
  expect(busy["aria-disabled"]).toBe(true);
  (busy.onClick as (event: unknown) => void)({});
  expect(onPresetsRetry).toHaveBeenCalledTimes(1);
  answer(false);
  await flush();
  expect(find(render(), item => item.children === "Retry" && typeof item.onClick === "function")["aria-busy"]).toBeUndefined();
  expect(find(render(), item => item.id === retry["aria-describedby"]).children).toBe(`${text} `);
});

// A new run mode for the conversation on screen is said once. `previous` is what this composer last saw for that same
// conversation, so the first list read (undefined), a switch, a cleared value or the same value says nothing.
function runModeSetup(patch: Partial<DockedComposerProps> = {}) {
  // Each setup is its own composer: hook slots start empty, as on a fresh mount.
  hooks.states = []; hooks.refs = []; hooks.effects = [];
  const result = setup(patch);
  const said = () => find(result.render(), props => props.className === "sr-only" && props.role === "status").children;
  const settle = () => { result.render(); for (const effect of hooks.effects) effect(); };
  return { ...result, said, settle };
}

test("a new run mode for the conversation on screen is announced once", () => {
  const { props, said, settle } = runModeSetup({ runMode: null });
  settle();
  props.runMode = "auto";
  settle();
  expect(said()).toBe("Claude Code settings run Auto mode");
  settle();
  expect(said()).toBe("Claude Code settings run Auto mode");
  props.runMode = "dontAsk";
  settle();
  expect(said()).toBe("Claude Code settings run Don’t ask mode");
});

test("a run mode is not announced on the first list read, a switch, a cleared value or the same value", () => {
  // The first read after opening: the host knew no list before (undefined).
  const reload = runModeSetup({ runMode: undefined });
  reload.settle();
  reload.props.runMode = "auto";
  reload.settle();
  expect(reload.said()).toBe("");

  // A switch shows the other conversation's run mode, and a switch back shows this one's again.
  const switched = runModeSetup({ runMode: null });
  switched.settle();
  switched.props.mode = B; switched.props.runMode = "auto";
  switched.settle();
  switched.props.mode = A; switched.props.runMode = "plan";
  switched.settle();
  expect(switched.said()).toBe("");

  // Cleared (the next Ask first turn ran in Claude Code's default), or the list read again with the same value.
  const cleared = runModeSetup({ runMode: "auto" });
  cleared.settle();
  cleared.props.runMode = null;
  cleared.settle();
  cleared.props.runMode = undefined;
  cleared.settle();
  expect(cleared.said()).toBe("");
});

// The status line is shared by the conversations it shows, so the same text said for another conversation still changes and
// is read again.
test("the same run mode text is announced again for another conversation", () => {
  const { props, said, settle } = runModeSetup({ runMode: null });
  settle();
  props.runMode = "auto";
  settle();
  const first = said();
  expect(first).toBe("Claude Code settings run Auto mode");
  props.mode = B; props.runMode = null;
  settle();
  props.runMode = "auto";
  settle();
  expect(said()).not.toBe(first);
  expect(String(said()).trim()).toBe("Claude Code settings run Auto mode");
});


const textPaste = (text = "Spec\r\n" + "x".repeat(1000), types = ["text/plain"]) => ({ preventDefault: vi.fn(), clipboardData: { files: [], types, getData: (type: string) => type === "text/plain" ? text : "chip" } });
function mountedPaste(patch: Partial<DockedComposerProps> = {}, drafts: [string, DockedDraft][] = []) {
  vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn(), hasFocus: () => true, querySelectorAll: () => [] });
  const result = setup(patch, drafts);
  result.render();
  for (const effect of hooks.effects) effect();
  return result;
}

test("docked long text preserves selected segments and announces only after the file is ready", async () => {
  let ready!: (value: boolean) => void;
  const add = vi.fn(() => new Promise<boolean>(resolve => { ready = resolve; }));
  const { render, store } = mountedPaste({ onPastedText: add }, [["conversation:a", draft("Keep the selected request")]]);
  const event = textPaste();
  (field(render()).onPaste as (event: unknown) => void)(event);
  expect(event.preventDefault).toHaveBeenCalled();
  expect(draftText(store.current.get("conversation:a"))).toBe("Keep the selected request");
  expect(add).toHaveBeenCalledWith("Spec\n" + "x".repeat(1000), { lines: 2, excerpt: "Spec" }, expect.any(Function));
  expect(hooks.states).not.toContain("Pasted text attached, 2 lines");
  ready(true);
  await vi.waitFor(() => expect(hooks.states).toContain("Pasted text attached, 2 lines"));
  (field(render()).onPaste as (event: unknown) => void)(textPaste());
  ready(true);
  await vi.waitFor(() => expect(hooks.states).toContain("Pasted text attached, 2 lines\u00a0"));
});

test.each(["command", "chip", "composing", "readOnly", "locked"])("docked %s text creates no attachment IPC", mode => {
  const { render, props } = mountedPaste({ skills: mode === "command" ? [{ kind: "command", name: "compact", description: "Compact" }] : [], locked: mode === "locked", unavailable: mode === "locked" ? "Gone" : null }, [["conversation:a", draft(mode === "command" ? "/compact " : "Keep")]]);
  if (mode === "composing" || mode === "readOnly") hooks.refs[2]!.current = { composing: () => mode === "composing", element: () => ({ isContentEditable: mode !== "readOnly" }) };
  const event = textPaste(undefined, mode === "chip" ? ["text/plain", "application/x-doan-field+json"] : undefined);
  (field(render()).onPaste as (event: unknown) => void)(event);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(props.onPastedText).not.toHaveBeenCalled();
});

test("docked pending send creates no pasted text, and Checking attachments block Send", async () => {
  const { render, props, send } = mountedPaste({}, [["conversation:a", draft("Go")]]);
  send.mockReturnValueOnce(new Promise(() => {}));
  (field(render()).onKeyDown as (event: unknown) => void)(enter());
  const event = textPaste();
  (field(render()).onPaste as (event: unknown) => void)(event);
  expect(props.onPastedText).not.toHaveBeenCalled();
  expect(event.preventDefault).not.toHaveBeenCalled();
  props.mode = B;
  props.drafts = new Map([["conversation:b", { ...draft("Go"), attachments: [{ key: "t", name: "Pasted text", pasted: true, kind: "file", status: "checking" }] }]]);
  (field(render()).onKeyDown as (event: unknown) => void)(enter());
  expect(send).toHaveBeenCalledOnce();
});

test("docked Finder names win over ten lines and text refusals stay below the composer", () => {
  const { render, props } = mountedPaste();
  const files = Array.from({ length: 11 }, (_, i) => new File(["x"], `${i}.txt`));
  const event = { preventDefault: vi.fn(), clipboardData: { files, getData: () => files.map(f => f.name).join("\n") } };
  (field(render()).onPaste as (event: unknown) => void)(event);
  expect(props.onFiles).toHaveBeenCalledWith(files, true, expect.any(Function));
  expect(props.onPastedText).not.toHaveBeenCalled();
  props.drafts = new Map([["conversation:a", { ...EMPTY_DRAFT, attachments: Array.from({ length: 10 }, (_, i) => ({ key: `${i}`, name: `${i}`, kind: "file", status: "checking", pasted: false })) }]]);
  (field(render()).onPaste as (event: unknown) => void)(textPaste());
  expect(hooks.states.some(state => state instanceof Map && state.get("conversation:a")?.refusal?.text === "Only 10 attachments can be added, so the pasted text wasn’t added. Remove one and paste again.")).toBe(true);
});

test("docked UTF-8 oversize text is refused before calling the host", () => {
  const { render, props } = mountedPaste();
  (field(render()).onPaste as (event: unknown) => void)(textPaste("é".repeat(25 * 1024 * 1024) + "x"));
  expect(props.onPastedText).not.toHaveBeenCalled();
  expect(hooks.states.some(state => state instanceof Map && state.get("conversation:a")?.refusal?.text === "This text is over 50 MB, so it wasn’t attached.")).toBe(true);
});

test("a queued or sent pasted text carries its lines and excerpt and renders a queue summary", async () => {
  const attachment = { key: "t", id: "t", name: "pasted-text-2026-11-24T08-20-00-000Z.txt", kind: "file" as const, pasted: true, status: "ready" as const, size: 1000, path: "/u/attachments/t/pasted-text-2026-11-24T08-20-00-000Z.txt", lines: 24, excerpt: "Checkout spec" };
  const { render, send, props } = mountedPaste({}, [["conversation:a", { ...draft("Go"), attachments: [attachment] }]]);
  (field(render()).onKeyDown as (event: unknown) => void)(enter());
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(send.mock.calls[0]![0]).toMatchObject({ files: [expect.objectContaining({ lines: 24, excerpt: "Checkout spec" })] });
  props.queued = [{ id: "q", text: "Go", message: { attachments: [attachment] } }];
  hooks.states = []; hooks.refs = [];
  const tree = render(true);
  expect(tree.some(p => p["aria-label"] === "Attachments: Pasted text, 24 lines — Checkout spec")).toBe(true);
});

// The agent reads a queued or sent-now message only after the answer, so nothing goes out while a request waits.
// Neither key presses the slot's Stop, which a request's wait makes of it whatever the field holds.
test.each(["Enter", "Control+Enter", "Send now"])("while a question waits, %s sends, queues, steers and stops nothing, and the text stays", async how => {
  const { render, props, send, queue, store } = shortcutSetup({ turn: "waiting", asks: "question" }, "Reply");
  const tree = render();
  expect(tree.some(item => item["aria-label"] === "Queue")).toBe(false);
  if (how === "Enter") (field(tree).onKeyDown as (event: unknown) => void)(enter());
  else if (how === "Control+Enter") pressControl(tree);
  else for (const row of tree.filter(item => item.children === "Send now")) (row.onClick as () => void)();
  await flush();
  expect(send).not.toHaveBeenCalled(); expect(queue).not.toHaveBeenCalled();
  expect(props.onSendQueuedNow).not.toHaveBeenCalled(); expect(props.onStop).not.toHaveBeenCalled();
  expect(draftText(store.current.get("conversation:a"))).toBe("Reply");
});

test("once the request ends, Send now and Queue work again", async () => {
  const { render, props, queue } = shortcutSetup({ turn: "waiting", asks: "permission" }, "Reply");
  render();
  props.turn = "running"; props.asks = null;
  const tree = render();
  (tree.find(item => item.children === "Send now")!.onClick as () => void)();
  (button(tree, "Queue").onClick as () => void)();
  await flush();
  expect(props.onSendQueuedNow).toHaveBeenCalledWith("q1");
  expect(queue).toHaveBeenCalledOnce();
});

// A canvas row dragged from the sidebar (canvasChipDrag.ts): the composer takes it as a chip where its root and its own
// state allow, and otherwise says why under the card in the row menu's words.
describe("a canvas row dragged onto the composer", () => {
  const WEB = "/code/doan-web", SHOP = "/code/checkout-app";
  const checkout = { path: ".doan/canvases/checkout-flow.html", url: "u", id: "checkout" };
  const cart = { path: ".doan/canvases/cart.html", url: "u", id: "cart" };
  const entries: FolderEntry[] = [
    { path: WEB, kind: "list", servedRev: 0, canvases: [checkout] },
    { path: SHOP, kind: "list", servedRev: 0, canvases: [cart] },
  ];
  const CHIPS = { place: "canvas" as const, root: WEB, canvases: [checkout] };
  const ANCHOR = { canvas: { path: checkout.path, id: "checkout" } };
  const start = (root = WEB, row = checkout) => beginCanvasDrag({ root, path: row.path, id: row.id, judge: composer => canvasChipTarget({ root, canvas: row, entries }, "canvas", composer) },
    { setData: () => {}, setDragImage: () => {}, effectAllowed: "" } as unknown as DataTransfer);
  // Drag targets are DOM nodes: the composer tells its field's text from the rest by them.
  class FakeNode {}
  const inside = new FakeNode(), outside = new FakeNode();
  beforeEach(() => vi.stubGlobal("Node", FakeNode));
  const handle = (composing = false) => ({ insertChip: vi.fn(() => "inserted"), focus: vi.fn(), composing: () => composing, element: () => ({ contains: (node: unknown) => node === inside }) });
  const dragEvent = (target: unknown, types = [CANVAS_DRAG_TYPE]) => ({ target, preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: { types, files: [], items: [], dropEffect: "" } });
  const root = (node: ReactNode) => (node as ReactElement<Record<string, unknown>>).props;
  const fire = (node: ReactNode, name: "onDragEnter" | "onDragOver" | "onDragLeave" | "onDrop", event: ReturnType<typeof dragEvent>) => (root(node)[name] as (event: unknown) => void)(event);
  const reasonLine = (tree: Record<string, unknown>[]) => tree.find(item => item.className === "composer-reason docked-reason chip-drag-reason");
  const lineText = (tree: Record<string, unknown>[]) => { const line = reasonLine(tree); return line ? (line.children as { props: { children: string } }).props.children : null; };
  let cleanups: (() => void)[] = [];
  const runEffects = () => { for (const effect of hooks.effects) { const cleanup = effect(); if (typeof cleanup === "function") cleanups.push(cleanup as () => void); } };
  afterEach(() => { endCanvasDrag(); for (const cleanup of cleanups) cleanup(); cleanups = []; });

  test("dropped outside the text it goes in at the caret, focused; the field gets the root and the drop decision; no file cover shows", () => {
    const { draw, render } = setup({ canvasChips: CHIPS }, [["conversation:a", draft("Make the cart look like")]]);
    start();
    draw();
    const field = handle();
    hooks.refs[2]!.current = field;
    const over = dragEvent(outside);
    fire(draw(), "onDragEnter", over);
    fire(draw(), "onDragOver", over);
    expect(over.preventDefault).toHaveBeenCalled();
    expect(over.dataTransfer.dropEffect).toBe("copy");
    const tree = render();
    expect(tree.some(item => item.className === "drop-target")).toBe(false);
    expect(reasonLine(tree)).toBeUndefined();
    expect(input(tree).chipRoot).toBe(WEB);
    expect((input(tree).chipDrag as (data: unknown) => unknown)({ types: [CANVAS_DRAG_TYPE] })).toEqual(ANCHOR);
    expect((input(tree).chipDrag as (data: unknown) => unknown)({ types: ["Files"] })).toBeNull();
    const drop = dragEvent(outside);
    fire(draw(), "onDrop", drop);
    expect(drop.preventDefault).toHaveBeenCalled();
    expect(field.insertChip).toHaveBeenCalledWith(ANCHOR);
    expect(field.focus).toHaveBeenCalled();
  });

  test("over and on the text it leaves the transfer and the drop to the field", () => {
    const { draw } = setup({ canvasChips: CHIPS }, [["conversation:a", draft("Make the cart look like")]]);
    start();
    draw();
    const field = handle();
    hooks.refs[2]!.current = field;
    const over = dragEvent(inside);
    fire(draw(), "onDragOver", over);
    expect(over.preventDefault).not.toHaveBeenCalled();
    expect(over.dataTransfer.dropEffect).toBe("");
    fire(draw(), "onDrop", dragEvent(inside));
    expect(field.insertChip).not.toHaveBeenCalled();
  });

  test("refused for another root, an IME composition, a read-only composer, a pick and a capture, with the menu's reason under the card", () => {
    const unlisted = "This canvas isn’t listed in doan-web, so its conversation can’t continue.";
    const cases: [string, Partial<DockedComposerProps>, () => void, boolean, string][] = [
      ["another root", {}, () => start(SHOP, cart), false, "Only canvases in doan-web can go in this message."],
      ["IME", {}, () => start(), true, CANVAS_CHIP_COMPOSING],
      ["read-only", { unavailable: unlisted, locked: true }, () => start(), false, unlisted],
      ["pick", { pick: { pressed: true, enabled: true, reason: null, onToggle: () => {} } }, () => start(), false, CANVAS_CHIP_PICKING],
      ["capture", { capturing: true }, () => start(), false, ADD_TO_MESSAGE_CAPTURING],
    ];
    for (const [name, patch, begin, composing, reason] of cases) {
      hooks.states = []; hooks.refs = [];
      const { draw, render } = setup({ canvasChips: CHIPS, ...patch }, [["conversation:a", draft("Make the cart look like")]]);
      begin();
      draw();
      const field = handle(composing);
      hooks.refs[2]!.current = field;
      const over = dragEvent(outside);
      fire(draw(), "onDragEnter", over);
      fire(draw(), "onDragOver", over);
      expect(over.preventDefault, name).not.toHaveBeenCalled();
      expect(over.dataTransfer.dropEffect, name).toBe("none");
      expect((input(render()).chipDrag as (data: unknown) => unknown)({ types: [CANVAS_DRAG_TYPE] }), name).toBe("refused");
      expect(lineText(render()), name).toBe(reason);
      expect(root(draw())["data-chip-refused"], name).toBe("");
      fire(draw(), "onDrop", dragEvent(outside));
      expect(field.insertChip, name).not.toHaveBeenCalled();
      expect(lineText(render()), name).toBeNull();
      endCanvasDrag();
    }
  });

  test("the reason line goes when the drag leaves the composer or ends", () => {
    const { draw, render } = setup({ canvasChips: CHIPS }, [["conversation:a", draft("Make the cart look like")]]);
    start(SHOP, cart);
    draw();
    hooks.refs[2]!.current = handle();
    runEffects();
    fire(draw(), "onDragEnter", dragEvent(outside));
    fire(draw(), "onDragOver", dragEvent(outside));
    expect(lineText(render())).not.toBeNull();
    fire(draw(), "onDragLeave", dragEvent(outside));
    expect(lineText(render())).toBeNull();
    fire(draw(), "onDragEnter", dragEvent(outside));
    expect(lineText(render())).not.toBeNull();
    endCanvasDrag();
    expect(lineText(render())).toBeNull();
  });

  test("a marker with no drag in memory is refused without a line, and a composer without canvas chips refuses every one", () => {
    const { draw, render } = setup({ canvasChips: CHIPS }, [["conversation:a", draft("Make the cart look like")]]);
    draw();
    const field = handle();
    hooks.refs[2]!.current = field;
    const over = dragEvent(outside);
    fire(draw(), "onDragEnter", over);
    fire(draw(), "onDragOver", over);
    expect(over.dataTransfer.dropEffect).toBe("none");
    expect(lineText(render())).toBeNull();
    fire(draw(), "onDrop", dragEvent(outside));
    expect(field.insertChip).not.toHaveBeenCalled();
    hooks.states = []; hooks.refs = [];
    const none = setup({}, [["conversation:a", draft("Make the cart look like")]]);
    start();
    expect((input(none.render()).chipDrag as (data: unknown) => unknown)({ types: [CANVAS_DRAG_TYPE] })).toBe("refused");
    expect(input(none.render()).chipRoot ?? null).toBeNull();
  });

  test("a file drag keeps its cover and attaches while canvas chips are on", () => {
    const onFiles = vi.fn();
    const { draw, render } = setup({ canvasChips: CHIPS, onFiles }, [["conversation:a", draft("Make the cart look like")]]);
    fire(draw(), "onDragEnter", fileEvent() as never);
    expect(render().some(item => item.className === "drop-target")).toBe(true);
    fire(draw(), "onDrop", fileEvent() as never);
    expect(onFiles).toHaveBeenCalledOnce();
  });

  test("registers with App as its place's composer while it takes canvas chips; App's insert puts the chip at the caret and focuses", () => {
    const { draw } = setup({ canvasChips: CHIPS }, [["conversation:a", draft("Make the cart look like")]]);
    draw();
    const field = handle();
    hooks.refs[2]!.current = field;
    runEffects();
    const registered = chipComposer("canvas");
    expect(registered?.root).toBe(WEB);
    expect(registered?.canTake(ANCHOR)).toBeNull();
    expect(registered?.insert(ANCHOR)).toBe("inserted");
    expect(field.insertChip).toHaveBeenCalledWith(ANCHOR);
    expect(field.focus).toHaveBeenCalled();
    // The row menu focuses it again once the menu has closed.
    field.focus.mockClear();
    registered?.focus();
    expect(field.focus).toHaveBeenCalledOnce();
    for (const cleanup of cleanups) cleanup();
    cleanups = [];
    expect(chipComposer("canvas")).toBeNull();
  });

  test("counts the draft's places for App: a full draft refuses a new canvas with the limit sentence", () => {
    const full = Array.from({ length: 32 }, (_, i) => ({ kind: "chip" as const, anchor: { frame: { id: `f${i}` } } }));
    const { draw } = setup({ canvasChips: CHIPS }, [["conversation:a", { ...EMPTY_DRAFT, segments: full, shape: "box" }]]);
    draw();
    hooks.refs[2]!.current = handle();
    runEffects();
    expect(chipComposer("canvas")?.canTake(ANCHOR)).toBe(ANCHOR_LIMIT_TEXT);
  });

  test("a chip whose canvas moved takes its current path before send", async () => {
    const moved = { ...checkout, path: ".doan/canvases/flows/checkout-flow.html" };
    const segments: FieldSegment[] = [{ kind: "text", text: "Follow " }, { kind: "chip", anchor: ANCHOR }];
    const { store, draw, send, render } = setup({ canvasChips: { ...CHIPS, canvases: [moved] } }, [["conversation:a", { ...EMPTY_DRAFT, segments, shape: "box" }]]);
    draw();
    hooks.refs[2]!.current = { ...handle(), focus: vi.fn(), refreshChips: () => true };
    runEffects();
    expect(store.current.get("conversation:a")?.segments).toEqual([{ kind: "text", text: "Follow " }, { kind: "chip", anchor: { canvas: { path: moved.path, id: "checkout" } } }]);
    (field(render()).onKeyDown as (event: unknown) => void)(enter());
    await flush();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ anchors: [{ canvas: { path: moved.path, id: "checkout" } }] }));
  });
  test("a composer that is sending refuses a canvas chip with its reason, and nothing goes in", () => {
    const { draw, render } = setup({ canvasChips: CHIPS, onSend: vi.fn(() => new Promise<DockedOutcome>(() => {})) }, [["conversation:a", draft("Make the cart look like")]]);
    render();
    const box = handle();
    hooks.refs[2]!.current = box;
    (field(render()).onKeyDown as (event: unknown) => void)(enter());
    start();
    draw();
    runEffects();
    expect(chipComposer("canvas")?.canTake(ANCHOR)).toBe(CANVAS_CHIP_SENDING);
    const over = dragEvent(outside);
    fire(draw(), "onDragEnter", over);
    fire(draw(), "onDragOver", over);
    expect(over.dataTransfer.dropEffect).toBe("none");
    expect(lineText(render())).toBe("Wait for the message to send.");
    fire(draw(), "onDrop", dragEvent(outside));
    expect(box.insertChip).not.toHaveBeenCalled();
  });

  test("a composer showing that its canvas is gone after a refused send refuses a canvas chip with that sentence", async () => {
    const { draw, render } = setup({ canvasChips: CHIPS, onSend: vi.fn(async (): Promise<DockedOutcome> => ({ error: "canvas_not_found" })) }, [["conversation:a", draft("Make the cart look like")]]);
    render();
    hooks.refs[2]!.current = handle();
    (field(render()).onKeyDown as (event: unknown) => void)(enter());
    await flush();
    draw();
    runEffects();
    expect(chipComposer("canvas")?.canTake(ANCHOR)).toBe(canvasGoneText("doan-design"));
  });

  test("a renamed canvas's chip is refreshed in the field in place; while the field composes, the draft waits for the commit", () => {
    const moved = { ...checkout, path: ".doan/canvases/flows/checkout-flow.html" };
    const segments: FieldSegment[] = [{ kind: "text", text: "Follow " }, { kind: "chip", anchor: ANCHOR }];
    for (const composing of [false, true]) {
      hooks.states = []; hooks.refs = [];
      const { store, draw } = setup({ canvasChips: { ...CHIPS, canvases: [moved] } }, [["conversation:a", { ...EMPTY_DRAFT, segments, shape: "box" }]]);
      draw();
      const refreshChips = vi.fn((update: (anchor: Anchor) => Anchor) => { update(ANCHOR); return !composing; });
      hooks.refs[2]!.current = { ...handle(), refreshChips };
      runEffects();
      expect(refreshChips, String(composing)).toHaveBeenCalledOnce();
      expect(refreshChips.mock.calls[0]![0](ANCHOR)).toEqual({ canvas: { path: moved.path, id: "checkout" } });
      expect(store.current.get("conversation:a")?.segments, String(composing)).toEqual(composing ? segments : [{ kind: "text", text: "Follow " }, { kind: "chip", anchor: { canvas: { path: moved.path, id: "checkout" } } }]);
    }
  });

  // A board frame label dragged in (CanvasController): only this canvas's conversation panel takes its chip, with the
  // same drop place and reason line as a canvas row.
  const FRAME = { frame: { id: "plans", title: "Plans" } };
  const FRAME_CHIPS = { ...CHIPS, canvas: checkout.path };
  const startFrame = (path = checkout.path) => beginCanvasDrag({ root: WEB, path, frame: FRAME }, { setData: () => {}, setDragImage: () => {}, effectAllowed: "" } as unknown as DataTransfer);

  test("a frame label dropped on its canvas's composer goes in at the caret, focused, with no reason line", () => {
    const { draw, render } = setup({ canvasChips: FRAME_CHIPS }, [["conversation:a", draft("Make the cart look like")]]);
    startFrame();
    draw();
    const field = handle();
    hooks.refs[2]!.current = field;
    const over = dragEvent(outside);
    fire(draw(), "onDragEnter", over);
    fire(draw(), "onDragOver", over);
    expect(over.preventDefault).toHaveBeenCalled();
    expect(over.dataTransfer.dropEffect).toBe("copy");
    expect(reasonLine(render())).toBeUndefined();
    expect((input(render()).chipDrag as (data: unknown) => unknown)({ types: [CANVAS_DRAG_TYPE] })).toEqual(FRAME);
    const drop = dragEvent(outside);
    fire(draw(), "onDrop", drop);
    expect(drop.preventDefault).toHaveBeenCalled();
    expect(field.insertChip).toHaveBeenCalledWith(FRAME);
    expect(field.focus).toHaveBeenCalled();
  });

  test("a frame label is refused with the composer's reason line: an IME, read-only, a pick, the place limit, a send", () => {
    const unlisted = "This canvas isn’t listed in doan-web, so its conversation can’t continue.";
    const full = Array.from({ length: 32 }, (_, i) => ({ kind: "chip" as const, anchor: { frame: { id: `f${i}` } } }));
    const cases: [string, Partial<DockedComposerProps>, DockedDraft, boolean, string][] = [
      ["IME", {}, draft("Make the cart look like"), true, CANVAS_CHIP_COMPOSING],
      ["read-only", { unavailable: unlisted, locked: true }, draft("Make the cart look like"), false, unlisted],
      ["pick", { pick: { pressed: true, enabled: true, reason: null, onToggle: () => {} } }, draft("Make the cart look like"), false, CANVAS_CHIP_PICKING],
      ["limit", {}, { ...EMPTY_DRAFT, segments: full, shape: "box" }, false, ANCHOR_LIMIT_TEXT],
    ];
    for (const [name, patch, initial, composing, reason] of cases) {
      hooks.states = []; hooks.refs = [];
      const { draw, render } = setup({ canvasChips: FRAME_CHIPS, ...patch }, [["conversation:a", initial]]);
      startFrame();
      draw();
      const field = handle(composing);
      hooks.refs[2]!.current = field;
      const over = dragEvent(outside);
      fire(draw(), "onDragEnter", over);
      fire(draw(), "onDragOver", over);
      expect(over.dataTransfer.dropEffect, name).toBe("none");
      expect(lineText(render()), name).toBe(reason);
      fire(draw(), "onDrop", dragEvent(outside));
      expect(field.insertChip, name).not.toHaveBeenCalled();
      endCanvasDrag();
    }
    hooks.states = []; hooks.refs = [];
    const sending = setup({ canvasChips: FRAME_CHIPS, onSend: vi.fn(() => new Promise<DockedOutcome>(() => {})) }, [["conversation:a", draft("Make the cart look like")]]);
    sending.render();
    const box = handle();
    hooks.refs[2]!.current = box;
    (field(sending.render()).onKeyDown as (event: unknown) => void)(enter());
    startFrame();
    const over = dragEvent(outside);
    fire(sending.draw(), "onDragEnter", over);
    fire(sending.draw(), "onDragOver", over);
    expect(lineText(sending.render())).toBe(CANVAS_CHIP_SENDING);
    fire(sending.draw(), "onDrop", dragEvent(outside));
    expect(box.insertChip).not.toHaveBeenCalled();
  });

  test("another canvas's composer and a composer that writes no canvas refuse a frame label without a line", () => {
    for (const chips of [{ ...CHIPS, canvas: ".doan/canvases/other.html" }, CHIPS, { ...CHIPS, place: "overview" as const }]) {
      hooks.states = []; hooks.refs = [];
      const { draw, render } = setup({ canvasChips: chips }, [["conversation:a", draft("Make the cart look like")]]);
      startFrame();
      draw();
      const field = handle();
      hooks.refs[2]!.current = field;
      const over = dragEvent(outside);
      fire(draw(), "onDragEnter", over);
      fire(draw(), "onDragOver", over);
      expect(over.dataTransfer.dropEffect).toBe("none");
      expect(lineText(render())).toBeNull();
      fire(draw(), "onDrop", dragEvent(outside));
      expect(field.insertChip).not.toHaveBeenCalled();
      endCanvasDrag();
    }
  });

  describe("pointer chip drag from a selected element", () => {
    const ELEMENT: Anchor = { frame: { id: "plans", title: "Plans" }, element: { selector: "#cta", tag: "button", text: "Continue" } };
    const pointerSetup = (over: { patch?: Partial<DockedComposerProps>; initial?: DockedDraft; composing?: boolean; inert?: boolean } = {}) => {
      hooks.states = []; hooks.refs = []; hooks.effects = [];
      const res = setup({ canvasChips: FRAME_CHIPS, ...(over.patch ?? {}) }, [["conversation:a", over.initial ?? draft("Make the cart look like")]]);
      res.draw();
      const showPointerDrop = vi.fn();
      const dropPointerChip = vi.fn(() => "inserted" as const);
      const fieldEl = {
        getBoundingClientRect: () => ({ left: 920, top: 620, right: 1180, bottom: 680, x: 920, y: 620, width: 260, height: 60 }),
        contains: (node: unknown) => node === fieldEl,
      };
      const rootEl = {
        getBoundingClientRect: () => ({ left: 900, top: 600, right: 1200, bottom: 760, x: 900, y: 600, width: 300, height: 160 }),
        closest: (sel: string) => (sel === "[inert]" && over.inert ? rootEl : null),
        contains: (node: unknown) => node === rootEl || node === fieldEl,
      };
      const fieldHandle = { ...handle(over.composing ?? false), element: () => fieldEl, showPointerDrop, dropPointerChip };
      hooks.refs[2]!.current = fieldHandle;
      hooks.refs[4]!.current = rootEl;
      const cleanups: (() => void)[] = [];
      for (const eff of hooks.effects.splice(0)) {
        const stop = eff();
        if (typeof stop === "function") cleanups.push(stop as () => void);
      }
      const cleanup = () => { cancelPointerChipDrag(); for (const stop of cleanups.splice(0)) stop(); };
      return { ...res, fieldHandle, fieldEl, rootEl, showPointerDrop, dropPointerChip, cleanup };
    };

    test("shows caret over text, clears caret over card padding, drops without file drop cover", () => {
      const s = pointerSetup();
      const hit = { current: s.fieldEl as unknown };
      vi.stubGlobal("document", { elementFromPoint: () => hit.current });
      try {
        beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });
        expect(movePointerChipDrag({ x: 960, y: 640 })).toEqual({ display: "caret", cursor: "copy", action: "insertAtCaret", reason: null });
        expect(s.showPointerDrop).toHaveBeenLastCalledWith({ x: 960, y: 640 });
        expect(lineText(s.render())).toBeNull();
        // File drop cover ("Drop to attach") must never activate for pointer chip drag.
        expect(s.render().some(item => item.className === "drop-target")).toBe(false);

        // Move off text onto card padding -> caret bar clears immediately.
        hit.current = s.rootEl;
        expect(movePointerChipDrag({ x: 960, y: 720 })).toEqual({ display: "card", cursor: "copy", action: "insertAtCurrent", reason: null });
        expect(s.showPointerDrop).toHaveBeenLastCalledWith(null);

        // Drop on card padding -> dropPointerChip(ELEMENT, null), focus called.
        expect(dropPointerChipDrag({ x: 960, y: 720 })).toEqual({ inserted: true });
        expect(s.dropPointerChip).toHaveBeenCalledWith(ELEMENT, null);
        expect(s.fieldHandle.focus).toHaveBeenCalled();

        // Drop on text -> dropPointerChip(ELEMENT, point).
        hit.current = s.fieldEl;
        beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });
        expect(dropPointerChipDrag({ x: 960, y: 640 })).toEqual({ inserted: true });
        expect(s.dropPointerChip).toHaveBeenLastCalledWith(ELEMENT, { x: 960, y: 640 });
      } finally {
        s.cleanup();
        vi.unstubAllGlobals();
      }
    });

    test("refuses 32-place limit, locked/unlisted, sending, and IME with dashed outline + reason line and preserves focus", () => {
      const unlisted = "This canvas isn’t listed in doan-web, so its conversation can’t continue.";
      const full = Array.from({ length: 32 }, (_, i) => ({ kind: "chip" as const, anchor: { frame: { id: `f${i}` } } }));
      const cases: [string, { patch?: Partial<DockedComposerProps>; initial?: DockedDraft; composing?: boolean }, string][] = [
        ["IME", { composing: true }, CANVAS_CHIP_COMPOSING],
        ["locked/unlisted", { patch: { unavailable: unlisted, locked: true } }, unlisted],
        ["32-place limit", { initial: { ...EMPTY_DRAFT, segments: full, shape: "box" } }, ANCHOR_LIMIT_TEXT],
      ];
      for (const [name, cfg, reason] of cases) {
        const s = pointerSetup(cfg);
        vi.stubGlobal("document", { elementFromPoint: () => s.fieldEl });
        try {
          beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });
          expect(movePointerChipDrag({ x: 960, y: 640 }), name).toEqual({ display: "refused", cursor: "default", action: "none", reason });
          const tree = s.render();
          expect(tree.find(item => item.className === "docked")?.["data-chip-refused"], name).toBe("");
          expect(lineText(tree), name).toBe(reason);
          expect(dropPointerChipDrag({ x: 960, y: 640 }), name).toEqual({ inserted: false });
          expect(s.dropPointerChip, name).not.toHaveBeenCalled();
          expect(s.fieldHandle.focus, name).not.toHaveBeenCalled();
          expect(lineText(s.render()), name).toBeNull();
        } finally {
          s.cleanup();
        }
      }

      // Sending state refusal
      const sending = pointerSetup({ patch: { onSend: vi.fn(() => new Promise<DockedOutcome>(() => {})) } });
      vi.stubGlobal("document", { elementFromPoint: () => sending.fieldEl });
      try {
        (field(sending.render()).onKeyDown as (event: unknown) => void)(enter());
        sending.draw();
        beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });
        expect(movePointerChipDrag({ x: 960, y: 640 })).toEqual({ display: "refused", cursor: "default", action: "none", reason: CANVAS_CHIP_SENDING });
        expect(lineText(sending.render())).toBe(CANVAS_CHIP_SENDING);
        expect(dropPointerChipDrag({ x: 960, y: 640 })).toEqual({ inserted: false });
        expect(sending.dropPointerChip).not.toHaveBeenCalled();
        expect(sending.fieldHandle.focus).not.toHaveBeenCalled();
      } finally {
        sending.cleanup();
        vi.unstubAllGlobals();
      }
    });

    test("treats collapsed panel ([inert]) as outside without reason line and without moving focus", () => {
      const s = pointerSetup({ inert: true });
      vi.stubGlobal("document", { elementFromPoint: () => s.fieldEl });
      try {
        beginPointerChipDrag({ root: WEB, path: checkout.path, anchors: [ELEMENT] });
        expect(movePointerChipDrag({ x: 960, y: 640 })).toEqual({ display: "outside", cursor: "grabbing", action: "none", reason: null });
        expect(lineText(s.render())).toBeNull();
        expect(dropPointerChipDrag({ x: 960, y: 640 })).toEqual({ inserted: false });
        expect(s.dropPointerChip).not.toHaveBeenCalled();
        expect(s.fieldHandle.focus).not.toHaveBeenCalled();
        expect(pointerChipDragging()).toBe(false);
      } finally {
        s.cleanup();
        vi.unstubAllGlobals();
      }
    });
  });
});


// Agent choices address the inspected composer and connection; they never edit its message or privilege picker.
test("control choices preserve the draft and refuse stale connections, models and locked composers", () => {
  const link: { current: DockedFieldLink | null } = { current: null };
  const picker: ModelPickerView = { ...PICKER, groups: [{ provider: "claude", name: "Claude Code", selectable: true, cause: null, note: null, read: false,
    rows: [{ kind: "model", id: "opus", label: "Opus", effort: true, selected: true, isDefault: true }, { kind: "model", id: "sonnet", label: "Sonnet", effort: true, selected: false, isDefault: false }] }],
    effort: { label: "High", ariaLabel: "Effort", placeholder: false, menuLabel: "Effort", title: "Effort", unset: { label: "Default", description: "Default effort", selected: false }, options: [{ id: "high", label: "High", selected: true }], fast: { on: false } } };
  const h = mountedPaste({ link, picker, effort: "high" }, [["conversation:a", draft("Keep my unfinished message")]]);
  const expected = { conversationId: "a", provider: "claude" as const, generation: 1, model: "opus" };
  expect(link.current!.controlChoices()).toMatchObject(expected);
  expect(link.current!.controlPick({ ...expected, generation: 0 }, { kind: "fast", on: true })).toBe(false);
  expect(link.current!.controlPick({ ...expected, model: "old" }, { kind: "effort", value: "high" })).toBe(false);
  expect(link.current!.controlPick(expected, { kind: "model", value: "missing" })).toBe(false);
  expect(h.props.onPickModel).not.toHaveBeenCalled(); expect(h.props.onPickFast).not.toHaveBeenCalled();
  expect(link.current!.controlPick(expected, { kind: "fast", on: true })).toBe(true);
  expect(h.props.onPickFast).toHaveBeenCalledWith(true);
  h.props.locked = true; h.render();
  expect(link.current!.controlPick(expected, { kind: "model", value: "sonnet" })).toBe(false);
  h.props.locked = false; h.props.mode = B; h.render();
  expect(link.current!.controlPick(expected, { kind: "model", value: "sonnet" })).toBe(false);
  expect(draftText(h.store.current.get("conversation:a"))).toBe("Keep my unfinished message");
});


test("restoration cannot reach a different or locked composer", async () => {
  const link: { current: DockedFieldLink | null } = { current: null };
  const restore = vi.fn(async () => "restored" as const), begin = vi.fn(async () => true), abort = new AbortController();
  const h = mountedPaste({ link, onRestoreRequest: restore }, [["conversation:a", draft("Keep my draft")]]);
  expect(await link.current!.controlRestore("b", begin, abort.signal)).toBe("unavailable");
  h.props.locked = true; h.render();
  expect(await link.current!.controlRestore("a", begin, abort.signal)).toBe("unavailable");
  expect(restore).not.toHaveBeenCalled(); expect(begin).not.toHaveBeenCalled();
  expect(draftText(h.store.current.get("conversation:a"))).toBe("Keep my draft");
});
