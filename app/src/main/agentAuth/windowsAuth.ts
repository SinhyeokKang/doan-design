import { execFile } from "node:child_process";
import { win32 } from "node:path";
import { isAbsolutePath, PLATFORM, type Platform } from "../platform";
import { findOnPath } from "../onboarding/states";
import { launchFor } from "../onboarding/machine";
import { PROVIDER_AUTH } from "./providers";
import type { Provider } from "./types";

const HOME_ISOLATED = new Set<Provider>(["grok", "antigravity", "copilot"]);

// Windows CLIs find the user's folder through USERPROFILE, not HOME, so the dedicated HOME goes there too; Copilot reads
// its config folder from COPILOT_HOME. Every other key, the real USERPROFILE's GIT_CONFIG_GLOBAL included, stays.
export function isolatedHome(provider: Provider, env: Record<string, string>, profileDir: string, platform: Platform): Record<string, string> {
  if (platform !== "win32" || !HOME_ISOLATED.has(provider)) return env;
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) if (!["USERPROFILE", "COPILOT_HOME", "GH_CONFIG_DIR"].includes(name.toUpperCase())) out[name] = value;
  out.USERPROFILE = profileDir;
  // gh reads %APPDATA%\GitHub CLI on Windows, and Copilot falls back to `gh auth token`: this hides the user's gh as HOME does on macOS.
  out.GH_CONFIG_DIR = win32.join(profileDir, ".config", "gh");
  if (provider === "copilot") out.COPILOT_HOME = win32.join(profileDir, ".copilot");
  return out;
}

// gh keeps its login in Credential Manager, which no profile variable hides, and Copilot without a login of its own runs
// `gh auth token` from PATH: a status check gets a PATH without any directory that holds gh.exe.
export function pathWithoutGh(path: string, exists: (path: string) => boolean): string {
  return path.split(";").filter(entry => {
    const dir = entry.trim().replace(/^"(.*)"$/, "$1");
    return !/^[A-Za-z]:[\\/]/.test(dir) || !exists(win32.join(dir, "gh.exe"));
  }).join(";");
}

// The Agent SDK launches Claude Code from one executable path, so on Windows only the native claude.exe works: on PATH,
// else where the native installer puts it, which it leaves off PATH. An npm claude.cmd alone is reported as npmOnly.
export function locateProviderCli(provider: Provider, path: string, exists: (path: string) => boolean, env: Record<string, string | undefined>, platform: Platform = PLATFORM): { command: string | null; npmOnly?: true } {
  const name = PROVIDER_AUTH[provider].command;
  if (platform !== "win32" || provider !== "claude") return { command: findOnPath(path, name, exists, platform) };
  const onPath = findOnPath(path, name, exists, platform, ".EXE");
  if (onPath) return { command: onPath };
  const profile = Object.entries(env).find(([key]) => key.toUpperCase() === "USERPROFILE")?.[1];
  const native = profile && isAbsolutePath(profile, platform) ? win32.join(profile, ".local", "bin", "claude.exe") : null;
  if (native && exists(native)) return { command: native };
  return findOnPath(path, name, exists, platform) ? { command: null, npmOnly: true } : { command: null };
}

// Node cannot spawn a Windows .cmd or .bat (an npm install's shim) directly since CVE-2024-27980 (EINVAL), so a provider
// command goes through launchFor: the shim's node script, a sibling .exe, or quoted cmd.exe. macOS launches as it is.
export function agentLaunch(command: string, args: readonly string[], env: Record<string, string | undefined>, platform: Platform = PLATFORM): { command: string; args: string[]; verbatim: boolean } {
  if (platform !== "win32") return { command, args: [...args], verbatim: false };
  const launch = launchFor(command, args, env);
  if (!launch) throw new Error("unknown");
  return launch;
}

// A $BROWSER value with no space or non-ASCII character: Claude may split it or pass it to cmd.exe unquoted. The 8.3
// short form has neither; a volume with short names off keeps the long path (a limit).
export function shortPathAnswer(stdout: string, long: string): string | null {
  const line = stdout.trim();
  return /^[A-Za-z]:\\[\x21-\x7e]*$/.test(line) && line.toLowerCase().endsWith(win32.extname(long).toLowerCase()) ? line : null;
}
export type ShortPathRun = (path: string) => Promise<string>;
// cmd's `%~s` modifier asks GetShortPathName; only a path cmd cannot misread is asked. Asynchronous, so a slow cmd.exe
// never holds main's thread; a failure answers "" (the long path is kept).
const cmdShortPath: ShortPathRun = path => new Promise(resolve => {
  const root = Object.entries(process.env).find(([key]) => key.toUpperCase() === "SYSTEMROOT")?.[1] ?? "C:\\Windows";
  execFile(win32.join(root, "System32", "cmd.exe"), ["/d", "/s", "/c", `"for %I in ("${path}") do @echo %~sI"`], { windowsHide: true, windowsVerbatimArguments: true, timeout: 5000, encoding: "latin1" },
    (error, stdout) => resolve(error ? "" : stdout));
});
// One lookup per path for the app's life: the hook's path does not change while Doan runs.
const shortPaths = new Map<string, Promise<string>>();
export function browserHookValue(path: string, platform: Platform = PLATFORM, run: ShortPathRun = cmdShortPath): Promise<string> {
  if (platform !== "win32" || /^[\x21-\x7e]*$/.test(path) || /["%^&|<>]/.test(path)) return Promise.resolve(path);
  let known = shortPaths.get(path);
  if (!known) { known = run(path).then(stdout => shortPathAnswer(stdout, path) ?? path, () => path); shortPaths.set(path, known); }
  return known;
}
