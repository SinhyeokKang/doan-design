import { afterEach, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { isOwnedProcess, listProcesses, OwnedGroup, ownProtocolProcess, taskkillArgs, windowsSignal } from "./process";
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

it("Windows has no process table to read", async () => {
  expect(await listProcesses("win32")).toEqual([]);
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
