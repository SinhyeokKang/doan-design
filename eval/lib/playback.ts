// A scenario scripts the frames it captured and the transitions present in those captures.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

const { parseHTML }: typeof import("../../app/node_modules/linkedom") = createRequire(new URL("../../app/package.json", import.meta.url))("linkedom");

type Fields = Record<string, unknown>;
interface Scene {
  image: string;
  click?: { selector: string; goto: string; text: string };
}
interface Script { path: string; frames: Record<string, Scene> }

const fail = (code: string) => ({ v: 11, ok: false, error: { code, message: code.replaceAll("_", " ") } });
const ok = (fields: Fields = {}) => ({ v: 11, ok: true, ...fields });
// Minimal 1x1 PNG used when a scenario has no scripted playback.json captures.
const DEFAULT_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

export function playbackApp(file: string | undefined, root: string, contents: (path: string) => Buffer | null) {
  const script: Script | null = file ? JSON.parse(readFileSync(file, "utf8")) as Script : null;
  const sessions = new Map<string, { frame: string; viewport: { width: number; height: number }; document: ReturnType<typeof parseHTML>["document"] }>();
  const jobs = new Map<string, { result: Fields; image?: Buffer; ready: boolean }>();
  let opened = 0, started = 0;
  const job = (result: Fields, image?: Buffer) => {
    const requestId = `job-${++started}`;
    jobs.set(requestId, { result, ...(image && { image }), ready: false });
    return ok({ requestId });
  };
  const pngJob = (image: Buffer) => {
    const width = image.readUInt32BE(16), height = image.readUInt32BE(20);
    return job(ok({ state: "done", width, height, parts: [{ x: 0, y: 0, width, height, bytes: image.length }] }), image);
  };
  const imageJob = (scene: Scene) => pngJob(readFileSync(resolve(dirname(file!), scene.image)));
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
      if (!entry.ready || !entry.image || r.part !== 0 || offset % 46_080 !== 0 || offset >= entry.image.length) return fail("bad_request");
      const chunk = entry.image.subarray(offset, offset + 46_080);
      if (offset + chunk.length === entry.image.length) jobs.delete(id);
      return ok({ part: 0, offset, data: chunk.toString("base64") });
    }
    if (r.op === "render-start" || r.op === "play-open") {
      if (r.root !== root) return fail("project_not_open");
      const path = r.path as string;
      const canvas = (!script || path === script.path) ? contents(path) : null;
      if (!canvas) return fail("canvas_not_found");
      const frame = (r.prototype as Fields | undefined)?.frame ?? r.frame;
      if (script) {
        const scene = typeof frame === "string" && Object.hasOwn(script.frames, frame) ? script.frames[frame] : undefined;
        if (!scene) return job(fail("target_not_found"));
        const viewport = r.prototype as Fields | undefined ?? (r.op === "play-open" ? r : undefined);
        if (viewport && (viewport.width !== 420 || viewport.height !== 320)) return job(fail("render_failed"));
        if (r.op === "render-start") return imageJob(scene);
        const session = `session-${++opened}`;
        const vp = { width: r.width as number, height: r.height as number };
        sessions.set(session, { frame: frame as string, viewport: vp, document: parseHTML(canvas.toString("utf8")).document });
        return job(ok({ state: "done", session, frame, viewport: vp }));
      }
      const document = parseHTML(canvas.toString("utf8")).document;
      if (typeof frame === "string") {
        const matches = [...document.querySelectorAll("[data-doan-frame]")].filter(el => el.getAttribute("data-doan-frame") === frame);
        if (matches.length !== 1) return job(fail("target_not_found"));
      } else if (typeof r.element === "string") {
        const matches = [...document.querySelectorAll("[data-doan-id]")].filter(el => el.getAttribute("data-doan-id") === r.element);
        if (matches.length !== 1) return job(fail("target_not_found"));
      } else return job(fail("target_not_found"));
      if (r.op === "render-start") return pngJob(DEFAULT_PNG);
      const session = `session-${++opened}`;
      const vp = { width: r.width as number, height: r.height as number };
      sessions.set(session, { frame: frame as string, viewport: vp, document });
      return job(ok({ state: "done", session, frame, viewport: vp }));
    }
    const session = r.session as string, state = sessions.get(session);
    if (!state) return fail("session_not_found");
    if (r.op === "play-close") { sessions.delete(session); return ok(); }
    const scene = script ? script.frames[state.frame]! : null;
    if (r.op === "play-render") return scene ? imageJob(scene) : pngJob(DEFAULT_PNG);
    const action = r.action as Fields;
    if (action.kind !== "click") return job(fail("bad_action"));
    const frame = [...state.document.querySelectorAll("[data-doan-frame]")].find(el => el.getAttribute("data-doan-frame") === state.frame);
    if (!frame) return job(fail("target_not_found"));
    let matches;
    try { matches = frame.querySelectorAll(action.selector as string); }
    catch { return job(fail("selector_invalid")); }
    if (matches.length !== 1) return job(fail(matches.length ? "selector_ambiguous" : "selector_not_found"));
    const button = matches[0]!;
    if (scene) {
      if (!scene.click || button !== frame.querySelector(scene.click.selector))
        return job(ok({ state: "done", frame: state.frame, viewport: state.viewport,
          hit: { id: button.getAttribute("data-doan-id"), tag: button.localName, text: button.textContent.trim() }, link: null }));
      const { goto, text } = scene.click;
      state.frame = goto;
      return job(ok({ state: "done", frame: goto, viewport: state.viewport,
        hit: { id: null, tag: "button", text }, link: { goto, outcome: "moved" } }));
    }
    const goto = button.getAttribute("data-doan-goto");
    const hasTarget = goto !== null && [...state.document.querySelectorAll("[data-doan-frame]")].some(el => el.getAttribute("data-doan-frame") === goto);
    if (hasTarget) {
      state.frame = goto;
      return job(ok({ state: "done", frame: goto, viewport: state.viewport,
        hit: { id: button.getAttribute("data-doan-id"), tag: button.localName, text: button.textContent.trim() }, link: { goto, outcome: "moved" } }));
    }
    return job(ok({ state: "done", frame: state.frame, viewport: state.viewport,
      hit: { id: button.getAttribute("data-doan-id"), tag: button.localName, text: button.textContent.trim() }, link: null }));
  };
}
