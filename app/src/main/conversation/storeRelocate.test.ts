import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationStore, relocateEntries, type ConversationMetadata } from "./store";
const hooks = vi.hoisted(() => ({ failRename: "" }));
vi.mock("node:fs", async original => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, renameSync: (from: import("node:fs").PathLike, to: import("node:fs").PathLike) => {
    if (hooks.failRename && String(to).endsWith(hooks.failRename)) { hooks.failRename = ""; throw Object.assign(new Error("EIO"), { code: "EIO" }); }
    return fs.renameSync(from, to);
  } };
});

const dirs: string[] = [];
afterEach(() => { hooks.failRename = ""; dirs.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })); });
function seed(files: Record<string, string>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "doan-relocate-"))); dirs.push(root);
  const directory = join(root, "conversations"); mkdirSync(directory, { mode: 0o700 });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
  return { root, directory, index: join(directory, "index.json") };
}
const meta = (id: string, root: string, cwd = root, canvas?: string): ConversationMetadata => ({ conversationId: id, root, title: id, ...(canvas ? { canvas: { path: canvas } } : {}),
  owner: { kind: "legacy-external" }, session: { runtime: "claude", origin: "new", sessionId: id, configDir: "/profile", cwd } });
const index = (...entries: ConversationMetadata[]) => JSON.stringify({ v: 3, conversations: entries });
const line = (id: string, seq: number) => JSON.stringify({ type: "turn.done", v: 1, conversationId: id, turnId: "t", seq, at: "2026-12-04T00:00:00.000Z" }) + "\n";

describe("relocateEntries", () => {
  it("moves the old root's conversations, project and canvas alike, to the new root", () => {
    const moved = relocateEntries([meta("p", "/code/old"), meta("c", "/code/old", "/code/old", ".doan/canvases/a.html")], "/code/old", "/code/new");
    expect(moved).toEqual([meta("p", "/code/new"), meta("c", "/code/new", "/code/new", ".doan/canvases/a.html")]);
  });
  it("moves a session cwd inside the old root to the same place under the new root", () => {
    expect(relocateEntries([meta("a", "/code/old", "/code/old/web")], "/code/old", "/code/new")).toEqual([meta("a", "/code/new", "/code/new/web")]);
  });
  it("keeps a session cwd that is not the old root or inside it", () => {
    expect(relocateEntries([meta("a", "/code/old", "/elsewhere")], "/code/old", "/code/new")).toEqual([meta("a", "/code/new", "/elsewhere")]);
    // A sibling sharing the old root's prefix is not inside it.
    expect(relocateEntries([meta("b", "/code/old", "/code/older")], "/code/old", "/code/new")).toEqual([meta("b", "/code/new", "/code/older")]);
  });
  it("leaves every other root's conversations as they were, a prefix sibling included", () => {
    const others = [meta("x", "/code/other"), meta("y", "/code/older"), meta("z", "/code/old/nested")];
    expect(relocateEntries([...others, meta("a", "/code/old")], "/code/old", "/code/new")).toEqual([...others, meta("a", "/code/new")]);
  });
  it("is null when the old root has no conversations or the roots are the same", () => {
    expect(relocateEntries([meta("x", "/code/other")], "/code/old", "/code/new")).toBeNull();
    expect(relocateEntries([meta("a", "/code/old")], "/code/old", "/code/old")).toBeNull();
  });
  it("keeps conversations already under the new root beside the moved ones", () => {
    expect(relocateEntries([meta("n", "/code/new"), meta("a", "/code/old")], "/code/old", "/code/new")).toEqual([meta("n", "/code/new"), meta("a", "/code/new")]);
  });
});

describe("ConversationStore.relocate", () => {
  it("rewrites the index so the history reads under the new root, and leaves the histories and other roots alone", () => {
    const f = seed({ "index.json": index(meta("a", "/code/old"), meta("x", "/code/other")), "a.jsonl": line("a", 1), "x.jsonl": line("x", 1) });
    const store = new ConversationStore(f.root);
    expect(store.relocate("/code/old", "/code/new")).toBe(1);
    expect(store.list()).toEqual([meta("a", "/code/new"), meta("x", "/code/other")]);
    expect(store.read("a")).toEqual([JSON.parse(line("a", 1))]);
    expect(JSON.parse(readFileSync(f.index, "utf8"))).toEqual({ v: 3, conversations: [meta("a", "/code/new"), meta("x", "/code/other")] });
  });
  it("throws when the index cannot be written, keeping every entry and history, and a retry then moves them", () => {
    const text = index(meta("a", "/code/old"), meta("x", "/code/other"));
    const f = seed({ "index.json": text, "a.jsonl": line("a", 1), "x.jsonl": line("x", 1) });
    const store = new ConversationStore(f.root);
    hooks.failRename = "index.json";
    expect(() => store.relocate("/code/old", "/code/new")).toThrow("EIO");
    expect(readFileSync(f.index, "utf8")).toBe(text);
    expect(store.relocate("/code/old", "/code/new")).toBe(1);
    expect(store.list()).toEqual([meta("a", "/code/new"), meta("x", "/code/other")]);
    expect(store.read("a")).toEqual([JSON.parse(line("a", 1))]);
    expect(store.read("x")).toEqual([JSON.parse(line("x", 1))]);
  });
  it("writes nothing when the old root has no conversations", () => {
    const text = index(meta("x", "/code/other"));
    const f = seed({ "index.json": text });
    expect(new ConversationStore(f.root).relocate("/code/old", "/code/new")).toBe(0);
    expect(readFileSync(f.index, "utf8")).toBe(text);
  });
});
