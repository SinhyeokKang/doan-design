import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { conversationHandler } from "./ipc";
import { ModelCatalog } from "./models";
import { ConversationService, type OpenRunner, type Prepare } from "./service";
import { ConversationStore } from "./store";
import type { EventPayload } from "./types";

const paths: string[] = [];
afterEach(() => paths.splice(0).forEach(path => rmSync(path, { recursive: true, force: true })));

// Exercises the IPC handler and durable history with an isolated runner and a controllable model catalog.
function fixture(withLimit = false, provider: "codex" | "copilot" | "claude" = "codex") {
  const dir = mkdtempSync(join(tmpdir(), "doan-continue-"));
  paths.push(dir);
  const store = new ConversationStore(dir);
  const first = { kind: "doan" as const, provider, connectionId: "login-a", accountId: "account-a", workspaceId: null, profile: "codex" };
  let owner = first;
  const runs: { emit(event: EventPayload): void; exited(): void; send: ReturnType<typeof vi.fn>; input: Parameters<OpenRunner>[0]; end: ReturnType<typeof vi.fn>; inputOpen: ReturnType<typeof vi.fn>; hold: ReturnType<typeof vi.fn> }[] = [];
  const prepare: Prepare = async (_request, stored) => {
    if (stored && stored.owner.kind === "doan" && stored.owner.connectionId !== owner.connectionId) {
      throw new Error(stored.owner.accountId === owner.accountId ? "sign_in_changed" : "account_changed");
    }
    return { command: "codex", env: {}, runtime: provider, cwd: "/repo", configDir: `/profiles/${owner.profile}`, owner, ...(stored ? { sessionId: stored.session.sessionId } : {}) };
  };
  const open = vi.fn<OpenRunner>(async (input, emit, exited) => {
    const send = vi.fn(async () => {});
    if (provider === "copilot" && !input.sessionId) {
      input.acpCommands?.({ sessionUpdate: "available_commands_update", availableCommands: [{ name: "fleet", description: "Show fleet status" }] });
    }
    const inputOpen = vi.fn(() => false), hold = vi.fn(() => false), end = vi.fn(() => { queueMicrotask(exited); return "term" as const; });
    runs.push({ emit, exited, send, input, end, inputOpen, hold });
    return { sessionId: input.sessionId ?? `session-${runs.length}`, send, answer: () => false, stop: async () => exited(), close: async () => exited(),
      ...(provider === "claude" ? { inputOpen, holdInput: hold, endAfterTurn: end } : {}) };
  });
  const timers = new Map<() => void, number>();
  let now = 1_800_000_000_000;
  const reset = now + 60_000;
  // A new service and store read the same durable history without sharing runner state.
  const createService = () => new ConversationService(new ConversationStore(dir), prepare, open, () => {}, undefined, undefined, undefined, undefined,
    withLimit ? {
      clock: {
        now: () => now,
        setTimer: (run, milliseconds) => { timers.set(run, now + milliseconds); return run; },
        clearTimer: timer => { timers.delete(timer as () => void); },
      },
      limitWindows: async () => [{ id: "primary", label: "Weekly", usedPercent: 100, limited: true, resetsAt: reset }],
    } : {});
  const service = createService();
  function afterReset() {
    now = reset + 120_000;
    for (const [run, at] of timers) {
      if (at <= now) { timers.delete(run); run(); }
    }
  }
  service.connectionChanged(provider, owner.connectionId);
  const catalog = new ModelCatalog((root, runtime) => prepare({ root, mode: "new", runtime, text: "", anchors: [] }), async () => ({ models: [] }));
  const models = { accepts: vi.spyOn(catalog, "accepts").mockReturnValue(false), fast: vi.spyOn(catalog, "fast").mockReturnValue(false) };
  const request = conversationHandler(service, () => [{ kind: "list", path: "/repo" }], { models: catalog });
  const switchLogin = (accountId: string, connectionId = "login-b") => {
    owner = { ...first, connectionId, accountId, profile: `codex-${connectionId}` };
    service.connectionChanged(provider, connectionId);
  };
  const started = async () => {
    const { conversationId } = await service.start({ root: "/repo", mode: "newDesign", runtime: provider, text: "Build the settings page", anchors: [] });
    const run = runs[0]!;
    run.emit({ type: "activity", kind: "read", summary: "private tool output" });
    run.emit({ type: "message.done", messageId: "reply", text: "The settings page is ready." });
    run.emit({ type: "context.usage", used: 400, size: 1000 });
    run.emit({ type: "turn.done" }); run.exited();
    return conversationId;
  };
  const offer = async (id: string) => {
    const refusal = await request(true, "send", { conversationId: id, text: "Add a heading" });
    expect(refusal).toMatchObject({ continuation: { token: expect.any(String), context: expect.stringContaining("The settings page is ready.") } });
    return (refusal as { continuation: { token: string; context: string } }).continuation;
  };
  return { store, request, started, switchLogin, runs, offer, service, createService, afterReset, models };
}

const context = "Reviewed excerpt";
const text = "Add a heading";

// Accepts the new binding with an edited or empty share.
async function continueWith(h: ReturnType<typeof fixture>, id: string, excerpt = context, picks: { model?: string; effort?: string; fast?: boolean } = {}) {
  const { token } = await h.offer(id);
  const result = await h.request(true, "send", { conversationId: id, text, continuation: { token, context: excerpt }, ...picks });
  expect(result).toBeUndefined();
}

it.each([context, ""])("keeps the reviewed share %j as the agent's boundary across turns and restart", async excerpt => {
  const h = fixture(), id = await h.started();
  h.switchLogin("account-b");
  await continueWith(h, id, excerpt);
  const run = h.runs[1]!;
  run.emit({ type: "message.done", messageId: "new", text: "New account reply" });
  run.emit({ type: "turn.done" }); run.exited();
  expect(await h.request(true, "send", { conversationId: id, text: "Follow-up" })).toBeUndefined();

  const restored = h.createService();
  for (const service of [h.service, restored]) {
    const visible = JSON.stringify(service.read(id, id).events);
    expect(visible).toContain("New account reply");
    expect(visible).toContain("Follow-up");
    expect(visible).not.toContain("Build the settings page");
    expect(visible).not.toContain("private tool output");
    expect(visible.includes(context)).toBe(!!excerpt);
    expect(service.controlList("/repo", id)[0]?.title).not.toContain("Build the settings page");
    expect(JSON.stringify(service.read(id).events)).toContain("private tool output");
  }

  h.runs[2]!.emit({ type: "turn.done" }); h.runs[2]!.exited();
  h.switchLogin("account-c", "login-c");
  await continueWith(h, id, "Only this excerpt for the third account");
  const third = JSON.stringify(h.service.read(id, id).events);
  expect(third).toContain("Only this excerpt for the third account");
  expect(third).not.toContain(context);
  expect(third).not.toContain("New account reply");
});

it("replays only the reviewed continuation on the same session when its first turn hits a usage limit", async () => {
  const h = fixture(true), id = await h.started();
  h.switchLogin("account-b");
  await continueWith(h, id);
  const rebound = h.runs[1]!;
  rebound.emit({ type: "turn.failed", code: "rate_limited", detail: "Hit your usage limit" });
  await vi.waitFor(() => expect(h.service.scheduled(id).map(item => item.text)).toEqual([text]));
  expect(await h.request(true, "send", { conversationId: id, text: "An independent request" })).toMatchObject({ scheduled: expect.any(Object) });
  h.afterReset();
  await vi.waitFor(() => expect(rebound.send.mock.calls).toHaveLength(2));
  expect(rebound.send.mock.calls[1]?.[0]).toContain(context);
  expect(rebound.send.mock.calls[1]?.[0]).not.toContain("An independent request");
  rebound.emit({ type: "turn.done" });
  await vi.waitFor(() => expect(rebound.send.mock.calls).toHaveLength(3));
  expect(rebound.send.mock.calls[2]?.[0]).toContain("An independent request");
  expect(rebound.send.mock.calls[2]?.[0]).not.toContain(context);
});

it("asks for a new review when first delivery is uncertain", async () => {
  const h = fixture(true), id = await h.started();
  h.switchLogin("account-b");
  await continueWith(h, id);
  const rebound = h.runs[1]!;
  rebound.emit({ type: "message.delta", messageId: "started", text: "I started the work" });
  rebound.emit({ type: "turn.failed", code: "rate_limited", detail: "Hit your usage limit" });
  await vi.waitFor(() => expect(h.service.list("/repo")[0]?.working).toBe(false));
  h.afterReset();
  const refusal = await h.request(true, "send", { conversationId: id, text });
  expect(refusal).toMatchObject({ continuation: { context } });
  expect(rebound.send.mock.calls).toHaveLength(1);
  const offered = (refusal as { continuation: { token: string } }).continuation;
  expect(await h.request(true, "send", { conversationId: id, text, continuation: { token: offered.token, context: "Reviewed again" } })).toBeUndefined();
  expect(h.store.list()[0]?.session.sessionId).toBe("session-2");
  expect(rebound.send.mock.calls[1]?.[0]).toContain("Reviewed again");
  expect(rebound.send.mock.calls[1]?.[0]).not.toContain(context);
});

it("cancels a scheduled continuation retry when the sign-in changes again", async () => {
  const h = fixture(true), id = await h.started();
  h.switchLogin("account-b");
  await continueWith(h, id);
  const rebound = h.runs[1]!;
  rebound.emit({ type: "turn.failed", code: "rate_limited", detail: "Hit your usage limit" });
  await vi.waitFor(() => expect(h.service.scheduled(id)).toHaveLength(1));
  h.switchLogin("account-c", "login-c");
  h.afterReset();
  expect(h.service.scheduled(id)).toHaveLength(0);
  expect(rebound.send.mock.calls).toHaveLength(1);
  expect(await h.request(true, "send", { conversationId: id, text })).toMatchObject({ error: "account_changed", continuation: { token: expect.any(String) } });
});

it("retains the ACP session's initial commands and sends a reported command by itself", async () => {
  const h = fixture(false, "copilot"), id = await h.started();
  h.switchLogin("account-b");
  await continueWith(h, id);
  expect(h.service.acpPassthrough(id, "/repo", "copilot")).toEqual(["fleet"]);
  h.runs[1]!.emit({ type: "turn.done" }); h.runs[1]!.exited();
  expect(await h.request(true, "send", { conversationId: id, text: "/fleet" })).toBeUndefined();
  expect(h.runs[2]?.send.mock.calls[0]?.[0]).toBe("/fleet");
  h.switchLogin("account-c", "login-c");
  expect(h.service.acpPassthrough(id, "/repo", "copilot")).toEqual([]);
});

it("discards initial ACP commands when accepting their session fails", async () => {
  const h = fixture(false, "copilot"), id = await h.started();
  h.switchLogin("account-b");
  const continuation = await h.offer(id);
  vi.spyOn(h.store.constructor.prototype as ConversationStore, "save").mockImplementationOnce(() => { throw new Error("disk full"); });
  expect(await h.request(true, "send", { conversationId: id, text, continuation })).toEqual({ error: "unknown" });
  expect(h.service.acpPassthrough(id, "/repo", "copilot")).toEqual([]);
});

it("can review an uncertain continuation again after a later queued request completed", async () => {
  const h = fixture(true), id = await h.started();
  h.switchLogin("account-b");
  await continueWith(h, id);
  const rebound = h.runs[1]!;
  expect(await h.request(true, "queue", { conversationId: id, text: "Unrelated queued work" })).toMatchObject({ itemId: expect.any(String) });
  rebound.emit({ type: "message.delta", messageId: "started", text: "I started the work" });
  rebound.emit({ type: "turn.failed", code: "rate_limited", detail: "Hit your usage limit" });
  await vi.waitFor(() => expect(h.service.scheduled(id).map(item => item.text)).toEqual(["Unrelated queued work"]));
  h.afterReset();
  await vi.waitFor(() => expect(rebound.send.mock.calls).toHaveLength(2));
  expect(rebound.send.mock.calls[1]?.[0]).not.toContain(context);
  rebound.emit({ type: "turn.done" });

  expect(await h.request(true, "send", { conversationId: id, text })).toMatchObject({ continuation: { context } });
  expect(rebound.send.mock.calls).toHaveLength(2);
});

it.each([["codex", "/compact"], ["copilot", "/fleet"]] as const)("sends %s's %s alone after a failed continuation", async (provider, command) => {
  const h = fixture(false, provider), id = await h.started();
  h.switchLogin("account-b");
  await continueWith(h, id);
  const rebound = h.runs[1]!;
  rebound.emit({ type: "turn.failed", code: "unknown" });
  if (provider === "copilot") rebound.exited();
  expect(await h.request(true, "send", { conversationId: id, text: command })).toBeUndefined();
  const commandRun = provider === "codex" ? rebound : h.runs[2]!;
  expect(commandRun.send.mock.lastCall?.[0]).toBe(command);
  commandRun.emit({ type: "turn.done" });
  expect(await h.request(true, "send", { conversationId: id, text })).toMatchObject({ error: "continuation_review_required", continuation: { context } });
});

it.each([false, true])("uses ordinary model selection on a same-session review (explicit change: %s)", async changed => {
  const h = fixture(), id = await h.started();
  h.switchLogin("account-b");
  h.models.accepts.mockReturnValue(true);
  h.models.fast.mockReturnValue(true);
  await continueWith(h, id, context, { model: "chosen", effort: "high", fast: true });
  h.runs[1]!.emit({ type: "turn.failed", code: "unknown" });
  h.runs[1]!.exited();
  h.models.accepts.mockReturnValue(changed);
  h.models.fast.mockReturnValue(false);
  const refusal = await h.request(true, "send", { conversationId: id, text });
  expect(refusal).toMatchObject({ error: "continuation_review_required", continuation: { context } });
  const continuation = (refusal as { continuation: { token: string; context: string } }).continuation;
  const picks = changed ? { model: "other", effort: "low", fast: false } : {};
  expect(await h.request(true, "send", { conversationId: id, text, continuation, ...picks })).toBeUndefined();
  expect(h.runs[2]?.input).toMatchObject({ sessionId: "session-2", model: changed ? "other" : "chosen", effort: changed ? "low" : "high" });
  expect(h.runs[2]?.input.fast).toBeUndefined();
  expect(h.store.list()[0]).toMatchObject({ model: changed ? "other" : "chosen", effort: changed ? "low" : "high" });
  expect(h.store.list()[0]?.fast).toBe(changed ? undefined : true);
});

it("uses the new account's defaults when none of the previous model picks apply", async () => {
  const h = fixture(), id = await h.started();
  h.switchLogin("account-b");
  h.models.accepts.mockReturnValue(true);
  h.models.fast.mockReturnValue(true);
  await continueWith(h, id, context, { model: "chosen", effort: "high", fast: true });
  h.runs[1]!.emit({ type: "turn.done" }); h.runs[1]!.exited();
  h.switchLogin("account-c", "login-c");
  h.models.accepts.mockReturnValue(false);
  h.models.fast.mockReturnValue(false);
  const { token } = await h.offer(id);
  expect(await h.request(true, "send", { conversationId: id, text, continuation: { token, context }, model: "chosen" })).toEqual({ error: "bad_request" });
  expect(await h.request(true, "send", { conversationId: id, text, continuation: { token, context } })).toBeUndefined();
  expect(h.runs[2]?.input.sessionId).toBeUndefined();
  expect(h.store.list()[0]?.model).toBeUndefined();
  expect(h.store.list()[0]?.effort).toBeUndefined();
  expect(h.store.list()[0]?.fast).toBeUndefined();
});

it("validates Claude's default alias against the current account's default model", async () => {
  const h = fixture(false, "claude"), id = await h.started();
  h.switchLogin("account-b");
  h.models.accepts.mockImplementation((_root, _provider, model, effort) => model === undefined && effort === "high");
  h.models.fast.mockReturnValue(true);
  await continueWith(h, id, context, { model: "default", effort: "high", fast: true });
  expect(h.runs[1]?.input).toMatchObject({ model: "default", effort: "high", fast: true });
});

it.each(["reuse", "wait", "expired"] as const)("protects Claude background work during a same-session review (%s)", async state => {
  const h = fixture(true, "claude"), id = await h.started();
  h.switchLogin("account-b");
  await continueWith(h, id);
  const rebound = h.runs[1]!;
  expect(await h.request(true, "queue", { conversationId: id, text: "Unrelated queued work" })).toHaveProperty("itemId");
  rebound.emit({ type: "message.delta", messageId: "started", text: "I started the work" });
  rebound.emit({ type: "turn.failed", code: "rate_limited", detail: "Hit your usage limit" });
  rebound.exited();
  await vi.waitFor(() => expect(h.service.scheduled(id).map(item => item.text)).toEqual(["Unrelated queued work"]));
  h.afterReset();
  await vi.waitFor(() => expect(h.runs[2]?.send).toHaveBeenCalledOnce());
  const background = h.runs[2]!;
  background.inputOpen.mockReturnValue(true);
  background.hold.mockReturnValue(true);
  background.emit({ type: "turn.done" });
  background.input.backgroundChanged?.(true);
  expect(h.service.list("/repo")[0]).toHaveProperty("background");
  const refusal = await h.request(true, "send", { conversationId: id, text });
  expect(refusal).toMatchObject({ error: "continuation_review_required", continuation: { context } });
  const { token } = (refusal as { continuation: { token: string } }).continuation;
  const confirmed = { conversationId: id, text, continuation: { token, context: "Edited excerpt" } };
  if (state === "expired") {
    const turn = h.service.read(id).events.reverse().find(event => event.type === "turn.started")!;
    h.store.append(id, turn.turnId, { type: "activity", kind: "read", summary: "Background work changed the history" });
  }
  // An explicit model change cannot go into the process running the earlier model.
  h.models.accepts.mockReturnValue(true);
  const request = state === "wait" ? { ...confirmed, model: "other" } : confirmed;
  expect(await h.request(true, "send", request)).toEqual(state === "reuse" ? undefined : { error: state === "wait" ? "continuation_waiting" : "stale" });
  expect(background.end).not.toHaveBeenCalled();
  expect(h.runs).toHaveLength(3);
  expect(h.service.scheduled(id)).toEqual([]);
  expect(h.service.list("/repo")[0]?.queued).toBe(0);
  expect(background.send.mock.calls).toHaveLength(state === "reuse" ? 2 : 1);
  if (state === "reuse") expect(background.send.mock.lastCall?.[0]).toContain("Edited excerpt");
  if (state === "wait") {
    background.exited();
    expect(await h.request(true, "send", request)).toBeUndefined();
    expect(h.runs[3]?.input).toMatchObject({ sessionId: "session-2", model: "other" });
    expect(h.runs[3]?.send.mock.lastCall?.[0]).toContain("Edited excerpt");
  }
});
