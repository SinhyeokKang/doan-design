import { lstatSync } from "node:fs";
import { join } from "node:path";
import { codexRuleText, mergeClaudeAllow } from "../agentSetup/plan";
import { readRegularFileNoFollowSync, readRegularFileSync } from "../regularFile";
import stub from "../onboarding/SKILL.md?raw";
import { mergeProfileMcpConfig } from "../mcpConnectors/antigravityConfig";
import { validLabel } from "./metadata";
import type { SettingMerge } from "./storage";
import type { AccountIdentity, CheckResult, Provider } from "./types";
import { PLATFORM, type Platform } from "../platform";

export interface StatusRun { code: number | null; stdout: string; stderr: string; profileDir: string }
export interface ProviderAuth {
  command: string;
  // Prepended to every invocation, so no path can fall back to another store.
  args: string[]; env: Record<string, string>;
  login: string[]; status: string[];
  // Sign-in, status and sign-out are calls on the provider's ACP server (Antigravity) instead of CLI subcommands.
  acpAuth: { method: string; agent: string } | null;
  // Conversations: the ACP server arguments and the authenticate method to select, or null for Claude and Codex,
  // which have their own runners. sessions is the profile-relative directory holding each session's stored record.
  acp: { args: string[]; authenticate: string | null; sessions: string } | null;
  // The status check costs a provider request (Copilot), so a stored connection is only checked on a user's action
  // and a run's first completed request verifies it instead.
  verifyByRun: boolean;
  // The sign-in link reaches doan only through its $BROWSER hook (Claude): printed links are ignored, and a link the
  // hook received is shown when this returns it. Null for providers whose printed link is the sign-in.
  hookLink: ((raw: string) => string | null) | null;
  // Keychain providers only: vault providers sign out by deleting doan's copy, because a provider logout
  // cannot reach the vault and Copilot's /logout leaves its token behind.
  logout: string[] | null;
  // Profile-relative credential files kept in the encrypted vault, or null when the OS keychain holds them.
  vault: string[] | null;
  // The login logs the profile out (revoking its tokens) before it starts, so a replacement that does not finish
  // has already lost the previous login: Codex's ChatGPT login clears the existing auth first.
  loginClears: boolean;
  // How the manager looks up the account email a status does not show (identity.ts): Codex app-server account/read,
  // or Antigravity's local token email. Null: the status shows it.
  identity: "codex-app-server" | "profile-token" | null;
  // For keychain providers: files whose presence means the CLI fell back to plaintext.
  plaintext: string[];
  // Non-secret profile files written before every provider process, such as Copilot's storage setting. A function is
  // a merge into a file the provider writes too (storage.ts SettingMerge).
  settings: Record<string, string | SettingMerge>;
  parseStatus(run: StatusRun): CheckResult;
}
const failed: CheckResult = { status: "failed", code: "check_failed" };
function json(text: string): Record<string, unknown> | null {
  try { const value = JSON.parse(text); return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null; } catch { return null; }
}
export const label = (value: unknown) => validLabel(value) ? value : undefined;
function account(id: unknown, workspace: unknown, displayName: unknown, email: unknown): AccountIdentity {
  const name = label(displayName), mail = label(email);
  return { id: label(id) ?? null, workspace: label(workspace) ?? null, ...(name ? { displayName: name } : {}), ...(mail ? { email: mail } : {}) };
}

// Claude's status JSON carries no stable account ID; the profile's own .claude.json records the OAuth account it holds.
function claudeStatus(run: StatusRun): CheckResult {
  const status = json(run.stdout);
  if (!status || typeof status.loggedIn !== "boolean") return failed;
  if (!status.loggedIn) return { status: "disconnected" };
  if (run.code !== 0) return failed;
  let oauth: Record<string, unknown> = {};
  try { const doc = json(readRegularFileSync(join(run.profileDir, ".claude.json"))); if (doc && typeof doc.oauthAccount === "object" && doc.oauthAccount) oauth = doc.oauthAccount as Record<string, unknown>; }
  catch { /* Without the record the connection has no stable ID; resume then refuses as account_unverifiable. */ }
  return { status: "connected", account: account(oauth.accountUuid, oauth.organizationUuid ?? status.orgId, oauth.displayName, oauth.emailAddress ?? status.email) };
}
// `auth login` prints a link whose redirect shows a code to paste, which doan has no way to take, and
// hands $BROWSER a second link with the same state that returns to its own localhost listener.
function claudeLink(raw: string): string | null {
  if (raw.length > 16384 || /\s/.test(raw) || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  const one = (name: string) => url.searchParams.getAll(name).length === 1 ? url.searchParams.get(name) ?? "" : "";
  const redirect = URL.canParse(one("redirect_uri")) ? new URL(one("redirect_uri")) : null;
  const port = Number(redirect?.port);
  if (url.origin !== "https://claude.com" || url.pathname !== "/cai/oauth/authorize" || url.username || url.password || url.hash ||
      one("response_type") !== "code" || !/^\S{1,512}$/.test(one("state")) || !redirect || redirect.protocol !== "http:" || redirect.hostname !== "localhost" ||
      !Number.isInteger(port) || port < 1024 || port > 65535 || redirect.pathname !== "/callback" || redirect.username || redirect.password) return null;
  return raw;
}
// Grok Build 1.x keeps its sign-in under the xAI OIDC entry; 2.x (the unified build) under cursor::session.
const GROK_AUTH_ENTRIES = ["https://auth.x.ai::b1a00492-073a-47ea-816f-4c329264a828", "cursor::session"];
function grokAuthEntry(profileDir: string): Record<string, unknown> | null {
  try {
    const dir = join(profileDir, ".grok");
    if (!lstatSync(dir).isDirectory()) return null;
    const doc = json(readRegularFileNoFollowSync(join(dir, "auth.json"), 1024 * 1024).toString("utf8"));
    for (const key of GROK_AUTH_ENTRIES) {
      const entry: unknown = doc?.[key];
      if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) return entry as Record<string, unknown>;
    }
    return null;
  } catch { return null; }
}
// `grok models` reports login state on stdout (1.x signs in with grok.com, 2.x through cursor.com); ~/.grok/auth.json
// holds the user_id, and 1.x also the team_id, name and email.
function grokStatus(run: StatusRun): CheckResult {
  if (run.code !== 0) return failed;
  if (/^You are not authenticated\.[ \t]*\r?$/m.test(run.stdout)) {
    const entry = grokAuthEntry(run.profileDir);
    return { status: typeof entry?.refresh_token === "string" && entry.refresh_token.length > 0 ? "expired" : "disconnected" };
  }
  if (!/^You are logged in with (?:grok|cursor)\.com\.[ \t]*\r?$/m.test(run.stdout)) return failed;
  const entry = grokAuthEntry(run.profileDir) ?? {};
  const name = [entry.first_name, entry.last_name].filter(part => typeof part === "string" && part).join(" ");
  return { status: "connected", account: account(entry.user_id, entry.team_id, name, entry.email) };
}
// The ACP status call reports in its exit: 0 after authenticate succeeded, 2 when the server asked for a new sign-in.
// The server exposes no account; such a connection resumes only on its own connection.
function antigravityStatus(run: StatusRun): CheckResult {
  if (run.code === 2) return { status: "disconnected" };
  return run.code === 0 ? { status: "connected", account: { id: null, workspace: null } } : { status: "failed", code: /network|connect|timed out/i.test(run.stderr) ? "network" : "check_failed", detail: run.stderr.slice(-2000) };
}
// config.json is JSONC with leading comment lines; lastLoggedInUser names the account the token belongs to.
function copilotStatus(run: StatusRun): CheckResult {
  if (/No authentication information found/.test(`${run.stdout}\n${run.stderr}`)) return { status: "disconnected" };
  if (run.code !== 0) return failed;
  let user: Record<string, unknown> = {};
  try {
    const text = readRegularFileSync(join(run.profileDir, ".copilot/config.json")).split("\n").filter(line => !line.trimStart().startsWith("//")).join("\n");
    const doc = json(text);
    if (doc && typeof doc.lastLoggedInUser === "object" && doc.lastLoggedInUser) user = doc.lastLoggedInUser as Record<string, unknown>;
  } catch { /* No record: the connection runs but cannot resume (account_unverifiable). */ }
  return { status: "connected", account: account(user.login, user.host, user.login, undefined) };
}
// codex login status reports on stderr.
function codexStatus(run: StatusRun): CheckResult {
  const out = `${run.stdout}\n${run.stderr}`.trim();
  if (/^Not logged in\b/m.test(out)) return { status: "disconnected" };
  if (run.code === 0 && /^Logged in\b/m.test(out)) return { status: "connected", account: { id: null, workspace: null } };
  return failed;
}

// The dedicated profile gets its own discovery stub instead of a copy of or link to the user's global skill;
// Claude reads <CLAUDE_CONFIG_DIR>/skills and Codex <CODEX_HOME>/skills (skills/list, scope "user").
const SKILL_STUB = { "skills/doan/SKILL.md": stub };
// The Doan-connected profiles get the terminal Agent setup's permission scope so an app conversation's `doan work
// update` does not ask on every frame in Ask first. Claude Code writes this profile's settings.json too, so only the
// missing rules go in; a file that cannot be merged into (invalid JSON, wrong shapes) stays as it is, since nothing
// shows the person an About item for a profile file.
const CLAUDE_PROFILE_ALLOW: SettingMerge = current => {
  const merged = mergeClaudeAllow(current);
  return merged.kind === "write" ? merged.text : null;
};
// Personal skill directories under the dedicated HOME: Grok ~/.grok/skills, Copilot ~/.copilot/skills,
// Antigravity reads ~/.gemini/config/skills.
const HOME_STUB = (dir: string) => ({ [`${dir}/skills/doan/SKILL.md`]: stub });
// Profile files an earlier build wrote and none writes now, removed when the profile is prepared (manager.ts).
export const CODEX_RETIRED_SETTINGS = ["rules/doan-handoff.rules"] as const;
const CLI_RUN = { acpAuth: null, acp: null, verifyByRun: false, hookLink: null, loginClears: false, identity: null };
const MAC_AUTH: Record<Provider, ProviderAuth> = {
  // A non-default CLAUDE_CONFIG_DIR gets its own Keychain item; .credentials.json would be the plaintext fallback.
  claude: { command: "claude", args: [], env: {}, login: ["auth", "login"], status: ["auth", "status", "--json"], logout: ["auth", "logout"],
    vault: null, plaintext: [".credentials.json"], settings: { ...SKILL_STUB, "settings.json": CLAUDE_PROFILE_ALLOW }, ...CLI_RUN, hookLink: claudeLink, parseStatus: claudeStatus },
  // The keyring entry is keyed by the canonical CODEX_HOME; "auto" could silently write auth.json instead. MCP OAuth
  // tokens are forced into the keyring the same way, on every Codex process: a conversation's token refresh stores too.
  codex: { command: "codex", args: ["-c", 'cli_auth_credentials_store="keyring"', "-c", 'mcp_oauth_credentials_store="keyring"'], env: {}, login: ["login"], status: ["login", "status"], logout: ["logout"],
    // The shared rule covers render and play; export and config follow the mode's sandbox so Full access can run them.
    vault: null, plaintext: ["auth.json"], settings: { ...SKILL_STUB, "rules/doan.rules": codexRuleText() }, ...CLI_RUN, loginClears: true, identity: "codex-app-server", parseStatus: codexStatus },
  // Grok Build stores OIDC credentials in ~/.grok/auth.json under a dedicated HOME; --oauth forces browser loopback
  // login in non-TTY runs. ACP already reads the cached login during session/new and session/load. Its MCP tokens are
  // plaintext too, so they are sealed with the login and go with every sign-in and sign-out.
  grok: { command: "grok", args: [], env: {}, login: ["login", "--oauth"], status: ["models"], logout: null,
    vault: [".grok/auth.json", ".grok/mcp_credentials.json"], plaintext: [], settings: HOME_STUB(".grok"), acpAuth: null,
    // --trust (a global flag, before the subcommand) trusts the cwd's repository for this process only: a fenced run
    // cannot write trusted_folders.toml. Untrusted, Grok skips the repository's AGENTS.md, skills, hooks and MCP servers.
    acp: { args: ["--trust", "agent", "stdio"], authenticate: null, sessions: ".grok/sessions" }, verifyByRun: false, hookLink: null, loginClears: false, identity: null, parseStatus: grokStatus },
  antigravity: { command: "agy", args: [], env: { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true", AGY_CLI_DISABLE_AUTO_UPDATE: "true" }, login: [], status: [], logout: null,
    // agy cannot initialize these config files inside the fence, and sign-in needs them.
    vault: [".gemini/antigravity-cli/antigravity-oauth-token"], plaintext: [], settings: { ...HOME_STUB(".gemini/config"),
      ".gemini/config/config.json": '{"plugins":{"swarm":{"enabled":true}}}', ".gemini/config/mcp_config.json": mergeProfileMcpConfig, ".gemini/config/.migrated": "" },
    acpAuth: { method: "oauth-personal", agent: "Antigravity ACP Server" },
    acp: { args: ["acp"], authenticate: "oauth-personal", sessions: ".gemini/antigravity-cli/conversations" }, verifyByRun: false, hookLink: null, loginClears: false, identity: "profile-token", parseStatus: antigravityStatus },
  // storeTokenPlaintext (official setting) keeps the token in config.json, which
  // doan keeps in the vault; a dedicated HOME also keeps gh and the shared "copilot-cli" Keychain item out of reach.
  // There is no status command: a tool-free print request fails fast without a login and costs one request with one.
  // Conversations: official `copilot --acp --stdio` (https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server).
  copilot: { command: "copilot", args: [], env: {}, login: ["login"], status: ["-p", "Reply with exactly OK", "--available-tools", ""], logout: null,
    vault: [".copilot/config.json"], plaintext: [], settings: { ".copilot/settings.json": '{\n  "storeTokenPlaintext": true\n}\n', ...HOME_STUB(".copilot") }, acpAuth: null,
    acp: { args: ["--acp", "--stdio"], authenticate: null, sessions: ".copilot/session-state" }, verifyByRun: true, hookLink: null, loginClears: false, identity: null, parseStatus: copilotStatus },
};
// Windows has no Keychain these CLIs use: Claude Code's normal store there is the profile's .credentials.json, and Codex
// is pinned to its file store (auth.json in CODEX_HOME), so neither file is a fallback to remove.
export function providerAuthFor(platform: Platform): Record<Provider, ProviderAuth> {
  if (platform !== "win32") return MAC_AUTH;
  return {
    ...MAC_AUTH,
    claude: { ...MAC_AUTH.claude, plaintext: [] },
    codex: { ...MAC_AUTH.codex, args: ["-c", 'cli_auth_credentials_store="file"', "-c", 'mcp_oauth_credentials_store="file"'], plaintext: [] },
  };
}
export const PROVIDER_AUTH = providerAuthFor(PLATFORM);
