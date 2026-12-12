// ARCHITECTURE §3 'Caps'.
export const MAX_SELECTIONS = 32;

export interface SelectionElement {
  doanId?: string;
  selector: string;
  html: string;
  text?: string;
  truncated?: boolean;
}

export interface SelectionSummaryElement {
  doanId?: string;
  selector: string;
}

export interface ActiveSelectionSummary {
  canvas: { path: string; id?: string };
  frame?: { id: string; title?: string };
  element?: SelectionSummaryElement;
}

export interface ActiveSelectionLast {
  canvas: { path: string; id?: string };
  frame?: { id: string; title?: string };
  element?: SelectionElement;
}

export type ActiveV14Selections = [...ActiveSelectionSummary[], ActiveSelectionLast];

export interface ActiveV14Request {
  v: 14;
  token: string;
  root: string;
}

export type ActiveV14Response =
  | { v: 14; ok: true; result: { selections?: ActiveV14Selections; omitted?: number } }
  | { v: 14; ok: false; error: { code: SocketErrorCode; message: string } };

// The document the main window's panel shows (app-socket v15 `doc`), as `doan ls` lists it.
export interface ActiveDoc { path: string; title: string }

export interface ActiveV15Request {
  v: 15;
  token: string;
  root: string;
}

// `doc` absent: the shown canvas belongs to another root; null: the panel is folded or shows nothing.
export type ActiveV15Response =
  | { v: 15; ok: true; result: { selections?: ActiveV14Selections; omitted?: number; doc?: ActiveDoc | null } }
  | { v: 15; ok: false; error: { code: SocketErrorCode; message: string } };

export interface RuntimeFile {
  v: 1;
  socket: string;
  token: string;
}

export interface Selection {
  root: string;
  canvas: { path: string; id?: string };
  frame?: { id: string; title?: string };
  element?: SelectionElement;
}

export interface SocketRequest {
  v: 1;
  token: string;
  root: string;
}

export type SocketErrorCode = "bad_token" | "bad_request" | "project_not_open";

export type SocketResponse =
  | { v: 1; ok: true; result: { selection?: Selection } }
  | { v: 1; ok: false; error: { code: SocketErrorCode; message: string } };

export type OnboardingProvider = "claude" | "codex" | "grok" | "antigravity" | "copilot";

interface OnboardingRequestBase { v: 2; token: string }
interface OnboardingWriteBase extends OnboardingRequestBase { sessionId: string; requestId: string }

export interface OnboardingStartRequest extends OnboardingRequestBase { op: "start" }
export interface OnboardingStatusRequest extends OnboardingRequestBase { op: "status"; sessionId: string; operationId?: string; includeRoots?: true; rootsOffset?: number }
export type OnboardingCheckRequest = OnboardingWriteBase & { op: "check" } & (
  | { provider: Exclude<OnboardingProvider, "copilot">; spendCopilotRequest?: boolean }
  | { provider: "copilot"; spendCopilotRequest: true }
);
export interface OnboardingSignInRequest extends OnboardingWriteBase { op: "sign_in"; provider: OnboardingProvider }
export interface OnboardingCancelRequest extends OnboardingWriteBase { op: "cancel"; operationId: string }
export type OnboardingProjectInspectRequest = OnboardingWriteBase & { op: "project_inspect"; includeRoots?: true; storage?: OnboardingStorage; doanFolder?: string; sourceRemote?: string } & (
  // url with path: the repository the chosen folder must belong to.
  | { path: string; url?: string }
  | { url: string; destination?: string }
);
// Where a project's .doan/ is kept: committed with the repository, or out of Git on this Mac (schema `storage`).
export type OnboardingStorage = "repo" | "local";
export interface OnboardingProjectSelectRequest extends OnboardingWriteBase {
  op: "project_select";
  includeRoots?: true;
  roots?: string[];
  inspectionId: string;
  path: string;
  doanFolder?: string;
  initialize?: boolean;
  // Must equal the inspected candidate's mode; omitted means "repo".
  storage?: OnboardingStorage;
}
export interface OnboardingProjectCloneRequest extends OnboardingWriteBase {
  op: "project_clone";
  includeRoots?: true;
  inspectionId: string;
  destination: string;
  doanFolder?: string;
  storage?: OnboardingStorage;
}
export interface OnboardingCompleteRequest extends OnboardingWriteBase { op: "complete" }

export type OnboardingRequest =
  | OnboardingStartRequest
  | OnboardingStatusRequest
  | OnboardingCheckRequest
  | OnboardingSignInRequest
  | OnboardingCancelRequest
  | OnboardingProjectInspectRequest
  | OnboardingProjectSelectRequest
  | OnboardingProjectCloneRequest
  | OnboardingCompleteRequest;
export type OnboardingOp = OnboardingRequest["op"];

export type OnboardingReadinessCause =
  | "cli_missing" | "version_unsupported" | "version_unknown" | "version_incompatible" | "busy" | "sign_out_failed"
  | "not_connected" | "account_mismatch" | "reauth_required" | "unverified" | "tools_missing" | "tools_failed";
export type OnboardingRecoveryAction = "install" | "update" | "retry" | "wait" | "signOut" | "signIn" | "reauth" | "repair";

export interface OnboardingAgentStatus {
  provider: OnboardingProvider;
  phase: "disconnected" | "checking" | "signingIn" | "connected" | "reauthRequired" | "signingOut" | "error";
  readiness: { ready: true } | { ready: false; cause: OnboardingReadinessCause; action: OnboardingRecoveryAction; npmOnly?: true };
  error: {
    code: "sign_in_failed" | "network" | "storage_failed" | "check_failed" | "account_mismatch" | "sign_out_failed" | "cli_install_failed";
    retryable: boolean;
  } | null;
  actions: ("signIn" | "cancel" | "retry" | "reauth" | "signOut")[];
}

export interface DiscoveredRoot { path: string; code?: "invalid_config" | "unsupported_version" }
export interface InspectedRoot extends DiscoveredRoot { registered: boolean }
export interface ProjectRoots {
  roots?: InspectedRoot[];
  worktreeRoot?: string;
  belowTruncated?: true;
  nextRootOffset?: number;
}
export interface OnboardingProject extends ProjectRoots { root: string }
// ".git/info/exclude" is a fixed label, not a path: in a linked worktree or submodule .git is a file.
// ".git/" is the new Git repository a local or separate-folder plan creates with consent in a folder that belongs to none.
export type OnboardingChange = ".doan/config.json" | ".doan/canvases/" | ".gitattributes" | ".git/info/exclude" | ".git/" | ".git/info/doan-source";
export interface OnboardingInspection {
  inspectionId: string;
  // "local" when changes are planned for local or already set up so (absent: "repo"). Never sent in reply to a
  // request without storage, because older clients reject unknown properties.
  candidates: (ProjectRoots & { path: string; changes: OnboardingChange[]; storage?: "local"; doanFolder?: string; sourceRemote?: string })[];
  clone?: { destination: string; doanFolder?: string; changes: OnboardingChange[]; storage?: "local" };
}

export type OnboardingOperationKind = "check" | "sign_in" | "project_inspect" | "project_select" | "project_clone" | "complete";
export type OnboardingOperationState = "pending" | "running" | "awaiting_user" | "succeeded" | "failed" | "cancelled";
export type OnboardingOperationErrorCode =
  | "sign_in_failed" | "network" | "storage_failed" | "check_failed" | "account_mismatch" | "cli_install_failed"
  | "repository_unreachable" | "git_missing" | "remote_mismatch" | "destination_exists" | "clone_failed" | "cleanup_failed"
  | "inspection_stale" | "project_save_failed" | "config_invalid" | "init_failed" | "local_not_git" | "local_exclude_failed" | "project_unavailable" | "project_unreadable" | "no_ready_agent" | "completion_save_failed"
  | "completion_unsupported_version";

export interface OnboardingOperation {
  operationId: string;
  requestId: string;
  kind: OnboardingOperationKind;
  state: OnboardingOperationState;
  cancelling?: true;
  provider?: OnboardingProvider;
  // detail: in the app's own window only (main's onboarding IPC), never in a socket reply, whose schema refuses it.
  error?: { code: OnboardingOperationErrorCode; message: string; detail?: string; failedRoot?: string };
  inspection?: OnboardingInspection;
  project?: OnboardingProject;
}

export interface OnboardingState {
  sessionId: string;
  revision: number;
  completed: boolean;
  agents: { revision: number; providers: OnboardingAgentStatus[] } | null;
  project: OnboardingProject | null;
  operations: OnboardingOperation[];
}

export type OnboardingSocketErrorCode =
  | "bad_request" | "bad_token" | "session_stale" | "operation_not_found" | "request_conflict" | "inspection_stale"
  | "busy" | "stop_required" | "not_owner" | "not_connected" | "sign_out_failed" | "auth_unavailable" | "no_ready_agent"
  | "no_project" | "invalid_url" | "path_unavailable" | "not_candidate" | "initialize_required" | "destination_exists";

export type OnboardingResponse =
  | { v: 2; ok: true; op: "start" | "status"; result: OnboardingState }
  | { [K in OnboardingOperationKind]: { v: 2; ok: true; op: K; result: { operation: OnboardingOperation & { kind: K } } } }[OnboardingOperationKind]
  | { v: 2; ok: true; op: "cancel"; result: { operation: OnboardingOperation } }
  | { v: 2; ok: false; error: { code: OnboardingSocketErrorCode; message: string } };

type WorkSession = { session?: string; provider?: "claude" | "codex"; conversation?: never };
export type WorkRequest = { v: 3; token: string; root: string } &
  (
    | (WorkSession & ({ action: "start"; path: string } | { action: "done"; path?: never }))
    | ({ action: "update"; path: string; frame?: string; note?: string } & (WorkSession | { conversation: string; session?: never; provider?: never }))
  );
export type WorkOtherProvider = "claude" | "codex" | "grok" | "antigravity" | "copilot";
export type WorkOther = { kind: "terminal" | "conversation"; provider?: WorkOtherProvider; frame?: string; note?: string };
export type WorkResponse = { v: 3; ok: true; others?: WorkOther[] } | { v: 3; ok: false; error: { code: "bad_request" | "bad_token" | "project_not_open"; message: string } };

export type OpenRequest = { v: 4; token: string; root: string; path: string; frame?: string };
export type OpenFrameResult = "found" | "missing" | "none";
export type OpenErrorCode = "bad_request" | "bad_token" | "project_not_open" | "canvas_not_found" | "busy" | "not_ready";
export type OpenResponse = { v: 4; ok: true; opened: true; frame: OpenFrameResult } | { v: 4; ok: false; error: { code: OpenErrorCode; message: string } };
// `doan open --doc` (app-socket v16): v4's request plus an attached document to show in the panel.
export type OpenDocRequest = { v: 16; token: string; root: string; path: string; frame?: string; doc: string };
export type OpenDocResult = "shown" | "missing";
export type OpenDocResponse = { v: 16; ok: true; opened: true; frame: OpenFrameResult; doc: OpenDocResult } | { v: 16; ok: false; error: { code: OpenErrorCode; message: string } };

export type PrototypeRequest = { v: 6; token: string; root: string; path: string; frame: string; mark: string };
export type PrototypeErrorCode = "bad_request" | "bad_token" | "project_not_open" | "canvas_not_found" | "busy" | "not_ready";
export type PrototypeResponse = { v: 6; ok: true; played: true } | { v: 6; ok: false; error: { code: PrototypeErrorCode; message: string } };

export type RemoveRequest = { v: 7; token: string; root: string };
export type RemoveErrorCode = "bad_request" | "bad_token" | "project_not_open" | "busy" | "conversation_running";
export type RemoveResponse = { v: 7; ok: true; removed: true; project: string; roots: string[] } | { v: 7; ok: false; error: { code: RemoveErrorCode; message: string } };


type RenderTarget = { frame: string; element?: never } | { element: string; frame?: never };
export type RenderStartRequest = { v: 10; token: string; op: "start"; root: string; path: string } & RenderTarget;
export type RenderStatusRequest = { v: 10; token: string; op: "status"; requestId: string };
export type RenderReadRequest = { v: 10; token: string; op: "read"; requestId: string; offset: number };
export type RenderRequest = RenderStartRequest | RenderStatusRequest | RenderReadRequest;
export type RenderErrorCode =
  | "bad_request"
  | "bad_token"
  | "project_not_open"
  | "busy"
  | "canvas_not_found"
  | "target_not_found"
  | "target_empty"
  | "target_too_large"
  | "render_failed"
  | "result_expired";
export type RenderResponse =
  | { v: 10; ok: true; requestId: string }
  | { v: 10; ok: true; state: "pending" }
  | { v: 10; ok: true; state: "done"; bytes: number }
  | { v: 10; ok: true; offset: number; data: string }
  | { v: 10; ok: false; error: { code: RenderErrorCode; message: string } };

// ⌘ and Ctrl chords are left out so a session's key never reaches an app shortcut.
export const PLAY_KEYS = ["Enter", "Escape", "Tab", "Shift+Tab", "Backspace", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"] as const;
export type PlayKey = (typeof PLAY_KEYS)[number];

export type PlayAction =
  | { kind: "click"; selector: string }
  | { kind: "type"; selector: string; text: string }
  | { kind: "key"; key: PlayKey }
  | { kind: "hover"; selector: string }
  | { kind: "scroll"; selector?: string; dx: number; dy: number }
  | { kind: "viewport"; width: number; height: number };

type Viewport = { width: number; height: number };
export type RenderCheckRequest = { v: 11; token: string } & (
  | ({ op: "render-start"; root: string; path: string } & (RenderTarget | { prototype: Viewport & { frame: string } }))
  | ({ op: "play-open"; root: string; path: string; frame: string } & Viewport)
  | { op: "play-act"; session: string; action: PlayAction }
  | { op: "play-render" | "play-close"; session: string }
  | { op: "status"; requestId: string }
  | { op: "read"; requestId: string; part: number; offset: number }
);
export type RenderCheckErrorCode = RenderErrorCode | "session_not_found" | "selector_invalid" | "selector_not_found" | "selector_ambiguous" | "target_hidden" | "bad_action";
export type RenderCheckResponse =
  | { v: 11; ok: true }
  | { v: 11; ok: true; requestId: string }
  | { v: 11; ok: true; state: "pending" }
  | ({ v: 11; ok: true; state: "done" } & (
    | (Viewport & { parts: (Viewport & { x: number; y: number; bytes: number })[] })
    | { session: string; frame: string; viewport: Viewport }
    | { frame: string; viewport: Viewport; hit: { tag: string; id: string | null; text: string } | null;
        link: { goto: string | null; outcome: "moved" | "restarted" | "not_listed" | "empty" } | null }
  ))
  | { v: 11; ok: true; part: number; offset: number; data: string }
  | { v: 11; ok: false; error: { code: RenderCheckErrorCode; message: string } };
// v13 carries render checks only, and its done reply names the image's scale.
type Parts = Viewport & { parts: (Viewport & { x: number; y: number; bytes: number })[] };
export type RenderCheckV13Request = { v: 13; token: string } & (
  | ({ op: "render-start"; root: string; path: string } & (RenderTarget | { prototype: Viewport & { frame: string } }))
  | { op: "status"; requestId: string }
  | { op: "read"; requestId: string; part: number; offset: number }
);
export type RenderCheckV13Response =
  | { v: 13; ok: true; requestId: string }
  | { v: 13; ok: true; state: "pending" }
  | ({ v: 13; ok: true; state: "done"; scale: 1 | 2 } & Parts)
  | { v: 13; ok: true; part: number; offset: number; data: string }
  | { v: 13; ok: false; error: { code: RenderCheckErrorCode; message: string } };
