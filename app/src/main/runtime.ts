import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, rmdirSync, rmSync } from "node:fs";
import { chmod, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLATFORM, type Platform } from "./platform";
import { MAX_SELECTIONS, type ActiveDoc, type ActiveV15Response, type OpenDocRequest, type OpenDocResponse, type ActiveSelectionLast, type ActiveSelectionSummary, type ActiveV14Response, type ActiveV14Selections, type OpenRequest, type OpenResponse, type PrototypeRequest, type PrototypeResponse, type RemoveRequest, type RemoveResponse, type RenderRequest, type RenderResponse, type RenderCheckRequest, type RenderCheckV13Request, type WorkOther, type WorkRequest, type WorkResponse, type OnboardingRequest, type OnboardingResponse, type RuntimeFile, type Selection, type SocketErrorCode, type SocketRequest, type SocketResponse } from "../formats/types";
import { checkRefusal, type CheckAnswer } from "./renderCheckRequests";
import { validateActiveV15Request, validateOpenDocRequest, validateActiveV14Request, validateRenderCheckRequest, validateRenderCheckV13Request, validateOpenRequest, validatePrototypeRequest, validateRemoveRequest, validateRenderRequest, validateWorkRequest, validateOnboardingRequest, validateSocketRequest } from "../formats/validate";
import { autoRegisterRoot } from "./autoFolders";
import { canvasKind } from "../formats/canvasPath";
import type { ConversationUpdate } from "./conversationWork";
import type { FolderState } from "./folderState";

// Electron-free on purpose, like shell.ts: index.ts supplies the open projects
// and the selection, and owns the app lifecycle around this.

// The app socket's name on Windows (schema/runtime.v1.schema.json `socket`): random so two app instances never collide.
// Any user can list pipe names; access is guarded by the CLI's owner check and the token, not the name.
export function pipeName(random: Uint8Array): string {
  if (random.length !== 16) throw new Error("pipe name needs 16 random bytes");
  return `\\\\.\\pipe\\doan-${Buffer.from(random).toString("hex")}`;
}

// The CLI's maxResponseLine (active.go); line_limit_test.go reads this line.
const LINE_LIMIT = 64 * 1024;
export const LINE_WAIT_MS = 2000;
// The CLI's 2 s (`activeTimeout`) starts before it dials and LINE_WAIT_MS at the connection, so a registration
// answers by 1.5 s or the start is refused; the registration itself goes on (ARCHITECTURE §4 'Auto-registration').
export const AUTO_REGISTER_WAIT_MS = 1500;

export interface ActiveState {
  isOpen(root: string): boolean;
  selection(): Selection | null;
  selections(): readonly Selection[];
  // The document the main window's panel shows for `root` (v15): undefined when the shown canvas belongs to another
  // root, null when the panel is folded, shows nothing, or its listed path does not fit v15's docPath.
  doc?(root: string): ActiveDoc | null | undefined;
}
export interface RuntimeState extends ActiveState {
  // A terminal start, update or done (never one naming a conversation).
  work(request: WorkRequest): void;
  // An app conversation's update: answered ok whatever the conversation state does with it, and
  // never registers a root, since a conversation's root is registered already. false: dropped, so no others.
  conversationWork(request: ConversationUpdate): boolean;
  // Other sessions on a start or update's canvas file, read after the request applied; never asked for a done.
  workOthers(request: WorkRequest): WorkOther[];
  // Called only with a schema-valid v2 request whose token matched. It must answer quickly: long work answers with
  // an operation id, since the connection is cut at the 2 s deadline.
  onboarding(request: OnboardingRequest): Promise<OnboardingResponse>;
  // Called only with a schema-valid v4 request whose token matched and whose root is registered. It must answer
  // inside the 2 s deadline (deepLinks.ts OPEN_ANSWER_TIMEOUT_MS).
  open(request: OpenRequest): Promise<OpenResponse>;
  // `doan open --doc` (app-socket v16), checked as v4's open is; the same deadline.
  openDoc?(request: OpenDocRequest): Promise<OpenDocResponse>;
  // `doan open --prototype` (app-socket v6) once its schema, token and registered root passed. Answers at once: the
  // play starts, or the window comes forward, before the reply.
  playPrototype(request: PrototypeRequest): PrototypeResponse;
  // `doan remove` once schema, token and registered root passed (cliRemove.ts answerCliRemove). Its write must land
  // inside the 2 s deadline for the CLI to see the answer; a later one still removes.
  remove(request: RemoveRequest): Promise<RemoveResponse>;
  // `doan export --webp` (app-socket v10, renderRequests.ts) once schema and token passed, and for start the registered
  // root. Answers at once: start returns a requestId and the render goes on.
  render(request: RenderRequest): RenderResponse;
  renderCheck(request: RenderCheckRequest | RenderCheckV13Request): CheckAnswer;
  // Auto-registration (ARCHITECTURE §4 'Auto-registration'): `doan ls` is never killed early, so a late registration still
  // lands, and the registration must make `isOpen(root)` true before it returns so the start's work applies.
  roots(): readonly string[];
  readRoot(root: string): Promise<FolderState>;
  adopt(root: string, view: Extract<FolderState, { kind: "list" }>): void;
}

// The same socket under a credential that answers only what a conversation's agent needs, never onboarding (v2) or a
// project removal (v7) (ARCHITECTURE §4 'App-socket credentials').
export const CONVERSATION_RUNTIME = "conversation-runtime.json";

export interface Runtime {
  readonly socket: string;
  // The app-control MCP socket (controlTransport.ts), beside the app socket.
  readonly controlSocket: string;
  readonly token: string;
  // `<userData>/runtime.json`.
  readonly file: string;
  readonly conversationToken: string;
  // `<userData>/conversation-runtime.json`.
  readonly conversationFile: string;
  // Synchronous because `will-quit` does not wait for promises; an async
  // cleanup can be cut off when the process ends.
  disposeSync(): void;
}

export function runtimeFile(socket: string, token: string): RuntimeFile {
  return { v: 1, socket, token };
}

export function parseSocketRequest(line: string): SocketRequest | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  return validateSocketRequest(value) ? value : null;
}

// `timingSafeEqual` throws on a length mismatch, so lengths are compared first;
// the length itself is not secret (always 64 hex characters).
export function tokenMatches(given: string, token: string): boolean {
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(token, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

// `root` is the CLI's discovered root, compared as a string with the stored project path; the app never re-derives a
// root.
export function socketResponse(selection: Selection | null, root: string): SocketResponse {
  return { v: 1, ok: true, result: selection !== null && selection.root === root ? { selection } : {} };
}

function summarySelection(item: Selection): ActiveSelectionSummary {
  return {
    canvas: item.canvas,
    ...(item.frame !== undefined ? { frame: item.frame } : {}),
    ...(item.element !== undefined ? {
      element: {
        selector: item.element.selector,
        ...(item.element.doanId !== undefined ? { doanId: item.element.doanId } : {}),
      },
    } : {}),
  };
}

function lastSelection(item: Selection): ActiveSelectionLast {
  return {
    canvas: item.canvas,
    ...(item.frame !== undefined ? { frame: item.frame } : {}),
    ...(item.element !== undefined ? { element: item.element } : {}),
  };
}

// Builds the v14 active result for `root`: empty when nothing is selected or another root owns the list; strips root
// from every item and keeps html/text only on the last item. If the serialized UTF-8 reply line exceeds the 64 KiB
// socket limit (e.g. multi-byte or JSON-escaped characters), oldest items are dropped from the front until it fits,
// always keeping the last item and reporting the dropped count in `omitted`.
// v15 passes its `doc` so the line is measured with it.
export function activeResult(list: readonly Selection[], root: string, v: 14 | 15 = 14, doc?: { doc: ActiveDoc | null }): { selections?: ActiveV14Selections; omitted?: number } {
  if (list.length === 0 || list.length > MAX_SELECTIONS || !list.every((item) => item.root === root)) return {};
  const last = lastSelection(list[list.length - 1]!);
  const earlier = list.slice(0, -1).map(summarySelection);
  for (let start = 0; start < earlier.length; start += 1) {
    const selections: ActiveV14Selections = [...earlier.slice(start), last];
    const result: { selections: ActiveV14Selections; omitted?: number } = start > 0 ? { selections, omitted: start } : { selections };
    if (Buffer.byteLength(`${JSON.stringify({ v, ok: true, result: { ...result, ...doc } })}\n`, "utf8") <= LINE_LIMIT) return result;
  }
  return earlier.length > 0 ? { selections: [last], omitted: earlier.length } : { selections: [last] };
}

// The v15 active result: v14's selections and the shown document, absent for another root's canvas.
export function activeV15Result(list: readonly Selection[], root: string, doc: ActiveDoc | null | undefined): { selections?: ActiveV14Selections; omitted?: number; doc?: ActiveDoc | null } {
  const shown = doc === undefined ? undefined : { doc };
  return { ...activeResult(list, root, 15, shown), ...shown };
}

function activeV15Error(code: SocketErrorCode, message: string): ActiveV15Response {
  return { v: 15, ok: false, error: { code, message } };
}

function openDocError(code: "bad_request" | "bad_token" | "project_not_open", message: string): OpenDocResponse {
  return { v: 16, ok: false, error: { code, message } };
}

function activeV14Error(code: SocketErrorCode, message: string): ActiveV14Response {
  return { v: 14, ok: false, error: { code, message } };
}

function socketError(code: SocketErrorCode, message: string): SocketResponse {
  return { v: 1, ok: false, error: { code, message } };
}

// The token is checked before the project so a caller without it learns
// nothing about which projects are open.
export function answerRequest(line: string, token: string, state: ActiveState): SocketResponse {
  const request = parseSocketRequest(line);
  if (request === null) return socketError("bad_request", "The request is not an app-socket v1 request.");
  if (!tokenMatches(request.token, token)) return socketError("bad_token", "The token does not match this app.");
  if (!state.isOpen(request.root)) return socketError("project_not_open", "The project is not open in Doan.");
  return socketResponse(state.selection(), request.root);
}

function onboardingError(code: "bad_request" | "bad_token", message: string): OnboardingResponse {
  return { v: 2, ok: false, error: { code, message } };
}

function openError(code: "bad_request" | "bad_token" | "project_not_open", message: string): OpenResponse {
  return { v: 4, ok: false, error: { code, message } };
}

function prototypeError(code: "bad_request" | "bad_token" | "project_not_open", message: string): PrototypeResponse {
  return { v: 6, ok: false, error: { code, message } };
}

function removeError(code: "bad_request" | "bad_token" | "project_not_open", message: string): RemoveResponse {
  return { v: 7, ok: false, error: { code, message } };
}

function renderError(code: "bad_request" | "bad_token" | "project_not_open", message: string): RenderResponse {
  return { v: 10, ok: false, error: { code, message } };
}
function workError(code: "bad_request" | "bad_token" | "project_not_open", message: string): WorkResponse {
  return { v: 3, ok: false, error: { code, message } };
}

// Registrations in progress per state and root: concurrent starts share one read, and a done waits for it. Keyed by
// state so each runtime (and each test) has its own, without adding a member every RuntimeState must provide.
const registrations = new WeakMap<RuntimeState, Map<string, Promise<boolean>>>();

function register(state: RuntimeState, root: string): Promise<boolean> {
  let pending = registrations.get(state);
  if (!pending) {
    pending = new Map();
    registrations.set(state, pending);
  }
  const current = pending.get(root);
  if (current) return current;
  const task = (async () => {
    const view = await state.readRoot(root);
    if (state.isOpen(root)) return true;
    // Judged against the roots registered now: after a Remove from Doan during the read, W has no group to join and
    // must not become a project of its own.
    if (view.kind !== "list" || !autoRegisterRoot(view, { root }, state.roots())) return false;
    state.adopt(root, view);
    return state.isOpen(root);
  })().catch((error: unknown) => {
    console.error("doan: worktree registration failed", error);
    return false;
  }).finally(() => pending.delete(root));
  pending.set(root, task);
  return task;
}

// A start or terminal update from an unregistered root may register it; a done only waits for one already running.
// Either way the work applies once registered, even after the answer said project_not_open.
async function workAfterRegistration(state: RuntimeState, request: WorkRequest): Promise<WorkResponse> {
  const notOpen = workError("project_not_open", "The project is not open in Doan.");
  const pending = registrations.get(state)?.get(request.root) ??
    (request.action !== "done" && state.roots().length > 0 ? register(state, request.root) : undefined);
  if (!pending) return notOpen;
  const applied = pending.then((registered): WorkResponse => {
    if (!registered) return notOpen;
    try { state.work(request); }
    catch (error) { console.error("doan: work request failed", error); return workError("bad_request", "Doan could not handle this request."); }
    return workApplied(state, request);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<WorkResponse>((resolve) => { timer = setTimeout(() => resolve(notOpen), AUTO_REGISTER_WAIT_MS); });
  try { return await Promise.race([applied, late]); }
  finally { clearTimeout(timer); }
}

// The work already applied, so a failed lookup costs only the information: the answer stays ok, without others.
function workApplied(state: RuntimeState, request: WorkRequest): WorkResponse {
  if (request.action === "done") return { v: 3, ok: true };
  let others: WorkOther[] = [];
  try { others = state.workOthers(request); }
  catch (error) { console.error("doan: other sessions lookup failed", error); }
  return others.length > 0 ? { v: 3, ok: true, others } : { v: 3, ok: true };
}

// Unknown versions keep the v1 refusal. No version exposes state before its token matched. conversation: the app
// conversations' credential, accepted for v1, v3, v4, v6, v10, v11, v13, v14, v15 and v16; onboarding and removal take
// the full token.
type Answer = SocketResponse | ActiveV14Response | ActiveV15Response | OpenDocResponse | OnboardingResponse | WorkResponse | OpenResponse | PrototypeResponse | RemoveResponse | RenderResponse | CheckAnswer;
export async function answerLine(line: string, token: string, state: RuntimeState, conversation?: string): Promise<Answer> {
  let value: unknown;
  try { value = JSON.parse(line); } catch { value = null; }
  const scoped = (given: string) => tokenMatches(given, token) || (conversation !== undefined && tokenMatches(given, conversation));
  const checkV: unknown = typeof value === "object" && value !== null && !Array.isArray(value) ? Reflect.get(value, "v") : undefined;
  if (checkV === 14) {
    if (!validateActiveV14Request(value)) return activeV14Error("bad_request", "The request is not an app-socket v14 request.");
    if (!scoped(value.token)) return activeV14Error("bad_token", "The token does not match this app.");
    if (!state.isOpen(value.root)) return activeV14Error("project_not_open", "The project is not open in Doan.");
    return { v: 14, ok: true, result: activeResult(state.selections(), value.root) };
  }
  if (checkV === 15 && state.doc !== undefined) {
    if (!validateActiveV15Request(value)) return activeV15Error("bad_request", "The request is not an app-socket v15 request.");
    if (!scoped(value.token)) return activeV15Error("bad_token", "The token does not match this app.");
    if (!state.isOpen(value.root)) return activeV15Error("project_not_open", "The project is not open in Doan.");
    return { v: 15, ok: true, result: activeV15Result(state.selections(), value.root, state.doc(value.root)) };
  }
  if (checkV === 16 && state.openDoc !== undefined) {
    if (!validateOpenDocRequest(value)) return openDocError("bad_request", "The request is not an app-socket v16 request.");
    if (!scoped(value.token)) return openDocError("bad_token", "The token does not match this app.");
    if (!state.isOpen(value.root)) return openDocError("project_not_open", "The project is not open in Doan.");
    try { return await state.openDoc(value); }
    catch (error) { console.error("doan: open request failed", error); return openDocError("bad_request", "Doan could not handle this request."); }
  }
  if (checkV === 11 || checkV === 13) {
    const request = checkV === 11 ? (validateRenderCheckRequest(value) ? value : null) : validateRenderCheckV13Request(value) ? value : null;
    if (request === null) return checkRefusal("bad_request", checkV);
    if (!scoped(request.token)) return checkRefusal("bad_token", checkV);
    if ("root" in request && !state.isOpen(request.root)) return checkRefusal("project_not_open", checkV);
    try { return state.renderCheck(request); }
    catch (error) { console.error("doan: render check request failed", error); return checkRefusal("render_failed", checkV); }
  }
  // status and read name a result by its unguessable requestId, so they carry no root.
  if (typeof value === "object" && value !== null && !Array.isArray(value) && Reflect.get(value, "v") === 10) {
    if (!validateRenderRequest(value)) return renderError("bad_request", "The request is not an app-socket v10 request.");
    if (!scoped(value.token)) return renderError("bad_token", "The token does not match this app.");
    if (value.op === "start" && !state.isOpen(value.root)) return renderError("project_not_open", "The project is not open in Doan.");
    try { return state.render(value); }
    catch (error) { console.error("doan: render request failed", error); return renderError("bad_request", "Doan could not handle this request."); }
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value) && Reflect.get(value, "v") === 7) {
    if (!validateRemoveRequest(value)) return removeError("bad_request", "The request is not an app-socket v7 request.");
    if (!tokenMatches(value.token, token)) return removeError("bad_token", "The token does not match this app.");
    if (!state.isOpen(value.root)) return removeError("project_not_open", "The project is not open in Doan.");
    try { return await state.remove(value); }
    catch (error) { console.error("doan: remove request failed", error); return removeError("bad_request", "Doan could not handle this request."); }
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value) && Reflect.get(value, "v") === 6) {
    if (!validatePrototypeRequest(value)) return prototypeError("bad_request", "The request is not an app-socket v6 request.");
    if (!scoped(value.token)) return prototypeError("bad_token", "The token does not match this app.");
    if (!state.isOpen(value.root)) return prototypeError("project_not_open", "The project is not open in Doan.");
    try { return state.playPrototype(value); }
    catch (error) { console.error("doan: prototype request failed", error); return prototypeError("bad_request", "Doan could not handle this request."); }
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value) && Reflect.get(value, "v") === 4) {
    if (!validateOpenRequest(value)) return openError("bad_request", "The request is not an app-socket v4 request.");
    if (!scoped(value.token)) return openError("bad_token", "The token does not match this app.");
    if (!state.isOpen(value.root)) return openError("project_not_open", "The project is not open in Doan.");
    try { return await state.open(value); }
    catch (error) { console.error("doan: open request failed", error); return openError("bad_request", "Doan could not handle this request."); }
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value) && Reflect.get(value, "v") === 3) {
    if (!validateWorkRequest(value)) return workError("bad_request", "The request is not an app-socket v3 request.");
    if (!scoped(value.token)) return workError("bad_token", "The token does not match this app.");
    if (value.action !== "done" && canvasKind(value.path) === null) return workError("bad_request", "The path is not a canvas path.");
    if (value.action === "update" && value.conversation !== undefined) {
      let accepted: boolean;
      try { accepted = state.conversationWork(value); }
      catch (error) { console.error("doan: conversation work request failed", error); return workError("bad_request", "Doan could not handle this request."); }
      return accepted ? workApplied(state, value) : { v: 3, ok: true };
    }
    if (!state.isOpen(value.root)) return workAfterRegistration(state, value);
    try { state.work(value); }
    catch (error) { console.error("doan: work request failed", error); return workError("bad_request", "Doan could not handle this request."); }
    return workApplied(state, value);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value) || Reflect.get(value, "v") !== 2) {
    // answerRequest keeps its own checks and their order; it is handed whichever credential the request carries.
    const request = parseSocketRequest(line);
    return answerRequest(line, request !== null && scoped(request.token) ? request.token : token, state);
  }
  if (!validateOnboardingRequest(value)) return onboardingError("bad_request", "The request is not an app-socket v2 request.");
  if (!tokenMatches(value.token, token)) return onboardingError("bad_token", "The token does not match this app.");
  try { return await state.onboarding(value); }
  // The service's own errors may name paths or provider output; the client gets none of it.
  catch (error) { console.error("doan: onboarding request failed", error); return onboardingError("bad_request", "Doan could not handle this request."); }
}

// One request line per connection, one response line, then close. A hard deadline rather than an idle timeout, so a
// dripping client cannot hold the connection; it outlives the reply, since `end` only half-closes.
function serve(connection: Socket, token: string, conversation: string, state: RuntimeState): void {
  const chunks: Buffer[] = [];
  let size = 0;
  let done = false;
  const deadline = setTimeout(() => connection.destroy(), LINE_WAIT_MS);
  // A v2 answer may arrive after the deadline destroyed the connection; the work it started goes on regardless.
  const reply = (response: Answer) => {
    done = true;
    if (!connection.destroyed) connection.end(`${JSON.stringify(response)}\n`);
  };
  connection.on("data", (chunk: Buffer) => {
    if (done) return;
    const newline = chunk.indexOf(0x0a);
    const end = newline === -1 ? chunk.length : newline;
    if (size + end > LINE_LIMIT) {
      reply(socketError("bad_request", "The request line is over 64 KiB."));
      return;
    }
    chunks.push(chunk.subarray(0, end));
    size += end;
    if (newline !== -1) {
      done = true;
      // A throwing state callback still gets a reply now rather than holding the connection to the deadline.
      void answerLine(Buffer.concat(chunks).toString("utf8"), token, state, conversation).then(reply, (error: unknown) => {
        console.error("doan: socket request failed", error);
        reply(socketError("bad_request", "Doan could not handle this request."));
      });
    }
  });
  connection.on("close", () => clearTimeout(deadline));
  // A client that goes away mid-reply is not the app's problem.
  connection.on("error", () => undefined);
}

function listen(server: Server, path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

// Windows: two named pipes with random names, no folder. Node gives a pipe the default DACL (other users may read; the
// CLI checks the owner and every request needs the token).
export function runtimeSockets(platform: Platform, dir: string | null, random: () => Uint8Array): { socket: string; control: string } {
  if (platform === "win32") return { socket: pipeName(random()), control: pipeName(random()) };
  return { socket: join(dir!, "app.sock"), control: join(dir!, "control.sock") };
}

// The socket lives in a fresh temp dir, not under userData: macOS `sun_path` is 104 bytes and a temp `--user-data-dir`
// can exceed it. The 0700 dir keeps other users out; the socket file itself follows the umask.
export async function startRuntime(userData: string, state: RuntimeState): Promise<Runtime> {
  const token = randomBytes(32).toString("hex");
  const conversationToken = randomBytes(32).toString("hex");
  const dir = PLATFORM === "win32" ? null : await mkdtemp(join(tmpdir(), "doan-"));
  const { socket, control: controlSocket } = runtimeSockets(PLATFORM, dir, () => randomBytes(16));
  const file = join(userData, "runtime.json");
  const conversationFile = join(userData, CONVERSATION_RUNTIME);
  const written = [
    { path: file, content: JSON.stringify(runtimeFile(socket, token)) },
    { path: conversationFile, content: JSON.stringify(runtimeFile(socket, conversationToken)) },
  ];
  const temp = (path: string) => `${path}.${process.pid}.tmp`;
  const server = createServer((connection) => serve(connection, token, conversationToken, state));
  try {
    if (dir !== null) await chmod(dir, 0o700);
    await listen(server, socket);
    // Renamed into place so the CLI never reads a half-written file; a second
    // instance cannot interleave because of the single-instance lock.
    for (const { path, content } of written) {
      await rm(temp(path), { force: true });
      await writeFile(temp(path), content, { mode: 0o600 });
      await rename(temp(path), path);
    }
  } catch (error) {
    server.close();
    if (dir !== null) await rm(dir, { recursive: true, force: true });
    for (const { path } of written) await rm(temp(path), { force: true });
    throw error;
  }

  return {
    socket,
    controlSocket,
    token,
    file,
    conversationToken,
    conversationFile,
    disposeSync() {
      server.close();
      // A pipe goes with its server.
      if (dir !== null) {
        try { rmSync(socket, { force: true }); } catch { /* already gone */ }
        try { rmdirSync(dir); } catch { /* already gone */ }
      }
      // Another start may have replaced a file (after a crash of this one,
      // or a quit racing a relaunch); only our own content is removed.
      for (const { path, content } of written) {
        try {
          if (readFileSync(path, "utf8") === content) rmSync(path);
        } catch { /* already gone */ }
      }
    },
  };
}
