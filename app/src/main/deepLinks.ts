import { canvasKind } from "../formats/canvasPath";
import type { OpenDocRequest, OpenDocResponse, OpenDocResult, OpenFrameResult, OpenRequest, OpenResponse } from "../formats/types";
import { groupProjects } from "../renderer/homeCards";
import { isAbsolutePath, PLATFORM, sameRoot, type Platform } from "./platform";
import type { FolderEntry } from "./view";

export interface OpenLink { root: string; canvas: string; frame?: string }
export type OpenLinkResult = ({ kind: "navigate" } & OpenLink) | { kind: "malformed" } | { kind: "unregistered-root" } | { kind: "canvas-not-listed"; project: string };
export const OPEN_LINK_LIMIT = 8192;

// Windows hands a link to a new Doan.exe as an argument, on first launch and to the running app's `second-instance`.
export function linksInArgv(argv: readonly string[]): string[] {
  return argv.filter(arg => /^doan:/i.test(arg));
}

// The root as the CLI writes it: macOS `/…`; Windows `C:/…` (work_rules.go canvasLink), returned with `\` and an
// uppercase drive letter. Neither takes a `\` or a `..` segment.
function linkRoot(root: string | null, platform: Platform): string | null {
  if (root === null || root.split("/").includes("..") || /[\u0000-\u001f\u007f\\]/.test(root)) return null;
  if (platform === "win32") return /^[A-Za-z]:\//.test(root) ? root[0]!.toUpperCase() + root.slice(1).replace(/\//g, "\\") : null;
  return isAbsolutePath(root, platform) ? root : null;
}

export function parseOpenLink(text: string, platform: Platform = PLATFORM): OpenLink | null {
  if (text.length > OPEN_LINK_LIMIT || /[\u0000-\u0020\u007f]/.test(text)) return null;
  let url: URL;
  try {
    // URLSearchParams otherwise silently replaces malformed UTF-8 and percent escapes.
    decodeURIComponent(text);
    url = new URL(text);
  } catch { return null; }
  // Windows' protocol launch hands Doan `doan://open/?…`, with a `/` path the CLI never wrote.
  if (url.protocol !== "doan:" || url.host !== "open" || (url.pathname !== "" && !(platform === "win32" && url.pathname === "/")) || url.username || url.password || url.hash) return null;
  const keys = [...url.searchParams.keys()];
  if (keys.join(",") !== "root,canvas" && keys.join(",") !== "root,canvas,frame") return null;
  const root = linkRoot(url.searchParams.get("root"), platform), canvas = url.searchParams.get("canvas"), frame = url.searchParams.get("frame");
  if (root === null ||
      !canvas || canvasKind(canvas) === null || /[\u0000-\u001f\u007f\\]/.test(canvas) ||
      frame === "" || (frame !== null && /[\u0000-\u001f\u007f]/.test(frame))) return null;
  return { root, canvas, ...(frame === null ? {} : { frame }) };
}

interface LinkFolder {
  path: string; kind: string; lastCommon?: string;
  canvases?: readonly { path: string; docs?: readonly { path: string }[] }[];
  git?: { common: string; rel?: string; main?: string };
}
// The checks a doan:// link and a `doan open` request share (ARCHITECTURE §7 'Deep links' 'Security boundary'). A root
// still loading is not a list refusal; the caller decides. `project` is the sidebar card name.
export type OpenTarget = ({ kind: "listed" } & OpenLink) | { kind: "unregistered-root" } | { kind: "loading"; project: string } | { kind: "canvas-not-listed"; project: string };
export function resolveOpenTarget(link: OpenLink, entries: readonly LinkFolder[], platform: Platform = PLATFORM): OpenTarget {
  const entry = entries.find(entry => sameRoot(entry.path, link.root, platform));
  if (!entry) return { kind: "unregistered-root" };
  // The stored spelling, which the renderer looks the root up by.
  if (entry.kind === "list" && entry.canvases?.some(row => row.path === link.canvas)) return { kind: "listed", ...link, root: entry.path };
  return { kind: entry.kind === "loading" ? "loading" : "canvas-not-listed", project: projectName(entry, entries) };
}
function projectName(entry: LinkFolder, entries: readonly LinkFolder[]): string {
  const lastCommon = new Map(entries.flatMap(row => row.lastCommon ? [[row.path, row.lastCommon]] : []));
  // `groupProjects` reads only fields LinkFolder holds.
  const cards = groupProjects(entries as readonly FolderEntry[], lastCommon);
  return cards.find(card => card.rows.some(row => row.path === entry.path))!.name;
}
// A link reaches here only once no root is loading (index.ts readyOpenLinks); one re-read since is refused as unlisted.
export function resolveOpenLink(text: string, entries: readonly LinkFolder[], platform: Platform = PLATFORM): OpenLinkResult {
  const link = parseOpenLink(text, platform);
  if (!link) return { kind: "malformed" };
  const target = resolveOpenTarget(link, entries, platform);
  if (target.kind === "listed") return { ...target, kind: "navigate" };
  if (target.kind === "loading") return { kind: "canvas-not-listed", project: target.project };
  return target;
}

export function openLinkQueue(deliver: (url: string) => void): { receive(url: string): void; ready(): void; pause(): void } {
  let ready = false, pending: string | undefined;
  return {
    receive(url) { if (ready) deliver(url); else pending = url; },
    ready() {
      ready = true;
      const url = pending;
      pending = undefined;
      if (url !== undefined) deliver(url);
    },
    // A replaced renderer has not restored yet: links wait for its ready again.
    pause() { ready = false; },
  };
}

// `doan open` after schema, token and registered root passed (ARCHITECTURE §4 'Opening a canvas over app-socket v4').
// Past `expires` the renderer touches nothing and main drops a late answer; only an opened canvas brings the window up.
export type OpenBlock = "add_projects" | "settings" | "project_settings" | "first_run" | "dialog";
// `doc` (app-socket v16): a document main's listing binds to the canvas. The renderer opens the canvas, unfolds the
// document panel on it (ending Hide UI and saving the panel open) and answers `doc: "shown"`, or "missing" when its own
// listing no longer binds it; an ask without `doc` is answered without it.
export interface OpenAsk { id: string; root: string; canvas: string; frame?: string; doc?: string; expires: number }
export type OpenResult = { kind: "opened"; frame: OpenFrameResult; doc?: OpenDocResult } | { kind: "busy"; reason: OpenBlock } | { kind: "canvas_not_found" };
export type OpenAnswer = { id: string } & OpenResult;
// Well inside the 2 s deadlines on both ends: the app's from connect (runtime.ts LINE_WAIT_MS) and the CLI's per attempt
// from before its dial, so a late main event loop still leaves time for the line read and the reply.
export const OPEN_ANSWER_TIMEOUT_MS = 1000;

const BLOCKED: Record<OpenBlock, string> = {
  add_projects: "The Add Projects page in Doan is in the middle of a task. Finish or cancel it, then try again.",
  settings: "Settings in Doan is in the middle of a change. Finish or cancel it, then try again.",
  project_settings: "Project Settings in Doan is in the middle of a change. Finish or cancel it, then try again.",
  first_run: "Finish Doan's first run, then try again.",
  dialog: "A dialog in Doan is busy and did not close. Finish it, then try again.",
};
// `doan remove` names a locked page with the same sentence (cliRemove.ts).
export function openBlockedMessage(reason: OpenBlock): string {
  return BLOCKED[reason];
}
type OpenFailure = "project_not_open" | "canvas_not_found" | "busy" | "not_ready";
function openError(code: OpenFailure, message: string): OpenResponse {
  return { v: 4, ok: false, error: { code, message } };
}

export interface OpenRequestsHost {
  // The launch restore is applied, the first folders are in and no project is being read (index.ts openLinksReady).
  ready(): boolean;
  entries(): readonly LinkFolder[];
  // Sends the request to the renderer; false when there is no window to ask.
  ask(request: OpenAsk): boolean;
  opened(): void;
}
// Resolves a listed canvas request only from its current main-renderer navigation answer.
export function openRequests(host: OpenRequestsHost, timeoutMs = OPEN_ANSWER_TIMEOUT_MS): {
  open(request: Pick<OpenRequest, "root" | "path" | "frame">): Promise<OpenResponse>;
  openDoc(request: Pick<OpenDocRequest, "root" | "path" | "frame" | "doc">): Promise<OpenDocResponse>;
  answer(value: unknown): void;
} {
  const pending = new Map<string, { frame: boolean; doc: boolean; settle(answer: OpenAnswer | null): void }>();
  let next = 0;
  // The v4 answer; v16 adds its document result to an opened one.
  const ask = (request: Pick<OpenRequest, "root" | "path" | "frame">, doc: (canvas: { path: string; docs?: readonly { path: string }[] }) => string | undefined): Promise<{ response: OpenResponse; doc?: OpenDocResult }> => {
    if (!host.ready()) return Promise.resolve({ response: openError("not_ready", "Doan is still starting. Try again shortly.") });
    const target = resolveOpenTarget({ root: request.root, canvas: request.path, ...(request.frame === undefined ? {} : { frame: request.frame }) }, host.entries());
    if (target.kind === "unregistered-root") return Promise.resolve({ response: openError("project_not_open", "The project is not open in Doan.") });
    if (target.kind === "loading") return Promise.resolve({ response: openError("not_ready", "Doan is still reading this project. Try again shortly.") });
    if (target.kind === "canvas-not-listed") return Promise.resolve({ response: openError("canvas_not_found", "The canvas is not in the project's canvas list in Doan.") });
    const row = host.entries().find(entry => entry.path === target.root)?.canvases?.find(canvas => canvas.path === target.canvas);
    const shown = row ? doc(row) : undefined;
    const id = String(++next);
    return new Promise(resolve => {
      // Taken before the timer is armed, so the renderer's cutoff is never later than main's.
      const expires = Date.now() + timeoutMs;
      let asked = true;
      const timer = setTimeout(() => settle(null), timeoutMs);
      function settle(answer: OpenAnswer | null) {
        clearTimeout(timer);
        pending.delete(id);
        if (answer === null) { resolve({ response: openError("busy", asked ? "Doan did not answer in time. Try again shortly." : "Doan has no window open. Open Doan, then try again.") }); return; }
        if (answer.kind === "opened") {
          try { host.opened(); } catch (error) { console.error("doan: cannot bring the window forward", error); }
          resolve({ response: { v: 4, ok: true, opened: true, frame: answer.frame }, ...(answer.doc ? { doc: answer.doc } : {}) });
        } else if (answer.kind === "busy") resolve({ response: openError("busy", BLOCKED[answer.reason]) });
        else resolve({ response: openError("canvas_not_found", "The canvas is not in the project's canvas list in Doan.") });
      }
      pending.set(id, { frame: request.frame !== undefined, doc: shown !== undefined, settle });
      const question = { id, root: target.root, canvas: target.canvas, ...(target.frame === undefined ? {} : { frame: target.frame }), ...(shown === undefined ? {} : { doc: shown }), expires };
      if (!host.ask(question)) { asked = false; settle(null); }
    });
  };
  return {
    async open(request) {
      return (await ask(request, () => undefined)).response;
    },
    // A document main's listing does not bind to the canvas opens the canvas alone and answers "missing".
    async openDoc(request) {
      const { response, doc } = await ask(request, row => row.docs?.some(item => item.path === request.doc) ? request.doc : undefined);
      if (!response.ok) return { v: 16, ok: false, error: response.error };
      return { v: 16, ok: true, opened: true, frame: response.frame, doc: doc ?? "missing" };
    },
    answer(value) {
      const answer = openAnswer(value);
      const request = answer && pending.get(answer.id);
      if (!answer || !request) return;
      // A frame result must match what was asked: none without a frame, found or missing with one; a document result
      // comes with a document ask only.
      if (answer.kind === "opened" && ((answer.frame === "none") === request.frame || (answer.doc !== undefined) !== request.doc)) return;
      request.settle(answer);
    },
  };
}
function openAnswer(value: unknown): OpenAnswer | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const id: unknown = Reflect.get(value, "id"), kind: unknown = Reflect.get(value, "kind");
  const keys = Object.keys(value).sort().join(",");
  if (typeof id !== "string") return null;
  if (kind === "opened" && (keys === "frame,id,kind" || keys === "doc,frame,id,kind")) {
    const frame: unknown = Reflect.get(value, "frame"), doc: unknown = Reflect.get(value, "doc");
    if (frame !== "found" && frame !== "missing" && frame !== "none") return null;
    if (keys === "frame,id,kind") return { id, kind, frame };
    return doc === "shown" || doc === "missing" ? { id, kind, frame, doc } : null;
  }
  if (kind === "busy" && keys === "id,kind,reason") {
    const reason: unknown = Reflect.get(value, "reason");
    return typeof reason === "string" && Object.hasOwn(BLOCKED, reason) ? { id, kind, reason: reason as OpenBlock } : null;
  }
  return kind === "canvas_not_found" && keys === "id,kind" ? { id, kind } : null;
}
