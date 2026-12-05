import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import codexHome from "./fixtures/codex-home.json";
import { presetMemo } from "../designSkills";
import { acpPromptDone, initialAcp, normalizeAcp, type AcpTransport } from "./acp";
import { ConversationStore } from "./store";
import { GENERIC_SUMMARY, initialTransport, normalizeClaude, normalizeCodex, type CodexContext } from "./transport";
import type { ConversationEvent, EventPayload, TransportState, TurnStage } from "./types";

// A preset read or a Doan command keeps a fixed action, and a preset read its catalog id; never the command's text.
interface Step { events: EventPayload[]; stage?: TurnStage }
const GENERAL: TurnStage = { kind: "general" };
const COMMAND = { type: "activity", kind: "command", summary: GENERIC_SUMMARY.command } as const;
const READ_CLARIFY = { ...COMMAND, action: "preset", preset: "clarify" } as const;
const RUNNING = { kind: "tool", activity: "command", summary: GENERIC_SUMMARY.command } as const;
const READING_CLARIFY: TurnStage = { ...RUNNING, action: "preset", preset: "clarify" };
const activities = (steps: Step[]) => steps.flatMap(step => step.events).filter(e => e.type === "activity");

beforeEach(() => { presetMemo.remember({ v: 1, ok: true, result: { version: "1", presets: [{ id: "clarify", title: "Clarify copy", description: "", scope: "" }] } }); });
afterEach(() => { presetMemo.remember({ v: 1, ok: true, result: { version: "1", presets: [] } }); });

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
  it("names a preset read and a Doan command, and leaves an unknown id or a guide read a command", () => {
    const { steps } = claudeSteps([assistant(
      ["a", "Bash", { command: "doan design-skill clarify --json", description: "Read the preset" }],
      ["b", "Bash", { command: "doan check --json" }],
      ["c", "Bash", { command: "doan design-skill unknown" }],
      ["d", "Bash", { command: "doan skill" }],
      ["e", "Bash", { command: "doan work update a.html --note \"Drawing the hero\"" }],
    )]);
    expect(activities(steps)).toEqual([READ_CLARIFY, { ...COMMAND, action: "doan-check" }, COMMAND, COMMAND, { ...COMMAND, action: "doan-work" }]);
    expect(JSON.stringify(steps)).not.toMatch(/Drawing|Read the preset|design-skill/);
  });
  it("names no preset while main's memo is empty", () => {
    presetMemo.remember({ v: 1, ok: true, result: { version: "1", presets: [] } });
    expect(activities(claudeSteps([assistant(["a", "Bash", { command: "doan design-skill clarify" }])]).steps)).toEqual([COMMAND]);
  });
});

describe("Codex commandExecution", () => {
  it("names a preset read through the login-shell wrapper, past Codex's unknown commandActions", () => {
    for (const command of ["/bin/zsh -c 'doan design-skill clarify --json'", "/bin/zsh -lc 'doan design-skill --json clarify'"]) {
      const { steps } = codexSteps([codexItem("item/started", shell("c", command, [{ type: "unknown", command: "doan design-skill clarify --json" }]))]);
      expect(activities(steps)).toEqual([READ_CLARIFY]);
    }
    const ls = codexSteps([codexItem("item/started", shell("l", "/bin/zsh -lc 'doan ls --json'", [{ type: "unknown", command: "doan ls --json" }]))]);
    expect(activities(ls.steps)).toEqual([{ ...COMMAND, action: "doan-ls" }]);
  });
  it("keeps the recorded `doan skill` call a command", () => {
    const commands = activities(codexSteps(codexHome).steps).filter(e => e.type === "activity" && e.kind === "command");
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.every(e => e.type === "activity" && e.action === undefined && e.preset === undefined)).toBe(true);
  });
});

describe("ACP execute", () => {
  it("names a running preset read in its stage and its step once it completes, from rawInput.command", () => {
    const { steps } = acpSteps([execute("p", { command: "doan design-skill clarify --json" }), end("p", "completed")]);
    expect(steps.map(step => step.stage)).toEqual([READING_CLARIFY, GENERAL]);
    expect(activities(steps)).toEqual([READ_CLARIFY]);
  });
  it("reads Antigravity's CommandLine", () => {
    const call = update({ sessionUpdate: "tool_call", toolCallId: "call-1", name: "run_command", kind: "execute", title: "doan check", status: "in_progress", rawInput: { CommandLine: "doan check", toolSummary: "Check canvases" } });
    const { steps } = acpSteps([call, end("call-1", "completed")]);
    expect(steps.map(step => step.stage)).toEqual([{ ...RUNNING, action: "doan-check" }, GENERAL]);
    expect(activities(steps)).toEqual([{ ...COMMAND, action: "doan-check" }]);
  });
  it("leaves a call that reports only a title a command", () => {
    const { steps } = acpSteps([execute("t", undefined, "doan design-skill clarify"), end("t", "completed")]);
    expect(steps.map(step => step.stage)).toEqual([RUNNING, GENERAL]);
    expect(activities(steps)).toEqual([COMMAND]);
  });
  it("follows the latest rawInput when the command changes between updates", () => {
    const later = (rawInput: Record<string, unknown>) => update({ sessionUpdate: "tool_call_update", toolCallId: "p", status: "in_progress", rawInput });
    const toLs = acpSteps([execute("p", { command: "doan design-skill clarify" }), later({ command: "doan ls" }), end("p", "completed")]);
    expect(toLs.steps.map(step => step.stage)).toEqual([READING_CLARIFY, { ...RUNNING, action: "doan-ls" }, GENERAL]);
    expect(activities(toLs.steps)).toEqual([{ ...COMMAND, action: "doan-ls" }]);
    const toPreset = acpSteps([execute("p", { command: "doan ls" }), later({ command: "doan design-skill clarify" }), end("p", "completed")]);
    expect(activities(toPreset.steps)).toEqual([READ_CLARIFY]);
    const dropped = acpSteps([execute("p", { command: "doan design-skill clarify" }), later({ command: "doan design-skill clarify > /tmp/x" }), end("p", "completed")]);
    expect(dropped.steps.map(step => step.stage)).toEqual([READING_CLARIFY, RUNNING, GENERAL]);
    expect(activities(dropped.steps)).toEqual([COMMAND]);
  });
  it("keeps the id, never the command, in its state", () => {
    expect(JSON.stringify(acpSteps([execute("p", { command: "doan design-skill clarify --json" })]).state.tools)).not.toContain("design-skill");
  });
});

describe("stored preset reads and Doan commands", () => {
  const roots: string[] = [];
  afterEach(() => { roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })); });
  const store = () => { const root = realpathSync(mkdtempSync(join(tmpdir(), "doan-preset-"))); roots.push(root); return new ConversationStore(root); };
  const body = ({ v: _v, conversationId: _c, turnId: _t, seq: _s, at: _a, ...rest }: ConversationEvent) => rest;
  it("stores and reads a preset read and every Doan command action", () => {
    const s = store();
    const doan = ["doan-check", "doan-ls", "doan-active", "doan-render", "doan-export", "doan-open", "doan-play", "doan-work", "doan-presets"] as const;
    const events: EventPayload[] = [READ_CLARIFY, { ...READ_CLARIFY, preset: "a".repeat(512) }, ...doan.map(action => ({ ...COMMAND, action }))];
    s.appendAll("c", "t", events);
    expect(s.read("c").map(body)).toEqual(events);
  });
  it.each([
    ["a preset action without its id", { ...COMMAND, action: "preset" }],
    ["an id without the preset action", { ...COMMAND, preset: "clarify" }],
    ["an id beside another action", { ...COMMAND, action: "doan-check", preset: "clarify" }],
    ["a preset on a read", { type: "activity", kind: "read", action: "preset", preset: "clarify", summary: "Reading files" }],
    ["an id with upper case", { ...READ_CLARIFY, preset: "Clarify" }],
    ["an id with a space", { ...READ_CLARIFY, preset: "clarify copy" }],
    ["an id with a slash", { ...READ_CLARIFY, preset: "../x" }],
    ["an empty id", { ...READ_CLARIFY, preset: "" }],
    ["a long id", { ...READ_CLARIFY, preset: "a".repeat(513) }],
    ["a non-string id", { ...READ_CLARIFY, preset: 1 }],
    ["a Doan action on a read", { type: "activity", kind: "read", action: "doan-ls", summary: "Reading files" }],
    ["a Doan action on an edit", { type: "activity", kind: "edit", action: "doan-check", summary: "Editing a file" }],
    ["a Doan action on another tool", { type: "activity", kind: "other", action: "doan-render", summary: "Used a tool" }],
  ])("refuses %s", (_, event) => {
    expect(() => store().appendAll("c", "t", [event as EventPayload])).toThrow("Invalid conversation event");
  });
  // A later build may write an action this one does not know, with an id: the step reads as a command again.
  it("drops an unknown action and its id together, and a preset id the record cannot back", () => {
    const s = store();
    s.appendAll("c", "t", [{ type: "turn.started" }, COMMAND, COMMAND, COMMAND, READ_CLARIFY, COMMAND, { type: "turn.done" }]);
    const path = join(roots.at(-1)!, "conversations", "c.jsonl");
    const lines = readFileSync(path, "utf8").split("\n");
    lines[1] = JSON.stringify({ ...JSON.parse(lines[1]!), action: "later", preset: "x" });
    lines[2] = JSON.stringify({ ...JSON.parse(lines[2]!), action: "preset" });
    lines[3] = JSON.stringify({ ...JSON.parse(lines[3]!), action: "preset", preset: "Not An Id" });
    lines[4] = JSON.stringify({ ...JSON.parse(lines[4]!), action: "test" });
    lines[5] = JSON.stringify({ ...JSON.parse(lines[5]!), preset: "clarify" });
    writeFileSync(path, lines.join("\n"));
    expect(s.read("c").filter(e => e.type === "activity").map(body)).toEqual([COMMAND, COMMAND, COMMAND, { ...COMMAND, action: "test" }, COMMAND]);
  });
});
