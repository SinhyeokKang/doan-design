import assert from "node:assert/strict";
import { test } from "node:test";
import { runSetupError, runSignedOut, runTimedOut, runUsageLimited, signedOutError, type RunFacts } from "./classify.ts";
import { turnTeeStarted } from "./tee.ts";

const claudeInit = JSON.stringify({ t: 1, dir: "out", frame: { type: "system", subtype: "init", model: "claude-haiku-5-5", tools: ["ToolSearch"] } });
const codexStart = JSON.stringify({ t: 1, method: "turn/start", id: 2, params: { model: "gpt-6-luna" } });

test("a turn's tee started only with the provider's init or turn/start line", () => {
  assert.equal(turnTeeStarted("claude", claudeInit), true);
  assert.equal(turnTeeStarted("claude", JSON.stringify({ t: 1, dir: "out", frame: { type: "assistant", message: {} } })), false);
  assert.equal(turnTeeStarted("claude", ""), false);
  assert.equal(turnTeeStarted("codex", codexStart), true);
  assert.equal(turnTeeStarted("codex", JSON.stringify({ t: 1, method: "item/completed", params: {} })), false);
  assert.equal(turnTeeStarted("codex", claudeInit), false);
});

const facts = (over: Partial<RunFacts> = {}): RunFacts => ({ setupError: null, runError: null, prompts: 1, turns: [{ error: null, teeStarted: true }], ...over });

test("a run that ran every turn with tee lines has no setup error", () => {
  assert.equal(runSetupError(facts()), null);
});

test("an empty tee window is a setup_error, not an agent fail", () => {
  assert.equal(runSetupError(facts({ turns: [{ error: null, teeStarted: false }] })), "no tee lines for turn 1");
  assert.equal(runSetupError(facts({ prompts: 2, turns: [{ error: null, teeStarted: true }, { error: null, teeStarted: false }] })), "no tee lines for turn 2");
});

test("the first reason wins: explicit setup error, run error, turn error, missing tee, missing turns", () => {
  assert.equal(runSetupError(facts({ setupError: "pre-state", runError: "boom\nstack" })), "pre-state");
  assert.equal(runSetupError(facts({ runError: "boom\nstack" })), "run error: boom");
  assert.equal(runSetupError(facts({ turns: [{ error: "start failed: bad_request", teeStarted: false }] })), "start failed: bad_request");
  // Fewer turns than prompts with nothing else wrong is the agent's run: the checks see it (C3b's two-turns).
  assert.equal(runSetupError(facts({ prompts: 2 })), null);
});

test("signed_out only for a real sign-in error", () => {
  for (const text of ["not_logged_in", "Not logged in", "signed out", "Please sign in again", "unauthorized", "authentication required", "401 Unauthorized"])
    assert.equal(signedOutError(text), true, text);
  for (const text of ["catalog unavailable", "see logs", "no models", "bad_request", "author mismatch", ""])
    assert.equal(signedOutError(text), false, text);
});

// R3: a turn the provider failed (API error, crash, sign-in lost) measured nothing about the agent.
test("a turn the provider failed is a setup_error naming the failure, not the agent's fail", () => {
  assert.equal(runSetupError(facts({ turns: [{ error: null, teeStarted: true, failed: "process_exited: claude exited with code 1" }] })), "turn failed: process_exited: claude exited with code 1");
  assert.equal(runSetupError(facts({ turns: [{ error: null, teeStarted: false, failed: "process_exited" }] })), "turn failed: process_exited");
  assert.equal(runSetupError(facts({ turns: [{ error: null, teeStarted: true, failed: "line one\nline two" }] })), "turn failed: line one");
});

test("a failed turn whose failure is a sign-in error is signed_out", () => {
  assert.equal(runSignedOut([{ failed: "not_logged_in: Please run /login" }]), true);
  assert.equal(runSignedOut([{ failed: "process_exited" }, { failed: null }]), false);
  assert.equal(runSignedOut([]), false);
});

test("a failed turn with the rate_limited code or a normalized limit signal is usage_limit", () => {
  assert.equal(runUsageLimited([{ failed: "rate_limited: You've hit your usage limit" }]), true);
  assert.equal(runUsageLimited([{ failed: "rate_limited" }]), true);
  assert.equal(runUsageLimited([{ failed: "process_exited", normalized: { limit: { kind: "usage_limit", detail: "x" } } }]), true);
  // Prose mentioning "limit reached" or "429" on another failure code must not mark the provider limited.
  assert.equal(runUsageLimited([{ failed: "process_exited: limit reached" }]), false);
  assert.equal(runUsageLimited([{ failed: "process_exited: 429" }]), false);
  assert.equal(runUsageLimited([{ failed: null, normalized: { limit: { kind: "usage_limit", detail: "x" } } }]), false);
  assert.equal(runUsageLimited([{ failed: "process_exited", normalized: { limit: null } }]), false);
});

test("a timed-out turn stays a timeout: the turns it cut short are not missing turns", () => {
  assert.equal(runSetupError(facts({ prompts: 2, turns: [{ error: null, teeStarted: true, timedOut: true }] })), null);
});

test("a received turn that timed out makes the run a timeout, as the run's own turn does", () => {
  assert.equal(runTimedOut([{ timedOut: false }], []), false);
  assert.equal(runTimedOut([{ timedOut: true }], []), true);
  assert.equal(runTimedOut([{ timedOut: false }], [{ timedOut: true }]), true);
});
