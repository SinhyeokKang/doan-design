import { isValidElement, type Context, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ConversationThreadProps } from "./ConversationThread";
import type { ThreadItem } from "./threadItems";

// Headless React hook + context runner so ConversationThread's copy timers, alerts, and quote callbacks can be driven directly.
const runtime = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  idCounter: 0,
  cleanups: [] as (() => void)[],
  ranEffects: new Set<number>(),
  effectCursor: 0,
  contexts: new Map<unknown, unknown[]>(),
  lastActions: null as { copy(text: string, target: string | null, kind?: "code" | "message"): void } | null,
}));

vi.mock("react", async original => {
  const actual = await original<typeof import("react")>();
  const slot = <T,>(init: () => T): number => {
    const index = runtime.cursor++;
    if (!(index in runtime.slots)) runtime.slots[index] = init();
    return index;
  };
  return {
    ...actual,
    useState: (initial: unknown) => {
      const index = slot(() => typeof initial === "function" ? (initial as () => unknown)() : initial);
      return [runtime.slots[index], (next: unknown) => { runtime.slots[index] = typeof next === "function" ? (next as (v: unknown) => unknown)(runtime.slots[index]) : next; }];
    },
    useRef: (value: unknown) => runtime.slots[slot(() => ({ current: value }))],
    useMemo: (factory: () => unknown) => factory(),
    useEffect: (effect: () => void | (() => void)) => {
      const idx = runtime.effectCursor++;
      if (!runtime.ranEffects.has(idx)) {
        runtime.ranEffects.add(idx);
        const cleanup = effect();
        if (typeof cleanup === "function") runtime.cleanups.push(cleanup);
      }
    },
    useLayoutEffect: () => {},
    useImperativeHandle: () => {},
    useId: () => `id-${++runtime.idCounter}`,
    useContext: <T,>(ctx: Context<T>): T => {
      const stack = runtime.contexts.get(ctx);
      return stack && stack.length > 0 ? stack[stack.length - 1] as T : (ctx as unknown as { _currentValue: T })._currentValue;
    },
  };
});

const { ConversationThread, ThreadEntry } = await import("./ConversationThread");

interface RenderedNode {
  type: unknown;
  props: Record<string, unknown>;
  children: RenderedNode[];
}

function expand(node: ReactNode): RenderedNode[] {
  if (node === null || node === undefined || typeof node === "boolean" || typeof node === "string" || typeof node === "number") return [];
  if (Array.isArray(node)) return node.flatMap(expand);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const type = node.type as unknown;
  if (type && typeof type === "object" && "$$typeof" in type && ("_context" in type || "Provider" in type)) {
    const ctx = (type as { _context?: unknown })._context ?? type;
    const val = node.props.value;
    if (val && typeof val === "object" && "copy" in val && "quote" in val) {
      runtime.lastActions = val as typeof runtime.lastActions;
    }
    const stack = runtime.contexts.get(ctx) ?? [];
    stack.push(val);
    runtime.contexts.set(ctx, stack);
    try {
      return expand(node.props.children as ReactNode);
    } finally {
      stack.pop();
    }
  }
  if (type === ThreadEntry) {
    const fn = (type as unknown as { type: (p: Record<string, unknown>) => ReactNode }).type;
    return expand(fn(node.props));
  }
  if (typeof type === "function") {
    const name = type.name;
    if (name === "Tooltip" || name === "TooltipTrigger" || name === "TooltipContent" || name === "MarkdownText" || name === "AlertIcon" || name === "Copy" || name === "Check" || name === "Quote") {
      return [{ type: name, props: node.props, children: expand(node.props.children as ReactNode) }];
    }
    return expand((type as (p: Record<string, unknown>) => ReactNode)(node.props));
  }
  if (type === ConversationThread) {
    const renderFn = (type as unknown as { render: (p: Record<string, unknown>, r: null) => ReactNode }).render;
    return expand(renderFn(node.props, null));
  }
  return [{ type, props: node.props, children: expand(node.props.children as ReactNode) }];
}

function walk(nodes: RenderedNode[], visit: (n: RenderedNode) => void): void {
  for (const n of nodes) { visit(n); walk(n.children, visit); }
}

function findItem(tree: RenderedNode[], key: string): RenderedNode | null {
  let found: RenderedNode | null = null;
  walk(tree, n => { if (n.props["data-item"] === key) found = n; });
  return found;
}

function findButton(root: RenderedNode | null, ariaLabel: string): RenderedNode | null {
  if (!root) return null;
  let found: RenderedNode | null = null;
  walk([root], n => { if (n.type === "button" && n.props["aria-label"] === ariaLabel) found = n; });
  return found;
}

function findBar(root: RenderedNode | null): RenderedNode | null {
  if (!root) return null;
  let found: RenderedNode | null = null;
  walk([root], n => { if (typeof n.props.className === "string" && n.props.className.split(" ").includes("msg-actions")) found = n; });
  return found;
}

function findAlertText(root: RenderedNode | null): string | null {
  if (!root) return null;
  let found: string | null = null;
  walk([root], n => {
    if (n.props.role === "alert") {
      const texts: string[] = [];
      const collect = (v: unknown): void => {
        if (typeof v === "string") texts.push(v);
        else if (Array.isArray(v)) v.forEach(collect);
        else if (isValidElement<{ children?: unknown }>(v)) collect(v.props.children);
      };
      collect(n.props.children);
      found = texts.join("");
    }
  });
  return found;
}

function renderThread(items: ThreadItem[], patch: Partial<ConversationThreadProps> = {}) {
  runtime.cursor = 0;
  runtime.effectCursor = 0;
  runtime.idCounter = 0;
  const props: ConversationThreadProps = {
    conversationId: "c1",
    items,
    provider: "claude",
    project: "acme",
    liveAfter: 0,
    canvasListed: () => true,
    visibility: { onWindowVisible: () => () => {} },
    now: Date.parse("2026-11-01T15:00:00Z"),
    onAnswer: () => {},
    onStop: () => {},
    onEditAndResend: () => {},
    onSignIn: () => {},
    onRetry: () => {},
    onOpenCanvas: () => {},
    onOpenLink: () => {},
    onCopy: async () => true,
    onQuote: () => {},
    ...patch,
  };
  return expand(<ConversationThread {...props} />);
}

beforeEach(() => {
  vi.useFakeTimers();
  runtime.slots = [];
  runtime.cursor = 0;
  runtime.effectCursor = 0;
  runtime.idCounter = 0;
  runtime.cleanups = [];
  runtime.ranEffects.clear();
  runtime.contexts.clear();
  runtime.lastActions = null;
});

afterEach(() => {
  for (const cleanup of runtime.cleanups) cleanup();
  vi.useRealTimers();
});

test("copy preserves focus on mousedown, shows data-copied for 1.5s, switches A to B, and clears on unmount", async () => {
  const onCopy = vi.fn(async () => true);
  const items: ThreadItem[] = [
    { kind: "user", key: "u1", seq: 1, parts: [{ text: "User text" }], anchors: [], preset: null, attachments: [] },
    { kind: "agent", key: "a1", messageId: "m1", text: "Agent reply", streaming: false },
  ];
  let tree = renderThread(items, { onCopy });
  const userCopy = findButton(findItem(tree, "u1"), "Copy message")!;
  const down = { preventDefault: vi.fn() };
  (userCopy.props.onMouseDown as (e: typeof down) => void)(down);
  expect(down.preventDefault).toHaveBeenCalledOnce();

  (userCopy.props.onClick as () => void)();
  await Promise.resolve();
  await Promise.resolve();
  expect(onCopy).toHaveBeenLastCalledWith("User text", "message");

  tree = renderThread(items, { onCopy });
  expect(findBar(findItem(tree, "u1"))?.props["data-copied"]).toBe("true");
  expect(findBar(findItem(tree, "a1"))?.props["data-copied"]).toBeUndefined();

  // Sequential copy A -> B transfers data-copied immediately.
  const agentCopy = findButton(findItem(tree, "a1"), "Copy message")!;
  (agentCopy.props.onClick as () => void)();
  await Promise.resolve();
  await Promise.resolve();
  expect(onCopy).toHaveBeenLastCalledWith("Agent reply", "message");

  tree = renderThread(items, { onCopy });
  expect(findBar(findItem(tree, "u1"))?.props["data-copied"]).toBeUndefined();
  expect(findBar(findItem(tree, "a1"))?.props["data-copied"]).toBe("true");

  vi.advanceTimersByTime(1500);
  tree = renderThread(items, { onCopy });
  expect(findBar(findItem(tree, "a1"))?.props["data-copied"]).toBeUndefined();
});

test("code block copy clears active message Check feedback and unmount cancels pending copy timer and late resolution", async () => {
  let resolveLate!: (ok: boolean) => void;
  const onCopy = vi.fn(async () => true);
  const items: ThreadItem[] = [
    { kind: "user", key: "u1", seq: 1, parts: [{ text: "User text" }], anchors: [], preset: null, attachments: [] },
    { kind: "agent", key: "a1", messageId: "m1", text: "```ts\nconst x = 1;\n```", streaming: false },
  ];
  let tree = renderThread(items, { onCopy });
  (findButton(findItem(tree, "u1"), "Copy message")!.props.onClick as () => void)();
  await Promise.resolve();
  await Promise.resolve();
  tree = renderThread(items, { onCopy });
  expect(findBar(findItem(tree, "u1"))?.props["data-copied"]).toBe("true");

  runtime.lastActions!.copy("const x = 1;", "m1", "code");
  await Promise.resolve();
  await Promise.resolve();
  tree = renderThread(items, { onCopy });
  expect(findBar(findItem(tree, "u1"))?.props["data-copied"]).toBeUndefined();

  // Late resolution after unmount must not set copied state or leave timers running.
  const slowCopy = vi.fn(() => new Promise<boolean>(r => { resolveLate = r; }));
  tree = renderThread(items, { onCopy: slowCopy });
  (findButton(findItem(tree, "u1"), "Copy message")!.props.onClick as () => void)();
  for (const cleanup of runtime.cleanups.splice(0)) cleanup();
  resolveLate(true);
  await Promise.resolve();
  await Promise.resolve();
  expect(vi.getTimerCount()).toBe(0);
});

test("copy failure shows inline alert with re-announcement on repeat and clears on another message copy", async () => {
  let ok = false;
  const onCopy = vi.fn(async () => ok);
  const items: ThreadItem[] = [
    { kind: "user", key: "u1", seq: 1, parts: [{ text: "User text" }], anchors: [], preset: null, attachments: [] },
    { kind: "agent", key: "a1", messageId: "m1", text: "Agent reply", streaming: false },
  ];
  let tree = renderThread(items, { onCopy });
  (findButton(findItem(tree, "a1"), "Copy message")!.props.onClick as () => void)();
  await Promise.resolve();
  await Promise.resolve();
  tree = renderThread(items, { onCopy });
  const firstAlert = findAlertText(findItem(tree, "a1"));
  expect(firstAlert).toBe("Couldn’t copy the message. Select it and copy it yourself.");
  expect(findBar(findItem(tree, "a1"))?.props.className).toContain("in-flow");

  // Second consecutive failure changes text via announcedAgain (\u00a0) for screen readers.
  (findButton(findItem(tree, "a1"), "Copy message")!.props.onClick as () => void)();
  await Promise.resolve();
  await Promise.resolve();
  tree = renderThread(items, { onCopy });
  const secondAlert = findAlertText(findItem(tree, "a1"));
  expect(secondAlert).toBe("Couldn’t copy the message. Select it and copy it yourself.\u00a0");

  // Subsequent successful copy on another message clears the failure alert.
  ok = true;
  (findButton(findItem(tree, "u1"), "Copy message")!.props.onClick as () => void)();
  await Promise.resolve();
  await Promise.resolve();
  tree = renderThread(items, { onCopy });
  expect(findAlertText(findItem(tree, "a1"))).toBeNull();
});

test("Quote formats reply text and respects quoteDisabled", () => {
  const onQuote = vi.fn();
  const items: ThreadItem[] = [{ kind: "agent", key: "a1", messageId: "m1", text: "Line 1\n\nLine 2", streaming: false }];
  let tree = renderThread(items, { onQuote, quoteDisabled: false });
  (findButton(findItem(tree, "a1"), "Quote in message")!.props.onClick as () => void)();
  expect(onQuote).toHaveBeenCalledWith("> Line 1\n>\n> Line 2\n\n");

  onQuote.mockClear();
  tree = renderThread(items, { onQuote, quoteDisabled: true, quoteDisabledReason: "Locked" });
  (findButton(findItem(tree, "a1"), "Quote in message")!.props.onClick as () => void)();
  expect(onQuote).not.toHaveBeenCalled();
});

test("user bubble gains action bar when transitioning from sending to history", () => {
  const sending: ThreadItem[] = [{ kind: "user", key: "u1", seq: 1, parts: [{ text: "Hi" }], anchors: [], preset: null, attachments: [], sending: true }];
  let tree = renderThread(sending);
  expect(findBar(findItem(tree, "u1"))).toBeNull();

  const sent: ThreadItem[] = [{ kind: "user", key: "u1", seq: 1, parts: [{ text: "Hi" }], anchors: [], preset: null, attachments: [] }];
  tree = renderThread(sent);
  expect(findBar(findItem(tree, "u1"))).not.toBeNull();
});
