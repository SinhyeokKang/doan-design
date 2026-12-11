import type { BrowserWindowConstructorOptions } from "electron";
import { build } from "../../package.json";
import type { Platform } from "./platform";

// tokens.css `--size-chrome`: the header the macOS traffic lights centre on and the Windows caption buttons fill.
export const CHROME_HEIGHT = 56;

// The NSIS shortcut carries `build.appId` as its AppUserModelID; a toast from any other ID is dropped without an error.
export const APP_USER_MODEL_ID: string = build.appId;

// tokens.css `--bg-app` and `--text-standard`: the UI has one light theme (nativeTheme is forced light), so only the
// screen changes the caption buttons' colour. Windows has no sidebar material, so its window is `--bg-app` from the start.
// `panel` is `--surface-panel`, the Welcome screen's surface, which the caption buttons take while it shows.
export const WINDOWS_CHROME_COLORS = { background: "#f1f1f2", panel: "#ffffff", symbol: "#0f0f0f" };
export type ChromeSurface = "panel" | "app";
export function overlayFor(surface: ChromeSurface): { color: string; symbolColor: string; height: number } {
  return { color: surface === "panel" ? WINDOWS_CHROME_COLORS.panel : WINDOWS_CHROME_COLORS.background, symbolColor: WINDOWS_CHROME_COLORS.symbol, height: CHROME_HEIGHT };
}

// Both windows' frame.
export function windowChrome(platform: Platform): BrowserWindowConstructorOptions {
  if (platform === "win32") {
    return {
      titleBarStyle: "hidden",
      titleBarOverlay: overlayFor("app"),
      backgroundColor: WINDOWS_CHROME_COLORS.background,
    };
  }
  return { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 21 }, vibrancy: "sidebar", visualEffectState: "followWindow", backgroundColor: "#00000000" };
}

// Where F10 opens the menu: 4 below the header's menu button (32 high at x16, y12).
export const MENU_ANCHOR = { x: 16, y: 48 };

interface FramedWindow {
  setMenuBarVisibility(visible: boolean): void;
  webContents: { on(event: "before-input-event", listener: (event: { preventDefault(): void }, input: KeyInput) => void): unknown };
}
interface KeyInput { type: string; key: string; control: boolean; alt: boolean; shift: boolean; meta: boolean }

// Windows: no menu bar (Alt alone shows nothing; the menu's accelerators still work), and F10 opens the menu as a popup.
export function windowsFrame(window: FramedWindow, popup: () => void): void {
  window.setMenuBarVisibility(false);
  window.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.key !== "F10" || input.control || input.alt || input.shift || input.meta) return;
    event.preventDefault();
    popup();
  });
}
