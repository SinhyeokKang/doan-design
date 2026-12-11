import { ariaKeyShortcuts, deviceName, fileManagerName, primaryModifier, shortcutLabel, trashName, type Platform } from "../platform/labels";

// The platform this window's preload reports (main window or prototype window); the preload runs before any page
// module, so a module-level read is final. Without a preload (tests) it reads as macOS.
export function windowPlatform(): Platform {
  const page = (globalThis as { window?: { doan?: { platform?: Platform }; doanPrototype?: { platform?: Platform } } }).window;
  return page?.doan?.platform ?? page?.doanPrototype?.platform ?? "darwin";
}

// This window's names for the computer, its file manager and its trash in copy ("Mac", "Finder", "Trash" on macOS).
export const DEVICE = deviceName(windowPlatform());
export const FILE_MANAGER = fileManagerName(windowPlatform());
export const TRASH = trashName(windowPlatform());
// The trash in a sentence: macOS moves "to Trash" and restores "from the Trash"; Windows uses "the Recycle Bin" in both.
export const TRASH_TARGET = TRASH === "Trash" ? "Trash" : `the ${TRASH}`;

// Keys: the primary modifier is ⌘ on macOS and Ctrl on Windows; OTHER_MODIFIER is the remaining one of the two (Ctrl on
// macOS, the Windows key on Windows), which a primary shortcut must not hold.
export const PRIMARY = primaryModifier(windowPlatform());
export const OTHER_MODIFIER = PRIMARY === "metaKey" ? "ctrlKey" : "metaKey";
// KeyboardEvent.key of the primary modifier itself.
export const PRIMARY_KEY = PRIMARY === "metaKey" ? "Meta" : "Control";
// A macOS shortcut label as written in the code (`⇧⌘G`), in this platform's form (`Ctrl+Shift+G` on Windows).
export const keyLabel = (label: string): string => shortcutLabel(label, windowPlatform());
export const ariaKeys = (value: string): string => ariaKeyShortcuts(value, windowPlatform());
// Whether one open dialog picks a file or a folder: Electron's Windows dialog given both shows a folder picker only, so
// there the choice comes first.
export const picksFileOrFolder = (): boolean => windowPlatform() !== "win32";

// The folder holding `path`: macOS keeps "/" at the root; Windows reads both separators and keeps a drive root (`C:\`).
export function parentPath(path: string, platform: Platform): string {
  if (platform !== "win32") return path.replace(/\/+$/, "").split("/").slice(0, -1).join("/") || "/";
  const trimmed = path.replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  if (cut < 0) return path;
  const parent = trimmed.slice(0, cut);
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
}
