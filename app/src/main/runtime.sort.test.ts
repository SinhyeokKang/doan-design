import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import type { OnboardingResponse, SortRequest, SortResponse, SortV9Request } from "../formats/types";
import { validateSortResponse, validateSortV12Response } from "../formats/validate";
import { OPEN_ANSWER_TIMEOUT_MS } from "./deepLinks";
import { answerLine, LINE_WAIT_MS, startRuntime, type Runtime } from "./runtime";
import { sortRequests, type SortAsk, type SortRequestsHost } from "./sortRequests";
import type { FolderState } from "./folderState";

// App-socket v9 and v12 (`doan sort`): answerLine checks schema, token (the app's or a conversation's) and registered root;
// sortRequests then answers readiness and the folder itself and asks the renderer, by id, to apply or read the order.
const token = "secret", conversation = "c".repeat(64), root = "/repo";
const request: SortV9Request = { v: 9, token, root, path: ".doan/ds", order: "name" };
const fixtures = join(__dirname, "../../../schema/fixtures/app-socket-v9/request");
const v12Fixtures = join(__dirname, "../../../schema/fixtures/app-socket-v12");
const state = (sort: (request: SortRequest) => Promise<SortResponse> = async () => ({ v: 9, ok: true, order: "name", own: true })) => ({
  isOpen: vi.fn((value: string) => value === root), selection: vi.fn(() => null), work: vi.fn(), conversationWork: vi.fn(), workOthers: vi.fn(() => []),
  onboarding: vi.fn(async (): Promise<OnboardingResponse> => ({ v: 2, ok: false, error: { code: "bad_request", message: "unused" } })),
  open: vi.fn(async () => ({ v: 4 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } })),
  handoff: vi.fn(() => null), send: vi.fn(() => null),
  playPrototype: vi.fn(() => ({ v: 6 as const, ok: false as const, error: { code: "not_ready" as const, message: "unused" } })),
  remove: vi.fn(async () => ({ v: 7 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } })),
  sort: vi.fn(sort),
  renderCheck: vi.fn(), render: () => ({ v: 10 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } }),
  roots: () => [root], readRoot: vi.fn(async (): Promise<FolderState> => ({ kind: "uninitialized" })), adopt: vi.fn(),
});
const valid = (response: SortResponse) => { expect((response.v === 9 ? validateSortResponse : validateSortV12Response)(response)).toBe(true); return response; };
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

test("v9 validates schema, then token, then registered root, before the sort handler runs", async () => {
  const service = state();
  const response = (value: unknown) => answerLine(JSON.stringify(value), token, service, conversation);
  expect(await response({ ...request, path: ".doan/ds/a.html", token: "wrong" })).toEqual({ v: 9, ok: false, error: { code: "bad_request", message: "The request is not an app-socket v9 request." } });
  expect(await response({ ...request, token: "wrong", root: "/closed" })).toEqual({ v: 9, ok: false, error: { code: "bad_token", message: "The token does not match this app." } });
  expect(service.isOpen).not.toHaveBeenCalled();
  expect(await response({ ...request, root: "/closed" })).toEqual({ v: 9, ok: false, error: { code: "project_not_open", message: "The project is not open in Doan." } });
  expect(service.sort).not.toHaveBeenCalled();
  expect(valid(await response(request) as SortResponse)).toEqual({ v: 9, ok: true, order: "name", own: true });
  expect(service.sort).toHaveBeenCalledWith(request);
  // No auto-registration, unlike v3: an unregistered worktree stays not open.
  expect(service.readRoot).not.toHaveBeenCalled();
});

// An app conversation's agent sorts when the person asks, and holds only the conversation token (POSTMORTEM 2026-11-18).
test("v9 takes a conversation's token as it takes the app's", async () => {
  const service = state();
  expect(await answerLine(JSON.stringify({ ...request, token: conversation }), token, service, conversation)).toEqual({ v: 9, ok: true, order: "name", own: true });
  expect(service.sort).toHaveBeenCalledOnce();
});

test("every shared invalid v9 request fixture is refused as a v9 bad request, and every valid one reaches the handler", async () => {
  for (const name of readdirSync(join(fixtures, "invalid"))) {
    const value: unknown = JSON.parse(readFileSync(join(fixtures, "invalid", name), "utf8"));
    if (typeof value !== "object" || value === null || Array.isArray(value) || Reflect.get(value, "v") !== 9) continue;
    const service = state();
    expect(await answerLine(JSON.stringify(value), token, service), name).toMatchObject({ v: 9, ok: false, error: { code: "bad_request" } });
    expect(service.sort, name).not.toHaveBeenCalled();
  }
  for (const name of readdirSync(join(fixtures, "valid"))) {
    const value = JSON.parse(readFileSync(join(fixtures, "valid", name), "utf8")) as SortRequest;
    const service = state();
    service.isOpen.mockReturnValue(true);
    expect(await answerLine(JSON.stringify({ ...value, token }), token, service), name).toMatchObject({ v: 9, ok: true });
    expect(service.sort, name).toHaveBeenCalledWith({ ...value, token });
  }
});

test("a throwing sort handler answers a v9 bad request without its error, and v9 starts nothing else", async () => {
  const service = state(async () => { throw new Error("/Users/sam/secret path"); });
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await answerLine(JSON.stringify(request), token, service)).toEqual({ v: 9, ok: false, error: { code: "bad_request", message: "Doan could not handle this request." } });
  for (const other of [service.work, service.onboarding, service.open, service.remove, service.handoff, service.send, service.playPrototype, service.selection]) expect(other).not.toHaveBeenCalled();
});

test("v1 to v8 never reach the sort handler and keep their own replies; an unknown version keeps the v1 refusal", async () => {
  const handoff = "a".repeat(64), canvas = ".doan/canvases/a.html";
  const others = [
    { v: 1, token, root }, { v: 2, token, op: "start" }, { v: 3, token, root, action: "start", path: canvas }, { v: 4, token, root, path: canvas },
    { v: 5, token, root, handoff, path: canvas, text: "Go on." }, { v: 6, token, root, path: canvas, frame: "f", mark: "390x844" },
    { v: 7, token, root }, { v: 8, token, root, handoff, path: canvas, text: "Go on." },
  ];
  for (const value of others) {
    const service = state();
    expect(await answerLine(JSON.stringify(value), token, service), `v${value.v}`).toMatchObject({ v: value.v });
    expect(service.sort, `v${value.v}`).not.toHaveBeenCalled();
  }
  const service = state();
  expect(await answerLine(JSON.stringify({ ...request, v: 14 }), token, service)).toMatchObject({ v: 1, ok: false, error: { code: "bad_request" } });
  expect(service.sort).not.toHaveBeenCalled();
});

test("v12 validates schema, then token, then registered root, and refuses in v12", async () => {
  const service = state(async () => ({ v: 12, ok: true, order: "name-desc", own: true }));
  const v12: SortRequest = { v: 12, token, root, path: ".doan/ds", order: "name-desc" };
  const response = (value: unknown) => answerLine(JSON.stringify(value), token, service, conversation);
  expect(await response({ ...v12, order: "desc", token: "wrong" })).toEqual({ v: 12, ok: false, error: { code: "bad_request", message: "The request is not an app-socket v12 request." } });
  expect(await response({ ...v12, token: "wrong", root: "/closed" })).toEqual({ v: 12, ok: false, error: { code: "bad_token", message: "The token does not match this app." } });
  expect(await response({ ...v12, root: "/closed" })).toEqual({ v: 12, ok: false, error: { code: "project_not_open", message: "The project is not open in Doan." } });
  expect(service.sort).not.toHaveBeenCalled();
  expect(valid(await response({ ...v12, token: conversation }) as SortResponse)).toEqual({ v: 12, ok: true, order: "name-desc", own: true });
  // v9 stays closed to name-desc: its refusal is a v9 bad_request and the handler never runs.
  expect(await response({ ...request, order: "name-desc" })).toEqual({ v: 9, ok: false, error: { code: "bad_request", message: "The request is not an app-socket v9 request." } });
  expect(service.sort).toHaveBeenCalledOnce();
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await answerLine(JSON.stringify(v12), token, state(async () => { throw new Error("x"); }))).toEqual({ v: 12, ok: false, error: { code: "bad_request", message: "Doan could not handle this request." } });
});

test("every shared invalid v12 request fixture is refused as a v12 bad request, and every valid one reaches the handler", async () => {
  for (const name of readdirSync(join(v12Fixtures, "request", "invalid"))) {
    const value: unknown = JSON.parse(readFileSync(join(v12Fixtures, "request", "invalid", name), "utf8"));
    if (typeof value !== "object" || value === null || Array.isArray(value) || Reflect.get(value, "v") !== 12) continue;
    const service = state();
    expect(await answerLine(JSON.stringify(value), token, service), name).toMatchObject({ v: 12, ok: false, error: { code: "bad_request" } });
    expect(service.sort, name).not.toHaveBeenCalled();
  }
  for (const name of readdirSync(join(v12Fixtures, "request", "valid"))) {
    const value = JSON.parse(readFileSync(join(v12Fixtures, "request", "valid", name), "utf8")) as SortRequest;
    const service = state(async () => ({ v: 12, ok: true, order: "edited", own: false }));
    service.isOpen.mockReturnValue(true);
    expect(await answerLine(JSON.stringify({ ...value, token }), token, service), name).toMatchObject({ v: 12, ok: true });
    expect(service.sort, name).toHaveBeenCalledWith({ ...value, token });
  }
});

// sortRequests: the host is everything it can touch. It reads readiness and the folder list and sends the renderer a
// request; it cannot write ui-state, bring the window forward or show anything.
const entries = [
  { path: root, kind: "list", canvases: [{ path: ".doan/ds/inputs/text.html" }, { path: ".doan/canvases/web/checkout/pay.html" }, { path: ".doan/canvases/home.html" }] },
  { path: "/empty", kind: "list", canvases: [] },
  { path: "/loading", kind: "loading" },
  { path: "/broken", kind: "error" },
];
function host(patch: Partial<SortRequestsHost> = {}) {
  const asked: SortAsk[] = [];
  const value = { ready: vi.fn(() => true), entries: vi.fn(() => entries), ask: vi.fn((ask: SortAsk) => { asked.push(ask); return true; }), ...patch };
  return { host: value, asked };
}

test("before Doan is ready, or while the target project is read, main answers not_ready at once and asks nobody", async () => {
  for (const [patch, root] of [[{ ready: vi.fn(() => false) }, "/repo"], [{}, "/loading"]] as const) {
    const { host: value } = host(patch);
    expect(valid(await sortRequests(value).sort({ ...request, root }))).toEqual({ v: 9, ok: false, error: { code: "not_ready", message: "Doan is still loading a project. Try again shortly." } });
    expect(value.ask).not.toHaveBeenCalled();
  }
});

test("a folder the sidebar does not show, or a root no longer registered, is refused by main without the renderer", async () => {
  const { host: value } = host();
  const requests = sortRequests(value);
  const notFound = { v: 9, ok: false, error: { code: "folder_not_found", message: "The folder is not in the project's sidebar in Doan." } };
  // No listed canvas below the folder: a missing folder, a canvas's own path as a prefix, a sibling with the same start.
  for (const path of [".doan/ds/missing", ".doan/ds/inputs/text", ".doan/ds/input", ".doan/canvases/web/check", ".doan/canvases/home"])
    expect(valid(await requests.sort({ ...request, path })), path).toEqual(notFound);
  // A root whose list could not be read has no groups in the sidebar.
  expect(valid(await requests.sort({ ...request, root: "/broken" }))).toEqual(notFound);
  expect(valid(await requests.sort({ ...request, root: "/gone" }))).toEqual({ v: 9, ok: false, error: { code: "project_not_open", message: "The project is not open in Doan." } });
  expect(value.ask).not.toHaveBeenCalled();
});

test("a group of an empty list, a folder and a nested folder are asked of the renderer", async () => {
  const { host: value, asked } = host();
  const requests = sortRequests(value);
  for (const [root, path] of [["/empty", ".doan/ds"], ["/empty", ".doan/canvases"], ["/repo", ".doan/ds/inputs"], ["/repo", ".doan/canvases/web"], ["/repo", ".doan/canvases/web/checkout"]]) {
    void requests.sort({ ...request, root: root!, path: path! });
    expect(asked.at(-1), path).toMatchObject({ root, path });
  }
});

// The renderer handler is written against this event, so main's own test pins every field it sends.
test("a shown folder is sent to the renderer with an id, its root, its path, the order only when asked, and when main stops waiting", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_000_000);
  const { host: value, asked } = host();
  const requests = sortRequests(value);
  const set = requests.sort({ ...request, path: ".doan/ds/inputs", order: "edited" });
  const { order: _order, ...readOnly } = request;
  const read = requests.sort(readOnly);
  const expires = 1_000_000 + OPEN_ANSWER_TIMEOUT_MS;
  expect(asked).toStrictEqual([{ id: expect.any(String), root, path: ".doan/ds/inputs", order: "edited", expires }, { id: expect.any(String), root, path: ".doan/ds", expires }]);
  expect(Object.keys(asked[1]!).sort()).toEqual(["expires", "id", "path", "root"]);
  expect(asked[0]!.id).not.toBe(asked[1]!.id);
  requests.answer({ id: asked[0]!.id, kind: "sorted", order: "edited", own: true });
  requests.answer({ id: asked[1]!.id, kind: "sorted", order: "edited", own: false });
  expect(valid(await set)).toEqual({ v: 9, ok: true, order: "edited", own: true });
  expect(valid(await read)).toEqual({ v: 9, ok: true, order: "edited", own: false });
});

test("v12 forwards name-desc to the renderer and answers every outcome in v12", async () => {
  const { host: value, asked } = host();
  const requests = sortRequests(value);
  const v12: SortRequest = { v: 12, token, root, path: ".doan/canvases/web", order: "name-desc" };
  const set = requests.sort(v12);
  expect(asked.at(-1)).toMatchObject({ root, path: ".doan/canvases/web", order: "name-desc" });
  requests.answer({ id: asked.at(-1)!.id, kind: "sorted", order: "name-desc", own: true });
  expect(valid(await set)).toEqual({ v: 12, ok: true, order: "name-desc", own: true });
  const { order: _order, ...readOnly } = v12;
  const read = requests.sort(readOnly);
  requests.answer({ id: asked.at(-1)!.id, kind: "sorted", order: "edited", own: false });
  expect(valid(await read)).toEqual({ v: 12, ok: true, order: "edited", own: false });
  const busy = requests.sort(v12);
  requests.answer({ id: asked.at(-1)!.id, kind: "busy", reason: "dialog" });
  expect(valid(await busy)).toMatchObject({ v: 12, ok: false, error: { code: "busy" } });
  expect(valid(await requests.sort({ ...v12, path: ".doan/ds/missing" }))).toMatchObject({ v: 12, ok: false, error: { code: "folder_not_found" } });
  expect(valid(await sortRequests(host({ ready: vi.fn(() => false) }).host).sort(v12))).toMatchObject({ v: 12, ok: false, error: { code: "not_ready" } });
});

// An earlier CLI reads only v9: a v9 bad_request becomes its fixed internal error, while a v12 reply fails its version
// check as app_protocol_mismatch with the update step.
test("a v9 read whose order is name-desc gets the v12 reply; name and edited stay v9", async () => {
  const { host: value, asked } = host();
  const requests = sortRequests(value);
  const { order: _order, ...readOnly } = request;
  const desc = requests.sort(readOnly);
  requests.answer({ id: asked.at(-1)!.id, kind: "sorted", order: "name-desc", own: false });
  const reply = await desc;
  expect(reply).toEqual(JSON.parse(readFileSync(join(v12Fixtures, "response", "valid", "read-name-desc-inherited.json"), "utf8")));
  expect(validateSortV12Response(reply)).toBe(true);
  expect(validateSortResponse(reply)).toBe(false);
  for (const order of ["name", "edited"] as const) {
    const plain = requests.sort(readOnly);
    requests.answer({ id: asked.at(-1)!.id, kind: "sorted", order, own: true });
    expect(valid(await plain)).toEqual({ v: 9, ok: true, order, own: true });
  }
  // A v9 set of name or edited still applies and answers v9.
  const set = requests.sort({ ...request, order: "edited" });
  expect(asked.at(-1)).toMatchObject({ order: "edited" });
  requests.answer({ id: asked.at(-1)!.id, kind: "sorted", order: "edited", own: true });
  expect(valid(await set)).toEqual({ v: 9, ok: true, order: "edited", own: true });
});

// Sort leaves dialogs open, so its dialog sentence must not say a close was tried (doan open's does).
test("a renderer refusal is busy with what the person must finish, and still starting is not_ready", async () => {
  const { host: value, asked } = host();
  const requests = sortRequests(value);
  const starting = requests.sort(request);
  requests.answer({ id: asked.at(-1)!.id, kind: "busy", reason: "starting" });
  expect(valid(await starting)).toEqual({ v: 9, ok: false, error: { code: "not_ready", message: "Doan is still starting. Try again shortly." } });
  const reasons = {
    add_projects: "The Add Projects page in Doan is in the middle of a task. Finish or cancel it, then try again.",
    settings: "Settings in Doan is in the middle of a change. Finish or cancel it, then try again.",
    project_settings: "Project Settings in Doan is in the middle of a change. Finish or cancel it, then try again.",
    first_run: "Finish Doan's first run, then try again.",
    dialog: "A dialog is open in Doan. Close it, then try again.",
  };
  for (const [reason, message] of Object.entries(reasons)) {
    const pending = requests.sort(request);
    requests.answer({ id: asked.at(-1)!.id, kind: "busy", reason });
    expect(valid(await pending), reason).toEqual({ v: 9, ok: false, error: { code: "busy", message } });
  }
});

test("concurrent requests each get their own answer, whatever order the renderer answers in", async () => {
  const { host: value, asked } = host();
  const requests = sortRequests(value);
  const first = requests.sort(request), second = requests.sort({ ...request, path: ".doan/ds/inputs" });
  requests.answer({ id: asked[1]!.id, kind: "busy", reason: "dialog" });
  requests.answer({ id: asked[0]!.id, kind: "sorted", order: "name", own: true });
  expect(await first).toEqual({ v: 9, ok: true, order: "name", own: true });
  expect(await second).toMatchObject({ v: 9, ok: false, error: { code: "busy" } });
});

// The renderer changes nothing past `expires`, so main must not report success for an answer it receives after it, even
// when a busy event loop has not run the timer callback yet.
test("an answer received after expires is the timeout not_ready, even with the timer callback still pending", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_000_000);
  const { host: value, asked } = host();
  const requests = sortRequests(value);
  const { order: _order, ...readOnly } = request;
  const late = requests.sort(readOnly), onTime = requests.sort(readOnly);
  vi.setSystemTime(asked[0]!.expires + 10);
  requests.answer({ id: asked[0]!.id, kind: "sorted", order: "edited", own: false });
  expect(valid(await late)).toEqual({ v: 9, ok: false, error: { code: "not_ready", message: "Doan did not answer in time. Try again shortly." } });
  // At the deadline itself the answer still counts.
  vi.setSystemTime(asked[1]!.expires);
  requests.answer({ id: asked[1]!.id, kind: "sorted", order: "edited", own: false });
  expect(valid(await onTime)).toEqual({ v: 9, ok: true, order: "edited", own: false });
});

test("the renderer timeout answers not_ready well inside the socket deadline, and a late answer is dropped", async () => {
  expect(OPEN_ANSWER_TIMEOUT_MS).toBeLessThan(LINE_WAIT_MS);
  vi.useFakeTimers();
  const { host: value, asked } = host();
  const requests = sortRequests(value);
  let settled: SortResponse | undefined;
  void requests.sort(request).then(response => { settled = response; });
  await vi.advanceTimersByTimeAsync(OPEN_ANSWER_TIMEOUT_MS - 1);
  expect(settled).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toEqual({ v: 9, ok: false, error: { code: "not_ready", message: "Doan did not answer in time. Try again shortly." } });
  requests.answer({ id: asked[0]!.id, kind: "sorted", order: "name", own: true });
  expect(settled).toEqual({ v: 9, ok: false, error: { code: "not_ready", message: "Doan did not answer in time. Try again shortly." } });
  // An answer settles once: the timer of an answered request does nothing.
  const next = requests.sort(request);
  requests.answer({ id: asked[1]!.id, kind: "sorted", order: "name", own: false });
  await vi.advanceTimersByTimeAsync(OPEN_ANSWER_TIMEOUT_MS);
  expect(await next).toEqual({ v: 9, ok: true, order: "name", own: false });
});

test("with no window to ask, the request is busy at once and says so", async () => {
  const { host: value } = host({ ask: vi.fn(() => false) });
  expect(valid(await sortRequests(value).sort(request))).toEqual({ v: 9, ok: false, error: { code: "busy", message: "Doan has no window open. Open Doan, then try again." } });
});

test("malformed renderer answers are ignored, including an order that is not the one asked for", async () => {
  vi.useFakeTimers();
  const { host: value, asked } = host();
  const requests = sortRequests(value);
  let set: SortResponse | undefined, read: SortResponse | undefined;
  void requests.sort(request).then(response => { set = response; });
  const { order: _order, ...readOnly } = request;
  void requests.sort(readOnly).then(response => { read = response; });
  const [named, plain] = [asked[0]!.id, asked[1]!.id];
  for (const answer of [null, "1", [], { id: named }, { id: 1, kind: "sorted", order: "name", own: true }, { id: "nope", kind: "sorted", order: "name", own: true },
    { id: named, kind: "sorted", order: "edited", own: true }, { id: named, kind: "sorted", order: "newest", own: true }, { id: plain, kind: "sorted", order: "name" },
    { id: plain, kind: "sorted", order: "name", own: "yes" }, { id: plain, kind: "sorted", order: "name", own: true, path: ".doan/ds" },
    { id: named, kind: "busy", reason: "toString" }, { id: named, kind: "busy", reason: "dialog", message: "/Users/sam" }, { id: named, kind: "opened", frame: "none" }]) requests.answer(answer);
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toBeUndefined(); expect(read).toBeUndefined();
  requests.answer({ id: named, kind: "sorted", order: "name", own: false });
  requests.answer({ id: plain, kind: "sorted", order: "edited", own: false });
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toEqual({ v: 9, ok: true, order: "name", own: false });
  expect(read).toEqual({ v: 9, ok: true, order: "edited", own: false });
});

// The whole path over a real socket: the CLI's line in, the renderer's answer, one v9 line out.
let runtime: Runtime | undefined, userData: string | undefined;
afterEach(async () => {
  runtime?.disposeSync(); runtime = undefined;
  if (userData) await rm(userData, { recursive: true, force: true });
  userData = undefined;
});
test("over the socket, a v9 request under the conversation token is answered with the renderer's decision", async () => {
  userData = await mkdtemp(join(tmpdir(), "doan-runtime-sort-test-"));
  const requests = sortRequests(host({ ask: vi.fn((ask: SortAsk) => { queueMicrotask(() => requests.answer({ id: ask.id, kind: "sorted", order: "name", own: true })); return true; }) }).host);
  runtime = await startRuntime(userData, { ...state(), sort: value => requests.sort(value) });
  const text = await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const client = connect(runtime!.socket);
    client.on("connect", () => client.write(`${JSON.stringify({ ...request, token: runtime!.conversationToken })}\n`));
    client.on("data", (chunk: Buffer) => chunks.push(chunk));
    client.on("error", reject);
    client.on("close", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
  expect(text).toBe(`${JSON.stringify({ v: 9, ok: true, order: "name", own: true })}\n`);
});
