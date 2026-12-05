import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ConversationEvent, EventPayload, StageSignal, TurnStage } from "../main/conversation/types";
import { initialAcp, normalizeAcp, type AcpTransport } from "../main/conversation/acp";
import { presetMemo } from "../main/designSkills";
import { collapsedSummary, headLevels, headText, threadItems, type ActivityStep, type ThreadItem } from "./threadItems";
import { activityRun, turnOf, turnStatus } from "./turnStatus";
import { headName } from "./editLinesLabel";

const ROOT = "/Users/ada/code/doan";
let seq = 0;
const ev = (turnId: string, payload: Record<string, unknown> | EventPayload): ConversationEvent => ({ v: 1, conversationId: "c1", seq: ++seq, turnId, at: "2026-12-06T00:00:00Z", ...payload } as ConversationEvent);
const turn = (id: string) => [ev(id, { type: "user.message", text: "Make the pricing page easier to scan", anchors: [] }), ev(id, { type: "turn.started" })];
const done = (id: string) => ev(id, { type: "turn.done" });
const COMMAND = { type: "activity", kind: "command", summary: "Running a command" } as const;
const preset = (id: string, presetId: string) => ev(id, { ...COMMAND, action: "preset", preset: presetId });
const doan = (id: string, action: string) => ev(id, { ...COMMAND, action });
const command = (id: string) => ev(id, COMMAND);
const tests = (id: string) => ev(id, { ...COMMAND, action: "test" });
const build = (id: string) => ev(id, { ...COMMAND, action: "build" });
const list = (id: string) => ev(id, { type: "activity", kind: "read", action: "list", summary: "Listed files" });
const search = (id: string) => ev(id, { type: "activity", kind: "read", action: "search", summary: "Searched files" });
const read = (id: string, path: string) => ev(id, { type: "activity", kind: "read", path: `${ROOT}/${path}`, summary: path });
const edit = (id: string, path?: string) => ev(id, { type: "activity", kind: "edit", ...(path ? { path: `${ROOT}/${path}` } : {}), summary: path ?? "Edit" });
const tool = (id: string) => ev(id, { type: "activity", kind: "other", summary: "notion: search" });
const CATALOG = [
  { id: "clarify", title: "Clarify copy", group: "content" }, { id: "critique", title: "Critique the design", group: "review" },
  { id: "gather", title: "Gather design context", group: "start" }, { id: "polish", title: "Polish the details", group: "refine" },
  { id: "alternatives", title: "Generate design alternatives", group: "explore" }, { id: "legacy", title: "Legacy preset" },
];
const rows = (items: readonly ThreadItem[]) => items.filter((item): item is Extract<ThreadItem, { kind: "activity" }> => item.kind === "activity");
// null: this window has no catalog.
const row = (events: ConversationEvent[], presets: typeof CATALOG | null = CATALOG) => rows(threadItems(events, ROOT, false, undefined, undefined, undefined, presets ?? undefined))[0]!;
const verbs = (events: ConversationEvent[], presets: typeof CATALOG | null = CATALOG) => row(events, presets).steps.map(step => step.verb);
const signal = (turnId: string, stage: TurnStage, at: number): StageSignal => ({ conversationId: "c1", turnId, seq: at, rev: at, stage });

describe("a preset read's step", () => {
  test("names the catalog title and the group's icon", () => {
    seq = 0;
    const steps = row([...turn("t1"), preset("t1", "clarify"), preset("t1", "critique"), done("t1")]).steps;
    expect(steps.map(step => [step.verb, step.preset])).toEqual([
      ["Read preset Clarify copy", { id: "clarify", name: "Clarify copy", icon: "text-align-start" }],
      ["Read preset Critique the design", { id: "critique", name: "Critique the design", icon: "scan-eye" }],
    ]);
    expect(steps[0]).toMatchObject({ kind: "command", action: "preset", path: null });
  });
  test("a preset without a group takes the default preset icon", () => {
    seq = 0;
    expect(row([...turn("t1"), preset("t1", "legacy"), done("t1")]).steps[0]!.preset).toEqual({ id: "legacy", name: "Legacy preset", icon: "pencil-sparkles" });
  });
  test("an id this window's catalog lacks, or no catalog at all, reads as the id with the default icon", () => {
    seq = 0;
    const events = [...turn("t1"), preset("t1", "clarify"), preset("t1", "newer"), done("t1")];
    expect(verbs(events, null)).toEqual(["Read preset clarify", "Read preset newer"]);
    expect(row(events).steps[1]!.preset).toEqual({ id: "newer", name: "newer", icon: "pencil-sparkles" });
  });
  test("a record without an action, or a preset action without its id, reads as a command", () => {
    seq = 0;
    const events = [...turn("t1"), command("t1"), ev("t1", { ...COMMAND, action: "preset" }), done("t1")];
    expect(verbs(events)).toEqual(["Ran a command", "Ran a command"]);
    expect(row(events).steps.every(step => step.action === undefined && step.preset === undefined)).toBe(true);
  });
});

describe("a Doan command's step", () => {
  test("reads its own ended words and keeps its action", () => {
    seq = 0;
    const actions = ["doan-check", "doan-ls", "doan-active", "doan-render", "doan-export", "doan-open", "doan-play", "doan-work", "doan-presets"];
    const events = [...turn("t1"), ...actions.map(action => doan("t1", action)), done("t1")];
    expect(verbs(events)).toEqual(["Checked canvases", "Listed canvases", "Read the selection", "Rendered a preview", "Exported a canvas", "Opened a canvas in Doan",
      "Played a prototype", "Updated work status", "Listed presets"]);
    expect(row(events).steps.map(step => step.action)).toEqual(actions);
  });
});

describe("running words", () => {
  test("the indicator and the spinning head read the stage's preset and Doan command words", () => {
    seq = 0;
    const events = turn("t1");
    const items = threadItems(events, ROOT, true, undefined, undefined, undefined, CATALOG);
    const reading = turnStatus(items, turnOf(events, true), signal("t1", { kind: "tool", activity: "command", summary: "Running a command", action: "preset", preset: "clarify" }, seq), ROOT, false, 0, undefined, CATALOG);
    expect(reading).toEqual({ kind: "tool", activity: "command", text: "Reading preset Clarify copy" });
    const noCatalog = turnStatus(items, turnOf(events, true), signal("t1", { kind: "tool", activity: "command", summary: "Running a command", action: "preset", preset: "clarify" }, seq), ROOT);
    expect(noCatalog).toMatchObject({ text: "Reading preset clarify" });
    const words = ["doan-check", "doan-ls", "doan-active", "doan-render", "doan-export", "doan-open", "doan-play", "doan-work", "doan-presets"].map(action =>
      (turnStatus(items, turnOf(events, true), signal("t1", { kind: "tool", activity: "command", summary: "Running a command", action } as TurnStage, seq), ROOT) as { text: string }).text);
    expect(words).toEqual(["Checking canvases", "Listing canvases", "Reading the selection", "Rendering a preview", "Exporting a canvas", "Opening a canvas in Doan",
      "Playing a prototype", "Updating work status", "Listing presets"]);
  });
  test("a Claude or Codex preset read's row and its running step both read the running words", () => {
    seq = 0;
    const events = [...turn("t1"), read("t1", "src/Pricing.tsx"), preset("t1", "critique")];
    const items = threadItems(events, ROOT, true, undefined, undefined, undefined, CATALOG);
    const status = turnStatus(items, turnOf(events, true), null, ROOT, false, 0, undefined, CATALOG);
    expect(status).toMatchObject({ kind: "tool", text: "Reading preset Critique the design" });
    expect(rows(activityRun(items, status, null))[0]).toMatchObject({ running: true, head: "Reading preset Critique the design",
      steps: [{ verb: "Read" }, { verb: "Reading preset Critique the design" }] });
  });
});

const steps = (events: ConversationEvent[], presets: typeof CATALOG | null = CATALOG): ActivityStep[] => row([...turn("t1"), ...events, done("t1")], presets).steps;

describe("collapsedSummary", () => {
  test("groups by kind in a fixed order, with singular and plural words", () => {
    seq = 0;
    const summary = collapsedSummary(steps([command("t1"), edit("t1", "a.ts"), tests("t1"), preset("t1", "clarify"), edit("t1", "b.ts"), command("t1")]));
    expect(summary.groups.map(group => group.text)).toEqual(["Preset Clarify copy", "Edited 2 files", "Ran tests", "Ran 2 commands"]);
    expect(headLevels(summary)[0]).toEqual({ groups: summary.groups.slice(0, 3), rest: 2 });
    expect(headText(headLevels(summary)[0]!)).toBe("Preset Clarify copy · Edited 2 files · Ran tests · 2 more steps");
    expect(summary.name).toBe("Read preset Clarify copy, Edited 2 files, Ran tests, 2 more steps");
  });
  test("counts distinct paths; an edit or read without a path counts as one each", () => {
    seq = 0;
    expect(collapsedSummary(steps([edit("t1", "a.ts"), edit("t1", "a.ts"), read("t1", "a.ts")])).groups.map(group => group.text)).toEqual(["Edited a file", "Read a file"]);
    seq = 0;
    expect(collapsedSummary(steps([edit("t1"), edit("t1"), edit("t1", "a.ts"), read("t1", "a.ts"), read("t1", "b.ts")])).groups.map(group => group.text)).toEqual(["Edited 3 files", "Read 2 files"]);
  });
  test("several presets: the first title, +N for the others, a preset read twice counted once", () => {
    seq = 0;
    const summary = collapsedSummary(steps([preset("t1", "critique"), preset("t1", "clarify"), preset("t1", "critique"), preset("t1", "polish"), edit("t1", "a.ts")]));
    expect(summary.groups[0]).toEqual({ text: "Preset Critique the design", more: 2, steps: 4 });
    expect(summary.name).toBe("Read preset Critique the design and 2 more presets, Edited a file");
    seq = 0;
    expect(collapsedSummary(steps([preset("t1", "critique"), preset("t1", "clarify"), edit("t1", "a.ts")])).name).toBe("Read preset Critique the design and 1 more preset, Edited a file");
  });
  test("without the catalog the preset group uses the id", () => {
    seq = 0;
    expect(collapsedSummary(steps([preset("t1", "clarify"), edit("t1", "a.ts")], null)).groups[0]!.text).toBe("Preset clarify");
  });
  test("tests and builds once each; list and search; other tools counted", () => {
    seq = 0;
    expect(collapsedSummary(steps([tests("t1"), build("t1"), tests("t1"), search("t1"), list("t1"), tool("t1"), tool("t1")])).groups.map(group => group.text))
      .toEqual(["Ran tests", "Ran a build", "Listed files", "Searched files", "Used 2 tools"]);
    seq = 0;
    expect(collapsedSummary(steps([read("t1", "a.ts"), tool("t1")])).groups.map(group => group.text)).toEqual(["Read a file", "Used a tool"]);
  });
  test("Doan commands keep the order they first ran in and count previews and exports", () => {
    seq = 0;
    const summary = collapsedSummary(steps([doan("t1", "doan-render"), edit("t1", "a.ts"), doan("t1", "doan-check"), doan("t1", "doan-render"), doan("t1", "doan-check"), doan("t1", "doan-work")]));
    expect(summary.groups.map(group => group.text)).toEqual(["Edited a file", "Rendered 2 previews", "Checked canvases", "Updated work status"]);
    expect(headText(headLevels(summary)[0]!)).toBe("Edited a file · Rendered 2 previews · Checked canvases · 1 more step");
    seq = 0;
    expect(collapsedSummary(steps([build("t1"), doan("t1", "doan-export"), doan("t1", "doan-export")])).groups.map(group => group.text)).toEqual(["Ran a build", "Exported 2 canvases"]);
  });
  test("a record from before this change reads by kind", () => {
    seq = 0;
    expect(headText(headLevels(collapsedSummary(steps([command("t1"), edit("t1", "a.ts")])))[0]!)).toBe("Edited a file · Ran a command");
  });
  test("a one-step row's head is the step itself", () => {
    seq = 0;
    const one = collapsedSummary(steps([preset("t1", "clarify")]));
    expect(one).toMatchObject({ groups: [{ text: "Read preset Clarify copy", steps: 1 }], steps: 1, name: "Read preset Clarify copy" });
    seq = 0;
    expect(collapsedSummary(steps([edit("t1", "src/pages/PricingFaq.tsx")])).name).toBe("Edited src/pages/PricingFaq.tsx");
    seq = 0;
    expect(collapsedSummary(steps([tests("t1")])).name).toBe("Ran tests");
  });
  test("Codex's MCP startup line leaves the summary and stays a step", () => {
    seq = 0;
    const events = [ev("t1", { type: "activity", kind: "other", summary: "Notion wasn’t ready, so this turn started without it." }), preset("t1", "clarify"), edit("t1", "a.ts"), edit("t1", "b.ts")];
    const item = row([...turn("t1"), ...events, done("t1")]);
    expect(item.steps).toHaveLength(4);
    expect(item.head).toBe("Preset Clarify copy · Edited 2 files");
    expect(collapsedSummary(item.steps).steps).toBe(3);
  });
});

describe("headLevels", () => {
  const summaryOf = (count: number) => {
    seq = 0;
    const kinds = [() => preset("t1", "clarify"), () => edit("t1", "a.ts"), () => tests("t1"), () => doan("t1", "doan-check"), () => command("t1"), () => list("t1")];
    return collapsedSummary(steps(kinds.slice(0, count).map(make => make())));
  };
  test("folds trailing groups into N more steps, never one group alone before any is folded", () => {
    expect(headLevels(summaryOf(2)).map(level => headText(level))).toEqual(["Preset Clarify copy · Edited a file"]);
    expect(headLevels(summaryOf(3)).map(level => headText(level))).toEqual(["Preset Clarify copy · Edited a file · Ran tests", "Preset Clarify copy · 2 more steps"]);
    expect(headLevels(summaryOf(5)).map(level => headText(level))).toEqual([
      "Preset Clarify copy · Edited a file · Ran tests · 2 more steps", "Preset Clarify copy · Edited a file · 3 more steps", "Preset Clarify copy · 4 more steps"]);
  });
  test("a one-step row has one level", () => {
    expect(headLevels(summaryOf(1)).map(level => headText(level))).toEqual(["Read preset Clarify copy"]);
  });
  test("the accessible name is the whole summary before folding with the line counts in words", () => {
    seq = 0;
    const summary = collapsedSummary(steps([preset("t1", "clarify"), edit("t1", "a.ts")]));
    expect(headName(summary, { added: 6, removed: 2 })).toBe("Read preset Clarify copy, Edited a file, 6 lines added, 2 removed");
    expect(headName(summary, undefined)).toBe("Read preset Clarify copy, Edited a file");
  });
});

describe("a finished row's item", () => {
  test("its head is the summary's unfolded text", () => {
    seq = 0;
    expect(row([...turn("t1"), preset("t1", "clarify"), edit("t1", "a.ts"), done("t1")])).toMatchObject({ running: false, head: "Preset Clarify copy · Edited a file" });
  });
  test("while the indicator names no tool the row shows the summary so far", () => {
    seq = 0;
    const events = [...turn("t1"), preset("t1", "clarify"), edit("t1", "a.ts")];
    const items = threadItems(events, ROOT, true, undefined, undefined, undefined, CATALOG);
    expect(rows(activityRun(items, { kind: "general" }, null))[0]).toMatchObject({ running: false, head: "Preset Clarify copy · Edited a file" });
    expect(rows(activityRun(items, { kind: "tool", activity: "command", text: "Running a command" }, null))[0]).toMatchObject({ running: true, head: "Running a command" });
  });
});

// Recorded ACP order (postmortem 2026-12-05 "After Allow, an ACP turn indicator…"): the call is staged as it starts and
// written as an activity only when it completes, so the indicator and the row read through the renderer's rules.
describe("ACP replay through threadItems and turnStatus", () => {
  beforeEach(() => { presetMemo.remember({ v: 1, ok: true, result: { version: "1", presets: [{ id: "clarify", title: "Clarify copy", description: "", scope: "", group: "content" }] } }); });
  afterEach(() => { presetMemo.remember({ v: 1, ok: true, result: { version: "1", presets: [] } }); });

  const update = (u: Record<string, unknown>) => u;
  const execute = (id: string, command: string) => update({ sessionUpdate: "tool_call", toolCallId: id, kind: "execute", title: "Run command", status: "pending", rawInput: { command } });
  const end = (id: string) => update({ sessionUpdate: "tool_call_update", toolCallId: id, status: "completed" });
  // Each update's events go into the history with the stage signal it set, as main's runner writes them.
  function replay(updates: Record<string, unknown>[]) {
    seq = 0;
    let state: AcpTransport = initialAcp("t1"), stage: StageSignal | null = null;
    const events = turn("t1"), seen: { status: unknown; row: unknown }[] = [];
    for (const u of updates) {
      const r = normalizeAcp(state, u as never, ROOT);
      state = r.state;
      for (const payload of r.events) events.push(ev("t1", payload));
      if (r.stage) stage = signal("t1", r.stage, seq);
      const items = threadItems(events, ROOT, true, undefined, undefined, undefined, CATALOG);
      const status = turnStatus(items, turnOf(events, true), stage, ROOT, false, 0, undefined, CATALOG);
      seen.push({ status, row: rows(activityRun(items, status, status))[0] });
    }
    return seen;
  }

  test("a preset read runs as Reading preset in the indicator and the last row, and ends as Read preset", () => {
    const seen = replay([execute("p", "doan design-skill clarify --json"), end("p")]);
    expect(seen[0]!.status).toEqual({ kind: "tool", activity: "command", text: "Reading preset Clarify copy" });
    expect(seen[1]!.status).toEqual({ kind: "general" });
    expect(seen[1]!.row).toMatchObject({ running: false, head: "Read preset Clarify copy", steps: [{ verb: "Read preset Clarify copy", action: "preset" }] });
  });
  test("a Doan command after a preset read: the finished preset row spins with the command's words", () => {
    const seen = replay([execute("p", "doan design-skill clarify"), end("p"), execute("c", "doan check --json"), end("c")]);
    expect(seen[2]!.status).toMatchObject({ kind: "tool", text: "Checking canvases" });
    expect(seen[2]!.row).toMatchObject({ running: true, head: "Checking canvases", steps: [{ verb: "Read preset Clarify copy" }] });
    expect(seen[3]!.row).toMatchObject({ running: false, head: "Preset Clarify copy · Checked canvases" });
  });
  // The runner stages the permitted call (pending) just before its request; after Allow that stage goes on, so the
  // indicator names the command, never the finished preset read above it.
  test("Allow order: a doan check asked after a preset read reads Checking canvases once allowed", () => {
    seq = 0;
    let state: AcpTransport = initialAcp("t1"), stage: StageSignal | null = null;
    const events = turn("t1");
    const apply = (u: Record<string, unknown>) => {
      const r = normalizeAcp(state, u as never, ROOT);
      state = r.state;
      for (const payload of r.events) events.push(ev("t1", payload));
      if (r.stage) stage = signal("t1", r.stage, seq);
    };
    const status = () => {
      const items = threadItems(events, ROOT, true, undefined, undefined, undefined, CATALOG);
      const shown = turnStatus(items, turnOf(events, true), stage, ROOT, false, 0, undefined, CATALOG);
      return { shown, row: rows(activityRun(items, shown, shown))[0] };
    };
    apply(execute("p", "doan design-skill clarify")); apply(end("p"));
    apply(execute("c", "doan check"));
    const options = [{ id: "a", label: "Allow once", kind: "allow" }, { id: "d", label: "Deny", kind: "deny" }];
    events.push(ev("t1", { type: "permission.request", requestId: "r1", tool: "Run command", summary: "doan check", options }));
    expect(status().shown).toEqual({ kind: "waiting" });
    events.push(ev("t1", { type: "permission.resolved", requestId: "r1", optionId: "a" }));
    expect(status().shown).toEqual({ kind: "tool", activity: "command", text: "Checking canvases" });
    apply(end("c"));
    expect(status().shown).toEqual({ kind: "general" });
    expect(rows(threadItems(events, ROOT, true, undefined, undefined, undefined, CATALOG)).flatMap(row => row.steps.map(step => step.verb))).toEqual(["Read preset Clarify copy", "Checked canvases"]);
  });
});
