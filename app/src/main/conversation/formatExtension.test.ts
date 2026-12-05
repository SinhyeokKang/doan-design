import { afterEach, describe, expect, it, vi } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ConversationStore } from "./store";
import { DraftStore } from "./drafts";
import { MAX_ATTACHMENTS } from "../attachments";

// The history and drafts.json extensions agent messages and agent stops write (ARCHITECTURE 'Device-local storage'):
// an agent message's anchors (history), an agent row's anchors and attachments (drafts.json) and interrupted's `by`.
const FIXTURE = fileURLToPath(new URL("./fixtures/format-extension/", import.meta.url));
const EXTENDED = "aaaaaaaa-1111-4111-8111-111111111111", PLAIN = "bbbbbbbb-2222-4222-8222-222222222222";
const A = "dddddddd-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "eeeeeeee-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); roots.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })); });
function seeded(): { userData: string; conversations: string } {
  const userData = realpathSync(mkdtempSync(join(tmpdir(), "doan-format-"))); roots.push(userData);
  const conversations = join(userData, "conversations"); mkdirSync(conversations, { mode: 0o700 });
  for (const name of readdirSync(FIXTURE)) copyFileSync(join(FIXTURE, name), join(conversations, name));
  return { userData, conversations };
}
const anchor = { element: { selector: "#hero", doanId: "hero", text: "Hero" } };
const image = { name: "a.png", size: 3, kind: "image" as const, path: "/repo/a.png" };

describe("format extension fixtures", () => {
  it("this build reads both histories, the agent message's anchor and the agent stop's by", () => {
    const store = new ConversationStore(seeded().userData);
    expect(store.list().map(row => row.conversationId)).toEqual([EXTENDED, PLAIN]);
    const extended = store.read(EXTENDED);
    expect(extended.find(event => event.type === "user.message" && event.origin)).toMatchObject({ anchors: [anchor], attachments: [image] });
    expect(extended.at(-1)).toMatchObject({ type: "interrupted", reason: "user", by: PLAIN });
    expect(store.read(PLAIN).at(-1)).toEqual(expect.objectContaining({ type: "interrupted", reason: "user" }));
    expect(store.read(PLAIN).at(-1)).not.toHaveProperty("by");
  });

  it("this build reads conversation A's agent row with its anchor and attachment, A's person rows, B and the start draft", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const drafts = new DraftStore(seeded().conversations);
    const a = drafts.inspect(A);
    // A start turns the person's rows left queued into the returned draft; the agent row stays queued as it was.
    expect(a.queued).toEqual([expect.objectContaining({ itemId: "agent-1", anchors: [anchor], attachments: [image] })]);
    expect(a.draft?.text).toContain("Earlier draft");
    expect(a.draft?.text).toContain("Also the footer");
    expect(drafts.inspect(B).draft?.text).toContain("B draft");
    expect(drafts.inspectStart("/repo", { path: ".doan/canvases/c.html" })?.text).toBe("Start draft");
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe("interrupted's by", () => {
  const line = (id: string, payload: Record<string, unknown>) => JSON.stringify({ ...payload, v: 1, conversationId: id, turnId: "cccccccc-0003-4003-8003-000000000003", seq: 1, at: "2026-12-05T00:00:00.000Z" }) + "\n";
  function storeWith(payload: Record<string, unknown>): ConversationStore {
    const { userData, conversations } = seeded();
    writeFileSync(join(conversations, `${PLAIN}.jsonl`), line(PLAIN, payload));
    return new ConversationStore(userData);
  }
  it("accepts a stopping conversation's id and no by at all", () => {
    expect(storeWith({ type: "interrupted", reason: "user", by: EXTENDED }).read(PLAIN)).toHaveLength(1);
    expect(storeWith({ type: "interrupted", reason: "user" }).read(PLAIN)).toHaveLength(1);
  });
  it.each([["a number", 5], ["an empty string", ""], ["an overlong id", "x".repeat(513)], ["an object", { id: EXTENDED }]])("rejects %s", (_name, by) => {
    expect(() => storeWith({ type: "interrupted", reason: "user", by }).read(PLAIN)).toThrow();
  });
  it("writes by only through the same check", () => {
    const store = new ConversationStore(seeded().userData);
    expect(() => store.appendAll(PLAIN, "cccccccc-0004-4004-8004-000000000004", [{ type: "interrupted", reason: "user", by: EXTENDED }])).not.toThrow();
    expect(() => store.appendAll(PLAIN, "cccccccc-0004-4004-8004-000000000004", [{ type: "interrupted", reason: "user", by: 5 as unknown as string }])).toThrow();
  });
});

describe("drafts agent rows", () => {
  const origin = { kind: "handoff" as const, conversationId: B, via: "send" as const, chain: [B] };
  it("takes an agent row's anchors and attachments within the attachment limit", () => {
    const drafts = new DraftStore(seeded().conversations);
    vi.spyOn(console, "error").mockImplementation(() => {});
    drafts.add(B, { itemId: "agent-2", text: "See {{1}}", anchors: [anchor], attachments: [image], origin });
    expect(drafts.inspect(B).queued.at(-1)).toMatchObject({ itemId: "agent-2", anchors: [anchor], attachments: [image] });
    const many = Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, n) => ({ ...image, name: `a${n}.png`, path: `/repo/a${n}.png` }));
    expect(() => drafts.add(B, { itemId: "agent-3", text: "Too many", anchors: [], attachments: many, origin })).toThrow("bad_request");
  });
});
