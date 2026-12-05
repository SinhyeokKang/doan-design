import assert from "node:assert/strict";
import { test } from "node:test";
import { runSetupError, signedOutError, type RunFacts } from "./classify.ts";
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
  assert.equal(runSetupError(facts({ prompts: 2 })), "only 1 of 2 turns ran");
  assert.equal(runSetupError(facts({ turns: [] })), "only 0 of 1 turns ran");
});

test("signed_out only for a real sign-in error", () => {
  for (const text of ["not_logged_in", "Not logged in", "signed out", "Please sign in again", "unauthorized", "authentication required", "401 Unauthorized"])
    assert.equal(signedOutError(text), true, text);
  for (const text of ["catalog unavailable", "see logs", "no models", "bad_request", "author mismatch", ""])
    assert.equal(signedOutError(text), false, text);
});

test("a timed-out turn stays a timeout: the turns it cut short are not missing turns", () => {
  assert.equal(runSetupError(facts({ prompts: 2, turns: [{ error: null, teeStarted: true, timedOut: true }] })), null);
});
