import { posix, win32 } from "node:path";
import { PLATFORM, type Platform } from "../platform";
import { mergeWindowsPath, pathextCandidates, type RegistryValue } from "../windowsPath";

export type ShellProbe =
  | { ok: true; path: string; promptSuggestion?: string }
  | { ok: false; reason: string };

export function parseShellProbe(stdout: string, nonce: string): ShellProbe {
  const lines = stdout.split(/\r?\n/);
  const begin = `DOAN_PROBE_${nonce}_BEGIN`;
  const end = `DOAN_PROBE_${nonce}_END`;
  const start = lines.indexOf(begin);
  if (!nonce || start < 0) return { ok: false, reason: "Shell probe start marker is missing." };
  const finish = lines.indexOf(end, start + 1);
  if (finish !== start + 3 || lines.lastIndexOf(begin) !== start || lines.lastIndexOf(end) !== finish) {
    return { ok: false, reason: "Shell probe output is incomplete or ambiguous." };
  }
  const path = lines[start + 1];
  // CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: the person's own setting, which wins over Doan's default (conversation/environment.ts).
  const promptSuggestion = lines[start + 2];
  if (!path || path.includes("\0") || promptSuggestion?.includes("\0")) return { ok: false, reason: "Shell probe PATH is empty or invalid." };
  return { ok: true, path, ...(promptSuggestion ? { promptSuggestion } : {}) };
}

// The Windows probe's answer: the registry's machine and user Path, base64 JSON so no console code page can mangle it.
export function parseWindowsPathProbe(stdout: string, nonce: string, env: Record<string, string | undefined>): ShellProbe {
  const lines = stdout.split(/\r?\n/);
  const start = lines.indexOf(`DOAN_PROBE_${nonce}_BEGIN`);
  const end = start < 0 ? -1 : lines.indexOf(`DOAN_PROBE_${nonce}_END`, start + 1);
  if (!nonce || start < 0 || end < 0) return { ok: false, reason: "Path probe output is incomplete." };
  // A console may wrap a long line, so every line between the markers is one base64 value.
  const encoded = lines.slice(start + 1, end).map(line => line.trim()).join("");
  let value: unknown;
  try { value = JSON.parse(Buffer.from(encoded, "base64").toString("utf8")); } catch { return { ok: false, reason: "Path probe output is invalid." }; }
  const reg = (entry: unknown): RegistryValue | null | undefined => {
    if (entry === null || entry === undefined) return null;
    if (typeof entry !== "object" || typeof Reflect.get(entry, "value") !== "string") return undefined;
    return { value: Reflect.get(entry, "value") as string, expand: Reflect.get(entry, "kind") === "ExpandString" };
  };
  const record = typeof value === "object" && value !== null ? value : {};
  const hklm = reg(Reflect.get(record, "hklm")), hkcu = reg(Reflect.get(record, "hkcu"));
  const suggestion: unknown = Reflect.get(record, "promptSuggestion");
  if (hklm === undefined || hkcu === undefined || (suggestion !== undefined && typeof suggestion !== "string")) return { ok: false, reason: "Path probe output is invalid." };
  const path = mergeWindowsPath(env, hkcu, hklm);
  if (!path) return { ok: false, reason: "Shell probe PATH is empty or invalid." };
  return { ok: true, path, ...(typeof suggestion === "string" && suggestion && !suggestion.includes("\0") ? { promptSuggestion: suggestion } : {}) };
}

function pathEntries(path: string, platform: Platform): string[] {
  if (platform === "win32") return path.split(";").map(entry => entry.trim().replace(/^"(.*)"$/, "$1")).filter((entry) => /^[A-Za-z]:[\\/]/.test(entry) && !entry.includes("\0"));
  return path.split(":").filter((entry) => posix.isAbsolute(entry) && !entry.includes("\0"));
}

// `exists` must mean an executable regular file; the I/O shell owns access/stat. Windows tries PATHEXT's .exe, .cmd, .bat.
export function findOnPath(path: string, name: string, exists: (path: string) => boolean, platform: Platform = PLATFORM, pathext?: string): string | null {
  if (platform === "win32") {
    if (!name || /[\\/\0]/.test(name)) return null;
    for (const dir of pathEntries(path, platform)) for (const file of pathextCandidates(name, pathext)) {
      const candidate = win32.join(dir, file);
      if (exists(candidate)) return candidate;
    }
    return null;
  }
  if (!name || name.includes("/") || name.includes("\0")) return null;
  for (const dir of pathEntries(path, platform)) {
    // Collapsing .. before filesystem lookup changes paths through symlinks.
    const candidate = `${dir.replace(/\/+$/, "")}/${name}`;
    if (exists(candidate)) return candidate;
  }
  return null;
}

// storage "local" keeps Doan files out of Git; without it init follows the root's current mode (PRODUCT §5 item 8).
// gitInit: the screen showed the .git/ setup creates outside Git; it means something only with Keep out of Git.
export function initArgs(folder: string, tokenCss: string | null, storage: "local" | null = null, gitInit = false): string[] {
  return ["init", "--json", "--repo", folder, ...(tokenCss === null ? [] : ["--token-css", tokenCss]), ...(storage === null ? [] : ["--storage", storage]),
    ...(storage === "local" && gitInit ? ["--git-init"] : [])];
}
