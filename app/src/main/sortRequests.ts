import type { SortErrorCode, SortOrder, SortRequest, SortResponse } from "../formats/types";
import { OPEN_ANSWER_TIMEOUT_MS, openBlockedMessage, type OpenBlock } from "./deepLinks";

// The renderer applies the order on the sidebar menu's path: ui-state main wrote would be overwritten by its next save.
// Past `expires` the renderer changes nothing and main drops a late answer, so a CLI told not_ready never sees a change.
export interface SortAsk { id: string; root: string; path: string; order?: SortOrder; expires: number }
// starting: the renderer has not read ui-state yet, so neither a read nor "same as the parent clears it" can be judged.
export type SortBlock = "starting" | OpenBlock;
export type SortResult = { kind: "sorted"; order: SortOrder; own: boolean } | { kind: "busy"; reason: SortBlock };
export type SortAnswer = { id: string } & SortResult;

const BLOCKS: Record<SortBlock, true> = { starting: true, add_projects: true, settings: true, project_settings: true, first_run: true, dialog: true };
const GROUPS: readonly string[] = [".doan/ds", ".doan/canvases"];
const LOADING = "Doan is still loading a project. Try again shortly.";
// Sort leaves a dialog open, so it cannot use doan open's sentence, which says the dialog did not close.
const DIALOG = "A dialog is open in Doan. Close it, then try again.";
const NOT_SHOWN = "The folder is not in the project's sidebar in Doan.";

interface SortFolder { path: string; kind: string; canvases?: readonly { path: string }[] }
export interface SortRequestsHost {
  // The launch restore is applied, the first folders are in and no project is being read (index.ts openLinksReady).
  ready(): boolean;
  entries(): readonly SortFolder[];
  // Sends the request to the main window's renderer; false when there is no window to ask.
  ask(request: SortAsk): boolean;
}

function sortError(v: 9 | 12, code: Exclude<SortErrorCode, "bad_request" | "bad_token">, message: string): SortResponse {
  return { v, ok: false, error: { code, message } };
}

// v9 cannot carry name-desc: a v9 read of it gets the v12 reply, which an earlier CLI reports as app_protocol_mismatch
// with its update step (its v9 bad_request becomes a fixed internal error instead).
function sorted(v: 9 | 12, order: SortOrder, own: boolean): SortResponse {
  return v === 12 || order === "name-desc" ? { v: 12, ok: true, order, own } : { v: 9, ok: true, order, own };
}

// A group shows whenever its root's list was read, empty or not; a folder only while a listed row sits below it.
function shown(entry: SortFolder, path: string): boolean {
  if (entry.kind !== "list") return false;
  return GROUPS.includes(path) || (entry.canvases ?? []).some(row => row.path.startsWith(`${path}/`));
}

// Resolves folder sort requests through the current main-renderer ordering workflow.
export function sortRequests(host: SortRequestsHost, timeoutMs = OPEN_ANSWER_TIMEOUT_MS): { sort(request: Pick<SortRequest, "v" | "root" | "path" | "order">): Promise<SortResponse>; answer(value: unknown): void } {
  const pending = new Map<string, { order: SortOrder | undefined; expires: number; settle(answer: SortAnswer | null): void }>();
  let next = 0;
  return {
    sort(request) {
      const { v } = request;
      if (!host.ready()) return Promise.resolve(sortError(v, "not_ready", LOADING));
      const entry = host.entries().find(row => row.path === request.root);
      if (!entry) return Promise.resolve(sortError(v, "project_not_open", "The project is not open in Doan."));
      if (entry.kind === "loading") return Promise.resolve(sortError(v, "not_ready", LOADING));
      if (!shown(entry, request.path)) return Promise.resolve(sortError(v, "folder_not_found", NOT_SHOWN));
      const id = String(++next);
      return new Promise<SortResponse>(resolve => {
        // Taken before the timer is armed, so the renderer's cutoff is never later than main's.
        const expires = Date.now() + timeoutMs;
        let asked = true;
        const timer = setTimeout(() => settle(null), timeoutMs);
        function settle(answer: SortAnswer | null) {
          clearTimeout(timer);
          pending.delete(id);
          if (answer === null) resolve(asked ? sortError(v, "not_ready", "Doan did not answer in time. Try again shortly.") : sortError(v, "busy", "Doan has no window open. Open Doan, then try again."));
          else if (answer.kind === "sorted") resolve(sorted(v, answer.order, answer.own));
          else if (answer.reason === "starting") resolve(sortError(v, "not_ready", "Doan is still starting. Try again shortly."));
          else resolve(sortError(v, "busy", answer.reason === "dialog" ? DIALOG : openBlockedMessage(answer.reason)));
        }
        pending.set(id, { order: request.order, expires, settle });
        const ask: SortAsk = { id, root: request.root, path: request.path, ...(request.order === undefined ? {} : { order: request.order }), expires };
        if (!host.ask(ask)) { asked = false; settle(null); }
      });
    },
    answer(value) {
      const answer = sortAnswer(value);
      const request = answer && pending.get(answer.id);
      if (!answer || !request) return;
      // The renderer changed nothing past `expires`; a busy event loop may not have run the timer yet.
      if (Date.now() > request.expires) { request.settle(null); return; }
      // A change must come back as the order it set; the read takes whichever order applies.
      if (answer.kind === "sorted" && request.order !== undefined && answer.order !== request.order) return;
      request.settle(answer);
    },
  };
}

function sortAnswer(value: unknown): SortAnswer | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const id: unknown = Reflect.get(value, "id"), kind: unknown = Reflect.get(value, "kind");
  const keys = Object.keys(value).sort().join(",");
  if (typeof id !== "string") return null;
  if (kind === "sorted" && keys === "id,kind,order,own") {
    const order: unknown = Reflect.get(value, "order"), own: unknown = Reflect.get(value, "own");
    return (order === "name" || order === "name-desc" || order === "edited") && typeof own === "boolean" ? { id, kind, order, own } : null;
  }
  if (kind === "busy" && keys === "id,kind,reason") {
    const reason: unknown = Reflect.get(value, "reason");
    return typeof reason === "string" && Object.hasOwn(BLOCKS, reason) ? { id, kind, reason: reason as SortBlock } : null;
  }
  return null;
}
