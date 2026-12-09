import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { PROVIDER_AUTH } from "../agentAuth/providers";
import { codexServerToml, mcpHistoryCleared, mcpLogoutOutcome, mcpLogoutPlan, plaintextLeftovers, reconcilePlan, type McpLogoutInput } from "./plans";
import { grokMcpServers } from "./status";

describe("reconcilePlan", () => {
  const file = { v: 1 as const, servers: [{ name: "doan-example-com", url: "https://example.com/mcp" }], everConnected: {} };
  // Registrations whose URL the list did not give.
  const names = (list: string[]) => list.map(name => ({ name, url: null }));

  test("only doan- registrations that are neither a preset nor a URL server in the file are removed", () => {
    expect(reconcilePlan(names(["doan-notion", "doan-figma", "doan-example-com", "doan-removed-com", "doan-old"]), { ok: true, file })).toEqual(["doan-removed-com", "doan-old"]);
  });

  test("the person's terminal servers are never targets, whatever their name", () => {
    expect(reconcilePlan(names(["notion", "notion-poc", "figma", "doan", "Doan-x", "mcp-doan-x"]), { ok: true, file })).toEqual([]);
  });

  test("nothing is removed while the file cannot be read or was written by a later Doan", () => {
    expect(reconcilePlan(names(["doan-removed-com"]), { ok: false, code: "broken" })).toEqual([]);
    expect(reconcilePlan(names(["doan-removed-com"]), { ok: false, code: "newer" })).toEqual([]);
  });

  test("a missing registration is not added back", () => {
    expect(reconcilePlan([], { ok: true, file })).toEqual([]);
  });

  // A Remove while the provider had no connection leaves the registration, and a later Add on the same host reuses
  // its name: the registration of the old URL is not the server in the file.
  test("a registration under a known name but another URL is stale; the same URL and an unknown URL are kept", () => {
    expect(reconcilePlan([
      { name: "doan-example-com", url: "https://example.com/old" },
      { name: "doan-notion", url: "https://mcp.notion.com/mcp" },
    ], { ok: true, file })).toEqual(["doan-example-com"]);
    expect(reconcilePlan([{ name: "doan-example-com", url: "https://example.com/mcp" }], { ok: true, file })).toEqual([]);
    expect(reconcilePlan([{ name: "doan-example-com", url: null }], { ok: true, file })).toEqual([]);
  });

  test("Grok's list, which gives every registration's URL, feeds the same plan", () => {
    const listed = grokMcpServers(readFileSync(new URL("./fixtures/grok-list-connected.json", import.meta.url), "utf8"))!;
    expect(reconcilePlan(listed, { ok: true, file })).toEqual([]);
    const leftovers = [...listed, { name: "doan-removed-com", url: "https://removed.example/mcp", authenticated: null }, { name: "doan-example-com", url: "https://example.com/old", authenticated: null }];
    expect(reconcilePlan(leftovers, { ok: true, file })).toEqual(["doan-removed-com", "doan-example-com"]);
    expect(reconcilePlan(leftovers, { ok: false, code: "broken" })).toEqual([]);
  });
});

describe("mcpLogoutPlan and mcpLogoutOutcome", () => {
  const servers = ["doan-notion", "doan-example-com", "notion"];
  const input = (patch: Partial<McpLogoutInput>): McpLogoutInput => ({ provider: "codex", kind: "signOut", previousAccountId: null, nextAccountId: null, servers, ...patch });

  test("Codex sign-out logs every doan- server out of the live profile first; a failure is recorded and its live registration removed", () => {
    const signOut = input({});
    expect(mcpLogoutPlan(signOut)).toEqual({ logout: ["doan-notion", "doan-example-com"] });
    expect(mcpLogoutOutcome(signOut, [])).toEqual({ register: [], record: [], unregister: [] });
    expect(mcpLogoutOutcome(signOut, ["doan-example-com"])).toEqual({ register: [], record: ["doan-example-com"], unregister: ["doan-example-com"] });
  });

  test("Claude sign-out adds no MCP step: claude auth logout already clears its MCP tokens", () => {
    const signOut = input({ provider: "claude", previousAccountId: "acct-1" });
    expect(mcpLogoutPlan(signOut)).toEqual({ logout: [] });
    expect(mcpLogoutOutcome(signOut, [])).toEqual({ register: [], record: [], unregister: [] });
  });

  test("a Codex replacement logs the previous profile out and registers only the servers whose logout succeeded", () => {
    const replace = input({ kind: "replace" });
    expect(mcpLogoutPlan(replace)).toEqual({ logout: ["doan-notion", "doan-example-com"] });
    expect(mcpLogoutOutcome(replace, [])).toEqual({ register: ["doan-notion", "doan-example-com"], record: [], unregister: [] });
    expect(mcpLogoutOutcome(replace, ["doan-notion"])).toEqual({ register: ["doan-example-com"], record: ["doan-notion"], unregister: [] });
  });

  test("Codex stores no account id, so every replacement logs out", () => {
    expect(mcpLogoutPlan(input({ kind: "replace", previousAccountId: null, nextAccountId: null })).logout).toHaveLength(2);
  });

  test("a Claude replacement to another account logs the live profile out after commit; it keeps its registrations", () => {
    const replace = input({ provider: "claude", kind: "replace", previousAccountId: "acct-1", nextAccountId: "acct-2" });
    expect(mcpLogoutPlan(replace)).toEqual({ logout: ["doan-notion", "doan-example-com"] });
    expect(mcpLogoutOutcome(replace, ["doan-notion"])).toEqual({ register: [], record: ["doan-notion"], unregister: [] });
  });

  test("a replacement with the same account has no MCP step; a Codex staging profile still gets every registration", () => {
    const claude = input({ provider: "claude", kind: "replace", previousAccountId: "acct-1", nextAccountId: "acct-1" });
    expect(mcpLogoutPlan(claude)).toEqual({ logout: [] });
    expect(mcpLogoutOutcome(claude, [])).toEqual({ register: [], record: [], unregister: [] });
    const codex = input({ kind: "replace", previousAccountId: "acct-1", nextAccountId: "acct-1" });
    expect(mcpLogoutPlan(codex)).toEqual({ logout: [] });
    expect(mcpLogoutOutcome(codex, [])).toEqual({ register: ["doan-notion", "doan-example-com"], record: [], unregister: [] });
  });

  test("an unknown account on either side counts as a different account", () => {
    expect(mcpLogoutPlan(input({ provider: "claude", kind: "replace", previousAccountId: "acct-1", nextAccountId: null })).logout).toHaveLength(2);
    expect(mcpLogoutPlan(input({ provider: "claude", kind: "replace", previousAccountId: null, nextAccountId: "acct-1" })).logout).toHaveLength(2);
  });

  // Grok has no per-server logout, and its vault drops the MCP tokens with the sign-in, so nothing is logged out,
  // recorded or carried over, whatever the account.
  test("Grok sign-outs and replacements log nothing out and record nothing", () => {
    for (const patch of [{ kind: "signOut" as const }, { kind: "replace" as const }, { kind: "replace" as const, previousAccountId: "a", nextAccountId: "a" }, { kind: "replace" as const, previousAccountId: "a", nextAccountId: "b" }]) {
      const grok = input({ provider: "grok", ...patch });
      expect(mcpLogoutPlan(grok), JSON.stringify(patch)).toEqual({ logout: [] });
      expect(mcpLogoutOutcome(grok, []), JSON.stringify(patch)).toEqual({ register: [], record: [], unregister: [] });
      expect(mcpLogoutOutcome(grok, ["doan-notion"]), JSON.stringify(patch)).toEqual({ register: [], record: [], unregister: [] });
    }
  });

  test("a failure reported for a server that was not logged out is ignored", () => {
    expect(mcpLogoutOutcome(input({}), ["notion", "doan-other"])).toEqual({ register: [], record: [], unregister: [] });
  });
});

describe("mcpHistoryCleared", () => {
  const input = (patch: Partial<McpLogoutInput>): McpLogoutInput => ({ provider: "claude", kind: "replace", previousAccountId: null, nextAccountId: null, servers: [], ...patch });

  test("a sign-out clears every provider's connection history", () => {
    for (const provider of ["claude", "codex", "grok"] as const) expect(mcpHistoryCleared(input({ provider, kind: "signOut" })), provider).toBe(true);
  });

  test("a Claude or Codex replacement clears it only for a known, different account", () => {
    for (const provider of ["claude", "codex"] as const) {
      expect(mcpHistoryCleared(input({ provider, previousAccountId: "a", nextAccountId: "b" })), provider).toBe(true);
      expect(mcpHistoryCleared(input({ provider, previousAccountId: "a", nextAccountId: "a" })), provider).toBe(false);
      expect(mcpHistoryCleared(input({ provider, previousAccountId: "a", nextAccountId: null })), provider).toBe(false);
      expect(mcpHistoryCleared(input({ provider })), provider).toBe(false);
    }
  });

  // Grok gives no account id, and a new sign-in starts from an emptied vault that held its MCP tokens.
  test("every Grok replacement clears it, whatever the accounts", () => {
    expect(mcpHistoryCleared(input({ provider: "grok" }))).toBe(true);
    expect(mcpHistoryCleared(input({ provider: "grok", previousAccountId: "a", nextAccountId: "a" }))).toBe(true);
  });
});

describe("codexServerToml", () => {
  // Codex derives the keychain key from the registered URL string, so the string the provider registered is written
  // as it is, never re-serialized.
  test("writes one [mcp_servers.<name>] block with the URL string verbatim", () => {
    expect(codexServerToml("doan-notion", "https://mcp.notion.com/mcp")).toBe('[mcp_servers.doan-notion]\nurl = "https://mcp.notion.com/mcp"\n');
    expect(codexServerToml("doan-example-com", "https://example.com")).toBe('[mcp_servers.doan-example-com]\nurl = "https://example.com"\n');
    expect(codexServerToml("doan-example-com", "https://Example.com:443/a/")).toBe('[mcp_servers.doan-example-com]\nurl = "https://Example.com:443/a/"\n');
  });

  test("escapes the string for TOML", () => {
    expect(codexServerToml("doan-example-com", "https://example.com/a\\b?q=\"x\"")).toBe('[mcp_servers.doan-example-com]\nurl = "https://example.com/a\\\\b?q=\\"x\\""\n');
    expect(codexServerToml("doan-example-com", "https://example.com/'a'?b=`c`")).toBe('[mcp_servers.doan-example-com]\nurl = "https://example.com/\'a\'?b=`c`"\n');
  });

  test("refuses a URL with a line break, which TOML escaping would hide from the parser check", () => {
    expect(() => codexServerToml("doan-x", "https://example.com/a\nb")).toThrow();
  });

  test("refuses a name outside doan- or a URL that is not https", () => {
    for (const [name, url] of [["notion", "https://mcp.notion.com/mcp"], ["doan-x]\n[y", "https://example.com"], ["doan-x", "http://example.com"], ["doan-x", "not a url"]])
      expect(() => codexServerToml(name!, url!), `${name} ${url}`).toThrow();
  });
});

describe("plaintextLeftovers", () => {
  test("Claude's plaintext credential file is to be removed; Codex is forced to the keyring and has none", () => {
    expect(plaintextLeftovers("claude", [".credentials.json", ".claude.json", "settings.json"])).toEqual([".credentials.json"]);
    expect(plaintextLeftovers("claude", [".claude.json"])).toEqual([]);
    expect(plaintextLeftovers("codex", ["auth.json", ".credentials.json", "config.toml"])).toEqual([]);
    // Grok's MCP tokens are sealed in its vault with the sign-in, not left behind as a fallback.
    expect(plaintextLeftovers("grok", [".grok/mcp_credentials.json", "mcp_credentials.json", ".credentials.json"])).toEqual([]);
  });
  // MCP's sign-in scrub and agent auth must name the same Claude fallback files.
  test("Claude's leftovers are the plaintext fallback files agent auth names for Claude", () => {
    expect(plaintextLeftovers("claude", [...PROVIDER_AUTH.claude.plaintext, ".claude.json"])).toEqual(PROVIDER_AUTH.claude.plaintext);
  });
});
