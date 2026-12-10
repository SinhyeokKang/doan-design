import { Menu } from "lucide-react";
import type { Platform } from "../platform/labels";

// The header's start, where macOS draws the traffic lights. Windows has none there, so the application menu's button
// takes the place; F10 opens the same menu (main/windowChrome.ts).
export function ChromeStart({ platform, popupMenu }: { platform: Platform | undefined; popupMenu(at: { x: number; y: number }): unknown }) {
  if (platform !== "win32") return <span className="traffic-space" aria-hidden="true" />;
  return <span className="traffic-space menu-space">
    <button type="button" className="doan-icon-button" data-ui-placement="chrome" aria-label="Menu" aria-haspopup="menu"
      onClick={event => { const box = event.currentTarget.getBoundingClientRect(); void popupMenu({ x: box.left, y: box.bottom }); }}><Menu aria-hidden="true" /></button>
  </span>;
}
