import { EventEmitter } from "node:events";
import { expect, test, vi } from "vitest";
import { createBootTrace, DEBUG_BOOT_ARGUMENT, DEBUG_BOOT_CHANNEL, debugBootOn } from "./bootDebug";

test("is on only for DOAN_DEBUG_BOOT=1", () => {
  expect(debugBootOn({})).toBe(false);
  expect(debugBootOn({ DOAN_DEBUG_BOOT: "0" })).toBe(false);
  expect(debugBootOn({ DOAN_DEBUG_BOOT: "true" })).toBe(false);
  expect(debugBootOn({ DOAN_DEBUG_BOOT: "1" })).toBe(true);
});

test("off, it prints nothing, passes no argument and listens to nothing", () => {
  const write = vi.fn();
  const trace = createBootTrace(false, write);
  const contents = new EventEmitter(), proc = new EventEmitter(), ipc = new EventEmitter();
  trace.step("folders");
  trace.contents(contents);
  trace.process(proc);
  trace.ipc(ipc);
  expect(write).not.toHaveBeenCalled();
  expect(trace.windowArguments()).toEqual([]);
  expect(contents.eventNames()).toEqual([]);
  expect(proc.eventNames()).toEqual([]);
  expect(ipc.eventNames()).toEqual([]);
});

test("on, it prints timestamped steps, every console level, renderer lines and main's rejections", () => {
  const lines: string[] = [];
  let clock = 1_000;
  const trace = createBootTrace(true, line => lines.push(line), () => clock);
  const contents = new EventEmitter(), proc = new EventEmitter(), ipc = new EventEmitter();
  trace.contents(contents);
  trace.process(proc);
  trace.ipc(ipc);
  clock = 1_250;
  trace.step("window created");
  contents.emit("console-message", { level: "info", message: "hello", sourceId: "app.js", lineNumber: 3 });
  contents.emit("did-finish-load");
  ipc.emit(DEBUG_BOOT_CHANNEL, {}, "renderer: first commit");
  proc.emit("unhandledRejection", new Error("lost"));
  expect(trace.windowArguments()).toEqual([DEBUG_BOOT_ARGUMENT]);
  expect(lines[0]).toMatch(/^doan-debug \d{4}-\d\d-\d\dT[\d:.]+Z \+250ms main: window created$/);
  expect(lines[1]).toContain("console.info: hello (app.js:3)");
  expect(lines[2]).toContain("window: did-finish-load");
  expect(lines[3]).toContain("renderer: first commit");
  expect(lines[4]).toContain("main: unhandled rejection: Error: lost");
});
