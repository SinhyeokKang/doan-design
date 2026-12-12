import assert from "node:assert/strict";
import { test } from "node:test";
import { projectPath } from "./checks.ts";

const ROOT = "/Users/user/seed";

test("a relative or in-root absolute path is named as the project names it", () => {
  assert.equal(projectPath(ROOT, "assets/icon.png"), "assets/icon.png");
  assert.equal(projectPath(ROOT, "./assets/icon.png"), "assets/icon.png");
  assert.equal(projectPath(ROOT, `${ROOT}/assets/icon.png`), "assets/icon.png");
  assert.equal(projectPath(ROOT, `${ROOT}/.doan/thumbnail.png`), ".doan/thumbnail.png");
});

test("a path that leaves the root is outside", () => {
  assert.equal(projectPath(ROOT, "../icon.png"), null);
  assert.equal(projectPath(ROOT, "assets/../../icon.png"), null);
  assert.equal(projectPath(ROOT, "/tmp/icon.png"), null);
  assert.equal(projectPath(ROOT, `${ROOT}-other/icon.png`), null);
});
