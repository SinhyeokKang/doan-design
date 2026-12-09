import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { grokMcpLink } from "./authLink";
import { FakeCli, type FakeProcess } from "./fixtures/fakeCli";
import { grokMcpDoctor, grokMcpServers, grokMcpStatus } from "./status";

// Real Grok Build 1.0.98 outputs (fixtures/README.md). `grok mcp list --json` says only what is registered; the sign-in
// comes from `grok mcp doctor <name> --json`.
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const doctor = (name: string, code: number) => ({ stdout: fixture(name), stderr: "", code });
const NOT_FOUND = { stdout: "", stderr: fixture("grok-doctor-unregistered.txt"), code: 1 };
const list = (name: string) => ({ stdout: fixture(name), code: 0 });

test("grok mcp list --json: every server with its URL and no sign-in state", () => {
  expect(grokMcpServers(fixture("grok-list-connected.json"))).toEqual([{ name: "doan-notion", url: "https://mcp.notion.com/mcp", authenticated: null }]);
  expect(grokMcpServers(fixture("grok-list-needs-auth.json"))).toEqual([{ name: "doan-notion", url: "https://mcp.notion.com/mcp", authenticated: null }]);
  expect(grokMcpServers(fixture("grok-list-unregistered.json"))).toEqual([]);
});

// Doan registers only URL servers, so a server with no URL (stdio) makes the whole list unreadable.
test("grok mcp list --json: anything but an array of named URL servers is unreadable", () => {
  const stdio = { command: "node", args: [], enabled: true, name: "mine", scope: "user" };
  for (const text of ["", "{", "{}", "null", "[1]", '[{"url":"https://x"}]', '[{"name":""}]', '[{"name":"a"}]', JSON.stringify([stdio])]) expect(grokMcpServers(text), text).toBeNull();
});

test("grok mcp doctor: a healthy server reads as signed in", () => {
  expect(grokMcpDoctor("doan-notion", doctor("grok-doctor-connected.json", 0))).toEqual({ registered: true, authenticated: true });
});

test("grok mcp doctor: no token and a token that no longer works both read as signed out", () => {
  expect(grokMcpDoctor("doan-notion", doctor("grok-doctor-needs-auth.json", 1))).toEqual({ registered: true, authenticated: false });
  expect(grokMcpDoctor("doan-notion", doctor("grok-doctor-expired.json", 1))).toEqual({ registered: true, authenticated: false });
});

test("grok mcp doctor: a name that is not registered says so on stderr", () => {
  expect(grokMcpDoctor("doan-figma", NOT_FOUND)).toEqual({ registered: false });
  expect(grokMcpDoctor("doan-notion", NOT_FOUND)).toBeNull();
});

// A failure Doan cannot tell apart from a sign-out (network, server down, a new wording) reads as Couldn’t check.
test("grok mcp doctor: another failure, another server, a mismatched exit code or an unknown shape is unreadable", () => {
  const connected = JSON.parse(fixture("grok-doctor-connected.json"));
  const needsAuth = JSON.parse(fixture("grok-doctor-needs-auth.json"));
  const json = (value: unknown, code: number) => ({ stdout: JSON.stringify(value), stderr: "", code });
  const failing = (checks: unknown) => json({ ...needsAuth, servers: [{ ...needsAuth.servers[0], checks }] }, 1);
  expect(grokMcpDoctor("doan-figma", doctor("grok-doctor-connected.json", 0))).toBeNull();
  expect(grokMcpDoctor("doan-notion", doctor("grok-doctor-connected.json", 1))).toBeNull();
  expect(grokMcpDoctor("doan-notion", doctor("grok-doctor-needs-auth.json", 0))).toBeNull();
  expect(grokMcpDoctor("doan-notion", failing([{ label: "server started", passed: false, detail: "connection refused" }]))).toBeNull();
  expect(grokMcpDoctor("doan-notion", failing([{ label: "handshake failed", passed: false, detail: "error sending request: dns error" }]))).toBeNull();
  expect(grokMcpDoctor("doan-notion", failing("Auth required"))).toBeNull();
  expect(grokMcpDoctor("doan-notion", json({ ...connected, servers: [connected.servers[0], connected.servers[0]] }, 0))).toBeNull();
  expect(grokMcpDoctor("doan-notion", json({ ...connected, servers: [{ ...connected.servers[0], healthy: "yes" }] }, 0))).toBeNull();
  for (const stdout of ["", "{", "[]", "null", '{"servers":{}}'])
    expect(grokMcpDoctor("doan-notion", { stdout, stderr: "", code: 1 }), stdout).toBeNull();
  expect(grokMcpDoctor("doan-notion", { stdout: "", stderr: "Error: something failed\n", code: 1 })).toBeNull();
});

test("grokMcpStatus: the list says whether the server is registered, the doctor whether it is signed in", () => {
  expect(grokMcpStatus("doan-notion", list("grok-list-unregistered.json"), null)).toEqual({ registered: false });
  expect(grokMcpStatus("doan-notion", list("grok-list-connected.json"), doctor("grok-doctor-connected.json", 0))).toEqual({ registered: true, authenticated: true });
  expect(grokMcpStatus("doan-notion", list("grok-list-needs-auth.json"), doctor("grok-doctor-needs-auth.json", 1))).toEqual({ registered: true, authenticated: false });
  expect(grokMcpStatus("doan-notion", list("grok-list-connected.json"), doctor("grok-doctor-expired.json", 1))).toEqual({ registered: true, authenticated: false });
});

test("grokMcpStatus: an unreadable or failed list, a missing doctor or one that disagrees with the list is unreadable", () => {
  expect(grokMcpStatus("doan-notion", { stdout: "{", code: 0 }, null)).toBeNull();
  expect(grokMcpStatus("doan-notion", { stdout: fixture("grok-list-unregistered.json"), code: 1 }, null)).toBeNull();
  expect(grokMcpStatus("doan-notion", list("grok-list-connected.json"), null)).toBeNull();
  expect(grokMcpStatus("doan-notion", list("grok-list-connected.json"), NOT_FOUND)).toBeNull();
  expect(grokMcpStatus("doan-notion", list("grok-list-connected.json"), { stdout: "", stderr: "", code: 1 })).toBeNull();
});

// Service tests drive the fake Grok CLI, so its answers must stay in the shapes the real one prints.
test("the fake grok mcp answers in the shapes these readers take", async () => {
  const cli = new FakeCli();
  const run = async (...args: string[]) => {
    const p = cli.spawn("/verified/bin/grok", ["mcp", ...args], { cwd: "/", env: {} }) as FakeProcess;
    const out = { stdout: "", stderr: "" };
    p.onOutput((text, stream) => { out[stream ?? "stdout"] += text; });
    return { p, out, exit: p.exit };
  };
  const result = async (...args: string[]) => { const r = await run(...args); const code = await r.exit; return { ...r.out, code }; };
  const status = async (name: string) => grokMcpStatus(name, await result("list", "--json"), await result("doctor", name, "--json"));
  expect(await status("doan-example-com")).toEqual({ registered: false });
  expect((await result("add", "doan-example-com", "https://example.com/mcp")).code).toBe(0);
  expect(grokMcpServers((await result("list", "--json")).stdout)).toEqual([{ name: "doan-example-com", url: "https://example.com/mcp", authenticated: null }]);
  expect(await status("doan-example-com")).toEqual({ registered: true, authenticated: false });
  const login = await run("login", "doan-example-com");
  await expect.poll(() => grokMcpLink("doan-example-com", login.out.stderr)).toMatch(/^https:\/\/example\.com\/authorize\?/);
  expect(cli.logins("grok")).toEqual([login.p]);
  cli.approve(login.p);
  expect(await login.exit).toBe(0);
  expect(login.out.stdout).toBe("MCP 'doan-example-com' is ready.\n");
  expect(await status("doan-example-com")).toEqual({ registered: true, authenticated: true });
  expect(await result("login", "doan-example-com")).toEqual({ stdout: "MCP 'doan-example-com' is ready.\n", stderr: "", code: 0 });
  expect((await result("remove", "doan-example-com")).code).toBe(0);
  expect(await status("doan-example-com")).toEqual({ registered: false });
  expect(await result("doctor", "doan-example-com", "--json")).toEqual({ stdout: "", stderr: "MCP server 'doan-example-com' not found.\n", code: 1 });
});
