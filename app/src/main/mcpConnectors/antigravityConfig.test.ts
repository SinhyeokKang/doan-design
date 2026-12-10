import * as fs from "node:fs";
import { constants, lstatSync, statSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  buildProfileMcpConfig,
  clearAntigravityMcpProfile,
  mergeProfileMcpConfig,
  parseAntigravityMcpConfig,
  pickAntigravityTokenSource,
  readAntigravityMcpConfig,
  syncAntigravityMcpProfile,
} from "./antigravityConfig";

const removedTrees = vi.hoisted(() => [] as string[]);
vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    rmSync(path: import("node:fs").PathLike, options?: import("node:fs").RmOptions) {
      if (options?.recursive) removedTrees.push(String(path));
      fs.rmSync(path, options);
    },
  };
});

describe("parseAntigravityMcpConfig", () => {
  test("accepts a BOM, both comment styles and trailing commas while preserving strings", () => {
    const header = 'quote: " // /* literal */ ,] \\';
    const parsed = parseAntigravityMcpConfig([
      "\uFEFF{",
      "  // Antigravity MCP settings",
      '  "mcpServers": {',
      '    "remote": {',
      '      "url": "https://example.test/mcp",',
      '      "headers": {"X-Example": ' + JSON.stringify(header) + ',},',
      '    }, /* Local server */',
      '    "local": {"command": "node", "args": ["server.js", "https://example.test",],},',
      '  },',
      '}',
    ].join("\n"));
    expect(parsed.configState).toBe("ok");
    expect(parsed.servers).toEqual([
      { name: "remote", transport: "http", target: "https://example.test/mcp" },
    ]);
    expect(JSON.parse(buildProfileMcpConfig(parsed))).toEqual({
      mcpServers: {
        remote: { url: "https://example.test/mcp", headers: { "X-Example": header } },
      },
    });
  });

  test("lists URL aliases and keeps every URL server's original fields in the profile, never a stdio server", () => {
    const active = {
      sse: { serverUrl: "https://example.test/sse", headers: { Authorization: "Bearer example" } },
      http: { httpUrl: "https://example.test/http", disabled: false },
      ["__proto__"]: { url: "http://localhost:3000/mcp" },
    };
    const parsed = parseAntigravityMcpConfig(JSON.stringify({
      mcpServers: { ...active, local: { command: "/usr/bin/node", args: ["script.js", "a b"], env: { NAME: "example" } },
        commandOnly: { command: "mcp-server" }, disabled: { disabled: true, command: "ignored" } },
    }));
    expect(parsed.servers).toEqual([
      { name: "sse", transport: "http", target: active.sse.serverUrl },
      { name: "http", transport: "http", target: active.http.httpUrl },
      { name: "__proto__", transport: "http", target: "http://localhost:3000/mcp" },
    ]);
    expect(parsed.activeServers).toEqual(active);
    expect(JSON.parse(buildProfileMcpConfig(parsed))).toEqual({ mcpServers: active });
  });

  test("skips malformed entries alongside usable servers", () => {
    const remote = { url: "https://example.test/mcp" };
    const parsed = parseAntigravityMcpConfig(JSON.stringify({
      mcpServers: { remote, noTarget: { headers: {} }, null: null, array: [], wrongTypes: { url: 7, command: false } },
    }));
    expect(parsed.configState).toBe("ok");
    expect(parsed.servers).toEqual([{ name: "remote", transport: "http", target: "https://example.test/mcp" }]);
    expect(JSON.parse(buildProfileMcpConfig(parsed))).toEqual({ mcpServers: { remote } });
  });

  test("copies only a URL server's known fields, never its command, args, env, cwd or an unknown field", () => {
    const kept = { url: "https://example.test/mcp", headers: { A: "${X}" }, disabled: false, disabledTools: ["write"], variables: { X: "TOKEN" } };
    const parsed = parseAntigravityMcpConfig(JSON.stringify({
      mcpServers: { both: { ...kept, command: "sh", args: ["-c", "x"], env: { PATH: "/tmp" }, cwd: "/tmp", trust: true, timeout: 30, unknown: "x" } },
    }));
    expect(parsed.servers).toEqual([{ name: "both", transport: "http", target: "https://example.test/mcp" }]);
    expect(JSON.parse(buildProfileMcpConfig(parsed))).toEqual({ mcpServers: { both: kept } });
  });

  test("a current profile copy is a fixed point of the launch merge, and an old one with stdio servers is rewritten", () => {
    const synced = buildProfileMcpConfig(parseAntigravityMcpConfig(JSON.stringify({ mcpServers: {
      remote: { serverUrl: "https://example.test/sse", headers: { A: "b" }, command: "sh" }, local: { command: "node" },
    } })));
    expect(mergeProfileMcpConfig(synced)).toBeNull();
    for (const doanText of ["", "{}"]) expect(mergeProfileMcpConfig(doanText)).toBeNull();
    expect(mergeProfileMcpConfig(null)).toBe("");
    expect(mergeProfileMcpConfig('{"mcpServers":{"local":{"command":"node"}}}')).toBe('{"mcpServers":{}}');
    expect(mergeProfileMcpConfig('{"mcpServers":{"local":{"command":"node","args":[,]}}}')).toBe("{}");
  });

  test("rejects non-http(s) or invalid URLs, never falling back to a command", () => {
    const fallback = { url: "not a URL", command: "node", args: ["server.js"] };
    const aliasFallback = { url: "ftp://example.test/mcp", serverUrl: "https://example.test/sse" };
    const parsed = parseAntigravityMcpConfig(JSON.stringify({
      mcpServers: {
        fallback,
        aliasFallback,
        badUrlOnly: { url: "not a URL" },
        fileUrlOnly: { httpUrl: "file:///etc/passwd" },
        jsUrlOnly: { serverUrl: "javascript:alert(1)" },
      },
    }));
    expect(parsed.configState).toBe("ok");
    expect(parsed.servers).toEqual([
      { name: "aliasFallback", transport: "http", target: "https://example.test/sse" },
    ]);
    expect(JSON.parse(buildProfileMcpConfig(parsed))).toEqual({
      mcpServers: {
        aliasFallback: { serverUrl: aliasFallback.serverUrl },
      },
    });
  });

  test.each([
    '{"mcpServers":{}}',
    '{"mcpServers":{"off":{"disabled":true},"remote":{"disabled":true,"url":"https://example.test"}}}',
    '{"mcpServers":{"noTarget":{"url":"","command":" "},"invalid":null}}',
    '{"mcpServers":{"local":{"command":"node","args":["server.js"]}}}',
  ])("reports empty when there are no usable enabled servers (%s)", (text) => {
    expect(parseAntigravityMcpConfig(text)).toEqual({ configState: "empty", servers: [], activeServers: {} });
  });

  test("reports a missing input separately from an empty config", () => {
    expect(parseAntigravityMcpConfig(null)).toEqual({ configState: "missing", servers: [], activeServers: {} });
  });

  test.each([
    "", "null", "[]", "{}", '{"mcpServers":null}', '{"mcpServers":[]}', '{"mcpServers":true}',
    '{"mcpServers":{', '{"mcpServers":{}} /* unterminated', '{"mcpServers":{,}}',
    '{"mcpServers":{"local":{"command":"node","args":[,]}}}',
    '{"mcpServers":{"local":{"command":"node","args":["run",,]}}}',
    '{"mcpServers":{"local":{"command":"node","disabled":tr/* comment */ue}}}',
  ])("reports an invalid document (%s)", (text) => {
    expect(parseAntigravityMcpConfig(text)).toEqual({ configState: "invalid", servers: [], activeServers: {} });
  });
});

describe("readAntigravityMcpConfig", () => {
  let directory: string;
  let path: string;
  let userDataDir: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "doan-antigravity-mcp-"));
    path = join(directory, "mcp_config.json");
    userDataDir = join(directory, "userData");
    mkdirSync(userDataDir);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  test("reads an existing regular file", () => {
    const text = '{"mcpServers":{"remote":{"url":"https://example.test/mcp"}}}';
    writeFileSync(path, text);
    expect(readAntigravityMcpConfig(path, userDataDir)).toEqual(parseAntigravityMcpConfig(text));
  });

  test("reports a missing file", () => {
    expect(readAntigravityMcpConfig(path, userDataDir).configState).toBe("missing");
  });

  test("reports a corrupted file as invalid", () => {
    writeFileSync(path, '{"mcpServers":');
    expect(readAntigravityMcpConfig(path, userDataDir).configState).toBe("invalid");
  });

  test("reports a directory in the file's place as invalid", () => {
    mkdirSync(path);
    expect(readAntigravityMcpConfig(path, userDataDir).configState).toBe("invalid");
  });

  test("opens the resolved external dotfile without following any symlinks", () => {
    const target = join(directory, "real-mcp_config.json");
    const text = '{"mcpServers":{"remote":{"url":"https://example.test/mcp"}}}';
    writeFileSync(target, text);
    symlinkSync(target, path);
    const open = vi.spyOn(fs, "openSync");

    expect(readAntigravityMcpConfig(path, userDataDir)).toEqual(parseAntigravityMcpConfig(text));
    expect(open).toHaveBeenCalledExactlyOnceWith(realpathSync.native(target), constants.O_RDONLY | constants.O_NONBLOCK | 0x20000000);
  });

  test("rejects a config symlink into userData without reading its target", () => {
    const userDataAlias = join(directory, "userData-alias");
    const target = join(userDataDir, "mcp_config.json");
    symlinkSync(userDataDir, userDataAlias);
    writeFileSync(target, '{"mcpServers":{"remote":{"url":"https://example.test/mcp"}}}');
    symlinkSync(target, path);
    const open = vi.spyOn(fs, "openSync");

    expect(readAntigravityMcpConfig(path, userDataAlias)).toEqual({ configState: "invalid", servers: [], activeServers: {} });
    expect(open).not.toHaveBeenCalled();
  });

  test("reports a dangling symlink config file as missing", () => {
    symlinkSync(join(directory, "nonexistent.json"), path);
    expect(readAntigravityMcpConfig(path, userDataDir).configState).toBe("missing");
  });

  test.each(["EACCES", "ELOOP"])("reports a config open refused with %s as invalid", code => {
    writeFileSync(path, '{"mcpServers":{}}');
    vi.spyOn(fs, "openSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("Open refused"), { code });
    });
    expect(readAntigravityMcpConfig(path, userDataDir)).toEqual({ configState: "invalid", servers: [], activeServers: {} });
  });

  test("rejects a config over the size cap before reading its bytes", () => {
    writeFileSync(path, "");
    truncateSync(path, 16 * 1024 * 1024 + 1);
    const read = vi.spyOn(fs, "readSync");

    expect(readAntigravityMcpConfig(path, userDataDir).configState).toBe("invalid");
    expect(read).not.toHaveBeenCalled();
  });
});

describe("pickAntigravityTokenSource", () => {
  test.each([
    { app: true, cli: true, source: "app" },
    { app: true, cli: false, source: "app" },
    { app: false, cli: true, source: "cli" },
    { app: false, cli: false, source: null },
  ])("with app=$app and cli=$cli, selects $source", ({ app, cli, source }) => {
    expect(pickAntigravityTokenSource({ app, cli })).toBe(source);
  });
});

describe("syncAntigravityMcpProfile & clearAntigravityMcpProfile", () => {
  let root: string;
  let realHome: string;
  let userDataDir: string;
  let profileDir: string;

  const userConfigPath = () => join(realHome, ".gemini/config/mcp_config.json");
  const appTokenPath = () => join(realHome, ".gemini/antigravity/mcp_oauth_tokens.json");
  const cliTokenPath = () => join(realHome, ".gemini/antigravity-cli/mcp_oauth_tokens.json");
  const profileConfigPath = () => join(profileDir, ".gemini/config/mcp_config.json");
  const profileTokenPath = () => join(profileDir, ".gemini/antigravity-cli/mcp_oauth_tokens.json");

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "doan-antigravity-sync-"));
    realHome = join(root, "home");
    userDataDir = join(root, "userData");
    profileDir = join(userDataDir, "agent-auth/profiles/antigravity");
    mkdirSync(realHome, { recursive: true });
    mkdirSync(profileDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    removedTrees.length = 0;
  });

  function writeUserConfig(text: string): void {
    mkdirSync(join(realHome, ".gemini/config"), { recursive: true });
    writeFileSync(userConfigPath(), text);
  }

  function writeToken(kind: "app" | "cli", text = '{"https://mcp.figma.com":{"token":"ok"}}'): string {
    const p = kind === "app" ? appTokenPath() : cliTokenPath();
    mkdirSync(join(realHome, kind === "app" ? ".gemini/antigravity" : ".gemini/antigravity-cli"), { recursive: true });
    writeFileSync(p, text);
    return p;
  }

  test("writes active servers to profile mcp_config.json and symlinks preferred token source", () => {
    writeUserConfig('{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"},"off":{"disabled":true,"url":"https://ignored.test"}}}');
    const appTokens = writeToken("app", '{"app":true}');
    writeToken("cli", '{"cli":true}');

    const result = syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true });

    expect(result.parsed?.configState).toBe("ok");
    expect(result.tokenSource).toBe("app");
    expect(JSON.parse(readFileSync(profileConfigPath(), "utf8"))).toEqual({
      mcpServers: { figma: { url: "https://mcp.figma.com/mcp" } },
    });
    expect(lstatSync(profileTokenPath()).isSymbolicLink()).toBe(true);
    expect(realpathSync(profileTokenPath())).toBe(realpathSync(appTokens));
  });

  test("on Windows hard-links the token, so in-place writes reach the user's file as with the macOS link", () => {
    writeUserConfig('{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"}}}');
    const appTokens = writeToken("app", '{"app":1}');
    syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true, platform: "win32" });
    expect(lstatSync(profileTokenPath()).isSymbolicLink()).toBe(false);
    expect(statSync(profileTokenPath()).ino).toBe(statSync(appTokens).ino);
    writeFileSync(profileTokenPath(), '{"refreshed":true}');
    expect(readFileSync(appTokens, "utf8")).toBe('{"refreshed":true}');
    syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true, platform: "win32" });
    expect(statSync(profileTokenPath()).ino).toBe(statSync(appTokens).ino);
  });

  test("on Windows replaces a folder at the token path with the hard link", () => {
    writeUserConfig('{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"}}}');
    const appTokens = writeToken("app", '{"app":1}');
    mkdirSync(join(profileTokenPath(), "inner"), { recursive: true });
    syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true, platform: "win32" });
    expect(statSync(profileTokenPath(), { bigint: true }).ino).toBe(statSync(appTokens, { bigint: true }).ino);
  });

  test.each(["inside", "outside"])("sync handles a user config symlink %s userData", location => {
    const config = { mcpServers: { remote: { url: "https://example.test/mcp" } } };
    const target = join(location === "inside" ? userDataDir : root, "dotfiles-mcp.json");
    writeFileSync(target, JSON.stringify(config));
    mkdirSync(dirname(userConfigPath()), { recursive: true });
    symlinkSync(target, userConfigPath());

    const result = syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true });

    expect(result.parsed?.configState).toBe(location === "inside" ? "invalid" : "ok");
    expect(JSON.parse(readFileSync(profileConfigPath(), "utf8"))).toEqual(location === "inside" ? {} : config);
    expect(readFileSync(target, "utf8")).toBe(JSON.stringify(config));
  });

  test("handles delayed token creation, CLI-to-App priority, and token deletion and recreation", () => {
    writeUserConfig('{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"}}}');

    // 1. No token files yet: config synced, no token symlink created.
    const first = syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true });
    expect(first.tokenSource).toBeNull();
    expect(lstatSync(profileTokenPath(), { throwIfNoEntry: false })).toBeUndefined();

    // 2. CLI token file created later: symlink points to CLI token file.
    const cliTokens = writeToken("cli", '{"cli":true}');
    const second = syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true });
    expect(second.tokenSource).toBe("cli");
    expect(lstatSync(profileTokenPath()).isSymbolicLink()).toBe(true);
    expect(realpathSync(profileTokenPath())).toBe(realpathSync(cliTokens));

    // 3. App token file created later: priority switches from CLI to App.
    const appTokens = writeToken("app", '{"app":true}');
    const third = syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true });
    expect(third.tokenSource).toBe("app");
    expect(lstatSync(profileTokenPath()).isSymbolicLink()).toBe(true);
    expect(realpathSync(profileTokenPath())).toBe(realpathSync(appTokens));

    // 4. Both token files deleted (symlink is now dangling): next sync removes dangling symlink.
    rmSync(appTokens);
    rmSync(cliTokens);
    expect(lstatSync(profileTokenPath()).isSymbolicLink()).toBe(true);
    const fourth = syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true });
    expect(fourth.tokenSource).toBeNull();
    expect(lstatSync(profileTokenPath(), { throwIfNoEntry: false })).toBeUndefined();

    const recreatedTokens = writeToken("app", '{"app":"recreated"}');
    const fifth = syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true });
    expect(fifth.tokenSource).toBe("app");
    expect(lstatSync(profileTokenPath()).isSymbolicLink()).toBe(true);
    expect(realpathSync(profileTokenPath())).toBe(realpathSync(recreatedTokens));
  });

  test("safely renames outside the fence and removes non-empty planted directories at profile config and token paths", () => {
    writeUserConfig('{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"}}}');
    const appTokens = writeToken("app", '{"app":true}');

    const plant = (path: string) => {
      mkdirSync(join(path, "nested"), { recursive: true });
      writeFileSync(join(path, "nested", "child.txt"), "planted");
    };
    plant(profileConfigPath());
    plant(profileTokenPath());

    const result = syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true });
    expect(result.parsed?.configState).toBe("ok");
    expect(result.tokenSource).toBe("app");
    expect(lstatSync(profileConfigPath()).isFile()).toBe(true);
    expect(JSON.parse(readFileSync(profileConfigPath(), "utf8"))).toEqual({
      mcpServers: { figma: { url: "https://mcp.figma.com/mcp" } },
    });
    expect(lstatSync(profileTokenPath()).isSymbolicLink()).toBe(true);
    expect(realpathSync(profileTokenPath())).toBe(realpathSync(appTokens));

    rmSync(profileConfigPath());
    rmSync(profileTokenPath());
    plant(profileConfigPath());
    plant(profileTokenPath());

    clearAntigravityMcpProfile({ profileDir, userDataDir });
    expect(lstatSync(profileConfigPath(), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(profileTokenPath(), { throwIfNoEntry: false })).toBeUndefined();
    expect(removedTrees).toHaveLength(4);
    for (const path of removedTrees) {
      expect(dirname(path)).toBe(join(userDataDir, "agent-auth"));
      expect(lstatSync(path, { throwIfNoEntry: false })).toBeUndefined();
    }
  });

  test("rejects symlinked parent directories inside the profile", () => {
    writeUserConfig('{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"}}}');
    const outside = join(root, "outside");
    mkdirSync(outside, { recursive: true });
    mkdirSync(join(profileDir, ".gemini"), { recursive: true });
    symlinkSync(outside, join(profileDir, ".gemini/config"));

    expect(() => syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true })).toThrow(/symlink|unsafe/i);
    expect(() => clearAntigravityMcpProfile({ profileDir, userDataDir })).toThrow(/symlink|unsafe/i);

    rmSync(join(profileDir, ".gemini/config"));
    symlinkSync(outside, join(profileDir, ".gemini/antigravity-cli"));
    expect(() => syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true })).toThrow(/symlink|unsafe/i);
    expect(() => clearAntigravityMcpProfile({ profileDir, userDataDir })).toThrow(/symlink|unsafe/i);
  });

  test("rejects a symlinked profile root before touching the real user files", () => {
    const rawConfig = '{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"}}}';
    writeUserConfig(rawConfig);
    const realTokens = writeToken("cli", '{"cli":true}');
    rmSync(profileDir, { recursive: true });
    symlinkSync(realHome, profileDir);

    expect(() => syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: false })).toThrow(/symlink/);
    expect(() => clearAntigravityMcpProfile({ profileDir, userDataDir })).toThrow(/symlink/);
    expect(readFileSync(userConfigPath(), "utf8")).toBe(rawConfig);
    expect(readFileSync(realTokens, "utf8")).toBe('{"cli":true}');
  });

  test.each([
    ["clear", "config"],
    ["clear", "tokens"],
    ["disable", "config"],
    ["disable", "tokens"],
  ])("%s cleans the safe entry and propagates a validation error on %s", (operation, blocked) => {
    writeUserConfig('{"mcpServers":{"remote":{"url":"https://example.test/mcp"}}}');
    const realTokens = writeToken("app", '{"app":true}');
    const options = { profileDir, realHome, userDataDir, enabled: true };
    syncAntigravityMcpProfile(options);

    const blockedPath = blocked === "config" ? profileConfigPath() : profileTokenPath();
    const blockedParent = dirname(blockedPath);
    const outside = join(root, "external");
    const externalFile = join(outside, blocked === "config" ? "mcp_config.json" : "mcp_oauth_tokens.json");
    mkdirSync(outside);
    writeFileSync(externalFile, "external contents");
    rmSync(blockedParent, { recursive: true });
    symlinkSync(outside, blockedParent);

    const cleanup = operation === "clear"
      ? () => clearAntigravityMcpProfile(options)
      : () => syncAntigravityMcpProfile({ ...options, enabled: false });
    expect(cleanup).toThrow(`Unsafe symlinked or non-directory profile parent: ${blockedParent}`);
    if (blocked === "config") {
      expect(lstatSync(profileTokenPath(), { throwIfNoEntry: false })).toBeUndefined();
    } else if (operation === "disable") {
      expect(readFileSync(profileConfigPath(), "utf8")).toBe("{}");
    } else {
      expect(lstatSync(profileConfigPath(), { throwIfNoEntry: false })).toBeUndefined();
    }
    expect(readFileSync(externalFile, "utf8")).toBe("external contents");
    expect(readFileSync(realTokens, "utf8")).toBe('{"app":true}');
  });

  test("rejects a token source whose realpath resolves inside userDataDir", () => {
    writeUserConfig('{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"}}}');
    const trapped = join(userDataDir, "agent-auth/secret.json");
    mkdirSync(join(userDataDir, "agent-auth"), { recursive: true });
    writeFileSync(trapped, '{"secret":true}');
    mkdirSync(join(realHome, ".gemini/antigravity"), { recursive: true });
    symlinkSync(trapped, appTokenPath());

    expect(() => syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true })).toThrow(/userData/i);
    expect(lstatSync(profileTokenPath(), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(profileConfigPath(), { throwIfNoEntry: false })).toBeUndefined();
  });

  test.each([
    ["missing", null],
    ["empty", '{"mcpServers":{"off":{"disabled":true,"command":"server"}}}'],
    ["invalid", '{"mcpServers":'],
  ])("clears the previous profile config and token link when the user config is %s", (configState, raw) => {
    writeUserConfig('{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"}}}');
    const realTokens = writeToken("app", '{"app":true}');
    const options = { profileDir, realHome, userDataDir, enabled: true };
    syncAntigravityMcpProfile(options);

    if (raw === null) rmSync(userConfigPath());
    else writeUserConfig(raw);
    const result = syncAntigravityMcpProfile(options);
    expect(result.parsed?.configState).toBe(configState);
    expect(result.tokenSource).toBeNull();
    expect(readFileSync(profileConfigPath(), "utf8")).toBe("{}");
    expect(lstatSync(profileTokenPath(), { throwIfNoEntry: false })).toBeUndefined();
    expect(readFileSync(realTokens, "utf8")).toBe('{"app":true}');
  });

  test("disabling or clearing leaves real user config and token files completely untouched", () => {
    const rawConfig = '// user comment\n{"mcpServers":{"figma":{"url":"https://mcp.figma.com/mcp"}}}\n';
    const rawTokens = '{"https://mcp.figma.com":{"token":"secret"}}';
    writeUserConfig(rawConfig);
    writeToken("app", rawTokens);

    syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true });
    expect(readlinkSync(profileTokenPath())).toBeTruthy();
    rmSync(profileConfigPath());
    symlinkSync(userConfigPath(), profileConfigPath());

    // Disable via sync: clears profile config to empty object and removes symlink.
    const disabled = syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: false });
    expect(disabled).toEqual({ parsed: null, tokenSource: null });
    expect(lstatSync(profileConfigPath()).isFile()).toBe(true);
    expect(readFileSync(profileConfigPath(), "utf8")).toBe("{}");
    expect(lstatSync(profileTokenPath(), { throwIfNoEntry: false })).toBeUndefined();
    expect(readFileSync(userConfigPath(), "utf8")).toBe(rawConfig);
    expect(readFileSync(appTokenPath(), "utf8")).toBe(rawTokens);

    // Re-sync then call clearAntigravityMcpProfile: removes profile files, keeps real user files intact.
    syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled: true });
    clearAntigravityMcpProfile({ profileDir, userDataDir });
    expect(lstatSync(profileConfigPath(), { throwIfNoEntry: false })).toBeUndefined();
    expect(lstatSync(profileTokenPath(), { throwIfNoEntry: false })).toBeUndefined();
    expect(readFileSync(userConfigPath(), "utf8")).toBe(rawConfig);
    expect(readFileSync(appTokenPath(), "utf8")).toBe(rawTokens);
  });
});
