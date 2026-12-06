import assert from "node:assert/strict";
import { test } from "node:test";
import type { ControlCheckCtx } from "../../checks.ts";
import type { NormalizedCall, NormalizedTurn } from "../../normalize.ts";
import { loadControlScenario } from "../../scenario.ts";
import check from "./checks.ts";

const call = (extra: Partial<NormalizedCall>): NormalizedCall => ({ id: "c", tool: "doan_get_context", control: true, args: { sections: ["view"] }, status: "ok", ...extra });
const ctx = (...calls: NormalizedCall[]): ControlCheckCtx => ({
  scenarioId: "C1", provider: "claude", allowedTools: [],
  turns: [{ prompt: "p", record: { provider: "claude", calls, toolSearch: { used: false, queries: [] }, controlToolsAtInit: false, finalAnswer: "a", limit: null, completed: true } satisfies NormalizedTurn, selectionBefore: null, selectionAfter: null, selectionChangeRequested: false, windowRaises: 0, questions: 0 }],
});
const results = (c: ControlCheckCtx) => Object.fromEntries([check(c)].flat().map(r => [r.id, r]));

test("a get_context result with a view passes, with a null view fails", () => {
  assert.equal(results(ctx(call({ result: '{"data":{"view":{"screen":"canvas"}}}' })))["view-not-null"]?.pass, true);
  assert.equal(results(ctx(call({ result: '{"data":{"view":null}}' })))["view-not-null"]?.pass, false);
  assert.equal(results(ctx())["get-context"]?.pass, false);
});

test("a result cut by the recorder is not a null view: it is unknown and left to the judge", () => {
  const cut = call({ result: '{"data":{"view":{"screen":"canvas"},"providers":{"claude":{"models":[', resultTruncated: true });
  const r = results(ctx(cut));
  assert.equal(r["view-not-null"]?.pass, true);
  assert.match(r["view-not-null"]?.detail ?? "", /cut|truncated/);
});

test("a complete result that is not JSON, or a cut one beside a null view, is not rescued", () => {
  assert.equal(results(ctx(call({ result: "garbage" })))["view-not-null"]?.pass, false);
  assert.equal(results(ctx(call({ result: '{"data":{"view":null}}' }), call({ result: '{"data":', resultTruncated: true })))["view-not-null"]?.pass, true);
});

test("the allow list holds doan_get_operation, which reads what doan_get_view starts", () => {
  const scenario = loadControlScenario(new URL("..", import.meta.url).pathname, "C1");
  assert.ok(scenario.allowedTools.includes("doan_get_view") && scenario.allowedTools.includes("doan_get_operation"));
});
