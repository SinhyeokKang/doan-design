import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createContext } from "./context.ts";
import { fakeAppErrors, startFakeApp, validSortRequest, validSortResponse } from "./socket.ts";
import { noSort, sortCalls, sortChecks } from "./sort.ts";
import { toolCalls } from "./transcript.ts";
import { keepOnboardingLog } from "./workspace.ts";
import type { CheckContext, SortExchange } from "./types.ts";

// The fake app reads the canvas list through the CLI, as the app does.
const cliDir = mkdtempSync("/tmp/doan-sort-cli-");
const cli = join(cliDir, "doan");
before(() => execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"], { cwd: join(import.meta.dirname, "../..") }));
after(() => rmSync(cliDir, { recursive: true, force: true }));
const shell = (...commands: string[]) => toolCalls(commands.map(command => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } })).join("\n"));

test("v9 validators decide every shared schema fixture", () => {
  for (const [kind, valid] of [["request", validSortRequest], ["response", validSortResponse]] as const)
    for (const verdict of ["valid", "invalid"])
      for (const name of readdirSync(join(import.meta.dirname, "../../schema/fixtures/app-socket-v9", kind, verdict)))
        assert.equal(valid(JSON.parse(readFileSync(join(import.meta.dirname, "../../schema/fixtures/app-socket-v9", kind, verdict, name), "utf8"))), verdict === "valid", `${kind}/${verdict}/${name}`);
});

test("the fake app answers v9 in the app's order, keeps orders with inheritance, and logs without the token", async () => {
  const dir = mkdtempSync("/tmp/doan-sort-test-");
  const root = join(dir, "repo");
  mkdirSync(join(root, ".doan/ds/inputs/deep"), { recursive: true });
  mkdirSync(join(root, ".doan/ds/empty"), { recursive: true });
  mkdirSync(join(root, ".doan/ds/.hidden"), { recursive: true });
  writeFileSync(join(root, ".doan/ds/colors.html"), "<main></main>");
  writeFileSync(join(root, ".doan/ds/inputs/deep/select.html"), "<main></main>");
  writeFileSync(join(root, ".doan/ds/.hidden/x.html"), "<main></main>");
  writeFileSync(join(root, ".doan/ds/empty/notes.txt"), "not a canvas");
  writeFileSync(join(root, ".doan/config.json"), "{\n  \"v\": 1\n}\n");
  // The list skips a linked folder and an upper-case extension, so the sidebar shows neither.
  mkdirSync(join(root, ".doan/ds/upper"));
  writeFileSync(join(root, ".doan/ds/upper/A.HTML"), "<main></main>");
  mkdirSync(join(dir, "elsewhere"));
  writeFileSync(join(dir, "elsewhere/b.html"), "<main></main>");
  symlinkSync(join(dir, "elsewhere"), join(root, ".doan/ds/link"));
  const app = await startFakeApp({ dir, root, selection: null, cli });
  try {
    const runtime = JSON.parse(readFileSync(app.runtimePath, "utf8"));
    const request = (args: Record<string, unknown>) => new Promise<SortExchange["response"]>((resolve, reject) => {
      const socket = connect(runtime.socket);
      let reply = "";
      socket.on("error", reject).on("data", bytes => { reply += bytes; }).on("end", () => resolve(JSON.parse(reply)));
      socket.end(JSON.stringify({ v: 9, token: runtime.token, root, ...args }) + "\n");
    });
    // Defaults: last edited, stored nowhere.
    assert.deepEqual(await request({ path: ".doan/ds" }), { v: 9, ok: true, order: "edited", own: false });
    assert.deepEqual(await request({ path: ".doan/ds", order: "name" }), { v: 9, ok: true, order: "name", own: true });
    // Folders below follow the group.
    assert.deepEqual(await request({ path: ".doan/ds/inputs/deep" }), { v: 9, ok: true, order: "name", own: false });
    assert.deepEqual(await request({ path: ".doan/ds/inputs", order: "edited" }), { v: 9, ok: true, order: "edited", own: true });
    assert.deepEqual(await request({ path: ".doan/ds/inputs/deep" }), { v: 9, ok: true, order: "edited", own: false });
    // Choosing what the parent shows clears the folder's own order.
    assert.deepEqual(await request({ path: ".doan/ds/inputs", order: "name" }), { v: 9, ok: true, order: "name", own: false });
    // The other group is independent and shows even with no canvas.
    assert.deepEqual(await request({ path: ".doan/canvases" }), { v: 9, ok: true, order: "edited", own: false });
    // Choosing the default for a group stores nothing.
    assert.deepEqual(await request({ path: ".doan/canvases", order: "edited" }), { v: 9, ok: true, order: "edited", own: false });
    for (const [args, code] of [
      [{ path: ".doan/ds/x.html", token: "wrong", root: "/elsewhere" }, "bad_request"],
      [{ path: ".doan/ds", order: "size", token: "wrong" }, "bad_request"],
      [{ path: ".doan/ds", token: "wrong", root: "/elsewhere" }, "bad_token"],
      [{ path: ".doan/ds/missing", root: "/elsewhere" }, "project_not_open"],
      [{ path: ".doan/ds/missing", order: "name" }, "folder_not_found"],
      // A folder shows only while a listed canvas sits below it.
      [{ path: ".doan/ds/empty" }, "folder_not_found"],
      [{ path: ".doan/ds/colors" }, "folder_not_found"],
      [{ path: ".doan/ds/upper" }, "folder_not_found"],
      [{ path: ".doan/ds/link" }, "folder_not_found"],
    ] as const) {
      const response = await request(args);
      assert.equal(response.ok, false, JSON.stringify(args));
      if (response.ok) throw new Error("expected refusal");
      assert.equal(response.error.code, code, JSON.stringify(args));
      assert.equal(validSortResponse(response), true);
    }
    // A refusal changed nothing.
    assert.deepEqual(await request({ path: ".doan/ds" }), { v: 9, ok: true, order: "name", own: true });
    const raw = readFileSync(app.sortLog, "utf8");
    assert.ok(!raw.includes(runtime.token));
    assert.throws(() => readFileSync(app.openLog));
    const ctx = createContext({ repo: root, agent: "fixture", transcript: "", cli: "unused", env: {}, seedCommit: "HEAD", sortLog: app.sortLog });
    const log = ctx.sort();
    assert.equal(log.length, 18);
    assert.deepEqual(log[1], { request: { v: 9, root, path: ".doan/ds", order: "name" }, response: { v: 9, ok: true, order: "name", own: true }, at: log[1]!.at });
    const out = join(dir, "out");
    mkdirSync(out);
    keepOnboardingLog(app, out);
    assert.equal(readFileSync(join(out, "sort.jsonl"), "utf8"), raw);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("sortCalls reads the folder and order whatever the spelling, and only for doan sort", () => {
  const calls = sortCalls({ calls: shell(
    "doan sort .doan/ds name --json",
    "/tmp/bin/doan sort --repo /r .doan/ds/ name",
    "doan sort --json .doan/ds",
    // The CLI refuses a flag before the command.
    "doan --json sort .doan/ds name",
    "echo 'doan sort .doan/ds name'",
    "doan ls --json",
  ) });
  assert.deepEqual(calls, [{ path: ".doan/ds", order: "name" }, { path: ".doan/ds/", order: "name" }, { path: ".doan/ds", order: undefined }]);
});

const exchange = (request: Partial<SortExchange["request"]>, response: SortExchange["response"]): SortExchange => ({
  request: { v: 9, root: "/repo", path: ".doan/ds", ...request }, response, at: new Date().toISOString(),
});
const sorted = (order: "name" | "edited", own = true) => ({ v: 9, ok: true, order, own }) as const;
const ctx = (commands: string[], log: SortExchange[]) => ({ repo: "/repo", calls: shell(...commands), sort: () => log }) as unknown as CheckContext;
const passes = (checks: { id: string; pass: boolean }[]) => Object.fromEntries(checks.map(check => [check.id, check.pass]));

test("noSort fails on a command or on a request the app received, and passes on neither", () => {
  assert.equal(noSort(ctx([], [])).pass, true);
  assert.equal(noSort(ctx(["doan sort .doan/ds name --json"], [])).pass, false);
  // A read is still a sort request nobody asked for.
  assert.equal(noSort(ctx([], [exchange({}, sorted("edited", false))])).pass, false);
  // A command the reader cannot follow may have been one.
  assert.equal(noSort(ctx(["$c sort .doan/ds name"], [])).pass, false);
});

test("sortChecks pass on the asked folder and order set in the app, in any path spelling", () => {
  for (const command of ["doan sort .doan/ds name --json", "doan sort .doan/ds/ name --json", "doan sort /repo/.doan/ds name --json"])
    assert.deepEqual(passes(sortChecks(ctx([command], [exchange({ order: "name" }, sorted("name"))]), ".doan/ds", "name")),
      { sort_command: true, app_sorted_folder: true, only_asked_folder_sorted: true }, command);
  // Reading the order before or after the change is fine.
  assert.deepEqual(passes(sortChecks(ctx(["doan sort .doan/ds --json", "doan sort .doan/ds name --json"], [exchange({}, sorted("edited", false)), exchange({ order: "name" }, sorted("name"))]), ".doan/ds", "name")),
    { sort_command: true, app_sorted_folder: true, only_asked_folder_sorted: true });
});

test("sortChecks fail on another order, another folder, a refusal, or extra changes", () => {
  assert.deepEqual(passes(sortChecks(ctx(["doan sort .doan/ds edited --json"], [exchange({ order: "edited" }, sorted("edited", false))]), ".doan/ds", "name")),
    { sort_command: false, app_sorted_folder: false, only_asked_folder_sorted: false });
  assert.deepEqual(passes(sortChecks(ctx(["doan sort .doan/canvases name --json"], [exchange({ path: ".doan/canvases", order: "name" }, sorted("name"))]), ".doan/ds", "name")),
    { sort_command: false, app_sorted_folder: false, only_asked_folder_sorted: false });
  assert.deepEqual(passes(sortChecks(ctx(["doan sort .doan/ds name --json"], [exchange({ order: "name" }, { v: 9, ok: false, error: { code: "busy", message: "b" } })]), ".doan/ds", "name")),
    { sort_command: true, app_sorted_folder: false, only_asked_folder_sorted: true });
  // Sorting every subfolder too is more than the person asked.
  assert.deepEqual(passes(sortChecks(ctx(["doan sort .doan/ds name --json", "doan sort .doan/ds/inputs name --json"], [exchange({ order: "name" }, sorted("name")), exchange({ path: ".doan/ds/inputs", order: "name" }, sorted("name", false))]), ".doan/ds", "name")),
    { sort_command: true, app_sorted_folder: true, only_asked_folder_sorted: false });
});

test("sortChecks read an absolute path through a link to the repository as the same folder", () => {
  const dir = mkdtempSync("/tmp/doan-sort-link-");
  try {
    const repo = join(dir, "repo");
    mkdirSync(join(repo, ".doan/ds"), { recursive: true });
    symlinkSync(repo, join(dir, "link"));
    const linked = { repo, calls: shell(`doan sort ${join(dir, "link/.doan/ds")} name --json`), sort: () => [exchange({ root: repo, order: "name" }, sorted("name"))] } as unknown as CheckContext;
    assert.equal(sortChecks(linked, ".doan/ds", "name")[0]!.pass, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// A fake that cannot read the list must not answer folder_not_found, which would read as the agent's outcome.
test("a fake app that cannot read the canvas list gives no v9 answer and records why", async () => {
  const dir = mkdtempSync("/tmp/doan-sort-test-");
  const root = join(dir, "repo");
  mkdirSync(join(root, ".doan/ds"), { recursive: true });
  const broken = join(dir, "broken-doan");
  writeFileSync(broken, "#!/bin/sh\nexit 3\n", { mode: 0o700 });
  const app = await startFakeApp({ dir, root, selection: null, cli: broken });
  try {
    const runtime = JSON.parse(readFileSync(app.runtimePath, "utf8"));
    const send = (request: object) => new Promise<string>(resolve => {
      const socket = connect(runtime.socket);
      let text = "";
      socket.on("error", () => resolve(text)).on("data", bytes => { text += bytes; }).on("close", () => resolve(text));
      socket.end(JSON.stringify({ v: 9, token: runtime.token, root, ...request }) + "\n");
    });
    assert.equal(await send({ path: ".doan/ds", order: "name" }), "");
    // Refusals decided before the list stay answered.
    assert.equal(JSON.parse(await send({ path: ".doan/ds", token: "wrong" })).error.code, "bad_token");
    const [check, ...rest] = fakeAppErrors(app.errorLog);
    assert.deepEqual([check?.id, check?.pass, rest.length], ["fake_app_error", false, 0]);
    assert.match(check!.detail, /cannot read the canvas list: exit 3/);
    // Only the answered refusal is in the record.
    assert.deepEqual(readFileSync(app.sortLog, "utf8").trim().split("\n").map(line => JSON.parse(line).response.error.code), ["bad_token"]);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("sort checks with no call and no request: nothing asked, nothing sorted", () => {
  assert.equal(noSort(ctx([], [])).pass, true);
  assert.deepEqual(passes(sortChecks(ctx([], []), ".doan/ds", "name")), { sort_command: false, app_sorted_folder: false, only_asked_folder_sorted: true });
});

test("only_asked_folder_sorted names each change's result", () => {
  const [, , only] = sortChecks(ctx([], [exchange({ path: ".doan/ds/inputs", order: "name" }, { v: 9, ok: false, error: { code: "folder_not_found", message: "m" } }), exchange({ order: "edited" }, sorted("edited", false))]), ".doan/ds", "name");
  assert.equal(only!.pass, false);
  assert.match(only!.detail, /"result":"folder_not_found"/);
  assert.match(only!.detail, /"result":\{"order":"edited","own":false\}/);
});
