import { afterEach, expect, test, vi } from "vitest";

// Modules read the window's platform once at load (the preload runs first), so each Windows case loads them afresh.
async function onWindows<T>(load: () => Promise<T>): Promise<T> {
  vi.resetModules();
  vi.stubGlobal("window", { doan: { platform: "win32" } });
  return load();
}
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

test("without a preload the window reads as macOS, with the shipped names and keys", async () => {
  const names = await import("./windowPlatform");
  expect(names.windowPlatform()).toBe("darwin");
  expect([names.DEVICE, names.FILE_MANAGER, names.TRASH, names.TRASH_TARGET, names.PRIMARY, names.OTHER_MODIFIER, names.PRIMARY_KEY]).toEqual(["Mac", "Finder", "Trash", "Trash", "metaKey", "ctrlKey", "Meta"]);
  expect(names.keyLabel("⇧⌘G")).toBe("⇧⌘G");
  expect(names.ariaKeys("Shift+Meta+G")).toBe("Shift+Meta+G");
  expect(names.picksFileOrFolder()).toBe(true);
  expect(names.parentPath("/Users/me/repo/", "darwin")).toBe("/Users/me");
  expect(names.parentPath("/repo", "darwin")).toBe("/");
});

test("a Windows window names the PC, File Explorer and Recycle Bin and reads Ctrl as primary", async () => {
  const names = await onWindows(() => import("./windowPlatform"));
  expect([names.DEVICE, names.FILE_MANAGER, names.TRASH, names.TRASH_TARGET, names.PRIMARY, names.OTHER_MODIFIER, names.PRIMARY_KEY]).toEqual(["PC", "File Explorer", "Recycle Bin", "the Recycle Bin", "ctrlKey", "metaKey", "Control"]);
  expect(names.keyLabel("⇧⌘G")).toBe("Ctrl+Shift+G");
  expect(names.keyLabel("⌥L")).toBe("Alt+L");
  expect(names.ariaKeys("Shift+Meta+G")).toBe("Shift+Control+G");
  expect(names.picksFileOrFolder()).toBe(false);
  expect(names.parentPath("C:\\Users\\me\\repo\\", "win32")).toBe("C:\\Users\\me");
  expect(names.parentPath("C:\\repo", "win32")).toBe("C:\\");
  expect(names.parentPath("C:/Users/한 글", "win32")).toBe("C:/Users");
});

test("the prototype window's preload is read the same way", async () => {
  vi.resetModules();
  vi.stubGlobal("window", { doanPrototype: { platform: "win32" } });
  expect((await import("./windowPlatform")).windowPlatform()).toBe("win32");
});

test("Windows labels and keys reach the copy, Find and the zoom menu", async () => {
  const { trashToast } = await onWindows(() => import("./canvasRowMessages"));
  expect(trashToast("Checkout", { kind: "moved" } as never)).toBe("Moved “Checkout” to the Recycle Bin.");
  const { findKey } = await onWindows(() => import("./findRules"));
  const key = (mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>>) => findKey({ key: "Enter", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 13, ...mods });
  expect([key({ ctrlKey: true }), key({ metaKey: true }), key({})]).toEqual(["select", null, "next"]);
  const { TRUNCATED_NOTE } = await onWindows(() => import("./frameDrawer"));
  expect(TRUNCATED_NOTE).toBe("Showing the first 1,000 frames. Search all with Quick Open (Ctrl+K).");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { CanvasTools } = await onWindows(() => import("./CanvasTools"));
  const { TooltipProvider } = await import("./components/ui/tooltip");
  const tool = { enabled: true, reason: null, onToggle: () => {} };
  const tools = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(CanvasTools, { tool: "select", picking: false, capturing: false, onTool: () => {}, picker: tool, capture: tool,
    player: { kind: "play", tooltip: "Play", onPlay: () => {}, open: false, onOpenChange: () => {}, drawer: null }, exporter: { reason: null, onExport: () => {} }, onEscape: () => {} })));
  expect(tools).toMatch(/aria-label="Pick from canvas" aria-keyshortcuts="Control\+L"/);
});

test("on Windows an agent's paths are read with either separator, by drive and without case", async () => {
  const { rootRelative, activityPath } = await onWindows(() => import("./threadItems"));
  expect(rootRelative("C:\\Users\\Me\\repo\\.doan\\canvases\\a.html", "C:\\Users\\me\\repo")).toBe(".doan/canvases/a.html");
  expect(rootRelative("c:/users/me/repo/src/x.ts", "C:\\Users\\me\\repo")).toBe("src/x.ts");
  expect(rootRelative("src\\..\\b.ts", "C:\\repo")).toBe("b.ts");
  expect(rootRelative("D:\\other\\x.ts", "C:\\repo")).toBe("D:\\other\\x.ts");
  expect(activityPath("C:\\web\\src\\a.ts", "C:\\repo", [{ name: "web", path: "C:\\web" }])).toBe("sources/web/src/a.ts");
  expect(activityPath("D:\\other\\x.ts", "C:\\repo", [{ name: "web", path: "C:\\web" }, { path: "C:\\src" }])).toBe("D:\\other\\x.ts");
  expect(activityPath("C:\\src\\lib\\b.ts", "C:\\repo", [{ path: "C:\\src" }])).toBe("source/lib/b.ts");
});

test("on Windows project names come from either separator", async () => {
  const { projectNames } = await onWindows(() => import("./projectRow"));
  expect([...projectNames(["C:\\a\\repo", "D:\\b\\repo", "C:\\x\\solo"]).values()]).toEqual(["a/repo", "b/repo", "solo"]);
});
