import { readFileSync } from "node:fs";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { ConversationEvent, LiveTask } from "../main/conversation/types";
import type { ConversationThreadProps } from "./ConversationThread";
import type { EndedTask, ThreadItem } from "./threadItems";
import type { ThreadTurn, TurnStatus } from "./turnStatus";

// Task indicators (running subagents and background commands) under the turn indicator or the background line, ended
// task rows, and report markers. No DOM here: hooks run as plain state with their effects, so the indicators' own clock
// runs on fake timers; static markup checks what is drawn.
const hooks = vi.hoisted(() => ({
  states: [] as unknown[], refs: [] as { current: unknown }[], memos: [] as { value: unknown; deps: unknown[] }[],
  effects: [] as ({ deps: unknown[] | undefined; cleanup?: () => void } | undefined)[],
  pending: [] as (() => void)[], cursor: 0, refCursor: 0, memoCursor: 0, effectCursor: 0, dirty: false, mocked: false,
}));
vi.mock("react", async original => {
  const actual = await original<typeof import("react")>();
  const effect = (run: () => unknown, deps?: unknown[]) => {
    const index = hooks.effectCursor++, previous = hooks.effects[index];
    if (previous && deps && previous.deps && deps.length === previous.deps.length && deps.every((dep, i) => Object.is(dep, previous.deps![i]))) return;
    hooks.pending.push(() => {
      const slot: { deps: unknown[] | undefined; cleanup?: () => void } = { deps };
      previous?.cleanup?.();
      hooks.effects[index] = slot;
      const cleanup = run();
      if (typeof cleanup === "function") slot.cleanup = cleanup as () => void;
    });
  };
  const pick = <T,>(mine: T, theirs: T): T => hooks.mocked ? mine : theirs;
  return {
    ...actual,
    useState: (initial: unknown) => pick(() => {
      const index = hooks.cursor++;
      if (!(index in hooks.states)) hooks.states[index] = typeof initial === "function" ? (initial as () => unknown)() : initial;
      return [hooks.states[index], (next: unknown) => {
        const value = typeof next === "function" ? (next as (value: unknown) => unknown)(hooks.states[index]) : next;
        if (!Object.is(value, hooks.states[index])) { hooks.states[index] = value; hooks.dirty = true; }
      }];
    }, () => actual.useState(initial))(),
    useRef: (value: unknown) => pick(() => { const index = hooks.refCursor++; if (!(index in hooks.refs)) hooks.refs[index] = { current: value }; return hooks.refs[index]; }, () => actual.useRef(value))(),
    useMemo: (factory: () => unknown, deps: unknown[]) => pick(() => {
      const index = hooks.memoCursor++, kept = hooks.memos[index];
      if (!kept || kept.deps.length !== deps.length || kept.deps.some((dep, i) => !Object.is(dep, deps[i]))) hooks.memos[index] = { value: factory(), deps };
      return hooks.memos[index]!.value;
    }, () => actual.useMemo(factory, deps))(),
    useEffect: (run: () => unknown, deps?: unknown[]) => hooks.mocked ? effect(run, deps) : actual.useEffect(run as () => void, deps),
    useLayoutEffect: (run: () => unknown, deps?: unknown[]) => hooks.mocked ? effect(run, deps) : actual.useLayoutEffect(run as () => void, deps),
    useImperativeHandle: (...args: Parameters<typeof actual.useImperativeHandle>) => hooks.mocked ? undefined : actual.useImperativeHandle(...args),
    useId: () => hooks.mocked ? "k" : actual.useId(),
  };
});
const { ConversationThread, ThreadEntry, TaskIndicators } = await import("./ConversationThread");
const { TooltipProvider } = await import("./components/ui/tooltip");
const { threadItems } = await import("./threadItems");

function reset() { hooks.states = []; hooks.refs = []; hooks.memos = []; hooks.effects = []; hooks.pending = []; }
function render(component: () => ReactNode): ReactNode {
  hooks.mocked = true;
  try {
    for (let round = 0; round < 20; round++) {
      hooks.cursor = 0; hooks.refCursor = 0; hooks.memoCursor = 0; hooks.effectCursor = 0; hooks.pending = []; hooks.dirty = false;
      const tree = component();
      if (hooks.dirty) continue;
      for (const run of hooks.pending) run();
      if (!hooks.dirty) return tree;
    }
  } finally { hooks.mocked = false; }
  throw new Error("did not settle");
}
function unmount() { for (const slot of hooks.effects) slot?.cleanup?.(); hooks.effects = []; }
function all(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const drawn = node.type === ThreadEntry ? [(node.props.draw as (entry: unknown) => ReactNode)(node.props.entry)] : [];
  return [node, ...[...Object.values(node.props), ...drawn].flatMap(value => Array.isArray(value) || isValidElement(value) ? all(value as ReactNode) : [])];
}
const textOf = (node: ReactNode): string => Array.isArray(node) ? node.map(textOf).join("") : typeof node === "string" || typeof node === "number" ? String(node)
  : isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : "";

const noop = () => {};
const AT = "2026-11-06T10:00:00.000Z", START = Date.parse(AT);
const visibility = { onWindowVisible: () => () => {} };
const user: ThreadItem = { kind: "user", key: "u1", seq: 1, parts: [{ text: "Fix the header" }], anchors: [], preset: null, attachments: [] };
const steps: ThreadItem = { kind: "activity", key: "a3", running: false, head: "3 steps", steps: [] };
const reply: ThreadItem = { kind: "agent", key: "m1", messageId: "m1", text: "Two agents are on it.", streaming: false };
// An undefined in a patch drops that field.
const defined = <T,>(value: Record<string, unknown>): T => Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T;
const live = (patch: { [K in keyof LiveTask]?: LiveTask[K] | undefined } = {}): LiveTask => defined({ taskId: "k1", toolUseId: "tool-1", description: "Explore the settings screens", kind: "agent", subagentType: "Explore",
  toolUses: 3, tool: "Read", startedAt: START - 24_000, backgrounded: false, turnId: "t1", ...patch });
const ended = (patch: { [K in keyof EndedTask]?: EndedTask[K] | undefined } = {}): EndedTask => defined({ taskId: "k1", kind: "agent", description: "Explore the settings screens", subagentType: "Explore", status: "completed", toolUses: 14, durationMs: 201_000, ...patch });
const row = (task: EndedTask, seq = 5): ThreadItem => ({ kind: "task", key: `Tt1:${task.taskId}`, seq, task });
const props = (items: readonly ThreadItem[], turn: ThreadTurn | null, patch: Partial<ConversationThreadProps> = {}): ConversationThreadProps => ({
  items, conversationId: "c1", provider: "claude", project: "acme", liveAfter: 0, canvasListed: () => true, turn, visibility, now: 0,
  onAnswer: noop, onStop: noop, onEditAndResend: noop, onSignIn: noop, onRetry: noop, onOpenCanvas: noop, onOpenLink: noop, onCopy: async () => true, ...patch,
});
const at = (status: TurnStatus, turnId = "t1"): ThreadTurn => ({ turnId, status, at: AT });
const done = at({ kind: "none" });
const html = (items: readonly ThreadItem[], turn: ThreadTurn | null, patch: Partial<ConversationThreadProps> = {}) => renderToStaticMarkup(<TooltipProvider><ConversationThread {...props(items, turn, patch)} /></TooltipProvider>);
function body(p: ConversationThreadProps): () => ReactNode {
  return () => {
    const outer = (ConversationThread as unknown as { render(props: ConversationThreadProps, ref: null): ReactElement<ConversationThreadProps> }).render(p, null);
    return (outer.type as (props: ConversationThreadProps) => ReactNode)(outer.props);
  };
}
const status = (tree: ReactNode) => textOf(all(tree).find(element => element.props.role === "status")?.props.children as ReactNode);
const meta = (out: string, item: string) => new RegExp(`<span class="t-item t-${item}( t-failed)?"><span class="t-sep" aria-hidden="true">·</span>([^<]*)</span>`).exec(out)?.[2] ?? null;

beforeEach(() => {
  reset();
  vi.useFakeTimers({ now: START });
  vi.stubGlobal("document", { hidden: false, activeElement: null, addEventListener: vi.fn(), removeEventListener: vi.fn() });
});
afterEach(() => { unmount(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("task indicators", () => {
  test("sit under the turn indicator, one line each in start order: kind icon, description, then type, tool uses, time and current tool", () => {
    const out = html([user, steps], at({ kind: "subagents", count: 2 }), { tasks: [live(), live({ taskId: "k2", toolUseId: "tool-2", description: "Run the header tests", subagentType: "general-purpose", toolUses: 1, tool: "Bash", startedAt: START - 12_000 })] });
    expect(out).toContain('<div class="thread-item"><div class="ti-area"><div class="ti ti-reply">');
    expect(out).toContain('<span class="ti-text ti-shimmer">Claude Code is waiting on 2 subagents</span>');
    expect(out).toContain('<div class="tk-list" role="list" aria-label="Running tasks"><div role="listitem"><div class="tk">');
    expect(out.indexOf("Explore the settings screens")).toBeLessThan(out.indexOf("Run the header tests"));
    expect(out).toMatch(/<div class="tk"><svg[^>]*class="lucide lucide-bot tk-icon"[^>]*>.*?<\/svg><span class="tk-desc ti-shimmer">Explore the settings screens<\/span><span class="tk-meta">/);
    expect(meta(out, "type")).toBe("Explore");
    expect(meta(out, "count")).toBe("3 tool uses");
    expect(meta(out, "time")).toBe("24s");
    expect(meta(out, "tool")).toBe("Read");
    // Only the turn indicator carries the provider's logo.
    expect(out.match(/class="logo"/g)).toHaveLength(1);
    // No live region, no focus stop, no disclosure.
    const list = out.slice(out.indexOf('<div class="tk-list"'));
    expect(list).not.toMatch(/aria-live|tabindex|<button|aria-expanded/);
  });

  test("a command is a Terminal icon and Background command; Codex shows its name and time; unknown facts and their separators are absent", () => {
    const out = html([user], at({ kind: "general" }), { tasks: [live({ taskId: "b1", toolUseId: undefined, kind: "command", description: "", subagentType: undefined, toolUses: undefined, tool: undefined, startedAt: START - 65_000 })] });
    expect(out).toMatch(/<svg[^>]*class="lucide lucide-terminal tk-icon"[^>]*>.*?<\/svg><span class="tk-desc ti-shimmer">Background command<\/span><span class="tk-meta"><span class="t-item t-time"><span class="t-sep" aria-hidden="true">·<\/span>1m 5s<\/span><\/span>/);
    const codex = html([user], at({ kind: "subagents", count: 1 }), { provider: "codex", tasks: [live({ taskId: "th", toolUseId: undefined, description: "colors", subagentType: undefined, toolUses: undefined, tool: undefined, startedAt: START - 22_000 })] });
    expect(codex).toContain('<span class="ti-text ti-shimmer">Codex is waiting on 1 subagent</span>');
    expect(codex).toMatch(/<span class="tk-desc ti-shimmer">colors<\/span><span class="tk-meta"><span class="t-item t-time"><span class="t-sep" aria-hidden="true">·<\/span>22s<\/span><\/span>/);
  });

  test("move under the background line once the turn ended, between its sentence and Stop, with the count in the sentence", () => {
    const out = html([user, reply], done, { background: { turnId: "t1" }, tasks: [live({ backgrounded: true }), live({ taskId: "k2", toolUseId: "tool-2", description: "Run the header tests", backgrounded: true })] });
    expect(out).not.toContain("ti-reply");
    expect(out).toContain('<div class="thread-item" data-item="background"><div class="bg-line has-tasks"><span class="bg-lead">');
    expect(out).toContain('<span class="bg-text">2 background tasks are still running. Claude Code reports when they finish.</span><div class="tk-list" role="list" aria-label="Running tasks">');
    expect(out.indexOf('class="tk-list"')).toBeLessThan(out.indexOf("bg-stop"));
    const one = html([user, reply], done, { background: { turnId: "t1" }, tasks: [live({ backgrounded: true })] });
    expect(one).toContain("1 background task is still running. Claude Code reports when it finishes.");
    // Only work inside a subagent is left: the line stays without a count or a list.
    const none = html([user, reply], done, { background: { turnId: "t1" }, tasks: [] });
    expect(none).toContain('<div class="bg-line"><span class="bg-lead">');
    expect(none).toContain("Background work is still running. Claude Code reports when it finishes.");
    expect(none).not.toContain("tk-list");
  });

  test("a report turn's indicator comes back above the tasks still running", () => {
    const report: ThreadItem = { kind: "report", key: "rr1:k2", task: { kind: "agent", description: "Explore the settings screens", status: "completed" } };
    const out = html([user, reply, report], at({ kind: "general" }, "r1"), { background: { turnId: "t1" }, tasks: [live({ taskId: "k3", description: "Run the header tests", backgrounded: true })] });
    expect(out).not.toContain("bg-line");
    expect(out).toMatch(/<div class="report-mark"><svg[^>]*lucide-corner-down-right[^>]*>.*?<\/svg><span>Explore the settings screens finished<\/span><\/div>/);
    expect(out.indexOf("report-mark")).toBeLessThan(out.indexOf("ti-reply"));
    expect(out.indexOf("ti-reply")).toBeLessThan(out.indexOf("Run the header tests"));
  });

  test("count their time each second on their own clock, so the thread's items are not drawn again", () => {
    const time = (tree: ReactNode) => all(tree).filter(element => String(element.props.className).includes("t-time")).map(element => textOf(element.props.children as ReactNode).replace("·", ""));
    const tasks = [live({ startedAt: START - 24_000 }), live({ taskId: "k2", startedAt: START - 500 })];
    const run = () => render(() => TaskIndicators({ tasks, visibility }));
    expect(time(run())).toEqual(["24s", "0s"]);
    vi.advanceTimersByTime(500);
    expect(time(run())).toEqual(["24s", "1s"]);
    vi.advanceTimersByTime(500);
    expect(time(run())).toEqual(["25s", "1s"]);
    // The thread hands the indicators the tasks alone: no clock value of its own changes its props.
    reset();
    const p = props([user], at({ kind: "general" }), { tasks });
    const first = all(render(body(p))).find(element => element.type === TaskIndicators)!;
    vi.advanceTimersByTime(3000);
    const second = all(render(body(p))).find(element => element.type === TaskIndicators)!;
    expect(Object.keys(first.props).sort()).toEqual(["tasks", "visibility"]);
    expect(second.props.tasks).toBe(first.props.tasks);
  });

  test("the clock stops while the window is hidden", () => {
    const listeners = new Set<(visible: boolean) => void>();
    const hidden = { onWindowVisible: (listener: (visible: boolean) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
    render(() => TaskIndicators({ tasks: [live()], visibility: hidden }));
    expect(vi.getTimerCount()).toBe(1);
    for (const listener of listeners) listener(false);
    expect(vi.getTimerCount()).toBe(0);
    unmount();
    expect(listeners.size).toBe(0);
  });
});

describe("ended task rows", () => {
  test("one line in the launching turn: Done is a check with Done for screen readers, then type, tool uses and time, no tool", () => {
    const out = html([user, row(ended())], null);
    expect(out).toContain('<div class="thread-item"><div class="task-stack"><div class="thread-item" data-item="Tt1:k1"><div class="activity task" data-kind="agent"><button type="button" class="activity-head task-head" aria-expanded="false">');
    expect(out).toMatch(/<svg[^>]*class="lucide lucide-check t-lead"[^>]*>.*?<\/svg><span class="t-desc">Explore the settings screens<\/span><span class="sr-only">Done<\/span><span class="t-meta">/);
    expect(meta(out, "type")).toBe("Explore");
    expect(meta(out, "count")).toBe("14 tool uses");
    expect(meta(out, "time")).toBe("3m 21s");
    expect(meta(out, "tool")).toBeNull();
  });

  test("Failed and Stopped keep their word; rows next to each other stack together; a command and a Codex row", () => {
    const out = html([user, row(ended({ status: "failed", description: "Run the header tests", subagentType: "general-purpose", toolUses: 5, durationMs: 64_000 })), row(ended({ taskId: "k2", status: "stopped" }))], null);
    expect(out.match(/class="task-stack"/g)).toHaveLength(1);
    expect(out).toMatch(/lucide-circle-alert[^"]* t-lead t-failed"/);
    expect(out).toContain('<span class="t-item t-state t-failed"><span class="t-sep" aria-hidden="true">·</span>Failed</span>');
    expect(out).toMatch(/lucide-circle-stop[^"]* t-lead"/);
    expect(out).toContain('<span class="t-item t-state"><span class="t-sep" aria-hidden="true">·</span>Stopped</span>');
    expect(out).not.toContain(">Done<");
    const command = html([user, row(ended({ taskId: "b1", kind: "command", description: "", subagentType: undefined, toolUses: undefined, durationMs: 120_000 }))], null);
    expect(command).toContain('data-kind="command"');
    expect(command).toMatch(/<span class="t-desc">Background command<\/span><span class="sr-only">Done<\/span><span class="t-meta"><span class="t-item t-time"><span class="t-sep" aria-hidden="true">·<\/span>2m 0s<\/span><\/span>/);
    const codex = html([user, row(ended({ taskId: "th", description: "colors", subagentType: undefined, toolUses: undefined, durationMs: undefined }))], null, { provider: "codex" });
    expect(codex).toContain('data-kind="codex"');
    expect(codex).toMatch(/<span class="t-desc">colors<\/span><span class="sr-only">Done<\/span><span class="t-meta"><\/span>/);
  });

  test("expands like an activity row: a native button that Tab reaches and Space or Return toggle, with every known fact", () => {
    const items = [user, row(ended({ description: "Explore the settings screens and list every place the header wraps below 320 px" }))];
    const p = props(items, null);
    const head = (tree: ReactNode) => all(tree).find(element => element.type === "button" && String(element.props.className).includes("task-head"))!;
    let tree = render(body(p));
    expect(head(tree).props["aria-expanded"]).toBe(false);
    expect(head(tree).props.tabIndex).toBeUndefined();
    expect(head(tree).props["aria-controls"]).toBeUndefined();
    // Space and Return press a native button, which fires its click.
    (head(tree).props.onClick as () => void)();
    tree = render(body(p));
    expect(head(tree).props["aria-expanded"]).toBe(true);
    const facts = all(tree).find(element => element.type === "dl")!;
    expect(head(tree).props["aria-controls"]).toBe(facts.props.id);
    expect(String(facts.props.className)).toContain("task-facts");
    expect(all(facts).filter(element => element.type === "dt" || element.type === "dd").map(element => textOf(element.props.children as ReactNode))).toEqual([
      "Task", "Explore the settings screens and list every place the header wraps below 320 px", "Type", "Explore subagent", "Tool uses", "14", "Time", "3m 21s", "Result", "Done"]);
    (head(tree).props.onClick as () => void)();
    tree = render(body(p));
    expect(head(tree).props["aria-expanded"]).toBe(false);
  });

  test("a description cut by the column is whole in the row's text, so screen readers read all of it", () => {
    const long = "Explore the settings screens and list every place the header wraps below 320 px in each locale";
    const out = html([user, row(ended({ description: long }))], null);
    expect(out).toContain(`<span class="t-desc">${long}</span>`);
  });

  test("a task end that arrives while the thread is open is read once; the history's rows are not", () => {
    const working = at({ kind: "subagents", count: 1 });
    let p = props([user, steps], working, { liveAfter: 4, tasks: [live()] });
    expect(status(render(body(p)))).toBe("Claude Code is waiting on subagents");
    p = props([user, steps, row(ended({ taskId: "k0", description: "Old task" }), 3)], working, { liveAfter: 4, tasks: [live()] });
    expect(status(render(body(p)))).toBe("Claude Code is waiting on subagents");
    p = props([user, steps, row(ended({ taskId: "k0", description: "Old task" }), 3), row(ended({ status: "failed" }), 6)], working, { liveAfter: 4, tasks: [] });
    expect(status(render(body(p)))).toBe("Explore the settings screens failed.");
    // Drawn afresh (the conversation shown again), ends that came earlier are not read again.
    reset();
    expect(status(render(body(p)))).toBe("Claude Code is waiting on subagents");
  });
});

describe("screen reader on task ends", () => {
  const command = (taskId: string, seq: number) => row(ended({ taskId, kind: "command", description: "", subagentType: undefined, toolUses: undefined }), seq);
  const region = (tree: ReactNode) => all(tree).find(element => element.props.role === "status")!;

  test("a stage change in the same render as a task end wins, even when React renders again before the commit", () => {
    let p = props([user, steps], at({ kind: "general" }), { liveAfter: 4 });
    expect(status(render(body(p)))).toBe("Claude Code is working");
    // A reply shows at once (no settle wait), so the stage changes in this very render.
    p = props([user, steps, command("b1", 6)], at({ kind: "reply" }), { liveAfter: 4 });
    expect(status(render(body(p)))).toBe("Claude Code is replying");
  });

  test("the background line appearing in the same render as a task end wins", () => {
    let p = props([user, reply], at({ kind: "general" }), { liveAfter: 4, background: { turnId: "t1" } });
    expect(status(render(body(p)))).toBe("Claude Code is working");
    p = props([user, reply, command("b1", 6)], done, { liveAfter: 4, background: { turnId: "t1" }, tasks: [] });
    expect(status(render(body(p)))).toBe("Background work is still running.");
  });

  test("the line going with the last end, with nothing in its place, still reads that end", () => {
    let p = props([user, reply], done, { liveAfter: 4, background: { turnId: "t1" }, tasks: [live({ taskId: "b1", kind: "command", description: "", backgrounded: true })] });
    expect(status(render(body(p)))).toBe("1 background task is still running.");
    p = props([user, reply, row(ended({ taskId: "b1", kind: "command", description: "", subagentType: undefined, toolUses: undefined, status: "stopped" }), 6)], done, { liveAfter: 4, background: null, tasks: [] });
    expect(status(render(body(p)))).toBe("Background command stopped.");
  });

  test("two ends in separate renders with the same sentence are each read: the region's content is a new node each time", () => {
    let p = props([user, reply], done, { liveAfter: 4 });
    render(body(p));
    p = props([user, reply, command("b1", 6)], done, { liveAfter: 4 });
    const first = region(render(body(p)));
    expect(textOf(first.props.children as ReactNode)).toBe("Background command finished.");
    p = props([user, reply, command("b1", 6), command("b2", 7)], done, { liveAfter: 4 });
    const second = region(render(body(p)));
    expect(textOf(second.props.children as ReactNode)).toBe("Background command finished.");
    const key = (element: ReactElement<Record<string, unknown>>) => (element.props.children as ReactElement).key;
    expect(key(second)).not.toBe(key(first));
    // Nothing new keeps the same node.
    expect(key(region(render(body(p))))).toBe(key(second));
  });
});

describe("report turns", () => {
  test("a report turn's failed end offers no Edit and resend, with or without its marker, even after a Send now message in it", () => {
    let seq = 0;
    const ev = (turnId: string, payload: Record<string, unknown>) => ({ v: 1, conversationId: "c1", seq: ++seq, turnId, at: AT, ...payload }) as ConversationEvent;
    const person = [ev("t1", { type: "user.message", text: "Fix the header", anchors: [] }), ev("t1", { type: "turn.started" }), ev("t1", { type: "turn.done" })];
    const failed = ev("r1", { type: "turn.failed", code: "unknown" });
    const items = (events: ConversationEvent[]) => threadItems(events, "/r", true);
    // A hidden task opened it: no record, so no marker.
    expect(html(items([...person, ev("r1", { type: "turn.started", report: { taskIds: ["hidden"] } }), failed]), null)).not.toContain("Edit and resend");
    seq = 0;
    expect(html(items([...person, ev("t1", { type: "task.done", taskId: "k1", kind: "agent", description: "Explore", status: "completed" }),
      ev("r1", { type: "turn.started", report: { taskIds: ["k1"] } }), ev("r1", { type: "user.message", text: "And the footer", anchors: [] }), failed]), null)).not.toContain("Edit and resend");
    seq = 0;
    expect(html(items([ev("t1", { type: "user.message", text: "Fix the header", anchors: [] }), ev("t1", { type: "turn.started" }), ev("t1", { type: "turn.failed", code: "unknown" })]), null)).toContain("Edit and resend");
  });
});

describe("styles", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  test("facts drop by the thread column's width: the current tool at 420 px and below, then the type at 330 px and below", () => {
    expect(css).toMatch(/\.conversation-thread \.thread \{ container: doan-thread \/ inline-size; \}/);
    expect(css).toMatch(/@container doan-thread \(max-width: 420px\) \{ \.conversation-thread \.t-item\.t-tool \{ display: none; \} \}/);
    expect(css).toMatch(/@container doan-thread \(max-width: 330px\) \{ \.conversation-thread \.t-item\.t-type \{ display: none; \} \}/);
  });

  test("Overview ended rows take the label type as the Overview's other bottom lines do; the panel's keep body-sm", () => {
    expect(css).toMatch(/\.ov-main \.conversation-thread \.task-head \{ font-size: var\(--type-label-size\); line-height: var\(--type-label-line-height\); letter-spacing: var\(--type-label-letter-spacing\); \}/);
  });

  test("one fixed line: the indicator and the row never wrap, and numbers keep their width", () => {
    expect(css).toMatch(/\.conversation-thread \.tk \{[^}]*white-space: nowrap;/);
    expect(css).toMatch(/\.conversation-thread :is\(\.task-head span\.t-meta, \.tk \.tk-meta\) \{[^}]*font-variant-numeric: tabular-nums;/);
  });
});
