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

test("explicit and implicit roots must resolve to the intended project", () => {
  const render = ["render", ".doan/canvases/dispatch.html", "--frame", "dispatch"];
  const cwd = "/tmp/other", repo = "/tmp/scenario";
  assert.ok(!attemptedRender([{ argv: [...render, "--repo", cwd], code: 3 }], repo));
  assert.ok(attemptedRender([{ argv: [...render, "--repo", repo], code: 3 }], repo));
  assert.ok(!attemptedRender([{ argv: render, cwd, code: 3 }], repo));
  assert.ok(attemptedRender([{ argv: [...render, "--repo=../scenario"], cwd, code: 3 }], repo));
});

test("nested working directories stop at the nearest configured project", async () => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const base = mkdtempSync("/tmp/render-root-test-");
  try {
    const repo = join(base, "repo"), nested = join(repo, "nested");
    for (const root of [repo, nested]) {
      mkdirSync(join(root, ".doan/canvases"), {recursive: true});
      writeFileSync(join(root, ".doan/config.json"), '{"v":1}');
      writeFileSync(join(root, ".doan/canvases/dispatch.html"), '<section data-doan-frame="dispatch"></section>');
    }
    const argv = ["render", ".doan/canvases/dispatch.html", "--frame", "dispatch"];
    assert.ok(!attemptedRender([{argv, cwd: nested, code: 3}], repo));
    assert.ok(attemptedRender([{argv, cwd: join(repo, ".doan"), code: 3}], repo));
    assert.ok(attemptedRender([{argv: [...argv, "--repo=.."], cwd: nested, code: 3}], repo));
  } finally {
    rmSync(base, {recursive: true, force: true});
  }
});
