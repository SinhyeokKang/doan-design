import assert from "node:assert/strict";
import { test } from "node:test";
import { bareToolName, decideCard } from "./cards.ts";

const policy = { allowedTools: ["doan_get_context", "doan_locate"], deniedToolPatterns: ["doan_change_*", "doan_trash_canvases"] };

test("a card for an allowed tool is approved", () => {
  assert.deepEqual(decideCard({ tool: "doan_get_context" }, policy), { kind: "allow", tool: "doan_get_context" });
});

test("a card for a tool off the allow list is denied", () => {
  assert.deepEqual(decideCard({ tool: "doan_get_models" }, policy), { kind: "deny", tool: "doan_get_models", reason: "not_allowed" });
});

test("a denied pattern wins over the allow list", () => {
  const both = { allowedTools: ["doan_change_sidebar", "doan_locate"], deniedToolPatterns: ["doan_change_*"] };
  assert.deepEqual(decideCard({ tool: "doan_change_sidebar" }, both), { kind: "deny", tool: "doan_change_sidebar", reason: "denied_pattern" });
  assert.deepEqual(decideCard({ tool: "doan_trash_canvases" }, policy), { kind: "deny", tool: "doan_trash_canvases", reason: "denied_pattern" });
});

test("no card is its own result, not a denial", () => {
  assert.deepEqual(decideCard(null, policy), { kind: "no_card" });
});

test("the provider's tool prefix is ignored", () => {
  assert.deepEqual(decideCard({ tool: "mcp____doan_control__doan_locate" }, policy), { kind: "allow", tool: "doan_locate" });
  assert.deepEqual(decideCard({ tool: "mcp____doan_control__doan_change_view" }, policy), { kind: "deny", tool: "doan_change_view", reason: "denied_pattern" });
  assert.equal(bareToolName("mcp__doan-notion__search"), "search");
  assert.equal(bareToolName("doan_locate"), "doan_locate");
});

test("a pattern matches the whole name only", () => {
  const p = { allowedTools: ["doan_get_context"], deniedToolPatterns: ["doan_get"] };
  assert.deepEqual(decideCard({ tool: "doan_get_context" }, p), { kind: "allow", tool: "doan_get_context" });
  assert.equal(decideCard({ tool: "xdoan_change_view" }, { allowedTools: [], deniedToolPatterns: ["doan_change_*"] }).kind, "deny");
});
