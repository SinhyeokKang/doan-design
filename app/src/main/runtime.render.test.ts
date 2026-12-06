import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import type { OnboardingResponse, RenderRequest, RenderResponse } from "../formats/types";
import checkSchema from "../../../schema/app-socket.v11.schema.json";
import { parsePlayAction, PLAY_KEYS, PLAY_SCROLL_LIMIT, PLAY_SELECTOR_LIMIT, PLAY_TEXT_LIMIT, PLAY_VIEWPORT_LIMIT } from "./playSession/actions";
import { CHECK_TILE, WEBP_SIDE_LIMIT } from "./renderRect";
import { validateRenderCheckRequest, validateRenderCheckResponse, validateRenderResponse } from "../formats/validate";
import { createBoardExport } from "./canvasExport";
import type { FolderState } from "./folderState";
import { RENDER_CHUNK_BYTES, RENDER_RESULT_MS, renderRequests, type RenderRequestsHost } from "./renderRequests";
import type { RenderResult, RenderTarget, Renderer } from "./renderWindow";
import { createRenderTarget } from "./renderWindow";
import { answerLine } from "./runtime";
import type { FolderEntry } from "./view";

// App-socket v10 (`doan export --webp`): answerLine checks schema, token (the app's or a conversation's) and, for start,
// the registered root; renderRequests answers readiness, the listed canvas and a running render, starts the render and
// keeps its result for status and chunked reads. The app writes no file for a socket request.
const token = "secret", conversation = "c".repeat(64), root = "/repo", path = ".doan/canvases/a.html";
const URL_A = `http://127.0.0.1:1/t/tok/k/${path}`;
const start = (patch: object = {}) => ({ v: 10, token, op: "start", root, path, frame: "home", ...patch });
const status = (requestId: string) => ({ v: 10, token, op: "status", requestId });
const read = (requestId: string, offset: number) => ({ v: 10, token, op: "read", requestId, offset });
const listed = (patch: object = {}): FolderEntry[] => [{ path: root, kind: "list", servedRev: 1, canvases: [{ path, url: URL_A, width: 1440 }], ...patch } as unknown as FolderEntry];
const webp = (length: number) => {
  const out = Buffer.alloc(length);
  for (let i = 0; i < length; i++) out[i] = (i * 7 + 3) % 256;
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(length - 8, 4);
  out.write("WEBP", 8, "ascii");
  return out;
};

// A renderer that holds one render at a time, as createWindowRenderer does, finished from the test.
function fakeRenderer() {
  let finish: ((result: RenderResult) => void) | null = null;
  const renderer: Renderer & { finish(result: RenderResult): void; calls: [string, number, RenderTarget][] } = {
    calls: [],
    busy: () => finish !== null,
    render(url, width, target) {
      if (finish !== null) return Promise.resolve({ ok: false, code: "busy" });
      renderer.calls.push([url, width, target]);
      return new Promise<RenderResult>(resolve => { finish = result => { finish = null; resolve(result); }; });
    },
    finish(result) { if (finish === null) throw new Error("no render running"); finish(result); },
    close() {},
  };
  return renderer;
}

function harness(host: Partial<RenderRequestsHost> = {}) {
  const renderer = fakeRenderer();
  const entries = vi.fn(() => listed());
  const ready = vi.fn(() => true);
  const requests = renderRequests({ ready, entries, busy: () => renderer.busy(), render: createRenderTarget(entries, renderer), ...host });
  const service = {
    isOpen: vi.fn((value: string) => value === root), selection: vi.fn(() => null), selections: vi.fn(() => []), work: vi.fn(), conversationWork: vi.fn(), workOthers: vi.fn(() => []),
    onboarding: vi.fn(async (): Promise<OnboardingResponse> => ({ v: 2, ok: false, error: { code: "bad_request", message: "unused" } })),
    open: vi.fn(async () => ({ v: 4 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } })),
    playPrototype: vi.fn(() => ({ v: 6 as const, ok: false as const, error: { code: "not_ready" as const, message: "unused" } })),
    remove: vi.fn(async () => ({ v: 7 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } })),
    sort: vi.fn(async () => ({ v: 9 as const, ok: false as const, error: { code: "bad_request" as const, message: "unused" } })),
    renderCheck: vi.fn(),
    render: vi.fn((request: RenderRequest) => requests.answer(request)),
    roots: () => [root], readRoot: vi.fn(async (): Promise<FolderState> => ({ kind: "uninitialized" })), adopt: vi.fn(),
  };
  const ask = async (value: unknown, credential?: string): Promise<RenderResponse> => {
    const response = await answerLine(JSON.stringify(value), token, service, credential ?? conversation) as RenderResponse;
    expect(validateRenderResponse(response), JSON.stringify(response)).toBe(true);
    return response;
  };
  return { renderer, entries, ready, service, ask };
}
const idOf = (response: RenderResponse): string => {
  if (!("requestId" in response)) throw new Error(JSON.stringify(response));
  return response.requestId;
};
const error = (code: string) => ({ v: 10, ok: false, error: { code, message: expect.any(String) } });
afterEach(() => { vi.useRealTimers(); });

test("v10 checks schema, then token, then the registered root, before the render handler runs", async () => {
  const h = harness();
  expect(await h.ask(start({ frame: undefined, token: "wrong" }))).toEqual(error("bad_request"));
  expect(await h.ask(start({ token: "wrong", root: "/closed" }))).toEqual(error("bad_token"));
  expect(h.service.isOpen).not.toHaveBeenCalled();
  expect(await h.ask(start({ root: "/closed" }))).toEqual(error("project_not_open"));
  expect(h.service.render).not.toHaveBeenCalled();
  expect(await h.ask(status("x"), token)).toEqual(error("result_expired"));
  expect(h.service.render).toHaveBeenCalledOnce();
});

// Fixtures without a numeric v of 10 belong to other dispatch branches.
test("every valid v10 fixture passes the schema and every invalid one is bad_request before the token", async () => {
  const h = harness();
  const dir = join(__dirname, "../../../schema/fixtures/app-socket-v10/request");
  for (const name of readdirSync(join(dir, "invalid"))) {
    const value: unknown = JSON.parse(readFileSync(join(dir, "invalid", name), "utf8"));
    if (typeof value !== "object" || value === null || Array.isArray(value) || Reflect.get(value, "v") !== 10) continue;
    expect(await h.ask(value), name).toEqual(error("bad_request"));
  }
  expect(h.service.render).not.toHaveBeenCalled();
  for (const name of readdirSync(join(dir, "valid"))) {
    const value: unknown = JSON.parse(readFileSync(join(dir, "valid", name), "utf8"));
    expect((await h.ask({ ...(value as object), token: "wrong" })), name).toEqual(error("bad_token"));
  }
});

test("status and read carry no root, so only schema and token gate them", async () => {
  const h = harness();
  await h.ask(status("abc"));
  await h.ask(read("abc", 0));
  expect(h.service.isOpen).not.toHaveBeenCalled();
});

test("start answers busy while Doan loads or the project is still being read, canvas_not_found for an unlisted canvas", async () => {
  const h = harness();
  h.ready.mockReturnValueOnce(false);
  expect(await h.ask(start())).toEqual(error("busy"));
  h.entries.mockReturnValueOnce([{ path: root, kind: "loading" } as unknown as FolderEntry]);
  expect(await h.ask(start())).toEqual(error("busy"));
  expect(await h.ask(start({ path: ".doan/canvases/b.html" }))).toEqual(error("canvas_not_found"));
  expect(h.renderer.calls).toEqual([]);
});

// The schema's order: readiness, the render lock, then the canvas list.
test("while a render runs, a start for a canvas not in the list is busy, not canvas_not_found", async () => {
  const h = harness();
  expect(await h.ask(start())).toMatchObject({ ok: true });
  expect(await h.ask(start({ path: ".doan/canvases/b.html" }))).toEqual(error("busy"));
  h.renderer.finish({ ok: false, code: "render_failed" });
  await vi.waitFor(() => expect(h.renderer.busy()).toBe(false));
  expect(await h.ask(start({ path: ".doan/canvases/b.html" }))).toEqual(error("canvas_not_found"));
});

test("start answers a requestId at once; status is pending, then done with the byte count; reads stitch back the bytes", async () => {
  const h = harness();
  const id = idOf(await h.ask(start({ frame: undefined, element: "submit" })));
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  expect(h.renderer.calls).toEqual([[URL_A, 1440, { element: "submit" }]]);
  expect(await h.ask(status(id))).toEqual({ v: 10, ok: true, state: "pending" });
  expect(await h.ask(read(id, 0))).toEqual(error("bad_request"));
  const bytes = webp(RENDER_CHUNK_BYTES * 2 + 17);
  h.renderer.finish({ ok: true, webp: bytes, width: 10, height: 10 });
  await vi.waitFor(async () => expect(await h.ask(status(id))).toEqual({ v: 10, ok: true, state: "done", bytes: bytes.length }));
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < bytes.length; offset += RENDER_CHUNK_BYTES) {
    const chunk = await h.ask(read(id, offset));
    if (!("data" in chunk)) throw new Error(JSON.stringify(chunk));
    expect(chunk.offset).toBe(offset);
    chunks.push(Buffer.from(chunk.data, "base64"));
  }
  expect(chunks.map(chunk => chunk.length)).toEqual([RENDER_CHUNK_BYTES, RENDER_CHUNK_BYTES, 17]);
  expect(Buffer.concat(chunks).equals(bytes)).toBe(true);
  // Read to the end: the result is gone.
  expect(await h.ask(status(id))).toEqual(error("result_expired"));
  expect(await h.ask(read(id, 0))).toEqual(error("result_expired"));
});

test("a read off a chunk boundary or past the end is bad_request and keeps the result", async () => {
  const h = harness();
  const id = idOf(await h.ask(start()));
  const bytes = webp(RENDER_CHUNK_BYTES + 5);
  h.renderer.finish({ ok: true, webp: bytes, width: 1, height: 1 });
  await vi.waitFor(async () => expect(await h.ask(status(id))).toMatchObject({ state: "done" }));
  for (const offset of [1, RENDER_CHUNK_BYTES - 1, RENDER_CHUNK_BYTES * 2, bytes.length])
    expect(await h.ask(read(id, offset)), String(offset)).toEqual(error("bad_request"));
  expect(await h.ask(read(id, RENDER_CHUNK_BYTES))).toMatchObject({ ok: true, offset: RENDER_CHUNK_BYTES });
});

test("a result nobody reads to the end is dropped 60 s after it is done", async () => {
  vi.useFakeTimers();
  const h = harness();
  const id = idOf(await h.ask(start()));
  // Pending results wait for the render, whatever the time.
  await vi.advanceTimersByTimeAsync(RENDER_RESULT_MS * 2);
  expect(await h.ask(status(id))).toEqual({ v: 10, ok: true, state: "pending" });
  h.renderer.finish({ ok: true, webp: webp(100), width: 1, height: 1 });
  await vi.advanceTimersByTimeAsync(RENDER_RESULT_MS - 1);
  expect(await h.ask(read(id, 0))).toMatchObject({ ok: true, offset: 0 });
  // That was the last chunk.
  expect(await h.ask(status(id))).toEqual(error("result_expired"));
  const other = idOf(await h.ask(start()));
  h.renderer.finish({ ok: true, webp: webp(RENDER_CHUNK_BYTES + 1), width: 1, height: 1 });
  await vi.advanceTimersByTimeAsync(RENDER_RESULT_MS - 1);
  expect(await h.ask(read(other, 0))).toMatchObject({ ok: true });
  await vi.advanceTimersByTimeAsync(1);
  expect(await h.ask(read(other, RENDER_CHUNK_BYTES))).toEqual(error("result_expired"));
});

test.each(["target_not_found", "target_empty", "target_too_large", "render_failed", "canvas_not_found"] as const)("a render refused with %s is reported once by status, then expired", async code => {
  const h = harness();
  const id = idOf(await h.ask(start()));
  h.renderer.finish({ ok: false, code });
  await vi.waitFor(async () => expect(await h.ask(status(id))).toEqual(error(code)));
  expect(await h.ask(status(id))).toEqual(error("result_expired"));
  expect(await h.ask(read(id, 0))).toEqual(error("result_expired"));
});

test("a render that throws is render_failed", async () => {
  const h = harness({ busy: () => false, render: () => Promise.reject(new Error("gone")) });
  const id = idOf(await h.ask(start()));
  await vi.waitFor(async () => expect(await h.ask(status(id))).toEqual(error("render_failed")));
});

test("a canvas listed without doan:width reports render_failed", async () => {
  const h = harness();
  h.entries.mockReturnValue([{ path: root, kind: "list", servedRev: 1, canvases: [{ path, url: URL_A }] } as unknown as FolderEntry]);
  const id = idOf(await h.ask(start()));
  await vi.waitFor(async () => expect(await h.ask(status(id))).toEqual(error("render_failed")));
});

test("one render at a time: a socket start while the board menu renders is busy, and the reverse", async () => {
  const h = harness();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "doan-render-busy-")));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const board = createBoardExport({
    entries: () => listed(), choose: async () => join(dir, "a.webp"), chooseFolder: async () => dir, running: () => {},
    render: createRenderTarget(() => listed(), h.renderer), run: vi.fn(), reveal: () => {},
  });
  const menu = board.webp({ root, path, anchor: { doanId: "submit" } });
  await vi.waitFor(() => expect(h.renderer.busy()).toBe(true));
  expect(await h.ask(start())).toEqual(error("busy"));
  h.renderer.finish({ ok: true, webp: webp(64), width: 1, height: 1 });
  expect(await menu).toMatchObject({ kind: "exported" });

  const id = idOf(await h.ask(start()));
  expect(await board.webp({ root, path, anchor: { doanId: "submit" } })).toEqual({ kind: "failed", reason: "busy" });
  h.renderer.finish({ ok: true, webp: webp(64), width: 1, height: 1 });
  await vi.waitFor(async () => expect(await h.ask(status(id))).toMatchObject({ state: "done", bytes: 64 }));
  expect(readdirSync(dir)).toEqual(["a.webp"]);
});

// A stale runtime file is the CLI's reading of bad_token, so a conversation agent needs every op, not only start.
test("the conversation credential reads status and chunks too", async () => {
  const h = harness();
  const id = idOf(await h.ask(start({ token: conversation })));
  h.renderer.finish({ ok: true, webp: webp(10), width: 1, height: 1 });
  await vi.waitFor(async () => expect(await h.ask({ ...status(id), token: conversation })).toMatchObject({ state: "done", bytes: 10 }));
  expect(await h.ask({ ...read(id, 0), token: conversation })).toMatchObject({ ok: true, offset: 0 });
});

test("every reply line stays under 64 KiB, a failure's long diagnostic included", async () => {
  const diagnostic = "\u0001\"".repeat(40_000);
  const h = harness({ busy: () => false, render: () => Promise.reject(new Error(diagnostic)) });
  const line = async (value: unknown) => Buffer.byteLength(`${JSON.stringify(await h.ask(value))}\n`);
  const id = idOf(await h.ask(start()));
  expect(await line(status(id))).toBeLessThan(65_536);
  const throwing = harness({ ready: () => { throw new Error(diagnostic); } });
  const reply = await throwing.ask(start());
  expect(reply).toMatchObject({ ok: false });
  expect(JSON.stringify(reply)).not.toContain("\\u0001");
  expect(Buffer.byteLength(`${JSON.stringify(reply)}\n`)).toBeLessThan(65_536);
  const done = harness();
  const big = idOf(await done.ask(start()));
  done.renderer.finish({ ok: true, webp: webp(RENDER_CHUNK_BYTES * 2), width: 1, height: 1 });
  await vi.waitFor(async () => expect(await done.ask(status(big))).toMatchObject({ state: "done" }));
  expect(await (async () => Buffer.byteLength(`${JSON.stringify(await done.ask(read(big, 0)))}\n`))()).toBeLessThan(65_536);
});

test("the conversation credential and the full token both start a render", async () => {
  const h = harness();
  expect(await h.ask(start({ token: conversation }))).toMatchObject({ ok: true });
  h.renderer.finish({ ok: false, code: "render_failed" });
  await vi.waitFor(() => expect(h.renderer.busy()).toBe(false));
  expect(await h.ask(start({ token }))).toMatchObject({ ok: true });
});

test("v11 play action and tile bounds match the runtime", () => {
  const defs = checkSchema.$defs;
  expect(defs.key.enum).toEqual(PLAY_KEYS);
  expect(defs.selector.maxLength).toBe(PLAY_SELECTOR_LIMIT);
  expect(defs.text.maxLength).toBe(PLAY_TEXT_LIMIT);
  expect([defs.delta.minimum, defs.delta.maximum]).toEqual([-PLAY_SCROLL_LIMIT, PLAY_SCROLL_LIMIT]);
  expect([defs.side.minimum, defs.side.maximum]).toEqual([1, PLAY_VIEWPORT_LIMIT]);
  expect(defs.tileSide.maximum).toBe(CHECK_TILE);
  expect(defs.side.maximum).toBe(WEBP_SIDE_LIMIT);
  const count = Math.ceil(WEBP_SIDE_LIMIT / CHECK_TILE) ** 2;
  expect(defs.partIndex.maximum).toBe(count - 1);
  expect(defs.renderDoneResponse.properties.parts.maxItems).toBe(count);
});

test("v11's largest chunk fixture fits a socket line with its part and offset", () => {
  const dir = join(__dirname, "../../../schema/fixtures/app-socket-v11/response");
  const reply = JSON.parse(readFileSync(join(dir, "valid/read-chunk-full.json"), "utf8"));
  const limit = checkSchema.$defs.chunkResponse.properties.data.maxLength;
  expect(limit).toBe(61440);
  expect(limit / 4 * 3).toBe(RENDER_CHUNK_BYTES);
  expect(checkSchema.$defs.offset.multipleOf).toBe(RENDER_CHUNK_BYTES);
  expect(reply.offset).toBe(Math.floor(Number.MAX_SAFE_INTEGER / RENDER_CHUNK_BYTES) * RENDER_CHUNK_BYTES);
  expect(reply.data.length).toBe(limit);
  expect(reply.part).toBe(checkSchema.$defs.partIndex.maximum);
  expect(validateRenderCheckResponse(reply)).toBe(true);
  expect(Buffer.byteLength(JSON.stringify(reply) + "\n")).toBeLessThanOrEqual(65536);
  const over = JSON.parse(readFileSync(join(dir, "invalid/chunk-over-limit.json"), "utf8"));
  expect(over.data.length).toBe(limit + 4);
});

test.each(["selector", "text"] as const)("v11 checks %s code points on the wire and UTF-16 units before acting", field => {
  const dir = join(__dirname, "../../../schema/fixtures/app-socket-v11/request");
  const action = (file: string) => {
    const request = JSON.parse(readFileSync(join(dir, file), "utf8"));
    expect(validateRenderCheckRequest(request)).toBe(true);
    return request.action;
  };
  const limit = action(`valid/${field}-utf16-limit.json`);
  const over = action(`invalid/utf16/${field}-utf16-over.json`);
  expect(limit[field].length).toBe(checkSchema.$defs[field].maxLength);
  expect(over[field].length).toBe(limit[field].length + 1);
  expect(parsePlayAction(limit)).toEqual({ action: limit });
  expect(parsePlayAction(over)).toEqual({ error: field === "text" ? "bad_action" : "selector_invalid" });
});
