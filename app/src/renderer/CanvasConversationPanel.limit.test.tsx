import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ConversationSummary } from "../main/conversation/summary";
import type { Canvas } from "../main/conversation/types";
import type { FolderEntry } from "../main/view";
import { CanvasRun } from "./canvasRun";
import { ConversationStore, type ListView } from "./conversationStore";
import { DockedSupport } from "./dockedSupport";

// The canvas panel at the usage limit: the composer gets the limit and the schedule, a scheduled send becomes a row, and
// the scheduled rows main holds are read in. Static markup has no clicks, so the composer records its props.
const composers = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("./DockedComposer", async original => ({ ...await original<typeof import("./DockedComposer")>(), DockedComposer: (props: Record<string, unknown>) => { composers.push(props); return null; } }));
const { CanvasConversation } = await import("./CanvasConversationPanel");
const { TooltipProvider } = await import("./components/ui/tooltip");
type Props = Parameters<typeof CanvasConversation>[0];

const ROOT = "/w/acme";
const CANVAS: Canvas = { path: ".doan/canvases/checkout.html", id: "checkout" };
const ENTRY: FolderEntry = { path: ROOT, kind: "list", servedRev: 0, canvases: [{ path: CANVAS.path, id: "checkout", url: "u" }] };
const summary = (conversationId: string, extra: Partial<ConversationSummary> = {}): ConversationSummary => ({
  conversationId, title: "Payment copy", owner: "doan", provider: "claude", fromHome: false, canvas: CANVAS,
  phase: "ended", unseen: false, queued: 0, working: false, lastActivityAt: "2026-11-01T00:00:00.000Z", preview: "", ...extra,
});
const AT = new Date(Date.now() + 3_600_000).toISOString();
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  composers.length = 0;
  vi.stubGlobal("window", { doan: {
    readConversation: vi.fn(async () => ({ error: "not_found" })),
    takeConversationDraft: vi.fn(async () => null), scheduledMessages: vi.fn(async () => [{ itemId: "s0", text: "Earlier", anchors: [], attachments: [] }]), sendConversation: vi.fn(async () => ({ scheduled: { itemId: "s1", at: AT } })), attachmentsFromPaths: vi.fn(async () => []), onAgentAuth: vi.fn(() => () => {}),
  } });
});
afterEach(() => vi.unstubAllGlobals());

async function panel(list: ListView, setup: (run: CanvasRun) => void = () => {}, picks: (support: DockedSupport) => void = () => {}) {
  const store = new ConversationStore({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, notice: vi.fn(), changed: vi.fn() }, window.doan);
  const run = new CanvasRun({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, reread: vi.fn(), markSeen: vi.fn(), focused: () => true, changed: vi.fn() }, store);
  run.show({ root: ROOT, canvas: CANVAS });
  run.sync();
  setup(run);
  await flush();
  const support = new DockedSupport(() => {}, window.doan);
  picks(support);
  const props: Props = {
    calls: window.doan, run, support, target: { root: ROOT, canvas: CANVAS }, canvasName: "checkout", project: "acme-web", entry: ENTRY,
    list, seen: new Set(), prefs: null, defaults: null, now: Date.parse("2026-11-01T15:00:00"), blocked: null, frames: [], locateDisabled: false, arrival: null, onArrived: vi.fn(),
    onLocate: vi.fn(async () => "shown" as const), pick: { pressed: false, enabled: true, reason: null, onToggle: () => {} }, composerLink: { current: null },
    onSettings: vi.fn(), onNotice: vi.fn(),
  };
  renderToStaticMarkup(<TooltipProvider>{<CanvasConversation {...props} /> as ReactElement}</TooltipProvider>);
  return { run, store, composer: composers.at(-1)!, onNotice: props.onNotice as ReturnType<typeof vi.fn> };
}

test("the composer gets the limit and the schedule, with no Send now", async () => {
  const { composer } = await panel([summary("now", { queued: 1, limitResetsAt: AT, scheduledAt: AT })]);
  expect(composer).toMatchObject({ limitResetsAt: AT, scheduledFor: AT, sendNow: false });
});

test("a send main scheduled becomes a row and carries no picker change; main's scheduled rows are read in", async () => {
  const list = [summary("now", { queued: 1, limitResetsAt: AT, scheduledAt: AT, permissionMode: "acceptEdits" })];
  const { store, composer } = await panel(list);
  expect(store.queue("now").map(row => row.id)).toEqual(["s0"]);
  const outcome = await (composer.onSend as (request: unknown) => Promise<unknown>)({ text: "Tighten it", anchors: [], attachments: [] });
  expect(outcome).toEqual({ ok: true, itemId: "s1" });
  const sent = (window as unknown as { doan: { sendConversation: ReturnType<typeof vi.fn> } }).doan.sendConversation.mock.calls[0]![0];
  expect(sent).toEqual({ conversationId: "now", text: "Tighten it", anchors: [] });
  expect(store.queue("now").map(row => row.id)).toEqual(["s0", "s1"]);
});

// A schedule that goes out and comes back at the same time and count while the canvas is away is still read again on
// return; the list reads in between run while the canvas is not shown.
test("a schedule that went out and came back while the canvas was away is read again on return", async () => {
  const OTHER: Canvas = { path: ".doan/canvases/cart.html", id: "cart" };
  let list: ListView = [summary("now", { queued: 1, limitResetsAt: AT, scheduledAt: AT })];
  const store = new ConversationStore({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, notice: vi.fn(), changed: vi.fn() }, window.doan);
  const run = new CanvasRun({ list: () => list, readsStarted: () => 1, readsApplied: () => 1, reread: vi.fn(), markSeen: vi.fn(), focused: () => true, changed: vi.fn() }, store);
  const doan = (window as unknown as { doan: Record<string, ReturnType<typeof vi.fn>> }).doan;
  run.show({ root: ROOT, canvas: CANVAS });
  run.sync();
  await flush();
  expect(doan.scheduledMessages).toHaveBeenCalledTimes(1);
  run.show({ root: ROOT, canvas: OTHER });
  list = [summary("now", { phase: "running", working: true, queued: 0 })];
  run.sync();
  list = [summary("now", { queued: 1, limitResetsAt: AT, scheduledAt: AT })];
  run.sync();
  doan.scheduledMessages = vi.fn(async () => [{ itemId: "s9", text: "Again", anchors: [], attachments: [] }]);
  run.show({ root: ROOT, canvas: CANVAS });
  run.sync();
  await flush();
  expect(doan.scheduledMessages).toHaveBeenCalledTimes(1);
  expect(store.queue("now").map(row => row.id)).toEqual(["s9"]);
});

test("the panel's waiting send carries no pick, and the next ordinary send still does", async () => {
  const doan = (window as unknown as { doan: Record<string, ReturnType<typeof vi.fn>> }).doan;
  const choose = (support: DockedSupport) => support.pick("conversation:now", { effort: "high", fast: false, permissionMode: "acceptEdits" });
  const limited = await panel([summary("now", { model: "opus", fast: true, limitResetsAt: AT })], () => {}, choose);
  await (limited.composer.onSend as (request: unknown) => Promise<unknown>)({ text: "Tighten it", anchors: [], attachments: [] });
  expect(doan.sendConversation!.mock.calls.at(-1)![0]).toEqual({ conversationId: "now", text: "Tighten it", anchors: [] });
  doan.sendConversation = vi.fn(async () => undefined);
  const ordinary = await panel([summary("now", { model: "opus", fast: true })], () => {}, choose);
  await (ordinary.composer.onSend as (request: unknown) => Promise<unknown>)({ text: "Tighten it", anchors: [], attachments: [] });
  expect(doan.sendConversation.mock.calls.at(-1)![0]).toMatchObject({ conversationId: "now", fast: false, permissionMode: "acceptEdits" });
});


test("a chosen file main refuses is reported to the composer, not as a toast", async () => {
  const doan = (window as unknown as { doan: Record<string, unknown> }).doan;
  doan.chooseAttachments = vi.fn(async () => [{ ok: false, name: "brief.pdf", error: "not_found" }]);
  const { composer, onNotice } = await panel([]);
  const report = vi.fn();
  (composer.onAttach as (report: (text: string) => void) => void)(report);
  await flush();
  expect(report).toHaveBeenCalledExactlyOnceWith("brief.pdf wasn’t found, so it wasn’t attached.");
  expect(onNotice).not.toHaveBeenCalled();
});

// The file sheet is open while the conversation (or its project) is dropped: its answer must not rebuild a draft nothing
// drops, and the files it carries go back.
test("a file sheet answered after its draft was dropped gives the files back and builds no draft", async () => {
  const doan = (window as unknown as { doan: Record<string, unknown> }).doan;
  let answer!: (value: unknown) => void;
  doan.chooseAttachments = vi.fn(() => new Promise(resolve => { answer = resolve; }));
  doan.removeAttachment = vi.fn(async () => true);
  const { composer, store } = await panel([]);
  (composer.onAttach as (report: (text: string) => void) => void)(vi.fn());
  store.dropDrafts(() => true);
  answer([{ ok: true, attachment: { id: "att-1", name: "a.pdf", size: 1, kind: "file", path: "/u/a.pdf", pasted: false } }]);
  await flush();
  expect(doan.removeAttachment).toHaveBeenCalledExactlyOnceWith("att-1");
  expect(store.drafts.size).toBe(0);
});

test("files over the limit are reported to the composer, not as a toast", async () => {
  const { composer, onNotice } = await panel([]);
  const report = vi.fn();
  const files = Array.from({ length: 11 }, (_, i) => new File(["x"], `f${i}.md`));
  const doan = (window as unknown as { doan: Record<string, unknown> }).doan;
  doan.addAttachmentFiles = vi.fn(() => new Promise(() => {}));
  (composer.onFiles as (files: File[], pasted: boolean, report: (text: string) => void) => void)(files, false, report);
  expect(report).toHaveBeenCalledExactlyOnceWith("Only 10 attachments can be added. 1 was left out.");
  expect(onNotice).not.toHaveBeenCalled();
});
