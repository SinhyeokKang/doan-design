import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ACP_PROTOCOL_VERSION, AcpConnection, AcpError } from "../conversation/acp";
import { CodexDispatcher, RpcError } from "../conversation/dispatcher";
import { drainOutput, OwnedGroup } from "../conversation/process";
import { object } from "../conversation/sessions";
import { agyOpen, AUTH_LINK_FILE, browserHook, acceptsAcpServer, callbackAddress, forwardCallback, signInLink, type SignInLink } from "./antigravity";
import { probeShell } from "../onboarding/machine";
import { findOnPath } from "../onboarding/states";
import { readRegularFileNoFollowSync } from "../regularFile";
import { CODEX_DOTENV, fencedEverywhere, GROK_HOME_CLAUDE_JSON, profileFencedCommand } from "./fence";
import { providerEnv } from "./environment";
import { codexAccountEmail, withIdentity } from "./identity";
import { CODEX_RETIRED_SETTINGS, label, PROVIDER_AUTH, type ProviderAuth } from "./providers";
import { authStatus, checkVerdict, initialAuthState, transition } from "./state";
import type { AuthStorage, CleanupRecord } from "./storage";
import { PROVIDERS, type AccountConnection, type AuthEvent, type AuthMetadata, type AuthRejection, type AuthState, type AuthStatusDto, type AuthTransition, type CheckResult, type Provider, type SignInResult, type ToolFacts } from "./types";
import { pathFor, PLATFORM, spawnOptions, type Platform } from "../platform";
import { fenceMissing } from "./fenceGate";
import { agentLaunch, browserHookValue, isolatedHome, locateProviderCli, pathWithoutGh } from "./windowsAuth";

// exit is the leader alone. gone also waits for the group and its bounded output drain.
export interface AuthProcess { onOutput(listener: (text: string, stream?: "stderr") => void): void; exit: Promise<number | null>; gone: Promise<void>; stop(): void; write?(text: string): void }
export type Spawn = (command: string, args: string[], options: { cwd: string; env: Record<string, string>; input?: boolean }) => AuthProcess;
export interface AuthPrompt { provider: Provider; attemptId: string; owner: number; url: string }
// A provider process using the dedicated profile; sign-in and sign-out wait until every lease is released.
// promptSuggestion is applied only by a Claude run's preparation (prepare.ts), so it is kept out of env.
// release resolves true when this release's own write-back to the vault failed (it then marks the state storage_failed).
export interface Lease { command: string; env: Record<string, string>; profileDir: string; promptSuggestion?: string; release(): Promise<boolean | void>; quiet?(on: boolean): void }
export type Started = { ok: true; attemptId: string; done: Promise<AuthState> } | { ok: false; reason: AuthRejection; state: AuthState };
// A check's own result once its write-back is done; "replaced": a sign-in or sign-out took its place before the result.
export type CheckOutcome = "ok" | "replaced" | "network" | "check_failed" | "account_mismatch" | "storage_failed";
export type CheckStarted = (Extract<Started, { ok: true }> & { outcome: Promise<CheckOutcome> }) | Extract<Started, { ok: false }>;
// The MCP step of a sign-out or replacement (ARCHITECTURE §7 'MCP connectors'): run executes the provider CLI in the profile
// being left and resolves only after its process group is gone; staging is a staged replacement's new profile.
export interface McpLogoutRequest {
  kind: "signOut" | "replace"; previousAccountId: string | null; nextAccountId: string | null; staging: string | null; profileDir: string;
  run(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }>;
}
export interface AuthManagerOptions {
  storage: AuthStorage; spawn: Spawn; inherited: Record<string, string | undefined>; appRuntime: string;
  locate(provider: Provider, signal?: AbortSignal): Promise<{ command: string; path: string; promptSuggestion?: string } | null>;
  adapters?: Record<Provider, ProviderAuth>; newId?: () => string; statusTimeoutMs?: number; hookLinkTimeoutMs?: number;
  onChange?(state: AuthState, revision: number): void; onPrompt?(prompt: AuthPrompt): void;
  // Closes the provider's doan-account conversation runs for a sign-out or replacement the user chose to stop them for.
  stopRuns?(provider: Provider): Promise<void>; drainTimeoutMs?: number;
  // Stops the provider's MCP connector work at every sign-in or sign-out write. That work may hold no lease (a pending
  // Codex logout runs in a temporary CODEX_HOME), so the drain would not reach it.
  stopMcp?(provider: Provider): Promise<void>;
  // Never fails the sign-out or replacement it runs in: a failed logout is the step's own pending record.
  mcpLogout?(provider: Provider, request: McpLogoutRequest): Promise<{ failed: string[] }>;
  // The outer fence (profileFencedCommand) for Claude's MCP logout commands and every process covered by fencedEverywhere: `claude
  // mcp list` starts the servers .claude.json names, which a fenced agent can write.
  // Without it only Windows runs these unfenced (fenceGate.ts); on macOS they are refused.
  fence?: { userData: string; exec?: string };
  // The platform whose fence rule applies, PLATFORM by default; tests that run providers unfenced on macOS pass win32.
  fenceRule?: Platform;
  platform?: Platform;
}
export interface WriteOptions { stop?: boolean }
interface Run { code: number | null; stdout: string; stderr: string }
const OUTPUT_LIMIT = 1024 * 1024;
export const QUIT_WAIT_MS = 5000;
const ACP_OPEN_MS = 60_000;
const LINK_POLL_MS = 100;
// The CLI launches the browser right after printing its link, so no accepted hook link this long after it means the CLI
// does not behave as `claudeLink` expects.
const HOOK_LINK_MS = 10_000;
const LINK_DIR_PREFIX = "doan-auth-link-";
// A running login's directory is minutes old at most; the margin keeps one that is still in use.
const STALE_TEMP_DIR_MS = 60 * 60 * 1000;
// An ACP run answers a cancel within 5 s before its group is stopped (acpRunner); SIGKILL follows 500 ms after SIGTERM.
const DRAIN_MS = 15_000;
const IDENTITY_MS = 5000;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const tail = (text: string) => text.trim().slice(-2000) || undefined;
class Cancelled extends Error {}
class Failure extends Error { constructor(readonly code: "sign_in_failed" | "storage_failed", detail?: string) { super(detail ?? code); } }
// A failed ACP exchange is logged in Doan's own words only: server messages, RPC errors and exception lines can hold the
// sign-in link, account and tokens. The full detail stays in the in-memory outcome only.
class ServerError extends Error { constructor(detail: string, readonly reason: string) { super(detail); } }
class UnexpectedServer extends Error {}
// An account lookup's failure in Doan's own words: never a reply body, a token or a provider message.
class LookupFailure extends Error {}
type Found = { email: string } | null;
const exchangeReason = (error: unknown) => error instanceof ServerError ? error.reason : "the server could not be started";

export class AuthManager {
  private states = new Map<Provider, AuthState>();
  private revision = 0;
  // One sign-in or sign-out write across all providers at a time.
  private writer: string | null = null;
  private processes = new Map<string, Set<AuthProcess>>();
  // Stop requests outlive process registration: exec honours one that arrived before its spawn.
  private stopRequests = new Set<string>();
  private locating = new Map<string, AbortController>();
  private lookups = new Map<string, AbortController>();
  private checks = new Map<Provider, { attemptId: string; done: Promise<unknown> }>();
  private holds = new Map<Provider, number>();
  // Providers whose committed replacement is still running its MCP step; they admit no lease meanwhile.
  private settlings = new Set<Provider>();
  private runs = new Map<Provider, number>();
  private conversations = new Map<Provider, number>();
  private queues = new Map<Provider, Promise<void>>();
  // The sign-in link of each ACP sign-in attempt; a pasted callback address must answer this one.
  private links = new Map<string, SignInLink>();
  private pending = new Set<Promise<unknown>>();
  private closed = false;
  private readonly adapters: Record<Provider, ProviderAuth>;
  private readonly newId: () => string;
  private get platform(): Platform { return this.options.platform ?? PLATFORM; }
  private get delimiter(): string { return pathFor(this.platform).delimiter; }
  private ownedScript(script: { name: string; script: string }): string { return this.options.storage.ownedScript(script.name, script.script); }
  constructor(private readonly options: AuthManagerOptions) {
    this.adapters = options.adapters ?? PROVIDER_AUTH; this.newId = options.newId ?? randomUUID;
    for (const provider of PROVIDERS) this.states.set(provider, initialAuthState(provider, null));
  }

  // Throws on unreadable metadata rather than treating it as empty: a later save would erase every connection.
  async load(): Promise<void> {
    const { accounts, signOutFailed = [] } = this.options.storage.readMetadata();
    for (const provider of PROVIDERS) {
      const stored = accounts.find(a => a.provider === provider) ?? null;
      this.states.set(provider, initialAuthState(provider, stored, signOutFailed.includes(provider)));
      await this.recover(provider, stored !== null);
    }
    let pending: CleanupRecord[] = [];
    try { pending = this.options.storage.pendingCleanup(); } catch (error) { console.error("doan: pending profile cleanups could not be read", message(error)); }
    if (pending.length) void this.track(this.sweep(pending));
  }
  state(provider: Provider): AuthState { return this.states.get(provider)!; }
  // A committed replacement still running its MCP step: connected in state, but admitting no lease yet.
  settling(provider: Provider): boolean { return this.settlings.has(provider); }
  status(provider: Provider, facts: ToolFacts): AuthStatusDto { return settlingStatus(authStatus(this.state(provider), facts, this.revision), this.settling(provider)); }

  async check(provider: Provider): Promise<CheckStarted> {
    const attemptId = this.newId();
    const result = this.closed ? this.refuse(provider, "busy") : this.apply(provider, { type: "check", attemptId });
    if (!result.ok) return result;
    let outcome: CheckOutcome = "replaced";
    const done = this.track((async () => {
      let checked: CheckResult, lost: string | null = null, found: Found = null;
      const identity = this.adapters[provider].identity;
      try {
        await this.hold(provider);
        try {
          checked = await this.statusRun(provider, attemptId);
          if (checked.status === "connected" && identity === "codex-app-server") found = await this.lookup(provider, attemptId, this.profileOf(provider));
          // Antigravity's token file exists only while held.
          else if (checked.status === "connected" && identity === "profile-token") found = this.tokenEmail(provider, this.profileOf(provider));
        } finally { lost = await this.drop(provider); }
      } catch (error) { checked = { status: "failed", code: "check_failed", detail: message(error) }; }
      try {
        // A failed Codex lookup keeps the email already shown.
        if (identity && checked.status === "connected") checked = { ...checked, account: withIdentity(checked.account, found, identity === "codex-app-server" ? this.state(provider).connection?.account ?? null : null) };
        // Judged before applying: a kept failed sign-out would hide this check's own failure in the new state.
        const verdict = checkVerdict(this.state(provider), checked);
        if (this.apply(provider, { type: "checked", attemptId, result: checked }).ok) outcome = verdict;
        // After the result: the status ran on the refreshed copy that just failed to reach the vault.
        if (lost !== null) { this.apply(provider, { type: "writeBackFailed", detail: lost }); if (outcome === "ok") outcome = "storage_failed"; }
      } finally {
        this.stopRequests.delete(attemptId);
        if (this.checks.get(provider)?.attemptId === attemptId) this.checks.delete(provider);
      }
      return this.state(provider);
    })());
    this.checks.set(provider, { attemptId, done });
    return { ok: true, attemptId, done, outcome: done.then(() => outcome, () => outcome) };
  }

  // Resolves when the provider's running check, if any, has applied its result.
  async checked(provider: Provider): Promise<void> { await this.checks.get(provider)?.done.catch(() => {}); }

  // A replacement with running conversations needs stop: the attempt then closes them and waits for their groups.
  async signIn(provider: Provider, owner: number, options: WriteOptions = {}): Promise<Started> {
    if (this.closed || this.writer) return this.refuse(provider, "busy");
    if (this.running(provider) && !options.stop) return this.refuse(provider, "stop_required");
    const attemptId = this.newId();
    const result = this.apply(provider, { type: "signIn", attemptId, owner });
    if (!result.ok) return result;
    this.writer = attemptId;
    const check = this.replaceCheck(provider);
    const done = this.track((async () => {
      try {
        await check;
        if (this.options.stopMcp) await this.stopMcp(provider);
        if ((options.stop || this.leased(provider)) && !await this.drain(provider, attemptId)) {
          // Nothing was touched: the previous login stays as it was, still used by the run that did not stop.
          this.apply(provider, this.cancelled(provider, attemptId) ? { type: "settled", attemptId, kept: true }
            : { type: "signedIn", attemptId, result: { status: "failed", code: "sign_in_failed", detail: "running conversations did not stop" }, kept: true });
          return this.state(provider);
        }
        const previous = this.state(provider).connection;
        // A login that logs the profile out first would destroy the stored login before the user approves anything,
        // so its replacement signs in to a fresh profile that becomes the connection's only on success.
        const staged = this.adapters[provider].loginClears && previous ? `${provider}-${this.newId()}` : null;
        const touch = { live: false };
        let outcome: SignInResult | null, recorded = false;
        try {
          // Recorded before the profile exists, so a crash at any later point leaves a cleanup the next start finishes.
          if (staged) await this.storageStep(() => this.options.storage.markCleanup(provider, staged));
          recorded = true;
          outcome = { status: "stored", connection: await this.signInFlow(provider, attemptId, owner, touch, staged ?? this.profileOf(provider)) };
        }
        catch (error) {
          // An unrecorded stage was never created: cleaning it would create the directory it must not leave behind.
          if (recorded) await this.discard(provider, attemptId, previous !== null, staged);
          outcome = error instanceof Cancelled || this.cancelled(provider, attemptId) ? null
            : { status: "failed", code: error instanceof Failure ? error.code : "sign_in_failed", detail: message(error) };
        }
        // After the commit (an unfinished replacement keeps MCP registrations) and before retiring the old profile, where
        // logouts run. Nothing is admitted meanwhile: a run could use the old account's tokens (POSTMORTEM 2026-10-29).
        const settle = previous !== null && outcome?.status === "stored" && this.options.mcpLogout !== undefined;
        if (settle) this.settlings.add(provider);
        this.apply(provider, outcome ? { type: "signedIn", attemptId, result: outcome, kept: !touch.live } : { type: "settled", attemptId, kept: !touch.live });
        if (settle && outcome?.status === "stored") {
          try {
            await this.mcpStep(provider, attemptId, previous.profile, { kind: "replace", previousAccountId: previous.account.id, nextAccountId: outcome.connection.account.id, staging: staged && this.options.storage.profileDir(provider, staged) });
          } finally {
            this.settlings.delete(provider);
            // Admission reopened without a state change: published as one, so readers (MCP Connectors) look again.
            this.revision += 1;
            this.options.onChange?.(this.state(provider), this.revision);
          }
        }
        if (staged && previous && outcome?.status === "stored") await this.retire(provider, attemptId, previous.profile);
      } finally { if (this.writer === attemptId) this.writer = null; this.stopRequests.delete(attemptId); this.links.delete(attemptId); }
      return this.state(provider);
    })());
    return { ok: true, attemptId, done };
  }

  async cancel(provider: Provider, attemptId: string, owner: number): Promise<AuthTransition> {
    const result = this.apply(provider, { type: "cancel", attemptId, owner });
    if (result.ok) this.stop(attemptId);
    return result;
  }
  // ACP sign-ins (Antigravity) return to the server's loopback listener. When the browser cannot reach it, the user
  // pastes the address the browser ended on and main delivers it to that listener, for this attempt's link only.
  submitCode(provider: Provider, attemptId: string, owner: number, code: string): { ok: true } | { ok: false; reason: AuthRejection } {
    const attempt = this.state(provider).attempt;
    if (!attempt || attempt.id !== attemptId || attempt.kind !== "signIn" || attempt.cancelled) return { ok: false, reason: "stale" };
    if (attempt.owner !== owner) return { ok: false, reason: "not_owner" };
    const link = this.links.get(attemptId);
    const url = link && code.length <= 16384 ? callbackAddress(link, code) : null;
    if (!url) return { ok: false, reason: "invalid" };
    // A failed delivery leaves the attempt waiting; the user can paste again or cancel.
    void forwardCallback(url).catch(error => console.error(`doan: ${provider} sign-in callback was not delivered`, message(error)));
    return { ok: true };
  }
  // A run's completed request is the verification for providers whose status check costs a request (Copilot). The
  // account comes from the run's working copy, which the lease writes back next; reading it sends no request.
  confirm(provider: Provider, connectionId: string): void {
    const read = this.adapters[provider].parseStatus({ code: 0, stdout: "", stderr: "", profileDir: this.options.storage.profileDir(provider, this.profileOf(provider)) });
    if (read.status === "connected") this.apply(provider, { type: "runConfirmed", connectionId, account: read.account });
  }
  async ownerClosed(owner: number): Promise<void> {
    for (const provider of PROVIDERS) {
      const attempt = this.state(provider).attempt;
      this.apply(provider, { type: "ownerClosed", owner });
      // Also when already cancelled: a process spawned or lingering after the first request is still the attempt's.
      if (attempt?.kind === "signIn" && attempt.owner === owner) this.stop(attempt.id);
    }
  }

  async signOut(provider: Provider, options: WriteOptions = {}): Promise<Started> {
    if (this.closed || this.writer) return this.refuse(provider, "busy");
    const attemptId = this.newId();
    const result = this.apply(provider, { type: "signOut", attemptId, running: this.running(provider), stop: options.stop === true });
    if (!result.ok) return result;
    this.writer = attemptId;
    const check = this.replaceCheck(provider);
    const done = this.track((async () => {
      try {
        await check;
        if (this.options.stopMcp) await this.stopMcp(provider);
        let removed: { status: "removed" } | { status: "failed"; detail?: string };
        try {
          if ((options.stop || this.leased(provider)) && !await this.drain(provider, attemptId)) throw new Error("running conversations did not stop");
          await this.signOutFlow(provider, attemptId); removed = { status: "removed" };
        } catch (error) {
          removed = { status: "failed", detail: message(error) };
          // Persisted so a restart does not unblock runs on credentials that may still be there.
          try {
            const metadata = this.options.storage.readMetadata(), stored = metadata.accounts.find(a => a.provider === provider);
            if (stored) this.options.storage.writeMetadata(replaceAccount(metadata, provider, stored, true));
          } catch (failure) { console.error(`doan: ${provider} sign-out failure could not be recorded`, message(failure)); }
        }
        this.apply(provider, { type: "signedOut", attemptId, result: removed });
      } finally { if (this.writer === attemptId) this.writer = null; }
      return this.state(provider);
    })());
    return { ok: true, attemptId, done };
  }

  // listing, mcp and usage hold the profile like a run but are not conversations: a sign-out or replacement stops them
  // (stopRuns) without stop_required.
  async acquire(provider: Provider, use: "run" | "listing" | "mcp" | "usage" = "run"): Promise<Lease> {
    this.admit(provider);
    const { command, env: launched, profileDir, promptSuggestion } = await this.launch(provider);
    // agy starts its own sign-in through `open` when its token is unusable; the shim records that instead (acpRunner).
    const shim = provider === "antigravity" ? this.ownedScript(agyOpen(this.platform)) : null;
    if (shim?.includes(this.delimiter)) throw new Error("browser_hook_unusable");
    const env = shim ? { ...launched, PATH: `${dirname(shim)}${this.delimiter}${launched.PATH}` } : launched;
    // A sign-in or sign-out may have started while the CLI was being located.
    this.admit(provider);
    // quiet: a conversation run whose turn ended while its background work goes on. A sign-out or replacement stops it
    // without asking (stopRuns), as it stops a list read, and still waits for its lease.
    let quiet = false;
    const counts = (delta: number) => {
      this.runs.set(provider, (this.runs.get(provider) ?? 0) + delta);
      if (use === "run" && !quiet) this.conversations.set(provider, (this.conversations.get(provider) ?? 0) + delta);
    };
    counts(1);
    try { await this.hold(provider); } catch (error) { counts(-1); throw error; }
    let released = false;
    return { command, env, profileDir, ...(promptSuggestion === undefined ? {} : { promptSuggestion }), quiet: (on: boolean) => {
      if (released || use !== "run" || on === quiet) return;
      quiet = on; this.conversations.set(provider, (this.conversations.get(provider) ?? 0) + (on ? -1 : 1));
    }, release: async () => {
      if (released) return false;
      released = true;
      // The run counts until its write-back lands, so a sign-out cannot delete a vault the write-back recreates.
      try { const lost = await this.drop(provider); this.lost(provider, lost); return lost !== null; } finally { counts(-1); }
    } };
  }

  private admit(provider: Provider): void {
    const state = this.state(provider);
    const refusal = this.closed || (state.attempt && state.attempt.kind !== "check") || this.settlings.has(provider) ? "busy"
      : state.error?.code === "sign_out_failed" ? "sign_out_failed" : !state.connection ? "not_connected"
      : state.error?.code === "account_mismatch" ? "account_mismatch" : state.expired ? "reauth_required"
      : !state.verified && !(this.adapters[provider].verifyByRun && !state.error) ? "unverified" : null;
    if (refusal) throw new Error(refusal);
  }

  // Cancels sign-ins, stops checks and waits for owned processes; sign-outs finish because they are short local writes.
  async quit(): Promise<void> {
    this.closed = true;
    for (const provider of PROVIDERS) {
      const attempt = this.state(provider).attempt;
      if (attempt?.kind === "signIn" && attempt.owner !== null) await this.cancel(provider, attempt.id, attempt.owner);
      else if (attempt?.kind === "check") this.stop(attempt.id);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.allSettled([...this.pending]), new Promise(resolve => { timer = setTimeout(resolve, QUIT_WAIT_MS); timer.unref(); })]);
    clearTimeout(timer);
    for (const provider of PROVIDERS) if ((this.holds.get(provider) ?? 0) > 0) { this.holds.set(provider, 1); await this.drop(provider); }
  }

  // touch.live turns true once the attempt may have changed the login the stored connection uses; until then a
  // cancel or failure leaves that connection exactly as it was.
  private async signInFlow(provider: Provider, attemptId: string, owner: number, touch: { live: boolean }, profile: string): Promise<AccountConnection> {
    const auth = this.adapters[provider], current = this.profileOf(provider), live = profile === current;
    this.prepareAntigravityState(provider, profile);
    // A login starts from no working copy so a failed or cancelled replacement cannot leave the old one exposed.
    if (auth.vault) await this.storageStep(() => this.options.storage.scrub(provider, auth.vault!));
    if (auth.acpAuth) await this.acpSignIn(provider, attemptId, owner);
    else {
      const seen = new Set<string>();
      const show = (url: string) => {
        if (this.stopRequests.has(attemptId) || this.cancelled(provider, attemptId) || seen.has(url)) return;
        seen.add(url); this.options.onPrompt?.({ provider, attemptId, owner, url });
      };
      let accepted = false, missing = false, deadline: ReturnType<typeof setTimeout> | undefined;
      const hooked = auth.hookLink ? hookLinks(join(this.options.storage.root, "tmp"), raw => {
        const url = auth.hookLink!(raw);
        if (!url) { console.error(`doan: ${provider} sign-in ignored a browser-hook link it does not accept: ${describeLink(raw)}`); return; }
        accepted = true; clearTimeout(deadline); show(url);
      }) : null;
      let login: Run;
      if (auth.loginClears && live) touch.live = true;
      try {
        login = await this.exec(provider, attemptId, auth.login, null, profile, text => {
          const printed = (text.match(/https?:\/\/[^\s"'<>]+/g) ?? []).map(found => found.replace(/[.,;:!?)\]]+$/, ""));
          if (!hooked) {
            // Sentence punctuation after a printed URL is not part of it.
            for (const url of printed) show(url);
          } else if (printed.length && !accepted && deadline === undefined) {
            // Armed by the printed link, not the process start: a slow CLI start is not a missing hook link.
            deadline = setTimeout(() => {
              missing = true;
              console.error(`doan: ${provider} sign-in printed a link but its browser hook received no acceptable link within ${this.options.hookLinkTimeoutMs ?? HOOK_LINK_MS} ms`);
              this.stop(attemptId);
            }, this.options.hookLinkTimeoutMs ?? HOOK_LINK_MS);
          }
        }, hooked?.env);
      } finally { clearTimeout(deadline); hooked?.close(); }
      // A keychain login stores its credential into the live profile when it succeeds; before that, Claude keeps
      // (or on a refused login restores) the previous one. Vault providers log in on a scrubbed working copy.
      if (!auth.vault && live && login.code === 0) touch.live = true;
      if (this.cancelled(provider, attemptId)) throw new Cancelled();
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- the link timer sets this during the login
      if (missing) throw new Failure("sign_in_failed", "no browser-hook link was accepted");
      if (login.code !== 0) throw new Failure("sign_in_failed", tail(login.stderr) ?? tail(login.stdout));
    }
    if (this.cancelled(provider, attemptId)) throw new Cancelled();
    const checked = await this.statusRun(provider, attemptId, profile, true);
    if (this.cancelled(provider, attemptId)) throw new Cancelled();
    if (checked.status !== "connected") throw new Failure("sign_in_failed", `status after login: ${checked.status}`);
    let account = checked.account;
    if (auth.identity) {
      // Before the seal and scrub (the token file goes with them) and before the commit, after which nothing may fail.
      // previous is null: a replacement never shows the replaced account's email.
      const found = auth.identity === "profile-token" ? this.tokenEmail(provider, profile) : await this.lookup(provider, attemptId, profile);
      account = withIdentity(account, found, null);
      if (this.cancelled(provider, attemptId)) throw new Cancelled();
    }
    const storage = this.options.storage;
    let sealed: Buffer | null = null;
    // The working copy goes before the commit: after the vault and metadata name the new login nothing may fail and
    // hand the previous connection back over it.
    if (auth.vault) await this.storageStep(async () => { sealed = await storage.seal(provider, auth.vault!); storage.scrub(provider, auth.vault!); });
    else if (await this.storageStep(() => storage.removePlaintext(provider, auth.plaintext, profile))) throw new Failure("storage_failed", "provider wrote a plaintext credential file");
    const connection: AccountConnection = { provider, connectionId: this.newId(), profile, account };
    // Last cancellation point: from the vault and metadata writes to the signedIn transition only microtasks run, so
    // no cancel or window-close event can land between a persisted connection and its state.
    if (this.cancelled(provider, attemptId)) throw new Cancelled();
    await this.storageStep(() => {
      const previous = sealed && storage.sealedVault(provider);
      // A staged login replaces the stored connection's profile, which then waits for its logout like a staged one.
      const replaced = !live && this.state(provider).connection ? current : null;
      if (replaced) storage.markCleanup(provider, replaced);
      if (sealed) storage.storeSealed(provider, sealed);
      try { storage.writeMetadata(replaceAccount(storage.readMetadata(), provider, connection, false)); }
      catch (error) {
        // The stored connection must keep the credential it was verified with.
        if (sealed) { try { storage.storeSealed(provider, previous); } catch (restore) { touch.live = true; console.error(`doan: ${provider} previous credential could not be restored`, message(restore)); } }
        if (replaced) { try { storage.clearCleanup(replaced); } catch (clear) { console.error(`doan: ${provider} cleanup record could not be cleared`, message(clear)); } }
        throw error;
      }
    });
    // Committed: a record left behind names the live profile, which cleanup never touches.
    if (!live) { try { storage.clearCleanup(profile); } catch (error) { console.error(`doan: ${provider} cleanup record could not be cleared`, message(error)); } }
    return connection;
  }

  // Without a stored connection everything the attempt left is an orphan; with one, the vault stays the live profile.
  // A staged profile is an orphan either way, and only it is touched.
  private async discard(provider: Provider, attemptId: string, hadConnection: boolean, staged: string | null): Promise<void> {
    const auth = this.adapters[provider], storage = this.options.storage;
    try {
      if (auth.vault) { storage.scrub(provider, auth.vault); if (!hadConnection) storage.removeVault(provider); return; }
      // Cleanup is not the stopped work: a cancelled login may already have written its keychain item.
      this.stopRequests.delete(attemptId);
      if (staged) { await this.cleanProfile(provider, attemptId, staged); return; }
      storage.removePlaintext(provider, auth.plaintext, this.profileOf(provider));
      if (!hadConnection && auth.logout) await this.exec(provider, attemptId, auth.logout, this.options.statusTimeoutMs ?? 20_000);
    } catch (error) { console.error(`doan: ${provider} sign-in cleanup failed`, message(error)); }
  }
  // The replaced profile's login (still valid until now) is logged out, which revokes it, and the directory goes
  // with it.
  private async retire(provider: Provider, attemptId: string, profile: string): Promise<void> { await this.cleanProfile(provider, attemptId, profile); }
  // A profile no stored connection owns goes, with its cleanup record, only after its logout succeeded; otherwise both
  // stay so a later start can retry instead of leaving a keychain item no directory leads to.
  private async cleanProfile(provider: Provider, attemptId: string, profile: string): Promise<boolean> {
    const auth = this.adapters[provider], storage = this.options.storage;
    try {
      storage.removePlaintext(provider, auth.plaintext, profile);
      if (auth.logout) {
        const logout = await this.exec(provider, attemptId, auth.logout, this.options.statusTimeoutMs ?? 20_000, profile);
        if (logout.code !== 0) throw new Error(`logout exited ${logout.code}: ${tail(logout.stderr) ?? ""}`);
      }
      storage.removeProfile(provider, profile);
      storage.clearCleanup(profile);
      return true;
    } catch (error) { console.error(`doan: ${provider} profile ${profile} could not be cleaned up`, message(error)); return false; }
  }
  // Cleanups a previous run left: one at a time in the write slot, so no sign-in shares a profile being logged out.
  // A busy slot leaves the rest for the next start.
  private async sweep(records: CleanupRecord[]): Promise<void> {
    for (const record of records) {
      if (this.closed || this.writer) return;
      // Only a stored connection makes a profile live; a signed-out provider's own name is just another leftover.
      if (record.profile === this.state(record.provider).connection?.profile) continue;
      const id = this.newId();
      this.writer = id;
      try { await this.cleanProfile(record.provider, id, record.profile); } finally { if (this.writer === id) this.writer = null; }
    }
  }

  private async signOutFlow(provider: Provider, attemptId: string): Promise<void> {
    const auth = this.adapters[provider], storage = this.options.storage;
    // Before the provider logout: Codex keeps MCP tokens in keychain entries its logout does not clear.
    const connection = this.state(provider).connection;
    if (connection) await this.mcpStep(provider, attemptId, connection.profile, { kind: "signOut", previousAccountId: connection.account.id, nextAccountId: null, staging: null });
    // The server's own logout clears its stored token. doan's copy goes either way, and only the fresh status below decides.
    if (auth.acpAuth && auth.vault) await this.acpLogout(provider, attemptId);
    // The plaintext goes even when the vault copy cannot be removed (ARCHITECTURE §7 'Storage' 'Working copies').
    if (auth.vault) { try { storage.removeVault(provider); } finally { storage.scrub(provider, auth.vault); } }
    else if (auth.logout) {
      const logout = await this.exec(provider, attemptId, auth.logout, this.options.statusTimeoutMs ?? 20_000);
      if (logout.code !== 0) throw new Error(`logout exited ${logout.code}: ${tail(logout.stderr) ?? ""}`);
    }
    storage.removePlaintext(provider, auth.plaintext, this.profileOf(provider));
    // A deleted file proves nothing until a fresh provider process reports the profile signed out.
    const checked = await this.statusRun(provider, attemptId);
    if (checked.status !== "disconnected" && checked.status !== "expired") throw new Error(`profile still reports ${checked.status}`);
    storage.writeMetadata(replaceAccount(storage.readMetadata(), provider, null, false));
  }

  private async stopMcp(provider: Provider): Promise<void> {
    if (!this.options.stopMcp) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopped = this.options.stopMcp(provider).catch(error => console.error(`doan: ${provider} MCP work could not be stopped`, message(error)));
    await Promise.race([stopped, new Promise(resolve => { timer = setTimeout(resolve, this.options.drainTimeoutMs ?? DRAIN_MS); timer.unref(); })]);
    clearTimeout(timer);
  }

  private async mcpStep(provider: Provider, attemptId: string, profile: string, request: Omit<McpLogoutRequest, "run" | "profileDir">): Promise<void> {
    if (!this.options.mcpLogout) return;
    const run = (args: string[]) => this.exec(provider, attemptId, args, this.options.statusTimeoutMs ?? 20_000, profile, undefined, undefined, provider === "claude");
    try { await this.options.mcpLogout(provider, { ...request, profileDir: this.options.storage.profileDir(provider, profile), run }); }
    catch (error) { console.error(`doan: ${provider} MCP logout step failed`, message(error)); }
  }

  // The runs were asked to stop; each lease goes only when its process group is gone and its write-back landed. The
  // lease count, not stopRuns settling, ends the wait, so a close that never settles still meets the deadline.
  private async drain(provider: Provider, attemptId: string): Promise<boolean> {
    const deadline = Date.now() + (this.options.drainTimeoutMs ?? DRAIN_MS);
    if (this.leased(provider)) {
      void (async () => { await this.options.stopRuns?.(provider); })().catch(error => console.error(`doan: ${provider} runs could not be stopped`, message(error)));
    }
    while (this.leased(provider)) {
      if (this.stopRequests.has(attemptId) || Date.now() >= deadline) return false;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return true;
  }

  // afterLogin: a status that does not confirm a login that just exited 0 is logged, since the sign-in then removes it.
  private async statusRun(provider: Provider, attemptId: string, profile = this.profileOf(provider), afterLogin = false): Promise<CheckResult> {
    const run = this.adapters[provider].acpAuth ? await this.acpStatus(provider, attemptId) : await this.exec(provider, attemptId, this.adapters[provider].status, this.options.statusTimeoutMs ?? 20_000, profile);
    const result = this.adapters[provider].parseStatus({ ...run, profileDir: this.options.storage.profileDir(provider, profile) });
    if (afterLogin && result.status !== "connected") console.error(`doan: ${provider} sign-in status after login: ${result.status} ${describeStatusRun(run)}`);
    return result;
  }

  private async acpSignIn(provider: Provider, attemptId: string, owner: number): Promise<void> {
    const method = this.adapters[provider].acpAuth!.method;
    try {
      await this.acpExec(provider, attemptId, null, link => {
        if (this.stopRequests.has(attemptId) || this.cancelled(provider, attemptId) || this.links.get(attemptId)?.url === link.url) return false;
        this.links.set(attemptId, link); this.options.onPrompt?.({ provider, attemptId, owner, url: link.url });
        return false;
      }, "authenticate", { methodId: method });
    } catch (error) {
      if (error instanceof Cancelled || this.cancelled(provider, attemptId)) throw new Cancelled();
      if (error instanceof Failure) throw error;
      console.error(`doan: ${provider} sign-in failed: ${exchangeReason(error)}`);
      throw new Failure("sign_in_failed", message(error));
    }
  }
  // authenticate with a stored token returns at once (refreshing it if needed); without a usable one the server starts
  // a new browser sign-in instead, which this check stops and reports as signed out (exit 2).
  private async acpStatus(provider: Provider, attemptId: string): Promise<Run> {
    let asked = false;
    try {
      await this.acpExec(provider, attemptId, this.options.statusTimeoutMs ?? 20_000, () => { asked = true; return true; },
        "authenticate", { methodId: this.adapters[provider].acpAuth!.method });
      return { code: 0, stdout: "", stderr: "" };
    } catch (error) {
      if (error instanceof Cancelled || error instanceof Failure) throw error;
      // Windows timed runs look remote to agy (acpEnv), so a missing login comes back as this refusal instead of a browser.
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- the status callback sets this during the exchange
      if (!asked && error instanceof ServerError && /No browser is available here/i.test(error.message)) {
        console.error(`doan: ${provider} status check found no usable login: the server could not open a browser for a new sign-in`);
        return { code: 2, stdout: "", stderr: "" };
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- the status callback sets this during the exchange
      console.error(`doan: ${provider} status check ${asked ? "found no usable login: the server asked for a new browser sign-in" : `failed: ${exchangeReason(error)}`}`);
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- the status callback sets this during the exchange
      return { code: asked ? 2 : 1, stdout: "", stderr: message(error) };
    }
  }
  private async acpLogout(provider: Provider, attemptId: string): Promise<void> {
    // A stored login that cannot be put in the profile (an unreadable vault) leaves no token to log out with; Doan's
    // copy still goes, and the status check decides.
    try { await this.hold(provider); }
    catch (error) { console.error(`doan: ${provider} server logout skipped; removing Doan's copy: the stored login could not be prepared`, message(error)); return; }
    try {
      await this.acpExec(provider, attemptId, this.options.statusTimeoutMs ?? 20_000, () => true, "logout", {});
    } catch (error) { console.error(`doan: ${provider} server logout failed; removing Doan's copy: ${exchangeReason(error)}`); }
    // In the queue like every hold and drop, but not drop(): absorbing the logged-out copy would write it back to the
    // vault, and signOutFlow removes both right after.
    finally { await this.serial(provider, async () => { this.holds.set(provider, Math.max(0, (this.holds.get(provider) ?? 1) - 1)); }); }
  }
  private async acpOpen(provider: Provider, acp: AcpConnection): Promise<void> {
    const expected = this.adapters[provider].acpAuth!;
    const init = await acp.request("initialize", { protocolVersion: ACP_PROTOCOL_VERSION, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "doan", version: "0.1.0" } }, ACP_OPEN_MS);
    if (!acceptsAcpServer(init, expected)) throw new UnexpectedServer("unexpected ACP server");
  }
  // One ACP exchange after its checked initialize; settles only after its process group is gone. onLink returns true to
  // stop the server. timeoutMs starts at the initialize answer.
  private async acpExec(provider: Provider, attemptId: string, timeoutMs: number | null, onLink: (link: SignInLink) => boolean, method: string, params: unknown): Promise<unknown> {
    const { command, env, profileDir } = await this.launch(provider, attemptId);
    if (this.stopRequests.has(attemptId)) throw new Cancelled();
    const adapter = this.adapters[provider];
    const shim = this.ownedScript(agyOpen(this.platform));
    if (shim.includes(this.delimiter)) throw new Error("browser_hook_unusable");
    const hooked = hookLinks(join(this.options.storage.root, "tmp"), raw => {
      const link = signInLink(raw);
      if (link && onLink(link)) child.stop();
    });
    const acpArgs = [...adapter.args, ...adapter.acp!.args];
    const launch = this.options.fence ? profileFencedCommand(provider, { ...this.options.fence, authLink: hooked.file }, profileDir, command, acpArgs)
      : fenceMissing(this.options.fence, this.options.fenceRule) ? null : { command, args: acpArgs };
    if (!launch) { hooked.close(); throw new Error("the fence could not be built"); }
    let child: AuthProcess;
    try { child = this.options.spawn(launch.command, launch.args, { cwd: profileDir, env: { ...env, ...hooked.env, ...acpEnv(this.platform, dirname(shim), env.PATH ?? "", timeoutMs !== null) }, input: true }); }
    catch (error) { hooked.close(); throw error; }
    const owned = this.processes.get(attemptId) ?? new Set();
    owned.add(child); this.processes.set(attemptId, owned);
    if (this.stopRequests.has(attemptId)) child.stop();
    let failure = "", protocol = "", stage = "initialize", stopped = false, exited = false, exitCode: number | null = null;
    // protocol details are acp.ts's own fixed sentences, never server text.
    const acp = new AcpConnection(line => { if (!child.write) throw new Error("process_exited"); child.write(line); },
      (_params, id) => acp.respond(id, { outcome: { outcome: "cancelled" } }), () => {}, detail => { failure = protocol = detail; child.stop(); });
    let timer: ReturnType<typeof setTimeout> | undefined;
    void child.exit.then(code => { exited = true; exitCode = code; clearTimeout(timer); acp.clearDeadlines(); child.stop(); });
    void child.gone.then(() => acp.close());
    child.onOutput((text, stream) => { if (stream !== "stderr") acp.receive(text); });
    const exchange = async () => {
      await this.acpOpen(provider, acp);
      if (exited) throw new Error("the ACP server exited");
      stage = method;
      if (timeoutMs !== null) timer = setTimeout(() => { stopped = true; failure ||= `the server was stopped after ${timeoutMs} ms without an answer`; acp.close(); child.stop(); }, timeoutMs);
      return acp.request(method, params, null);
    };
    const reason = (error: unknown) => {
      if (stopped) return `the server was stopped after ${timeoutMs} ms without an answer`;
      if (protocol) return `the server broke the ACP protocol (${protocol})`;
      if (error instanceof UnexpectedServer) { const expected = this.adapters[provider].acpAuth!; return `the server is not ${expected.agent}`; }
      if (error instanceof AcpError && typeof error.code === "number") return `the server refused ${stage} (code ${Number.isSafeInteger(error.code) ? error.code : "not an integer"})`;
      if (error instanceof AcpError && error.message === `${stage} timed out`) return `the server did not answer ${stage} within ${ACP_OPEN_MS} ms`;
      if (exited) return `the server exited (code ${exitCode})`;
      return "the exchange failed";
    };
    let result: unknown, refused: { detail: string; reason: string } | undefined;
    try { result = await exchange(); }
    catch (error) { refused = { detail: failure || message(error), reason: reason(error) }; }
    finally {
      clearTimeout(timer); acp.close(); child.stop(); await child.gone; hooked.close();
      owned.delete(child); if (!owned.size) this.processes.delete(attemptId);
    }
    if (this.stopRequests.has(attemptId)) throw new Cancelled();
    if (refused) throw new ServerError(refused.detail, refused.reason);
    return result;
  }

  // Never throws and never changes the result it adds to: every failure is "no email", logged in Doan's words only.
  // The budget and the attempt's stop share one abort, so a cancel, replacement or quit ends the lookup at once.
  private async lookup(provider: Provider, attemptId: string, profile: string): Promise<Found> {
    const controller = new AbortController();
    this.lookups.set(attemptId, controller);
    if (this.stopRequests.has(attemptId)) controller.abort();
    let late = false, timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => timer ??= setTimeout(() => { late = true; controller.abort(); }, IDENTITY_MS);
    try {
      const email = await this.codexEmail(provider, attemptId, profile, controller.signal, arm);
      if (email) return { email };
      throw new LookupFailure("the answer had no account email");
    } catch (error) {
      if (!this.stopRequests.has(attemptId)) {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- the identity timer sets this when it aborts the lookup
        console.error(`doan: ${provider} account lookup failed: ${late ? `no answer within ${IDENTITY_MS} ms` : error instanceof LookupFailure ? error.message : "the request could not be completed"}`);
      }
      return null;
    } finally { clearTimeout(timer); if (this.lookups.get(attemptId) === controller) this.lookups.delete(attemptId); }
  }
  // account/read from a short app-server with a Codex conversation's store and handshake (AcpConnection refuses Codex
  // messages). arm starts the budget once the CLI is located, so the login-shell probe is not counted.
  private async codexEmail(provider: Provider, attemptId: string, profile: string, signal: AbortSignal, arm: () => ReturnType<typeof setTimeout>): Promise<string | undefined> {
    let child: AuthProcess;
    try {
      const { command, env, profileDir } = await this.launch(provider, attemptId, {}, profile);
      if (signal.aborted) throw new Cancelled();
      child = this.options.spawn(command, [...this.adapters[provider].args, "app-server"], { cwd: profileDir, env, input: true });
    } catch (error) { throw error instanceof Cancelled ? error : new LookupFailure("the app-server could not be started"); }
    const owned = this.processes.get(attemptId) ?? new Set();
    owned.add(child); this.processes.set(attemptId, owned);
    let broken = false, buffer = "", stage = "initialize";
    const send = (value: unknown) => { if (!child.write) throw new Error("process_exited"); child.write(JSON.stringify(value) + "\n"); };
    const dispatcher = new CodexDispatcher(send, () => {}, () => { broken = true; child.stop(); });
    const deadline = arm();
    void child.exit.then(() => { clearTimeout(deadline); dispatcher.clearDeadlines(); child.stop(); });
    const stop = () => { dispatcher.close(); child.stop(); };
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the signal can abort while the app-server is spawned
    if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
    child.onOutput((text, stream) => {
      if (stream === "stderr" || broken) return;
      buffer += text;
      if (buffer.length > OUTPUT_LIMIT) { broken = true; child.stop(); return; }
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (!line.trim()) continue;
        let raw: unknown;
        // A throw here would escape the output listener into main.
        try { raw = JSON.parse(line); dispatcher.receive(raw); } catch { broken = true; child.stop(); return; }
      }
    });
    const exchange = async () => {
      await dispatcher.request("initialize", { clientInfo: { name: "doan", version: "0.1.0" }, capabilities: { experimentalApi: true } });
      send({ method: "initialized" });
      stage = "account/read";
      return codexAccountEmail(await dispatcher.request("account/read", { refreshToken: false }));
    };
    void child.gone.then(() => dispatcher.close());
    try { return await exchange(); }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the protocol handlers set this during the exchange
    catch (error) { throw new LookupFailure(broken ? "the app-server broke the protocol" : error instanceof RpcError ? `the app-server refused ${stage}` : "the app-server exited"); }
    finally {
      signal.removeEventListener("abort", stop); dispatcher.close(); child.stop(); await child.gone;
      owned.delete(child); if (!owned.size) this.processes.delete(attemptId);
    }
  }
  private tokenEmail(provider: Provider, profile: string): Found {
    const failed = (reason: string): null => {
      console.error(`doan: ${provider} account lookup failed: the token file ${reason}`);
      return null;
    };
    const rel = this.adapters[provider].vault?.[0];
    let bytes: Buffer | null;
    try { bytes = rel ? this.options.storage.readWorking(provider, rel, profile) : null; }
    catch { return failed("could not be read"); }
    if (!bytes) return failed("could not be read");
    let token: unknown;
    try { token = JSON.parse(bytes.toString("utf8")); } catch { return failed("is not JSON"); }
    const email = object(token) && label(token.id_token_email);
    return email ? { email } : failed("has no id_token_email");
  }

  private prepareAntigravityState(provider: Provider, profile: string): void {
    // The fence closes .gemini, so agy needs its state directory before sign-in and vault access.
    if (provider === "antigravity") this.options.storage.ensureDirectory(provider, ".gemini/antigravity-cli", profile);
  }

  private async launch(provider: Provider, attemptId?: string, added: Record<string, string> = {}, profile = this.profileOf(provider)): Promise<{ command: string; env: Record<string, string>; profileDir: string; promptSuggestion?: string }> {
    const locating = new AbortController();
    if (attemptId) { this.locating.set(attemptId, locating); if (this.stopRequests.has(attemptId)) locating.abort(); }
    let located: Awaited<ReturnType<AuthManagerOptions["locate"]>>;
    try { located = await this.options.locate(provider, locating.signal); }
    catch (error) {
      if (locating.signal.aborted) throw new Cancelled();
      throw error;
    } finally { if (attemptId && this.locating.get(attemptId) === locating) this.locating.delete(attemptId); }
    if (!located) throw new Error("cli_missing");
    const profileDir = this.options.storage.profileDir(provider, profile);
    this.prepareAntigravityState(provider, profile);
    if (provider === "antigravity") this.options.storage.ensureDirectory(provider, ".gemini/config/projects", profile);
    for (const [rel, text] of Object.entries(this.adapters[provider].settings)) this.options.storage.writeSetting(provider, rel, text, profile);
    // A .env a turn wrote before the fence closed it would still set every later Codex process's environment.
    if (provider === "codex") for (const rel of [CODEX_DOTENV, ...CODEX_RETIRED_SETTINGS]) this.options.storage.removePlanted(provider, rel, profile);
    // Grok starts the servers its HOME's .claude.json names, and never writes the file itself; one a turn wrote before
    // the fence closed it goes.
    if (provider === "grok") this.options.storage.removePlanted(provider, GROK_HOME_CLAUDE_JSON, profile);
    return { command: located.command, env: await this.childEnv(provider, located.path, profileDir, added), profileDir, ...(located.promptSuggestion === undefined ? {} : { promptSuggestion: located.promptSuggestion }) };
  }
  private async childEnv(provider: Provider, path: string, profileDir: string, added: Record<string, string>): Promise<Record<string, string>> {
    let extra = { ...this.adapters[provider].env, ...added };
    if (this.adapters[provider].hookLink) {
      // The path list separator also separates browsers in $BROWSER, so a hook path containing one cannot be used.
      const hook = this.ownedScript(browserHook(this.platform));
      if (hook.includes(this.delimiter)) throw new Error("browser_hook_unusable");
      extra = { ...extra, BROWSER: await browserHookValue(hook, this.platform) };
    }
    const env = providerEnv({ provider, inherited: this.options.inherited, path, profileDir, appRuntime: this.options.appRuntime, extra }, this.platform);
    if (!env.ok) throw new Error(env.code);
    return isolatedHome(provider, env.env, profileDir, this.platform);
  }

  // A provider command in a Doan-owned directory outside the profiles, such as a pending MCP logout's temporary CODEX_HOME.
  // Same CLI and environment allowlist as every provider process; no lease and no profile is touched.
  async environment(provider: Provider, profileDir: string): Promise<{ command: string; env: Record<string, string> }> {
    if (this.closed) throw new Error("busy");
    const located = await this.options.locate(provider);
    if (!located) throw new Error("cli_missing");
    return { command: located.command, env: await this.childEnv(provider, located.path, profileDir, {}) };
  }

  // Resolves only after the process group is gone, so no result outruns its process.
  private async exec(provider: Provider, attemptId: string, args: string[], timeoutMs: number | null, profile = this.profileOf(provider), onText?: (text: string) => void, added?: Record<string, string>, fenced = false): Promise<Run> {
    const { command, env, profileDir } = await this.launch(provider, attemptId, added, profile);
    // A cancel, window close or quit can arrive while the CLI is located, before there is a process to stop.
    if (this.stopRequests.has(attemptId)) throw new Cancelled();
    const full = [...this.adapters[provider].args, ...args];
    const outer = fenced || fencedEverywhere(provider);
    if (outer && fenceMissing(this.options.fence, this.options.fenceRule)) throw new Error("the fence could not be built");
    const launch = outer && this.options.fence ? profileFencedCommand(provider, this.options.fence, profileDir, command, full) : { command, args: full };
    if (!launch) throw new Error("the fence could not be built");
    const ghFree = this.platform === "win32" && provider === "copilot" && timeoutMs !== null;
    const child = this.options.spawn(launch.command, launch.args, { cwd: profileDir, env: ghFree ? { ...env, PATH: pathWithoutGh(env.PATH ?? "", isFile) } : env });
    const owned = this.processes.get(attemptId) ?? new Set();
    owned.add(child); this.processes.set(attemptId, owned);
    if (this.stopRequests.has(attemptId)) child.stop();
    let stdout = "", stderr = "", timer: ReturnType<typeof setTimeout> | undefined;
    child.onOutput((text, stream) => {
      if (stream === "stderr") { if (stderr.length < OUTPUT_LIMIT) stderr += text; } else if (stdout.length < OUTPUT_LIMIT) stdout += text;
      onText?.(text);
    });
    if (timeoutMs !== null) timer = setTimeout(() => child.stop(), timeoutMs);
    try {
      const code = await child.exit;
      await child.gone;
      return { code, stdout, stderr };
    } finally {
      clearTimeout(timer); owned.delete(child);
      if (!owned.size) this.processes.delete(attemptId);
    }
  }

  private replaceCheck(provider: Provider): Promise<unknown> {
    const check = this.checks.get(provider);
    if (!check) return Promise.resolve();
    this.checks.delete(provider); this.stop(check.attemptId);
    return check.done.catch(() => {});
  }
  // Holds and drops of one provider run in order, so a second holder never sees a half-written working copy.
  private serial<T>(provider: Provider, step: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(provider) ?? Promise.resolve()).then(step);
    this.queues.set(provider, next.then(() => {}, () => {}));
    return next;
  }
  private hold(provider: Provider): Promise<void> {
    return this.serial(provider, async () => {
      const count = this.holds.get(provider) ?? 0, auth = this.adapters[provider];
      if (count === 0 && auth.vault && this.state(provider).connection) {
        this.prepareAntigravityState(provider, this.profileOf(provider));
        await this.options.storage.materialize(provider, auth.vault);
      }
      this.holds.set(provider, count + 1);
    });
  }
  // The last holder writes the provider's refreshed copy back before the plaintext goes away. Resolves to the
  // write-back failure, if any: the plaintext is still removed, so the refresh is lost and the vault may be stale.
  private drop(provider: Provider): Promise<string | null> {
    return this.serial(provider, async () => {
      // A release after quit's final drop holds nothing: absorbing the scrubbed profile would read it as a sign-out and
      // empty the vault.
      const held = this.holds.get(provider) ?? 0, auth = this.adapters[provider];
      if (held <= 0) { this.holds.set(provider, 0); return null; }
      const count = held - 1;
      this.holds.set(provider, count);
      if (count > 0 || !auth.vault) return null;
      let lost: string | null = null;
      try { if (this.state(provider).connection) await this.options.storage.absorb(provider, auth.vault); }
      catch (error) { lost = message(error); console.error(`doan: ${provider} refresh could not be stored`, lost); }
      try { this.options.storage.scrub(provider, auth.vault); }
      catch (error) { console.error(`doan: ${provider} working credential could not be removed`, message(error)); }
      return lost;
    });
  }
  private lost(provider: Provider, detail: string | null): void { if (detail !== null) this.apply(provider, { type: "writeBackFailed", detail }); }
  private async recover(provider: Provider, connected: boolean): Promise<void> {
    const auth = this.adapters[provider], storage = this.options.storage;
    try {
      if (!auth.vault) { storage.removePlaintext(provider, auth.plaintext, this.profileOf(provider)); return; }
      // A crash can leave a refreshed working copy; keep it only in encrypted form. A lone temporary sibling is an interrupted
      // write: absorbing it would read the missing file as a sign-out and empty the vault.
      if (connected && storage.hasWorkingCopy(provider, auth.vault)) {
        try { await storage.absorb(provider, auth.vault); } catch (error) { console.error(`doan: ${provider} leftover credential could not be stored`, message(error)); }
      }
      storage.scrub(provider, auth.vault);
      if (!connected) storage.removeVault(provider);
    } catch (error) { console.error(`doan: ${provider} credential recovery failed`, message(error)); }
  }
  private async storageStep<T>(step: () => T | Promise<T>): Promise<T> {
    try { return await step(); } catch (error) { throw new Failure("storage_failed", message(error)); }
  }
  // The stored connection's profile; a provider without one signs in to its own.
  private profileOf(provider: Provider): string { return this.state(provider).connection?.profile ?? provider; }
  // running: conversation runs, which need the person's stop. leased: every lease, model list reads included.
  private running(provider: Provider): boolean { return (this.conversations.get(provider) ?? 0) > 0; }
  private leased(provider: Provider): boolean { return (this.runs.get(provider) ?? 0) > 0; }
  private cancelled(provider: Provider, attemptId: string): boolean {
    const attempt = this.state(provider).attempt;
    return !attempt || attempt.id !== attemptId || attempt.cancelled;
  }
  private stop(attemptId: string): void {
    this.stopRequests.add(attemptId);
    this.locating.get(attemptId)?.abort();
    this.lookups.get(attemptId)?.abort();
    for (const child of this.processes.get(attemptId) ?? []) child.stop();
  }
  private track<T>(work: Promise<T>): Promise<T> {
    this.pending.add(work);
    void work.finally(() => this.pending.delete(work)).catch(() => {});
    return work;
  }
  private refuse(provider: Provider, reason: AuthRejection): Started { return { ok: false, reason, state: this.state(provider) }; }
  private apply(provider: Provider, event: AuthEvent): AuthTransition {
    const result = transition(this.state(provider), event);
    if (result.ok && result.outcome === "applied") {
      this.states.set(provider, result.state); this.revision += 1;
      // A settling replacement is announced once its MCP step ended (signIn), not before.
      if (!this.settlings.has(provider)) this.options.onChange?.(result.state, this.revision);
    }
    return result;
  }
}

// agy opens a sign-in link with `open` on macOS (the hook) but launches rundll32 without a PATH lookup on Windows, so a
// timed (status or logout) run there is marked remote: agy then refuses a missing login at once instead of opening a browser.
export function acpEnv(platform: Platform, hookDir: string, path: string, timed: boolean): Record<string, string> {
  const env = { PATH: `${hookDir}${pathFor(platform).delimiter}${path}` };
  return platform === "win32" && timed ? { ...env, SSH_CONNECTION: "127.0.0.1 0 127.0.0.1 0" } : env;
}

const isFile = (path: string) => { try { return statSync(path).isFile(); } catch { return false; } };

// Doan's own temporary directory: under agent-auth, which the fence closes, so a fenced agent can neither write a sign-in's
// link file nor plant files in a temporary CODEX_HOME or a tree Doan is removing there.
export const authTempDir = (userData: string) => join(userData, "agent-auth", "tmp");

// The hook leaves each link on its own line in a file only this login is given (the fence reopens it to that process
// alone, fence.ts AUTH_LINK); polling it needs nothing from the CLI. The MCP connector sign-in uses it too.
export function hookLinks(tmp: string, onLink: (raw: string) => void): { env: Record<string, string>; file: string; close(): void } {
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(tmp, LINK_DIR_PREFIX)), file = join(dir, "links");
  // Made before the process starts, so its fence can name the resolved file.
  writeFileSync(file, "", { flag: "wx", mode: 0o600 });
  let read = 0;
  const timer = setInterval(() => {
    let text: string;
    // The process the link is for can still put a FIFO, a link or a huge file at this path, and main polls it: such a
    // file reads as no link yet. The cap only bounds what main reads; a real file holds a few links.
    try { text = readRegularFileNoFollowSync(file, 1024 * 1024).toString("utf8"); } catch { return; }
    const end = text.lastIndexOf("\n");
    if (end < read) return;
    // The Windows hook's cmd echo ends each line with CRLF; the CR is not part of the link.
    for (const line of text.slice(read, end).split("\n").map(line => line.replace(/\r$/, ""))) if (line) onLink(line);
    read = end + 1;
  }, LINK_POLL_MS);
  timer.unref();
  return { env: { [AUTH_LINK_FILE]: file }, file, close: () => { clearInterval(timer); rmSync(dir, { recursive: true, force: true }); } };
}

// The exit and each stream's first line, enough to show a changed status format; an address or long token is masked.
export function describeStatusRun(run: Run): string {
  const first = (text: string) => JSON.stringify((text.split(/\r?\n/).find(line => line.trim()) ?? "").slice(0, 160)
    .replace(/\S+@\S+/g, "<address>").replace(/[A-Za-z0-9_\-.]{32,}/g, "<token>"));
  return `exit=${run.code} stdout=${first(run.stdout)} stderr=${first(run.stderr)}`;
}

// Query values (state, challenge) stay out of the log; the host, path and parameter names are what show a changed CLI.
function describeLink(raw: string): string {
  if (!URL.canParse(raw)) return "(not a URL)";
  const url = new URL(raw), redirect = URL.canParse(url.searchParams.get("redirect_uri") ?? "") ? new URL(url.searchParams.get("redirect_uri")!) : null;
  return `${url.origin}${url.pathname} params=[${[...url.searchParams.keys()].join(",")}]${redirect ? ` redirect=${redirect.origin}${redirect.pathname}` : ""}`;
}

// Run at start, before any conversation: a Codex permission profile denies only the agent-auth entries that exist when
// its server starts. Also removes what a crash left (link files, a pending logout's CODEX_HOME, a tree being removed);
// lstat and rmSync never follow a link, and a younger directory may still be in use.
export function prepareTempDir(tmp: string, uid = process.getuid?.()): void {
  try { mkdirSync(tmp, { recursive: true, mode: 0o700 }); } catch (error) { console.error("doan: Doan's temporary directory could not be made", message(error)); }
  try {
    for (const entry of readdirSync(tmp, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const path = join(tmp, entry.name);
      try {
        const info = lstatSync(path);
        if (info.isDirectory() && info.uid === uid && Date.now() - info.mtimeMs > STALE_TEMP_DIR_MS) rmSync(path, { recursive: true, force: true });
      } catch (error) { console.error("doan: a leftover temporary directory could not be removed", message(error)); }
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("doan: leftover temporary directories could not be listed", message(error)); }
}

// A committed replacement still running its MCP step admits nothing; readers see it busy until then.
export function settlingStatus(status: AuthStatusDto, settling: boolean): AuthStatusDto {
  return settling ? { ...status, readiness: { ready: false, cause: "busy", action: "wait" } } : status;
}

// Other providers' connections and failed sign-outs are kept as they are.
function replaceAccount(metadata: AuthMetadata, provider: Provider, connection: AccountConnection | null, signOutFailed: boolean): AuthMetadata {
  const failed = (metadata.signOutFailed ?? []).filter(p => p !== provider).concat(signOutFailed ? [provider] : []);
  return { v: 1, accounts: [...metadata.accounts.filter(a => a.provider !== provider), ...(connection ? [connection] : [])], ...(failed.length ? { signOutFailed: failed } : {}) };
}

export const spawnAuthProcess: Spawn = (command, args, { cwd, env, input }) => {
  const run = agentLaunch(command, args, env);
  const child = spawn(run.command, run.args, { cwd, env, ...spawnOptions(), ...(run.verbatim ? { windowsVerbatimArguments: true } : {}), stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
  // A login that exits first closes the pipe; a late write must not crash main.
  child.stdin?.on("error", () => {});
  let release!: () => void;
  const groupGone = new Promise<void>(resolve => { release = resolve; });
  // Both are pipes in every stdio configuration above.
  const stdout = child.stdout!, stderr = child.stderr!;
  // The group can be gone in the same tick as the leader's exit while its output is still in the pipe, so gone waits
  // for both pipes to close too. A process that left the group can hold them open for good: a grace bounds that wait.
  const group = child.pid ? new OwnedGroup(child.pid, undefined, undefined, release) : null;
  const exit = new Promise<number | null>(resolve => {
    child.once("error", () => { resolve(null); if (group) group.childExited(); else release(); });
    child.once("exit", code => {
      resolve(code); group?.childExited();
      // A helper the CLI left in its group belongs to this attempt; it must not outlive it.
      setTimeout(() => void group?.stop(), 2000).unref();
    });
  });
  const gone = Promise.all([groupGone, exit.then(drainOutput(stdout, stderr))]).then(() => {});
  stdout.setEncoding("utf8"); stderr.setEncoding("utf8");
  return {
    onOutput: listener => { stdout.on("data", (text: string) => listener(text)); stderr.on("data", (text: string) => listener(text, "stderr")); },
    exit, gone, stop: () => { void group?.stop(); },
    ...(child.stdin ? { write: (text: string) => { if (child.stdin?.writable) child.stdin.write(text); } } : {}),
  };
};

export function shellLocator(inherited: NodeJS.ProcessEnv, adapters: Record<Provider, ProviderAuth> = PROVIDER_AUTH): AuthManagerOptions["locate"] {
  return async provider => {
    const probe = await probeShell(inherited);
    if (!probe.ok) return null;
    const shell = probe.promptSuggestion ? { promptSuggestion: probe.promptSuggestion } : {};
    const exists = (path: string) => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } };
    const command = PLATFORM === "win32" && adapters === PROVIDER_AUTH ? locateProviderCli(provider, probe.path, exists, inherited).command : findOnPath(probe.path, adapters[provider].command, exists);
    return command ? { command, path: probe.path, ...shell } : null;
  };
}
