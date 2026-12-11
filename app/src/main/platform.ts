import { posix, win32 } from "node:path";
import type { Platform } from "../platform/labels";
import { windowsPathInside } from "./windowsPath";

export type { Platform };

// main's one platform decision: every Windows branch in main takes its platform from here.
export const PLATFORM: Platform = process.platform === "win32" ? "win32" : "darwin";

// macOS runs agents and git as their own process group (`detached`), which Stop ends whole. Windows has no process
// groups to detach into, and without windowsHide each child opens a console window.
// `group: false` adds nothing on macOS, so a call site that never detached passes the same options as before.
export function spawnOptions(platform: Platform = PLATFORM, group = true): { detached?: boolean; windowsHide?: true } {
  if (platform === "win32") return { detached: false, windowsHide: true };
  return group ? { detached: true } : {};
}

// A console window the person uses (the install PowerShell), started through `cmd /c start`, which gives its program a
// new console. Spawned directly, the program gets Doan's NUL stdio or, detached, no console at all: no window shows.
// cmd itself is detached so it has no console to flash; its verbatim line keeps start's `""` title.
export const VISIBLE_CONSOLE_OPTIONS = { detached: true, stdio: "ignore", windowsHide: false, windowsVerbatimArguments: true } as const;

// electron-builder's one-click per-user NSIS folder is named after package.json `name`, not productName.
export const INSTALL_FOLDER_NAME = "doan-app";

// The NSIS per-user install folder: `%LOCALAPPDATA%\Programs\doan-app\Doan.exe`.
export function isInstalledLocation(exePath: string, localAppData: string | undefined): boolean {
  if (!localAppData || !isAbsolutePath(localAppData, "win32") || !isAbsolutePath(exePath, "win32")) return false;
  const folder = win32.join(localAppData, "Programs", INSTALL_FOLDER_NAME);
  return win32.basename(exePath).toLowerCase() === "doan.exe" && windowsPathInside(folder, win32.dirname(exePath)) === "";
}

// Windows: only a drive-letter path. A UNC or device path (`\\.\pipe\…`) and a drive-relative `\x` are refused.
export function isAbsolutePath(value: string, platform: Platform = PLATFORM): boolean {
  if (value.includes("\0")) return false;
  return platform === "win32" ? /^[A-Za-z]:[\\/]/.test(value) : value.startsWith("/");
}

// Two spellings of one registered root: Windows drive letters differ in case (`c:\` from cmd, `C:\` from Go).
export function sameRoot(a: string, b: string, platform: Platform = PLATFORM): boolean {
  if (platform !== "win32" || !/^[A-Za-z]:/.test(a) || !/^[A-Za-z]:/.test(b)) return a === b;
  return a[0]!.toUpperCase() === b[0]!.toUpperCase() && a.slice(1) === b.slice(1);
}

export function pathFor(platform: Platform = PLATFORM): typeof posix {
  return platform === "win32" ? win32 : posix;
}

// The path of `target` below `root` with `/` separators, "" for the root itself, null outside it.
export function insidePath(root: string, target: string, platform: Platform = PLATFORM): string | null {
  if (platform === "win32") return windowsPathInside(root, target);
  const rel = posix.relative(root, target);
  return rel === ".." || rel.startsWith("../") || posix.isAbsolute(rel) ? null : rel;
}

// A native relative path as the app keeps every repo-relative path: with `/`.
export function slashed(rel: string, platform: Platform = PLATFORM): string {
  return platform === "win32" ? rel.replace(/\\/g, "/") : rel;
}

export function cliFileName(platform: Platform = PLATFORM): string {
  return platform === "win32" ? "doan.exe" : "doan";
}

// Windows environment names ignore case, but a plain object passed to spawn does not: one PATH key, every other
// spelling (`Path`) dropped, so a child never sees two.
export function envPath(env: Record<string, string | undefined>, platform: Platform = PLATFORM): string | undefined {
  if (platform !== "win32") return env.PATH;
  return Object.entries(env).find(([key]) => key.toUpperCase() === "PATH")?.[1];
}

export function withPath<T extends Record<string, string | undefined>>(env: T, value: string, platform: Platform = PLATFORM): T & { PATH: string } {
  const out: Record<string, string | undefined> = {};
  for (const [key, text] of Object.entries(env)) if (platform !== "win32" || key.toUpperCase() !== "PATH") out[key] = text;
  out.PATH = value;
  return out as T & { PATH: string };
}

// macOS runs agents in the Seatbelt fence; Windows has none (a recorded limit), the only place a run may go unfenced.
export function runsFenced(platform: Platform = PLATFORM): boolean { return platform === "darwin"; }

// Windows Codex leaves an interrupted turn's commands running under its app-server, so a Stop there ends the
// conversation's server with its tree; the next send resumes the thread on a new one.
export function stopEndsCodexServer(platform: Platform = PLATFORM): boolean { return platform === "win32"; }

// Windows reports a toast moving into the Action Center as a close and still delivers its click there, so a closed
// notification is held until its conversation moves on; macOS lets it go on close.
export function holdsClosedNotifications(platform: Platform = PLATFORM): boolean { return platform === "win32"; }

// The edit menu's Look Up opens macOS's dictionary panel (showDefinitionForSelection); Windows has none.
export function hasLookUp(platform: Platform = PLATFORM): boolean { return platform === "darwin"; }
