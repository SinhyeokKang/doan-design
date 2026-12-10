import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Lease, McpLogoutRequest, Spawn } from "../agentAuth/manager";
import type { AuthState, Provider, Readiness } from "../agentAuth/types";
import { PROMPT_MS, withFifo } from "../fifo.fixture";
import { BASE_ARGS, FakeCli, type FakeProcess } from "./fixtures/fakeCli";
import type { McpProvider } from "./presets";
import { McpService, type McpServiceOptions, type McpSnapshot } from "./service";
import { ConnectorStore } from "./store";
import { createPreferencesStore } from "../preferences";
import { ANTIGRAVITY_APP_TOKENS_REL, ANTIGRAVITY_CLI_TOKENS_REL, ANTIGRAVITY_PROFILE_CONFIG_REL, ANTIGRAVITY_PROFILE_TOKENS_REL, ANTIGRAVITY_USER_CONFIG_REL } from "./antigravityConfig";
import { MCP_CHANNELS, McpIpc } from "./ipc";
import * as antigravityConfig from "./antigravityConfig";

const LINK = readFileSync(new URL("./fixtures/link-notion.txt", import.meta.url), "utf8").trim();
const realTimeout = setTimeout;
const flush = () => new Promise(resolve => realTimeout(resolve, 0));
async function until<T>(read: () => T | undefined | null | false, what = "condition"): Promise<T> {
  for (let i = 0; i < 400; i++) { const value = read(); if (value) return value; await flush(); }
  throw new Error(`timed out waiting for ${what}`);
}

let base: string, dir: string, cli: FakeCli, store: ConnectorStore, states: Record<McpProvider | "antigravity", AuthState>, refusals: Partial<Record<McpProvider, string>>;
let launched: { provider: McpProvider; profileDir: string }[], settling: Record<McpProvider, boolean>;
let held: Record<McpProvider, number>, acquired: { provider: McpProvider; use: string; added: Record<string, string> }[];
let opened: string[], hook: ((raw: string) => void) | null, hooks: number, published: McpSnapshot[], readiness: Record<McpProvider, Readiness>;
// Runs as a lease is released, as AuthManager's write-back does; true: that write-back failed.
let onRelease: ((provider: McpProvider) => boolean) | null;
const profile = (provider: Provider) => join(dir, "agent-auth", "profiles", provider);
const connected = (provider: Provider, connectionId = "c1", accountId: string | null = null): AuthState => ({
  provider, phase: "connected", generation: 1, verified: true, expired: false, attempt: null, error: null,
  connection: { provider, connectionId, profile: provider, account: { id: accountId, workspace: null } },
});
let preferences: ReturnType<typeof createPreferencesStore>;
const realHome = () => join(base, "home");
const prefsFile = () => join(dir, "preferences.json");
const agyProfile = () => profile("antigravity");
const agyConfig = () => join(agyProfile(), ANTIGRAVITY_PROFILE_CONFIG_REL);
const agyTokens = () => join(agyProfile(), ANTIGRAVITY_PROFILE_TOKENS_REL);
function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
function userServer(name: string): string {
  const config = JSON.stringify({ mcpServers: { [name]: { url: "https://example.test/mcp" } } });
  write(join(realHome(), ANTIGRAVITY_USER_CONFIG_REL), config);
  return config;
}
function service(over: Partial<McpServiceOptions> = {}): McpService {
  return new McpService({
    fenceRule: "win32",
    store, preferences, realHome: realHome(), userDataDir: dir, antigravityProfileDir: agyProfile, spawn: cli.spawn, spawnPty: cli.spawnPty, baseArgs: BASE_ARGS,
    auth: {
      state: provider => states[provider],
      acquire: async (provider, use, added = {}): Promise<Lease> => {
        acquired.push({ provider, use, added });
        const refusal = refusals[provider];
        if (refusal) throw new Error(refusal);
        held[provider] += 1;
        let released = false;
        return { command: `/verified/bin/${provider}`, profileDir: profile(provider), env: { PATH: "/verified/bin", [provider === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"]: profile(provider), ...added },
          release: async () => { if (released) return false; released = true; held[provider] -= 1; return onRelease?.(provider) ?? false; } };
      },
      environment: async (provider, profileDir) => {
        launched.push({ provider, profileDir });
        return { command: `/verified/bin/${provider}`, env: { PATH: "/verified/bin", [provider === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"]: profileDir } };
      },
      settling: provider => provider === "antigravity" ? false : settling[provider],
    },
    readiness: provider => readiness[provider],
    openExternal: async url => { opened.push(url); },
    hookLinks: (tmp, onLink) => {
      hook = onLink; hooks += 1;
      const file = join(tmp, "doan-auth-link-x", "links"); write(file, "");
      return { env: { DOAN_AUTH_LINK: file }, file, close: () => { hook = null; } };
    },
    publish: snapshot => { published.push(snapshot); },
    ...over,
  });
}
const row = (s: McpService, provider: McpProvider, name: string) => s.snapshot().providers.find(p => p.provider === provider)!.rows.find(r => r.name === name);
const status = (s: McpService, provider: McpProvider, name: string) => row(s, provider, name)?.view.status;
const login = (provider: McpProvider) => until(() => cli.logins(provider)[0], `${provider} login`);
const fileJson = () => JSON.parse(readFileSync(join(dir, "mcp-connectors.json"), "utf8"));

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "doan-mcp-service-")));
  dir = join(base, "userData");
  for (const provider of ["claude", "codex", "grok", "antigravity"] as const) mkdirSync(profile(provider), { recursive: true });
  cli = new FakeCli(); store = new ConnectorStore(dir);
  preferences = createPreferencesStore(prefsFile());
  states = { claude: connected("claude"), codex: connected("codex"), grok: { ...connected("grok"), connection: null, phase: "disconnected", verified: false }, antigravity: connected("antigravity") }; refusals = {};
  held = { claude: 0, codex: 0, grok: 0 }; acquired = []; launched = []; settling = { claude: false, codex: false, grok: false }; opened = []; hook = null; hooks = 0; published = []; onRelease = null;
  readiness = { claude: { ready: true }, codex: { ready: true }, grok: { ready: false, cause: "not_connected", action: "signIn" } };
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); rmSync(base, { recursive: true, force: true }); });

describe("connect", () => {
  describe("failure diagnostics", () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it.each(["claude", "codex"] as const)("%s reports the failure and process exit codes", async provider => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const s = service();
      s.connect(provider, "doan-notion");
      const process = await login(provider);
      process.print("synthetic output");
      process.print("synthetic diagnostic", "stderr");
      cli.refuse(process, 23);
      await s.idle();
      expect(row(s, provider, "doan-notion")?.failure).toBe("failed");
      expect(log.mock.calls).toEqual([["doan: MCP connect failed (failed, exit 23)"]]);
    });

    it.each(["claude", "codex"] as const)("%s reports a blocked connection once with its exit code", async provider => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const name = "doan-notion", url = "https://mcp.notion.com/mcp";
      store.record([{ provider, name, url }]);
      cli.registered[provider].set(name, { url, auth: true });
      cli.failing.add(`${provider} logout ${name}`);
      const s = service();
      s.connect(provider, name);
      await s.idle();
      expect(row(s, provider, name)?.failure).toBe("pending_logout");
      expect(log.mock.calls).toEqual([["doan: MCP connect failed (pending_logout, exit 1)"]]);
    });

    it("reports only the failure code when setup throws", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const s = service({ hookLinks: () => { throw new Error("synthetic setup failure"); } });
      s.connect("claude", "doan-notion");
      await s.idle();
      expect(row(s, "claude", "doan-notion")?.failure).toBe("failed");
      expect(log.mock.calls).toEqual([["doan: MCP connect failed (failed)"]]);
    });

    it("preserves the callback timeout classification and exit code", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      cli.registered.codex.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: false });
      const s = service();
      s.connect("codex", "doan-notion");
      const process = await login("codex");
      process.print("synthetic: timed out waiting for OAuth callback", "stderr");
      cli.refuse(process, 17);
      await s.idle();
      expect(row(s, "codex", "doan-notion")?.failure).toBe("approval_timeout");
      expect(log.mock.calls).toEqual([["doan: MCP connect failed (approval_timeout, exit 17)"]]);
    });

    it.each(["claude", "codex"] as const)("%s reports the exit code of a failed registration read", async provider => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      cli.failing.add(provider === "claude" ? "claude get doan-notion" : "codex list");
      const s = service();
      s.connect(provider, "doan-notion");
      await s.idle();
      expect(row(s, provider, "doan-notion")?.failure).toBe("failed");
      expect(log.mock.calls).toEqual([["doan: MCP connect failed (failed, exit 1)"]]);
    });
  });

  it.each(["claude", "grok"] as const)("on darwin a %s Connect without a fence runs no command and fails", async provider => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = service({ fenceRule: "darwin" });
    s.connect(provider, "doan-notion");
    await s.idle();
    expect(cli.commands(provider)).toEqual([]);
    expect(row(s, provider, "doan-notion")?.failure).toBe("failed");
  });

  it("Claude registers the preset, signs in through a pty with the link file and opens the hook's link once", async () => {
    const s = service();
    expect(s.connect("claude", "doan-notion")).toEqual({ ok: true });
    expect(status(s, "claude", "doan-notion")).toBe("connecting");
    const p = await login("claude");
    expect(p.pty).toBe(true);
    expect(p.command).toBe("/verified/bin/claude");
    expect(p.cwd).toBe(profile("claude"));
    expect(p.env).toMatchObject({ DOAN_AUTH_LINK: join(dir, "agent-auth", "tmp", "doan-auth-link-x", "links"), CLAUDE_CONFIG_DIR: profile("claude") });
    expect(cli.commands("claude")).toEqual([
      ["mcp", "get", "doan-notion"],
      ["mcp", "add", "--transport", "http", "--scope", "user", "doan-notion", "https://mcp.notion.com/mcp"],
      ["mcp", "login", "doan-notion"],
    ]);
    expect(acquired.every(a => a.use === "mcp")).toBe(true);
    hook!(LINK); hook!(LINK);
    await until(() => opened.length === 1, "link opened");
    expect(opened).toEqual([LINK]);
    expect(row(s, "claude", "doan-notion")?.link).toBe(true);
    expect(await s.openLink("claude", "doan-notion")).toEqual({ ok: true });
    expect(opened).toEqual([LINK, LINK]);
    cli.approve(p);
    await s.idle();
    expect(status(s, "claude", "doan-notion")).toBe("connected");
    expect(fileJson().everConnected).toEqual({ "doan-notion": ["claude"] });
    expect(s.generation("claude")).toBe(1);
    expect(s.generation("codex")).toBe(0);
    expect(held).toEqual({ claude: 0, codex: 0, grok: 0 });
    expect(hook).toBeNull();
  });

  it("Codex registers and signs in with one `codex mcp add`, under its keyring arguments, and Doan opens nothing", async () => {
    const s = service();
    s.connect("codex", "doan-notion");
    const p = await login("codex");
    expect(p.pty).toBe(false);
    expect(p.args).toEqual([...BASE_ARGS.codex, "mcp", "add", "doan-notion", "--url", "https://mcp.notion.com/mcp"]);
    expect(hooks).toBe(0);
    expect(acquired.map(a => a.added)).toEqual([{}]);
    cli.approve(p);
    await s.idle();
    expect(opened).toEqual([]);
    expect(await s.openLink("codex", "doan-notion")).toEqual({ ok: false, reason: "stale" });
    expect(status(s, "codex", "doan-notion")).toBe("connected");
    expect(cli.commands("codex").at(-1)).toEqual(["mcp", "list", "--json"]);
  });

  it("hands a URL server's stored URL to the provider verbatim", async () => {
    const s = service();
    const added = s.add("  HTTPS://Example.COM:443/a/  ");
    expect(added).toEqual({ ok: true, name: "doan-example-com" });
    expect(fileJson().servers).toEqual([{ name: "doan-example-com", url: "https://example.com/a" }]);
    s.connect("codex", "doan-example-com");
    const p = await login("codex");
    expect(p.sub).toEqual(["mcp", "add", "doan-example-com", "--url", "https://example.com/a"]);
    cli.approve(p); await s.idle();
    s.connect("claude", "doan-example-com");
    cli.approve(await login("claude")); await s.idle();
    expect(cli.commands("claude")).toContainEqual(["mcp", "add", "--transport", "http", "--scope", "user", "doan-example-com", "https://example.com/a"]);
  });

  // A registration left at another URL under the same name (its reconcile failed or has not run): signing it in
  // would connect the old server while the row shows the new one.
  it.each(["claude", "codex"] as const)("%s: Connect replaces a registration of another URL under the server's name before it signs in", async provider => {
    cli.registered[provider].set("doan-foo-com", { url: "https://foo.com/a", auth: false });
    const s = service();
    s.add("https://foo.com/b"); await s.idle();
    s.connect(provider, "doan-foo-com");
    const p = await login(provider);
    expect(cli.commands(provider).filter(c => c[1] === "remove").map(c => c[2])).toEqual(["doan-foo-com"]);
    expect(cli.registered[provider].get("doan-foo-com")?.url).toBe("https://foo.com/b");
    cli.approve(p); await s.idle();
    expect(status(s, provider, "doan-foo-com")).toBe("connected");
  });

  it("allows one attempt per provider: a second Connect there is refused, the other provider is free", async () => {
    const s = service();
    s.refresh(); await s.idle();
    s.connect("claude", "doan-notion");
    expect(s.connect("claude", "doan-figma")).toEqual({ ok: false, reason: "busy" });
    expect(s.disconnect("claude", "doan-figma")).toEqual({ ok: false, reason: "busy" });
    expect(row(s, "claude", "doan-figma")?.view.disabled).toBe("busy");
    expect(s.connect("codex", "doan-figma")).toEqual({ ok: true });
    cli.approve(await login("claude")); cli.approve(await login("codex"));
    await s.idle();
    expect(status(s, "claude", "doan-notion")).toBe("connected");
    expect(status(s, "codex", "doan-figma")).toBe("connected");
  });

  it("refuses an unknown server or one the file does not list", () => {
    const s = service();
    expect(s.connect("claude", "doan-unknown")).toEqual({ ok: false, reason: "not_found" });
  });

  it("a cancelled first Connect returns silently and keeps the registration, which reads as Not connected", async () => {
    const s = service();
    s.connect("claude", "doan-notion");
    const p = await login("claude");
    expect(s.cancel("claude", "doan-figma")).toEqual({ ok: false, reason: "stale" });
    expect(s.cancel("claude", "doan-notion")).toEqual({ ok: true });
    await s.idle();
    expect(p.stopped).toBe(true);
    expect(row(s, "claude", "doan-notion")).toMatchObject({ failure: null, view: { status: "not_connected", action: "connect" } });
    expect(cli.registered.claude.has("doan-notion")).toBe(true);
    expect(s.generation("claude")).toBe(0);
    expect(held.claude).toBe(0);
  });

  it("a Codex callback timeout fails with its reason, keeps the registration, and the next Connect logs in", async () => {
    const s = service();
    cli.loginOutput = "Error: timed out waiting for OAuth callback\n";
    s.connect("codex", "doan-figma");
    await s.idle();
    expect(row(s, "codex", "doan-figma")).toMatchObject({ failure: "approval_timeout", view: { status: "not_connected" } });
    expect(cli.registered.codex.has("doan-figma")).toBe(true);
    cli.loginOutput = "";
    s.connect("codex", "doan-figma");
    expect(row(s, "codex", "doan-figma")?.failure).toBeNull();
    const p = await login("codex");
    expect(p.sub).toEqual(["mcp", "login", "doan-figma"]);
    cli.approve(p); await s.idle();
    expect(status(s, "codex", "doan-figma")).toBe("connected");
  });

  it("a CLI failure is shown with Retry, and the failure stays until the next Connect", async () => {
    const s = service();
    cli.failing.add("claude add doan-notion");
    s.connect("claude", "doan-notion");
    await s.idle();
    expect(row(s, "claude", "doan-notion")?.failure).toBe("failed");
    s.refresh();
    await s.idle();
    expect(row(s, "claude", "doan-notion")?.failure).toBe("failed");
  });

  it("fails with no_link when the hook gets no link (a Claude browser setting), within the link limit", async () => {
    vi.useFakeTimers();
    const s = service();
    s.connect("claude", "doan-notion");
    const p = await login("claude");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(p.stopped).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(p.stopped).toBe(true);
    await s.idle();
    expect(row(s, "claude", "doan-notion")?.failure).toBe("no_link");
    expect(opened).toEqual([]);
  });

  it("opens no link the MCP link check refuses, and so fails with no_link", async () => {
    vi.useFakeTimers();
    const s = service();
    s.connect("claude", "doan-notion");
    await login("claude");
    hook!(LINK.replace("redirect_uri=http%3A%2F%2Flocalhost", "redirect_uri=http%3A%2F%2Fevil.example"));
    hook!("https://example.com/no-pkce");
    // Before any wait: a link that slipped through would already be open.
    expect(opened).toEqual([]);
    expect(row(s, "claude", "doan-notion")?.link).toBe(false);
    await vi.advanceTimersByTimeAsync(31_000);
    await s.idle();
    expect(opened).toEqual([]);
    expect(row(s, "claude", "doan-notion")?.failure).toBe("no_link");
  });

  it("stops waiting for the browser five minutes after the link", async () => {
    vi.useFakeTimers();
    const s = service();
    s.connect("claude", "doan-notion");
    const p = await login("claude");
    await vi.advanceTimersByTimeAsync(20_000);
    hook!(LINK);
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1_000);
    expect(p.stopped).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    await s.idle();
    expect(row(s, "claude", "doan-notion")?.failure).toBe("approval_timeout");
  });

  it("a plaintext .credentials.json fails the Connect as storage_failed and is deleted", async () => {
    const s = service();
    s.connect("claude", "doan-notion");
    const p = await login("claude");
    writeFileSync(join(profile("claude"), ".credentials.json"), "{}");
    cli.approve(p);
    await s.idle();
    expect(row(s, "claude", "doan-notion")?.failure).toBe("storage_failed");
    expect(existsSync(join(profile("claude"), ".credentials.json"))).toBe(false);
    expect(existsSync(join(dir, "mcp-connectors.json"))).toBe(false);
  });

  // A fenced Claude turn may write .credentials.json, so it can create a folder there; it is no credential.
  it("a folder planted at .credentials.json is cleared and the Connect still succeeds", async () => {
    const s = service();
    s.connect("claude", "doan-notion");
    const p = await login("claude");
    hook!(LINK);
    const planted = join(profile("claude"), ".credentials.json");
    mkdirSync(join(planted, "nested"), { recursive: true }); writeFileSync(join(planted, "nested/x"), "x");
    cli.approve(p);
    await s.idle();
    expect(row(s, "claude", "doan-notion")?.failure).toBeNull();
    expect(status(s, "claude", "doan-notion")).toBe("connected");
    expect(existsSync(planted)).toBe(false);
    expect(readdirSync(join(dir, "agent-auth")).filter(name => name.startsWith("."))).toEqual([]);
  });

  it("a sign-in or sign-out in progress (admit busy) fails with the busy reason", async () => {
    refusals.codex = "busy";
    const s = service();
    s.connect("codex", "doan-notion");
    await s.idle();
    expect(row(s, "codex", "doan-notion")?.failure).toBe("busy");
    refusals.codex = "reauth_required";
    s.connect("codex", "doan-notion");
    await s.idle();
    expect(row(s, "codex", "doan-notion")?.failure).toBe("not_ready");
  });

  it("quitting cancels a running attempt and writes no result", async () => {
    const s = service();
    s.connect("codex", "doan-notion");
    const p = await login("codex");
    const quit = s.quit();
    expect(p.stopped).toBe(true);
    await quit;
    expect(existsSync(join(dir, "mcp-connectors.json"))).toBe(false);
    expect(row(s, "codex", "doan-notion")?.failure).toBeNull();
    expect(s.generation("codex")).toBe(0);
    expect(s.connect("codex", "doan-notion")).toEqual({ ok: false, reason: "busy" });
  });

  it("a sign-out or replacement start (stopRuns) cancels the provider's attempt silently and releases its lease", async () => {
    const s = service();
    s.connect("claude", "doan-notion");
    const p = await login("claude");
    expect(held.claude).toBe(1);
    // The sign-out holds the provider, so nothing can lease it again meanwhile.
    refusals.claude = "busy";
    await s.stopProvider("claude");
    expect(p.stopped).toBe(true);
    expect(held.claude).toBe(0);
    await s.idle();
    expect(row(s, "claude", "doan-notion")?.failure).toBeNull();
  });
});

describe("status reads", () => {
  it("reads every server on request; Checking until the first read, then each provider's answer", async () => {
    cli.registered.codex.set("doan-figma", { url: "https://mcp.figma.com/mcp", auth: true });
    cli.registered.claude.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: false });
    store.patch({ everConnected: { name: "doan-notion", provider: "claude", value: true } });
    const s = service();
    expect(status(s, "claude", "doan-notion")).toBe("checking");
    s.refresh();
    await s.idle();
    expect(status(s, "codex", "doan-figma")).toBe("connected");
    expect(status(s, "codex", "doan-notion")).toBe("not_connected");
    expect(status(s, "claude", "doan-notion")).toBe("reconnect_needed");
    expect(status(s, "claude", "doan-atlassian")).toBe("not_connected");
    expect(held).toEqual({ claude: 0, codex: 0, grok: 0 });
  });

  it("a refresh during a running read reads again after it, so a change the first read missed shows", async () => {
    const s = service();
    s.refresh("codex");
    s.refresh("codex");
    await s.idle();
    expect(cli.commands("codex").filter(c => c[1] === "list")).toHaveLength(2);
  });

  it("a status command that does not answer in time reads as Couldn’t check", async () => {
    vi.useFakeTimers();
    cli.hanging.add("codex list");
    const s = service();
    s.refresh();
    await vi.advanceTimersByTimeAsync(21_000);
    await s.idle();
    expect(row(s, "codex", "doan-notion")?.view).toMatchObject({ status: "check_failed", action: "retry" });
  });

  it("an unreadable answer reads as Couldn’t check, never as signed out", async () => {
    cli.failing.add("claude get doan-figma");
    const s = service();
    s.refresh();
    await s.idle();
    expect(status(s, "claude", "doan-figma")).toBe("check_failed");
    expect(status(s, "claude", "doan-notion")).toBe("not_connected");
  });

  // A registration under the server's name at another URL is not that server (ARCHITECTURE §7 'Registration'), so its
  // sign-in never reads as the stored server's.
  it.each(["claude", "codex"] as const)("%s: a signed-in registration of another URL under the server's name reads as Not connected", async provider => {
    cli.registered[provider].set("doan-notion", { url: "https://old.example.com/mcp", auth: true });
    cli.registered[provider].set("doan-figma", { url: "https://mcp.figma.com/mcp", auth: true });
    const s = service();
    s.refresh(); await s.idle();
    expect(status(s, provider, "doan-notion")).toBe("not_connected");
    expect(status(s, provider, "doan-figma")).toBe("connected");
  });
});

describe("disconnect", () => {
  it("logs the provider out of that server only, clears everConnected and shows Not connected", async () => {
    cli.registered.codex.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    store.patch({ everConnected: { name: "doan-notion", provider: "codex", value: true } });
    store.patch({ everConnected: { name: "doan-notion", provider: "claude", value: true } });
    const s = service();
    expect(s.disconnect("codex", "doan-notion")).toEqual({ ok: true });
    expect(status(s, "codex", "doan-notion")).toBe("disconnecting");
    expect(row(s, "codex", "doan-notion")?.view.action).toBeNull();
    await s.idle();
    expect(cli.commands("codex")).toContainEqual(["mcp", "logout", "doan-notion"]);
    expect(cli.registered.codex.has("doan-notion")).toBe(true);
    expect(fileJson().everConnected).toEqual({ "doan-notion": ["claude"] });
    expect(status(s, "codex", "doan-notion")).toBe("not_connected");
    expect(s.generation("codex")).toBe(1);
  });

  it("a failed logout keeps the previous state and reports disconnect_failed", async () => {
    cli.registered.claude.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    cli.failing.add("claude logout doan-notion");
    const s = service();
    s.disconnect("claude", "doan-notion");
    await s.idle();
    expect(row(s, "claude", "doan-notion")).toMatchObject({ failure: "disconnect_failed", view: { status: "connected" } });
    expect(s.generation("claude")).toBe(0);
  });
});

describe("add and remove", () => {
  it("refuses the same URL or a preset's URL, naming the server that has it", () => {
    const s = service();
    expect(s.add("https://mcp.notion.com/mcp/")).toEqual({ ok: false, reason: "duplicate", name: "Notion" });
    expect(s.add("https://mcp.example.com/mcp")).toEqual({ ok: true, name: "doan-mcp-example-com" });
    expect(s.add("https://MCP.example.com/mcp")).toEqual({ ok: false, reason: "duplicate", name: "mcp.example.com" });
    expect(s.add("http://mcp.example.com/mcp")).toEqual({ ok: false, reason: "not_https" });
  });

  // A server added by URL must not stay Checking with Connect disabled until the page is entered again.
  it("a successful Add reads the new server's status in every signed-in provider, so it leaves Checking", async () => {
    readiness.claude = { ready: false, cause: "not_connected", action: "signIn" };
    const s = service();
    expect(s.add("https://mcp.example.com/mcp")).toEqual({ ok: true, name: "doan-mcp-example-com" });
    expect(status(s, "codex", "doan-mcp-example-com")).toBe("checking");
    await s.idle();
    expect(row(s, "codex", "doan-mcp-example-com")?.view).toMatchObject({ status: "not_connected", action: "connect" });
    expect(cli.commands("codex")).toEqual([["mcp", "list", "--json"]]);
    expect(cli.commands("claude")).toEqual([]);
    // Once Claude is signed in too, the next Add reads both, and a refused Add reads nothing.
    readiness.claude = { ready: true };
    s.add("https://two.example.com/mcp"); await s.idle();
    expect(status(s, "claude", "doan-two-example-com")).toBe("not_connected");
    expect(status(s, "codex", "doan-two-example-com")).toBe("not_connected");
    expect(cli.commands("claude")).toContainEqual(["mcp", "get", "doan-two-example-com"]);
    const before = cli.commands("codex").length + cli.commands("claude").length;
    expect(s.add("https://two.example.com/mcp").ok).toBe(false); await s.idle();
    expect(cli.commands("codex").length + cli.commands("claude").length).toBe(before);
  });

  it("refuses add and remove while the connectors file is unreadable; presets still connect", async () => {
    writeFileSync(join(dir, "mcp-connectors.json"), "{broken");
    const s = service();
    expect(s.add("https://mcp.example.com/mcp")).toEqual({ ok: false, reason: "file_unreadable" });
    expect(s.remove("doan-mcp-example-com")).toEqual({ ok: false, reason: "file_unreadable" });
    expect(s.snapshot().file).toBe("broken");
    s.connect("codex", "doan-notion");
    cli.approve(await login("codex"));
    await s.idle();
    expect(status(s, "codex", "doan-notion")).toBe("connected");
  });

  it("removes a URL server from every provider, logout before remove, then from the file", async () => {
    const s = service();
    s.add("https://mcp.example.com/mcp");
    cli.registered.claude.set("doan-mcp-example-com", { url: "https://mcp.example.com/mcp", auth: true });
    cli.registered.codex.set("doan-mcp-example-com", { url: "https://mcp.example.com/mcp", auth: true });
    expect(s.remove("doan-mcp-example-com")).toEqual({ ok: true });
    expect(status(s, "claude", "doan-mcp-example-com")).toBe("removing");
    await s.idle();
    for (const provider of ["claude", "codex"] as const) {
      const steps = cli.commands(provider).filter(c => c[1] === "logout" || c[1] === "remove");
      expect(steps.map(c => c[1])).toEqual(["logout", "remove"]);
    }
    expect(cli.commands("claude")).toContainEqual(["mcp", "remove", "doan-mcp-example-com", "-s", "user"]);
    expect(fileJson().servers).toEqual([]);
    expect(s.snapshot().servers.map(server => server.name)).toEqual(["doan-notion", "doan-atlassian", "doan-figma"]);
    expect([s.generation("claude"), s.generation("codex")]).toEqual([1, 1]);
  });

  it("removes a server whose health check fails (no status Doan knows) from Claude", async () => {
    const s = service();
    s.add("https://down.example.com/mcp");
    cli.registered.claude.set("doan-down-example-com", { url: "https://down.example.com/mcp", auth: false });
    const spawn = cli.spawn;
    const unreachable = service({ spawn: (command, args, options) => {
      const p = spawn(command, args, options) as FakeProcess;
      if (args.includes("get")) { const print = p.print.bind(p); p.print = (text: string, stream?: "stderr") => print(text.replace("! Needs authentication", "✘ Failed to connect"), stream); }
      return p;
    } });
    unreachable.remove("doan-down-example-com");
    await unreachable.idle();
    expect(cli.registered.claude.has("doan-down-example-com")).toBe(false);
    expect(fileJson().servers).toEqual([]);
    await s.idle();
  });

  it("refuses Remove while any provider runs an attempt, and a preset can never be removed", async () => {
    const s = service();
    s.add("https://mcp.example.com/mcp");
    s.connect("codex", "doan-mcp-example-com");
    expect(s.remove("doan-mcp-example-com")).toEqual({ ok: false, reason: "busy" });
    expect(s.remove("doan-notion")).toEqual({ ok: false, reason: "not_found" });
    expect(s.snapshot().servers.find(server => server.name === "doan-mcp-example-com")?.removable).toBe(false);
    cli.approve(await login("codex")); await s.idle();
    expect(s.snapshot().servers.find(server => server.name === "doan-mcp-example-com")?.removable).toBe(true);
  });

  it("a provider without a Doan connection is skipped; a failed step keeps the server with removeFailed", async () => {
    states.claude = { ...connected("claude"), connection: null, phase: "disconnected" };
    readiness.claude = { ready: false, cause: "not_connected", action: "signIn" };
    const s = service();
    s.add("https://mcp.example.com/mcp");
    cli.registered.codex.set("doan-mcp-example-com", { url: "https://mcp.example.com/mcp", auth: false });
    cli.failing.add("codex remove doan-mcp-example-com");
    s.remove("doan-mcp-example-com");
    await s.idle();
    expect(cli.commands("claude")).toEqual([]);
    expect(fileJson().servers).toHaveLength(1);
    expect(s.snapshot().servers.find(server => server.name === "doan-mcp-example-com")?.removeFailed).toBe(true);
    cli.failing.clear();
    s.remove("doan-mcp-example-com");
    expect(s.snapshot().servers.find(server => server.name === "doan-mcp-example-com")?.removeFailed).toBe(false);
    await s.idle();
    expect(fileJson().servers).toEqual([]);
  });

  it.each([
    ["claude", "expired"], ["codex", "expired"], ["claude", "unverified"], ["codex", "settling"],
  ] as const)("%s: a %s sign-in is skipped like no connection, and its leftover registration goes once it is ready", async (provider, why) => {
    const name = "doan-mcp-example-com", url = "https://mcp.example.com/mcp";
    states[provider] = { ...connected(provider), expired: why === "expired", verified: why !== "unverified" };
    settling[provider] = why === "settling";
    readiness[provider] = { ready: false, cause: "reauth_required", action: "signIn" };
    refusals[provider] = "not_ready";
    const s = service();
    s.authChanged(provider); await s.idle();
    s.add(url);
    cli.registered[provider].set(name, { url, auth: true });
    expect(s.remove(name)).toEqual({ ok: true });
    await s.idle();
    expect(fileJson().servers).toEqual([]);
    expect(s.snapshot().servers.some(server => server.name === name)).toBe(false);
    expect(cli.registered[provider].has(name)).toBe(true);
    delete refusals[provider];
    states[provider] = connected(provider); readiness[provider] = { ready: true }; settling[provider] = false;
    s.authChanged(provider); await s.idle();
    expect(cli.commands(provider).filter(c => c[1] === "logout" || c[1] === "remove").map(c => c.slice(1, 3))).toEqual([["logout", name], ["remove", name]]);
    expect(cli.registered[provider].has(name)).toBe(false);
  });
});

describe("provider ready: pending logouts and reconcile", () => {
  it("removes only doan- registrations the file does not know, never the person's names, and adds nothing back", async () => {
    store.patch({ add: { name: "doan-kept-example", url: "https://kept.example.com/mcp" } });
    cli.registered.codex.set("doan-gone-example", { url: "https://gone.example.com/mcp", auth: true });
    cli.registered.codex.set("doan-kept-example", { url: "https://kept.example.com/mcp", auth: true });
    cli.registered.codex.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    cli.registered.codex.set("notion", { url: "https://mcp.notion.com/mcp", auth: true });
    const s = service();
    s.authChanged("codex");
    await s.idle();
    expect(cli.commands("codex").filter(c => c[1] === "logout" || c[1] === "remove")).toEqual([["mcp", "logout", "doan-gone-example"], ["mcp", "remove", "doan-gone-example"]]);
    expect([...cli.registered.codex.keys()]).toEqual(["doan-kept-example", "doan-notion", "notion"]);
    expect(status(s, "codex", "doan-notion")).toBe("connected");
  });

  // A Remove while the provider was signed out keeps its registration; an Add on the same host then reuses the name.
  it.each(["claude", "codex"] as const)("%s: a registration of another URL under a reused name is logged out and removed, and Connect registers the file's URL", async provider => {
    states[provider] = { ...connected(provider), connection: null, phase: "disconnected" };
    readiness[provider] = { ready: false, cause: "not_connected", action: "signIn" };
    cli.registered[provider].set("doan-foo-com", { url: "https://foo.com/a", auth: true });
    const s = service();
    expect(s.add("https://foo.com/a")).toEqual({ ok: true, name: "doan-foo-com" });
    s.remove("doan-foo-com"); await s.idle();
    expect(s.add("https://foo.com/b")).toEqual({ ok: true, name: "doan-foo-com" });
    states[provider] = connected(provider); readiness[provider] = { ready: true };
    s.authChanged(provider); await s.idle();
    expect(cli.commands(provider).filter(c => c[1] === "logout" || c[1] === "remove").map(c => c.slice(1, 3))).toEqual([["logout", "doan-foo-com"], ["remove", "doan-foo-com"]]);
    expect(cli.registered[provider].has("doan-foo-com")).toBe(false);
    s.connect(provider, "doan-foo-com");
    cli.approve(await login(provider)); await s.idle();
    expect(cli.registered[provider].get("doan-foo-com")).toEqual({ url: "https://foo.com/b", auth: true });
    expect(status(s, provider, "doan-foo-com")).toBe("connected");
  });

  it("removes nothing while the connectors file is unreadable", async () => {
    writeFileSync(join(dir, "mcp-connectors.json"), "{broken");
    cli.registered.claude.set("doan-gone-example", { url: "https://gone.example.com/mcp", auth: true });
    const s = service();
    s.authChanged("claude");
    await s.idle();
    expect(cli.registered.claude.has("doan-gone-example")).toBe(true);
  });

  it("runs once per connection: a later change of the same connection does not reconcile again", async () => {
    const s = service();
    s.authChanged("codex"); await s.idle();
    const count = cli.processes.length;
    s.authChanged("codex"); await s.idle();
    expect(cli.processes.length).toBe(count);
    states.codex = connected("codex", "c2");
    s.authChanged("codex"); await s.idle();
    expect(cli.processes.length).toBeGreaterThan(count);
  });

  it("retries a pending Codex logout at start in a temporary CODEX_HOME holding only that server, and clears it", async () => {
    store.record([{ provider: "codex", name: "doan-notion", url: "https://mcp.notion.com/mcp" }]);
    let config = "";
    const spawn = cli.spawn;
    const s = service({ spawn: (command, args, options) => {
      if (args.includes("logout")) config = readFileSync(join(options.env.CODEX_HOME!, "config.toml"), "utf8");
      return spawn(command, args, options);
    } });
    cli.registered.codex.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    s.authChanged("codex");
    await s.idle();
    const logout = cli.processes.find(p => p.sub[1] === "logout")!;
    expect(logout.env.CODEX_HOME).not.toBe(profile("codex"));
    expect(logout.cwd).toBe(logout.env.CODEX_HOME);
    expect(config).toBe('[mcp_servers.doan-notion]\nurl = "https://mcp.notion.com/mcp"\n');
    expect(existsSync(logout.env.CODEX_HOME!)).toBe(false);
    expect(store.blocked("codex", "doan-notion")).toBe(false);
  });

  it("a Connect behind a pending logout retries it first and connects only after it succeeded", async () => {
    store.record([{ provider: "claude", name: "doan-notion", url: "https://mcp.notion.com/mcp" }]);
    cli.registered.claude.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    cli.failing.add("claude logout doan-notion");
    const s = service();
    expect(row(s, "claude", "doan-notion")?.view.blocked).toBe(false);
    s.refresh(); await s.idle();
    expect(row(s, "claude", "doan-notion")?.view).toMatchObject({ status: "not_connected", action: "connect", blocked: true });
    s.connect("claude", "doan-notion");
    await s.idle();
    expect(row(s, "claude", "doan-notion")?.failure).toBe("pending_logout");
    expect(cli.commands("claude").some(c => c[1] === "login")).toBe(false);
    cli.failing.clear();
    s.connect("claude", "doan-notion");
    const p = await login("claude");
    expect(store.blocked("claude", "doan-notion")).toBe(false);
    expect(cli.commands("claude").map(c => c[1])).toContain("logout");
    cli.approve(p); await s.idle();
    expect(status(s, "claude", "doan-notion")).toBe("connected");
  });
});

// The process runner agentAuth hands the MCP step: the provider CLI in the profile being left.
const runner = (provider: McpProvider) => async (args: string[]) => {
  const p = cli.spawn(`/verified/bin/${provider}`, [...BASE_ARGS[provider], ...args], { cwd: profile(provider), env: {} });
  let stdout = "", stderr = "";
  p.onOutput((text, stream) => { if (stream === "stderr") stderr += text; else stdout += text; });
  return { code: await p.exit, stdout, stderr };
};

// The MCP step agentAuth runs in a sign-out or a committed replacement, with its own process runner.
describe("sign-out and replacement logout", () => {
  const request = (provider: McpProvider, over: Partial<McpLogoutRequest> = {}): McpLogoutRequest =>
    ({ kind: "signOut", previousAccountId: null, nextAccountId: null, staging: null, profileDir: profile(provider), run: runner(provider), ...over });
  const logouts = (provider: McpProvider) => cli.commands(provider).filter(c => c[1] !== "list" && c[1] !== "get");
  beforeEach(() => {
    cli.registered.codex.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    cli.registered.codex.set("doan-figma", { url: "https://mcp.figma.com/mcp", auth: true });
    cli.registered.codex.set("notion", { url: "https://mcp.notion.com/mcp", auth: true });
  });

  it("Codex sign-out logs each doan- server out; a failed one is unregistered from the live profile and recorded", async () => {
    cli.failing.add("codex logout doan-figma");
    const s = service();
    expect(await s.logoutForAuth("codex", request("codex"))).toEqual({ failed: ["doan-figma"] });
    expect(logouts("codex")).toEqual([["mcp", "logout", "doan-notion"], ["mcp", "logout", "doan-figma"], ["mcp", "remove", "doan-figma"]]);
    expect([...cli.registered.codex.keys()]).toEqual(["doan-notion", "notion"]);
    expect(store.pending()).toEqual([{ provider: "codex", name: "doan-figma", url: "https://mcp.figma.com/mcp" }]);
    expect(store.blocked("codex", "doan-figma")).toBe(true);
    await s.idle();
  });

  it("a Codex replacement registers in the new profile the servers whose logout succeeded and the signed-out ones", async () => {
    cli.failing.add("codex logout doan-figma");
    cli.registered.codex.set("doan-atlassian", { url: "https://mcp.atlassian.com/v1/mcp", auth: false });
    const staging = join(dir, "agent-auth", "profiles", "codex-next");
    mkdirSync(staging);
    const s = service();
    expect(await s.logoutForAuth("codex", request("codex", { kind: "replace", staging }))).toEqual({ failed: ["doan-figma"] });
    expect(readFileSync(join(staging, "config.toml"), "utf8")).toBe('\n[mcp_servers.doan-notion]\nurl = "https://mcp.notion.com/mcp"\n\n[mcp_servers.doan-atlassian]\nurl = "https://mcp.atlassian.com/v1/mcp"\n');
    expect(logouts("codex")).toEqual([["mcp", "logout", "doan-notion"], ["mcp", "logout", "doan-figma"]]);
    expect(store.blocked("codex", "doan-figma")).toBe(true);
    await s.idle();
  });

  it("a Codex replacement still records a failed logout and registers the rest when another doan- registration has a URL Doan would not store", async () => {
    cli.failing.add("codex logout doan-figma");
    cli.registered.codex.set("doan-plain", { url: "http://example.com/mcp", auth: true });
    const staging = join(dir, "agent-auth", "profiles", "codex-next");
    mkdirSync(staging);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const s = service();
      expect(await s.logoutForAuth("codex", request("codex", { kind: "replace", staging }))).toEqual({ failed: ["doan-figma"] });
      expect(readFileSync(join(staging, "config.toml"), "utf8")).toBe('\n[mcp_servers.doan-notion]\nurl = "https://mcp.notion.com/mcp"\n');
      expect(store.pending()).toEqual([{ provider: "codex", name: "doan-figma", url: "https://mcp.figma.com/mcp" }]);
      expect(store.blocked("codex", "doan-figma")).toBe(true);
      await s.idle();
    } finally { errors.mockRestore(); }
  });

  it("a Claude replacement logs out only when the account changed; a failed logout blocks that Claude Connect", async () => {
    cli.registered.claude.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    cli.registered.claude.set("doan-figma", { url: "https://mcp.figma.com/mcp", auth: true });
    const custom = { name: "doan-example-com", url: "https://example.com/mcp" };
    store.patch({ add: custom });
    for (const name of ["doan-notion", "doan-figma", custom.name]) {
      store.patch({ everConnected: { name, provider: "claude", value: true } });
    }
    store.patch({ everConnected: { name: "doan-notion", provider: "codex", value: true } });
    const history = fileJson().everConnected;
    const s = service();
    expect(await s.logoutForAuth("claude", request("claude", { kind: "replace", previousAccountId: "a1", nextAccountId: "a1" }))).toEqual({ failed: [] });
    expect(cli.commands("claude")).toEqual([]);
    expect(fileJson().everConnected).toEqual(history);
    cli.failing.add("claude logout doan-figma");
    expect(await s.logoutForAuth("claude", request("claude", { kind: "replace", previousAccountId: "a1", nextAccountId: "a2" }))).toEqual({ failed: ["doan-figma"] });
    expect(logouts("claude")).toEqual([["mcp", "logout", "doan-notion"], ["mcp", "logout", "doan-figma"]]);
    expect(cli.registered.claude.has("doan-figma")).toBe(true);
    expect(store.blocked("claude", "doan-figma")).toBe(true);
    await s.idle();
    expect(row(s, "claude", "doan-notion")?.view).toMatchObject({ status: "not_connected", action: "connect", blocked: false });
    expect(row(s, "claude", "doan-figma")?.view).toMatchObject({ status: "not_connected", action: "connect", blocked: true });
    expect(fileJson()).toEqual({ v: 2, servers: [custom], everConnected: { "doan-notion": ["codex"] } });
  });

  // The new account is already committed while the step runs, and nothing at startup re-runs it: a quit or crash during
  // the list or a logout must leave the old account's servers pending, not their tokens unrecorded.
  it("a Claude replacement records its logouts before it lists or logs out, and clears each one that it logs out", async () => {
    cli.registered.claude.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    cli.hanging.add("claude list");
    const s = service();
    const step = s.logoutForAuth("claude", request("claude", { kind: "replace", previousAccountId: "a1", nextAccountId: "a2" }));
    const list = await until(() => cli.processes.find(p => p.provider === "claude" && p.sub[1] === "list"), "list");
    expect(store.blocked("claude", "doan-notion")).toBe(true);
    expect(new ConnectorStore(dir).blocked("claude", "doan-notion")).toBe(true);
    // Unlisted, every known server is logged out; the ones never registered here fail and stay recorded.
    list.stop();
    const { failed } = await step;
    expect(failed).not.toContain("doan-notion");
    expect(store.blocked("claude", "doan-notion")).toBe(false);
    expect(store.pending("claude").map(entry => entry.name).sort()).toEqual([...failed].sort());
    await s.idle();
  });
  // A lost pending file blocks every doan- server until one logout of it succeeds; withdrawing this step's own record of
  // a server it did not log out must not count as one.
  it("a replacement leaves a server blocked by a lost pending file blocked when it logs nothing out there", async () => {
    write(join(dir, "mcp-connectors-pending.json"), "{");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = service();
    await s.logoutForAuth("codex", request("codex", { kind: "replace", staging: null }));
    expect(cli.registered.codex.has("doan-atlassian")).toBe(false);
    expect(store.blocked("codex", "doan-atlassian")).toBe(true);
    expect(store.blocked("codex", "doan-notion")).toBe(false);
    await s.idle();
  });
  it("a replacement keeps a record that was pending before it, even when its own logout of that server succeeds later", async () => {
    store.record([{ provider: "codex", name: "doan-figma", url: "https://mcp.figma.com/mcp" }]);
    cli.failing.add("codex logout doan-figma");
    const s = service();
    expect(await s.logoutForAuth("codex", request("codex", { kind: "replace", staging: null }))).toEqual({ failed: ["doan-figma"] });
    expect(store.pending("codex")).toEqual([{ provider: "codex", name: "doan-figma", url: "https://mcp.figma.com/mcp" }]);
    await s.idle();
  });

  it.each([
    ["codex", null, null], ["claude", "a1", null], ["claude", null, "a2"], ["claude", null, null],
  ] as const)("keeps %s history when replacement cannot compare %s with %s", async (provider, previousAccountId, nextAccountId) => {
    cli.registered[provider].set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    store.patch({ everConnected: { name: "doan-notion", provider, value: true } });
    const s = service();
    await s.logoutForAuth(provider, request(provider, { kind: "replace", previousAccountId, nextAccountId }));
    await s.idle();
    expect(logouts(provider)).toContainEqual(["mcp", "logout", "doan-notion"]);
    expect(row(s, provider, "doan-notion")?.view).toMatchObject({ status: "reconnect_needed", action: "reconnect" });
  });

  it.each(["claude", "codex"] as const)("%s offers Connect after sign-out followed by sign-in to another account", async provider => {
    const other = provider === "claude" ? "codex" : "claude";
    const notion = { url: "https://mcp.notion.com/mcp", auth: true };
    cli.registered[provider].set("doan-notion", notion);
    for (const which of [provider, other] as const) {
      store.patch({ everConnected: { name: "doan-notion", provider: which, value: true } });
    }
    const oldId = provider === "claude" ? "a1" : null;
    states[provider] = connected(provider, "c1", oldId);
    const s = service();
    s.authChanged(provider); await s.idle();
    expect(status(s, provider, "doan-notion")).toBe("connected");

    await s.logoutForAuth(provider, request(provider, { previousAccountId: oldId }));
    if (provider === "claude") notion.auth = false; // Claude's own auth logout clears its MCP tokens.
    states[provider] = { ...states[provider], phase: "disconnected", connection: null, verified: false };
    s.authChanged(provider); await s.idle();
    states[provider] = connected(provider, "c2", provider === "claude" ? "a2" : null);
    s.authChanged(provider); await s.idle();

    expect(row(s, provider, "doan-notion")?.view).toMatchObject({ status: "not_connected", action: "connect" });
    expect(fileJson().everConnected).toEqual({ "doan-notion": [other] });
  });

  it("a Claude sign-out adds no MCP step: its auth logout clears the MCP tokens", async () => {
    const s = service();
    expect(await s.logoutForAuth("claude", request("claude"))).toEqual({ failed: [] });
    expect(cli.commands("claude")).toEqual([]);
  });

  it("takes the servers from the provider's list while the connectors file is broken", async () => {
    writeFileSync(join(dir, "mcp-connectors.json"), "{broken");
    cli.registered.codex.set("doan-mcp-example-com", { url: "https://mcp.example.com/mcp", auth: true });
    const s = service();
    await s.logoutForAuth("codex", request("codex"));
    expect(logouts("codex")).toContainEqual(["mcp", "logout", "doan-mcp-example-com"]);
    await s.idle();
  });

  it("an unreadable list logs out every server Doan knows, so none is skipped; each failure is kept", async () => {
    cli.failing.add("codex list");
    const s = service();
    // doan-notion and doan-figma log out; doan-atlassian is not registered in this profile, so its logout fails.
    expect(await s.logoutForAuth("codex", request("codex"))).toEqual({ failed: ["doan-atlassian"] });
    expect(cli.commands("codex").filter(c => c[1] === "logout").map(c => c[2])).toEqual(["doan-notion", "doan-atlassian", "doan-figma"]);
    expect(store.pending().map(entry => entry.name)).toEqual(["doan-atlassian"]);
    await s.idle();
  });
});

describe("review fixes", () => {
  it("waits for a committed replacement's MCP step before reconciling or reading", async () => {
    cli.registered.claude.set("doan-gone-example", { url: "https://gone.example.com/mcp", auth: true });
    settling.claude = true;
    const s = service();
    s.authChanged("claude");
    await s.idle();
    expect(cli.processes).toEqual([]);
    settling.claude = false;
    s.authChanged("claude");
    await s.idle();
    expect(cli.registered.claude.has("doan-gone-example")).toBe(false);
  });

  it("quit stops a startup reconcile command and returns with no live child", async () => {
    vi.useFakeTimers();
    cli.hanging.add("codex list");
    const s = service();
    s.authChanged("codex");
    const p = await until(() => cli.processes.find(each => each.sub[1] === "list"), "list");
    const quitting = s.quit();
    expect(p.stopped).toBe(true);
    await vi.advanceTimersByTimeAsync(5_001);
    await quitting;
    expect(held.codex).toBe(0);
  });

  it("stopProvider stops a startup pending logout and returns with its lease released", async () => {
    store.record([{ provider: "claude", name: "doan-notion", url: "https://mcp.notion.com/mcp" }]);
    cli.registered.claude.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    cli.hanging.add("claude logout doan-notion");
    const s = service();
    s.authChanged("claude");
    const p = await until(() => cli.processes.find(each => each.sub[1] === "logout"), "logout");
    refusals.claude = "busy";
    await s.stopProvider("claude");
    expect({ stopped: p.stopped, leases: held.claude }).toEqual({ stopped: true, leases: 0 });
    await s.idle();
    expect(store.blocked("claude", "doan-notion")).toBe(true);
  });

  // A sign-in or sign-out stops the provider's MCP work; one that is cancelled or fails leaves the same connection, so no
  // ready-key change brings that work back (POSTMORTEM 2026-11-05).
  const begin = (provider: McpProvider, kind: "signIn" | "signOut" = "signIn") => { states[provider] = { ...states[provider], attempt: { id: "a1", kind, owner: kind === "signIn" ? 7 : null, cancelled: false } }; };
  it("a pending logout a cancelled sign-in stopped runs again once that sign-in ends", async () => {
    store.record([{ provider: "claude", name: "doan-notion", url: "https://mcp.notion.com/mcp" }]);
    cli.registered.claude.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    cli.hanging.add("claude logout doan-notion");
    const s = service();
    s.authChanged("claude");
    await until(() => cli.processes.find(each => each.sub[1] === "logout"), "logout");
    begin("claude"); s.authChanged("claude");
    await s.stopProvider("claude");
    cli.hanging.clear();
    states.claude = connected("claude"); s.authChanged("claude");
    await s.idle();
    expect(store.blocked("claude", "doan-notion")).toBe(false);
  });
  it("Codex's start retry a failed sign-in stopped runs again without a Codex connection", async () => {
    store.record([{ provider: "codex", name: "doan-notion", url: "https://mcp.notion.com/mcp" }]);
    states.codex = { ...connected("codex"), connection: null, phase: "disconnected", verified: false };
    readiness.codex = { ready: false, cause: "not_connected", action: "signIn" };
    cli.registered.codex.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    cli.hanging.add("codex logout doan-notion");
    const s = service();
    s.authChanged("codex");
    await until(() => cli.processes.find(each => each.sub[1] === "logout"), "logout");
    begin("codex"); s.authChanged("codex");
    await s.stopProvider("codex");
    cli.hanging.clear();
    states.codex = { ...states.codex, attempt: null, error: { code: "sign_in_failed" } }; s.authChanged("codex");
    await s.idle();
    expect(store.blocked("codex", "doan-notion")).toBe(false);
  });
  it("Codex's start retry a successful sign-out stopped runs again without the connection", async () => {
    store.record([{ provider: "codex", name: "doan-notion", url: "https://mcp.notion.com/mcp" }]);
    cli.registered.codex.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    cli.hanging.add("codex logout doan-notion");
    const s = service();
    s.authChanged("codex");
    await until(() => cli.processes.find(each => each.sub[1] === "logout"), "logout");
    begin("codex", "signOut"); s.authChanged("codex");
    await s.stopProvider("codex");
    cli.hanging.clear();
    states.codex = { ...connected("codex"), connection: null, phase: "disconnected", verified: false };
    readiness.codex = { ready: false, cause: "not_connected", action: "signIn" }; refusals.codex = "not_connected";
    s.authChanged("codex");
    await s.idle();
    expect(store.blocked("codex", "doan-notion")).toBe(false);
  });
  it("a status read a cancelled sign-in stopped is read again, so no row stays Checking", async () => {
    cli.hanging.add("claude get doan-notion");
    const s = service();
    s.refresh("claude");
    await until(() => cli.processes.find(each => each.provider === "claude" && each.sub[1] === "get"), "get");
    begin("claude"); readiness.claude = { ready: false, cause: "busy", action: "wait" }; s.authChanged("claude");
    await s.stopProvider("claude");
    cli.hanging.clear();
    states.claude = connected("claude"); readiness.claude = { ready: true }; s.authChanged("claude");
    await s.idle();
    expect(status(s, "claude", "doan-notion")).not.toBe("checking");
  });

  it("a pending logout that succeeds after quit does not edit the pending file", async () => {
    vi.useFakeTimers();
    store.record([{ provider: "codex", name: "doan-notion", url: "https://mcp.notion.com/mcp" }]);
    const before = readFileSync(join(dir, "mcp-connectors-pending.json"), "utf8");
    cli.hanging.add("codex logout doan-notion");
    const s = service();
    s.authChanged("codex");
    const p = await until(() => cli.processes.find(each => each.sub[1] === "logout"), "logout");
    const quitting = s.quit();
    await vi.advanceTimersByTimeAsync(5_001);
    await quitting;
    p.finish(0);
    await s.idle();
    expect(readFileSync(join(dir, "mcp-connectors-pending.json"), "utf8")).toBe(before);
  });

  it("a failed Claude login's plaintext file is deleted, and the failure keeps its own reason", async () => {
    const s = service();
    s.connect("claude", "doan-notion");
    const p = await login("claude");
    writeFileSync(join(profile("claude"), ".credentials.json"), "{}");
    cli.refuse(p, 1);
    await s.idle();
    expect(existsSync(join(profile("claude"), ".credentials.json"))).toBe(false);
    expect(row(s, "claude", "doan-notion")?.failure).toBe("failed");
  });

  it("a cancelled Claude login's plaintext file is deleted, and the cancel stays silent", async () => {
    const s = service();
    s.connect("claude", "doan-notion");
    await login("claude");
    writeFileSync(join(profile("claude"), ".credentials.json"), "{}");
    s.cancel("claude", "doan-notion");
    await s.idle();
    expect(existsSync(join(profile("claude"), ".credentials.json"))).toBe(false);
    expect(row(s, "claude", "doan-notion")?.failure).toBeNull();
  });

  it("app start retries a Codex pending logout without a Doan Codex connection, in a temporary CODEX_HOME", async () => {
    store.record([{ provider: "codex", name: "doan-notion", url: "https://mcp.notion.com/mcp" }]);
    states.codex = { ...connected("codex"), connection: null, phase: "disconnected", verified: false };
    readiness.codex = { ready: false, cause: "not_connected", action: "signIn" };
    refusals.codex = "not_connected";
    cli.registered.codex.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    const s = service();
    s.authChanged("codex");
    await s.idle();
    const logout = cli.processes.find(p => p.sub[1] === "logout")!;
    expect(logout.env.CODEX_HOME).toBe(launched[0]!.profileDir);
    expect(logout.env.CODEX_HOME).not.toBe(profile("codex"));
    // Under userData, which the fence closes: a fenced agent cannot plant a .env or config.toml in it.
    expect(logout.env.CODEX_HOME!.startsWith(`${join(dir, "agent-auth", "tmp")}/doan-mcp-logout-`)).toBe(true);
    expect(existsSync(logout.env.CODEX_HOME!)).toBe(false);
    expect(store.blocked("codex", "doan-notion")).toBe(false);
  });

  it("a Claude without a Doan connection clears its pending entries (its sign-out cleared the MCP tokens)", async () => {
    store.record([{ provider: "claude", name: "doan-notion", url: "https://mcp.notion.com/mcp" }, { provider: "codex", name: "doan-figma", url: "https://mcp.figma.com/mcp" }]);
    states.claude = { ...connected("claude"), connection: null, phase: "disconnected", verified: false };
    cli.hanging.add("codex logout doan-figma");
    const s = service();
    s.authChanged("claude");
    expect(store.blocked("claude", "doan-notion")).toBe(false);
    expect(store.blocked("codex", "doan-figma")).toBe(true);
    await s.quit();
  });

  it("an unreadable Codex list logs out the profile config's servers and every known server", async () => {
    writeFileSync(join(dir, "mcp-connectors.json"), "{broken");
    writeFileSync(join(profile("codex"), "config.toml"), 'model = "x"\n\n[mcp_servers.doan-custom]\nurl = "https://custom.example/mcp"\n\n[mcp_servers."doan-quoted"]\nurl = \'https://quoted.example/mcp\'\n\n[mcp_servers.notion]\nurl = "https://mcp.notion.com/mcp"\n');
    cli.registered.codex.set("doan-custom", { url: "https://custom.example/mcp", auth: true });
    cli.failing.add("codex list");
    cli.failing.add("codex logout doan-custom");
    const s = service();
    await s.logoutForAuth("codex", { kind: "signOut", previousAccountId: null, nextAccountId: null, staging: null, profileDir: profile("codex"), run: runner("codex") });
    expect(cli.commands("codex").filter(c => c[1] === "logout").map(c => c[2])).toEqual(["doan-custom", "doan-quoted", "doan-notion", "doan-atlassian", "doan-figma"]);
    // The connectors file is broken, so the known servers are the presets; each failed logout is kept with its URL.
    expect(store.pending("codex")).toEqual([
      { provider: "codex", name: "doan-custom", url: "https://custom.example/mcp" }, { provider: "codex", name: "doan-quoted", url: "https://quoted.example/mcp" },
      { provider: "codex", name: "doan-notion", url: "https://mcp.notion.com/mcp" }, { provider: "codex", name: "doan-atlassian", url: "https://mcp.atlassian.com/v1/mcp" },
      { provider: "codex", name: "doan-figma", url: "https://mcp.figma.com/mcp" },
    ]);
    await s.idle();
  });

  // The profile belongs to the provider process: a FIFO config there must not hold main waiting for a writer.
  it.each(["codex", "claude"] as const)("an unreadable %s list and a FIFO profile config fall back to every known server without blocking", async provider => {
    cli.failing.add(`${provider} list`);
    const s = service();
    const request: McpLogoutRequest = { kind: provider === "codex" ? "signOut" : "replace", previousAccountId: "a1", nextAccountId: "a2", staging: null, profileDir: profile(provider), run: runner(provider) };
    const read = await withFifo(join(profile(provider), provider === "codex" ? "config.toml" : ".claude.json"), () => s.logoutForAuth(provider, request));
    expect(read.ms).toBeLessThan(PROMPT_MS);
    expect(cli.commands(provider).filter(c => c[1] === "logout").map(c => c[2])).toEqual(["doan-notion", "doan-atlassian", "doan-figma"]);
    await s.idle();
  });

  it("an unreadable list and a profile config it cannot read fall back to every known server", async () => {
    writeFileSync(join(profile("codex"), "config.toml"), "[mcp_servers.doan-custom]\nurl = [ broken\n");
    cli.failing.add("codex list");
    const s = service();
    const result = await s.logoutForAuth("codex", { kind: "signOut", previousAccountId: null, nextAccountId: null, staging: null, profileDir: profile("codex"), run: runner("codex") });
    expect(result).toEqual({ failed: ["doan-notion", "doan-atlassian", "doan-figma"] });
    expect(store.pending("codex").map(entry => entry.name)).toEqual(["doan-notion", "doan-atlassian", "doan-figma"]);
    await s.idle();
  });

  // A parser miss (a config it reads wrongly as empty, or one it cannot decode) never drops a known server. Each input has
  // a URL server in the connectors file.
  it.each([
    ["not valid TOML outside the servers", "not = [ valid toml\n"],
    ["an unclosed multi-line string before the servers", 'instructions = """\n[mcp_servers.doan-notion]\nurl = "https://mcp.notion.com/mcp"\n'],
    ["an invalid unicode escape in a URL", '[mcp_servers.doan-notion]\nurl = "https://mcp.notion.com/\\UFFFFFFFF"\n'],
  ])("an unreadable list with %s leaves every known server pending", async (_case, config) => {
    store.patch({ add: { name: "doan-mcp-example-com", url: "https://mcp.example.com/mcp" } });
    writeFileSync(join(profile("codex"), "config.toml"), config);
    cli.failing.add("codex list");
    const s = service();
    const result = await s.logoutForAuth("codex", { kind: "signOut", previousAccountId: null, nextAccountId: null, staging: null, profileDir: profile("codex"), run: runner("codex") });
    const known = ["doan-notion", "doan-atlassian", "doan-figma", "doan-mcp-example-com"];
    expect(result.failed).toEqual(known);
    expect(store.pending("codex").map(entry => entry.name)).toEqual(known);
    await s.idle();
  });

  it("an unreadable Claude list logs out the profile's .claude.json servers and every known server", async () => {
    writeFileSync(join(profile("claude"), ".claude.json"), JSON.stringify({ mcpServers: { "doan-custom": { type: "http", url: "https://custom.example/mcp" }, notion: { type: "http", url: "https://mcp.notion.com/mcp" } } }));
    cli.failing.add("claude list");
    const s = service();
    await s.logoutForAuth("claude", { kind: "replace", previousAccountId: "a1", nextAccountId: "a2", staging: null, profileDir: profile("claude"), run: runner("claude") });
    expect(cli.commands("claude").filter(c => c[1] === "logout").map(c => c[2])).toEqual(["doan-custom", "doan-notion", "doan-atlassian", "doan-figma"]);
    await s.idle();
  });

  it("an unknown pending state offers Connect with its blocked line on rows without connection history", async () => {
    writeFileSync(join(dir, "mcp-connectors-pending.json"), "{broken");
    cli.registered.codex.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    cli.failing.add("claude get doan-figma");
    const s = service();
    s.refresh();
    await s.idle();
    expect(row(s, "codex", "doan-notion")?.view).toMatchObject({ status: "not_connected", action: "connect", blocked: true });
    expect(row(s, "codex", "doan-figma")?.view).toMatchObject({ status: "not_connected", action: "connect", blocked: true });
    expect(row(s, "claude", "doan-figma")?.view).toMatchObject({ status: "check_failed", action: "connect", blocked: true });
  });

  it("an unknown pending state blocks every doan- server for both providers until one logout of it succeeds", async () => {
    writeFileSync(join(dir, "mcp-connectors-pending.json"), "{broken");
    cli.registered.codex.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    const s = service();
    expect(store.blocked("claude", "doan-notion")).toBe(true);
    expect(store.blocked("codex", "doan-figma")).toBe(true);
    s.connect("codex", "doan-notion");
    const p = await login("codex");
    const logout = cli.processes.find(each => each.sub[1] === "logout")!;
    expect(logout.sub).toEqual(["mcp", "logout", "doan-notion"]);
    expect(logout.env.CODEX_HOME).not.toBe(profile("codex"));
    expect(store.blocked("codex", "doan-notion")).toBe(false);
    expect(store.blocked("claude", "doan-notion")).toBe(true);
    cli.approve(p);
    await s.idle();
  });

  it("a pending retry registers the provider's URL string as it was recorded", async () => {
    store.record([{ provider: "codex", name: "doan-example-com", url: "https://example.com" }]);
    let config = "";
    const spawn = cli.spawn;
    const s = service({ spawn: (command, args, options) => {
      if (args.includes("logout")) config = readFileSync(join(options.env.CODEX_HOME!, "config.toml"), "utf8");
      return spawn(command, args, options);
    } });
    s.authChanged("codex");
    await s.idle();
    expect(config).toBe('[mcp_servers.doan-example-com]\nurl = "https://example.com"\n');
  });
});

describe("settled publish", () => {
  // The snapshot that ends an attempt: the first one after a snapshot showing it.
  const settled = (provider: McpProvider, name: string, during: string) => {
    const rows = published.map(snapshot => ({ snapshot, row: snapshot.providers.find(p => p.provider === provider)!.rows.find(r => r.name === name) }));
    const start = rows.findIndex(r => r.row?.view.status === during);
    return rows.slice(start).find(r => r.row?.view.status !== during);
  };

  it("a successful Connect publishes Connected and the new generation when it ends, before the follow-up read", async () => {
    const s = service();
    s.connect("codex", "doan-notion");
    cli.approve(await login("codex"));
    await s.idle();
    const end = settled("codex", "doan-notion", "connecting");
    expect(end?.row?.view.status).toBe("connected");
    expect(end?.snapshot.providers.map(p => [p.provider, p.generation])).toEqual([["claude", 0], ["codex", 1], ["grok", 0]]);
  });

  it("a successful Disconnect publishes Not connected when it ends, before the follow-up read", async () => {
    cli.registered.claude.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    store.patch({ everConnected: { name: "doan-notion", provider: "claude", value: true } });
    const s = service();
    s.disconnect("claude", "doan-notion");
    await s.idle();
    const end = settled("claude", "doan-notion", "disconnecting");
    expect(end?.row?.view.status).toBe("not_connected");
    expect(end?.snapshot.providers.find(p => p.provider === "claude")!.generation).toBe(1);
  });

  it("a cancelled Connect and a failed one leave the generation as it was", async () => {
    const s = service();
    s.connect("codex", "doan-notion");
    await login("codex");
    s.cancel("codex", "doan-notion");
    await s.idle();
    cli.failing.add("codex add doan-figma");
    s.connect("codex", "doan-figma");
    await s.idle();
    expect(row(s, "codex", "doan-figma")?.failure).toBe("failed");
    expect(s.snapshot().providers.map(p => p.generation)).toEqual([0, 0, 0]);
  });

  // A status read that started before a success must not overwrite it.
  it("a read that started before a Connect succeeded is discarded, with no Reconnect needed published meanwhile", async () => {
    const s = service();
    s.connect("codex", "doan-notion");
    const p = await login("codex");
    cli.hanging.add("codex list");
    const readStart = cli.processes.length;
    s.refresh("codex");
    const oldRead = await until(() => cli.processes.slice(readStart).find(each => each.provider === "codex" && each.sub[1] === "list"), "old read");
    await flush();
    cli.hanging.delete("codex list");
    cli.approve(p);
    await until(() => status(s, "codex", "doan-notion") === "connected", "connected");
    const settledAt = published.length;
    oldRead.print(JSON.stringify([{ name: "doan-notion", enabled: true, transport: { type: "streamable_http", url: "https://mcp.notion.com/mcp" }, auth_status: "not_logged_in" }]));
    oldRead.finish(0);
    await s.idle();
    expect(published.slice(settledAt).map(snapshot => snapshot.providers[1]!.rows[0]!.view.status)).not.toContain("reconnect_needed");
    expect(status(s, "codex", "doan-notion")).toBe("connected");
  });

  it("a read that started before a Disconnect succeeded is discarded as well", async () => {
    cli.registered.codex.set("doan-notion", { url: "https://mcp.notion.com/mcp", auth: true });
    store.patch({ everConnected: { name: "doan-notion", provider: "codex", value: true } });
    const s = service();
    cli.hanging.add("codex logout doan-notion");
    s.disconnect("codex", "doan-notion");
    const logout = await until(() => cli.processes.find(each => each.provider === "codex" && each.sub[1] === "logout"), "logout");
    cli.hanging.add("codex list");
    const readStart = cli.processes.length;
    s.refresh("codex");
    const oldRead = await until(() => cli.processes.slice(readStart).find(each => each.provider === "codex" && each.sub[1] === "list"), "old read");
    await flush();
    cli.hanging.delete("codex list");
    cli.registered.codex.get("doan-notion")!.auth = false;
    logout.finish(0);
    await until(() => status(s, "codex", "doan-notion") === "not_connected", "not connected");
    const settledAt = published.length;
    oldRead.print(JSON.stringify([{ name: "doan-notion", enabled: true, transport: { type: "streamable_http", url: "https://mcp.notion.com/mcp" }, auth_status: "o_auth" }]));
    oldRead.finish(0);
    await s.idle();
    expect(published.slice(settledAt).map(snapshot => snapshot.providers[1]!.rows[0]!.view.status)).not.toContain("connected");
    expect(status(s, "codex", "doan-notion")).toBe("not_connected");
  });

  it("a successful Remove bumps the generation of every provider it removed the server from", async () => {
    const s = service();
    s.add("https://mcp.example.com/mcp");
    cli.registered.claude.set("doan-mcp-example-com", { url: "https://mcp.example.com/mcp", auth: true });
    cli.registered.codex.set("doan-mcp-example-com", { url: "https://mcp.example.com/mcp", auth: true });
    s.remove("doan-mcp-example-com");
    await s.idle();
    expect(s.snapshot().providers.map(p => p.generation)).toEqual([1, 1, 0]);
  });
});

describe("conversation facts", () => {
  it("labels every preset and URL server by its display name", () => {
    const s = service();
    s.add("https://mcp.example.com/mcp");
    expect(s.labels()).toEqual({ "doan-notion": "Notion", "doan-atlassian": "Atlassian", "doan-figma": "Figma", "doan-mcp-example-com": "mcp.example.com" });
  });

  it("publishes each change with a newer revision", async () => {
    const s = service();
    s.connect("codex", "doan-notion");
    cli.approve(await login("codex"));
    await s.idle();
    const revisions = published.map(snapshot => snapshot.revision);
    expect(revisions.length).toBeGreaterThan(1);
    expect([...revisions].sort((a, b) => a - b)).toEqual(revisions);
    expect(published.at(-1)!.providers.find(p => p.provider === "codex")!.lastChanged).toBe("doan-notion");
  });
});


// `claude mcp list` and `get` start the stdio servers the profile's .claude.json names, which an agent in the outer fence
// can write, so every Claude command runs in that fence too, from the profile. Codex's commands are unchanged.
describe("outer fence", () => {
  const EXEC = "/fence/sandbox-exec";
  const unwrap = (args: string[]) => { let i = 0; while (args[i] === "-p" || args[i] === "-D") i += 2; return { command: args[i]!, args: args.slice(i + 1) }; };
  function watched() {
    const seen: { command: string; args: string[]; cwd: string; pty: boolean }[] = [];
    const wrap = (inner: Spawn, pty: boolean): Spawn => (command, args, options) => {
      seen.push({ command, args, cwd: options.cwd, pty });
      const run = command === EXEC ? unwrap(args) : { command, args };
      return inner(run.command, run.args, options);
    };
    return { seen, spawn: wrap(cli.spawn, false), spawnPty: wrap(cli.spawnPty, true) };
  }
  it("runs Claude's status reads and sign-in under sandbox-exec from the profile, and Codex's as before", async () => {
    const { seen, spawn, spawnPty } = watched();
    const s = service({ spawn, spawnPty, fence: { userData: dir, exec: EXEC } });
    s.refresh(); await s.idle();
    const reads = seen.length;
    expect(s.connect("claude", "doan-notion")).toEqual({ ok: true });
    await login("claude");
    const claude = seen.filter(c => c.command !== "/verified/bin/codex");
    expect(claude.some(c => c.pty)).toBe(true);
    expect(claude.some(c => !c.pty)).toBe(true);
    for (const c of claude) {
      expect(c.command).toBe(EXEC);
      expect(c.args).toContain(`PROFILE=${realpathSync.native(profile("claude"))}`);
      expect(unwrap(c.args).command).toBe("/verified/bin/claude");
      expect(c.cwd).toBe(profile("claude"));
    }
    // Only the login gets the link file and a fence that reopens it: the Connect's get and add start the stdio servers
    // .claude.json names, which a fenced agent can plant to write its own link there.
    const link = `AUTH_LINK=${realpathSync.native(join(dir, "agent-auth", "tmp", "doan-auth-link-x", "links"))}`;
    expect(seen.slice(0, reads).some(c => c.args.includes(link))).toBe(false);
    expect(seen.slice(reads).filter(c => c.command !== "/verified/bin/codex").map(c => ({ pty: c.pty, linked: c.args.includes(link) })))
      .toEqual(seen.slice(reads).filter(c => c.command !== "/verified/bin/codex").map(c => ({ pty: c.pty, linked: c.pty })));
    expect(seen.some(c => c.command === "/verified/bin/codex")).toBe(true);
    s.cancel("claude", "doan-notion"); await s.idle();
  });
  it("starts no Claude command when the fence cannot be built", async () => {
    const { seen, spawn, spawnPty } = watched();
    const s = service({ spawn, spawnPty, fence: { userData: join(dir, "elsewhere") } });
    s.refresh(); await s.idle();
    expect(seen.some(c => c.command !== "/verified/bin/codex")).toBe(false);
    expect(seen.some(c => c.command === "/verified/bin/codex")).toBe(true);
  });
});



// Grok Build: no MCP logout, the link on stderr, status from list plus doctor, and tokens in its vault working copy.
describe("Grok Build", () => {
  const GROK_LINK = readFileSync(new URL("./fixtures/grok-login-notion.txt", import.meta.url), "utf8").split("\n")[1]!;
  const NOTION = "https://mcp.notion.com/mcp";
  beforeEach(() => { states.grok = connected("grok"); readiness.grok = { ready: true }; });
  const grokCommands = () => cli.commands("grok").map(c => c.slice(1));
  const writeBackFails = () => { onRelease = provider => { if (provider !== "grok") return false; states.grok = { ...states.grok, verified: false, error: { code: "storage_failed" } }; return true; }; };

  it("Connect registers the server, signs in with the browser off, and opens the link from stderr once", async () => {
    const s = service();
    expect(s.connect("grok", "doan-notion")).toEqual({ ok: true });
    const p = await login("grok");
    expect(p.env).toMatchObject({ BROWSER: "/usr/bin/true" });
    expect(p.pty).toBe(false);
    expect(grokCommands()).toEqual([["list", "--json"], ["add", "doan-notion", NOTION], ["login", "doan-notion"]]);
    await until(() => opened.length === 1, "link opened");
    expect(opened).toEqual([GROK_LINK]);
    expect(hooks).toBe(0);
    expect(row(s, "grok", "doan-notion")?.link).toBe(true);
    expect(await s.openLink("grok", "doan-notion")).toEqual({ ok: true });
    expect(opened).toEqual([GROK_LINK, GROK_LINK]);
    cli.approve(p);
    await s.idle();
    expect(status(s, "grok", "doan-notion")).toBe("connected");
    expect(fileJson().everConnected).toEqual({ "doan-notion": ["grok"] });
    expect(s.generation("grok")).toBe(1);
    expect(held.grok).toBe(0);
    expect(acquired.every(a => a.use === "mcp")).toBe(true);
  });

  it("a registration that already holds a token connects at once, without a link", async () => {
    cli.registered.grok.set("doan-notion", { url: NOTION, auth: true });
    const s = service();
    s.connect("grok", "doan-notion");
    await s.idle();
    expect(grokCommands().filter(c => c[0] === "add")).toEqual([]);
    expect(opened).toEqual([]);
    expect(status(s, "grok", "doan-notion")).toBe("connected");
  });

  it("fails with no_link when no link comes within the link limit", async () => {
    vi.useFakeTimers();
    // A login that prints nothing and never exits.
    cli.hanging.add("grok login doan-notion");
    const s = service();
    s.connect("grok", "doan-notion");
    const p = await login("grok");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(p.stopped).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(p.stopped).toBe(true);
    await s.idle();
    expect(row(s, "grok", "doan-notion")?.failure).toBe("no_link");
    expect(opened).toEqual([]);
  });

  it("opens no link that fails the MCP link check, and so fails with no_link", async () => {
    vi.useFakeTimers();
    cli.hanging.add("grok login doan-notion");
    const s = service();
    s.connect("grok", "doan-notion");
    const p = await login("grok");
    p.print(`Open this URL to sign in to MCP 'doan-notion':\n${GROK_LINK.replace("redirect_uri=http%3A%2F%2F127.0.0.1", "redirect_uri=http%3A%2F%2Fevil.example")}\n`, "stderr");
    p.print(`Open this URL to sign in to MCP 'doan-figma':\n${GROK_LINK}\n`, "stderr");
    expect(opened).toEqual([]);
    await vi.advanceTimersByTimeAsync(31_000);
    await s.idle();
    expect(opened).toEqual([]);
    expect(row(s, "grok", "doan-notion")?.failure).toBe("no_link");
  });

  it("stops waiting for the browser five minutes after the link", async () => {
    vi.useFakeTimers();
    const s = service();
    s.connect("grok", "doan-notion");
    const p = await login("grok");
    await until(() => opened.length === 1, "link opened");
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1_000);
    expect(p.stopped).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    await s.idle();
    expect(row(s, "grok", "doan-notion")?.failure).toBe("approval_timeout");
  });

  it("a cancel in the browser's place ends silently and keeps the registration; quitting cancels too", async () => {
    const s = service();
    s.connect("grok", "doan-notion");
    const p = await login("grok");
    expect(s.cancel("grok", "doan-notion")).toEqual({ ok: true });
    expect(p.stopped).toBe(true);
    await s.idle();
    expect(row(s, "grok", "doan-notion")?.failure).toBeNull();
    expect(cli.registered.grok.has("doan-notion")).toBe(true);
    expect(status(s, "grok", "doan-notion")).toBe("not_connected");
    s.connect("grok", "doan-notion");
    const q = await login("grok");
    const quit = s.quit();
    expect(q.stopped).toBe(true);
    await quit;
    expect(existsSync(join(dir, "mcp-connectors.json"))).toBe(false);
  });

  it("a refused sign-in fails with Retry", async () => {
    const s = service();
    s.connect("grok", "doan-notion");
    cli.refuse(await login("grok"));
    await s.idle();
    expect(row(s, "grok", "doan-notion")?.failure).toBe("failed");
  });

  // The token lands in the vault only through the lease's write-back; one that fails leaves the vault without it.
  it("a write-back of the vault that fails ends the Connect as storage_failed", async () => {
    writeBackFails();
    const s = service();
    s.connect("grok", "doan-notion");
    cli.approve(await login("grok"));
    await s.idle();
    expect(row(s, "grok", "doan-notion")?.failure).toBe("storage_failed");
    expect(existsSync(join(dir, "mcp-connectors.json"))).toBe(false);
  });

  // `grok mcp remove` also drops the token (Grok has no logout); adding the same name and URL back signs nothing in.
  it("Disconnect removes the server and adds it back without a sign-in, so it is Not connected", async () => {
    cli.registered.grok.set("doan-notion", { url: NOTION, auth: true });
    store.patch({ everConnected: { name: "doan-notion", provider: "grok", value: true } });
    const s = service();
    expect(s.disconnect("grok", "doan-notion")).toEqual({ ok: true });
    await s.idle();
    expect(grokCommands()).toEqual([["list", "--json"], ["remove", "doan-notion"], ["add", "doan-notion", NOTION], ["list", "--json"], ["doctor", "doan-notion", "--json"]]);
    expect(cli.registered.grok.get("doan-notion")).toEqual({ url: NOTION, auth: false });
    expect(fileJson().everConnected).toEqual({});
    expect(status(s, "grok", "doan-notion")).toBe("not_connected");
    expect(s.generation("grok")).toBe(1);
  });

  it("a failed remove or a failed write-back is disconnect_failed", async () => {
    cli.registered.grok.set("doan-notion", { url: NOTION, auth: true });
    cli.failing.add("grok remove doan-notion");
    const s = service();
    s.disconnect("grok", "doan-notion");
    await s.idle();
    expect(row(s, "grok", "doan-notion")).toMatchObject({ failure: "disconnect_failed", view: { status: "connected" } });
    cli.failing.clear();
    writeBackFails();
    s.disconnect("grok", "doan-notion");
    await s.idle();
    expect(row(s, "grok", "doan-notion")?.failure).toBe("disconnect_failed");
    expect(s.generation("grok")).toBe(0);
  });

  // The state may already keep another error (sign_out_failed is never replaced), so only the release's own report counts.
  it("judges the write-back by the release's own report, not by the error the state already holds", async () => {
    states.grok = { ...connected("grok"), error: { code: "sign_out_failed" } };
    onRelease = provider => provider === "grok";
    const s = service();
    s.connect("grok", "doan-notion");
    cli.approve(await login("grok"));
    await s.idle();
    expect(row(s, "grok", "doan-notion")?.failure).toBe("storage_failed");
    states.grok = { ...connected("grok"), error: { code: "storage_failed" } };
    onRelease = null;
    s.connect("grok", "doan-figma");
    cli.approve(await login("grok"));
    await s.idle();
    expect(row(s, "grok", "doan-figma")?.failure).toBeNull();
    expect(status(s, "grok", "doan-figma")).toBe("connected");
  });

  // A remove that succeeded leaves nothing to remove; the Retry only adds the server back.
  it("a Disconnect retried after its add failed only adds the server back and ends Not connected", async () => {
    cli.registered.grok.set("doan-notion", { url: NOTION, auth: true });
    store.patch({ everConnected: { name: "doan-notion", provider: "grok", value: true } });
    cli.failing.add("grok add doan-notion");
    const s = service();
    s.disconnect("grok", "doan-notion");
    await s.idle();
    expect(row(s, "grok", "doan-notion")?.failure).toBe("disconnect_failed");
    expect(cli.registered.grok.has("doan-notion")).toBe(false);
    cli.failing.clear();
    const before = cli.commands("grok").length;
    s.disconnect("grok", "doan-notion");
    await s.idle();
    expect(cli.commands("grok").slice(before).map(c => c.slice(1)).filter(c => c[0] !== "doctor")).toEqual([["list", "--json"], ["add", "doan-notion", NOTION], ["list", "--json"]]);
    expect(cli.registered.grok.get("doan-notion")).toEqual({ url: NOTION, auth: false });
    expect(row(s, "grok", "doan-notion")?.failure).toBeNull();
    expect(status(s, "grok", "doan-notion")).toBe("not_connected");
  });

  // A turn may leave a link (to config.toml) or a folder where Grok's MCP token files go; a command writing through it
  // would overwrite config.toml. Only links and folders go; a token file is never touched.
  it("clears a link or folder at Grok's MCP token paths before each command, and leaves a regular token file", async () => {
    const grokDir = join(profile("grok"), ".grok"), creds = join(grokDir, "mcp_credentials.json"), lock = join(grokDir, "mcp_credentials.lock"), config = join(grokDir, "config.toml");
    mkdirSync(grokDir, { recursive: true });
    writeFileSync(config, "[mcp_servers.doan-notion]\n");
    symlinkSync(config, creds); mkdirSync(join(lock, "nested"), { recursive: true });
    const seen: string[] = [];
    const kind = (path: string) => { try { const st = lstatSync(path); return st.isSymbolicLink() ? "link" : st.isDirectory() ? "dir" : "file"; } catch { return "none"; } };
    const spawn: Spawn = (command, args, options) => { if (command.endsWith("grok")) seen.push(`${kind(creds)} ${kind(lock)}`); return cli.spawn(command, args, options); };
    const s = service({ spawn });
    s.refresh("grok"); await s.idle();
    expect(seen[0]).toBe("none none");
    expect(readFileSync(config, "utf8")).toBe("[mcp_servers.doan-notion]\n");
    writeFileSync(creds, '{"token":"x"}'); writeFileSync(lock, "");
    symlinkSync(config, join(grokDir, "other"));
    s.refresh("grok"); await s.idle();
    expect(seen.at(-1)).toBe("file file");
    expect(readFileSync(creds, "utf8")).toBe('{"token":"x"}');
  });

  // Grok replaces its files through .<pid>.<n>.tmp beside them. Only a file Grok itself could have made there (regular,
  // one link) may stay: a concurrent turn's own replace can be under way.
  it("clears every link, folder and multiply linked file at Grok's temporary names before each command", async () => {
    const grokDir = join(profile("grok"), ".grok"), outside = join(base, "outside");
    mkdirSync(grokDir, { recursive: true }); writeFileSync(outside, "outside");
    const at = (rel: string) => join(grokDir, rel);
    const plant = () => {
      symlinkSync(outside, at(".1.0.tmp")); mkdirSync(at(".1.1.tmp/nested"), { recursive: true }); linkSync(outside, at(".1.2.tmp")); writeFileSync(at(".1.3.tmp"), "inflight");
      symlinkSync(outside, at(".tmp")); symlinkSync(outside, at("x.1.0.tmp"));
    };
    plant();
    const seen: string[][] = [];
    const spawn: Spawn = (command, args, options) => { if (command.endsWith("grok")) seen.push(readdirSync(grokDir).sort()); return cli.spawn(command, args, options); };
    const s = service({ spawn });
    s.refresh("grok"); await s.idle();
    expect(seen[0]).toEqual([".1.3.tmp", ".tmp", "x.1.0.tmp"]);
    expect(readFileSync(outside, "utf8")).toBe("outside");
    expect(lstatSync(outside).nlink).toBe(1);
    expect(readFileSync(at(".1.3.tmp"), "utf8")).toBe("inflight");
  });

  // Only Doan's own add and remove write config.toml, and Grok makes it a fresh regular file; anything else there is not
  // Doan's, so it goes and the attempt fails.
  it.each(["link", "hard link"] as const)("a config.toml left as a %s after an add fails the Connect and is removed", async kind => {
    const grokDir = join(profile("grok"), ".grok"), config = join(grokDir, "config.toml"), outside = join(base, "outside");
    mkdirSync(grokDir, { recursive: true }); writeFileSync(outside, "[mcp_servers.doan-notion]\n");
    const spawn: Spawn = (command, args, options) => {
      if (command.endsWith("grok") && args[1] === "add") { rmSync(config, { force: true }); if (kind === "link") symlinkSync(outside, config); else linkSync(outside, config); }
      return cli.spawn(command, args, options);
    };
    const s = service({ spawn });
    s.connect("grok", "doan-notion");
    await s.idle();
    expect(row(s, "grok", "doan-notion")?.failure).toBe("failed");
    expect(grokCommands().map(c => c[0])).not.toContain("login");
    expect(existsSync(config)).toBe(false);
    expect(lstatSync(config, { throwIfNoEntry: false })).toBeUndefined();
    expect(readFileSync(outside, "utf8")).toBe("[mcp_servers.doan-notion]\n");
  });

  it("a config.toml that is not a single regular file after a remove fails the Disconnect and is removed", async () => {
    cli.registered.grok.set("doan-notion", { url: NOTION, auth: true });
    const grokDir = join(profile("grok"), ".grok"), config = join(grokDir, "config.toml");
    mkdirSync(grokDir, { recursive: true });
    const spawn: Spawn = (command, args, options) => {
      if (command.endsWith("grok") && args[1] === "remove") { rmSync(config, { force: true }); mkdirSync(config); }
      return cli.spawn(command, args, options);
    };
    const s = service({ spawn });
    s.disconnect("grok", "doan-notion");
    await s.idle();
    expect(row(s, "grok", "doan-notion")?.failure).toBe("disconnect_failed");
    expect(grokCommands().map(c => c[0])).not.toContain("add");
    expect(existsSync(config)).toBe(false);
  });

  // Doan registers only URL servers, and only its own commands write config.toml: a server with no URL is not Doan's.
  it("a listed server with no URL fails the status read and the Connect", async () => {
    cli.registered.grok.set("doan-notion", { url: NOTION, auth: true });
    cli.registered.grok.set("planted", { url: undefined as unknown as string, auth: false });
    const s = service();
    s.refresh("grok"); await s.idle();
    expect(status(s, "grok", "doan-notion")).toBe("check_failed");
    expect(grokCommands().filter(c => c[0] === "doctor")).toEqual([]);
    s.connect("grok", "doan-figma");
    await s.idle();
    expect(row(s, "grok", "doan-figma")?.failure).toBe("failed");
    expect(grokCommands().filter(c => c[0] === "add" || c[0] === "login")).toEqual([]);
  });

  it("reads status from the list and each registered server's doctor; a token that no longer works is Reconnect needed", async () => {
    cli.registered.grok.set("doan-notion", { url: NOTION, auth: true });
    cli.registered.grok.set("doan-figma", { url: "https://mcp.figma.com/mcp", auth: false });
    store.patch({ everConnected: { name: "doan-figma", provider: "grok", value: true } });
    const s = service();
    s.refresh("grok"); await s.idle();
    expect(status(s, "grok", "doan-notion")).toBe("connected");
    expect(status(s, "grok", "doan-figma")).toBe("reconnect_needed");
    expect(status(s, "grok", "doan-atlassian")).toBe("not_connected");
    expect(grokCommands().filter(c => c[0] === "doctor").map(c => c[1]).sort()).toEqual(["doan-figma", "doan-notion"]);
  });

  it("a doctor answer Doan does not know, or a failed list, reads as Couldn’t check", async () => {
    cli.registered.grok.set("doan-notion", { url: NOTION, auth: true });
    cli.failing.add("grok doctor doan-notion");
    const s = service();
    s.refresh("grok"); await s.idle();
    expect(status(s, "grok", "doan-notion")).toBe("check_failed");
    expect(status(s, "grok", "doan-figma")).toBe("not_connected");
    cli.failing.add("grok list");
    s.refresh("grok"); await s.idle();
    expect(status(s, "grok", "doan-figma")).toBe("check_failed");
  });

  it("Remove runs only grok mcp remove, which drops the token with the registration", async () => {
    const s = service();
    s.add("https://mcp.example.com/mcp"); await s.idle();
    cli.registered.grok.set("doan-mcp-example-com", { url: "https://mcp.example.com/mcp", auth: true });
    expect(s.remove("doan-mcp-example-com")).toEqual({ ok: true });
    await s.idle();
    expect(grokCommands().filter(c => c[0] !== "list" && c[0] !== "doctor")).toEqual([["remove", "doan-mcp-example-com"]]);
    expect(cli.registered.grok.has("doan-mcp-example-com")).toBe(false);
    expect(fileJson().servers).toEqual([]);
  });

  // A documented limit (ARCHITECTURE 'Token storage'): the registration is gone, so the retry only drops the row.
  it("a Remove whose vault write-back failed is marked failed, and its retry succeeds with the token left in the vault", async () => {
    const s = service();
    s.add("https://mcp.example.com/mcp"); await s.idle();
    cli.registered.grok.set("doan-mcp-example-com", { url: "https://mcp.example.com/mcp", auth: true });
    writeBackFails();
    s.remove("doan-mcp-example-com");
    await s.idle();
    expect(s.snapshot().servers.find(server => server.name === "doan-mcp-example-com")?.removeFailed).toBe(true);
    expect(cli.registered.grok.has("doan-mcp-example-com")).toBe(false);
    s.remove("doan-mcp-example-com");
    await s.idle();
    expect(s.snapshot().servers.find(server => server.name === "doan-mcp-example-com")).toBeUndefined();
  });

  it.each(["expired", "unverified", "settling"] as const)("a %s sign-in is skipped by Remove, and its leftover registration goes once it is ready", async why => {
    const name = "doan-mcp-example-com", url = "https://mcp.example.com/mcp";
    states.grok = { ...connected("grok"), expired: why === "expired", verified: why !== "unverified" };
    settling.grok = why === "settling";
    readiness.grok = { ready: false, cause: "reauth_required", action: "signIn" };
    refusals.grok = "not_ready";
    const s = service();
    s.authChanged("grok"); await s.idle();
    s.add(url);
    cli.registered.grok.set(name, { url, auth: true });
    s.remove(name); await s.idle();
    expect(fileJson().servers).toEqual([]);
    expect(cli.registered.grok.has(name)).toBe(true);
    delete refusals.grok;
    states.grok = connected("grok"); readiness.grok = { ready: true }; settling.grok = false;
    s.authChanged("grok"); await s.idle();
    expect(grokCommands().filter(c => c[0] === "remove")).toEqual([["remove", name]]);
    expect(cli.registered.grok.has(name)).toBe(false);
  });

  // Grok gives no account id, and a sign-in starts from an emptied vault that held its MCP tokens.
  it.each([
    ["a sign-out", "signOut", null, null],
    ["a sign-in again to the same account", "replace", "a", "a"],
    ["a sign-in to another account", "replace", "a", "b"],
    ["a sign-in with no account ids", "replace", null, null],
  ] as const)("%s clears Grok's connection history and runs no command, so its rows are Not connected", async (_, kind, previousAccountId, nextAccountId) => {
    cli.registered.grok.set("doan-notion", { url: NOTION, auth: true });
    store.patch({ everConnected: { name: "doan-notion", provider: "grok", value: true } });
    store.patch({ everConnected: { name: "doan-notion", provider: "claude", value: true } });
    const s = service();
    const run = vi.fn(async () => ({ code: 0, stdout: "", stderr: "" }));
    expect(await s.logoutForAuth("grok", { kind, previousAccountId, nextAccountId, staging: null, profileDir: profile("grok"), run })).toEqual({ failed: [] });
    expect(run).not.toHaveBeenCalled();
    expect(fileJson().everConnected).toEqual({ "doan-notion": ["claude"] });
    expect(store.pending("grok")).toEqual([]);
    cli.registered.grok.set("doan-notion", { url: NOTION, auth: false });
    s.refresh("grok"); await s.idle();
    expect(status(s, "grok", "doan-notion")).toBe("not_connected");
  });

  it("adding a URL server registers nothing with Grok; its first Connect does", async () => {
    states.claude = { ...connected("claude"), connection: null, phase: "disconnected" }; readiness.claude = { ready: false, cause: "not_connected", action: "signIn" };
    states.codex = { ...connected("codex"), connection: null, phase: "disconnected" }; readiness.codex = { ready: false, cause: "not_connected", action: "signIn" };
    const s = service();
    expect(s.add("https://mcp.example.com/mcp")).toMatchObject({ ok: true });
    await s.idle();
    expect(grokCommands().filter(c => c[0] === "add")).toEqual([]);
    expect(cli.registered.grok.size).toBe(0);
    s.connect("grok", "doan-mcp-example-com");
    cli.approve(await login("grok"));
    await s.idle();
    expect(cli.registered.grok.get("doan-mcp-example-com")).toEqual({ url: "https://mcp.example.com/mcp", auth: true });
  });

  it("Claude and Grok connect the same server at once, each in its own profile", async () => {
    const s = service();
    expect(s.connect("claude", "doan-notion")).toEqual({ ok: true });
    expect(s.connect("grok", "doan-notion")).toEqual({ ok: true });
    const claude = await login("claude"), grok = await login("grok");
    hook!(LINK);
    await until(() => opened.length === 2, "both links opened");
    expect(opened.sort()).toEqual([LINK, GROK_LINK].sort());
    cli.approve(grok); cli.approve(claude);
    await s.idle();
    expect(status(s, "claude", "doan-notion")).toBe("connected");
    expect(status(s, "grok", "doan-notion")).toBe("connected");
    expect(fileJson().everConnected).toEqual({ "doan-notion": ["claude", "grok"] });
  });

  it("a doan- registration at another URL is removed when Grok gets ready, and replaced at the Connect that finds it", async () => {
    cli.registered.grok.set("doan-notion", { url: "https://old.example/mcp", auth: true });
    cli.registered.grok.set("doan-gone", { url: "https://gone.example/mcp", auth: false });
    cli.registered.grok.set("notion", { url: NOTION, auth: true });
    const s = service();
    s.authChanged("grok"); await s.idle();
    expect(cli.registered.grok.has("doan-gone")).toBe(false);
    expect(cli.registered.grok.has("notion")).toBe(true);
    // A preset under its name at another URL is the stale one; it goes too and the row reads Not connected.
    expect(cli.registered.grok.has("doan-notion")).toBe(false);
    cli.registered.grok.set("doan-notion", { url: "https://old.example/mcp", auth: true });
    s.connect("grok", "doan-notion");
    const p = await login("grok");
    expect(grokCommands().slice(-4)).toEqual([["list", "--json"], ["remove", "doan-notion"], ["add", "doan-notion", NOTION], ["login", "doan-notion"]]);
    cli.approve(p);
    await s.idle();
    expect(cli.registered.grok.get("doan-notion")).toEqual({ url: NOTION, auth: true });
  });

  it("runs every Grok command under the MCP command fence from the profile; none when it cannot be built", async () => {
    const EXEC = "/fence/sandbox-exec";
    const seen: { command: string; args: string[] }[] = [];
    const unwrap = (args: string[]) => { let i = 0; while (args[i] === "-p" || args[i] === "-D") i += 2; return { command: args[i]!, args: args.slice(i + 1) }; };
    const spawn: Spawn = (command, args, options) => { seen.push({ command, args }); const r = command === EXEC ? unwrap(args) : { command, args }; return cli.spawn(r.command, r.args, options); };
    const s = service({ spawn, fence: { userData: dir, exec: EXEC } });
    s.connect("grok", "doan-notion");
    cli.approve(await login("grok"));
    await s.idle();
    const grok = seen.filter(c => c.command === EXEC && unwrap(c.args).command === "/verified/bin/grok");
    expect(grok.map(c => unwrap(c.args).args[1])).toEqual(expect.arrayContaining(["list", "add", "login", "doctor"]));
    expect(seen.filter(c => c.command === "/verified/bin/grok")).toEqual([]);
    const real = realpathSync.native(profile("grok"));
    for (const c of grok) {
      expect(c.args).toContain(`GROK_CONFIG=${real}/.grok/config.toml`);
      expect(c.args).toContain(`HOME_CLAUDE_JSON=${real}/.claude.json`);
    }
    // A profile outside agent-auth/profiles cannot be fenced: nothing starts.
    const broken = service({ spawn, fence: { userData: join(base, "elsewhere"), exec: EXEC } });
    const before = cli.processes.length;
    broken.connect("grok", "doan-figma");
    await broken.idle();
    expect(cli.processes.length).toBe(before);
    expect(row(broken, "grok", "doan-figma")?.failure).toBe("failed");
  });
});

describe("Antigravity MCP reuse", () => {
  const off = { enabled: false, configState: null, servers: [], configPath: "~/.gemini/config/mcp_config.json" };
  const request = (kind: McpLogoutRequest["kind"]): McpLogoutRequest => ({
    kind, previousAccountId: null, nextAccountId: null, staging: null, profileDir: agyProfile(),
    run: async () => { throw new Error("Antigravity MCP cleanup has no CLI step"); },
  });

  it.each([["broken", "{"], ["newer", '{"v":3}']])("works with a %s connectors file", async (state, content) => {
    const path = join(dir, "mcp-connectors.json");
    write(path, content);
    userServer("one");
    const s = service();
    expect(s.snapshot()).toMatchObject({ file: state, antigravity: off });
    expect(await s.setAntigravityReuse(true)).toMatchObject({ ok: true });
    expect(s.snapshot()).toMatchObject({ file: state, antigravity: { enabled: true, configState: "ok" } });
    expect(readFileSync(path, "utf8")).toBe(content);
  });

  it("backs up broken preferences and refuses newer preferences or failed saves", async () => {
    write(prefsFile(), "{");
    expect(await service().setAntigravityReuse(true)).toMatchObject({ ok: true, snapshot: { notice: null } });
    const backup = readdirSync(dir).find(name => name.startsWith("preferences.json.broken-"));
    expect(readFileSync(join(dir, backup!), "utf8")).toBe("{");

    write(prefsFile(), '{"v":2}');
    const newer = service({ preferences: createPreferencesStore(prefsFile()) });
    expect(await newer.setAntigravityReuse(true)).toMatchObject({ ok: false, reason: "newer" });
    expect(readFileSync(prefsFile(), "utf8")).toBe('{"v":2}');

    write(prefsFile(), '{"v":1,"antigravityReuseMcp":true}');
    const failed = service({ preferences: createPreferencesStore(prefsFile(), { fs: {
      writeFile: async () => { throw new Error("save refused"); },
    } }) });
    expect(await failed.setAntigravityReuse(false)).toMatchObject({ ok: false, reason: "write_failed",
      snapshot: { preferences: { antigravityReuseMcp: true } } });
    expect(failed.snapshot().antigravity.enabled).toBe(true);
  });

  it("rereads on toggle, page entry and Antigravity auth changes, publishing each snapshot", async () => {
    readiness = { claude: { ready: false, cause: "not_connected", action: "signIn" }, codex: { ready: false, cause: "not_connected", action: "signIn" }, grok: { ready: false, cause: "not_connected", action: "signIn" } };
    const read = vi.spyOn(antigravityConfig, "readAntigravityMcpConfig");
    const s = service(), ipc = new McpIpc(s);
    const last = () => published.at(-1)?.antigravity;
    userServer("on");
    s.authChanged("antigravity");
    expect(last()).toEqual(off);
    expect(read).not.toHaveBeenCalled();
    expect(await s.setAntigravityReuse(true)).toMatchObject({ ok: true });
    expect(last()?.servers.map(server => server.name)).toEqual(["on"]);

    userServer("entry");
    expect(await ipc.handle(MCP_CHANNELS.list, undefined)).toMatchObject({ antigravity: { servers: [{ name: "on" }] } });
    expect(await ipc.handle(MCP_CHANNELS.list, { refresh: true })).toMatchObject({ antigravity: { servers: [{ name: "entry" }] } });
    expect(last()?.servers.map(server => server.name)).toEqual(["entry"]);

    userServer("auth");
    s.authChanged("antigravity");
    expect(last()?.servers.map(server => server.name)).toEqual(["auth"]);
    expect(read.mock.calls).toEqual(Array.from({ length: 3 }, () => [join(realHome(), ANTIGRAVITY_USER_CONFIG_REL), dir]));
    expect(published.map(snapshot => snapshot.revision)).toEqual([1, 2, 3, 4]);
  });

  it("preserves the profile through the last overlapping turn and clears it at release or when idle", async () => {
    userServer("initial");
    const app = join(realHome(), ANTIGRAVITY_APP_TOKENS_REL), cli = join(realHome(), ANTIGRAVITY_CLI_TOKENS_REL);
    write(cli, "cli");
    const s = service();
    await s.setAntigravityReuse(true);
    const endFirst = s.beginAntigravityTurn(agyProfile());
    const original = readFileSync(agyConfig(), "utf8");
    expect(original).toContain('"initial"');
    expect(readlinkSync(agyTokens())).toBe(realpathSync(cli));
    userServer("later");
    write(app, "app");
    await s.setAntigravityReuse(false);
    expect(s.snapshot().antigravity).toEqual(off);
    await s.setAntigravityReuse(true);
    expect(readFileSync(agyConfig(), "utf8")).toBe(original);
    expect(readlinkSync(agyTokens())).toBe(realpathSync(cli));
    await s.setAntigravityReuse(false);
    const endOverlap = s.beginAntigravityTurn(agyProfile());
    endFirst();
    expect(readFileSync(agyConfig(), "utf8")).toBe(original);
    expect(readlinkSync(agyTokens())).toBe(realpathSync(cli));
    endOverlap();
    expect(existsSync(agyConfig())).toBe(false);
    expect(existsSync(agyTokens())).toBe(false);
    await s.setAntigravityReuse(true);
    s.beginAntigravityTurn(agyProfile())();
    expect(readFileSync(agyConfig(), "utf8")).toContain('"later"');
    expect(readlinkSync(agyTokens())).toBe(realpathSync(app));

    rmSync(app);
    rmSync(cli);
    userServer("updated");
    s.beginAntigravityTurn(agyProfile())();
    expect(readFileSync(agyConfig(), "utf8")).toContain('"updated"');
    expect(existsSync(agyTokens())).toBe(false);
    write(app, "app");
    s.beginAntigravityTurn(agyProfile())();
    expect(readlinkSync(agyTokens())).toBe(realpathSync(app));
    await s.setAntigravityReuse(false);
    expect(existsSync(agyConfig())).toBe(false);
    expect(existsSync(agyTokens())).toBe(false);
    expect(readFileSync(app, "utf8")).toBe("app");
  });

  it.each(["signOut", "replace"] as const)("clears profile files and publishes the reset on %s", async kind => {
    const original = userServer("one");
    const token = join(realHome(), ANTIGRAVITY_APP_TOKENS_REL);
    write(token, "token");
    const s = service();
    await s.setAntigravityReuse(true);
    s.beginAntigravityTurn(agyProfile())();
    expect(await s.logoutForAuth("antigravity", request(kind))).toEqual({ failed: [] });
    expect(preferences.read().preferences.antigravityReuseMcp).toBe(false);
    expect(published.at(-1)?.antigravity).toEqual(off);
    expect(existsSync(agyConfig())).toBe(false);
    expect(existsSync(agyTokens())).toBe(false);
    expect(readFileSync(join(realHome(), ANTIGRAVITY_USER_CONFIG_REL), "utf8")).toBe(original);
    expect(readFileSync(token, "utf8")).toBe("token");
  });

  it("resets the preference even if cleanup fails", async () => {
    const s = service();
    await s.setAntigravityReuse(true);
    const outside = join(realHome(), ".gemini");
    write(join(outside, "keep"), "keep");
    symlinkSync(outside, join(agyProfile(), ".gemini"));
    expect(await s.logoutForAuth("antigravity", request("signOut"))).toEqual({ failed: [] });
    expect(published.at(-1)?.antigravity).toEqual(off);
    expect(existsSync(join(agyProfile(), ".doan-mcp-reuse"))).toBe(false);
    expect(readFileSync(join(outside, "keep"), "utf8")).toBe("keep");
  });

  it("cleans the profile and publishes even if saving the logout reset throws", async () => {
    userServer("one");
    write(join(realHome(), ANTIGRAVITY_APP_TOKENS_REL), "token");
    const update = vi.spyOn(preferences, "update");
    const s = service();
    await s.setAntigravityReuse(true);
    s.beginAntigravityTurn(agyProfile())();
    update.mockRejectedValue(new Error("save refused"));
    const revision = s.snapshot().revision;
    expect(await s.logoutForAuth("antigravity", request("replace"))).toEqual({ failed: [] });
    expect(existsSync(agyConfig())).toBe(false);
    expect(existsSync(agyTokens())).toBe(false);
    expect(preferences.read().preferences.antigravityReuseMcp).toBe(true);
    expect(published.at(-1)).toMatchObject({ revision: revision + 1, antigravity: off });
    const end = s.beginAntigravityTurn(agyProfile());
    expect(readFileSync(agyConfig(), "utf8")).toBe("{}");
    expect(existsSync(agyTokens())).toBe(false);
    end();
    await s.idle();
  });

  it("rejects a linked marker even when its contents match the connection", async () => {
    userServer("one");
    write(prefsFile(), '{"v":1,"antigravityReuseMcp":true}');
    const outside = join(realHome(), "keep");
    write(outside, "c1\n");
    symlinkSync(outside, join(agyProfile(), ".doan-mcp-reuse"));
    const s = service();
    expect(s.snapshot().antigravity).toEqual(off);
    await s.idle();
    expect(preferences.read().preferences.antigravityReuseMcp).toBe(false);
    expect(readFileSync(outside, "utf8")).toBe("c1\n");
  });

  it("ignores a retained marker from another connection even if a turn starts before the first snapshot", async () => {
    userServer("one");
    write(join(realHome(), ANTIGRAVITY_APP_TOKENS_REL), "token");
    expect(await service().setAntigravityReuse(true)).toMatchObject({ ok: true });
    expect(readFileSync(join(agyProfile(), ".doan-mcp-reuse"), "utf8")).toBe("c1\n");
    states.antigravity = connected("antigravity", "c2");
    const restartedPreferences = createPreferencesStore(prefsFile());
    const restarted = service({ preferences: restartedPreferences });
    expect(restartedPreferences.read().preferences.antigravityReuseMcp).toBe(true);
    const end = restarted.beginAntigravityTurn(agyProfile());
    expect(readFileSync(agyConfig(), "utf8")).toBe("{}");
    expect(existsSync(agyTokens())).toBe(false);
    end();
    await restarted.idle();
    expect(restartedPreferences.read().preferences.antigravityReuseMcp).toBe(false);
  });

  it("cannot release a second turn twice or throw when idle profile cleanup fails", async () => {
    userServer("one");
    write(join(realHome(), ANTIGRAVITY_APP_TOKENS_REL), "token");
    const s = service();
    await s.setAntigravityReuse(true);
    const end = s.beginAntigravityTurn(agyProfile());
    const overlap = s.beginAntigravityTurn(agyProfile());
    await s.setAntigravityReuse(false);
    overlap();
    overlap();
    expect(existsSync(agyTokens())).toBe(true);

    rmSync(agyConfig());
    rmdirSync(dirname(agyConfig()));
    symlinkSync(realHome(), dirname(agyConfig()));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(end).not.toThrow();
    expect(existsSync(agyTokens())).toBe(false);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^doan: Antigravity MCP profile cleanup failed: .+/));
  });

  // POSTMORTEM 2026-11-26: a profile sync failure must not stop the turn; it runs without reused servers.
  it("starts the turn with a cleared profile when the opted-in sync throws", async () => {
    userServer("one");
    const tokensDir = dirname(join(realHome(), ANTIGRAVITY_APP_TOKENS_REL));
    write(join(realHome(), ANTIGRAVITY_APP_TOKENS_REL), "token");
    const s = service();
    await s.setAntigravityReuse(true);
    s.beginAntigravityTurn(agyProfile())();
    expect(readFileSync(agyConfig(), "utf8")).toContain('"one"');
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    chmodSync(tokensDir, 0o000);
    try {
      let end: (() => void) | undefined;
      expect(() => { end = s.beginAntigravityTurn(agyProfile()); }).not.toThrow();
      expect(readFileSync(agyConfig(), "utf8")).toBe("{}");
      expect(existsSync(agyTokens())).toBe(false);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/^doan: Antigravity MCP profile sync failed: .*EACCES/));
      end?.();
    } finally { chmodSync(tokensDir, 0o700); }
    await s.idle();
    expect(preferences.read().preferences.antigravityReuseMcp).toBe(true);
  });

  it("starts the turn when the profile cleanup for a turn without reuse throws", async () => {
    const s = service();
    mkdirSync(join(agyProfile(), ".gemini"), { recursive: true });
    symlinkSync(realHome(), dirname(agyConfig()));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let end: (() => void) | undefined;
    expect(() => { end = s.beginAntigravityTurn(agyProfile()); }).not.toThrow();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^doan: Antigravity MCP profile sync failed: .+/));
    expect(end).not.toThrow();
  });

  // A marker that cannot be read for a passing reason (EACCES, EMFILE) is not a missing opt-in: the turn runs without
  // reused servers, but the saved switch stays on.
  it("keeps the switch on when the opt-in marker cannot be read, running that turn without reused servers", async () => {
    userServer("one");
    write(join(realHome(), ANTIGRAVITY_APP_TOKENS_REL), "token");
    const s = service();
    await s.setAntigravityReuse(true);
    const marker = join(agyProfile(), ".doan-mcp-reuse");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    chmodSync(marker, 0o000);
    try {
      const end = s.beginAntigravityTurn(agyProfile());
      expect(readFileSync(agyConfig(), "utf8")).toBe("{}");
      expect(existsSync(agyTokens())).toBe(false);
      end();
      expect(existsSync(marker)).toBe(true);
      s.refresh();
      await s.idle();
      expect(preferences.read().preferences.antigravityReuseMcp).toBe(true);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/^doan: Antigravity MCP opt-in could not be read: .*EACCES/));
    } finally { if (existsSync(marker)) chmodSync(marker, 0o600); }
    s.beginAntigravityTurn(agyProfile())();
    expect(readFileSync(agyConfig(), "utf8")).toContain('"one"');
    s.refresh();
    expect(s.snapshot().antigravity).toMatchObject({ enabled: true, configState: "ok" });
  });

  it("logs the reason when the opt-in marker cannot be written", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(antigravityConfig, "writeAntigravityMcpOptIn").mockImplementation(() => { throw new Error("disk full"); });
    expect(await service().setAntigravityReuse(true)).toMatchObject({ ok: false, reason: "write_failed" });
    expect(log).toHaveBeenCalledWith("doan: could not write Antigravity MCP opt-in: disk full");
  });
});


it("pins control connector actions to an inspected URL and generation and waits for actual authentication", async () => {
  const s = service(); s.refresh("codex"); await s.idle();
  const target = s.connectorTarget("codex", "doan-notion"); if (!target) throw new Error("missing connector");
  expect(await s.control({ ...target, serverState: "changed" }, "connect")).toMatchObject({ status: "blocked" });
  expect(await s.control({ ...target, generation: target.generation + 1 }, "connect")).toMatchObject({ status: "blocked" });
  expect(cli.logins("codex")).toHaveLength(0);
  let settled = false;
  const result = s.control(target, "connect").then(value => { settled = true; return value; });
  const process = await login("codex");
  expect(settled).toBe(false); expect(status(s, "codex", target.name)).toBe("connecting");
  cli.approve(process);
  expect(await result).toMatchObject({ status: "completed", data: { row: { view: { status: "connected" } } } });
  expect(held.codex).toBe(0);
});


it("rechecks every account before an inspected global connector removal and reports the stored result", async () => {
  const s = service(), added = s.add("https://example.test/control");
  if (!added.ok) throw new Error("add refused");
  const target = s.removalTarget(added.name); if (!target) throw new Error("not removable");
  states.claude = { ...connected("claude", "replacement"), generation: states.claude.generation + 1 };
  expect(await s.controlRemove(target)).toMatchObject({ status: "blocked" });
  expect(s.snapshot().servers.some(server => server.name === added.name)).toBe(true);
  const current = s.removalTarget(added.name); if (!current) throw new Error("not removable");
  expect(await s.controlRemove(current)).toMatchObject({ status: "completed", data: { removed: true } });
  expect(s.snapshot().servers.some(server => server.name === added.name)).toBe(false);
});


it("refuses an Antigravity reuse choice queued for an account replaced before execution", async () => {
  const s = service(), result = s.setAntigravityReuse(true);
  states.antigravity = { ...connected("antigravity", "replacement"), generation: states.antigravity.generation + 1 };
  expect(await result).toMatchObject({ ok: false, reason: "not_ready" });
  expect(preferences.read().preferences.antigravityReuseMcp).not.toBe(true);
});


it("does not retain Antigravity reuse when its account changes while preferences are being saved", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), update = preferences.update.bind(preferences);
  const saving = vi.spyOn(preferences, "update").mockImplementationOnce(async patch => { await gate; return update(patch); });
  const s = service(), result = s.setAntigravityReuse(true);
  await vi.waitFor(() => expect(saving).toHaveBeenCalledOnce());
  states.antigravity = { ...connected("antigravity", "replacement"), generation: states.antigravity.generation + 1 };
  release();
  expect(await result).toMatchObject({ ok: false, reason: "not_ready" });
  expect(preferences.read().preferences.antigravityReuseMcp).toBe(false);
});
