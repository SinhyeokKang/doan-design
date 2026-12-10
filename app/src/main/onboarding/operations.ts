import type { OnboardingInspection, OnboardingOperation, OnboardingOperationErrorCode, OnboardingProject, OnboardingRequest, OnboardingResponse, OnboardingSocketErrorCode } from "../../formats/types";
import { homeOrAbove } from "../storage";

// The operation records, request replay and fixed messages of an app-socket v2 session. The first-run session and
// the Add Projects page's session share them, so both answer with the same DTOs.

// Fixed text only: provider output, OAuth text, paths and accounts never reach a message.
const MESSAGES: Record<OnboardingSocketErrorCode, string> = {
  bad_request: "Doan could not handle this request.",
  bad_token: "The token does not match this app.",
  session_stale: "This onboarding session has ended. Run onboarding start again.",
  operation_not_found: "This session has no such operation.",
  request_conflict: "This requestId was already used with other arguments.",
  inspection_stale: "That inspection is no longer current. Inspect the project again.",
  busy: "Another agent sign-in, sign-out or check is in progress. Wait for it or cancel it first.",
  stop_required: "A conversation with this agent is running. Stop it in Doan, then sign in again.",
  not_owner: "Another window started this sign-in.",
  not_connected: "This agent is not connected.",
  sign_out_failed: "The last sign-out of this agent failed. Sign out again in Doan first.",
  auth_unavailable: "Doan cannot read its agent sign-in storage.",
  no_ready_agent: "No agent is ready. Sign in to one first.",
  no_project: "No project is selected yet.",
  invalid_url: "Use a GitHub repository URL.",
  path_unavailable: "That folder cannot be opened.",
  not_candidate: "That folder is not one of the inspected candidates.",
  initialize_required: "This folder needs setup. Select it again with initialize.",
  destination_exists: "Something already exists at that destination.",
};
// The renderer imports these messages, so the platform is read where each process has it: main's process.platform,
// the window's preload value (platform.ts and agentAuthView.ts windowPlatform make the same darwin/win32 split).
const host = globalThis as { process?: { platform?: string }; doan?: { platform?: unknown } };
const WINDOWS = host.process?.platform === "win32" || host.doan?.platform === "win32";
export const OPERATION_MESSAGES: Record<OnboardingOperationErrorCode, string> = {
  sign_in_failed: "The sign-in did not finish. Try again.",
  network: "Doan could not reach the provider. Check the connection and try again.",
  storage_failed: WINDOWS ? "Doan could not save the sign-in securely. Try again." : "Doan could not save the sign-in securely. Allow Keychain access and try again.",
  check_failed: "Doan could not check this connection.",
  account_mismatch: "A different account is signed in. Sign in again.",
  cli_install_failed: "Doan could not download what this agent needs. Check the connection and try again.",
  repository_unreachable: "Doan could not reach the repository with your Git sign-in.",
  git_missing: "Git is not installed.",
  remote_mismatch: "That folder belongs to another repository.",
  destination_exists: "Something already exists at that destination.",
  clone_failed: "The clone did not finish.",
  cleanup_failed: "Doan could not remove the unfinished clone. Remove it, then try again.",
  config_invalid: "The project settings cannot be read.",
  init_failed: "Doan could not set up the project.",
  local_not_git: "That folder is not a Git repository, so Doan cannot keep its files out of Git. Set it up with storage repo, or run git init there first.",
  local_exclude_failed: "Doan could not add its lines to the repository's .git/info/exclude, so nothing was set up. Check that file, then try again.",
  project_unavailable: "The project folder cannot be opened.",
  project_unreadable: "The project folder cannot be read.",
  inspection_stale: MESSAGES.inspection_stale,
  project_save_failed: "Doan couldn’t save the project list.",
  no_ready_agent: "No agent is ready. Sign in to one first.",
  completion_save_failed: "Doan could not save that setup is complete.",
  completion_unsupported_version: "Setup was saved by a newer version of Doan. Open this project with that version, or update Doan.",
};

// A refused setup's own account in place of the code's fixed message: the .git a failed repository creation left behind,
// and why none is made at or above home. The Set Up dialog shows the two parts apart, the setup screens joined.
export function setupRefusal(code: string, folder: string | undefined, home: string): { code: "cleanup_failed" | "local_not_git"; message: string; guidance: string } | undefined {
  if (code === "cleanup_failed") return { code, message: `Setup failed, and Doan couldn’t remove the Git repository it created at ${folder ?? ""}/.git.`, guidance: "Remove it or keep it, then try again." };
  if (code === "local_not_git" && folder !== undefined && homeOrAbove(folder, home)) {
    return { code, message: "Doan doesn’t create a Git repository in your home folder.", guidance: "Choose Include in Git, or choose a folder inside it." };
  }
  return undefined;
}

// What the app's own window reads: an operation with the window-only results app-socket v2 does not carry.
export type WindowOperation = OnboardingOperation & { checkout?: string };

export const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);
// status lists every kept operation inside the CLI's 64 KiB reply limit; older finished ones still answer their
// requestId and `status --operation` for the whole session.
const KEPT_FINISHED = 20;

export function refuse(code: OnboardingSocketErrorCode): OnboardingResponse { return { v: 2, ok: false, error: { code, message: MESSAGES[code] } }; }
// requestId identity: the same request without its token.
function argumentsKey(request: OnboardingRequest): string {
  return JSON.stringify(Object.entries(request).filter(([key]) => key !== "token").sort(([a], [b]) => a < b ? -1 : 1));
}

export type WriteRequest = Exclude<OnboardingRequest, { op: "start" | "status" }>;
export interface Tracked {
  operation: OnboardingOperation; attemptId: string | null; cancelling: boolean; prompted: boolean;
  // Folder work: a clone's cancel, the moment it stops taking one, and the end of its work for quit.
  abort?: AbortController; committed?: boolean; done?: Promise<void>;
  // The window's own clone: app-socket v2 requires a project on a succeeded clone, so the socket never sees it.
  window?: true;
}
// detail: the failure's own account for the window only (the CLI's message for project_unreadable); see forWindow.
// checkout: the window's clone published its download there and set nothing up (WindowOperation). windowInspection:
// the inspection with what only the window reads (a URL match's checkout); `inspection` is what the socket lists.
export type Finished = { state: "succeeded"; inspection?: OnboardingInspection; windowInspection?: OnboardingInspection; project?: OnboardingProject; checkout?: string } | { state: "failed"; code: OnboardingOperationErrorCode; message?: string; detail?: string; failedRoot?: string } | { state: "cancelled" };

export class OperationBook {
  private operations = new Map<string, Tracked>();
  private retired = new Map<string, OnboardingOperation>();
  // Kept beside the operations, never in them: an operation is what a socket reply carries, and its error there allows
  // no other field (app-socket v2), while a detail may hold paths and tool output (the rule above MESSAGES).
  private details = new Map<string, string>();
  // The window clone's checkout, kept past retirement so a read by id restores it.
  private checkouts = new Map<string, string>();
  private inspections = new Map<string, OnboardingInspection>();
  private retiredWindow = new Set<string>();
  // Every request of the session, refused ones too: a resend gets the original answer, never fresh work.
  private requests = new Map<string, { key: string; reply: Promise<OnboardingResponse>; operationId: string | null }>();
  constructor(private readonly newId: () => string) {}

  async once(request: WriteRequest, write: () => Promise<OnboardingResponse>): Promise<OnboardingResponse> {
    const key = argumentsKey(request);
    const seen = this.requests.get(request.requestId);
    if (seen) {
      if (seen.key !== key) return refuse("request_conflict");
      const original = await seen.reply;
      if (!original.ok || seen.operationId === null) return original;
      return this.reply(request.op, seen.operationId);
    }
    const record = { key, reply: write(), operationId: null as string | null };
    this.requests.set(request.requestId, record);
    const reply = await record.reply;
    if (reply.ok && "operation" in reply.result) record.operationId = reply.result.operation.operationId;
    return reply;
  }

  // Recorded only; the session publishes.
  add(fields: Pick<OnboardingOperation, "kind" | "provider" | "requestId" | "state">, attemptId: string | null): Tracked {
    const operation: OnboardingOperation = { operationId: this.newId(), requestId: fields.requestId, kind: fields.kind, state: fields.state };
    if (fields.provider) operation.provider = fields.provider;
    const tracked: Tracked = { operation, attemptId, cancelling: false, prompted: false };
    this.operations.set(operation.operationId, tracked);
    return tracked;
  }
  settle(tracked: Tracked, finished: Finished): void {
    const { operationId, requestId, kind, provider } = tracked.operation;
    const operation: OnboardingOperation = { operationId, requestId, kind, state: finished.state };
    if (provider) operation.provider = provider;
    if (finished.state === "failed") operation.error = { code: finished.code, message: finished.message ?? OPERATION_MESSAGES[finished.code], ...(finished.failedRoot ? { failedRoot: finished.failedRoot } : {}) };
    if (finished.state === "failed" && finished.detail) this.details.set(operationId, finished.detail);
    if (finished.state === "succeeded" && finished.checkout) this.checkouts.set(operationId, finished.checkout);
    if (finished.state === "succeeded" && finished.windowInspection) this.inspections.set(operationId, finished.windowInspection);
    if (finished.state === "succeeded" && finished.inspection) operation.inspection = finished.inspection;
    if (finished.state === "succeeded" && finished.project) operation.project = finished.project;
    tracked.operation = operation;
  }

  // Maps keep insertion order, so the oldest go first. Retired operations leave the status list, not the session.
  prune(retire: (tracked: Tracked) => void = () => {}): void {
    const finished = [...this.operations.values()].filter(t => TERMINAL.has(t.operation.state));
    for (const tracked of finished.slice(0, Math.max(0, finished.length - KEPT_FINISHED))) {
      this.operations.delete(tracked.operation.operationId);
      // The retired record still answers its id and requestId; the detail is not kept for it.
      this.details.delete(tracked.operation.operationId);
      this.inspections.delete(tracked.operation.operationId);
      retire(tracked);
      this.retired.set(tracked.operation.operationId, tracked.operation);
      if (tracked.window) this.retiredWindow.add(tracked.operation.operationId);
    }
  }

  // The operation as the app's own window sees it: a failure's detail joins its error. Never for a socket reply.
  forWindow(operation: OnboardingOperation): WindowOperation {
    const detail = this.details.get(operation.operationId), checkout = this.checkouts.get(operation.operationId), inspection = this.inspections.get(operation.operationId);
    const shown = detail === undefined || operation.error === undefined ? operation : { ...operation, error: { ...operation.error, detail } };
    const read = inspection === undefined ? shown : { ...shown, inspection };
    return checkout === undefined ? read : { ...read, checkout };
  }

  // A reply for the window, its operations as forWindow shows them.
  windowReply(reply: OnboardingResponse): OnboardingResponse {
    if (!reply.ok) return reply;
    if ("operation" in reply.result) return { ...reply, result: { ...reply.result, operation: this.forWindow(reply.result.operation) } } as OnboardingResponse;
    return { ...reply, result: { ...reply.result, operations: reply.result.operations.map(o => this.forWindow(o)) } } as OnboardingResponse;
  }

  // window false: as the socket sees the session, without the window's own clones.
  get(operationId: string, window = true): Tracked | undefined { return window || !this.isWindow(operationId) ? this.operations.get(operationId) : undefined; }
  values(): IterableIterator<Tracked> { return this.operations.values(); }
  list(window = true): OnboardingOperation[] { return [...this.operations.values()].filter(t => window || !t.window).map(t => t.operation); }
  find(operationId: string, window = true): OnboardingOperation | undefined {
    if (!window && this.isWindow(operationId)) return undefined;
    return this.operations.get(operationId)?.operation ?? this.retired.get(operationId);
  }
  private isWindow(operationId: string): boolean { return !!this.operations.get(operationId)?.window || this.retiredWindow.has(operationId); }
  reply(op: WriteRequest["op"], operationId: string): OnboardingResponse {
    const operation = this.find(operationId);
    if (!operation) return refuse("operation_not_found");
    return { v: 2, ok: true, op, result: { operation } } as OnboardingResponse;
  }
}
