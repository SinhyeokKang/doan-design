import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ConversationThreadProps } from "./ConversationThread";
import { TooltipProvider } from "./components/ui/tooltip";
import type { LiveTask } from "../main/conversation/types";
import type { ThreadItem } from "./threadItems";
import type { ThreadTurn } from "./turnStatus";

// No DOM here (ARCHITECTURE §7 'Home tests without a DOM'): the thread body runs with hooks kept by call order and layout
// effects after each draw, against a stubbed document. Shift+Tab's real DOM order is checked in the real app.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[], cursor: 0, mocked: false,
  layout: [] as ({ deps: unknown[] | undefined } | undefined)[], layoutCursor: 0, pending: [] as (() => void)[],
}));
vi.mock("react", async original => {
  const actual = await original<typeof import("react")>();
  const slot = <T,>(init: () => T): number => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = init();
    return index;
  };
  const pick = <T,>(mine: T, theirs: T): T => hooks.mocked ? mine : theirs;
  return {
    ...actual,
    useState: (initial: unknown) => pick(() => {
      const index = slot(() => typeof initial === "function" ? (initial as () => unknown)() : initial);
      return [hooks.slots[index], (next: unknown) => { hooks.slots[index] = typeof next === "function" ? (next as (v: unknown) => unknown)(hooks.slots[index]) : next; }];
    }, () => actual.useState(initial))(),
    useRef: (value: unknown) => pick(() => hooks.slots[slot(() => ({ current: value }))], () => actual.useRef(value))(),
    useMemo: (factory: () => unknown, deps: unknown[]) => pick(() => factory(), () => actual.useMemo(factory, deps))(),
    useEffect: (run: () => void, deps?: unknown[]) => hooks.mocked ? undefined : actual.useEffect(run, deps),
    useImperativeHandle: (...args: Parameters<typeof actual.useImperativeHandle>) => hooks.mocked ? undefined : actual.useImperativeHandle(...args),
    useLayoutEffect: (run: () => void, deps?: unknown[]) => {
      if (!hooks.mocked) return actual.useLayoutEffect(run, deps);
      const index = hooks.layoutCursor++, previous = hooks.layout[index];
      if (previous && deps && previous.deps && deps.every((dep, i) => Object.is(dep, previous.deps![i]))) return;
      hooks.layout[index] = { deps };
      hooks.pending.push(run);
    },
    useId: () => hooks.mocked ? "k" : actual.useId(),
  };
});
const { ConversationThread, TaskIndicators, ThreadEntry } = await import("./ConversationThread");

const SENTENCE = "Background work is still running. Claude Code reports when it finishes.";
const task = (taskId: string, description: string): LiveTask => ({ taskId, toolUseId: `tool-${taskId}`, description, kind: "agent", subagentType: "Explore", startedAt: 0, backgrounded: true, turnId: "t1" });
const user = (key: string, text: string): ThreadItem => ({ kind: "user", key, seq: 1, anchors: [], preset: null, parts: [{ text }], attachments: [] });
const reply: ThreadItem = { kind: "agent", key: "a3", messageId: "m1", text: "The dev server is running at `localhost:5173`.", streaming: false };
const done: ThreadTurn = { turnId: "t1", status: { kind: "none" }, at: "2026-11-13T10:00:00.000Z" };
const ITEMS = [user("u1", "Start the dev server and check the checkout page"), reply];

const body = { tagName: "BODY" };
let active: unknown;
let composer: ReturnType<typeof vi.fn<() => void>>;
let tree: ReactElement<Record<string, unknown>>[];
let props: ConversationThreadProps;
// What the scroller finds for a selector (a task row's disclosure for the focus test); nothing by default.
let select: (selector: string) => unknown = () => null;

beforeEach(() => {
  hooks.slots = []; hooks.layout = []; hooks.mocked = true; select = () => null;
  active = body; composer = vi.fn<() => void>();
  vi.stubGlobal("document", { get activeElement() { return active; }, body, hasFocus: () => true });
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  props = {
    conversationId: "c1", items: ITEMS, provider: "claude", project: "acme-web", liveAfter: 0, canvasListed: () => true, visibility: { onWindowVisible: () => () => {} }, now: 0,
    onAnswer: () => {}, onFocusComposer: composer, onEditAndResend: () => {}, onSignIn: () => {}, onRetry: () => {},
    onOpenCanvas: () => {}, onOpenLink: () => {}, onCopy: async () => true,
    turn: done, background: { turnId: "t1" },
  };
});
afterEach(() => { hooks.mocked = false; vi.unstubAllGlobals(); });

function all(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const drawn = node.type === ThreadEntry ? [(node.props.draw as (entry: unknown) => ReactNode)(node.props.entry)] : [];
  return [node, ...[node.props.children, ...drawn].flat().flatMap(child => all(child as ReactNode))];
}
// One render with these props, then its layout effects. commit: what happens to focus as React commits this render
// (a removed button takes focus to the body).
function draw(patch: Partial<ConversationThreadProps> = {}, commit?: () => void): void {
  hooks.cursor = 0; hooks.layoutCursor = 0; hooks.pending = [];
  props = { ...props, ...patch };
  const outer = (ConversationThread as unknown as { render(props: ConversationThreadProps, ref: null): ReactElement<ConversationThreadProps> }).render(props, null);
  tree = all((outer.type as (props: ConversationThreadProps) => ReactNode)(outer.props));
  const scroller = tree.find(element => element.props.className === "thread-scroll doan-scroll")!.props.ref as { current: unknown };
  scroller.current = {
    scrollHeight: 100, scrollTop: 0, clientHeight: 100, contains: (node: unknown) => typeof node === "object" && node !== null && "item" in node,
    querySelector: (selector: string) => select(selector),
  };
  // Focus is found within the whole thread, the answer popover included.
  (tree.find(element => element.props.className === "conversation-thread")!.props.ref as { current: unknown }).current = scroller.current;
  commit?.();
  for (const run of hooks.pending) run();
}
const line = () => tree.find(element => element.props["data-item"] === "background");
const STOPPING = "Background work is stopping. Claude Code won’t report on it.";
// The sentence shown, without the running one a stopping line keeps hidden for its height.
const sentence = () => text(tree.find(element => element.props.className === "bg-shown") ?? tree.find(element => String(element.props.className).startsWith("bg-text")));
const held = () => tree.find(element => element.props.className === "bg-hold");
const text = (element: ReactElement<Record<string, unknown>> | undefined): string => element ? all(element.props.children as ReactNode).length === 0 && typeof element.props.children === "string"
  ? element.props.children : [element.props.children].flat().map(child => typeof child === "string" ? child : isValidElement(child) ? text(child as ReactElement<Record<string, unknown>>) : "").join("") : "";
const status = () => text(tree.find(element => element.props.role === "status"));

test("the line sits under the done turn's reply, in the indicator's place, with no button: the composer's slot stops the work", () => {
  draw();
  expect(line()).toBeDefined();
  expect(sentence()).toBe(SENTENCE);
  expect(tree.some(element => element.type === "button" && tree.indexOf(element) > tree.indexOf(line()!))).toBe(false);
  // Not a live region; the thread's status says it once, in the render it appears.
  expect(line()!.props.role).toBeUndefined();
  expect(status()).toBe("Background work is still running.");
  hooks.mocked = false;
  const out = renderToStaticMarkup(<TooltipProvider><ConversationThread {...props} /></TooltipProvider>);
  expect(out.indexOf("The dev server is running")).toBeLessThan(out.indexOf(SENTENCE));
  expect(out).toContain(`<div class="thread-item" data-item="background"><div class="bg-line"><span class="bg-lead">`);
  expect(out).toContain(`<span class="bg-text">${SENTENCE}</span></div></div>`);
  expect(out).not.toContain("bg-stop");
  expect(out).not.toContain("Stop background work");
  expect(out).not.toContain("ti-reply");
});

test("no line without background work, for another turn's work, or in the render the person's next message enters", () => {
  draw({ background: null });
  expect(line()).toBeUndefined();
  draw({ background: { turnId: "t0" } });
  expect(line()).toBeUndefined();
  // The next message enters the thread before main's list drops the line: the next turn's indicator takes the place.
  draw({ items: [...ITEMS, user("u9", "Now make the total row sticky")], turn: { turnId: "t2", status: { kind: "general" }, at: "2026-11-13T10:01:00.000Z" }, background: { turnId: "t1" } });
  expect(line()).toBeUndefined();
  expect(tree.some(element => element.props.text === "Claude Code is working")).toBe(true);
  // A Send now message in flight is the person's message too.
  draw({ items: [...ITEMS, { ...user("qx", "Also this"), seq: null, sending: true } as ThreadItem], turn: done, background: { turnId: "t1" } });
  expect(line()).toBeUndefined();
});

// The host's backgroundStopping: this window's press or main's own stopping. The item keeps the running sentence's
// height (the thread follow watches the thread's height), so the running sentence stays laid out, hidden.
test("while the work stops, the line says so and keeps the running sentence's height; the status is not read again", () => {
  draw();
  draw({ backgroundStopping: true });
  expect(line()).toBeDefined();
  expect(sentence()).toBe(STOPPING);
  expect(held()!.props["aria-hidden"]).toBe("true");
  expect(text(held())).toBe(SENTENCE);
  expect(status()).toBe("Background work is still running.");
  hooks.mocked = false;
  const out = renderToStaticMarkup(<TooltipProvider><ConversationThread {...props} /></TooltipProvider>);
  expect(out).toContain(`<span class="bg-text stopping"><span class="bg-hold" aria-hidden="true">${SENTENCE}</span><span class="bg-shown">${STOPPING}</span></span>`);
  hooks.mocked = true;
  // A stop that failed: the running sentence is back.
  draw({ backgroundStopping: false });
  expect(sentence()).toBe(SENTENCE);
  expect(held()).toBeUndefined();
  // Main drops the line once the process group is gone.
  draw({ background: null, backgroundStopping: true });
  expect(line()).toBeUndefined();
});

// Nothing in the line takes focus, so its going moves no focus.
test("when the line goes, focus is left alone", () => {
  draw();
  draw({ background: null }, () => { active = body; });
  expect(composer).not.toHaveBeenCalled();
});

test("the line goes in the first render whose turn is a later one, before that turn's status arrives", () => {
  draw();
  draw({ items: [...ITEMS, user("u9", "Now make the total row sticky")], turn: { turnId: "t2", status: { kind: "none" }, at: "2026-11-13T10:01:00.000Z" } });
  expect(line()).toBeUndefined();
});

test("the sentence counts the task indicators under it and is read once as the line appears; the indicators stay while Stopping", () => {
  draw({ tasks: [task("k1", "Explore the settings screens"), task("k2", "Run the header tests")] });
  expect(text(line())).toContain("2 background tasks are still running. Claude Code reports when they finish.");
  expect(status()).toBe("2 background tasks are still running.");
  const list = () => tree.find(element => element.type === TaskIndicators);
  expect((list()!.props.tasks as LiveTask[]).map(t => t.taskId)).toEqual(["k1", "k2"]);
  // A task ends: the count follows on screen, the screen reader hears the end rather than the line again.
  draw({ tasks: [task("k2", "Run the header tests")], items: [...ITEMS, { kind: "task", key: "Tt1:k1", seq: 9, task: { taskId: "k1", kind: "agent", description: "Explore the settings screens", status: "completed" } }] });
  expect(text(line())).toContain("1 background task is still running. Claude Code reports when it finishes.");
  expect(status()).toBe("Explore the settings screens finished.");
  draw({ backgroundStopping: true });
  expect(sentence()).toBe("1 background task is stopping. Claude Code won’t report on it.");
  expect(list()).toBeDefined();
});

test("a line with no task indicator left reads without a count", () => {
  draw({ tasks: [] });
  expect(text(line())).toContain(SENTENCE);
  expect(status()).toBe("Background work is still running.");
  expect(tree.some(element => element.type === TaskIndicators)).toBe(false);
});

test("when parallel tasks end in reverse order, focus on the first ended row's disclosure comes back to it", () => {
  const ended = (taskId: string, seq: number): ThreadItem => ({ kind: "task", key: `Tt1:${taskId}`, seq, task: { taskId, kind: "agent", description: taskId, status: "completed" } });
  const button = { focus: vi.fn() };
  select = selector => selector.includes("Tt1:kB") && selector.includes("task-head") ? button : null;
  draw({ items: [...ITEMS, ended("kB", 8)], background: null });
  // Focus on B's disclosure, inside its row's item.
  active = { item: "Tt1:kB", closest: () => ({ getAttribute: () => "Tt1:kB" }) };
  // A ends: its row joins B's stack ahead of it, and React's move takes focus to the page.
  draw({ items: [...ITEMS, ended("kA", 9), ended("kB", 8)] }, () => { active = body; });
  expect(button.focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(composer).not.toHaveBeenCalled();
});
