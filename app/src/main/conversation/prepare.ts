import { accessSync, closeSync, constants, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { probeShell, runProcess } from "../onboarding/machine";
import { findOnPath } from "../onboarding/states";
import { agentEnv, promptSuggestionEnv } from "./environment";
import { launchEnv } from "../launchEnv";
import { canonicalDirectory, claudeOccupancy, claudeProjectFind, codexOccupancy, codexSessionExists, openRegular, readSessionTail } from "./io";
import { PROVIDER_AUTH } from "../agentAuth/providers";
import { insideRoot, parseCliVersion, pickSession, versionStatus } from "./sessions";
import { judgeConnection } from "../agentAuth/connection";
import { cursorWorkerDir, fenceDenied, fencedEverywhere, fenceListingDirs, profileFencedCommand, resolveFencePaths, sandboxRefused, type FenceEntry, type FencePaths } from "../agentAuth/fence";
import type { Lease, Started } from "../agentAuth/manager";
import type { AuthState, ConnectionJudgment, Provider } from "../agentAuth/types";
import type { McpRun, Prepare, Prepared, StartRequest } from "./service";
import { connectorLabels, MCP_PROVIDERS, type McpProvider } from "../mcpConnectors/presets";
import { externalConversation, type ConversationMetadata, type ExternalSession } from "./store";
// The pinned @anthropic-ai/claude-agent-sdk in app/package.json. It ships with the app, so a test pins it rather
// than a check at run time.
export const BUNDLED_CLAUDE_SDK = "0.3.312";
// reusing: the send goes to this conversation's live Codex server or open Claude process, which already holds the session.
export type ExternalPrepare = (request: StartRequest, stored?: ExternalSession, reusing?: boolean) => Promise<Prepared>;
// reusing: the send goes to this conversation's live Codex server or open Claude process, which keeps the fence it started
// with and holds the session itself.
export type AccountPrepare = (request: StartRequest, stored?: ConversationMetadata & { owner: { kind: "doan" } }, use?: "run" | "listing", reusing?: boolean) => Promise<Prepared>;
// New conversations run on the doan account; a resumed external association and legacy entries keep the external
// profile. Neither path falls back to the other.
export function routePrepare(external: ExternalPrepare, account: AccountPrepare): Prepare {
  return (request, stored, use, reusing) => {
    if (!stored) return request.mode === "resume" ? external(request) : account(request, undefined, use);
    if (externalConversation(stored)) return reusing ? external(request, stored.session, true) : external(request, stored.session);
    return account(request, { ...stored, owner: stored.owner }, undefined, reusing);
  };
}
export function createPrepare(userData: string, appRuntime: string, inherited: NodeJS.ProcessEnv): ExternalPrepare {
  return async (request: StartRequest, stored?: ExternalSession, reusing = false): Promise<Prepared> => {
    const picked = request.mode === "resume" && !stored ? pickSession(readSessionTail(userData), request.root, request.canvas ?? null, () => null) : null;
    if (picked && !picked.available) throw new Error("no_session");
    const session = stored ?? (picked?.available ? picked.record : undefined);
    const runtime = session?.runtime ?? request.runtime; if (!runtime) throw new Error("no_agent");
    // External profiles exist only for the shared sessions' two runtimes.
    if (runtime !== "claude" && runtime !== "codex") throw new Error("session_unavailable");
    const probe = await probeShell(inherited); if (!probe.ok) throw new Error("cli_missing");
    const command = findOnPath(probe.path, runtime, path => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } });
    if (!command) throw new Error("cli_missing");
    const version = await runProcess(command, ["--version"], { ...launchEnv(inherited), PATH: probe.path }, 5000);
    if (version.exitCode !== 0 || version.timedOut || versionStatus(runtime, version.stdout) !== "supported") throw new Error(request.mode === "resume" ? "session_unavailable" : "runtime_unsupported");
    let root: string, cwd: string, configDir: string;
    try {
      root = canonicalDirectory(request.root); cwd = canonicalDirectory(session?.cwd ?? root);
      configDir = canonicalDirectory((runtime === "claude" ? probe.claudeConfigDir : probe.codexHome) || join(inherited.HOME ?? "", runtime === "claude" ? ".claude" : ".codex"));
      if (root !== request.root || (session && (canonicalDirectory(session.configDir) !== session.configDir || configDir !== session.configDir))) throw new Error("session_unavailable");
    } catch { throw new Error("session_unavailable"); }
    if (!insideRoot(root, cwd)) throw new Error("outside_root");
    if (session && runtime === "claude") {
      // A reused process is that session's live registry record; Doan's reservation keeps every other runner off it.
      const occupancy = reusing ? "free" : await claudeOccupancy(configDir, session.sessionId);
      // The resume target still names a session a terminal process holds, so the panel can show it waiting.
      if (occupancy === "occupied") throw Object.assign(new Error("session_in_use"), { runtime, sessionId: session.sessionId });
      // A live registry record Doan cannot read may hold it: still refused, but the resume target says why (ipc.ts).
      if (occupancy !== "free") throw Object.assign(new Error("session_unavailable"), { unverified: true, runtime, sessionId: session.sessionId });
      if (!claudeSessionExists(configDir, session.sessionId)) throw new Error("session_unavailable");
    }
    // A reused server opens no thread/resume, and Doan's reservation already makes it the session's only owner.
    if (session && runtime === "codex" && !reusing) {
      const occupancy = await codexOccupancy(configDir, session.sessionId);
      if (occupancy === "occupied") throw Object.assign(new Error("session_in_use"), { runtime, sessionId: session.sessionId });
      if (occupancy !== "free") throw new Error("session_unavailable");
      if (!codexSessionExists(configDir, session.sessionId, cwd)) throw new Error("session_unavailable");
    }
    const env = agentEnv({ env: inherited, path: probe.path, configDir, ...(probe.promptSuggestion ? { promptSuggestion: probe.promptSuggestion } : {}) }, runtime, appRuntime, { root, cwd, configDir });
    if (!env) throw new Error("session_unavailable");
    return { runtime, command, configDir, cwd, env: env.env, ...(session ? { sessionId: session.sessionId } : {}), ...(picked?.available ? { lastCheckAt: picked.record.at } : {}) };
  };
}
export function claudeSessionExists(config: string, id: string): boolean {
  // Existence is an identity check (a regular file, opened without blocking on a FIFO), not a read: Claude Code owns the
  // transcript and bounds neither its size nor its bytes. A missing session in one project is not a fallback session.
  return claudeProjectFind(config, id, path => { try { closeSync(openRegular(path)); return true; } catch { return false; } }) !== null;
}

export interface AccountRuntime {
  state(provider: Provider): AuthState; check(provider: Provider): Promise<Started>; checked(provider: Provider): Promise<void>; acquire(provider: Provider, use?: "run" | "listing"): Promise<Lease>;
  confirm(provider: Provider, connectionId: string): void;
}
// Account refusals that a sign-in or reauth resolves read as not_logged_in; the rest keep the conversation codes.
function accountCode(cause: string): string {
  if (["not_connected", "reauth_required", "unverified", "account_mismatch", "sign_out_failed"].includes(cause)) return "not_logged_in";
  return ["busy", "cli_missing", "cli_install_failed", "session_in_use"].includes(cause) ? cause : "session_unavailable";
}
// A conversation another sign-in owns never runs on the current one. account_changed: another account (signing in again
// brings it back); workspace_changed: a known Claude organization differs; sign_in_changed: unprovable or another profile.
export function judgmentCode(judgment: Exclude<ConnectionJudgment, { decision: "resume" }>, provider: Provider): string {
  if (judgment.decision === "reauth") return "not_logged_in";
  if (judgment.decision === "legacy") return "session_unavailable";
  if (judgment.cause === "workspace_mismatch" && provider === "claude" && judgment.organizationsKnown) return "workspace_changed";
  if (judgment.cause === "account_mismatch" || judgment.cause === "workspace_mismatch") return "account_changed";
  if (judgment.cause === "account_unverifiable" || judgment.cause === "profile_mismatch") return "sign_in_changed";
  return ["busy", "session_in_use"].includes(judgment.cause) ? judgment.cause : ["sign_out_failed", "unverified"].includes(judgment.cause) ? "not_logged_in" : "session_unavailable";
}
// Codex runs tool commands through a login shell whose profile puts the user's own doan first on PATH again;
// allow_login_shell=false (official config key) keeps the PATH prepared below.
const RUN_ARGS: Record<"claude" | "codex", string[]> = { claude: [], codex: ["-c", "allow_login_shell=false"] };
// A stored ACP session is a directory or <id>.<ext> file in the provider's sessions directory; session/load is the
// final admission. Cursor .cursor/acp-sessions/<id>/, Copilot .copilot/session-state/<id>/.
export function acpSessionExists(profileDir: string, sessions: string, id: string): boolean {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return false;
  try {
    const dir = join(profileDir, sessions);
    if (canonicalDirectory(dir) !== dir) return false;
    return readdirSync(dir).some(name => name === id || name.startsWith(`${id}.`));
  } catch { return false; }
}
// The run-time incompatibility records readiness shows (AuthIpc). versionRead: the installed version a run read, which
// drops a record of another build (a self-update); a handshake then records or clears the version it ran.
export interface VersionRecords {
  versionRead(provider: Provider, installed: string): void; incompatible(provider: Provider, installed: string): void; compatible(provider: Provider, installed: string): void;
}
// Read when the run asks: Claude and Codex need live connector facts, and Antigravity prepares its shared profile before a run.
export interface McpConnectorFacts {
  generation(provider: McpProvider): number;
  labels(): Readonly<Record<string, string>>;
  beginAntigravityTurn?(profileDir: string): (() => void) | undefined;
}
// Before the connectors service is wired in: nothing changes, and the presets are the only connectors.
const NO_CONNECTORS: McpConnectorFacts = { generation: () => 0, labels: () => connectorLabels([]) };
// The connectors service as main has it when a run asks; the defaults while there is none (agent sign-in storage
// unreadable).
export function connectorFacts(current: () => McpConnectorFacts | undefined): McpConnectorFacts {
  return {
    generation: provider => (current() ?? NO_CONNECTORS).generation(provider),
    labels: () => (current() ?? NO_CONNECTORS).labels(),
    beginAntigravityTurn: profileDir => current()?.beginAntigravityTurn?.(profileDir),
  };
}
// Where a Doan-connection run's fence comes from: the app's userData, and for tests another sandbox-exec; without it no
// run is fenced. socket: the app socket's path, whose directory a Codex permission profile allows.
export interface FenceSetup { userData: string; socket: () => string | undefined; exec?: string }
// The userData entries Codex's permission profiles deny, listed now; an unreadable directory is left out of the
// listing, which refuses the run.
function listDenied(paths: FencePaths): FenceEntry[] {
  const listing = new Map<string, { name: string; directory: boolean }[]>();
  for (const dir of fenceListingDirs(paths)) {
    try { listing.set(dir, readdirSync(dir, { withFileTypes: true }).map(entry => ({ name: entry.name, directory: entry.isDirectory() }))); } catch { /* refused below */ }
  }
  const denied = fenceDenied(paths, listing); if (!denied) throw new Error("unknown");
  return denied;
}
// The app socket's path with its directory resolved; none while the app has no runtime (`doan` then reaches no app
// anyway). A Codex profile server needs it, and the runner refuses one without it; an outer-fenced run does not use it.
function appSocket(setup: FenceSetup): { socket?: string } {
  const socket = setup.socket(); if (socket === undefined) return {};
  let dir: string; try { dir = realpathSync.native(dirname(socket)); } catch { throw new Error("unknown"); }
  const real = `${dir}/${basename(socket)}`;
  if (!real.startsWith("/") || /[\x00-\x1f\x7f]/.test(real)) throw new Error("unknown");
  return { socket: real };
}
// A fence that cannot be built refuses the run before anything starts (unknown): without it the agent would reach the
// other providers' profiles.
function runFence(setup: FenceSetup, provider: Provider, profileDir: string, attachments: readonly { path: string; kind: string }[]): NonNullable<Prepared["fence"]> {
  // Codex's profile names the attachment directory, which exists only after a first paste.
  if (provider === "codex") try { mkdirSync(join(setup.userData, "attachments"), { recursive: true, mode: 0o700 }); } catch { /* resolve refuses below */ }
  // Only a pasted file's own directory is ever reopened; a folder the person attached widens nothing, wherever it is.
  const files = attachments.filter(a => a.kind !== "directory").map(a => a.path);
  const paths = resolveFencePaths({ provider, userData: setup.userData, profileDir, attachments: files }, path => realpathSync.native(path));
  if (!paths) throw new Error("unknown");
  const exec = setup.exec ? { exec: setup.exec } : {};
  // A Codex server picks its mechanism from the mode when it starts, so every Codex run carries its listing and the
  // app socket's resolved directory. The other providers always run in the outer fence.
  return provider === "codex" ? { paths, denied: listDenied(paths), ...appSocket(setup), ...exec } : { paths, ...exec };
}
// The Doan-account side of routePrepare as main wires it: every argument reaches the account prepare, an unopened
// sign-in store refuses every run, and a run (never a list read) gets the turn-end usage hook.
export function wireAccountPrepare(account: AccountPrepare, ready: () => boolean, withUsage: (prepared: Prepared) => Prepared): AccountPrepare {
  return (request, stored, use, reusing) => ready() ? account(request, stored, use, reusing).then(prepared => use === "listing" ? prepared : withUsage(prepared)) : Promise.reject(new Error("not_logged_in"));
}
// cli: the bundled doan, first on PATH so the agent runs it, not another install's. toolsFailed: the provider CLI was
// missing, too old or unreadable, so launch readiness facts may be stale.
export function createAccountPrepare(auth: AccountRuntime, cli: string, toolsFailed: (provider: Provider) => void = () => {}, versions?: VersionRecords, connectors: McpConnectorFacts = NO_CONNECTORS, fence?: FenceSetup): AccountPrepare {
  return async (request, stored, use = "run", reusing = false) => {
    const provider = stored ? stored.session.runtime : request.runtime;
    if (!provider) throw new Error("no_agent");
    if (!isAbsolute(cli) || basename(cli) !== "doan") throw new Error("cli_missing");
    const adapter = PROVIDER_AUTH[provider];
    // Stored metadata loads unverified; the first run checks it, or waits for a check another caller started.
    // Copilot's check costs a request, so its first completed run verifies it instead (confirm below).
    if (auth.state(provider).attempt?.kind === "check") await auth.checked(provider);
    let state = auth.state(provider);
    if (!adapter.verifyByRun && state.connection && !state.verified && !state.expired && !state.attempt) {
      const started = await auth.check(provider); if (started.ok) await started.done; else await auth.checked(provider);
      state = auth.state(provider);
    }
    const pinned = { generation: state.generation, connectionId: state.connection?.connectionId };
    let lease: Lease;
    try { lease = await auth.acquire(provider, use); } catch (error) {
      const code = accountCode(error instanceof Error ? error.message : "");
      if (code === "cli_missing") toolsFailed(provider);
      throw new Error(code);
    }
    // A sign-in, sign-out or failed check during any await must not let this run continue on another account.
    const recheck = () => {
      const now = auth.state(provider);
      if (now.attempt && now.attempt.kind !== "check") throw new Error("busy");
      if (now.generation !== pinned.generation || now.connection?.connectionId !== pinned.connectionId || (!now.verified && !(adapter.verifyByRun && !now.error)) || now.expired ||
          now.error?.code === "account_mismatch" || now.error?.code === "sign_out_failed") throw new Error("not_logged_in");
      return now.connection!;
    };
    let installed: string | undefined;
    try {
      recheck();
      // Copilot's and Cursor's --version load code from caches in the profile, like their other processes
      // (fencedEverywhere), so it runs in the outer fence; one that cannot be built starts nothing.
      const fencedCheck = fence !== undefined && fencedEverywhere(provider);
      const check = fencedCheck ? profileFencedCommand(provider, fence, lease.profileDir, lease.command, ["--version"]) : { command: lease.command, args: ["--version"] };
      if (!check) throw new Error("unknown");
      const version = await runProcess(check.command, check.args, lease.env, 5000);
      recheck();
      // sandbox-exec missing, or refusing before the CLI printed anything, says nothing about the CLI's version.
      if (fencedCheck && !version.timedOut && !version.stdout && (version.spawnError !== undefined || sandboxRefused(version))) throw new Error("process_exited");
      installed = version.exitCode === 0 && !version.timedOut ? parseCliVersion(version.stdout)?.installed : undefined;
      if (installed) versions?.versionRead(provider, installed);
      if (version.exitCode !== 0 || version.timedOut || versionStatus(provider, version.stdout) !== "supported") { toolsFailed(provider); throw new Error(stored ? "session_unavailable" : "runtime_unsupported"); }
      let root: string, cwd: string, configDir: string;
      try { root = canonicalDirectory(request.root); cwd = canonicalDirectory(stored?.session.cwd ?? root); configDir = canonicalDirectory(lease.profileDir); }
      catch { throw new Error("session_unavailable"); }
      if (root !== request.root) throw new Error("session_unavailable");
      // A replacement that staged a new Doan profile (Codex) left the stored session in the previous profile for good;
      // the same profile resolving to another directory is not a sign-in change.
      if (stored && stored.session.configDir !== configDir) throw new Error(stored.owner.profile !== auth.state(provider).connection?.profile ? "sign_in_changed" : "session_unavailable");
      if (!insideRoot(root, cwd)) throw new Error("outside_root");
      if (stored) {
        const id = stored.session.sessionId;
        const exists = provider === "claude" ? claudeSessionExists(configDir, id) : provider === "codex" ? codexSessionExists(configDir, id, cwd) : acpSessionExists(configDir, adapter.acp!.sessions, id);
        // Codex admits a writer at thread/resume and ACP servers at session/load. Codex's writer lock is not read here:
        // only doan runs in the dedicated profile, and doan's reservations keep one runner per session.
        const occupancy = provider === "claude" && !reusing ? await claudeOccupancy(configDir, id) : "free";
        recheck();
        const current = auth.state(provider);
        // An unchecked Copilot connection runs as verified; recheck() already refused any check or write-back failure.
        const judgment = judgeConnection(stored.owner, adapter.verifyByRun && !current.error ? { ...current, verified: true } : current, { exists, occupancy });
        if (judgment.decision !== "resume") throw new Error(judgmentCode(judgment, provider));
      }
      // Fenced: every run (pasted files differ per turn) and every list read but Codex's. Claude's starts repo hooks and MCP
      // servers, an ACP one those its turn-writable profile names; Codex's loads neither (closed settings, untrusted .codex/).
      const fenced = fence && !reusing && (use === "run" || provider !== "codex") ? runFence(fence, provider, configDir, request.attachments ?? []) : undefined;
      // The fence keeps a Cursor process from making its worker socket folder inside .cursor (cursorWorkerDir), so Doan
      // makes it, empty, first; if Doan cannot, the start fails with the CLI's own mkdir error logged.
      if (fenced && provider === "cursor") {
        const home = lease.env.HOME ?? lease.profileDir, dir = cursorWorkerDir({ home, cwd, tmpdir: lease.env.TMPDIR });
        if (dir.startsWith(`${join(home, ".cursor")}/`)) try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch { /* reported by the CLI */ }
      }
      const connection = recheck(), ran = installed;
      const mcp: McpRun | undefined = (MCP_PROVIDERS as readonly Provider[]).includes(provider) ? { generation: () => connectors.generation(provider as McpProvider), labels: () => connectors.labels() } : undefined;
      const runArgs = provider === "claude" || provider === "codex" ? RUN_ARGS[provider] : adapter.acp!.args;
      // ACP opens a fresh process for each turn, so use the run lease to cover startup through process exit.
      let endMcpTurn = provider === "antigravity" && use === "run" ? connectors.beginAntigravityTurn?.(lease.profileDir) : undefined;
      const release = endMcpTurn ? async () => {
        const end = endMcpTurn;
        endMcpTurn = undefined;
        // The process group is gone. Clear stale tools before releasing the profile to other operations.
        try { end?.(); }
        finally { await lease.release(); }
      } : lease.release;
      return {
        runtime: provider, command: lease.command, args: [...adapter.args, ...runArgs], configDir, cwd,
        env: { ...lease.env, PATH: `${dirname(cli)}:${lease.env.PATH}`, ...(provider === "claude" ? promptSuggestionEnv(lease.promptSuggestion) : {}) }, ...(stored ? { sessionId: stored.session.sessionId } : {}),
        owner: { kind: "doan", provider, connectionId: connection.connectionId, accountId: connection.account.id, workspaceId: connection.account.workspace, profile: connection.profile },
        release, ...(lease.quiet ? { quiet: lease.quiet } : {}), recheck: () => { recheck(); },
        ...(adapter.acp?.authenticate ? { authenticate: adapter.acp.authenticate } : {}),
        ...(adapter.verifyByRun ? { confirm: () => auth.confirm(provider, connection.connectionId) } : {}),
        signInLost: () => { void auth.check(provider).catch((error: unknown) => console.error("doan: the connection check after a lost sign-in failed", error)); },
        ...(versions && ran ? { incompatible: () => versions.incompatible(provider, ran), compatible: () => versions.compatible(provider, ran) } : {}),
        ...(ran ? { installed: ran } : {}),
        ...(mcp ? { mcp } : {}),
        ...(fenced ? { fence: fenced } : {}),
      };
    } catch (error) { await lease.release(); throw error; }
  };
}
