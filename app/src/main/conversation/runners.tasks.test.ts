import { describe, expect, it, vi } from "vitest";
import { doanOwner } from "./owner.fixture";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRunner, REPORT_WAIT_MS } from "./runners";
import type { TaskReport } from "./service";
import type { EventPayload } from "./types";

// Claude Code's recorded task frames (fixtures/claude-tasks.json) replayed by a fake CLI: each message Doan writes plays
// the frames after the next `sent` marker, with its uuid and session id put in place of the recorded ones. Frames may
// also be {wait: ms} or {hold: true} (until the file `go` exists); {inputClosed: true} ends the play. The fake logs what
// it wrote and read, and exits once its input closes.
type Frame = Record<string, unknown>;
const recorded = JSON.parse(readFileSync(join(__dirname, "fixtures", "claude-tasks.json"), "utf8")) as Record<string, Frame[]>;
const fixture = (name: string): Frame[] => structuredClone(recorded[name]!);
function fakeClaude(root: string, frames: Frame[]): string {
  const command = join(root, "claude"), log = join(root, "seen"), file = join(root, "frames.json"), go = join(root, "go");
  writeFileSync(file, JSON.stringify(frames));
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const log = ${JSON.stringify(log)};
const note = value => fs.appendFileSync(log, JSON.stringify({ ...value, at: Date.now() }) + '\\n');
const send = value => process.stdout.write(value + '\\n');
const segments = [];
for (const frame of JSON.parse(fs.readFileSync(${JSON.stringify(file)}, 'utf8'))) {
  if (frame.sent) segments.push({ uuid: frame.sent.uuid, frames: [] }); else segments.at(-1).frames.push(frame);
}
process.on('SIGTERM', () => { note({ signal: 'SIGTERM' }); process.exit(143); });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let sid = 'session-1', next = 0;
async function play(segment, uuid) {
  for (const frame of segment.frames) {
    if (frame.inputClosed) return;
    if (frame.wait) { await sleep(frame.wait); continue; }
    if (frame.hold) { while (!fs.existsSync(${JSON.stringify(go)})) await sleep(20); continue; }
    note({ wrote: frame.type === 'system' ? frame.subtype : frame.type ?? 'result' });
    send(JSON.stringify(frame).split(segment.uuid).join(uuid).split('"session-1"').join(JSON.stringify(sid)));
    await sleep(2);
  }
}
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const r = JSON.parse(line);
  if (r.type === 'control_request') { note({ control: r.request.subtype }); send(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response: r.request.subtype === 'get_usage' ? { rate_limits_available: true, rate_limits: {} } : { commands: [], models: [], account: {} } } })); return; }
  if (r.type !== 'user') return;
  if (typeof r.session_id === 'string') sid = r.session_id;
  note({ read: r.uuid });
  const segment = segments[next++]; if (segment) void play(segment, r.uuid);
}).on('close', () => { note({ closed: true }); setTimeout(() => process.exit(0), Number(process.env.FAKE_EXIT_MS || 20)); });
`, { mode: 0o700 });
  return command;
}
type Line = Record<string, unknown> & { at: number };
const seen = (root: string): Line[] => existsSync(join(root, "seen")) ? readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as Line) : [];
type Run = { runner: Awaited<ReturnType<typeof openRunner>>; events: EventPayload[]; reports: TaskReport[]; reported: string[][]; exited: ReturnType<typeof vi.fn>; background: ReturnType<typeof vi.fn>; root: string };
// reportTurn answers report-1, report-2, … unless take says no. extra: more of the run's hooks; env: the fake's.
// onEvent: called in line with each event the runner emits, with the runner.
async function run(frames: Frame[], body: (h: Run) => Promise<void>, take = true, extra: Record<string, unknown> = {}, env: Record<string, string> = {}, onEvent?: (event: EventPayload, runner: Run["runner"]) => void) {
  const root = mkdtempSync(join(tmpdir(), "doan-tasks-claude-")), command = fakeClaude(root, frames);
  const events: EventPayload[] = [], reports: TaskReport[] = [], reported: string[][] = [], exited = vi.fn(), background = vi.fn();
  const input = { command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root, ...env }, ...extra,
    backgroundChanged: background, tasks: (report: TaskReport) => reports.push(report), reportTurn: (ids: string[]) => { reported.push(ids); return take ? `report-${reported.length}` : undefined; } };
  let opened: Run["runner"] | undefined;
  const runner = await openRunner(input as Parameters<typeof openRunner>[0], e => { events.push(e); if (opened) onEvent?.(e, opened); }, exited, () => {});
  opened = runner;
  try { await body({ runner, events, reports, reported, exited, background, root }); }
  finally { await runner.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 5000 }); rmSync(root, { recursive: true, force: true }); }
}
const terminals = (events: EventPayload[]) => events.filter(e => e.type === "turn.done" || e.type === "turn.failed" || e.type === "interrupted");
const done = (reports: TaskReport[]) => reports.flatMap(r => r.done);
const index = (frames: Frame[], match: (frame: Frame) => boolean) => { const at = frames.findIndex(match); expect(at).toBeGreaterThan(-1); return at; };

describe("Claude task frames in a turn", () => {
  it("pushes the foreground subagent's row and records it under the turn that started it; the input closes at the turn's end", async () => {
    await run(fixture("foreground"), async ({ runner, events, reports, reported, exited, root }) => {
      await runner.send("read the files", "turn-1");
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      const shown = reports.filter(r => r.changed);
      expect(shown[0]!.tasks).toEqual([expect.objectContaining({ taskId: "atask0001", kind: "agent", turnId: "turn-1", backgrounded: false })]);
      expect(shown.some(r => r.tasks[0]?.toolUses === 2)).toBe(true);
      expect(done(reports)).toEqual([{ turnId: "turn-1", event: expect.objectContaining({ type: "task.done", taskId: "atask0001", status: "completed", toolUses: 2 }) }]);
      expect(shown.at(-1)!.tasks).toEqual([]);
      expect(reported).toEqual([]);
      expect(terminals(events)).toEqual([{ type: "turn.done" }]);
      expect(seen(root).some(line => line.signal)).toBe(false);
    });
  }, 15000);
});

describe("Doan's built-in control server on a reused Claude process", () => {
  it("is given once when the process opens; a send into the open input replaces no MCP server and reports its turn start", async () => {
    const control = vi.fn(() => ({ command: "/doan", args: ["_control"], env: { DOAN_CONTROL_KEY: "k" } })), turnStarted = vi.fn();
    await run(fixture("send-while-background"), async ({ runner, events, exited, root }) => {
      const first = runner.send("start it", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(terminals(events)).toHaveLength(1), { timeout: 3000 });
      expect(runner.holdInput!()).toBe(true);
      const second = runner.send("meanwhile", "turn-2");
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 4000 });
      await Promise.all([first, second]);
      expect(seen(root).filter(line => line.read)).toHaveLength(2);
      expect(seen(root).filter(line => line.control === "mcp_set_servers")).toEqual([]);
      expect(control).toHaveBeenCalledTimes(1);
      expect(turnStarted.mock.calls.length).toBeGreaterThanOrEqual(2);
    }, true, { control, turnStarted });
  }, 15000);
});
describe("a report turn after a done turn's background work", () => {
  it("keeps the input open while the command runs, records it under the spawning turn, and takes the report turn Claude Code opens", async () => {
    await run(fixture("background-command"), async ({ runner, events, reports, reported, exited, root }) => {
      const sending = runner.send("start a build", "turn-1").then(() => "resolved", (e: unknown) => e);
      await vi.waitFor(() => expect(reported).toEqual([["btask0056"]]), { timeout: 3000 });
      expect(done(reports)).toEqual([{ turnId: "turn-1", event: expect.objectContaining({ taskId: "btask0056", kind: "command", status: "completed", description: "", durationMs: expect.any(Number) }) }]);
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      expect(await sending).toBe("resolved");
      // Two turns, the second the report turn's, which writes its own reply.
      expect(terminals(events)).toEqual([{ type: "turn.done" }, { type: "turn.done" }]);
      const log = seen(root), closed = log.find(line => line.closed)!, results = log.filter(line => line.wrote === "result");
      expect(results).toHaveLength(2);
      expect(closed.at).toBeGreaterThanOrEqual(results[1]!.at);
      expect(log.some(line => line.signal)).toBe(false);
    });
  }, 15000);
  it("opens one report turn per finished top-level task, each named by the task that opened it", async () => {
    await run(fixture("parallel-background"), async ({ runner, reports, reported, exited, background }) => {
      const sending = runner.send("run both", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 4000 });
      await sending;
      expect(reported).toEqual([["btask0084"], ["btask0083"]]);
      // The line goes with the latest done turn that leaves work running: the person's, then the first report turn.
      expect(background.mock.calls.filter(call => call[0] === true)).toEqual([[true, "turn-1"], [true, "report-1"]]);
      expect(done(reports).map(d => [d.turnId, d.event.taskId])).toEqual([["turn-1", "btask0084"], ["turn-1", "btask0083"]]);
    });
  }, 15000);
  it("records a background subagent's end under the spawning turn and leaves its inner command out", async () => {
    await run(fixture("background-agent"), async ({ runner, reports, reported, exited }) => {
      const sending = runner.send("read in the background", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      await sending;
      expect(reported).toEqual([["atask0022"]]);
      expect(done(reports)).toEqual([{ turnId: "turn-1", event: expect.objectContaining({ taskId: "atask0022", kind: "agent", status: "completed" }) }]);
      expect(reports.flatMap(r => r.tasks).some(t => t.taskId === "btask0023")).toBe(false);
    });
  }, 15000);
  it("takes a send while the command runs as a new turn of the same process, and the task keeps the turn that started it", async () => {
    await run(fixture("send-while-background"), async ({ runner, events, reports, reported, exited, background, root }) => {
      const first = runner.send("start it", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(terminals(events)).toHaveLength(1), { timeout: 3000 });
      expect(runner.holdInput!()).toBe(true);
      const second = runner.send("meanwhile", "turn-2").catch(() => {});
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 4000 });
      await Promise.all([first, second]);
      expect(seen(root).filter(line => line.read)).toHaveLength(2);
      expect(done(reports)).toEqual([{ turnId: "turn-1", event: expect.objectContaining({ taskId: "btask0125", status: "completed" }) }]);
      expect(reported).toEqual([["btask0125"]]);
      expect(background.mock.calls.filter(call => call[0] === true)).toEqual([[true, "turn-1"], [true, "turn-2"]]);
      expect(seen(root).some(line => line.signal)).toBe(false);
    });
  }, 15000);
  it("closes the input once nothing runs when Doan does not take the report turn", async () => {
    await run(fixture("background-command"), async ({ runner, events, reported, exited }) => {
      const sending = runner.send("start a build", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 4000 });
      await sending;
      expect(reported).toEqual([["btask0056"]]);
      expect(terminals(events)).toEqual([{ type: "turn.done" }]);
    }, false);
  }, 15000);
});

describe("ends without a notification", () => {
  // The done turn, then the command still running until the test ends it.
  const held = () => {
    const frames = fixture("background-command"), at = index(frames, f => f.type === "prompt_suggestion");
    return [...frames.slice(0, at + 1), { hold: true }, ...frames.slice(at + 1)];
  };
  it("the line's Stop records the open row stopped and opens no report turn", async () => {
    await run(held(), async ({ runner, events, reports, reported, exited }) => {
      const sending = runner.send("start a build", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(terminals(events)).toEqual([{ type: "turn.done" }]));
      await vi.waitFor(() => expect(reports.at(-1)?.tasks).toHaveLength(1));
      await runner.stop(); await sending;
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      expect(done(reports)).toEqual([{ turnId: "turn-1", event: expect.objectContaining({ taskId: "btask0056", status: "stopped" }) }]);
      // Measured by main to the stop, so the time stays after a restart.
      expect(done(reports)[0]!.event.durationMs).toEqual(expect.any(Number));
      expect(reports.at(-1)!.tasks).toEqual([]);
      expect(reported).toEqual([]);
    });
  }, 15000);
  it("app quit drops the open row without a record", async () => {
    await run(held(), async ({ runner, events, reports, exited }) => {
      const sending = runner.send("start a build", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(terminals(events)).toEqual([{ type: "turn.done" }]));
      await vi.waitFor(() => expect(reports.at(-1)?.tasks).toHaveLength(1));
      await runner.close(); await sending;
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      expect(done(reports)).toEqual([]);
      expect(reports.at(-1)!.tasks).toEqual([]);
    });
  }, 15000);
});

// Claude Code 2.1.284 sends the empty set before the last task's notification (hand-built from the 2.1.332 recording).
describe("the minimum version's order", () => {
  const reordered = (report: boolean) => {
    const frames = fixture("background-command");
    const updated = index(frames, f => f.subtype === "task_updated"), empty = index(frames, f => f.subtype === "background_tasks_changed" && Array.isArray(f.tasks) && !f.tasks.length);
    const [taskUpdated, notification, level] = [frames[updated]!, frames[updated + 1]!, frames[empty]!];
    expect(empty).toBe(updated + 2);
    const tail = frames.slice(empty + 1);
    return [...frames.slice(0, updated), level, { wait: 3 }, taskUpdated, notification, { wait: 60 }, ...(report ? tail : tail.filter(f => f.inputClosed))];
  };
  it("keeps the input open past the empty set and closes it at the report turn's result", async () => {
    await run(reordered(true), async ({ runner, reports, reported, exited, root }) => {
      const sending = runner.send("start a build", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      await sending;
      expect(reported).toEqual([["btask0056"]]);
      expect(done(reports).map(d => d.event.status)).toEqual(["completed"]);
      const log = seen(root), results = log.filter(line => line.wrote === "result");
      expect(results).toHaveLength(2);
      expect(log.find(line => line.closed)!.at).toBeGreaterThanOrEqual(results[1]!.at);
    });
  }, 15000);
  it("closes the input within the bound when no report turn opens", async () => {
    await run(reordered(false), async ({ runner, reported, exited, root }) => {
      const sending = runner.send("start a build", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: REPORT_WAIT_MS + 3000 });
      await sending;
      expect(reported).toEqual([]);
      const log = seen(root), emptied = log.filter(line => line.wrote === "background_tasks_changed").at(-1)!, closed = log.find(line => line.closed)!;
      expect(closed.at - emptied.at).toBeGreaterThanOrEqual(REPORT_WAIT_MS - 50);
      expect(log.some(line => line.signal)).toBe(false);
    });
  }, 15000);
});

describe("a finished turn's open input", () => {
  it("is held for a send only while background work runs and no turn does", async () => {
    await run(fixture("foreground"), async ({ runner, exited }) => {
      const sending = runner.send("read the files", "turn-1").catch(() => {});
      expect(runner.holdInput!()).toBe(false);
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      await sending;
      expect(runner.holdInput!()).toBe(false);
    });
  }, 15000);
  it("a released hold closes the input once nothing runs", async () => {
    const frames = fixture("background-command"), at = index(frames, f => f.type === "prompt_suggestion");
    const play = [...frames.slice(0, at + 1), { hold: true }, ...frames.slice(at + 1, index(frames, f => f.subtype === "init" && !f.user_message_uuids)), { inputClosed: true }];
    await run(play, async ({ runner, events, reported, exited, root }) => {
      const sending = runner.send("start a build", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(terminals(events)).toEqual([{ type: "turn.done" }]));
      expect(runner.holdInput!()).toBe(true);
      writeFileSync(join(root, "go"), "");
      // The task ends and the set empties while the hold is on: nothing closes until it is released.
      await vi.waitFor(() => expect(seen(root).some(line => line.wrote === "background_tasks_changed" && seen(root).filter(l => l.wrote === "background_tasks_changed").length === 2)).toBe(true));
      await new Promise(resolve => setTimeout(resolve, REPORT_WAIT_MS + 200));
      expect(seen(root).some(line => line.closed)).toBe(false);
      runner.releaseInput!();
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: REPORT_WAIT_MS + 3000 });
      await sending;
      expect(reported).toEqual([]);
    });
  }, 15000);
});

describe("a turn's end and the next turn of the same process", () => {
  it("decides the done turn and keeps its input before the terminal event goes out", async () => {
    const open: boolean[] = [];
    await run(fixture("background-command"), async ({ runner, exited }) => {
      const sending = runner.send("start a build", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(open.length).toBeGreaterThan(0), { timeout: 3000 });
      expect(open[0]).toBe(true);
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      await sending;
    }, true, {}, {}, (event, runner) => { if (event.type === "turn.done") open.push(runner.inputOpen!()); });
  }, 15000);
  it("does not cut a done turn's usage read when the next send asks on its terminal event", async () => {
    let release = () => {};
    const usageAtTurnEnd = vi.fn(async () => { await new Promise<void>(resolve => { release = resolve; }); });
    await run(fixture("foreground"), async ({ runner, events, exited, root }) => {
      const sending = runner.send("read the files", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(terminals(events)).toEqual([{ type: "turn.done" }]), { timeout: 3000 });
      expect(runner.endAfterTurn!()).toBe("later");
      await vi.waitFor(() => expect(usageAtTurnEnd).toHaveBeenCalledOnce());
      expect(seen(root).some(line => line.closed)).toBe(false);
      release();
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      await sending;
    }, true, { usageAtTurnEnd });
  }, 15000);
  it("starts a send held during the previous turn's usage read only after that read, and the turn ends done", async () => {
    let release = () => {};
    const usageAtTurnEnd = vi.fn().mockImplementationOnce(async () => { await new Promise<void>(resolve => { release = resolve; }); }).mockResolvedValue(undefined);
    await run(fixture("send-while-background"), async ({ runner, events, exited }) => {
      const first = runner.send("start it", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(usageAtTurnEnd).toHaveBeenCalledOnce(), { timeout: 3000 });
      expect(runner.holdInput!()).toBe(true);
      const second = runner.send("meanwhile", "turn-2").then(() => "resolved", (e: unknown) => e);
      await new Promise(resolve => setTimeout(resolve, 100));
      release();
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 4000 });
      await first;
      expect(await second).toBe("resolved");
      expect(terminals(events)).toEqual([{ type: "turn.done" }, { type: "turn.done" }, { type: "turn.done" }]);
    }, true, { usageAtTurnEnd });
  }, 15000);
});

describe("a report turn and a held input", () => {
  const held = () => {
    const frames = fixture("background-command"), at = index(frames, f => f.type === "prompt_suggestion");
    return [...frames.slice(0, at + 1), { hold: true }, ...frames.slice(at + 1)];
  };
  it("takes the report turn that opens while a send holds the input but has not written its prompt", async () => {
    await run(held(), async ({ runner, events, reported, root }) => {
      const sending = runner.send("start a build", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(terminals(events)).toEqual([{ type: "turn.done" }]));
      expect(runner.holdInput!()).toBe(true);
      writeFileSync(join(root, "go"), "");
      await vi.waitFor(() => expect(reported).toEqual([["btask0056"]]), { timeout: 3000 });
      await vi.waitFor(() => expect(terminals(events)).toEqual([{ type: "turn.done" }, { type: "turn.done" }]), { timeout: 3000 });
      runner.releaseInput!();
      await sending;
    });
  }, 15000);
  it("takes no report turn once the bound closed the input", async () => {
    const frames = fixture("background-command"), init = index(frames, f => f.subtype === "init" && !f.user_message_uuids);
    const late = [...frames.slice(0, init), { wait: REPORT_WAIT_MS + 300 }, ...frames.slice(init)];
    await run(late, async ({ runner, reported, exited, root }) => {
      const sending = runner.send("start a build", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(seen(root).some(line => line.closed)).toBe(true), { timeout: REPORT_WAIT_MS + 2000 });
      await vi.waitFor(() => expect(seen(root).filter(line => line.wrote === "result")).toHaveLength(2), { timeout: 3000 });
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      await sending;
      expect(reported).toEqual([]);
    }, true, {}, { FAKE_EXIT_MS: "800" });
  }, 15000);
});

describe("work an agent's message started", () => {
  it("closes the input at the end of a turn an agent's message started, and takes no report turn", async () => {
    await run(fixture("background-command"), async ({ runner, reported, exited, root }) => {
      const sending = runner.send("start a build", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 4000 });
      await sending;
      expect(reported).toEqual([]);
      const log = seen(root);
      expect(log.find(line => line.closed)!.at).toBeLessThan(log.filter(line => line.wrote === "result")[1]?.at ?? Infinity);
    }, true, { reportable: () => false });
  }, 15000);
  it("still takes the report turn for the person's work after an agent's turn ran in the same process", async () => {
    await run(fixture("send-while-background"), async ({ runner, events, reported, exited }) => {
      const first = runner.send("start it", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(terminals(events)).toHaveLength(1), { timeout: 3000 });
      expect(runner.holdInput!()).toBe(true);
      const second = runner.send("from another canvas", "turn-2").catch(() => {});
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 4000 });
      await Promise.all([first, second]);
      expect(reported).toEqual([["btask0125"]]);
    }, true, { reportable: (turnId: string) => turnId !== "turn-2" });
  }, 15000);
});

describe("a project's Stop and remove", () => {
  it("records a running task stopped when the run is closed for a Stop", async () => {
    const frames = fixture("background-command"), at = index(frames, f => f.type === "prompt_suggestion");
    await run([...frames.slice(0, at + 1), { hold: true }, ...frames.slice(at + 1)], async ({ runner, events, reports, exited }) => {
      const sending = runner.send("start a build", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(terminals(events)).toEqual([{ type: "turn.done" }]));
      await vi.waitFor(() => expect(reports.at(-1)?.tasks).toHaveLength(1));
      await runner.close(true); await sending;
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      expect(done(reports)).toEqual([{ turnId: "turn-1", event: expect.objectContaining({ taskId: "btask0056", status: "stopped" }) }]);
    });
  }, 15000);
});

// Hand-built after the 2.1.332 recordings: a person's turn leaves A, an agent's message's turn in the same process leaves
// B, and B ends first.
describe("report turns by the turn that started the work", () => {
  const sys = (subtype: string, o: Frame = {}): Frame => ({ type: "system", subtype, session_id: "session-1", ...o });
  const bash = (id: string): Frame => ({ task_id: id, task_type: "local_bash", description: `run ${id}`, run_id: `run-${id}` });
  const say = (id: string, text: string): Frame => ({ type: "assistant", parent_tool_use_id: null, session_id: "session-1", message: { id, role: "assistant", content: [{ type: "text", text }] } });
  const result = (uuid?: string): Frame => ({ type: "result", subtype: "success", is_error: false, result: "x", session_id: "session-1", ...(uuid ? { user_message_uuids: [uuid] } : {}) });
  const begin = (id: string): Frame => sys("task_started", { task_id: id, task_type: "local_bash", is_backgrounded: true, description: `run ${id}`, run_id: `run-${id}` });
  const end = (id: string): Frame => sys("task_notification", { task_id: id, status: "completed", run_id: `run-${id}` });
  const sent = (uuid: string): Frame => ({ sent: { type: "user", uuid } });
  it("takes no report turn for an agent's task that ends first while the person's work runs, then one for the person's", async () => {
    const frames: Frame[] = [
      sent("U1"), sys("init", { user_message_uuids: ["U1"] }), sys("background_tasks_changed", { tasks: [bash("A")] }), begin("A"), say("m1", "started A"), result("U1"), { hold: true },
      sent("U2"), sys("init", { user_message_uuids: ["U2"] }), sys("background_tasks_changed", { tasks: [bash("A"), bash("B")] }), begin("B"), say("m2", "started B"), result("U2"),
      { wait: 30 }, end("B"), sys("background_tasks_changed", { tasks: [bash("A")] }), sys("init"), say("m3", "B finished"), result(),
      { wait: 30 }, end("A"), sys("background_tasks_changed", { tasks: [] }), sys("init"), say("m4", "A finished"), result(), { inputClosed: true },
    ];
    await run(frames, async ({ runner, events, reported, exited, root }) => {
      const first = runner.send("start A", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(terminals(events)).toHaveLength(1), { timeout: 3000 });
      expect(runner.holdInput!()).toBe(true);
      const second = runner.send("from another canvas", "turn-2").catch(() => {});
      writeFileSync(join(root, "go"), "");
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 4000 });
      await Promise.all([first, second]);
      expect(reported).toEqual([["A"]]);
      expect(events.filter(e => e.type === "message.done").map(e => e.type === "message.done" && e.text)).not.toContain("B finished");
    }, true, { reportable: (turnId: string) => turnId !== "turn-2" });
  }, 15000);
  it("keeps the input open for a person's top-level work of a type the thread does not show", async () => {
    const frames = fixture("background-command").map(frame => JSON.parse(JSON.stringify(frame).split('"local_bash"').join('"monitor"')) as Frame);
    await run(frames, async ({ runner, reports, reported, exited }) => {
      const sending = runner.send("watch it", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 4000 });
      await sending;
      expect(reports.flatMap(r => r.tasks)).toEqual([]);
      expect(reported).toEqual([["btask0056"]]);
    });
  }, 15000);
});
