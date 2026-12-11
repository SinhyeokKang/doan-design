import { win32 } from "node:path";
import { launchEnv, WINDOWS_KEYS } from "../launchEnv";
import { isAbsolutePath, PLATFORM, type Platform } from "../platform";
import { validProvider, type Provider } from "./types";
export interface ProviderEnvInput {
  provider: Provider; inherited: Record<string, string | undefined>; path: string; profileDir: string; appRuntime: string; extra?: Record<string, string>;
}
export type ProviderEnv = { ok: true; env: Record<string, string> } | { ok: false; code: "invalid_provider" | "invalid_profile_dir" | "invalid_runtime" | "invalid_path" | "invalid_extra" | "reserved_extra" };
// An allowlist: inherited API keys, other providers' homes and session IDs would override the dedicated login. Read from
// the launchd environment, so a terminal-launched app signs in the way a Dock-launched one does.
const INHERITED = new Set(["HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "TZ", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy"]);
// Grok, Antigravity and Copilot are isolated only through a dedicated HOME; Codex needs the real HOME for its keyring.
const PROFILE_VARIABLE: Record<Provider, string> = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME", grok: "HOME", antigravity: "HOME", copilot: "HOME" };
const RESERVED = new Set(["PATH", "DOAN_RUNTIME", "DOAN_APP_CONVERSATION", "DOAN_CONVERSATION_ID", "HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "GROK_HOME", "GEMINI_HOME", "SSH_AUTH_SOCK", "GIT_CONFIG_GLOBAL"]);
function absolute(value: unknown, platform: Platform): value is string { return typeof value === "string" && isAbsolutePath(value, platform); }
function value(text: unknown): text is string { return typeof text === "string" && !text.includes("\0"); }
export function providerEnv(input: ProviderEnvInput, platform: Platform = PLATFORM): ProviderEnv {
  if (!validProvider(input.provider)) return { ok: false, code: "invalid_provider" };
  if (!absolute(input.profileDir, platform)) return { ok: false, code: "invalid_profile_dir" };
  if (!absolute(input.appRuntime, platform)) return { ok: false, code: "invalid_runtime" };
  if (!value(input.path) || !input.path) return { ok: false, code: "invalid_path" };
  const extra = Object.entries(input.extra ?? {});
  if (extra.some(([name, text]) => !/^[A-Z][A-Z0-9_]*$/.test(name) || !value(text))) return { ok: false, code: "invalid_extra" };
  if (extra.some(([name]) => RESERVED.has(name))) return { ok: false, code: "reserved_extra" };
  const inherited = launchEnv(input.inherited, platform);
  const env: Record<string, string> = {};
  const keep = (name: string) => INHERITED.has(name) || name.startsWith("LC_") || (platform === "win32" && WINDOWS_KEYS.has(name.toUpperCase()));
  for (const [name, text] of Object.entries(inherited)) if (keep(name) && value(text)) env[name] = text;
  Object.assign(env, Object.fromEntries(extra), { PATH: input.path, DOAN_RUNTIME: input.appRuntime, DOAN_APP_CONVERSATION: "1", [PROFILE_VARIABLE[input.provider]]: input.profileDir });
  if (PROFILE_VARIABLE[input.provider] === "HOME") {
    // A dedicated HOME hides the user's git and ssh setup from the agent's tool shell; only these two come back.
    if (value(inherited.SSH_AUTH_SOCK) && inherited.SSH_AUTH_SOCK) env.SSH_AUTH_SOCK = inherited.SSH_AUTH_SOCK;
    // Windows sets no HOME; the user's folder is USERPROFILE.
    const home = platform === "win32" ? Object.entries(inherited).find(([name]) => name.toUpperCase() === "USERPROFILE")?.[1] : inherited.HOME;
    if (absolute(home, platform)) env.GIT_CONFIG_GLOBAL = platform === "win32" ? win32.join(home, ".gitconfig") : `${home.replace(/\/+$/, "")}/.gitconfig`;
  }
  return { ok: true, env };
}
