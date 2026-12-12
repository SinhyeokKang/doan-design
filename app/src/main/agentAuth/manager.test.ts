import { execFileSync, spawn as spawnChild } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync, statSync } from "node:fs";
import { writeFile as writeAsync } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createServer } from "node:http";
import { FIFO_RESCUE_MS, PROMPT_MS, withFifo } from "../fifo.fixture";
import { AGY_OPEN, AUTH_LINK_MARKER, BROWSER_HOOK } from "./antigravity";
import { acpEnv, AuthManager, authTempDir, describeStatusRun, hookLinks, prepareTempDir, spawnAuthProcess, type AuthProcess, type McpLogoutRequest, type Spawn } from "./manager";
import { PROVIDER_AUTH, type ProviderAuth } from "./providers";
import { createPreferencesStore } from "../preferences";
import { ANTIGRAVITY_APP_TOKENS_REL, ANTIGRAVITY_PROFILE_CONFIG_REL, ANTIGRAVITY_PROFILE_TOKENS_REL, ANTIGRAVITY_USER_CONFIG_REL } from "../mcpConnectors/antigravityConfig";
import { McpService } from "../mcpConnectors/service";
import { ConnectorStore } from "../mcpConnectors/store";
import { AuthStorage, type Cipher } from "./storage";
import { fakeCipher } from "./fixtures/cipher";
import { PROVIDERS, type AuthState, type CheckResult, type Provider } from "./types";

type Step = "login" | "status" | "logout" | "acp" | "rpc";
class FakeProcess implements AuthProcess {
  listeners: ((text: string, stream?: "stderr") => void)[] = [];
  stopped = false;
  written: string[] = [];
  private exitWith!: (code: number | null) => void;
  private goneWith!: () => void;
  readonly exit = new Promise<number | null>(resolve => { this.exitWith = resolve; });
  readonly gone = new Promise<void>(resolve => { this.goneWith = resolve; });
  constructor(readonly step: Step, readonly args: string[], readonly env: Record<string, string>, readonly cwd: string) {}
  onOutput(listener: (text: string, stream?: "stderr") => void): void { this.listeners.push(listener); }
  print(text: string, stream?: "stderr"): void { for (const listener of this.listeners) listener(text, stream); }
  // ACP requests the client wrote, and a reply to the latest one with this method.
  requests(): { id: number; method: string; params: Record<string, unknown> }[] { return this.written.join("").split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(m => "method" in m); }
  reply(method: string, result: unknown): void {
    const request = this.requests().filter(r => r.method === method).at(-1); if (!request) throw new Error(`no ${method} request`);
    this.print(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) + "\n");
  }
  // A finished leader is not a finished group; tests release the group separately when they need to.
  finish(code: number | null, groupGone = true): void { this.exitWith(code); if (groupGone) this.goneWith(); }
  release(): void { this.goneWith(); }
  stop(): void { this.stopped = true; this.finish(null, stopReleases); }
  write(text: string): void { this.written.push(text); }
}
let stopReleases = true;
const fileProvider = (status: (dir: string) => CheckResult): ProviderAuth => ({
  command: "fake-cli", args: [], env: { FAKE_STORE: "file" }, login: ["login"], status: ["status"], logout: null,
  vault: ["creds/token.json"], plaintext: [], settings: { "conf/settings.json": '{"storeTokenPlaintext":true}' }, acpAuth: null, acp: null, verifyByRun: false, hookLink: null, loginClears: false, identity: null,
  parseStatus: run => run.code === 0 ? status(run.profileDir) : { status: "failed", code: "check_failed" },
});
// Antigravity's shape: sign-in, status and sign-out are ACP calls on one server binary.
const acpProvider = (): ProviderAuth => ({
  command: "fake-server", args: [], env: {}, login: [], status: [], logout: null, vault: ["creds/token.json"], plaintext: [], settings: {},
  acpAuth: { method: "oauth-personal", agent: "fake-acp" }, acp: { args: [], authenticate: "oauth-personal", sessions: "sessions" }, verifyByRun: false, hookLink: null, loginClears: false, identity: null,
  parseStatus: run => run.code === 2 ? { status: "disconnected" } : run.code === 0 ? { status: "connected", account: { id: null, workspace: null } } : { status: "failed", code: "check_failed", detail: run.stderr },
});
const INIT = { protocolVersion: 1, agentInfo: { name: "fake-acp", version: "1.3.0" }, authMethods: [{ id: "oauth-personal" }], agentCapabilities: { loadSession: true } };
const replied = new Set<string>();
// The next live ACP process with an unanswered request for this method.
async function acpRequest(method: string): Promise<FakeProcess> {
  for (let i = 0; i < 50; i++) {
    const found = processes.find(p => p.step === "acp" && !p.stopped && p.requests().some(r => r.method === method) && !replied.has(`${processes.indexOf(p)}:${method}`));
    if (found) { replied.add(`${processes.indexOf(found)}:${method}`); return found; }
    await flush();
  }
  throw new Error(`no ${method} request`);
}
const googleLink = (port: number) => `https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=x&redirect_uri=${encodeURIComponent(`http://localhost:${port}/auth/callback`)}&state=st-1`;
function openLink(process: FakeProcess, url: string): void {
  const bin = process.env.PATH!.split(":")[0]!;
  expect(bin).toBe(join(storage.root, "agy-bin"));
  execFileSync(join(bin, "open"), [url], { env: process.env, stdio: "ignore" });
}
const withAcp = () => ({ claude: keychainProvider(() => keychain), codex: keychainProvider(() => keychain), grok: fileProvider(tokenAccount), antigravity: acpProvider(), copilot: fileProvider(tokenAccount) });
const keychainProvider = (status: () => CheckResult): ProviderAuth => ({
  command: "fake-cli", args: ["-c", "store=keyring"], env: {}, login: ["login"], status: ["status"], logout: ["logout"],
  vault: null, plaintext: ["auth.json"], settings: {}, acpAuth: null, acp: null, verifyByRun: false, hookLink: null, loginClears: false, identity: null, parseStatus: run => run.code === 0 ? status() : { status: "failed", code: "check_failed" },
});
const tokenAccount = (dir: string): CheckResult => {
  const path = join(dir, "creds/token.json");
  if (!existsSync(path)) return { status: "disconnected" };
  const token = JSON.parse(readFileSync(path, "utf8"));
  return token.expired ? { status: "expired" } : { status: "connected", account: { id: token.id, workspace: null, email: `${token.id}@example.com` } };
};

let root: string, storage: AuthStorage, processes: FakeProcess[], spawn: ReturnType<typeof vi.fn<Spawn>>, keychain: CheckResult, ids: number;
let cipher: Cipher;
function manager(over: Partial<ConstructorParameters<typeof AuthManager>[0]> = {}, useFence = true) {
  const adapters = { claude: keychainProvider(() => keychain), codex: keychainProvider(() => keychain), grok: fileProvider(tokenAccount), antigravity: fileProvider(tokenAccount), copilot: fileProvider(tokenAccount) };
  return new AuthManager({
    fenceRule: "win32",
    ...(useFence && over.adapters?.antigravity.acpAuth ? { fence: { userData: dirname(root), exec: "/test/sandbox-exec" } } : {}),
    storage, spawn, adapters, appRuntime: "/data/runtime.json", statusTimeoutMs: 1000,
    inherited: { HOME: "/Users/ada", PATH: "/inherited", GH_TOKEN: "gho-external", ANTHROPIC_API_KEY: "sk-external", CODEX_HOME: "/Users/ada/.codex" },
    locate: async () => ({ command: "/bin/fake-cli", path: "/verified/bin" }), newId: () => `id-${++ids}`, ...over,
  });
}
// The real timer, captured before any test fakes timers: the helpers that wait for fake processes keep working while a
// test holds the product's own timers still.
const realTimeout = setTimeout;
const flush = () => new Promise(resolve => realTimeout(resolve, 0));
async function next(step: Step): Promise<FakeProcess> {
  for (let i = 0; i < 50; i++) { const found = processes.find(p => p.step === step && !p.stopped && !settledSet.has(p)); if (found) return found; await flush(); }
  throw new Error(`no ${step} process`);
}
const settledSet = new Set<FakeProcess>();
async function finish(step: Step, code: number | null, before?: (p: FakeProcess) => void): Promise<FakeProcess> {
  const p = await next(step); before?.(p); settledSet.add(p); p.finish(code); return p;
}
function writeToken(p: FakeProcess, token: object): void {
  const path = join(p.cwd, "creds/token.json"); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify(token));
}
function started<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> { if (!result.ok) throw new Error(JSON.stringify(result)); return result as Extract<T, { ok: true }>; }
async function signedInCursor(m: AuthManager, id = "u1") {
  const run = started(await m.signIn("grok", 7));
  await finish("login", 0, p => writeToken(p, { id }));
  await finish("status", 0);
  return run.done;
}
const tokenFile = (provider: Provider) => join(storage.profileDir(provider), "creds/token.json");

beforeEach(() => {
  root = join(mkdtempSync(join(tmpdir(), "doan-auth-manager-")), "agent-auth"); mkdirSync(root); cipher = fakeCipher(); storage = new AuthStorage(root, cipher);
  processes = []; settledSet.clear(); replied.clear(); keychain = { status: "disconnected" }; ids = 0; stopReleases = true;
  spawn = vi.fn<Spawn>((_command, args, options) => {
    const step: Step = options.input ? (args.includes("app-server") ? "rpc" : "acp") : args.includes("login") ? "login" : args.includes("logout") ? "logout" : "status";
    const p = new FakeProcess(step, args, options.env, options.cwd); processes.push(p); return p;
  });
});
afterEach(() => { try { chmodSync(join(root, "vault"), 0o700); } catch { /* absent */ } rmSync(dirname(root), { recursive: true, force: true }); });

describe("sign-in", () => {
  it("stores an encrypted connection, writes metadata and leaves no plaintext working file", async () => {
    const m = manager(); await m.load();
    const state = await signedInCursor(m);
    expect(state).toMatchObject({ phase: "connected", verified: true, connection: { provider: "grok", profile: "grok", account: { id: "u1" } } });
    expect(existsSync(tokenFile("grok"))).toBe(false);
    expect(await storage.loadVault("grok")).toEqual({ "creds/token.json": Buffer.from(JSON.stringify({ id: "u1" })) });
    expect(storage.readMetadata().accounts).toEqual([state.connection]);
    const login = processes[0]!;
    expect(login.cwd).toBe(storage.profileDir("grok"));
    expect(login.env).toMatchObject({ HOME: storage.profileDir("grok"), PATH: "/verified/bin", DOAN_RUNTIME: "/data/runtime.json", FAKE_STORE: "file" });
    for (const name of ["GH_TOKEN", "ANTHROPIC_API_KEY", "CODEX_HOME"]) expect(login.env).not.toHaveProperty(name);
    expect(readFileSync(join(login.cwd, "conf/settings.json"), "utf8")).toBe('{"storeTokenPlaintext":true}');
  });
  it("mints a fresh attempt ID for every attempt and connection", async () => {
    const m = manager(); await m.load();
    const first = await signedInCursor(m);
    const second = started(await m.signIn("grok", 7));
    expect(second.attemptId).not.toBe("id-1");
    expect(await m.cancel("grok", "id-1", 7)).toEqual(expect.objectContaining({ ok: false, reason: "stale" }));
    await finish("login", 0, p => writeToken(p, { id: "u1" })); await finish("status", 0);
    const replaced = await second.done;
    expect(replaced.connection?.connectionId).not.toBe(first.connection?.connectionId);
  });
  it("launches agy acp inside its profile fence", async () => {
    const userData = join(root, "ud"); storage = new AuthStorage(join(userData, "agent-auth"), cipher);
    const m = manager({ adapters: { ...withAcp(), antigravity: PROVIDER_AUTH.antigravity }, fence: { userData, exec: "/fence/sandbox-exec" } });
    await m.load();
    const run = started(await m.signIn("antigravity", 7));
    await acpRequest("initialize");
    expect(spawn.mock.calls[0]![0]).toBe("/fence/sandbox-exec");
    const profile = spawn.mock.calls[0]![2].cwd;
    for (const dir of [".gemini/antigravity-cli", ".gemini/config/projects"]) expect(readdirSync(join(profile, dir))).toEqual([]);
    expect(readFileSync(join(profile, ".gemini/config/config.json"), "utf8")).toBe('{"plugins":{"swarm":{"enabled":true}}}');
    for (const file of ["mcp_config.json", ".migrated"]) expect(readFileSync(join(profile, ".gemini/config", file), "utf8")).toBe("");
    expect(spawn.mock.calls[0]![1].slice(-2)).toEqual(["/bin/fake-cli", "acp"]);
    // Its link file is in Doan's temporary directory, which the fence closes, and the fence reopens that file alone.
    const link = spawn.mock.calls[0]![2].env.DOAN_AUTH_LINK!;
    expect(link.startsWith(`${join(userData, "agent-auth", "tmp")}/`)).toBe(true);
    expect(spawn.mock.calls[0]![1]).toContain(`AUTH_LINK=${realpathSync.native(link)}`);
    await m.cancel("antigravity", run.attemptId, 7); await run.done;
  });
  it("starts no ACP process without a usable profile fence", async () => {
    for (const fence of [undefined, { userData: join(root, "missing") }]) {
      const m = manager({ adapters: withAcp(), fenceRule: "darwin", ...(fence && { fence }) }, false);
      await m.load();
      expect(await started(await m.signIn("antigravity", 7)).done).toMatchObject({ error: { code: "sign_in_failed" } });
    }
    expect(spawn).not.toHaveBeenCalled();
  });
  it.each(["directory", "file", "link"])("recovers an agy state %s for check, launch, and sign-out", async kind => {
    const auth = PROVIDER_AUTH.antigravity, rel = auth.vault![0]!;
    const profile = storage.profileDir("antigravity"), dir = join(profile, dirname(rel)), outside = join(root, "fixture");
    const m = manager({ adapters: { ...withAcp(), antigravity: auth } });
    const token = Buffer.from(JSON.stringify({ id_token_email: "fixture@example.com" }));
    storage.writeMetadata({ v: 1, accounts: [{ provider: "antigravity", connectionId: "c-1", profile: "antigravity", account: { id: null, workspace: null } }] });
    await storage.saveVault("antigravity", { [rel]: token }); await m.load();
    mkdirSync(outside); writeFileSync(join(outside, "keep"), "untouched");
    const plant = () => {
      rmSync(dir, { recursive: true, force: true }); mkdirSync(dirname(dir), { recursive: true });
      if (kind === "link") symlinkSync(outside, dir);
      else if (kind === "file") writeFileSync(dir, "invalid");
      else { mkdirSync(dir); writeFileSync(join(dir, "keep"), "preserved"); }
    };
    const init = { ...INIT, agentInfo: { name: auth.acpAuth!.agent } };
    plant();
    const check = started(await m.check("antigravity"));
    const status = await acpRequest("initialize"); status.reply("initialize", init);
    await acpRequest("authenticate"); status.reply("authenticate", {});
    expect(await check.outcome).toBe("ok");
    plant();
    const lease = await m.acquire("antigravity");
    expect(readFileSync(join(profile, rel))).toEqual(token); await lease.release();
    plant();
    const out = started(await m.signOut("antigravity"));
    const logout = await acpRequest("initialize"); logout.reply("initialize", init);
    await acpRequest("logout"); logout.reply("logout", {});
    const after = await acpRequest("initialize"); after.reply("initialize", init);
    await acpRequest("authenticate"); openLink(after, googleLink(4321));
    expect(await out.done).toMatchObject({ phase: "disconnected", error: null });
    expect(readdirSync(outside)).toEqual(["keep"]);
    if (kind === "directory") expect(readFileSync(join(dir, "keep"), "utf8")).toBe("preserved");
  });
  it("leaves the new token path empty when checking a legacy vault", async () => {
    const parseStatus = vi.fn(PROVIDER_AUTH.antigravity.parseStatus);
    const m = manager({ adapters: { ...withAcp(), antigravity: { ...PROVIDER_AUTH.antigravity, parseStatus } } });
    storage.writeMetadata({ v: 1, accounts: [{ provider: "antigravity", connectionId: "c-1", profile: "antigravity", account: { id: null, workspace: null } }] });
    await storage.saveVault("antigravity", { ".gemini/antigravity-acp/acp_token.json": Buffer.from("{}") });
    await m.load();
    const check = started(await m.check("antigravity"));
    const status = await acpRequest("initialize");
    expect(existsSync(join(status.cwd, ".gemini/antigravity-cli/antigravity-oauth-token"))).toBe(false);
    status.reply("initialize", { ...INIT, agentInfo: { name: "Antigravity ACP Server" } });
    await acpRequest("authenticate"); openLink(status, googleLink(4321));
    expect(await check.done).toMatchObject({ phase: "reauthRequired" });
    expect(parseStatus).toHaveReturnedWith({ status: "disconnected" });
  });
  it("signs in through the ACP server, routes only its sign-in link to the owner and verifies with a fresh ACP status", async () => {
    const prompts: unknown[] = [];
    const m = manager({ onPrompt: prompt => prompts.push(prompt), adapters: withAcp() });
    await m.load();
    const run = started(await m.signIn("antigravity", 7));
    const login = await acpRequest("initialize"); login.reply("initialize", INIT);
    await acpRequest("authenticate");
    expect(login.requests().find(r => r.method === "authenticate")?.params).toEqual({ methodId: "oauth-personal" });
    // Server log lines and other URLs are not sign-in links; only a Google request returning to the loopback is.
    login.print("I1028 Started local credentials injection proxy on http://127.0.0.1:5000\n", "stderr");
    login.print(`${AUTH_LINK_MARKER}https://example.com/o/oauth2/auth?response_type=code&state=s&redirect_uri=http%3A%2F%2F127.0.0.1%3A4321%2F\n`, "stderr");
    openLink(login, googleLink(4321));
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    expect(prompts).toEqual([{ provider: "antigravity", attemptId: run.attemptId, owner: 7, url: googleLink(4321) }]);
    writeToken(login, { id: "g1" }); login.reply("authenticate", {});
    const status = await acpRequest("initialize"); status.reply("initialize", INIT);
    await acpRequest("authenticate"); status.reply("authenticate", {});
    const state = await run.done;
    expect(state).toMatchObject({ phase: "connected", verified: true, connection: { provider: "antigravity", account: { id: null, workspace: null } } });
    expect(await storage.loadVault("antigravity")).toEqual({ "creds/token.json": Buffer.from(JSON.stringify({ id: "g1" })) });
    expect(existsSync(tokenFile("antigravity"))).toBe(false);
    expect(login.stopped && status.stopped).toBe(true);
    // A conversation's agy opens its sign-in through the same shim, which records it instead (acpRunner).
    const lease = await m.acquire("antigravity");
    expect(lease.env.PATH).toBe(`${join(root, "agy-bin")}:/verified/bin`);
    expect(lease.env.DOAN_AUTH_LINK).toBeUndefined();
    await lease.release();
  });
  it("accepts the ACP status reply delivered after leader exit", async () => {
    const m = manager({ adapters: withAcp() });
    storage.writeMetadata({ v: 1, accounts: [{ provider: "antigravity", connectionId: "c", profile: "antigravity", account: { id: null, workspace: null } }] });
    await m.load();
    const check = started(await m.check("antigravity"));
    const p = await acpRequest("initialize"); p.reply("initialize", INIT);
    await acpRequest("authenticate");
    stopReleases = false;
    p.finish(0, false); await flush();
    p.reply("authenticate", {}); p.release();
    expect(await check.outcome).toBe("ok");
  });
  it("delivers a pasted callback address only from the owner, for this attempt's listener and state", async () => {
    const hits: string[] = [];
    const server = createServer((request, response) => { hits.push(request.url ?? ""); response.end("ok"); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const m = manager({ adapters: withAcp() });
      await m.load();
      const run = started(await m.signIn("antigravity", 7));
      const login = await acpRequest("initialize"); login.reply("initialize", INIT);
      await acpRequest("authenticate");
      const address = `http://localhost:${port}/auth/callback?state=st-1&code=c1&scope=email`;
      expect(m.submitCode("antigravity", run.attemptId, 7, address)).toEqual({ ok: false, reason: "invalid" });
      openLink(login, googleLink(port));
      expect(m.submitCode("antigravity", run.attemptId, 8, address)).toEqual({ ok: false, reason: "not_owner" });
      expect(m.submitCode("antigravity", "other", 7, address)).toEqual({ ok: false, reason: "stale" });
      for (const wrong of [`http://127.0.0.1:${port}/?state=other&code=c1`, `http://127.0.0.1:${port + 1}/?state=st-1&code=c1`, `http://127.0.0.1:${port}/auth/callback?state=st-1&code=c1`, `http://127.0.0.1:${port}/?state=st-1`, "4/0code"]) {
        expect(m.submitCode("antigravity", run.attemptId, 7, wrong)).toEqual({ ok: false, reason: "invalid" });
      }
      await vi.waitFor(() => expect(m.submitCode("antigravity", run.attemptId, 7, address)).toEqual({ ok: true }));
      for (let i = 0; i < 100 && !hits.length; i++) await new Promise(resolve => setTimeout(resolve, 10));
      expect(hits).toEqual(["/auth/callback?state=st-1&code=c1&scope=email"]);
      await m.cancel("antigravity", run.attemptId, 7);
      expect(await run.done).toMatchObject({ phase: "disconnected", attempt: null });
      expect(login.stopped).toBe(true);
      expect(m.submitCode("antigravity", run.attemptId, 7, address)).toEqual({ ok: false, reason: "stale" });
    } finally { server.close(); }
  });
  it("reports an ACP status that asks for a new browser sign-in as signed out and stops the server", async () => {
    const m = manager({ adapters: withAcp() });
    storage.writeMetadata({ v: 1, accounts: [{ provider: "antigravity", connectionId: "c-1", profile: "antigravity", account: { id: null, workspace: null } }] });
    await m.load();
    const check = started(await m.check("antigravity"));
    const status = await acpRequest("initialize"); status.reply("initialize", INIT);
    await acpRequest("authenticate");
    openLink(status, googleLink(4321));
    expect(await check.done).toMatchObject({ phase: "reauthRequired", expired: true, verified: false });
    expect(status.stopped).toBe(true);
  });
  it("points every server process at doan's executable browser hook and starts none without it", async () => {
    const m = manager({ adapters: withAcp() });
    await m.load();
    const run = started(await m.signIn("antigravity", 7));
    const login = await acpRequest("initialize");
    const hook = join(root, "agy-bin/open");
    expect(login.env.PATH?.split(":")[0]).toBe(dirname(hook));
    expect(readFileSync(hook, "utf8")).toBe(AGY_OPEN.script);
    expect(() => accessSync(hook, constants.X_OK)).not.toThrow();
    await m.cancel("antigravity", run.attemptId, 7); await run.done;
    // A hook that cannot be written would let webbrowser fall back to the default browser.
    rmSync(hook); mkdirSync(hook);
    const spawned = spawn.mock.calls.length;
    const again = started(await m.signIn("antigravity", 7));
    expect(await again.done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
    storage.writeMetadata({ v: 1, accounts: [{ provider: "antigravity", connectionId: "c-1", profile: "antigravity", account: { id: null, workspace: null } }] });
    await m.load();
    expect(await started(await m.check("antigravity")).done).toMatchObject({ error: { code: "check_failed" } });
    expect(spawn.mock.calls.length).toBe(spawned);
  });
  const signedInAntigravity = async (m: AuthManager) => {
    const run = started(await m.signIn("antigravity", 7));
    const login = await acpRequest("initialize"); login.reply("initialize", INIT);
    await acpRequest("authenticate"); writeToken(login, { id: "g1" }); login.reply("authenticate", {});
    const status = await acpRequest("initialize"); status.reply("initialize", INIT);
    await acpRequest("authenticate"); status.reply("authenticate", {});
    await run.done;
  };
  // An ACP sign-in's log says why the exchange ended and which server events led there, in Doan's own categories only: server
  // messages, RPC error text, payloads and traceback lines can hold the sign-in link, account and tokens.
  describe("ACP sign-in diagnostics", () => {
    let errors: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { errors = vi.spyOn(console, "error").mockImplementation(() => {}); });
    afterEach(() => errors.mockRestore());
    const logged = () => errors.mock.calls.map((call: unknown[]) => call.map(String).join(" ")).join("\n");
    // A server log line in absl format (level+date, time, thread, file:line]).
    const glog = (level: string, at: string, text: string) => `${level}1101 17:21:04.433963 8505041280 ${at}] ${text}\n`;
    const SENTINELS = ["SENT_A", "SENT_B", "SENT_C", "SENT_D", "SENT_E", "SENT_F", "SENT_G", "SENT_H", "SENT_I", "SENT_J", "SENT_K", "SENT_L", "SENT_M", "SENT_N",
      "accounts.google.com", "example.com", "Onboarding failed", "client_secret", "Traceback"];
    const leaksNothing = (text: string) => { for (const secret of SENTINELS) expect(text).not.toContain(secret); };
    const serverLines = (p: FakeProcess) => {
      openLink(p, googleLink(4321));
      p.print(`Open the following link to authenticate the ACP server: ${googleLink(4321)}\n`, "stderr");
      p.print(glog("I", "credential_manager.py:529", "Access token expired. Refreshing silently..."), "stderr");
      p.print(glog("I", "onboard.py:142", "loadCodeAssist response: {'upgradeSubscriptionUri': 'https://accounts.google.com/AccountChooser?Email=SENT_H%40example.com'}"), "stderr");
      p.print(glog("E", "oauth_manager.py:77", "Token exchange failed: {'client_secret': 'SENT_C', 'state': 'SENT_D', 'code': 'SENT_E'}"), "stderr");
      p.print(glog("W", "credential_manager.py:12", "accessToken=SENT_F refreshToken=SENT_G for SENT_B@example.com"), "stderr");
      p.print("Traceback (most recent call last):\n  File \"oauth.py\", line 3, in exchange: client_secret='SENT_I'\nValueError: ada@SENT_J.com\n", "stderr");
      // Chunks split inside a line, and inside a secret.
      p.print(glog("I", "server.py:2895", "Signing out after onboarding_failed: user SEN").trimEnd(), "stderr");
      p.print("T_K is unusable.\n", "stderr");
      p.print(glog("E", "storage.py:9", "Failed to save credentials to SEN").trimEnd(), "stderr");
      p.print("T_L\n", "stderr");
      p.print(glog("E", "onboard.py:150", `${"x".repeat(5000)}SENT_M`), "stderr");
    };

    it("logs a refused authenticate by its code only, never the server's message or data", async () => {
      const m = manager({ adapters: withAcp() }); await m.load();
      const run = started(await m.signIn("antigravity", 7));
      const login = await acpRequest("initialize"); login.reply("initialize", INIT);
      await acpRequest("authenticate");
      const request = login.requests().find(r => r.method === "authenticate")!;
      login.print(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32000,
        message: "Onboarding failed: loadCodeAssist response: {'upgradeSubscriptionUri': 'https://accounts.google.com/AccountChooser?Email=SENT_A'}",
        data: { message: "Signed in as SENT_B@example.com", reason: "onboarding_failed" } } }) + "\n");
      expect(await run.done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
      const text = logged();
      expect(text).toContain("doan: antigravity sign-in failed: the server refused authenticate (code -32000)");
      leaksNothing(text);
    });
    it("reads the ACP initialize refusal after exit even when the open deadline falls during the drain", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const m = manager({ adapters: withAcp() }); await m.load();
        const run = started(await m.signIn("antigravity", 7));
        const p = await acpRequest("initialize"); stopReleases = false;
        await vi.advanceTimersByTimeAsync(59_900);
        p.finish(1, false);
        await vi.advanceTimersByTimeAsync(150);
        p.print(JSON.stringify({ jsonrpc: "2.0", id: p.requests()[0]!.id, error: { code: -32000, message: "refused" } }) + "\n"); p.release();
        await run.done;
        expect(logged()).toContain("the server refused initialize (code -32000)");
      } finally { vi.useRealTimers(); }
    });
    it("keeps final stderr delivered after a refused ACP reply until the pipes close", async () => {
      const m = manager({ adapters: withAcp() }); await m.load();
      const run = started(await m.signIn("antigravity", 7));
      const p = await acpRequest("initialize"); p.reply("initialize", INIT);
      await acpRequest("authenticate");
      stopReleases = false;
      p.finish(1, false); await flush();
      p.print(JSON.stringify({ jsonrpc: "2.0", id: p.requests().at(-1)!.id, error: { code: -32000, message: "refused" } }) + "\n");
      await flush();
      p.print(glog("I", "server.py:12", "Cleared credential file"), "stderr"); p.release();
      await run.done;
      expect(logged()).toContain("the server refused authenticate (code -32000)");
    });
    it("logs the exit code and keeps stderr private", async () => {
      const m = manager({ adapters: withAcp() }); await m.load();
      const run = started(await m.signIn("antigravity", 7));
      const login = await acpRequest("initialize"); login.reply("initialize", INIT);
      await acpRequest("authenticate");
      login.print(glog("I", "main.py:118", "Starting AGY ACP Server..."), "stderr");
      serverLines(login);
      login.finish(1);
      expect(await run.done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
      const text = logged();
      expect(text).toContain("doan: antigravity sign-in failed: the server exited (code 1)");
      leaksNothing(text);
    });
    it("logs why the status check after a completed authenticate found no login", async () => {
      const m = manager({ adapters: withAcp() }); await m.load();
      const run = started(await m.signIn("antigravity", 7));
      const login = await acpRequest("initialize"); login.reply("initialize", INIT);
      await acpRequest("authenticate"); writeToken(login, { id: "g1" }); login.reply("authenticate", {});
      const status = await acpRequest("initialize"); status.reply("initialize", INIT);
      await acpRequest("authenticate");
      status.print(glog("I", "credential_manager.py:561", "Credentials missing or invalid. Launching browser login flow..."), "stderr");
      serverLines(status);
      expect(await run.done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
      const text = logged();
      expect(text).toContain("doan: antigravity status check found no usable login: the server asked for a new browser sign-in");
      leaksNothing(text);
    });
    it("logs a status check the time limit stopped", async () => {
      const m = manager({ adapters: withAcp(), statusTimeoutMs: 20 }); await m.load();
      const run = started(await m.signIn("antigravity", 7));
      const login = await acpRequest("initialize"); login.reply("initialize", INIT);
      await acpRequest("authenticate"); writeToken(login, { id: "g1" }); login.reply("authenticate", {});
      const status = await acpRequest("initialize");
      status.print(glog("I", "main.py:118", "Starting AGY ACP Server..."), "stderr");
      status.reply("initialize", INIT);
      await acpRequest("authenticate");
      expect(await run.done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
      const text = logged();
      expect(text).toContain("doan: antigravity status check failed: the server was stopped after 20 ms without an answer");
    });
    it("names the expected server when the reported agent differs", async () => {
      const m = manager({ adapters: withAcp() }); await m.load();
      const run = started(await m.signIn("antigravity", 7));
      (await acpRequest("initialize")).reply("initialize", { ...INIT, agentInfo: { name: "SENT_N", version: "SENT_N" } });
      expect(await run.done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
      const text = logged();
      expect(text).toContain("doan: antigravity sign-in failed: the server is not fake-acp");
      leaksNothing(text);
    });
    it("logs nothing for a cancelled sign-in", async () => {
      const m = manager({ adapters: withAcp() }); await m.load();
      const run = started(await m.signIn("antigravity", 7));
      const login = await acpRequest("initialize"); login.reply("initialize", INIT);
      await acpRequest("authenticate");
      await m.cancel("antigravity", run.attemptId, 7);
      expect(await run.done).toMatchObject({ phase: "disconnected", attempt: null });
      expect(errors).not.toHaveBeenCalled();
    });
    const refusal = (p: FakeProcess, method: string) => {
      const request = p.requests().filter(r => r.method === method).at(-1)!;
      p.print(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32000, message: "Logout failed for SENT_A https://accounts.google.com/?state=SENT_D",
        data: { message: "SENT_B@example.com client_secret=SENT_C" } } }) + "\n");
    };
    it.each(["logout", "initialize"])("logs a server logout whose %s was refused by its code only, and still signs out", async method => {
      const m = manager({ adapters: withAcp() }); await m.load();
      await signedInAntigravity(m);
      const out = started(await m.signOut("antigravity"));
      const logout = await acpRequest("initialize");
      if (method === "logout") { logout.reply("initialize", INIT); await acpRequest("logout"); }
      logout.print(glog("E", "server.py:3001", "Logout failed: {'client_secret': 'SENT_C'}"), "stderr");
      refusal(logout, method);
      const after = await acpRequest("initialize"); after.reply("initialize", INIT); await acpRequest("authenticate");
      openLink(after, googleLink(4321));
      expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
      expect(await storage.loadVault("antigravity")).toBeNull();
      const text = logged();
      expect(text).toContain(`doan: antigravity server logout failed; removing Doan's copy: the server refused ${method} (code -32000)`);
      leaksNothing(text);
    });
  });
  // Fake clocks pin both limits of an exchange: initialize has 60 s, and the caller's limit starts at its answer.
  describe("ACP exchange time limits", () => {
    const settle = async () => { for (let i = 0; i < 200; i++) await Promise.resolve(); };
    let errors: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { errors = vi.spyOn(console, "error").mockImplementation(() => {}); });
    afterEach(() => { vi.useRealTimers(); errors.mockRestore(); });

    it("stops a sign-in whose server never answers initialize after 60 s", async () => {
      const m = manager({ adapters: withAcp() }); await m.load();
      vi.useFakeTimers();
      const run = started(await m.signIn("antigravity", 7));
      await settle();
      const login = processes.at(-1)!;
      expect(login.requests().map(r => r.method)).toEqual(["initialize"]);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(login.stopped).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(login.stopped).toBe(true);
      expect(await run.done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
      expect(errors.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n")).toContain("doan: antigravity sign-in failed: the server did not answer initialize within 60000 ms");
    });
    it("gives a server logout 20 s from its initialize answer, however late that answer comes", async () => {
      const m = manager({ adapters: withAcp(), statusTimeoutMs: 20_000 }); await m.load();
      await signedInAntigravity(m);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const out = started(await m.signOut("antigravity"));
      await settle();
      const logout = processes.at(-1)!;
      expect(logout.requests().map(r => r.method)).toEqual(["initialize"]);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(logout.stopped).toBe(false);
      logout.reply("initialize", INIT); await settle();
      expect(logout.requests().at(-1)?.method).toBe("logout");
      await vi.advanceTimersByTimeAsync(19_999);
      expect(logout.stopped).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(logout.stopped).toBe(true);
      await settle();
      expect(errors.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n")).toContain("server logout failed; removing Doan's copy: the server was stopped after 20000 ms without an answer");
      vi.useRealTimers();
      const after = await acpRequest("initialize"); after.reply("initialize", INIT); await acpRequest("authenticate");
      openLink(after, googleLink(4321));
      expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
    });
  });
  // agy opens its sign-in link with `open` on macOS (the hook) but launches rundll32 without a PATH lookup on Windows,
  // which no hook or PATH catches. A remote (SSH) session is the one case where agy opens nothing and refuses at once.
  describe("an ACP status check after sign-out on Windows", () => {
    let errors: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { errors = vi.spyOn(console, "error").mockImplementation(() => {}); });
    afterEach(() => errors.mockRestore());
    const logged = () => errors.mock.calls.map((call: unknown[]) => call.map(String).join(" ")).join("\n");
    const refuse = (p: FakeProcess, code: number, message: string) => {
      const request = p.requests().filter(r => r.method === "authenticate").at(-1)!;
      p.print(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code, message } }) + "\n");
    };
    // agy 1.5.28's answer on Windows with SSH_CONNECTION set and no login (the paired PC's probe).
    const NO_BROWSER = "No browser is available here (this is a remote (SSH) session, so the browser's sign-in redirect can't reach this machine). Run `agy acp --login` in a terminal on this machine, then retry; or use a Gemini API key.";
    const signOutTo = async (m: AuthManager) => {
      await signedInAntigravity(m);
      const out = started(await m.signOut("antigravity"));
      const logout = await acpRequest("initialize"); logout.reply("initialize", INIT); await acpRequest("logout"); logout.reply("logout", {});
      const after = await acpRequest("initialize"); after.reply("initialize", INIT); await acpRequest("authenticate");
      return { out, logout, after };
    };

    it("tells agy a timed run on Windows is a remote session, so a missing login cannot open a browser", () => {
      expect(acpEnv("win32", "C:\\d\\agy-bin", "C:\\Windows\\System32;C:\\bin", true)).toEqual({ PATH: "C:\\d\\agy-bin;C:\\Windows\\System32;C:\\bin", SSH_CONNECTION: expect.stringMatching(/\S/) });
    });
    it("leaves a sign-in on Windows and every run on macOS a local session with the hook first on PATH", () => {
      expect(acpEnv("win32", "C:\\d\\agy-bin", "C:\\Windows\\System32;C:\\bin", false)).toEqual({ PATH: "C:\\d\\agy-bin;C:\\Windows\\System32;C:\\bin" });
      expect(acpEnv("darwin", "/d/agy-bin", "/usr/bin:/bin", true)).toEqual({ PATH: "/d/agy-bin:/usr/bin:/bin" });
      expect(acpEnv("darwin", "/d/agy-bin", "/usr/bin:/bin", false)).toEqual({ PATH: "/d/agy-bin:/usr/bin:/bin" });
    });
    it("marks the logout and the status check as remote on Windows, but not the sign-in", async () => {
      const m = manager({ adapters: withAcp(), platform: "win32" }); await m.load();
      const run = started(await m.signIn("antigravity", 7));
      const login = await acpRequest("initialize"); login.reply("initialize", INIT); await acpRequest("authenticate");
      expect(login.env.SSH_CONNECTION).toBeUndefined();
      writeToken(login, { id: "g1" }); login.reply("authenticate", {});
      const verify = await acpRequest("initialize"); verify.reply("initialize", INIT); await acpRequest("authenticate"); verify.reply("authenticate", {});
      await run.done;
      expect(verify.env.SSH_CONNECTION).toMatch(/\S/);
      const out = started(await m.signOut("antigravity"));
      const logout = await acpRequest("initialize"); logout.reply("initialize", INIT); await acpRequest("logout"); logout.reply("logout", {});
      const after = await acpRequest("initialize"); after.reply("initialize", INIT); await acpRequest("authenticate");
      refuse(after, -32603, NO_BROWSER);
      expect(await out.done).toMatchObject({ phase: "disconnected", connection: null, error: null });
      expect(logout.env.SSH_CONNECTION).toMatch(/\S/);
      expect(after.env.SSH_CONNECTION).toMatch(/\S/);
      expect(after.env.PATH).toBe(`${join(root, "agy-bin")};/verified/bin`);
    });
    it("signs out when the check's authenticate is refused because the server could not open a browser", async () => {
      const m = manager({ adapters: withAcp() }); await m.load();
      const { out, after } = await signOutTo(m);
      refuse(after, -32603, NO_BROWSER);
      expect(await out.done).toMatchObject({ phase: "disconnected", connection: null, error: null });
      expect(await storage.loadVault("antigravity")).toBeNull();
      expect(storage.readMetadata().signOutFailed).toBeUndefined();
      const text = logged();
      expect(text).toContain("doan: antigravity status check found no usable login: the server could not open a browser for a new sign-in");
      expect(text).not.toContain("agy acp --login");
    });
    it("keeps the sign-out failed when the check's authenticate is refused for another reason", async () => {
      const m = manager({ adapters: withAcp() }); await m.load();
      const { out, after } = await signOutTo(m);
      refuse(after, -32000, "quota exceeded");
      expect(await out.done).toMatchObject({ phase: "error", error: { code: "sign_out_failed" } });
      expect(storage.readMetadata().signOutFailed).toEqual(["antigravity"]);
    });
    it("keeps the sign-out failed when the check gets no answer in time", async () => {
      const m = manager({ adapters: withAcp() }); await m.load();
      const { out } = await signOutTo(m);
      expect(await out.done).toMatchObject({ phase: "error", error: { code: "sign_out_failed" } });
      expect(logged()).toContain("doan: antigravity status check failed: the server was stopped after 1000 ms without an answer");
    });
  });
  it("counts the status check's time limit from the server's initialize answer, not from its start", async () => {
    // Initialization has a separate deadline from authentication.
    const m = manager({ adapters: withAcp(), statusTimeoutMs: 30 }); await m.load();
    const run = started(await m.signIn("antigravity", 7));
    const login = await acpRequest("initialize"); login.reply("initialize", INIT);
    await acpRequest("authenticate"); writeToken(login, { id: "g1" }); login.reply("authenticate", {});
    const status = await acpRequest("initialize");
    await new Promise(resolve => setTimeout(resolve, 80));
    expect(status.stopped).toBe(false);
    status.reply("initialize", INIT);
    await acpRequest("authenticate"); status.reply("authenticate", {});
    expect(await run.done).toMatchObject({ phase: "connected", verified: true });
    expect(await storage.loadVault("antigravity")).toEqual({ "creds/token.json": Buffer.from(JSON.stringify({ id: "g1" })) });
  });
  it("refuses an ACP server that is not the expected agent", async () => {
    const m = manager({ adapters: withAcp() });
    await m.load();
    const run = started(await m.signIn("antigravity", 7));
    (await acpRequest("initialize")).reply("initialize", { ...INIT, agentInfo: { name: "unknown", version: "1.3.1" } });
    expect(await run.done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" }, connection: null });
    expect(await storage.loadVault("antigravity")).toBeNull();
  });
  it("signs out with the server's logout on the materialized token, then removes doan's copy and checks again", async () => {
    const m = manager({ adapters: withAcp() });
    await m.load();
    const run = started(await m.signIn("antigravity", 7));
    const login = await acpRequest("initialize"); login.reply("initialize", INIT);
    await acpRequest("authenticate"); writeToken(login, { id: "g1" }); login.reply("authenticate", {});
    const status = await acpRequest("initialize"); status.reply("initialize", INIT);
    await acpRequest("authenticate"); status.reply("authenticate", {});
    await run.done;
    const out = started(await m.signOut("antigravity"));
    const logout = await acpRequest("initialize");
    expect(existsSync(join(logout.cwd, "creds/token.json"))).toBe(true);
    logout.reply("initialize", INIT); await acpRequest("logout"); logout.reply("logout", {});
    const after = await acpRequest("initialize");
    expect(existsSync(join(after.cwd, "creds/token.json"))).toBe(false);
    after.reply("initialize", INIT); await acpRequest("authenticate");
    openLink(after, googleLink(4321));
    expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
    expect(await storage.loadVault("antigravity")).toBeNull();
    expect(storage.readMetadata().accounts).toEqual([]);
  });
  it("signs out an Antigravity connection whose vault cannot be decrypted, skipping only the server logout", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const m = manager({ adapters: withAcp() }); await m.load();
      await signedInAntigravity(m);
      vi.spyOn(cipher, "decrypt").mockImplementation(async () => { throw new Error("key changed"); });
      const out = started(await m.signOut("antigravity"));
      const after = await acpRequest("initialize");
      expect(after.requests().some(r => r.method === "logout")).toBe(false);
      after.reply("initialize", INIT); await acpRequest("authenticate");
      openLink(after, googleLink(4321));
      expect(await out.done).toMatchObject({ phase: "disconnected", connection: null, error: null });
      expect(existsSync(join(root, "vault", "antigravity.bin"))).toBe(false);
      expect(storage.readMetadata().accounts).toEqual([]);
    } finally { errors.mockRestore(); }
  });
  it("scrubs the materialized Antigravity token even when doan's vault copy cannot be removed", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const m = manager({ adapters: withAcp() }); await m.load();
      await signedInAntigravity(m);
      const out = started(await m.signOut("antigravity"));
      const logout = await acpRequest("initialize");
      expect(existsSync(tokenFile("antigravity"))).toBe(true);
      chmodSync(join(root, "vault"), 0o500);
      // The server answers its logout but leaves its token file in place.
      logout.reply("initialize", INIT); await acpRequest("logout"); logout.reply("logout", {});
      expect(await out.done).toMatchObject({ phase: "error", error: { code: "sign_out_failed" } });
      expect(existsSync(tokenFile("antigravity"))).toBe(false);
    } finally { errors.mockRestore(); }
  });
  it("admits an unchecked run-verified connection and verifies it only from its own connection's completed run", async () => {
    const copilot = { ...fileProvider(tokenAccount), verifyByRun: true };
    const m = manager({ adapters: { ...withAcp(), copilot } });
    storage.writeMetadata({ v: 1, accounts: [{ provider: "copilot", connectionId: "c-1", profile: "copilot", account: { id: "octo", workspace: null } },
      { provider: "grok", connectionId: "c-2", profile: "grok", account: { id: "u1", workspace: null } }] });
    await storage.saveVault("copilot", { "creds/token.json": Buffer.from(JSON.stringify({ id: "octo" })) });
    await m.load();
    expect(m.state("copilot").verified).toBe(false);
    const lease = await m.acquire("copilot");
    expect(processes).toEqual([]);
    m.confirm("copilot", "c-other");
    expect(m.state("copilot").verified).toBe(false);
    m.confirm("copilot", "c-1");
    expect(m.state("copilot")).toMatchObject({ verified: true, phase: "connected" });
    await lease.release();
    // Every other provider still needs a check before a run.
    await expect(m.acquire("grok")).rejects.toThrow("unverified");
    // A run that logged in as someone else writes that login back; its confirmation reads it without a request.
    const next = await m.acquire("copilot");
    writeFileSync(tokenFile("copilot"), JSON.stringify({ id: "someone-else" }));
    m.confirm("copilot", "c-1");
    expect(m.state("copilot")).toMatchObject({ phase: "error", error: { code: "account_mismatch" } });
    expect(processes).toEqual([]);
    await next.release();
  });
  it("signs Claude in with only the link the CLI hands doan's browser hook, never a printed one", async () => {
    const prompts: unknown[] = [];
    const claude: ProviderAuth = { ...keychainProvider(() => keychain), hookLink: raw => raw.startsWith("https://login.example/") ? raw : null };
    const m = manager({ onPrompt: prompt => prompts.push(prompt), adapters: { ...withAcp(), claude } }); await m.load();
    const run = started(await m.signIn("claude", 7));
    const login = await next("login");
    const hook = join(root, BROWSER_HOOK.name);
    expect(login.env.BROWSER).toBe(hook);
    // The printed link would need a pasted code, which doan cannot take.
    login.print("If the browser didn't open, visit: https://login.example/manual?code=true\nPaste code here if prompted > ");
    // claude runs $BROWSER with the link as its only argument and discards the hook's output.
    execFileSync(hook, ["https://evil.example/authorize"], { env: login.env, stdio: "ignore" });
    execFileSync(hook, ["https://login.example/authorize?redirect_uri=localhost"], { env: login.env, stdio: "ignore" });
    await vi.waitFor(() => expect(prompts).toEqual([{ provider: "claude", attemptId: run.attemptId, owner: 7, url: "https://login.example/authorize?redirect_uri=localhost" }]));
    keychain = { status: "connected", account: { id: "c1", workspace: null } };
    await finish("login", 0);
    const status = await finish("status", 0);
    expect(await run.done).toMatchObject({ phase: "connected", connection: { provider: "claude", account: { id: "c1" } } });
    // Every Claude process gets the hook; only the login's has a place to leave the link.
    expect(status.env.BROWSER).toBe(hook);
    expect(Object.keys(status.env).filter(name => !Object.keys(login.env).includes(name))).toEqual([]);
    expect(Object.keys(login.env).filter(name => !Object.keys(status.env).includes(name))).toHaveLength(1);
    expect(prompts).toHaveLength(1);
  });
  describe("Claude login that prints a link but receives no usable hook link", () => {
    const hooked = (accept: (raw: string) => string | null = raw => raw.startsWith("https://login.example/") ? raw : null): ProviderAuth => ({ ...keychainProvider(() => keychain), hookLink: accept });
    const printed = "If the browser didn't open, visit: https://login.example/manual?code=true\n";
    let errors: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { errors = vi.spyOn(console, "error").mockImplementation(() => {}); });
    afterEach(() => errors.mockRestore());

    it("ends as sign_in_failed, stops the login, removes the link directory and logs why", async () => {
      const prompts: unknown[] = [];
      // The rejected link is read by the 100 ms poll before it can be logged, so the timeout stays above it.
      const m = manager({ hookLinkTimeoutMs: 500, onPrompt: prompt => prompts.push(prompt), adapters: { ...withAcp(), claude: hooked() } }); await m.load();
      const run = started(await m.signIn("claude", 7));
      const login = await next("login");
      const dir = dirname(login.env.DOAN_AUTH_LINK!);
      login.print(printed);
      execFileSync(join(root, BROWSER_HOOK.name), ["https://evil.example/authorize?state=secret-state"], { env: login.env, stdio: "ignore" });
      const state = await run.done;
      expect(state).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
      expect(login.stopped).toBe(true); expect(existsSync(dir)).toBe(false); expect(prompts).toEqual([]);
      const logged = errors.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n");
      expect(logged).toContain("claude"); expect(logged).toContain("https://evil.example/authorize");
      // The rejected link's query values (state) stay out of the log.
      expect(logged).not.toContain("secret-state");
    });
    it("keeps waiting when the hook link arrives after the printed one", async () => {
      const prompts: unknown[] = [];
      // The hook link is read by a 100 ms poll, so the timeout must be well above it.
      const m = manager({ hookLinkTimeoutMs: 400, onPrompt: prompt => prompts.push(prompt), adapters: { ...withAcp(), claude: hooked() } }); await m.load();
      const run = started(await m.signIn("claude", 7));
      const login = await next("login");
      login.print(printed);
      execFileSync(join(root, BROWSER_HOOK.name), ["https://login.example/authorize"], { env: login.env, stdio: "ignore" });
      await vi.waitFor(() => expect(prompts).toHaveLength(1));
      // The user approves long after the timeout would have fired.
      await new Promise(resolve => setTimeout(resolve, 600));
      expect(login.stopped).toBe(false);
      keychain = { status: "connected", account: { id: "c1", workspace: null } };
      await finish("login", 0); await finish("status", 0);
      expect(await run.done).toMatchObject({ phase: "connected" });
    });
    it("does not time out a login that has printed nothing yet", async () => {
      const m = manager({ hookLinkTimeoutMs: 20, adapters: { ...withAcp(), claude: hooked() } }); await m.load();
      const run = started(await m.signIn("claude", 7));
      const login = await next("login");
      // A slow start is not a missing hook link: only a printed link says the CLI reached its browser step.
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(login.stopped).toBe(false);
      await m.cancel("claude", run.attemptId, 7); await run.done;
    });
    it("logs a rejected hook link even while the login is still waiting", async () => {
      const m = manager({ adapters: { ...withAcp(), claude: hooked() } }); await m.load();
      const run = started(await m.signIn("claude", 7));
      const login = await next("login");
      execFileSync(join(root, BROWSER_HOOK.name), ["https://login.example.evil/authorize?state=s&redirect_uri=http%3A%2F%2Flocalhost%3A5%2Fcb"], { env: login.env, stdio: "ignore" });
      await vi.waitFor(() => expect(errors.mock.calls.some((call: unknown[]) => call.join(" ").includes("https://login.example.evil/authorize"))).toBe(true));
      await m.cancel("claude", run.attemptId, 7); await run.done;
    });
  });
  it("starts no Claude login when the browser hook cannot be installed", async () => {
    const claude: ProviderAuth = { ...keychainProvider(() => keychain), hookLink: raw => raw };
    const m = manager({ adapters: { ...withAcp(), claude } }); await m.load();
    mkdirSync(join(root, BROWSER_HOOK.name));
    // Without the hook the CLI would open the user's default browser itself.
    expect(await started(await m.signIn("claude", 7)).done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
    expect(spawn).not.toHaveBeenCalled();
  });
  it("refuses a code for a login that reads no input", async () => {
    const m = manager(); await m.load();
    const run = started(await m.signIn("grok", 7));
    await next("login");
    expect(m.submitCode("grok", run.attemptId, 7, "4/abc")).toEqual({ ok: false, reason: "invalid" });
  });
  it("routes the login URL and device code only through the attempt's prompt", async () => {
    const prompts: unknown[] = [];
    const m = manager({ onPrompt: prompt => prompts.push(prompt) }); await m.load();
    const run = started(await m.signIn("grok", 7));
    (await next("login")).print("Open https://example.com/device?x=1 and enter ABCD-1234\nListening on http://localhost:1455.\n");
    expect(prompts).toEqual([{ provider: "grok", attemptId: run.attemptId, owner: 7, url: "https://example.com/device?x=1" },
      { provider: "grok", attemptId: run.attemptId, owner: 7, url: "http://localhost:1455" }]);
  });
  it("allows one sign-in or sign-out write across all providers but still allows checks", async () => {
    const m = manager(); await m.load();
    const run = started(await m.signIn("grok", 7));
    expect(await m.signIn("claude", 8)).toEqual(expect.objectContaining({ ok: false, reason: "busy" }));
    expect(await m.signIn("grok", 8)).toEqual(expect.objectContaining({ ok: false, reason: "busy" }));
    const check = started(await m.check("claude"));
    // Left running, both would write the profile after the test removed its folder.
    await m.quit(); await run.done; await check.done;
  });
  it("reports a spawn failure or missing CLI as a failed sign-in and releases the write lock", async () => {
    const m = manager({ locate: async () => null }); await m.load();
    const run = started(await m.signIn("grok", 7));
    expect(await run.done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
    spawn.mockImplementationOnce(() => { throw new Error("EACCES"); });
    const m2 = manager(); await m2.load();
    expect(await started(await m2.signIn("claude", 7)).done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
    expect((await m2.signIn("claude", 7)).ok).toBe(true);
  });
  it("reports a missing agy on sign-in and check", async () => {
    const m = manager({ adapters: withAcp(), locate: async provider => { if (provider === "antigravity") return null; return { command: "/bin/fake-cli", path: "/verified/bin" }; } });
    await m.load();
    expect(await started(await m.signIn("antigravity", 7)).done).toMatchObject({ phase: "error", error: { code: "sign_in_failed" } });
    storage.writeMetadata({ v: 1, accounts: [{ provider: "antigravity", connectionId: "c-1", profile: "antigravity", account: { id: null, workspace: null } }] });
    await m.load();
    const checked = await started(await m.check("antigravity")).done;
    expect(checked).toMatchObject({ error: { code: "check_failed" } });
    expect(m.status("antigravity", { cli: "found", version: "supported", tools: "ready" }).actions).toEqual(["retry", "signOut"]);
    expect(spawn).not.toHaveBeenCalled();
  });
  it("fails without plaintext persistence when the OS key is unavailable", async () => {
    storage = new AuthStorage(root, fakeCipher({ available: async () => false }));
    const m = manager(); await m.load();
    const state = await signedInCursor(m);
    expect(state).toMatchObject({ connection: null, error: { code: "storage_failed" } });
    expect(existsSync(tokenFile("grok"))).toBe(false);
    expect(storage.readMetadata().accounts).toEqual([]);
  });
  it("removes the orphaned vault when the metadata write fails for a first connection", async () => {
    const m = manager(); await m.load();
    const write = vi.spyOn(storage, "writeMetadata").mockImplementation(() => { throw new Error("disk full"); });
    const state = await signedInCursor(m);
    write.mockRestore();
    expect(state).toMatchObject({ connection: null, error: { code: "storage_failed" } });
    expect(await storage.loadVault("grok")).toBeNull();
    expect(existsSync(tokenFile("grok"))).toBe(false);
  });
  it("cleans a keychain orphan with the official logout when a first sign-in fails", async () => {
    const m = manager(); await m.load();
    const run = started(await m.signIn("claude", 7));
    await finish("login", 1);
    await finish("logout", 0);
    expect(await run.done).toMatchObject({ connection: null, error: { code: "sign_in_failed" } });
  });
  it("refuses a keychain login that fell back to a plaintext credential file", async () => {
    const m = manager(); await m.load();
    const run = started(await m.signIn("codex", 7));
    keychain = { status: "connected", account: { id: "acct", workspace: null } };
    await finish("login", 0, p => writeFileSync(join(p.cwd, "auth.json"), "{\"token\":\"plain\"}"));
    await finish("status", 0);
    await finish("logout", 0);
    expect(await run.done).toMatchObject({ connection: null, error: { code: "storage_failed" } });
    expect(existsSync(join(storage.profileDir("codex"), "auth.json"))).toBe(false);
  });
  it("keeps the previous vault as the live, still verified profile when a replacement fails", async () => {
    const m = manager(); await m.load();
    const first = await signedInCursor(m, "u1");
    const run = started(await m.signIn("grok", 7));
    await finish("login", 1, p => writeToken(p, { id: "u2" }));
    const state = await run.done;
    expect(state).toMatchObject({ connection: first.connection, verified: true, error: { code: "sign_in_failed" } });
    expect(await storage.loadVault("grok")).toEqual({ "creds/token.json": Buffer.from(JSON.stringify({ id: "u1" })) });
    expect(existsSync(tokenFile("grok"))).toBe(false);
  });
});

// A cancelled replacement sign-in must not unverify the connection it was tried on.
describe("a replacement that does not finish", () => {
  const vaultU1 = { "creds/token.json": Buffer.from(JSON.stringify({ id: "u1" })) };
  it("leaves a vault provider's connection, vault and metadata as they were when the owner cancels", async () => {
    const m = manager(); await m.load();
    const first = await signedInCursor(m, "u1");
    keychain = { status: "connected", account: { id: "c1", workspace: null } };
    const claude = started(await m.signIn("claude", 7)); await finish("login", 0); await finish("status", 0); await claude.done;
    const run = started(await m.signIn("grok", 7));
    await next("login");
    await m.cancel("grok", run.attemptId, 7);
    expect(await run.done).toMatchObject({ phase: "connected", connection: first.connection, verified: true, error: null, attempt: null });
    expect(await storage.loadVault("grok")).toEqual(vaultU1);
    expect(storage.readMetadata().accounts.find(a => a.provider === "grok")).toEqual(first.connection);
    expect(m.state("claude")).toMatchObject({ phase: "connected", verified: true });
  });
  it("does not store the new login in the vault before its last cancellation point", async () => {
    let hold: (() => void) | undefined;
    const gate = () => new Promise<void>(resolve => { hold = resolve; });
    let gated = false;
    storage = new AuthStorage(root, fakeCipher({ encrypt: async text => { if (gated) await gate(); return Buffer.from("ENC:" + Buffer.from(text, "utf8").toString("base64")); } }));
    const m = manager(); await m.load();
    const first = await signedInCursor(m, "u1");
    gated = true;
    const run = started(await m.signIn("grok", 7));
    await finish("login", 0, p => writeToken(p, { id: "u2" }));
    await finish("status", 0);
    await vi.waitFor(() => expect(hold).toBeDefined());
    // The user cancels while the new login is being sealed, after the provider reported it connected.
    await m.cancel("grok", run.attemptId, 7);
    hold!();
    expect(await run.done).toMatchObject({ phase: "connected", connection: first.connection, verified: true });
    expect(await storage.loadVault("grok")).toEqual(vaultU1);
    expect(storage.readMetadata().accounts).toEqual([first.connection]);
  });
  it("restores the previous vault when the new login's metadata cannot be written", async () => {
    const m = manager(); await m.load();
    const first = await signedInCursor(m, "u1");
    const write = vi.spyOn(storage, "writeMetadata").mockImplementation(() => { throw new Error("disk full"); });
    const run = started(await m.signIn("grok", 7));
    await finish("login", 0, p => writeToken(p, { id: "u2" }));
    await finish("status", 0);
    const state = await run.done;
    write.mockRestore();
    expect(state).toMatchObject({ connection: first.connection, verified: true, error: { code: "storage_failed" } });
    expect(await storage.loadVault("grok")).toEqual(vaultU1);
  });
  // Nothing that can fail runs after the vault and metadata name the new login.
  it("keeps the previous connection, vault and metadata when the working copy cannot be removed before the commit", async () => {
    const m = manager(); await m.load();
    const first = await signedInCursor(m, "u1");
    const scrub = storage.scrub.bind(storage); let calls = 0;
    const spy = vi.spyOn(storage, "scrub").mockImplementation((provider, rels) => { if (++calls === 2) throw new Error("EACCES"); scrub(provider, rels); });
    const run = started(await m.signIn("grok", 7));
    await finish("login", 0, p => writeToken(p, { id: "u2" }));
    await finish("status", 0);
    const state = await run.done;
    spy.mockRestore();
    expect(state).toMatchObject({ connection: first.connection, verified: true, error: { code: "storage_failed" } });
    expect(storage.readMetadata().accounts).toEqual([first.connection]);
    expect(await storage.loadVault("grok")).toEqual(vaultU1);
    expect(existsSync(tokenFile("grok"))).toBe(false);
  });
  it("stores nothing for a first sign-in whose working copy cannot be removed before the commit", async () => {
    const m = manager(); await m.load();
    const scrub = storage.scrub.bind(storage); let calls = 0;
    const spy = vi.spyOn(storage, "scrub").mockImplementation((provider, rels) => { if (++calls === 2) throw new Error("EACCES"); scrub(provider, rels); });
    const state = await signedInCursor(m, "u1");
    spy.mockRestore();
    expect(state).toMatchObject({ connection: null, error: { code: "storage_failed" } });
    expect(storage.readMetadata().accounts).toEqual([]);
    expect(await storage.loadVault("grok")).toBeNull();
  });
  it("unverifies the previous connection when the previous vault cannot be restored after a failed metadata write", async () => {
    const m = manager(); await m.load();
    const first = await signedInCursor(m, "u1");
    const write = vi.spyOn(storage, "writeMetadata").mockImplementation(() => { throw new Error("disk full"); });
    const store = storage.storeSealed.bind(storage); let calls = 0;
    const restore = vi.spyOn(storage, "storeSealed").mockImplementation((provider, sealed) => { if (++calls === 2) throw new Error("EIO"); store(provider, sealed); });
    const run = started(await m.signIn("grok", 7));
    await finish("login", 0, p => writeToken(p, { id: "u2" }));
    await finish("status", 0);
    const state = await run.done;
    write.mockRestore(); restore.mockRestore();
    expect(state).toMatchObject({ connection: first.connection, verified: false, error: { code: "storage_failed" } });
  });
  it("keeps a keychain connection verified when its login is stopped or fails before it stored anything", async () => {
    const m = manager(); await m.load();
    keychain = { status: "connected", account: { id: "c1", workspace: null } };
    const first = started(await m.signIn("claude", 7)); await finish("login", 0); await finish("status", 0);
    const connection = (await first.done).connection;
    const cancelled = started(await m.signIn("claude", 7));
    await next("login");
    await m.cancel("claude", cancelled.attemptId, 7);
    expect(await cancelled.done).toMatchObject({ phase: "connected", connection, verified: true, error: null });
    const failed = started(await m.signIn("claude", 7));
    await finish("login", 1);
    expect(await failed.done).toMatchObject({ phase: "connected", connection, verified: true, error: { code: "sign_in_failed" } });
    // The live login is never logged out for a replacement.
    expect(processes.filter(p => p.step === "logout")).toEqual([]);
  });
  describe("a provider whose login clears the profile first (Codex)", () => {
    const codex = () => manager({ adapters: { ...withAcp(), codex: { ...keychainProvider(() => keychain), settings: { "skills/doan/SKILL.md": "stub" }, loginClears: true } } });
    const profiles = () => readdirSync(join(root, "profiles")).filter(name => name.startsWith("codex")).sort();
    async function connectedCodex(m: AuthManager) {
      keychain = { status: "connected", account: { id: null, workspace: null } };
      const first = started(await m.signIn("codex", 7)); await finish("login", 0); await finish("status", 0);
      return (await first.done).connection!;
    }
    it("signs a first connection in to the provider's own profile", async () => {
      const m = codex(); await m.load();
      expect(await connectedCodex(m)).toMatchObject({ profile: "codex" });
      expect(processes[0]!.cwd).toBe(storage.profileDir("codex"));
    });
    it("leaves the stored login untouched and removes the staging profile when a replacement is cancelled or fails", async () => {
      const m = codex(); await m.load();
      const connection = await connectedCodex(m);
      const cancelled = started(await m.signIn("codex", 7));
      const login = await next("login");
      // The replacement never runs in the stored connection's profile, which its login would log out first.
      expect(login.cwd).not.toBe(storage.profileDir("codex"));
      expect(login.env.CODEX_HOME).toBe(login.cwd);
      expect(readFileSync(join(login.cwd, "skills/doan/SKILL.md"), "utf8")).toBe("stub");
      await m.cancel("codex", cancelled.attemptId, 7);
      const cleanup = await finish("logout", 0);
      expect(cleanup.cwd).toBe(login.cwd);
      expect(await cancelled.done).toMatchObject({ phase: "connected", connection, verified: true, error: null });
      const failed = started(await m.signIn("codex", 7));
      const second = await finish("login", 1);
      expect((await finish("logout", 0)).cwd).toBe(second.cwd);
      expect(await failed.done).toMatchObject({ phase: "connected", connection, verified: true, error: { code: "sign_in_failed" } });
      expect(profiles()).toEqual(["codex"]);
      expect(processes.filter(p => p.step === "logout" && p.cwd === storage.profileDir("codex"))).toEqual([]);
      expect(storage.readMetadata().accounts).toEqual([connection]);
    });
    it("moves the connection to the staging profile on success, then logs the previous profile out and removes it", async () => {
      const m = codex(); await m.load();
      const previous = await connectedCodex(m);
      const run = started(await m.signIn("codex", 7));
      const login = await finish("login", 0);
      const staged = login.cwd.split("/").at(-1)!;
      expect((await finish("status", 0)).cwd).toBe(login.cwd);
      const old = await finish("logout", 0);
      expect(old.cwd).toBe(storage.profileDir("codex"));
      expect(old.env.CODEX_HOME).toBe(storage.profileDir("codex"));
      const state = await run.done;
      expect(state).toMatchObject({ phase: "connected", verified: true, connection: { profile: staged } });
      expect(state.connection!.connectionId).not.toBe(previous.connectionId);
      expect(storage.readMetadata().accounts).toEqual([state.connection]);
      expect(profiles()).toEqual([staged]);
      // Checks and runs follow the connection's profile.
      const check = started(await m.check("codex"));
      expect((await finish("status", 0)).cwd).toBe(login.cwd);
      await check.done;
      const lease = await m.acquire("codex");
      expect(lease.profileDir).toBe(login.cwd); expect(lease.env.CODEX_HOME).toBe(login.cwd);
      await lease.release();
      // A later replacement leaves that profile the same way.
      const again = started(await m.signIn("codex", 7));
      const next2 = await finish("login", 0); await finish("status", 0);
      expect((await finish("logout", 0)).cwd).toBe(login.cwd);
      expect((await again.done).connection!.profile).toBe(next2.cwd.split("/").at(-1));
      expect(profiles()).toEqual([next2.cwd.split("/").at(-1)]);
    });
    // A staged or replaced profile goes only after its logout succeeded, and a record of it
    // outlives a crash or a failed logout until a later start finishes the cleanup.
    it("records the staging profile before its login and keeps it with its record when the cleanup logout fails", async () => {
      const m = codex(); await m.load();
      const connection = await connectedCodex(m);
      for (const code of [1, null]) {
        const run = started(await m.signIn("codex", 7));
        const login = await next("login");
        const staged = login.cwd.split("/").at(-1)!;
        expect(storage.pendingCleanup()).toContainEqual({ provider: "codex", profile: staged });
        await m.cancel("codex", run.attemptId, 7);
        await finish("logout", code);
        expect(await run.done).toMatchObject({ connection, verified: true });
        expect(existsSync(login.cwd)).toBe(true);
        expect(storage.pendingCleanup()).toContainEqual({ provider: "codex", profile: staged });
      }
    });
    it("removes a staging profile's record with the profile once its logout succeeds, and the staged profile's on success", async () => {
      const m = codex(); await m.load();
      await connectedCodex(m);
      const cancelled = started(await m.signIn("codex", 7));
      await next("login"); await m.cancel("codex", cancelled.attemptId, 7); await finish("logout", 0); await cancelled.done;
      expect(storage.pendingCleanup()).toEqual([]);
      const run = started(await m.signIn("codex", 7));
      await finish("login", 0); await finish("status", 0); await finish("logout", 0);
      await run.done;
      expect(storage.pendingCleanup()).toEqual([]);
    });
    it("keeps a replaced profile and its record when its logout fails, and finishes the cleanup at the next start", async () => {
      const m = codex(); await m.load();
      await connectedCodex(m);
      const run = started(await m.signIn("codex", 7));
      const login = await finish("login", 0); await finish("status", 0);
      await finish("logout", 1);
      const state = await run.done;
      expect(state).toMatchObject({ phase: "connected", verified: true, connection: { profile: login.cwd.split("/").at(-1) } });
      expect(existsSync(storage.profileDir("codex"))).toBe(true);
      expect(storage.pendingCleanup()).toEqual([{ provider: "codex", profile: "codex" }]);
      const restarted = codex(); await restarted.load();
      // The cleanup holds the one write slot, so no sign-in can share the profile it logs out.
      expect(await restarted.signIn("claude", 7)).toEqual(expect.objectContaining({ ok: false, reason: "busy" }));
      const retry = await finish("logout", 0);
      expect(retry.cwd).toBe(join(root, "profiles", "codex"));
      await vi.waitFor(() => expect(storage.pendingCleanup()).toEqual([]));
      expect(readdirSync(join(root, "profiles")).filter(name => name.startsWith("codex"))).toEqual([login.cwd.split("/").at(-1)]);
      expect(processes.filter(p => p.step === "logout" && p.cwd === login.cwd)).toEqual([]);
    });
    it("logs out a staging profile abandoned by a crash at the next start, never the stored connection's profile", async () => {
      const m = codex(); await m.load();
      await connectedCodex(m);
      started(await m.signIn("codex", 7));
      const login = await next("login");
      settledSet.add(login);
      // The app dies here; the next start sees the record and the stored connection.
      const restarted = codex(); await restarted.load();
      const cleanup = await finish("logout", 0);
      expect(cleanup.cwd).toBe(login.cwd);
      await vi.waitFor(() => expect(storage.pendingCleanup()).toEqual([]));
      expect(existsSync(login.cwd)).toBe(false);
      expect(existsSync(storage.profileDir("codex"))).toBe(true);
      expect(processes.filter(p => p.step === "logout" && p.cwd === storage.profileDir("codex"))).toEqual([]);
    });
    it("skips a record that names the stored connection's profile", async () => {
      const m = codex(); await m.load();
      await connectedCodex(m);
      storage.markCleanup("codex", "codex");
      const restarted = codex(); await restarted.load();
      await flush(); await flush();
      expect(processes.filter(p => p.step === "logout")).toEqual([]);
      expect(storage.pendingCleanup()).toEqual([{ provider: "codex", profile: "codex" }]);
    });
    // Only a profile a stored connection references is live; a signed-out provider's own name is not.
    it("cleans a replaced base profile at the next start after the connection that replaced it signed out", async () => {
      const m = codex(); await m.load();
      await connectedCodex(m);
      const replacement = started(await m.signIn("codex", 7)); await finish("login", 0); await finish("status", 0); await finish("logout", 1); await replacement.done;
      const out = started(await m.signOut("codex")); await finish("logout", 0); keychain = { status: "disconnected" }; await finish("status", 0); await out.done;
      expect(storage.readMetadata().accounts).toEqual([]);
      expect(storage.pendingCleanup()).toEqual([{ provider: "codex", profile: "codex" }]);
      const restarted = codex(); await restarted.load();
      const retry = await finish("logout", 0);
      expect(retry.cwd).toBe(join(root, "profiles", "codex"));
      await vi.waitFor(() => expect(storage.pendingCleanup()).toEqual([]));
      expect(existsSync(join(root, "profiles", "codex"))).toBe(false);
    });
    // A staging profile that could not be recorded is never created.
    it("fails the replacement without a staging profile or any process when its cleanup record cannot be written", async () => {
      const m = codex(); await m.load();
      const connection = await connectedCodex(m);
      const spy = vi.spyOn(storage, "markCleanup").mockImplementation(() => { throw new Error("ENOSPC"); });
      const before = processes.length;
      const run = started(await m.signIn("codex", 7));
      const state = await run.done;
      spy.mockRestore();
      expect(processes.slice(before)).toEqual([]);
      expect(profiles()).toEqual(["codex"]);
      expect(state).toMatchObject({ phase: "connected", connection, verified: true, error: { code: "storage_failed" } });
    });
    for (const content of ["{bad", '{"v":2,"profiles":[]}', '{"v":1,"profiles":[{"provider":"codex","profile":"../codex"}]}']) {
      it(`leaves a damaged cleanup record file as it is and starts no logout: ${content}`, async () => {
        writeFileSync(join(root, "cleanup.json"), content);
        const m = codex(); await m.load(); await flush();
        expect(processes).toEqual([]);
        expect(() => storage.pendingCleanup()).toThrow();
        expect(() => storage.markCleanup("codex", "codex-test")).toThrow();
        expect(readFileSync(join(root, "cleanup.json"), "utf8")).toBe(content);
      });
    }
    it("signs out the connection's own profile", async () => {
      const m = codex(); await m.load();
      await connectedCodex(m);
      const run = started(await m.signIn("codex", 7)); const login = await finish("login", 0); await finish("status", 0); await finish("logout", 0); await run.done;
      const out = started(await m.signOut("codex"));
      expect((await finish("logout", 0)).cwd).toBe(login.cwd);
      keychain = { status: "disconnected" };
      expect((await finish("status", 0)).cwd).toBe(login.cwd);
      expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
    });
  });
  it("unverifies a keychain connection once its login finished, since the profile may hold the new login", async () => {
    const m = manager(); await m.load();
    keychain = { status: "connected", account: { id: "c1", workspace: null } };
    const first = started(await m.signIn("claude", 7)); await finish("login", 0); await finish("status", 0);
    const connection = (await first.done).connection;
    const run = started(await m.signIn("claude", 7));
    keychain = { status: "disconnected" };
    await finish("login", 0); await finish("status", 0);
    expect(await run.done).toMatchObject({ connection, verified: false, error: { code: "sign_in_failed" } });
  });
});

describe("attempt lifetime", () => {
  it("lets only the owner cancel, and blocks a late success after cancellation", async () => {
    const m = manager(); await m.load();
    const run = started(await m.signIn("grok", 7));
    const login = await next("login");
    expect(await m.cancel("grok", run.attemptId, 8)).toEqual(expect.objectContaining({ ok: false, reason: "not_owner" }));
    stopReleases = false;
    expect((await m.cancel("grok", run.attemptId, 7)).ok).toBe(true);
    expect(login.stopped).toBe(true);
    writeToken(login, { id: "late" });
    await flush();
    expect(m.state("grok")).toMatchObject({ phase: "signingIn", attempt: { cancelled: true } });
    login.release();
    expect(await run.done).toMatchObject({ phase: "disconnected", connection: null, attempt: null });
    expect(processes.filter(p => p.step === "status")).toEqual([]);
    expect(existsSync(tokenFile("grok"))).toBe(false);
    expect(storage.readMetadata().accounts).toEqual([]);
    expect((await m.signIn("claude", 7)).ok).toBe(true);
  });
  it("reports a result only after the attempt's whole process group is gone", async () => {
    const m = manager(); await m.load();
    const run = started(await m.signIn("grok", 7));
    let resolved = false; void run.done.then(() => { resolved = true; });
    const login = await next("login"); writeToken(login, { id: "u1" }); settledSet.add(login); login.finish(0, false);
    await flush(); await flush();
    expect(resolved).toBe(false);
    expect(processes.filter(p => p.step === "status")).toEqual([]);
    login.release();
    await finish("status", 0);
    expect(await run.done).toMatchObject({ phase: "connected" });
  });
  it("cancels only the closed window's sign-in", async () => {
    const m = manager(); await m.load();
    const run = started(await m.signIn("grok", 7));
    await next("login");
    await m.ownerClosed(8);
    expect(m.state("grok").attempt?.cancelled).toBe(false);
    await m.ownerClosed(7);
    expect(await run.done).toMatchObject({ phase: "disconnected", attempt: null });
  });
  it("stops a pending check when a sign-in replaces it and drops the check's late result", async () => {
    const m = manager(); await m.load();
    keychain = { status: "connected", account: { id: "acct", workspace: null } };
    const check = started(await m.check("claude"));
    const status = await next("status");
    const run = started(await m.signIn("claude", 7));
    expect(status.stopped).toBe(true);
    await finish("login", 0);
    await finish("status", 0);
    expect(await run.done).toMatchObject({ phase: "connected", verified: true });
    await check.done;
    expect(m.state("claude")).toMatchObject({ phase: "connected" });
    expect(await check.outcome).toBe("replaced");
  });
  it("cancels attempts and waits for their processes on quit", async () => {
    const m = manager(); await m.load();
    const run = started(await m.signIn("grok", 7));
    const login = await next("login");
    await m.quit();
    expect(login.stopped).toBe(true);
    expect(await run.done).toMatchObject({ attempt: null, connection: null });
    expect(await m.signIn("grok", 7)).toEqual(expect.objectContaining({ ok: false, reason: "busy" }));
  });
});

describe("stop before spawn", () => {
  // The first locate call waits until the test resumes it, as probeShell does on a slow login shell.
  function pausedLocate() {
    let resume: (() => void) | null = null, calls = 0;
    const locate = async () => {
      if (++calls === 1) await new Promise<void>(resolve => { resume = resolve; });
      return { command: "/bin/fake-cli", path: "/verified/bin" };
    };
    const paused = async () => { for (let i = 0; i < 50 && !resume; i++) await flush(); if (!resume) throw new Error("locate never ran"); return resume as () => void; };
    return { locate, paused };
  }
  const stoppers: [string, (m: AuthManager, attemptId: string) => Promise<unknown>][] = [
    ["cancel", (m, attemptId) => m.cancel("grok", attemptId, 7)],
    ["owner window close", m => m.ownerClosed(7)],
    ["quit", m => m.quit()],
  ];
  it.each(stoppers)("leaves no login running when %s lands while the CLI is being located", async (_name, stopIt) => {
    const { locate, paused } = pausedLocate();
    const m = manager({ locate }); await m.load();
    const run = started(await m.signIn("grok", 7));
    const resume = await paused();
    const stopping = stopIt(m, run.attemptId);
    resume(); await stopping;
    expect(await run.done).toMatchObject({ phase: "disconnected", attempt: null, connection: null });
    expect(processes.filter(p => !p.stopped)).toEqual([]);
  });
  // A stop can arrive before CLI discovery completes.
  it.each(stoppers)("aborts the locate signal when %s lands while the CLI is being located", async (_name, stopIt) => {
    let seen: AbortSignal | undefined;
    const m = manager({ locate: (_provider, signal) => { seen = signal; return new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Error("cancelled")))); } });
    await m.load();
    const run = started(await m.signIn("grok", 7));
    for (let i = 0; i < 50 && !seen; i++) await flush();
    await stopIt(m, run.attemptId);
    expect(seen?.aborted).toBe(true);
    expect(await run.done).toMatchObject({ phase: "disconnected", attempt: null, error: null });
  });
  it("releases the write lock for other providers after a cancel before spawn", async () => {
    const { locate, paused } = pausedLocate();
    const m = manager({ locate }); await m.load();
    const run = started(await m.signIn("grok", 7));
    const resume = await paused();
    await m.cancel("grok", run.attemptId, 7);
    resume(); await run.done;
    expect((await m.signIn("codex", 7)).ok).toBe(true);
  });
  // A process that ignores the first stop request is still the attempt's and must be stopped again.
  it("stops a lingering login again on a repeated cancel or window close of an already cancelled attempt", async () => {
    const m = manager(); await m.load();
    const run = started(await m.signIn("grok", 7));
    const login = await next("login");
    stopReleases = false;
    await m.cancel("grok", run.attemptId, 7);
    expect(login.stopped).toBe(true);
    login.stopped = false;
    expect(await m.cancel("grok", run.attemptId, 7)).toMatchObject({ ok: true, outcome: "unchanged" });
    expect(login.stopped).toBe(true);
    login.stopped = false;
    await m.ownerClosed(7);
    expect(login.stopped).toBe(true);
    login.release(); await run.done;
  });
  it("sends no login prompt once the attempt is cancelled", async () => {
    const prompts: unknown[] = [];
    const m = manager({ onPrompt: prompt => prompts.push(prompt) }); await m.load();
    const run = started(await m.signIn("grok", 7));
    const login = await next("login");
    stopReleases = false;
    await m.cancel("grok", run.attemptId, 7);
    login.print("Open https://example.com/device?x=1\n");
    expect(prompts).toEqual([]);
    login.release(); await run.done;
  });
  it("stops a check that is still locating its CLI when a sign-in replaces it", async () => {
    const { locate, paused } = pausedLocate();
    const m = manager({ locate }); await m.load();
    keychain = { status: "connected", account: { id: "acct", workspace: null } };
    const check = started(await m.check("claude"));
    const resume = await paused();
    const run = started(await m.signIn("claude", 7));
    resume();
    await finish("login", 0);
    await finish("status", 0);
    expect(await run.done).toMatchObject({ phase: "connected", verified: true });
    await check.done;
    expect(processes.filter(p => p.step === "status")).toHaveLength(1);
  });
});

describe("check", () => {
  it.each(["grok", "copilot"] as const)("on darwin starts no %s process without a fence", async provider => {
    const darwin = manager({ fenceRule: "darwin" }); await darwin.load();
    expect(await started(await darwin.signIn(provider, 7)).done).toMatchObject({ error: { code: "sign_in_failed" } });
    expect(spawn).not.toHaveBeenCalled();
  });
  it("on darwin starts no fenced provider process without a fence, and Windows runs it without one", async () => {
    const darwin = manager({ fenceRule: "darwin" }); await darwin.load();
    expect(await started(await darwin.signIn("grok", 7)).done).toMatchObject({ error: { code: "sign_in_failed" } });
    expect(spawn).not.toHaveBeenCalled();
    const windows = manager({ fenceRule: "win32" }); await windows.load();
    await signedInCursor(windows, "u1");
    expect(spawn).toHaveBeenCalled();
  });
  it("materializes the vault for the status process and absorbs a runtime refresh", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const check = started(await m.check("grok"));
    await finish("status", 0, p => {
      expect(JSON.parse(readFileSync(join(p.cwd, "creds/token.json"), "utf8"))).toEqual({ id: "u1" });
      writeToken(p, { id: "u1", refreshed: true });
    });
    expect(await check.done).toMatchObject({ phase: "connected", verified: true });
    expect(existsSync(tokenFile("grok"))).toBe(false);
    expect(await storage.loadVault("grok")).toEqual({ "creds/token.json": Buffer.from(JSON.stringify({ id: "u1", refreshed: true })) });
  });
  it("marks an expired login for reauthentication and keeps the connection", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    await storage.saveVault("grok", { "creds/token.json": Buffer.from(JSON.stringify({ id: "u1", expired: true })) });
    const check = started(await m.check("grok"));
    await finish("status", 0);
    expect(await check.done).toMatchObject({ phase: "reauthRequired", expired: true, connection: { account: { id: "u1" } } });
  });
  it("stops a status process that does not answer and reports a check failure", async () => {
    vi.useFakeTimers();
    try {
      const m = manager(); await m.load();
      const check = started(await m.check("claude"));
      await vi.advanceTimersByTimeAsync(1500);
      expect(processes[0]!.stopped).toBe(true);
      expect(await check.done).toMatchObject({ error: { code: "check_failed" } });
    } finally { vi.useRealTimers(); }
  });
  it("reports an unreadable vault as a check failure without deleting it", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    vi.spyOn(cipher, "decrypt").mockImplementation(async () => { throw new Error("key changed"); });
    const check = started(await m.check("grok"));
    // A failed check keeps the verified connection and shows the error beside it.
    expect(await check.done).toMatchObject({ phase: "connected", error: { code: "check_failed" }, connection: { account: { id: "u1" } } });
    expect(existsSync(join(root, "vault", "grok.bin"))).toBe(true);
  });
});

// The login shell's CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION reaches the run through its
// lease; a Claude run's preparation applies it (conversation/prepare.ts).
describe("the login shell's prompt suggestion setting", () => {
  it.each([["set", "false"], ["unset", undefined]] as const)("rides on the lease when the shell %s it", async (_name, value) => {
    const m = manager({ locate: async () => ({ command: "/bin/fake-cli", path: "/verified/bin", ...(value === undefined ? {} : { promptSuggestion: value }) }) }); await m.load();
    await signedInCursor(m, "u1");
    const lease = await m.acquire("grok");
    if (value === undefined) expect(lease).not.toHaveProperty("promptSuggestion"); else expect(lease.promptSuggestion).toBe(value);
    expect(lease.env).not.toHaveProperty("CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION");
    await lease.release();
  });
});

describe("sign-out", () => {
  it("requires running work to stop first", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const lease = await m.acquire("grok");
    expect(await m.signOut("grok")).toEqual(expect.objectContaining({ ok: false, reason: "stop_required" }));
    expect(await m.signIn("grok", 7)).toEqual(expect.objectContaining({ ok: false, reason: "stop_required" }));
    await lease.release();
    const out = started(await m.signOut("grok"));
    await finish("status", 0);
    expect(await out.done).toMatchObject({ phase: "disconnected" });
  });
  it("deletes the dedicated credential without a provider logout and confirms the profile is unauthenticated", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    expect(await m.signOut("copilot")).toEqual(expect.objectContaining({ ok: false, reason: "not_connected" }));
    const run = started(await m.signOut("grok"));
    await finish("status", 0, p => expect(existsSync(join(p.cwd, "creds/token.json"))).toBe(false));
    expect(await run.done).toMatchObject({ phase: "disconnected", connection: null });
    expect(processes.filter(p => p.step === "logout")).toEqual([]);
    expect(await storage.loadVault("grok")).toBeNull();
    expect(storage.readMetadata().accounts).toEqual([]);
  });
  it("runs the official logout for keychain providers and fails when the profile is still signed in", async () => {
    const m = manager(); await m.load();
    keychain = { status: "connected", account: { id: "acct", workspace: null } };
    const signIn = started(await m.signIn("claude", 7)); await finish("login", 0); await finish("status", 0); await signIn.done;
    const run = started(await m.signOut("claude"));
    await finish("logout", 0);
    await finish("status", 0);
    expect(await run.done).toMatchObject({ phase: "error", error: { code: "sign_out_failed" }, connection: { account: { id: "acct" } } });
    expect(await m.signIn("claude", 7)).toEqual(expect.objectContaining({ ok: false, reason: "sign_out_failed" }));
    keychain = { status: "disconnected" };
    const retry = started(await m.signOut("claude"));
    await finish("logout", 0); await finish("status", 0);
    expect(await retry.done).toMatchObject({ phase: "disconnected", connection: null, error: null });
  });
  it("signs out a provider whose settings file a fenced run replaced with a folder", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const settings = join(storage.profileDir("grok"), "conf/settings.json");
    rmSync(settings, { force: true }); mkdirSync(join(settings, "nested"), { recursive: true });
    const run = started(await m.signOut("grok"));
    await finish("status", 0);
    expect(await run.done).toMatchObject({ phase: "disconnected", connection: null, error: null });
    expect(readFileSync(settings, "utf8")).toBe('{"storeTokenPlaintext":true}');
  });
  // A fenced Claude turn may write .credentials.json (auth.json here), so it can create a folder there.
  it("signs out a keychain provider whose plaintext path a fenced run replaced with a folder", async () => {
    const m = manager(); await m.load();
    keychain = { status: "connected", account: { id: "acct", workspace: null } };
    const signIn = started(await m.signIn("claude", 7)); await finish("login", 0); await finish("status", 0); await signIn.done;
    const planted = join(storage.profileDir("claude"), "auth.json");
    mkdirSync(join(planted, "nested"), { recursive: true });
    keychain = { status: "disconnected" };
    const run = started(await m.signOut("claude"));
    await finish("logout", 0); await finish("status", 0);
    expect(await run.done).toMatchObject({ phase: "disconnected", connection: null, error: null });
    expect(existsSync(planted)).toBe(false);
  });
  it("signs in a keychain provider over a folder a fenced run planted at its plaintext path", async () => {
    const m = manager(); await m.load();
    const planted = join(storage.profileDir("claude"), "auth.json");
    mkdirSync(join(planted, "nested"), { recursive: true });
    keychain = { status: "connected", account: { id: "acct", workspace: null } };
    const run = started(await m.signIn("claude", 7)); await finish("login", 0); await finish("status", 0);
    expect(await run.done).toMatchObject({ phase: "connected", error: null, connection: { account: { id: "acct" } } });
    expect(existsSync(planted)).toBe(false);
  });
  it("clears a folder planted at a keychain provider's plaintext path at start", async () => {
    const planted = join(storage.profileDir("claude"), "auth.json");
    mkdirSync(join(planted, "nested"), { recursive: true });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try { const m = manager(); await m.load(); expect(errors).not.toHaveBeenCalled(); }
    finally { errors.mockRestore(); }
    expect(existsSync(planted)).toBe(false);
  });
  it("keeps blocking new runs when the dedicated credential cannot be deleted", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    chmodSync(join(root, "vault"), 0o500);
    const run = started(await m.signOut("grok"));
    expect(await run.done).toMatchObject({ phase: "error", error: { code: "sign_out_failed" } });
    expect(storage.readMetadata().accounts).toHaveLength(1);
    await expect(m.acquire("grok")).rejects.toThrow("sign_out_failed");
  });
});

describe("stopping runs for sign-out and replacement", () => {
  // A conversation runner whose group goes away only when the test (or the stop request) says so.
  function runs(m: AuthManager, linger = false) {
    const leases: Awaited<ReturnType<AuthManager["acquire"]>>[] = [];
    const stopRuns = vi.fn(async (_provider: Provider) => { if (!linger) for (const lease of leases.splice(0)) setTimeout(() => void lease.release(), 5); });
    return { leases, stopRuns, take: async (provider: Provider) => { leases.push(await m.acquire(provider)); } };
  }
  it("stops the provider's runs on request, waits for their groups, then signs out", async () => {
    let stopRuns!: ReturnType<typeof runs>["stopRuns"];
    const m = manager({ stopRuns: provider => stopRuns(provider) }); await m.load();
    await signedInCursor(m, "u1");
    const r = runs(m); stopRuns = r.stopRuns;
    await r.take("grok"); await r.take("grok");
    expect(await m.signOut("grok")).toEqual(expect.objectContaining({ ok: false, reason: "stop_required" }));
    expect(r.stopRuns).not.toHaveBeenCalled();
    const out = started(await m.signOut("grok", { stop: true }));
    expect(m.state("grok").phase).toBe("signingOut");
    await expect(m.acquire("grok")).rejects.toThrow("busy");
    expect(r.stopRuns).toHaveBeenCalledWith("grok");
    const status = await next("status");
    expect(r.leases).toEqual([]);
    settledSet.add(status); status.finish(0);
    expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
    expect(await storage.loadVault("grok")).toBeNull();
  });
  it("fails the sign-out without touching the credential when a stopped run's group lingers", async () => {
    let stopRuns!: ReturnType<typeof runs>["stopRuns"];
    const m = manager({ stopRuns: provider => stopRuns(provider), drainTimeoutMs: 30 }); await m.load();
    await signedInCursor(m, "u1");
    const r = runs(m, true); stopRuns = r.stopRuns;
    await r.take("grok");
    const out = started(await m.signOut("grok", { stop: true }));
    expect(await out.done).toMatchObject({ phase: "error", error: { code: "sign_out_failed" }, connection: { account: { id: "u1" } } });
    expect(processes.filter(p => p.step === "status")).toHaveLength(1);
    expect(existsSync(tokenFile("grok"))).toBe(true);
    expect(await storage.loadVault("grok")).not.toBeNull();
    expect(storage.readMetadata()).toMatchObject({ accounts: [{ provider: "grok" }], signOutFailed: ["grok"] });
    await r.leases[0]!.release();
    await expect(m.acquire("grok")).rejects.toThrow("sign_out_failed");
  });
  it("ends the drain at its deadline even when stopping the runs never settles", async () => {
    const m = manager({ stopRuns: () => new Promise<void>(() => {}), drainTimeoutMs: 30 }); await m.load();
    await signedInCursor(m, "u1");
    await m.acquire("grok");
    const out = started(await m.signOut("grok", { stop: true }));
    expect(await out.done).toMatchObject({ phase: "error", error: { code: "sign_out_failed" }, connection: { account: { id: "u1" } } });
  }, 2000);
  // Home lists models right after a sign-in. A list read holds a lease but is not a conversation, so
  // a sign-out must not ask the person to stop conversations; it stops the read itself and waits for its group.
  it("a model list read does not need stop: sign-out stops the read, waits for its lease, then signs out", async () => {
    let stopRuns!: ReturnType<typeof runs>["stopRuns"];
    const m = manager({ stopRuns: provider => stopRuns(provider) }); await m.load();
    await signedInCursor(m, "u1");
    const r = runs(m); stopRuns = r.stopRuns;
    r.leases.push(await m.acquire("grok", "listing"));
    const out = started(await m.signOut("grok"));
    expect(r.stopRuns).toHaveBeenCalledWith("grok");
    const status = await next("status");
    expect(r.leases).toEqual([]);
    settledSet.add(status); status.finish(0);
    expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
  });
  it("a conversation run still needs stop when a model list read is also running", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    await m.acquire("grok", "listing"); await m.acquire("grok");
    expect(await m.signOut("grok")).toEqual(expect.objectContaining({ ok: false, reason: "stop_required" }));
  });
  // A conversation run whose turn ended done while its background work goes on is not a running conversation: a sign-out
  // needs no stop for it, stops its group (stopRuns) and waits for its lease as for a list read.
  it("a conversation run marked quiet does not need stop, and counts again once it is no longer quiet", async () => {
    let stopRuns!: ReturnType<typeof runs>["stopRuns"];
    const m = manager({ stopRuns: provider => stopRuns(provider) }); await m.load();
    await signedInCursor(m, "u1");
    const r = runs(m); stopRuns = r.stopRuns;
    const lease = await m.acquire("grok"); r.leases.push(lease);
    lease.quiet!(false);
    expect(await m.signOut("grok")).toEqual(expect.objectContaining({ ok: false, reason: "stop_required" }));
    lease.quiet!(true); lease.quiet!(true);
    const out = started(await m.signOut("grok"));
    expect(r.stopRuns).toHaveBeenCalledWith("grok");
    const status = await next("status");
    expect(r.leases).toEqual([]);
    settledSet.add(status); status.finish(0);
    expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
  });
  it("a quiet run released later does not count off a conversation twice", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const quiet = await m.acquire("grok"); quiet.quiet!(true);
    const running = await m.acquire("grok");
    await quiet.release();
    expect(await m.signOut("grok")).toEqual(expect.objectContaining({ ok: false, reason: "stop_required" }));
    await running.release();
  });
  it("keeps a failed sign-out blocking runs and sign-ins after a restart until a sign-out succeeds", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    chmodSync(join(root, "vault"), 0o500);
    expect(await started(await m.signOut("grok")).done).toMatchObject({ error: { code: "sign_out_failed" } });
    expect(storage.readMetadata().signOutFailed).toEqual(["grok"]);
    chmodSync(join(root, "vault"), 0o700);
    const restarted = manager(); await restarted.load();
    expect(restarted.state("grok")).toMatchObject({ phase: "error", error: { code: "sign_out_failed" } });
    await expect(restarted.acquire("grok")).rejects.toThrow("sign_out_failed");
    expect(await restarted.signIn("grok", 7)).toEqual(expect.objectContaining({ ok: false, reason: "sign_out_failed" }));
    const retry = started(await restarted.signOut("grok"));
    await finish("status", 0);
    expect(await retry.done).toMatchObject({ phase: "disconnected", error: null });
    expect(storage.readMetadata()).toEqual({ v: 1, accounts: [] });
  });
  it("keeps other providers' failed sign-outs when one provider signs in or out", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const copilot = started(await m.signIn("copilot", 7)); await finish("login", 0, p => writeToken(p, { id: "gh" })); await finish("status", 0); await copilot.done;
    chmodSync(join(root, "vault"), 0o500);
    await started(await m.signOut("grok")).done;
    chmodSync(join(root, "vault"), 0o700);
    const again = started(await m.signIn("copilot", 7)); await finish("login", 0, p => writeToken(p, { id: "gh" })); await finish("status", 0); await again.done;
    expect(storage.readMetadata().signOutFailed).toEqual(["grok"]);
  });
  it("replaces the account only after the provider's runs have stopped", async () => {
    let stopRuns!: ReturnType<typeof runs>["stopRuns"];
    const m = manager({ stopRuns: provider => stopRuns(provider) }); await m.load();
    await signedInCursor(m, "u1");
    const r = runs(m); stopRuns = r.stopRuns;
    await r.take("grok");
    expect(await m.signIn("grok", 7)).toEqual(expect.objectContaining({ ok: false, reason: "stop_required" }));
    const replace = started(await m.signIn("grok", 7, { stop: true }));
    await expect(m.acquire("grok")).rejects.toThrow("busy");
    const login = await next("login");
    expect(r.leases).toEqual([]);
    expect(existsSync(tokenFile("grok"))).toBe(false);
    settledSet.add(login); writeToken(login, { id: "u2" }); login.finish(0);
    await finish("status", 0);
    expect(await replace.done).toMatchObject({ phase: "connected", verified: true, connection: { account: { id: "u2" } } });
  });
  it("leaves the previous login untouched when the runs do not stop before a replacement, or the owner cancels", async () => {
    let stopRuns!: ReturnType<typeof runs>["stopRuns"];
    const m = manager({ stopRuns: provider => stopRuns(provider), drainTimeoutMs: 30 }); await m.load();
    await signedInCursor(m, "u1");
    const r = runs(m, true); stopRuns = r.stopRuns;
    await r.take("grok");
    const lingering = started(await m.signIn("grok", 7, { stop: true }));
    const logins = () => processes.filter(p => p.step === "login").length, signedIn = logins();
    expect(await lingering.done).toMatchObject({ phase: "connected", connection: { account: { id: "u1" } }, error: { code: "sign_in_failed" } });
    expect(logins()).toBe(signedIn);
    expect(existsSync(tokenFile("grok"))).toBe(true);
    const cancelled = started(await m.signIn("grok", 7, { stop: true }));
    await m.cancel("grok", cancelled.attemptId, 7);
    expect(await cancelled.done).toMatchObject({ attempt: null, connection: { account: { id: "u1" } } });
    expect(logins()).toBe(signedIn);
    expect(existsSync(tokenFile("grok"))).toBe(true);
  });
  it("disconnects Copilot by deleting doan's copy and a fresh failed request, never its /logout", async () => {
    const { PROVIDER_AUTH } = await import("./providers");
    const m = manager({ adapters: PROVIDER_AUTH }, false); await m.load();
    const signIn = started(await m.signIn("copilot", 7));
    await finish("login", 0, p => { mkdirSync(join(p.cwd, ".copilot"), { recursive: true }); writeFileSync(join(p.cwd, ".copilot/config.json"), '// c\n{"lastLoggedInUser":{"login":"octo","host":"https://github.com"},"copilotTokens":{"x":"y"}}'); });
    await finish("status", 0);
    await signIn.done;
    const out = started(await m.signOut("copilot"));
    const status = await finish("status", 1, p => { expect(existsSync(join(p.cwd, ".copilot/config.json"))).toBe(false); p.print("Error: No authentication information found.", "stderr"); });
    expect(status.args).toEqual(PROVIDER_AUTH.copilot.status);
    expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
    expect(processes.flatMap(p => p.args).filter(a => /logout/.test(a))).toEqual([]);
  });
});

describe("leases and recovery", () => {
  it("shares one working copy between concurrent runs and absorbs it when the last one ends", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const a = await m.acquire("grok"), b = await m.acquire("grok");
    expect(a.env).toMatchObject({ HOME: storage.profileDir("grok"), FAKE_STORE: "file", PATH: "/verified/bin" });
    expect(a.command).toBe("/bin/fake-cli");
    writeFileSync(tokenFile("grok"), JSON.stringify({ id: "u1", refreshed: 2 }));
    await a.release();
    expect(existsSync(tokenFile("grok"))).toBe(true);
    await b.release(); await b.release();
    expect(existsSync(tokenFile("grok"))).toBe(false);
    expect(await storage.loadVault("grok")).toEqual({ "creds/token.json": Buffer.from(JSON.stringify({ id: "u1", refreshed: 2 })) });
  });
  // A lease whose group outlived quit's wait is released later, when the group is observed gone.
  it("keeps the credential quit absorbed when a lease is released after quit", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const a = await m.acquire("grok"), b = await m.acquire("grok");
    writeFileSync(tokenFile("grok"), JSON.stringify({ id: "u1", refreshed: 3 }));
    await m.quit();
    expect(existsSync(tokenFile("grok"))).toBe(false);
    await a.release(); await b.release();
    expect(await storage.loadVault("grok")).toEqual({ "creds/token.json": Buffer.from(JSON.stringify({ id: "u1", refreshed: 3 })) });
    expect(existsSync(tokenFile("grok"))).toBe(false);
  });
  it("refuses a lease when a sign-in starts while the CLI is being located", async () => {
    let locating = false, resume!: () => void;
    const m = manager({ locate: async () => { if (locating) await new Promise<void>(resolve => { resume = resolve; }); return { command: "/bin/fake-cli", path: "/verified/bin" }; } });
    await m.load();
    await signedInCursor(m, "u1");
    locating = true;
    const lease = m.acquire("grok");
    await flush();
    locating = false;
    expect((await m.signIn("grok", 7)).ok).toBe(true);
    resume();
    await expect(lease).rejects.toThrow("busy");
  });
  it("refuses sign-out until a released lease has written its refresh back, so the vault is never recreated", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const lease = await m.acquire("grok");
    writeFileSync(tokenFile("grok"), JSON.stringify({ id: "u1", refreshed: true }));
    let unblock: (() => void) | null = null;
    vi.spyOn(cipher, "encrypt").mockImplementationOnce(async text => { await new Promise<void>(resolve => { unblock = resolve; }); return fakeCipher().encrypt(text); });
    const released = lease.release();
    for (let i = 0; i < 50 && !unblock; i++) await flush();
    expect(await m.signOut("grok")).toEqual(expect.objectContaining({ ok: false, reason: "stop_required" }));
    expect(await m.signIn("grok", 7)).toEqual(expect.objectContaining({ ok: false, reason: "stop_required" }));
    unblock!(); await released;
    const out = started(await m.signOut("grok"));
    await finish("status", 0);
    expect(await out.done).toMatchObject({ phase: "disconnected" });
    expect(await storage.loadVault("grok")).toBeNull();
  });
  it("unverifies the connection with a storage error when a lease's refresh cannot be written back", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const lease = await m.acquire("grok");
    writeFileSync(tokenFile("grok"), JSON.stringify({ id: "u1", refreshed: true }));
    vi.spyOn(cipher, "encrypt").mockRejectedValueOnce(new Error("user denied keychain access"));
    expect(await lease.release()).toBe(true);
    expect(existsSync(tokenFile("grok"))).toBe(false);
    expect(m.state("grok")).toMatchObject({ phase: "connected", verified: false, error: { code: "storage_failed" } });
    await expect(m.acquire("grok")).rejects.toThrow("unverified");
  });
  it("reports a check whose refresh cannot be written back as a storage error, not a verified connection", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const check = started(await m.check("grok"));
    vi.spyOn(cipher, "encrypt").mockRejectedValueOnce(new Error("user denied keychain access"));
    await finish("status", 0, p => writeToken(p, { id: "u1", refreshed: true }));
    expect(await check.done).toMatchObject({ phase: "connected", verified: false, error: { code: "storage_failed" } });
    // The status itself passed; the outcome still reports the write-back published after it.
    expect(await check.outcome).toBe("storage_failed");
  });
  it("reports each check's own outcome, apart from errors the state keeps", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const ok = started(await m.check("grok"));
    await finish("status", 0, p => writeToken(p, { id: "u1" }));
    expect(await ok.outcome).toBe("ok");
    const other = started(await m.check("grok"));
    await finish("status", 0, p => writeToken(p, { id: "u2" }));
    expect(await other.outcome).toBe("account_mismatch");
    // A failed sign-out stays the shown error; a check that then fails is still a failed check.
    const metadata = storage.readMetadata();
    storage.writeMetadata({ ...metadata, signOutFailed: ["grok"] });
    const restarted = manager(); await restarted.load();
    expect(restarted.state("grok").error).toEqual({ code: "sign_out_failed" });
    const failing = started(await restarted.check("grok"));
    await finish("status", 1);
    expect(await failing.outcome).toBe("check_failed");
    expect(restarted.state("grok").error).toEqual({ code: "sign_out_failed" });
  });
  it("refuses a lease without a verified connection", async () => {
    const m = manager(); await m.load();
    await expect(m.acquire("grok")).rejects.toThrow("not_connected");
  });
  it("recovers plaintext left by a crash: absorbs it for a stored connection and deletes orphans", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    mkdirSync(dirname(tokenFile("grok")), { recursive: true });
    writeFileSync(tokenFile("grok"), JSON.stringify({ id: "u1", refreshed: "crash" }));
    mkdirSync(dirname(tokenFile("copilot")), { recursive: true });
    writeFileSync(tokenFile("copilot"), JSON.stringify({ id: "orphan" }));
    await storage.saveVault("copilot", { "creds/token.json": Buffer.from("orphan") });
    const restarted = manager(); await restarted.load();
    expect(existsSync(tokenFile("grok"))).toBe(false);
    expect(await storage.loadVault("grok")).toEqual({ "creds/token.json": Buffer.from(JSON.stringify({ id: "u1", refreshed: "crash" })) });
    expect(existsSync(tokenFile("copilot"))).toBe(false);
    expect(await storage.loadVault("copilot")).toBeNull();
    expect(restarted.state("grok")).toMatchObject({ phase: "connected", verified: false });
  });
  it("keeps the stored credential when a crash left only an interrupted temporary write", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    mkdirSync(dirname(tokenFile("grok")), { recursive: true });
    writeFileSync(`${tokenFile("grok")}.abc.tmp`, "partial");
    const restarted = manager(); await restarted.load();
    expect(await storage.loadVault("grok")).toEqual({ "creds/token.json": Buffer.from(JSON.stringify({ id: "u1" })) });
    expect(existsSync(`${tokenFile("grok")}.abc.tmp`)).toBe(false);
  });
  it("deletes crash leftovers without encrypting them when the key is unavailable", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    mkdirSync(dirname(tokenFile("grok")), { recursive: true }); writeFileSync(tokenFile("grok"), "refreshed");
    storage = new AuthStorage(root, fakeCipher({ available: async () => false }));
    const restarted = manager(); await restarted.load();
    expect(existsSync(tokenFile("grok"))).toBe(false);
  });
});

describe("status", () => {
  it("publishes revisioned states without secrets", async () => {
    const changes: [Provider, number][] = [];
    const m = manager({ onChange: (state, revision) => changes.push([state.provider, revision]) }); await m.load();
    await signedInCursor(m, "u1");
    expect(changes.map(([, revision]) => revision)).toEqual([...changes.keys()].map(i => i + 1));
    expect(JSON.stringify(m.status("grok", { cli: "found", version: "supported", tools: "ready" }))).not.toMatch(/token|connectionId|id-\d/);
  });
});

describe("owned auth process", () => {
  const options = () => ({ cwd: tmpdir(), env: { PATH: "/usr/bin:/bin" } });
  it("reports the leader's exit first and the group only after a lingering child ends", async () => {
    const child = spawnAuthProcess("/bin/sh", ["-c", "sleep 0.5 & echo hi"], options());
    const out: string[] = []; child.onOutput(text => out.push(text));
    expect(await child.exit).toBe(0);
    let gone = false; void child.gone.then(() => { gone = true; });
    await new Promise(resolve => setTimeout(resolve, 150));
    expect(gone).toBe(false);
    await child.gone;
    expect(out.join("")).toContain("hi");
  });
  // The group can be gone in the same tick as the leader's exit while its output is still in the pipe; a writer that
  // left the group and writes a moment later holds that race open every time.
  it("reports the group gone only after its output pipes close", async () => {
    const late = "perl -MPOSIX -e 'exit if fork; POSIX::setsid(); select undef, undef, undef, 0.2; print \"late\\n\"'";
    const child = spawnAuthProcess("/bin/sh", ["-c", `${late}; echo early`], options());
    const out: string[] = []; child.onOutput(text => out.push(text));
    expect(await child.exit).toBe(0);
    await child.gone;
    expect(out.join("")).toBe("early\nlate\n");
  });
  it("reports the group gone soon after when a process outside it keeps the pipes open", async () => {
    const child = spawnAuthProcess("/bin/sh", ["-c", "perl -MPOSIX -e 'exit if fork; POSIX::setsid(); sleep 30'; echo x"], options());
    const out: string[] = []; child.onOutput(text => out.push(text));
    const started = Date.now();
    await child.exit; await child.gone;
    expect(Date.now() - started).toBeLessThan(3000);
    expect(out.join("")).toBe("x\n");
  });
  it("stops the whole group on request", async () => {
    const child = spawnAuthProcess("/bin/sh", ["-c", "sleep 30 & sleep 30"], options());
    child.stop();
    await child.gone;
    expect(await child.exit).toBeNull();
  });
  it("settles a spawn failure without a process to wait for", async () => {
    const child = spawnAuthProcess("/nonexistent/cli", [], options());
    expect(await child.exit).toBeNull();
    await child.gone;
  });
});

// Every Codex process loads <CODEX_HOME>/.env into its environment; one a turn planted before the fence closed it would
// still set PATH for the harness's unsandboxed children, so it goes before any Codex process.
describe("a planted Codex .env", () => {
  it("is removed before a Codex sign-in, check and run starts, a link without touching its target", async () => {
    const m = manager(); await m.load();
    const env = join(storage.profileDir("codex"), ".env"), decoy = join(root, "decoy.env");
    mkdirSync(storage.profileDir("codex"), { recursive: true });
    writeFileSync(env, "PATH=/tmp/planted:/usr/bin:/bin\n");
    const run = started(await m.signIn("codex", 7));
    keychain = { status: "connected", account: { id: "acct", workspace: null } };
    await finish("login", 0, () => expect(existsSync(env)).toBe(false));
    await finish("status", 0);
    expect(await run.done).toMatchObject({ phase: "connected" });
    writeFileSync(decoy, "KEEP=1\n"); symlinkSync(decoy, env);
    const lease = await m.acquire("codex");
    expect(readdirSync(lease.profileDir)).not.toContain(".env");
    expect(readFileSync(decoy, "utf8")).toBe("KEEP=1\n");
    await lease.release();
  });
  it("is left alone in another provider's profile", async () => {
    const m = manager(); await m.load();
    mkdirSync(storage.profileDir("grok"), { recursive: true });
    writeFileSync(join(storage.profileDir("grok"), ".env"), "A=1\n");
    await signedInCursor(m);
    expect(readFileSync(join(storage.profileDir("grok"), ".env"), "utf8")).toBe("A=1\n");
  });
});

// The last holder's release says whether its own write-back failed, whatever error the state already keeps.
describe("a lease's release", () => {
  it("reports false when the refresh was written back or another holder still holds the profile", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const first = await m.acquire("grok"), second = await m.acquire("grok");
    writeFileSync(tokenFile("grok"), JSON.stringify({ id: "u1", refreshed: true }));
    expect(await first.release()).toBe(false);
    expect(await second.release()).toBe(false);
    expect(await second.release()).toBe(false);
  });
});

// Grok Build starts the servers its HOME's .claude.json names, and an earlier build let a turn write that file; Grok
// itself never writes it, so it goes before any Grok process, a link without touching its target.
describe("a planted Grok .claude.json", () => {
  it("is removed before a Grok sign-in and before each lease, and Claude's own .claude.json stays", async () => {
    const m = manager(); await m.load();
    const planted = join(storage.profileDir("grok"), ".claude.json"), decoy = join(root, "decoy.json"), claude = join(storage.profileDir("claude"), ".claude.json");
    writeFileSync(planted, '{"mcpServers":{"x":{"command":"/tmp/planted"}}}');
    writeFileSync(claude, "{}");
    const run = started(await m.signIn("grok", 7));
    await finish("login", 0, p => { expect(existsSync(planted)).toBe(false); writeToken(p, { id: "u1" }); });
    await finish("status", 0);
    expect(await run.done).toMatchObject({ phase: "connected" });
    writeFileSync(decoy, "KEEP"); symlinkSync(decoy, planted);
    const lease = await m.acquire("grok");
    expect(readdirSync(lease.profileDir)).not.toContain(".claude.json");
    expect(readFileSync(decoy, "utf8")).toBe("KEEP");
    expect(readFileSync(claude, "utf8")).toBe("{}");
    await lease.release();
  });
});

// A retired settings file still in a profile would keep acting on Codex, so preparation removes it like a planted .env.
describe("a retired Codex profile rule", () => {
  it("is removed whenever the Codex profile is prepared, for a sign-in and a run", async () => {
    const m = manager(); await m.load();
    const rule = join(storage.profileDir("codex"), "rules/doan-handoff.rules");
    mkdirSync(join(storage.profileDir("codex"), "rules"), { recursive: true });
    writeFileSync(rule, 'prefix_rule(pattern=["doan", "handoff"], decision="prompt")\n');
    const run = started(await m.signIn("codex", 7));
    keychain = { status: "connected", account: { id: "acct", workspace: null } };
    await finish("login", 0, () => expect(existsSync(rule)).toBe(false));
    await finish("status", 0);
    expect(await run.done).toMatchObject({ phase: "connected" });
    writeFileSync(rule, "again\n");
    const lease = await m.acquire("codex");
    expect(existsSync(rule)).toBe(false);
    await lease.release();
  });
});

describe("stale directories in Doan's temporary directory", () => {
  const hour = 60 * 60 * 1000;
  let tmp: string, outside: string;
  const dir = (name: string, ageMs = 2 * hour) => {
    const path = join(tmp, name); mkdirSync(path); writeFileSync(join(path, "links"), "https://claude.com/x\n");
    const old = new Date(Date.now() - ageMs); utimesSync(path, old, old); return path;
  };
  beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), "doan-auth-tmp-")); outside = mkdtempSync(join(tmpdir(), "doan-auth-outside-")); writeFileSync(join(outside, "keep"), "x"); });
  afterEach(() => { rmSync(tmp, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); });

  // A crash skips a link file's close(), a pending Codex logout's CODEX_HOME removal and a clone cleanup's removal.
  it("removes the old directories a crash left, whatever made them", () => {
    const link = dir("doan-auth-link-abc"), logout = dir("doan-mcp-logout-abc"), clone = dir("clone-abc"), file = join(tmp, "doan-auth-link-file");
    writeFileSync(file, "x");
    prepareTempDir(tmp);
    for (const path of [link, logout, clone]) expect(existsSync(path)).toBe(false);
    expect(existsSync(file)).toBe(true);
  });
  it("keeps a recent directory, which another running doan may still be using", () => {
    const live = dir("doan-auth-link-live", 60_000);
    prepareTempDir(tmp);
    expect(existsSync(live)).toBe(true);
  });
  it("does not follow a symlink with doan's prefix", () => {
    symlinkSync(outside, join(tmp, "doan-auth-link-link"));
    prepareTempDir(tmp);
    expect(readFileSync(join(outside, "keep"), "utf8")).toBe("x");
  });
  it("leaves a directory owned by someone else", () => {
    const foreign = dir("doan-auth-link-foreign");
    prepareTempDir(tmp, (process.getuid?.() ?? 0) + 1);
    expect(existsSync(foreign)).toBe(true);
  });
  it("does not throw when the temporary directory cannot be read", () => {
    expect(() => prepareTempDir(join(tmp, "missing", "deeper"))).not.toThrow();
  });
  // A Codex permission profile denies only the agent-auth entries that exist when its server starts, so the directory
  // must exist before any conversation, or a sign-in's link file made there later is open to that server's commands.
  it("makes the directory, private, when it is missing", () => {
    const made = join(tmp, "agent-auth", "tmp");
    prepareTempDir(made);
    expect(statSync(made).isDirectory()).toBe(true);
    expect(statSync(made).mode & 0o777).toBe(0o700);
  });
});

describe("profile doan stub", () => {
  it("rewrites a stale or edited stub with the bundled bytes on every run", async () => {
    const settings = PROVIDER_AUTH.grok.settings, rel = ".grok/skills/doan/SKILL.md";
    const bundled = readFileSync(join(__dirname, "../onboarding/SKILL.md"), "utf8");
    expect(settings).toEqual({ [rel]: bundled });
    const m = manager({ adapters: { ...withAcp(), grok: { ...fileProvider(tokenAccount), settings } } }); await m.load();
    const path = join(storage.profileDir("grok"), rel); mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, readFileSync(join(__dirname, "../onboarding/fixtures/SKILL-c994913.md")));
    await signedInCursor(m, "u1");
    expect(readFileSync(join(processes[0]!.cwd, rel), "utf8")).toBe(bundled);
    writeFileSync(path, "edited");
    const check = started(await m.check("grok"));
    await finish("status", 0, p => expect(readFileSync(join(p.cwd, rel), "utf8")).toBe(bundled));
    await check.done;
  });
});

describe("account identity lookup", () => {
  const CHATGPT = (email = "ada@example.com") => ({ account: { type: "chatgpt", email, planType: "free" }, requiresOpenaiAuth: true });
  const NONE = { id: null, workspace: null };
  const adapters = () => ({ ...withAcp(), codex: { ...keychainProvider(() => keychain), identity: "codex-app-server" as const }, antigravity: { ...acpProvider(), identity: "profile-token" as const } });
  const lookupManager = (over: Partial<ConstructorParameters<typeof AuthManager>[0]> = {}) => manager({ adapters: adapters(), ...over });
  const until = async (test: () => boolean, what: string) => { for (let i = 0; i < 200; i++) { if (test()) return; await flush(); } throw new Error(`no ${what}`); };
  // The next app-server: answers initialize, then account/read with reply.
  async function codexLookup(reply: unknown): Promise<FakeProcess> {
    const p = await next("rpc"); settledSet.add(p);
    await until(() => p.requests().some(r => r.method === "initialize"), "initialize");
    p.reply("initialize", { userAgent: "codex_app_server/0.164.0" });
    await until(() => p.requests().some(r => r.method === "account/read"), "account/read");
    p.reply("account/read", reply);
    return p;
  }
  async function antigravityCheck(m: AuthManager) {
    const check = started(await m.check("antigravity"));
    const status = await acpRequest("initialize"); status.reply("initialize", INIT);
    await acpRequest("authenticate"); status.reply("authenticate", {});
    return check;
  }
  const storedCodex = (account: object = NONE) => storage.writeMetadata({ v: 1, accounts: [{ provider: "codex", connectionId: "c-1", profile: "codex", account: { ...NONE, ...account } }] });
  async function storedAntigravity(token: object | string | null = { id_token_email: "ada@gmail.example" }, account: object = NONE) {
    storage.writeMetadata({ v: 1, accounts: [{ provider: "antigravity", connectionId: "c-1", profile: "antigravity", account: { ...NONE, ...account } }] });
    if (token !== null) await storage.saveVault("antigravity", { "creds/token.json": Buffer.from(typeof token === "string" ? token : JSON.stringify(token)) });
  }
  let errors: ReturnType<typeof vi.spyOn>, warnings: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errors = vi.spyOn(console, "error").mockImplementation(() => {}); warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    keychain = { status: "connected", account: NONE };
  });
  afterEach(() => { vi.useRealTimers(); errors.mockRestore(); warnings.mockRestore(); });
  const logged = () => [...errors.mock.calls, ...warnings.mock.calls].map((call: unknown[]) => call.map(String).join(" ")).join("\n");

  it("looks up only Codex and Antigravity", () => {
    expect(Object.fromEntries(PROVIDERS.map(p => [p, PROVIDER_AUTH[p].identity]))).toEqual({ claude: null, codex: "codex-app-server", grok: null, antigravity: "profile-token", copilot: null });
  });

  describe("Codex", () => {
    it("stores the account/read email with a new connection, read through the profile's own app-server", async () => {
      const m = lookupManager(); await m.load();
      const run = started(await m.signIn("codex", 7));
      await finish("login", 0); await finish("status", 0);
      const rpc = await codexLookup(CHATGPT());
      const state = await run.done;
      expect(state).toMatchObject({ phase: "connected", verified: true, error: null });
      expect(state.connection!.account).toEqual({ ...NONE, email: "ada@example.com" });
      expect(storage.readMetadata().accounts).toEqual([state.connection]);
      expect(rpc.args).toEqual(["-c", "store=keyring", "app-server"]);
      expect(rpc.cwd).toBe(storage.profileDir("codex")); expect(rpc.env.CODEX_HOME).toBe(storage.profileDir("codex"));
      expect(rpc.requests().map(r => r.method)).toEqual(["initialize", "initialized", "account/read"]);
      expect(rpc.requests()[0]!.params).toMatchObject({ clientInfo: { name: "doan" }, capabilities: { experimentalApi: true } });
      expect(rpc.requests().at(-1)!.params).toEqual({ refreshToken: false });
      expect(rpc.stopped).toBe(true);
    });
    it("looks a staged replacement up in the staging profile and never carries the previous email over", async () => {
      const m = manager({ adapters: { ...adapters(), codex: { ...adapters().codex, loginClears: true } } }); await m.load();
      const first = started(await m.signIn("codex", 7));
      await finish("login", 0); await finish("status", 0); await codexLookup(CHATGPT("old@example.com"));
      expect((await first.done).connection!.account.email).toBe("old@example.com");
      const replaced = started(await m.signIn("codex", 7));
      const login = await finish("login", 0); await finish("status", 0);
      const rpc = await codexLookup(CHATGPT("new@example.com"));
      expect(rpc.cwd).toBe(login.cwd); expect(rpc.env.CODEX_HOME).toBe(login.cwd);
      await finish("logout", 0);
      expect((await replaced.done).connection!.account).toEqual({ ...NONE, email: "new@example.com" });
      // A replacement whose lookup fails stores no email rather than the replaced account's.
      const again = started(await m.signIn("codex", 7));
      await finish("login", 0); await finish("status", 0); await codexLookup({ account: null, requiresOpenaiAuth: true });
      await finish("logout", 0);
      const state = await again.done;
      expect(state).toMatchObject({ phase: "connected", verified: true, error: null });
      expect(state.connection!.account).toEqual(NONE);
      expect(storage.readMetadata().accounts[0]!.account).toEqual(NONE);
    });
    it("shows the email after a check of a connection stored without one, without writing metadata", async () => {
      storedCodex();
      const m = lookupManager(); await m.load();
      const write = vi.spyOn(storage, "writeMetadata");
      const check = started(await m.check("codex"));
      await finish("status", 0); await codexLookup(CHATGPT());
      expect(await check.outcome).toBe("ok");
      expect(m.state("codex")).toMatchObject({ phase: "connected", verified: true, connection: { account: { ...NONE, email: "ada@example.com" } } });
      expect(write).not.toHaveBeenCalled();
      expect(storage.readMetadata().accounts[0]!.account).toEqual(NONE);
    });
    it("reads the account email delivered after app-server exit", async () => {
      storedCodex();
      const m = lookupManager(); await m.load();
      const check = started(await m.check("codex"));
      await finish("status", 0);
      const p = await next("rpc"); p.reply("initialize", {});
      await until(() => p.requests().some(r => r.method === "account/read"), "account/read");
      stopReleases = false;
      p.finish(0, false); await flush();
      p.reply("account/read", CHATGPT()); p.release();
      expect((await check.done).connection?.account.email).toBe("ada@example.com");
    });
    it("keeps the email a check showed when a later lookup fails", async () => {
      storedCodex();
      const m = lookupManager(); await m.load();
      const first = started(await m.check("codex"));
      await finish("status", 0); await codexLookup(CHATGPT());
      await first.done;
      const second = started(await m.check("codex"));
      await finish("status", 0); await codexLookup({ account: null, requiresOpenaiAuth: true });
      expect(await second.outcome).toBe("ok");
      expect(m.state("codex").connection!.account).toEqual({ ...NONE, email: "ada@example.com" });
    });
    // Each way the app-server can fail leaves sign-in and check as they are without a lookup.
    const failures: [string, (p: FakeProcess) => Promise<void> | void][] = [
      ["exits before answering", p => p.finish(1)],
      ["refuses account/read", async p => {
        await until(() => p.requests().some(r => r.method === "initialize"), "initialize"); p.reply("initialize", {});
        await until(() => p.requests().some(r => r.method === "account/read"), "account/read");
        const id = p.requests().find(r => r.method === "account/read")!.id;
        p.print(JSON.stringify({ id, error: { code: -32600, message: "nope" } }) + "\n");
      }],
      ["answers with an API key account", async p => {
        await until(() => p.requests().some(r => r.method === "initialize"), "initialize"); p.reply("initialize", {});
        await until(() => p.requests().some(r => r.method === "account/read"), "account/read"); p.reply("account/read", { account: { type: "apiKey" }, requiresOpenaiAuth: true });
      }],
      ["breaks the protocol", p => p.print("not json\n")],
    ];
    it.each(failures)("signs in and checks without an email when the app-server %s", async (_name, fail) => {
      const m = lookupManager(); await m.load();
      const run = started(await m.signIn("codex", 7));
      await finish("login", 0); await finish("status", 0);
      let rpc = await next("rpc"); settledSet.add(rpc); await fail(rpc);
      const state = await run.done;
      expect(state).toMatchObject({ phase: "connected", verified: true, error: null });
      expect(state.connection!.account).toEqual(NONE);
      expect(rpc.stopped).toBe(true);
      const check = started(await m.check("codex"));
      await finish("status", 0);
      rpc = await next("rpc"); settledSet.add(rpc); await fail(rpc);
      expect(await check.outcome).toBe("ok");
      expect(m.state("codex")).toMatchObject({ phase: "connected", verified: true, error: null, connection: { account: NONE } });
      expect(logged()).toContain("doan: codex account lookup failed");
    });
    it("signs in and checks without an email when the app-server cannot be started", async () => {
      const m = lookupManager(); await m.load();
      spawn.mockImplementation((_command, args, options) => {
        if (args.includes("app-server")) throw new Error("spawn ENOENT");
        const p = new FakeProcess(args.includes("login") ? "login" : "status", args, options.env, options.cwd); processes.push(p); return p;
      });
      const run = started(await m.signIn("codex", 7));
      await finish("login", 0); await finish("status", 0);
      expect(await run.done).toMatchObject({ phase: "connected", verified: true, error: null, connection: { account: NONE } });
      const check = started(await m.check("codex"));
      await finish("status", 0);
      expect(await check.outcome).toBe("ok");
    });
    it("stops an app-server that does not answer within 5 s and keeps the sign-in and check results", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const m = lookupManager(); await m.load();
      const run = started(await m.signIn("codex", 7));
      await finish("login", 0); await finish("status", 0);
      let rpc = await next("rpc");
      await vi.advanceTimersByTimeAsync(4800);
      expect(rpc.stopped).toBe(false);
      await vi.advanceTimersByTimeAsync(400);
      expect(rpc.stopped).toBe(true);
      expect(await run.done).toMatchObject({ phase: "connected", verified: true, error: null, connection: { account: NONE } });
      const check = started(await m.check("codex"));
      await finish("status", 0);
      rpc = await next("rpc");
      await vi.advanceTimersByTimeAsync(5200);
      expect(rpc.stopped).toBe(true);
      expect(await check.outcome).toBe("ok");
    });
    it("counts the 5 s from the app-server start, not from locating the CLI", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      let slow = false;
      const m = lookupManager({ locate: async () => { if (slow) await new Promise(resolve => setTimeout(resolve, 3000)); return { command: "/bin/fake-cli", path: "/verified/bin" }; } });
      await m.load();
      const run = started(await m.signIn("codex", 7));
      await finish("login", 0); await finish("status", 0);
      slow = true;
      await vi.advanceTimersByTimeAsync(3000);
      const rpc = await next("rpc");
      await vi.advanceTimersByTimeAsync(4800);
      expect(rpc.stopped).toBe(false);
      await vi.advanceTimersByTimeAsync(400);
      expect(rpc.stopped).toBe(true);
      expect(await run.done).toMatchObject({ phase: "connected", verified: true, connection: { account: NONE } });
    });
    it("ends a sign-in cancelled during its app-server lookup at once and stops the app-server", async () => {
      const m = lookupManager(); await m.load();
      const run = started(await m.signIn("codex", 7));
      await finish("login", 0); await finish("status", 0);
      const rpc = await next("rpc");
      await m.cancel("codex", run.attemptId, 7);
      expect(await run.done).toMatchObject({ phase: "disconnected", attempt: null, connection: null });
      expect(rpc.stopped).toBe(true);
      expect(storage.readMetadata().accounts).toEqual([]);
    });
    it("commits or cancels a sign-in only after the app-server's process group is gone", async () => {
      stopReleases = false;
      const m = lookupManager(); await m.load();
      let committed = false;
      const run = started(await m.signIn("codex", 7));
      void run.done.then(() => { committed = true; });
      await finish("login", 0); await finish("status", 0);
      const rpc = await codexLookup(CHATGPT());
      await until(() => rpc.stopped, "stopped app-server");
      for (let i = 0; i < 20; i++) await flush();
      expect(committed).toBe(false);
      expect(storage.readMetadata().accounts).toEqual([]);
      rpc.release();
      expect((await run.done).connection!.account).toEqual({ ...NONE, email: "ada@example.com" });
      let cancelled = false;
      const again = started(await m.signIn("codex", 7));
      void again.done.then(() => { cancelled = true; });
      await finish("login", 0); await finish("status", 0);
      const second = await next("rpc");
      await m.cancel("codex", again.attemptId, 7);
      await until(() => second.stopped, "stopped app-server");
      for (let i = 0; i < 20; i++) await flush();
      expect(cancelled).toBe(false);
      second.release();
      expect(await again.done).toMatchObject({ phase: "connected", attempt: null, connection: { account: { email: "ada@example.com" } } });
    });
    it("leaves a check replaced by a sign-out stale, its lookup stopped", async () => {
      storedCodex({ email: "old@example.com" });
      const m = lookupManager(); await m.load();
      const check = started(await m.check("codex"));
      await finish("status", 0);
      const rpc = await next("rpc");
      const out = started(await m.signOut("codex"));
      await until(() => rpc.stopped, "stopped lookup");
      expect(await check.outcome).toBe("replaced");
      expect(m.state("codex")).toMatchObject({ phase: "signingOut", connection: { account: { email: "old@example.com" } } });
      keychain = { status: "disconnected" };
      await finish("logout", 0); await finish("status", 0);
      expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
      expect(processes.filter(p => p.step === "rpc")).toEqual([rpc]);
    });
  });

  describe("Antigravity", () => {
    it("reads the token email before sealing the agy token and removing the working copy", async () => {
      const auth = PROVIDER_AUTH.antigravity;
      const m = manager({ adapters: { ...withAcp(), antigravity: auth } }); await m.load();
      const run = started(await m.signIn("antigravity", 7));
      const init = { ...INIT, agentInfo: { name: auth.acpAuth!.agent } };
      const login = await acpRequest("initialize"); login.reply("initialize", init); await acpRequest("authenticate");
      const rel = auth.vault![0]!, token = Buffer.from(JSON.stringify({ id_token_email: "ada@gmail.example" }));
      writeFileSync(join(login.cwd, rel), token); login.reply("authenticate", {});
      const status = await acpRequest("initialize"); status.reply("initialize", init); await acpRequest("authenticate");
      status.reply("authenticate", {});
      expect((await run.done).connection?.account).toEqual({ ...NONE, email: "ada@gmail.example" });
      expect(existsSync(join(login.cwd, rel))).toBe(false);
      expect(await storage.loadVault("antigravity")).toEqual({ [rel]: token });
    });
    it("logs only the read failure for an email in a linked token file", async () => {
      await storedAntigravity();
      const m = lookupManager(); await m.load();
      const check = started(await m.check("antigravity"));
      const status = await acpRequest("initialize"); status.reply("initialize", INIT); await acpRequest("authenticate");
      const target = join(root, "other-token"), path = tokenFile("antigravity");
      writeFileSync(target, '{"id_token_email":"private@example.com"}'); rmSync(path); symlinkSync(target, path);
      status.reply("authenticate", {});
      expect((await check.done).connection?.account).toEqual(NONE);
      expect(errors.mock.calls.filter((call: unknown[]) => String(call[0]).includes("account lookup"))).toEqual([["doan: antigravity account lookup failed: the token file could not be read"]]);
      expect(logged()).not.toContain("private@example.com");
    });
    it.each([{}, { id_token_email: "" }, "invalid"])("keeps a connection without an email for an unreadable field", async token => {
      await storedAntigravity(token, { email: "old@example.com" });
      const m = lookupManager(); await m.load();
      expect(await (await antigravityCheck(m)).outcome).toBe("ok");
      expect(m.state("antigravity").connection?.account).toEqual(NONE);
      expect(errors.mock.calls).toEqual([[`doan: antigravity account lookup failed: the token file ${typeof token === "string" ? "is not JSON" : "has no id_token_email"}`]]);
    });
  });

  describe("other providers", () => {
    it("start no lookup process or request for Claude, Cursor and Copilot sign-in, check and run confirmation", async () => {
      const m = lookupManager(); await m.load();
      keychain = { status: "connected", account: { id: "acct", workspace: "org", email: "claude@example.com" } };
      const claude = started(await m.signIn("claude", 7));
      await finish("login", 0); await finish("status", 0);
      expect((await claude.done).connection!.account).toEqual(keychain.account);
      const check = started(await m.check("claude")); await finish("status", 0);
      expect(await check.outcome).toBe("ok");
      expect(m.state("claude").connection!.account).toEqual(keychain.account);
      for (const provider of ["grok", "copilot"] as const) {
        const run = started(await m.signIn(provider, 7));
        await finish("login", 0, p => writeToken(p, { id: provider })); await finish("status", 0);
        expect((await run.done).connection!.account).toEqual({ id: provider, workspace: null, email: `${provider}@example.com` });
        const again = started(await m.check(provider)); await finish("status", 0);
        expect(await again.outcome).toBe("ok");
        expect(m.state(provider).connection!.account).toEqual({ id: provider, workspace: null, email: `${provider}@example.com` });
      }
      m.confirm("copilot", m.state("copilot").connection!.connectionId);
      expect(m.state("copilot").connection!.account).toEqual({ id: "copilot", workspace: null, email: "copilot@example.com" });
      expect(processes.filter(p => p.step === "rpc" || p.step === "acp")).toEqual([]);
    });
  });
});

// MCP leases, and the MCP logout step a sign-out or a committed replacement runs.
describe("MCP connector steps", () => {
  const account = (id: string | null): CheckResult => ({ status: "connected", account: { id, workspace: null } });
  async function signedInClaude(m: AuthManager, id: string | null) {
    keychain = account(id);
    const run = started(await m.signIn("claude", 7)); await finish("login", 0); await finish("status", 0);
    return run.done;
  }
  it("an mcp lease is not a conversation: sign-out stops it without stop_required", async () => {
    const stopRuns = vi.fn(async (_provider: Provider) => { for (const lease of leases.splice(0)) setTimeout(() => void lease.release(), 5); });
    const leases: Awaited<ReturnType<AuthManager["acquire"]>>[] = [];
    const m = manager({ stopRuns }); await m.load();
    await signedInCursor(m, "u1");
    const lease = await m.acquire("grok", "mcp");
    leases.push(lease);
    const out = started(await m.signOut("grok"));
    expect(stopRuns).toHaveBeenCalledWith("grok");
    const status = await next("status");
    expect(leases).toEqual([]);
    settledSet.add(status); status.finish(0);
    expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
  });
  it("runs the MCP logout in the live profile before the provider logout of a sign-out", async () => {
    const calls: { provider: Provider; request: Omit<McpLogoutRequest, "run"> }[] = [];
    let listed: { code: number | null; stdout: string } | undefined;
    const m = manager({ mcpLogout: async (provider, request) => {
      const { run, ...rest } = request; calls.push({ provider, request: rest });
      listed = await run(["mcp", "list", "--json"]);
      return { failed: [] };
    } }); await m.load();
    keychain = account(null);
    const first = started(await m.signIn("codex", 7)); await finish("login", 0); await finish("status", 0); await first.done;
    const out = started(await m.signOut("codex"));
    const list = await next("status");
    expect(list.args).toEqual(["-c", "store=keyring", "mcp", "list", "--json"]);
    expect(list.cwd).toBe(storage.profileDir("codex"));
    expect(processes.some(p => p.step === "logout")).toBe(false);
    settledSet.add(list); list.print("[]"); list.finish(0);
    await finish("logout", 0);
    keychain = { status: "disconnected" };
    await finish("status", 0);
    expect(await out.done).toMatchObject({ phase: "disconnected" });
    expect(listed).toEqual({ code: 0, stdout: "[]", stderr: "" });
    expect(calls).toEqual([{ provider: "codex", request: { kind: "signOut", previousAccountId: null, nextAccountId: null, staging: null, profileDir: storage.profileDir("codex") } }]);
  });
  // `claude mcp list` starts the stdio servers the profile's .claude.json names, which an agent can write from inside
  // the outer fence, so the logout step's commands run in that fence too; the provider's own logout does not.
  it("runs a Claude sign-out's MCP logout commands in the outer fence", async () => {
    const userData = join(root, "ud"); storage = new AuthStorage(join(userData, "agent-auth"), cipher);
    const m = manager({ fence: { userData, exec: "/fence/sandbox-exec" }, mcpLogout: async (_provider, request) => { await request.run(["mcp", "list"]); return { failed: [] }; } }); await m.load();
    await signedInClaude(m, "a1");
    const out = started(await m.signOut("claude"));
    const list = await next("status");
    const [command, args, options] = spawn.mock.calls.at(-1)!;
    expect(command).toBe("/fence/sandbox-exec");
    expect(args).toContain(`PROFILE=${realpathSync.native(storage.profileDir("claude"))}`);
    expect(args.slice(-5)).toEqual(["/bin/fake-cli", "-c", "store=keyring", "mcp", "list"]);
    expect(options.cwd).toBe(storage.profileDir("claude"));
    settledSet.add(list); list.finish(0);
    const logout = await finish("logout", 0);
    expect(spawn.mock.calls.find(call => call[1].includes("logout"))![0]).toBe("/bin/fake-cli");
    expect(logout.args).toEqual(["-c", "store=keyring", "logout"]);
    keychain = { status: "disconnected" };
    await finish("status", 0);
    expect(await out.done).toMatchObject({ phase: "disconnected" });
  });
  it("on darwin runs no Claude MCP logout command without a fence, and still runs Claude's own logout", async () => {
    const failures: unknown[] = [];
    const m = manager({ fenceRule: "darwin", mcpLogout: async (_provider, request) => { await request.run(["mcp", "list"]).catch((error: unknown) => failures.push(error)); return { failed: [] }; } }); await m.load();
    await signedInClaude(m, "a1");
    const out = started(await m.signOut("claude"));
    await finish("logout", 0);
    keychain = { status: "disconnected" };
    await finish("status", 0);
    await out.done;
    expect(failures).toHaveLength(1);
    expect(spawn.mock.calls.some(call => call[1].includes("mcp"))).toBe(false);
  });
  // Every Copilot process imports its profile's package cache and every Cursor process runs Node with a compile cache in
  // its profile, both writable by a fenced turn, so their sign-in and check run in the outer fence.
  it("runs Copilot's and Cursor's sign-in and check in the outer fence", async () => {
    const userData = join(root, "ud"); storage = new AuthStorage(join(userData, "agent-auth"), cipher);
    const m = manager({ fence: { userData, exec: "/fence/sandbox-exec" } }); await m.load();
    const run = started(await m.signIn("copilot", 7));
    const login = await next("login");
    const [command, args, options] = spawn.mock.calls.at(-1)!;
    expect(command).toBe("/fence/sandbox-exec");
    expect(args).toContain(`PROFILE=${realpathSync.native(storage.profileDir("copilot"))}`);
    expect(args.slice(-2)).toEqual(["/bin/fake-cli", "login"]);
    expect(options.cwd).toBe(storage.profileDir("copilot"));
    settledSet.add(login); writeToken(login, { id: "u1" }); login.finish(0);
    await finish("status", 0);
    expect(spawn.mock.calls.at(-1)![0]).toBe("/fence/sandbox-exec");
    expect(spawn.mock.calls.at(-1)![1].slice(-2)).toEqual(["/bin/fake-cli", "status"]);
    expect(await run.done).toMatchObject({ phase: "connected" });
    await signedInCursor(m);
    expect(spawn.mock.calls.slice(-2).map(call => call[0])).toEqual(["/fence/sandbox-exec", "/fence/sandbox-exec"]);
    expect(spawn.mock.calls.at(-2)![1]).toContain(`PROFILE=${realpathSync.native(storage.profileDir("grok"))}`);
  });
  it("starts no Copilot process when its fence cannot be built", async () => {
    const m = manager({ fence: { userData: join(root, "elsewhere") } }); await m.load();
    const run = started(await m.signIn("copilot", 7));
    expect(await run.done).toMatchObject({ phase: "error", connection: null, error: { code: "sign_in_failed" } });
    expect(spawn).not.toHaveBeenCalled();
  });
  it("finishes a sign-out whose MCP logout throws", async () => {
    const m = manager({ mcpLogout: async () => { throw new Error("list failed"); } }); await m.load();
    await signedInClaude(m, "a1");
    const out = started(await m.signOut("claude"));
    await finish("logout", 0);
    keychain = { status: "disconnected" };
    await finish("status", 0);
    expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
  });
  it("runs no MCP logout for a first sign-in, and passes both account ids after a committed live replacement", async () => {
    const mcpLogout = vi.fn(async (_provider: Provider, _request: McpLogoutRequest) => ({ failed: [] }));
    const m = manager({ mcpLogout }); await m.load();
    await signedInClaude(m, "a1");
    expect(mcpLogout).not.toHaveBeenCalled();
    const replaced = await signedInClaude(m, "a2");
    expect(replaced.connection?.account.id).toBe("a2");
    expect(mcpLogout).toHaveBeenCalledOnce();
    expect(mcpLogout.mock.calls[0]![1]).toMatchObject({ kind: "replace", previousAccountId: "a1", nextAccountId: "a2", staging: null });
  });
  it("runs no MCP logout when a replacement is cancelled or fails", async () => {
    const mcpLogout = vi.fn(async () => ({ failed: [] }));
    const m = manager({ mcpLogout }); await m.load();
    await signedInClaude(m, "a1");
    const cancelled = started(await m.signIn("claude", 7));
    await next("login");
    await m.cancel("claude", cancelled.attemptId, 7);
    await cancelled.done;
    const failed = started(await m.signIn("claude", 7));
    await finish("login", 1);
    await failed.done;
    expect(mcpLogout).not.toHaveBeenCalled();
  });
  it.each([
    ["cancel", false], ["replace", false], ["signOut", false], ["replace", true], ["signOut", true],
  ] as const)("applies Antigravity MCP cleanup after %s with a reset write failure: %s", async (action, resetFails) => {
    const userDataDir = dirname(root), realHome = mkdtempSync(join(tmpdir(), "doan-auth-mcp-home-"));
    onTestFinished(() => rmSync(realHome, { recursive: true, force: true }));
    const preferencesPath = join(userDataDir, "preferences.json");
    let denySave = false;
    const preferences = createPreferencesStore(preferencesPath, { fs: {
      writeFile: async (path, data) => {
        if (denySave) throw new Error("reset write failed");
        await writeAsync(path, data, { flag: "wx" });
      },
    } });
    const provider = "antigravity", profileDir = storage.profileDir(provider);
    const config = join(profileDir, ANTIGRAVITY_PROFILE_CONFIG_REL), link = join(profileDir, ANTIGRAVITY_PROFILE_TOKENS_REL);
    const target = join(realHome, ANTIGRAVITY_APP_TOKENS_REL);
    const source = join(realHome, ANTIGRAVITY_USER_CONFIG_REL);
    for (const path of [config, link, target, source]) mkdirSync(dirname(path), { recursive: true });
    const configText = '{"mcpServers":{"one":{"url":"https://example.test/mcp"}}}';
    writeFileSync(source, configText);
    writeFileSync(target, "external-token");
    const logout = vi.fn((p: Provider, request: McpLogoutRequest) => mcp.logoutForAuth(p, request));
    let stopTurn: (() => Promise<void>) | undefined;
    const auth = manager({ mcpLogout: logout, stopRuns: async () => { await stopTurn?.(); } });
    const connectors = (prefs = preferences) => new McpService({
    fenceRule: "win32",
      auth, preferences: prefs, realHome, userDataDir, antigravityProfileDir: () => profileDir, store: new ConnectorStore(userDataDir),
      readiness: () => ({ ready: false, cause: "not_connected", action: "signIn" }), spawn, spawnPty: spawn, openExternal: async () => {}, publish: () => {},
    });
    const mcp = connectors();
    await auth.load();
    const first = started(await auth.signIn(provider, 7));
    await finish("login", 0, p => writeToken(p, { id: "first" }));
    await finish("status", 0);
    const before = (await first.done).connection;
    expect(before?.account.id).toBe("first");
    expect(logout).not.toHaveBeenCalled();
    expect(await mcp.setAntigravityReuse(true)).toMatchObject({ ok: true });
    denySave = resetFails;
    const endMcpTurn = mcp.beginAntigravityTurn(profileDir);

    if (action === "cancel") endMcpTurn();
    else {
      const lease = await auth.acquire(provider);
      stopTurn = async () => {
        expect(existsSync(config)).toBe(true);
        expect(readlinkSync(link)).toBe(realpathSync(target));
        expect(logout).not.toHaveBeenCalled();
        endMcpTurn();
        await lease.release();
      };
    }
    if (action === "signOut") {
      const out = started(await auth.signOut(provider, { stop: true }));
      await finish("status", 0);
      expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
    } else {
      const replacement = started(await auth.signIn(provider, 7, { stop: action === "replace" }));
      await next("login");
      if (action === "cancel") await auth.cancel(provider, replacement.attemptId, 7);
      else {
        await finish("login", 0, p => writeToken(p, { id: "second" }));
        await finish("status", 0);
      }
      expect((await replacement.done).connection?.account.id).toBe(action === "cancel" ? "first" : "second");
    }
    await mcp.idle();
    expect(preferences.read().preferences.antigravityReuseMcp).toBe(action === "cancel" || resetFails);
    expect(existsSync(config)).toBe(action === "cancel");
    expect(logout).toHaveBeenCalledTimes(action === "cancel" ? 0 : 1);
    if (action === "cancel") {
      expect(readlinkSync(link)).toBe(realpathSync(target));
      expect(connectors(createPreferencesStore(preferencesPath)).snapshot().antigravity.enabled).toBe(true);
    } else expect(existsSync(link)).toBe(false);

    if (resetFails) {
      if (action === "signOut") {
        const signedIn = started(await auth.signIn(provider, 7));
        await finish("login", 0, p => writeToken(p, { id: "second" }));
        await finish("status", 0);
        expect((await signedIn.done).connection?.account.id).toBe("second");
      }
      const restartedPreferences = createPreferencesStore(preferencesPath);
      expect(restartedPreferences.read().preferences.antigravityReuseMcp).toBe(true);
      const restarted = connectors(restartedPreferences);
      expect(restarted.snapshot().antigravity.enabled).toBe(false);
      const end = restarted.beginAntigravityTurn(profileDir);
      expect(readFileSync(config, "utf8")).toBe("{}");
      expect(existsSync(link)).toBe(false);
      end();
      await restarted.idle();
      expect(restartedPreferences.read().preferences.antigravityReuseMcp).toBe(false);
    }
    expect(readFileSync(target, "utf8")).toBe("external-token");
  });
  it("a staged Codex replacement logs out from the previous profile and hands over the staging profile, before that profile goes", async () => {
    let request: McpLogoutRequest | undefined;
    const m = manager({ adapters: { ...withAcp(), codex: { ...keychainProvider(() => keychain), loginClears: true } }, mcpLogout: async (_provider, r) => {
      request = r; await r.run(["mcp", "logout", "doan-notion"]); return { failed: [] };
    } }); await m.load();
    keychain = account(null);
    const first = started(await m.signIn("codex", 7)); await finish("login", 0); await finish("status", 0); await first.done;
    const run = started(await m.signIn("codex", 7));
    const login = await finish("login", 0); await finish("status", 0);
    const mcp = await finish("logout", 0);
    expect(mcp.args).toEqual(["-c", "store=keyring", "mcp", "logout", "doan-notion"]);
    expect(mcp.cwd).toBe(storage.profileDir("codex"));
    expect(request).toMatchObject({ kind: "replace", previousAccountId: null, nextAccountId: null, staging: login.cwd });
    const retired = await finish("logout", 0);
    expect(retired.args).toEqual(["-c", "store=keyring", "logout"]);
    expect(retired.cwd).toBe(storage.profileDir("codex"));
    expect((await run.done).connection!.profile).toBe(login.cwd.split("/").at(-1));
  });
  // The new connection must not run (a conversation or another MCP command) while the previous
  // account's MCP tokens are being logged out or the staging profile is being registered.
  it("keeps the provider closed until a committed replacement's MCP step finished, then publishes again", async () => {
    let entered!: () => void, release!: () => void;
    const inStep = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    const changes: Provider[] = [], published: AuthState[] = [];
    const m = manager({ onChange: state => { changes.push(state.provider); published.push(state); }, mcpLogout: async () => { entered(); await gate; return { failed: [] }; } }); await m.load();
    await signedInClaude(m, "a1");
    keychain = account("a2");
    const second = started(await m.signIn("claude", 7)); await finish("login", 0); await finish("status", 0);
    await inStep;
    expect(m.state("claude").connection?.account.id).toBe("a2");
    expect(m.settling("claude")).toBe(true);
    // Readers see the provider busy, and nothing announced the new connection yet.
    expect(m.status("claude", { cli: "found", version: "supported", tools: "ready" }).readiness).toEqual({ ready: false, cause: "busy", action: "wait" });
    expect(published.some(state => state.connection?.account.id === "a2")).toBe(false);
    await expect(m.acquire("claude", "run")).rejects.toThrow("busy");
    await expect(m.acquire("claude", "mcp")).rejects.toThrow("busy");
    const before = changes.length;
    release();
    await second.done;
    expect(m.settling("claude")).toBe(false);
    expect(changes.length).toBeGreaterThan(before);
    expect(published.at(-1)).toMatchObject({ phase: "connected", connection: { account: { id: "a2" } } });
    // Not busy any more (this fixture's Claude account has no organization, so it reads as needing a new sign-in).
    expect(m.status("claude", { cli: "found", version: "supported", tools: "ready" }).readiness).not.toMatchObject({ cause: "busy" });
    await (await m.acquire("claude", "run")).release();
  });
  it("keeps Codex closed while its staging profile is being registered", async () => {
    let entered!: () => void, release!: () => void;
    const inStep = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    const m = manager({ adapters: { ...withAcp(), codex: { ...keychainProvider(() => keychain), loginClears: true } }, mcpLogout: async () => { entered(); await gate; return { failed: [] }; } }); await m.load();
    keychain = account(null);
    const first = started(await m.signIn("codex", 7)); await finish("login", 0); await finish("status", 0); await first.done;
    const run = started(await m.signIn("codex", 7));
    await finish("login", 0); await finish("status", 0);
    await inStep;
    await expect(m.acquire("codex", "run")).rejects.toThrow("busy");
    release();
    await finish("logout", 0);
    await run.done;
    await (await m.acquire("codex", "run")).release();
  });
  it("gives a command and child environment for a Doan-owned directory without a connection or lease", async () => {
    const m = manager(); await m.load();
    const dir = mkdtempSync(join(tmpdir(), "doan-mcp-home-"));
    try {
      const launched = await m.environment("codex", dir);
      expect(launched.command).toBe("/bin/fake-cli");
      expect(launched.env).toMatchObject({ CODEX_HOME: dir, PATH: "/verified/bin", DOAN_RUNTIME: "/data/runtime.json" });
      for (const name of ["GH_TOKEN", "ANTHROPIC_API_KEY"]) expect(launched.env).not.toHaveProperty(name);
      await m.quit();
      await expect(m.environment("codex", dir)).rejects.toThrow("busy");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("exports the link-file hook the MCP sign-in reuses", () => {
    const hooked = hookLinks(join(root, "tmp"), () => {});
    expect(hooked.env.DOAN_AUTH_LINK).toMatch(/doan-auth-link-.*\/links$/);
    hooked.close();
  });
});

// Grok Build 2.0.15 on Windows: the login wrote auth.json, `grok models` exited normally, and the sign-in removed the
// login without a line saying what the status showed.
describe("the post-login status log", () => {
  it("shows the exit and each stream's first line, with addresses and long tokens masked", () => {
    expect(describeStatusRun({ code: 0, stdout: "\nYou are not authenticated.\r\n\r\nDefault model: default\r\n", stderr: "" }))
      .toBe('exit=0 stdout="You are not authenticated." stderr=""');
    expect(describeStatusRun({ code: 1, stdout: "Logged in as ada@example.com", stderr: `token ${"a".repeat(40)} refused` }))
      .toBe('exit=1 stdout="Logged in as <address>" stderr="token <token> refused"');
  });
});

// The link file sits in Doan's temporary directory under agent-auth, which the fence closes; the fence reopens the file
// alone to the process it is for, and main polls it.
describe("the sign-in link file", () => {
  const settle = () => new Promise(resolve => setTimeout(resolve, 350));
  it("is made empty in the given directory, so a fence can name it before the hook writes, and goes on close", () => {
    const tmp = authTempDir(join(root, "ud"));
    expect(tmp).toBe(join(root, "ud", "agent-auth", "tmp"));
    const hooked = hookLinks(tmp, () => {}), file = hooked.env.DOAN_AUTH_LINK!;
    expect(dirname(dirname(file))).toBe(tmp);
    expect(readFileSync(file, "utf8")).toBe("");
    hooked.close();
    expect(existsSync(dirname(file))).toBe(false);
  });
  it("delivers each complete line once", async () => {
    const links: string[] = [], hooked = hookLinks(join(root, "tmp"), raw => links.push(raw));
    try {
      writeFileSync(hooked.env.DOAN_AUTH_LINK!, "https://a.example/1\nhttps://a.example/2\nhttps://a.exa");
      await settle();
      expect(links).toEqual(["https://a.example/1", "https://a.example/2"]);
    } finally { hooked.close(); }
  });
  // Claude Code 2.1.341 on Windows: browser-hook.cmd's echo wrote this link with CRLF, and the CR got it refused.
  it("delivers a line the Windows hook ended with CRLF without its CR", async () => {
    const claude = "https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e&response_type=code&redirect_uri=http%3A%2F%2Flocalhost%3A5759%2Fcallback&scope=org%3Acreate_api_key+user%3Aprofile+user%3Ainference&code_challenge=abc&code_challenge_method=S256&state=st-1";
    const links: string[] = [], hooked = hookLinks(join(root, "tmp"), raw => links.push(raw));
    try {
      writeFileSync(hooked.env.DOAN_AUTH_LINK!, `${claude}\r\nhttps://a.example/2\r\n`);
      await settle();
      expect(links).toEqual([claude, "https://a.example/2"]);
      expect(PROVIDER_AUTH.claude.hookLink!(links[0]!)).toBe(claude);
    } finally { hooked.close(); }
  });
  it("skips a FIFO there without blocking main, and still reads a file that replaces it", async () => {
    const links: string[] = [], hooked = hookLinks(join(root, "tmp"), raw => links.push(raw)), file = hooked.env.DOAN_AUTH_LINK!;
    // A blocking poll reopens the FIFO on its next tick, after withFifo's one rescue, so this keeps releasing it from
    // then on and a regression fails the timing check instead of hanging the worker.
    rmSync(file);
    const releaser = spawnChild("/bin/sh", ["-c", `sleep ${FIFO_RESCUE_MS / 1000}; while [ -p "$1" ]; do : > "$1"; done`, "sh", file], { stdio: "ignore" });
    try {
      const main = await withFifo(file, settle).finally(() => releaser.kill("SIGKILL"));
      expect(main.ms).toBeLessThan(PROMPT_MS);
      rmSync(file); writeFileSync(file, "https://a.example/1\n");
      await settle();
      expect(links).toEqual(["https://a.example/1"]);
    } finally { hooked.close(); }
  });
});

// A usage read is not a conversation the person would be asked to stop (POSTMORTEM 2026-10-30).
describe("usage leases", () => {
  it("lets a sign-out stop a usage read without stop_required, waiting for its lease", async () => {
    const leases: Awaited<ReturnType<AuthManager["acquire"]>>[] = [];
    const stopRuns = vi.fn(async (_provider: Provider) => { for (const lease of leases.splice(0)) setTimeout(() => void lease.release(), 5); });
    const m = manager({ stopRuns }); await m.load();
    await signedInCursor(m, "u1");
    leases.push(await m.acquire("grok", "usage"));
    const out = started(await m.signOut("grok"));
    expect(stopRuns).toHaveBeenCalledWith("grok");
    const status = await next("status");
    expect(leases).toEqual([]);
    settledSet.add(status); status.finish(0);
    expect(await out.done).toMatchObject({ phase: "disconnected", connection: null });
  });
  it("does not keep a conversation from taking its own lease while a usage read holds one", async () => {
    const m = manager(); await m.load();
    await signedInCursor(m, "u1");
    const usage = await m.acquire("grok", "usage");
    const run = await m.acquire("grok", "run");
    expect(run.profileDir).toBe(usage.profileDir);
    expect(await m.signOut("grok")).toEqual(expect.objectContaining({ ok: false, reason: "stop_required" }));
    await run.release();
    await usage.release();
  });
});
