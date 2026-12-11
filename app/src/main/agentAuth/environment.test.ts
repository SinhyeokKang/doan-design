import { describe, expect, it } from "vitest";
import { providerEnv } from "./environment";
import type { Provider } from "./types";
import { DOCK, TERMINAL } from "../launchEnv.fixture";

const inherited = {
  HOME: "/Users/ada", USER: "ada", LOGNAME: "ada", SHELL: "/bin/zsh", TMPDIR: "/tmp/ada", LANG: "ko_KR.UTF-8", LC_ALL: "ko_KR.UTF-8", TERM: "xterm",
  HTTPS_PROXY: "http://proxy:8080", no_proxy: "localhost", NODE_EXTRA_CA_CERTS: "/etc/ca.pem",
  DOAN_APP_CONVERSATION: "0", PATH: "/inherited/bin", DOAN_RUNTIME: "/inherited/runtime.json", XDG_CONFIG_HOME: "/Users/ada/.config",
  ANTHROPIC_API_KEY: "sk-ant-x", CLAUDE_CODE_OAUTH_TOKEN: "oauth-x", OPENAI_API_KEY: "sk-x", XAI_API_KEY: "xai-test", GEMINI_API_KEY: "gem-x",
  GH_TOKEN: "gho-x", GITHUB_TOKEN: "ghp-x", CLAUDE_CONFIG_DIR: "/Users/ada/.claude", CODEX_HOME: "/Users/ada/.codex", GROK_HOME: "/terminal/.grok",
  CLAUDE_CODE_SESSION_ID: "s", CODEX_THREAD_ID: "t", CODEX_SESSION_ID: "u", UNSET: undefined,
  SSH_AUTH_SOCK: "/tmp/ssh-agent.sock", GIT_CONFIG_GLOBAL: "/Users/ada/other.gitconfig", GEMINI_HOME: "/Users/ada/.gemini", GOOGLE_API_KEY: "g-x", AGY_ACP_ENABLE_OAUTH: "1",
};
// A dedicated HOME gets back only the user's ssh agent and real git config.
const dedicated = { SSH_AUTH_SOCK: "/tmp/ssh-agent.sock", GIT_CONFIG_GLOBAL: "/Users/ada/.gitconfig" };
const input = (provider: Provider, over: Record<string, unknown> = {}) => ({ provider, inherited, path: "/verified/bin:/usr/bin", profileDir: "/data/profiles/" + provider, appRuntime: "/data/runtime.json", ...over });
const kept = { USER: "ada", LOGNAME: "ada", SHELL: "/bin/zsh", TMPDIR: "/tmp/ada", LANG: "ko_KR.UTF-8", LC_ALL: "ko_KR.UTF-8",
  HTTPS_PROXY: "http://proxy:8080", no_proxy: "localhost", NODE_EXTRA_CA_CERTS: "/etc/ca.pem", PATH: "/verified/bin:/usr/bin", DOAN_RUNTIME: "/data/runtime.json", DOAN_APP_CONVERSATION: "1" };

describe("provider child environment", () => {
  it("routes each provider to its dedicated profile and drops other credentials and session IDs", () => {
    expect(providerEnv(input("claude"))).toEqual({ ok: true, env: { ...kept, HOME: "/Users/ada", CLAUDE_CONFIG_DIR: "/data/profiles/claude" } });
    expect(providerEnv(input("codex"))).toEqual({ ok: true, env: { ...kept, HOME: "/Users/ada", CODEX_HOME: "/data/profiles/codex" } });
    for (const provider of ["grok", "copilot"] as const) {
      expect(providerEnv(input(provider))).toEqual({ ok: true, env: { ...kept, ...dedicated, HOME: `/data/profiles/${provider}` } });
    }
    expect(providerEnv(input("antigravity"))).toEqual({ ok: true, env: { ...kept, ...dedicated, HOME: "/data/profiles/antigravity" } });
  });
  it("leaves the ssh agent out when the user has none", () => {
    const { SSH_AUTH_SOCK: _sock, ...without } = inherited;
    expect(providerEnv(input("grok", { inherited: without }))).toEqual({ ok: true, env: { ...kept, GIT_CONFIG_GLOBAL: "/Users/ada/.gitconfig", HOME: "/data/profiles/grok" } });
  });
  it("passes provider-required variables only to this child", () => {
    const result = providerEnv(input("grok", { extra: { AGENT_CLI_CREDENTIAL_STORE: "file" } }));
    expect(result).toEqual({ ok: true, env: { ...kept, ...dedicated, HOME: "/data/profiles/grok", AGENT_CLI_CREDENTIAL_STORE: "file" } });
    expect(inherited).not.toHaveProperty("AGENT_CLI_CREDENTIAL_STORE");
  });
  it("refuses extras that would replace the routed path, runtime or profile", () => {
    for (const name of ["PATH", "DOAN_RUNTIME", "DOAN_APP_CONVERSATION", "DOAN_CONVERSATION_ID", "HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "GEMINI_HOME", "SSH_AUTH_SOCK", "GIT_CONFIG_GLOBAL"]) {
      expect(providerEnv(input("copilot", { extra: { [name]: "/elsewhere" } }))).toEqual({ ok: false, code: "reserved_extra" });
    }
    expect(providerEnv(input("grok", { extra: { GROK_HOME: "/elsewhere" } }))).toEqual({ ok: false, code: "reserved_extra" });
    for (const extra of [{ "bad-name": "x" }, { lower: "x" }, { VALUE: "a\0b" }, { VALUE: 1 }]) {
      expect(providerEnv(input("copilot", { extra }))).toEqual({ ok: false, code: "invalid_extra" });
    }
  });
  // The conversation id is added only by ConversationService.openRunner.
  it("never carries an inherited DOAN_CONVERSATION_ID", () => {
    for (const provider of ["claude", "codex", "grok", "antigravity", "copilot"] as const) {
      const result = providerEnv(input(provider, { inherited: { ...inherited, DOAN_CONVERSATION_ID: "other" } }));
      expect(result.ok && result.env).not.toHaveProperty("DOAN_CONVERSATION_ID");
    }
  });
  it("gives a terminal-launched app's sign-in what a Dock launch would", () => {
    for (const provider of ["claude", "codex", "grok", "antigravity", "copilot"] as const) {
      const fromTerminal = providerEnv(input(provider, { inherited: TERMINAL }));
      expect(fromTerminal).toEqual(providerEnv(input(provider, { inherited: DOCK })));
      for (const name of ["ORCA_TERMINAL_HANDLE", "ORCA_AGENT_HOOK_TOKEN", "CLAUDE_CODE_SESSION_ID", "TERM_PROGRAM", "TERM", "FOO"]) expect(fromTerminal.ok && fromTerminal.env).not.toHaveProperty(name);
    }
  });
  it("names each invalid input explicitly", () => {
    expect(providerEnv(input("claude", { provider: "gemini" }))).toEqual({ ok: false, code: "invalid_provider" });
    expect(providerEnv(input("claude", { profileDir: "profiles/claude" }))).toEqual({ ok: false, code: "invalid_profile_dir" });
    expect(providerEnv(input("claude", { appRuntime: "runtime.json" }))).toEqual({ ok: false, code: "invalid_runtime" });
    for (const path of ["", "/bin\0x"]) expect(providerEnv(input("claude", { path }))).toEqual({ ok: false, code: "invalid_path" });
  });
});

describe("provider child environment on Windows", () => {
  const HOME = "C:\\Users\\홍길동";
  const windows = {
    SystemRoot: "C:\\Windows", ComSpec: "C:\\Windows\\system32\\cmd.exe", PATHEXT: ".COM;.EXE;.BAT;.CMD", TEMP: `${HOME}\\AppData\\Local\\Temp`, TMP: `${HOME}\\AppData\\Local\\Temp`,
    APPDATA: `${HOME}\\AppData\\Roaming`, LOCALAPPDATA: `${HOME}\\AppData\\Local`, USERPROFILE: HOME, USERNAME: "홍길동",
  };
  const winInput = (provider: Provider, over: Record<string, unknown> = {}) => ({
    provider, inherited: { ...windows, Path: "C:\\terminal", HOME, ANTHROPIC_API_KEY: "sk-ant-x", CLAUDE_CONFIG_DIR: `${HOME}\\.claude`, HTTPS_PROXY: "http://proxy:8080" },
    path: `C:\\Program Files\\Doan\\resources\\bin;${HOME}\\.local\\bin`, profileDir: `${HOME}\\AppData\\Roaming\\Doan\\agent-auth\\profiles\\${provider}`,
    appRuntime: `${HOME}\\AppData\\Roaming\\Doan\\conversation-runtime.json`, ...over,
  });
  it("keeps the Windows variables and one PATH key, and drops credentials", () => {
    const result = providerEnv(winInput("claude"), "win32");
    expect(result).toEqual({ ok: true, env: {
      ...windows, HTTPS_PROXY: "http://proxy:8080", PATH: `C:\\Program Files\\Doan\\resources\\bin;${HOME}\\.local\\bin`,
      DOAN_RUNTIME: `${HOME}\\AppData\\Roaming\\Doan\\conversation-runtime.json`, DOAN_APP_CONVERSATION: "1", CLAUDE_CONFIG_DIR: `${HOME}\\AppData\\Roaming\\Doan\\agent-auth\\profiles\\claude`,
    } });
  });
  it("accepts drive paths and refuses POSIX, relative and UNC ones", () => {
    expect(providerEnv(winInput("codex"), "win32").ok).toBe(true);
    for (const profileDir of ["/data/profiles/codex", "profiles\\codex", "\\\\server\\share\\codex"]) expect(providerEnv(winInput("codex", { profileDir }), "win32")).toEqual({ ok: false, code: "invalid_profile_dir" });
    expect(providerEnv(winInput("codex", { appRuntime: "runtime.json" }), "win32")).toEqual({ ok: false, code: "invalid_runtime" });
  });
  it("points a dedicated HOME's git config at the user's own in USERPROFILE, since Windows sets no HOME", () => {
    const result = providerEnv(winInput("grok", { inherited: windows }), "win32");
    expect(result.ok && result.env.GIT_CONFIG_GLOBAL).toBe(`${HOME}\\.gitconfig`);
  });
});
