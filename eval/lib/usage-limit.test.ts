import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { claudeFinal, lastErrorLine, usageLimitOf } from "./usage-limit.ts";

// The app's recorded Claude Code limit notices (5-hour and weekly), so the eval reads the same words the app does.
const recorded: { assistant: { message: { content: { text: string }[] } } }[] =
  JSON.parse(readFileSync(join(import.meta.dirname, "../../app/src/main/conversation/fixtures/claude-rate-limit-transcripts.json"), "utf8"));
const CLAUDE_NOTICES = recorded.map(entry => entry.assistant.message.content[0]!.text);
// Codex's own words, as the app's transport and ACP tests carry them.
const CODEX_USAGE = "You've hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or try again at Jul 25th, 2026 1:02 PM.";
const CODEX_WEEKLY = "You've hit your weekly limit. Try again at Jul 25th, 2026 1:02 PM.";

const line = (value: unknown) => JSON.stringify(value);
const synthetic = (text: string) => line({ type: "assistant", parent_tool_use_id: null, error: "rate_limit", message: { id: "s1", model: "<synthetic>", role: "assistant", content: [{ type: "text", text }] } });
const said = (text: string) => line({ type: "assistant", parent_tool_use_id: null, message: { id: "a1", model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "text", text }] } });
const result = (text: string, isError: boolean) => line({ type: "result", subtype: "success", is_error: isError, result: text });
const claude = (stdout: string, exitCode: number | null = 1) => usageLimitOf({ kind: "claude", exitCode, finalEvent: claudeFinal(stdout) });
const codex = (stderr: string, exitCode: number | null = 1) => usageLimitOf({ kind: "codex", exitCode, stderrTail: lastErrorLine(stderr) });

test("Claude Code's 5-hour and weekly notices are a usage limit", () => {
  assert.ok(CLAUDE_NOTICES.some(text => text.includes("5-hour")) && CLAUDE_NOTICES.some(text => text.includes("weekly")));
  for (const notice of CLAUDE_NOTICES) {
    assert.equal(claude([said("Working"), synthetic(notice), result(notice, true)].join("\n")), true, notice);
    // A result that no synthetic message announced still carries the notice.
    assert.equal(claude(result(notice, true)), true, notice);
  }
});

test("a Claude run that ended normally is not limited, even when the notice appears in its transcript or prompt", () => {
  const notice = CLAUDE_NOTICES[0]!;
  const prompt = line({ type: "user", message: { role: "user", content: [{ type: "text", text: notice }] } });
  assert.equal(claude([prompt, said(notice), result("Done.", false)].join("\n"), 0), false);
  // The agent's final answer quotes the notice, but the run succeeded.
  assert.equal(claude([said(notice), result(notice, false)].join("\n"), 0), false);
  // A synthetic notice followed by more work and a successful result is not the final word.
  assert.equal(claude([synthetic(notice), said("back"), result("Done.", false)].join("\n"), 0), false);
});

test("a Claude run with no result event, or one that failed for another reason, is not limited", () => {
  const notice = CLAUDE_NOTICES[0]!;
  // Timed out or killed: the stream stops before any result.
  assert.equal(claude([said(notice), synthetic(notice)].join("\n"), null), false);
  assert.equal(claude("", null), false);
  assert.equal(claude([said("x"), result("API Error: 500 Internal server error", true)].join("\n")), false);
  // Stdout that is not stream-json at all.
  assert.equal(claude(`garbage\n${notice}`), false);
});

test("Codex's usage and weekly notices on the last error line of a failed run are a usage limit", () => {
  for (const notice of [CODEX_USAGE, CODEX_WEEKLY]) {
    assert.equal(codex(`OpenAI Codex v0.173.0\n--------\nuser\nDo the task\n\nERROR: ${notice}\n`), true, notice);
    assert.equal(codex(`user\nDo the task\nERROR: ${notice}`), true, notice);
  }
});

test("Codex output is read only on a failed run and only on its last error line", () => {
  // Codex repeats the prompt on stderr, so a prompt holding the notice is not a limit.
  const echoed = `user\nIf you see "${CODEX_USAGE}", stop.\n`;
  assert.equal(codex(`${echoed}codex\nDone.\ntokens used\n1,234\n`, 0), false);
  assert.equal(codex(`${echoed}ERROR: stream disconnected before completion\n`), false);
  assert.equal(codex(`ERROR: ${CODEX_USAGE}\n`, 0), false);
  assert.equal(codex(`ERROR: ${CODEX_USAGE}\nexec\n/bin/zsh -lc ls in /tmp\nERROR: unexpected status 500\n`), false);
});

test("an empty or cut Codex stderr is not a usage limit", () => {
  assert.equal(codex(""), false);
  assert.equal(codex("\n\n"), false);
  assert.equal(codex("ERROR: You've hit your us"), false);
  assert.equal(usageLimitOf({ kind: "codex", exitCode: 1 }), false);
});

test("a judge's own limit is read from its final output: Claude's text result, Codex's last error line", () => {
  const notice = CLAUDE_NOTICES[1]!;
  assert.equal(usageLimitOf({ kind: "claude", exitCode: 1, finalEvent: { isError: true, text: `${notice}\n` } }), true);
  // A judgement whose reasons quote the notice is the judge's answer, not a limit.
  const answer = JSON.stringify({ verdict: "fail", reasons: [notice], stalls: [], layer: "product" });
  assert.equal(usageLimitOf({ kind: "claude", exitCode: 0, finalEvent: { isError: false, text: answer } }), false);
  assert.equal(usageLimitOf({ kind: "claude", exitCode: 1, finalEvent: { isError: true, text: answer } }), false);
  assert.equal(codex(`ERROR: ${CODEX_USAGE}\n`), true);
});

test("the synthetic notice is read from the last assistant event before the result, past other events", () => {
  const notice = CLAUDE_NOTICES[0]!;
  const between = line({ type: "system", subtype: "status" });
  // The result alone does not carry the notice, so only the synthetic message can show the limit.
  assert.equal(claude([synthetic(notice), between, result("Request failed", true)].join("\n")), true);
  assert.deepEqual(claudeFinal([synthetic(notice), between, result("Request failed", true)].join("\n"))?.synthetic, notice);
  // An assistant message that is not synthetic is not a notice, even with other events after it.
  assert.equal(claude([said(notice), between, result("Request failed", true)].join("\n")), false);
});
