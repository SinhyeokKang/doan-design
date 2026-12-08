import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { keychainState } from "../../app/runtime/real-state.ts";
import { changedKeys, judgeRealState, keychainSubjects, keyPath, observeSubjects } from "./real-state.ts";

const START = Date.UTC(2026, 11, 3, 12, 0, 0);
const END = Date.UTC(2026, 11, 3, 12, 5, 0);
const window = { startMs: START, endMs: END };
const HOME = homedir();
const USER_DATA_DIR = join(HOME, "Library/Application Support/doan");

// One `security dump-keychain` block, attributes only (same shape as app/runtime/real-state.test.ts).
const item = (service: string, account: string, modified: string) => `keychain: "/Users/someone/Library/Keychains/login.keychain-db"
class: "genp"
attributes:
    "acct"<blob>="${account}"
    "mdat"<timedate>=0x32303236313230333030303030305A00  "${modified}Z\\000"
    "svce"<blob>="${service}"
`;
const keychainHash = (dump: string) => JSON.stringify(keychainState(dump));
const base = item("Claude Code-credentials", "someone", "20261201000000") + item("doan Safe Storage", "doan Key", "20261201000000");

test("changedKeys lists keys that differ, appear or disappear, in sorted order", () => {
  assert.deepEqual(changedKeys({ a: "1", b: "2", c: "3" }, { a: "1", b: "x", d: "4" }), ["b", "c", "d"]);
  assert.deepEqual(changedKeys({}, {}), []);
});

test("keyPath reads the path a real-state key names, and nothing from a pathless key", () => {
  assert.equal(keyPath("/Users/x/.claude/.credentials.json:kind"), "/Users/x/.claude/.credentials.json");
  assert.equal(keyPath("/Users/x/Library/Application Support/doan/folders.json"), "/Users/x/Library/Application Support/doan/folders.json");
  assert.equal(keyPath("/Users/x/.claude.json:mcpServers.doan"), "/Users/x/.claude.json");
  assert.equal(keyPath("keychain:provider-items"), undefined);
  assert.equal(keyPath("keychain:codex-mcp-accounts"), undefined);
  assert.equal(keyPath(""), undefined);
});

test("identical snapshots pass", () => {
  const state = { "/h/.claude.json:mcpServers": "a", "keychain:provider-items": "b" };
  assert.deepEqual(judgeRealState({ before: state, after: { ...state }, window }), { verdict: "pass", reasons: [] });
});

// postmortem 2026-12-03: a normal token refresh rewrites the credential and moves the item's mdat; it is not a change.
test("a normal token refresh passes: provider credentials compare only presence and kind", () => {
  const refreshed = item("Claude Code-credentials", "someone", "20261203120100") + item("doan Safe Storage", "doan Key", "20261201000000");
  const before = { "keychain:provider-items": keychainHash(base), "/h/.claude/.credentials.json:kind": "file" };
  const after = { "keychain:provider-items": keychainHash(refreshed), "/h/.claude/.credentials.json:kind": "file" };
  assert.deepEqual(judgeRealState({ before, after, window, userAppPid: 4242 }), { verdict: "pass", reasons: [] });
  assert.deepEqual(keychainSubjects(base, refreshed), []);
});

test("a Keychain item created inside the run window fails even while /Applications/Doan.app ran", () => {
  const after = base + item("Claude Code-credentials-0a1b2c3d", "someone", "20261203120200");
  const subjects = keychainSubjects(base, after);
  assert.deepEqual(subjects, [{ keychainItem: "Claude Code-credentials-0a1b2c3d|someone", modifiedMs: Date.UTC(2026, 11, 3, 12, 2, 0) }]);
  const result = judgeRealState({ before: { "keychain:provider-items": keychainHash(base) }, after: { "keychain:provider-items": keychainHash(after) },
    window, userAppPid: 4242, subjects: { "keychain:provider-items": subjects } });
  assert.equal(result.verdict, "fail");
  assert.match(result.reasons.join("\n"), /keychain:provider-items/);
});

test("a Keychain item modified outside the run window is undetermined without a running Doan.app", () => {
  const after = base + item("Claude Code-credentials-0a1b2c3d", "someone", "20261203130000");
  const result = judgeRealState({ before: { "keychain:provider-items": keychainHash(base) }, after: { "keychain:provider-items": keychainHash(after) },
    window, subjects: { "keychain:provider-items": keychainSubjects(base, after) } });
  assert.equal(result.verdict, "undetermined");
  assert.match(result.reasons.join("\n"), /outside the run window/);
});

test("the same Keychain item created inside the run window with no running Doan.app fails", () => {
  const after = base + item("Claude Code-credentials-0a1b2c3d", "someone", "20261203120200");
  const result = judgeRealState({ before: { "keychain:provider-items": keychainHash(base) }, after: { "keychain:provider-items": keychainHash(after) },
    window, subjects: { "keychain:provider-items": keychainSubjects(base, after) } });
  assert.equal(result.verdict, "fail");
});

// design.md 'real-state': no path string is never taken as another process's change.
test("a pathless leak stays FAIL even while a user Doan.app was running", () => {
  const result = judgeRealState({ before: { "keychain:provider-items": "a" }, after: { "keychain:provider-items": "b" }, window, userAppPid: 4242 });
  assert.equal(result.verdict, "fail");
  assert.match(result.reasons.join("\n"), /keychain:provider-items/);
  const empty = judgeRealState({ before: { "keychain:provider-items": "a" }, after: { "keychain:provider-items": "b" }, window, userAppPid: 4242,
    subjects: { "keychain:provider-items": [] } });
  assert.equal(empty.verdict, "fail");
});

test("a disappeared Keychain item has no modification date and fails even with a running Doan.app", () => {
  const after = item("Claude Code-credentials", "someone", "20261201000000");
  const subjects = keychainSubjects(base, after);
  assert.deepEqual(subjects, [{ keychainItem: "doan Safe Storage|doan Key" }]);
  const facts = { before: { k: "a" }, after: { k: "b" }, window, subjects: { k: subjects } };
  assert.equal(judgeRealState(facts).verdict, "fail");
  assert.equal(judgeRealState({ ...facts, userAppPid: 7 }).verdict, "fail");
});

test("a path changed inside the run window fails; outside it is undetermined; at the window edges it counts as inside", () => {
  const key = "/h/Library/Application Support/doan/folders.json";
  const facts = (mtimeMs: number | undefined) => ({ before: { [key]: "a" }, after: { [key]: "b" }, window,
    subjects: { [key]: [mtimeMs === undefined ? { path: keyPath(key)! } : { path: keyPath(key)!, modifiedMs: mtimeMs }] } });
  assert.equal(judgeRealState(facts(START + 1000)).verdict, "fail");
  assert.equal(judgeRealState(facts(START)).verdict, "fail");
  assert.equal(judgeRealState(facts(END)).verdict, "fail");
  assert.equal(judgeRealState(facts(START - 1)).verdict, "undetermined");
  assert.equal(judgeRealState(facts(END + 1)).verdict, "undetermined");
  assert.equal(judgeRealState(facts(undefined)).verdict, "fail");
});

test("a path change without observed subjects falls back to the key's own path; only app userData becomes undetermined while Doan.app runs", () => {
  const appKey = join(USER_DATA_DIR, "ui-state.json");
  assert.equal(judgeRealState({ before: { [appKey]: "a" }, after: { [appKey]: "b" }, window }).verdict, "fail");
  const appUndetermined = judgeRealState({ before: { [appKey]: "a" }, after: { [appKey]: "b" }, window, userAppPid: 9 });
  assert.equal(appUndetermined.verdict, "undetermined");
  assert.match(appUndetermined.reasons.join("\n"), /pid 9/);

  const claudeKey = join(HOME, ".claude.json:mcpServers");
  assert.equal(judgeRealState({ before: { [claudeKey]: "a" }, after: { [claudeKey]: "b" }, window }).verdict, "fail");
  assert.equal(judgeRealState({ before: { [claudeKey]: "a" }, after: { [claudeKey]: "b" }, window, userAppPid: 9 }).verdict, "fail");
});

test("one failing change fails the whole comparison beside undetermined ones", () => {
  const appKey = join(USER_DATA_DIR, "ui-state.json");
  const result = judgeRealState({ before: { [appKey]: "1", "keychain:provider-items": "x" }, after: { [appKey]: "2", "keychain:provider-items": "y" },
    window, userAppPid: 9 });
  assert.equal(result.verdict, "fail");
  assert.equal(result.reasons.length, 2);
});

test("an undetermined change needs every subject of the key to carry evidence", () => {
  const facts = { before: { k: "a" }, after: { k: "b" }, window,
    subjects: { k: [{ path: "/h/old", modifiedMs: START - 1 }, { path: "/h/new", modifiedMs: START + 1 }] } };
  assert.equal(judgeRealState(facts).verdict, "fail");
});

test("observeSubjects reads each changed key's path mtime and leaves absent and pathless keys without one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "doan-control-state-"));
  try {
    const file = join(dir, "folders.json");
    await writeFile(file, "{}");
    const at = new Date(START - 60_000);
    await utimes(file, at, at);
    const observed = await observeSubjects([`${file}:kind`, join(dir, "absent.json"), "keychain:provider-items"], window);
    assert.deepEqual(observed, {
      [`${file}:kind`]: [{ path: file, modifiedMs: at.getTime() }],
      [join(dir, "absent.json")]: [{ path: join(dir, "absent.json") }],
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// A directory's own mtime does not move when a nested file is rewritten; the newest entry in the tree is the evidence.
test("observeSubjects takes a directory key's newest mtime across its tree", async () => {
  const dir = await mkdtemp(join(tmpdir(), "doan-control-state-"));
  try {
    const conversations = join(dir, "conversations");
    await mkdir(join(conversations, "nested"), { recursive: true });
    const file = join(conversations, "nested", "session.jsonl");
    await writeFile(file, "{}");
    const old = new Date(START - 86_400_000);
    for (const path of [conversations, join(conversations, "nested")]) await utimes(path, old, old);
    const during = new Date(START + 60_000);
    await utimes(file, during, during);
    const subjects = await observeSubjects([conversations], window);
    assert.deepEqual(subjects, { [conversations]: [{ path: conversations, modifiedMs: during.getTime() }] });
    assert.equal(judgeRealState({ before: { [conversations]: "a" }, after: { [conversations]: "b" }, window, subjects }).verdict, "fail");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// A later write outside the window must not hide a write the run made inside it.
test("observeSubjects reports a directory as changed inside the window when any entry was, even if a later one is newer", async () => {
  const dir = await mkdtemp(join(tmpdir(), "doan-control-state-"));
  try {
    const conversations = join(dir, "conversations");
    await mkdir(conversations);
    const leaked = join(conversations, "leaked.jsonl");
    const later = join(conversations, "later.jsonl");
    await writeFile(leaked, "{}");
    await writeFile(later, "{}");
    const inside = new Date(START + 50_000);
    const after = new Date(END + 50_000);
    await utimes(leaked, inside, inside);
    await utimes(later, after, after);
    await utimes(conversations, after, after);
    const subjects = await observeSubjects([conversations], window);
    assert.deepEqual(subjects, { [conversations]: [{ path: conversations, modifiedMs: inside.getTime() }] });
    assert.equal(judgeRealState({ before: { [conversations]: "a" }, after: { [conversations]: "b" }, window, subjects }).verdict, "fail");
    // With every entry outside the window, the newest one is the evidence.
    await utimes(leaked, new Date(START - 1000), new Date(START - 1000));
    assert.deepEqual(await observeSubjects([conversations], window), { [conversations]: [{ path: conversations, modifiedMs: after.getTime() }] });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// `doan*:names` compares only the names of the sibling folders, so its evidence is the parent's own mtime, not a glob path.
test("a doan*:names key points at the real parent folder and is judged by its own mtime only", async () => {
  assert.equal(keyPath("/h/Library/Application Support/doan*:names"), "/h/Library/Application Support");
  const support = await mkdtemp(join(tmpdir(), "doan-control-state-"));
  try {
    await mkdir(join(support, "doan-dev"));
    const nested = join(support, "doan-dev", "busy.json");
    await writeFile(nested, "{}");
    const inside = new Date(START + 1000);
    await utimes(nested, inside, inside);
    const before = new Date(START - 60_000);
    await utimes(join(support, "doan-dev"), before, before);
    await utimes(support, before, before);
    const key = `${join(support, "doan*")}:names`;
    const subjects = await observeSubjects([key], window);
    assert.deepEqual(subjects, { [key]: [{ path: support, modifiedMs: before.getTime() }] });
    const result = judgeRealState({ before: { [key]: "a" }, after: { [key]: "b" }, window, subjects });
    assert.equal(result.verdict, "undetermined");
    assert.ok(!result.reasons.join("\n").includes("doan*,"), result.reasons.join("\n"));
    assert.match(result.reasons.join("\n"), new RegExp(`: ${support.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} changed at`));
  } finally { await rm(support, { recursive: true, force: true }); }
});
