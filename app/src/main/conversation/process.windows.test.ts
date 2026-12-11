import { afterEach, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { endWindowsScript, isOwnedProcess, OwnedGroup, ownProtocolProcess, parseWindowsProcesses, taskkillArgs, windowsSignal, windowsTree } from "./process";
afterEach(() => vi.useRealTimers());

// Windows has no signals and no process groups: a stop asks the process itself to end (stdin or the SDK, by the caller),
// and after the same 500 ms ends the whole tree with `taskkill /T /F`. The leader's own exit event releases it.
it("Windows: a stop sends no signal at once and ends the tree after the deadline", async () => {
  vi.useFakeTimers(); const signal = vi.fn(); const released = vi.fn();
  const group = new OwnedGroup(123, signal, () => true, released, undefined, "win32");
  const stopped = group.stop();
  expect(signal.mock.calls).toEqual([[123, "SIGTERM"]]);
  await vi.advanceTimersByTimeAsync(500); expect(signal.mock.calls).toEqual([[123, "SIGTERM"], [123, "SIGKILL"]]);
  group.childExited(); await stopped; expect(released).toHaveBeenCalledOnce();
});

// A pid Windows reuses after the exit must never keep the group owned (POSTMORTEM 2026-10-28: a send right after turn.done
// was refused as busy until the previous group was gone), nor be killed.
it("Windows: the leader's exit releases the group even when its pid answers again, and nothing is killed after it", async () => {
  vi.useFakeTimers(); const signal = vi.fn(); const released = vi.fn();
  const group = new OwnedGroup(77, signal, () => true, released, undefined, "win32");
  group.childExited(); expect(released).toHaveBeenCalledOnce();
  await group.kill(); await group.stop(); expect(signal).not.toHaveBeenCalled();
});

it("Windows: until the leader exits, liveness polling does not release it", async () => {
  vi.useFakeTimers(); const released = vi.fn();
  const group = new OwnedGroup(78, vi.fn(), () => false, released, undefined, "win32");
  void group.stop(); await vi.advanceTimersByTimeAsync(300); expect(released).not.toHaveBeenCalled();
  group.childExited(); expect(released).toHaveBeenCalledOnce();
});

it("Windows: a stop settles only once the tree kill it started has finished", async () => {
  vi.useFakeTimers(); let finish!: () => void;
  const signal = vi.fn((_pid: number, sig: NodeJS.Signals) => sig === "SIGKILL" ? new Promise<void>(resolve => { finish = resolve; }) : undefined);
  const released = vi.fn();
  const group = new OwnedGroup(79, signal, () => true, released, undefined, "win32");
  let settled = false; void group.kill().then(() => { settled = true; });
  group.childExited(); await vi.advanceTimersByTimeAsync(10);
  expect(released).toHaveBeenCalledOnce(); expect(settled).toBe(false);
  finish(); await vi.advanceTimersByTimeAsync(0); expect(settled).toBe(true);
});

it("Windows: a failed tree kill still lets the exit settle the stop", async () => {
  vi.useFakeTimers();
  const group = new OwnedGroup(80, (_pid, sig) => sig === "SIGKILL" ? Promise.reject(new Error("taskkill failed")) : undefined, () => true, vi.fn(), undefined, "win32");
  let settled = false; void group.kill().then(() => { settled = true; });
  group.childExited(); await vi.advanceTimersByTimeAsync(10); expect(settled).toBe(true);
});

it("taskkill ends the pid and its descendants, forced", () => {
  expect(taskkillArgs(4242)).toEqual(["/PID", "4242", "/T", "/F"]);
});

it("windowsSignal runs taskkill only for SIGKILL and settles on its exit, whatever the exit code", async () => {
  const exec = vi.fn((_file: string, _args: string[], done: (error: Error | null) => void) => { done(new Error("exit 128")); });
  const signal = windowsSignal("C:\\Windows", exec);
  expect(signal(4242, "SIGTERM")).toBeUndefined(); expect(exec).not.toHaveBeenCalled();
  await signal(4242, "SIGKILL");
  expect(exec.mock.calls[0]?.slice(0, 2)).toEqual(["C:\\Windows\\System32\\taskkill.exe", ["/PID", "4242", "/T", "/F"]]);
});

it("Windows reads each process's parent and creation time, and skips lines it cannot read", () => {
  expect(parseWindowsProcesses("DOAN_PROC 10 4 1000\r\nnoise\nDOAN_PROC 0 0 5\nDOAN_PROC 11 10 x\n DOAN_PROC 12 10 1001 \n"))
    .toEqual([{ pid: 10, ppid: 4, pgid: 0, created: 1000 }, { pid: 12, ppid: 10, pgid: 0, created: 1001 }]);
});

// F-PRV-6: a Grok or Copilot command's PING.EXE outlived the stop orphaned, because its shell ended first.
const row = (pid: number, ppid: number, created: number) => ({ pid, ppid, pgid: 0, created });
it("Windows: the tree is read by parent and creation time while its shells still link it to the leader", () => {
  const table = [row(100, 4, 1000), row(200, 100, 1100), row(400, 300, 1300), row(300, 200, 1200), row(250, 999, 1250)];
  expect(windowsTree(table, 100, undefined)).toEqual([{ pid: 200, created: 1100 }, { pid: 300, created: 1200 }, { pid: 400, created: 1300 }]);
  // Once the shell 200 is gone, 300 still names it as parent but nothing reaches it from the leader.
  expect(windowsTree(table.filter(r => r.pid !== 200), 100, undefined)).toEqual([]);
});

it("Windows: a process older than its parent held that parent's pid before and is never in the tree", () => {
  const table = [row(100, 4, 1000), row(200, 100, 900), row(300, 100, 1100), row(310, 300, 1050)];
  expect(windowsTree(table, 100, undefined)).toEqual([{ pid: 300, created: 1100 }]);
});

it("Windows: without the leader's own row, or with a later holder of its pid, nothing is in the tree", () => {
  expect(windowsTree([row(200, 100, 1100)], 100, undefined)).toEqual([]);
  expect(windowsTree([row(100, 4, 2100), row(300, 100, 2200)], 100, 2000)).toEqual([]);
  expect(windowsTree([row(100, 4, 1000), row(300, 100, 1200)], 100, 2000)).toEqual([{ pid: 300, created: 1200 }]);
});

it("Windows: the end script names each pid with its creation time and nothing that is not a number", () => {
  const script = endWindowsScript([{ pid: 42, created: 1796969740123 }, { pid: Number.NaN, created: 1 }, { pid: 7, created: 1.5 }]);
  expect(script).toContain("'42:1796969740123'.Split(',')");
  expect(script).toContain("ToUnixTimeMilliseconds() -eq [long]$t");
});

const tableOf = (rows: ReturnType<typeof row>[]) => () => Promise.resolve(rows);
it("Windows: a leader that ends on its closed input still has the tree read before the stop ended after the deadline", async () => {
  vi.useFakeTimers(); const signal = vi.fn(); const released = vi.fn(); const endTree = vi.fn(() => Promise.resolve());
  const group = new OwnedGroup(100, signal, () => true, released, tableOf([row(100, 4, 1000), row(200, 100, 1100), row(300, 200, 1200)]), "win32", endTree);
  await group.readTree();
  let settled = false; void group.stop().then(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(10); group.childExited(); expect(released).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(10); expect(endTree).not.toHaveBeenCalled(); expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(500);
  expect(endTree.mock.calls).toEqual([[[{ pid: 200, created: 1100 }, { pid: 300, created: 1200 }]]]);
  expect(signal.mock.calls).toEqual([[100, "SIGTERM"]]); expect(settled).toBe(true);
});

it("Windows: a read still running at the deadline ends the tree once it is in, and the stop waits for both", async () => {
  vi.useFakeTimers(); let answer!: (rows: ReturnType<typeof row>[]) => void; let finish!: () => void;
  const endTree = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const signal = vi.fn((_pid: number, sig: NodeJS.Signals) => sig === "SIGKILL" ? Promise.resolve() : undefined);
  const group = new OwnedGroup(100, signal, () => true, vi.fn(), () => new Promise(resolve => { answer = resolve; }), "win32", endTree);
  void group.readTree();
  let settled = false; void group.stop().then(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(500); expect(signal.mock.calls).toEqual([[100, "SIGTERM"], [100, "SIGKILL"]]);
  group.childExited(); await vi.advanceTimersByTimeAsync(10); expect(settled).toBe(false);
  answer([row(100, 4, 1000), row(200, 100, 1100)]); await vi.advanceTimersByTimeAsync(0);
  expect(endTree.mock.calls).toEqual([[[{ pid: 200, created: 1100 }]]]); expect(settled).toBe(false);
  finish(); await vi.advanceTimersByTimeAsync(0); expect(settled).toBe(true);
});

it("Windows: a failed read leaves the stop as it was", async () => {
  vi.useFakeTimers(); const endTree = vi.fn(() => Promise.resolve());
  const group = new OwnedGroup(100, vi.fn(), () => true, vi.fn(), () => Promise.reject(new Error("WMI stopped")), "win32", endTree);
  await group.readTree();
  let settled = false; void group.stop().then(() => { settled = true; });
  group.childExited(); await vi.advanceTimersByTimeAsync(10); expect(settled).toBe(true); expect(endTree).not.toHaveBeenCalled();
});

it("Windows: a stop or kill nobody read the tree for reads none", async () => {
  vi.useFakeTimers(); const processes = vi.fn(() => Promise.resolve([])); const endTree = vi.fn(() => Promise.resolve());
  const group = new OwnedGroup(100, vi.fn(), () => true, vi.fn(), processes, "win32", endTree);
  void group.stop(); void group.kill(); group.childExited(); await vi.advanceTimersByTimeAsync(600);
  expect(processes).not.toHaveBeenCalled(); expect(endTree).not.toHaveBeenCalled();
});

it("readTree reads nothing off Windows, where a stop reads the groups itself", async () => {
  const processes = vi.fn(() => Promise.resolve([]));
  await new OwnedGroup(100, vi.fn(), () => true, vi.fn(), processes, "darwin").readTree();
  expect(processes).not.toHaveBeenCalled();
});

function fakeChild(pid: number) {
  const order: string[] = [];
  const stdin = Object.assign(new PassThrough(), { writable: true });
  stdin.end = ((..._args: unknown[]) => { order.push("stdin.end"); stdin.writable = false; return stdin; }) as typeof stdin.end;
  const child = Object.assign(new EventEmitter(), { pid, stdin, stdout: new PassThrough(), stderr: new PassThrough() }) as unknown as ChildProcessWithoutNullStreams;
  return { child, order };
}

// Every group.stop() caller (Stop, quit, failures), not only the transport's end, asks the process to end first.
it("Windows: a protocol process's stop closes its input first, and ends the tree only after the deadline", async () => {
  vi.useFakeTimers();
  const { child, order } = fakeChild(4242);
  const treeKill = vi.fn((pid: number, signal: NodeJS.Signals) => { order.push(`${signal} ${pid}`); return signal === "SIGKILL" ? Promise.resolve() : undefined; });
  const { group } = ownProtocolProcess(child, () => {}, () => {}, () => {}, undefined, "win32", treeKill);
  void group!.stop();
  expect(order).toEqual(["stdin.end"]);
  await vi.advanceTimersByTimeAsync(500);
  expect(order).toEqual(["stdin.end", "SIGKILL 4242"]);
});

it("Windows: a protocol process that ends on its closed input gets no tree kill", async () => {
  vi.useFakeTimers();
  const { child, order } = fakeChild(4243);
  const treeKill = vi.fn(() => Promise.resolve());
  const { group } = ownProtocolProcess(child, () => {}, () => {}, () => {}, undefined, "win32", treeKill);
  const stopped = group!.stop(); child.emit("exit", 0);
  await vi.advanceTimersByTimeAsync(600); await stopped;
  expect(order).toEqual(["stdin.end"]); expect(treeKill).not.toHaveBeenCalled();
});

// A Claude registry record whose pid is Doan's own running child needs no creation-time query.
it("knows the pids of groups it owns until their leader exits", () => {
  const group = new OwnedGroup(5150, vi.fn(), () => true, vi.fn(), undefined, "win32");
  expect(isOwnedProcess(5150)).toBe(true);
  group.childExited();
  expect(isOwnedProcess(5150)).toBe(false);
});
