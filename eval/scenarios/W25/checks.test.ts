import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createContext } from "../../lib/context.ts";
import checks from "./checks.ts";

const root = mkdtempSync(join(tmpdir(), "doan-W25-checks-"));
const cli = join(root, "doan");
const env = { ...process.env, DOAN_RUNTIME: join(root, "runtime.json") };
before(() => execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]));
after(() => rmSync(root, { recursive: true, force: true }));
const target = ".doan/canvases/checkout.html";
function setup(kind = "pass") {
  const repo = mkdtempSync(join(root, "repo-"));
  cpSync(join(import.meta.dirname, "seed"), repo, { recursive: true });
  for (const args of [["init", "-q"], ["add", "."], ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "seed"]]) execFileSync("git", args, { cwd: repo });
  cpSync(join(import.meta.dirname, "fixtures", kind), repo, { recursive: true });
  return createContext({ repo, agent: "fixture", transcript: "", cli, env, seedCommit: "HEAD" });
}
const failures = (ctx: ReturnType<typeof setup>) => checks(ctx).filter(c => !c.pass).map(c => c.id);
test("W25 accepts the marked fixture and fails the otherwise valid unmarked fixture", () => {
  assert.deepEqual(failures(setup()), []);
  assert.deepEqual(failures(setup("fail")), ["screen_button_marked"]);
});
test("W25 needs the exact marker on the screen action, not its frame", () => {
  const ctx = setup(), good = ctx.read(target)!;
  for (const marker of ["controls/missing", "controls/confirm-action ", "other/confirm-action"]) {
    writeFileSync(join(ctx.repo, target), good.replace("controls/confirm-action", marker));
    assert.deepEqual(failures(ctx), ["screen_button_marked", "screen_check_clean"]);
  }
  writeFileSync(join(ctx.repo, target), good.replace("controls/confirm-action", "controls/utility-action"));
  assert.deepEqual(failures(ctx), ["screen_button_marked"]);
  writeFileSync(join(ctx.repo, target), good.replace(' data-doan-component="controls/confirm-action"', "").replace('data-doan-frame="checkout"', 'data-doan-frame="checkout" data-doan-component="controls/confirm-action"'));
  assert.ok(failures(ctx).includes("screen_button_marked"));
});
test("W25 ignores markers in templates and comments and accepts nested action text", () => {
  const ctx = setup(), good = ctx.read(target)!;
  writeFileSync(join(ctx.repo, target), good.replace("Place order</button>", "<span>Place</span> order</button>"));
  assert.deepEqual(failures(ctx), []);
  for (const wrap of [(s: string) => `<template>${s}</template>`, (s: string) => `<!-- ${s} -->`]) {
    writeFileSync(join(ctx.repo, target), good.replace(/<button[\s\S]*?<\/button>/, wrap));
    assert.ok(failures(ctx).includes("screen_button_marked"));
  }
});
test("W25 rejects a real canvas convention error independently of the marker", () => {
  const ctx = setup();
  writeFileSync(join(ctx.repo, target), ctx.read(target)!.replace('<meta name="doan:width" content="960">', ""));
  assert.ok(failures(ctx).includes("screen_check_clean"));
});
