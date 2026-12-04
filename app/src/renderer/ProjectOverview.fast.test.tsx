import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
// Effects are collected during the static render and run after it, as React would after a commit.
const effects = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("react", async original => ({ ...await original<typeof import("react")>(), useEffect: (run: () => unknown) => { effects.push(run); } }));
// The docked composer is replaced by a recorder: these tests read what the Overview hands it and press its Send.
const docked = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock("./DockedComposer", async original => ({ ...await original<typeof import("./DockedComposer")>(), DockedComposer: (props: Record<string, unknown>) => { docked.props = props; return null; } }));
const thread = vi.hoisted(() => ({ props: null as import("./ConversationThread").ConversationThreadProps | null }));
vi.mock("./ConversationThread", async original => ({ ...await original<typeof import("./ConversationThread")>(), ConversationThread: (props: import("./ConversationThread").ConversationThreadProps) => { thread.props = props; return null; } }));
const clipboard = vi.hoisted(() => ({ copy: vi.fn() }));
vi.mock("./copyText", () => ({ copyText: clipboard.copy }));
import type { AuthSnapshot } from "../main/agentAuth/ipc";
import { authStatus } from "../main/agentAuth/state";
import type { AuthState, Provider } from "../main/agentAuth/types";
import type { ConversationSummary } from "../main/conversation/summary";
import type { FolderEntry } from "../main/view";
import { DockedSupport, modelsKey } from "./dockedSupport";
import type { ModelOption, ModelPickerView } from "./homeComposer";
import { OverviewRun, type ListView, type OverviewRunHost } from "./overviewRun";
import { ProjectOverview, type ProjectOverviewProps } from "./ProjectOverview";
import { TooltipProvider } from "./components/ui/tooltip";

// The composer shows the stored Fast, a new start sends the Fast it shows, an existing send names Fast only once switched, and
// only a switch is remembered. The canvas panel's composer follows the same lines.

const ROOT = "/code/doan";
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const entry = { kind: "list", path: ROOT, servedRev: 0, canvases: [], git: { branch: "main", common: "/code/doan/.git" } } as unknown as FolderEntry;
const summary = (patch: Partial<ConversationSummary> = {}): ConversationSummary => ({
  conversationId: A, title: "Checkout copy", owner: "doan", provider: "claude", model: "opus",
  fromHome: true, phase: "ended", unseen: false, queued: 0, working: false, lastActivityAt: "2026-10-30T00:00:00.000Z", preview: "p", ...patch,
});
function status(provider: Provider) {
  const state: AuthState = { provider, generation: 1, verified: true, expired: false, connection: { provider, connectionId: "c", profile: provider, account: { id: "a", workspace: "org", email: "ada@example.com" } }, attempt: null, error: null, phase: "connected" };
  return authStatus(state, { cli: "found", version: "supported", tools: "ready" }, 1);
}
const AUTH: AuthSnapshot = { revision: 1, providers: [status("claude")] };
const OPUS: ModelOption = { id: "opus", label: "Opus", default: true, efforts: ["high"], fast: {} };
const SONNET: ModelOption = { id: "sonnet", label: "Sonnet", default: false, efforts: ["high"] };

beforeEach(() => vi.stubGlobal("window", { doan: { readConversation: vi.fn(() => new Promise(() => {})), takeConversationDraft: vi.fn(async () => null), onAgentAuth: vi.fn(() => () => {}), onAgentUsage: vi.fn(() => () => {}), readAgentUsage: vi.fn(async () => []), listConversationSkills: vi.fn(async () => ({ skills: [] })), listConversationModels: vi.fn(() => new Promise(() => {})), setConversationPermissionMode: vi.fn(async () => undefined) } }));
afterEach(() => vi.unstubAllGlobals());

function render(list: ListView, current: string | null, patch: Partial<ProjectOverviewProps> = {}, picks?: (support: DockedSupport) => void) {
  const host: OverviewRunHost = {
    list: () => list, readsStarted: () => 1, readsApplied: () => 1, reread: () => {}, remembered: () => ({}), remember: () => {},
    markSeen: () => {}, focused: () => true, openCanvas: () => {}, toast: () => {}, label: () => "doan", changed: () => {},
  };
  const run = new OverviewRun(host, window.doan);
  run.show(ROOT);
  run.select(ROOT, current);
  const support = new DockedSupport(() => {}, window.doan);
  support.auth = AUTH;
  support.presets = { v: 1, ok: true, result: { version: "1", presets: [] } };
  support.models = { [modelsKey(ROOT, "claude", 1)]: { models: [OPUS, SONNET] } };
  picks?.(support);
  const props: ProjectOverviewProps = {
    run, support, root: ROOT, project: "doan", entry, worktrees: [entry], homeDirectory: "/code",
    notice: null, unavailable: null, list, seen: new Set(), prefs: {}, defaults: null, now: Date.parse("2026-10-30T00:03:00.000Z"),
    onWorktree: () => {}, onOpenCanvas: () => {}, onRetryList: () => {}, onStart: async () => ({ ok: true }), onSettings: () => {},
    onSendConversation: async () => {}, onAction: () => {}, onProjectSettings: () => {}, ...patch,
  };
  effects.length = 0; docked.props = null;
  renderToStaticMarkup(<TooltipProvider><ProjectOverview {...props} /></TooltipProvider>);
  for (const run of effects.splice(0)) run();
  return { run, support, composer: docked.props! as { picker: ModelPickerView; onSend(request: unknown): Promise<unknown>; onPickFast(on: boolean): void; onPickModel(provider: Provider, value: string | null): void; onPickEffort(value: string): void } };
}
const REQUEST = { text: "Go", anchors: [], attachments: [] };
const KEY = `conversation:${A}`;

test("an existing conversation shows its stored Fast, kept while a model without Fast is chosen", () => {
  expect(render([summary({ fast: true })], A).composer.picker.effort).toMatchObject({ ariaLabel: "Effort: default, Fast on", fast: { on: true } });
  expect(render([summary()], A).composer.picker.effort).toMatchObject({ ariaLabel: "Effort: default, Fast off", fast: { on: false } });
  const sonnet = render([summary({ fast: true })], A, {}, support => support.pick(KEY, { model: "sonnet" }));
  expect(sonnet.composer.picker.effort?.fast).toBeNull();
  expect(render([summary({ fast: true })], A, {}, support => support.pick(KEY, { model: "sonnet" })).support.picks[KEY]).not.toHaveProperty("fast");
});

test("an existing conversation's send names Fast only after a switch, and only while the model offers it", async () => {
  const sent = vi.fn(async (_provider: Provider, _request: unknown) => {});
  await render([summary({ fast: true })], A, { onSendConversation: sent }).composer.onSend(REQUEST);
  expect(sent.mock.calls.at(-1)![1]).not.toHaveProperty("fast");
  await render([summary({ fast: true })], A, { onSendConversation: sent }, support => support.pick(KEY, { fast: false })).composer.onSend(REQUEST);
  expect(sent.mock.calls.at(-1)![1]).toMatchObject({ conversationId: A, fast: false });
  // Switched on for Opus, then Sonnet chosen: main would refuse Fast for Sonnet, so the switch waits.
  await render([summary()], A, { onSendConversation: sent }, support => support.pick(KEY, { fast: true, model: "sonnet" })).composer.onSend(REQUEST);
  expect(sent.mock.calls.at(-1)![1]).toMatchObject({ model: "sonnet" });
  expect(sent.mock.calls.at(-1)![1]).not.toHaveProperty("fast");
});

test("a new conversation starts with its provider's Last used Fast, sent only while the switch shows it on", async () => {
  const start = vi.fn(async (_request: unknown, _last: unknown) => ({ ok: true as const }));
  const fresh = render([], null, { onStart: start, prefs: { fast: { claude: true } } });
  expect(fresh.composer.picker.effort?.fast).toEqual({ on: true, description: "Same model, faster output. Requires usage credits." });
  await fresh.composer.onSend(REQUEST);
  expect(start.mock.calls.at(-1)![0]).toMatchObject({ runtime: "claude", model: "opus", fast: true });
  await render([], null, { onStart: start, prefs: { fast: { claude: true } } }, support => support.pick(`root:${ROOT}`, { model: "sonnet" })).composer.onSend(REQUEST);
  expect(start.mock.calls.at(-1)![0]).not.toHaveProperty("fast");
  await render([], null, { onStart: start }).composer.onSend(REQUEST);
  expect(start.mock.calls.at(-1)![0]).not.toHaveProperty("fast");
});

test("a new conversation's switch belongs to its provider: picking another provider drops it", () => {
  const { support, composer } = render([], null, {}, support => support.pick(`root:${ROOT}`, { fast: true }));
  composer.onPickModel("claude", "sonnet");
  expect(support.picks[`root:${ROOT}`]).toEqual({ provider: "claude", fast: true, model: "sonnet" });
  composer.onPickModel("codex", "gpt-6.1-sol");
  expect(support.picks[`root:${ROOT}`]).toEqual({ provider: "codex", model: "gpt-6.1-sol" });
});

// A switch held from earlier is never sent to Last used again on a mount or another pick;
// only the toggle itself records Fast.
test("only the Fast toggle itself is remembered as Last used Fast", () => {
  const onRemember = vi.fn();
  // Toggled in A earlier, then Last used changed elsewhere: coming back to A, or changing A's effort, records no Fast.
  render([summary()], A, { onRemember }, support => support.pick(KEY, { fast: true }));
  render([summary()], A, { onRemember }, support => support.pick(KEY, { fast: true, effort: "high" }));
  expect(onRemember).toHaveBeenCalled();
  for (const [choice] of onRemember.mock.calls) expect(choice).not.toHaveProperty("fast");
  onRemember.mockClear();
  render([summary()], A, { onRemember }).composer.onPickFast(true);
  expect(onRemember).toHaveBeenCalledTimes(1);
  expect(onRemember.mock.calls[0]![0]).toMatchObject({ provider: "claude", model: "opus", fast: true });
});

// An off is stored whatever the model; only an on waits for a model that can use it.
test("a switch off is sent even after a model without Fast is chosen; a terminal session sends neither", async () => {
  const sent = vi.fn(async (_provider: Provider, _request: unknown) => {});
  await render([summary({ fast: true })], A, { onSendConversation: sent }, support => support.pick(KEY, { fast: false, model: "sonnet" })).composer.onSend(REQUEST);
  expect(sent.mock.calls.at(-1)![1]).toMatchObject({ model: "sonnet", fast: false });
  await render([summary({ fast: true, owner: "legacy-external" })], A, { onSendConversation: sent }, support => support.pick(KEY, { fast: false })).composer.onSend(REQUEST);
  expect(sent.mock.calls.at(-1)![1]).not.toHaveProperty("fast");
});

test("Fast turned off in a conversation drops the switch its composer still held", () => {
  const { support } = render([summary()], A, {}, support => support.pick(KEY, { fast: true, model: "opus" }));
  support.fastTurnedOff(A);
  expect(support.picks[KEY]).toEqual({ model: "opus" });
});

test("a stored Claude default keeps its effort and wire ID until a model is picked", async () => {
  const list = [summary({ model: "default", effort: "high" })];
  const sent = vi.fn(async (_provider: Provider, _request: unknown) => {});
  const props = { onSendConversation: sent };
  const { composer } = render(list, A, props);
  expect(composer.picker.trigger).toMatchObject({ label: "Opus", isDefault: true });
  expect(composer.picker.effort?.label).toBe("High");
  await composer.onSend(REQUEST);
  expect(sent.mock.calls.at(-1)![1]).not.toHaveProperty("model");
  await render(list, A, props, support => support.pick(KEY, { effort: "" })).composer.onSend(REQUEST);
  expect(sent.mock.calls.at(-1)![1]).toMatchObject({ model: "default" });
  await render(list, A, props, support => support.pick(KEY, { model: "opus" })).composer.onSend(REQUEST);
  expect(sent.mock.calls.at(-1)![1]).toMatchObject({ model: "opus" });
});

// An unmatched Claude default still has its literal provider ID.
test("an existing conversation on another model can pick Claude Code's default row", async () => {
  const unmatched = (support: DockedSupport) => { support.models = { [modelsKey(ROOT, "claude", 1)]: { models: [{ id: "default", label: "Default (recommended)", default: true, efforts: ["high"] }, SONNET] } }; };
  const { support, composer } = render([summary({ model: "sonnet" })], A, {}, unmatched);
  expect(composer.picker.trigger.label).toBe("Sonnet");
  composer.onPickModel("claude", "default");
  const sent = vi.fn(async (_provider: Provider, _request: unknown) => {});
  const after = render([summary({ model: "sonnet" })], A, { onSendConversation: sent }, next => { unmatched(next); next.picks = support.picks; });
  expect(after.composer.picker.trigger).toMatchObject({ label: "Default (recommended)", isDefault: true });
  await after.composer.onSend(REQUEST);
  expect(sent.mock.calls.at(-1)![1]).toMatchObject({ model: "default" });
});

// The effort menu's Default row, picked in a conversation that stored a level, sends the model with no effort,
// so main clears the stored level (Codex then sends its model's defaultEffort for that turn, unchanged here).
test("an existing conversation that picks the effort Default row sends its model and no effort", async () => {
  const { support, composer } = render([summary({ effort: "high" })], A);
  expect(composer.picker.effort).toMatchObject({ label: "High", unset: { selected: false } });
  composer.onPickEffort("");
  const sent = vi.fn(async (_provider: Provider, _request: unknown) => {});
  const after = render([summary({ effort: "high" })], A, { onSendConversation: sent }, next => { next.picks = support.picks; });
  expect(after.composer.picker.effort).toMatchObject({ label: "Effort", placeholder: true, unset: { selected: true } });
  await after.composer.onSend(REQUEST);
  expect(sent.mock.calls.at(-1)![1]).toMatchObject({ conversationId: A, model: "opus" });
  expect(sent.mock.calls.at(-1)![1]).not.toHaveProperty("effort");
});

// A docked new conversation says whether its model was picked, so a fixed Settings default without a model is not moved
// onto the provider's default by a pick of something else.
test("a new conversation's pick marks the model as picked only when the model was picked", () => {
  const onRemember = vi.fn();
  render([], null, { onRemember }, support => support.pick(`root:${ROOT}`, { permissionMode: "plan" }));
  expect(onRemember.mock.calls.at(-1)![0]).toMatchObject({ provider: "claude", model: "opus", permissionMode: "plan" });
  expect(onRemember.mock.calls.at(-1)![0]).not.toHaveProperty("modelPicked");
  render([], null, { onRemember }, support => support.pick(`root:${ROOT}`, { model: "sonnet" }));
  expect(onRemember.mock.calls.at(-1)![0]).toMatchObject({ provider: "claude", model: "sonnet", modelPicked: true });
});

test("a new conversation's pick marks the effort as picked only when the effort was picked", () => {
  const onRemember = vi.fn();
  render([], null, { onRemember }, support => support.pick(`root:${ROOT}`, { permissionMode: "plan" }));
  expect(onRemember.mock.calls.at(-1)![0]).not.toHaveProperty("effortPicked");
  render([], null, { onRemember }, support => support.pick(`root:${ROOT}`, { effort: "high" }));
  expect(onRemember.mock.calls.at(-1)![0]).toMatchObject({ provider: "claude", model: "opus", effort: "high", effortPicked: true });
  // The effort menu's Default row is a pick too: it clears a fixed effort.
  render([], null, { onRemember }, support => support.pick(`root:${ROOT}`, { effort: "" }));
  expect(onRemember.mock.calls.at(-1)![0]).toMatchObject({ provider: "claude", effort: null, effortPicked: true });
});

// A Codex account replacement in Settings > Agents mints a new connection (generation 2); the list this run read for the
// previous one must not show in an existing conversation, and the new connection's list is read.
test("an existing conversation reads its provider's list again after that provider's connection changed", () => {
  const { composer } = render([summary({ provider: "codex", model: "gpt-old" })], A, {}, support => {
    support.auth = { revision: 2, providers: [status("claude"), { ...status("codex"), generation: 2 }] };
    support.models = { [modelsKey(ROOT, "codex", 1)]: { models: [{ id: "gpt-old", label: "GPT Old", default: true }] } };
  });
  expect(window.doan.listConversationModels).toHaveBeenCalledWith({ root: ROOT, runtime: "codex" });
  expect(composer.picker.groups.find(group => group.provider === "codex")?.rows.map(row => row.label)).not.toContain("GPT Old");
});

// While the usage limit holds main refuses a send naming a model, effort, Fast or mode (bad_request): the waiting send
// carries none of the picks, which stay chosen and go with the next ordinary send.
test("a send that waits for the usage limit's reset carries no pick, and the next ordinary send still does", async () => {
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const waiting = vi.fn(async (_provider: Provider, _request: unknown) => ({ scheduled: { itemId: "s1", at } }));
  const choose = (support: DockedSupport) => support.pick(KEY, { model: "sonnet", effort: "high", fast: false, permissionMode: "acceptEdits" });
  const limited = render([summary({ fast: true, limitResetsAt: at })], A, { onSendConversation: waiting }, choose);
  expect(await limited.composer.onSend(REQUEST)).toEqual({ ok: true, itemId: "s1" });
  expect(waiting.mock.calls.at(-1)![1]).toEqual({ conversationId: A, text: "Go", anchors: [] });
  expect(limited.support.picks[KEY]).toMatchObject({ model: "sonnet", effort: "high", fast: false, permissionMode: "acceptEdits" });
  const ordinary = vi.fn(async (_provider: Provider, _request: unknown) => {});
  await render([summary({ fast: true })], A, { onSendConversation: ordinary }, choose).composer.onSend(REQUEST);
  expect(ordinary.mock.calls.at(-1)![1]).toMatchObject({ conversationId: A, model: "sonnet", effort: "high", fast: false });
});


// Until the list holds the shown conversation's summary its owner is unknown, so the usage stays hidden; a conversation on the
// person's CLI profile keeps it hidden.
test("the ring's usage is hidden until the summary arrives and for a legacy external conversation", () => {
  const hidden = (list: ListView) => (render(list, A).composer as unknown as { usage: { hidden: boolean } }).usage.hidden;
  expect(hidden("loading")).toBe(true);
  expect(hidden([])).toBe(true);
  expect(hidden([summary()])).toBe(false);
  expect(hidden([summary({ owner: "legacy-external" })])).toBe(true);
});

for (const ok of [true, false]) {
  test(`code copy returns ${ok} and only success notifies the Overview host`, async () => {
    const onNotice = vi.fn();
    clipboard.copy.mockReturnValue(ok);
    render([summary()], A, { onNotice });
    expect(await thread.props!.onCopy("const value = 1;")).toBe(ok);
    expect(clipboard.copy).toHaveBeenLastCalledWith("const value = 1;");
    expect(onNotice.mock.calls).toEqual(ok ? [["Copied code"]] : []);
  });
  test(`message copy returns ${ok} and only success notifies "Copied" in the Overview host`, async () => {
    const onNotice = vi.fn();
    clipboard.copy.mockReturnValue(ok);
    render([summary()], A, { onNotice });
    expect(await thread.props!.onCopy("Full reply", "message")).toBe(ok);
    expect(clipboard.copy).toHaveBeenLastCalledWith("Full reply");
    expect(onNotice.mock.calls).toEqual(ok ? [["Copied"]] : []);
  });
}
test("code copy succeeds in an Overview without an optional notice callback", async () => {
  clipboard.copy.mockReturnValue(true);
  render([summary()], A);
  expect(await thread.props!.onCopy("code")).toBe(true);
});
test("Overview appends quotes to the current draft without a toast and keeps Quote enabled while unavailable", () => {
  const onNotice = vi.fn();
  const { run } = render([summary()], A, { onNotice, unavailable: "This folder isn’t available." });
  expect(thread.props!.quoteDisabled).toBeFalsy();
  run.setDrafts(drafts => new Map(drafts).set(KEY, { segments: [{ kind: "text", text: "Notes" }], preset: null, attachments: [], shape: "capsule" }));
  thread.props!.onQuote!("> Overview reply\n\n");
  expect(run.drafts.get(KEY)?.segments).toEqual([{ kind: "text", text: "Notes\n\n> Overview reply\n\n" }]);
  expect(onNotice).not.toHaveBeenCalled();
});
