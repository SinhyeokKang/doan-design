import { afterEach, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const mocks = vi.hoisted(() => ({ run: vi.fn(), probe: vi.fn() }));
vi.mock("../onboarding/machine", () => ({ probeShell: mocks.probe, runProcess: mocks.run }));
import { connectorFacts, createAccountPrepare, type AccountRuntime, type McpConnectorFacts } from "./prepare";
import type { McpService } from "../mcpConnectors/service";
import { initialAuthState } from "../agentAuth/state";
import type { Lease } from "../agentAuth/manager";
import type { AccountConnection, AuthState, Provider } from "../agentAuth/types";

const paths: string[] = [];
afterEach(() => { vi.clearAllMocks(); paths.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })); });
function temp() { const dir = realpathSync(mkdtempSync(join(tmpdir(), "doan-prepare-mcp-"))); paths.push(dir); return dir; }
const VERSION: Partial<Record<Provider, string>> = { claude: "2.1.312 (Claude Code)", codex: "codex-cli 0.164.0", grok: "grok 1.0.98 (11c359439e88)\n", copilot: "GitHub Copilot CLI 1.0.105." };
const CLI = "/Applications/doan.app/Contents/Resources/bin/doan";

// A signed-in, verified account whose lease hands out a profile directory.
function account(provider: Provider): { runtime: AccountRuntime; root: string } {
  const root = temp(), profile = join(temp(), "profile"); mkdirSync(profile);
  const connection: AccountConnection = { provider, connectionId: "conn-1", profile: provider, account: { id: "acct-1", workspace: null, email: "ada@example.com" } };
  const state: AuthState = { ...initialAuthState(provider, connection), verified: true, generation: 1 };
  mocks.run.mockResolvedValue({ exitCode: 0, timedOut: false, stdout: VERSION[provider] });
  const runtime: AccountRuntime = {
    state: () => state, check: vi.fn(), checked: vi.fn(async () => {}), confirm: vi.fn(),
    acquire: vi.fn(async (): Promise<Lease> => ({ command: `/bin/${provider}`, env: { PATH: "/shell/bin" }, profileDir: profile, release: async () => {} })),
  };
  return { runtime, root };
}

// A Claude or Codex doan-account run carries its provider's connector generation and the
// connector names, read when asked; without the connectors service they are generation 0 and the presets.
it("hands Claude, Codex and Grok runs their provider's connector facts, read when asked", async () => {
  const generations = { claude: 3, codex: 7, grok: 5 }; let labels: Record<string, string> = { "doan-example-com": "example.com" };
  const connectors = { generation: (provider: "claude" | "codex" | "grok") => generations[provider], labels: () => labels };
  for (const provider of ["claude", "codex", "grok"] as const) {
    const h = account(provider);
    const run = await createAccountPrepare(h.runtime, CLI, undefined, undefined, connectors, undefined, "win32")({ root: h.root, mode: "new", runtime: provider, text: "x", anchors: [] });
    expect(run.mcp?.generation()).toBe(generations[provider]);
    generations[provider] += 1; labels = { ...labels, "doan-other": "other.example" };
    expect(run.mcp?.generation()).toBe(generations[provider]);
    expect(run.mcp?.labels()).toEqual(labels);
  }
});
it("defaults to generation 0 and the presets without the connectors service", async () => {
  const h = account("codex");
  const run = await createAccountPrepare(h.runtime, CLI, undefined, undefined, undefined, undefined, "win32")({ root: h.root, mode: "new", runtime: "codex", text: "x", anchors: [] });
  expect(run.mcp?.generation()).toBe(0);
  expect(run.mcp?.labels()).toEqual({ "doan-notion": "Notion", "doan-atlassian": "Atlassian", "doan-figma": "Figma" });
});
it("gives no connector facts to a provider that cannot use the servers", async () => {
  const h = account("copilot");
  const run = await createAccountPrepare(h.runtime, CLI, undefined, undefined, { generation: () => 9, labels: () => ({}) }, undefined, "win32")({ root: h.root, mode: "new", runtime: "copilot", text: "x", anchors: [] });
  expect(run.mcp).toBeUndefined();
});

// index.ts hands the connectors service over as connectorFacts(() => mcp): read when a run asks, so a Connect's
// generation and an added server's name reach the next run; the defaults hold while it is absent.
it("reads the connectors service when a run asks, and falls back to the defaults while there is none", async () => {
  // The service is what index.ts passes; this fails to compile if it stops being one.
  const service: McpConnectorFacts | undefined = undefined as McpService | undefined;
  let current: McpConnectorFacts | undefined = service;
  const facts = connectorFacts(() => current);
  expect(facts.generation("codex")).toBe(0);
  expect(facts.labels()).toEqual({ "doan-notion": "Notion", "doan-atlassian": "Atlassian", "doan-figma": "Figma" });
  let generation = 1; const labels = { "doan-notion": "Notion", "doan-example-com": "example.com" };
  current = { generation: provider => provider === "codex" ? generation : 0, labels: () => labels };
  const h = account("codex");
  const run = await createAccountPrepare(h.runtime, CLI, undefined, undefined, facts, undefined, "win32")({ root: h.root, mode: "new", runtime: "codex", text: "x", anchors: [] });
  expect(run.mcp?.generation()).toBe(1);
  // A Connect raises the provider's generation; the run that is open sees it at its next turn.
  generation += 1; expect(run.mcp?.generation()).toBe(2);
  expect(run.mcp?.labels()).toEqual(labels);
});
