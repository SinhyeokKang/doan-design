import { deviceName, fileManagerName, trashName, type Platform } from "../platform/labels";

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
