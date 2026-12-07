import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ReactNode } from "react";
import type { ConversationSummary } from "../main/conversation/summary";
import type { ConversationEvent } from "../main/conversation/types";
import type { FolderEntry } from "../main/view";
import type { ConversationThreadHandle } from "./ConversationThread";

// The Overview's entry on a waiting conversation, hooks as plain state: it opens the answer popover on the earliest waiting
// request and focuses its first choice, without scrolling the thread.
const hooks = vi.hoisted(() => ({
  states: [] as unknown[], refs: [] as { current: unknown }[], effects: [] as ({ deps: unknown[] | undefined; cleanup?: () => void } | undefined)[],
  pending: [] as (() => void)[], cursor: 0, refCursor: 0, effectCursor: 0, dirty: false, memos: [] as ({ deps: unknown[]; value: unknown } | undefined)[], memoCursor: 0,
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
    // Kept by call order and dependencies, as React keeps it.
    useMemo: (create: () => unknown, deps: unknown[]) => {
      const index = hooks.memoCursor++, kept = hooks.memos[index];
      if (kept && deps.length === kept.deps.length && deps.every((dep, i) => Object.is(dep, kept.deps[i]))) return kept.value;
      const value = create(); hooks.memos[index] = { deps, value }; return value;
    },
    useEffect: effect, useLayoutEffect: effect,
  };
});

const { ProjectOverview } = await import("./ProjectOverview");
const { OverviewRun } = await import("./overviewRun");
const { DockedSupport } = await import("./dockedSupport");

const ROOT = "/code/doan";
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const entry = { kind: "list", path: ROOT, servedRev: 0, canvases: [], git: { branch: "main", common: "/code/doan/.git" } } as unknown as FolderEntry;
const waiting: ConversationSummary = { conversationId: A, title: "Checkout copy", owner: "doan", provider: "claude",
  fromHome: true, phase: "waiting", unseen: false, queued: 0, working: false, lastActivityAt: "2026-11-23T00:00:00.000Z", preview: "p" };
const at = (seq: number, payload: Record<string, unknown>): ConversationEvent => ({ v: 1, conversationId: A, seq, turnId: "t1", at: "2026-11-23T00:00:00Z", ...payload } as ConversationEvent);
const asks = {
  permission: at(3, { type: "permission.request", requestId: "r1", tool: "Bash", summary: "Run ls", options: [{ id: "a", label: "Allow", kind: "allow" }, { id: "d", label: "Deny", kind: "deny" }] }),
  question: at(3, { type: "question.request", requestId: "q1", questions: [{ id: "x", header: "Tone", question: "Which tone?", multiSelect: false, options: [{ label: "Plain" }, { label: "Warm" }] }] }),
};
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); await new Promise(resolve => setTimeout(resolve, 0)); };

beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = []; hooks.memos = [];
  vi.stubGlobal("document", { querySelector: () => null, hasFocus: () => true, querySelectorAll: () => [] });
});
afterEach(() => vi.unstubAllGlobals());

function render(component: () => ReactNode): ReactNode {
  for (let round = 0; round < 20; round++) {
    hooks.cursor = 0; hooks.refCursor = 0; hooks.effectCursor = 0; hooks.memoCursor = 0; hooks.pending = []; hooks.dirty = false;
    const tree = component();
    for (const run of hooks.pending) run();
    if (!hooks.dirty) return tree;
  }
  throw new Error("did not settle");
}

// The ref the Overview hands its ConversationThread, found in its element tree.
function threadRef(node: ReactNode): { current: ConversationThreadHandle | null } | null {
  if (Array.isArray(node)) { for (const child of node) { const found = threadRef(child); if (found) return found; } return null; }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const element = node as { type: unknown; props: Record<string, unknown> & { children?: ReactNode } };
  if ((element.type as { render?: { name?: string } } | null)?.render?.name === "ConversationThread")
    return element.props.ref as { current: ConversationThreadHandle | null };
  return threadRef(element.props.children);
}

test.each(["permission", "question"] as const)("a waiting %s entry opens a collapsed popover and focuses its request, without a scroll", async kind => {
  const events = [at(1, { type: "user.message", text: "Draw the checkout", anchors: [] }), at(2, { type: "turn.started" }), asks[kind]];
  vi.stubGlobal("window", { doan: {
    readConversation: vi.fn(async () => ({ events, lastSeq: 3, turn: "waitingPermission" })),
    takeConversationDraft: vi.fn(async () => null), onAgentAuth: vi.fn(() => () => {}), onAgentUsage: vi.fn(() => () => {}),
    readAgentUsage: vi.fn(async () => []), listConversationSkills: vi.fn(async () => ({ skills: [] })),
  } });
  const list = [waiting];
  const run = new OverviewRun({
    list: () => list, readsStarted: () => 1, readsApplied: () => 1, reread: () => {}, remembered: () => ({}), remember: () => {},
    markSeen: () => {}, focused: () => true, openCanvas: () => {}, toast: () => {}, label: () => "doan", changed: () => {},
  }, window.doan);
  run.show(ROOT);
  const support = Object.assign(new DockedSupport(() => {}, window.doan), { readPresets: vi.fn(), readModels: vi.fn() });
  const overview = () => ProjectOverview({
    run, support, root: ROOT, project: "doan", entry, worktrees: [entry], homeDirectory: "/code",
    notice: null, unavailable: null, list, seen: new Set(), prefs: {}, defaults: null, now: Date.parse("2026-11-23T00:03:00.000Z"),
    onWorktree: () => {}, onOpenCanvas: () => {}, onRetryList: () => {}, onStart: async () => ({ ok: true }), onSettings: () => {},
    onSendConversation: async () => {}, onAction: () => {}, onProjectSettings: () => {},
  });
  // The row's (or toast's) entry: the conversation shows and its request is to be scrolled to once its history draws.
  run.request(ROOT, A, "permission");
  run.store.track(A);
  const requestId = kind === "permission" ? "r1" : "q1";
  run.store.collapsePopover(A, [requestId]);
  const ref = threadRef(render(overview));
  expect(ref).not.toBeNull();
  const handle = { scrollToItem: vi.fn(), focusItem: vi.fn(() => true) };
  ref!.current = handle;
  await flush();
  render(overview);
  expect(handle.scrollToItem).not.toHaveBeenCalled();
  expect(handle.focusItem).toHaveBeenCalledExactlyOnceWith(kind === "permission" ? "pt1:r1" : "Qq1");
  expect(run.store.popoverCollapsed(A, [requestId])).toBe(false);
});

// Finds a rendered child’s props without mounting its component.
function componentProps(node: ReactNode, name = "ConversationThread"): Record<string, unknown> | null {
  if (Array.isArray(node)) { for (const child of node) { const found = componentProps(child, name); if (found) return found; } return null; }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const element = node as { type: unknown; props: Record<string, unknown> & { children?: ReactNode } };
  if ((element.type as { name?: string; render?: { name?: string } } | null)?.render?.name === name || (element.type as { name?: string } | null)?.name === name) return element.props;
  return componentProps(element.props.children, name);
}

// A notification's or the strip's entry lands in the renderer before main raises the window, and a reply can come back
// after the person switched away; activation then restores the element focused before (POSTMORTEM 2026-11-17 'Window
// activation put focus on Hide sidebar'). Each focus is made again on activation, only while the same conversation shows.
function backgroundOverview(events: ConversationEvent[], list: ConversationSummary[]) {
  const win = Object.assign(new EventTarget(), { doan: {
    readConversation: vi.fn(async () => ({ events, lastSeq: events.length, turn: "idle" })),
    takeConversationDraft: vi.fn(async () => null), onAgentAuth: vi.fn(() => () => {}), onAgentUsage: vi.fn(() => () => {}),
    readAgentUsage: vi.fn(async () => []), listConversationSkills: vi.fn(async () => ({ skills: [] })),
  } });
  vi.stubGlobal("window", win);
  const field = { focus: vi.fn() };
  vi.stubGlobal("document", { querySelector: (selector: string) => selector === ".ov-main .composer-input" ? field : null, hasFocus: () => false, querySelectorAll: () => [] });
  const run = new OverviewRun({
    list: () => list, readsStarted: () => 1, readsApplied: () => 1, reread: () => {}, remembered: () => ({}), remember: () => {},
    markSeen: () => {}, focused: () => true, openCanvas: () => {}, toast: () => {}, label: () => "doan", changed: () => {},
  }, window.doan);
  run.show(ROOT);
  const support = Object.assign(new DockedSupport(() => {}, window.doan), { readPresets: vi.fn(), readModels: vi.fn() });
  const overview = () => ProjectOverview({
    run, support, root: ROOT, project: "doan", entry, worktrees: [entry], homeDirectory: "/code",
    notice: null, unavailable: null, list, seen: new Set(), prefs: {}, defaults: null, now: Date.parse("2026-11-23T00:03:00.000Z"),
    onWorktree: () => {}, onOpenCanvas: () => {}, onRetryList: () => {}, onStart: async () => ({ ok: true }), onSettings: () => {},
    onSendConversation: async () => {}, onAction: () => {}, onProjectSettings: () => {},
  });
  const activate = async () => { win.dispatchEvent(new Event("focus")); await flush(); };
  return { run, overview, field, activate };
}

// A conversation shown again after another (A, B, A) is a new showing: the earlier entry's replay does not act on it.
test("a waiting entry with the window in the background focuses the request again on activation, only while it shows", async () => {
  const B = "bbbbbbbb-0000-4000-8000-000000000002";
  for (const switched of ["no", "away", "back"] as const) {
    hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = []; hooks.memos = [];
    const events = [at(1, { type: "user.message", text: "Draw the checkout", anchors: [] }), at(2, { type: "turn.started" }), asks.permission];
    const { run, overview, activate } = backgroundOverview(events, [waiting, { ...waiting, conversationId: B, phase: "ended" }]);
    run.request(ROOT, A, "permission");
    run.store.track(A);
    const ref = threadRef(render(overview));
    const handle = { scrollToItem: vi.fn(), focusItem: vi.fn(() => true) };
    ref!.current = handle;
    await flush();
    render(overview);
    expect(handle.focusItem).toHaveBeenCalledOnce();
    if (switched !== "no") { run.select(ROOT, B); render(overview); }
    if (switched === "back") { run.select(ROOT, A); render(overview); }
    await activate();
    expect(handle.focusItem).toHaveBeenCalledTimes(switched === "no" ? 3 : 1);
  }
});

test("Edit and resend answered with the window in the background focuses the field again on activation, only while it shows", async () => {
  const B = "bbbbbbbb-0000-4000-8000-000000000002";
  for (const switched of [false, true]) {
    hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.pending = []; hooks.memos = [];
    const events = [at(1, { type: "user.message", text: "Draw the checkout", anchors: [] }), at(2, { type: "turn.started" }), at(3, { type: "turn.failed", code: "unknown" })];
    const { run, overview, field, activate } = backgroundOverview(events, [{ ...waiting, phase: "ended" }, { ...waiting, conversationId: B, phase: "ended" }]);
    run.request(ROOT, A, null);
    run.store.track(A);
    render(overview);
    await flush();
    (componentProps(render(overview))!.onEditAndResend as () => void)();
    await flush();
    expect(field.focus).toHaveBeenCalledOnce();
    if (switched) { run.select(ROOT, B); render(overview); }
    await activate();
    expect(field.focus).toHaveBeenCalledTimes(switched ? 1 : 3);
  }
});

// A failed request may replace an Overview draft only after the person's current decision.
test.each([false, true].flatMap(replace => [false, true].map(crashed => ({ replace, crashed }))))("Overview restoration preserves human draft ownership (replace=$replace, crashed=$crashed)", async ({ replace, crashed }) => {
  const events = [at(1, { type: "user.message", text: "Original failed request", anchors: [] }), at(2, { type: "turn.started" }), at(3, { type: "turn.failed", code: "unknown" })];
  if (crashed) events.pop();
  const list: ConversationSummary[] = [{ ...waiting, phase: "ended", queued: 0 }];
  const { run, overview } = backgroundOverview(events, list);
  const send = vi.fn();
  window.doan.sendConversation = send;
  run.request(ROOT, A, null);
  run.store.track(A);
  await flush();
  const key = `conversation:${A}`;
  run.setDrafts(drafts => new Map(drafts).set(key, { segments: [{ kind: "text", text: "Keep this current draft" }], preset: null, attachments: [], shape: "capsule" }));
  const composer = componentProps(render(overview), "DockedComposer");
  const restore = composer?.onRestoreRequest, recover = composer?.onRecoverDraft;
  expect(typeof restore).toBe("function");
  expect(typeof recover).toBe("function");
  if (typeof restore !== "function" || typeof recover !== "function") throw new Error("Overview recovery is unavailable");
  const before = run.drafts.get(key), begin = vi.fn(async () => true), abort = new AbortController();
  expect(await recover()).toBe("none");
  expect(run.drafts.get(key)).toBe(before);
  const pending = restore(A, begin, abort.signal);
  const confirmation = componentProps(render(overview), "ReplaceDraftDialog");
  expect(confirmation).not.toBeNull();
  expect(run.drafts.get(key)).toBe(before);
  expect(begin).not.toHaveBeenCalled();
  const decide = confirmation?.[replace ? "onReplace" : "onKeep"];
  if (typeof decide !== "function") throw new Error("Replacement decision is unavailable");
  decide();
  expect(await pending).toBe(replace ? "restored" : "cancelled");
  expect(run.drafts.get(key)?.segments).toEqual([{ kind: "text", text: replace ? "Original failed request" : "Keep this current draft" }]);
  expect(begin).toHaveBeenCalledTimes(replace ? 1 : 0);
  expect(send).not.toHaveBeenCalled();
});

// A restoration belongs to the conversation it was asked in: choosing another one while Replace is open or the
// control admission is pending still restores into the original draft, and the field keeps its focus.
test.each(["Replace is open", "admission is pending"] as const)("Overview restoration reaches the original draft without moving focus when another conversation is chosen while %s", async stage => {
  const B = "bbbbbbbb-0000-4000-8000-000000000002";
  const events = [at(1, { type: "user.message", text: "Original failed request", anchors: [] }), at(2, { type: "turn.started" }), at(3, { type: "turn.failed", code: "unknown" })];
  const { run, overview, field, activate } = backgroundOverview(events, [{ ...waiting, phase: "ended", queued: 0 }, { ...waiting, conversationId: B, phase: "ended", queued: 0 }]);
  run.request(ROOT, A, null);
  run.store.track(A);
  await flush();
  const key = `conversation:${A}`;
  if (stage === "Replace is open") run.setDrafts(drafts => new Map(drafts).set(key, { segments: [{ kind: "text", text: "Keep this current draft" }], preset: null, attachments: [], shape: "capsule" }));
  const restore = componentProps(render(overview), "DockedComposer")?.onRestoreRequest;
  if (typeof restore !== "function") throw new Error("Overview restoration is unavailable");
  let admit!: (accepted: boolean) => void;
  const begin = vi.fn(() => new Promise<boolean>(resolve => { admit = resolve; }));
  const pending = restore(A, begin, new AbortController().signal);
  if (stage === "Replace is open") {
    expect(componentProps(render(overview), "ReplaceDraftDialog")).not.toBeNull();
    run.select(ROOT, B);
    const dialog = componentProps(render(overview), "ReplaceDraftDialog");
    if (typeof dialog?.onReplace !== "function") throw new Error("Replacement decision is unavailable");
    dialog.onReplace();
    await vi.waitFor(() => expect(begin).toHaveBeenCalledOnce());
  } else {
    await vi.waitFor(() => expect(begin).toHaveBeenCalledOnce());
    run.select(ROOT, B);
    render(overview);
  }
  admit(true);
  expect(await pending).toBe("restored");
  expect(run.drafts.get(key)?.segments).toEqual([{ kind: "text", text: "Original failed request" }]);
  render(overview);
  await activate();
  expect(field.focus).not.toHaveBeenCalled();
});

// Leaving the screen only settles a pending Replace as Keep; an admission already granted still restores into the
// owning conversation's draft, without focus.
test.each(["Replace is open", "admission is pending"] as const)("Overview restoration after the screen closes while %s", async stage => {
  const events = [at(1, { type: "user.message", text: "Original failed request", anchors: [] }), at(2, { type: "turn.started" }), at(3, { type: "turn.failed", code: "unknown" })];
  const { run, overview, field, activate } = backgroundOverview(events, [{ ...waiting, phase: "ended", queued: 0 }]);
  run.request(ROOT, A, null);
  run.store.track(A);
  await flush();
  const key = `conversation:${A}`, kept = { segments: [{ kind: "text" as const, text: "Keep this current draft" }], preset: null, attachments: [], shape: "capsule" as const };
  if (stage === "Replace is open") run.setDrafts(drafts => new Map(drafts).set(key, kept));
  const restore = componentProps(render(overview), "DockedComposer")?.onRestoreRequest;
  if (typeof restore !== "function") throw new Error("Overview restoration is unavailable");
  let admit!: (accepted: boolean) => void;
  const begin = vi.fn(() => new Promise<boolean>(resolve => { admit = resolve; }));
  const pending = restore(A, begin, new AbortController().signal);
  if (stage === "Replace is open") expect(componentProps(render(overview), "ReplaceDraftDialog")).not.toBeNull();
  else await vi.waitFor(() => expect(begin).toHaveBeenCalledOnce());
  for (const slot of hooks.effects) slot?.cleanup?.();
  if (stage === "Replace is open") {
    expect(await pending).toBe("cancelled");
    expect(begin).not.toHaveBeenCalled();
    expect(run.drafts.get(key)?.segments).toEqual(kept.segments);
  } else {
    admit(true);
    expect(await pending).toBe("restored");
    expect(run.drafts.get(key)?.segments).toEqual([{ kind: "text", text: "Original failed request" }]);
  }
  await activate();
  expect(field.focus).not.toHaveBeenCalled();
});
