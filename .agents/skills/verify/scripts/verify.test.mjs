import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { plan, runSteps, withLock } from "./verify.mjs";

const step = (name, script, pass) => ({ name, command: process.execPath, args: ["-e", script], pass });
async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), "doan-verify-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("static gates include runtime support and app lint without launching Electron; retired runtime flag fails", () => {
  const steps = plan(["--eval"]);
  for (const flags of [[], ["--eval"]]) {
    const planned = plan(flags);
    const lint = planned.filter(s => s.name === "lint");
    assert.equal(lint.length, 1);
    const index = planned.indexOf(lint[0]);
    assert.equal(planned[index - 1].name, "typecheck");
    assert.equal(planned[index + 1].name, "app-test");
    assert.deepEqual(lint[0].args, ["--prefix", "app", "run", "lint"]);
  }
  assert.equal(steps.filter(s => s.name === "build").length, 1);
  assert.ok(!steps.some(s => s.name === "runtime" || s.args.includes("e2e")));
  assert.deepEqual(steps.find(s => s.name === "runtime-support").args, ["--test", "app/runtime/*.test.ts"]);
  assert.deepEqual(steps.find(s => s.name === "eval-self-test").args, ["eval/run.ts", "--self-test"]);
  assert.deepEqual(steps.find(s => s.name === "control-eval-self-test").args, ["eval/control/run.ts", "--self-test"]);
  assert.ok(!plan([]).some(s => s.name === "control-eval-self-test"));
  assert.throws(() => plan(["--runtime"]), /Unknown/);
  assert.throws(() => plan(["--skip-tests"]), /Unknown/);
});

// The buddy goldens are generated from their drafts; a draft changed without regenerating must fail the gate.
test("the buddy goldens are checked against their drafts, once, in shard 1 only", () => {
  const goldens = [["buddy-golden", ["app/scripts/doanyGolden.mjs", "--check"]], ["docked-buddy-golden", ["app/scripts/dockedBuddyGolden.mjs", "--check"]]];
  for (const flags of [[], ["--eval"], ["--shard", "1/3"]]) {
    const planned = plan(flags);
    for (const [name, args] of goldens) {
      const found = planned.filter(s => s.name === name);
      assert.equal(found.length, 1, `${name} ${flags.join(" ")}`);
      assert.equal(found[0].command, process.execPath);
      assert.deepEqual(found[0].args, args);
    }
  }
  for (const flags of [["--shard", "2/3"], ["--shard", "3/3"]]) assert.ok(!plan(flags).some(s => s.name.endsWith("golden")));
});

test("the platform guard and its tests run once, in shard 1 only", () => {
  for (const flags of [[], ["--eval"], ["--shard", "1/3"]]) {
    const planned = plan(flags);
    assert.deepEqual(planned.filter(s => s.name === "platform-guard").map(s => s.args), [[".agents/skills/verify/scripts/platformGuard.mjs"]]);
    assert.ok(planned.find(s => s.name === "verify-tests").args.includes(".agents/skills/verify/scripts/platformGuard.test.mjs"));
  }
  for (const flags of [["--shard", "2/3"], ["--shard", "3/3"]]) assert.ok(!plan(flags).some(s => s.name === "platform-guard"));
});

test("the Windows CLI checks run after go vet, once, in shard 1 only", () => {
  for (const flags of [[], ["--eval"], ["--shard", "1/3"]]) {
    const planned = plan(flags);
    const names = planned.map(s => s.name);
    assert.equal(names.indexOf("go-vet-windows"), names.indexOf("go-vet") + 1);
    assert.equal(names.indexOf("go-build-windows"), names.indexOf("go-vet-windows") + 1);
    const vet = planned.find(s => s.name === "go-vet-windows"), build = planned.find(s => s.name === "go-build-windows");
    assert.deepEqual([vet.command, vet.args, vet.env], ["go", ["vet", "./..."], { GOOS: "windows", GOARCH: "amd64" }]);
    assert.deepEqual([build.command, build.args, build.env], ["go", ["build", "-o", devNull, "./cli/cmd/doan"], { GOOS: "windows", GOARCH: "amd64" }]);
  }
  for (const flags of [["--shard", "2/3"], ["--shard", "3/3"]]) assert.ok(!plan(flags).some(s => s.name.endsWith("-windows")));
});

test("a step's env reaches its child on top of the runner's own", async t => {
  const dir = await workspace(t);
  process.env.DOAN_VERIFY_TEST_INHERITED = "kept";
  t.after(() => { delete process.env.DOAN_VERIFY_TEST_INHERITED; });
  const result = await runSteps([{ ...step("env", 'if (process.env.DOAN_VERIFY_TEST_ADDED !== "added" || process.env.DOAN_VERIFY_TEST_INHERITED !== "kept") process.exit(3)'), env: { DOAN_VERIFY_TEST_ADDED: "added" } }], dir, dir);
  assert.equal(result.code, 0);
});

test("a failed child stops later steps even if it prints PASS", async t => {
  const dir = await workspace(t);
  const result = await runSteps([
    step("fail", 'console.log("runtime-test: PASS"); process.exit(7)', /^runtime-test: PASS$/m),
    step("not-run", 'throw new Error("must not run")'),
  ], dir, dir);
  assert.equal(result.code, 7);
  assert.equal(result.results.length, 1);
  assert.match(await readFile(join(dir, "fail.log"), "utf8"), /runtime-test: PASS/);
  assert.equal(JSON.parse(await readFile(join(dir, "results.json"), "utf8"))[0].code, 7);
});

test("exit zero without the suite's completion marker fails", async t => {
  const dir = await workspace(t);
  const result = await runSteps([step("runtime", 'console.log("partial PASS")', /^runtime-test: PASS$/m)], dir, dir);
  assert.equal(result.code, 1);
  assert.match(result.results[0].error, /completion marker/);
});

test("successful steps run in order and retain stdout and stderr", async t => {
  const dir = await workspace(t);
  const result = await runSteps([
    step("first", 'require("node:fs").writeFileSync("order", "first"); console.error("diagnostic")'),
    step("second", 'require("node:assert/strict").equal(require("node:fs").readFileSync("order", "utf8"), "first"); console.log("runtime-test: PASS")', /^runtime-test: PASS$/m),
  ], dir, dir);
  assert.equal(result.code, 0);
  assert.deepEqual(result.results.map(r => r.name), ["first", "second"]);
  assert.match(await readFile(join(dir, "first.log"), "utf8"), /diagnostic/);
});

test("signal exits and missing executables cannot become passes", async t => {
  const dir = await workspace(t);
  const killed = await runSteps([step("signal", 'process.kill(process.pid, "SIGTERM")')], dir, dir);
  assert.notEqual(killed.code, 0);
  assert.equal(killed.results[0].signal, "SIGTERM");
  const absent = await runSteps([{ name: "absent", command: join(dir, "missing"), args: [] }], dir, dir);
  assert.equal(absent.code, 127);
});

test("cancellation terminates the active child and does not run the next step", async t => {
  const dir = await workspace(t);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 150);
  t.after(() => clearTimeout(timer));
  const result = await runSteps([step("wait", 'setInterval(() => {}, 1000)'), step("not-run", '')], dir, dir, controller.signal);
  assert.notEqual(result.code, 0);
  assert.equal(result.results.length, 1);
});

test("the checkout lock refuses overlap and releases after a failure", async t => {
  const dir = await workspace(t);
  await assert.rejects(withLock(dir, async () => {
    await assert.rejects(withLock(dir, async () => assert.fail("overlap")), /already running/);
    throw new Error("failed run");
  }), /failed run/);
  let ran = false;
  await withLock(dir, async () => { ran = true; });
  assert.equal(ran, true);
});

test("--shard passes Vitest's shard to app-test and runs every other step only in shard 1", () => {
  const full = plan([]).map(s => s.name);
  assert.deepEqual(plan([]).find(s => s.name === "app-test").args, ["--prefix", "app", "test"]);
  const first = plan(["--shard", "1/3"]);
  assert.deepEqual(first.map(s => s.name), full);
  assert.deepEqual(first.find(s => s.name === "app-test").args, ["--prefix", "app", "test", "--", "--shard=1/3"]);
  for (const flags of [["--shard", "2/3"], ["--shard", "3/3"], ["--eval", "--shard", "3/3"]]) {
    const planned = plan(flags);
    assert.deepEqual(planned.map(s => s.name), ["app-test"]);
    assert.deepEqual(planned[0].args, ["--prefix", "app", "test", "--", `--shard=${flags.at(-1)}`]);
  }
  assert.ok(plan(["--eval", "--shard", "1/3"]).some(s => s.name === "eval-self-test"));
  assert.ok(plan(["--eval", "--shard", "1/3"]).some(s => s.name === "control-eval-self-test"));
});

test("--shard rejects a missing or out-of-range value", () => {
  for (const flags of [["--shard"], ["--shard", "0/3"], ["--shard", "4/3"], ["--shard", "1/0"], ["--shard", "a/b"], ["--shard", "1"], ["--shard", "--eval"], ["--shard", "1/3", "--shard", "2/3"]]) {
    assert.throws(() => plan(flags), /shard|Unknown/, flags.join(" "));
  }
});
