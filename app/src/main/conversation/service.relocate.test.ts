import { afterEach, expect, it, vi } from "vitest";
import { doanOwner } from "./owner.fixture";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationStore } from "./store";
import { ConversationService, type OpenRunner, type Prepare, type Runner } from "./service";

const paths: string[] = []; afterEach(() => { vi.restoreAllMocks(); paths.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })); });
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "doan-relocate-")); paths.push(dir);
  const store = new ConversationStore(dir);
  let next = 0;
  const open = vi.fn<OpenRunner>(async input => ({ sessionId: input.sessionId!, send: vi.fn(async () => {}), answer: () => false, stop: vi.fn(async () => {}), close: vi.fn(async () => {}) } satisfies Runner));
  // The session's folder is the conversation's root, as prepare's canonical cwd is for a root-level run.
  const prepare = vi.fn<Prepare>(async (request, stored) => ({ runtime: "codex" as const, owner: doanOwner("codex"), configDir: "/profile", cwd: stored?.session.cwd ?? request.root, sessionId: stored?.session.sessionId ?? `s-${++next}`, command: "/fake", env: {} }));
  const listChanged = vi.fn<(root: string) => void>();
  const service = new ConversationService(store, prepare, open, () => {}, undefined, undefined, undefined, listChanged);
  return { service, store, prepare, open, listChanged };
}
const start = (root: string, canvas?: string) => ({ root, mode: "new" as const, runtime: "codex" as const, ...(canvas ? { canvas: { path: canvas } } : {}), text: "hello", anchors: [] });

it("shows the old root's conversations with their history at the located root, and no other root's", async () => {
  const h = fixture();
  const moved = (await h.service.start(start("/code/old"))).conversationId;
  const canvas = (await h.service.start(start("/code/old", ".doan/canvases/a.html"))).conversationId;
  const other = (await h.service.start(start("/code/other"))).conversationId;
  for (const id of [moved, canvas, other]) h.service.receive(id, { type: "turn.done" });
  const history = h.service.read(moved).events;
  h.listChanged.mockClear();
  h.service.relocate("/code/old", "/code/new");
  expect(h.service.list("/code/old")).toEqual([]);
  expect(h.service.list("/code/new").map(row => row.conversationId).sort()).toEqual([moved, canvas].sort());
  expect(h.service.read(moved).events).toEqual(history);
  expect(h.service.list("/code/other").map(row => row.conversationId)).toEqual([other]);
  expect(h.listChanged).toHaveBeenCalledWith("/code/new");
});

it("prepares a follow-up send after Locate at the located root and folder, resuming the same session", async () => {
  const h = fixture();
  const id = (await h.service.start(start("/code/old"))).conversationId;
  h.service.receive(id, { type: "turn.done" });
  await h.service.interrupt(id);
  h.service.relocate("/code/old", "/code/new");
  h.prepare.mockClear();
  await h.service.send(id, "again", []);
  const [request, stored] = h.prepare.mock.calls[0]!;
  expect(request.root).toBe("/code/new");
  expect(stored?.root).toBe("/code/new");
  expect(stored?.session).toMatchObject({ cwd: "/code/new", sessionId: "s-1" });
});

it("changes nothing when the old root has no conversations", async () => {
  const h = fixture();
  const other = (await h.service.start(start("/code/other"))).conversationId;
  h.listChanged.mockClear();
  h.service.relocate("/code/old", "/code/new");
  expect(h.service.list("/code/other").map(row => row.conversationId)).toEqual([other]);
  expect(h.listChanged).not.toHaveBeenCalled();
});
