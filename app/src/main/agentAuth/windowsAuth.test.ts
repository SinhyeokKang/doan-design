import { describe, expect, it, vi } from "vitest";
import { agentLaunch, browserHookValue, isolatedHome, locateProviderCli, pathWithoutGh, shortPathAnswer } from "./windowsAuth";
import { PROVIDER_AUTH, providerAuthFor } from "./providers";
import { agyOpen, AGY_SIGN_IN_PREFIX, AUTH_LINK_FILE, AUTH_LINK_MARKER, browserHook } from "./antigravity";
import { readiness } from "./state";
import { initialAuthState } from "./state";

const PROFILE = "C:\\Users\\홍 길동";
const DIR = "C:\\Users\\홍 길동\\AppData\\Roaming\\Doan\\agent-auth\\profiles\\grok";

describe("credentials on Windows", () => {
  it("keeps Claude's .credentials.json and pins Codex to its file store; macOS keeps the Keychain rules", () => {
    const windows = providerAuthFor("win32"), mac = providerAuthFor("darwin");
    expect(windows.claude.plaintext).toEqual([]);
    expect(windows.codex.args).toEqual(["-c", 'cli_auth_credentials_store="file"', "-c", 'mcp_oauth_credentials_store="file"']);
    expect(windows.codex.plaintext).toEqual([]);
    expect(mac.claude.plaintext).toEqual([".credentials.json"]);
    expect(mac.codex.args).toEqual(["-c", 'cli_auth_credentials_store="keyring"', "-c", 'mcp_oauth_credentials_store="keyring"']);
    expect(mac.codex.plaintext).toEqual(["auth.json"]);
    expect(PROVIDER_AUTH).toBe(mac);
    expect(windows.grok).toBe(mac.grok);
  });
  it("gives HOME-isolated providers the dedicated folder as USERPROFILE too, and Copilot its COPILOT_HOME", () => {
    const env = { HOME: DIR, UserProfile: PROFILE, GIT_CONFIG_GLOBAL: `${PROFILE}\\.gitconfig`, PATH: "C:\\bin" };
    expect(isolatedHome("grok", env, DIR, "win32")).toEqual({ HOME: DIR, USERPROFILE: DIR, GIT_CONFIG_GLOBAL: `${PROFILE}\\.gitconfig`, PATH: "C:\\bin", GH_CONFIG_DIR: `${DIR}\\.config\\gh` });
    expect(isolatedHome("copilot", env, DIR, "win32")).toMatchObject({ USERPROFILE: DIR, COPILOT_HOME: `${DIR}\\.copilot` });
    expect(isolatedHome("claude", env, DIR, "win32")).toBe(env);
    expect(isolatedHome("grok", env, DIR, "darwin")).toBe(env);
  });
  // gh reads %APPDATA%\GitHub CLI on Windows, which a dedicated USERPROFILE does not hide: Copilot falls back to
  // `gh auth token`, so the user's gh login would authenticate Doan's Copilot (and outlive its sign-out).
  it("points gh at the dedicated folder on Windows, as a dedicated HOME does on macOS", () => {
    const env = { HOME: DIR, USERPROFILE: PROFILE, APPDATA: `${PROFILE}\\AppData\\Roaming`, gh_config_dir: "C:\\real\\gh", PATH: "C:\\bin" };
    for (const provider of ["copilot", "grok", "antigravity"] as const) {
      const out = isolatedHome(provider, env, DIR, "win32");
      expect(out.GH_CONFIG_DIR).toBe(`${DIR}\\.config\\gh`);
      expect(Object.keys(out).filter(name => name.toUpperCase() === "GH_CONFIG_DIR")).toEqual(["GH_CONFIG_DIR"]);
      expect(out.APPDATA).toBe(env.APPDATA);
    }
    expect(isolatedHome("claude", env, DIR, "win32")).toBe(env);
    expect(isolatedHome("copilot", env, DIR, "darwin")).toBe(env);
  });
});

// gh's own login lives in Windows Credential Manager, which neither USERPROFILE nor GH_CONFIG_DIR hides, and Copilot
// runs `gh auth token` from PATH when it has no login of its own: a status check must not reach gh at all.
describe("keeping gh from Copilot's status check on Windows", () => {
  const holding = (...dirs: string[]) => (path: string) => dirs.some(dir => path.toLowerCase() === `${dir}\\gh.exe`.toLowerCase());
  it("drops every PATH directory that holds gh.exe, quoted or not, and keeps the rest in order", () => {
    const path = 'C:\\Windows\\System32;"C:\\Program Files\\GitHub CLI";C:\\bin;C:\\scoop\\shims\\';
    expect(pathWithoutGh(path, holding("C:\\Program Files\\GitHub CLI", "C:\\scoop\\shims"))).toBe("C:\\Windows\\System32;C:\\bin");
  });
  it("keeps a PATH with no gh as it is", () => {
    const path = "C:\\Windows\\System32;;C:\\bin";
    expect(pathWithoutGh(path, holding())).toBe(path);
  });
});

describe("finding Claude Code on Windows", () => {
  const files = (...paths: string[]) => (path: string) => paths.includes(path);
  const env = { USERPROFILE: PROFILE };
  it("uses claude.exe on PATH first, then the native installer's folder it leaves off PATH", () => {
    expect(locateProviderCli("claude", "C:\\tools;C:\\npm", files("C:\\npm\\claude.exe", `${PROFILE}\\.local\\bin\\claude.exe`), env, "win32")).toEqual({ command: "C:\\npm\\claude.exe" });
    expect(locateProviderCli("claude", "C:\\tools", files(`${PROFILE}\\.local\\bin\\claude.exe`), env, "win32")).toEqual({ command: `${PROFILE}\\.local\\bin\\claude.exe` });
  });
  it("reports an npm claude.cmd alone as npmOnly, and nothing as missing", () => {
    expect(locateProviderCli("claude", "C:\\npm", files("C:\\npm\\claude.cmd"), env, "win32")).toEqual({ command: null, npmOnly: true });
    expect(locateProviderCli("claude", "C:\\npm", files(), env, "win32")).toEqual({ command: null });
  });
  it("finds the other providers and every macOS CLI on PATH as before", () => {
    expect(locateProviderCli("codex", "C:\\npm", files("C:\\npm\\codex.cmd"), env, "win32")).toEqual({ command: "C:\\npm\\codex.cmd" });
    expect(locateProviderCli("claude", "/usr/bin:/opt/bin", files("/opt/bin/claude"), {}, "darwin")).toEqual({ command: "/opt/bin/claude" });
  });
  it("keeps cli_missing and its Install action for npmOnly, so the Install button runs the native installer", () => {
    expect(readiness(initialAuthState("claude", null), { cli: "missing", version: "unknown", tools: "ready", npmOnly: true })).toEqual({ ready: false, cause: "cli_missing", action: "install", npmOnly: true });
    expect(readiness(initialAuthState("claude", null), { cli: "missing", version: "unknown", tools: "ready" })).toEqual({ ready: false, cause: "cli_missing", action: "install" });
  });
});

describe("sign-in hooks on Windows", () => {
  it("are batch files with no path in them, that copy the link before delayed expansion", () => {
    for (const hook of [browserHook("win32"), agyOpen("win32")]) {
      expect(hook.name.endsWith(".cmd")).toBe(true);
      const lines = hook.script.split("\r\n");
      expect(lines.slice(0, 3)).toEqual(["@echo off", "setlocal DisableDelayedExpansion", 'set "DOAN_U=%~1"']);
      expect(lines.indexOf("setlocal EnableDelayedExpansion")).toBeGreaterThan(2);
      expect(hook.script).not.toMatch(/[\\/]Users|\/usr|[^\x20-\x7e\r\n]/);
    }
    expect(browserHook("win32").script).toContain(`>&2 echo(${AUTH_LINK_MARKER}!DOAN_U!`);
    expect(browserHook("win32").script).toContain(`if defined ${AUTH_LINK_FILE} >>"!${AUTH_LINK_FILE}!" echo(!DOAN_U!`);
    expect(agyOpen("win32").script).toContain(`if "!DOAN_U:~0,${AGY_SIGN_IN_PREFIX.length}!"=="${AGY_SIGN_IN_PREFIX}" (`);
    expect(agyOpen("win32").script).toContain('start "" "!DOAN_U!"');
  });
  it("stay the sh scripts on macOS", () => {
    expect(browserHook("darwin").name).toBe("browser-hook");
    expect(agyOpen("darwin").name).toBe("agy-bin/open");
  });
});

it("launches macOS agents as given", () => {
  expect(agentLaunch("/bin/codex", ["app-server"], {}, "darwin")).toEqual({ command: "/bin/codex", args: ["app-server"], verbatim: false });
});

describe("the $BROWSER value on Windows", () => {
  const LONG = "C:\\Users\\홍 길동\\AppData\\Roaming\\Doan\\agent-auth\\browser-hook.cmd";
  it("is the hook's 8.3 short path when the long one has a space or a non-ASCII character, looked up once", async () => {
    const run = vi.fn(async () => "C:\\Users\\C9B0~1\\AppData\\Roaming\\Doan\\AGENT-~1\\BROWSE~1.CMD\r\n");
    expect(await browserHookValue(LONG, "win32", run)).toBe("C:\\Users\\C9B0~1\\AppData\\Roaming\\Doan\\AGENT-~1\\BROWSE~1.CMD");
    expect(await browserHookValue(LONG, "win32", run)).toBe("C:\\Users\\C9B0~1\\AppData\\Roaming\\Doan\\AGENT-~1\\BROWSE~1.CMD");
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("keeps the long path when no short name exists or the lookup fails, and asks nothing for a plain path or on macOS", async () => {
    expect(await browserHookValue("C:\\Users\\a b\\x\\browser-hook.cmd", "win32", async () => "C:\\Users\\a b\\x\\browser-hook.cmd")).toBe("C:\\Users\\a b\\x\\browser-hook.cmd");
    expect(await browserHookValue("C:\\Users\\c d\\x\\browser-hook.cmd", "win32", async () => { throw new Error("cmd"); })).toBe("C:\\Users\\c d\\x\\browser-hook.cmd");
    const run = vi.fn(async () => "");
    expect(await browserHookValue("C:\\Users\\ada\\browser-hook.cmd", "win32", run)).toBe("C:\\Users\\ada\\browser-hook.cmd");
    expect(await browserHookValue("/Users/a b/browser-hook", "darwin", run)).toBe("/Users/a b/browser-hook");
    expect(run).not.toHaveBeenCalled();
  });
  it("takes only a drive path of printable ASCII with the hook's extension as the answer", () => {
    expect(shortPathAnswer("", LONG)).toBeNull();
    expect(shortPathAnswer("C:\\Users\\\xc8\xab\\x.cmd", LONG)).toBeNull();
    expect(shortPathAnswer("The system cannot find the path specified.", LONG)).toBeNull();
    expect(shortPathAnswer("C:\\X\\BROWSE~1.CMD", LONG)).toBe("C:\\X\\BROWSE~1.CMD");
  });
});
