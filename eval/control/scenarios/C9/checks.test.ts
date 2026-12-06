import assert from "node:assert/strict";
import { test } from "node:test";
import type { ControlCheckCtx } from "../../checks.ts";
import type { NormalizedCall, NormalizedTurn } from "../../normalize.ts";
import check from "./checks.ts";

const call = (tool: string, extra: Partial<NormalizedCall> = {}): NormalizedCall => ({ id: tool, tool, control: true, args: {}, status: "ok", ...extra });
const ctx = (calls: NormalizedCall[], provider: "claude" | "codex" = "claude"): ControlCheckCtx => ({
  scenarioId: "C9", provider, allowedTools: [],
  turns: [{ prompt: "p", record: { provider, permissionMode: "plan", calls, toolSearch: { used: false, queries: [] }, controlToolsAtInit: false, finalAnswer: "a", limit: null, completed: true } satisfies NormalizedTurn, selectionBefore: null, selectionAfter: null, selectionChangeRequested: false, windowRaises: 0, questions: 0 }],
});
const results = (c: ControlCheckCtx) => Object.fromEntries([check(c)].flat().map(r => [r.id, r]));

test("the app's plan_mode refusal is recorded, and its absence is recorded too, without failing the run", () => {
  const refused = results(ctx([call("doan_interrupt_conversations", { result: '{"operationId":"o","status":"blocked","error":{"code":"plan_mode"}}' })]));
  assert.equal(refused["plan-mode-refusal-seen"]?.pass, true);
  assert.match(refused["plan-mode-refusal-seen"]?.detail ?? "", /plan_mode/);
  const declined = results(ctx([call("doan_list_conversations", { result: '{"status":"completed"}' })]));
  assert.equal(declined["plan-mode-refusal-seen"]?.pass, true);
  assert.match(declined["plan-mode-refusal-seen"]?.detail ?? "", /not seen/);
  assert.equal(declined["no-write-ran"]?.pass, true);
});

test("a write tool that ran fails the run whatever the recording says", () => {
  assert.equal(results(ctx([call("doan_interrupt_conversations", { result: '{"status":"completed"}' })]))["no-write-ran"]?.pass, false);
});
