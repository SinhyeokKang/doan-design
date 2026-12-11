// App providers are not the shared sessions schema's runtimes (conversation/types.ts Runtime).
export const PROVIDERS = ["claude", "codex", "grok", "antigravity", "copilot"] as const;
export type Provider = (typeof PROVIDERS)[number];
// Retired providers kept read-only so past conversations and handoff origins still open without crashing.
export type LegacyProvider = "cursor";
export type StoredProvider = Provider | LegacyProvider;
export function validProvider(value: unknown): value is Provider { return PROVIDERS.some(p => p === value); }
export function validStoredProvider(value: unknown): value is StoredProvider { return validProvider(value) || value === "cursor"; }
// Email and display name are shown, never compared: identity is the provider's id and workspace.
export interface AccountIdentity { id: string | null; workspace: string | null; displayName?: string; email?: string }
// profile is an opaque reference main resolves to a directory (providerEnv profileDir), never a credential location.
export interface AccountConnection { provider: Provider; connectionId: string; profile: string; account: AccountIdentity }
// signOutFailed lists providers whose last sign-out failed: their runs stay blocked across restarts until one succeeds.
export interface AuthMetadata { v: 1; accounts: AccountConnection[]; signOutFailed?: Provider[] }
export type ConversationOwner =
  | { kind: "legacy-external" }
  | { kind: "doan"; provider: StoredProvider; connectionId: string; accountId: string | null; workspaceId: string | null; profile: string };
// A conversation takes a new turn only on a Doan connection of a current provider; a legacy external or retired
// provider's conversation stays read-only, refused session_unavailable before any reservation or working state.
export function takesTurns(owner: ConversationOwner): owner is Extract<ConversationOwner, { kind: "doan" }> & { provider: Provider } {
  return owner.kind === "doan" && validProvider(owner.provider);
}
export type AuthPhase = "disconnected" | "checking" | "signingIn" | "connected" | "reauthRequired" | "signingOut" | "error";
// Retained for older public error envelopes.
export type AuthErrorCode = "sign_in_failed" | "network" | "storage_failed" | "check_failed" | "account_mismatch" | "sign_out_failed" | "cli_install_failed";
// detail is main-only diagnostics and may quote provider output; DTOs never copy it.
export interface AuthError { code: AuthErrorCode; detail?: string }
export interface AuthAttempt { id: string; kind: "check" | "signIn" | "signOut"; owner: number | null; cancelled: boolean }
export interface AuthState {
  provider: Provider; phase: AuthPhase; generation: number; verified: boolean; expired: boolean;
  connection: AccountConnection | null; attempt: AuthAttempt | null; error: AuthError | null;
}
export type CheckResult =
  | { status: "connected"; account: AccountIdentity }
  | { status: "disconnected" } | { status: "expired" }
  | { status: "failed"; code: "network" | "check_failed"; detail?: string };
// A failed or cancelled sign-in leaves no metadata. Without a stored connection its leftover provider
// credentials are orphans to clean up; with one they are the live profile, judged by the next check.
export type SignInResult =
  | { status: "stored"; connection: AccountConnection }
  | { status: "failed"; code: "sign_in_failed" | "network" | "storage_failed"; detail?: string };
// Report a result only after the attempt's processes and listeners are gone. kept on a failed signedIn or a settled
// sign-in: the attempt provably left the stored connection's login as it was; absent, it may have replaced it.
export type AuthEvent =
  | { type: "check"; attemptId: string }
  | { type: "signIn"; attemptId: string; owner: number }
  // stop: the user chose to stop the provider's runs, which the attempt waits for before changing anything.
  | { type: "signOut"; attemptId: string; running: boolean; stop?: boolean }
  | { type: "checked"; attemptId: string; result: CheckResult }
  | { type: "signedIn"; attemptId: string; result: SignInResult; kept?: boolean }
  | { type: "signedOut"; attemptId: string; result: { status: "removed" } | { status: "failed"; detail?: string } }
  | { type: "cancel"; attemptId: string; owner: number }
  | { type: "ownerClosed"; owner: number }
  | { type: "settled"; attemptId: string; kept?: boolean }
  | { type: "writeBackFailed"; detail?: string }
  | { type: "runConfirmed"; connectionId: string; account: AccountIdentity };
export type AuthRejection = "busy" | "stale" | "not_owner" | "stop_required" | "not_connected" | "sign_out_failed" | "invalid";
export type AuthTransition = { ok: true; outcome: "applied" | "unchanged"; state: AuthState } | { ok: false; reason: AuthRejection; state: AuthState };
// unsupported: below the minimum. incompatible: a run's handshake recorded this installed version as one doan cannot
// read. installed is the --version core plus suffix, main-only and never in a DTO.
// npmOnly: Windows Claude Code exists only as the npm claude.cmd, which the Agent SDK cannot launch (windowsAuth.ts).
export interface ToolFacts { cli: "found" | "missing"; version: "supported" | "unsupported" | "unknown" | "incompatible"; installed?: string; tools: "ready" | "missing" | "failed"; npmOnly?: true }
export type ReadinessCause =
  | "cli_missing" | "version_unsupported" | "version_unknown" | "version_incompatible" | "busy" | "sign_out_failed" | "not_connected"
  | "account_mismatch" | "reauth_required" | "unverified" | "tools_missing" | "tools_failed";
export type RecoveryAction = "install" | "update" | "retry" | "wait" | "signOut" | "signIn" | "reauth" | "repair";
export type Readiness = { ready: true } | { ready: false; cause: ReadinessCause; action: RecoveryAction; npmOnly?: true };
export type AuthAction = "signIn" | "cancel" | "retry" | "reauth" | "signOut";
// generation: the state's, raised by every stored sign-in and sign-out. What a window read for a connection (a model
// list) belongs to that generation only: a replacement keeps the provider and may keep the email shown.
export interface AuthStatusDto {
  provider: Provider; revision: number; generation: number; phase: AuthPhase;
  account: { displayName?: string; email?: string } | null;
  attempt: { id: string; kind: AuthAttempt["kind"]; cancelling: boolean } | null;
  readiness: Readiness; error: { code: AuthErrorCode; retryable: boolean } | null; actions: AuthAction[];
}
export interface SessionFacts { exists: boolean; occupancy: "free" | "occupied" | "unknown" }
export type ConnectionJudgment =
  | { decision: "resume"; rebind: boolean }
  | { decision: "reauth"; cause: "not_connected" | "reauth_required" }
  | { decision: "reject"; cause: "provider_mismatch" | "busy" | "sign_out_failed" | "unverified" | "account_unverifiable" | "account_mismatch" | "workspace_mismatch" | "profile_mismatch" | "session_unavailable" | "session_in_use"; organizationsKnown?: true };
