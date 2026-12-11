import { realpathSync } from "node:fs";
import { codexPermission, type CodexDefaults, type CodexWorkspace, type PermissionModeId } from "../conversation/permissionMode";
import { MAX_SLUG } from "../mcpConnectors/names";
import { CONVERSATION_RUNTIME } from "../runtime";
import { relInside } from "../serve/path";
import type { Provider } from "./types";

// A process inside a Seatbelt policy cannot apply a second one, so sandboxed Codex gets Doan's limits as its own
// settings. Claude Code runs in the outer fence with its sandbox off: its hooks and MCP servers run outside that sandbox.
export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
// The two ways a fenced Codex server runs; it keeps one for its life.
export type FenceMechanism = "fence" | "codex-profile";

// Real paths: Seatbelt compares resolved paths, so an unresolved -D value matches nothing. Codex gets its whole attachment
// directory, not this turn's, because one server serves many turns and a policy is fixed at process start.
// authLink: the sign-in link file of a process whose browser hook writes one (agentAuth/manager.ts hookLinks).
// mcpConfig: one of Doan's own `grok mcp` commands, which may write Grok's MCP registrations.
export interface FencePaths { userData: string; profile: string; attachments: readonly string[]; authLink?: string; mcpConfig?: boolean }

// The last matching rule wins, so the userData deny comes first. Ancestor metadata lets realpathSync reach the profile.
const BASE = `(version 1)
(allow default)
(deny file-read* file-write* (subpath (param "USERDATA")))
(allow file-read-metadata (literal (param "USERDATA")) (literal (param "AGENT_AUTH")) (literal (param "PROFILES")))
(allow file-read* file-write* (subpath (param "PROFILE")))
(allow file-read* (literal (param "RUNTIME")))
(allow file-read* (subpath (param "ATTACHMENTS")))
`;
// The executable used to capture browser links.
const HOOK = `(allow file-read* (literal (param "BROWSER_HOOK")))
`;
const hooked = (provider: Provider) => provider === "claude" || provider === "antigravity";
// Providers whose sign-in is a vault file get no Keychain. Claude Code and Codex read their own items inside the fence,
// and Copilot keeps it until a run without it is probed.
const KEYCHAIN = `(deny mach-lookup (global-name "com.apple.SecurityServer"))
`;
const keychainClosed = (provider: Provider) => provider === "grok" || provider === "antigravity";

// Claude takes these refresh locks before the shared storage lock. The MCP lock name is the connector name with
// punctuation replaced by underscores plus a 16-digit hex hash; Seatbelt has no counted repetition, so the slug's
// optional characters are spelled out up to MAX_SLUG.
const CLAUDE_REFRESH = `(let ((account-lock (string-append (param "AGENT_FOLDER") "/.oauth_refresh.lock")))
  (allow file-write* (literal account-lock) (literal (string-append account-lock ".owner")) (prefix (string-append account-lock ".owner.tmp."))))
(allow file-write* (regex (string-append "^" (regex-quote (param "AGENT_FOLDER")) #"/mcp-refresh-doan_[a-z0-9]${"[a-z0-9_]?".repeat(MAX_SLUG - 1)}_${"[0-9a-f]".repeat(16)}\\.lock\\.lock$")))
`;
// grok writes auth.json (sign-in, sign-out) to .<pid>.<n>.tmp beside it and renames it into place. Only a regular file
// may be created at that name, as Grok creates it.
const GROK_TMP = `(regex (string-append "^" (regex-quote (param "AGENT_FOLDER")) #"/\\.[0-9]+\\.[0-9]+\\.tmp$"))`;
const GROK_REPLACE = `(allow file-write* ${GROK_TMP})
(deny file-write-create (require-all ${GROK_TMP} (require-not (vnode-type REGULAR-FILE))))
`;

// Every Grok process refreshes MCP tokens in place; only Doan's `grok mcp` commands write config.toml (its tmp name is
// GROK_REPLACE's), so a turn cannot register a server. Grok also starts the servers the HOME's .claude.json names.
// Only a regular file may be created at a token path: a link or folder there would carry a command's write elsewhere.
const GROK_MCP_TOKENS = `(allow file-write* (literal (param "GROK_MCP_CREDENTIALS")) (literal (param "GROK_MCP_LOCK")))
(deny file-write-create (require-all (literal (param "GROK_MCP_CREDENTIALS")) (require-not (vnode-type REGULAR-FILE))))
(deny file-write-create (require-all (literal (param "GROK_MCP_LOCK")) (require-not (vnode-type REGULAR-FILE))))
`;
const GROK_MCP_CONFIG = `(allow file-write* (literal (param "GROK_CONFIG")))
`;
const HOME_CLAUDE_JSON = `(deny file-write* (literal (param "HOME_CLAUDE_JSON")))
`;
export const GROK_HOME_CLAUDE_JSON = ".claude.json";

// The agent's folder is closed but for this allowlist (ARCHITECTURE §7 'Fence'). dirs open whole subtrees; files are
// PREFIX rules (lock, temp, backup, WAL names), so a short entry opens its siblings too. pattern: a regex inside the folder.
interface AgentWrites { folder: string; dirs: readonly string[]; files: readonly string[]; pattern?: string }
const AGENT_WRITES: Record<Provider, AgentWrites> = {
  // MCP sign-in takes .storage-write.lock; renewal needs CLAUDE_REFRESH. Auto memory is off (it would persist under the
  // writable projects/). session-env/ stays closed: hooks leave env files there that a resume sources again.
  claude: { folder: "", dirs: ["projects", "sessions", "shell-snapshots", "file-history", "todos", "plans", "tasks", "backups", "cache", "statsig", "debug", "paste-cache", "image-cache", "telemetry"],
    files: [".claude.json", ".credentials.json", ".storage-write.lock", "history.jsonl", "stats-cache.json", "mcp-needs-auth-cache.json", ".last-cleanup"] },
  // Written by the Codex process itself, inside this fence only in Full access. Its login is in the keyring (providers.ts),
  // so only auth.json's locks are written.
  codex: { folder: "", dirs: ["sessions", "archived_sessions", "shell_snapshots", "memories", "tmp", "cache", "log", "thread-writer-locks"],
    files: [".tmp", "installation_id", ".sandbox_migration", "models_cache.json", "auth.json.lock", "auth.lock"], pattern: "\\.sqlite[^/]*$" },
  // What Copilot writes for status, an ACP session and a signed-in profile.
  copilot: { folder: ".copilot", dirs: ["session-state", "logs", "plugin-data"], files: ["config.json", "settings.json", "session-store.db"] },
  // config.toml, skills/, hooks/, bundled/ and installed-plugins/ stay closed so an agent cannot alter permissions or load code.
  // 2.x unpacks its background service into runtime/ on every start and checks it against hashes built into the binary.
  grok: { folder: ".grok", dirs: ["logs", "sessions", "runtime", "agent-host"],
    files: ["auth.json", ".config-init.lock", ".metadata_version", "agent_id", "experiments_remote.json", "managed_config.lock", "models_cache.json", "settings_cache.json", "worktrees.db"] },
  // What agy acp writes under antigravity-cli/. The folder itself stays closed (it holds the token working copy), and so
  // do skills/, settings.json and mcp_oauth_tokens.json (symlink target is updated in-place outside userData).
  antigravity: { folder: ".gemini", dirs: ["annotations", "bin", "brain", "builtin", "cache", "conversations", "crashes", "implicit", "log", "mcp"].map(dir => `antigravity-cli/${dir}`),
    files: ["antigravity-oauth-token", "conversation_summaries.db", "installation_id", "jetbox_summaries_proto.pb", "jetski_state.pbtxt"].map(file => `antigravity-cli/${file}`) },
};
// Other agents' folders, which Copilot and Grok load from a dedicated HOME as the person's own skills and settings.
// Each whole folder is closed, so none can be moved into place either.
const HOME_STORES = [".agents", ".claude", ".codex", ".grok"];
export const ANTIGRAVITY_MCP_REUSE_MARKER = ".doan-mcp-reuse";
function otherHomeStores(folder: string): string[] {
  if (folder === ".grok") return [...HOME_STORES.filter(store => store !== folder), ".cursor"];
  return folder ? HOME_STORES : [];
}
function agentRule(provider: Provider): string {
  const { folder, dirs, files, pattern } = AGENT_WRITES[provider];
  const reopen = [...dirs.map((_, i) => ` (subpath (param "AGENT_DIR_${i + 1}"))`), ...files.map((_, i) => ` (prefix (param "AGENT_FILE_${i + 1}"))`)].join("");
  const others = otherHomeStores(folder);
  const stores = others.length ? `(deny file-write*${others.map((_, i) => ` (subpath (param "HOME_STORE_${i + 1}"))`).join("")})\n` : "";
  return `(deny file-write* (subpath (param "AGENT_FOLDER")))
${stores}(allow file-write*${reopen})
${pattern ? `(allow file-write* (require-all (subpath (param "AGENT_FOLDER")) (regex #"${pattern}")))\n` : ""}`;
}
function agentParams(provider: Provider, profile: string): [string, string][] {
  const { folder: name, dirs, files } = AGENT_WRITES[provider];
  const folder = name ? `${profile}/${name}` : profile;
  const others = otherHomeStores(name);
  return [["AGENT_FOLDER", folder], ...others.map((store, i): [string, string] => [`HOME_STORE_${i + 1}`, `${profile}/${store}`]), ...dirs.map((dir, i): [string, string] => [`AGENT_DIR_${i + 1}`, `${folder}/${dir}`]), ...files.map((file, i): [string, string] => [`AGENT_FILE_${i + 1}`, `${folder}/${file}`])];
}
// Every Codex process loads <CODEX_HOME>/.env, which decides what its unsandboxed children run, so the agent must not
// write it and AuthManager removes one before any Codex process starts.
export const CODEX_DOTENV = ".env";
// Denied in Codex's permission profiles, so an approved escalated command, which keeps only deny entries, cannot write
// them either.
const codexSettingsFiles = (profile: string) => [`${profile}/config.toml`, `${profile}/hooks.json`, `${profile}/managed_config.toml`, `${profile}/${CODEX_DOTENV}`, `${profile}/rules`,
  `${profile}/AGENTS.md`, `${profile}/AGENTS.override.md`];

// The link file sits in Doan's temporary directory, closed with the rest of userData; only the process the link is for
// may write it, or another fenced agent could hand the person its own sign-in link.
const AUTH_LINK = `(allow file-write* (literal (param "AUTH_LINK")))
`;
// attachments: the number of attachment directories; each one past the first gets its own parameter and rule.
export function fencePolicy(provider: Provider, attachments = 0, authLink = false, mcpConfig = false): string {
  const grok = provider === "grok" ? GROK_REPLACE + GROK_MCP_TOKENS + (mcpConfig ? GROK_MCP_CONFIG : "") + HOME_CLAUDE_JSON : "";
  let text = BASE + agentRule(provider) + (provider === "claude" ? CLAUDE_REFRESH : "") + grok + (hooked(provider) ? HOOK : "") + (keychainClosed(provider) ? KEYCHAIN : "");
  if (provider === "antigravity") {
    text += `(deny file-write* (subpath (string-append (param "PROFILE") "/${ANTIGRAVITY_MCP_REUSE_MARKER}")))\n`;
  }
  for (let n = 2; n <= attachments; n++) text += `(allow file-read* (subpath (param "ATTACHMENTS_${n}")))\n`;
  return authLink ? text + AUTH_LINK : text;
}
export function fenceArgs(provider: Provider, paths: FencePaths): string[] {
  const { userData: u, profile: p, attachments } = paths;
  // No pasted image: the profile, already open for reading and writing, so the rule opens nothing new.
  const params: [string, string][] = [["USERDATA", u], ["AGENT_AUTH", `${u}/agent-auth`], ["PROFILES", `${u}/agent-auth/profiles`], ["PROFILE", p],
    ["RUNTIME", `${u}/${CONVERSATION_RUNTIME}`], ["ATTACHMENTS", attachments[0] ?? p]];
  if (hooked(provider)) params.push(["BROWSER_HOOK", `${u}/agent-auth/${provider === "antigravity" ? "agy-bin/open" : "browser-hook"}`]);
  params.push(...agentParams(provider, p));
  if (provider === "grok") {
    params.push(["GROK_MCP_CREDENTIALS", `${p}/.grok/mcp_credentials.json`], ["GROK_MCP_LOCK", `${p}/.grok/mcp_credentials.lock`], ["HOME_CLAUDE_JSON", `${p}/${GROK_HOME_CLAUDE_JSON}`]);
    if (paths.mcpConfig) params.push(["GROK_CONFIG", `${p}/.grok/config.toml`]);
  }
  attachments.slice(1).forEach((dir, i) => params.push([`ATTACHMENTS_${i + 2}`, dir]));
  if (paths.authLink) params.push(["AUTH_LINK", paths.authLink]);
  // Paths go in -D, never into the policy text, so quotes or parentheses in a path cannot change the policy.
  return ["-p", fencePolicy(provider, attachments.length, paths.authLink !== undefined, paths.mcpConfig === true), ...params.flatMap(([name, value]) => ["-D", `${name}=${value}`])];
}
// sandbox-exec's own refusal (65 for a policy error, 71 when it cannot exec the command) comes with its own
// "sandbox-exec:" line; a CLI that exits 65 or 71 by itself writes none, and failed as a CLI.
export function sandboxRefused(run: { exitCode: number | null; stderr: string }): boolean {
  return (run.exitCode === 65 || run.exitCode === 71) && /^sandbox-exec: /m.test(run.stderr);
}
export function fencedCommand(command: string, args: readonly string[], fence?: readonly string[], exec = SANDBOX_EXEC): { command: string; args: string[] } {
  return fence ? { command: exec, args: [...fence, command, ...args] } : { command, args: [...args] };
}
// Copilot runs unsigned JavaScript from its profile package cache, agy runs its own writable helpers and plugins, and
// Grok keeps bundled skills/plugins under its profile. All three need the outer fence.
export const fencedEverywhere = (provider: Provider) => provider === "copilot" || provider === "grok" || provider === "antigravity";
// Outside conversations: processes that start agent-writable MCP servers (.claude.json; for the usage read also any
// .mcp.json above its cwd), and processes covered by fencedEverywhere. null: no fence can be built, so do not start.
export function profileFencedCommand(provider: Provider, setup: { userData: string; exec?: string; authLink?: string; mcpConfig?: boolean }, profileDir: string, command: string, args: readonly string[], realpath: (path: string) => string = path => realpathSync.native(path)): { command: string; args: string[] } | null {
  const paths = resolveFencePaths({ provider, userData: setup.userData, profileDir, attachments: [], ...setup.authLink !== undefined ? { authLink: setup.authLink } : {}, ...setup.mcpConfig ? { mcpConfig: true } : {} }, realpath);
  return paths ? fencedCommand(command, args, fenceArgs(provider, paths), setup.exec) : null;
}

// Control characters: a path or name carrying one is refused rather than escaped (TOML takes no U+007F).
const CONTROL = /[\x00-\x1f\x7f]/;
const usable = (path: string) => path.startsWith("/") && !CONTROL.test(path);
// null: the fence cannot be built, and the run must not start without it.
export function resolveFencePaths(input: { provider: Provider; userData: string; profileDir: string; attachments: readonly string[]; authLink?: string; mcpConfig?: boolean }, realpath: (path: string) => string): FencePaths | null {
  if (![input.userData, input.profileDir, ...input.attachments].every(usable)) return null;
  let userData: string, profile: string;
  try { userData = realpath(input.userData); profile = realpath(input.profileDir); } catch { return null; }
  if (!usable(userData) || !usable(profile)) return null;
  const profiles = `${userData}/agent-auth/profiles`;
  const name = profile.slice(profiles.length + 1);
  if (!profile.startsWith(`${profiles}/`) || !name || name.includes("/")) return null;
  let authLink: string | undefined;
  if (input.authLink !== undefined) {
    // Only hookLinks' own <userData>/agent-auth/tmp/<dir>/links: any other path would reopen part of userData.
    try { authLink = usable(input.authLink) ? realpath(input.authLink) : undefined; } catch { return null; }
    const tmp = `${userData}/agent-auth/tmp/`, dir = authLink?.slice(tmp.length, -"/links".length);
    if (!authLink || !usable(authLink) || !authLink.startsWith(tmp) || !authLink.endsWith("/links") || !dir || dir.includes("/")) return null;
  }
  const store = `${userData}/attachments`;
  const link = { ...authLink === undefined ? {} : { authLink }, ...input.mcpConfig ? { mcpConfig: true } : {} };
  if (input.provider === "codex") return { userData, profile, attachments: [store], ...link };
  // A pasted file is <store>/<id>/<file> (attachments.ts). Each path is resolved like userData, so one recorded through a
  // link still matches; one that does not resolve stays closed.
  const dirs: string[] = [];
  for (const recorded of input.attachments) {
    let path: string; try { path = realpath(recorded); } catch { continue; }
    const dir = path.slice(0, path.lastIndexOf("/"));
    if (dir.startsWith(`${store}/`) && !dir.slice(store.length + 1).includes("/") && !dirs.includes(dir)) dirs.push(dir);
  }
  return { userData, profile, attachments: dirs, ...link };
}

// Each listed directory's entries, as fenceListingDirs names them. A link gets a file rule: Doan makes no link inside
// userData that points back into it.
export type FenceListing = ReadonlyMap<string, readonly { name: string; directory: boolean }[]>;
export interface FenceEntry { path: string; directory: boolean }
// What Codex's permission profiles reopen: its whole attachment store (paths.attachments) and no hook.
function allowedPaths(paths: FencePaths): string[] {
  return [paths.profile, `${paths.userData}/${CONVERSATION_RUNTIME}`, ...paths.attachments];
}
function ancestors(paths: FencePaths, allowed: readonly string[]): string[] {
  const u = paths.userData, found = new Set<string>([u]);
  for (const path of allowed) for (let at = path.lastIndexOf("/"); at > u.length; at = path.lastIndexOf("/", at - 1)) found.add(path.slice(0, at));
  return [...found].sort();
}
// userData and every directory between it and an allowed path: the shell lists each for fenceDenied.
export function fenceListingDirs(paths: FencePaths): string[] {
  return ancestors(paths, allowedPaths(paths));
}
// Characters a Codex filesystem entry may read as a pattern or as the end of its content.
const PATTERN = /[*?[\]{}\\()]/;
// Entries off the way to an allowed path, denied by name: Codex drops a profile's narrower allow entries under a deny for
// approved escalated commands. An entry made after the listing is not denied.
export function fenceDenied(paths: FencePaths, listing: FenceListing): FenceEntry[] | null {
  const allowed = allowedPaths(paths), dirs = ancestors(paths, allowed);
  if (PATTERN.test(paths.userData)) return null;
  const denied: FenceEntry[] = [];
  for (const dir of dirs) {
    const entries = listing.get(dir); if (!entries) return null;
    for (const entry of entries) {
      if (entry.name.includes("/") || CONTROL.test(entry.name) || PATTERN.test(entry.name)) return null;
      const path = `${dir}/${entry.name}`;
      if (!allowed.includes(path) && !dirs.includes(path)) denied.push({ path, directory: entry.directory });
    }
  }
  return denied;
}
// Codex permission profiles: deny entries are what sandboxed commands and approved escalations keep. denied is listed
// at server start, so a later entry is not denied for its life (ARCHITECTURE §7 'Fence').
export function codexProfileArgs(paths: FencePaths, denied: readonly FenceEntry[], socketDir: string, sources: readonly string[] = []): string[] {
  // TOML basic strings take JSON's escapes.
  const q = (text: string) => JSON.stringify(text);
  const entries = `{${[...denied.map(entry => entry.path), ...codexSettingsFiles(paths.profile)].map(path => `${q(path)}="deny"`).concat(`${q(paths.profile)}="read"`, `${q(`${paths.userData}/${CONVERSATION_RUNTIME}`)}="read"`, `${q(`${paths.userData}/attachments`)}="read"`).join(",")}}`;
  // Profile filesystem keys may contain patterns. Only a literal source path can name a writable root; the others are
  // left out rather than dropping the profile, which would lose the userData fence.
  const writable = sources.filter(source => usable(source) && !PATTERN.test(source) && relInside(paths.userData, source) === null && relInside(source, paths.userData) === null);
  const workspace = writable.length ? entries.slice(0, -1) + writable.map(source => "," + q(source) + '="write"').join("") + "}" : entries;
  const network = `network={enabled=true,unix_sockets={${q(socketDir)}="allow"}}`;
  return ["-c", 'default_permissions="doan"', "-c", `permissions.doan={extends=":read-only",filesystem=${entries},${network}}`,
    "-c", `permissions.doan-workspace={extends=":workspace",filesystem=${workspace},${network}}`];
}
// Full access has no Codex sandbox to carry the deny entries, so its server runs inside the outer fence instead.
export function codexMechanism(mode: PermissionModeId): FenceMechanism {
  return mode === "bypass" ? "fence" : "codex-profile";
}
// current: the mechanism the live server started with; undefined for a run with no fence.
export function codexRestart(current: FenceMechanism | undefined, mode: PermissionModeId): boolean {
  return current !== undefined && current !== codexMechanism(mode);
}
export type CodexTurnArgs = { approvalPolicy: string | Record<string, unknown>; permissions: string } | { approvalPolicy: string | Record<string, unknown>; sandboxPolicy: Record<string, unknown> };
// A profile server never gets a sandboxPolicy: combined with a profile it closes all of userData. A mode the mechanism does
// not hold is refused rather than run unfenced; the service restarts the server first (codexRestart).
export function codexTurnPermission(mode: PermissionModeId, defaults: CodexDefaults, workspace: CodexWorkspace, mechanism: FenceMechanism | undefined): CodexTurnArgs {
  if (mechanism === undefined) return codexPermission(mode, defaults, workspace);
  if (mechanism !== codexMechanism(mode)) throw new Error("session_unavailable");
  switch (mode) {
    case "default": return { approvalPolicy: defaults.approvalPolicy, permissions: "doan" };
    case "acceptEdits": return { approvalPolicy: "on-request", permissions: "doan-workspace" };
    case "plan": return { approvalPolicy: "never", permissions: "doan" };
    case "bypass": return { approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" } };
  }
}
