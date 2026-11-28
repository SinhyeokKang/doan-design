import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CodexDispatcher } from "./dispatcher";
import type { TaskReport } from "./service";

// The main thread's subAgentActivity items as task rows, recorded under Doan's turn id (not the server's native one).
type Frame = { method?: string; params?: Record<string, unknown>; result?: { thread?: { id?: string } } };
const frames = (JSON.parse(readFileSync(join(__dirname, "fixtures", "codex-subagent.json"), "utf8")) as Record<string, Frame[]>)["spawn-and-wait"]!;
const thread = frames[0]!.result!.thread!.id!;
const native = (frames.find(f => f.method === "turn/started")!.params!.turn as { id: string }).id;
function dispatcher() {
  const reports: TaskReport[] = [];
  const rpc = new CodexDispatcher(() => {}, () => {}, () => {}, undefined, undefined, undefined, report => reports.push(report));
  rpc.begin({ root: "/repo", sessionId: thread, turnId: "turn-1" }); rpc.started(native);
  return { rpc, reports };
}
const notifications = (until = frames.length) => frames.slice(0, until).filter(f => typeof f.method === "string");
const spawned = frames.findIndex(f => f.method === "item/started" && (f.params!.item as { type?: string; kind?: string }).kind === "started") + 1;
const turnEnd = frames.map(f => f.method).lastIndexOf("turn/completed");

describe("Codex subagent tasks", () => {
  it("shows a row once the subagent starts, then records it completed under the Doan turn", () => {
    const { rpc, reports } = dispatcher();
    for (const frame of notifications()) rpc.receive(frame);
    const shown = reports.filter(r => r.changed);
    expect(shown[0]!.tasks).toEqual([expect.objectContaining({ description: "colors", kind: "agent", turnId: "turn-1", backgrounded: false })]);
    const done = reports.flatMap(r => r.done);
    expect(done).toEqual([{ turnId: "turn-1", event: expect.objectContaining({ type: "task.done", description: "colors", kind: "agent", status: "completed" }) }]);
    expect(shown.at(-1)!.tasks).toEqual([]);
  });
  it("drops a row still open when the turn ends without a Stop, writing no record", () => {
    const { rpc, reports } = dispatcher();
    for (const frame of notifications(spawned)) rpc.receive(frame);
    expect(reports.at(-1)!.tasks).toHaveLength(1);
    rpc.receive(frames[turnEnd]);
    expect(reports.flatMap(r => r.done)).toEqual([]);
    expect(reports.at(-1)!.tasks).toEqual([]);
  });
  it("records a row still open as stopped when Doan stopped the turn", () => {
    const { rpc, reports } = dispatcher();
    for (const frame of notifications(spawned)) rpc.receive(frame);
    rpc.stop("user");
    rpc.receive(frames[turnEnd]);
    expect(reports.flatMap(r => r.done)).toEqual([{ turnId: "turn-1", event: expect.objectContaining({ status: "stopped", description: "colors" }) }]);
    expect(reports.at(-1)!.tasks).toEqual([]);
  });
  it("drops a row still open when the server goes", () => {
    const { rpc, reports } = dispatcher();
    for (const frame of notifications(spawned)) rpc.receive(frame);
    rpc.end();
    expect(reports.flatMap(r => r.done)).toEqual([]);
    expect(reports.at(-1)!.tasks).toEqual([]);
  });
  it("opens no row from a frame after the turn ended", () => {
    const { rpc, reports } = dispatcher();
    for (const frame of notifications(spawned - 2)) rpc.receive(frame);
    rpc.receive(frames[turnEnd]);
    rpc.receive(frames[spawned - 1]!);
    expect(reports.filter(r => r.changed)).toEqual([]);
  });
  it("opens no row from a frame of another native turn", () => {
    const { rpc, reports } = dispatcher();
    rpc.begin({ root: "/repo", sessionId: thread, turnId: "turn-2" }); rpc.started("another-native-turn");
    rpc.receive(frames[spawned - 1]!);
    expect(reports.filter(r => r.changed)).toEqual([]);
  });
});
