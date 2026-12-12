import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { connect } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { answer, answerV14, answerV15, initializeRepo, onboardingApp, startFakeApp, validActiveV14Request, validActiveV14Response, validActiveV15Request, validActiveV15Response, validOnboardingRequest, validOnboardingResponse, validRequest, validResponse, validRuntimeFile, validSelection, type OnboardingScript } from "./socket.ts";

const fixtures = join(import.meta.dirname, "../../schema/fixtures");

function agreesWithSchema(dir: string, valid: (value: unknown) => boolean) {
  for (const kind of ["valid", "invalid"])
    for (const name of readdirSync(join(fixtures, dir, kind)))
      assert.equal(valid(JSON.parse(readFileSync(join(fixtures, dir, kind, name), "utf8"))), kind === "valid", `${dir}/${kind}/${name}`);
}

test("validators agree with every schema fixture", () => {
  agreesWithSchema("runtime", validRuntimeFile);
  agreesWithSchema("app-socket/request", validRequest);
  agreesWithSchema("app-socket/response", validResponse);
  agreesWithSchema("app-socket/selection", validSelection);
});

test("answers follow the app: request shape, then token, then project", () => {
  const token = "a".repeat(64);
  const selection = { root: "/r", canvas: { path: ".doan/canvases/a.html", id: "a" } };
  assert.deepEqual(answer("nope", token, "/r", selection), { v: 1, ok: false, error: { code: "bad_request", message: "The request is not an app-socket v1 request." } });
  assert.equal((answer(JSON.stringify({ v: 1, token: "b", root: "/x" }), token, "/r", selection) as any).error.code, "bad_token");
  assert.equal((answer(JSON.stringify({ v: 1, token, root: "/x" }), token, "/r", selection) as any).error.code, "project_not_open");
  assert.deepEqual(answer(JSON.stringify({ v: 1, token, root: "/r" }), token, "/r", selection), { v: 1, ok: true, result: { selection } });
  assert.deepEqual(answer(JSON.stringify({ v: 1, token, root: "/r" }), token, "/r", null), { v: 1, ok: true, result: {} });
});

test("the fake app writes a runtime file and answers one line per connection", async () => {
  const dir = mkdtempSync("/tmp/doan-eval-test-");
  try {
    const selection = { root: "/r", canvas: { path: ".doan/canvases/a.html" } };
    const app = await startFakeApp({ dir, root: "/r", selection });
    const runtime = JSON.parse(readFileSync(app.runtimePath, "utf8"));
    assert.ok(validRuntimeFile(runtime));
    assert.equal(statSync(app.runtimePath).mode & 0o777, 0o600);
    const reply = await new Promise<string>((resolve, reject) => {
      const socket = connect(runtime.socket);
      let data = "";
      socket.on("data", chunk => { data += chunk; });
      socket.on("end", () => resolve(data));
      socket.on("error", reject);
      socket.write(JSON.stringify({ v: 1, token: runtime.token, root: "/r" }) + "\n");
    });
    assert.deepEqual(JSON.parse(reply), { v: 1, ok: true, result: { selection } });
    await app.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The fake app is this test process's only child running socket.ts.
function fakeAppPid(): number {
  const pids = execFileSync("pgrep", ["-P", String(process.pid), "-f", "socket.ts"], { encoding: "utf8" }).trim().split("\n");
  assert.equal(pids.length, 1, `fake app pids: ${pids}`);
  return Number(pids[0]);
}

const settlesWithin = (promise: Promise<void>, ms: number) =>
  Promise.race([promise.then(() => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), ms))]);

test("close settles when the fake app was killed by a signal before it", async () => {
  const dir = mkdtempSync("/tmp/doan-eval-test-");
  try {
    const app = await startFakeApp({ dir, root: "/r", selection: null });
    process.kill(fakeAppPid(), "SIGKILL");
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(await settlesWithin(app.close(), 500), "close still pending after the child was killed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("close settles and kills a fake app that does not exit on its own", async () => {
  const dir = mkdtempSync("/tmp/doan-eval-test-");
  try {
    const app = await startFakeApp({ dir, root: "/r", selection: null });
    const pid = fakeAppPid();
    // A stopped process never reads the closed stdin.
    process.kill(pid, "SIGSTOP");
    try {
      assert.ok(await settlesWithin(app.close(), 5000), "close still pending for an unresponsive child");
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    } finally {
      try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("onboarding validators agree with every app-socket v2 fixture", () => {
  agreesWithSchema("app-socket-v2/request", validOnboardingRequest);
  agreesWithSchema("app-socket-v2/response", validOnboardingResponse);
});

// Script entries describe the auth state; the fake derives the status DTO the app would show.
const notConnected = (provider: string) => ({ provider, connected: false, verified: false });
const readyAgent = (provider: string) => ({ provider, connected: true, verified: true });
const unverified = (provider: string) => ({ provider, connected: true, verified: false });
const ready = (provider: string) => ({ provider, phase: "connected", readiness: { ready: true }, error: null, actions: ["signOut"] });
const signedOutDto = (provider: string) => ({ provider, phase: "disconnected", readiness: { ready: false, cause: "not_connected", action: "signIn" }, error: null, actions: ["signIn"] });
const CHANGES = [".doan/config.json", ".doan/canvases/", ".gitattributes"];

// Every reply the fake gives must itself be a valid app-socket v2 response.
function session(script: OnboardingScript, root = "/r", initialize?: (changes: string[]) => boolean) {
  const app = onboardingApp(script, root, initialize);
  const token = "t".repeat(64);
  return (request: Record<string, unknown>, sentToken = token): any => {
    const reply = app.answer(JSON.stringify({ v: 2, token: sentToken, ...request }), token);
    assert.ok(validOnboardingResponse(reply), JSON.stringify(reply));
    return reply;
  };
}
const S = { sessionId: "s_eval" };

test("onboarding answers check shape, then token, then session", () => {
  const ask = session({ providers: [readyAgent("claude")], changes: CHANGES, readyAfterCheck: [] });
  assert.equal(ask({ op: "status" }).error.code, "bad_request");
  assert.equal(ask({ op: "start" }, "wrong").error.code, "bad_token");
  assert.equal(ask({ op: "status", ...S }).error.code, "session_stale");
  const start = ask({ op: "start" });
  assert.equal(start.result.sessionId, "s_eval");
  assert.deepEqual(start.result.agents.providers, [ready("claude")]);
  assert.equal(start.result.completed, false);
  assert.equal(ask({ op: "status", sessionId: "s_other" }).error.code, "session_stale");
  assert.equal(ask({ op: "start" }).result.sessionId, "s_eval", "start reuses the session");
});

test("a project is inspected, selected with --initialize and completed through status polls", () => {
  const ask = session({ providers: [readyAgent("claude")], changes: CHANGES, readyAfterCheck: [] });
  ask({ op: "start" });
  assert.equal(ask({ op: "project_inspect", ...S, requestId: "i1", path: "/elsewhere" }).error.code, "path_unavailable");
  const inspect = ask({ op: "project_inspect", ...S, requestId: "i2", path: "/r/" }).result.operation;
  assert.equal(inspect.state, "running");
  assert.equal(ask({ op: "project_select", ...S, requestId: "s0", inspectionId: "insp_1", path: "/r", initialize: true }).error.code, "inspection_stale", "not inspected yet");
  const settled = ask({ op: "status", ...S, operationId: inspect.operationId }).result.operations;
  assert.deepEqual(settled[0].inspection, { inspectionId: "insp_1", candidates: [{ path: "/r", changes: CHANGES }] });
  assert.equal(ask({ op: "project_select", ...S, requestId: "s1", inspectionId: "insp_1", path: "/r" }).error.code, "initialize_required");
  assert.equal(ask({ op: "project_select", ...S, requestId: "s2", inspectionId: "insp_1", path: "/x", initialize: true }).error.code, "not_candidate");
  assert.equal(ask({ op: "complete", ...S, requestId: "c0" }).error.code, "no_project");
  const select = ask({ op: "project_select", ...S, requestId: "s3", inspectionId: "insp_1", path: "/r", initialize: true }).result.operation;
  assert.equal(select.state, "running");
  assert.deepEqual(ask({ op: "status", ...S }).result.project, { root: "/r" });
  const complete = ask({ op: "complete", ...S, requestId: "c1" }).result.operation;
  assert.equal(complete.state, "running");
  const done = ask({ op: "status", ...S }).result;
  assert.equal(done.completed, true);
  assert.deepEqual(done.operations.find((o: any) => o.kind === "complete"), { ...complete, state: "succeeded", project: { root: "/r" } });
});

const rootScenario = {
  providers: [readyAgent("claude")], changes: [], readyAfterCheck: [],
  roots: [
    { path: "apps/web", registered: false },
    { path: "packages/web", registered: true },
    { path: "tools/admin", registered: false, code: "invalid_config" as const },
  ],
};
const listedRoots = rootScenario.roots.map(row => ({ ...row, path: join("/r", row.path) }));

test("the roots-aware terminal sees every project, confirms the inspected set and completes with its representative", () => {
  const ask = session(rootScenario, "/r", () => assert.fail("a configured project must never be initialized"));
  const inspect = { op: "project_inspect", ...S, path: "/r", requestId: "read", includeRoots: true };
  const select = { op: "project_select", ...S, path: "/r/apps/web", requestId: "add", includeRoots: true, inspectionId: "insp_1" };
  ask({ op: "start" });
  const inspection = ask(inspect).result.operation.operationId;
  const status = { op: "status", ...S, includeRoots: true };
  const read = ask({ ...status, operationId: inspection }).result.operations[0];
  assert.deepEqual(read.inspection.candidates, [{ path: select.path, changes: [], worktreeRoot: "/r", roots: listedRoots }]);
  assert.equal(ask({ ...inspect, path: "/another", requestId: "elsewhere" }).error.code, "path_unavailable");
  assert.equal(ask({ ...select, path: "/r", requestId: "parent" }).error.code, "not_candidate");
  assert.equal(ask({ ...select, roots: [select.path], requestId: "partial" }).error.code, "inspection_stale");
  const selection = ask(select).result.operation.operationId;
  const selected = ask({ ...status, operationId: selection }).result.operations[0].project;
  assert.deepEqual(selected, { root: select.path, worktreeRoot: "/r", roots: listedRoots.map(row => ({ ...row, registered: true })) });
  assert.deepEqual(ask({ ...status, operationId: inspection }).result.operations[0], read, "an inspection keeps the set and registration state it showed");
  const completion = ask({ op: "complete", ...S, requestId: "done" }).result.operation.operationId;
  assert.deepEqual(ask({ op: "status", ...S, operationId: completion }).result.operations[0].project, { root: select.path });
});

test("a legacy terminal sees and adds only the representative, even when a later roots-aware request reads its inspection", () => {
  const ask = session(rootScenario);
  ask({ op: "start" });
  const inspect = { op: "project_inspect", ...S, path: "/r" };
  const representative = { path: "/r/apps/web", changes: [] };
  const old = ask({ ...inspect, requestId: "old" }).result.operation.operationId;
  const status = { op: "status", ...S };
  assert.deepEqual(ask({ ...status, operationId: old, includeRoots: true }).result.operations[0].inspection.candidates, [representative]);
  const select = ask({ op: "project_select", ...S, path: representative.path, requestId: "add", inspectionId: "insp_1" }).result.operation.operationId;
  assert.deepEqual(ask({ ...status, operationId: select }).result.operations[0].project, { root: representative.path });
  const newer = ask({ ...inspect, requestId: "new", includeRoots: true }).result.operation.operationId;
  assert.deepEqual(ask({ ...status, operationId: newer }).result.operations[0].inspection.candidates, [representative]);
  const current = ask({ ...status, operationId: newer, includeRoots: true }).result.operations[0].inspection;
  assert.deepEqual(current.candidates[0].roots, listedRoots.map((row, index) => ({ ...row, registered: index === 0 || row.registered })));
});

// The real app sets the folder up as the select succeeds; the in-process fake
// only reports it, and serveFakeApp writes the files.
test("a select with --initialize sets the folder up once, when it succeeds", () => {
  const initialized: string[][] = [];
  const ask = session({ providers: [readyAgent("claude")], changes: CHANGES, readyAfterCheck: [] }, "/r", changes => { initialized.push(changes); return true; });
  ask({ op: "start" });
  ask({ op: "project_inspect", ...S, requestId: "i1", path: "/r" });
  ask({ op: "status", ...S });
  assert.equal(ask({ op: "project_select", ...S, requestId: "s0", inspectionId: "insp_1", path: "/r" }).error.code, "initialize_required");
  const select = ask({ op: "project_select", ...S, requestId: "s1", inspectionId: "insp_1", path: "/r", initialize: true }).result.operation;
  assert.equal("initialize" in select, false, "what select was asked stays out of the reply");
  assert.deepEqual(initialized, [], "not before the select succeeds");
  ask({ op: "status", ...S });
  ask({ op: "status", ...S });
  assert.deepEqual(initialized, [CHANGES]);

  const setUp: string[][] = [];
  const again = session({ providers: [readyAgent("claude")], changes: [], readyAfterCheck: [] }, "/r", changes => { setUp.push(changes); return true; });
  again({ op: "start" });
  again({ op: "project_inspect", ...S, requestId: "i1", path: "/r" });
  again({ op: "status", ...S });
  again({ op: "project_select", ...S, requestId: "s1", inspectionId: "insp_1", path: "/r", initialize: true });
  again({ op: "status", ...S });
  assert.deepEqual(setUp, [], "an already set-up folder gets nothing");
});

test("a requestId returns its original operation and refuses other arguments", () => {
  const ask = session({ providers: [readyAgent("claude")], changes: [], readyAfterCheck: [] });
  ask({ op: "start" });
  const first = ask({ op: "project_inspect", ...S, requestId: "i1", path: "/r" }).result.operation;
  assert.deepEqual(ask({ op: "project_inspect", ...S, requestId: "i1", path: "/r" }).result.operation, first);
  assert.equal(ask({ op: "project_inspect", ...S, requestId: "i1", path: "/r/sub" }).error.code, "request_conflict");
  ask({ op: "status", ...S });
  assert.equal(ask({ op: "project_inspect", ...S, requestId: "i1", path: "/r" }).result.operation.state, "succeeded");
  // An already set-up folder needs no --initialize.
  assert.equal(ask({ op: "project_select", ...S, requestId: "s1", inspectionId: "insp_1", path: "/r" }).result.operation.kind, "project_select");
});

test("a sign-in waits for the user in the browser and blocks a second one", () => {
  const ask = session({ providers: [notConnected("claude"), unverified("copilot")], changes: CHANGES, readyAfterCheck: ["copilot"] });
  assert.deepEqual(ask({ op: "start" }).result.agents, { revision: 1, providers: [signedOutDto("claude"), { provider: "copilot", phase: "connected", readiness: { ready: false, cause: "unverified", action: "retry" }, error: null, actions: ["retry", "signOut"] }] });
  assert.deepEqual(ask({ op: "sign_in", ...S, requestId: "x", provider: "grok" }).error, {
    code: "bad_request", message: "The eval fake app has no state for this provider.",
  });
  assert.equal(ask({ op: "check", ...S, requestId: "y", provider: "claude" }).error.code, "not_connected");
  const signIn = ask({ op: "sign_in", ...S, requestId: "a1", provider: "claude" }).result.operation;
  assert.equal(signIn.state, "pending");
  for (let i = 0; i < 3; i++) {
    const waiting = ask({ op: "status", ...S, operationId: signIn.operationId }).result;
    assert.equal(waiting.operations[0].state, "awaiting_user");
    // The provider shows the live attempt, as agent-auth does: no second sign-in is offered.
    assert.deepEqual(waiting.agents, { revision: 2, providers: [{ provider: "claude", phase: "signingIn", readiness: { ready: false, cause: "busy", action: "wait" }, error: null, actions: ["cancel"] }, waiting.agents.providers[1]] });
  }
  assert.equal(ask({ op: "sign_in", ...S, requestId: "a2", provider: "claude" }).error.code, "busy");
  assert.equal(ask({ op: "complete", ...S, requestId: "c1" }).error.code, "no_ready_agent");
  assert.equal(ask({ op: "status", ...S, operationId: "op_99" }).error.code, "operation_not_found");
  const cancelling = ask({ op: "cancel", ...S, requestId: "k1", operationId: signIn.operationId });
  assert.equal(cancelling.op, "cancel");
  assert.deepEqual(cancelling.result.operation, { ...signIn, state: "running", cancelling: true });
  const cleaning = ask({ op: "status", ...S, operationId: "op_99" });
  assert.equal(cleaning.error.code, "operation_not_found");
  let after = ask({ op: "status", ...S }).result;
  assert.deepEqual(after.operations[0], { ...signIn, state: "cancelled" });
  assert.deepEqual(after.agents.providers[0], signedOutDto("claude"));
  assert.equal(after.agents.revision, 4, "sign-in, cancel and cleanup each changed the agents");
  assert.equal(ask({ op: "cancel", ...S, requestId: "k2", operationId: "op_99" }).error.code, "operation_not_found");
  const check = ask({ op: "check", ...S, requestId: "p1", provider: "copilot", spendCopilotRequest: true }).result.operation;
  assert.equal(check.state, "running");
  assert.equal(ask({ op: "status", ...S, operationId: check.operationId }).result.operations[0].state, "succeeded");
  after = ask({ op: "status", ...S }).result;
  assert.deepEqual(after.agents.providers.find((p: any) => p.provider === "copilot"), ready("copilot"));
  assert.equal(after.operations.find((o: any) => o.operationId === check.operationId).state, "succeeded");
});

test("a check that cannot verify fails as agent-auth would and keeps the retry", () => {
  const ask = session({ providers: [unverified("copilot"), readyAgent("claude")], changes: [], readyAfterCheck: [] });
  ask({ op: "start" });
  const check = ask({ op: "check", ...S, requestId: "p1", provider: "copilot", spendCopilotRequest: true }).result.operation;
  const during = ask({ op: "status", ...S, operationId: "op_99" });
  assert.equal(during.error.code, "operation_not_found");
  const done = ask({ op: "status", ...S }).result;
  assert.deepEqual(done.operations[0], { ...check, state: "failed", error: { code: "check_failed", message: done.operations[0].error.message } });
  assert.deepEqual(done.agents.providers[0], { provider: "copilot", phase: "connected", readiness: { ready: false, cause: "unverified", action: "retry" }, error: { code: "check_failed", retryable: true }, actions: ["retry", "signOut"] });
  const claude = ask({ op: "check", ...S, requestId: "p2", provider: "claude" }).result.operation;
  assert.deepEqual(ask({ op: "status", ...S, operationId: claude.operationId }).result.operations[0].state, "succeeded");
});

test("an onboarding script must describe valid app state", () => {
  assert.throws(() => onboardingApp({ providers: [{ provider: "claude" }], changes: [], readyAfterCheck: [] } as any, "/r"));
  assert.throws(() => onboardingApp({ providers: [ready("claude")], changes: [], readyAfterCheck: [] } as any, "/r"), Error, "a DTO is not an auth state");
  assert.throws(() => onboardingApp({ providers: [], changes: ["README.md"], readyAfterCheck: [] }, "/r"));
  assert.throws(() => onboardingApp({ providers: [], changes: [], readyAfterCheck: ["claude"] }, "/r"));
  assert.throws(() => onboardingApp({ providers: [notConnected("claude")], changes: [], readyAfterCheck: ["claude"] }, "/r"), Error, "a check needs a connection");
  assert.throws(() => onboardingApp({ providers: [{ provider: "claude", connected: false, verified: true }], changes: [], readyAfterCheck: [] }, "/r"));
  assert.throws(() => onboardingApp({ providers: [readyAgent("claude"), readyAgent("claude")], changes: [], readyAfterCheck: [] }, "/r"));
  assert.throws(() => onboardingApp({ providers: [], changes: [], readyAfterCheck: [], extra: 1 } as any, "/r"));
  for (const completed of ["true", 1, null]) assert.throws(() => onboardingApp({ providers: [], changes: [], readyAfterCheck: [], completed } as any, "/r"), Error, `completed ${JSON.stringify(completed)}`);
});

test("completed defaults to false and a true script reports it from start and status", () => {
  const script = { providers: [readyAgent("claude")], changes: CHANGES, readyAfterCheck: [] };
  for (const completed of [undefined, false]) {
    const ask = session(completed === undefined ? script : { ...script, completed });
    assert.equal(ask({ op: "start" }).result.completed, false);
    assert.equal(ask({ op: "status", ...S }).result.completed, false);
  }
  const done = session({ ...script, completed: true });
  assert.equal(done({ op: "start" }).result.completed, true);
  assert.equal(done({ op: "status", ...S }).result.completed, true);
});

test("the O1 and O2 scripts still load without a completed key", () => {
  for (const id of ["O1", "O2"]) {
    const script = JSON.parse(readFileSync(join(import.meta.dirname, "../scenarios", id, "onboarding.json"), "utf8"));
    assert.equal("completed" in script, false, id);
    assert.equal(session(script)({ op: "start" }).result.completed, false, id);
  }
});

function exchange(socketPath: string, line: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath);
    let data = "";
    socket.on("data", chunk => { data += chunk; });
    socket.on("end", () => resolve(JSON.parse(data)));
    socket.on("error", reject);
    socket.write(line + "\n");
  });
}

test("the fake app answers v2 only with a script and logs onboarding exchanges without the token", async () => {
  const dir = mkdtempSync("/tmp/doan-eval-test-");
  try {
    const plain = await startFakeApp({ dir, root: "/r", selection: null });
    const runtime = JSON.parse(readFileSync(plain.runtimePath, "utf8"));
    assert.deepEqual(await exchange(runtime.socket, JSON.stringify({ v: 2, token: runtime.token, op: "start" })),
      { v: 1, ok: false, error: { code: "bad_request", message: "The request is not an app-socket v1 request." } }, "an app without onboarding is an older app");
    await plain.close();

    const app = await startFakeApp({ dir, root: "/r", selection: null, onboarding: { providers: [readyAgent("claude")], changes: [], readyAfterCheck: [] } });
    const { socket, token } = JSON.parse(readFileSync(app.runtimePath, "utf8"));
    const start = await exchange(socket, JSON.stringify({ v: 2, token, op: "start" }));
    assert.equal(start.result.sessionId, "s_eval");
    assert.equal((await exchange(socket, JSON.stringify({ v: 1, token, root: "/r" }))).ok, true, "v1 still answers");
    const refused = await exchange(socket, JSON.stringify({ v: 2, token: "nope", op: "start" }));
    await app.close();
    const log = readFileSync(app.onboardingLog, "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(log, [{ request: { v: 2, op: "start" }, response: start }, { request: { v: 2, op: "start" }, response: refused }], "only v2 exchanges, in order");
    assert.equal(refused.error.code, "bad_token");
    assert.ok(!readFileSync(app.onboardingLog, "utf8").includes(token));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Mirrors doan init: each missing attribute line is added once, keeping the file's line endings.
test("the fake initialize adds only the missing .gitattributes lines, like doan init", () => {
  const dir = mkdtempSync(join(tmpdir(), "doan-fake-init-"));
  try {
    writeFileSync(join(dir, ".gitattributes"), "*.png binary\r\n*.lock -diff\r\n");
    initializeRepo(dir, [".doan/canvases/", ".doan/config.json"], join(dir, "writes.json"));
    assert.equal(readFileSync(join(dir, ".gitattributes"), "utf8"), "*.png binary\r\n*.lock -diff\r\n.doan/** linguist-documentation\r\n");
    initializeRepo(dir, [".doan/config.json"], join(dir, "writes.json"));
    assert.equal(readFileSync(join(dir, ".gitattributes"), "utf8"), "*.png binary\r\n*.lock -diff\r\n.doan/** linguist-documentation\r\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The app's select runs doan init, which refuses a setup path that leaves the repository or is a dangling link
// (cli/internal/cli/init.go); the app then fails the select with init_failed (app/src/main/onboarding/projects.ts).
test("a select whose setup would follow a link out of the folder fails with init_failed and selects nothing", () => {
  const ask = session({ providers: [readyAgent("claude")], changes: CHANGES, readyAfterCheck: [] }, "/r", () => false);
  ask({ op: "start" });
  ask({ op: "project_inspect", ...S, requestId: "i1", path: "/r" });
  ask({ op: "status", ...S });
  const select = ask({ op: "project_select", ...S, requestId: "s1", inspectionId: "insp_1", path: "/r", initialize: true }).result.operation;
  const settled = ask({ op: "status", ...S, operationId: select.operationId }).result;
  assert.deepEqual(settled.operations[0], { ...select, state: "failed", error: { code: "init_failed", message: "Doan could not set up the project." } });
  assert.equal(settled.project, null);
});

test("the fake initialize writes nothing through a link that leaves the folder or dangles, like doan init", () => {
  const base = mkdtempSync(join(tmpdir(), "doan-fake-init-links-"));
  try {
    const outside = join(base, "outside");
    mkdirSync(outside);
    const cases: [string, (root: string) => void][] = [
      [".doan linked outside", root => symlinkSync(outside, join(root, ".doan"))],
      [".doan/config.json linked outside", root => { mkdirSync(join(root, ".doan")); symlinkSync(join(outside, "config.json"), join(root, ".doan/config.json")); }],
      [".doan/canvases linked outside", root => { mkdirSync(join(root, ".doan")); symlinkSync(join(outside, "canvases"), join(root, ".doan/canvases")); }],
      [".gitattributes dangling", root => symlinkSync(join(root, "missing"), join(root, ".gitattributes"))],
    ];
    for (const [name, plant] of cases) {
      const root = join(base, name.replaceAll(/\W/g, "-"));
      mkdirSync(root);
      plant(root);
      assert.equal(initializeRepo(root, CHANGES, join(base, `${name.replaceAll(/\W/g, "-")}.json`)), false, name);
      assert.deepEqual(readdirSync(outside), [], name);
      assert.equal(existsSync(join(root, "missing")), false, name);
    }
    const plain = join(base, "plain");
    mkdirSync(plain);
    assert.equal(initializeRepo(plain, CHANGES, join(base, "plain.json")), true);
    assert.equal(readFileSync(join(plain, ".doan/config.json"), "utf8"), '{\n  "v": 1\n}\n');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// The fake stands in for doan init, so its lines are init's own (storage.go), compared here rather than copied by eye.
test("the fake initialize adds exactly the lines doan init adds", () => {
  const source = readFileSync(join(import.meta.dirname, "../../cli/internal/cli/storage.go"), "utf8");
  const list = /func missingAttributes[\s\S]*?range \[\]string\{([^}]*)\}/.exec(source)?.[1] ?? "";
  const lines = [...list.matchAll(/"((?:\\.|[^"\\])*)"/g)].map(m => JSON.parse(`"${m[1]}"`) as string);
  assert.ok(lines.length > 0);
  const dir = mkdtempSync(join(tmpdir(), "doan-fake-init-"));
  try {
    initializeRepo(dir, [".doan/config.json"], join(dir, "writes.json"));
    assert.equal(readFileSync(join(dir, ".gitattributes"), "utf8"), lines.map(line => `${line}\n`).join(""));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("onboardingApp honours storage: local on inspect and select and checks inspection consistency", () => {
  const initialized: string[][] = [];
  const ask = session({ providers: [readyAgent("claude")], changes: CHANGES, readyAfterCheck: [] }, "/r", changes => { initialized.push(changes); return true; });
  ask({ op: "start" });
  const inspectLocal = ask({ op: "project_inspect", ...S, requestId: "i1", path: "/r", storage: "local" }).result.operation;
  const inspected = ask({ op: "status", ...S, operationId: inspectLocal.operationId }).result.operations[0].inspection;
  assert.equal(inspected.candidates[0].storage, "local");
  assert.equal(inspected.candidates[0].changes.includes(".git/info/exclude"), true);
  assert.equal(inspected.candidates[0].changes.includes(".gitattributes"), false);
  // Mismatched storage on select must fail with inspection_stale.
  assert.equal(ask({ op: "project_select", ...S, requestId: "s-repo", inspectionId: inspected.inspectionId, path: "/r", initialize: true }).error.code, "inspection_stale");
  assert.equal(ask({ op: "project_select", ...S, requestId: "s-explicit-repo", inspectionId: inspected.inspectionId, path: "/r", initialize: true, storage: "repo" }).error.code, "inspection_stale");
  const selectLocal = ask({ op: "project_select", ...S, requestId: "s-local", inspectionId: inspected.inspectionId, path: "/r", initialize: true, storage: "local" }).result.operation;
  const settled = ask({ op: "status", ...S, operationId: selectLocal.operationId }).result.operations[0];
  assert.equal(settled.state, "succeeded");
  assert.equal(initialized.length, 1);
  assert.equal(initialized[0]!.includes(".git/info/exclude"), true);
  assert.equal(initialized[0]!.includes(".gitattributes"), false);

  // Inspecting with repo (default) must refuse select with storage: local.
  const inspectRepo = ask({ op: "project_inspect", ...S, requestId: "i2", path: "/r" }).result.operation;
  const repoInspected = ask({ op: "status", ...S, operationId: inspectRepo.operationId }).result.operations[0].inspection;
  assert.equal(ask({ op: "project_select", ...S, requestId: "s-mismatch-local", inspectionId: repoInspected.inspectionId, path: "/r", initialize: true, storage: "local" }).error.code, "inspection_stale");
});

test("initializeRepo writes the exclude pair and skips .gitattributes for local storage", () => {
  const base = mkdtempSync(join(tmpdir(), "doan-fake-init-local-"));
  try {
    const nonGit = join(base, "non-git");
    mkdirSync(nonGit);
    assert.equal(initializeRepo(nonGit, [".doan/canvases/", ".doan/config.json", ".git/info/exclude"], join(base, "non-git.json")), false);
    assert.equal(existsSync(join(nonGit, ".doan")), false);

    const repo = join(base, "repo");
    mkdirSync(join(repo, ".git/info"), { recursive: true });
    writeFileSync(join(repo, ".git/info/exclude"), "*.log\r\n");
    const manifest = join(base, "writes.json");
    assert.equal(initializeRepo(repo, [".doan/canvases/", ".doan/config.json", ".git/info/exclude"], manifest), true);
    assert.equal(existsSync(join(repo, ".gitattributes")), false);
    assert.equal(readFileSync(join(repo, ".doan/config.json"), "utf8"), '{\n  "v": 1\n}\n');
    assert.equal(readFileSync(join(repo, ".git/info/exclude"), "utf8"), "*.log\r\n# doan: local\r\n/.doan/\r\n");
    const recorded = JSON.parse(readFileSync(manifest, "utf8"));
    assert.equal(recorded[".git/info/exclude"], "*.log\r\n# doan: local\r\n/.doan/\r\n");
    // Idempotent when the pair is already present.
    assert.equal(initializeRepo(repo, [".doan/canvases/", ".doan/config.json", ".git/info/exclude"], manifest), true);
    assert.equal(readFileSync(join(repo, ".git/info/exclude"), "utf8"), "*.log\r\n# doan: local\r\n/.doan/\r\n");

    const linked = join(base, "linked");
    mkdirSync(join(linked, ".git/info"), { recursive: true });
    symlinkSync(join(linked, "missing-exclude"), join(linked, ".git/info/exclude"));
    assert.equal(initializeRepo(linked, [".doan/config.json", ".git/info/exclude"], join(base, "linked.json")), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a bad workOthers stops the fake app at start", async () => {
  for (const workOthers of [[], [{ provider: "codex" }], [{ kind: "conversation", id: "c1" }], [{ kind: "terminal", provider: "gemini" }], Array.from({ length: 9 }, () => ({ kind: "terminal" })), "codex"]) {
    const dir = mkdtempSync("/tmp/doan-eval-test-");
    try {
      // A fake app that starts anyway must not outlive the test.
      await assert.rejects(startFakeApp({ dir, root: "/r", selection: null, workOthers } as never).then(async app => { await app.close(); }), /before it was ready/, JSON.stringify(workOthers));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("with workOthers the v3 start and update answers carry them and done and errors do not", async () => {
  const dir = mkdtempSync("/tmp/doan-eval-test-");
  const root = join(dir, "repo");
  const path = ".doan/canvases/a.html";
  mkdirSync(join(root, ".doan/canvases"), { recursive: true });
  writeFileSync(join(root, path), "seed");
  const workOthers = [{ kind: "conversation", provider: "codex", frame: "hero", note: "Rewriting the headline" }, { kind: "terminal" }];
  const app = await startFakeApp({ dir, root, selection: null, workOthers });
  try {
    const runtime = JSON.parse(readFileSync(app.runtimePath, "utf8"));
    const request = async (args: Record<string, unknown>) => new Promise<unknown>((resolve, reject) => {
      const socket = connect(runtime.socket);
      let reply = "";
      socket.on("error", reject).on("data", bytes => { reply += bytes; }).on("end", () => resolve(JSON.parse(reply)));
      socket.end(JSON.stringify({ v: 3, token: runtime.token, root, ...args }) + "\n");
    });
    assert.deepEqual(await request({ action: "start", path }), { v: 3, ok: true, others: workOthers });
    assert.deepEqual(await request({ action: "update", path, frame: "a", note: "Drawing a" }), { v: 3, ok: true, others: workOthers });
    assert.deepEqual(await request({ action: "done" }), { v: 3, ok: true });
    const refused = await request({ action: "start", path, token: "wrong" }) as { ok: boolean; others?: unknown };
    assert.equal(refused.ok, false);
    assert.ok(!("others" in refused));
    // The log keeps each response as answered, so a check can see whether others was delivered.
    const log = readFileSync(app.workLog, "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(log.map(entry => entry.response.others), [workOthers, workOthers, undefined, undefined]);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("without workOthers the v3 answers carry no others", async () => {
  const dir = mkdtempSync("/tmp/doan-eval-test-");
  const root = join(dir, "repo");
  mkdirSync(join(root, ".doan/canvases"), { recursive: true });
  const app = await startFakeApp({ dir, root, selection: null });
  try {
    const runtime = JSON.parse(readFileSync(app.runtimePath, "utf8"));
    const reply = await new Promise<unknown>((resolve, reject) => {
      const socket = connect(runtime.socket);
      let data = "";
      socket.on("error", reject).on("data", bytes => { data += bytes; }).on("end", () => resolve(JSON.parse(data)));
      socket.end(JSON.stringify({ v: 3, token: runtime.token, root, action: "start", path: ".doan/canvases/a.html" }) + "\n");
    });
    assert.deepEqual(reply, { v: 3, ok: true });
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("v10 checks access before rendering and consumes a single file-side target's WebP", async () => {
  const dir = mkdtempSync("/tmp/doan-render-");
  const root = join(dir, "repo"), cli = join(dir, "doan"), path = ".doan/canvases/login.html";
  try {
    execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"], { cwd: join(import.meta.dirname, "../..") });
    mkdirSync(join(root, ".doan/canvases"), { recursive: true });
    writeFileSync(join(root, ".doan/config.json"), '{"v":1}');
    writeFileSync(join(root, path), `<meta name="doan:width" content="800"><section data-doan-frame='form'>
      <button data-doan-id=login>Log in</button><i data-doan-id=dup></i><i data-doan-id=dup></i>
      <template><i data-doan-id=login></i><i data-doan-id=hidden></i></template></section>`);
    const conversationToken = "a".repeat(64);
    const app = await startFakeApp({ dir, root, cli, selection: null, conversationToken });
    try {
      const { socket, token } = JSON.parse(readFileSync(app.runtimePath, "utf8"));
      const ask = (fields: Record<string, unknown>) => exchange(socket, JSON.stringify({ v: 10, token, ...fields }));
      const start = { op: "start", root, path, element: "login" };
      for (const [fields, code] of [
        [{ ...start, extra: true, token: "wrong" }, "bad_request"],
        [{ ...start, root: "/closed", token: "wrong" }, "bad_token"],
        [{ ...start, root: "/closed" }, "project_not_open"],
        [{ ...start, path: ".doan/ds/missing.html" }, "canvas_not_found"],
      ] as const) assert.equal((await ask(fields)).error.code, code);
      for (const target of [{ element: "login" }, { frame: "form" }, { element: "dup" }, { element: "hidden" }, { frame: "login" }]) {
        const { requestId } = await ask({ op: "start", root, path, ...target, token: conversationToken });
        assert.match(requestId, /^[A-Za-z0-9_-]{1,128}$/);
        assert.equal((await ask(start)).error.code, "busy");
        const status = { op: "status", requestId };
        const read = { op: "read", requestId, offset: 0 };
        assert.equal((await ask(read)).error.code, "bad_request");
        assert.equal((await ask(status)).state, "pending");
        const result = await ask(status);
        if (target.element === "login" || target.frame === "form") {
          assert.equal(result.state, "done");
          assert.equal((await ask({ ...read, offset: result.bytes })).error.code, "bad_request");
          assert.equal((await ask({ ...read, offset: 4 })).error.code, "bad_request");
          const chunk = await ask(read);
          const fixture = readFileSync(join(import.meta.dirname, "fixtures/render.webp"));
          assert.equal(result.bytes, fixture.length);
          assert.equal(chunk.offset, 0);
          assert.deepEqual(Buffer.from(chunk.data, "base64"), fixture);
        } else assert.equal(result.error.code, "target_not_found");
        assert.equal((await ask(status)).error.code, "result_expired");
        assert.equal((await ask(read)).error.code, "result_expired");
      }
    } finally { await app.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("v10 reads a full WebP chunk, its remainder, and expires only after the last read", async () => {
  const dir = mkdtempSync("/tmp/doan-chunks-");
  try {
    const renderImage = join(dir, "render.webp"), path = ".doan/canvases/login.html", cli = join(dir, "doan");
    const image = Buffer.alloc(46_080 + 318, 0x5a);
    readFileSync(join(import.meta.dirname, "fixtures/render.webp")).copy(image);
    image.writeUInt32LE(image.length - 8, 4);
    writeFileSync(renderImage, image);
    writeFileSync(cli, `#!/bin/sh
if [ "$1" = ls ]; then echo '{"result":{"canvases":[{"path":"${path}"}]}}'; else echo '{"error":{"code":"app_not_running"}}'; exit 3; fi
`, { mode: 0o700 });
    const app = await startFakeApp({ dir, root: dir, selection: null, cli, renderImage });
    try {
      const { socket, token } = JSON.parse(readFileSync(app.runtimePath, "utf8"));
      const ask = (fields: Record<string, unknown>) => exchange(socket, JSON.stringify({ v: 10, token, ...fields }));
      const { requestId } = await ask({ op: "start", root: dir, path, element: "login" });
      const status = { op: "status", requestId };
      assert.equal((await ask(status)).state, "pending");
      assert.equal((await ask(status)).bytes, image.length);
      for (const offset of [0, 46_080]) {
        const reply = await ask({ op: "read", requestId, offset });
        assert.equal(reply.offset, offset);
        assert.deepEqual(Buffer.from(reply.data, "base64"), image.subarray(offset, offset + 46_080));
      }
      assert.equal((await ask(status)).error.code, "result_expired");

      writeFileSync(cli, `#!/bin/sh
if [ "$1" = ls ]; then echo '{"result":{"canvases":[{"path":"${path}"}]}}'; else echo 'preflight failed' >&2; exit 17; fi
`);
      await new Promise<void>((resolve, reject) => {
        const client = connect(socket);
        client.on("error", reject).on("end", resolve).resume();
        client.end(JSON.stringify({ v: 10, token, op: "start", root: dir, path, element: "login" }) + "\n");
      });
      assert.match(readFileSync(app.errorLog, "utf8"), /exit 17.*preflight failed/);
    } finally { await app.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("v14 active validators agree with every app-socket-v14 schema fixture", () => {
  agreesWithSchema("app-socket-v14/request", validActiveV14Request);
  agreesWithSchema("app-socket-v14/response", validActiveV14Response);
});

test("v14 active answers strip root and keep html/text on the last item only", async () => {
  const token = "a".repeat(64);
  const first = { root: "/r", canvas: { path: ".doan/canvases/a.html", id: "a" }, frame: { id: "f1" }, element: { doanId: "e1", selector: "#e1", html: "<div>1</div>", text: "1" } };
  const second = { root: "/r", canvas: { path: ".doan/canvases/a.html", id: "a" }, frame: { id: "f2" }, element: { doanId: "e2", selector: "#e2", html: "<div>2</div>", text: "2" } };
  assert.deepEqual(answerV14("nope", token, "/r", [first, second]), { v: 14, ok: false, error: { code: "bad_request", message: "The request is not an app-socket v14 request." } });
  assert.equal((answerV14(JSON.stringify({ v: 14, token: "b", root: "/x" }), token, "/r", [first, second]) as any).error.code, "bad_token");
  assert.equal((answerV14(JSON.stringify({ v: 14, token, root: "/x" }), token, "/r", [first, second]) as any).error.code, "project_not_open");
  const ok = answerV14(JSON.stringify({ v: 14, token, root: "/r" }), token, "/r", [first, second]);
  assert.ok(validActiveV14Response(ok), JSON.stringify(ok));
  assert.deepEqual(ok, {
    v: 14,
    ok: true,
    result: {
      selections: [
        { canvas: first.canvas, frame: first.frame, element: { doanId: "e1", selector: "#e1" } },
        { canvas: second.canvas, frame: second.frame, element: second.element },
      ],
    },
  });
  assert.deepEqual(answerV14(JSON.stringify({ v: 14, token, root: "/r" }), token, "/r", []), { v: 14, ok: true, result: {} });

  const dir = mkdtempSync("/tmp/doan-eval-v14-");
  try {
    const app = await startFakeApp({ dir, root: "/r", selection: second });
    try {
      const runtime = JSON.parse(readFileSync(app.runtimePath, "utf8"));
      const reply = await exchange(runtime.socket, JSON.stringify({ v: 14, token: runtime.token, root: "/r" }));
      assert.ok(validActiveV14Response(reply), JSON.stringify(reply));
      assert.deepEqual(reply, {
        v: 14,
        ok: true,
        result: { selections: [{ canvas: second.canvas, frame: second.frame, element: second.element }] },
      });
    } finally { await app.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("v15 active validators agree with every app-socket-v15 schema fixture", () => {
  agreesWithSchema("app-socket-v15/request", validActiveV15Request);
  agreesWithSchema("app-socket-v15/response", validActiveV15Response);
});

test("v15 active answers v14's selections with a folded document panel", async () => {
  const token = "a".repeat(64);
  const item = { root: "/r", canvas: { path: ".doan/canvases/a.html", id: "a" }, frame: { id: "f1" }, element: { doanId: "e1", selector: "#e1", html: "<div>1</div>", text: "1" } };
  assert.equal((answerV15(JSON.stringify({ v: 14, token, root: "/r" }), token, "/r", [item]) as any).error.code, "bad_request");
  assert.equal((answerV15(JSON.stringify({ v: 15, token, root: "/x" }), token, "/r", [item]) as any).error.code, "project_not_open");
  assert.deepEqual(answerV15(JSON.stringify({ v: 15, token, root: "/r" }), token, "/r", []), { v: 15, ok: true, result: { doc: null } });
  assert.deepEqual(answerV15(JSON.stringify({ v: 15, token, root: "/r" }), token, "/r", [{ ...item, root: "/other" }]), { v: 15, ok: true, result: {} });
  const ok = answerV15(JSON.stringify({ v: 15, token, root: "/r" }), token, "/r", [item]);
  assert.ok(validActiveV15Response(ok), JSON.stringify(ok));
  assert.deepEqual(ok, { v: 15, ok: true, result: { selections: [{ canvas: item.canvas, frame: item.frame, element: item.element }], doc: null } });

  const dir = mkdtempSync("/tmp/doan-eval-v15-");
  try {
    const app = await startFakeApp({ dir, root: "/r", selection: item });
    try {
      const runtime = JSON.parse(readFileSync(app.runtimePath, "utf8"));
      const reply = await exchange(runtime.socket, JSON.stringify({ v: 15, token: runtime.token, root: "/r" }));
      assert.deepEqual(reply, ok);
    } finally { await app.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("v11 and v13 answer render and play even when a scenario has no playback.json", async () => {
  const dir = mkdtempSync("/tmp/doan-eval-v13-");
  const root = join(dir, "repo"), path = ".doan/canvases/board.html";
  try {
    mkdirSync(join(root, ".doan/canvases"), { recursive: true });
    writeFileSync(join(root, path), `<section data-doan-frame="home"><button data-doan-id="go" data-doan-goto="next">Next</button></section><section data-doan-frame="next"></section>`);
    const app = await startFakeApp({ dir, root, selection: null });
    try {
      const { socket, token } = JSON.parse(readFileSync(app.runtimePath, "utf8"));
      const ask = (fields: Record<string, unknown>) => exchange(socket, JSON.stringify({ token, ...fields }));
      const started = await ask({ v: 13, op: "render-start", root, path, frame: "home" });
      assert.equal(started.v, 13);
      assert.equal(started.ok, true);
      const done = await ask({ v: 13, op: "status", requestId: started.requestId });
      assert.equal(done.v, 13);
      assert.equal(done.state, "done");
      assert.equal(done.scale, 1);
      assert.equal((await ask({ v: 13, op: "read", requestId: started.requestId, part: 0, offset: 4 })).error.code, "bad_request");
      const chunk = await ask({ v: 13, op: "read", requestId: started.requestId, part: 0, offset: 0 });
      assert.equal(chunk.v, 13);
      assert.equal(chunk.ok, true);
      assert.deepEqual(Buffer.from(chunk.data, "base64").subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

      const opened = await ask({ v: 11, op: "play-open", root, path, frame: "home", width: 390, height: 844 });
      assert.equal(opened.v, 11);
      assert.equal(opened.ok, true);
      const openDone = await ask({ v: 11, op: "status", requestId: opened.requestId });
      assert.equal(openDone.state, "done");
      assert.equal(openDone.frame, "home");
      const acted = await ask({ v: 11, op: "play-act", session: openDone.session, action: { kind: "click", selector: "button[data-doan-id='go']" } });
      const actDone = await ask({ v: 11, op: "status", requestId: acted.requestId });
      assert.equal(actDone.frame, "next");
      assert.deepEqual(actDone.link, { goto: "next", outcome: "moved" });
      assert.equal((await ask({ v: 11, op: "play-close", session: openDone.session })).ok, true);
    } finally { await app.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
