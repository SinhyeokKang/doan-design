import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { doanOwner } from "./owner.fixture";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { acpPermission, acpPromptDone, initialAcp, normalizeAcp, AcpConnection } from "./acp";
import { openAcp, stderrTail } from "./acpRunner";
import { OwnedGroup } from "./process";
import { createAccountPrepare } from "./prepare";
import type { AuthState } from "../agentAuth/types";
import { ANTIGRAVITY_APP_TOKENS_REL, ANTIGRAVITY_PROFILE_CONFIG_REL, ANTIGRAVITY_PROFILE_TOKENS_REL, ANTIGRAVITY_USER_CONFIG_REL, syncAntigravityMcpProfile } from "../mcpConnectors/antigravityConfig";
import { createPreferencesStore } from "../preferences";
import { McpService } from "../mcpConnectors/service";
import { ConnectorStore } from "../mcpConnectors/store";
import { listModels } from "./runners";
import { ConversationService } from "./service";
import { ConversationStore } from "./store";
import { MAX_IMAGE_BYTES } from "../attachments";
import type { Prepared } from "./service";
import type { EventPayload } from "./types";
import grok from "./fixtures/acp-grok.json";
import copilot from "./fixtures/acp-copilot.json";
import antigravity from "./fixtures/acp-antigravity.json";
import grokMcp from "./fixtures/acp-grok-mcp-permission.json";

// An attachment read held open by a test, to stop a send while it prepares its prompt.
const reads = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined }));
vi.mock("node:fs/promises", async original => {
  const real = await original<typeof import("node:fs/promises")>();
  return { ...real, open: async (...args: Parameters<typeof real.open>) => { await reads.gate; return real.open(...args); } };
});
const SERVER = join(__dirname, "fixtures", "fake-acp-server.cjs");
const SESSION = grok.sessionNew.sessionId;
const SESSION_OF = { copilot: copilot.turn[0]!.params!.sessionId };
// Folders a test made, removed when it ends: a fake server only writes when the test sends it a line.
const made: string[] = [];
function temp(prefix: string): string { const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix))); made.push(dir); return dir; }
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const CWD = realpathSync(mkdtempSync(join(tmpdir(), "doan-acp-")));
afterAll(() => rmSync(CWD, { recursive: true, force: true }));
function input(provider: "grok" | "copilot", over: Partial<Prepared> = {}, mode = ""): Prepared {
  return { runtime: provider, owner: doanOwner(provider), command: process.execPath, args: [SERVER, join(__dirname, "fixtures", `acp-${provider}.json`)], cwd: CWD, configDir: "/profile",
    env: { PATH: process.env.PATH ?? "", FAKE_ACP: mode }, ...over };
}
async function open(provider: "grok" | "copilot", answer: "allow" | "deny" | null, over: Partial<Prepared> = {}, mode = "") {
  const events: EventPayload[] = []; const exited = vi.fn(); let stop: (() => Promise<void>) | undefined;
  let runner: Awaited<ReturnType<typeof openAcp>> | undefined;
  const emit = (event: EventPayload) => {
    events.push(event);
    if (event.type === "permission.request" && answer) queueMicrotask(() => runner?.answer(event.requestId, answer));
  };
  runner = await openAcp(input(provider, over, mode), emit, exited, s => { stop = s; });
  return { runner, events, exited, stop: () => stop?.() };
}

it("streams a Grok turn, responds to permissions and skips the blocking question", async () => {
  const log = logFile();
  const { runner, events, exited } = await open("grok", "allow", { env: { FAKE_ACP_LOG: log } });
  expect(runner.sessionId).toBe(SESSION);
  await runner.send("hi", "turn-1");
  const request = events.filter(e => e.type === "permission.request").at(-1);
  expect(request).toMatchObject({ tool: "execute", options: [{ id: "allow", kind: "allow" }, { id: "always", kind: "allowAlways" }, { id: "deny", kind: "deny" }] });
  expect(events.filter(e => e.type === "activity")).toEqual([
    { type: "activity", kind: "edit", path: "/repo/hello.txt", insideDesign: false, summary: "search_replace", callId: "edit-1" },
    { type: "activity", kind: "command", summary: "Running a command" }]);
  expect(events).toContainEqual({ type: "permission.resolved", requestId: (request as { requestId: string }).requestId, optionId: "allow" });
  expect(events.at(-1)).toEqual({ type: "turn.done" });
  const done = events.filter(e => e.type === "message.done").map(e => (e as { text: string }).text).join("");
  expect(done).toContain("OK");
  expect(logged(log)).toContainEqual({ jsonrpc: "2.0", id: "question", result: { outcome: "cancelled" } });
  expect(events.some(e => e.type === "question.request")).toBe(false);
  await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
});

// Only a Copilot run records lines from a completed edit's diff: Antigravity's diff is the proposal it asks about, and
// Grok's was never shown to be the applied change. The odd texts give +2 -1.
it.each([["copilot", true], ["grok", false], ["antigravity", false]] as const)("records edit lines from a completed diff for a %s run: %s", async (runtime, counts) => {
  const { runner, events, exited } = await open("grok", "allow", { runtime });
  await runner.send("hi", "turn-1");
  expect(events.at(-1)).toEqual({ type: "turn.done" });
  const results = events.filter(e => e.type === "activity.result");
  if (counts) expect(results).toEqual([{ type: "activity.result", callId: "edit-1", path: "/repo/hello.txt", lines: { added: 2, removed: 1 } }]);
  else expect(results).toEqual([]);
  await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
});

it("reports a denied Copilot edit as no activity and still completes the turn", async () => {
  let answered = 0;
  const events: EventPayload[] = []; const exited = vi.fn();
  let runner: Awaited<ReturnType<typeof openAcp>> | undefined;
  runner = await openAcp(input("copilot"), event => {
    events.push(event);
    if (event.type === "permission.request") { const option = answered++ === 0 ? "allow" : "deny"; setTimeout(() => runner?.answer(event.requestId, option), 5); }
  }, exited, () => {});
  await runner.send("hi", "turn-1");
  expect(events.filter(e => e.type === "permission.resolved").map(e => (e as { optionId: string }).optionId)).toEqual(["allow", "deny"]);
  expect(events.filter(e => e.type === "activity")).toEqual([{ type: "activity", kind: "command", summary: "Running a command" }]);
  expect(events.at(-1)).toEqual({ type: "turn.done" });
});

it("resumes with session/load without replaying stored history as new events, and confirms the account after a completed prompt", async () => {
  const confirm = vi.fn();
  const events: EventPayload[] = [];
  const runner = await openAcp(input("grok", { sessionId: SESSION, confirm }), e => { events.push(e); if (e.type === "permission.request") queueMicrotask(() => runner.answer(e.requestId, "allow")); }, () => {}, () => {});
  expect(events).toEqual([]);
  expect(runner.sessionId).toBe(SESSION);
  await openAcp(input("grok", { sessionId: "missing-session" }), () => {}, () => {}, () => {}).then(() => { throw new Error("opened"); }, error => expect(error.message).toBe("session_unavailable"));
  await runner.send("again", "turn-2");
  expect(confirm).toHaveBeenCalledOnce();
});

// Only a prompt the provider actually ran proves the login; a cancel can answer before any model request.
it.each([["end_turn", true], ["max_tokens", true], ["max_turn_requests", true], ["refusal", true], ["cancelled", false], ["", false]])(
  "confirms the account only after a prompt that stopped with %j", async (reason, confirmed) => {
    const confirm = vi.fn();
    const { runner } = await open("copilot", null, { confirm }, `stop:${reason}`);
    await runner.send("hi", "turn-1");
    expect(confirm).toHaveBeenCalledTimes(confirmed ? 1 : 0);
  });
it("does not confirm the account after an interrupted prompt", async () => {
  const confirm = vi.fn();
  const { runner } = await open("copilot", null, { confirm }, "hang");
  const sent = runner.send("hi", "turn-1");
  await new Promise(resolve => setTimeout(resolve, 50));
  await runner.stop(); await sent;
  expect(confirm).not.toHaveBeenCalled();
});

it("interrupts with session/cancel and expires a pending permission so a late answer is refused", async () => {
  const { runner, events } = await open("grok", null);
  const sent = runner.send("hi", "turn-1");
  await vi.waitFor(() => expect(events.some(e => e.type === "permission.request")).toBe(true));
  const request = events.find(e => e.type === "permission.request") as { requestId: string };
  await runner.stop();
  await sent;
  expect(events).toContainEqual({ type: "permission.resolved", requestId: request.requestId, optionId: "expired" });
  expect(events.filter(e => e.type === "permission.request")).toEqual([request]);
  expect(events.at(-1)).toEqual({ type: "interrupted", reason: "user" });
  expect(runner.answer(request.requestId, "allow")).toBe(false);
});

// F-PRV-6: a provider that ends its own shell on the cancel orphans the shell's children, which only a tree read before
// the cancel still links to the server (Windows; elsewhere the read is a no-op).
it("reads the process tree before it sends session/cancel", async () => {
  const log = logFile();
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const read = vi.spyOn(OwnedGroup.prototype, "readTree").mockImplementation(() => gate);
  try {
    const { runner } = await open("copilot", null, { env: { PATH: process.env.PATH ?? "", FAKE_ACP: "hang", FAKE_ACP_LOG: log } });
    const sent = runner.send("hi", "turn-1");
    await vi.waitFor(() => expect(logged(log).map(r => r.method)).toContain("session/prompt"));
    const stopped = runner.stop();
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(logged(log).map(r => r.method)).not.toContain("session/cancel");
    release(); await stopped; await sent;
    expect(logged(log).map(r => r.method)).toContain("session/cancel");
  } finally { release(); read.mockRestore(); }
});

it("ends a prompt the server never answers once it acknowledges session/cancel", async () => {
  const { runner, events } = await open("copilot", null, {}, "hang");
  const sent = runner.send("hi", "turn-1");
  await new Promise(resolve => setTimeout(resolve, 50));
  await runner.stop(); await sent;
  expect(events.at(-1)).toEqual({ type: "interrupted", reason: "user" });
});

// Antigravity runs a tool command in a process group of its own, which a signal to the server's group never reaches.
it("ends a tool command the server runs in its own process group when the turn is stopped", async () => {
  const pidFile = join(temp("doan-acp-tool-"), "tool.pid");
  const { runner } = await open("copilot", null, { env: { PATH: process.env.PATH ?? "", FAKE_ACP: "", FAKE_ACP_TOOL_PID: pidFile } });
  const sent = runner.send("hi", "turn-1");
  let tool = 0;
  await vi.waitFor(() => { tool = Number(readFileSync(pidFile, "utf8")); expect(tool).toBeGreaterThan(0); });
  const alive = () => { try { process.kill(tool, 0); return true; } catch { return false; } };
  try {
    await runner.stop(); await sent;
    await vi.waitFor(() => expect(alive()).toBe(false), { timeout: 3000 });
  } finally { if (alive()) process.kill(tool, "SIGKILL"); }
});

it("refuses to open when the agent does not offer the needed authenticate method", async () => {
  await expect(openAcp(input("copilot", { authenticate: "grok.com" }), () => {}, () => {}, () => {})).rejects.toThrow("runtime_unsupported");
});

it("offers only the options the agent sent and prefers a one-time deny", () => {
  const params = (options: { optionId: string; kind: string }[]) => ({ sessionId: "s", toolCall: { title: "Edit a.html", kind: "edit" }, options });
  expect(acpPermission(params([{ optionId: "a", kind: "allow_once" }, { optionId: "r", kind: "reject_always" }, { optionId: "o", kind: "reject_once" }]), "id", "/repo")?.choices)
    .toEqual([{ optionId: "a", option: { id: "allow", label: "Allow", kind: "allow" } }, { optionId: "o", option: { id: "deny", label: "Deny", kind: "deny" } }]);
  expect(acpPermission(params([{ optionId: "r", kind: "reject_once" }]), "id", "/repo")).toBeNull();
  expect(acpPermission({ options: "x" }, "id", "/repo")).toBeNull();
});

it("marks canvas edits as inside the design and splits messages around tool calls", () => {
  let state = initialAcp("t");
  const events: EventPayload[] = [];
  for (const update of [
    { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Drafting" } },
    { sessionUpdate: "tool_call", toolCallId: "c1", kind: "edit", title: "Write", status: "pending" },
    { sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed", locations: [{ path: ".doan/canvases/hero.html" }] },
    { sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed" },
    { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hidden" } },
    { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done" } },
  ]) { const result = normalizeAcp(state, update, "/repo"); state = result.state; events.push(...result.events); }
  const result = acpPromptDone(state, { stopReason: "end_turn" }); events.push(...result.events);
  expect(events).toEqual([
    { type: "message.delta", messageId: "t:0", text: "Drafting" }, { type: "message.done", messageId: "t:0", text: "Drafting" },
    { type: "activity", kind: "edit", path: ".doan/canvases/hero.html", insideDesign: true, summary: "Write", callId: "c1" },
    { type: "message.delta", messageId: "t:1", text: "Done" }, { type: "message.done", messageId: "t:1", text: "Done" }, { type: "turn.done" }]);
  expect(acpPromptDone(initialAcp("t"), { stopReason: "cancelled" }).events).toEqual([{ type: "interrupted", reason: "user" }]);
});

it("takes a tool call's path from a later update, such as the permission request's rawInput.fileName", () => {
  let state = initialAcp("t");
  for (const update of [{ sessionUpdate: "tool_call", toolCallId: "p", kind: "edit", title: "apply_patch", status: "pending", rawInput: "*** Begin Patch" },
    { sessionUpdate: "tool_call_update", toolCallId: "p", status: "pending", title: "Create file", rawInput: { fileName: "/repo/.doan/canvases/a.html" } }]) state = normalizeAcp(state, update, "/repo").state;
  expect(normalizeAcp(state, { sessionUpdate: "tool_call_update", toolCallId: "p", status: "completed" }, "/repo").events)
    .toEqual([{ type: "activity", kind: "edit", path: "/repo/.doan/canvases/a.html", insideDesign: true, summary: "Create file", callId: "p" }]);
});

it.each([
  [".doan/ds/button.html", true],
  ["/repo/.doan/ds/forms/input.html", true],
  [".doan/dsx/a.html", false],
  [".doan/assets/a.css", false],
])("marks %s as inside the design: %s", (path, inside) => {
  let state = initialAcp("t");
  state = normalizeAcp(state, { sessionUpdate: "tool_call", toolCallId: "c", kind: "edit", title: "Write", status: "pending", locations: [{ path }] }, "/repo").state;
  expect(normalizeAcp(state, { sessionUpdate: "tool_call_update", toolCallId: "c", status: "completed" }, "/repo").events)
    .toEqual([{ type: "activity", kind: "edit", path, insideDesign: inside, summary: "Write", callId: "c" }]);
});

it("falls back to the path or a short phrase, not the raw ACP kind, when a tool call has no title", () => {
  let state = initialAcp("t");
  const events: EventPayload[] = [];
  for (const update of [
    { sessionUpdate: "tool_call", toolCallId: "e", kind: "edit", status: "completed", locations: [{ path: "/repo/.doan/canvases/a.html" }] },
    { sessionUpdate: "tool_call", toolCallId: "x", kind: "execute", status: "completed" },
    { sessionUpdate: "tool_call", toolCallId: "o", kind: "fetch", status: "completed" },
  ]) { const result = normalizeAcp(state, update, "/repo"); state = result.state; events.push(...result.events); }
  expect(events.map(e => e.type === "activity" ? e.summary : "")).toEqual([".doan/canvases/a.html", "Running a command", "Using a tool"]);
  const secret = normalizeAcp(initialAcp("s"), { sessionUpdate: "tool_call", toolCallId: "s", kind: "execute", title: "`API_TOKEN=SYNTH_ENV_SECRET curl https://u:SYNTH_URL_PASSWORD@example.invalid`", rawInput: { command: "SYNTH_HEREDOC_SECRET" }, status: "completed" }, "/repo").events;
  expect(secret).toEqual([{ type: "activity", kind: "command", summary: "Running a command" }]);
  expect(JSON.stringify(secret)).not.toMatch(/SYNTH_/);
  const terminal = normalizeAcp(initialAcp("s"), { sessionUpdate: "tool_call", toolCallId: "term", kind: "terminal", title: "API_TOKEN=SYNTH_ENV_SECRET curl https://example.invalid", description: "SYNTH_BEARER_SECRET", rawInput: { command: "SYNTH_HEREDOC_SECRET" }, status: "completed" }, "/repo").events;
  expect(terminal).toEqual([{ type: "activity", kind: "command", summary: "Running a command" }]);
  expect(JSON.stringify(terminal)).not.toMatch(/SYNTH_/);
  const ask = (toolCall: Record<string, unknown>) => acpPermission({ options: [{ optionId: "a", kind: "allow_once" }], toolCall }, "id", "/repo")?.event.summary;
  expect(ask({ kind: "edit" })).toBe("Editing files");
  expect(ask({ kind: "execute", title: "Run `ls`" })).toBe("Run `ls`");
  expect(ask({})).toBe("Using a tool");
});

// The card leads with what will run: the command or the paths the request names, with the tool call's title as the
// reason when it says something else (Copilot's titles are fixed phrases; Cursor's title is the command itself).
it("shows an ACP request's command and paths before its title, and marks a cut command", () => {
  const ask = (toolCall: Record<string, unknown>) => acpPermission({ options: [{ optionId: "a", kind: "allow_once" }], toolCall }, "id", "/repo")?.event;
  expect(ask({ kind: "execute", title: "Run the requested shell command", rawInput: { command: "npm test", commands: ["npm test"] } }))
    .toMatchObject({ summary: "npm test", reason: "Run the requested shell command" });
  expect(ask({ kind: "execute", title: "Run", rawInput: { commands: ["a", "b"] } })?.summary).toBe("a\nb");
  expect(ask({ kind: "edit", title: "Create file", rawInput: { fileName: "/repo/hello.txt" }, locations: [{ path: "/repo/hello.txt" }] }))
    .toMatchObject({ summary: "hello.txt", reason: "Create file" });
  expect(ask({ kind: "edit", title: "Edit", locations: [{ path: "/repo/a.txt" }, { path: "/elsewhere/b.txt" }, { path: "/repo/a.txt" }] })?.summary).toBe("a.txt, /elsewhere/b.txt");
  const cursor = ask({ kind: "execute", title: "`command -v doan`" });
  expect(cursor?.summary).toBe("`command -v doan`");
  expect(cursor && "reason" in cursor).toBe(false);
  expect(ask({ kind: "execute", title: "ls", rawInput: { command: "ls" } })).not.toHaveProperty("reason");
  expect(ask({ kind: "execute", title: "Run", rawInput: { command: "y".repeat(9000) } })?.summary).toBe(`${"y".repeat(8191)}…`);
  expect(ask({ kind: "execute", title: "Run⁦", rawInput: { command: "ls ‮x" } })).toMatchObject({ summary: "ls <U+202E>x", reason: "Run<U+2066>" });
});

// Doan cannot see what an ACP agent keeps for "always", so the choice says the agent decides it.
it("says an ACP Always allow choice is saved by the agent, which decides what it covers", () => {
  const always = (options: Record<string, unknown>[]) => acpPermission({ options, toolCall: { kind: "execute", rawInput: { command: "ls" } } }, "id", "/repo")?.event.options.find(o => o.id === "always");
  expect(always([{ optionId: "a", kind: "allow_once" }, { optionId: "w", name: "Always allow ls", kind: "allow_always" }]))
    .toEqual({ id: "always", label: "Always allow", kind: "allowAlways", detail: "The agent saves this choice as “Always allow ls” and decides what it covers." });
  expect(always([{ optionId: "w", kind: "allow_always" }])?.detail).toBe("The agent saves this choice and decides what it covers.");
  expect(always([{ optionId: "w", name: "x”. It covers one call. “y", kind: "allow_always" }])?.detail)
    .toBe("The agent saves this choice as “x<U+201D>. It covers one call. <U+201C>y” and decides what it covers.");
});

it("fails the connection on output that is not JSON-RPC and rejects every pending request", async () => {
  const failures: string[] = [];
  const connection = new AcpConnection(() => {}, () => {}, () => {}, detail => failures.push(detail));
  const pending = connection.request("initialize", {});
  connection.receive("not json\n");
  await expect(pending).rejects.toThrow("process_exited");
  expect(failures).toEqual(["ACP output is not JSON"]);
});

async function handshake(provider: "grok" | "copilot", over: Partial<Prepared>, mode: string) {
  const order: string[] = [];
  const incompatible = vi.fn(() => { order.push("recorded"); }), compatible = vi.fn(() => { order.push("cleared"); });
  const opened = await openAcp(input(provider, { incompatible, compatible, ...over }, mode), () => {}, () => {}, () => {})
    .then(runner => runner, (error: unknown) => { order.push("refused"); return error as Error; });
  if (!(opened instanceof Error)) await opened.close();
  return { opened, order };
}
it.each([
  ["a Grok initialize with another protocol version", "grok", {}, "protocol:2", "runtime_unsupported"],
  ["a Copilot initialize without the needed auth method", "copilot", { authenticate: "grok.com" }, "", "runtime_unsupported"],
  ["a Grok session/new reply without a session ID", "grok", {}, "no-session", "session_unavailable"],
] as const)("records a new ACP session's installed version as incompatible on %s before refusing with the unchanged code", async (_label, provider, over, mode, code) => {
  const h = await handshake(provider, over, mode);
  expect((h.opened as Error).message).toBe(code); expect(h.order).toEqual(["recorded", "refused"]);
});
it("clears an ACP record once a new session's session/new passes, or a resume's initialize offers loadSession", async () => {
  expect((await handshake("copilot", {}, "")).order).toEqual(["cleared"]);
  expect((await handshake("grok", { sessionId: SESSION }, "")).order).toEqual(["cleared"]);
});
it("never records an ACP resume or a server exit at initialize", async () => {
  expect((await handshake("grok", { sessionId: SESSION }, "protocol:2")).order).toEqual(["refused"]);
  const exited = await handshake("grok", {}, "exit-init");
  expect((exited.opened as Error).message).toBe("process_exited"); expect(exited.order).toEqual(["refused"]);
});
// agy is the person's own CLI now, judged like the others.
it("records an agy whose initialize doan cannot read", async () => {
  const antigravity = await handshake("grok", { runtime: "antigravity" }, "protocol:2");
  expect((antigravity.opened as Error).message).toBe("runtime_unsupported"); expect(antigravity.order).toEqual(["recorded", "refused"]);
});

// A server that exits before initialize answers leaves only process_exited; its stderr can name the cause,
// so main logs a bounded, redacted tail of it.
const EPERM = "Error: EPERM: operation not permitted, mkdir '/u/agent-auth/profiles/grok/.grok/sessions/workspace'";
it("logs a redacted stderr tail when an ACP server exits before it is ready, and nothing for another refusal", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const env = { PATH: process.env.PATH ?? "", FAKE_ACP: "exit-init", FAKE_ACP_STDERR: `starting\nAuthorization: Bearer abc.def-ghi\n${EPERM}\n` };
    await expect(openAcp(input("grok", { env }), () => {}, () => {}, () => {})).rejects.toThrow(/^process_exited$/);
    expect(log).toHaveBeenCalledOnce();
    const line = String(log.mock.calls[0]![0]);
    expect(line).toContain("doan: grok ACP server exited before it was ready");
    expect(line).toContain(EPERM);
    expect(line).not.toContain("abc.def-ghi");
    log.mockClear();
    await expect(openAcp(input("grok", {}, "protocol:2"), () => {}, () => {}, () => {})).rejects.toThrow(/^runtime_unsupported$/);
    expect(log).not.toHaveBeenCalled();
  } finally { log.mockRestore(); }
});
describe("stderrTail", () => {
  it("redacts a crafted 16 KB stderr line in linear time", () => {
    for (const line of ["token".repeat(500), "token".repeat(3_276), "a".repeat(16_384), "tokenx ".repeat(2_340), `${"x".repeat(16_000)}token=abc`, "\"token\"".repeat(2_000)]) {
      const began = performance.now();
      stderrTail(line);
      expect(performance.now() - began, line.slice(0, 12)).toBeLessThan(500);
    }
    expect(stderrTail(`a"token=1 xapi_key: 'v' ${"token".repeat(3)}"=2 foo=secret=3`)).toBe(`a"token="[redacted]" xapi_key: "[redacted]" ${"token".repeat(3)}"="[redacted]" foo=secret="[redacted]"`);
  });
  it("keeps a short stderr as it is, without its trailing newline", () => {
    expect(stderrTail(`${EPERM}\n`)).toBe(EPERM);
    const app = "Error: EPERM: operation not permitted, mkdir '/Users/ada/Library/Application Support/doan/agent-auth/profiles/grok/.grok/sessions/workspace'";
    expect(stderrTail(app)).toBe(app);
    expect(stderrTail("")).toBe("");
    expect(stderrTail("\n \n")).toBe("");
  });
  it("keeps only the last lines, each and all of them bounded", () => {
    const tail = stderrTail(Array.from({ length: 40 }, (_, i) => `line ${i} ${"x".repeat(500)}`).join("\n"));
    const lines = tail.split("\n");
    expect(lines.length).toBeLessThanOrEqual(6);
    expect(lines.at(-1)!.startsWith("line 39 ")).toBe(true);
    expect(lines.every(l => l.length <= 300)).toBe(true);
    expect(tail.length).toBeLessThanOrEqual(1000);
  });
  it("redacts tokens, credentials and URL queries, and drops control characters", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhZGEifQ.c2lnbmF0dXJl";
    const tail = stderrTail([
      `{"accessToken": "${jwt}", "refreshToken": "r-secret-1"}`,
      "Authorization: Bearer abc.def-ghi",
      "GET https://api2.cursor.sh/auth/poll?uuid=1234&verifier=v-secret-2#frag failed",
      "api_key=k-secret-3 password: p-secret-4",
      "{'access_token': 'ya29.short-secret-5', 'expires_in': 3599}",
      `opaque ${"Ab9_".repeat(12)} end`,
      "\u001b[31mred\u001b[0m\u0007",
    ].join("\n"));
    for (const secret of [jwt, "r-secret-1", "abc.def-ghi", "uuid=1234", "v-secret-2", "k-secret-3", "p-secret-4", "short-secret-5", "Ab9_Ab9_Ab9_"]) expect(tail).not.toContain(secret);
    expect(tail).toContain("https://api2.cursor.sh/auth/poll");
    expect(tail).toContain("[redacted]");
    expect(tail).toContain("red");
    expect(/[\u0000-\u0008\u000b-\u001f\u007f]/.test(tail)).toBe(false);
  });
});

// ACP model lists from session/new, the chosen model after every open, and Antigravity's image blocks.
const MODELS = { currentModelId: "gemini-3.8-flash-high", availableModels: [{ modelId: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)" }, { modelId: "gemini-3.8-flash-low", name: "Gemini 3.8 Flash (Low)" }] };
function logged(log: string): { method?: string; params?: Record<string, unknown> }[] {
  return readFileSync(log, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as { method?: string; params?: Record<string, unknown> });
}
function logFile(): string { return join(temp("doan-acp-log-"), "log.jsonl"); }
it("lists Grok's model, reasoning levels and supported modes without sending a prompt", async () => {
  const log = logFile(), release = vi.fn();
  const models = await listModels(input("grok", { env: { FAKE_ACP_LOG: log } }), release, () => {});
  expect(models).toEqual({ models: [{ id: "grok-4.7", label: "Grok 4.7", default: true, efforts: ["xhigh", "high", "medium", "low"], defaultEffort: "high" }],
    modes: { available: ["default", "plan"], allowAll: false } });
  expect(logged(log).map(r => r.method)).toEqual(["initialize", "session/new", "session/set_config_option"]);
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
});
it("lets Grok refuse an empty profile without starting a sign-in during ACP open", async () => {
  const log = logFile();
  const env = { FAKE_ACP: "auth-required", FAKE_ACP_LOG: log };
  const incompatible = vi.fn();
  await expect(openAcp(input("grok", { env, incompatible }), () => {}, () => {}, () => {})).rejects.toThrow(/^not_logged_in$/);
  expect(logged(log).map(r => r.method)).toEqual(["initialize", "session/new"]);
  expect(incompatible).not.toHaveBeenCalled();
});
it("keeps a Grok turn with no saved session distinct from a rate limit", async () => {
  const { runner, events } = await open("grok", null, {}, "stop:end_turn");
  await runner.send("hi", "turn");
  expect(events.at(-1)).toEqual({ type: "turn.done" });
  await expect(openAcp(input("grok", { sessionId: "missing-session" }), () => {}, () => {}, () => {})).rejects.toThrow(/^session_unavailable$/);
});
it("keeps the denied Grok edit card and reports the prompt cancellation as provider failure", async () => {
  const { runner, events, exited } = await open("grok", "deny", {}, "grok-cancel-on-deny");
  await runner.send("hi", "turn");
  const request = events.find(e => e.type === "permission.request");
  expect(request).toMatchObject({ tool: "edit", summary: expect.stringContaining("hello.txt") });
  expect(events).toContainEqual({ type: "permission.resolved", requestId: request?.requestId, optionId: "deny" });
  expect(events.some(e => e.type === "activity")).toBe(false);
  expect(events.at(-1)).toMatchObject({ type: "turn.failed", code: "unknown" });
  await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
});

it("sets the chosen model after session/new and again after session/load, before the prompt", async () => {
  const log = logFile();
  const model = "test-alternate";
  const models = { ...grok.sessionNew.models, availableModels: [...grok.sessionNew.models.availableModels, { modelId: model, name: "Test alternate" }] };
  const env = { PATH: process.env.PATH ?? "", FAKE_ACP: "stop:end_turn", FAKE_ACP_LOG: log, FAKE_ACP_MODELS: JSON.stringify(models) };
  for (const over of [{}, { sessionId: SESSION }]) {
    const runner = await openAcp(input("grok", { env, model, ...over }), () => {}, () => {}, () => {});
    await runner.send("hi", "turn");
  }
  const requests = logged(log).filter(r => r.method && ["session/new", "session/load", "session/set_config_option", "session/prompt"].includes(r.method) && r.params?.configId !== "mode");
  expect(requests.map(r => r.method)).toEqual(["session/new", "session/set_config_option", "session/prompt", "session/load", "session/set_config_option", "session/prompt"]);
  for (const set of requests.filter(r => r.method === "session/set_config_option")) expect(set.params).toEqual({ sessionId: SESSION, configId: "model", value: model });
  // Without a choice the provider's default stands.
  const plain = logFile();
  await (await openAcp(input("grok", { env: { ...env, FAKE_ACP_LOG: plain } }), () => {}, () => {}, () => {})).send("hi", "turn");
  expect(logged(plain).some(r => r.params?.configId === "model")).toBe(false);
});
it("adds verified images up to 50 MB as ACP image blocks for Antigravity only", async () => {
  const dir = temp("doan-acp-images-");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const small = join(dir, "small.png"), big = join(dir, "big.png"), changed = join(dir, "changed.png"), text = join(dir, "notes.txt");
  writeFileSync(small, png); writeFileSync(big, png); truncateSync(big, MAX_IMAGE_BYTES + 1); writeFileSync(changed, "no longer an image"); writeFileSync(text, "hello");
  const attachments = [
    { name: "small.png", size: png.length, kind: "image" as const, path: small }, { name: "big.png", size: MAX_IMAGE_BYTES + 1, kind: "image" as const, path: big },
    { name: "changed.png", size: 3, kind: "image" as const, path: changed }, { name: "notes.txt", size: 5, kind: "file" as const, path: text },
    // A folder goes by path alone, even one named like an image.
    { name: "folder.png", kind: "directory" as const, path: dir }];
  const prompts: Record<string, unknown[]> = {};
  for (const runtime of ["antigravity", "grok"] as const) {
    const log = logFile();
    const runner = await openAcp({ ...input("grok", { env: { PATH: process.env.PATH ?? "", FAKE_ACP: "stop:end_turn", FAKE_ACP_LOG: log } }), runtime }, () => {}, () => {}, () => {});
    await runner.send("hi", "turn", attachments);
    prompts[runtime] = logged(log).find(r => r.method === "session/prompt")!.params!.prompt as unknown[];
  }
  expect(prompts.antigravity).toEqual([{ type: "text", text: "hi" }, { type: "image", mimeType: "image/png", data: png.toString("base64") }]);
  expect(prompts.grok).toEqual([{ type: "text", text: "hi" }]);
});
it.each(["stop", "close"] as const)("sends no prompt after a %s that lands while Antigravity attachments are read", async how => {
  const dir = temp("doan-acp-images-"), small = join(dir, "a.png");
  writeFileSync(small, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]));
  const log = logFile(), events: EventPayload[] = [];
  const runner = await openAcp({ ...input("grok", { env: { PATH: process.env.PATH ?? "", FAKE_ACP: "stop:end_turn", FAKE_ACP_LOG: log } }), runtime: "antigravity" }, e => events.push(e), () => {}, () => {});
  let release!: () => void; reads.gate = new Promise(resolve => { release = resolve; });
  try {
    const sent = runner.send("hi", "turn-1", [{ name: "a.png", size: 9, kind: "image", path: small }]);
    const stopped = runner[how]();
    release(); await sent; await stopped;
  } finally { release(); reads.gate = undefined; }
  expect(logged(log).map(r => r.method)).not.toContain("session/prompt");
  expect(logged(log).map(r => r.method)).not.toContain("session/cancel");
  expect(events.at(-1)).toEqual({ type: "interrupted", reason: how === "stop" ? "user" : "appQuit" });
});
it("sends no image block to an Antigravity server that does not take images", async () => {
  const dir = temp("doan-acp-images-"), small = join(dir, "a.png");
  writeFileSync(small, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const log = logFile();
  // Copilot's recorded initialize has promptCapabilities.image true too, so only a server without it is synthetic here.
  const runner = await openAcp({ ...input("copilot", { env: { PATH: process.env.PATH ?? "", FAKE_ACP: "stop:end_turn", FAKE_ACP_LOG: log, FAKE_ACP_NO_IMAGE: "1" } }), runtime: "antigravity" }, () => {}, () => {}, () => {});
  await runner.send("hi", "turn", [{ name: "a.png", size: 8, kind: "image", path: small }]);
  expect(logged(log).find(r => r.method === "session/prompt")!.params!.prompt).toEqual([{ type: "text", text: "hi" }]);
});
it("does not set a model the opened session already runs", async () => {
  const log = logFile();
  const runner = await openAcp(input("grok", { env: { PATH: process.env.PATH ?? "", FAKE_ACP: "stop:end_turn", FAKE_ACP_LOG: log, FAKE_ACP_MODELS: JSON.stringify(MODELS) }, model: MODELS.currentModelId }), () => {}, () => {}, () => {});
  await runner.send("hi", "turn");
  expect(logged(log).some(r => r.params?.configId === "model")).toBe(false);
});
it.each(["quit", "stopRuns"] as const)("stops a real ACP model-list read hanging in its handshake on %s and frees the lease after the server is gone", async how => {
  const dir = temp("doan-acp-listing-"), log = logFile();
  const release = vi.fn(async () => {});
  const service = new ConversationService(new ConversationStore(dir), async () => ({ ...input("grok", { env: { PATH: process.env.PATH ?? "", FAKE_ACP: "hang-init", FAKE_ACP_LOG: log } }), release }), vi.fn(), () => {});
  // Settled as soon as the stop ends the handshake, while quit still waits for the group.
  const reading = service.readListing(await service.prepareListing(CWD, "grok"), listModels).then(() => null, (error: Error) => error);
  await vi.waitFor(() => expect(logged(log).map(r => r.method)).toContain("initialize"), { timeout: 5000 });
  await (how === "quit" ? service.quit() : service.stopRuns("grok"));
  expect(await reading).toBeInstanceOf(Error);
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
});

// The chosen mode set after every open by the mapping table, Default included.
const COPILOT_MODE = "https://agentclientprotocol.com/protocol/session-modes#";
const grokModes = (current: string) => ({ modes: { currentModeId: current, availableModes: ["default", "plan", "acceptEdits", "bypassPermissions"].map(id => ({ id, name: id })) } });
const copilotModes = (mode: string, allowAll: string) => ({
  modes: { currentModeId: `${COPILOT_MODE}${mode}`, availableModes: ["agent", "plan", "autopilot"].map(id => ({ id: `${COPILOT_MODE}${id}`, name: id })) },
  configOptions: [{ type: "select", id: "mode", category: "mode", currentValue: `${COPILOT_MODE}${mode}`, options: [] },
    { type: "select", id: "allow_all", category: "permissions", currentValue: allowAll, options: [{ value: "on", name: "On" }, { value: "off", name: "Off" }] }],
});
async function modeRequests(provider: "grok" | "copilot", session: object, over: Partial<Prepared>) {
  const log = logFile();
  const runner = await openAcp(input(provider, { env: { PATH: process.env.PATH ?? "", FAKE_ACP: "stop:end_turn", FAKE_ACP_LOG: log, FAKE_ACP_SESSION: JSON.stringify(session) }, ...over }), () => {}, () => {}, () => {});
  await runner.send("hi", "turn");
  return logged(log).filter(r => r.method === "session/set_config_option" || r.method === "session/prompt").map(r => r.method === "session/prompt" ? "prompt" : r.params);
}
it("sets a Grok session's mode after session/new and session/load before the prompt, unless it already runs it", async () => {
  expect(await modeRequests("grok", grokModes("default"), { permissionMode: "plan" })).toEqual([{ sessionId: SESSION, configId: "mode", value: "plan" }, "prompt"]);
  expect(await modeRequests("grok", grokModes("default"), {})).toEqual(["prompt"]);
  // A session keeps its last mode across session/load, so Default is set back explicitly.
  expect(await modeRequests("grok", grokModes("plan"), { sessionId: SESSION })).toEqual([{ sessionId: SESSION, configId: "mode", value: "default" }, "prompt"]);
  expect(await modeRequests("grok", grokModes("plan"), { sessionId: SESSION, permissionMode: "plan" })).toEqual(["prompt"]);
});
it("uses measured Grok modes when version 1.0.98 omits a mode advertisement", async () => {
  expect(await modeRequests("grok", {}, { permissionMode: "plan" })).toEqual([{ sessionId: SESSION, configId: "mode", value: "plan" }, "prompt"]);
  expect(await modeRequests("grok", {}, { sessionId: SESSION, permissionMode: "bypass" })).toEqual([{ sessionId: SESSION, configId: "mode", value: "default" }, "prompt"]);
});
it("filters Grok mode options advertised by the config setter", async () => {
  const session = { configOptions: [{ id: "mode", type: "select", currentValue: "plan",
    options: ["default", "plan", "ask", "acceptEdits", "bypassPermissions"].map(value => ({ value })) }] };
  expect(await modeRequests("grok", session, { sessionId: SESSION, permissionMode: "acceptEdits" }))
    .toEqual([{ sessionId: SESSION, configId: "mode", value: "default" }, "prompt"]);
  const list = await listModels(input("grok", { env: { FAKE_ACP_SESSION: JSON.stringify(session) } }), () => {}, () => {});
  expect(list.modes).toEqual({ available: ["default", "plan"], allowAll: false });
});
it("sets the selected reasoning effort and never passes additionalDirectories to Grok", async () => {
  const log = logFile();
  const runner = await openAcp(input("grok", { env: { FAKE_ACP: "stop:end_turn", FAKE_ACP_LOG: log }, sources: [{ path: "/source" }], model: "grok-4.7", effort: "low" }), () => {}, () => {}, () => {});
  await runner.send("hi", "turn");
  expect(logged(log).find(r => r.method === "session/new")?.params).toEqual({ cwd: CWD, mcpServers: [] });
  expect(logged(log).filter(r => r.method === "session/set_config_option").map(r => r.params)).toContainEqual({ sessionId: SESSION, configId: "reasoning_effort", value: "low" });
});
it("passes every linked source directory to Antigravity once, sorted", async () => {
  const log = logFile();
  const runner = await openAcp(input("grok", { runtime: "antigravity", args: [SERVER, join(__dirname, "fixtures", "acp-antigravity.json")], env: { FAKE_ACP: "stop:end_turn", FAKE_ACP_LOG: log },
    sources: [{ name: "web", path: "/code/web" }, { name: "mobile", path: "/code/mobile" }] }), () => {}, () => {}, () => {});
  await runner.send("hi", "turn");
  expect(logged(log).find(r => r.method === "session/new")?.params).toEqual({ cwd: CWD, mcpServers: [], additionalDirectories: ["/code/mobile", "/code/web"] });
});
it("keeps the current Grok reasoning effort when only that effort was chosen", async () => {
  const log = logFile();
  const runner = await openAcp(input("grok", { env: { FAKE_ACP: "stop:end_turn", FAKE_ACP_LOG: log }, effort: "high" }), () => {}, () => {}, () => {});
  await runner.send("hi", "turn");
  expect(logged(log).some(r => r.params?.configId === "reasoning_effort")).toBe(false);
});

it("sets Copilot's mode and allow_all together, and turns allow_all off again for Default", async () => {
  expect(await modeRequests("copilot", copilotModes("agent", "off"), { permissionMode: "bypass" })).toEqual([{ sessionId: SESSION_OF.copilot, configId: "allow_all", value: "on" }, "prompt"]);
  expect(await modeRequests("copilot", copilotModes("agent", "on"), { sessionId: SESSION_OF.copilot })).toEqual([{ sessionId: SESSION_OF.copilot, configId: "allow_all", value: "off" }, "prompt"]);
  expect(await modeRequests("copilot", copilotModes("agent", "on"), { sessionId: SESSION_OF.copilot, permissionMode: "plan" })).toEqual([
    { sessionId: SESSION_OF.copilot, configId: "mode", value: `${COPILOT_MODE}plan` }, { sessionId: SESSION_OF.copilot, configId: "allow_all", value: "off" }, "prompt"]);
});
it("sets no mode when the server lists none, or lists no mode the mapping table names", async () => {
  expect(await modeRequests("copilot", {}, { permissionMode: "plan" })).toEqual(["prompt"]);
  expect(await modeRequests("grok", { modes: { currentModeId: "default", availableModes: [{ id: "default" }, { id: "bypassPermissions" }] } }, { permissionMode: "plan" })).toEqual(["prompt"]);
});
// A loaded session keeps its last, possibly wider, mode, so a mode the provider cannot take falls back to Default
// rather than leaving the session as it was.
it("sets Default when the chosen mode has no mapping for the provider", async () => {
  expect(await modeRequests("copilot", copilotModes("agent", "on"), { sessionId: SESSION_OF.copilot, permissionMode: "acceptEdits" })).toEqual([{ sessionId: SESSION_OF.copilot, configId: "allow_all", value: "off" }, "prompt"]);
  const antigravityModes = { modes: { currentModeId: "accept-edits", availableModes: ["default", "accept-edits", "auto", "plan"].map(id => ({ id, name: id })) } };
  expect(await modeRequests("copilot", antigravityModes, { runtime: "antigravity", sessionId: SESSION_OF.copilot, permissionMode: "plan" })).toEqual([{ sessionId: SESSION_OF.copilot, configId: "mode", value: "default" }, "prompt"]);
  expect(await modeRequests("grok", grokModes("plan"), { sessionId: SESSION, permissionMode: "bypass" })).toEqual([{ sessionId: SESSION, configId: "mode", value: "default" }, "prompt"]);
});
it("lists an ACP provider's modes with its models from the same session/new", async () => {
  const log = logFile();
  const env = { PATH: process.env.PATH ?? "", FAKE_ACP_MODELS: JSON.stringify(MODELS), FAKE_ACP_LOG: log, FAKE_ACP_SESSION: JSON.stringify(copilotModes("agent", "off")) };
  const list = await listModels(input("copilot", { env }), () => {}, () => {});
  expect(list.modes).toEqual({ available: ["agent", "plan", "autopilot"].map(id => `${COPILOT_MODE}${id}`), allowAll: true });
  expect(logged(log).map(r => r.method)).toEqual(["initialize", "session/new"]);
});

// agy acp 1.5.20, replayed from its recorded turn and session/new answer.
const AGY = join(__dirname, "fixtures", "acp-antigravity.json");
function agy(over: Partial<Prepared> = {}, env: Record<string, string> = {}): Prepared {
  return { ...input("copilot", { args: [SERVER, AGY], env: { PATH: process.env.PATH ?? "", FAKE_ACP_SESSION: JSON.stringify(antigravity.session), ...env }, authenticate: "oauth-personal", ...over }), runtime: "antigravity" };
}

it("shows a question agy left pending once the turn ends, and holds nothing to answer it", async () => {
  const log = logFile(), events: EventPayload[] = [];
  const runner = await openAcp(agy({}, { FAKE_ACP_LOG: log }), e => events.push(e), () => {}, () => {});
  await runner.send("hi", "turn-1");
  const question = events.find(e => e.type === "question.request") as Extract<EventPayload, { type: "question.request" }>;
  expect(question).toEqual({ type: "question.request", requestId: "turn-1:0", reply: true,
    questions: [{ id: "0", header: "", question: "Do you prefer tea or coffee?", options: [{ label: "tea" }, { label: "coffee" }], multiSelect: false, other: true }] });
  expect(events.at(-1)).toEqual({ type: "turn.done" });
  // The turn's process is gone; the answer goes as the next message (ConversationService.answerQuestion).
  expect(runner.answerQuestion?.(question.requestId, { outcome: "skipped" }) ?? "stale").toBe("stale");
  expect(events.some(e => e.type === "question.resolved" || e.type === "permission.request" || e.type === "activity")).toBe(false);
  expect(logged(log).filter(r => !r.method)).toEqual([]);
});

it("starts agy with its skip-permissions argument only for a Full access turn, in Default mode", async () => {
  const argv = join(temp("doan-acp-argv-"), "argv.json"), log = logFile();
  const full = await openAcp(agy({ permissionMode: "bypass" }, { FAKE_ACP: "stop:end_turn", FAKE_ACP_ARGV: argv, FAKE_ACP_LOG: log }), () => {}, () => {}, () => {});
  await full.send("hi", "turn-1");
  expect(JSON.parse(readFileSync(argv, "utf8"))).toEqual(["--dangerously-skip-permissions"]);
  // The session already runs default, as agy reports even with the argument, so no mode is set.
  expect(logged(log).filter(r => r.method === "session/set_config_option")).toEqual([]);
  for (const permissionMode of ["default", "acceptEdits"] as const) {
    const ask = await openAcp(agy({ permissionMode }, { FAKE_ACP: "stop:end_turn", FAKE_ACP_ARGV: argv }), () => {}, () => {}, () => {});
    await ask.send("hi", "turn-1");
    expect(JSON.parse(readFileSync(argv, "utf8"))).toEqual([]);
  }
});

it("sets agy's accept-edits mode for Accept edits", async () => {
  const log = logFile();
  const runner = await openAcp(agy({ permissionMode: "acceptEdits" }, { FAKE_ACP: "stop:end_turn", FAKE_ACP_LOG: log }), () => {}, () => {}, () => {});
  await runner.send("hi", "turn-1");
  expect(logged(log).filter(r => r.method === "session/set_config_option").map(r => r.params)).toEqual([{ sessionId: "session-1", configId: "mode", value: "accept-edits" }]);
});

// session/load comes back on the default thinking level, which agy's model id carries, so the choice is set again.
it("sets the chosen agy model again after session/load, by its id that carries the thinking level", async () => {
  const log = logFile();
  const runner = await openAcp(agy({ sessionId: "session-1", model: "gemini-4-hydrogen-low" }, { FAKE_ACP: "stop:end_turn", FAKE_ACP_LOG: log, FAKE_ACP_SESSION: JSON.stringify(antigravity.loaded) }), () => {}, () => {}, () => {});
  await runner.send("hi", "turn-1");
  expect(logged(log).filter(r => r.method === "session/set_config_option").map(r => r.params)).toEqual([{ sessionId: "session-1", configId: "model", value: "gemini-4-hydrogen-low" }]);
});

it("reports a compacted boundary for a silent Antigravity end_turn and skips when assistant text was emitted", async () => {
  const silentBoundaries: string[] = [];
  const silent = await openAcp(agy({ boundary: kind => silentBoundaries.push(kind) }, { FAKE_ACP: "stop:end_turn" }), () => {}, () => {}, () => {});
  await silent.send("/compact", "turn-1");
  expect(silentBoundaries).toEqual(["compacted"]);

  const textBoundaries: string[] = [];
  const withText = await openAcp(agy({ boundary: kind => textBoundaries.push(kind) }), () => {}, () => {}, () => {});
  await withText.send("/compact", "turn-1");
  expect(textBoundaries).toEqual([]);
});

// Grok's /compact sends no text and no session/update; its only sign is this notification before end_turn (T1, 1.0.98).
it("reports a compacted boundary for Grok's auto_compact_completed and none for other session notifications", async () => {
  const compacted = { jsonrpc: "2.0", method: "_x.ai/session_notification", params: { sessionId: SESSION, update: { sessionUpdate: "auto_compact_completed", tokens_before: 13428, tokens_after: 13428, summary_preview: null }, _meta: { eventId: "e-53" } } };
  const other = { jsonrpc: "2.0", method: "_x.ai/session_notification", params: { sessionId: SESSION, update: { kind: "response_completed" } } };
  const elsewhere = { ...compacted, params: { ...compacted.params, sessionId: "another-session" } };
  const run = async (turn: unknown[]) => {
    const file = join(temp("doan-grok-compact-"), "acp-grok-compact.json");
    writeFileSync(file, JSON.stringify({ ...grok, turn: [turn[0], ...turn], result: { stopReason: "end_turn" } }));
    const boundaries: string[] = [];
    const runner = await openAcp(input("grok", { args: [SERVER, file], boundary: kind => boundaries.push(kind) }), () => {}, () => {}, () => {});
    await runner.send("/compact", "turn-1");
    return boundaries;
  };
  expect(await run([other, compacted])).toEqual(["compacted"]);
  expect(await run([other, elsewhere])).toEqual([]);
});

// An authenticate that never answers may be a slow network as well as a missing sign-in, so it is retryable.
it("reads an agy authenticate that never answers as a process exit, not a sign-in to renew", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  try {
    const log = logFile();
    const opening = openAcp(agy({}, { FAKE_ACP: "hang-auth", FAKE_ACP_LOG: log }), () => {}, () => {}, () => {});
    const refused = expect(opening).rejects.toThrow(/^process_exited$/);
    await vi.waitFor(() => expect(logged(log).map(r => r.method)).toContain("authenticate"), { timeout: 5000 });
    await vi.advanceTimersByTimeAsync(61_000);
    await refused;
  } finally { vi.useRealTimers(); }
});

// With no usable sign-in agy hands a Google sign-in to `open`; the shim records it, and the run ends at once as a sign-in
// to renew, asking the connection to be checked again so the row asks for a sign-in.
const GOOGLE = "https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=c&redirect_uri=http%3A%2F%2Flocalhost%3A4321%2Fauth%2Fcallback&state=s1";
it("ends an agy run as not_logged_in as soon as agy hands its sign-in to open, and asks for a check", async () => {
  const signInLost = vi.fn(), started = Date.now();
  await expect(openAcp(agy({ signInLost }, { FAKE_ACP: "hang-auth", FAKE_ACP_LINK: GOOGLE }), () => {}, () => {}, () => {})).rejects.toThrow(/^not_logged_in$/);
  expect(Date.now() - started).toBeLessThan(10_000);
  expect(signInLost).toHaveBeenCalledOnce();
});
// A fenced run's link file is in Doan's temporary directory under agent-auth, which the fence closes to every other
// agent; the run's own fence reopens that one file so the open shim can still record agy's sign-in there.
it("records agy's sign-in in a link file only the run's own fence opens", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "doan-acp-link-")));
  try {
    const exec = join(root, "sandbox-exec");
    writeFileSync(exec, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(join(root, "exec-args"))}\nwhile [ "$1" = "-p" ] || [ "$1" = "-D" ]; do shift 2; done\nexec "$@"\n`, { mode: 0o700 });
    const fence = { paths: { userData: root, profile: join(root, "agent-auth/profiles/antigravity"), attachments: [] }, exec };
    const signInLost = vi.fn();
    await expect(openAcp(agy({ signInLost, fence }, { FAKE_ACP: "hang-auth", FAKE_ACP_LINK: GOOGLE }), () => {}, () => {}, () => {})).rejects.toThrow(/^not_logged_in$/);
    expect(signInLost).toHaveBeenCalledOnce();
    const link = readFileSync(join(root, "exec-args"), "utf8").split("\n").find(arg => arg.startsWith("AUTH_LINK="));
    expect(link?.startsWith(`AUTH_LINK=${root}/agent-auth/tmp/`) && link.endsWith("/links")).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
// The shim records only Google OAuth links; main does not judge them again, so a changed shape still ends the run at once.
it("ends an agy run for any link the shim recorded, whatever its shape", async () => {
  const signInLost = vi.fn(), started = Date.now();
  const odd = "https://accounts.google.com/o/oauth2/v2/auth?client_id=c&redirect_uri=http%3a%2f%2flocalhost%3a80%2fother";
  await expect(openAcp(agy({ signInLost }, { FAKE_ACP: "hang-auth", FAKE_ACP_LINK: odd }), () => {}, () => {}, () => {})).rejects.toThrow(/^not_logged_in$/);
  expect(Date.now() - started).toBeLessThan(10_000);
  expect(signInLost).toHaveBeenCalledOnce();
});
it("ignores any other URL agy opens", async () => {
  const signInLost = vi.fn(), events: EventPayload[] = [];
  const runner = await openAcp(agy({ signInLost }, { FAKE_ACP: "stop:end_turn", FAKE_ACP_LINK: "https://example.com/docs" }), e => events.push(e), () => {}, () => {});
  await runner.send("hi", "turn-1");
  expect(events.at(-1)).toEqual({ type: "turn.done" });
  expect(signInLost).not.toHaveBeenCalled();
});

it("keeps an authenticate timeout of another ACP provider a process exit", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  try {
    const log = logFile();
    const opening = openAcp(input("grok", { authenticate: "cached_token", env: { PATH: process.env.PATH ?? "", FAKE_ACP: "hang-auth", FAKE_ACP_LOG: log } }), () => {}, () => {}, () => {});
    const refused = expect(opening).rejects.toThrow(/^process_exited$/);
    await vi.waitFor(() => expect(logged(log).map(r => r.method)).toContain("authenticate"), { timeout: 5000 });
    await vi.advanceTimersByTimeAsync(61_000);
    await refused;
  } finally { vi.useRealTimers(); }
});

// Copilot pushes its command list before session/new answers, again right after, and while session/load replays; the
// runner passes on every push for its own session, whenever it comes.
it("passes on the command lists the server pushes for its own session, before and after session/new and during session/load", async () => {
  const listed = [{ name: "compact", description: "Compact the conversation", input: { hint: "focus instructions" } }];
  const updates: unknown[] = [];
  const env = { PATH: process.env.PATH ?? "", FAKE_ACP: "stop:end_turn", FAKE_ACP_COMMANDS: JSON.stringify(listed), FAKE_ACP_COMMANDS_OTHER: "1" };
  const fresh = await openAcp(input("copilot", { env, acpCommands: update => updates.push(update) }), () => {}, () => {}, () => {});
  await vi.waitFor(() => expect(updates).toHaveLength(2));
  await fresh.send("hi", "turn-1");
  expect(updates).toEqual([{ sessionUpdate: "available_commands_update", availableCommands: listed }, { sessionUpdate: "available_commands_update", availableCommands: listed }]);
  updates.splice(0);
  const loaded = await openAcp(input("copilot", { env, sessionId: SESSION_OF.copilot, acpCommands: update => updates.push(update) }), () => {}, () => {}, () => {});
  expect(updates).toEqual([{ sessionUpdate: "available_commands_update", availableCommands: listed }]);
  await loaded.close();
});

// Only the latest list counts, so pushes before session/new answers are not piled up: the last one is passed on.
it("passes on only the last of the lists pushed before session/new answered", async () => {
  const listed = [{ name: "compact", description: "" }], updates: unknown[] = [];
  const env = { PATH: process.env.PATH ?? "", FAKE_ACP: "stop:end_turn", FAKE_ACP_COMMANDS: JSON.stringify(listed), FAKE_ACP_COMMANDS_EARLY: "50" };
  const runner = await openAcp(input("copilot", { env, acpCommands: update => updates.push(update) }), () => {}, () => {}, () => {});
  await vi.waitFor(() => expect(updates).toHaveLength(2));
  await runner.send("hi", "turn-1");
  expect(updates).toEqual([{ sessionUpdate: "available_commands_update", availableCommands: [{ name: "last", description: "" }] }, { sessionUpdate: "available_commands_update", availableCommands: listed }]);
});


it("prepares Antigravity MCP before opening the ACP runner on each turn, and skips model listings", async () => {
  const userDataDir = temp("doan-acp-mcp-"), realHome = temp("doan-acp-home-");
  const profileDir = join(userDataDir, "agent-auth", "profiles", "antigravity");
  mkdirSync(profileDir, { recursive: true });
  const userConfig = join(realHome, ANTIGRAVITY_USER_CONFIG_REL);
  mkdirSync(dirname(userConfig), { recursive: true });
  writeFileSync(userConfig, '{"mcpServers":{"example":{"url":"https://example.test/mcp"}}}');
  const profileConfig = join(profileDir, ANTIGRAVITY_PROFILE_CONFIG_REL);
  const command = join(userDataDir, "agy");
  writeFileSync(command, '#!/bin/sh\nif [ "$1" = --version ]; then echo 1.5.20; else exec "$TEST_NODE" "$TEST_SERVER" "$TEST_FIXTURE"; fi\n', { mode: 0o700 });
  const state: AuthState = {
    provider: "antigravity", phase: "connected", generation: 1, verified: true, expired: false, attempt: null, error: null,
    connection: { provider: "antigravity", connectionId: "agy-test", profile: "antigravity", account: { id: null, workspace: null } },
  };
  const release = vi.fn(async () => {});
  const endTurn = vi.fn();
  let enabled = false;
  const beginAntigravityTurn = vi.fn((profileDir: string) => {
    syncAntigravityMcpProfile({ profileDir, realHome, userDataDir, enabled });
    return endTurn;
  });
  const prepare = createAccountPrepare({
    state: () => state, check: async () => { throw new Error("already verified"); }, checked: async () => {}, confirm: () => {},
    acquire: async () => ({ command, profileDir, release, env: {
      PATH: process.env.PATH ?? "", TEST_NODE: process.execPath, TEST_SERVER: SERVER,
      TEST_FIXTURE: join(__dirname, "fixtures", "acp-antigravity.json"), FAKE_ACP: "stop:end_turn",
    } }),
  }, join(userDataDir, "doan"), undefined, undefined, { generation: () => 0, labels: () => ({}), beginAntigravityTurn }, undefined, "win32");
  const request = { root: CWD, runtime: "antigravity", mode: "new", text: "hi" } as const;
  await (await prepare({ ...request, anchors: [] }, undefined, "listing")).release?.();
  expect(beginAntigravityTurn).not.toHaveBeenCalled();

  const run = async () => {
    const prepared = await prepare({ ...request, anchors: [] });
    try {
      const configAtStart = readFileSync(profileConfig, "utf8");
      const runner = await openAcp(prepared, () => {}, () => {}, () => {});
      try { await runner.send("hi", "turn"); } finally { await runner.close(); }
      return configAtStart;
    } finally { await prepared.release?.(); }
  };
  expect(await run()).toBe("{}");
  enabled = true;
  expect(await run()).toContain('"example"');
  expect(beginAntigravityTurn.mock.calls).toEqual([[profileDir], [profileDir]]);
  expect(endTurn).toHaveBeenCalledTimes(2);
  expect(release).toHaveBeenCalledTimes(3);
});


it.each([["hang-init", "initialize"], ["hang", "session/prompt"]])("cleans the profile before releasing the account on ACP exit at %s", async (mode, waitingFor) => {
  const userDataDir = temp("doan-acp-mcp-"), realHome = temp("doan-acp-home-");
  const profileDir = join(userDataDir, "agent-auth", "profiles", "antigravity");
  mkdirSync(profileDir, { recursive: true });
  const userConfig = join(realHome, ANTIGRAVITY_USER_CONFIG_REL), userToken = join(realHome, ANTIGRAVITY_APP_TOKENS_REL);
  for (const path of [userConfig, userToken]) mkdirSync(dirname(path), { recursive: true });
  writeFileSync(userConfig, '{"mcpServers":{"example":{"url":"https://placeholder.example/mcp"}}}');
  writeFileSync(userToken, "fixture");
  const config = join(profileDir, ANTIGRAVITY_PROFILE_CONFIG_REL), token = join(profileDir, ANTIGRAVITY_PROFILE_TOKENS_REL);
  const command = join(userDataDir, "agy"), log = logFile();
  writeFileSync(command, '#!/bin/sh\nif [ "$1" = --version ]; then echo 1.5.20; else exec "$TEST_NODE" "$TEST_SERVER" "$TEST_FIXTURE"; fi\n', { mode: 0o700 });
  const state: AuthState = {
    provider: "antigravity", phase: "connected", generation: 1, verified: true, expired: false, attempt: null, error: null,
    connection: { provider: "antigravity", connectionId: "agy-test", profile: "antigravity", account: { id: null, workspace: null } },
  };
  const release = vi.fn(async () => ({ config: existsSync(config), token: existsSync(token) }));
  const unused = () => { throw new Error("unexpected MCP command"); };
  const auth = {
    state: () => state, check: async () => unused(), checked: async () => {}, confirm: () => {}, settling: () => false,
    environment: async () => unused(),
    acquire: async () => ({ command, profileDir, release: async () => { await release(); }, env: {
      PATH: process.env.PATH ?? "", TEST_NODE: process.execPath, TEST_SERVER: SERVER,
      TEST_FIXTURE: join(__dirname, "fixtures", "acp-antigravity.json"), FAKE_ACP: mode, FAKE_ACP_LOG: log,
    } }),
  };
  const mcp = new McpService({ fenceRule: "win32",
    auth, preferences: createPreferencesStore(join(userDataDir, "preferences.json")),
    realHome, userDataDir, antigravityProfileDir: () => profileDir, store: new ConnectorStore(userDataDir),
    readiness: () => ({ ready: false, cause: "not_connected", action: "signIn" }),
    spawn: unused, spawnPty: unused, openExternal: async () => {}, publish: () => {},
  });
  const prepare = createAccountPrepare(auth, join(userDataDir, "doan"), undefined, undefined, mcp, undefined, "win32");
  const service = new ConversationService(new ConversationStore(userDataDir), request => prepare(request), openAcp, () => {});
  expect(await mcp.setAntigravityReuse(true)).toMatchObject({ ok: true });
  const started = service.start({ root: CWD, runtime: "antigravity", mode: "new", text: "hi", anchors: [] }).catch(() => null);
  try {
    await vi.waitFor(() => expect(logged(log).map(r => r.method)).toContain(waitingFor), { timeout: 5000 });
    expect(await mcp.setAntigravityReuse(false)).toMatchObject({ ok: true });
    expect(readFileSync(config, "utf8")).toContain("placeholder.example");
    expect(existsSync(token)).toBe(true);

    await service.stopRuns("antigravity");
    await started;
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
    expect(await release.mock.results[0]?.value).toEqual({ config: false, token: false });
  } finally { await service.quit(); }
});

describe("Doan's built-in control server on an ACP run", () => {
  it("gives it at session/new and reports the turn start when the prompt goes out", async () => {
    const log = logFile(), turnStarted = vi.fn();
    const control = () => ({ command: "/doan", args: ["_control"], env: { DOAN_CONTROL_KEY: "k" } });
    const { runner } = await open("grok", "allow", { env: { FAKE_ACP_LOG: log }, control, turnStarted });
    const created = logged(log).find(r => r.method === "session/new") as { params: { mcpServers: unknown[] } } | undefined;
    // Grok Build skips every tool of a server whose name starts with "__" (1.0.98), so its server has a name of its own.
    expect(created?.params.mcpServers).toEqual([{ name: "doan_control", command: "/doan", args: ["_control"], env: [{ name: "DOAN_CONTROL_KEY", value: "k" }] }]);
    expect(turnStarted).not.toHaveBeenCalled();
    await runner.send("hi", "turn-1");
    expect(turnStarted).toHaveBeenCalledTimes(1);
    await runner.close();
  });
  it("keeps the shared name for the other ACP providers", async () => {
    const log = logFile();
    const control = () => ({ command: "/doan", args: ["_control"], env: { DOAN_CONTROL_KEY: "k" } });
    const { runner } = await open("copilot", "allow", { env: { FAKE_ACP_LOG: log }, control });
    const created = logged(log).find(r => r.method === "session/new") as { params: { mcpServers: { name: string }[] } } | undefined;
    expect(created?.params.mcpServers.map(s => s.name)).toEqual(["__doan_control"]);
    await runner.close();
  });
  it("names its tool calls on the approval card as Doan's, with their arguments", async () => {
    const dir = temp("doan-acp-mcp-"), fixture = join(dir, "grok-mcp.json");
    const requests = grokMcp.requests.map(r => ({ ...r, params: { ...r.params, sessionId: SESSION } }));
    writeFileSync(fixture, JSON.stringify({ ...grok, turn: [...requests, { result: { stopReason: "end_turn" } }] }));
    const control = () => ({ command: "/doan", args: ["_control"], env: { DOAN_CONTROL_KEY: "k" } });
    const { runner, events } = await open("grok", "allow", { args: [SERVER, fixture], control });
    await runner.send("hi", "turn-1");
    expect(events.filter(e => e.type === "permission.request").map(e => e.type === "permission.request" && e.summary.split("\n")[0])).toEqual(["Run doan_get_context on Doan", "Run doan_get_context on notes-server"]);
    await runner.close();
  });
});
