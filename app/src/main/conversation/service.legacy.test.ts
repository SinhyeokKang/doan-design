import { afterEach, describe, expect, it, vi } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takesTurns } from "../agentAuth/types";
import { DraftStore } from "./drafts";
import { doanOwner } from "./owner.fixture";
import { ConversationService, type OpenRunner, type Prepare } from "./service";
import { ConversationStore, type ConversationMetadata } from "./store";

// A conversation that ran on the person's own Claude Code or Codex setup is read-only: every way a message could reach
// it is refused session_unavailable before a reservation or working state, as a retired provider's conversation is.
const dirs: string[] = []; afterEach(() => { vi.restoreAllMocks(); dirs.splice(0).forEach(d => rmSync(d, { recursive: true, force: true })); });
const canvas = { path: ".doan/canvases/a.html" };
const legacy = (id = "legacy"): ConversationMetadata => ({
  conversationId: id, root: "/repo", canvas, title: "Terminal conversation", owner: { kind: "legacy-external" },
  session: { runtime: "claude", origin: "resumed", sessionId: "terminal-session", configDir: "/Users/me/.claude", cwd: "/repo" },
});
const file = { name: "f.png", size: 1, kind: "image" as const, path: "/Users/me/f.png" };
function fixture(dir = mkdtempSync(join(tmpdir(), "doan-legacy-"))) {
  if (!dirs.includes(dir)) dirs.push(dir);
  const store = new ConversationStore(dir), drafts = new DraftStore(join(dir, "conversations"));
  const open = vi.fn<OpenRunner>(async input => ({ sessionId: input.sessionId ?? "s1", send: vi.fn(async () => {}), answer: () => false, stop: vi.fn(async () => {}), close: vi.fn(async () => {}) }));
  const prepare = vi.fn<Prepare>(async (_request, stored) => ({ runtime: "claude" as const, owner: doanOwner("claude"), configDir: "/profile", cwd: "/repo", command: "/fake", env: {}, ...(stored ? { sessionId: stored.session.sessionId } : {}) }));
  const restart = () => new ConversationService(store, prepare, open, () => {}, undefined, 10_000, () => [canvas], undefined, { drafts: new DraftStore(join(dir, "conversations")) });
  return { dir, store, drafts, open, prepare, restart, draftsFile: join(dir, "conversations", "drafts.json") };
}

describe("takesTurns", () => {
  it("takes turns only on a Doan connection of a current provider", () => {
    expect(takesTurns(doanOwner("claude"))).toBe(true);
    expect(takesTurns(doanOwner("grok"))).toBe(true);
    expect(takesTurns({ kind: "legacy-external" })).toBe(false);
    expect(takesTurns({ kind: "doan", provider: "cursor", connectionId: "old", accountId: null, workspaceId: null, profile: "cursor" })).toBe(false);
  });
});

describe("a legacy external conversation", () => {
  function seeded() {
    const h = fixture(), id = "legacy";
    h.store.save([legacy(id)]);
    for (const body of [{ type: "user.message" as const, text: "From the terminal", anchors: [] }, { type: "turn.started" as const }, { type: "turn.done" as const }]) h.store.append(id, "t", body);
    h.drafts.add(id, { itemId: "q-old", text: "Waiting message", anchors: [], attachments: [file] });
    return { ...h, id, service: h.restart() };
  }
  it("refuses a send, queue, Send now, queue behind, scheduled send and the send target before any turn or preparation", async () => {
    const h = seeded(), before = readFileSync(h.draftsFile, "utf8");
    const item = { text: "Continue", anchors: [] };
    expect(() => h.service.sendTarget(h.id)).toThrow("session_unavailable");
    await expect(h.service.send(h.id, "Continue", [])).rejects.toThrow("session_unavailable");
    expect(() => h.service.queue(h.id, item)).toThrow("session_unavailable");
    await expect(h.service.sendNow(h.id, "q-old")).rejects.toThrow("session_unavailable");
    expect(() => h.service.queueBehind(h.id, item, {}, { fresh: true })).toThrow("session_unavailable");
    expect(() => h.service.schedule(h.id, item)).toThrow("session_unavailable");
    expect(h.service.scheduling(h.id)).toBe(false);
    expect(h.prepare).not.toHaveBeenCalled(); expect(h.open).not.toHaveBeenCalled();
    expect(h.service.liveTurns().has(h.id)).toBe(false);
    expect(h.service.list("/repo")[0]).toMatchObject({ conversationId: h.id, owner: "legacy-external", working: false, phase: "ended" });
    expect(readFileSync(h.draftsFile, "utf8")).toBe(before);
    // Its session was never reserved: a Doan conversation on the same session starts.
    h.prepare.mockResolvedValueOnce({ runtime: "claude", owner: doanOwner("claude"), configDir: "/Users/me/.claude", cwd: "/repo", sessionId: "terminal-session", command: "/fake", env: {} });
    await expect(h.service.start({ root: "/repo", mode: "new", runtime: "claude", canvas: { path: ".doan/canvases/b.html" }, text: "hello", anchors: [] })).resolves.toHaveProperty("conversationId");
  });
  // POSTMORTEM 2026-12-02 'Opening retired Cursor history consumed its saved draft'.
  it("keeps its draft byte for byte across open and restart, and deletes it with the conversation", () => {
    const h = seeded();
    const opened = h.service;
    expect(opened.list("/repo")[0]).toMatchObject({ conversationId: h.id, returnedDraft: true });
    const before = readFileSync(h.draftsFile, "utf8");
    expect(opened.takeDraft(h.id)).toBeNull();
    expect(readFileSync(h.draftsFile, "utf8")).toBe(before);
    const reopened = h.restart();
    expect(reopened.takeDraft(h.id)).toBeNull();
    expect(readFileSync(h.draftsFile, "utf8")).toBe(before);
    expect(new DraftStore(join(h.dir, "conversations")).returned(h.id)).toEqual({ text: "Waiting message", anchors: [], attachments: [file], reason: "restarted" });
    reopened.delete(h.id);
    expect(new DraftStore(join(h.dir, "conversations")).returned(h.id)).toBeUndefined();
    expect(reopened.list("/repo")).toEqual([]);
  });
});

// A legacy owner must keep reading: one entry the index refused would hide every conversation (store.ts).
describe.each([
  ["index-v1.json", ["legacy-1", "legacy-2"], []],
  ["index-v3.json", ["legacy-1"], ["doan-1", "home-1"]],
])("the conversations of %s", (name, legacyIds, doanIds) => {
  it("all list, and only the legacy external ones refuse a send", () => {
    const dir = mkdtempSync(join(tmpdir(), "doan-legacy-index-")); dirs.push(dir);
    mkdirSync(join(dir, "conversations"), { mode: 0o700 });
    copyFileSync(join(__dirname, "fixtures", name), join(dir, "conversations", "index.json"));
    const h = fixture(dir), service = h.restart();
    const listed = h.store.list();
    expect(listed.map(m => m.conversationId).sort()).toEqual([...legacyIds, ...doanIds].sort());
    for (const id of legacyIds) {
      expect(listed.find(m => m.conversationId === id)?.owner).toEqual({ kind: "legacy-external" });
      expect(() => service.sendTarget(id)).toThrow("session_unavailable");
    }
    for (const id of doanIds) expect(service.sendTarget(id)).toMatchObject({ root: "/repo" });
  });
});
