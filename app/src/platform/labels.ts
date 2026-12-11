// Shared by main and renderer: the renderer gets its platform from the preload, main from main/platform.ts.
export type Platform = "darwin" | "win32";

export function primaryModifier(platform: Platform): "metaKey" | "ctrlKey" {
  return platform === "win32" ? "ctrlKey" : "metaKey";
}

const MODIFIERS: Record<string, string> = { "⌃": "Ctrl", "⌘": "Ctrl", "⌥": "Alt", "⇧": "Shift" };
const WINDOWS_ORDER = ["Ctrl", "Alt", "Shift"];
const KEYS: Record<string, string> = { "Return": "Enter", "↩": "Enter", "⌫": "Backspace", "⌦": "Delete", "⎋": "Esc" };

// Takes the macOS label as written in the code (`⇧⌘G`), so macOS output is the input itself.
export function shortcutLabel(label: string, platform: Platform): string {
  if (platform !== "win32") return label;
  let rest = label;
  const held = new Set<string>();
  while (rest.length > 0 && MODIFIERS[rest[0]!] !== undefined) { held.add(MODIFIERS[rest[0]!]!); rest = rest.slice(1); }
  const key = KEYS[rest] ?? rest;
  return [...WINDOWS_ORDER.filter(name => held.has(name)), ...(key ? [key] : [])].join("+");
}

// aria-keyshortcuts values (`Shift+Meta+G`, space-separated alternatives).
export function ariaKeyShortcuts(value: string, platform: Platform): string {
  return platform === "win32" ? value.replace(/\bMeta\b/g, "Control") : value;
}

// Path display for the renderer, which cannot use node:path. Windows reads both separators; a drive root stays whole.
export function baseName(path: string, platform: Platform): string {
  const separators = platform === "win32" ? /[\\/]+$/ : /\/+$/;
  const trimmed = path.replace(separators, "");
  if (trimmed === "" || (platform === "win32" && /^[A-Za-z]:$/.test(trimmed))) return path;
  const cut = platform === "win32" ? Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/")) : trimmed.lastIndexOf("/");
  return trimmed.slice(cut + 1);
}

export function childPath(dir: string, name: string, platform: Platform): string {
  const separator = platform === "win32" ? "\\" : "/";
  return `${dir.replace(platform === "win32" ? /[\\/]+$/ : /\/+$/, "")}${separator}${name}`;
}

export function deviceName(platform: Platform): string { return platform === "win32" ? "PC" : "Mac"; }
export function fileManagerName(platform: Platform): string { return platform === "win32" ? "File Explorer" : "Finder"; }
export function trashName(platform: Platform): string { return platform === "win32" ? "Recycle Bin" : "Trash"; }

// Ctrl-click opens the context menu only on macOS; on Windows it is a primary press with Ctrl.
export function isSecondaryPress(event: { button: number; ctrlKey: boolean }, platform: Platform): boolean {
  return event.button === 2 || (platform === "darwin" && event.button === 0 && event.ctrlKey);
}

export interface DeleteKey { backward: boolean; unit: "char" | "word" | "line" }
type KeyState = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean };

// macOS: ⌥ deletes a word, ⌘ a line, and the emacs Ctrl+H / Ctrl+D a char. Windows: Ctrl deletes a word.
export function deleteKey(event: KeyState, platform: Platform): DeleteKey | null {
  const backspace = event.key === "Backspace", del = event.key === "Delete";
  if (platform === "win32") return backspace || del ? { backward: backspace, unit: event.ctrlKey ? "word" : "char" } : null;
  const ctrlOnly = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  const backward = backspace || (ctrlOnly && event.key === "h");
  if (!backward && !del && !(ctrlOnly && event.key === "d")) return null;
  return { backward, unit: event.metaKey ? "line" : event.altKey ? "word" : "char" };
}
