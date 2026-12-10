import type { ControlExecution } from "../controlOperations";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { authTempDir, hookLinks as fileHookLinks, QUIT_WAIT_MS, type AuthProcess, type Lease, type McpLogoutRequest, type Spawn } from "../agentAuth/manager";
import { AUTH_LINK_FILE } from "../agentAuth/antigravity";
import { profileFencedCommand } from "../agentAuth/fence";
import { fenceMissing } from "../agentAuth/fenceGate";
import type { Platform } from "../platform";
import { PROVIDER_AUTH } from "../agentAuth/providers";
import { removePlaintextFile } from "../agentAuth/storage";
import type { AuthState, Provider, Readiness } from "../agentAuth/types";
import type { createPreferencesStore, PreferencesSnapshot } from "../preferences";
import { readRegularFileSync } from "../regularFile";
import { ANTIGRAVITY_USER_CONFIG_REL, antigravityUserConfigPath, clearAntigravityMcpProfile, hasAntigravityMcpOptIn, readAntigravityMcpConfig, syncAntigravityMcpProfile, writeAntigravityMcpOptIn, type AntigravityMcpSnapshot } from "./antigravityConfig";
import { grokMcpLink, mcpAuthLink } from "./authLink";
import { CONNECTOR_NAME, connectorName, connectorWithUrl, parseConnectorUrl, type UrlRejection } from "./names";
import { codexServerToml, mcpHistoryCleared, mcpLogoutOutcome, mcpLogoutPlan, plaintextLeftovers, reconcilePlan, staleUrl, type McpLogoutInput } from "./plans";
import { connectorLabel, connectorLabels, MCP_PROVIDERS, PRESETS, type ConnectorServer, type McpProvider } from "./presets";
import { claudeConfigServers, codexConfigServers } from "./profileConfig";
import { connectorState, type CheckOutcome, type ConnectorView, type McpFacts } from "./state";
import { claudeMcpGetUrl, codexMcpServers, grokMcpServers, grokMcpStatus, parseClaudeMcpGet, parseClaudeMcpList, type ListedServer } from "./status";
import type { ConnectorStore } from "./store";

// Kept on its row until that row's next Connect, Retry or Cancel. no_link: Claude's BROWSER hook or Grok's stderr gave no
// acceptable link (a Claude `browser` setting). storage_failed: a plaintext token file, or Grok's vault not written back.
export interface ControlConnectorTarget { provider: McpProvider; name: string; serverState: string; generation: number; accountGeneration: number }
export interface ControlConnectorRemoval { name: string; expectedState: string }
export type ControlConnectorAction = "connect" | "reconnect" | "disconnect" | "cancel" | "retry" | "open_link";
export type McpFailure = "busy" | "not_ready" | "pending_logout" | "no_link" | "approval_timeout" | "storage_failed" | "failed" | "disconnect_failed";
export type McpRefusal = "invalid" | "busy" | "not_found" | "file_unreadable" | "stale" | "open_failed";
export type McpReply = { ok: true } | { ok: false; reason: McpRefusal };
export type McpAntigravityReuseReply =
  | { ok: true; snapshot: PreferencesSnapshot }
  | { ok: false; reason: "invalid" | "busy" | "not_ready" | "newer" | "write_failed" | "cleanup_failed"; snapshot?: PreferencesSnapshot };
// duplicate names the display label of the preset or server that already has the URL ("Already added as <name>.").
export type McpAddReply = { ok: true; name: string } | { ok: false; reason: UrlRejection | "duplicate" | "file_unreadable" | "write_failed"; name?: string };
// removable: no provider runs an attempt (Doan runs one provider CLI command chain per profile at a time).
export interface McpServerDto { name: string; label: string; url: string; preset: boolean; removable: boolean; removeFailed: boolean }
// link: the row's Claude sign-in has a link main can open again (open-link); the URL itself stays in main.
export interface McpRowDto { name: string; view: ConnectorView; failure: McpFailure | null; link: boolean }
// lastChanged: the server whose Connect, Disconnect or Remove last succeeded for this provider ("Applies from …").
// generation: McpConversationFacts.generation; it rises with each such success, so a reader tells one from a cancel.
export interface McpProviderDto { provider: McpProvider; rows: McpRowDto[]; lastChanged: string | null; generation: number }
// One revision for the whole snapshot, as agent-auth: a reader keeps the newest. file: the connectors file; while it
// is broken or newer, URL servers cannot be added or removed, and a newer file's servers are not listed.
export interface McpSnapshot { revision: number; file: "ok" | "broken" | "newer"; servers: McpServerDto[]; providers: McpProviderDto[]; antigravity: AntigravityMcpSnapshot }

// What conversations need from the connectors: the generation a Codex runner compares before a turn to send
// config/mcpServer/reload, and the doan- name → label map for permission summaries.
export interface McpConversationFacts { generation(provider: McpProvider): number; labels(): Readonly<Record<string, string>> }

export interface McpAuth {
  acquire(provider: McpProvider, use: "mcp"): Promise<Lease>;
  state(provider: McpProvider | "antigravity"): AuthState;
  // A command in a Doan-owned directory outside the profiles (a pending Codex logout's temporary CODEX_HOME).
  environment(provider: McpProvider, profileDir: string): Promise<{ command: string; env: Record<string, string> }>;
  // A committed replacement still running its MCP step: the new connection is not ready yet.
  settling(provider: McpProvider | "antigravity"): boolean;
}
export interface McpServiceOptions {
  store: ConnectorStore; auth: McpAuth;
  preferences: Pick<ReturnType<typeof createPreferencesStore>, "read" | "update">;
  realHome: string; userDataDir: string;
  antigravityProfileDir(profile: string): string;
  readiness(provider: McpProvider): Readiness;
  // spawn: detached child processes (spawnAuthProcess); spawnPty: Claude's login, which needs a terminal.
  spawn: Spawn; spawnPty: Spawn;
  openExternal(url: string): Promise<void>;
  publish(snapshot: McpSnapshot): void;
  hookLinks?: typeof fileHookLinks;
  // Prepended to every command, as agentAuth does: Codex's keyring arguments.
  baseArgs?: Record<McpProvider, string[]>;
  newId?: () => string;
  limits?: Partial<typeof LIMITS>;
  // The outer fence for every Claude and Grok command: `claude mcp list` and `get` start the stdio servers the profile's
  // .claude.json names, which a fenced agent can write, and every Grok process needs one. Grok's opens its config.toml
  // to these commands alone. Without it only Windows runs them (fenceGate.ts); macOS refuses them.
  fence?: { userData: string; exec?: string };
  // The platform whose fence rule applies, PLATFORM by default; tests that run providers unfenced on macOS pass win32.
  fenceRule?: Platform;
}

const LIMITS = {
  // A status, list, add, logout or remove command; status commands health-check servers over the network.
  commandMs: 20_000,
  // The hook link arrives about a second after the login starts; none this long after means the CLI will not
  // hand one over (a Claude `browser` setting overrides BROWSER).
  linkMs: 30_000,
  // How long the browser approval may take after the link; also Codex's hang guard.
  approvalMs: 5 * 60_000,
};
const OUTPUT_LIMIT = 256 * 1024;
const CODEX_CALLBACK_TIMEOUT = /timed out waiting for OAuth callback/i;

class Failure extends Error {
  constructor(readonly code: McpFailure, readonly exitCode: number | null = null) {
    super(exitCode === null ? code : `${code}, exit ${exitCode}`);
  }
}
interface Owner { stopped: boolean; processes: Set<AuthProcess> }
interface Attempt extends Owner { id: string; name: string; kind: "connect" | "disconnect" | "remove"; providers: McpProvider[]; link: string | null; onLink: ((url: string) => void) | null }
interface LogoutResult { done: boolean; exitCode: number | null }
interface Run { code: number | null; output: string; stdout: string; stderr: string; timedOut: boolean }
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const tail = (text: string) => text.trim().slice(-2000);
const key = (provider: McpProvider, name: string) => `${provider}\0${name}`;
const mcpProvider = (provider: Provider): provider is McpProvider => MCP_PROVIDERS.some(p => p === provider);
// The providers with a per-server MCP logout and pending logout records.
type LogoutProvider = Exclude<McpProvider, "grok">;
const COMMANDS = {
  claude: {
    list: ["mcp", "list"], get: (name: string) => ["mcp", "get", name],
    add: (server: ConnectorServer) => ["mcp", "add", "--transport", "http", "--scope", "user", server.name, server.url],
    login: (name: string) => ["mcp", "login", name], logout: (name: string) => ["mcp", "logout", name], remove: (name: string) => ["mcp", "remove", name, "-s", "user"],
  },
  codex: {
    list: ["mcp", "list", "--json"], get: () => null,
    add: (server: ConnectorServer) => ["mcp", "add", server.name, "--url", server.url],
    login: (name: string) => ["mcp", "login", name], logout: (name: string) => ["mcp", "logout", name], remove: (name: string) => ["mcp", "remove", name],
  },
} as const;
// Grok has no MCP logout: its remove drops the server's token with the registration. Its list carries no sign-in, which
// `doctor <name>` reads by starting that server.
const GROK = {
  list: ["mcp", "list", "--json"], doctor: (name: string) => ["mcp", "doctor", name, "--json"],
  add: (server: ConnectorServer) => ["mcp", "add", server.name, server.url], login: (name: string) => ["mcp", "login", name], remove: (name: string) => ["mcp", "remove", name],
} as const;
// The token files every Grok fence lets a process write, and the temporary names Grok replaces files through
// (agentAuth/fence.ts).
const GROK_TOKEN_PATHS = [".grok/mcp_credentials.json", ".grok/mcp_credentials.lock"];
const GROK_TMP = /^\.[0-9]+\.[0-9]+\.tmp$/;
const GROK_CONFIG = ".grok/config.toml";
// Doan opens the link once; a Grok that starts honoring BROWSER still opens none (POSTMORTEM 2026-10-30 'Doan opened a
// second Codex sign-in page').
const NO_BROWSER = "/usr/bin/true";

// One attempt per provider, and every command chain that can change a profile's registrations runs in that provider's
// queue (ARCHITECTURE §7 'MCP connectors'). Status reads run beside it: they never rewrite the config.
export class McpService implements McpConversationFacts {
  private revision = 0;
  private antigravity?: AntigravityMcpSnapshot;
  private readonly antigravityTurns = new Set<symbol>();
  private repairingAntigravityOptIn = false;
  private attempts = new Map<McpProvider, Attempt>();
  private reads = new Map<McpProvider, Owner>();
  private checks = new Map<McpProvider, Map<string, CheckOutcome>>();
  private failures = new Map<string, McpFailure>();
  private removeFailures = new Set<string>();
  private generations = new Map<McpProvider, number>();
  private lastChanged = new Map<McpProvider, string>();
  private readyKeys = new Map<McpProvider, string | null>();
  private again = new Set<McpProvider>();
  // Pending retries and reconciles, owned like attempts and reads so a sign-out (stopProvider) and quit stop them.
  private chores = new Map<McpProvider, Set<Owner>>();
  private started = new Set<McpProvider>();
  // Providers whose reads and chores a sign-in or sign-out stopped (stopProvider), to run again once it ends.
  private halted = new Set<McpProvider>();
  private queues = new Map<McpProvider | "antigravity", Promise<void>>();
  private pending = new Set<Promise<unknown>>();
  // Each attempt's and read's own work, for a stop that waits for exactly those.
  private works = new Map<Owner, Promise<unknown>>();
  private closed = false;
  private readonly limits: typeof LIMITS;
  private readonly hookLinks: typeof fileHookLinks;
  private readonly baseArgs: Record<McpProvider, string[]>;
  private readonly newId: () => string;
  constructor(private readonly options: McpServiceOptions) {
    this.limits = { ...LIMITS, ...options.limits };
    this.hookLinks = options.hookLinks ?? fileHookLinks;
    this.baseArgs = options.baseArgs ?? { claude: PROVIDER_AUTH.claude.args, codex: PROVIDER_AUTH.codex.args, grok: PROVIDER_AUTH.grok.args };
    this.newId = options.newId ?? randomUUID;
  }

  snapshot(): McpSnapshot {
    const read = this.options.store.connectors();
    const servers = this.servers();
    const everConnected = read.ok ? read.file.everConnected : {};
    const busy = this.attempts.size > 0;
    return {
      revision: this.revision, file: read.ok ? "ok" : read.code,
      antigravity: this.antigravity ??= this.readAntigravity(),
      servers: servers.map(server => ({
        name: server.name, label: server.label, url: server.url, preset: server.preset,
        removable: !server.preset && read.ok && !busy, removeFailed: this.removeFailures.has(server.name),
      })),
      providers: MCP_PROVIDERS.map(provider => {
        const readiness = this.options.readiness(provider), attempt = this.attempts.get(provider) ?? null;
        return {
          provider, lastChanged: this.lastChanged.get(provider) ?? null, generation: this.generation(provider),
          rows: servers.map(server => ({
            name: server.name,
            view: connectorState({
              name: server.name, readiness, attempt: attempt && { name: attempt.name, kind: attempt.kind },
              check: { reading: this.reads.has(provider), last: this.checks.get(provider)?.get(server.name) ?? null },
              everConnected: (everConnected[server.name] ?? []).includes(provider),
              // Records and an unknown (unreadable or newer) pending file alike.
              blocked: this.options.store.blocked(provider, server.name),
            }),
            failure: this.failures.get(key(provider, server.name)) ?? null,
            link: attempt?.name === server.name && attempt.link !== null,
          })),
        };
      }),
    };
  }
  generation(provider: McpProvider): number { return this.generations.get(provider) ?? 0; }
  labels(): Record<string, string> { const read = this.options.store.connectors(); return connectorLabels(read.ok ? read.file.servers : []); }

  // Status commands use the network, so they run on entering the page, after an Add or an attempt, on Retry and when
  // the provider's sign-in changes, never on a timer (ARCHITECTURE §7 'MCP connectors').
  refresh(provider?: McpProvider): void {
    if (this.closed) return;
    if (provider === undefined) this.refreshAntigravity();
    for (const each of provider ? [provider] : MCP_PROVIDERS) {
      if (!this.options.readiness(each).ready) continue;
      // A read already running may have started before the change this refresh is for: read once more after it.
      if (this.reads.has(each)) { this.again.add(each); continue; }
      const owner: Owner = { stopped: false, processes: new Set() };
      this.reads.set(each, owner);
      this.work(owner, this.read(each, owner));
    }
  }

  setAntigravityReuse(enabled: boolean): Promise<McpAntigravityReuseReply> {
    const generation = this.options.auth.state("antigravity").generation;
    return this.exclusive("antigravity", async () => {
      const { auth, preferences, userDataDir, antigravityProfileDir } = this.options;
      const state = auth.state("antigravity"), { connection, attempt } = state;
      if (state.generation !== generation) return { ok: false, reason: "not_ready" };
      // A sign-out or replacement must win over a toggle from the section it is closing.
      if (this.closed || (attempt && attempt.kind !== "check") || auth.settling("antigravity")) return { ok: false, reason: "busy" };
      if (!connection) return { ok: false, reason: "not_ready" };
      const reply = await preferences.update({ antigravityReuseMcp: enabled });
      if (!reply.ok) return reply;
      const current = auth.state("antigravity");
      if (current.generation !== generation || current.connection?.connectionId !== connection.connectionId) {
        await this.resetAntigravityPreference();
        return { ok: false, reason: "not_ready", snapshot: preferences.read() };
      }

      const profileDir = antigravityProfileDir(connection.profile);
      try {
        if (enabled) {
          try { writeAntigravityMcpOptIn({ profileDir, userDataDir }, connection.connectionId); }
          catch (error) {
            console.error(`doan: could not write Antigravity MCP opt-in: ${message(error)}`);
            await this.resetAntigravityPreference();
            return { ok: false, reason: "write_failed", snapshot: preferences.read() };
          }
        } else if (this.antigravityTurns.size === 0 && !this.clearAntigravityProfile(profileDir)) {
          return { ok: false, reason: "cleanup_failed", snapshot: reply.snapshot };
        }
        return reply;
      } finally { this.refreshAntigravity(); }
    });
  }

  // The profile is shared across conversations. A turn that overlaps an open ACP process uses its existing settings.
  beginAntigravityTurn(profileDir: string): () => void {
    const { realHome, userDataDir } = this.options;
    if (this.antigravityTurns.size === 0) {
      const optIn = this.antigravityOptIn(profileDir);
      if (optIn === "off") this.repairAntigravityOptIn();
      const enabled = optIn === "on";
      // A failed sync never stops the turn: it runs without reused servers (POSTMORTEM 2026-11-26).
      try { syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled }); }
      catch (error) {
        console.error(`doan: Antigravity MCP profile sync failed: ${message(error)}`);
        if (enabled) {
          try { syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: false }); }
          catch (cleared) { console.error(`doan: Antigravity MCP profile could not be cleared: ${message(cleared)}`); }
        }
      }
    }
    const turn = Symbol();
    this.antigravityTurns.add(turn);
    return () => {
      if (!this.antigravityTurns.delete(turn) || this.antigravityTurns.size !== 0) return;
      if (this.antigravityOptIn(profileDir) === "off") this.clearAntigravityProfile(profileDir);
    };
  }

  private clearAntigravityProfile(profileDir: string): boolean {
    try {
      clearAntigravityMcpProfile({ profileDir, userDataDir: this.options.userDataDir });
      return true;
    } catch (error) {
      console.error(`doan: Antigravity MCP profile cleanup failed: ${message(error)}`);
      return false;
    }
  }

  // "unknown": the marker could not be read. Reuse stays off for now, but nothing resets the saved switch or the marker.
  private antigravityOptIn(profileDir?: string): "on" | "off" | "unknown" {
    const { auth, preferences, userDataDir, antigravityProfileDir } = this.options;
    const { connection } = auth.state("antigravity");
    if (!connection || preferences.read().preferences.antigravityReuseMcp !== true) return "off";
    try {
      return hasAntigravityMcpOptIn({ profileDir: profileDir ?? antigravityProfileDir(connection.profile), userDataDir }, connection.connectionId) ? "on" : "off";
    } catch (error) {
      console.error(`doan: Antigravity MCP opt-in could not be read: ${message(error)}`);
      return "unknown";
    }
  }

  private async resetAntigravityPreference(): Promise<void> {
    try {
      const reply = await this.options.preferences.update({ antigravityReuseMcp: false });
      if (!reply.ok) console.error(`doan: could not reset Antigravity MCP reuse (${reply.reason})`);
    } catch { console.error("doan: could not reset Antigravity MCP reuse"); }
  }

  private repairAntigravityOptIn(): void {
    if (this.closed || this.repairingAntigravityOptIn || !this.options.auth.state("antigravity").connection ||
      this.options.preferences.read().preferences.antigravityReuseMcp !== true) return;
    this.repairingAntigravityOptIn = true;
    // A toggle can install its marker after saving. Recheck after that operation has completed.
    void this.track(this.exclusive("antigravity", async () => {
      const { auth, preferences } = this.options;
      const { connection, attempt } = auth.state("antigravity");
      if (!this.closed && connection && (!attempt || attempt.kind === "check") && !auth.settling("antigravity") &&
        preferences.read().preferences.antigravityReuseMcp === true && this.antigravityOptIn() === "off") {
        await this.resetAntigravityPreference();
      }
    }).finally(() => { this.repairingAntigravityOptIn = false; }));
  }

  private readAntigravity(): AntigravityMcpSnapshot {
    const configPath = `~/${ANTIGRAVITY_USER_CONFIG_REL}`;
    const optIn = this.antigravityOptIn();
    if (optIn !== "on") {
      if (optIn === "off") this.repairAntigravityOptIn();
      return { enabled: false, configState: null, servers: [], configPath };
    }
    const { realHome, userDataDir } = this.options;
    const { configState, servers } = readAntigravityMcpConfig(antigravityUserConfigPath(realHome), userDataDir);
    return { enabled: true, configState, servers, configPath };
  }

  private refreshAntigravity(): void {
    this.antigravity = this.readAntigravity();
    this.changed();
  }

  add(text: string): McpAddReply {
    const parsed = parseConnectorUrl(text);
    if (!parsed.ok) return { ok: false, reason: parsed.reason };
    const read = this.options.store.connectors();
    if (!read.ok) return { ok: false, reason: "file_unreadable" };
    const taken = connectorWithUrl(parsed.url, read.file.servers);
    if (taken) return { ok: false, reason: "duplicate", name: this.servers().find(server => server.name === taken)?.label ?? taken };
    const name = connectorName(parsed.url, read.file.servers.map(server => server.name));
    const written = this.options.store.patch({ add: { name, url: parsed.url } });
    if (!written.ok) return { ok: false, reason: written.code === "write_failed" ? "write_failed" : "file_unreadable" };
    this.changed();
    // The new server has no status yet, so it reads as Checking with Connect disabled until a read answers for it.
    for (const provider of MCP_PROVIDERS) this.refresh(provider);
    return { ok: true, name };
  }

  // An inspected connector exposes an opaque endpoint proof instead of authentication-bearing URL fields.
  connectorTarget(provider: McpProvider, name: string): ControlConnectorTarget | null {
    const snapshot = this.snapshot(), section = snapshot.providers.find(item => item.provider === provider), server = snapshot.servers.find(item => item.name === name);
    if (this.closed || !section || !server) return null;
    return { provider, name, serverState: createHash("sha256").update(server.url).digest("hex"), generation: section.generation, accountGeneration: this.options.auth.state(provider).generation };
  }

  // A generation-bound reuse toggle reports its saved facts and whether active ACP turns keep their tools.
  async controlReuse(generation: number, enabled: boolean): Promise<ControlExecution> {
    const auth = this.options.auth.state("antigravity");
    if (!auth.connection || auth.generation !== generation) return { status: "blocked", data: { reason: "state_changed" } };
    const reply = await this.setAntigravityReuse(enabled), current = this.options.auth.state("antigravity");
    return { status: current.generation !== generation ? "blocked" : reply.ok ? "completed" : reply.reason === "busy" || reply.reason === "not_ready" ? "blocked" : "failed",
      data: { reply, enabled: this.snapshot().antigravity.enabled, configState: this.snapshot().antigravity.configState, appliesFromNextTurn: this.antigravityTurns.size > 0 } };
  }

  // A removal proof includes the fixed URL and every provider/account generation affected by global removal.
  removalTarget(name: string): ControlConnectorRemoval | null {
    if (this.closed) return null;
    const snapshot = this.snapshot(), server = snapshot.servers.find(item => item.name === name && item.removable);
    if (!server) return null;
    const states = snapshot.providers.map(section => { const auth = this.options.auth.state(section.provider); return [section.provider, section.generation, auth.generation, auth.connection?.connectionId ?? null]; });
    return { name, expectedState: createHash("sha256").update(JSON.stringify([name, server.url, states])).digest("hex") };
  }

  // Executes only a still-current inspected removal and reports the actual shared cleanup result.
  async controlRemove(target: ControlConnectorRemoval): Promise<ControlExecution> {
    const current = this.removalTarget(target.name);
    if (!current || current.expectedState !== target.expectedState) return { status: "blocked", data: { reason: "state_changed" } };
    const reply = this.remove(target.name); if (!reply.ok) return { status: "blocked", data: reply };
    const attempt = this.attempts.get("claude"); if (!attempt) return { status: "failed", data: { outcome: "unknown" } };
    await this.works.get(attempt);
    const snapshot = this.snapshot(), removed = !snapshot.servers.some(server => server.name === target.name);
    return { status: removed ? "completed" : "partial", data: { removed, providers: snapshot.providers.map(section => ({ provider: section.provider, generation: section.generation, row: section.rows.find(row => row.name === target.name) ?? null })) } };
  }

  // Pins an inspected server and account, then observes only the admitted attempt and its settled public facts.
  async control(target: ControlConnectorTarget, action: ControlConnectorAction): Promise<ControlExecution> {
    const snapshot = this.snapshot(), section = snapshot.providers.find(item => item.provider === target.provider);
    const server = snapshot.servers.find(item => item.name === target.name), row = section?.rows.find(item => item.name === target.name);
    const auth = this.options.auth.state(target.provider), account = auth.connection?.connectionId;
    if (this.closed || !account || auth.generation !== target.accountGeneration || section?.generation !== target.generation || !server || createHash("sha256").update(server.url).digest("hex") !== target.serverState || !row ||
      (action === "open_link" ? !row.link : row.view.action !== action || row.view.disabled !== null)) return { status: "blocked", data: { reason: "state_changed" } };
    if (action === "open_link") { const reply = await this.openLink(target.provider, target.name); return { status: reply.ok ? "completed" : "blocked", data: reply }; }
    let attempt = this.attempts.get(target.provider);
    if (action === "retry") this.refresh(target.provider);
    else {
      const reply = action === "cancel" ? this.cancel(target.provider, target.name) : action === "disconnect" ? this.disconnect(target.provider, target.name) : this.connect(target.provider, target.name);
      if (!reply.ok) return { status: "blocked", data: reply };
      attempt = this.attempts.get(target.provider) ?? attempt;
      if (attempt) await this.works.get(attempt);
    }
    // end() refreshes status; a read already in flight may be followed once by the required fresh read.
    for (let read = 0; read < 2; read++) {
      const owner = this.reads.get(target.provider); if (!owner) break;
      await this.works.get(owner);
    }
    const current = this.options.auth.state(target.provider), after = this.snapshot();
    if (current.generation !== target.accountGeneration || current.connection?.connectionId !== account || after.servers.find(item => item.name === target.name)?.url !== server.url)
      return { status: "blocked", data: { reason: "state_changed" } };
    const result = after.providers.find(item => item.provider === target.provider)?.rows.find(item => item.name === target.name);
    if (attempt?.stopped && action !== "retry") return { status: action === "cancel" ? "completed" : "cancelled", data: { outcome: "cancelled", row: result } };
    const completed = !!result && !result.failure && (action === "disconnect" ? result.view.status === "not_connected" : action === "retry" ?
      !["checking", "check_failed", "connecting", "disconnecting", "removing"].includes(result.view.status) : result.view.status === "connected");
    return { status: completed ? "completed" : "failed", data: { row: result ?? null } };
  }

  connect(provider: McpProvider, name: string): McpReply {
    const server = this.servers().find(each => each.name === name);
    if (this.closed || this.attempts.has(provider)) return { ok: false, reason: "busy" };
    if (!server) return { ok: false, reason: "not_found" };
    this.failures.delete(key(provider, name));
    const attempt = this.begin([provider], name, "connect");
    this.work(attempt, this.exclusive(provider, () => this.connectFlow(provider, server, attempt)).finally(() => this.end(attempt)));
    return { ok: true };
  }

  disconnect(provider: McpProvider, name: string): McpReply {
    const server = this.servers().find(each => each.name === name);
    if (this.closed || this.attempts.has(provider)) return { ok: false, reason: "busy" };
    if (!server) return { ok: false, reason: "not_found" };
    this.failures.delete(key(provider, name));
    const attempt = this.begin([provider], name, "disconnect");
    this.work(attempt, this.exclusive(provider, () => this.disconnectFlow(provider, server, attempt)).finally(() => this.end(attempt)));
    return { ok: true };
  }

  // Only a URL server, and only while no provider runs an attempt: Remove touches every provider's profile.
  remove(name: string): McpReply {
    const read = this.options.store.connectors();
    if (!read.ok) return { ok: false, reason: "file_unreadable" };
    if (!read.file.servers.some(server => server.name === name)) return { ok: false, reason: "not_found" };
    if (this.closed || this.attempts.size) return { ok: false, reason: "busy" };
    this.removeFailures.delete(name);
    const attempt = this.begin([...MCP_PROVIDERS], name, "remove");
    this.work(attempt, this.removeFlow(name, attempt).finally(() => this.end(attempt)));
    return { ok: true };
  }

  // A cancelled Connect returns to its previous state without a failure.
  cancel(provider: McpProvider, name: string): McpReply {
    const attempt = this.attempts.get(provider);
    if (!attempt || attempt.kind !== "connect" || attempt.name !== name) return { ok: false, reason: "stale" };
    this.failures.delete(key(provider, name));
    this.stop(attempt);
    this.changed();
    return { ok: true };
  }

  async openLink(provider: McpProvider, name: string): Promise<McpReply> {
    const attempt = this.attempts.get(provider);
    if (!attempt || attempt.kind !== "connect" || attempt.name !== name || attempt.stopped || !attempt.link) return { ok: false, reason: "stale" };
    try { await this.options.openExternal(attempt.link); return { ok: true }; } catch { return { ok: false, reason: "open_failed" }; }
  }

  // Every agent-auth change. A provider whose verified connection is new (app start, sign-in, replacement commit)
  // retries its pending logouts, reconciles and reads its statuses; one that lost its connection forgets its reads.
  authChanged(provider: Provider): void {
    if (provider === "antigravity") {
      if (!this.closed) this.refreshAntigravity();
      return;
    }
    if (!mcpProvider(provider)) return;
    const state = this.options.auth.state(provider);
    // A Claude without a Doan connection signed out with `claude auth logout`, which clears its MCP tokens.
    if (provider === "claude" && !state.connection) this.options.store.clearProvider("claude");
    // Codex keys MCP tokens by server name and URL only, so its pending logouts are retried at start whether or not
    // Codex is signed in (ARCHITECTURE §7 'MCP connectors').
    if (!this.started.has(provider)) {
      this.started.add(provider);
      if (provider === "codex" && !this.closed) this.chore(provider, owner => this.retryPending(provider, null, owner).then(() => {}));
    }
    const ready = this.readyKey(provider);
    // A cancelled or failed sign-in or sign-out ends with the same ready key, so nothing below queues again the work it
    // stopped (POSTMORTEM 2026-11-05).
    const resume = this.halted.has(provider) && !state.attempt && !this.options.auth.settling(provider);
    if (resume) this.halted.delete(provider);
    if (ready !== (this.readyKeys.get(provider) ?? null)) {
      this.readyKeys.set(provider, ready);
      if (!state.connection) this.checks.delete(provider);
      if (ready && !this.closed) this.chore(provider, owner => this.prepare(provider, owner), () => this.refresh(provider));
    } else if (resume && ready && !this.closed) this.chore(provider, owner => this.prepare(provider, owner), () => this.refresh(provider));
    if (resume && !ready && provider === "codex" && !this.closed) this.chore(provider, owner => this.retryPending(provider, null, owner).then(() => {}));
    this.changed();
  }

  // agentAuth's stopRuns for a sign-out or replacement: the provider's attempt and reads stop without a failure, and
  // their leases go once their process groups are gone (the drain waits for them).
  async stopProvider(provider: Provider): Promise<void> {
    if (!mcpProvider(provider)) return;
    const owners = [this.attempts.get(provider), this.reads.get(provider), ...this.chores.get(provider) ?? []].filter(owner => owner !== undefined);
    if (this.reads.has(provider) || this.chores.get(provider)?.size) this.halted.add(provider);
    for (const owner of owners) this.stop(owner);
    await Promise.allSettled(owners.map(owner => this.works.get(owner)));
  }

  // Quit cancels every attempt and read, which then write nothing.
  async quit(): Promise<void> {
    this.closed = true;
    for (const attempt of new Set(this.attempts.values())) this.stop(attempt);
    for (const read of this.reads.values()) this.stop(read);
    for (const chores of this.chores.values()) for (const chore of chores) this.stop(chore);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.idle(), new Promise(resolve => { timer = setTimeout(resolve, QUIT_WAIT_MS); timer.unref(); })]);
    clearTimeout(timer);
  }

  // Resolves when no attempt, read or retry is running.
  async idle(): Promise<void> { while (this.pending.size) await Promise.allSettled([...this.pending]); }

  // The MCP step of an agent-auth sign-out or replacement. Server names come from the provider's own list, so a broken
  // connectors file does not stop it; a failed Codex logout is recorded and blocks Connect until a retry succeeds.
  async logoutForAuth(provider: Provider, request: McpLogoutRequest): Promise<{ failed: string[] }> {
    if (provider === "antigravity") {
      // The auth manager invokes this after draining runs, and only for sign-out or a committed replacement.
      return this.exclusive(provider, async () => {
        try { this.clearAntigravityProfile(request.profileDir); }
        finally {
          await this.resetAntigravityPreference();
          this.refreshAntigravity();
        }
        return { failed: [] };
      });
    }
    if (!mcpProvider(provider)) return { failed: [] };
    if (mcpHistoryCleared({ provider, kind: request.kind, previousAccountId: request.previousAccountId, nextAccountId: request.nextAccountId })) {
      this.checks.delete(provider);
      this.options.store.patch({ clearHistory: provider });
    }
    // Grok has no per-server logout and records nothing: its vault drops the MCP tokens with the sign-in.
    if (provider === "grok") return { failed: [] };
    // A Claude sign-out (its `auth logout` clears MCP tokens) or a same-account replacement logs nothing out, so the
    // provider's list (a network health check) is not read.
    const probe: McpLogoutInput = { provider, kind: request.kind, previousAccountId: request.previousAccountId, nextAccountId: request.nextAccountId, servers: [PRESETS[0]!.name] };
    if (!mcpLogoutPlan(probe).logout.length) return { failed: [] };
    try {
      return await this.exclusive(provider, async () => {
        // Recorded before the list and the logouts, and cleared below for each server that needs none: a replacement's
        // new account is already committed, and nothing re-runs this step after a quit or crash.
        const earlier = new Set(this.options.store.pending(provider).map(entry => entry.name)), ours = new Set<string>();
        const hold = (servers: readonly { name: string; url: string | null }[]) => {
          const added = servers.flatMap(server => !earlier.has(server.name) && !ours.has(server.name) && server.url ? [{ provider, name: server.name, url: server.url }] : []);
          for (const entry of added) ours.add(entry.name);
          if (added.length) this.options.store.record(added);
        };
        const config = this.profileServers(provider, request.profileDir) ?? [];
        hold([...config, ...this.servers()]);
        const listed = await this.listForAuth(provider, request);
        // A server the list shows signed out holds no token to log out; its logout could fail for that alone and
        // leave a record that blocks Connect without cause. Unknown statuses are logged out.
        const holding = listed.servers.filter(server => server.authenticated !== false);
        hold(holding);
        const input: McpLogoutInput = { provider, kind: request.kind, previousAccountId: request.previousAccountId, nextAccountId: request.nextAccountId, servers: holding.map(server => server.name) };
        const failed: string[] = [];
        for (const name of mcpLogoutPlan(input).logout) {
          const run = await request.run(COMMANDS[provider].logout(name)).catch(() => null);
          if (run?.code !== 0) { failed.push(name); console.error(`doan: ${provider} MCP logout of ${name} failed${run ? `: ${tail(run.stderr || run.stdout)}` : ""}`); }
        }
        const outcome = mcpLogoutOutcome(input, failed);
        const url = (name: string) => listed.servers.find(server => server.name === name)?.url ?? this.servers().find(server => server.name === name)?.url ?? null;
        // The staging profile also takes the signed-out registrations, which have nothing to carry over.
        const register = [...outcome.register, ...listed.servers.filter(server => server.authenticated === false && CONNECTOR_NAME.test(server.name)).map(server => server.name)];
        if (request.staging && register.length) {
          // A doan- registration Doan did not write (a URL it would not store) is left out, not fatal to the rest.
          const blocks = register.flatMap(name => {
            const at = url(name);
            try { return at ? [codexServerToml(name, at)] : []; }
            catch { console.error(`doan: ${provider} MCP server ${name} was not registered in the new profile: its URL is not one Doan writes`); return []; }
          });
          if (blocks.length) try { appendFileSync(join(request.staging, "config.toml"), `\n${blocks.join("\n")}`, { mode: 0o600 }); }
          catch (error) { console.error(`doan: ${provider} MCP servers could not be registered in the new profile`, message(error)); }
        }
        for (const name of outcome.unregister) {
          const run = await request.run(COMMANDS[provider].remove(name)).catch(() => null);
          if (run?.code !== 0) console.error(`doan: ${provider} MCP server ${name} could not be unregistered after its logout failed`);
        }
        const records = outcome.record.flatMap(name => { const at = url(name); return at ? [{ provider, name, url: at }] : []; });
        if (records.length) this.options.store.record(records);
        // Only a logout that succeeded counts as one: a server a lost pending file blocks stays blocked otherwise.
        const loggedOut = new Set(mcpLogoutPlan(input).logout.filter(name => !failed.includes(name)));
        for (const name of ours) if (!outcome.record.includes(name)) this.options.store.clear(provider, name, loggedOut.has(name));
        return { failed };
      });
    } finally {
      this.changed();
      this.refresh(provider);
    }
  }

  // Without the provider's list, every doan- server the profile config holds and every server Doan knows is logged out,
  // so a parser miss never drops a known server. The config is read before the provider logout may change it.
  private async listForAuth(provider: LogoutProvider, request: McpLogoutRequest): Promise<{ servers: ListedServer[] }> {
    const run = await request.run([...COMMANDS[provider].list]).catch(() => null);
    const servers = run && (provider === "claude" ? parseClaudeMcpList(run.stdout, run.code ?? -1) : run.code === 0 ? codexMcpServers(run.stdout) : null);
    if (servers) return { servers };
    const config = this.profileServers(provider, request.profileDir) ?? [];
    const known = this.servers().filter(server => !config.some(entry => entry.name === server.name)).map(server => ({ name: server.name, url: server.url, authenticated: null }));
    console.error(`doan: ${provider} MCP servers could not be listed for the logout; logging out ${config.length} from the profile's config and every known server`);
    return { servers: [...config, ...known] };
  }
  private profileServers(provider: LogoutProvider, profileDir: string): ListedServer[] | null {
    let text: string;
    // The provider process owns the profile and could leave a FIFO or a huge file here.
    try { text = readRegularFileSync(join(profileDir, provider === "codex" ? "config.toml" : ".claude.json")); } catch { return null; }
    return provider === "codex" ? codexConfigServers(text) : claudeConfigServers(text);
  }

  private async connectFlow(provider: McpProvider, server: ConnectorServer, attempt: Attempt): Promise<void> {
    try {
      // Connect retries the previous account's logout first and connects only after it succeeded.
      if (this.options.store.blocked(provider, server.name) && !await this.retryPending(provider, server.name, attempt, server.url)) throw new Failure("pending_logout");
      if (attempt.stopped) return;
      const hooked = provider === "claude" ? this.hookLinks(authTempDir(this.options.userDataDir), raw => this.linked(attempt, raw)) : null;
      let lost: boolean | void = false;
      try {
        const lease = await this.lease(provider);
        try {
          if (hooked) await this.claudeConnect(attempt, lease, server, hooked.env);
          else if (provider === "grok") await this.grokConnect(attempt, lease, server);
          else await this.codexConnect(attempt, lease, server);
        } finally { lost = await lease.release(); }
      } finally { hooked?.close(); }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() or quit() can set these while the awaited call runs
      if (attempt.stopped || this.closed) return;
      // Grok's token reaches its vault only through this write-back.
      if (provider === "grok" && lost === true) throw new Failure("storage_failed");
      this.options.store.patch({ everConnected: { name: server.name, provider, value: true } });
      this.succeeded(provider, server.name, { registered: true, authenticated: true });
    } catch (error) { this.failed(provider, server.name, attempt, error); }
  }

  // linkEnv goes to the login only: get and add start the stdio servers .claude.json names, which a fenced agent can
  // plant to write its own link into the file.
  private async claudeConnect(attempt: Attempt, lease: Lease, server: ConnectorServer, linkEnv: Record<string, string>): Promise<void> {
    const registration = await this.registered(attempt, lease, "claude", server.name);
    let registered = registration.server;
    if (attempt.stopped) return;
    if (registered === null) throw new Failure("failed", registration.exitCode);
    if (registered && staleUrl(registered.url, server.url)) { await this.dropStale(attempt, lease, "claude", server.name); registered = false; }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (attempt.stopped) return;
    if (!registered) await this.must(attempt, lease, "claude", COMMANDS.claude.add(server));
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (attempt.stopped) return;
    let missing = false, late = false, approval: ReturnType<typeof setTimeout> | undefined;
    const link = setTimeout(() => { missing = true; this.stop(attempt, false); }, this.limits.linkMs);
    attempt.onLink = () => {
      clearTimeout(link);
      approval ??= setTimeout(() => { late = true; this.stop(attempt, false); }, this.limits.approvalMs);
    };
    let login: Run, plaintext: boolean | null = false;
    try { login = await this.run(attempt, lease, "claude", COMMANDS.claude.login(server.name), { timeoutMs: null, pty: true, env: { ...lease.env, ...linkEnv } }); }
    finally {
      clearTimeout(link); clearTimeout(approval); attempt.onLink = null;
      // After the login's group is gone, on every way out (success, failure, limit, cancel): Claude falls back to a
      // plaintext file when the keychain fails, and none may stay behind.
      plaintext = this.scrubPlaintext(lease.profileDir);
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (attempt.stopped) return;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the link timer sets this during the login
    if (missing) throw new Failure("no_link", login.code);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the approval timer sets this during the login
    if (late) throw new Failure("approval_timeout", login.code);
    if (login.code !== 0) throw new Failure("failed", login.code);
    if (plaintext === null) throw new Failure("failed", login.code);
    if (plaintext) throw new Failure("storage_failed", login.code);
    const after = await this.claudeGet(attempt, lease, server.name);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (attempt.stopped) return;
    if (!after.ok || !after.facts.registered || !after.facts.authenticated) throw new Failure("failed", after.exitCode);
  }

  // `codex mcp add` opens the browser itself, so Doan opens nothing (POSTMORTEM 2026-10-30 'Doan opened a second Codex
  // sign-in page'). A registration left by a failed first attempt signs in with `codex mcp login`.
  private async codexConnect(attempt: Attempt, lease: Lease, server: ConnectorServer): Promise<void> {
    const listed = await this.codexList(attempt, lease);
    if (attempt.stopped) return;
    if (!listed.servers) throw new Failure("failed", listed.exitCode);
    let registered = listed.servers.find(each => each.name === server.name) ?? false;
    if (registered && staleUrl(registered.url, server.url)) { await this.dropStale(attempt, lease, "codex", server.name); registered = false; }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (attempt.stopped) return;
    const args = registered ? COMMANDS.codex.login(server.name) : COMMANDS.codex.add(server);
    const login = await this.run(attempt, lease, "codex", args, { timeoutMs: this.limits.approvalMs });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (attempt.stopped) return;
    if (login.timedOut || CODEX_CALLBACK_TIMEOUT.test(login.output)) throw new Failure("approval_timeout", login.code);
    if (login.code !== 0) throw new Failure("failed", login.code);
    const after = await this.codexList(attempt, lease);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (attempt.stopped) return;
    if (after.servers?.find(each => each.name === server.name)?.authenticated !== true) throw new Failure("failed", after.exitCode);
  }

  // `grok mcp login` prints its link on stderr and waits for the loopback callback; a registration whose token still
  // works ends at once with no link.
  private async grokConnect(attempt: Attempt, lease: Lease, server: ConnectorServer): Promise<void> {
    const listed = await this.grokList(attempt, lease);
    if (attempt.stopped) return;
    if (!listed.servers) throw new Failure("failed", listed.exitCode);
    let registered = listed.servers.find(each => each.name === server.name) ?? false;
    if (registered && staleUrl(registered.url, server.url)) { await this.dropStale(attempt, lease, "grok", server.name); registered = false; }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (attempt.stopped) return;
    if (!registered) await this.must(attempt, lease, "grok", GROK.add(server));
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (attempt.stopped) return;
    let missing = false, late = false, approval: ReturnType<typeof setTimeout> | undefined;
    const link = setTimeout(() => { missing = true; this.stop(attempt, false); }, this.limits.linkMs);
    attempt.onLink = () => {
      clearTimeout(link);
      approval ??= setTimeout(() => { late = true; this.stop(attempt, false); }, this.limits.approvalMs);
    };
    let login: Run;
    try {
      login = await this.run(attempt, lease, "grok", GROK.login(server.name), { timeoutMs: null, env: { ...lease.env, BROWSER: NO_BROWSER },
        onStderr: stderr => { const url = grokMcpLink(server.name, stderr); if (url) this.linked(attempt, url); } });
    } finally { clearTimeout(link); clearTimeout(approval); attempt.onLink = null; }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (attempt.stopped) return;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the link timer sets this during the login
    if (missing) throw new Failure("no_link", login.code);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the approval timer sets this during the login
    if (late) throw new Failure("approval_timeout", login.code);
    if (login.code !== 0) throw new Failure("failed", login.code);
    const after = await this.grokCheck(attempt, lease, server.name);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (attempt.stopped) return;
    if (!after.ok || !after.facts.registered || !after.facts.authenticated) throw new Failure("failed");
  }

  // A registration under the server's name at another URL (its reconcile failed or has not run yet) would sign in to
  // the old server while the row names the new one: it is logged out and removed first, and the Connect registers anew.
  private async dropStale(attempt: Attempt, lease: Lease, provider: McpProvider, name: string): Promise<void> {
    await this.unregister(attempt, lease, provider, name, true);
  }

  private async disconnectFlow(provider: McpProvider, server: ConnectorServer, attempt: Attempt): Promise<void> {
    try {
      const lease = await this.lease(provider);
      let lost: boolean | void = false;
      try {
        if (provider === "grok") await this.grokDisconnect(attempt, lease, server);
        else {
          const run = await this.run(attempt, lease, provider, COMMANDS[provider].logout(server.name), { timeoutMs: this.limits.commandMs });
          if (attempt.stopped) return;
          if (run.code !== 0) throw new Failure("disconnect_failed", run.code);
        }
      } finally { lost = await lease.release(); }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() or quit() can set these while the awaited call runs
      if (attempt.stopped || this.closed) return;
      // The vault would hand the token back to the next Grok process.
      if (provider === "grok" && lost === true) throw new Failure("disconnect_failed");
      // A disconnected row is Not connected, not Reconnect needed (PRODUCT §5 item 0 'Settings page', MCP Connectors).
      this.options.store.patch({ everConnected: { name: server.name, provider, value: false } });
      this.succeeded(provider, server.name, { registered: true, authenticated: false });
    } catch (error) {
      this.failed(provider, server.name, attempt, error instanceof Failure && error.code !== "busy" && error.code !== "not_ready" ? new Failure("disconnect_failed", error.exitCode) : error);
    }
  }

  // Grok has no logout: its remove drops the token, and the same name and URL are added back with none. Each step runs
  // only if still needed, so a Retry after a remove that succeeded only adds.
  private async grokDisconnect(attempt: Attempt, lease: Lease, server: ConnectorServer): Promise<void> {
    const listed = await this.grokList(attempt, lease);
    if (attempt.stopped) return;
    if (!listed.servers) throw new Failure("disconnect_failed", listed.exitCode);
    const steps = listed.servers.some(each => each.name === server.name) ? [GROK.remove(server.name), GROK.add(server)] : [GROK.add(server)];
    for (const args of steps) {
      const run = await this.run(attempt, lease, "grok", args, { timeoutMs: this.limits.commandMs });
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
      if (attempt.stopped) return;
      if (run.code !== 0) throw new Failure("disconnect_failed", run.code);
    }
  }

  // The connection whose sign-in can run MCP commands now; a change of it runs prepare(), which reconciles.
  private readyKey(provider: McpProvider): string | null {
    const state = this.options.auth.state(provider);
    return state.connection && state.verified && !state.expired && !this.options.auth.settling(provider) ? state.connection.connectionId : null;
  }

  // Logout before remove at every ready provider (Codex builds the keychain key from the registered URL), then out of
  // the file. A provider not ready is left to the reconcile that runs once it is (ARCHITECTURE §7 'MCP connectors').
  private async removeFlow(name: string, attempt: Attempt): Promise<void> {
    const touched: McpProvider[] = [];
    try {
      for (const provider of MCP_PROVIDERS) {
        if (this.readyKey(provider) === null) continue;
        const { removed, lost } = await this.exclusive(provider, async () => {
          const lease = await this.lease(provider);
          let removed: boolean;
          try { removed = await this.unregister(attempt, lease, provider, name, true); }
          catch (error) { await lease.release(); throw error; }
          return { removed, lost: await lease.release() === true };
        });
        if (attempt.stopped) return;
        if (provider === "grok" && removed && lost) throw new Error("Grok's vault was not written back after the remove");
        if (removed) touched.push(provider);
      }
      if (attempt.stopped || this.closed) return;
      const written = this.options.store.patch({ remove: name });
      if (!written.ok) throw new Error(`the connectors file was not written (${written.code})`);
      for (const provider of MCP_PROVIDERS) { this.failures.delete(key(provider, name)); this.checks.get(provider)?.delete(name); }
      for (const provider of touched) this.succeeded(provider, name);
    } catch (error) {
      if (attempt.stopped || this.closed) return;
      console.error(`doan: ${name} could not be removed: ${message(error)}`);
      this.removeFailures.add(name);
    }
  }

  // Logs a registered server out and removes it from one profile; false when it was not registered. strict: any
  // failure throws; otherwise (reconcile) failures are logged and the next server goes on.
  private async unregister(owner: Owner, lease: Lease, provider: McpProvider, name: string, strict: boolean): Promise<boolean> {
    const { server: registered, exitCode } = await this.registered(owner, lease, provider, name);
    if (owner.stopped) return false;
    if (registered === null) { if (strict) throw new Failure("failed", exitCode); return false; }
    if (!registered) return false;
    // Grok has no logout; its remove drops the token with the registration.
    if (provider !== "grok") {
      const logout = await this.run(owner, lease, provider, COMMANDS[provider].logout(name), { timeoutMs: this.limits.commandMs });
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
      if (owner.stopped) return false;
      // A logout can fail because there was no token to clear; only a server still signed in must not be removed.
      if (logout.code !== 0) {
        const after = await this.facts(owner, lease, provider, name);
        if (!after.ok || (after.facts.registered && after.facts.authenticated)) {
          if (strict) throw new Failure("failed", logout.code);
          console.error(`doan: ${provider} MCP logout of ${name} failed; its registration is kept`);
          return false;
        }
      }
    }
    const removed = await this.run(owner, lease, provider, provider === "grok" ? GROK.remove(name) : COMMANDS[provider].remove(name), { timeoutMs: this.limits.commandMs });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
    if (owner.stopped) return false;
    if (removed.code !== 0) {
      if (strict) throw new Failure("failed", removed.code);
      console.error(`doan: ${provider} MCP server ${name} could not be removed`);
      return false;
    }
    return true;
  }

  // Pending logouts first (app start retries them), then the doan- registrations neither a preset
  // nor in the file (ARCHITECTURE §7 'MCP connectors'). Both quietly wait for the next ready moment on any failure.
  private async prepare(provider: McpProvider, owner: Owner): Promise<void> {
    try { await this.retryPending(provider, null, owner); } catch (error) { console.error(`doan: ${provider} pending MCP logouts were not retried: ${message(error)}`); }
    if (owner.stopped || this.closed) return;
    try {
      const lease = await this.lease(provider);
      try {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() or quit() can set these while the awaited call runs
        if (owner.stopped || this.closed) return;
        const listed = provider === "claude" ? await this.claudeList(owner, lease) : (await (provider === "grok" ? this.grokList(owner, lease) : this.codexList(owner, lease))).servers;
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() or quit() can set these while the awaited call runs
        if (owner.stopped || this.closed) return;
        if (!listed) throw new Error("the server list could not be read");
        for (const name of reconcilePlan(listed, this.options.store.connectors())) {
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() or quit() can set these while the awaited call runs
          if (owner.stopped || this.closed) return;
          await this.unregister(owner, lease, provider, name, false);
        }
      } finally { await lease.release(); }
    } catch (error) { console.error(`doan: ${provider} MCP registrations were not reconciled: ${message(error)}`); }
  }

  // Claude's token sits in the live profile's keychain item; Codex's keychain key is name and URL hash only, so its logout
  // runs in a temporary CODEX_HOME holding that server. url: for a block the store holds without a record.
  private async retryPending(provider: McpProvider, only: string | null, owner: Owner, url?: string): Promise<boolean> {
    // Grok never records a pending logout (it has none), so nothing blocks it.
    if (provider === "grok") return true;
    let entries = this.options.store.pending(provider).filter(entry => only === null || entry.name === only);
    if (!entries.length && only !== null && url && this.options.store.blocked(provider, only)) entries = [{ provider, name: only, url }];
    if (!entries.length) return true;
    try {
      for (const entry of entries) {
        if (owner.stopped || this.closed) return false;
        const { done, exitCode } = provider === "codex" ? await this.codexPendingLogout(owner, entry.name, entry.url) : await this.claudePendingLogout(owner, entry.name);
        // A command whose attempt was stopped meanwhile never edits the pending file, even when it succeeded.
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() or quit() can set these while the awaited call runs
        if (owner.stopped || this.closed) return false;
        if (done) this.options.store.clear(provider, entry.name);
        else if (only !== null) throw new Failure("pending_logout", exitCode);
        else console.error(`doan: ${provider} pending MCP logout of ${entry.name} failed again`);
      }
    } finally { this.changed(); }
    return entries.every(entry => !this.options.store.blocked(provider, entry.name));
  }
  // Done when the logout exited 0, or when the server reads as holding no token afterwards: a logout can fail just
  // because there is nothing to clear, and that must not block Connect for good.
  private async claudePendingLogout(owner: Owner, name: string): Promise<LogoutResult> {
    const lease = await this.lease("claude");
    try {
      const run = await this.run(owner, lease, "claude", COMMANDS.claude.logout(name), { timeoutMs: this.limits.commandMs });
      if (owner.stopped || run.code === 0) return { done: run.code === 0, exitCode: run.code };
      const after = await this.claudeGet(owner, lease, name);
      return { done: after.ok && (!after.facts.registered || !after.facts.authenticated), exitCode: run.code };
    } finally { await lease.release(); }
  }
  private async codexPendingLogout(owner: Owner, name: string, url: string): Promise<LogoutResult> {
    // Under userData, which the fence closes: this unfenced Codex loads the home's .env and config.toml.
    const tmp = authTempDir(this.options.userDataDir);
    mkdirSync(tmp, { recursive: true, mode: 0o700 });
    const home = mkdtempSync(join(tmp, "doan-mcp-logout-"));
    try {
      writeFileSync(join(home, "config.toml"), codexServerToml(name, url), { mode: 0o600 });
      const launched = await this.options.auth.environment("codex", home);
      if (owner.stopped || this.closed) return { done: false, exitCode: null };
      const lease: Lease = { ...launched, profileDir: home, release: async () => {} };
      const run = await this.run(owner, lease, "codex", COMMANDS.codex.logout(name), { timeoutMs: this.limits.commandMs });
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the awaited call runs
      if (owner.stopped || run.code === 0) return { done: run.code === 0, exitCode: run.code };
      // The keychain entry is keyed by name and URL, so this home's list says whether a token is left.
      const after = (await this.codexRead(owner, lease))(name);
      return { done: after.ok && (!after.facts.registered || !after.facts.authenticated), exitCode: run.code };
    } finally { rmSync(home, { recursive: true, force: true }); }
  }

  private async read(provider: McpProvider, owner: Owner): Promise<void> {
    // A read that began before a successful Connect, Disconnect or Remove may have run before the change, so its result is
    // dropped and the read that end() asked for reads afresh.
    const started = this.generation(provider);
    this.changed();
    try {
      let lease: Lease;
      try { lease = await this.options.auth.acquire(provider, "mcp"); } catch { return; }
      try {
        const servers = this.servers();
        const outcomes = new Map<string, CheckOutcome>();
        if (provider === "codex") {
          // One list answers for every server.
          const read = await this.codexRead(owner, lease);
          for (const server of servers) outcomes.set(server.name, read(server.name, server.url));
        } else if (provider === "grok") {
          const read = await this.grokRead(owner, lease);
          await Promise.all(servers.map(async server => { outcomes.set(server.name, await read(server.name, server.url)); }));
        } else await Promise.all(servers.map(async server => { outcomes.set(server.name, await this.claudeGet(owner, lease, server.name, server.url)); }));
        if (owner.stopped || this.closed || this.generation(provider) !== started) return;
        this.checks.set(provider, outcomes);
      } finally { await lease.release(); }
    } finally {
      if (this.reads.get(provider) === owner) this.reads.delete(provider);
      this.changed();
      if (this.again.delete(provider)) this.refresh(provider);
    }
  }

  // Whether a server is registered, whatever its sign-in reads as, so an unreachable server stays removable. url is null
  // when the output names none. false: not registered; null: unreadable.
  private async registered(owner: Owner, lease: Lease, provider: McpProvider, name: string): Promise<{ server: { url: string | null } | false | null; exitCode: number | null }> {
    if (provider !== "claude") {
      const { servers, exitCode } = await (provider === "grok" ? this.grokList(owner, lease) : this.codexList(owner, lease));
      return { server: servers ? servers.find(server => server.name === name) ?? false : null, exitCode };
    }
    const run = await this.run(owner, lease, "claude", COMMANDS.claude.get(name), { timeoutMs: this.limits.commandMs });
    const facts = run.timedOut ? null : parseClaudeMcpGet(name, run.output, run.code ?? -1);
    const registration = { url: claudeMcpGetUrl(name, run.output) };
    if (facts) return { server: facts.registered && registration, exitCode: run.code };
    return { server: run.code === 0 && run.output.split("\n")[0]?.trim() === `${name}:` ? registration : null, exitCode: run.code };
  }

  // One server's status: `claude mcp get <name>`, or its entry in `codex mcp list --json`.
  private async facts(owner: Owner, lease: Lease, provider: LogoutProvider, name: string): Promise<CheckOutcome> {
    return provider === "claude" ? this.claudeGet(owner, lease, name) : (await this.codexRead(owner, lease))(name);
  }
  // url: the stored URL, for a status read; a registration of another URL under the name is not that server, so it reads
  // as not registered (POSTMORTEM 2026-11-18). Logout checks pass none: they read whatever is registered.
  private async codexRead(owner: Owner, lease: Lease): Promise<(name: string, url?: string) => CheckOutcome> {
    const run = await this.run(owner, lease, "codex", [...COMMANDS.codex.list], { timeoutMs: this.limits.commandMs });
    const servers = run.timedOut || run.code !== 0 ? null : codexMcpServers(run.output);
    return (name, url) => {
      if (run.timedOut) return { ok: false, reason: "timeout" };
      if (run.code !== 0) return { ok: false, reason: "failed" };
      if (!servers) return { ok: false, reason: "unparsable" };
      const found = servers.find(server => server.name === name);
      if (!found || (url !== undefined && staleUrl(found.url, url))) return { ok: true, facts: { registered: false } };
      return found.authenticated === null ? { ok: false, reason: "unparsable" } : { ok: true, facts: { registered: true, authenticated: found.authenticated } };
    };
  }
  private async claudeGet(owner: Owner, lease: Lease, name: string, url?: string): Promise<CheckOutcome & { exitCode: number | null }> {
    const run = await this.run(owner, lease, "claude", COMMANDS.claude.get(name), { timeoutMs: this.limits.commandMs });
    if (run.timedOut) return { ok: false, reason: "timeout", exitCode: run.code };
    const facts = parseClaudeMcpGet(name, run.output, run.code ?? -1);
    if (facts?.registered && url !== undefined && staleUrl(claudeMcpGetUrl(name, run.output), url)) return { ok: true, facts: { registered: false }, exitCode: run.code };
    if (facts) return { ok: true, facts, exitCode: run.code };
    return { ok: false, reason: run.code === 0 || run.code === 1 ? "unparsable" : "failed", exitCode: run.code };
  }
  private async codexList(owner: Owner, lease: Lease): Promise<{ servers: ListedServer[] | null; exitCode: number | null }> {
    const run = await this.run(owner, lease, "codex", [...COMMANDS.codex.list], { timeoutMs: this.limits.commandMs });
    return { servers: run.code === 0 ? codexMcpServers(run.output) : null, exitCode: run.code };
  }
  // One list for every server, then `doctor` for each registered one at its stored URL: an unregistered server is not
  // started. url: as codexRead.
  private async grokRead(owner: Owner, lease: Lease): Promise<(name: string, url?: string) => Promise<CheckOutcome>> {
    const list = await this.run(owner, lease, "grok", [...GROK.list], { timeoutMs: this.limits.commandMs });
    const servers = list.timedOut || list.code !== 0 ? null : grokMcpServers(list.stdout);
    return async (name, url) => {
      if (list.timedOut) return { ok: false, reason: "timeout" };
      if (list.code !== 0) return { ok: false, reason: "failed" };
      if (!servers) return { ok: false, reason: "unparsable" };
      const found = servers.find(server => server.name === name);
      if (!found || (url !== undefined && staleUrl(found.url, url))) return { ok: true, facts: { registered: false } };
      const doctor = await this.run(owner, lease, "grok", GROK.doctor(name), { timeoutMs: this.limits.commandMs });
      if (doctor.timedOut) return { ok: false, reason: "timeout" };
      const facts = grokMcpStatus(name, { stdout: list.stdout, code: list.code }, doctor);
      return facts ? { ok: true, facts } : { ok: false, reason: "unparsable" };
    };
  }
  private async grokCheck(owner: Owner, lease: Lease, name: string): Promise<CheckOutcome> { return (await this.grokRead(owner, lease))(name); }
  private async grokList(owner: Owner, lease: Lease): Promise<{ servers: ListedServer[] | null; exitCode: number | null }> {
    const run = await this.run(owner, lease, "grok", [...GROK.list], { timeoutMs: this.limits.commandMs });
    return { servers: run.code === 0 ? grokMcpServers(run.stdout) : null, exitCode: run.code };
  }
  private async claudeList(owner: Owner, lease: Lease): Promise<ListedServer[] | null> {
    const run = await this.run(owner, lease, "claude", [...COMMANDS.claude.list], { timeoutMs: this.limits.commandMs });
    return parseClaudeMcpList(run.output, run.code ?? -1);
  }
  private async must(owner: Owner, lease: Lease, provider: McpProvider, args: string[]): Promise<void> {
    const run = await this.run(owner, lease, provider, args, { timeoutMs: this.limits.commandMs });
    if (!owner.stopped && run.code !== 0) throw new Failure("failed", run.code);
  }

  // Resolves only after the process group is gone, so no result outruns its process.
  // onStderr: the stderr so far, after each piece of it.
  private async run(owner: Owner, lease: Lease, provider: McpProvider, args: readonly string[], options: { timeoutMs: number | null; pty?: boolean; env?: Record<string, string>; cwd?: string; onStderr?: (stderr: string) => void }): Promise<Run> {
    if (owner.stopped) return { code: null, output: "", stdout: "", stderr: "", timedOut: false };
    const spawn = options.pty ? this.options.spawnPty : this.options.spawn;
    const fence = provider === "codex" ? undefined : provider === "grok" ? this.options.fence && { ...this.options.fence, mcpConfig: true } : this.options.fence, env = options.env ?? lease.env;
    if (provider !== "codex" && fenceMissing(this.options.fence, this.options.fenceRule)) throw new Failure("failed");
    // Only the sign-in's login carries a link file, which its fence reopens to that process alone.
    const authLink = env[AUTH_LINK_FILE];
    const launch = fence ? profileFencedCommand(provider, authLink === undefined ? fence : { ...fence, authLink }, lease.profileDir, lease.command, [...this.baseArgs[provider], ...args]) : { command: lease.command, args: [...this.baseArgs[provider], ...args] };
    if (!launch) throw new Failure("failed");
    if (provider === "grok") this.clearGrokLeftovers(lease.profileDir);
    let child: AuthProcess;
    try { child = spawn(launch.command, launch.args, { cwd: options.cwd ?? lease.profileDir, env }); }
    catch { throw new Failure("failed"); }
    owner.processes.add(child);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the injected spawn can run code that stops the owner
    if (owner.stopped) child.stop();
    let output = "", stdout = "", stderr = "", timedOut = false, timer: ReturnType<typeof setTimeout> | undefined;
    child.onOutput((text, stream) => {
      if (output.length < OUTPUT_LIMIT) output += text;
      if (stream !== "stderr") { if (stdout.length < OUTPUT_LIMIT) stdout += text; return; }
      if (stderr.length < OUTPUT_LIMIT) stderr += text;
      options.onStderr?.(stderr);
    });
    if (options.timeoutMs !== null) timer = setTimeout(() => { timedOut = true; child.stop(); }, options.timeoutMs);
    try {
      const code = await child.exit;
      await child.gone;
      if (provider === "grok" && (args[1] === "add" || args[1] === "remove")) this.checkGrokConfig(lease.profileDir, code);
      return { code, output, stdout, stderr, timedOut };
    } finally { clearTimeout(timer); owner.processes.delete(child); }
  }

  private async lease(provider: McpProvider): Promise<Lease> {
    try { return await this.options.auth.acquire(provider, "mcp"); }
    catch (error) { throw new Failure(message(error) === "busy" ? "busy" : "not_ready"); }
  }

  // The hook's link, checked by mcpAuthLink (main fixes every URL it opens); the first accepted link opens in the
  // browser, a later one replaces it for Open again.
  private linked(attempt: Attempt, raw: string): void {
    const url = mcpAuthLink(raw);
    if (!url) return;
    if (attempt.stopped || attempt.link === url) return;
    const first = attempt.link === null;
    attempt.link = url;
    attempt.onLink?.(url);
    if (first) void this.options.openExternal(url).catch(() => console.error("doan: MCP connect link failed (open_failed)"));
    this.changed();
  }

  // Background work on one provider's profile, in its queue and owned so stopProvider and quit stop and reap it.
  private chore(provider: McpProvider, step: (owner: Owner) => Promise<void>, then?: () => void): void {
    const owner: Owner = { stopped: false, processes: new Set() };
    const chores = this.chores.get(provider) ?? new Set<Owner>();
    chores.add(owner); this.chores.set(provider, chores);
    this.work(owner, this.exclusive(provider, async () => { if (!owner.stopped && !this.closed) await step(owner); })
      .catch(error => console.error(`doan: ${provider} MCP background work failed: ${message(error)}`))
      .finally(() => { chores.delete(owner); if (!owner.stopped && !this.closed) then?.(); }));
  }
  // Token paths and temporary names keep only regular files (ARCHITECTURE 'Grok MCP fence'); a single-name temporary file
  // may be a concurrent turn's own replace. Any failure keeps the command from starting.
  private clearGrokLeftovers(profileDir: string): void {
    const root = dirname(dirname(profileDir)), folder = join(profileDir, ".grok");
    try {
      for (const rel of GROK_TOKEN_PATHS) {
        const path = join(profileDir, rel), found = lstatSync(path, { throwIfNoEntry: false });
        if (found && (found.isSymbolicLink() || found.isDirectory())) removePlaintextFile(path, root);
      }
      if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return;
      for (const name of readdirSync(folder).filter(each => GROK_TMP.test(each))) {
        const path = join(folder, name), found = lstatSync(path, { throwIfNoEntry: false });
        if (found && !(found.isFile() && found.nlink === 1)) removePlaintextFile(path, root);
      }
    } catch { throw new Failure("failed"); }
  }
  // Grok writes config.toml as a new regular file; anything else there after Doan's own add or remove is not Doan's, so
  // it goes and the attempt fails.
  private checkGrokConfig(profileDir: string, exitCode: number | null): void {
    const path = join(profileDir, GROK_CONFIG);
    let found;
    try { found = lstatSync(path, { throwIfNoEntry: false }); } catch { throw new Failure("failed", exitCode); }
    if (!found || (found.isFile() && found.nlink === 1)) return;
    try { removePlaintextFile(path, dirname(dirname(profileDir))); } catch (error) { console.error(`doan: Grok's config.toml could not be removed: ${message(error)}`); }
    throw new Failure("failed", exitCode);
  }
  // true: a plaintext credential file was there; null: unknown. The auth root is the profile's grandparent
  // (AuthStorage.profileDir).
  private scrubPlaintext(profileDir: string): boolean | null {
    let files: string[];
    try { files = readdirSync(profileDir); } catch { return null; }
    let found = false;
    for (const file of plaintextLeftovers("claude", files)) found = removePlaintextFile(join(profileDir, file), dirname(dirname(profileDir))) || found;
    return found;
  }

  private begin(providers: McpProvider[], name: string, kind: Attempt["kind"]): Attempt {
    const attempt: Attempt = { id: this.newId(), name, kind, providers, stopped: false, processes: new Set(), link: null, onLink: null };
    for (const provider of providers) this.attempts.set(provider, attempt);
    this.changed();
    return attempt;
  }
  private end(attempt: Attempt): void {
    for (const provider of attempt.providers) if (this.attempts.get(provider) === attempt) this.attempts.delete(provider);
    this.changed();
    for (const provider of attempt.providers) this.refresh(provider);
  }
  // facts: what the attempt just established, published as the row's last check when the attempt ends; otherwise the
  // row would show the read from before the attempt until the follow-up read (a network health check) finishes.
  private succeeded(provider: McpProvider, name: string, facts?: McpFacts): void {
    this.generations.set(provider, this.generation(provider) + 1);
    this.lastChanged.set(provider, name);
    if (!facts) return;
    const checks = this.checks.get(provider) ?? new Map<string, CheckOutcome>();
    checks.set(name, { ok: true, facts });
    this.checks.set(provider, checks);
  }
  private failed(provider: McpProvider, name: string, attempt: Attempt, error: unknown): void {
    if (attempt.stopped || this.closed) return;
    const code = error instanceof Failure ? error.code : "failed";
    if (attempt.kind === "connect") {
      const exit = error instanceof Failure ? error.exitCode : null;
      console.error(`doan: MCP connect failed (${code}${exit === null ? "" : `, exit ${exit}`})`);
    } else console.error(`doan: ${provider} MCP ${attempt.kind} of ${name} failed (${code}): ${message(error)}`);
    this.failures.set(key(provider, name), code);
  }
  // cancel: a person's or a sign-out's stop, which ends the attempt silently; the attempt's own limits stop only its
  // processes and report their reason.
  private stop(owner: Owner, cancel = true): void {
    if (cancel) owner.stopped = true;
    for (const child of owner.processes) child.stop();
  }
  private servers(): (ConnectorServer & { label: string; preset: boolean })[] {
    const read = this.options.store.connectors();
    return [...PRESETS.map(preset => ({ ...preset, preset: true })), ...(read.ok ? read.file.servers.map(server => ({ ...server, label: connectorLabel(server), preset: false })) : [])];
  }
  private exclusive<T>(provider: McpProvider | "antigravity", step: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(provider) ?? Promise.resolve()).then(step);
    this.queues.set(provider, next.then(() => {}, () => {}));
    return next;
  }
  private work(owner: Owner, work: Promise<unknown>): void {
    this.works.set(owner, this.track(work));
    void work.finally(() => this.works.delete(owner)).catch(() => {});
  }
  private track<T>(work: Promise<T>): Promise<T> {
    this.pending.add(work);
    void work.finally(() => this.pending.delete(work)).catch(() => {});
    return work;
  }
  private changed(): void {
    this.revision += 1;
    this.options.publish(this.snapshot());
  }
}
