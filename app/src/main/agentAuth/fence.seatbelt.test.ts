import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AGY_OPEN, AUTH_LINK_FILE } from "./antigravity";
import { MAX_SLUG } from "../mcpConnectors/names";
import { fenceArgs, resolveFencePaths, SANDBOX_EXEC } from "./fence";
import type { Provider } from "./types";

// The policy applied by the real Seatbelt, path by path. A runner already inside a Seatbelt policy cannot apply another
// one (exit 71), so the suite skips there; CI's macOS runner applies it.
const usable = process.platform === "darwin" && spawnSync(SANDBOX_EXEC, ["-p", "(version 1)(allow default)", "/usr/bin/true"]).status === 0;

const roots: string[] = []; afterAll(() => { roots.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })); });
function world(provider: Provider, prefix = join(tmpdir(), "doan-seatbelt-")) {
  const base = realpathSync.native(mkdtempSync(prefix)); roots.push(base);
  const userData = join(base, "userData"), profile = join(userData, "agent-auth", "profiles", provider);
  for (const dir of [profile, join(userData, "attachments"), join(userData, "conversations")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(userData, "conversation-runtime.json"), "{}");
  // The agent's own folder exists before any fenced process: Doan writes the doan skill stub into it first, and
  // Antigravity's token into .gemini/antigravity-cli/ (the vault's working copy).
  const folders = { claude: [], codex: [], copilot: [".copilot"], grok: [".grok"], antigravity: [".gemini/config", ".gemini/antigravity-cli"] }[provider];
  for (const folder of folders) mkdirSync(join(profile, folder), { recursive: true });
  return { userData, profile };
}
// Each path is created with its parents by a shell inside the fence; the answer is the paths that were written.
function written(provider: Provider, rels: readonly string[], { userData, profile } = world(provider), mcpConfig = false): string[] {
  const paths = resolveFencePaths({ provider, userData, profileDir: profile, attachments: [], ...mcpConfig ? { mcpConfig } : {} }, path => realpathSync.native(path))!;
  const script = 'for rel in "$@"; do mkdir -p "$(dirname "$PROFILE/$rel")" 2>/dev/null; if : >> "$PROFILE/$rel" 2>/dev/null; then echo "$rel"; fi; done';
  const run = spawnSync(SANDBOX_EXEC, [...fenceArgs(provider, paths), "/bin/sh", "-c", script, "sh", ...rels], { env: { PATH: "/usr/bin:/bin", PROFILE: profile }, encoding: "utf8" });
  expect(run.status).toBe(0);
  return run.stdout.split("\n").filter(Boolean);
}
// Other agents' folders in a dedicated HOME, which Copilot and Cursor read as the person's own; a tool cache beside
// them stays writable.
const HOME_STORES = [".agents/skills/a/SKILL.md", ".claude/settings.json", ".claude/commands/a.md", ".claude/skills/a/SKILL.md", ".codex/skills/a/SKILL.md", ".grok/skills/a/SKILL.md", ".agents"];
function expectWrites(provider: Provider, open: readonly string[], closed: readonly string[]) {
  expect(written(provider, [...open, ...closed])).toEqual(open);
}

describe.runIf(usable)("the outer fence's writes in the agent's folder", () => {
  // Claude's session transcript, shell snapshot, .claude.json and signed-in caches. session-env/ stays closed: hooks leave
  // environment files there that the session's commands source again on resume.
  it("lets Claude write its sessions, transcripts and state and nothing a later turn reads as settings or instructions", () => {
    expectWrites("claude", [
      ".claude.json", ".claude.json.tmp.85251.42ac2059", "backups/.claude.json.backup.1", ".credentials.json", "projects/-repo/1b9d.jsonl", "projects/-repo/1b9d/subagents/a.jsonl",
      ".storage-write.lock", "sessions/1b9d.json", "shell-snapshots/snapshot-zsh-1.sh", "file-history/1b9d/a@v1", "todos/1b9d.json", "plans/a.md", "tasks/1b9d/1.json",
      "cache/model-catalog", "statsig/x", "debug/1b9d.txt", "paste-cache/a", "image-cache/a", "telemetry/a", "history.jsonl", "stats-cache.json", "mcp-needs-auth-cache.json", ".last-cleanup",
    ], [
      "CLAUDE.md", "session-env/1b9d/sessionstart-hook-0.sh", "settings.json", ".mcp.json", ".claude/settings.json", "rules/a.md", "output-styles/a.md", "skills/a/SKILL.md", "agents/a.md", "commands/a.md",
      ".storage-write.other", "plugins/a/plugin.json", "hooks/a.json", "remote-settings.json", "policy-limits.json", "daemon/a", "workflows/a", "x",
    ]);
  });
  // .credentials.json is a prefix write rule, so a fenced turn can make a folder there; Doan clears one before removing it.
  it("lets a fenced Claude create a folder at .credentials.json", () => {
    const { userData, profile } = world("claude");
    const paths = resolveFencePaths({ provider: "claude", userData, profileDir: profile, attachments: [] }, path => realpathSync.native(path))!;
    const run = spawnSync(SANDBOX_EXEC, [...fenceArgs("claude", paths), "/bin/mkdir", "-p", join(profile, ".credentials.json", "nested")]);
    expect(run.status).toBe(0);
    expect(statSync(join(profile, ".credentials.json")).isDirectory()).toBe(true);
  });
  it("allows Claude's account refresh lock, its owner record and the temporary owner write", () => {
    expectWrites("claude", [".oauth_refresh.lock", ".oauth_refresh.lock.owner", ".oauth_refresh.lock.owner.tmp.6bb75133"], [
      ".oauth_refresh.locked", ".oauth_refresh.lock.other", ".oauth_refresh.lock.owners", ".oauth_refresh.lock.owner.tmpfile",
    ]);
  });
  it("allows only profile-root refresh locks for Doan MCP connectors", () => {
    const lock = "mcp-refresh-doan_notion_eac663db915250e7.lock.lock";
    // Create the closed parent outside the fence so a misplaced rule would actually allow the nested write.
    const { userData, profile } = world("claude");
    mkdirSync(join(profile, "skills"));
    expect(written("claude", [lock, "mcp-refresh-doan_127_0_0_1_0123456789abcdef.lock.lock",
      `skills/${lock}`, lock + ".tmp", lock.replace("doan_", "other_"), lock.replace("eac6", "gac6"),
      lock.replace("eac6", "eac"), lock.replace("notion", "abcdefghijklmnopq"),
    ], { userData, profile })).toEqual([lock, "mcp-refresh-doan_127_0_0_1_0123456789abcdef.lock.lock"]);
  });
  it("allows the refresh lock of a connector name at the longest slug Doan makes, and no longer", () => {
    const lock = (slug: string) => `mcp-refresh-doan_${slug}_0123456789abcdef.lock.lock`;
    const longest = lock("a".repeat(MAX_SLUG)), dashed = lock(`a${"_".repeat(MAX_SLUG - 1)}`);
    expect(written("claude", [longest, dashed, lock("a".repeat(MAX_SLUG + 1))])).toEqual([longest, dashed]);
  });
  // Codex in Full access: its stores and caches, runtime helpers under tmp/, temporary files it renames onto root files,
  // and the SQLite databases at the root, whatever their version suffix.
  it("lets Codex write its stores and caches and none of its instruction or settings files", () => {
    expectWrites("codex", [
      "sessions/2026/11/19/rollout-a.jsonl", "archived_sessions/a.jsonl", "shell_snapshots/a.sh", "memories/a.md", "tmp/arg0/codex-arg0Ab/apply_patch", ".tmp/plugins.sync.lock", ".tmpAb12Cd",
      "cache/codex_apps_tools", "log/codex-tui.log", "thread-writer-locks/.coordination.lock", "installation_id", ".sandbox_migration", "models_cache.json", "auth.json.lock", "auth.lock",
      "state_5.sqlite", "state_5.sqlite-wal", "thread_history_1.sqlite-shm", "goals_2.sqlite", ".sqlite-maintenance.lock",
    ], [
      "AGENTS.md", "AGENTS.override.md", "auth.json", "config.toml", "hooks.json", "managed_config.toml", ".env", "rules/doan.rules", "prompts/a.md", "skills/a/SKILL.md", "plugins/a/plugin.json", "x",
    ]);
  });
  // Copilot's session state and store, logs, and config and settings files with their locks; the rest of the dedicated
  // HOME is the agent's own commands' HOME.
  it("lets Copilot write its sessions, logs and login and none of its instruction or plugin files", () => {
    expectWrites("copilot", [
      ".copilot/session-state/1b9d/workspace.yaml", ".copilot/session-store.db", ".copilot/session-store.db-wal", ".copilot/logs/process-1.log", ".copilot/plugin-data/_direct/a",
      ".copilot/config.json", ".copilot/settings.json", ".copilot/settings.json.lock", ".local/state/gh/device-id", "Library/Caches/copilot/exp-cache.json", ".npm/_cacache/a", ".cache/pip/a",
    ], [...HOME_STORES,
      ".copilot/copilot-instructions.md", ".copilot/agents/a.md", ".copilot/skills/a/SKILL.md", ".copilot/hooks/a.json", ".copilot/mcp-config.json", ".copilot/installed-plugins/a/plugin.json", ".copilot/x",
    ]);
  });
  // Grok's ACP sessions, logs, caches and login. config.toml, skills/, hooks/, bundled/ and installed-plugins/ stay closed.
  it("lets Grok write its sessions, logs, caches and login and none of its config, skills, hooks or plugins", () => {
    expectWrites("grok", [
      ".grok/sessions/ws/1b9d/updates.jsonl", ".grok/logs/unified.jsonl", ".grok/auth.json", ".grok/auth.json.lock", ".grok/models_cache.json", ".grok/settings_cache.json", ".grok/worktrees.db",
      ".grok/.22751.0.tmp",
    ], [".agents/skills/a/SKILL.md", ".claude/skills/a/SKILL.md", ".codex/skills/a/SKILL.md", ".cursor/skills/a/SKILL.md", ".cursor/mcp.json", ".cursor/hooks.json",
      ".grok/config.toml", ".grok/hooks/a.json", ".grok/skills/a/SKILL.md", ".grok/bundled/skills/a/SKILL.md", ".grok/installed-plugins/a/plugin.json", ".grok/x",
      ".grok/.tmp", ".grok/.22751.tmp", ".grok/.a.0.tmp", ".grok/.22751.0.tmpx", ".grok/x.22751.0.tmp", ".grok/22751.0.tmp",
    ]);
  });
  // Grok Build 2.0.15 unpacks its background service under runtime/ on every start and caches under agent-host/;
  // without them its status, sign-in and ACP server fail. Names beside the two folders stay closed.
  it("lets Grok Build 2 write its runtime and agent-host folders and nothing beside them", () => {
    expectWrites("grok", [
      ".grok/runtime/2ed5/grok-host-server.node", ".grok/runtime/.lock-2ed5", ".grok/agent-host/models_cache.json",
    ], [".grok/runtimex", ".grok/runtime.toml", ".grok/agent-hostx/a", ".grok/agent-host.json", ".grok/leader.sock"]);
  });
  // grok 1.0.98 replaces auth.json (sign-in, sign-out) through .<pid>.<n>.tmp beside it; only that name directly in .grok.
  it("lets Grok replace its login through its temporary file and nothing else in its folder", () => {
    const w = world("grok");
    // Created outside the fence, so a rule matching the name anywhere in the folder would open the nested write.
    mkdirSync(join(w.profile, ".grok/skills"));
    writeFileSync(join(w.profile, ".grok/config.toml"), "old");
    expect(written("grok", [".grok/skills/.22751.0.tmp"], w)).toEqual([]);
    const paths = resolveFencePaths({ provider: "grok", userData: w.userData, profileDir: w.profile, attachments: [] }, path => realpathSync.native(path))!;
    const script = 'cd "$PROFILE/.grok" && printf new > .22751.0.tmp && mv .22751.0.tmp auth.json; printf new > .22751.1.tmp && mv .22751.1.tmp config.toml 2>/dev/null; echo done';
    const run = spawnSync(SANDBOX_EXEC, [...fenceArgs("grok", paths), "/bin/sh", "-c", script], { env: { PATH: "/usr/bin:/bin", PROFILE: w.profile }, encoding: "utf8" });
    expect(run.stdout.trim()).toBe("done");
    expect(readFileSync(join(w.profile, ".grok/auth.json"), "utf8")).toBe("new");
    expect(readFileSync(join(w.profile, ".grok/config.toml"), "utf8")).toBe("old");
  });
  // A turn refreshes MCP tokens but must not plant a server: config.toml and the HOME's .claude.json (whose mcpServers
  // Grok starts) stay closed. Only the exact token file and its lock open, not names beside them.
  it("lets a Grok turn write its MCP tokens and neither config.toml nor .claude.json", () => {
    expect(written("grok", [
      ".grok/mcp_credentials.json", ".grok/mcp_credentials.lock",
      ".grok/mcp_credentials.json.bak", ".grok/mcp_credentials.jsonx", ".grok/mcp_credentials.lockx", ".grok/config.toml", ".grok/config.toml.bak", ".claude.json", ".CLAUDE.json",
    ])).toEqual([".grok/mcp_credentials.json", ".grok/mcp_credentials.lock"]);
  });
  it("lets Doan's grok mcp commands write config.toml and the tokens, still not .claude.json or the rest of the folder", () => {
    expect(written("grok", [
      ".grok/config.toml", ".grok/mcp_credentials.json", ".grok/mcp_credentials.lock",
      ".grok/config.toml.bak", ".grok/config.tomlx", ".claude.json", ".grok/skills/a/SKILL.md", ".grok/hooks/a.json",
    ], world("grok"), true)).toEqual([".grok/config.toml", ".grok/mcp_credentials.json", ".grok/mcp_credentials.lock"]);
  });
  it("lets only the command fence replace config.toml through Grok's temporary file; neither moves a file onto .claude.json", () => {
    for (const mcpConfig of [false, true]) {
      const w = world("grok");
      writeFileSync(join(w.profile, ".grok/config.toml"), "old");
      const paths = resolveFencePaths({ provider: "grok", userData: w.userData, profileDir: w.profile, attachments: [], ...mcpConfig ? { mcpConfig } : {} }, path => realpathSync.native(path))!;
      const script = 'cd "$PROFILE/.grok" && printf new > .22751.1.tmp && mv .22751.1.tmp config.toml 2>/dev/null; cd "$PROFILE" && printf x > planted && mv planted .claude.json 2>/dev/null; ln -s planted .claude.json 2>/dev/null; echo done';
      const run = spawnSync(SANDBOX_EXEC, [...fenceArgs("grok", paths), "/bin/sh", "-c", script], { env: { PATH: "/usr/bin:/bin", PROFILE: w.profile }, encoding: "utf8" });
      expect(run.stdout.trim()).toBe("done");
      expect(readFileSync(join(w.profile, ".grok/config.toml"), "utf8"), String(mcpConfig)).toBe(mcpConfig ? "new" : "old");
      expect(() => lstatSync(join(w.profile, ".claude.json")), String(mcpConfig)).toThrow();
    }
  });
  // A link or folder a turn puts at a token path would carry a later command's token write into config.toml, so at those
  // two paths only a regular file can be created; Grok's own creation and rewrite stay open. A hard link to config.toml
  // needs config.toml writable, which only Doan's own commands have.
  it("lets any Grok process create only regular files at its MCP token paths", () => {
    for (const mcpConfig of [false, true]) {
      const w = world("grok");
      writeFileSync(join(w.profile, ".grok/config.toml"), "old");
      const paths = resolveFencePaths({ provider: "grok", userData: w.userData, profileDir: w.profile, attachments: [], ...mcpConfig ? { mcpConfig } : {} }, path => realpathSync.native(path))!;
      const script = [
        'cd "$PROFILE/.grok"',
        "ln -s config.toml mcp_credentials.json 2>/dev/null && echo link-json",
        "ln -s config.toml mcp_credentials.lock 2>/dev/null && echo link-lock",
        "mkdir mcp_credentials.json 2>/dev/null && echo dir-json",
        "mkdir mcp_credentials.lock 2>/dev/null && echo dir-lock",
        ...mcpConfig ? [] : ["ln config.toml mcp_credentials.json 2>/dev/null && echo hard-json", "ln config.toml mcp_credentials.lock 2>/dev/null && echo hard-lock"],
        "printf '{}' > mcp_credentials.json && echo create-json",
        ": > mcp_credentials.lock && echo create-lock",
        "printf '{\"a\":1}' > mcp_credentials.json && echo rewrite-json",
        "printf x > .22751.3.tmp && mv .22751.3.tmp mcp_credentials.json && echo replace-json",
      ].join("; ");
      const run = spawnSync(SANDBOX_EXEC, [...fenceArgs("grok", paths), "/bin/sh", "-c", script], { env: { PATH: "/usr/bin:/bin", PROFILE: w.profile }, encoding: "utf8" });
      expect(run.stdout.trim().split("\n"), String(mcpConfig)).toEqual(["create-json", "create-lock", "rewrite-json", "replace-json"]);
      expect(lstatSync(join(w.profile, ".grok/mcp_credentials.json")).isFile()).toBe(true);
      expect(lstatSync(join(w.profile, ".grok/mcp_credentials.lock")).isFile()).toBe(true);
      expect(readFileSync(join(w.profile, ".grok/config.toml"), "utf8"), String(mcpConfig)).toBe("old");
    }
  });
  // Grok replaces auth.json, its tokens and (in Doan's commands) config.toml through .<pid>.<n>.tmp, so only a regular
  // file may be created at such a name in any Grok fence; Grok's own replace stays open.
  it("lets any Grok process create only regular files at its temporary names", () => {
    for (const mcpConfig of [false, true]) {
      const w = world("grok");
      writeFileSync(join(w.profile, ".grok/config.toml"), "old");
      writeFileSync(join(w.profile, "outside"), "outside");
      const paths = resolveFencePaths({ provider: "grok", userData: w.userData, profileDir: w.profile, attachments: [], ...mcpConfig ? { mcpConfig } : {} }, path => realpathSync.native(path))!;
      const script = [
        'cd "$PROFILE/.grok"',
        'ln -s "$PROFILE/outside" .22751.5.tmp 2>/dev/null && echo link',
        "ln -s config.toml .22751.6.tmp 2>/dev/null && echo link-config",
        "mkdir .22751.7.tmp 2>/dev/null && echo dir",
        'ln -s "$PROFILE/outside" sessions/l 2>/dev/null; mv sessions/l .22751.8.tmp 2>/dev/null && echo moved-link',
        "printf new > .22751.9.tmp && mv .22751.9.tmp auth.json && echo replace-auth",
        "printf new > .22751.10.tmp && mv .22751.10.tmp config.toml 2>/dev/null && echo replace-config",
      ].join("; ");
      mkdirSync(join(w.profile, ".grok/sessions"));
      const run = spawnSync(SANDBOX_EXEC, [...fenceArgs("grok", paths), "/bin/sh", "-c", script], { env: { PATH: "/usr/bin:/bin", PROFILE: w.profile }, encoding: "utf8" });
      expect(run.stdout.trim().split("\n"), String(mcpConfig)).toEqual(mcpConfig ? ["replace-auth", "replace-config"] : ["replace-auth"]);
      expect(readFileSync(join(w.profile, ".grok/config.toml"), "utf8"), String(mcpConfig)).toBe(mcpConfig ? "new" : "old");
      expect(readFileSync(join(w.profile, "outside"), "utf8")).toBe("outside");
    }
  });
  it("keeps Grok's settings read-only under a short dedicated HOME", () => {
    const w = world("grok", "/private/tmp/d-");
    const sibling = join(w.profile, ".cursor");
    mkdirSync(sibling);
    writeFileSync(join(sibling, "mcp.json"), "{}");
    writeFileSync(join(w.profile, ".grok/config.toml"), "");
    expect(written("grok", [".cursor/mcp.json", ".grok/config.toml", ".grok/sessions/workspace/id/updates.jsonl"], w))
      .toEqual([".grok/sessions/workspace/id/updates.jsonl"]);
  });
  it("lets an auth process run only the open shim on its prefixed PATH", () => {
    const { userData, profile } = world("antigravity");
    const shim = join(userData, "agent-auth", AGY_OPEN.name), bin = join(userData, "agent-auth/agy-bin");
    mkdirSync(bin); writeFileSync(shim, AGY_OPEN.script, { mode: 0o700 });
    // The record goes where hookLinks puts it, Doan's temporary directory under agent-auth, opened for this process only.
    const links = join(userData, "agent-auth/tmp/doan-auth-link-1/links"); mkdirSync(dirname(links), { recursive: true }); writeFileSync(links, "");
    const link = "https://accounts.google.com/o/oauth2/auth?response_type=code&redirect_uri=http%3A%2F%2Flocalhost%3A4321%2Fauth%2Fcallback&state=s";
    const run = (arg: string) => spawnSync(SANDBOX_EXEC, [...fenceArgs("antigravity", { userData, profile, attachments: [], authLink: links }), "/bin/sh", "-c", 'open "$1"', "sh", arg], {
      env: { PATH: `${bin}:/usr/bin:/bin`, [AUTH_LINK_FILE]: links }, encoding: "utf8",
    });
    const recorded = run(link);
    expect(recorded.status, recorded.stderr).toBe(0);
    expect(readFileSync(links, "utf8")).toBe(`${link}\n`);
    // Another argument reaches the system open inside the fence; a missing file opens nothing.
    const passed = run("/nonexistent/doan-agy-open-check");
    expect(passed.stderr).toContain("does not exist");
  });
  // Another conversation's agent runs fenced too: it must not append its own sign-in link to a sign-in's link file.
  it("lets only the process a link file is for write it, and only that file", () => {
    const { userData, profile } = world("claude");
    const tmp = join(userData, "agent-auth/tmp"), mine = join(tmp, "doan-auth-link-1/links"), other = join(tmp, "doan-auth-link-2/links");
    for (const file of [mine, other]) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, ""); }
    const append = (authLink?: string) => spawnSync(SANDBOX_EXEC, [...fenceArgs("claude", { userData, profile, attachments: [], ...authLink ? { authLink } : {} }), "/bin/sh", "-c",
      'for f in "$@"; do printf x >> "$f" 2>/dev/null && echo "$f"; done; mkdir "$0/new" 2>/dev/null && echo dir', tmp, mine, other], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
    expect(append()).toEqual([]);
    expect(append(mine)).toEqual([mine]);
    expect(readFileSync(other, "utf8")).toBe("");
  });
  it("denies removing or replacing the agy state directory itself", () => {
    const { userData, profile } = world("antigravity");
    const target = join(profile, ".gemini/antigravity-cli");
    // Query the active Seatbelt policy without modifying the directory.
    const query = [
      "import ctypes, os, sys",
      "check = ctypes.CDLL('/usr/lib/libsandbox.dylib').sandbox_check",
      "check.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int]",
      "for op in [b'file-write-unlink', b'file-write-create']:",
      " print(check(os.getpid(), op, 1, os.fsencode(sys.argv[1])))",
    ].join("\n");
    const run = spawnSync(SANDBOX_EXEC, [...fenceArgs("antigravity", { userData, profile, attachments: [] }), "/usr/bin/python3", "-I", "-c", query, target], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout.trim().split("\n")).toEqual(["1", "1"]);
  });
  // What agy acp wrote under antigravity-cli/ in real runs, with the temporary and journal siblings of its files. The
  // top-level skills/ is read as the agent's own skills, and settings.json as its settings.
  it("opens only agy's observed state and keeps its skills, settings, configuration and other agents' directories closed", () => {
    const a = ".gemini/antigravity-cli";
    expectWrites("antigravity", [
      `${a}/annotations/a.pbtxt`, `${a}/bin/agentapi`, `${a}/brain/a/b.md`, `${a}/builtin/skills/a/SKILL.md`, `${a}/cache/acp-auth-state.json`,
      `${a}/conversations/a.pb`, `${a}/crashes/crash_1_a`, `${a}/implicit/a.pb`, `${a}/log/cli-20261130_122322.log`, `${a}/mcp/figma/whoami.json`,
      `${a}/antigravity-oauth-token`, `${a}/antigravity-oauth-token.123.tmp`, `${a}/conversation_summaries.db`, `${a}/conversation_summaries.db-wal`,
      `${a}/installation_id`, `${a}/jetbox_summaries_proto.pb`, `${a}/jetski_state.pbtxt`, ".npm/_cacache/a",
    ], [...HOME_STORES, `${a}/skills/x/SKILL.md`, `${a}/settings.json`, `${a}/hooks.json`, `${a}/mcp_oauth_tokens.json`, `${a}/x`, `${a}/updater/a`,
      ".gemini/config/projects/a", ".gemini/config/mcp_config.json", ".gemini/config/skills/a/SKILL.md",
      ".gemini/GEMINI.md", ".gemini/antigravity-acp/settings.json", ".gemini/x", ".doan-mcp-reuse"]);
  });

  // agy refreshes the token by writing through the symlink; the link path itself stays closed so a fenced process cannot
  // replace or unlink it.
  it("protects the Antigravity MCP config and token symlink while allowing an in-place token refresh", () => {
    const { userData, profile } = world("antigravity");
    const externalDir = realpathSync.native(mkdtempSync(join(tmpdir(), "doan-seatbelt-ext-")));
    roots.push(externalDir);
    const realTokens = join(externalDir, "mcp_oauth_tokens.json");
    writeFileSync(realTokens, '{"token":"v1"}');
    const profileTokens = join(profile, ".gemini/antigravity-cli/mcp_oauth_tokens.json");
    symlinkSync(realTokens, profileTokens);
    const profileConfig = join(profile, ".gemini/config/mcp_config.json");
    writeFileSync(profileConfig, '{"mcpServers":{}}');
    const marker = join(profile, ".doan-mcp-reuse");
    writeFileSync(marker, "connection");

    const paths = resolveFencePaths({ provider: "antigravity", userData, profileDir: profile, attachments: [] }, path => realpathSync.native(path))!;
    const args = fenceArgs("antigravity", paths);
    const run = (script: string, ...files: string[]) => spawnSync(SANDBOX_EXEC, [
      ...args, process.execPath, "-e", `const fs = require("node:fs"); ${script}`, ...files,
    ], { encoding: "utf8" });
    const replacement = join(profile, ".gemini/antigravity-cli/mcp/replacement.json");

    expect(written("antigravity", [".gemini/antigravity-cli/mcp/replacement.json"], { userData, profile })).toHaveLength(1);
    expect(run('fs.writeFileSync(process.argv[1], "{}");', profileConfig).stderr).toMatch(/\b(?:EPERM|EACCES)\b/);
    expect(readFileSync(profileConfig, "utf8")).toBe('{"mcpServers":{}}');
    expect(run("fs.unlinkSync(process.argv[1]);", profileTokens).stderr).toMatch(/\b(?:EPERM|EACCES)\b/);
    expect(run("fs.renameSync(process.argv[1], process.argv[2]);", replacement, profileTokens).stderr).toMatch(/\b(?:EPERM|EACCES)\b/);
    expect(run("fs.writeFileSync(process.argv[1], 'changed');", marker).stderr).toMatch(/\b(?:EPERM|EACCES)\b/);
    expect(run("fs.unlinkSync(process.argv[1]);", marker).stderr).toMatch(/\b(?:EPERM|EACCES)\b/);
    expect(run("fs.renameSync(process.argv[1], process.argv[2]);", replacement, marker).stderr).toMatch(/\b(?:EPERM|EACCES)\b/);
    expect(readFileSync(marker, "utf8")).toBe("connection");
    const before = statSync(realTokens);
    expect(run("fs.writeFileSync(process.argv[1], process.argv[2]);", profileTokens, '{"token":"v2"}').status).toBe(0);
    expect(lstatSync(profileTokens).isSymbolicLink()).toBe(true);
    expect(statSync(realTokens).ino).toBe(before.ino);
    expect(readFileSync(realTokens, "utf8")).toBe('{"token":"v2"}');
  });
});

// Grok Build and Antigravity keep their sign-in in a vault file and get no Keychain; Claude Code and Codex read their own
// items in the fence, and Copilot keeps it until probed without.
const keychainOpen = usable && spawnSync("/usr/bin/security", ["list-keychains"]).status === 0;
describe.runIf(keychainOpen)("the outer fence's Keychain", () => {
  const lists = (provider: Provider) => {
    const { userData, profile } = world(provider);
    const paths = resolveFencePaths({ provider, userData, profileDir: profile, attachments: [] }, path => realpathSync.native(path))!;
    return spawnSync(SANDBOX_EXEC, [...fenceArgs(provider, paths), "/usr/bin/security", "list-keychains"]).status === 0;
  };
  it("is out of reach for Grok Build and Antigravity and open to Claude, Codex and Copilot", () => {
    expect((["grok", "antigravity", "claude", "codex", "copilot"] as const).map(lists)).toEqual([false, false, true, true, true]);
  });
});
