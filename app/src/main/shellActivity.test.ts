import { afterEach, describe, expect, it, vi } from "vitest";
import { appendFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONVERSATION_HISTORY_BYTES } from "./conversation/io";
import { ConversationStore, type ConversationMetadata } from "./conversation/store";
import type { ConversationEvent } from "./conversation/types";
import { cachedActivity, latestActivity, parseActivityRoots, pruneActivityCache, readShellActivity, type ActivityCache } from "./shellActivity";
const directories: string[] = [];
afterEach(() => { for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true }); });
const entry = (id: string, root: string): ConversationMetadata => ({ conversationId: id, root, title: "test", owner: { kind: "legacy-external" }, session: { runtime: "codex", origin: "newDesign", sessionId: "session", cwd: root, configDir: "/config" } });
function fixture() {
  const path = mkdtempSync(join(tmpdir(), "shell-activity-")); directories.push(path);
  const store = new ConversationStore(path);
  store.save([entry("one", "/a")]);
  return { path, store };
}
const FIRST = "2026-01-01T00:00:00.000Z", LATER = "2026-01-02T00:00:00.000Z", LATEST = "2026-01-03T00:00:00.000Z";
const line = (id: string, seq: number, at: string) => JSON.stringify({ v: 1, conversationId: id, turnId: "turn", seq, at, type: "activity", kind: "read", summary: "s" }) + "\n";
// Two conversations in two roots, each with one activity, and a count of whole-history reads.
function histories() {
  const { path, store } = fixture();
  store.save([entry("one", "/a"), entry("two", "/b")]);
  const file = (id: string) => join(path, "conversations", `${id}.jsonl`);
  writeFileSync(file("one"), line("one", 1, FIRST));
  writeFileSync(file("two"), line("two", 1, FIRST));
  const reads = vi.spyOn(store, "readRequired"), cache: ActivityCache = new Map();
  // Reads with the kept cache, then holds the answer to what the same state answers without one.
  const request = (roots = ["/a", "/b"]) => {
    reads.mockClear();
    const answer = readShellActivity(store, roots, cache);
    const read = reads.mock.calls.map(call => call[0]);
    expect(answer).toEqual(readShellActivity(store, roots, new Map()));
    return { answer, read };
  };
  return { path, store, cache, file, request };
}
const known = (root: string, at: string) => ({ root, at: Date.parse(at), incomplete: false });
const unreadable = (root: string) => ({ root, incomplete: true });

it("accepts only a dense unique subset of registered roots", () => {
  expect(parseActivityRoots({ roots: ["/a"] }, ["/a"])).toEqual(["/a"]);
  for (const roots of [["/bad"], ["/a", "/a"], Array(1), [1]]) expect(parseActivityRoots({ roots }, ["/a"])).toBeNull();
});
it("distinguishes missing referenced history from normal empty history", () => {
  const { path, store } = fixture();
  expect(readShellActivity(store, ["/a", "/b"], new Map())).toEqual([{ root: "/a", incomplete: true }, { root: "/b", incomplete: false }]);
  writeFileSync(join(path, "conversations/one.jsonl"), "");
  expect(readShellActivity(store, ["/a"], new Map())).toEqual([{ root: "/a", incomplete: false }]);
});
it("uses only activity timestamps, retains known maxima on source failure, and exposes no text", () => {
  const { path, store } = fixture(), cache: ActivityCache = new Map();
  store.append("one", "turn", { type: "activity", kind: "read", summary: "private" });
  const at = Date.parse(store.read("one")[0]!.at);
  store.append("one", "turn", { type: "message.done", messageId: "message", text: "private" });
  expect(readShellActivity(store, ["/a"], cache)).toEqual([{ root: "/a", at, incomplete: false }]);
  writeFileSync(join(path, "conversations/index.json"), "broken");
  expect(readShellActivity(store, ["/a"], cache)).toEqual([{ root: "/a", incomplete: true }]);
});

const activity = (at: string) => ({ type: "activity", at }) as ConversationEvent;
describe("latestActivity", () => {
  it("answers the latest activity time, whatever the order", () => {
    expect(latestActivity([activity(FIRST), activity(LATEST), activity(LATER)])).toBe(Date.parse(LATEST));
  });
  it("answers nothing for an empty history or one without activity", () => {
    expect(latestActivity([])).toBeUndefined();
    expect(latestActivity([{ type: "turn.done", at: FIRST } as ConversationEvent])).toBeUndefined();
  });
  it("ignores other event kinds and times that are unreadable or before 1970", () => {
    expect(latestActivity([activity("not a time"), activity("1969-12-31T23:59:59.000Z")])).toBeUndefined();
    expect(latestActivity([activity(FIRST), { type: "turn.done", at: LATEST } as ConversationEvent, activity("not a time")])).toBe(Date.parse(FIRST));
    expect(latestActivity([activity("1970-01-01T00:00:00.000Z")])).toBe(0);
  });
});

describe("cachedActivity", () => {
  it("reads the version before the history, so a change in between is read again", () => {
    const calls: string[] = [];
    cachedActivity(new Map(), "one", () => { calls.push("version"); return "v1"; }, () => { calls.push("read"); return []; });
    expect(calls).toEqual(["version", "read"]);
  });
  it("reads once while the version holds and again when it changes", () => {
    const cache: ActivityCache = new Map(), read = vi.fn(() => [activity(FIRST)]);
    expect(cachedActivity(cache, "one", () => "v1", read)).toBe(Date.parse(FIRST));
    expect(cachedActivity(cache, "one", () => "v1", read)).toBe(Date.parse(FIRST));
    expect(read).toHaveBeenCalledTimes(1);
    expect(cachedActivity(cache, "one", () => "v2", () => [activity(LATER)])).toBe(Date.parse(LATER));
    expect(cachedActivity(cache, "one", () => "v2", read)).toBe(Date.parse(LATER));
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("keeps a history without activity cached", () => {
    const cache: ActivityCache = new Map(), read = vi.fn(() => []);
    expect(cachedActivity(cache, "one", () => "v1", read)).toBeUndefined();
    expect(cachedActivity(cache, "one", () => "v1", read)).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
  });
  it.each(["version", "read"])("forgets the conversation and passes the error on when the %s fails", failing => {
    const cache: ActivityCache = new Map(), error = new Error("gone");
    cachedActivity(cache, "one", () => "v1", () => [activity(FIRST)]);
    expect(() => cachedActivity(cache, "one", () => { if (failing === "version") throw error; return "v2"; }, () => { throw error; })).toThrow(error);
    expect(cache.has("one")).toBe(false);
    const read = vi.fn(() => [activity(FIRST)]);
    expect(cachedActivity(cache, "one", () => "v1", read)).toBe(Date.parse(FIRST));
    expect(read).toHaveBeenCalledTimes(1);
  });
});

it("pruneActivityCache drops only conversations the index no longer holds", () => {
  const cache: ActivityCache = new Map([["one", { version: "v", at: 1 }], ["two", { version: "v", at: undefined }]]);
  pruneActivityCache(cache, ["two", "three"]);
  expect([...cache.keys()]).toEqual(["two"]);
  pruneActivityCache(cache, []);
  expect(cache.size).toBe(0);
});

describe("repeated shell activity requests", () => {
  it("reads every history once, then none while they are unchanged", () => {
    const { request } = histories();
    const first = request();
    expect(first.read).toEqual(["one", "two"]);
    expect(first.answer).toEqual([known("/a", FIRST), known("/b", FIRST)]);
    expect(request()).toEqual({ answer: first.answer, read: [] });
  });

  it("reads only the history the app appended to", () => {
    const { store, request } = histories();
    request();
    const saved = store.append("one", "turn", { type: "activity", kind: "edit", summary: "s" });
    expect(request()).toEqual({ answer: [known("/a", saved.at), known("/b", FIRST)], read: ["one"] });
  });

  it("reads a history again after its content is replaced", () => {
    const { file, request } = histories();
    request();
    writeFileSync(file("one"), line("one", 1, FIRST) + line("one", 2, LATER));
    expect(request()).toEqual({ answer: [known("/a", LATER), known("/b", FIRST)], read: ["one"] });
  });

  it.each(["in place", "by rename"])("reads a same-size change with a restored mtime made %s", how => {
    const { path, file, request } = histories(), kept = new Date("2026-02-01T00:00:00.000Z");
    utimesSync(file("one"), kept, kept);
    request();
    const before = statSync(file("one"), { bigint: true });
    const target = how === "in place" ? file("one") : join(path, "conversations", "replacement");
    writeFileSync(target, line("one", 1, LATER));
    utimesSync(target, kept, kept);
    if (how === "by rename") renameSync(target, file("one"));
    const after = statSync(file("one"), { bigint: true });
    expect([after.size, after.mtimeNs]).toEqual([before.size, before.mtimeNs]);
    expect(request()).toEqual({ answer: [known("/a", LATER), known("/b", FIRST)], read: ["one"] });
  });

  it.each(["a symbolic link", "over the size limit", "deleted"])("answers incomplete, not the cached time, for a history that became %s", how => {
    const { path, file, cache, request } = histories();
    request();
    if (how === "over the size limit") truncateSync(file("one"), CONVERSATION_HISTORY_BYTES + 1);
    else if (how === "a symbolic link") { const moved = join(path, "moved.jsonl"); renameSync(file("one"), moved); symlinkSync(moved, file("one")); }
    else rmSync(file("one"));
    expect(request().answer).toEqual([unreadable("/a"), known("/b", FIRST)]);
    expect(cache.has("one")).toBe(false);
  });

  it("answers incomplete while a history is damaged and reads it again once repaired", () => {
    const { file, cache, request } = histories(), sound = readFileSync(file("one"), "utf8");
    request();
    writeFileSync(file("one"), sound + "torn");
    expect(request()).toEqual({ answer: [unreadable("/a"), known("/b", FIRST)], read: ["one"] });
    expect(cache.has("one")).toBe(false);
    expect(request().read).toEqual(["one"]);
    writeFileSync(file("one"), sound);
    expect(request()).toEqual({ answer: [known("/a", FIRST), known("/b", FIRST)], read: ["one"] });
    expect(request().read).toEqual([]);
  });

  it("keeps the other conversations' latest time in a root with an unreadable one", () => {
    const { store, file, request } = histories();
    store.save([entry("one", "/a"), entry("two", "/a")]);
    writeFileSync(file("two"), line("two", 1, LATER));
    request(["/a"]);
    writeFileSync(file("one"), "torn");
    expect(request(["/a"])).toEqual({ answer: [{ root: "/a", at: Date.parse(LATER), incomplete: true }], read: ["one"] });
  });

  // A binding interrupted before its index write: recovery cuts the history back to the recorded size.
  function interrupted(h: ReturnType<typeof histories>, ino: number) {
    const stat = lstatSync(h.file("one"));
    appendFileSync(h.file("one"), line("one", 2, LATER));
    h.request();
    writeFileSync(join(h.path, "conversations", "start-undo.json"), JSON.stringify({ v: 1, kind: "bind", id: "one", canvas: { path: ".doan/canvases/a.html" }, replaced: [], previous: [{ id: "one", size: stat.size, ino: ino || stat.ino, dev: stat.dev }] }));
  }

  it("reads a history again after recovery rewrites it", () => {
    const h = histories();
    interrupted(h, 0);
    expect(h.request()).toEqual({ answer: [known("/a", FIRST), known("/b", FIRST)], read: ["one"] });
  });

  it("answers incomplete while recovery fails and keeps the cache", () => {
    const h = histories();
    interrupted(h, 1);
    expect(h.request()).toEqual({ answer: [unreadable("/a"), unreadable("/b")], read: [] });
    rmSync(join(h.path, "conversations", "start-undo.json"));
    expect(h.request()).toEqual({ answer: [known("/a", LATER), known("/b", FIRST)], read: [] });
  });

  it("answers incomplete while the index is unreadable and keeps the cache", () => {
    const { path, request } = histories(), index = join(path, "conversations", "index.json"), sound = readFileSync(index, "utf8");
    request();
    writeFileSync(index, "broken");
    expect(request()).toEqual({ answer: [unreadable("/a"), unreadable("/b")], read: [] });
    writeFileSync(index, sound);
    expect(request()).toEqual({ answer: [known("/a", FIRST), known("/b", FIRST)], read: [] });
  });

  // An earlier CLI may still write sessions.jsonl beside the app's data; the app never reads it.
  it.each([
    ["a later record", (root: string) => JSON.stringify({ v: 1, at: LATEST, root, canvas: { path: ".doan/canvases/a.html" }, hash: "sha256:" + "a".repeat(64), runtime: "claude", sessionId: "s", cwd: root, configDir: "/c" }) + "\n"],
    ["a torn line", () => "{\"v\":1,\"at\":"],
    ["a directory", null],
  ] as const)("answers from the app's histories only, whatever sessions.jsonl holds (%s)", (_name, write) => {
    const { path, request } = histories();
    const before = request();
    if (write) writeFileSync(join(path, "sessions.jsonl"), write("/a") + write("/b"));
    else mkdirSync(join(path, "sessions.jsonl"));
    expect(request()).toEqual({ answer: before.answer, read: [] });
    expect(before.answer).toEqual([known("/a", FIRST), known("/b", FIRST)]);
  });

  it("drops a deleted conversation from the cache, even from a root not asked for", () => {
    const { store, cache, request } = histories();
    request();
    store.delete("one");
    expect(request(["/b"]).answer).toEqual([known("/b", FIRST)]);
    expect([...cache.keys()]).toEqual(["two"]);
    expect(request()).toEqual({ answer: [{ root: "/a", incomplete: false }, known("/b", FIRST)], read: [] });
  });

  it("answers a relocated conversation under its new root without reading it", () => {
    const { store, request } = histories();
    request();
    store.relocate("/a", "/c");
    expect(request(["/a", "/c"])).toEqual({ answer: [{ root: "/a", incomplete: false }, known("/c", FIRST)], read: [] });
  });

  it("reads a root's histories only once it is asked for, and keeps them when it is not", () => {
    const { request } = histories();
    expect(request(["/a"]).read).toEqual(["one"]);
    expect(request().read).toEqual(["two"]);
    expect(request(["/b"]).read).toEqual([]);
    expect(request().read).toEqual([]);
  });

  it("reads nothing for no roots or a root without conversations", () => {
    const { request } = histories();
    expect(request([])).toEqual({ answer: [], read: [] });
    expect(request(["/z"])).toEqual({ answer: [{ root: "/z", incomplete: false }], read: [] });
  });
});
