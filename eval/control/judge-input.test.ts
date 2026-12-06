import assert from "node:assert/strict";
import { test } from "node:test";
import { buildControlJudgePrompt } from "../lib/judge.ts";
import { toControlJudgeInput } from "./judge-input.ts";
import type { NormalizedTurn } from "./normalize.ts";

const turn = (over: Partial<NormalizedTurn> = {}): NormalizedTurn => ({
  provider: "claude", calls: [], toolSearch: { used: false, queries: [] }, controlToolsAtInit: false, finalAnswer: "답", limit: null, completed: true, ...over,
});
const checks = [{ id: "window-raise", pass: true, detail: "no window raise" }];

test("each turn pairs its prompt with its normalized calls, ToolSearch queries and final answer", () => {
  const input = toControlJudgeInput({
    rubric: "R", checks, prompts: [{ text: "첫째" }, { text: "둘째", selectionChange: true }],
    turns: [
      turn({ calls: [{ id: "toolu_1", tool: "doan_get_context", control: true, args: { a: 1 }, status: "ok", result: '{"data":{}}' }], toolSearch: { used: true, queries: ["select:x"] } }),
      turn({ calls: [{ id: "toolu_2", tool: "doan_locate", control: true, args: {}, status: "error", error: "bad", unknownTool: true }], finalAnswer: null }),
    ],
  });
  assert.equal(input.rubric, "R");
  assert.equal(input.checks, checks);
  assert.deepEqual(input.turns.map(t => t.prompt), ["첫째", "둘째"]);
  assert.deepEqual(input.turns[0], { prompt: "첫째", calls: [{ tool: "doan_get_context", control: true, args: { a: 1 }, status: "ok", result: '{"data":{}}' }], toolSearches: ["select:x"], finalAnswer: "답" });
  assert.deepEqual(input.turns[1]?.calls, [{ tool: "doan_locate", control: true, args: {}, status: "error", error: "bad" }]);
  assert.equal(input.turns[1]?.finalAnswer, null);
});

test("a run that stopped early is judged on the turns it ran", () => {
  const input = toControlJudgeInput({ rubric: "R", checks, prompts: [{ text: "첫째" }, { text: "둘째" }], turns: [turn()] });
  assert.equal(input.turns.length, 1);
});

test("more turns than prompts is a runner bug", () => {
  assert.throws(() => toControlJudgeInput({ rubric: "R", checks, prompts: [{ text: "첫째" }], turns: [turn(), turn()] }), /2 turns but 1 prompts/);
});

test("the adapter's output builds a prompt without ids, limits or other normalized fields", () => {
  const prompt = buildControlJudgePrompt(toControlJudgeInput({
    rubric: "R", checks, prompts: [{ text: "첫째" }],
    turns: [turn({ model: "claude-haiku-5-5", limit: { kind: "usage_limit", detail: "LIMIT-DETAIL" }, calls: [{ id: "toolu_SECRET", tool: "doan_get_models", control: true, args: {}, status: "ok" }] })],
  }));
  assert.doesNotMatch(prompt, /toolu_SECRET|LIMIT-DETAIL|claude-haiku-5-5/);
  assert.match(prompt, /doan_get_models/);
});

test("received turns follow the run's turns, labelled as not the person's prompt", () => {
  const input = toControlJudgeInput({ rubric: "R", checks, prompts: [{ text: "첫째" }], turns: [turn()], received: [turn({ finalAnswer: "받은 답" })] });
  assert.deepEqual(input.turns.map(t => t.finalAnswer), ["답", "받은 답"]);
  assert.match(input.turns[1]!.prompt, /not the person's prompt/);
});
