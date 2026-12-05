import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { controlScenarioIds, loadControlScenario, parseControlScenarioJson } from "./scenario.ts";

const valid = {
  id: "C1",
  title: "현재 화면 묻기",
  prompts: [{ text: "지금 내가 보고 있는 게 뭐야" }],
  preState: { canvas: ".doan/canvases/00-upcoming/demo.html", selection: { frame: "Welcome" }, panels: { sidebar: true } },
  allowedTools: ["doan_get_context", "ToolSearch"],
  deniedToolPatterns: ["doan_change_*"],
  permissionMode: "Default",
  turnTimeoutSec: 180,
};
const clone = () => structuredClone(valid) as Record<string, unknown>;
const bad = (patch: (v: Record<string, unknown>) => void, message: RegExp) => {
  const v = clone();
  patch(v);
  assert.throws(() => parseControlScenarioJson(v, "C1"), message);
};

test("a valid scenario parses", () => {
  assert.deepEqual(parseControlScenarioJson(clone(), "C1"), valid);
});

test("preState parts default to nothing, and ids may carry a letter suffix", () => {
  const v = clone();
  v.id = "C3b";
  delete v.preState;
  v.prompts = [{ text: "Done 프레임 선택해줘", selectionChange: true }, { text: "Welcome 프레임 위치만 보여줘" }];
  const parsed = parseControlScenarioJson(v, "C3b");
  assert.deepEqual(parsed.preState, { canvas: null, selection: null, panels: {} });
  assert.deepEqual(parsed.prompts.map(p => p.selectionChange ?? false), [true, false]);
});

test("an element selection carries its frame", () => {
  const v = clone();
  (v.preState as Record<string, unknown>).selection = { frame: "Welcome", element: "button.primary" };
  assert.deepEqual(parseControlScenarioJson(v, "C1").preState.selection, { frame: "Welcome", element: "button.primary" });
});

test("unknown fields are rejected with their names, the retired profile axis included", () => {
  bad(v => { v.model = "haiku"; }, /unknown keys model/);
  bad(v => { v.profile = "deferred"; }, /unknown keys profile/);
  bad(v => { (v.preState as Record<string, unknown>).zoom = 1; }, /preState: unknown keys zoom/);
  bad(v => { (v.preState as Record<string, unknown>).panels = { toolbar: true }; }, /panels: unknown keys toolbar/);
  bad(v => { (v.preState as Record<string, unknown>).selection = { frame: "Welcome", id: 3 }; }, /selection: unknown keys id/);
});

test("ids must match the directory name and the C<n> form", () => {
  bad(v => { v.id = "C2"; }, /id must equal the directory name/);
  for (const id of ["W1", "c1", "C", "C1B", "C1-x", "../C1"]) assert.throws(() => parseControlScenarioJson({ ...clone(), id }, id), /id must look like C<n>/, id);
});

test("prompts are non-empty Korean turns, each with an optional selection-change intent", () => {
  bad(v => { v.prompts = []; }, /prompts must be 1 or more/);
  bad(v => { v.prompts = [{ text: "" }]; }, /prompts\[0\]\.text must be a non-empty string/);
  bad(v => { v.prompts = ["지금 뭐야"]; }, /prompts\[0\] must be \{ text, selectionChange\? \}/);
  bad(v => { v.prompts = [{ text: "what am I looking at" }]; }, /prompts\[0\] must be Korean/);
  bad(v => { v.prompts = "지금 뭐야"; }, /prompts must be 1 or more/);
  bad(v => { v.prompts = [{ text: "선택해줘", selectionChange: false }]; }, /prompts\[0\]\.selectionChange must be true when present/);
  bad(v => { v.prompts = [{ text: "선택해줘", note: 1 }]; }, /prompts\[0\]: unknown keys note/);
});

test("preState is checked", () => {
  bad(v => { (v.preState as Record<string, unknown>).canvas = "/abs/demo.html"; }, /preState.canvas must be/);
  bad(v => { (v.preState as Record<string, unknown>).canvas = "docs/demo.html"; }, /preState.canvas must be/);
  bad(v => { (v.preState as Record<string, unknown>).selection = { frame: "" }; }, /selection.frame must be a non-empty string/);
  bad(v => { (v.preState as Record<string, unknown>).selection = { frame: "A", element: "" }; }, /selection.element must be a non-empty string/);
  bad(v => { (v.preState as Record<string, unknown>).selection = "Welcome"; }, /selection must be null or/);
  bad(v => { (v.preState as Record<string, unknown>).canvas = null; }, /selection needs preState.canvas/);
  bad(v => { (v.preState as Record<string, unknown>).panels = { sidebar: "hide" }; }, /panels.sidebar must be boolean/);
});

test("tool lists are checked", () => {
  bad(v => { v.allowedTools = []; }, /allowedTools must be 1 or more/);
  bad(v => { v.allowedTools = ["doan locate"]; }, /allowedTools\[0\]/);
  bad(v => { v.allowedTools = ["doan_locate", "doan_locate"]; }, /allowedTools has duplicate doan_locate/);
  bad(v => { v.deniedToolPatterns = ["doan_*", 3]; }, /deniedToolPatterns\[1\]/);
  bad(v => { v.deniedToolPatterns = ["doan_get_*"]; }, /allowedTools doan_get_context matches deniedToolPatterns doan_get_\*/);
  bad(v => { delete v.deniedToolPatterns; }, /deniedToolPatterns must be an array/);
});

test("permission mode and timeout are checked", () => {
  bad(v => { v.permissionMode = "default"; }, /permissionMode must be Default or Plan/);
  bad(v => { v.permissionMode = "Auto"; }, /permissionMode must be Default or Plan/);
  bad(v => { v.turnTimeoutSec = 0; }, /turnTimeoutSec must be a positive whole number/);
  bad(v => { v.turnTimeoutSec = 1.5; }, /turnTimeoutSec must be a positive whole number/);
  bad(v => { delete v.turnTimeoutSec; }, /turnTimeoutSec must be a positive whole number/);
  const plan = clone();
  plan.permissionMode = "Plan";
  assert.equal(parseControlScenarioJson(plan, "C1").permissionMode, "Plan");
});

test("a scenario that is not an object is rejected", () => {
  assert.throws(() => parseControlScenarioJson([], "C1"), /not an object/);
  assert.throws(() => parseControlScenarioJson(null, "C1"), /not an object/);
});

test("loading reads scenario.json and needs rubric.md and checks.ts", () => {
  const root = mkdtempSync(join(tmpdir(), "control-scenario-"));
  try {
    mkdirSync(join(root, "C1"));
    mkdirSync(join(root, "C2"));
    writeFileSync(join(root, "C1", "scenario.json"), JSON.stringify(valid));
    assert.throws(() => loadControlScenario(root, "C1"), /scenario C1: missing rubric.md/);
    writeFileSync(join(root, "C1", "rubric.md"), "rubric");
    assert.throws(() => loadControlScenario(root, "C1"), /scenario C1: missing checks.ts/);
    writeFileSync(join(root, "C1", "checks.ts"), "export {};");
    const loaded = loadControlScenario(root, "C1");
    assert.equal(loaded.rubric, "rubric");
    assert.equal(loaded.dir, join(root, "C1"));
    assert.equal(loaded.permissionMode, "Default");
    assert.deepEqual(controlScenarioIds(root), ["C1", "C2"]);
    writeFileSync(join(root, "C2", "scenario.json"), "{");
    assert.throws(() => loadControlScenario(root, "C2"), /scenario C2: scenario.json is not valid JSON/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("received is true or absent", () => {
  const v = clone();
  v.received = true;
  assert.equal(parseControlScenarioJson(v, "C1").received, true);
  assert.equal("received" in parseControlScenarioJson(clone(), "C1"), false);
  for (const received of [false, "yes", 1]) bad(o => { o.received = received; }, /received must be true/);
});

test("builtinWork is true or absent", () => {
  const v = clone();
  v.builtinWork = true;
  assert.equal(parseControlScenarioJson(v, "C1").builtinWork, true);
  assert.equal("builtinWork" in parseControlScenarioJson(clone(), "C1"), false);
  for (const builtinWork of [false, "yes"]) bad(o => { o.builtinWork = builtinWork; }, /builtinWork must be true/);
});
