import { describe, expect, test } from "vitest";
import type { ConversationEvent, EventPayload, StageSignal, TurnStage } from "../main/conversation/types";
import { threadItems, type ThreadItem } from "./threadItems";
import { activityRun, turnAnnouncement, turnOf, turnStatus } from "./turnStatus";
import { initialAcp, normalizeAcp } from "../main/conversation/acp";
import grokCommands from "../main/conversation/fixtures/acp-grok-commands.json";
import antigravityCommands from "../main/conversation/fixtures/acp-antigravity-commands.json";

const ROOT = "/Users/ada/code/doan";
let seq = 0;
const ev = (turnId: string, payload: Record<string, unknown> | EventPayload): ConversationEvent => ({ v: 1, conversationId: "c1", seq: ++seq, turnId, at: "2026-12-04T00:00:00Z", ...payload } as ConversationEvent);
const turn = (id: string) => [ev(id, { type: "user.message", text: "Run the checkout tests and fix what fails", anchors: [] }), ev(id, { type: "turn.started" })];
const COMMAND = { type: "activity", kind: "command", summary: "Running a command" };
const tests = (id: string) => ev(id, { ...COMMAND, action: "test" });
const build = (id: string) => ev(id, { ...COMMAND, action: "build" });
const command = (id: string) => ev(id, COMMAND);
const list = (id: string) => ev(id, { type: "activity", kind: "read", action: "list", summary: "Listed files" });
const search = (id: string) => ev(id, { type: "activity", kind: "read", action: "search", summary: "Searched files" });
const read = (id: string, path: string) => ev(id, { type: "activity", kind: "read", path: `${ROOT}/${path}`, insideDesign: false, summary: path });
const signal = (turnId: string, stage: TurnStage, at: number): StageSignal => ({ conversationId: "c1", turnId, seq: at, rev: at, stage });
const rows = (items: readonly ThreadItem[]) => items.filter(item => item.kind === "activity");
const verbs = (items: readonly ThreadItem[]) => rows(items).map(row => row.steps.map(step => step.path ? `${step.verb} ${step.path}` : step.verb));
const RUNNING_TESTS: TurnStage = { kind: "tool", activity: "command", summary: "Running a command", action: "test" };

describe("ended steps", () => {
  test("say what each call was, and a record without an action reads as shipped", () => {
    seq = 0;
    const events = [...turn("t1"), read("t1", "src/a.tsx"), list("t1"), search("t1"), tests("t1"), build("t1"), command("t1"), ev("t1", { type: "turn.done" })];
    expect(verbs(threadItems(events, ROOT, false))).toEqual([["Read src/a.tsx", "Listed files", "Searched files", "Ran tests", "Ran a build", "Ran a command"]]);
    expect(rows(threadItems(events, ROOT, false))[0]).toMatchObject({ head: "Ran tests · Ran a build · Ran a command · 3 more steps" });
  });
  test("a reopened conversation reads each turn as it was recorded", () => {
    seq = 0;
    const before = [...turn("t1"), command("t1"), command("t1"), ev("t1", { type: "turn.done" })];
    const after = [...turn("t2"), list("t2"), tests("t2"), ev("t2", { type: "turn.done" })];
    expect(verbs(threadItems([...before, ...after], ROOT, false))).toEqual([["Ran a command", "Ran a command"], ["Listed files", "Ran tests"]]);
  });
  test("an action on a kind it does not belong to is not shown", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "read", action: "test", summary: "Reading files" }), ev("t1", { ...COMMAND, action: "search" }), ev("t1", { type: "turn.done" })];
    expect(verbs(threadItems(events, ROOT, false))).toEqual([["Reading files", "Ran a command"]]);
  });
});

describe("a running call", () => {
  const runOf = (events: ConversationEvent[], stage: StageSignal | null, acp = false) => {
    const items = threadItems(events, ROOT, true);
    const status = turnStatus(items, turnOf(events, true), stage, ROOT);
    return { status, row: rows(activityRun(items, status, acp ? status : null)).at(-1) };
  };
  test.each([
    ["tests", tests, "command", "Running tests"],
    ["a build", build, "command", "Running a build"],
    ["a listing", list, "read", "Listing files"],
    ["a search", search, "read", "Searching files"],
    ["any other command", command, "command", "Running a command"],
  ] as const)("Claude Code or Codex %s: the indicator, the head and its own step say the same words", (_, make, activity, words) => {
    seq = 0;
    const events = [...turn("t1"), make("t1")];
    const { status, row } = runOf(events, null);
    expect(status).toEqual({ kind: "tool", activity, text: words, step: "s3" });
    expect(row).toMatchObject({ running: true, head: words, steps: [{ verb: words }] });
  });
  test("Codex's single read runs as a read with its path", () => {
    seq = 0;
    const { status, row } = runOf([...turn("t1"), read("t1", "src/b.tsx")], null);
    expect(status).toMatchObject({ kind: "tool", activity: "read", text: "Reading src/b.tsx" });
    expect(row).toMatchObject({ running: true, head: "Reading src/b.tsx", steps: [{ verb: "Read", path: "src/b.tsx" }] });
  });
  test("tests that ended stay ended while the next command runs", () => {
    seq = 0;
    const events = [...turn("t1"), tests("t1")];
    // The tests' completion: general at the same seq.
    expect(runOf(events, signal("t1", { kind: "general" }, seq)).row).toMatchObject({ running: false, steps: [{ verb: "Ran tests" }] });
    events.push(command("t1"));
    const { status, row } = runOf(events, signal("t1", { kind: "general" }, seq - 1));
    expect(status).toMatchObject({ text: "Running a command", step: `s${seq}` });
    expect(row).toMatchObject({ running: true, head: "Running a command", steps: [{ verb: "Ran tests" }, { verb: "Running a command" }] });
  });
  test("ACP: the running call is only the indicator's, and a completed test step never runs again for another test call", () => {
    seq = 0;
    const started = turn("t1");
    expect(runOf(started, signal("t1", RUNNING_TESTS, seq), true).status).toEqual({ kind: "tool", activity: "command", text: "Running tests" });
    const events = [...started, tests("t1")];
    // A second test call started after the first completed: same words, another call.
    const { row } = runOf(events, signal("t1", RUNNING_TESTS, seq), true);
    expect(row).toMatchObject({ running: true, head: "Running tests", steps: [{ verb: "Ran tests" }] });
    expect(runOf(events, signal("t1", { ...RUNNING_TESTS, action: "build" }, seq), true).row).toMatchObject({ head: "Running a build", steps: [{ verb: "Ran tests" }] });
  });
  test("the screen-reader line keeps the stage kind's sentence", () => {
    expect(turnAnnouncement({ kind: "tool", activity: "command", text: "Running tests" }, "Claude")).toBe("Claude is running a command");
    expect(turnAnnouncement({ kind: "tool", activity: "command", text: "Running a build" }, "Codex")).toBe("Codex is running a command");
    expect(turnAnnouncement({ kind: "tool", activity: "read", text: "Listing files" }, "Codex")).toBe("Codex is reading files");
    expect(turnAnnouncement({ kind: "tool", activity: "read", text: "Searching files" }, "Codex")).toBe("Codex is reading files");
  });
});

// The recorded Grok Build and Antigravity turns replayed through main's normalizer into the thread, frame by frame.
describe("recorded Grok Build and Antigravity commands in the thread", () => {
  test.each([["Grok Build", grokCommands], ["Antigravity", antigravityCommands]])("%s: the indicator and the finished steps", (_, fixture) => {
    seq = 0;
    const events = turn("t1");
    let state = initialAcp("t1"), stage: StageSignal | null = null;
    const shown: string[] = [];
    for (const frame of fixture.turn) {
      const result = normalizeAcp(state, frame.params.update, ROOT);
      state = result.state;
      for (const event of result.events) events.push(ev("t1", event));
      if (result.stage) stage = signal("t1", result.stage, seq);
      const items = threadItems(events, ROOT, true), status = turnStatus(items, turnOf(events, true), stage, ROOT);
      const text = status.kind === "tool" ? status.text : status.kind;
      if (shown.at(-1) !== text) shown.push(text);
      // An ACP call's step comes only with its completion, so no finished step ever reads as running.
      expect((rows(activityRun(items, status, status)).at(-1)?.steps ?? []).filter(step => step.verb.startsWith("Running"))).toEqual([]);
    }
    expect(shown).toEqual(["Running tests", "general", "Running a build", "general", "Running a command", "general", "Running a command", "general"]);
    events.push(ev("t1", { type: "turn.done" }));
    const items = threadItems(events, ROOT, false);
    expect(verbs(items)).toEqual([["Ran tests", "Ran a build", "Ran a command", "Ran a command"]]);
    expect(rows(items)[0]).toMatchObject({ head: "Ran tests · Ran a build · Ran 2 commands" });
  });
});
