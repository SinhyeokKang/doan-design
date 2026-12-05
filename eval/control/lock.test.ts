import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { acquireLock, decideLock, LOCK_FILE, observeLock, releaseLock, type LockFacts } from "./lock.ts";

const T = Date.UTC(2026, 11, 3, 12, 0, 0);
const facts = (over: Partial<LockFacts>): LockFacts => ({ lock: "absent", appPids: [], leftoverSnapshot: false, ...over });

test("no lock, no app and no snapshot is free", () => {
  assert.deepEqual(decideLock(facts({})), { state: "free" });
});

test("a leftover snapshot with no lock and no app must be restored first", () => {
  assert.deepEqual(decideLock(facts({ leftoverSnapshot: true })), { state: "restore-first" });
});

test("a lock whose owner is alive and started before it is held by a live run, whatever else is observed", () => {
  for (const extra of [{}, { appPids: [11, 12] }, { leftoverSnapshot: true }]) {
    assert.deepEqual(decideLock(facts({ lock: { pid: 500, startedAt: T }, owner: { alive: true, startedAtMs: T - 2000 }, ...extra })), { state: "held", pid: 500 });
  }
  assert.deepEqual(decideLock(facts({ lock: { pid: 500, startedAt: T }, owner: { alive: true } })), { state: "held", pid: 500 });
});

test("a lock whose pid is dead is stale, and says whether a snapshot must be restored first", () => {
  assert.deepEqual(decideLock(facts({ lock: { pid: 500, startedAt: T }, owner: { alive: false } })), { state: "stale", lock: { pid: 500, startedAt: T }, restoreFirst: false });
  assert.deepEqual(decideLock(facts({ lock: { pid: 500, startedAt: T }, owner: { alive: false }, leftoverSnapshot: true })), { state: "stale", lock: { pid: 500, startedAt: T }, restoreFirst: true });
  assert.deepEqual(decideLock(facts({ lock: { pid: 500, startedAt: T } })), { state: "stale", lock: { pid: 500, startedAt: T }, restoreFirst: false });
});

test("a lock whose pid now belongs to a process started after the lock is stale (pid reuse)", () => {
  assert.deepEqual(decideLock(facts({ lock: { pid: 500, startedAt: T }, owner: { alive: true, startedAtMs: T + 5000 } })), { state: "stale", lock: { pid: 500, startedAt: T }, restoreFirst: false });
  // ps reports start times to the second, so a start within the same second is the owner.
  assert.deepEqual(decideLock(facts({ lock: { pid: 500, startedAt: T + 400 }, owner: { alive: true, startedAtMs: T + 1000 } })), { state: "held", pid: 500 });
});

test("an app still alive on the profile stops the run and never restores, with or without a stale lock", () => {
  assert.deepEqual(decideLock(facts({ appPids: [11] })), { state: "app-alive", pids: [11] });
  assert.deepEqual(decideLock(facts({ appPids: [11, 12], leftoverSnapshot: true })), { state: "app-alive", pids: [11, 12] });
  assert.deepEqual(decideLock(facts({ lock: { pid: 500, startedAt: T }, owner: { alive: false }, appPids: [11], leftoverSnapshot: true })), { state: "app-alive", pids: [11] });
});

test("an unreadable lock stops rather than being taken as stale", () => {
  assert.deepEqual(decideLock(facts({ lock: "unreadable" })), { state: "unreadable" });
  assert.deepEqual(decideLock(facts({ lock: "unreadable", appPids: [3] })), { state: "app-alive", pids: [3] });
});

test("acquireLock creates the lock exclusively with pid and start time, and releaseLock removes only its own", async () => {
  const profile = await mkdtemp(join(tmpdir(), "doan-control-lock-"));
  try {
    const record = await acquireLock(profile, T);
    assert.deepEqual(record, { pid: process.pid, startedAt: T });
    assert.deepEqual(JSON.parse(await readFile(join(profile, LOCK_FILE), "utf8")), record);
    await assert.rejects(acquireLock(profile, T), { code: "EEXIST" });
    assert.equal(await releaseLock(profile, { pid: process.pid + 1, startedAt: T }), false);
    assert.equal(await releaseLock(profile, record), true);
    assert.equal(await releaseLock(profile, record), false);
    await acquireLock(profile, T);
  } finally { await rm(profile, { recursive: true, force: true }); }
});

test("observeLock reports an absent, live, dead and unreadable lock and a leftover snapshot", async () => {
  const root = await mkdtemp(join(tmpdir(), "doan-control-lock-"));
  const profile = join(root, "profile");
  const snapshot = join(root, "snapshot");
  try {
    await mkdir(profile);
    assert.deepEqual(await observeLock(profile, snapshot), { lock: "absent", appPids: [], leftoverSnapshot: false });
    await acquireLock(profile, Date.now());
    await mkdir(snapshot);
    const live = await observeLock(profile, snapshot);
    assert.equal(live.owner?.alive, true);
    assert.equal(live.leftoverSnapshot, true);
    assert.equal(decideLock(live).state, "held");
    // A pid that has exited: spawn and wait for exit.
    const dead = spawn(process.execPath, ["-e", ""]);
    await new Promise(resolve => dead.once("exit", resolve));
    const staleRecord = { pid: dead.pid ?? 0, startedAt: Date.now() };
    await writeFile(join(profile, LOCK_FILE), JSON.stringify(staleRecord));
    const stale = decideLock(await observeLock(profile, snapshot));
    assert.deepEqual(stale, { state: "stale", lock: staleRecord, restoreFirst: true });
    // The runner releases a stale lock through releaseLock with the record the decision returns.
    assert.equal(stale.state === "stale" && await releaseLock(profile, stale.lock), true);
    assert.equal((await observeLock(profile, snapshot)).lock, "absent");
    await writeFile(join(profile, LOCK_FILE), "{");
    assert.equal((await observeLock(profile, snapshot)).lock, "unreadable");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("observeLock finds a process started with --user-data-dir=<profile> and ignores other profiles", async () => {
  const root = await mkdtemp(join(tmpdir(), "doan-control-lock-"));
  const profile = join(root, "pro.file");
  const child = spawn(process.execPath, ["-e", "process.stdout.write('ready\\n'); setInterval(() => {}, 1000)", "--", `--user-data-dir=${profile}`]);
  try {
    // `spawn` fires before exec; the child's own output means its argv is the one pgrep sees.
    await new Promise((resolve, reject) => { child.stdout.once("data", resolve); child.once("error", reject); child.once("exit", reject); });
    assert.deepEqual((await observeLock(profile, join(root, "snapshot"))).appPids, [child.pid]);
    // The profile path is matched literally: `.` must not match another character.
    assert.deepEqual((await observeLock(join(root, "proXfile"), join(root, "snapshot"))).appPids, []);
  } finally {
    child.kill("SIGKILL");
    await rm(root, { recursive: true, force: true });
  }
});
