import { afterEach, describe, expect, test, vi } from "vitest";
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { MAX_SELECTIONS, type OnboardingRequest, type OnboardingResponse, type OpenResponse, type Selection } from "../formats/types";
import { validateActiveV14Response, validateActiveV15Response, validateOnboardingResponse, validateOpenDocResponse, validateRuntimeFile, validateSocketResponse } from "../formats/validate";
import { activeResult, activeV15Result, answerLine, answerRequest, CONVERSATION_RUNTIME, parseSocketRequest, runtimeFile, socketResponse, startRuntime, tokenMatches, type Runtime } from "./runtime";
import type { FolderState } from "./folderState";

const TOKEN = "a".repeat(64);
const ROOT = "/Users/sam/code/app";
const SELECTION: Selection = {
  root: ROOT,
  canvas: { path: ".doan/canvases/settings.html", id: "settings" },
  frame: { id: "hero" },
  element: { selector: "[data-doan-frame=\"hero\"] > button:nth-of-type(1)", html: "<button>Save</button>", text: "Save" },
};
const request = (token = TOKEN, root = ROOT) => JSON.stringify({ v: 1, token, root });

test("runtimeFile is the runtime.v1 document", () => {
  const file = runtimeFile("/tmp/doan-x/app.sock", TOKEN);
  expect(file).toEqual({ v: 1, socket: "/tmp/doan-x/app.sock", token: TOKEN });
  expect(validateRuntimeFile(file)).toBe(true);
});

test("parseSocketRequest accepts only a schema-valid request object", () => {
  expect(parseSocketRequest(request())).toEqual({ v: 1, token: TOKEN, root: ROOT });
  // A wrong-format token is still a request; the token check answers it.
  expect(parseSocketRequest(request("abc"))).toEqual({ v: 1, token: "abc", root: ROOT });
  for (const line of ["", "{", "null", "[]", "\"x\"", JSON.stringify({ v: 1, root: ROOT }), JSON.stringify({ v: 1, token: TOKEN }),
    JSON.stringify({ v: 2, token: TOKEN, root: ROOT }), JSON.stringify({ v: 1, token: TOKEN, root: ROOT, extra: 1 }), JSON.stringify({ v: 1, token: TOKEN, root: "" })]) {
    expect(parseSocketRequest(line), line).toBeNull();
  }
});

test("tokenMatches compares lengths first and then the bytes", () => {
  expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
  expect(tokenMatches("b".repeat(64), TOKEN)).toBe(false);
  expect(tokenMatches(`${"a".repeat(63)}b`, TOKEN)).toBe(false);
  expect(tokenMatches("a".repeat(63), TOKEN)).toBe(false);
  expect(tokenMatches("a".repeat(65), TOKEN)).toBe(false);
  expect(tokenMatches("", TOKEN)).toBe(false);
  // 32 two-byte characters: as many UTF-16 units as half the token, but 64 bytes.
  expect(tokenMatches("é".repeat(32), TOKEN)).toBe(false);
  expect(tokenMatches("é".repeat(64), TOKEN)).toBe(false);
});

test("socketResponse returns the selection only for the same root", () => {
  const same = socketResponse(SELECTION, ROOT);
  expect(same).toEqual({ v: 1, ok: true, result: { selection: SELECTION } });
  const other = socketResponse(SELECTION, "/Users/sam/code/other");
  expect(other).toEqual({ v: 1, ok: true, result: {} });
  // A prefix of the stored root is another project, not a parent match.
  expect(socketResponse(SELECTION, "/Users/sam/code")).toEqual({ v: 1, ok: true, result: {} });
  expect(socketResponse({ ...SELECTION, root: `${ROOT}/` }, ROOT)).toEqual({ v: 1, ok: true, result: {} });
  const none = socketResponse(null, ROOT);
  expect(none).toEqual({ v: 1, ok: true, result: {} });
  for (const response of [same, other, none]) expect(validateSocketResponse(response)).toBe(true);
});

test("answerRequest checks the request, then the token, then the project", () => {
  const state = { isOpen: (root: string) => root === ROOT, selection: () => SELECTION, selections: () => [SELECTION] };
  const code = (line: string) => {
    const response = answerRequest(line, TOKEN, state);
    expect(validateSocketResponse(response), line).toBe(true);
    return response.ok ? "ok" : response.error.code;
  };
  expect(code("not json")).toBe("bad_request");
  expect(code(JSON.stringify({ v: 1, token: "wrong", root: "" }))).toBe("bad_request");
  expect(code(request("0".repeat(64)))).toBe("bad_token");
  expect(code(request("short"))).toBe("bad_token");
  // A closed project is not told apart before the token is checked.
  expect(code(request("short", "/not/open"))).toBe("bad_token");
  expect(code(request(TOKEN, "/not/open"))).toBe("project_not_open");
  expect(answerRequest(request(), TOKEN, state)).toEqual({ v: 1, ok: true, result: { selection: SELECTION } });
});

test("answerRequest leaves out a selection from another open project", () => {
  const other = "/Users/sam/code/other";
  const state = { isOpen: (root: string) => root === ROOT || root === other, selection: () => SELECTION, selections: () => [SELECTION] };
  expect(answerRequest(request(TOKEN, other), TOKEN, state)).toEqual({ v: 1, ok: true, result: {} });
  expect(answerRequest(request(), TOKEN, { ...state, selection: () => null, selections: () => [] })).toEqual({ v: 1, ok: true, result: {} });
});

// Real socket and files: the guarantees are checked as observed state, not as constants.
let userData: string | undefined;
let runtime: Runtime | undefined;
afterEach(async () => {
  runtime?.disposeSync();
  runtime = undefined;
  if (userData) await rm(userData, { recursive: true, force: true });
  userData = undefined;
});

const STARTED: OnboardingResponse = { v: 2, ok: true, op: "start", result: { sessionId: "s1", revision: 0, completed: false, agents: null, project: null, operations: [] } };
const noOnboarding = async (): Promise<OnboardingResponse> => STARTED;
const noOpen = async (): Promise<OpenResponse> => ({ v: 4, ok: false, error: { code: "busy", message: "unused" } });
// Auto-registration is covered in runtime.work.test.ts; these runs register nothing.
const NO_AUTO = { roots: () => [], readRoot: async (): Promise<FolderState> => ({ kind: "uninitialized" }), adopt: () => {} };

async function start(selection: Selection | null = SELECTION, onboarding: (request: OnboardingRequest) => Promise<OnboardingResponse> = noOnboarding): Promise<Runtime> {
  userData = await mkdtemp(join(tmpdir(), "doan-runtime-test-"));
  runtime = await startRuntime(userData, { isOpen: (root) => root === ROOT, selection: () => selection, selections: () => (selection ? [selection] : []), work: () => {}, conversationWork: () => true, workOthers: () => [], ...NO_AUTO, renderCheck: vi.fn(), onboarding, open: noOpen, playPrototype: () => ({ v: 6, ok: false, error: { code: "not_ready", message: "unused" } }), remove: async () => ({ v: 7 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }), render: () => ({ v: 10 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }) });
  return runtime;
}

// Sends raw bytes and collects everything the app writes until it closes.
function exchange(socket: string, data: string | Buffer | null): Promise<{ text: string; ms: number }> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const chunks: Buffer[] = [];
    const client = connect(socket);
    client.on("connect", () => { if (data !== null) client.write(data); });
    client.on("data", (chunk: Buffer) => chunks.push(chunk));
    client.on("error", reject);
    client.on("close", () => resolve({ text: Buffer.concat(chunks).toString("utf8"), ms: Date.now() - started }));
  });
}

async function ask(socket: string, line: string | Buffer): Promise<unknown> {
  const { text } = await exchange(socket, line);
  expect(text.endsWith("\n")).toBe(true);
  expect(text.indexOf("\n")).toBe(text.length - 1);
  const response: unknown = JSON.parse(text);
  expect(validateSocketResponse(response)).toBe(true);
  return response;
}

test("startRuntime writes runtime.json 0600 and a socket in a 0700 temp dir", async () => {
  const started = await start();
  const file = join(userData ?? "", "runtime.json");
  expect(started.file).toBe(file);
  const content: unknown = JSON.parse(await readFile(file, "utf8"));
  expect(validateRuntimeFile(content)).toBe(true);
  expect(content).toEqual({ v: 1, socket: started.socket, token: started.token });
  expect(started.token).toMatch(/^[0-9a-f]{64}$/);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  const dir = dirname(started.socket);
  expect(dirname(dir)).toBe(tmpdir());
  expect(dir.slice(tmpdir().length + 1)).toMatch(/^doan-/);
  expect((await stat(dir)).mode & 0o777).toBe(0o700);
  expect((await stat(started.socket)).isSocket()).toBe(true);
  // App conversations read their own file: the same socket under another token (ARCHITECTURE §4 'App-socket credentials').
  const conversationFile = join(userData ?? "", CONVERSATION_RUNTIME);
  expect(started.conversationFile).toBe(conversationFile);
  expect(JSON.parse(await readFile(conversationFile, "utf8"))).toEqual({ v: 1, socket: started.socket, token: started.conversationToken });
  expect(started.conversationToken).toMatch(/^[0-9a-f]{64}$/);
  expect(started.conversationToken).not.toBe(started.token);
  expect((await stat(conversationFile)).mode & 0o777).toBe(0o600);
  // No temp file left beside the runtime files.
  expect((await readdir(userData ?? "")).sort()).toEqual([CONVERSATION_RUNTIME, "runtime.json"]);
});

test("a real round trip refuses onboarding under the conversation credential", async () => {
  const { socket, token, conversationToken } = await start();
  expect(await ask(socket, `${request(conversationToken)}\n`)).toEqual({ v: 1, ok: true, result: { selection: SELECTION } });
  expect(await askV2(socket, v2(conversationToken))).toMatchObject({ v: 2, ok: false, error: { code: "bad_token" } });
  expect(await askV2(socket, v2(token))).toEqual(STARTED);
});

test("each start uses a new token", async () => {
  const first = await start();
  const firstToken = first.token;
  first.disposeSync();
  runtime = undefined;
  await rm(userData ?? "", { recursive: true, force: true });
  const second = await start();
  expect(second.token).not.toBe(firstToken);
});

test("a real round trip answers the selection, and wrong tokens are refused", async () => {
  const { socket, token } = await start();
  expect(await ask(socket, `${request(token)}\n`)).toEqual({ v: 1, ok: true, result: { selection: SELECTION } });
  const sameLength = token.replace(/^./, token.startsWith("0") ? "1" : "0");
  expect(await ask(socket, `${request(sameLength)}\n`)).toMatchObject({ ok: false, error: { code: "bad_token" } });
  expect(await ask(socket, `${request("abc")}\n`)).toMatchObject({ ok: false, error: { code: "bad_token" } });
  expect(await ask(socket, `${request(token, "/not/open")}\n`)).toMatchObject({ ok: false, error: { code: "project_not_open" } });
  expect(await ask(socket, "{broken\n")).toMatchObject({ ok: false, error: { code: "bad_request" } });
});

test("startRuntime replaces an older 0644 runtime.json and a stale temp file", async () => {
  // A file left by another run (another umask, a copy) keeps its mode when
  // written in place; the temp file + rename gives a fresh 0600 file.
  userData = await mkdtemp(join(tmpdir(), "doan-runtime-test-"));
  const file = join(userData, "runtime.json");
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(file, "old");
  await writeFile(temp, "stale");
  // Explicit, so the starting mode does not depend on the umask.
  await chmod(file, 0o644);
  await chmod(temp, 0o644);
  runtime = await startRuntime(userData, { isOpen: () => true, selection: () => null, selections: () => [], work: () => {}, conversationWork: () => true, workOthers: () => [], ...NO_AUTO, renderCheck: vi.fn(), onboarding: noOnboarding, open: noOpen, playPrototype: () => ({ v: 6, ok: false, error: { code: "not_ready", message: "unused" } }), remove: async () => ({ v: 7 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }), render: () => ({ v: 10 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }) });
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual(runtimeFile(runtime.socket, runtime.token));
  expect((await readdir(userData)).sort()).toEqual([CONVERSATION_RUNTIME, "runtime.json"]);
});

test("only the first line of a connection is answered", async () => {
  const { socket, token } = await start();
  const { text } = await exchange(socket, `${request(token)}\n${request(token)}\n`);
  expect(text.split("\n")).toHaveLength(2);
  expect(JSON.parse(text)).toMatchObject({ ok: true });
});

test("a line split across writes is joined", async () => {
  const { socket, token } = await start();
  const line = `${request(token)}\n`;
  const { text } = await new Promise<{ text: string }>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const client = connect(socket);
    client.on("connect", () => {
      client.write(line.slice(0, 10));
      setTimeout(() => client.write(line.slice(10)), 50);
    });
    client.on("data", (chunk: Buffer) => chunks.push(chunk));
    client.on("error", reject);
    client.on("close", () => resolve({ text: Buffer.concat(chunks).toString("utf8") }));
  });
  expect(JSON.parse(text)).toMatchObject({ ok: true, result: { selection: SELECTION } });
});

test("a 64 KiB line is read and a longer one is refused", async () => {
  const { socket, token } = await start();
  const base = request(token);
  const exact = base + " ".repeat(64 * 1024 - Buffer.byteLength(base));
  expect(Buffer.byteLength(exact)).toBe(64 * 1024);
  expect(await ask(socket, `${exact}\n`)).toMatchObject({ ok: true });
  expect(await ask(socket, `${exact} \n`)).toMatchObject({ ok: false, error: { code: "bad_request" } });
  // Refused without waiting for a newline that may never come.
  const { text, ms } = await exchange(socket, Buffer.alloc(64 * 1024 + 1, 0x20));
  expect(JSON.parse(text)).toMatchObject({ ok: false, error: { code: "bad_request" } });
  expect(ms).toBeLessThan(1500);
});

test("a connection that sends no line is closed after 2 seconds", async () => {
  const { socket } = await start();
  const { text, ms } = await exchange(socket, null);
  expect(text).toBe("");
  expect(ms).toBeGreaterThanOrEqual(1900);
  expect(ms).toBeLessThan(3000);
});

test("a connection that drips bytes is still closed after 2 seconds", async () => {
  const { socket } = await start();
  const { text, ms } = await new Promise<{ text: string; ms: number }>((resolve, reject) => {
    const started = Date.now();
    const chunks: Buffer[] = [];
    const client = connect(socket);
    const drip = setInterval(() => { if (!client.destroyed) client.write(" "); }, 200);
    client.on("data", (chunk: Buffer) => chunks.push(chunk));
    client.on("error", () => undefined);
    client.on("close", () => { clearInterval(drip); resolve({ text: Buffer.concat(chunks).toString("utf8"), ms: Date.now() - started }); });
    setTimeout(() => { clearInterval(drip); reject(new Error("still open")); }, 4000);
  });
  expect(text).toBe("");
  expect(ms).toBeLessThan(3000);
});

test("a peer that keeps its side open after the reply is still cut off after 2 seconds", async () => {
  const { socket, token } = await start();
  // allowHalfOpen: the client never closes its side, as a stuck or hostile peer would.
  const client = connect({ path: socket, allowHalfOpen: true });
  const errors: string[] = [];
  client.on("error", (error: NodeJS.ErrnoException) => errors.push(error.code ?? "error"));
  const reply = await new Promise<string>((resolve) => {
    let text = "";
    client.on("connect", () => client.write(`${request(token)}\n`));
    client.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
    client.on("end", () => resolve(text));
  });
  expect(JSON.parse(reply)).toMatchObject({ ok: true });
  await new Promise((resolve) => setTimeout(resolve, 2300));
  // Writing to a connection the app has fully closed fails; a half-open one would take it.
  client.write("x");
  await new Promise((resolve) => setTimeout(resolve, 200));
  client.destroy();
  expect(errors.length).toBeGreaterThan(0);
});

test("disposeSync removes the socket, its dir and our runtime files", async () => {
  const started = await start();
  started.disposeSync();
  runtime = undefined;
  expect(existsSync(started.socket)).toBe(false);
  expect(existsSync(dirname(started.socket))).toBe(false);
  expect(existsSync(started.file)).toBe(false);
  expect(existsSync(started.conversationFile)).toBe(false);
});

test("disposeSync keeps a runtime.json another instance wrote", async () => {
  const started = await start();
  const other = JSON.stringify(runtimeFile("/tmp/doan-other/app.sock", "b".repeat(64)));
  await writeFile(started.file, other);
  await writeFile(started.conversationFile, other);
  started.disposeSync();
  runtime = undefined;
  expect(await readFile(started.file, "utf8")).toBe(other);
  expect(await readFile(started.conversationFile, "utf8")).toBe(other);
  expect(existsSync(dirname(started.socket))).toBe(false);
});

test("disposeSync tolerates files already gone", async () => {
  const started = await start();
  await rm(started.file);
  await rm(started.conversationFile);
  await rm(dirname(started.socket), { recursive: true });
  expect(() => started.disposeSync()).not.toThrow();
  runtime = undefined;
});

// Onboarding (app-socket v2) shares the socket, its limits and its token; the version picks the reader.
const v2 = (token: string, body: Record<string, unknown> = { op: "start" }) => `${JSON.stringify({ v: 2, token, ...body })}\n`;
async function askV2(socket: string, line: string): Promise<unknown> {
  const { text } = await exchange(socket, line);
  const response: unknown = JSON.parse(text);
  expect(validateOnboardingResponse(response), text).toBe(true);
  return response;
}

test("a v2 request reaches the onboarding service only after the token", async () => {
  const onboarding = vi.fn(async (_request: OnboardingRequest) => STARTED);
  const { socket, token } = await start(SELECTION, onboarding);
  expect(await askV2(socket, v2(token))).toEqual(STARTED);
  expect(onboarding).toHaveBeenCalledWith({ v: 2, token, op: "start" });
  // An auth failure carries no state, operation or session.
  expect(await askV2(socket, v2("0".repeat(64)))).toEqual({ v: 2, ok: false, error: { code: "bad_token", message: expect.any(String) } });
  expect(await askV2(socket, v2("short", { op: "status", sessionId: "s1" }))).toMatchObject({ ok: false, error: { code: "bad_token" } });
  expect(onboarding).toHaveBeenCalledTimes(1);
  // v1 keeps its own reader and answers.
  expect(await ask(socket, `${request(token)}\n`)).toEqual({ v: 1, ok: true, result: { selection: SELECTION } });
});

test("a v2 request outside the schema is refused before the token and the service", async () => {
  const onboarding = vi.fn(noOnboarding);
  const { socket, token } = await start(SELECTION, onboarding);
  for (const body of [
    { op: "check", sessionId: "s1", requestId: "r1", provider: "copilot" },
    { op: "check", sessionId: "s1", requestId: "r1", provider: "copilot", spendCopilotRequest: false },
    { op: "sign_in", sessionId: "s1", requestId: "r1", provider: "claude", stop: true },
    { op: "status" }, { op: "start", sessionId: "s1" }, { op: "nope" },
  ]) {
    expect(await askV2(socket, v2(token, body)), JSON.stringify(body)).toEqual({ v: 2, ok: false, error: { code: "bad_request", message: expect.any(String) } });
  }
  expect(onboarding).not.toHaveBeenCalled();
});

test("an unknown client version gets the v1 refusal it already understands", async () => {
  const { socket, token } = await start();
  expect(await ask(socket, `${JSON.stringify({ v: 99, token, op: "start" })}\n`)).toMatchObject({ v: 1, ok: false, error: { code: "bad_request" } });
});

test("a failing onboarding service answers a generic v2 refusal without its message", async () => {
  const { socket, token } = await start(SELECTION, async () => { throw new Error("EACCES /Users/sam/.secret token=abc"); });
  const response = await askV2(socket, v2(token));
  expect(response).toMatchObject({ v: 2, ok: false, error: { code: "bad_request" } });
  expect(JSON.stringify(response)).not.toMatch(/EACCES|secret|token=abc/);
});

test("a client that leaves never cancels the work it asked for", async () => {
  let finished = false;
  const onboarding = vi.fn(async () => { await new Promise(resolve => setTimeout(resolve, 100)); finished = true; return STARTED; });
  const { socket, token } = await start(SELECTION, onboarding);
  await new Promise<void>((resolve, reject) => {
    const client = connect(socket);
    client.on("connect", () => client.end(v2(token)));
    client.on("error", reject);
    client.on("close", () => resolve());
  });
  await vi.waitFor(() => expect(finished).toBe(true));
  expect(onboarding).toHaveBeenCalledTimes(1);
});

test("a v2 answer slower than the socket limit is cut off, not awaited", async () => {
  const { socket, token } = await start(SELECTION, () => new Promise<OnboardingResponse>(() => {}));
  const { text, ms } = await exchange(socket, v2(token));
  expect(text).toBe("");
  expect(ms).toBeGreaterThanOrEqual(1900);
  expect(ms).toBeLessThan(3000);
});

test("a request whose answer throws is refused at once rather than left to the deadline", async () => {
  userData = await mkdtemp(join(tmpdir(), "doan-runtime-test-"));
  runtime = await startRuntime(userData, { isOpen: () => { throw new Error("broken"); }, selection: () => null, selections: () => [], work: () => {}, conversationWork: () => true, workOthers: () => [], ...NO_AUTO, renderCheck: vi.fn(), onboarding: noOnboarding, open: noOpen, playPrototype: () => ({ v: 6, ok: false, error: { code: "not_ready", message: "unused" } }), remove: async () => ({ v: 7 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }), render: () => ({ v: 10 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }) });
  const { text, ms } = await exchange(runtime.socket, `${request(runtime.token)}\n`);
  expect(JSON.parse(text)).toMatchObject({ v: 1, ok: false, error: { code: "bad_request" } });
  expect(ms).toBeLessThan(1000);
});

// The retired handoff (v5), send (v8) and sort (v9, v12) requests, and a version no app has: such a line, however well
// formed, gets the v1 refusal for an unknown version, and nothing on the app's side runs for it.
test("a v5, v8, v9, v12 or unknown-version line is a v1 bad_request that changes nothing", async () => {
  const unused = () => { throw new Error("unused"); };
  const state = {
    isOpen: vi.fn(() => true), selection: vi.fn(() => null), selections: vi.fn(() => []), work: vi.fn(), conversationWork: vi.fn(), workOthers: vi.fn(() => []), onboarding: vi.fn(unused), open: vi.fn(unused),
    playPrototype: vi.fn(unused), remove: vi.fn(unused), render: vi.fn(unused), renderCheck: vi.fn(unused), roots: vi.fn(() => []), readRoot: vi.fn(unused), adopt: vi.fn(),
  };
  const asked = [state.work, state.conversationWork, state.onboarding, state.open, state.playPrototype, state.remove, state.render, state.renderCheck, state.readRoot, state.adopt];
  const bodies: Record<number, object> = { 5: { handoff: "a".repeat(64), path: ".doan/canvases/new.html", text: "Continue." }, 8: { handoff: "a".repeat(64), path: ".doan/canvases/new.html", text: "Continue." },
    9: { path: ".doan/ds", order: "name" }, 12: { path: ".doan/ds", order: "name-desc" }, 99: { path: ".doan/ds" } };
  for (const v of [5, 8, 9, 12, 99]) {
    for (const credential of ["secret", "conversation"]) {
      const line = JSON.stringify({ v, token: credential, root: ROOT, ...bodies[v] });
      const answer = await answerLine(line, "secret", state, "conversation");
      expect(validateSocketResponse(answer), `v${v}`).toBe(true);
      expect(answer).toMatchObject({ v: 1, ok: false, error: { code: "bad_request" } });
    }
  }
  for (const fn of asked) expect(fn).not.toHaveBeenCalled();
});

test("activeResult returns {} when empty or not the owning root, strips root, and keeps html/text on the last item only", () => {
  expect(activeResult([], ROOT)).toEqual({});
  expect(activeResult([SELECTION], "/Users/sam/code/other")).toEqual({});
  expect(activeResult([SELECTION], "/Users/sam/code")).toEqual({});

  const one = activeResult([SELECTION], ROOT);
  expect(one).toEqual({
    selections: [{
      canvas: SELECTION.canvas,
      frame: SELECTION.frame,
      element: SELECTION.element,
    }],
  });
  expect(validateActiveV14Response({ v: 14, ok: true, result: one })).toBe(true);

  const first: Selection = {
    root: ROOT,
    canvas: { path: ".doan/canvases/settings.html", id: "settings" },
    frame: { id: "nav", title: "Nav" },
    element: { doanId: "link-1", selector: "#link-1", html: "<a>Home</a>", text: "Home", truncated: true },
  };
  const two = activeResult([first, SELECTION], ROOT);
  expect(two).toEqual({
    selections: [
      { canvas: first.canvas, frame: first.frame, element: { doanId: "link-1", selector: "#link-1" } },
      { canvas: SELECTION.canvas, frame: SELECTION.frame, element: SELECTION.element },
    ],
  });
  expect(validateActiveV14Response({ v: 14, ok: true, result: two })).toBe(true);
});

test("answerLine answers v14 active with selections list and v1 active with the last selection", async () => {
  const first: Selection = {
    root: ROOT,
    canvas: { path: ".doan/canvases/settings.html", id: "settings" },
    frame: { id: "nav" },
    element: { doanId: "link-1", selector: "#link-1", html: "<a>Home</a>", text: "Home" },
  };
  const unused = () => { throw new Error("unused"); };
  const state = {
    isOpen: (r: string) => r === ROOT,
    selection: () => SELECTION,
    selections: () => [first, SELECTION],
    work: vi.fn(), conversationWork: vi.fn(), workOthers: () => [],
    onboarding: unused, open: unused, playPrototype: unused, remove: unused,
    render: unused, renderCheck: unused, roots: () => [ROOT], readRoot: unused, adopt: vi.fn(),
  };

  const v14Reply = await answerLine(JSON.stringify({ v: 14, token: TOKEN, root: ROOT }), TOKEN, state);
  expect(validateActiveV14Response(v14Reply)).toBe(true);
  expect(v14Reply).toEqual({
    v: 14,
    ok: true,
    result: {
      selections: [
        { canvas: first.canvas, frame: first.frame, element: { doanId: "link-1", selector: "#link-1" } },
        { canvas: SELECTION.canvas, frame: SELECTION.frame, element: SELECTION.element },
      ],
    },
  });

  const v1Reply = await answerLine(JSON.stringify({ v: 1, token: TOKEN, root: ROOT }), TOKEN, state);
  expect(validateSocketResponse(v1Reply)).toBe(true);
  expect(v1Reply).toEqual({ v: 1, ok: true, result: { selection: SELECTION } });

  const badReq = await answerLine(JSON.stringify({ v: 14, token: TOKEN, root: "" }), TOKEN, state);
  expect(validateActiveV14Response(badReq)).toBe(true);
  expect(badReq).toMatchObject({ v: 14, ok: false, error: { code: "bad_request" } });

  const badTok = await answerLine(JSON.stringify({ v: 14, token: "wrong", root: "/not/open" }), TOKEN, state);
  expect(validateActiveV14Response(badTok)).toBe(true);
  expect(badTok).toMatchObject({ v: 14, ok: false, error: { code: "bad_token" } });

  const notOpen = await answerLine(JSON.stringify({ v: 14, token: TOKEN, root: "/not/open" }), TOKEN, state);
  expect(validateActiveV14Response(notOpen)).toBe(true);
  expect(notOpen).toMatchObject({ v: 14, ok: false, error: { code: "project_not_open" } });
});

test("serialized max-size 32-item v14 response fits within the 64 KiB socket line limit", () => {
  expect(MAX_SELECTIONS).toBe(32);
  const fullItem = (i: number): Selection => ({
    root: ROOT,
    canvas: { path: `.doan/canvases/${"c".repeat(80)}.html`, id: "a".repeat(40) },
    frame: { id: "f".repeat(200), title: "t".repeat(200) },
    element: {
      doanId: "d".repeat(200),
      selector: "s".repeat(1000),
      html: "h".repeat(2000),
      text: "x".repeat(500),
      truncated: i === MAX_SELECTIONS - 1,
    },
  });
  const list = Array.from({ length: MAX_SELECTIONS }, (_, i) => fullItem(i));
  const response = { v: 14 as const, ok: true as const, result: activeResult(list, ROOT) };
  expect(validateActiveV14Response(response)).toBe(true);
  expect(Buffer.byteLength(`${JSON.stringify(response)}\n`, "utf8")).toBeLessThanOrEqual(64 * 1024);
});

test("activeResult drops oldest items from the front and sets omitted when multi-byte or C0-escaped inputs exceed 64 KiB", () => {
  const makeList = (fill: string) => Array.from({ length: MAX_SELECTIONS }, (_, i): Selection => ({
    root: ROOT,
    canvas: { path: `.doan/canvases/${"c".repeat(80)}.html`, id: "a".repeat(40) },
    frame: { id: `f${i}-${"x".repeat(190)}`, title: fill.repeat(200) },
    element: {
      doanId: fill.repeat(200),
      selector: fill.repeat(1000),
      html: "h".repeat(2000),
      text: "x".repeat(500),
      truncated: i === MAX_SELECTIONS - 1,
    },
  }));

  for (const [label, fill] of [["korean", "가"], ["c0-control", "\u0001"]] as const) {
    const list = makeList(fill);
    const result = activeResult(list, ROOT);
    const response = { v: 14 as const, ok: true as const, result };
    expect(validateActiveV14Response(response), label).toBe(true);
    expect(Buffer.byteLength(`${JSON.stringify(response)}\n`, "utf8"), label).toBeLessThanOrEqual(64 * 1024);
    expect(result.omitted, label).toBeGreaterThanOrEqual(1);
    expect(result.selections, label).toBeDefined();
    const kept = result.selections!;
    expect(kept.length + result.omitted!, label).toBe(MAX_SELECTIONS);
    // Oldest items were dropped from the front; the last item is preserved with html/text.
    expect(kept[0]!.frame?.id, label).toBe(`f${result.omitted!}-${"x".repeat(190)}`);
    expect(kept[kept.length - 1]!.frame?.id, label).toBe(`f${MAX_SELECTIONS - 1}-${"x".repeat(190)}`);
    expect(kept[kept.length - 1]!.element, label).toMatchObject({ html: "h".repeat(2000), text: "x".repeat(500) });
  }
});

describe("app-socket v15 active and v16 open --doc", () => {
  const unused = () => { throw new Error("unused"); };
  const DOC = { path: ".doan/canvases/settings.spec.md", title: "Settings spec" };
  const base = {
    isOpen: (r: string) => r === ROOT, selection: () => SELECTION, selections: () => [SELECTION],
    work: vi.fn(), conversationWork: vi.fn(), workOthers: () => [],
    onboarding: unused, open: unused, playPrototype: unused, remove: unused,
    render: unused, renderCheck: unused, roots: () => [ROOT], readRoot: unused, adopt: vi.fn(),
  };

  test("v15 answers the selections and the shown document, under either credential", async () => {
    const state = { ...base, doc: vi.fn(() => DOC), openDoc: vi.fn(unused) };
    for (const credential of [TOKEN, "c".repeat(64)]) {
      const reply = await answerLine(JSON.stringify({ v: 15, token: credential, root: ROOT }), TOKEN, state, "c".repeat(64));
      expect(validateActiveV15Response(reply)).toBe(true);
      expect(reply).toEqual({ v: 15, ok: true, result: { ...activeResult([SELECTION], ROOT), doc: DOC } });
    }
    expect(state.doc).toHaveBeenCalledWith(ROOT);
  });

  test("v15 sends doc null for a folded panel and leaves it out for another root's canvas", async () => {
    const folded = await answerLine(JSON.stringify({ v: 15, token: TOKEN, root: ROOT }), TOKEN, { ...base, doc: () => null, openDoc: unused });
    expect(folded).toMatchObject({ v: 15, ok: true, result: { doc: null } });
    const other = await answerLine(JSON.stringify({ v: 15, token: TOKEN, root: ROOT }), TOKEN, { ...base, doc: () => undefined, openDoc: unused });
    expect(validateActiveV15Response(other)).toBe(true);
    expect((other as { result: object }).result).not.toHaveProperty("doc");
  });

  test("v15 refuses a wrong token, a closed project and a malformed line without reading state", async () => {
    const doc = vi.fn(() => DOC);
    const state = { ...base, doc, openDoc: unused };
    expect(await answerLine(JSON.stringify({ v: 15, token: "b".repeat(64), root: ROOT }), TOKEN, state)).toMatchObject({ v: 15, ok: false, error: { code: "bad_token" } });
    expect(await answerLine(JSON.stringify({ v: 15, token: TOKEN, root: "/other" }), TOKEN, state)).toMatchObject({ v: 15, ok: false, error: { code: "project_not_open" } });
    expect(await answerLine(JSON.stringify({ v: 15, token: TOKEN, root: ROOT, doc: "x" }), TOKEN, state)).toMatchObject({ v: 15, ok: false, error: { code: "bad_request" } });
    expect(doc).not.toHaveBeenCalled();
  });

  test("v15 keeps the reply line within the socket limit with the document in it", () => {
    const many: Selection[] = Array.from({ length: MAX_SELECTIONS }, (_, i) => ({ ...SELECTION, element: { ...SELECTION.element!, html: "x".repeat(3000), selector: `#a${i}` } }));
    const doc = { path: `.doan/canvases/${"d".repeat(3000)}.md`, title: "t".repeat(200) };
    const result = activeV15Result(many, ROOT, doc);
    expect(result.doc).toEqual(doc);
    expect(Buffer.byteLength(`${JSON.stringify({ v: 15, ok: true, result })}\n`)).toBeLessThanOrEqual(64 * 1024);
  });

  test("v16 opens with the document under either credential, and refuses before asking the app", async () => {
    const openDoc = vi.fn(async () => ({ v: 16 as const, ok: true as const, opened: true as const, frame: "none" as const, doc: "shown" as const }));
    const state = { ...base, doc: () => null, openDoc };
    const line = (token: string, extra: object = {}) => JSON.stringify({ v: 16, token, root: ROOT, path: ".doan/canvases/settings.html", doc: DOC.path, ...extra });
    for (const credential of [TOKEN, "c".repeat(64)]) {
      const reply = await answerLine(line(credential), TOKEN, state, "c".repeat(64));
      expect(validateOpenDocResponse(reply)).toBe(true);
      expect(reply).toEqual({ v: 16, ok: true, opened: true, frame: "none", doc: "shown" });
    }
    expect(openDoc).toHaveBeenCalledWith({ v: 16, token: TOKEN, root: ROOT, path: ".doan/canvases/settings.html", doc: DOC.path });
    openDoc.mockClear();
    expect(await answerLine(line("b".repeat(64)), TOKEN, state)).toMatchObject({ v: 16, ok: false, error: { code: "bad_token" } });
    expect(await answerLine(line(TOKEN, { root: "/other" }), TOKEN, state)).toMatchObject({ v: 16, ok: false, error: { code: "project_not_open" } });
    for (const doc of ["../x.md", "/abs.md", "a\\b.md", ""]) expect(await answerLine(line(TOKEN, { doc }), TOKEN, state), doc).toMatchObject({ v: 16, ok: false, error: { code: "bad_request" } });
    expect(openDoc).not.toHaveBeenCalled();
  });

  test("an app state without the document panel answers v15 and v16 as an earlier app", async () => {
    expect(await answerLine(JSON.stringify({ v: 15, token: TOKEN, root: ROOT }), TOKEN, base)).toMatchObject({ v: 1, ok: false, error: { code: "bad_request" } });
  });
});

test("a real round trip answers v15 and v16 under the conversation credential", async () => {
  const userData = await mkdtemp(join(tmpdir(), "doan-runtime-v15-"));
  const openDoc = vi.fn(async () => ({ v: 16 as const, ok: true as const, opened: true as const, frame: "none" as const, doc: "missing" as const }));
  runtime = await startRuntime(userData, { isOpen: (root) => root === ROOT, selection: () => null, selections: () => [], doc: () => null, openDoc, work: () => {}, conversationWork: () => true, workOthers: () => [], ...NO_AUTO, renderCheck: vi.fn(), onboarding: noOnboarding, open: noOpen, playPrototype: () => ({ v: 6, ok: false, error: { code: "not_ready", message: "unused" } }), remove: async () => ({ v: 7 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }), render: () => ({ v: 10 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }) });
  expect(JSON.parse((await exchange(runtime.socket, `${JSON.stringify({ v: 15, token: runtime.conversationToken, root: ROOT })}\n`)).text)).toEqual({ v: 15, ok: true, result: { doc: null } });
  expect(JSON.parse((await exchange(runtime.socket, `${JSON.stringify({ v: 16, token: runtime.conversationToken, root: ROOT, path: ".doan/canvases/a.html", doc: ".doan/canvases/a.md" })}\n`)).text)).toEqual({ v: 16, ok: true, opened: true, frame: "none", doc: "missing" });
});
