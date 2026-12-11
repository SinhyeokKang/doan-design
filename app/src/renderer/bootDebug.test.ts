import { expect, test, vi } from "vitest";
import { bootDebug, bootRootOptions, installBootDebug, screenSnapshot, withFirstCommit } from "./bootDebug";

test("off, nothing is sent, installed or wrapped", () => {
  const sink = { debugBoot: false, debugLog: vi.fn() };
  const win = { addEventListener: vi.fn(), setTimeout: vi.fn() } as unknown as Window;
  bootDebug(sink, "x");
  bootDebug(undefined, "x");
  installBootDebug(sink, win);
  expect(sink.debugLog).not.toHaveBeenCalled();
  expect(win.addEventListener).not.toHaveBeenCalled();
  expect(win.setTimeout).not.toHaveBeenCalled();
  expect(bootRootOptions(sink)).toEqual({});
  const app = "app";
  expect(withFirstCommit(sink, app)).toBe(app);
});

test("on, lines go to the sink and errors and rejections are reported", () => {
  const sink = { debugBoot: true, debugLog: vi.fn() };
  const listeners = new Map<string, (event: unknown) => void>();
  const win = { addEventListener: (name: string, listener: (event: unknown) => void) => listeners.set(name, listener), setTimeout: vi.fn() } as unknown as Window;
  installBootDebug(sink, win);
  listeners.get("unhandledrejection")!({ reason: new Error("lost") });
  expect(sink.debugLog).toHaveBeenCalledWith(expect.stringContaining("renderer: unhandled rejection: Error: lost"));
  expect(win.setTimeout).toHaveBeenCalledTimes(4);
});

test("the snapshot reports missing elements without a window", () => {
  const doc = { documentElement: { getAttribute: () => "win32" }, defaultView: null, querySelector: () => null } as unknown as Document;
  const text = screenSnapshot(doc);
  expect(text).toContain("platform=win32");
  expect(text).toContain("dialog.ob-overlay: none");
});
