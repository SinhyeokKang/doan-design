import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { contextRing } from "../../renderer/contextWindow";
import { conversationHandler } from "./ipc";
import { ConversationService, type OpenRunner, type Prepare } from "./service";
import { ConversationStore } from "./store";
import type { EventPayload } from "./types";

const paths: string[] = [];
afterEach(() => paths.splice(0).forEach(path => rmSync(path, { recursive: true, force: true })));

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "doan-continue-"));
  paths.push(dir);
  const store = new ConversationStore(dir);
  const first = { kind: "doan" as const, provider: "codex" as const, connectionId: "login-a", accountId: "account-a", workspaceId: null, profile: "codex" };
  let owner = first;
  const runs: { emit(event: EventPayload): void; exited(): void; send: ReturnType<typeof vi.fn> }[] = [];
  const prepare: Prepare = async (_request, stored) => {
    if (stored && stored.owner.kind === "doan" && stored.owner.connectionId !== owner.connectionId) {
      throw new Error(stored.owner.accountId === owner.accountId ? "sign_in_changed" : "account_changed");
    }
    return { command: "codex", env: {}, runtime: "codex", cwd: "/repo", configDir: `/profiles/${owner.profile}`, owner, ...(stored ? { sessionId: stored.session.sessionId } : {}) };
  };
  const open = vi.fn<OpenRunner>(async (input, emit, exited) => {
    const send = vi.fn(async () => {});
    runs.push({ emit, exited, send });
    return { sessionId: input.sessionId ?? `session-${runs.length}`, send, answer: () => false, stop: async () => exited(), close: async () => exited() };
  });
  const service = new ConversationService(store, prepare, open, () => {});
  service.connectionChanged("codex", owner.connectionId);
  const request = conversationHandler(service, () => [{ kind: "list", path: "/repo" }]);
  const switchLogin = (accountId: string, connectionId = "login-b") => {
    owner = { ...first, connectionId, accountId, profile: `codex-${connectionId}` };
    service.connectionChanged("codex", connectionId);
  };
  const started = async () => {
    const { conversationId } = await service.start({ root: "/repo", mode: "newDesign", runtime: "codex", text: "Build the settings page", anchors: [] });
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
  return { store, request, started, switchLogin, open, runs, offer };
}

it.each(["account-a", "account-b"])("continues the same Doan conversation on a replacement login for %s after confirmation", async account => {
  const h = fixture(), id = await h.started();
  const history = h.store.read(id);
  h.switchLogin(account);

  const preview = await h.offer(id);
  expect(preview.context).toContain("Build the settings page");
  expect(preview.context).not.toContain("private tool output");
  expect(h.open).toHaveBeenCalledTimes(1);
  expect(h.store.read(id)).toEqual(history);

  const continuation = { token: preview.token, context: "Reviewed context about the settings page." };
  const send = { conversationId: id, text: "Add a heading", continuation };
  expect(await h.request(true, "send", send)).toBeUndefined();
  expect(h.store.list()).toMatchObject([{ conversationId: id, owner: { accountId: account, connectionId: "login-b" }, session: { sessionId: "session-2" } }]);
  expect(h.store.read(id).slice(0, history.length)).toEqual(history);
  expect(h.store.read(id).slice(history.length)).toMatchObject([{ type: "user.message", text: send.text }, { type: "turn.started" }]);
  expect(contextRing(h.store.read(id))).toBeNull();
  expect(h.open.mock.calls[1]?.[0].sessionId).toBeUndefined();
  expect(h.runs[1]?.send.mock.calls[0]?.[0]).toContain(continuation.context);
  expect(h.runs[1]?.send.mock.calls[0]?.[0]).not.toContain(preview.context);
  h.runs[1]?.emit({ type: "turn.done" }); h.runs[1]?.exited();

  expect(await h.request(true, "send", send)).toEqual({ error: "stale" });
  expect(await h.request(true, "send", { conversationId: id, text: "Next change" })).toBeUndefined();
  expect(h.open.mock.calls[2]?.[0].sessionId).toBe("session-2");
  expect(h.runs[2]?.send.mock.calls[0]?.[0]).not.toContain(continuation.context);
});

it("sends nothing when the destination sign-in changes while the new session opens", async () => {
  const h = fixture(), id = await h.started();
  const metadata = h.store.list(), history = h.store.read(id);
  h.switchLogin("account-b");
  const continuation = await h.offer(id);
  const open = h.open.getMockImplementation()!;
  h.open.mockImplementationOnce(async (...args) => {
    const runner = await open(...args);
    h.switchLogin("account-c", "login-c");
    return runner;
  });

  expect(await h.request(true, "send", { conversationId: id, text: "Add a heading", continuation })).toEqual({ error: "stale" });
  expect(h.runs[1]?.send).not.toHaveBeenCalled();
  expect(h.store.list()).toEqual(metadata);
  expect(h.store.read(id)).toEqual(history);
});

it("keeps the old session and history when the confirmed login changed again", async () => {
  const h = fixture(), id = await h.started();
  const metadata = h.store.list(), history = h.store.read(id);
  h.switchLogin("account-b");
  const continuation = await h.offer(id);
  h.switchLogin("account-c", "login-c");

  expect(await h.request(true, "send", { conversationId: id, text: "Add a heading", continuation })).toEqual({ error: "stale" });
  expect(h.open).toHaveBeenCalledTimes(1);
  expect(h.store.list()).toEqual(metadata);
  expect(h.store.read(id)).toEqual(history);
});

it("rolls back the new turn when saving its session binding fails", async () => {
  const h = fixture(), id = await h.started();
  const metadata = h.store.list(), history = h.store.read(id);
  h.switchLogin("account-b");
  const continuation = await h.offer(id);
  vi.spyOn(h.store, "save").mockImplementationOnce(() => { throw new Error("disk full"); });

  expect(await h.request(true, "send", { conversationId: id, text: "Add a heading", continuation })).toEqual({ error: "unknown" });
  expect(h.store.list()).toEqual(metadata);
  expect(h.store.read(id)).toEqual(history);
  expect(h.runs[1]?.send).not.toHaveBeenCalled();
});
