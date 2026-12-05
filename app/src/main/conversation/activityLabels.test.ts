import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import codexRead from "./fixtures/codex-read.json";
import copilotParallel from "./fixtures/acp-copilot-parallel.json";
import grokFixture from "./fixtures/acp-grok.json";
import grokCommands from "./fixtures/acp-grok-commands.json";
import antigravityCommands from "./fixtures/acp-antigravity-commands.json";
import { acpPromptDone, initialAcp, normalizeAcp, type AcpTransport } from "./acp";
import { ConversationStore } from "./store";
import { readFileSync, writeFileSync } from "node:fs";
import { threadItems } from "../../renderer/threadItems";
import { GENERIC_SUMMARY, initialTransport, normalizeClaude, normalizeCodex, type CodexContext } from "./transport";
import type { EventPayload, TransportState, TurnStage } from "./types";

// A shell call's activity and stage carry a fixed action, never the command, its arguments or the agent's words.
interface Step { events: EventPayload[]; stage?: TurnStage }
const GENERAL: TurnStage = { kind: "general" };
const COMMAND = { type: "activity", kind: "command", summary: GENERIC_SUMMARY.command } as const;
const TESTS = { ...COMMAND, action: "test" } as const, BUILD = { ...COMMAND, action: "build" } as const;
const RUNNING = { kind: "tool", activity: "command", summary: GENERIC_SUMMARY.command } as const;
const RUNNING_TESTS: TurnStage = { ...RUNNING, action: "test" }, RUNNING_BUILD: TurnStage = { ...RUNNING, action: "build" };
const activities = (steps: Step[]) => steps.flatMap(step => step.events).filter(e => e.type === "activity");

const assistant = (...uses: [string, string, Record<string, unknown>][]) => ({ type: "assistant", message: { id: "m", content: uses.map(([id, name, input]) => ({ type: "tool_use", id, name, input })) } });
function claudeSteps(frames: readonly unknown[], state: TransportState = initialTransport()) {
  const steps: Step[] = [];
  for (const frame of frames) { const r = normalizeClaude(state, frame, "/repo"); state = r.state; steps.push({ events: r.events, ...(r.stage ? { stage: r.stage } : {}) }); }
  return { steps, state };
}
const CODEX: CodexContext = { root: "/repo", sessionId: "session-1", turnId: "turn-1" };
function codexSteps(frames: readonly unknown[], state: TransportState = initialTransport()) {
  const steps: Step[] = [];
  for (const frame of frames) { const r = normalizeCodex(state, frame, CODEX); state = r.state; steps.push({ events: r.events, ...(r.stage ? { stage: r.stage } : {}) }); }
  return { steps, state };
}
const codexItem = (method: string, item: Record<string, unknown>) => ({ method, params: { threadId: "session-1", turnId: "turn-1", item } });
const shell = (id: string, command: string, actions: unknown[] = []) => ({ type: "commandExecution", id, command, cwd: "/repo", commandActions: actions });
function acpSteps(frames: readonly Record<string, any>[], state: AcpTransport = initialAcp("turn-1")) {
  const steps: Step[] = [];
  for (const frame of frames) {
    if (frame.method && frame.method !== "session/update") continue;
    const r = frame.method ? normalizeAcp(state, frame.params.update, "/repo") : acpPromptDone(state, frame.result);
    state = r.state; steps.push({ events: r.events, ...(r.stage ? { stage: r.stage } : {}) });
  }
  return { steps, state };
}
const update = (u: Record<string, unknown>) => ({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s", update: u } });
const execute = (id: string, rawInput?: Record<string, unknown>, title = "Run command") =>
  update({ sessionUpdate: "tool_call", toolCallId: id, kind: "execute", title, status: "pending", ...(rawInput ? { rawInput } : {}) });
const end = (id: string, status: string) => update({ sessionUpdate: "tool_call_update", toolCallId: id, status });

describe("Claude Code Bash", () => {
  it("names one test or build call from input.command, and leaves other calls a command", () => {
    const { steps } = claudeSteps([
      assistant(["a", "Bash", { command: "npm test", description: "Run the tests" }]),
      assistant(["b", "Bash", { command: "npm run build", description: "Build the app" }]),
      assistant(["c", "Bash", { command: "npm test && npm run build", description: "Test and build" }]),
      assistant(["d", "Bash", { description: "Run the tests" }]),
      assistant(["e", "Bash", { command: "grep -r test src" }]),
    ]);
    expect(activities(steps)).toEqual([TESTS, BUILD, COMMAND, COMMAND, COMMAND]);
  });
  it("keeps Read, Glob and Grep as shipped", () => {
    const { steps } = claudeSteps([assistant(["g", "Grep", { pattern: "test" }], ["h", "Glob", { pattern: "**/*.test.ts" }])]);
    expect(activities(steps)).toEqual([{ type: "activity", kind: "read", summary: "test" }, { type: "activity", kind: "read", summary: "**/*.test.ts" }]);
  });
});

describe("Codex commandExecution", () => {
  it("names a test or build call from the whole command, through Codex's login-shell wrapper", () => {
    const { steps } = codexSteps([
      codexItem("item/started", shell("a", "/bin/zsh -lc 'npm test'", [{ type: "unknown", command: "npm test" }])),
      codexItem("item/started", shell("b", "/bin/zsh -lc 'npm run build'")),
      codexItem("item/started", shell("c", "/bin/zsh -lc 'npm test && npm run build'", [{ type: "unknown", command: "npm test" }, { type: "unknown", command: "npm run build" }])),
      codexItem("item/started", shell("d", "/bin/zsh -lc \"$(echo npm) test\"")),
    ]);
    expect(activities(steps)).toEqual([TESTS, BUILD, COMMAND, COMMAND]);
  });
  it("writes a single read as a read with its path, and a single listFiles or search as a read without a folder", () => {
    const read = [{ type: "read", command: "COMMAND_TEXT", name: "notes.txt", path: "/repo/notes.txt" }];
    const list = [{ type: "listFiles", command: "COMMAND_TEXT", path: "src" }];
    const search = [{ type: "search", command: "COMMAND_TEXT", query: "SYNTH_QUERY", path: "." }];
    const { steps } = codexSteps([read, list, search].map((actions, i) => codexItem("item/started", shell(`r${i}`, "/bin/zsh -c \"COMMAND_TEXT\"", actions))));
    expect(activities(steps)).toEqual([
      { type: "activity", kind: "read", path: "/repo/notes.txt", insideDesign: false, summary: "notes.txt" },
      { type: "activity", kind: "read", action: "list", summary: "Listed files" },
      { type: "activity", kind: "read", action: "search", summary: "Searched files" },
    ]);
    expect(JSON.stringify(steps)).not.toMatch(/SYNTH_QUERY|COMMAND_TEXT/);
  });
  it("keeps the recorded single listFiles and read as reads, and a call with several actions as one command", () => {
    expect(activities(codexSteps(codexRead.read).steps)).toEqual([
      { type: "activity", kind: "read", action: "list", summary: "Listed files" },
      { type: "activity", kind: "read", path: "/repo/notes.txt", insideDesign: false, summary: "notes.txt" },
    ]);
    expect(activities(codexSteps(codexRead.search).steps)).toEqual([COMMAND]);
  });
  // The activity names the call while it runs, so no stage repeats it and points at another call.
  it("sends no stage at a read, list or search start, and general once it completes", () => {
    const read = shell("r", "/bin/zsh -c \"COMMAND_TEXT\"", [{ type: "read", command: "COMMAND_TEXT", name: "a", path: "/repo/a.txt" }]);
    expect(codexSteps([codexItem("item/started", read), codexItem("item/completed", read)]).steps.map(step => step.stage)).toEqual([undefined, GENERAL]);
    expect(codexSteps(codexRead.read).steps.flatMap(step => step.stage ? [step.stage] : [])).toEqual([GENERAL, GENERAL]);
  });
});

describe("ACP execute", () => {
  it("names a running test call in its stage and its step once it completes", () => {
    const { steps } = acpSteps([execute("t", { command: "npm test", description: "Run the tests" }), end("t", "completed")]);
    expect(steps.map(step => step.stage)).toEqual([RUNNING_TESTS, GENERAL]);
    expect(activities(steps)).toEqual([TESTS]);
  });
  it("takes the command from a later update's rawInput, never from the title", () => {
    const later = update({ sessionUpdate: "tool_call_update", toolCallId: "b", status: "in_progress", rawInput: { command: "npm run build" } });
    const { steps } = acpSteps([execute("b"), later, end("b", "completed")]);
    expect(steps.map(step => step.stage)).toEqual([RUNNING, RUNNING_BUILD, GENERAL]);
    expect(activities(steps)).toEqual([BUILD]);
    expect(activities(acpSteps([execute("x", undefined, "npm test"), end("x", "completed")]).steps)).toEqual([COMMAND]);
    expect(activities(acpSteps([execute("y", { description: "Run the tests" }, "Run the tests"), end("y", "completed")]).steps)).toEqual([COMMAND]);
  });
  it("lets the latest rawInput decide: one without a command it can name drops the earlier action", () => {
    const later = (rawInput: Record<string, unknown>) => update({ sessionUpdate: "tool_call_update", toolCallId: "t", status: "in_progress", rawInput });
    for (const rawInput of [{ description: "Run the tests" }, { command: "npm test && npm run build" }, { CommandLine: 1 }]) {
      const { steps } = acpSteps([execute("t", { command: "npm test" }), later(rawInput), end("t", "completed")]);
      expect(steps.map(step => step.stage)).toEqual([RUNNING_TESTS, RUNNING, GENERAL]);
      expect(activities(steps)).toEqual([COMMAND]);
    }
    // An update without rawInput keeps what the call's last rawInput named.
    expect(activities(acpSteps([execute("t", { command: "npm test" }), end("t", "in_progress"), end("t", "completed")]).steps)).toEqual([TESTS]);
  });
  it("writes no step for a failed or cancelled call", () => {
    for (const status of ["failed", "cancelled"]) {
      const { steps } = acpSteps([execute("t", { command: "npm test" }), end("t", status)]);
      expect(steps.map(step => step.stage)).toEqual([RUNNING_TESTS, GENERAL]);
      expect(activities(steps)).toEqual([]);
    }
  });
  it("keeps parallel calls apart: the build that ends first is the first step, the tests still run", () => {
    const { steps } = acpSteps([execute("t", { command: "npm test" }), execute("b", { command: "npm run build" }), end("b", "completed"), end("t", "completed")]);
    expect(steps.map(step => step.stage)).toEqual([RUNNING_TESTS, RUNNING_BUILD, RUNNING_TESTS, GENERAL]);
    expect(activities(steps)).toEqual([BUILD, TESTS]);
  });
  it("leaves the recorded Copilot and Grok Build commands generic", () => {
    expect(activities(acpSteps(copilotParallel.turn).steps).filter(e => e.type === "activity" && e.kind === "command")).toEqual([COMMAND]);
    expect(activities(acpSteps(grokFixture.turn as Record<string, any>[]).steps).filter(e => e.type === "activity" && e.kind === "command")).toEqual([COMMAND]);
  });
});

describe("what a label carries", () => {
  const ARGS = "npm test -- --grep SYNTH_ARG_SECRET";
  it("keeps the command's arguments and the agent's description out of every activity and stage", () => {
    const claude = claudeSteps([assistant(["a", "Bash", { command: ARGS, description: "SYNTH_DESCRIPTION_SECRET" }])]);
    const codex = codexSteps([codexItem("item/started", shell("a", `/bin/zsh -lc '${ARGS}'`, [{ type: "unknown", command: ARGS }]))]);
    const acp = acpSteps([execute("a", { command: ARGS, description: "SYNTH_DESCRIPTION_SECRET" }), end("a", "completed")]);
    expect([...activities(claude.steps), ...activities(codex.steps), ...activities(acp.steps)]).toEqual([TESTS, TESTS, TESTS]);
    expect(JSON.stringify([claude.steps, codex.steps, acp.steps])).not.toMatch(/SYNTH_/);
    // The ACP state keeps the action it found, not the command.
    expect(JSON.stringify(acpSteps([execute("a", { command: ARGS })]).state.tools)).not.toContain("SYNTH_ARG_SECRET");
  });
});

describe("stored actions", () => {
  const roots: string[] = [];
  afterEach(() => { roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })); });
  const store = () => { const root = realpathSync(mkdtempSync(join(tmpdir(), "doan-action-"))); roots.push(root); return new ConversationStore(root); };
  it("stores and reads each action on its own kind, and a record without one as before", () => {
    const s = store();
    const events: EventPayload[] = [TESTS, BUILD, COMMAND, { type: "activity", kind: "read", action: "list", summary: "Listed files" }, { type: "activity", kind: "read", action: "search", summary: "Searched files" }];
    s.appendAll("c", "t", events);
    expect(s.read("c").map(({ v: _v, conversationId: _c, turnId: _t, seq: _s, at: _a, ...body }) => body)).toEqual(events);
  });
  // A later build may write an action this one does not know: the history still opens, and the step reads as before.
  it("reads an unknown or mismatched action as absent, so the history opens with the existing words", () => {
    const s = store();
    s.appendAll("c", "t", [{ type: "turn.started" }, COMMAND, { type: "activity", kind: "read", summary: "Reading files" }, { type: "turn.done" }]);
    const path = join(roots.at(-1)!, "conversations", "c.jsonl");
    const lines = readFileSync(path, "utf8").split("\n");
    lines[1] = JSON.stringify({ ...JSON.parse(lines[1]!), action: "lint" });
    lines[2] = JSON.stringify({ ...JSON.parse(lines[2]!), action: "test" });
    writeFileSync(path, lines.join("\n"));
    const read = s.read("c");
    expect(read.filter(e => e.type === "activity").map(({ v: _v, conversationId: _c, turnId: _t, seq: _s, at: _a, ...body }) => body)).toEqual([COMMAND, { type: "activity", kind: "read", summary: "Reading files" }]);
    const items = threadItems(read, "/repo", false);
    expect(items.flatMap(item => item.kind === "activity" ? item.steps.map(step => step.verb) : [])).toEqual(["Ran a command", "Reading files"]);
  });
  it.each([
    ["an unknown action", { ...COMMAND, action: "lint" }],
    ["a test action on a read", { type: "activity", kind: "read", action: "test", summary: "Reading files" }],
    ["a list action on a command", { ...COMMAND, action: "list" }],
    ["a non-string action", { ...COMMAND, action: 1 }],
  ])("refuses %s", (_, event) => {
    expect(() => store().appendAll("c", "t", [event as EventPayload])).toThrow("Invalid conversation event");
  });
});

// Recorded Grok Build and Antigravity turns: npm test, npm run build, npm run lint (exits 1, still completed), ls.
describe("recorded Grok Build and Antigravity commands", () => {
  // Words a provider sent beside the command (titles, descriptions, toolSummary) and the commands themselves.
  const RAW = /npm|Execute|run_terminal_command|Run the|Run npm|List (?:files|directory)|linter|production build/;
  it.each([["Grok Build", grokCommands], ["Antigravity", antigravityCommands]])("%s: each call's stage names it while it runs and its step once it completes", (_, fixture) => {
    const { steps } = acpSteps(fixture.turn as Record<string, any>[]);
    expect(activities(steps)).toEqual([TESTS, BUILD, COMMAND, COMMAND]);
    // The stage of every running frame, folded: each call runs under its own words, general once it completed.
    const stages = steps.flatMap(step => step.stage ? [step.stage] : []).filter((stage, i, all) => i === 0 || JSON.stringify(stage) !== JSON.stringify(all[i - 1]));
    expect(stages).toEqual([RUNNING_TESTS, GENERAL, RUNNING_BUILD, GENERAL, RUNNING, GENERAL, RUNNING, GENERAL]);
    expect(JSON.stringify(steps)).not.toMatch(RAW);
  });
});
