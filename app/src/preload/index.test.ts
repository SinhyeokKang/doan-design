import { EventEmitter } from "node:events";
import { beforeEach, expect, expectTypeOf, test, vi } from "vitest";
import { ADD_PAGE_CHANNELS } from "../main/addPage";
import { AUTH_CHANNELS } from "../main/agentAuth/ipc";
import { BOARD_EXPORT_CHANNELS, type ExportReply, type WebpBatchExportReply, type WebpBatchExportRequest, type WebpExportReply } from "../main/canvasExport";
import { USAGE_CHANNELS } from "../main/agentAuth/usageIpc";
import { conversationMethods, type ConversationMethod } from "../main/conversation/ipc";
import type { ConversationBroadcast } from "../main/prototype/conversationScope";
import { DESIGN_SKILL_CHANNELS } from "../main/designSkills";
import { MCP_CHANNELS } from "../main/mcpConnectors/ipc";
import { ONBOARDING_CHANNELS } from "../main/onboarding/service";
import { PROTOTYPE_CHANNELS } from "../main/prototype/ipc";
import type { InspectBatchReply, InspectRefused } from "../main/inspector";
import type { DoanApi } from "./index";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  expose: vi.fn<(name: string, api: DoanApi) => void>(),
  pathForFile: vi.fn<(file: unknown) => string>(),
}));
const emitter = new EventEmitter();
vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: mocks.expose },
  webUtils: { getPathForFile: mocks.pathForFile },
  ipcRenderer: { invoke: mocks.invoke, on: (...args: Parameters<EventEmitter["on"]>) => emitter.on(...args), removeListener: (...args: Parameters<EventEmitter["removeListener"]>) => emitter.removeListener(...args) },
}));

let api: DoanApi;
beforeEach(async () => {
  emitter.removeAllListeners();
  vi.clearAllMocks();
  vi.resetModules();
  mocks.invoke.mockResolvedValue([]);
  await import("./index");
  const exposed = mocks.expose.mock.calls[0]?.[1];
  if (!exposed) throw new Error("preload API not exposed");
  api = exposed;
});

test("has no conversationForCanvas, which main no longer answers", () => {
  expect(api).not.toHaveProperty("conversationForCanvas");
});

test("gives the renderer the platform it runs on, darwin unless Windows", async () => {
  expect(api.platform).toBe(process.platform === "win32" ? "win32" : "darwin");
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  try {
    for (const [value, expected] of [["win32", "win32"], ["darwin", "darwin"], ["linux", "darwin"]] as const) {
      Object.defineProperty(process, "platform", { value });
      vi.resetModules(); mocks.expose.mockClear(); await import("./index");
      expect(mocks.expose.mock.calls[0]?.[1].platform).toBe(expected);
    }
  } finally { if (platform) Object.defineProperty(process, "platform", platform); }
});

test("reads the clock's hour cycle main passed to the window, 12-hour by default", async () => {
  expect(api.clockHour12).toBe(true);
  const argv = process.argv;
  try {
    process.argv = [...argv, "--doan-clock-hour12=0"];
    vi.resetModules(); mocks.expose.mockClear(); await import("./index");
    expect(mocks.expose.mock.calls[0]?.[1].clockHour12).toBe(false);
  } finally { process.argv = argv; }
});

test("Open Project resolves the stored root main returns", async () => {
  mocks.invoke.mockResolvedValueOnce("/repo");
  expect(await api.openFolder()).toBe("/repo");
  expect(mocks.invoke).toHaveBeenCalledWith("folders:open");
});

test("asks main where the OS cursor is", async () => {
  mocks.invoke.mockResolvedValueOnce({ x: 3, y: 4 });
  expect(await api.pointer()).toEqual({ x: 3, y: 4 });
  expect(mocks.invoke).toHaveBeenCalledWith("pointer:get");
});

test("exposes reopen through its dedicated IPC channel", async () => {
  await api.reopenFolder("/repo");
  expect(mocks.invoke).toHaveBeenCalledWith("folders:reopen", "/repo");
});

test("unsubscribes folder updates and suppresses a pending initial read", async () => {
  let resolve: (entries: unknown[]) => void = () => { throw new Error("initial read did not start"); };
  mocks.invoke.mockImplementation(() => new Promise((done) => { resolve = done; }));
  const listener = vi.fn();
  const stop = api.onFolders(listener);
  emitter.emit("folders", {}, [{ path: "/repo", kind: "loading" }]);
  expect(listener).toHaveBeenCalledTimes(1);
  stop();
  stop();
  emitter.emit("folders", {}, []);
  resolve([]);
  await Promise.resolve();
  expect(listener).toHaveBeenCalledTimes(1);
  expect(emitter.listenerCount("folders")).toBe(0);
});

test("independent subscriptions survive another subscriber's cleanup", async () => {
  const first = vi.fn();
  const second = vi.fn();
  const stopFirst = api.onFolders(first);
  const stopSecond = api.onFolders(second);
  await Promise.resolve();
  first.mockClear();
  second.mockClear();
  stopFirst();
  emitter.emit("folders", {}, []);
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledOnce();
  stopSecond();
});

test("unsubscribes view commands", () => {
  const listener = vi.fn();
  const stop = api.onViewCommand(listener);
  emitter.emit("view-command", {}, "fit");
  expect(listener).toHaveBeenCalledWith("fit");
  stop();
  emitter.emit("view-command", {}, "reload");
  expect(listener).toHaveBeenCalledTimes(1);
  expect(emitter.listenerCount("view-command")).toBe(0);
});

test("sends the selection to main on its dedicated IPC channel", async () => {
  const selection = { root: "/repo", canvas: { path: ".doan/canvases/a.html" } };
  await api.setSelection([selection]);
  await api.setSelection([]);
  expect(mocks.invoke).toHaveBeenNthCalledWith(1, "selection:set", [selection]);
  expect(mocks.invoke).toHaveBeenNthCalledWith(2, "selection:set", []);
});

test("the document panel reports its shown document and passes links to main on their own channels", async () => {
  const report = { root: "/repo", canvas: ".doan/canvases/a.html", doc: ".doan/canvases/a.spec.md" };
  await api.documentShown(report);
  await api.documentShown(null);
  const link = { root: "/repo", canvas: ".doan/canvases/a.html", url: "http://127.0.0.1:1/t/x/_doan/doc/k/a.md", href: "#top" };
  await api.docLink(link);
  expect(mocks.invoke).toHaveBeenNthCalledWith(1, "documents:shown", report);
  expect(mocks.invoke).toHaveBeenNthCalledWith(2, "documents:shown", null);
  expect(mocks.invoke).toHaveBeenNthCalledWith(3, "doc:link", link);
});

test("inspect sends the request to inspect:get as it is", async () => {
  const request = { selectors: ["#a", "#b"], canvas: { root: ROOT, path: ".doan/canvases/a.html" }, seq: 2 };
  await api.inspect(request);
  expect(mocks.invoke).toHaveBeenCalledWith("inspect:get", request);
});

test("inspect's type includes the bare refusal main sends without an echo", () => {
  expectTypeOf<Awaited<ReturnType<DoanApi["inspect"]>>>().toEqualTypeOf<InspectBatchReply | InspectRefused>();
  expectTypeOf<InspectRefused>().toEqualTypeOf<{ ok: false; reason: "unavailable" }>();
});

test("project setup exposes choice IDs and forwards focus with folder state", async () => {
  await api.chooseTokenCss(ROOT);
  await api.initializeProject({ root: ROOT, choiceId: "choice", storage: "local" });
  expect(mocks.invoke).toHaveBeenCalledWith("project:choose-token-css", { root: ROOT });
  expect(mocks.invoke).toHaveBeenCalledWith("project:init", { root: ROOT, choiceId: "choice", storage: "local" });
  const listener = vi.fn(); const stop = api.onFolders(listener);
  emitter.emit("folders", {}, [], { from: "/old", root: ROOT });
  expect(listener).toHaveBeenCalledWith([], { from: "/old", root: ROOT });
  stop();
});
const ROOT = "/repo";


test("the old wizard and Connections calls are gone; the folder picker uses a fixed channel", async () => {
  for (const name of ["onOnboardingOpen", "readOnboarding", "runOnboardingStep", "answerOnboardingReplace", "closeOnboarding", "openProject",
    "copyPathLine", "setupStatus", "checkSetupAgain", "onSetupStatus", "readSetup", "runSetupStep", "answerSetupConfirm"]) expect(name in api).toBe(false);
  await api.chooseOnboardingFolder("destination"); expect(mocks.invoke).toHaveBeenLastCalledWith("onboarding:choose-folder", "destination");
});

test("project remove, locate and reveal use fixed channels", async () => {
  await api.removeProjects([ROOT]);
  expect(mocks.invoke).toHaveBeenLastCalledWith("folders:remove", { paths: [ROOT] });
  await api.removeProjects([ROOT], true);
  expect(mocks.invoke).toHaveBeenLastCalledWith("folders:remove", { paths: [ROOT], group: true });
  await api.interruptProjectTurn({ conversationId: "c1", turnId: "t1" });
  expect(mocks.invoke).toHaveBeenLastCalledWith("conversation:interrupt", { conversationId: "c1", turnId: "t1", forRemoval: true });
  await api.locateProject(ROOT);
  expect(mocks.invoke).toHaveBeenLastCalledWith("folders:locate", { path: ROOT });
  await api.reorderProjects([ROOT, "/other"]);
  expect(mocks.invoke).toHaveBeenLastCalledWith("folders:reorder", [ROOT, "/other"]);
  await api.revealProject(ROOT);
  expect(mocks.invoke).toHaveBeenLastCalledWith("folders:reveal", { path: ROOT });
  await api.setMenuState({ screen: "home", modal: false });
  expect(mocks.invoke).toHaveBeenLastCalledWith("menu:state", { screen: "home", modal: false });
  await api.setSidebarState({ cards: [], reorderable: false, collapsible: false });
  expect(mocks.invoke).toHaveBeenLastCalledWith("sidebar:state", { cards: [], reorderable: false, collapsible: false });
});

test("Open Project keeps its own channel next to Add Project", async () => {
  mocks.invoke.mockResolvedValueOnce(null);
  expect(await api.openFolder()).toBeNull();
  expect(mocks.invoke).toHaveBeenLastCalledWith("folders:open");
});

test("ui state is read and saved on fixed channels", async () => {
  mocks.invoke.mockResolvedValueOnce(null).mockResolvedValueOnce(true);
  expect(await api.readUiState()).toBeNull();
  const state = { screen: "home" as const, expanded: {}, lastByRoot: {} };
  expect(await api.saveUiState(state)).toBe(true);
  expect(mocks.invoke.mock.calls).toEqual([["ui-state:get"], ["ui-state:save", state]]);
});

test("thumbnails are asked for on a fixed channel and their changes are a subscription", async () => {
  mocks.invoke.mockResolvedValueOnce({ kind: "pending" });
  expect(await api.getThumbnail("/repo", ".doan/canvases/a.html", true)).toEqual({ kind: "pending" });
  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("thumbnails:get", { root: "/repo", path: ".doan/canvases/a.html", visible: true });
  const listener = vi.fn();
  const stop = api.onThumbnailChanged(listener);
  emitter.emit("thumbnails:changed", {}, { root: "/repo", path: ".doan/canvases/a.html" });
  stop();
  emitter.emit("thumbnails:changed", {}, { root: "/repo", path: ".doan/canvases/b.html" });
  expect(listener.mock.calls).toEqual([[{ root: "/repo", path: ".doan/canvases/a.html" }]]);
  expect(emitter.listenerCount("thumbnails:changed")).toBe(0);
});

test("menu commands are a subscription that unsubscribes", () => {
  const command = vi.fn(); const stopCommand = api.onMenuCommand(command);
  emitter.emit("menu-command", {}, "home");
  expect(command).toHaveBeenCalledWith("home");
  stopCommand();
  expect(emitter.listenerCount("menu-command")).toBe(0);
});

test("thumbnail visibility uses its fixed channel in both directions", async () => {
  await api.setThumbnailVisibility("/repo", ".doan/canvases/a.html", false);
  await api.setThumbnailVisibility("/repo", ".doan/canvases/b.html", true);
  expect(mocks.invoke.mock.calls).toEqual([
    ["thumbnails:visible", { root: "/repo", path: ".doan/canvases/a.html", visible: false }],
    ["thumbnails:visible", { root: "/repo", path: ".doan/canvases/b.html", visible: true }],
  ]);
});



test("window visibility: the current value is asked for, and later changes follow", async () => {
  mocks.invoke.mockResolvedValueOnce({ visible: true });
  const listener = vi.fn();
  const stop = api.onWindowVisible(listener);
  expect(mocks.invoke).toHaveBeenLastCalledWith("window:visible");
  await Promise.resolve(); await Promise.resolve();
  emitter.emit("window:visible", {}, { visible: false });
  expect(listener.mock.calls).toEqual([[true], [false]]);
  stop();
  expect(emitter.listenerCount("window:visible")).toBe(0);
});

test("fullscreen: the current value is asked for, and later changes follow", async () => {
  mocks.invoke.mockResolvedValueOnce({ fullScreen: true });
  const listener = vi.fn();
  const stop = api.onFullScreen(listener);
  expect(mocks.invoke).toHaveBeenLastCalledWith("window:fullscreen");
  await Promise.resolve(); await Promise.resolve();
  emitter.emit("window:fullscreen", {}, { fullScreen: false });
  expect(listener.mock.calls).toEqual([[true], [false]]);
  stop();
  expect(emitter.listenerCount("window:fullscreen")).toBe(0);
});

test("install pages use their fixed target channel", async () => {
  await api.openInstallPage("claude");
  expect(mocks.invoke).toHaveBeenLastCalledWith("setup:open-external", { target: "claude" });
});
test("Install and Update send only the provider; main picks the command", async () => {
  mocks.invoke.mockResolvedValueOnce("terminal");
  expect(await api.openInstall("codex")).toBe("terminal");
  expect(mocks.invoke).toHaveBeenLastCalledWith("setup:open-install", { target: "codex" });
});

test("conversation listener precedes read and drains the final buffered event without resubscribing", async () => {
  const { mergeEvents } = await import("../main/conversation/state");
  type Event = import("../main/conversation/types").ConversationEvent;
  const first: Event = { v: 1, conversationId: "c", seq: 1, turnId: "t", at: "2026-10-27T00:00:00.000Z", type: "turn.started" };
  const final: Event = { ...first, seq: 2, type: "turn.done" };
  const buffer: Event[] = []; let reading = true; let events: Event[] = [];
  const stop = api.onConversationEvent(event => { if (reading) buffer.push(event); else events = mergeEvents(events, [event], "c"); });
  mocks.invoke.mockImplementation(async () => {
    expect(emitter.listenerCount("conversation:event")).toBe(1);
    emitter.emit("conversation:event", {}, first); emitter.emit("conversation:event", {}, final);
    return { events: [first], lastSeq: 1, turn: "streaming" };
  });
  const snapshot = await api.readConversation({ conversationId: "c" });
  if ("error" in snapshot) throw new Error(snapshot.error);
  events = mergeEvents(snapshot.events, buffer.splice(0), "c");
  while (buffer.length) events = mergeEvents(events, buffer.splice(0), "c");
  reading = false;
  expect(events).toEqual([first, final]); expect(emitter.listenerCount("conversation:event")).toBe(1);
  stop(); expect(emitter.listenerCount("conversation:event")).toBe(0);
});

test("sends agent account calls with only a provider, an attempt ID and an explicit stop", async () => {
  mocks.invoke.mockResolvedValue({ ok: true });
  const calls: [() => Promise<unknown>, unknown[]][] = [
    [() => api.readAgentAuth(), ["agent-auth:read"]],
    [() => api.checkAgentAuth("copilot"), ["agent-auth:check", { provider: "copilot" }]],
    [() => api.signInAgent("grok"), ["agent-auth:sign-in", { provider: "grok" }]],
    [() => api.signInAgent("grok", { stop: true }), ["agent-auth:sign-in", { provider: "grok", stop: true }]],
    [() => api.signOutAgent("codex"), ["agent-auth:sign-out", { provider: "codex" }]],
    [() => api.signOutAgent("codex", { stop: true }), ["agent-auth:sign-out", { provider: "codex", stop: true }]],
    [() => api.cancelAgentSignIn("antigravity", "a1"), ["agent-auth:cancel", { provider: "antigravity", attemptId: "a1" }]],
    [() => api.submitAgentSignInCode("antigravity", "a1", "http://127.0.0.1:5/?code=c"), ["agent-auth:submit-code", { provider: "antigravity", attemptId: "a1", code: "http://127.0.0.1:5/?code=c" }]],
    [() => api.openAgentSignInLink("claude", "a1"), ["agent-auth:open-link", { provider: "claude", attemptId: "a1" }]],
  ];
  for (const [call, args] of calls) { mocks.invoke.mockClear(); await call(); expect(mocks.invoke).toHaveBeenCalledWith(...args); }
});

test("types a check reply that may start no attempt, unlike a sign-in reply", async () => {
  mocks.invoke.mockResolvedValue({ ok: true });
  const check = await api.checkAgentAuth("copilot"), signIn = await api.signInAgent("copilot");
  if (check.ok) {
    // @ts-expect-error A version-cause check succeeds without an attempt.
    const attempt: string = check.attemptId;
    expect(attempt).toBeUndefined();
  }
  if (signIn.ok) { const attempt: string = signIn.attemptId; expect(attempt).toBeUndefined(); }
});

test("keeps the newest agent account snapshot when the initial read and change events race, and unsubscribes", async () => {
  let resolve: (snapshot: unknown) => void = () => { throw new Error("initial read did not start"); };
  mocks.invoke.mockImplementation(() => new Promise(done => { resolve = done; }));
  const seen: number[] = [];
  const stop = api.onAgentAuth(snapshot => seen.push(snapshot.revision));
  expect(mocks.invoke).toHaveBeenCalledWith("agent-auth:read");
  emitter.emit("agent-auth:changed", {}, { revision: 5, providers: [] });
  resolve({ revision: 3, providers: [] }); await Promise.resolve(); await Promise.resolve();
  emitter.emit("agent-auth:changed", {}, { revision: 4, providers: [] });
  emitter.emit("agent-auth:changed", {}, { revision: 6, providers: [] });
  expect(seen).toEqual([5, 6]);
  stop();
  emitter.emit("agent-auth:changed", {}, { revision: 7, providers: [] });
  expect(seen).toEqual([5, 6]);
  expect(emitter.listenerCount("agent-auth:changed")).toBe(0);
  const later: number[] = [];
  const stopLater = api.onAgentAuth(snapshot => later.push(snapshot.revision));
  stopLater(); resolve({ revision: 9, providers: [] }); await Promise.resolve(); await Promise.resolve();
  expect(later).toEqual([]);
});

test("keeps delivering agent account changes when the initial read is refused", async () => {
  mocks.invoke.mockRejectedValueOnce(new Error("No handler registered for 'agent-auth:read'"));
  const seen: number[] = [];
  const stop = api.onAgentAuth(snapshot => seen.push(snapshot.revision));
  await new Promise(resolve => setTimeout(resolve, 0));
  emitter.emit("agent-auth:changed", {}, { revision: 1, providers: [] });
  expect(seen).toEqual([1]);
  stop();
});

test("reads agent usage with only an optional open or refresh trigger", async () => {
  const entries = [{ provider: "claude", inFlight: false }];
  mocks.invoke.mockResolvedValue(entries);
  expect(await api.readAgentUsage()).toBe(entries);
  expect(mocks.invoke).toHaveBeenLastCalledWith("agent-usage:read", {});
  await api.readAgentUsage("open");
  expect(mocks.invoke).toHaveBeenLastCalledWith("agent-usage:read", { trigger: "open" });
  await api.readAgentUsage("refresh");
  expect(mocks.invoke).toHaveBeenLastCalledWith("agent-usage:read", { trigger: "refresh" });
});

test("delivers agent usage from one read without a trigger, then change events, and unsubscribes", async () => {
  let resolve: (value: unknown) => void = () => {};
  mocks.invoke.mockImplementation(() => new Promise(done => { resolve = done; }));
  const seen: unknown[] = [];
  const stop = api.onAgentUsage(entries => seen.push(entries));
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  expect(mocks.invoke).toHaveBeenCalledWith("agent-usage:read", {});
  resolve([{ provider: "codex", inFlight: true }]); await Promise.resolve(); await Promise.resolve();
  emitter.emit("agent-usage:changed", {}, [{ provider: "codex", inFlight: false }]);
  expect(seen).toEqual([[{ provider: "codex", inFlight: true }], [{ provider: "codex", inFlight: false }]]);
  stop();
  emitter.emit("agent-usage:changed", {}, []);
  expect(seen).toHaveLength(2);
  expect(emitter.listenerCount("agent-usage:changed")).toBe(0);
});

test("never lets the first agent usage read replace a change that arrived before it", async () => {
  let resolve: (value: unknown) => void = () => {};
  mocks.invoke.mockImplementation(() => new Promise(done => { resolve = done; }));
  const seen: unknown[] = [];
  const stop = api.onAgentUsage(entries => seen.push(entries));
  emitter.emit("agent-usage:changed", {}, [{ provider: "claude", inFlight: false }]);
  resolve([]); await Promise.resolve(); await Promise.resolve();
  expect(seen).toEqual([[{ provider: "claude", inFlight: false }]]);
  stop();
  const later: unknown[] = [];
  const stopLater = api.onAgentUsage(entries => later.push(entries));
  stopLater(); resolve([]); await Promise.resolve(); await Promise.resolve();
  expect(later).toEqual([]);
});

test("keeps delivering agent usage changes when the first read is refused", async () => {
  mocks.invoke.mockRejectedValueOnce(new Error("No handler registered for 'agent-usage:read'"));
  const seen: unknown[] = [];
  const stop = api.onAgentUsage(entries => seen.push(entries));
  await new Promise(resolve => setTimeout(resolve, 0));
  emitter.emit("agent-usage:changed", {}, []);
  expect(seen).toEqual([[]]);
  stop();
});

test("delivers this window's sign-in links until unsubscribed", () => {
  const prompts: unknown[] = [];
  const stop = api.onAgentSignInPrompt(prompt => prompts.push(prompt));
  emitter.emit("agent-auth:prompt", {}, { provider: "copilot", attemptId: "a1", url: "https://github.com/login" });
  stop();
  emitter.emit("agent-auth:prompt", {}, { provider: "copilot", attemptId: "a1", url: "https://github.com/login" });
  expect(prompts).toEqual([{ provider: "copilot", attemptId: "a1", url: "https://github.com/login" }]);
  expect(emitter.listenerCount("agent-auth:prompt")).toBe(0);
});

test("design skills list through a fixed channel with no data", async () => {
  const reply = { v: 1, ok: true, result: { version: "dev", presets: [] } };
  mocks.invoke.mockResolvedValueOnce(reply);
  expect(await api.designSkills.list()).toBe(reply);
  expect(mocks.invoke).toHaveBeenLastCalledWith("design-skills:list");
});

test("Add Projects page calls use their own fixed channels and pass the request as data", async () => {
  const ids = { sessionId: "s", requestId: "r" };
  await api.readAddPage(); expect(mocks.invoke).toHaveBeenLastCalledWith("add-projects:read", {});
  await api.readAddPage({ sessionId: "s", operationId: "o" }); expect(mocks.invoke).toHaveBeenLastCalledWith("add-projects:read", { sessionId: "s", operationId: "o" });
  await api.inspectAddPageProject({ ...ids, path: "/work/studio" }); expect(mocks.invoke).toHaveBeenLastCalledWith("add-projects:inspect", { ...ids, path: "/work/studio" });
  await api.inspectAddPageProject({ ...ids, url: "https://github.com/acme/studio", destination: "/work/studio" });
  expect(mocks.invoke).toHaveBeenLastCalledWith("add-projects:inspect", { ...ids, url: "https://github.com/acme/studio", destination: "/work/studio" });
  await api.selectAddPageProject({ ...ids, inspectionId: "i", path: "/work/studio", initialize: true });
  expect(mocks.invoke).toHaveBeenLastCalledWith("add-projects:select", { ...ids, inspectionId: "i", path: "/work/studio", initialize: true });
  await api.cloneAddPageProject({ ...ids, inspectionId: "i", destination: "/work/studio" });
  expect(mocks.invoke).toHaveBeenLastCalledWith("add-projects:clone", { ...ids, inspectionId: "i", destination: "/work/studio" });
  await api.cancelAddPageOperation({ ...ids, operationId: "o" }); expect(mocks.invoke).toHaveBeenLastCalledWith("add-projects:cancel", { ...ids, operationId: "o" });
  // The folder sheet is first run's, which belongs to no session.
  await api.chooseOnboardingFolder("project"); expect(mocks.invoke).toHaveBeenLastCalledWith("onboarding:choose-folder", "project");
  // New folder: only where the save panel opens; main makes the folder and answers what happened.
  // The token names the request, so a step that goes away can cancel it before main makes anything.
  await api.newOnboardingFolder("/Users/ada/code", "t1"); expect(mocks.invoke).toHaveBeenLastCalledWith("onboarding:new-folder", { parent: "/Users/ada/code", token: "t1" });
  await api.cancelOnboardingFolder("t1"); expect(mocks.invoke).toHaveBeenLastCalledWith("onboarding:new-folder-cancel", { token: "t1" });
});

test("Add Projects page changes and the menu's open request are subscriptions that unsubscribe", () => {
  const changed = vi.fn(); const stopChanged = api.onAddPageSession(changed);
  const open = vi.fn(); const stopOpen = api.onOpenAddProjects(open);
  const state = { sessionId: "s", revision: 1, project: null, operations: [] };
  emitter.emit("add-projects:changed", {}, state);
  emitter.emit("add-projects:open", {});
  expect(changed).toHaveBeenCalledExactlyOnceWith(state);
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]).toEqual([]);
  stopChanged(); stopOpen();
  expect(emitter.listenerCount("add-projects:changed")).toBe(0);
  expect(emitter.listenerCount("add-projects:open")).toBe(0);
});

test("a dropped item's disk path is read in the preload; one the page made itself has none", () => {
  mocks.pathForFile.mockImplementation((file) => (file as { name: string }).name === "folder" ? "/work/studio" : "");
  expect(api.droppedPath({ name: "folder" } as unknown as File)).toBe("/work/studio");
  expect(api.droppedPath({ name: "made-in-page" } as unknown as File)).toBeNull();
  expect(mocks.invoke).not.toHaveBeenCalled();
});

// The existing-user buddy screen: main decided it at launch; closing it releases first run's lock.
test("buddy screen calls use fixed channels and carry no data", async () => {
  await api.readBuddyIntro(); expect(mocks.invoke).toHaveBeenLastCalledWith("buddy-intro:read");
  await api.closeBuddyIntro(); expect(mocks.invoke).toHaveBeenLastCalledWith("buddy-intro:close");
});

test("settings page calls use fixed channels and pass their requests as data", async () => {
  const calls: [() => Promise<unknown>, unknown[]][] = [
    [() => api.readPreferences(), ["preferences:read"]],
    [() => api.savePreferences({ notifications: { finished: false } }), ["preferences:write", { notifications: { finished: false } }]],
    [() => api.savePreferences({ newConversation: null }), ["preferences:write", { newConversation: null }]],
    [() => api.sendTestNotification(), ["notifications:test"]],
    [() => api.openNotificationSettings(), ["notifications:open-settings"]],
    [() => api.readAbout(), ["about:read"]],
    [() => api.copyAbout(), ["about:copy"]],
    [() => api.startConfigSession("/repo"), ["config:session-start", { root: "/repo" }]],
    [() => api.endConfigSession(), ["config:session-end"]],
    [() => api.readConfig("/repo"), ["config:read", { root: "/repo" }]],
    [() => api.chooseConfigPath("/repo", "serve"), ["config:choose", { root: "/repo", kind: "serve" }]],
    [() => api.chooseConfigPath("/repo", "serve", "folder"), ["config:choose", { root: "/repo", kind: "serve", pick: "folder" }]],
    [() => api.writeConfig({ root: "/repo", op: "removeServe", path: "styles" }), ["config:write", { root: "/repo", op: "removeServe", path: "styles" }]],
    [() => api.writeConfig({ root: "/repo", op: "setStorage", storage: "local" }), ["config:write", { root: "/repo", op: "setStorage", storage: "local" }]],
    [() => api.chooseConfigPath("/repo", "thumbnail"), ["config:choose", { root: "/repo", kind: "thumbnail" }]],
    [() => api.writeProjectImage({ root: "/repo", op: "setThumbnail", choiceId: "c1" }), ["config:write", { root: "/repo", op: "setThumbnail", choiceId: "c1" }]],
    [() => api.writeProjectImage({ root: "/repo", op: "setThumbnail", path: "/Users/me/logo.png" }), ["config:write", { root: "/repo", op: "setThumbnail", path: "/Users/me/logo.png" }]],
    [() => api.writeProjectImage({ root: "/repo", op: "clearThumbnail" }), ["config:write", { root: "/repo", op: "clearThumbnail" }]],
    [() => api.getProjectImage("/main"), ["projectImage:get", { root: "/main" }]],
  ];
  for (const [call, args] of calls) {
    await call();
    expect(mocks.invoke).toHaveBeenLastCalledWith(...args);
  }
});

// Requests carry no data: main decides from its own state what a check, a restart or Release Notes does.
test("update calls use fixed channels and send no data", async () => {
  const calls: [() => Promise<unknown>, unknown[]][] = [
    [() => api.checkForUpdates(), ["update:check"]],
    [() => api.installUpdate(), ["update:install"]],
    [() => api.openReleaseNotes(), ["update:openNotes"]],
  ];
  for (const [call, args] of calls) {
    await call();
    expect(mocks.invoke).toHaveBeenLastCalledWith(...args);
  }
});

// The GitHub star card. Requests carry no data: main holds the repository URL and the card's state.
test("star calls use fixed channels and send no data", async () => {
  const calls: [() => Promise<unknown>, unknown[]][] = [
    [() => api.openStarRepository(), ["star:open"]],
    [() => api.dismissStarPrompt(), ["star:dismiss"]],
    [() => api.starPromptBusy(), ["star:busy"]],
  ];
  for (const [call, args] of calls) {
    await call();
    expect(mocks.invoke).toHaveBeenLastCalledWith(...args);
  }
});

// Home's credit line: main holds the addresses, so a request names one by key and carries no URL.
test("a credit link uses a fixed channel and sends only its key", async () => {
  for (const key of ["owner", "site", "repository", "contact"] as const) {
    await api.openCreditLink(key);
    expect(mocks.invoke).toHaveBeenLastCalledWith("credit:open", key);
  }
});

test("the star moment is a subscription with no first read, and it unsubscribes", () => {
  const heard = vi.fn();
  mocks.invoke.mockClear();
  const stop = api.onStarMoment(heard);
  expect(mocks.invoke).not.toHaveBeenCalled();
  emitter.emit("star:moment", {}, { second: true });
  stop();
  emitter.emit("star:moment", {}, { second: false });
  expect(heard.mock.calls).toEqual([[{ second: true }]]);
  expect(emitter.listenerCount("star:moment")).toBe(0);
});

test("update snapshots come from one read, then change events, and the read never overwrites a newer event", async () => {
  const heard = vi.fn();
  let answer: (value: unknown) => void = () => {};
  mocks.invoke.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  const stop = api.onUpdate(heard);
  expect(mocks.invoke).toHaveBeenCalledWith("update:get");
  emitter.emit("update:state", {}, { state: { kind: "ready", version: "0.2.0" } });
  answer({ state: { kind: "idle" } });
  await Promise.resolve(); await Promise.resolve();
  expect(heard.mock.calls).toEqual([[{ state: { kind: "ready", version: "0.2.0" } }]]);
  stop();
  emitter.emit("update:state", {}, { state: { kind: "idle" } });
  expect(heard).toHaveBeenCalledOnce();
  expect(emitter.listenerCount("update:state")).toBe(0);
});

test("the first update read reaches the listener, and a refused read stays quiet", async () => {
  const heard = vi.fn();
  mocks.invoke.mockResolvedValueOnce({ state: { kind: "idle" } });
  const stop = api.onUpdate(heard);
  await vi.waitFor(() => expect(heard).toHaveBeenCalledExactlyOnceWith({ state: { kind: "idle" } }));
  stop();
  mocks.invoke.mockRejectedValueOnce(new Error("No handler registered for 'update:get'"));
  const quiet = vi.fn();
  const stopQuiet = api.onUpdate(quiet);
  await Promise.resolve(); await Promise.resolve();
  expect(quiet).not.toHaveBeenCalled();
  stopQuiet();
});

test("the menu's blocked Restart to Update asks for the header popover through a subscription that unsubscribes", () => {
  const opened = vi.fn();
  const stop = api.onUpdatePopover(opened);
  emitter.emit("update:popover", {});
  stop();
  emitter.emit("update:popover", {});
  expect(opened).toHaveBeenCalledOnce();
  expect(emitter.listenerCount("update:popover")).toBe(0);
});

test("the quitting push is a subscription that unsubscribes", () => {
  const heard = vi.fn();
  const stop = api.onQuitting(heard);
  emitter.emit("app:quitting", {}, true);
  emitter.emit("app:quitting", {}, false);
  stop();
  emitter.emit("app:quitting", {}, true);
  expect(heard.mock.calls).toEqual([[true], [false]]);
  expect(emitter.listenerCount("app:quitting")).toBe(0);
});

test("notification clicks and the open-Settings command are subscriptions that unsubscribe", () => {
  const clicked = vi.fn();
  const opened = vi.fn();
  const stopClick = api.onNotificationClick(clicked);
  const stopOpen = api.onOpenSettingsPage(opened);
  emitter.emit("notifications:click", {}, { conversationId: "c1", root: "/repo" });
  emitter.emit("settings-page:open", {}, { section: "agents", provider: "codex" });
  stopClick();
  stopOpen();
  emitter.emit("notifications:click", {}, { conversationId: "c2", root: "/repo" });
  emitter.emit("settings-page:open", {}, {});
  expect(clicked).toHaveBeenCalledExactlyOnceWith({ conversationId: "c1", root: "/repo" });
  expect(opened).toHaveBeenCalledExactlyOnceWith({ section: "agents", provider: "codex" });
  expect(emitter.listenerCount("notifications:click") + emitter.listenerCount("settings-page:open")).toBe(0);
});

test("conversation list, seen marker, list changes, extended send, links and re-issued attachments", async () => {
  mocks.invoke.mockResolvedValue(undefined);
  await api.listConversations({ root: "/repo" });
  expect(mocks.invoke).toHaveBeenLastCalledWith("conversation:list", { root: "/repo" });
  await api.markConversationSeen({ conversationId: "c", seq: 4 });
  expect(mocks.invoke).toHaveBeenLastCalledWith("conversation:markSeen", { conversationId: "c", seq: 4 });
  await api.sendConversation({ conversationId: "c", text: "x", model: "opus", effort: "high", attachments: [{ id: "a" }] });
  expect(mocks.invoke).toHaveBeenLastCalledWith("conversation:send", { conversationId: "c", text: "x", model: "opus", effort: "high", attachments: [{ id: "a" }] });
  await api.sendConversation({ conversationId: "c", text: "x", permissionMode: "plan" });
  expect(mocks.invoke).toHaveBeenLastCalledWith("conversation:send", { conversationId: "c", text: "x", permissionMode: "plan" });
  await api.setConversationPermissionMode({ conversationId: "c", permissionMode: "bypass" });
  expect(mocks.invoke).toHaveBeenLastCalledWith("conversation:setPermissionMode", { conversationId: "c", permissionMode: "bypass" });
  await api.deleteConversation({ conversationId: "c" });
  expect(mocks.invoke).toHaveBeenLastCalledWith("conversation:delete", { conversationId: "c" });
  await api.listConversationSkills({ root: "/repo", provider: "claude" });
  expect(mocks.invoke).toHaveBeenLastCalledWith("conversation:skills", { root: "/repo", provider: "claude" });
  await api.openLink("https://example.com");
  expect(mocks.invoke).toHaveBeenLastCalledWith("shell:openLink", { url: "https://example.com" });
  await api.attachmentsFromPaths(["/Users/me/a.png"]);
  expect(mocks.invoke).toHaveBeenLastCalledWith("attachments:fromPaths", { paths: ["/Users/me/a.png"] });
  const changes: unknown[] = [];
  const stop = api.onConversationListChanged(change => changes.push(change));
  emitter.emit("conversation:listChanged", {}, { root: "/repo" });
  stop(); emitter.emit("conversation:listChanged", {}, { root: "/other" });
  expect(changes).toEqual([{ root: "/repo" }]); expect(emitter.listenerCount("conversation:listChanged")).toBe(0);
});

// main tells the window that a handoff started a conversation; the renderer decides the move.
test("exposes conversation handoffs as their own event with cleanup", () => {
  const notices: unknown[] = [];
  const notice = { root: "/repo", source: { conversationId: "a", canvas: { path: ".doan/canvases/a.html", id: "a" } }, target: { conversationId: "b", canvas: { path: ".doan/canvases/b.html", id: "b" } } };
  const stop = api.onConversationHandoff(value => notices.push(value));
  emitter.emit("conversation:handoff", {}, notice);
  stop(); stop(); emitter.emit("conversation:handoff", {}, notice);
  expect(notices).toEqual([notice]); expect(emitter.listenerCount("conversation:handoff")).toBe(0);
});

// `doan remove` took these roots out of the list; the renderer tidies its own state for them.
test("folders:removed arrives on its own event with the removed paths, and stops cleanly", () => {
  const removed: unknown[] = [];
  const stop = api.onFoldersRemoved(paths => removed.push(paths));
  emitter.emit("folders:removed", {}, { paths: ["/w/app", "/w/app-fix"] });
  stop(); stop(); emitter.emit("folders:removed", {}, { paths: ["/w/other"] });
  expect(removed).toEqual([["/w/app", "/w/app-fix"]]);
  expect(emitter.listenerCount("folders:removed")).toBe(0);
});

test("work and deep links expose dedicated events with independent cleanup", async () => {
  const work = vi.fn(), links = vi.fn();
  const stopWork = api.onWorkChanged(work), stopLinks = api.onOpenLink(links);
  await api.getWork(); await api.openLinksReady();
  expect(mocks.invoke).toHaveBeenCalledWith("work:get");
  expect(mocks.invoke).toHaveBeenCalledWith("deep-link:ready");
  const items = [{ root: "/repo", path: ".doan/canvases/a.html", session: null, provider: null }];
  emitter.emit("work:changed", {}, items);
  emitter.emit("deep-link:open", {}, { kind: "malformed" });
  expect(work).toHaveBeenCalledWith(items); expect(links).toHaveBeenCalledWith({ kind: "malformed" });
  stopWork(); stopLinks();
  expect(emitter.listenerCount("work:changed")).toBe(0);
  expect(emitter.listenerCount("deep-link:open")).toBe(0);
});

test("a conversation stage has its own event with its own cleanup, apart from conversation events", () => {
  const stages = vi.fn(), events = vi.fn();
  const stop = api.onConversationStage(stages), stopEvents = api.onConversationEvent(events);
  const signal = { conversationId: "c", turnId: "t", seq: 2, rev: 1, stage: { kind: "tool" as const, activity: "read" as const, path: "a.ts", summary: "a.ts" } };
  emitter.emit("conversation:stage", {}, signal);
  expect(stages).toHaveBeenCalledWith(signal); expect(events).not.toHaveBeenCalled();
  stop(); stop(); emitter.emit("conversation:stage", {}, signal);
  expect(stages).toHaveBeenCalledOnce();
  expect(emitter.listenerCount("conversation:stage")).toBe(0); expect(emitter.listenerCount("conversation:event")).toBe(1);
  stopEvents();
});

test("live tasks have their own event with their own cleanup, apart from stages", () => {
  const tasks = vi.fn(), stages = vi.fn();
  const stop = api.onConversationTasks(tasks), stopStages = api.onConversationStage(stages);
  const signal = { conversationId: "c", rev: 3, tasks: [{ taskId: "a", description: "Read notes", kind: "agent" as const, startedAt: 1, backgrounded: true, turnId: "t" }] };
  emitter.emit("conversation:tasks", {}, signal);
  expect(tasks).toHaveBeenCalledWith(signal); expect(stages).not.toHaveBeenCalled();
  stop(); stop(); emitter.emit("conversation:tasks", {}, signal);
  expect(tasks).toHaveBeenCalledOnce();
  expect(emitter.listenerCount("conversation:tasks")).toBe(0); expect(emitter.listenerCount("conversation:stage")).toBe(1);
  stopStages();
});

test("a command turn's boundary has its own event with its own cleanup", () => {
  const boundaries = vi.fn();
  const stop = api.onConversationBoundary(boundaries);
  const signal = { conversationId: "c", turnId: "t", kind: "compacted" as const };
  emitter.emit("conversation:boundary", {}, signal);
  expect(boundaries).toHaveBeenCalledWith(signal);
  stop(); stop(); emitter.emit("conversation:boundary", {}, signal);
  expect(boundaries).toHaveBeenCalledOnce(); expect(emitter.listenerCount("conversation:boundary")).toBe(0);
});

test("conversation work has its own read and event with its own cleanup", async () => {
  const work = vi.fn(), terminal = vi.fn();
  const stop = api.onConversationWorkChanged(work), stopTerminal = api.onWorkChanged(terminal);
  await api.getConversationWork();
  expect(mocks.invoke).toHaveBeenCalledWith("conversation-work:get");
  const items = [{ conversationId: "c1", root: "/repo", path: ".doan/canvases/a.html", frame: "hero", touched: 1, turnId: "t1" }];
  emitter.emit("conversation-work:changed", {}, items);
  expect(work).toHaveBeenCalledWith(items); expect(terminal).not.toHaveBeenCalled();
  stop();
  expect(emitter.listenerCount("conversation-work:changed")).toBe(0);
  expect(emitter.listenerCount("work:changed")).toBe(1);
  stopTerminal();
});

test("doan open requests arrive on their own event and are answered by id through one invoke", async () => {
  const requests = vi.fn(), stop = api.onOpenRequest(requests);
  const request = { id: "1", root: "/repo", canvas: ".doan/canvases/a.html", frame: "hero", expires: 1000 };
  emitter.emit("doan-open:request", {}, request);
  expect(requests).toHaveBeenCalledWith(request);
  await api.answerOpenRequest({ id: "1", kind: "opened", frame: "found" });
  expect(mocks.invoke).toHaveBeenLastCalledWith("doan-open:answer", { id: "1", kind: "opened", frame: "found" });
  stop();
  expect(emitter.listenerCount("doan-open:request")).toBe(0);
});

test("canvas trash and export use fixed channels and send only the row's root and path", async () => {
  await api.planCanvasTrash(ROOT, ".doan/canvases/a.html");
  expect(mocks.invoke).toHaveBeenLastCalledWith("canvas:trashPlan", { root: ROOT, path: ".doan/canvases/a.html" });
  await api.trashCanvas(ROOT, ".doan/canvases/a.html");
  expect(mocks.invoke).toHaveBeenLastCalledWith("canvas:trash", { root: ROOT, path: ".doan/canvases/a.html" });
  await api.exportCanvas(ROOT, ".doan/canvases/a.html");
  expect(mocks.invoke).toHaveBeenLastCalledWith("canvas:export", { root: ROOT, path: ".doan/canvases/a.html" });
  await api.revealExport("id-1");
  expect(mocks.invoke).toHaveBeenLastCalledWith("canvas:revealExport", "id-1");
});

test("onExportRunning passes the running export's root and path and unsubscribes", () => {
  const listener = vi.fn();
  const stop = api.onExportRunning(listener);
  emitter.emit("canvas:exportRunning", {}, { root: ROOT, path: ".doan/canvases/a.html" });
  expect(listener).toHaveBeenCalledExactlyOnceWith({ root: ROOT, path: ".doan/canvases/a.html" });
  stop();
  emitter.emit("canvas:exportRunning", {}, { root: ROOT, path: ".doan/canvases/a.html" });
  expect(listener).toHaveBeenCalledOnce();
  expect(emitter.listenerCount("canvas:exportRunning")).toBe(0);
});

test("the board exports use fixed channels and pass the request as given", async () => {
  const webp = { root: ROOT, path: ".doan/canvases/a.html", anchor: { doanId: "login", selector: "#login" }, tag: "button" };
  await api.exportWebp(webp);
  expect(mocks.invoke).toHaveBeenLastCalledWith(BOARD_EXPORT_CHANNELS.webp, webp);
  await api.exportBoardPrototype({ root: ROOT, path: ".doan/canvases/a.html", frame: "home" });
  expect(mocks.invoke).toHaveBeenLastCalledWith(BOARD_EXPORT_CHANNELS.prototype, { root: ROOT, path: ".doan/canvases/a.html", frame: "home" });
  expectTypeOf(api.exportWebp(webp)).resolves.toEqualTypeOf<WebpExportReply>();
  expectTypeOf(api.exportBoardPrototype).returns.resolves.toEqualTypeOf<ExportReply>();
  const batch: WebpBatchExportRequest = { root: ROOT, path: ".doan/canvases/a.html", targets: [{ anchor: { frame: "a" } }, { anchor: { frame: "b" } }] };
  expectTypeOf(api.exportWebp(batch)).resolves.toEqualTypeOf<WebpBatchExportReply>();
  await api.exportWebp(batch);
  expect(mocks.invoke).toHaveBeenLastCalledWith(BOARD_EXPORT_CHANNELS.webp, batch);
});

test("onBoardExportRunning passes the running export (including batch progress) and unsubscribes", () => {
  const listener = vi.fn();
  const stop = api.onBoardExportRunning(listener);
  const running = { root: ROOT, path: ".doan/canvases/a.html", kind: "webp", progress: { index: 2, total: 5 } };
  emitter.emit(BOARD_EXPORT_CHANNELS.running, {}, running);
  expect(listener).toHaveBeenCalledExactlyOnceWith(running);
  stop();
  emitter.emit(BOARD_EXPORT_CHANNELS.running, {}, running);
  expect(listener).toHaveBeenCalledOnce();
  expect(emitter.listenerCount(BOARD_EXPORT_CHANNELS.running)).toBe(0);
});

// Settings > MCP Connectors names a provider and a server, never a URL to open.
test("MCP connector requests use fixed channels with provider and server names", async () => {
  mocks.invoke.mockResolvedValue({ ok: true });
  await api.readMcpConnectors(); expect(mocks.invoke).toHaveBeenLastCalledWith("mcp-connectors:list", undefined);
  await api.readMcpConnectors({ refresh: true }); expect(mocks.invoke).toHaveBeenLastCalledWith("mcp-connectors:list", { refresh: true });
  await api.addMcpServer("https://mcp.example.com/mcp"); expect(mocks.invoke).toHaveBeenLastCalledWith("mcp-connectors:add", { url: "https://mcp.example.com/mcp" });
  await api.connectMcpServer("codex", "doan-notion"); expect(mocks.invoke).toHaveBeenLastCalledWith("mcp-connectors:connect", { provider: "codex", name: "doan-notion" });
  await api.disconnectMcpServer("claude", "doan-notion"); expect(mocks.invoke).toHaveBeenLastCalledWith("mcp-connectors:disconnect", { provider: "claude", name: "doan-notion" });
  await api.cancelMcpConnect("claude", "doan-notion"); expect(mocks.invoke).toHaveBeenLastCalledWith("mcp-connectors:cancel", { provider: "claude", name: "doan-notion" });
  await api.openMcpLink("claude", "doan-notion"); expect(mocks.invoke).toHaveBeenLastCalledWith("mcp-connectors:open-link", { provider: "claude", name: "doan-notion" });
  await api.removeMcpServer("doan-mcp-example-com"); expect(mocks.invoke).toHaveBeenLastCalledWith("mcp-connectors:remove", { name: "doan-mcp-example-com" });
});

test("delivers MCP connector snapshots newest first, never an older revision after a newer one", async () => {
  let resolve!: (value: unknown) => void;
  mocks.invoke.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const seen: number[] = [];
  const stop = api.onMcpConnectors(snapshot => seen.push(snapshot.revision));
  expect(mocks.invoke).toHaveBeenCalledWith("mcp-connectors:list", undefined);
  emitter.emit("mcp-connectors:changed", {}, { revision: 5, file: "ok", servers: [], providers: [] });
  resolve({ revision: 3, file: "ok", servers: [], providers: [] }); await Promise.resolve(); await Promise.resolve();
  emitter.emit("mcp-connectors:changed", {}, { revision: 6, file: "ok", servers: [], providers: [] });
  expect(seen).toEqual([5, 6]);
  stop();
  expect(emitter.listenerCount("mcp-connectors:changed")).toBe(0);
});

test("Play prototype and the closed event use the prototype channels", () => {
  const request = { root: "/r", path: ".doan/canvases/proto.html", frame: "phone", mark: "390x844" };
  api.playPrototype(request);
  expect(mocks.invoke).toHaveBeenCalledWith("prototype:play", request);
  const closed = vi.fn();
  const stop = api.onPrototypeClosed(closed);
  emitter.emit("prototype:closed", {});
  stop();
  emitter.emit("prototype:closed", {});
  expect(closed).toHaveBeenCalledTimes(1);
  expect(closed.mock.calls[0]).toEqual([]);
});

// The prototype window asks the main window to show a chip's target, a Settings section or a conversation, and hands
// over a composer pick to remember as Last used; main sends both here after its checks.
test("prototype reveal requests and Last used picks reach their listeners until unsubscribed", () => {
  const reveals = vi.fn();
  const picks = vi.fn();
  const stopReveals = api.onPrototypeReveal(reveals);
  const stopPicks = api.onPrototypeLastUsed(picks);
  const reveal = { kind: "chip", root: "/r", canvas: { id: "proto", path: ".doan/canvases/proto.html" }, conversationId: "c", anchor: { frame: { id: "f" } } };
  emitter.emit("prototype:revealRequest", {}, reveal);
  emitter.emit("prototype:lastUsed", {}, { provider: "claude", model: "sonnet", effort: null, modelPicked: true });
  stopReveals(); stopPicks();
  emitter.emit("prototype:revealRequest", {}, { kind: "settings", provider: "codex" });
  emitter.emit("prototype:lastUsed", {}, { provider: "codex", model: null, effort: null });
  expect(reveals.mock.calls).toEqual([[reveal]]);
  expect(picks.mock.calls).toEqual([[{ provider: "claude", model: "sonnet", effort: null, modelPicked: true }]]);
});

test("offers no prototype target and reports no drawing conversation", () => {
  for (const name of ["onPrototypeTarget", "readPrototypeTarget", "setPrototypeDrawing"]) expect(api, name).not.toHaveProperty(name);
});

// The playing frame: main's answer unless a push came first.
test("the playing frame arrives from its pushes and its read", async () => {
  const playing = { root: "/r", canvas: { id: "proto", path: ".doan/canvases/proto.html" }, frame: "phone" };
  const seen = vi.fn();
  const stop = api.onPrototypePlaying(seen);
  emitter.emit("prototype:playing", {}, playing);
  emitter.emit("prototype:playing", {}, null);
  stop();
  emitter.emit("prototype:playing", {}, playing);
  expect(seen.mock.calls).toEqual([[playing], [null]]);
  mocks.invoke.mockClear();
  mocks.invoke.mockResolvedValueOnce(playing);
  expect(await api.readPrototypePlaying()).toEqual(playing);
  expect(mocks.invoke.mock.calls).toEqual([["prototype:playing"]]);
});

// Settings without a provider ("Sign in to an agent", "Manage agents" in the prototype window) reaches the main window.
test("a prototype reveal of Settings without a provider reaches its listener", () => {
  const reveals = vi.fn();
  const stop = api.onPrototypeReveal(reveals);
  emitter.emit("prototype:revealRequest", {}, { kind: "settings" });
  stop();
  expect(reveals.mock.calls).toEqual([[{ kind: "settings" }]]);
});

test("pasted text and restored metadata use the shared attachment channels", async () => {
  await api.addPastedText("first\nsecond", { lines: 2, excerpt: "first" });
  expect(mocks.invoke).toHaveBeenLastCalledWith("attachments:add-pasted-text", { text: "first\nsecond", lines: 2, excerpt: "first" });
  await api.attachmentsFromPaths(["/tmp/pasted-text-x.txt"], [{ lines: 2, excerpt: "first" }]);
  expect(mocks.invoke).toHaveBeenLastCalledWith("attachments:fromPaths", { paths: ["/tmp/pasted-text-x.txt"], metadata: [{ lines: 2, excerpt: "first" }] });
});

test("offers no call the renderer does not use", () => {
  for (const name of ["checkOnboardingAgent", "readUpdate"]) expect(api, name).not.toHaveProperty(name);
  expect(Object.keys(api.designSkills)).toEqual(["list"]);
});

// A sandboxed preload cannot import main's values, so it spells each channel; these tables pin the spelling. A new key in
// a request table's constant fails the typecheck until it is covered here or excluded.
type Call = (target: DoanApi) => unknown;
type Listen = (target: DoanApi) => () => void;
const ids = { sessionId: "s", requestId: "r" };
const auth: Record<Exclude<keyof typeof AUTH_CHANNELS, "changed" | "prompt">, Call> = {
  read: a => a.readAgentAuth(), check: a => a.checkAgentAuth("claude"), signIn: a => a.signInAgent("claude"), signOut: a => a.signOutAgent("claude"),
  cancel: a => a.cancelAgentSignIn("claude", "a1"), submitCode: a => a.submitAgentSignInCode("claude", "a1", "c"), openLink: a => a.openAgentSignInLink("claude", "a1"),
};
const mcp: Record<Exclude<keyof typeof MCP_CHANNELS, "changed">, Call> = {
  list: a => a.readMcpConnectors(), add: a => a.addMcpServer("https://mcp.example.com"), connect: a => a.connectMcpServer("claude", "n"),
  disconnect: a => a.disconnectMcpServer("claude", "n"), remove: a => a.removeMcpServer("n"), cancel: a => a.cancelMcpConnect("claude", "n"), openLink: a => a.openMcpLink("claude", "n"),
  setAntigravityReuse: a => a.setAntigravityReuseMcp(true),
};
// check is the CLI's, over the app socket; no window calls it.
const onboarding: Record<Exclude<keyof typeof ONBOARDING_CHANNELS, "check" | "changed">, Call> = {
  start: a => a.startOnboardingSession(), status: a => a.readOnboardingSession({ sessionId: "s" }), cancel: a => a.cancelOnboardingOperation({ ...ids, operationId: "o" }),
  inspect: a => a.inspectOnboardingProject({ ...ids, path: "/p" }), select: a => a.selectOnboardingProject({ ...ids, inspectionId: "i", path: "/p", initialize: true }),
  clone: a => a.cloneOnboardingProject({ ...ids, inspectionId: "i", destination: "/p" }), complete: a => a.completeOnboarding(ids),
};
const addPage: Record<Exclude<keyof typeof ADD_PAGE_CHANNELS, "changed" | "open">, Call> = {
  read: a => a.readAddPage(), inspect: a => a.inspectAddPageProject({ ...ids, path: "/p" }), select: a => a.selectAddPageProject({ ...ids, inspectionId: "i", path: "/p", initialize: true }),
  clone: a => a.cloneAddPageProject({ ...ids, inspectionId: "i", destination: "/p" }), cancel: a => a.cancelAddPageOperation({ ...ids, operationId: "o" }),
};
// The window reads preset lists only.
const designSkills: Record<Exclude<keyof typeof DESIGN_SKILL_CHANNELS, "get">, Call> = { list: a => a.designSkills.list() };
const usage: Record<Exclude<keyof typeof USAGE_CHANNELS, "changed">, Call> = { read: a => a.readAgentUsage() };
const request = { conversationId: "c" };
const conversation: Record<ConversationMethod, Call> = {
  start: a => a.startConversation({ root: "/r", mode: "new", runtime: "claude", text: "x" }),
  send: a => a.sendConversation({ ...request, text: "x" }), interrupt: a => a.interruptConversation(request),
  answerPermission: a => a.answerConversationPermission({ ...request, requestId: "r", optionId: "o" }),
  answerQuestion: a => a.answerConversationQuestion({ ...request, requestId: "r", outcome: "skipped" }), read: a => a.readConversation(request),
  models: a => a.listConversationModels({ root: "/r", runtime: "claude" }), skills: a => a.listConversationSkills({ root: "/r", provider: "claude" }),
  list: a => a.listConversations({ root: "/r" }), markSeen: a => a.markConversationSeen({ ...request, seq: 1 }), queue: a => a.queueConversation({ ...request, text: "x" }),
  removeQueued: a => a.removeQueuedMessage({ ...request, itemId: "i" }), sendQueuedNow: a => a.sendQueuedNow({ ...request, itemId: "i" }),
  takeDraft: a => a.takeConversationDraft(request), takeStartDraft: a => a.takeStartDraft({ root: "/r" }),
  setPermissionMode: a => a.setConversationPermissionMode({ ...request, permissionMode: "plan" }), delete: a => a.deleteConversation(request), scheduled: a => a.scheduledMessages(request),
};
const prototype: [string, Call][] = [[PROTOTYPE_CHANNELS.play, a => a.playPrototype({ root: "/r", path: "p", frame: "f", mark: "1x1" })], [PROTOTYPE_CHANNELS.playing, a => a.readPrototypePlaying()]];
const pinned = <K extends string>(channels: Record<K, string>, calls: Partial<Record<NoInfer<K>, Call>>): [string, Call][] =>
  (Object.entries(calls) as [K, Call][]).map(([key, call]) => [channels[key], call]);

test("every request goes to the channel main's constant names", async () => {
  const table: [string, Call][] = [
    ...pinned(AUTH_CHANNELS, auth), ...pinned(MCP_CHANNELS, mcp), ...pinned(ONBOARDING_CHANNELS, onboarding), ...pinned(ADD_PAGE_CHANNELS, addPage),
    ...pinned(DESIGN_SKILL_CHANNELS, designSkills), ...pinned(USAGE_CHANNELS, usage),
    ...conversationMethods.map((method): [string, Call] => [`conversation:${method}`, conversation[method]]), ...prototype,
    // A second caller of a channel.
    ["conversation:interrupt", a => a.interruptProjectTurn({ conversationId: "c", turnId: "t" })],
  ];
  for (const [channel, call] of table) {
    mocks.invoke.mockClear();
    await call(api);
    expect(mocks.invoke.mock.calls[0]?.[0]).toBe(channel);
  }
});

test("every event is subscribed on the channel main's constant names", () => {
  const broadcasts: Record<ConversationBroadcast["channel"], Listen> = {
    "conversation:event": a => a.onConversationEvent(() => {}), "conversation:stage": a => a.onConversationStage(() => {}),
    "conversation:boundary": a => a.onConversationBoundary(() => {}), "conversation:listChanged": a => a.onConversationListChanged(() => {}),
    "conversation:handoff": a => a.onConversationHandoff(() => {}), "conversation:tasks": a => a.onConversationTasks(() => {}),
  };
  const table: [string, Listen][] = [
    [AUTH_CHANNELS.changed, a => a.onAgentAuth(() => {})], [AUTH_CHANNELS.prompt, a => a.onAgentSignInPrompt(() => {})],
    [MCP_CHANNELS.changed, a => a.onMcpConnectors(() => {})], [ONBOARDING_CHANNELS.changed, a => a.onOnboardingSession(() => {})],
    [ADD_PAGE_CHANNELS.changed, a => a.onAddPageSession(() => {})], [ADD_PAGE_CHANNELS.open, a => a.onOpenAddProjects(() => {})],
    [USAGE_CHANNELS.changed, a => a.onAgentUsage(() => {})], [PROTOTYPE_CHANNELS.closed, a => a.onPrototypeClosed(() => {})],
    [PROTOTYPE_CHANNELS.revealRequest, a => a.onPrototypeReveal(() => {})], [PROTOTYPE_CHANNELS.playing, a => a.onPrototypePlaying(() => {})],
    [PROTOTYPE_CHANNELS.lastUsed, a => a.onPrototypeLastUsed(() => {})], ...Object.entries(broadcasts),
  ];
  // The read some subscriptions start with.
  const reads: Record<string, string> = { [AUTH_CHANNELS.changed]: AUTH_CHANNELS.read, [MCP_CHANNELS.changed]: MCP_CHANNELS.list, [USAGE_CHANNELS.changed]: USAGE_CHANNELS.read };
  for (const [channel, listen] of table) {
    mocks.invoke.mockClear();
    const stop = listen(api);
    expect(emitter.eventNames(), channel).toEqual([channel]);
    expect(mocks.invoke.mock.calls.map(call => call[0]), channel).toEqual(channel in reads ? [reads[channel]] : []);
    stop();
  }
});
