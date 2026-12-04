import type { BrowserWindow } from "electron";
import type { ElectronApplication, JSHandle, Page } from "playwright";

// The thumbnail capture and WebP render windows are BrowserWindows too, so steps
// reach the app window through its page, never `BrowserWindow.getAllWindows()[0]`.
export function appWindow(app: ElectronApplication, page: Page): Promise<JSHandle<BrowserWindow>> {
  return app.browserWindow(page);
}

// `CAPTURE_WINDOW_TITLE` in src/main/thumbnailWindow.ts, which imports electron
// and so cannot be loaded here; thumbnailWindow.test.ts compares the two.
export const CAPTURE_WINDOW_TITLE = "Doan thumbnails";
// `RENDER_WINDOW_TITLE` in src/main/renderWindow.ts, compared there the same way.
export const RENDER_WINDOW_TITLE = "Doan render";
// `PLAY_WINDOW_TITLE` in src/main/playSession/playWindow.ts (playSession.pixels.test.ts compares them).
export const PLAY_WINDOW_TITLE = "Doan play";

// Windows other than the capture, render and play windows. Told apart by their titles, which they have from creation:
// their URLs stay empty until the host page loads.
export function appWindowCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }, titles) => BrowserWindow.getAllWindows().filter((window) => !titles.includes(window.getTitle())).length, [CAPTURE_WINDOW_TITLE, RENDER_WINDOW_TITLE, PLAY_WINDOW_TITLE]);
}

// Serialized by Playwright, so this callback must stay self-contained.
export function clickMenu({ Menu }: Pick<typeof import("electron"), "Menu">, [label, window]: readonly [string, BrowserWindow]): boolean {
  const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
    for (const item of items) {
      if (item.label === label || (label === "Enter Full Screen" && item.role === "togglefullscreen")) return item;
      const child = item.submenu && find(item.submenu.items); if (child) return child;
    }
    return undefined;
  };
  const item = find(Menu.getApplicationMenu()?.items ?? []);
  if (!item?.enabled) return false;
  if (label === "Enter Full Screen") {
    if (item.role !== "togglefullscreen") throw new Error("Missing togglefullscreen menu role");
    // Shared desktops can focus another app; keep the existing direct transition.
    window.setFullScreen(true);
  } else if (item.role === "quit") Menu.sendActionToFirstResponder("terminate:");
  else item.click(undefined, window, undefined);
  return true;
}

export async function menu(app: ElectronApplication, page: Page, label: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (await app.evaluate(clickMenu, [label, await appWindow(app, page)] as const)) return;
    if (Date.now() >= deadline) throw new Error(`Disabled or missing menu ${label}`);
    await page.waitForTimeout(20);
  }
}

// Observe the production native visibility channel; document.hidden alone does
// not prove that AppKit hid the application.
function observeVisibility(page: Page): Promise<void> {
  return page.evaluate(() => {
    Reflect.get(window, "nativeVisibilityStop")?.();
    Reflect.set(window, "nativeVisible", undefined);
    Reflect.set(window, "nativeVisibilityStop", window.doan.onWindowVisible(visible => Reflect.set(window, "nativeVisible", visible)));
  });
}

export async function hideMain(app: ElectronApplication, page: Page, kind: "close" | "hide"): Promise<void> {
  await observeVisibility(page);
  await page.waitForFunction(() => Reflect.get(window, "nativeVisible") === true);
  if (kind === "close") await menu(app, page, "Close Window");
  else await app.evaluate(({ app }) => app.hide());
  await page.waitForFunction(() => Reflect.get(window, "nativeVisible") === false);
  if (kind === "close") {
    if (await (await appWindow(app, page)).evaluate(window => window.isVisible())) throw new Error("Close Window did not hide main");
  } else if (!await app.evaluate(({ app }) => app.isHidden())) throw new Error("Application Hide did not hide app");
}

// Main's `activate` shows the window only while Doan is active, and a probe cannot activate Doan while another app
// is in front (app.focus({ steal: true }) does not), so this goes through a second launch, which shows it either way.
export async function showMain(app: ElectronApplication, page: Page): Promise<void> {
  await observeVisibility(page);
  await app.evaluate(({ app }, window) => { app.show(); app.emit("second-instance"); window.focus(); }, await appWindow(app, page));
  await page.waitForFunction(() => Reflect.get(window, "nativeVisible") === true);
}
