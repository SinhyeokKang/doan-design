import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { APP_USER_MODEL_ID, CHROME_HEIGHT, MENU_ANCHOR, WINDOWS_CHROME_COLORS, windowChrome, windowsFrame } from "./windowChrome";

const tokens = readFileSync(new URL("../renderer/tokens.css", import.meta.url), "utf8");
// A role token resolved through its var() chain, as the page computes it.
function token(name: string): string {
  let value = `var(${name})`;
  for (let reference = /^var\((--[\w-]+)\)$/.exec(value); reference; reference = /^var\((--[\w-]+)\)$/.exec(value)) {
    value = new RegExp(`${reference[1]}:\\s*([^;]+);`).exec(tokens)?.[1]?.trim() ?? "";
  }
  return value;
}

test("macOS keeps the inset traffic lights over the sidebar material", () => {
  expect(windowChrome("darwin")).toEqual({ titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 21 }, vibrancy: "sidebar", visualEffectState: "followWindow", backgroundColor: "#00000000" });
});

test("Windows overlays the caption buttons on the header, opaque, in the page's colours", () => {
  expect(token("--size-chrome")).toBe(`${CHROME_HEIGHT}px`);
  expect(WINDOWS_CHROME_COLORS).toEqual({ background: token("--bg-app"), panel: token("--surface-panel"), symbol: token("--text-standard") });
  expect(windowChrome("win32")).toEqual({
    titleBarStyle: "hidden",
    titleBarOverlay: { color: WINDOWS_CHROME_COLORS.background, symbolColor: WINDOWS_CHROME_COLORS.symbol, height: CHROME_HEIGHT },
    backgroundColor: WINDOWS_CHROME_COLORS.background,
  });
  // 4 below the 32 px menu button at x16, y12.
  expect(MENU_ANCHOR).toEqual({ x: 16, y: 12 + 32 + 4 });
});

test("the AppUserModelID is the installer's appId", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { build: { appId: string } };
  expect(APP_USER_MODEL_ID).toBe(manifest.build.appId);
});

test("Windows hides the menu bar and opens the menu on a bare F10 only", () => {
  let listener: ((event: { preventDefault(): void }, input: { type: string; key: string; control: boolean; alt: boolean; shift: boolean; meta: boolean }) => void) | undefined;
  const window = { setMenuBarVisibility: vi.fn(), webContents: { on: vi.fn((_event: string, handler: typeof listener) => { listener = handler; }) } };
  const popup = vi.fn();
  windowsFrame(window, popup);
  expect(window.setMenuBarVisibility).toHaveBeenCalledWith(false);
  const key = (type: string, name: string, mods: Partial<Record<"control" | "alt" | "shift" | "meta", boolean>> = {}) => {
    const event = { preventDefault: vi.fn() };
    listener?.(event, { type, key: name, control: false, alt: false, shift: false, meta: false, ...mods });
    return event.preventDefault.mock.calls.length > 0;
  };
  expect(key("keyDown", "F10")).toBe(true);
  expect(popup).toHaveBeenCalledOnce();
  expect(key("keyUp", "F10")).toBe(false);
  expect(key("keyDown", "F10", { shift: true })).toBe(false);
  expect(key("keyDown", "Alt", { alt: true })).toBe(false);
  expect(popup).toHaveBeenCalledOnce();
});
