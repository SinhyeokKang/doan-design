import { EventEmitter } from "node:events";
import { afterEach, expect, test, vi } from "vitest";
import { logRendererFailures, scrubPaths } from "./bootLog";

afterEach(() => { vi.restoreAllMocks(); });

function contents() {
  const emitter = new EventEmitter() as EventEmitter & { mainFrame: object };
  emitter.mainFrame = {};
  return emitter;
}

test("file URLs and drive paths keep only their last segment", () => {
  expect(scrubPaths("at App (file:///C:/Users/ada/AppData/Local/doan-app/resources/app.asar/out/renderer/assets/index-x.js:12:3)"))
    .toBe("at App (index-x.js:12:3)");
  expect(scrubPaths("Unable to load preload script: C:\\Users\\ada\\AppData\\Local\\doan-app\\resources\\app.asar\\out\\preload\\index.cjs"))
    .toBe("Unable to load preload script: index.cjs");
  expect(scrubPaths("open /Users/ada/Library/doan/x.json failed")).toBe("open x.json failed");
});

// A packaged build has no other way to show why its window stayed empty.
test("a renderer that fails to boot is logged to stderr, without paths", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const web = contents();
  logRendererFailures(web as unknown as Parameters<typeof logRendererFailures>[0]);
  web.emit("render-process-gone", {}, { reason: "crashed", exitCode: 5 });
  web.emit("did-fail-load", {}, -6, "ERR_FILE_NOT_FOUND", "file:///C:/Users/ada/index.html", true);
  web.emit("did-fail-load", {}, -3, "ERR_ABORTED", "https://frame.example/", false);
  web.emit("preload-error", {}, "C:\\Users\\ada\\app\\out\\preload\\index.cjs", new Error("boom at file:///C:/Users/ada/app/out/preload/index.cjs:3:1"));
  web.emit("console-message", { level: "error", message: "Uncaught TypeError: x is undefined", lineNumber: 40, sourceId: "file:///C:/Users/ada/app.asar/out/renderer/assets/index-x.js", frame: web.mainFrame });
  web.emit("console-message", { level: "warning", message: "a warning", lineNumber: 1, sourceId: "", frame: web.mainFrame });
  web.emit("console-message", { level: "error", message: "a canvas's own error", lineNumber: 1, sourceId: "https://canvas/", frame: {} });
  expect(error.mock.calls.map(call => call.join(" "))).toEqual([
    "doan: renderer gone: crashed (exit 5)",
    "doan: page failed to load: -6 ERR_FILE_NOT_FOUND",
    "doan: preload failed: boom at index.cjs:3:1",
    "doan: renderer error: Uncaught TypeError: x is undefined (index-x.js:40)",
  ]);
});
