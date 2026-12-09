import { describe, expect, it } from "vitest";
import { PROVIDERS } from "../agentAuth/types";
import { COMMAND_ALLOWLIST, UNSUPPORTED_COMMANDS, commandBoundary, commandNameCandidates, commandName, commandRequest, passthroughCommands, unsupportedCommand } from "./providerCommands";
import antigravity from "./fixtures/acp-antigravity.json";

// agy acp 1.5.20's available_commands_update without /plan, /schedule, /browser (blocked) and /compact (allowed).
const AGY_PASSTHROUGH = ["goal", "grill-me", "learn", "agy-customizations", "antigravity-guide", "doan", "run-workflow", "swarm"];

// One cut for main's refusal and the composer's highlight (renderer skillWords.ts imports it).
describe("commandNameCandidates", () => {
  it("offers the word, the word without trailing punctuation, and each cut before attached Hangul", () => {
    expect(commandNameCandidates("compact")).toEqual(["compact"]);
    expect(commandNameCandidates("compact.)")).toEqual(["compact.)", "compact"]);
    expect(commandNameCandidates("compact。")).toEqual(["compact。", "compact"]);
    expect(commandNameCandidates("compact해줘")).toEqual(["compact해줘", "compact"]);
    expect(commandNameCandidates("plan을ㄱ")).toEqual(["plan을ㄱ", "plan"]);
    expect(commandNameCandidates("...")).toEqual(["..."]);
    expect(commandNameCandidates("")).toEqual([]);
  });
});

describe("COMMAND_ALLOWLIST", () => {
  it("allows Antigravity /compact, blocks /plan /schedule /browser, and keeps other reported commands as passthrough", () => {
    const reported = antigravity.commands.map(c => c.name);
    expect(passthroughCommands("antigravity", reported)).toEqual(AGY_PASSTHROUGH);
    expect(UNSUPPORTED_COMMANDS.antigravity).toEqual(expect.arrayContaining(["plan", "schedule", "browser"]));
    expect(UNSUPPORTED_COMMANDS.antigravity).not.toContain("compact");
    expect(commandName("antigravity", "/compact")).toBe("compact");
    expect(commandName("antigravity", "/compact keep notes")).toBe("compact");
    expect(commandName("antigravity", "/plan")).toBeNull();
    expect(commandBoundary("antigravity", "compact")).toBe("compacted");
    expect(unsupportedCommand("antigravity", "/schedule every 5m")).toBe("schedule");
    expect(unsupportedCommand("antigravity", "/browser open example.com")).toBe("browser");
    expect(unsupportedCommand("antigravity", "/plan add feature")).toBe("plan");
    expect(unsupportedCommand("antigravity", "/compact")).toBeNull();
  });
  it("trims a first word of trailing punctuation in linear time", () => {
    for (const tail of [".", "。", ")"]) {
      const began = performance.now();
      expect(unsupportedCommand("antigravity", `/schedule${tail.repeat(40_000)}x`)).toBeNull();
      expect(unsupportedCommand("antigravity", `/schedule${tail.repeat(40_000)}`)).toBe("schedule");
      expect(performance.now() - began).toBeLessThan(500);
    }
  });
  it("holds the commands and versions the PoC confirmed per provider", () => {
    const names = Object.fromEntries(PROVIDERS.map(p => [p, COMMAND_ALLOWLIST[p].commands.map(c => c.name)]));
    expect(names).toEqual({
      claude: ["clear", "compact", "context", "init", "review", "usage"],
      codex: ["compact", "review"],
      grok: ["compact", "session-info"],
      copilot: ["compact", "context", "init", "rename", "review", "session", "usage"],
      antigravity: ["compact"],
    });
    expect(Object.fromEntries(PROVIDERS.map(p => [p, COMMAND_ALLOWLIST[p].version]))).toEqual({
      claude: "2.1.326", codex: "0.167.1", grok: "1.0.98", copilot: "1.0.105", antigravity: "1.5.21",
    });
  });
  it("gives Codex's commands Doan copy, since app-server reports none", () => {
    expect(COMMAND_ALLOWLIST.codex.commands).toEqual([
      { name: "compact", description: "Summarize the conversation to free up context." },
      { name: "review", description: "Review the current changes." },
    ]);
  });
  it("leaves out Claude's /cost, which the provider lists as /usage", () => {
    expect(COMMAND_ALLOWLIST.claude.commands.map(c => c.name)).not.toContain("cost");
  });
});

describe("UNSUPPORTED_COMMANDS", () => {
  const terminalOnly = ["config", "login", "logout", "model", "permissions", "theme"];
  it("names every provider's terminal-only commands", () => {
    for (const p of PROVIDERS) expect(UNSUPPORTED_COMMANDS[p], p).toEqual(expect.arrayContaining(terminalOnly));
  });
  it("names the PoC candidates that did not run where they are not allowed", () => {
    expect(UNSUPPORTED_COMMANDS.codex).toEqual(expect.arrayContaining(["clear", "init", "context", "cost"]));
    expect(UNSUPPORTED_COMMANDS.grok).toEqual(expect.arrayContaining(["clear", "init", "review", "context", "cost"]));
    expect(UNSUPPORTED_COMMANDS.antigravity).toEqual(expect.arrayContaining(["clear", "init", "review", "context", "cost", "plan", "schedule", "browser", "logout"]));
  });
  it("never names an allowed command", () => {
    for (const p of PROVIDERS) for (const c of COMMAND_ALLOWLIST[p].commands) expect(UNSUPPORTED_COMMANDS[p], `${p} ${c.name}`).not.toContain(c.name);
  });
  // An ACP command the server lists but no live check confirmed goes out as text for the server to handle, so it is not a card.
  it("leaves unconfirmed ACP commands out", () => {
    expect(UNSUPPORTED_COMMANDS.copilot).not.toContain("plan");
    expect(UNSUPPORTED_COMMANDS.grok).not.toContain("rename-chat");
  });
  // A command the table lists runs, so it is no card (the T1 /context answered nothing and stays one).
  it("takes Grok's confirmed commands off its cards", () => {
    expect(UNSUPPORTED_COMMANDS.grok).not.toContain("compact");
    expect(UNSUPPORTED_COMMANDS.grok).not.toContain("session-info");
    expect(UNSUPPORTED_COMMANDS.grok).toContain("context");
  });
});

describe("commandRequest", () => {
  it("sends Claude and ACP commands as their text", () => {
    for (const p of ["claude", "grok", "copilot", "antigravity"] as const) {
      expect(commandRequest(p, "/compact keep the API notes")).toEqual({ kind: "text", text: "/compact keep the API notes" });
    }
  });
  it("maps Codex /compact to thread/compact/start", () => {
    expect(commandRequest("codex", "/compact")).toEqual({ kind: "request", method: "thread/compact/start", params: {} });
  });
  // thread/compact/start takes no instructions.
  it("maps Codex /compact with text to the same request", () => {
    expect(commandRequest("codex", "/compact keep the API notes")).toEqual({ kind: "request", method: "thread/compact/start", params: {} });
  });
  it("reviews Codex's uncommitted changes when /review has no text", () => {
    expect(commandRequest("codex", "/review")).toEqual({ kind: "request", method: "review/start", params: { target: { type: "uncommittedChanges" } } });
    expect(commandRequest("codex", "/review   ")).toEqual({ kind: "request", method: "review/start", params: { target: { type: "uncommittedChanges" } } });
  });
  it("sends the text after Codex /review as custom instructions", () => {
    expect(commandRequest("codex", "/review the base branch main\nfocus on auth")).toEqual({
      kind: "request", method: "review/start", params: { target: { type: "custom", instructions: "the base branch main\nfocus on auth" } },
    });
  });
  it("sends any other Codex text as an ordinary turn", () => {
    for (const text of ["Review the changes", "/reviewer", "/clear", "/Users/me/a.png"]) expect(commandRequest("codex", text), text).toEqual({ kind: "text", text });
  });
});
