import { describe, expect, it } from "vitest";
import claudeTasks from "./fixtures/claude-tasks.json";
import codexSubagent from "./fixtures/codex-subagent.json";
import { initialTransport, normalizeClaude, normalizeCodex } from "./transport";
import type { TransportState, TurnStage } from "./types";

// The stage each frame reports (undefined: none), so the renderer's "waiting on subagents" comes only from main.
function claudeStages(frames: readonly unknown[]): (TurnStage | undefined)[] {
  let state: TransportState = initialTransport();
  return frames.map(frame => { const result = normalizeClaude(state, frame, "/repo"); state = result.state; return result.stage; });
}
const SUBAGENTS: TurnStage = { kind: "subagents" };
const GENERAL: TurnStage = { kind: "general" };
const assistant = (...tools: [string, string][]) => ({ type: "assistant", message: { id: "m1", content: tools.map(([id, name]) => ({ type: "tool_use", id, name, input: name === "Agent" ? { description: "Read notes", prompt: "Read." } : { command: "ls" } })) } });
const results = (...ids: string[]) => ({ type: "user", message: { content: ids.map(id => ({ type: "tool_result", tool_use_id: id, content: "ok" })) } });

describe("Claude: waiting only on subagents", () => {
  it("an Agent call alone running is the subagents stage, and its end goes back to general", () => {
    expect(claudeStages([assistant(["a1", "Agent"]), results("a1")])).toEqual([SUBAGENTS, GENERAL]);
  });

  it("two Agent calls: still waiting until the last one ends", () => {
    expect(claudeStages([assistant(["a1", "Agent"], ["a2", "Agent"]), results("a2"), results("a1")])).toEqual([SUBAGENTS, SUBAGENTS, GENERAL]);
  });

  it("an Agent and a Bash call running together are not, until the Bash call ends", () => {
    expect(claudeStages([assistant(["a1", "Agent"], ["b1", "Bash"]), results("b1"), results("a1")])).toEqual([undefined, SUBAGENTS, GENERAL]);
  });

  it("another tool starting while an Agent runs takes the stage back", () => {
    const stages = claudeStages([assistant(["a1", "Agent"]), assistant(["r1", "Read"]), results("a1")]);
    expect(stages[0]).toEqual(SUBAGENTS);
    expect(stages[1]).toBeUndefined();
    expect(stages[2]).toBeUndefined();
  });

  it("an ended Agent call leaves no id behind in waits", () => {
    let state: TransportState = initialTransport();
    for (const frame of [assistant(["a1", "Agent"], ["a2", "Agent"]), results("a1")]) state = normalizeClaude(state, frame, "/repo").state;
    expect(state.waits).toEqual(["a2"]);
    state = normalizeClaude(state, results("a2"), "/repo").state;
    expect(state.waits ?? []).toEqual([]);
  });

  it("a tool without an Agent keeps today's stages", () => {
    expect(claudeStages(claudeTasks["foreground-command"])).not.toContainEqual(SUBAGENTS);
  });

  it("the recorded foreground subagent turn: subagents from its Agent call to its result", () => {
    const frames = claudeTasks.foreground as Record<string, unknown>[];
    const stages = claudeStages(frames);
    const call = frames.findIndex(f => f.type === "assistant"), end = frames.findIndex(f => f.type === "user" && f.parent_tool_use_id == null);
    expect(stages[call]).toEqual(SUBAGENTS);
    expect(stages.slice(call + 1, end)).not.toContainEqual(GENERAL);
    expect(stages[end]).toEqual(GENERAL);
  });
});

describe("Codex: waiting only on subagents", () => {
  const frames = codexSubagent["spawn-and-wait"] as Record<string, any>[];
  const sessionId: string = frames[0]!.result.thread.id;
  const turnId: string = frames.find(f => f.method === "item/started" && f.params.threadId === sessionId)!.params.turnId;
  function codexStages(list: readonly unknown[]): (TurnStage | undefined)[] {
    let state: TransportState = initialTransport();
    return list.map(frame => { const result = normalizeCodex(state, frame, { root: "/repo", sessionId, turnId }); state = result.state; return result.stage; });
  }
  const at = (predicate: (f: Record<string, any>) => boolean) => frames.findIndex(predicate);
  const item = (method: string, type: string, extra: Record<string, unknown> = {}) => ({ method, params: { threadId: sessionId, turnId, item: { type, id: `${type}-1`, ...extra } } });

  it("the recorded turn: a spawned subagent alone is not, the main wait is, and its end goes back to general", () => {
    const stages = codexStages(frames);
    const spawn = at(f => f.params?.item?.type === "subAgentActivity" && f.params.item.kind === "started");
    const waitStart = at(f => f.method === "item/started" && f.params?.item?.type === "collabAgentToolCall");
    const waitEnd = at(f => f.method === "item/completed" && f.params?.item?.type === "collabAgentToolCall");
    expect(stages.slice(0, waitStart)).not.toContainEqual(SUBAGENTS);
    expect(stages[spawn]).toBeUndefined();
    expect(stages[waitStart]).toEqual(SUBAGENTS);
    expect(stages[waitEnd]).toEqual(GENERAL);
  });

  it("a wait while a main-thread command runs is not, until the command ends", () => {
    const wait = { tool: "wait", status: "inProgress" };
    const stages = codexStages([
      item("item/started", "commandExecution", { command: "sleep 5", status: "inProgress" }),
      item("item/started", "collabAgentToolCall", wait),
      item("item/completed", "commandExecution", { command: "sleep 5", status: "completed" }),
      item("item/completed", "collabAgentToolCall", { ...wait, status: "completed" }),
    ]);
    expect(stages).toEqual([undefined, undefined, SUBAGENTS, GENERAL]);
  });

  const wait = { tool: "wait", status: "inProgress" };
  const search = (method: string) => ({ method, params: { threadId: sessionId, turnId, item: { type: "webSearch", id: "search-1", query: "x" } } });
  const collab = (method: string, extra: Record<string, unknown>) => ({ method, params: { threadId: sessionId, turnId, item: { type: "collabAgentToolCall", ...extra } } });

  it("a web search running before the wait starts keeps it from waiting until the search ends", () => {
    expect(codexStages([
      search("item/started"), item("item/started", "collabAgentToolCall", wait), search("item/completed"), item("item/completed", "collabAgentToolCall", { ...wait, status: "completed" }),
    ])).toEqual([undefined, undefined, SUBAGENTS, GENERAL]);
  });

  it("a web search starting during the wait takes the stage back, and its end gives it again", () => {
    expect(codexStages([
      item("item/started", "collabAgentToolCall", wait), search("item/started"), search("item/completed"), item("item/completed", "collabAgentToolCall", { ...wait, status: "completed" }),
    ])).toEqual([SUBAGENTS, GENERAL, SUBAGENTS, GENERAL]);
  });

  it("another collab call running beside the wait keeps it from waiting until it ends", () => {
    const spawn = { id: "spawn-1", tool: "spawnAgent", status: "inProgress" };
    expect(codexStages([
      collab("item/started", spawn), item("item/started", "collabAgentToolCall", wait), collab("item/completed", { ...spawn, status: "completed" }),
    ])).toEqual([undefined, undefined, SUBAGENTS]);
  });

  it("a finished wait leaves no id behind in waits", () => {
    let state: TransportState = initialTransport();
    for (const frame of [item("item/started", "collabAgentToolCall", wait), item("item/completed", "collabAgentToolCall", { ...wait, status: "completed" })]) {
      state = normalizeCodex(state, frame, { root: "/repo", sessionId, turnId }).state;
    }
    expect(state.waits ?? []).toEqual([]);
  });

  it("a collab call other than wait is not", () => {
    expect(codexStages([item("item/started", "collabAgentToolCall", { tool: "spawnAgent", status: "inProgress" })])).toEqual([undefined]);
  });
});
