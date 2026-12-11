import { useState } from "react";
import { Menu } from "lucide-react";
import type { Platform } from "../platform/labels";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";

// On Windows the slot holds the menu button, a control, so it is not aria-hidden. popupMenu settles when the native
// menu closes; the button keeps its pressed fill until then.
export function ChromeStart({ platform, popupMenu }: { platform: Platform | undefined; popupMenu(at: { x: number; y: number }): unknown }) {
  if (platform !== "win32") return <span className="traffic-space" aria-hidden="true" />;
  return <span className="traffic-space menu-space"><MenuButton popupMenu={popupMenu} /></span>;
}

export function MenuButton({ popupMenu }: { popupMenu(at: { x: number; y: number }): unknown }) {
  const [open, setOpen] = useState(false);
  return <Tooltip><TooltipTrigger asChild>
    <button type="button" className="doan-icon-button menu-button" data-ui-placement="chrome" aria-label="Menu" aria-haspopup="menu" aria-expanded={open}
      onClick={event => void openMenu(event.currentTarget.getBoundingClientRect(), popupMenu, setOpen)}><Menu aria-hidden="true" /></button>
  </TooltipTrigger><TooltipContent className="has-key">Menu<span className="doan-kbd" data-ui-variant="on-prominent" data-ui-size="sm">F10</span></TooltipContent></Tooltip>;
}

// The menu opens 4 below the button, at its left edge; the button reads open until main says the menu closed.
export async function openMenu(box: { left: number; bottom: number }, popupMenu: (at: { x: number; y: number }) => unknown, setOpen: (open: boolean) => void): Promise<void> {
  setOpen(true);
  try { await popupMenu({ x: box.left, y: box.bottom + 4 }); } catch { /* a refused popup leaves nothing open */ }
  setOpen(false);
}
