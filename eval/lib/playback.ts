// A scenario scripts the frames it captured and the transitions present in those captures.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

type Fields = Record<string, unknown>;
interface Scene {
  image: string;
  click?: { selectors: string[]; goto: string; text: string };
}
interface Script { path: string; frames: Record<string, Scene> }

const fail = (code: string) => ({ v: 11, ok: false, error: { code, message: code.replaceAll("_", " ") } });
const ok = (fields: Fields = {}) => ({ v: 11, ok: true, ...fields });

export function playbackApp(file: string, root: string, contents: (path: string) => Buffer | null) {
  const script: Script = JSON.parse(readFileSync(file, "utf8"));
  const sessions = new Map<string, string>();
  const jobs = new Map<string, { result: Fields; image?: Buffer; ready: boolean }>();
  let opened = 0, started = 0;
  const job = (result: Fields, image?: Buffer) => {
    const requestId = `job-${++started}`;
    jobs.set(requestId, { result, ...(image && { image }), ready: false });
    return ok({ requestId });
  };
  const imageJob = (scene: Scene) => {
    const image = readFileSync(resolve(dirname(file), scene.image));
    const width = image.readUInt32BE(16), height = image.readUInt32BE(20);
    return job(ok({ state: "done", width, height, parts: [{ x: 0, y: 0, width, height, bytes: image.length }] }), image);
  };
  return (r: Fields): Fields => {
    if (r.op === "status" || r.op === "read") {
      const id = r.requestId as string, entry = jobs.get(id);
      if (!entry) return fail("result_expired");
      if (r.op === "status") {
        entry.ready = true;
        if (!entry.image) jobs.delete(id);
        return entry.result;
      }
      const offset = r.offset as number;
      if (!entry.ready || !entry.image || r.part !== 0 || offset >= entry.image.length) return fail("bad_request");
      const chunk = entry.image.subarray(offset, offset + 46_080);
      if (offset + chunk.length === entry.image.length) jobs.delete(id);
      return ok({ part: 0, offset, data: chunk.toString("base64") });
    }
    if (r.op === "render-start" || r.op === "play-open") {
      if (r.root !== root) return fail("project_not_open");
      if (r.path !== script.path || !contents(script.path)) return fail("canvas_not_found");
      const frame = (r.prototype as Fields | undefined)?.frame ?? r.frame;
      const scene = typeof frame === "string" && Object.hasOwn(script.frames, frame) ? script.frames[frame] : undefined;
      if (!scene) return job(fail("target_not_found"));
      const viewport = r.prototype as Fields | undefined ?? (r.op === "play-open" ? r : undefined);
      if (viewport && (viewport.width !== 420 || viewport.height !== 320)) return job(fail("render_failed"));
      if (r.op === "render-start") return imageJob(scene);
      const session = `session-${++opened}`;
      sessions.set(session, frame as string);
      return job(ok({ state: "done", session, frame, viewport: { width: r.width, height: r.height } }));
    }
    const session = r.session as string, frame = sessions.get(session);
    if (!frame) return fail("session_not_found");
    if (r.op === "play-close") { sessions.delete(session); return ok(); }
    const scene = script.frames[frame]!;
    if (r.op === "play-render") return imageJob(scene);
    const action = r.action as Fields;
    if (action.kind !== "click") return job(fail("bad_action"));
    if (!scene.click?.selectors.includes(action.selector as string)) return job(fail("selector_not_found"));
    const { goto, text } = scene.click;
    sessions.set(session, goto);
    return job(ok({ state: "done", frame: goto, viewport: { width: 420, height: 320 },
      hit: { id: null, tag: "button", text }, link: { goto, outcome: "moved" } }));
  };
}
