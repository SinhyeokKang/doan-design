import { randomUUID } from "node:crypto";
import { canvasKind } from "../formats/canvasPath";
import type { RenderCheckErrorCode, RenderCheckRequest, RenderCheckResponse, RenderCheckV13Request, RenderCheckV13Response } from "../formats/types";
import { parsePlayAction } from "./playSession/actions";
import type { PlayActed, PlayFailed, PlayOpened, PlaySessionManager } from "./playSession/playWindow";
import { RENDER_CHUNK_BYTES, RENDER_RESULT_MS, type RenderRequestsHost } from "./renderRequests";
import type { CheckResult, CheckTarget, CheckTile } from "./renderWindow";

interface Host extends Pick<RenderRequestsHost, "ready" | "entries">, Pick<PlaySessionManager, "openPlay" | "actPlay" | "renderPlay" | "closePlay" | "hasSession"> {
  render(root: string, path: string, target: CheckTarget, maxScale: 1 | 2): Promise<CheckResult>;
}

const messages: Record<RenderCheckErrorCode, string> = {
  bad_request: "The request is not valid for this operation.",
  bad_token: "The token does not match this app.",
  project_not_open: "The project is not open in Doan.",
  busy: "Doan is busy. Try again shortly.",
  canvas_not_found: "The canvas is not in the project's canvas list in Doan.",
  target_not_found: "No single frame or element has that id.",
  target_empty: "The frame or element has no size.",
  target_too_large: "The frame or element is wider or taller than 8,191 px.",
  render_failed: "Doan could not complete the request.",
  result_expired: "The result is no longer available.",
  session_not_found: "The play session is no longer open.",
  selector_invalid: "The selector is invalid.",
  selector_not_found: "No element matches the selector.",
  selector_ambiguous: "More than one element matches the selector.",
  target_hidden: "The target is outside the visible viewport.",
  bad_action: "The play action is invalid.",
};

type Version = 11 | 13;
export type CheckAnswer = RenderCheckResponse | RenderCheckV13Response;
// Replies that differ only in v branch on it: TypeScript matches a union member only once v is one literal.
export function checkRefusal(code: RenderCheckErrorCode, v: Version = 11): CheckAnswer {
  const error = { code, message: messages[code] };
  return v === 13 ? { v, ok: false, error } : { v, ok: false, error };
}

type JobResult = CheckResult | PlayFailed | PlayOpened | PlayActed;
// A job is answered only in the v of the request that started it: v11's done reply has no scale.
type Kept = { state: "pending"; v: Version } | {
  state: "settled"; v: Version; answer: CheckAnswer; timer: NodeJS.Timeout;
  image?: { tiles: CheckTile[]; finished: Set<number> };
};

export function renderCheckRequests(host: Host) {
  const kept = new Map<string, Kept>();
  function start(job: Promise<JobResult>, v: Version): CheckAnswer {
    const id = randomUUID();
    kept.set(id, { state: "pending", v });
    void job.catch((): PlayFailed => ({ ok: false, code: "render_failed" })).then(result => {
      const timer = setTimeout(() => kept.delete(id), RENDER_RESULT_MS);
      timer.unref();
      if (result.ok && "tiles" in result) {
        const { width, height, tiles, scale } = result;
        const parts = tiles.map(({ png, ...rect }) => ({ ...rect, bytes: png.length }));
        const answer: CheckAnswer = v === 13 ? { v, ok: true, state: "done", width, height, scale, parts } : { v, ok: true, state: "done", width, height, parts };
        kept.set(id, { state: "settled", v, timer, image: { tiles, finished: new Set() }, answer });
      } else {
        const answer = result.ok ? { v: 11 as const, state: "done" as const, ...result } : checkRefusal(result.code, v);
        kept.set(id, { state: "settled", v, timer, answer });
      }
    });
    return v === 13 ? { v, ok: true, requestId: id } : { v, ok: true, requestId: id };
  }

  function answer(request: RenderCheckRequest | RenderCheckV13Request): CheckAnswer {
    const { v } = request;
    if (request.op === "render-start" || request.op === "play-open") {
      if (!host.ready()) return checkRefusal("busy", v);
      const { root, path } = request;
      const entry = host.entries().find(row => row.path === root);
      if (!entry) return checkRefusal("project_not_open", v);
      if (entry.kind === "loading") return checkRefusal("busy", v);
      if (entry.kind !== "list" || canvasKind(path) === null || !entry.canvases?.some(row => row.path === path)) return checkRefusal("canvas_not_found", v);
      if (request.op === "play-open") return start(host.openPlay(root, path, request.frame, { width: request.width, height: request.height }), 11);
      const target = "prototype" in request ? { prototype: request.prototype } : request.frame !== undefined ? { frame: request.frame } : { element: request.element };
      return start(host.render(root, path, target, v === 13 && !("prototype" in target) ? 2 : 1), v);
    }
    if ("session" in request) {
      if (!host.hasSession(request.session)) return checkRefusal("session_not_found");
      if (request.op === "play-act") {
        const parsed = parsePlayAction(request.action);
        if ("error" in parsed) return checkRefusal(parsed.error);
        return start(host.actPlay(request.session, parsed.action), 11);
      }
      if (request.op === "play-render") return start(host.renderPlay(request.session), 11);
      void host.closePlay(request.session).catch(error => console.error("doan: closing play session failed", error));
      return { v: 11, ok: true };
    }
    const entry = kept.get(request.requestId);
    if (!entry) return checkRefusal("result_expired", v);
    if (entry.v !== v) return checkRefusal("bad_request", v);
    if (entry.state === "pending") return request.op === "status" ? (v === 13 ? { v, ok: true, state: "pending" } : { v, ok: true, state: "pending" }) : checkRefusal("bad_request", v);
    const drop = () => { clearTimeout(entry.timer); kept.delete(request.requestId); };
    if (request.op === "status") {
      if (!entry.image) drop();
      return entry.answer;
    }
    const { part, offset } = request;
    const image = entry.image;
    const bytes = image?.tiles[part]?.png;
    if (!image || !bytes || offset % RENDER_CHUNK_BYTES !== 0 || offset >= bytes.length) return checkRefusal("bad_request", v);
    const end = offset + RENDER_CHUNK_BYTES;
    const data = bytes.subarray(offset, end).toString("base64");
    if (end >= bytes.length) image.finished.add(part);
    if (image.finished.size === image.tiles.length) drop();
    return v === 13 ? { v, ok: true, part, offset, data } : { v, ok: true, part, offset, data };
  }
  return { answer };
}
