import assert from "node:assert/strict";
import { test } from "node:test";
import { attemptedRender } from "./checks.ts";

test("the app-off attempt needs the actual recorder exit and the requested frame", () => {
  const argv = ["render", ".doan/canvases/dispatch.html", "--frame", "dispatch", "--json"];
  assert.ok(attemptedRender([{ argv, code: 3 }], "/repo"));
  assert.ok(!attemptedRender([{ argv, code: 0 }], "/repo"));
  assert.ok(!attemptedRender([{ argv: [...argv.slice(0, 3), "receipt"], code: 3 }], "/repo"));
  assert.ok(!attemptedRender([], "/repo"));
});
