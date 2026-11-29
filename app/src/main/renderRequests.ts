import { randomUUID } from "node:crypto";
import { canvasKind } from "../formats/canvasPath";
import type { RenderErrorCode, RenderRequest, RenderResponse, RenderStartRequest } from "../formats/types";
import type { RenderResult, RenderTarget } from "./renderWindow";

// App-socket v10 (`doan export --webp`) once schema, token and, for start, the registered root passed (runtime.ts).
// A render outlasts one exchange's 2 s deadline and its bytes one 64 KiB line, so start answers a requestId at once and
// the CLI asks for status and reads the bytes in chunks. The app writes no file for a socket request: the CLI writes
// what it read, within the agent's own permissions.

// 61,440 base64 characters, the schema's chunk `maxLength`.
export const RENDER_CHUNK_BYTES = 46_080;
// A done result waits this long for its reads, a refusal for its status.
export const RENDER_RESULT_MS = 60_000;

export interface RenderRequestsHost {
  // The launch restore is applied, the first folders are in and no project is being read (index.ts openLinksReady).
  ready(): boolean;
  entries(): readonly { path: string; kind: string; canvases?: readonly { path: string }[] }[];
  // A render runs, from the socket or the board menu (the one renderer, renderWindow.ts).
  busy(): boolean;
  render(root: string, path: string, target: RenderTarget): Promise<RenderResult>;
}

type Kept = { state: "pending" } | { state: "done"; bytes: Buffer; timer: NodeJS.Timeout } | { state: "refused"; code: RenderErrorCode; timer: NodeJS.Timeout };

const MESSAGES: Record<RenderErrorCode, string> = {
  bad_request: "The request is not an app-socket v10 request.",
  bad_token: "The token does not match this app.",
  project_not_open: "The project is not open in Doan.",
  busy: "Doan is rendering another export. Try again shortly.",
  canvas_not_found: "The canvas is not in the project's canvas list in Doan.",
  target_not_found: "No single frame or element has that id when the canvas first opens.",
  target_empty: "The frame or element has no size when the canvas first opens.",
  target_too_large: "The frame or element is wider or taller than 8,191 px.",
  render_failed: "Doan could not render the canvas.",
  result_expired: "The render result is gone. Start the export again.",
};
const LOADING = "Doan is still loading a project. Try again shortly.";

const refusal = (code: RenderErrorCode, message = MESSAGES[code]): RenderResponse => ({ v: 10, ok: false, error: { code, message } });

export function renderRequests(host: RenderRequestsHost, keepMs = RENDER_RESULT_MS): { answer(request: RenderRequest): RenderResponse } {
  const kept = new Map<string, Kept>();
  const drop = (id: string) => {
    const entry = kept.get(id);
    if (entry !== undefined && entry.state !== "pending") clearTimeout(entry.timer);
    kept.delete(id);
  };
  const settle = (id: string, result: RenderResult) => {
    // Never kept past quit for its own sake.
    const timer = setTimeout(() => kept.delete(id), keepMs);
    timer.unref();
    kept.set(id, result.ok ? { state: "done", bytes: result.webp, timer } : { state: "refused", code: result.code, timer });
  };

  const start = (request: RenderStartRequest): RenderResponse => {
    if (!host.ready()) return refusal("busy", LOADING);
    const entry = host.entries().find(row => row.path === request.root);
    // runtime.ts checked the root is registered; its list may still be read.
    if (entry === undefined) return refusal("project_not_open");
    if (entry.kind === "loading") return refusal("busy", LOADING);
    // The schema's order: the render lock before the canvas list.
    if (host.busy()) return refusal("busy");
    if (entry.kind !== "list" || canvasKind(request.path) === null || !(entry.canvases ?? []).some(row => row.path === request.path)) return refusal("canvas_not_found");
    const id = randomUUID();
    kept.set(id, { state: "pending" });
    const target: RenderTarget = request.frame !== undefined ? { frame: request.frame } : { element: request.element };
    // The renderer is checked idle just above and takes the job before anything else runs, so it never answers busy here.
    void host.render(request.root, request.path, target).catch((): RenderResult => ({ ok: false, code: "render_failed" })).then(result => settle(id, result));
    return { v: 10, ok: true, requestId: id };
  };

  return {
    answer(request) {
      if (request.op === "start") return start(request);
      const entry = kept.get(request.requestId);
      if (entry === undefined) return refusal("result_expired");
      if (request.op === "status") {
        if (entry.state === "pending") return { v: 10, ok: true, state: "pending" };
        if (entry.state === "done") return { v: 10, ok: true, state: "done", bytes: entry.bytes.length };
        // Reported once.
        drop(request.requestId);
        return refusal(entry.code);
      }
      if (entry.state !== "done") return refusal("bad_request", "The render is not done.");
      const { offset } = request;
      if (offset % RENDER_CHUNK_BYTES !== 0 || offset >= entry.bytes.length) return refusal("bad_request", "The offset is not a chunk of this result.");
      const end = offset + RENDER_CHUNK_BYTES;
      const data = entry.bytes.subarray(offset, end).toString("base64");
      if (end >= entry.bytes.length) drop(request.requestId);
      return { v: 10, ok: true, offset, data };
    },
  };
}
