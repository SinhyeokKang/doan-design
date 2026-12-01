import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as regularFile from "../regularFile";
import { buildProfileMcpConfig, parseAntigravityMcpConfig, pickAntigravityTokenSource, readAntigravityMcpConfig } from "./antigravityConfig";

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
      { name: "local", transport: "stdio", target: "node server.js https://example.test" },
    ]);
    expect(JSON.parse(buildProfileMcpConfig(parsed))).toEqual({
      mcpServers: {
        remote: { url: "https://example.test/mcp", headers: { "X-Example": header } },
        local: { command: "node", args: ["server.js", "https://example.test"] },
      },
    });
  });

  test("lists URL aliases and keeps every active server's original fields in the profile", () => {
    const active = {
      sse: { serverUrl: "https://example.test/sse", headers: { Authorization: "Bearer example" }, timeout: 30 },
      http: { httpUrl: "https://example.test/http", disabled: false },
      local: { command: "/usr/bin/node", args: ["script.js", "a b"], env: { NAME: "example" } },
      commandOnly: { command: "mcp-server" },
      ["__proto__"]: { url: "http://localhost:3000/mcp" },
    };
    const parsed = parseAntigravityMcpConfig(JSON.stringify({
      mcpServers: { ...active, disabled: { disabled: true, command: "ignored" } },
    }));
    expect(parsed.servers).toEqual([
      { name: "sse", transport: "http", target: active.sse.serverUrl },
      { name: "http", transport: "http", target: active.http.httpUrl },
      { name: "local", transport: "stdio", target: "/usr/bin/node script.js a b" },
      { name: "commandOnly", transport: "stdio", target: "mcp-server" },
      { name: "__proto__", transport: "http", target: "http://localhost:3000/mcp" },
    ]);
    expect(parsed.activeServers).toEqual(active);
    expect(JSON.parse(buildProfileMcpConfig(parsed))).toEqual({ mcpServers: active });
  });

  test("skips malformed entries alongside usable servers", () => {
    const local = { command: "mcp-server" };
    const parsed = parseAntigravityMcpConfig(JSON.stringify({
      mcpServers: { local, noTarget: { headers: {} }, null: null, array: [], wrongTypes: { url: 7, command: false } },
    }));
    expect(parsed.configState).toBe("ok");
    expect(parsed.servers).toEqual([{ name: "local", transport: "stdio", target: "mcp-server" }]);
    expect(JSON.parse(buildProfileMcpConfig(parsed))).toEqual({ mcpServers: { local } });
  });

  test.each([
    '{"mcpServers":{}}',
    '{"mcpServers":{"off":{"disabled":true},"remote":{"disabled":true,"url":"https://example.test"}}}',
    '{"mcpServers":{"noTarget":{"url":"","command":" "},"invalid":null}}',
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

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "doan-antigravity-mcp-"));
    path = join(directory, "mcp_config.json");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  test("reads an existing regular file", () => {
    const text = '{"mcpServers":{"remote":{"url":"https://example.test/mcp"}}}';
    writeFileSync(path, text);
    expect(readAntigravityMcpConfig(path)).toEqual(parseAntigravityMcpConfig(text));
  });

  test("reports a missing file", () => {
    expect(readAntigravityMcpConfig(path).configState).toBe("missing");
  });

  test("reports a corrupted file as invalid", () => {
    writeFileSync(path, '{"mcpServers":');
    expect(readAntigravityMcpConfig(path).configState).toBe("invalid");
  });

  test("reports a directory in the file's place as invalid", () => {
    mkdirSync(path);
    expect(readAntigravityMcpConfig(path).configState).toBe("invalid");
  });

  test("reports a read denied by the filesystem as invalid", () => {
    vi.spyOn(regularFile, "readRegularFileSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("Permission denied"), { code: "EACCES" });
    });
    expect(readAntigravityMcpConfig(path)).toEqual({ configState: "invalid", servers: [], activeServers: {} });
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
