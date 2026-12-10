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
  for (const [name, value] of Object.entries(env)) if (name.toUpperCase() !== "USERPROFILE" && name.toUpperCase() !== "COPILOT_HOME") out[name] = value;
  out.USERPROFILE = profileDir;
  if (provider === "copilot") out.COPILOT_HOME = win32.join(profileDir, ".copilot");
  return out;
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
