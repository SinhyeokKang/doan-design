import { readFileSync } from "node:fs";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { ConversationEvent } from "../main/conversation/types";
import type { ConversationThreadProps } from "./ConversationThread";
import type { ThreadItem } from "./threadItems";

// The turn-end card: where threadItems puts it and how the thread draws it. No DOM here: hooks run as plain state with
// their effects, so a press re-renders through the mocked state; static markup checks what is drawn.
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
const { ConversationThread, ThreadEntry } = await import("./ConversationThread");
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

const ROOT = "/Users/ada/code/shop";
let seq = 0;
const ev = (turnId: string, payload: Record<string, unknown>): ConversationEvent => ({ v: 1, conversationId: "c1", seq: ++seq, turnId, at: "2026-12-01T00:00:00Z", ...payload } as ConversationEvent);
const start = (turnId: string, text = "Fix it") => [ev(turnId, { type: "user.message", text, anchors: [] }), ev(turnId, { type: "turn.started" })];
const edit = (turnId: string, path: string, callId: string, lines?: [number, number]) => [
  ev(turnId, { type: "activity", kind: "edit", path, summary: path, callId }),
  ...lines ? [ev(turnId, { type: "activity.result", callId, path, lines: { added: lines[0], removed: lines[1] } })] : []];
const reply = (turnId: string, text = "Done.") => ev(turnId, { type: "message.done", messageId: "m1", text });
const done = (turnId: string) => ev(turnId, { type: "turn.done" });
const three = (turnId: string) => [
  ...edit(turnId, ".doan/canvases/checkout-flow.html", `${turnId}e1`, [30, 8]),
  ...edit(turnId, "src/styles/checkout.css", `${turnId}e2`, [10, 2]),
  ...edit(turnId, "src/components/CheckoutButton.tsx", `${turnId}e3`, [2, 0])];
const kinds = (items: readonly ThreadItem[]) => items.map(item => item.kind);

const noop = () => {};
const visibility = { onWindowVisible: () => () => {} };
const props = (items: readonly ThreadItem[], patch: Partial<ConversationThreadProps> = {}): ConversationThreadProps => ({
  items, conversationId: "c1", provider: "claude", project: "acme", liveAfter: 0, canvasListed: () => true, turn: null, visibility, now: 0,
  onAnswer: noop, onStop: noop, onEditAndResend: noop, onSignIn: noop, onRetry: noop, onOpenCanvas: noop, onOpenLink: noop, onCopy: async () => true, ...patch,
});
const html = (items: readonly ThreadItem[], patch: Partial<ConversationThreadProps> = {}) => renderToStaticMarkup(<TooltipProvider><ConversationThread {...props(items, patch)} /></TooltipProvider>);
function body(p: ConversationThreadProps): () => ReactNode {
  return () => {
    const outer = (ConversationThread as unknown as { render(props: ConversationThreadProps, ref: null): ReactElement<ConversationThreadProps> }).render(p, null);
    return (outer.type as (props: ConversationThreadProps) => ReactNode)(outer.props);
  };
}
const cardHtml = (out: string) => /<div class="tec"[\s\S]*?<\/div><\/div>(?=<\/div>|$)/.exec(out)?.[0] ?? "";

beforeEach(() => {
  reset();
  seq = 0;
  vi.stubGlobal("document", { hidden: false, activeElement: null, addEventListener: vi.fn(), removeEventListener: vi.fn() });
});
afterEach(() => { unmount(); vi.unstubAllGlobals(); });

describe("where the card goes", () => {
  test("a turn with no edit has no card, and a running turn has none until it ends", () => {
    expect(kinds(threadItems([...start("t1"), reply("t1"), done("t1")], ROOT, false))).not.toContain("turnChanges");
    const running = [...start("t1"), ...three("t1")];
    expect(kinds(threadItems(running, ROOT, true))).not.toContain("turnChanges");
    expect(kinds(threadItems([...running, reply("t1"), done("t1")], ROOT, true))).toContain("turnChanges");
  });

  test("it comes after the turn's reply and end notice and before the turn's canvas cards", () => {
    const events = [...start("t1"), ...three("t1"), reply("t1"),
      ev("t1", { type: "canvas.drawn", canvas: { path: ".doan/canvases/checkout-flow.html" } }), ev("t1", { type: "turn.failed", code: "process_exited" })];
    expect(kinds(threadItems(events, ROOT, false))).toEqual(["user", "activity", "agent", "end", "turnChanges", "canvasCard"]);
  });

  test("a stopped, failed and crash-folded turn each keep their card, since applied edits stay in the files", () => {
    const stopped = threadItems([...start("t1"), ...three("t1"), ev("t1", { type: "interrupted", reason: "user" })], ROOT, false);
    expect(kinds(stopped).slice(-2)).toEqual(["end", "turnChanges"]);
    const crashed = threadItems([...start("t1"), ...three("t1")], ROOT, false);
    expect(kinds(crashed).slice(-2)).toEqual(["end", "turnChanges"]);
  });

  test("two turns that edit the same file each get their own card with their own counts", () => {
    const items = threadItems([...start("t1"), ...edit("t1", "src/a.ts", "a", [1, 0]), reply("t1"), done("t1"),
      ...start("t2"), ...edit("t2", "src/a.ts", "b", [5, 5]), reply("t2"), done("t2")], ROOT, false);
    const cards = items.filter(item => item.kind === "turnChanges");
    expect(cards.map(item => item.key)).toEqual(["tt1", "tt2"]);
    expect(cards.map(item => item.kind === "turnChanges" && item.edits)).toEqual([[{ path: "src/a.ts", lines: { added: 1, removed: 0 } }], [{ path: "src/a.ts", lines: { added: 5, removed: 5 } }]]);
  });

  test("the previous turn's card stays, the same item, while the next turn runs", () => {
    const first = [...start("t1"), ...three("t1"), reply("t1"), done("t1")];
    const before = threadItems(first, ROOT, true).find(item => item.kind === "turnChanges");
    const after = threadItems([...first, ...start("t2"), ...edit("t2", "src/x.ts", "x")], ROOT, true).find(item => item.kind === "turnChanges");
    expect(before).toBeDefined();
    expect(after).toEqual(before);
  });
});

describe("how the thread draws it", () => {
  const items = () => threadItems([...start("t1"), ...three("t1"), reply("t1"), done("t1")], ROOT, false);

  test("every card starts folded: a group holding only the head button with the file count, the total and a chevron", () => {
    const out = html(items());
    expect(out).toContain('<div class="tec" role="group" aria-label="Files changed this turn">');
    expect(out).toMatch(/<button type="button" class="tec-chead" aria-expanded="false" aria-label="3 files changed, 42 lines added, 10 removed">/);
    expect(out).toContain('<span class="tec-count">3 files changed</span><span class="head-sep" aria-hidden="true">·</span><span class="lines" role="img" aria-label="42 lines added, 10 removed"><span class="add">+42</span> <span class="del">−10</span></span>');
    expect(out).toMatch(/lucide-chevron-down[^"]* chev"/);
    expect(out).not.toContain("tec-rows");
    expect(out).not.toContain("aria-live");
  });

  test("one file reads 1 file changed; with no known count the head is the file count alone, with no name of its own", () => {
    const one = html(threadItems([...start("t1"), ...edit("t1", "src/a.ts", "e", [2, 0]), done("t1")], ROOT, false));
    expect(one).toContain('aria-label="1 file changed, 2 lines added, 0 removed"');
    const grok = html(threadItems([...start("t1"), ...edit("t1", "src/a.ts", "e"), ...edit("t1", "src/b.ts", "f"), done("t1")], ROOT, false), { provider: "grok" });
    expect(grok).toMatch(/<button type="button" class="tec-chead" aria-expanded="false"><span class="tec-count">2 files changed<\/span><svg/);
  });

  test("a Claude Code or Codex turn whose edits all went without a result draws no card", () => {
    const events = [...start("t1"), ...edit("t1", "src/a.ts", "e"), reply("t1"), done("t1")];
    expect(html(threadItems(events, ROOT, false), { provider: "codex" })).not.toContain("tec");
    expect(html(threadItems(events, ROOT, false), { provider: "antigravity" })).toContain('class="tec"');
  });

  test("the head toggles every row open and closed, staying the same button with its aria-expanded", () => {
    const p = props(items());
    const head = (tree: ReactNode) => all(tree).find(element => element.type === "button" && element.props.className === "tec-chead")!;
    let tree = render(body(p));
    expect(head(tree).props["aria-expanded"]).toBe(false);
    expect(all(tree).some(element => element.props.className === "tec-rows")).toBe(false);
    (head(tree).props.onClick as () => void)();
    tree = render(body(p));
    expect(head(tree).props["aria-expanded"]).toBe(true);
    const rows = all(tree).filter(element => element.props.className === "tec-item");
    expect(rows).toHaveLength(3);
    (head(tree).props.onClick as () => void)();
    tree = render(body(p));
    expect(head(tree).props["aria-expanded"]).toBe(false);
  });

  test("opened, a canvas row is one button that opens the canvas through the canvas chip; other rows are no control", async () => {
    const onCanvasChip = vi.fn(async () => null);
    const p = props(items(), { onCanvasChip, canvasRows: [{ path: ".doan/canvases/checkout-flow.html", id: "checkout-flow", url: "" }] });
    const head = (tree: ReactNode) => all(tree).find(element => element.type === "button" && element.props.className === "tec-chead")!;
    let tree = render(body(p));
    (head(tree).props.onClick as () => void)();
    tree = render(body(p));
    const buttons = all(tree).filter(element => element.type === "button" && String(element.props.className).includes("tec-row"));
    expect(buttons.map(button => button.props["aria-label"])).toEqual(["Open checkout-flow.html, +30 −8 lines"]);
    (buttons[0]!.props.onClick as () => void)();
    expect(onCanvasChip).toHaveBeenCalledWith({ path: ".doan/canvases/checkout-flow.html", id: "checkout-flow" });
    const plain = all(tree).filter(element => element.type === "div" && String(element.props.className).includes("tec-row"));
    expect(plain).toHaveLength(2);
  });

  test("a canvas row whose canvas is no longer listed shows the sent chip's note under it, and no chip is pressed", () => {
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    const onCanvasChip = vi.fn(async () => null);
    const p = props(items(), { onCanvasChip, canvasRows: [] });
    const head = (tree: ReactNode) => all(tree).find(element => element.type === "button" && element.props.className === "tec-chead")!;
    let tree = render(body(p));
    (head(tree).props.onClick as () => void)();
    tree = render(body(p));
    const row = () => all(tree).find(element => element.type === "button" && String(element.props.className).includes("tec-target"))!;
    (row().props.onClick as () => void)();
    tree = render(body(p));
    expect(onCanvasChip).not.toHaveBeenCalled();
    const note = all(tree).find(element => element.props.className === "chip-missing")!;
    expect(note.props.children).toBe("No longer in acme");
    expect(row().props["aria-describedby"]).toBe(note.props.id);
  });

  test("opened rows show the file name, the full display path as its tooltip, and the counts; a row without counts has none", () => {
    const events = [...start("t1"), ...edit("t1", ".doan/canvases/checkout-flow.html", "e1"), ...edit("t1", "/Users/dev/shared/brand/tokens.css", "e2", [2, 0]), done("t1")];
    const p = props(threadItems(events, ROOT, false), { provider: "copilot", onCanvasChip: async () => null });
    const head = (tree: ReactNode) => all(tree).find(element => element.type === "button" && element.props.className === "tec-chead")!;
    let tree = render(body(p));
    (head(tree).props.onClick as () => void)();
    tree = render(body(p));
    const canvas = all(tree).find(element => element.type === "button" && String(element.props.className).includes("tec-target"))!;
    expect(canvas.props["aria-label"]).toBe("Open checkout-flow.html");
    expect(all(tree).filter(element => typeof element.props.path === "string").map(element => [element.props.name, element.props.path])).toEqual([
      ["checkout-flow.html", ".doan/canvases/checkout-flow.html"], ["tokens.css", "/Users/dev/shared/brand/tokens.css"]]);
    // The activity head's total, the card head's, then the one row with counts.
    expect(all(tree).filter(element => element.props.lines !== undefined).map(element => element.props.lines)).toEqual([{ added: 2, removed: 0 }, { added: 2, removed: 0 }, { added: 2, removed: 0 }]);
  });

  test("the card's markup does not change with time, so its height never does", () => {
    expect(cardHtml(html(items(), { now: 0 }))).not.toBe("");
    expect(cardHtml(html(items(), { now: 0 }))).toBe(cardHtml(html(items(), { now: 3_600_000 })));
  });
});

describe("diff count size", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  const rule = (selector: string) => new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(css)?.[2] ?? "";

  test("every diff count in the thread is caption size: activity steps, the folded activity head, and the card", () => {
    for (const selector of [".conversation-thread .activity-steps .lines", ".conversation-thread .activity-head .lines", ".tec .lines"]) {
      expect(rule(selector), selector).toContain("font-size: var(--type-caption-size)");
      expect(rule(selector), selector).toContain("line-height: var(--type-caption-line-height)");
    }
  });
});
