import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CODEX_CONTROL_LABEL, CONTROL_SERVER, stripControlPrefix } from "./control-server.ts";

const ROOT = join(import.meta.dirname, "../..");

test("the control prefix is stripped exactly, and a wrong-count prefix stays whole", () => {
  assert.equal(stripControlPrefix("mcp____doan_control__doan_get_view"), "doan_get_view");
  assert.equal(stripControlPrefix("mcp__doan_control__doan_get_view"), "mcp__doan_control__doan_get_view");
  assert.equal(stripControlPrefix("mcp__evil__doan_get_view"), "mcp__evil__doan_get_view");
  assert.equal(stripControlPrefix("ToolSearch"), "ToolSearch");
});

test("CONTROL_SERVER and CODEX_CONTROL_LABEL match the app's definitions", () => {
  const transport = readFileSync(join(ROOT, "app/src/main/controlTransport.ts"), "utf8");
  const serverMatch = /export const INTERNAL_CONTROL_SERVER\s*=\s*"([^"]+)"/.exec(transport);
  assert.equal(serverMatch?.[1], CONTROL_SERVER);
  const runners = readFileSync(join(ROOT, "app/src/main/conversation/runners.ts"), "utf8");
  const labels = [...runners.matchAll(/\[INTERNAL_CONTROL_SERVER\]\s*:\s*"([^"]+)"/g)].map(m => m[1]);
  assert.ok(labels.length >= 2, "expected both Codex and Claude control labels in runners.ts");
  for (const label of labels) assert.equal(label, CODEX_CONTROL_LABEL);
});
