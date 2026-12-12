import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import type { OnboardingResponse, OpenDocRequest, OpenDocResponse } from "../formats/types";
import { validateOpenDocResponse } from "../formats/validate";
import { openRequests, type OpenAsk, type OpenRequestsHost } from "./deepLinks";
import { answerLine } from "./runtime";
import type { FolderState } from "./folderState";

// `doan open --doc` (app-socket v16): answerLine checks it as v4 is checked; openRequests asks the renderer to open the
// canvas and show the document only when main's own listing binds it, and answers "missing" otherwise.
const token = "secret", root = "/repo", path = ".doan/canvases/a.html", doc = ".doan/canvases/a.spec.md";
const request: OpenDocRequest = { v: 16, token, root, path, doc };
const fixtures = join(__dirname, "../../../schema/fixtures/app-socket-v16/request");
const unused = () => { throw new Error("unused"); };
const state = (openDoc: (request: OpenDocRequest) => Promise<OpenDocResponse> = async () => ({ v: 16, ok: true, opened: true, frame: "none", doc: "shown" })) => ({
  isOpen: vi.fn((value: string) => value === root), selection: vi.fn(() => null), selections: vi.fn(() => []), doc: vi.fn(() => null), openDoc: vi.fn(openDoc),
  work: vi.fn(), conversationWork: vi.fn(), workOthers: vi.fn(() => []),
  onboarding: vi.fn(async (): Promise<OnboardingResponse> => ({ v: 2, ok: false, error: { code: "bad_request", message: "unused" } })),
  open: vi.fn(unused), playPrototype: vi.fn(unused), remove: vi.fn(unused), renderCheck: vi.fn(), render: vi.fn(unused),
  roots: () => [root], readRoot: vi.fn(async (): Promise<FolderState> => ({ kind: "uninitialized" })), adopt: vi.fn(),
});
afterEach(() => { vi.restoreAllMocks(); });

test("every shared invalid v16 request fixture is a v16 bad request, and every valid one reaches the handler", async () => {
  for (const name of readdirSync(join(fixtures, "invalid"))) {
    const value: unknown = JSON.parse(readFileSync(join(fixtures, "invalid", name), "utf8"));
    if (typeof value !== "object" || value === null || Array.isArray(value) || Reflect.get(value, "v") !== 16) continue;
    const service = state();
    expect(await answerLine(JSON.stringify(value), token, service), name).toMatchObject({ v: 16, ok: false, error: { code: "bad_request" } });
    expect(service.openDoc, name).not.toHaveBeenCalled();
  }
  for (const name of readdirSync(join(fixtures, "valid"))) {
    const value = JSON.parse(readFileSync(join(fixtures, "valid", name), "utf8")) as OpenDocRequest;
    const service = state();
    service.isOpen.mockReturnValue(true);
    expect(await answerLine(JSON.stringify({ ...value, token }), token, service), name).toMatchObject({ v: 16, ok: true });
    expect(service.openDoc, name).toHaveBeenCalledWith({ ...value, token });
  }
});

test("a throwing handler answers a v16 bad request without its error", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const service = state(async () => { throw new Error("/Users/sam/secret"); });
  expect(await answerLine(JSON.stringify(request), token, service)).toEqual({ v: 16, ok: false, error: { code: "bad_request", message: "Doan could not handle this request." } });
});

const entries = [{ path: root, kind: "list", canvases: [{ path, docs: [{ path: doc }, { path: ".doan/canvases/gone.md" }] }, { path: ".doan/canvases/b.html" }] }];
function host(patch: Partial<OpenRequestsHost> = {}) {
  const asked: OpenAsk[] = [];
  const value = { ready: vi.fn(() => true), entries: vi.fn(() => entries), ask: vi.fn((ask: OpenAsk) => { asked.push(ask); return true; }), opened: vi.fn(), ...patch };
  return { host: value, asked };
}
const valid = (response: OpenDocResponse) => { expect(validateOpenDocResponse(response)).toBe(true); return response; };

test("a bound document goes to the renderer with the canvas, and its answer says whether the panel shows it", async () => {
  const { host: value, asked } = host();
  const requests = openRequests(value);
  const pending = requests.openDoc({ root, path, doc, frame: "hero" });
  expect(asked).toStrictEqual([{ id: expect.any(String), root, canvas: path, frame: "hero", doc, expires: expect.any(Number) }]);
  requests.answer({ id: asked[0]!.id, kind: "opened", frame: "found", doc: "shown" });
  expect(valid(await pending)).toEqual({ v: 16, ok: true, opened: true, frame: "found", doc: "shown" });
  expect(value.opened).toHaveBeenCalledTimes(1);
});

test("a document main's listing does not bind opens the canvas alone and answers missing", async () => {
  const { host: value, asked } = host();
  const requests = openRequests(value);
  const pending = requests.openDoc({ root, path: ".doan/canvases/b.html", doc });
  expect(Object.keys(asked[0]!).sort()).toEqual(["canvas", "expires", "id", "root"]);
  requests.answer({ id: asked[0]!.id, kind: "opened", frame: "none" });
  expect(valid(await pending)).toEqual({ v: 16, ok: true, opened: true, frame: "none", doc: "missing" });
});

test("an answer whose document result does not match the ask is dropped", async () => {
  vi.useFakeTimers();
  const { host: value, asked } = host();
  const requests = openRequests(value, 50);
  const pending = requests.openDoc({ root, path, doc });
  requests.answer({ id: asked[0]!.id, kind: "opened", frame: "none" });
  requests.answer({ id: asked[0]!.id, kind: "opened", frame: "none", doc: "hidden" });
  const plain = requests.open({ root, path });
  requests.answer({ id: asked[1]!.id, kind: "opened", frame: "none", doc: "shown" });
  await vi.advanceTimersByTimeAsync(60);
  expect(valid(await pending)).toMatchObject({ v: 16, ok: false, error: { code: "busy" } });
  expect(await plain).toMatchObject({ v: 4, ok: false, error: { code: "busy" } });
  vi.useRealTimers();
});

test("refusals keep v4's codes under v16", async () => {
  const requests = openRequests(host().host);
  expect(valid(await requests.openDoc({ root, path: ".doan/canvases/c.html", doc }))).toMatchObject({ v: 16, ok: false, error: { code: "canvas_not_found" } });
  expect(valid(await requests.openDoc({ root: "/gone", path, doc }))).toMatchObject({ v: 16, ok: false, error: { code: "project_not_open" } });
  expect(valid(await openRequests(host({ ready: vi.fn(() => false) }).host).openDoc({ root, path, doc }))).toMatchObject({ v: 16, ok: false, error: { code: "not_ready" } });
});
