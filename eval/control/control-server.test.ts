import assert from "node:assert/strict";
import { test } from "node:test";
import { stripControlPrefix } from "./control-server.ts";

test("the control prefix is stripped exactly, and a wrong-count prefix stays whole", () => {
  assert.equal(stripControlPrefix("mcp____doan_control__doan_get_view"), "doan_get_view");
  assert.equal(stripControlPrefix("mcp__doan_control__doan_get_view"), "mcp__doan_control__doan_get_view");
  assert.equal(stripControlPrefix("mcp__evil__doan_get_view"), "mcp__evil__doan_get_view");
  assert.equal(stripControlPrefix("ToolSearch"), "ToolSearch");
});
