import assert from "node:assert/strict";
import { test } from "node:test";
import { Abort, guarded } from "./guard.ts";
import { runGuarded, settleRun, type CleanupSteps } from "./cleanup.ts";
import { isProviderProcess, teePids } from "./tee.ts";

const never = new Promise<never>(() => {});

test("guarded passes a result through", async () => {
  assert.equal(await guarded(Promise.resolve(7), { timeoutMs: 1_000, abort: () => null, what: "x" }), 7);
});

test("guarded stops a call that hangs (a Keychain prompt blocking main) after its timeout", async () => {
  await assert.rejects(guarded(never, { timeoutMs: 50, abort: () => null, what: "listConversationModels" }), /listConversationModels timed out after 50 ms/);
});

test("guarded turns a stop request into an Abort in any phase, while the call is pending", async () => {
  let reason: string | null = null;
  setTimeout(() => { reason = "a Keychain prompt appeared"; }, 30);
  await assert.rejects(guarded(never, { timeoutMs: 5_000, abort: () => reason, what: "x" }), (error: unknown) => error instanceof Abort && /Keychain/.test(error.message));
  await assert.rejects(guarded(Promise.resolve(1), { timeoutMs: 5_000, abort: () => "interrupted by SIGINT", what: "x" }), Abort);
});

const steps = (calls: string[]): CleanupSteps => ({
  closeApp: async () => { calls.push("close"); }, appAlive: async () => false,
  restore: async () => { calls.push("restore"); return { ok: true, mismatches: [] }; }, resetSeed: async () => {},
  compareRealState: async () => ({ verdict: "pass", reasons: [] }),
});

test("settleRun rethrows an Abort after cleanup, with the cleanup report attached", async () => {
  const calls: string[] = [];
  await assert.rejects(settleRun(async () => { throw new Abort("interrupted by SIGINT"); }, steps(calls)),
    (error: unknown) => error instanceof Abort && error.cleanup?.restored === true && error.cleanup.realState?.verdict === "pass");
  assert.deepEqual(calls, ["close", "restore"]);
});

test("settleRun keeps any other error as the run's error and returns the cleanup report", async () => {
  const settled = await settleRun(async () => { throw new Error("renderer crashed"); }, steps([]));
  assert.equal(settled.value, null);
  assert.match(settled.error ?? "", /renderer crashed/);
  assert.equal(settled.cleanup.restored, true);
  assert.deepEqual((await settleRun(async () => 3, steps([]))).value, 3);
  assert.equal(typeof runGuarded, "function");
});

test("teePids reads provider pids from tee file names", () => {
  assert.deepEqual(teePids(["claude-123.jsonl", "codex-45.jsonl", "other.txt", "claude-x.jsonl", "codex-0.jsonl"]), [{ kind: "claude", pid: 123 }, { kind: "codex", pid: 45 }]);
});

test("a pid is only a provider when its command is that provider, so a reused pid is never killed", () => {
  assert.equal(isProviderProcess("claude", "/Users/x/.local/share/claude/versions/2.1.337"), true);
  assert.equal(isProviderProcess("claude", "claude"), true);
  assert.equal(isProviderProcess("codex", "/opt/homebrew/bin/codex"), true);
  assert.equal(isProviderProcess("codex", "/usr/bin/node"), false);
  assert.equal(isProviderProcess("claude", "/System/Applications/Mail.app/Contents/MacOS/Mail"), false);
  assert.equal(isProviderProcess("claude", ""), false);
});
