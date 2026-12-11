import { afterEach, describe, expect, it, vi } from "vitest";
import { closeSync, ftruncateSync, mkdtempSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const mocks = vi.hoisted(() => ({ probe: vi.fn(), run: vi.fn() }));
vi.mock("../onboarding/machine", () => ({ probeShell: mocks.probe, runProcess: mocks.run }));
import { BUNDLED_CLAUDE_SDK, claudeSessionExists, createAccountPrepare, judgmentCode, type AccountRuntime } from "./prepare";
import { openFolderStore } from "../folderStore";
import { initialAuthState } from "../agentAuth/state";
import type { Lease } from "../agentAuth/manager";
import type { AccountConnection, AuthState, ConnectionJudgment, ConversationOwner } from "../agentAuth/types";
import { judgeConnection } from "../agentAuth/connection";
import { CLAUDE_REGISTRY_FLOOR, CODEX_ROLLOUT_FLOOR, MINIMUM_VERSIONS, storedVersionAtLeast } from "./sessions";
import { CODEX_HEADER_BYTES, codexSessionExists, processStart } from "./io";
import { PROMPT_MS, withFifo } from "../fifo.fixture";
const paths: string[] = []; afterEach(() => { vi.clearAllMocks(); paths.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })); });
function temp() { const root = realpathSync(mkdtempSync(join(tmpdir(), "doan-prepare-"))); paths.push(root); return root; }
it("lets a Doan Claude send reuse its own open process, whose live registry record holds the session, and refuses any other", async () => {
  const profile = temp(), root = temp();
  mkdirSync(join(profile, "projects", "repo"), { recursive: true }); mkdirSync(join(profile, "sessions"), { recursive: true });
  const sessionId = "4f0c8c1e-6a43-4c8e-9a39-6c1f5b7a2d10";
  writeFileSync(join(profile, "projects", "repo", `${sessionId}.jsonl`), "{}\n");
  writeFileSync(join(profile, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId, procStart: await processStart(process.pid), cwd: root, version: "2.1.312", kind: "sdk-ts" }));
  const connection: AccountConnection = { provider: "claude", connectionId: "conn-1", profile: "claude", account: { id: "acct-1", workspace: "org-1" } };
  const state: AuthState = { ...initialAuthState("claude", connection), verified: true, generation: 1 };
  mocks.run.mockResolvedValue({ exitCode: 0, timedOut: false, stdout: "2.1.312 (Claude Code)" });
  const stored = {
    conversationId: "c1", root, canvas: { path: ".doan/canvases/a.html" }, title: "t", owner: { kind: "doan" as const, provider: "claude" as const, connectionId: "conn-1", accountId: "acct-1", workspaceId: "org-1", profile: "claude" },
    session: { runtime: "claude" as const, origin: "new" as const, sessionId, configDir: realpathSync(profile), cwd: root },
  };
  const acquire = vi.fn(async (): Promise<Lease> => ({ command: "/bin/claude", env: { PATH: "/shell/bin" }, profileDir: profile, release: async () => {} }));
  const prepare = createAccountPrepare({ state: () => state, check: vi.fn(), checked: vi.fn(async () => {}), confirm: vi.fn(), acquire }, "/Applications/doan.app/Contents/Resources/bin/doan", undefined, undefined, undefined, undefined, "win32");
  await expect(prepare({ root, mode: "send", text: "x", anchors: [] }, stored)).rejects.toThrow("session_in_use");
  await expect(prepare({ root, mode: "send", text: "x", anchors: [] }, stored, "run", true)).resolves.toMatchObject({ sessionId });
});

it.each(["valid", "valid-0.158.0", "valid-0.170.0", "valid-large-header", "wrong-id", "wrong-cwd", "wrong-version", "version-prefixed", "version-trailing", "version-number", "version-null", "version-missing", "malformed", "linked", "linked-directory", "oversized-header", "duplicate"])("checks Codex stored session evidence: %s", kind => {
  const root = temp();
  const sessionId = "01a178ba-f9dc-7161-9544-f20f656064a1";
  const directory = join(root, "sessions", "2026", "10", "27"); mkdirSync(directory, { recursive: true });
  const path = join(directory, `rollout-2026-10-27T00-01-23-${sessionId}.jsonl`);
  const versions: Record<string, unknown> = { "wrong-version": "0.157.0", "valid-0.158.0": "0.158.0", "valid-0.170.0": "0.170.0", "version-prefixed": "v0.164.0", "version-trailing": "0.164.0 x", "version-number": 164, "version-null": null };
  const cliVersion = kind in versions ? versions[kind] : "0.164.0";
  const payload: Record<string, unknown> = { id: kind === "wrong-id" ? "other" : sessionId, cwd: kind === "wrong-cwd" ? temp() : root, cli_version: cliVersion };
  if (kind === "version-missing") delete payload.cli_version;
  // A real 0.173.0 header is about 28.5 KiB, nearly all base_instructions; one that grows several times still reads.
  if (kind === "valid-large-header") payload.base_instructions = { text: "x".repeat(256 * 1024) };
  const header = JSON.stringify({ type: "session_meta", payload }) + "\n";
  writeFileSync(path, kind === "malformed" ? "broken\n" : kind === "oversized-header" ? " ".repeat(CODEX_HEADER_BYTES) + header : header);
  if (kind === "linked-directory") { const target = temp(); writeFileSync(join(target, path.split("/").at(-1)!), header); rmSync(directory, { recursive: true }); symlinkSync(target, directory); }
  if (kind === "linked") { rmSync(path); const target = join(temp(), "header"); writeFileSync(target, header); symlinkSync(target, path); }
  if (kind === "duplicate") writeFileSync(join(directory, `rollout-duplicate-${sessionId}.jsonl`), header);
  expect(codexSessionExists(root, sessionId, root)).toBe(kind.startsWith("valid"));
});

it("keeps each stored-session floor at or below its runtime's minimum", () => {
  expect(storedVersionAtLeast(MINIMUM_VERSIONS.codex, CODEX_ROLLOUT_FLOOR)).toBe(true);
  expect(storedVersionAtLeast(MINIMUM_VERSIONS.claude, CLAUDE_REGISTRY_FLOOR)).toBe(true);
});

it("pins the manifest and installed Claude Agent SDK to the bundled version", () => {
  const manifest = JSON.parse(readFileSync(join(__dirname, "../../../package.json"), "utf8"));
  expect(manifest.dependencies["@anthropic-ai/claude-agent-sdk"]).toBe(BUNDLED_CLAUDE_SDK);
  const installed = JSON.parse(readFileSync(join(__dirname, "../../../node_modules/@anthropic-ai/claude-agent-sdk/package.json"), "utf8"));
  expect(installed.version).toBe(BUNDLED_CLAUDE_SDK);
});

// prepare compares the canonical root with the request's string and fails closed (ARCHITECTURE §7 'Identity and
// admission'), so the folder store hands out a symlink-saved root's real path; these start from the listed root.
async function storedRoot(): Promise<{ real: string; root: string }> {
  const real = temp(), links = temp(), data = temp();
  const linked = join(links, "repo"); symlinkSync(real, linked);
  writeFileSync(join(data, "folders.json"), JSON.stringify([linked]));
  const root = (await openFolderStore(join(data, "folders.json"))).list()[0]!;
  return { real, root };
}
it.each([
  ["claude", "2.1.312 (Claude Code)"],
  ["codex", "codex-cli 0.164.0"],
] as const)("starts a %s run on the doan account for a project saved through a symlinked path", async (provider, stdout) => {
  const { real, root } = await storedRoot();
  const profile = temp();
  const connection: AccountConnection = { provider, connectionId: "conn-1", profile: provider, account: { id: "acct-1", workspace: null, email: "ada@example.com" } };
  const state: AuthState = { ...initialAuthState(provider, connection), verified: true, generation: 1 };
  mocks.run.mockResolvedValue({ exitCode: 0, timedOut: false, stdout });
  const runtime: AccountRuntime = {
    state: () => state, check: vi.fn(), checked: vi.fn(async () => {}), confirm: vi.fn(),
    acquire: vi.fn(async (): Promise<Lease> => ({ command: `/bin/${provider}`, env: { PATH: "/shell/bin" }, profileDir: profile, release: async () => {} })),
  };
  const ready = await createAccountPrepare(runtime, "/Applications/doan.app/Contents/Resources/bin/doan", undefined, undefined, undefined, undefined, "win32")({ root, mode: "new", runtime: provider, text: "hello", anchors: [] });
  expect(ready.cwd).toBe(real);
});

// Another account's conversation (account_changed) can continue after signing in to that account again; an earlier
// sign-in's (sign_in_changed) never can. A retry or another agent brings back neither.
it("reads another account as account_changed, an unprovable or replaced sign-in as sign_in_changed, and keeps the other refusals", () => {
  expect(judgmentCode({ decision: "reject", cause: "account_mismatch" }, "claude")).toBe("account_changed");
  expect(judgmentCode({ decision: "reject", cause: "account_mismatch" }, "copilot")).toBe("account_changed");
  expect(judgmentCode({ decision: "reject", cause: "workspace_mismatch" }, "claude")).toBe("account_changed");
  for (const cause of ["account_unverifiable", "profile_mismatch"] as const) expect(judgmentCode({ decision: "reject", cause }, "claude"), cause).toBe("sign_in_changed");
  expect(judgmentCode({ decision: "reject", cause: "session_unavailable" }, "claude")).toBe("session_unavailable");
  expect(judgmentCode({ decision: "reject", cause: "provider_mismatch" }, "claude")).toBe("session_unavailable");
  expect(judgmentCode({ decision: "reject", cause: "busy" }, "claude")).toBe("busy");
  expect(judgmentCode({ decision: "reject", cause: "session_in_use" }, "claude")).toBe("session_in_use");
  expect(judgmentCode({ decision: "reject", cause: "sign_out_failed" }, "claude")).toBe("not_logged_in");
  expect(judgmentCode({ decision: "reject", cause: "unverified" }, "claude")).toBe("not_logged_in");
  expect(judgmentCode({ decision: "reauth", cause: "not_connected" }, "claude")).toBe("not_logged_in");
});
// Only a Claude Code conversation whose two organization values are both known says "another organization"; a missing
// value or Copilot's host keeps the account wording, which is the safe reading.
it("reads another organization of a Claude Code account as workspace_changed and every other workspace_mismatch as account_changed", () => {
  const owner: Extract<ConversationOwner, { kind: "doan" }> = { kind: "doan", provider: "claude", connectionId: "conn-1", accountId: "acct-1", workspaceId: "org-1", profile: "claude" };
  const connection = (over: Partial<AccountConnection["account"]> & { connectionId?: string } = {}): AccountConnection => {
    const { connectionId = "conn-1", ...account } = over;
    return { provider: "claude", connectionId, profile: "claude", account: { id: "acct-1", workspace: "org-2", ...account } };
  };
  const judged = (who: Extract<ConversationOwner, { kind: "doan" }>, current: AccountConnection) => judgeConnection(who, { ...initialAuthState(current.provider, current), verified: true, generation: 1 }, { exists: true, occupancy: "free" });
  const code = (who: Extract<ConversationOwner, { kind: "doan" }>, current: AccountConnection, provider: "claude" | "copilot" = "claude") => judgmentCode(judged(who, current) as Exclude<ConnectionJudgment, { decision: "resume" }>, provider);
  expect(code(owner, connection())).toBe("workspace_changed");
  // No stable account ID: the same connection's organization still compares.
  expect(code({ ...owner, accountId: null }, connection({ id: null }))).toBe("workspace_changed");
  expect(code({ ...owner, workspaceId: null }, connection())).toBe("account_changed");
  expect(code(owner, connection({ workspace: null }))).toBe("account_changed");
  expect(code({ ...owner, provider: "copilot" }, { ...connection(), provider: "copilot" }, "copilot")).toBe("account_changed");
  expect(code(owner, connection({ id: "acct-2" }))).toBe("account_changed");
  // Another account that also differs in organization is still another account.
  expect(code(owner, connection({ id: "acct-2", workspace: "org-3" }))).toBe("account_changed");
});
// A sign-in whose check found another account or organization carries account_mismatch; both the lease and the recheck
// read it as not_logged_in before the conversation is judged, so it never reaches workspace_changed.
it("keeps a send on a login state with an account_mismatch error as not_logged_in", async () => {
  const profile = temp(), root = temp();
  mkdirSync(join(profile, "projects", "repo"), { recursive: true }); mkdirSync(join(profile, "sessions"), { recursive: true });
  const sessionId = "4f0c8c1e-6a43-4c8e-9a39-6c1f5b7a2d10";
  writeFileSync(join(profile, "projects", "repo", `${sessionId}.jsonl`), "{}\n");
  const connection: AccountConnection = { provider: "claude", connectionId: "conn-1", profile: "claude", account: { id: "acct-1", workspace: "org-2" } };
  const state: AuthState = { ...initialAuthState("claude", connection), verified: true, generation: 1, error: { code: "account_mismatch" } };
  mocks.run.mockResolvedValue({ exitCode: 0, timedOut: false, stdout: "2.1.312 (Claude Code)" });
  const stored = {
    conversationId: "c1", root, canvas: { path: ".doan/canvases/a.html" }, title: "t", owner: { kind: "doan" as const, provider: "claude" as const, connectionId: "conn-1", accountId: "acct-1", workspaceId: "org-1", profile: "claude" },
    session: { runtime: "claude" as const, origin: "new" as const, sessionId, configDir: profile, cwd: root },
  };
  const lease = async (): Promise<Lease> => ({ command: "/bin/claude", env: { PATH: "/shell/bin" }, profileDir: profile, release: async () => {} });
  const prepare = (acquire: AccountRuntime["acquire"]) => createAccountPrepare({ state: () => state, check: vi.fn(), checked: vi.fn(async () => {}), confirm: vi.fn(), acquire }, "/Applications/doan.app/Contents/Resources/bin/doan", undefined, undefined, undefined, undefined, "win32");
  // The manager's own lease refuses first, with the cause its readiness reports.
  await expect(prepare(vi.fn(async () => { throw new Error("account_mismatch"); }))({ root, mode: "send", text: "x", anchors: [] }, stored)).rejects.toThrow("not_logged_in");
  // A lease that was already held still fails the recheck.
  await expect(prepare(vi.fn(lease))({ root, mode: "send", text: "x", anchors: [] }, stored)).rejects.toThrow("not_logged_in");
});

// The session's existence is an identity check on its transcript, as claudeTranscript makes it: Claude Code owns the
// file and bounds nothing, so neither its size nor its bytes can turn an existing session into a missing one.
describe("claudeSessionExists", () => {
  const ID = "0f6c1a52-1b8e-4d2b-9a54-6c2d3f4e5a6b";
  function profile() { const config = temp(), dir = join(config, "projects", "-repo"); mkdirSync(dir, { recursive: true }); return { config, dir }; }
  it("finds a transcript larger than Doan's own history bound", () => {
    const { config, dir } = profile();
    const fd = openSync(join(dir, `${ID}.jsonl`), "w"); try { ftruncateSync(fd, 257 * 1024 * 1024); } finally { closeSync(fd); }
    expect(claudeSessionExists(config, ID)).toBe(true);
  });
  it("finds a transcript with bytes that are not UTF-8", () => {
    const { config, dir } = profile();
    writeFileSync(join(dir, `${ID}.jsonl`), Buffer.from([0x7b, 0xff, 0xfe, 0x7d, 0x0a]));
    expect(claudeSessionExists(config, ID)).toBe(true);
  });
  it("finds no session without its transcript, or behind a link, and never waits on a FIFO", async () => {
    const { config, dir } = profile();
    expect(claudeSessionExists(config, ID)).toBe(false);
    const elsewhere = join(temp(), "t.jsonl"); writeFileSync(elsewhere, "{}\n");
    symlinkSync(elsewhere, join(dir, `${ID}.jsonl`));
    expect(claudeSessionExists(config, ID)).toBe(false);
    rmSync(join(dir, `${ID}.jsonl`));
    const read = await withFifo(join(dir, `${ID}.jsonl`), () => claudeSessionExists(config, ID));
    expect(read.value).toBe(false);
    expect(read.ms).toBeLessThan(PROMPT_MS);
  });  // Finder and other tools leave plain files beside the project directories, in any listing order.
  it("skips plain files in projects/ but never follows a linked project directory", () => {
    const { config, dir } = profile();
    for (const name of [".DS_Store", "!", "0", "A", "_", "a", "~", "-", "-a"]) writeFileSync(join(config, "projects", name), "");
    writeFileSync(join(dir, `${ID}.jsonl`), "{}\n");
    expect(claudeSessionExists(config, ID)).toBe(true);
    rmSync(join(dir, `${ID}.jsonl`));
    const elsewhere = temp(); writeFileSync(join(elsewhere, `${ID}.jsonl`), "{}\n");
    symlinkSync(elsewhere, join(config, "projects", "linked"));
    expect(claudeSessionExists(config, ID)).toBe(false);
  });
});
