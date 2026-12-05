import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { validateRenderCheckResponse, validateRenderCheckV13Response } from "../formats/validate";
import { answerLine, type RuntimeState } from "./runtime";
import { createRenderCheck, type CheckResult } from "./renderWindow";
import { RENDER_CHUNK_BYTES, RENDER_RESULT_MS } from "./renderRequests";
import { renderCheckRequests } from "./renderCheckRequests";
import type { FolderEntry } from "./view";

const base = join(__dirname, "../../../schema/fixtures/app-socket-v11/request");
const fixture = (name: string, dir = "valid") => JSON.parse(readFileSync(join(base, dir, name + ".json"), "utf8"));
const base13 = join(__dirname, "../../../schema/fixtures/app-socket-v13/request");
const fixture13 = (name: string, dir = "valid") => JSON.parse(readFileSync(join(base13, dir, name + ".json"), "utf8"));
const root = "/repo", path = ".doan/canvases/home.html", url = "http://localhost/home";
const viewport = { width: 390, height: 844 };
const row = { path, url };
const listed = [{ kind: "list", path: root, canvases: [row] }] as unknown as FolderEntry[];
const tile = (x: number, length: number) => ({ x, y: 0, width: 1, height: 1, png: Buffer.alloc(length, x + 1) });
const result = { ok: true as const, width: 2, height: 1, scale: 1 as const, tiles: [tile(0, RENDER_CHUNK_BYTES + 1), tile(1, 7)] };
const result2x = { ...result, scale: 2 as const };
const acted = { ok: true as const, frame: "next\tstep", viewport, hit: null, link: { goto: "next\tstep", outcome: "moved" as const } };
const refusal = (code: string, v = 11) => ({ v, ok: false, error: { code, message: expect.any(String) } });

function harness() {
  const host = {
    ready: vi.fn(() => true), entries: vi.fn(() => listed), render: vi.fn(async (): Promise<CheckResult> => result),
    openPlay: vi.fn(async () => ({ ok: true as const, session: "session-1", frame: "home", viewport })),
    actPlay: vi.fn(async () => acted), renderPlay: vi.fn(async () => result),
    hasSession: vi.fn((id: string) => id === "session-1"), closePlay: vi.fn(async () => {}),
  };
  const requests = renderCheckRequests(host);
  const state = { isOpen: vi.fn((r: string) => r === root), renderCheck: requests.answer };
  const ask = async (request: object) => {
    const response = await answerLine(JSON.stringify(request), "secret", state as unknown as RuntimeState, "conversation");
    if (!validateRenderCheckResponse(response)) throw new Error(JSON.stringify(response));
    return response;
  };
  const ask13 = async (request: object) => {
    const response = await answerLine(JSON.stringify(request), "secret", state as unknown as RuntimeState, "conversation");
    if (!validateRenderCheckV13Response(response)) throw new Error(JSON.stringify(response));
    return response;
  };
  const start13 = async (name: string, patch = {}) => {
    const response = await ask13({ ...fixture13(name), ...patch });
    if (!("requestId" in response)) throw new Error(JSON.stringify(response));
    return response.requestId;
  };
  const status13 = (requestId: string) => ask13({ ...fixture13("status"), requestId });
  const read13 = (requestId: string, part: number, offset: number) => ask13({ ...fixture13("read-first"), requestId, part, offset });
  const start = async (name: string, patch = {}) => {
    const response = await ask({ ...fixture(name), ...patch });
    if (!("requestId" in response)) throw new Error(JSON.stringify(response));
    return response.requestId;
  };
  const status = (requestId: string) => ask({ ...fixture("status"), requestId });
  const read = (requestId: string, part: number, offset: number) => ask({ ...fixture("read-first"), requestId, part, offset });
  return { host, state, ask, start, status, read, ask13, start13, status13, read13 };
}

afterEach(() => vi.useRealTimers());

test("only a listed prototype can render without a listed width", async () => {
  const renderer = { renderCheck: vi.fn(async () => result) };
  const check = createRenderCheck(() => listed, renderer);
  for (const target of [{ frame: "home" }, { element: "submit" }])
    expect(await check(root, path, target)).toEqual({ ok: false, code: "render_failed" });
  const target = { prototype: { frame: "home", ...viewport } };
  expect(await check(root, path, target)).toEqual(result);
  expect(renderer.renderCheck.mock.calls).toEqual([[url, viewport.width, target, 1]]);
  await check(root, path, target, 2);
  expect(renderer.renderCheck.mock.calls.at(-1)).toEqual([url, viewport.width, target, 2]);
});

test("schema, credentials, registered root, readiness and listing precede work", async () => {
  const h = harness();
  for (const file of readdirSync(join(base, "invalid"), { withFileTypes: true }).filter(f => f.isFile())) {
    const value = fixture(file.name.slice(0, -5), "invalid");
    if (value.v === 11) expect(await h.ask({ ...value, token: "wrong" })).toEqual(refusal("bad_request"));
  }
  for (const file of readdirSync(join(base, "valid")))
    expect(await h.ask({ ...fixture(file.slice(0, -5)), token: "wrong" })).toEqual(refusal("bad_token"));
  expect(h.state.isOpen).not.toHaveBeenCalled();
  for (const name of ["render-frame", "play-open"]) {
    const request = fixture(name);
    expect(await h.ask({ ...request, root: "/closed" })).toEqual(refusal("project_not_open"));
    h.host.ready.mockReturnValueOnce(false);
    expect(await h.ask(request)).toEqual(refusal("busy"));
    expect(await h.ask({ ...request, path: ".doan/canvases/other.html" })).toEqual(refusal("canvas_not_found"));
  }
  expect(h.host.openPlay).not.toHaveBeenCalled();
  expect(h.host.render).not.toHaveBeenCalled();
  for (const name of ["render-frame", "render-element", "render-prototype"]) {
    const request = fixture(name);
    await h.start(name, { token: "conversation" });
    const { v, token, op, root: r, path: p, ...target } = request;
    expect(h.host.render).toHaveBeenLastCalledWith(r, p, target, 1);
  }
});

test("v13 schema, credentials and registered root precede work, each refused in v13", async () => {
  const h = harness();
  for (const file of readdirSync(join(base13, "invalid"))) {
    const value = fixture13(file.slice(0, -5), "invalid");
    if (value.v === 13) expect(await h.ask13({ ...value, token: "wrong" })).toEqual(refusal("bad_request", 13));
  }
  for (const file of readdirSync(join(base13, "valid")))
    expect(await h.ask13({ ...fixture13(file.slice(0, -5)), token: "wrong" })).toEqual(refusal("bad_token", 13));
  expect(h.state.isOpen).not.toHaveBeenCalled();
  const request = fixture13("render-frame");
  expect(await h.ask13({ ...request, root: "/closed" })).toEqual(refusal("project_not_open", 13));
  h.host.ready.mockReturnValueOnce(false);
  expect(await h.ask13(request)).toEqual(refusal("busy", 13));
  expect(await h.ask13({ ...request, path: ".doan/canvases/other.html" })).toEqual(refusal("canvas_not_found", 13));
  expect(h.host.render).not.toHaveBeenCalled();
});

test("a v13 frame or element asks for up to 2×, a prototype for 1×, and the conversation credential starts either", async () => {
  const h = harness();
  for (const [name, scale] of [["render-frame", 2], ["render-element", 2], ["render-prototype", 1]] as const) {
    await h.start13(name, { token: "conversation" });
    const { v, token, op, root: r, path: p, ...target } = fixture13(name);
    expect(h.host.render).toHaveBeenLastCalledWith(r, p, target, scale);
  }
});

test("a v13 job answers pending, then done with its scale, then its chunks, all in v13", async () => {
  const h = harness();
  let finish!: (r: CheckResult) => void;
  h.host.render.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const id = await h.start13("render-element");
  expect(await h.status13(id)).toEqual({ v: 13, ok: true, state: "pending" });
  finish(result2x);
  const parts = result.tiles.map(({ png, ...rect }) => ({ ...rect, bytes: png.length }));
  await vi.waitFor(async () => expect(await h.status13(id)).toEqual({ v: 13, ok: true, state: "done", width: 2, height: 1, scale: 2, parts }));
  for (const [part, offset] of [[1, 0], [0, 0], [0, RENDER_CHUNK_BYTES]] as const)
    expect(await h.read13(id, part, offset)).toEqual({ v: 13, ok: true, part, offset, data: result.tiles[part]!.png.subarray(offset, offset + RENDER_CHUNK_BYTES).toString("base64") });
  expect(await h.status13(id)).toEqual(refusal("result_expired", 13));
  h.host.render.mockResolvedValueOnce(result);
  const one = await h.start13("render-frame");
  await vi.waitFor(async () => expect(await h.status13(one)).toMatchObject({ v: 13, state: "done", scale: 1 }));
  h.host.render.mockResolvedValueOnce({ ok: false, code: "target_not_found" });
  const missing = await h.start13("render-frame");
  await vi.waitFor(async () => expect(await h.status13(missing)).toEqual(refusal("target_not_found", 13)));
});

test("a v11 render-start asks for 1× and its done carries no scale, whatever the renderer says", async () => {
  const h = harness();
  h.host.render.mockResolvedValueOnce(result2x);
  const id = await h.start("render-element");
  expect(h.host.render).toHaveBeenLastCalledWith(root, path, { element: "button" }, 1);
  await vi.waitFor(async () => expect(await h.status(id)).toEqual({ v: 11, ok: true, state: "done", width: 2, height: 1, parts: result.tiles.map(({ png, ...rect }) => ({ ...rect, bytes: png.length })) }));
});

test("status and read are answered only in the v of the render-start that began the job", async () => {
  const h = harness();
  const id13 = await h.start13("render-frame");
  await vi.waitFor(async () => expect(await h.status(id13)).toEqual(refusal("bad_request")));
  expect(await h.read(id13, 1, 0)).toEqual(refusal("bad_request"));
  expect(await h.status13(id13)).toMatchObject({ v: 13, state: "done", scale: 1 });
  expect(await h.read(id13, 1, 0)).toEqual(refusal("bad_request"));
  expect(await h.read13(id13, 1, 0)).toMatchObject({ v: 13, part: 1 });
  const id11 = await h.start("render-frame");
  await vi.waitFor(async () => expect(await h.status13(id11)).toEqual(refusal("bad_request", 13)));
  expect(await h.status(id11)).toMatchObject({ v: 11, state: "done" });
  expect(await h.read13(id11, 1, 0)).toEqual(refusal("bad_request", 13));
  expect(await h.read(id11, 1, 0)).toMatchObject({ v: 11, part: 1 });
  const pending = await h.start13("render-frame");
  h.host.render.mockImplementationOnce(() => new Promise(() => {}));
  const stuck = await h.start13("render-frame");
  expect(await h.status(stuck)).toEqual(refusal("bad_request"));
  expect(await h.status13(stuck)).toEqual({ v: 13, ok: true, state: "pending" });
  expect(pending).not.toBe(stuck);
});

test("pending render retains tile bytes until every part's last chunk has been read", async () => {
  const h = harness();
  let finish!: (r: CheckResult) => void;
  h.host.render.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const id = await h.start("render-frame");
  expect(await h.status(id)).toMatchObject({ state: "pending" });
  expect(await h.read(id, 0, 0)).toEqual(refusal("bad_request"));
  finish(result);
  await vi.waitFor(async () => expect(await h.status(id)).toMatchObject({ width: 2, height: 1, parts: result.tiles.map(({ png, ...rect }) => ({ ...rect, bytes: png.length })) }));
  for (const [part, offset] of [[2, 0], [0, 2], [1, RENDER_CHUNK_BYTES]] as const)
    expect(await h.read(id, part, offset)).toEqual(refusal("bad_request"));
  for (const [part, offset] of [[1, 0], [1, 0], [0, 0], [0, RENDER_CHUNK_BYTES]] as const)
    expect(await h.read(id, part, offset)).toMatchObject({ part, offset, data: result.tiles[part]!.png.subarray(offset, offset + RENDER_CHUNK_BYTES).toString("base64") });
  expect(await h.status(id)).toEqual(refusal("result_expired"));
});

test("session operations return their own result and report open and acted status once", async () => {
  const h = harness();
  const open = await h.start("play-open");
  expect(h.host.openPlay).toHaveBeenCalledWith(root, path, "home", viewport);
  expect(await h.read(open, 0, 0)).toEqual(refusal("bad_request"));
  expect(await h.status(open)).toEqual({ v: 11, ok: true, state: "done", session: "session-1", frame: "home", viewport });
  expect(await h.status(open)).toEqual(refusal("result_expired"));
  for (const name of ["play-click", "play-type", "play-key", "play-hover", "play-scroll", "play-scroll-target", "play-viewport"]) {
    const act = await h.start(name);
    expect(h.host.actPlay).toHaveBeenLastCalledWith("session-1", fixture(name).action);
    expect(await h.status(act)).toEqual({ v: 11, state: "done", ...acted });
    expect(await h.status(act)).toEqual(refusal("result_expired"));
  }
  for (const [field, code] of [["selector", "selector_invalid"], ["text", "bad_action"]] as const)
    expect(await h.ask(fixture(`${field}-utf16-over`, "invalid/utf16"))).toEqual(refusal(code));
  vi.useFakeTimers();
  const render = await h.start("play-render");
  vi.advanceTimersByTime(RENDER_RESULT_MS - 1);
  expect(await h.status(render)).toMatchObject({ state: "done", parts: expect.any(Array) });
  vi.advanceTimersByTime(1);
  expect(await h.status(render)).toEqual(refusal("result_expired"));
  expect(await h.ask(fixture("play-close"))).toEqual({ v: 11, ok: true });
  expect(h.host.closePlay).toHaveBeenCalledWith("session-1");
  for (const name of ["play-render", "play-close", "play-click"])
    expect(await h.ask({ ...fixture(name), session: "gone" })).toEqual(refusal("session_not_found"));
});

test("manager refusals and rejections are bounded, single-use status results", async () => {
  const h = harness();
  h.host.render.mockResolvedValueOnce({ ok: false, code: "busy" }).mockRejectedValueOnce(new Error("private"));
  for (const code of ["busy", "render_failed"]) {
    const id = await h.start("render-frame");
    expect(await h.status(id)).toEqual(refusal(code));
    expect(await h.status(id)).toEqual(refusal("result_expired"));
  }
});
