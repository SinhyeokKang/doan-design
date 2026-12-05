import { describe, expect, test, vi } from "vitest";
import type { ConversationEvent, StageSignal, TurnStage } from "../main/conversation/types";
import { threadItems, withSending, type ThreadItem } from "./threadItems";
import { activityRun, BACKGROUND_STOP_FAILED, backgroundLine, drawingCards, elapsedText, newerStage, settle, SETTLE_MS, stopBackground, threadTurn, turnAnnouncement, turnOf, turnStatus, turnText, type Settled, type TurnStatus } from "./turnStatus";

const ROOT = "/Users/ada/code/doan";
let seq = 0;
const ev = (turnId: string, payload: Record<string, unknown>, at = "2026-11-06T10:00:00.000Z"): ConversationEvent =>
  ({ v: 1, conversationId: "c1", seq: ++seq, turnId, at, ...payload } as ConversationEvent);
const turn = (id: string, at = "2026-11-06T10:00:00.000Z") => [ev(id, { type: "user.message", text: "Draw it", anchors: [] }, at), ev(id, { type: "turn.started" }, at)];
const options = [{ id: "a", label: "Allow once", kind: "allow" }, { id: "d", label: "Deny", kind: "deny" }];
const signal = (turnId: string, stage: TurnStage, at: number, rev = at): StageSignal => ({ conversationId: "c1", turnId, seq: at, rev, stage });
const statusOf = (events: ConversationEvent[], stage: StageSignal | null = null, live = true) =>
  turnStatus(threadItems(events, ROOT, live), turnOf(events, live), stage, ROOT);

describe("turnStatus", () => {
  test("none after each kind of terminal, for a folded turn and before any turn", () => {
    seq = 0;
    for (const end of [{ type: "turn.done" }, { type: "turn.failed", code: "unknown" }, { type: "interrupted", reason: "user" }]) {
      const events = [...turn("t1"), ev("t1", end)];
      expect(statusOf(events, signal("t1", { kind: "thinking" }, seq))).toEqual({ kind: "none" });
    }
    expect(statusOf(turn("t2"), null, false)).toEqual({ kind: "none" });
    expect(statusOf([])).toEqual({ kind: "none" });
  });

  test("general from the message's entry, waiting while a card asks, replying while text streams", () => {
    seq = 0;
    const events = turn("t1");
    expect(statusOf(events)).toEqual({ kind: "general" });
    events.push(ev("t1", { type: "permission.request", requestId: "r1", tool: "Bash", summary: "Run doan check", options }));
    expect(statusOf(events, signal("t1", { kind: "thinking" }, seq))).toEqual({ kind: "waiting" });
    seq = 0;
    const asked = [...turn("t1"), ev("t1", { type: "question.request", requestId: "q1", questions: [{ id: "0", header: "", question: "Which?", options: [{ label: "A" }], multiSelect: false, other: false }] })];
    expect(statusOf(asked)).toEqual({ kind: "waiting" });
    seq = 0;
    const replying = [...turn("t1"), ev("t1", { type: "message.delta", messageId: "m1", text: "I made" })];
    // The reply wins over a stage sent before its text (and after, as the text streams on).
    expect(statusOf(replying, signal("t1", { kind: "thinking" }, seq))).toEqual({ kind: "reply" });
    replying.push(ev("t1", { type: "message.done", messageId: "m1", text: "I made it." }));
    expect(statusOf(replying)).toEqual({ kind: "general" });
  });

  test("a stage counts only for this turn and only while no event came after it", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "read", path: `${ROOT}/src/App.tsx`, summary: "src/App.tsx" })];
    expect(statusOf(events, signal("t1", { kind: "thinking" }, seq))).toEqual({ kind: "thinking" });
    expect(statusOf(events, signal("t1", { kind: "general" }, seq))).toEqual({ kind: "general" });
    // Older than the activity: the event rule decides.
    expect(statusOf(events, signal("t1", { kind: "thinking" }, seq - 1))).toEqual({ kind: "tool", activity: "read", text: "Reading src/App.tsx", step: "s3" });
    // Another turn's stage.
    expect(statusOf(events, signal("t0", { kind: "thinking" }, seq + 5))).toEqual({ kind: "tool", activity: "read", text: "Reading src/App.tsx", step: "s3" });
  });

  test("tool stages read as the activity rows do; Codex listFiles and search read as Reading files", () => {
    seq = 0;
    const events = turn("t1");
    const tool = (stage: Omit<Extract<TurnStage, { kind: "tool" }>, "kind">) => statusOf(events, signal("t1", { kind: "tool", ...stage }, seq));
    expect(tool({ activity: "read", path: `${ROOT}/src/App.tsx`, summary: "src/App.tsx" })).toEqual({ kind: "tool", activity: "read", text: "Reading src/App.tsx" });
    expect(tool({ activity: "read", path: "/etc/hosts", summary: "/etc/hosts" })).toEqual({ kind: "tool", activity: "read", text: "Reading /etc/hosts" });
    // Main leaves the folder out of a Codex listFiles or search (transport.ts codexReadStage).
    expect(tool({ activity: "read", summary: "Reading files" })).toEqual({ kind: "tool", activity: "read", text: "Reading files" });
    // The summary is words only, never what decides the form; a path present is shown.
    expect(tool({ activity: "read", path: "Reading files", summary: "Reading files" })).toEqual({ kind: "tool", activity: "read", text: "Reading Reading files" });
    expect(tool({ activity: "read", path: `${ROOT}/src/App.tsx`, summary: "Reading files" })).toEqual({ kind: "tool", activity: "read", text: "Reading src/App.tsx" });
    expect(tool({ activity: "edit", path: "src/a.ts", summary: "Reading files" })).toEqual({ kind: "tool", activity: "edit", text: "Editing src/a.ts" });
    expect(tool({ activity: "edit", path: "src/a.ts", summary: "Edit a.ts" })).toEqual({ kind: "tool", activity: "edit", text: "Editing src/a.ts" });
    expect(tool({ activity: "command", summary: "Running a command" })).toEqual({ kind: "tool", activity: "command", text: "Running a command" });
    expect(tool({ activity: "other", summary: "Fetch the page" })).toEqual({ kind: "tool", activity: "other", text: "Fetch the page" });
  });

  test("without a stage: the last activity, the tool before an Allow, general after a Deny and over MCP startup lines", () => {
    seq = 0;
    const command = [...turn("t1"), ev("t1", { type: "activity", kind: "command", summary: "Running a command" })];
    expect(statusOf(command)).toEqual({ kind: "tool", activity: "command", text: "Running a command", step: "s3" });
    const asked = [...command, ev("t1", { type: "permission.request", requestId: "r1", tool: "Bash", summary: "Run doan check", options })];
    expect(statusOf([...asked, ev("t1", { type: "permission.resolved", requestId: "r1", optionId: "a" })])).toEqual({ kind: "tool", activity: "command", text: "Running a command", step: "s3" });
    expect(statusOf([...asked, ev("t1", { type: "permission.resolved", requestId: "r1", optionId: "d" })])).toEqual({ kind: "general" });
    seq = 0;
    const waiting = [...turn("t1"), ev("t1", { type: "activity", kind: "other", summary: "Waiting for Notion" })];
    expect(statusOf(waiting)).toEqual({ kind: "general" });
    waiting.push(ev("t1", { type: "activity", kind: "other", summary: "Notion wasn’t ready, so this turn started without it." }));
    expect(statusOf(waiting)).toEqual({ kind: "general" });
  });

  // Recorded order of a Copilot / Grok Build turn: an ACP activity is a completed call, and the call the permission is
  // for is staged (pending) just before its request. After Allow that stage goes on, never the finished step's words.
  test("after Allow, the stage held before the request goes on; an ACP turn never names its finished step", () => {
    seq = 0;
    const tests = [...turn("t1"), ev("t1", { type: "activity", kind: "command", summary: "Running a command", callId: "c1", action: "test" })];
    const build = signal("t1", { kind: "tool", activity: "command", summary: "Running a command", action: "build" }, seq);
    const asked = [...tests, ev("t1", { type: "permission.request", requestId: "r1", tool: "npm run build", summary: "npm run build", options })];
    expect(statusOf(asked, build)).toEqual({ kind: "waiting" });
    const allowed = [...asked, ev("t1", { type: "permission.resolved", requestId: "r1", optionId: "a" })];
    expect(statusOf(allowed, build)).toEqual({ kind: "tool", activity: "command", text: "Running a build" });
    // A Deny ends that call: general, as before.
    expect(statusOf([...asked, ev("t1", { type: "permission.resolved", requestId: "r1", optionId: "d" })], build)).toEqual({ kind: "general" });
    // Any event after the Allow ages the stage again.
    expect(statusOf([...allowed, ev("t1", { type: "message.done", messageId: "m1", text: "Building." })], build)).toEqual({ kind: "general" });
  });

  test("Send now's message in flight and a steered message mid-turn: event rule, time from the turn's start", () => {
    seq = 0;
    const events = [...turn("t1", "2026-11-06T10:00:00.000Z"), ev("t1", { type: "message.done", messageId: "m1", text: "Done." })];
    const sending = withSending(threadItems(events, ROOT, true), [{ id: "q1", text: "Also this", anchors: [], attachments: [] }]);
    expect(turnStatus(sending, turnOf(events, true), null, ROOT)).toEqual({ kind: "general" });
    const thinking = signal("t1", { kind: "thinking" }, seq);
    events.push(ev("t1", { type: "user.message", text: "Also this", anchors: [] }, "2026-11-06T10:00:30.000Z"));
    expect(turnOf(events, true)).toMatchObject({ turnId: "t1", at: "2026-11-06T10:00:00.000Z", lastSeq: seq });
    expect(statusOf(events, thinking)).toEqual({ kind: "general" });
  });

  test("Send now's message in flight under a running tool: the status is judged above it, so it still names the tool", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "command", summary: "Running a command" })];
    const sending = withSending(threadItems(events, ROOT, true), [{ id: "q1", text: "Also this", anchors: [], attachments: [] }]);
    expect(turnStatus(sending, turnOf(events, true), null, ROOT)).toEqual({ kind: "tool", activity: "command", text: "Running a command", step: "s3" });
  });

  // main appends and pushes a turn's opening user.message and turn.started separately, so a render can see
  // the message alone; the indicator is there from that render.
  test("the next turn's message alone opens its turn, until its turn.started arrives", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "message.done", messageId: "m1", text: "Done." }), ev("t1", { type: "turn.done" }),
      ev("t2", { type: "user.message", text: "Next", anchors: [] }, "2026-11-06T10:01:00.000Z")];
    expect(turnOf(events, true)).toEqual({ turnId: "t2", at: "2026-11-06T10:01:00.000Z", lastSeq: seq, live: true, ended: false });
    expect(statusOf(events)).toEqual({ kind: "general" });
    expect(statusOf(events, signal("t1", { kind: "thinking" }, seq))).toEqual({ kind: "general" });
    expect(statusOf(events, null, false)).toEqual({ kind: "none" });
    events.push(ev("t2", { type: "turn.started" }, "2026-11-06T10:01:00.010Z"));
    expect(turnOf(events, true)).toEqual({ turnId: "t2", at: "2026-11-06T10:01:00.010Z", lastSeq: seq, live: true, ended: false });
    // A first turn's message alone, as a thread tracked before its read could merge it.
    seq = 0;
    expect(turnOf([ev("t1", { type: "user.message", text: "Draw it", anchors: [] })], true)).toMatchObject({ turnId: "t1", ended: false });
  });

  // PRODUCT 'Turn indicator': main marks the summary `stopping` on Stop, though the turn's end may be held.
  test("a Stop main has taken hides the indicator at once, whatever the turn is doing", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "command", summary: "Running a command" })];
    const items = threadItems(events, ROOT, true);
    expect(turnStatus(items, turnOf(events, true), signal("t1", { kind: "thinking" }, seq), ROOT, true)).toEqual({ kind: "none" });
    expect(turnStatus(items, turnOf(events, true), null, ROOT, false)).toEqual({ kind: "tool", activity: "command", text: "Running a command", step: "s3" });
    expect(threadTurn(events, items, true, null, ROOT, true)).toMatchObject({ turnId: "t1", status: { kind: "none" } });
    expect(threadTurn(events, items, true, null, ROOT)).toMatchObject({ turnId: "t1", status: { kind: "tool", activity: "command" } });
  });

  // A turn's canvas cards sit at its end (threadItems), below whatever the indicator reads.
  test("trailing canvas cards are skipped: the event rule's tool, a streaming reply and Send now's message read as without them", () => {
    seq = 0;
    const drawn = (path: string) => ev("t1", { type: "canvas.drawn", canvas: { path } });
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "edit", path: `${ROOT}/.doan/canvases/a.html`, summary: "Edit" }), drawn(".doan/canvases/a.html"), drawn(".doan/canvases/b.html")];
    expect(threadItems(events, ROOT, true).map(item => item.kind)).toEqual(["user", "activity", "canvasCard", "canvasCard"]);
    expect(statusOf(events)).toEqual({ kind: "tool", activity: "edit", text: "Editing .doan/canvases/a.html", step: "s3" });
    const sending = withSending(threadItems(events, ROOT, true), [{ id: "q1", text: "Also this", anchors: [], attachments: [] }]);
    expect(sending.map(item => item.kind)).toEqual(["user", "activity", "canvasCard", "canvasCard", "user"]);
    expect(turnStatus(sending, turnOf(events, true), null, ROOT)).toEqual({ kind: "tool", activity: "edit", text: "Editing .doan/canvases/a.html", step: "s3" });
    events.push(ev("t1", { type: "message.delta", messageId: "m1", text: "Drawing" }));
    expect(statusOf(events)).toEqual({ kind: "reply" });
  });

  // main writes canvas.drawn when a folder refresh lists the canvas, not when the agent acts, so it never makes a stage
  // older than the turn.
  test("a canvas.drawn written after a stage leaves that stage current", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "edit", path: `${ROOT}/.doan/canvases/a.html`, summary: "Edit" })];
    const thinking = signal("t1", { kind: "thinking" }, seq);
    events.push(ev("t1", { type: "canvas.drawn", canvas: { path: ".doan/canvases/a.html", id: "a" } }));
    expect(turnOf(events, true)).toMatchObject({ lastSeq: seq - 1 });
    expect(statusOf(events, thinking)).toEqual({ kind: "thinking" });
    // A real event after it still supersedes the stage.
    events.push(ev("t1", { type: "activity", kind: "command", summary: "Running a command" }));
    expect(statusOf(events, thinking)).toEqual({ kind: "tool", activity: "command", text: "Running a command", step: `s${seq}` });
  });

  test("a queue starting the next turn at once: the earlier turn's stage is ignored", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "message.done", messageId: "m1", text: "Done." }), ev("t1", { type: "turn.done" }), ...turn("t2")];
    expect(statusOf(events, signal("t1", { kind: "thinking" }, seq + 1))).toEqual({ kind: "general" });
    expect(statusOf(events, signal("t2", { kind: "thinking" }, seq))).toEqual({ kind: "thinking" });
  });
});

// The thread's last activity row follows the indicator's shown status, so the two read alike.
describe("activityRun", () => {
  const row = (items: readonly ThreadItem[]) => items.filter(item => item.kind === "activity").at(-1);
  const command = () => { seq = 0; return [...turn("t1"), ev("t1", { type: "activity", kind: "command", summary: "Running a command" })]; };
  const runOf = (events: ConversationEvent[], stage: StageSignal | null, acp = false, live = true) => {
    const items = threadItems(events, ROOT, live);
    const status = turnStatus(items, turnOf(events, live), stage, ROOT);
    return activityRun(items, status, acp ? status : null);
  };

  test("a Claude or Codex tool the event rule names: the row runs with the indicator's words and its command step runs", () => {
    expect(row(runOf(command(), null))).toEqual({ kind: "activity", key: "a3", running: true, head: "Running a command",
      steps: [{ key: "s3", kind: "command", verb: "Running a command", path: null }] });
    seq = 0;
    const read = [...turn("t1"), ev("t1", { type: "activity", kind: "read", path: `${ROOT}/src/App.tsx`, summary: "src/App.tsx" })];
    expect(row(runOf(read, null))).toMatchObject({ running: true, head: "Reading src/App.tsx", steps: [{ verb: "Read", path: "src/App.tsx" }] });
  });

  test("the general stage sent with the tool's result (same seq): step count, the command ran", () => {
    const events = command();
    expect(row(runOf(events, signal("t1", { kind: "general" }, seq)))).toEqual({ kind: "activity", key: "a3", running: false, head: "Ran a command",
      steps: [{ key: "s3", kind: "command", verb: "Ran a command", path: null }] });
  });

  test("another tool's stage wins: the row runs with that tool's words and leaves its own step's verb", () => {
    const events = command();
    expect(row(runOf(events, signal("t1", { kind: "tool", activity: "read", path: `${ROOT}/src/b.ts`, summary: "src/b.ts" }, seq)))).toMatchObject({
      running: true, head: "Reading src/b.ts", steps: [{ verb: "Ran a command" }] });
    // A command stage is another tool too: its words are the same, the step stays as it ran.
    expect(row(runOf(events, signal("t1", { kind: "tool", activity: "command", summary: "Running a command" }, seq)))).toMatchObject({
      running: true, head: "Running a command", steps: [{ verb: "Ran a command" }] });
    // Codex listFiles and search read as the indicator does, not as the step's summary.
    expect(row(runOf(events, signal("t1", { kind: "tool", activity: "read", summary: "Reading files" }, seq)))).toMatchObject({ running: true, head: "Reading files" });
  });

  test("ACP: a completed activity without a stage is a step count; a running tool's stage makes the row run", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "read", path: `${ROOT}/a.ts`, summary: "a.ts" })];
    expect(row(runOf(events, null, true))).toEqual({ kind: "activity", key: "a3", running: false, head: "Read a.ts", steps: [{ key: "s3", kind: "read", verb: "Read", path: "a.ts" }] });
    // A stage older than the activity loses to the event rule, which names the completed tool.
    expect(row(runOf(events, signal("t1", { kind: "tool", activity: "command", summary: "Running a command" }, seq - 1), true))).toMatchObject({ running: false, head: "Read a.ts" });
    // The tool still running may not be a step yet.
    expect(row(runOf(events, signal("t1", { kind: "tool", activity: "command", summary: "Running a command" }, seq), true))).toMatchObject({
      running: true, head: "Running a command", steps: [{ verb: "Read" }] });
    expect(row(runOf([...events, ev("t1", { type: "activity", kind: "command", summary: "Running a command" })], null, true))).toMatchObject({
      running: false, head: "Ran a command · Read a file", steps: [{ verb: "Read" }, { verb: "Ran a command" }] });
  });

  // The indicator holds the tool stage for the settle time after the general stage replaced it; the ACP row reads the
  // latest status too, so a row born from a completion does not run meanwhile (Antigravity, one command).
  const acpRow = (steps: [ConversationEvent[], StageSignal | null, number][]) => {
    let held: Settled | null = null, drawn: ThreadItem | undefined;
    for (const [events, stage, at] of steps) {
      const items = threadItems(events, ROOT, true), status = turnStatus(items, turnOf(events, true), stage, ROOT);
      held = settle(held, status, at);
      drawn = row(activityRun(items, held.shown, status));
    }
    return { drawn, shown: held!.shown };
  };

  test("ACP: a row born from its tool's completion does not run while the indicator still holds that tool's stage", () => {
    seq = 0;
    const started = turn("t1"), tool = signal("t1", { kind: "tool", activity: "command", summary: "Running a command" }, 2);
    const done = [...started, ev("t1", { type: "activity", kind: "command", summary: "Running a command" })];
    const general = signal("t1", { kind: "general" }, 3);
    // The completed activity alone (its stage not in yet), then the general stage 4 ms later, then past the settle time.
    expect(acpRow([[started, tool, 0], [done, tool, 1000]]).drawn).toMatchObject({ running: false, head: "Ran a command", steps: [{ verb: "Ran a command" }] });
    const held = acpRow([[started, tool, 0], [done, tool, 1000], [done, general, 1004]]);
    expect(held.shown).toMatchObject({ kind: "tool", text: "Running a command" });
    expect(held.drawn).toMatchObject({ running: false, head: "Ran a command" });
    expect(acpRow([[started, tool, 0], [done, tool, 1000], [done, general, 1004], [done, general, 1004 + SETTLE_MS]]).drawn).toMatchObject({ running: false, head: "Ran a command" });
  });

  test("ACP: a completion followed at once by the next tool's stage does not run with the completed tool's words while the indicator settles (Antigravity, command then read)", () => {
    seq = 0;
    const started = turn("t1"), command = signal("t1", { kind: "tool", activity: "command", summary: "Running a command" }, 2);
    const done = [...started, ev("t1", { type: "activity", kind: "command", summary: "Running a command" })];
    const read = signal("t1", { kind: "tool", activity: "read", path: `${ROOT}/src/b.ts`, summary: "src/b.ts" }, 3);
    const held = acpRow([[started, command, 0], [done, read, 1000]]);
    expect(held.shown).toMatchObject({ kind: "tool", text: "Running a command" });
    expect(held.drawn).toMatchObject({ running: false, head: "Ran a command", steps: [{ verb: "Ran a command" }] });
    // Once the indicator settles on the next tool, the row runs with its words.
    expect(acpRow([[started, command, 0], [done, read, 1000], [done, read, 1000 + SETTLE_MS]]).drawn).toMatchObject({
      running: true, head: "Reading src/b.ts", steps: [{ verb: "Ran a command" }] });
  });

  test("ACP: a row born from one completion runs while another tool's stage still runs (Copilot, parallel commands)", () => {
    seq = 0;
    const started = turn("t1"), stage = (at: number) => signal("t1", { kind: "tool", activity: "command", summary: "Running a command" }, at);
    const first = [...started, ev("t1", { type: "activity", kind: "command", summary: "Running a command" })];
    const second = [...first, ev("t1", { type: "activity", kind: "command", summary: "Running a command" })];
    expect(acpRow([[started, stage(2), 0], [first, stage(3), 1004]]).drawn).toMatchObject({ running: true, head: "Running a command", steps: [{ verb: "Ran a command" }] });
    expect(acpRow([[started, stage(2), 0], [first, stage(3), 1004], [second, stage(4), 3006]]).drawn).toMatchObject({
      running: true, head: "Running a command", steps: [{ verb: "Ran a command" }, { verb: "Ran a command" }] });
    // The last completion's general stage stops the row once the indicator shows it.
    const last = [...second, ev("t1", { type: "activity", kind: "command", summary: "Running a command" })];
    expect(acpRow([[started, stage(2), 0], [first, stage(3), 1004], [last, signal("t1", { kind: "general" }, 5), 5000]]).drawn).toMatchObject({ running: false, head: "Ran 3 commands" });
  });

  test("thinking, general, replying, waiting and none: step count", () => {
    const items = threadItems(command(), ROOT, true);
    for (const status of [{ kind: "thinking" }, { kind: "general" }, { kind: "reply" }, { kind: "waiting" }, { kind: "none" }] as TurnStatus[]) {
      expect(row(activityRun(items, status, null))).toMatchObject({ running: false, head: "Ran a command", steps: [{ verb: "Ran a command" }] });
    }
  });

  test("an ended turn and a turn folded by a restart: step count", () => {
    const ended = [...command(), ev("t1", { type: "turn.done" })];
    expect(row(runOf(ended, null))).toMatchObject({ running: false, head: "Ran a command" });
    expect(runOf(command(), null, false, false).at(-1)).toMatchObject({ kind: "end", end: { kind: "interrupted", reason: "crashed" } });
    expect(row(runOf(command(), null, false, false))).toMatchObject({ running: false, head: "Ran a command" });
  });

  test("a Codex MCP startup line keeps its sentence while the turn runs, whatever the stage says", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "other", summary: "Waiting for Notion" })];
    expect(row(runOf(events, null))).toEqual({ kind: "activity", key: "a3", running: true, head: "Waiting for Notion",
      steps: [{ key: "s3", kind: "other", verb: "Waiting for Notion", path: null, sentence: true }] });
    expect(row(runOf(events, signal("t1", { kind: "thinking" }, seq)))).toMatchObject({ running: true, head: "Waiting for Notion" });
    expect(row(runOf([...events, ev("t1", { type: "turn.done" })], null))).toMatchObject({ running: false, head: "Waiting for Notion" });
  });

  test("only the thread's last item: a reply or a card after the row leaves the list as it is", () => {
    const events = [...command(), ev("t1", { type: "message.done", messageId: "m1", text: "Done." })];
    const items = threadItems(events, ROOT, true);
    expect(activityRun(items, { kind: "tool", activity: "command", text: "Running a command" }, null)).toBe(items);
    expect(row(items)).toMatchObject({ running: false, head: "Ran a command" });
  });

  test("judges the list before Send now's messages: one in flight under the row changes nothing", () => {
    const items = threadItems(command(), ROOT, true);
    const sending = withSending(items, [{ id: "q1", text: "Also this", anchors: [], attachments: [] }]);
    const tool: TurnStatus = { kind: "tool", activity: "read", text: "Reading src/b.ts" };
    expect(activityRun(sending, tool, null).map(item => item.key)).toEqual(["u1", "a3", "qq1"]);
    expect(row(activityRun(sending, tool, null))).toMatchObject({ running: true, head: "Reading src/b.ts" });
    expect(row(activityRun(sending, { kind: "general" }, null))).toMatchObject({ running: false, head: "Ran a command" });
  });

  test("canvas cards after the row are skipped: the row still runs with the indicator's words", () => {
    const events = [...command(), ev("t1", { type: "canvas.drawn", canvas: { path: ".doan/canvases/a.html" } })];
    const items = threadItems(events, ROOT, true);
    const tool: TurnStatus = { kind: "tool", activity: "command", text: "Running a command", step: "s3" };
    expect(activityRun(items, tool, null).map(item => item.kind)).toEqual(["user", "activity", "canvasCard"]);
    expect(row(activityRun(items, tool, null))).toMatchObject({ running: true, head: "Running a command" });
  });

  test("a row already as the status says is the same list; a row drawn running is set back to its step count", () => {
    const items = threadItems(command(), ROOT, true);
    expect(activityRun(items, { kind: "general" }, null)).toBe(items);
    const drawn: ThreadItem[] = [{ kind: "activity", key: "a5", running: true, head: "Reading x", steps: [] }];
    expect(activityRun(drawn, { kind: "general" }, null)).toEqual([{ kind: "activity", key: "a5", running: false, head: "0 steps", steps: [] }]);
    expect(activityRun(drawn, { kind: "tool", activity: "read", text: "Reading x" }, null)).toEqual(drawn);
  });
});

// A Stop main has taken hides the card's spinner and the indicator in the same render, before the turn's end.
describe("drawingCards", () => {
  const events = () => { seq = 0; return [...turn("t1"), ev("t1", { type: "canvas.drawn", canvas: { path: ".doan/canvases/a.html" } }), ev("t1", { type: "handoff.requested", canvas: { path: ".doan/canvases/b.html" }, text: "Go on." })]; };
  test("a status that hides the indicator stops every card's spinner; any other leaves the list as it is", () => {
    const items = threadItems(events(), ROOT, true);
    expect(items.filter(item => item.kind === "canvasCard").map(card => card.drawing)).toEqual([true, true]);
    const stopped = drawingCards(items, { kind: "none" });
    expect(stopped.filter(item => item.kind === "canvasCard").map(card => card.drawing)).toEqual([false, false]);
    expect(stopped.map(item => item.key)).toEqual(items.map(item => item.key));
    for (const status of [{ kind: "general" }, { kind: "waiting" }, { kind: "reply" }] as TurnStatus[]) expect(drawingCards(items, status)).toBe(items);
  });
  test("a list without a drawing card is the same list", () => {
    const ended = threadItems([...events(), ev("t1", { type: "turn.done" })], ROOT, true);
    expect(drawingCards(ended, { kind: "none" })).toBe(ended);
  });
});

describe("newerStage", () => {
  test("keeps the higher rev within a turn, so a late read reply never overwrites a newer push", () => {
    const pushed = signal("t1", { kind: "thinking" }, 5, 7), read = signal("t1", { kind: "general" }, 5, 6);
    expect(newerStage(null, read, "t1")).toBe(read);
    expect(newerStage(read, pushed, "t1")).toBe(pushed);
    expect(newerStage(pushed, read, "t1")).toBe(pushed);
    expect(newerStage(pushed, { ...pushed }, "t1")).toBe(pushed);
  });

  test("drops a stage of another turn than the history's current one, and takes a new turn's while unread", () => {
    const old = signal("t1", { kind: "thinking" }, 5, 9), next = signal("t2", { kind: "general" }, 8, 1);
    expect(newerStage(next, old, "t2")).toBe(next);
    expect(newerStage(old, next, "t2")).toBe(next);
    expect(newerStage(old, next, null)).toBe(next);
  });
});

describe("settle", () => {
  const general: TurnStatus = { kind: "general" }, thinking: TurnStatus = { kind: "thinking" };
  const reading: TurnStatus = { kind: "tool", activity: "read", text: "Reading a.ts" };
  const run = (steps: [TurnStatus, number][]) => steps.reduce<Settled | null>((held, [status, at]) => settle(held, status, at), null)!;

  test("a new stage shows once it held for 300 ms; one replaced sooner never shows", () => {
    expect(run([[general, 0], [reading, 100]]).shown).toEqual(general);
    expect(run([[general, 0], [reading, 100], [reading, 100 + SETTLE_MS - 1]]).shown).toEqual(general);
    expect(run([[general, 0], [reading, 100], [reading, 100 + SETTLE_MS]]).shown).toEqual(reading);
    expect(run([[general, 0], [reading, 100], [thinking, 200], [thinking, 400]]).shown).toEqual(general);
    expect(run([[general, 0], [reading, 100], [thinking, 200], [thinking, 200 + SETTLE_MS]]).shown).toEqual(thinking);
    // Back to the shown stage: nothing waits any more.
    expect(run([[general, 0], [reading, 100], [general, 200]])).toEqual({ shown: general, pending: null, since: 200 });
    // Another path is another stage.
    expect(run([[reading, 0], [{ ...reading, text: "Reading b.ts" }, 10]]).shown).toEqual(reading);
  });

  // Parallel Claude commands: a second command's activity names the same words, so nothing waits, but the row's running
  // step is the new one. A stage's tool of the same words stays as shown (an ACP row runs on once the next stage follows).
  test("the same tool words from a later step take that step at once; a stage's shown tool keeps its own", () => {
    const first: TurnStatus = { kind: "tool", activity: "command", text: "Running a command", step: "s5" };
    const second: TurnStatus = { ...first, step: "s7" };
    expect(run([[first, 0], [second, 10]])).toEqual({ shown: second, pending: null, since: 10 });
    const stage: TurnStatus = { kind: "tool", activity: "command", text: "Running a command" };
    const held = settle(null, stage, 0);
    expect(settle(held, first, 10)).toBe(held);
    seq = 0;
    const items = threadItems([...turn("t1"), ev("t1", { type: "activity", kind: "command", summary: "Running a command" }), ev("t1", { type: "activity", kind: "command", summary: "Running a command" })], ROOT, true);
    const shown = run([[{ ...first, step: "s3" }, 0], [{ ...first, step: "s4" }, 10]]).shown;
    expect(activityRun(items, shown, null).at(-1)).toMatchObject({ running: true, steps: [{ verb: "Ran a command" }, { verb: "Running a command" }] });
  });

  test("replying, waiting and none show at once, and so does the first stage after nothing showed", () => {
    expect(run([[general, 0], [{ kind: "reply" }, 1]]).shown).toEqual({ kind: "reply" });
    expect(run([[general, 0], [{ kind: "waiting" }, 1]]).shown).toEqual({ kind: "waiting" });
    expect(run([[general, 0], [{ kind: "none" }, 1]]).shown).toEqual({ kind: "none" });
    expect(run([[{ kind: "none" }, 0], [general, 1]]).shown).toEqual(general);
    expect(run([[{ kind: "waiting" }, 0], [reading, 1]]).shown).toEqual(reading);
  });
});

test("elapsedText: seconds, then minutes and seconds, then hours with both; unreadable or negative is 0s", () => {
  const s = 1000;
  expect([0, 999, 59 * s, 60 * s, 725 * s, 3599 * s, 3600 * s, 3852 * s, 3600 * 25 * s].map(elapsedText))
    .toEqual(["0s", "0s", "59s", "1m 0s", "12m 5s", "59m 59s", "1h 0m 0s", "1h 4m 12s", "25h 0m 0s"]);
  expect([NaN, -5 * s, Infinity].map(elapsedText)).toEqual(["0s", "0s", "0s"]);
});

test("the words and the screen reader's status: the provider only without a tool, the kind only when read aloud", () => {
  const p = "Claude Code";
  const read: TurnStatus = { kind: "tool", activity: "read", text: "Reading src/App.tsx" };
  expect([{ kind: "general" }, { kind: "thinking" }, { kind: "reply" }, read].map(status => turnText(status as TurnStatus, p)))
    .toEqual(["Claude Code is working", "Claude Code is thinking", "Claude Code is replying", "Reading src/App.tsx"]);
  expect((["read", "edit", "command", "other"] as const).map(activity => turnAnnouncement({ kind: "tool", activity, text: "x" }, p)))
    .toEqual(["Claude Code is reading files", "Claude Code is editing files", "Claude Code is running a command", "Claude Code is using a tool"]);
  expect(turnAnnouncement({ kind: "general" }, p)).toBe("Claude Code is working");
  expect(turnAnnouncement({ kind: "none" }, p)).toBe("");
  expect(turnAnnouncement({ kind: "waiting" }, p)).toBe("");
});

// One sentence for any number of tasks; Stop reads Stopping while this window waits for main
// or another window pressed it.
describe("backgroundLine", () => {
  test("none without background work, and none once the person's message entered the thread", () => {
    expect(backgroundLine({ background: undefined, sending: false, stopping: false })).toBeNull();
    expect(backgroundLine({ background: null, sending: false, stopping: true })).toBeNull();
    expect(backgroundLine({ background: { turnId: "t1" }, sending: true, stopping: false })).toBeNull();
    expect(backgroundLine({ background: { turnId: "t1", stopping: true }, sending: true, stopping: true })).toBeNull();
  });

  test("Stop at rest, and Stopping when this window pressed it or main says the stop is under way", () => {
    expect(backgroundLine({ background: { turnId: "t1" }, sending: false, stopping: false })).toEqual({ turnId: "t1", stopping: false });
    expect(backgroundLine({ background: { turnId: "t1" }, sending: false, stopping: true })).toEqual({ turnId: "t1", stopping: true });
    expect(backgroundLine({ background: { turnId: "t1", stopping: true }, sending: false, stopping: false })).toEqual({ turnId: "t1", stopping: true });
  });
});

// The line's Stop names the done turn, so a press that arrives after a newer send stops nothing (main's interrupt).
// Main answers a refusal as a ConversationError; a failure either way is the toast's text.
test("stopBackground asks main to stop that turn's work and answers the toast's text only on failure", async () => {
  const interrupt = vi.fn(async (_request: { conversationId: string; turnId: string }): Promise<void | { error: string }> => undefined);
  expect(await stopBackground({ conversationId: "c1", turnId: "t1" }, interrupt)).toBeNull();
  expect(interrupt).toHaveBeenCalledWith({ conversationId: "c1", turnId: "t1" });
  interrupt.mockResolvedValueOnce({ error: "busy" });
  expect(await stopBackground({ conversationId: "c1", turnId: "t1" }, interrupt)).toBe("Couldn’t stop the background work. Try again.");
  interrupt.mockRejectedValueOnce(new Error("gone"));
  expect(await stopBackground({ conversationId: "c1", turnId: "t1" }, interrupt)).toBe(BACKGROUND_STOP_FAILED);
});

describe("edit line counts and the turn indicator", () => {
  const result = (callId: string, path: string, added: number, removed: number) => ev("t1", { type: "activity.result", callId, path, lines: { added, removed } });

  test("an activity.result leaves another tool's stage current: it is not the agent acting", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "edit", path: "a.ts", summary: "a.ts", callId: "fc_1" })];
    const reading = signal("t1", { kind: "tool", activity: "read", path: `${ROOT}/src/b.ts`, summary: "src/b.ts" }, seq);
    events.push(result("fc_1", "a.ts", 1, 1));
    expect(turnOf(events, true)?.lastSeq).toBe(3);
    expect(statusOf(events, reading)).toEqual({ kind: "tool", activity: "read", text: "Reading src/b.ts" });
  });

  test("the last row that does not run keeps its total; a running row shows the indicator's words and no total", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "edit", path: "a.ts", summary: "a.ts", callId: "c1" }), result("c1", "a.ts", 12, 3)];
    const items = threadItems(events, ROOT, true);
    const general = activityRun(items, { kind: "general" }, null).at(-1);
    expect(general).toMatchObject({ running: false, head: "Edited a.ts", total: { added: 12, removed: 3 } });
    const running = activityRun(items, { kind: "tool", activity: "read", text: "Reading b.ts" }, null).at(-1);
    expect(running).toMatchObject({ running: true, head: "Reading b.ts" });
    expect(running).not.toHaveProperty("total");
    // Back from running, the total returns.
    expect(activityRun([running!], { kind: "general" }, null).at(-1)).toMatchObject({ running: false, head: "Edited a.ts", total: { added: 12, removed: 3 } });
  });

  test("a row already as the status says, total included, is the same list", () => {
    seq = 0;
    const events = [...turn("t1"), ev("t1", { type: "activity", kind: "edit", path: "a.ts", summary: "a.ts", callId: "c1" }), result("c1", "a.ts", 1, 0), ev("t1", { type: "turn.done" })];
    const items = threadItems(events, ROOT, true);
    expect(activityRun(items, { kind: "none" }, null)).toBe(items);
  });
});
