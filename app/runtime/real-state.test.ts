import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
const { USER_DATA, keychainItems, keychainState }: typeof import("./real-state") = await import(new URL("./real-state.ts", import.meta.url).href);

for (const relative of ["agent-setup.json", "sessions.jsonl", "conversations/index.json", "conversations/start-undo.json", "conversations/nested/session.jsonl", "agent-auth/vault/cursor.bin",
  "preferences.json", "auto-folders.json", "canvas-seen.json", "mcp-connectors.json", "mcp-connectors-pending.json", "star-prompt.json", "attachments/0f4e/pasted.png",
  "agent-runtimes/antigravity-acp/bin/server", "terminal/install-claude.command"]) {
  for (const mutation of ["create", "modify", "remove"]) {
    test(`real-state detects ${mutation} of ${relative} in a simulated HOME`, async () => {
      const home = await mkdtemp(join(tmpdir(), "doan-state-fixture-"));
      try {
        const source = join(home, "fixture.mjs");
        await writeFile(source, `
import assert from 'node:assert/strict';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { realState, assertRealState } from ${JSON.stringify(new URL("./real-state.ts", import.meta.url).href)};
const path = join(process.env.HOME, 'Library/Application Support/doan', ${JSON.stringify(relative)});
await mkdir(dirname(path), {recursive:true});
if (${JSON.stringify(mutation)} !== 'create') await writeFile(path, 'before');
const before = await realState();
await assertRealState(before);
if (${JSON.stringify(mutation)} === 'remove') await unlink(path);
else await writeFile(path, 'after');
await assert.rejects(assertRealState(before), /real onboarding state changed/);
`);
        const result = await promisify(execFile)(process.execPath, [source], {
          env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex") },
          timeout: 15_000,
        });
        assert.equal(result.stderr, "");
      } finally { await rm(home, { recursive: true, force: true }); }
    });
  }
}

// Agents and judges run on the person's sign-ins, so a token refresh rewrites these in place: only presence and kind count.
for (const [relative, grokHome] of [[".claude/.credentials.json", undefined], [".codex/auth.json", undefined], [".grok/auth.json", undefined],
  ["grok-profile/auth.json", "grok-profile"], [".grok/auth.json", "grok-profile"], [".copilot/config.json", undefined], [".local/bin/agy", undefined]] as const) {
  test(`real-state compares only presence and kind of the provider file ~/${relative}${grokHome ? " with GROK_HOME set" : ""}`, async () => {
    const home = await mkdtemp(join(tmpdir(), "doan-state-fixture-"));
    try {
      const source = join(home, "fixture.mjs");
      await writeFile(source, `
import assert from 'node:assert/strict';
import { mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { realState, assertRealState } from ${JSON.stringify(new URL("./real-state.ts", import.meta.url).href)};
const path = join(process.env.HOME, ${JSON.stringify(relative)});
await mkdir(dirname(path), {recursive:true});
const absent = await realState();
await writeFile(path, 'secret-before');
await assert.rejects(assertRealState(absent), /real onboarding state changed/);
const before = await realState();
assert.ok(!JSON.stringify(before).includes('secret-before'));
await writeFile(path + '.tmp', 'secret-after-longer');
await rename(path + '.tmp', path);
await assertRealState(before);
await rm(path);
await assert.rejects(assertRealState(before), /real onboarding state changed/);
await mkdir(path);
await assert.rejects(assertRealState(before), /real onboarding state changed/);
await rm(path, {recursive:true});
await symlink(join(process.env.HOME, 'elsewhere'), path);
await assert.rejects(assertRealState(before), /real onboarding state changed/);
`);
      const result = await promisify(execFile)(process.execPath, [source], {
        env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex"), GROK_HOME: grokHome ? join(home, grokHome) : "" },
        timeout: 15_000,
      });
      assert.equal(result.stderr, "");
    } finally { await rm(home, { recursive: true, force: true }); }
  });
}

// One `security dump-keychain` block, attributes only.
const item = (service: string, account: string, modified: string) => `keychain: "/Users/someone/Library/Keychains/login.keychain-db"
version: 512
class: "genp"
attributes:
    "acct"<blob>="${account}"
    "mdat"<timedate>=0x32303236313230333030303030305A00  "${modified}Z\\000"
    "svce"<blob>="${service}"
`;
const base = [item("Claude Code-credentials", "someone", "20261201000000"), item("Codex MCP Credentials", "notion|0a1b", "20261201000000"),
  item("doan Safe Storage", "doan Key", "20261201000000")];
const compared = (items: string[]) => keychainState(items.join(""));

test("keychainItems reads the service, account and modification date of each dump block", () => {
  assert.deepEqual(keychainItems(item("Codex Auth", "cli|0a1b", "20261201000000") + `keychain: "/Library/Keychains/System.keychain"
class: "genp"
attributes:
    "acct"<blob>=<NULL>
    "svce"<blob>="AirPort"
`), [{ service: "Codex Auth", account: "cli|0a1b", modified: "20261201000000Z" }, { service: "AirPort", account: undefined, modified: undefined }]);
  assert.deepEqual(keychainItems(""), []);
});

for (const [label, after, changed] of [
  ["a provider item's modification date moving", [item("Claude Code-credentials", "someone", "20261203120000"), item("Codex MCP Credentials", "notion|0a1b", "20261203120000"), base[2]!], false],
  ["the dump listing the items in another order", [...base].reverse(), false],
  ["an unrelated item appearing", [...base, item("AirPort", "home", "20261203120000")], false],
  ["a retired Cursor item appearing", [...base, item("cursor-access-token", "cursor-user", "20261203120000")], false],
  ["a provider item appearing", [...base, item("Claude Code-credentials-0a1b2c3d", "someone", "20261203120000")], true],
  ["a provider item disappearing", base.slice(1), true],
  ["a provider item's account changing", [item("Claude Code-credentials", "other", "20261201000000"), ...base.slice(1)], true],
  ["a doan item appearing", [...base, item("doan Other Storage", "doan Key", "20261203120000")], true],
  ["a doan item's modification date moving", [...base.slice(0, 2), item("doan Safe Storage", "doan Key", "20261203120000")], true],
  ["a doan item disappearing", base.slice(0, 2), true],
] as const) {
  test(`real-state Keychain comparison ${changed ? "detects" : "ignores"} ${label}`, () => {
    assert[changed ? "notDeepEqual" : "deepEqual"](compared([...after]), compared(base));
  });
}

test("real-state compares the modification date of a service in both classes by its doan prefix", () => {
  assert.notDeepEqual(compared([item("Doan claude token", "someone", "20261203120000")]), compared([item("Doan claude token", "someone", "20261201000000")]));
  assert.deepEqual(compared([item("claude doan token", "someone", "20261203120000")]), compared([item("claude doan token", "someone", "20261201000000")]));
});

// Launching the packaged app writes agent setup into HOME, so a probe that misses isolation must fail on these too.
for (const relative of [".local/share/doan/current", ".codex/rules/doan.rules", ".gemini/config/skills/doan"]) {
  test(`real-state detects agent setup creating ~/${relative} in a simulated HOME`, async () => {
    const home = await mkdtemp(join(tmpdir(), "doan-state-fixture-"));
    try {
      const source = join(home, "fixture.mjs");
      await writeFile(source, `
import assert from 'node:assert/strict';
import { mkdir, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { realState, assertRealState } from ${JSON.stringify(new URL("./real-state.ts", import.meta.url).href)};
const path = join(process.env.HOME, ${JSON.stringify(relative)});
await mkdir(dirname(path), {recursive:true});
const before = await realState();
await assertRealState(before);
await symlink('/Applications/Doan.app/Contents/Resources', path);
await assert.rejects(assertRealState(before), /real onboarding state changed/);
`);
      const result = await promisify(execFile)(process.execPath, [source], {
        env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex") },
        timeout: 15_000,
      });
      assert.equal(result.stderr, "");
    } finally { await rm(home, { recursive: true, force: true }); }
  });
}

// MCP connector probes must show the person's own terminal servers untouched, not only a server named `doan`.
for (const [relative, before, after] of [
  [".claude.json", '{"mcpServers":{"malmoi":{"type":"http","url":"https://example.com/mcp"}}}', '{"mcpServers":{"malmoi":{"type":"http","url":"https://example.com/mcp"},"notion":{"type":"http","url":"https://mcp.notion.com/mcp"}}}'],
  [".codex/config.toml", '[mcp_servers.malmoi]\nurl = "https://example.com/mcp"\n', '[mcp_servers.malmoi]\nurl = "https://example.com/other"\n'],
]) {
  test(`real-state detects a change to a non-doan MCP server in ~/${relative}`, async () => {
    const home = await mkdtemp(join(tmpdir(), "doan-state-fixture-"));
    try {
      const source = join(home, "fixture.mjs");
      await writeFile(source, `
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { realState, assertRealState } from ${JSON.stringify(new URL("./real-state.ts", import.meta.url).href)};
const path = join(process.env.HOME, ${JSON.stringify(relative)});
await mkdir(dirname(path), {recursive:true});
await writeFile(path, ${JSON.stringify(before)});
const before = await realState();
await assertRealState(before);
await writeFile(path, ${JSON.stringify(after)});
await assert.rejects(assertRealState(before), /real onboarding state changed/);
`);
      const result = await promisify(execFile)(process.execPath, [source], {
        env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex") },
        timeout: 15_000,
      });
      assert.equal(result.stderr, "");
    } finally { await rm(home, { recursive: true, force: true }); }
  });
}

// Every location agent setup writes must be watched, so a target added to the plan without a fingerprint fails here.
test("real-state fingerprints every agent setup target the plan writes", async () => {
  const home = await mkdtemp(join(tmpdir(), "doan-state-fixture-"));
  try {
    const source = join(home, "fixture.mjs");
    await writeFile(source, `
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import { realState, assertRealState } from ${JSON.stringify(new URL("./real-state.ts", import.meta.url).href)};
// app/src imports omit the extension (Vite resolves them; Node does not).
registerHooks({ resolve(specifier, context, next) {
  if (/^\\.\\.?\\//.test(specifier) && !/\\.[cm]?[jt]sx?$/.test(specifier) && context.parentURL?.includes('/app/src/')) return next(specifier + '.ts', context);
  return next(specifier, context);
} });
const { plannedTargets, mergeClaudeAllow } = await import(${JSON.stringify(new URL("../src/main/agentSetup/plan.ts", import.meta.url).href)});
// settings.json is compared by a rule filter, so the rules agent setup writes today must pass it: the file exists before
// the snapshot, so only those rules differ.
const settings = join(process.env.HOME, '.claude/settings.json'), empty = '{"permissions":{"allow":[]}}';
await mkdir(join(process.env.HOME, '.claude'), {recursive:true});
await writeFile(settings, empty);
const before = await realState();
const watched = Object.keys(before).map(key => key.replace(/:[^/]*$/, ''));
for (const { path } of plannedTargets(process.env.HOME, '/Applications/Doan.app/Contents/Resources', ['claude', 'codex', 'gemini'], true))
  assert.ok(watched.some(root => path === root || path.startsWith(root + '/')), path + ' is not in the real-state snapshot');
await writeFile(settings, mergeClaudeAllow(empty).text);
await assert.rejects(assertRealState(before), /real onboarding state changed/);
`);
    const result = await promisify(execFile)(process.execPath, [source], {
      env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex") },
      timeout: 15_000,
    });
    assert.equal(result.stderr, "");
  } finally { await rm(home, { recursive: true, force: true }); }
});

// The person's Claude Code rewrites settings.json on its own, so only Doan's allow rules are compared. Both the default
// directory and a CLAUDE_CONFIG_DIR profile are watched.
for (const configDir of [".claude", "profile/claude"]) {
  for (const [label, before, after, changed] of [
    ["adding Doan's allow rules", '{"permissions":{"allow":["Bash(ls *)"]}}', '{"permissions":{"allow":["Bash(ls *)","Bash(doan work start *)","Bash(doan work done *)","Bash(doan open *)","Bash(doan work update *)"]}}', true],
    ["creating the file with Doan's allow rules", null, '{\n  "permissions": {\n    "allow": ["Bash(doan work start *)"]\n  }\n}\n', true],
    ["removing a Doan allow rule", '{"permissions":{"allow":["Bash(doan open *)","Bash(doan work done *)"]}}', '{"permissions":{"allow":["Bash(doan open *)"]}}', true],
    ["the person's own settings change", '{"model":"opus","permissions":{"allow":["Bash(doan open *)"]}}', '{"model":"sonnet","theme":"dark","permissions":{"allow":["Bash(doan open *)","Bash(git *)"]}}', false],
  ] as const) {
    test(`real-state ${changed ? "detects" : "ignores"} ${label} in ${configDir}/settings.json`, async () => {
      const home = await mkdtemp(join(tmpdir(), "doan-state-fixture-"));
      try {
        const source = join(home, "fixture.mjs");
        await writeFile(source, `
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { realState, assertRealState } from ${JSON.stringify(new URL("./real-state.ts", import.meta.url).href)};
const dir = join(process.env.HOME, ${JSON.stringify(configDir)});
await mkdir(dir, {recursive:true});
const before = ${JSON.stringify(before)};
if (before !== null) await writeFile(join(dir, 'settings.json'), before);
const state = await realState();
await assertRealState(state);
await writeFile(join(dir, 'settings.json'), ${JSON.stringify(after)});
${changed ? "await assert.rejects(assertRealState(state), /real onboarding state changed/);" : "await assertRealState(state);"}
`);
        const result = await promisify(execFile)(process.execPath, [source], {
          env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, configDir), CODEX_HOME: join(home, ".codex") },
          timeout: 15_000,
        });
        assert.equal(result.stderr, "");
      } finally { await rm(home, { recursive: true, force: true }); }
    });
  }
}

// Another copy of the app (an unisolated dev run, say) creates its own userData folder beside Doan's.
test("real-state detects a sibling Application Support/doan* folder appearing", async () => {
  const home = await mkdtemp(join(tmpdir(), "doan-state-fixture-"));
  try {
    const source = join(home, "fixture.mjs");
    await writeFile(source, `
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { realState, assertRealState } from ${JSON.stringify(new URL("./real-state.ts", import.meta.url).href)};
const support = join(process.env.HOME, 'Library/Application Support');
await mkdir(join(support, 'doan'), {recursive:true});
await mkdir(join(support, 'Other App'), {recursive:true});
const before = await realState();
await assertRealState(before);
await mkdir(join(support, 'Unrelated'));
await assertRealState(before);
await mkdir(join(support, 'doan-notify-poc'));
await assert.rejects(assertRealState(before), /real onboarding state changed/);
`);
    const result = await promisify(execFile)(process.execPath, [source], {
      env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex") },
      timeout: 15_000,
    });
    assert.equal(result.stderr, "");
  } finally { await rm(home, { recursive: true, force: true }); }
});

// A new userData file must join the snapshot in the same change. Names joined through another directory variable
// (auto-folders.json, MCP connector store files, sessions.jsonl) escape this scan and stay listed by hand.
test("real-state fingerprints every userData entry main names", async () => {
  const main = new URL("../src/main/", import.meta.url);
  const files = (await readdir(main, { recursive: true })).filter(name => name.endsWith(".ts") && !/\.(test|fixture)\.ts$/.test(name));
  const named = new Set<string>();
  // A name joined through a constant (`join(userData, CONVERSATION_RUNTIME)`) is looked up where any main file defines it.
  const constants = new Map<string, string>(), joined = new Set<string>();
  for (const file of files) {
    const text = await readFile(new URL(file, main), "utf8");
    for (const match of text.matchAll(/join\((?:[\w.]+\.)?userData, "([^"]+)"/g)) named.add(match[1]!);
    for (const match of text.matchAll(/join\((?:[\w.]+\.)?userData, ([A-Z][A-Z0-9_]*)\)/g)) joined.add(match[1]!);
    for (const match of text.matchAll(/\bconst ([A-Z][A-Z0-9_]*) = "([^"]+)"/g)) constants.set(match[1]!, match[2]!);
  }
  for (const name of joined) {
    const value = constants.get(name);
    assert.ok(value !== undefined, `${name} is joined to userData but no main file defines it as a string`);
    named.add(value);
  }
  assert.ok(named.has("conversation-runtime.json"), "the scan missed a name joined to userData through a constant");
  assert.ok(named.size >= 10, `the scan found only ${[...named].join(", ")}`);
  for (const name of named) assert.ok(USER_DATA.includes(name), `${name} is written under userData but not in the real-state snapshot`);
});

test("beginRealStateWindow captures userAppPid at start only and reads only app-owned paths as undetermined", async () => {
  const { beginRealStateWindow, installedDoanPids }: typeof import("./real-state") = await import(new URL("./real-state.ts", import.meta.url).href);
  const home = homedir();
  const appPath = join(home, "Library/Application Support/doan/ui-state.json");
  const claudeSkill = join(home, ".claude/skills/doan/SKILL.md");
  let call = 0;
  let reads = 0;
  const snap = (key: string, val: string) => ({ [key]: val });
  const midLaunch = await beginRealStateWindow({
    realState: async () => (++reads === 1 ? snap(appPath, "a") : snap(appPath, "b")),
    keychainDump: async () => "",
    userApps: async () => (++call === 1 ? [] : [999]),
    observeSubjects: async (_changed: string[], window: { startMs: number }) => ({
      [appPath]: [{ path: appPath, modifiedMs: window.startMs }],
    }),
  });
  assert.equal(midLaunch.userAppPid, null);
  assert.equal((await midLaunch.compare()).verdict, "fail");

  let reads2 = 0;
  const running = await beginRealStateWindow({
    realState: async () => (++reads2 === 1 ? snap(appPath, "a") : snap(appPath, "b")),
    keychainDump: async () => "",
    userApps: async () => [123],
    observeSubjects: async (_changed: string[], window: { startMs: number }) => ({
      [appPath]: [{ path: appPath, modifiedMs: window.startMs }],
    }),
  });
  assert.equal(running.userAppPid, 123);
  const verdict = await running.compare();
  assert.equal(verdict.verdict, "undetermined");
  assert.match(verdict.reasons.join("\n"), /pid 123/);

  // Non-app paths (agent homes, skills, Keychain items) stay fail even while /Applications/Doan.app is running.
  let reads3 = 0;
  const agentSkill = await beginRealStateWindow({
    realState: async () => (++reads3 === 1 ? snap(claudeSkill, "a") : snap(claudeSkill, "b")),
    keychainDump: async () => "",
    userApps: async () => [123],
    observeSubjects: async (_changed: string[], window: { startMs: number }) => ({
      [claudeSkill]: [{ path: claudeSkill, modifiedMs: window.startMs }],
    }),
  });
  assert.equal((await agentSkill.compare()).verdict, "fail");

  let reads4 = 0;
  const pathless = await beginRealStateWindow({
    realState: async () => (++reads4 === 1 ? { "keychain:provider-items": "a" } : { "keychain:provider-items": "b" }),
    keychainDump: async () => "",
    userApps: async () => [123],
    observeSubjects: async () => ({}),
  });
  assert.equal((await pathless.compare()).verdict, "fail");

  // Only the installed /Applications/Doan.app executable counts; dist and isolated copies do not.
  assert.deepEqual(installedDoanPids([
    "  101 /Applications/Doan.app/Contents/MacOS/Doan",
    "  102 /Applications/Doan.app/Contents/MacOS/Doan -psn_0_12345",
    "  103 /Applications/Doan.app/Contents/MacOS/Doan --user-data-dir=/tmp/isolated",
    "  104 /Applications/Doan.app/Contents/Frameworks/Doan Helper.app/Contents/MacOS/Doan Helper",
    "  105 /Users/someone/repo/app/dist/mac-arm64/Doan.app/Contents/MacOS/Doan",
    "  106 /tmp/home/Applications/Doan.app/Contents/MacOS/Doan",
  ].join("\n")), [101, 102]);
});

test("real-state records FIFOs under userData by kind without hanging", async () => {
  const home = await mkdtemp(join(tmpdir(), "doan-state-fifo-"));
  try {
    const source = join(home, "fixture.mjs");
    await writeFile(source, `
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { realState, assertRealState } from ${JSON.stringify(new URL("./real-state.ts", import.meta.url).href)};
const dir = join(process.env.HOME, 'Library/Application Support/doan/agent-auth/profiles/p');
await mkdir(dir, { recursive: true });
const before = await realState();
const fifo = join(dir, 'pipe');
execFileSync('mkfifo', [fifo]);
const withFifo = await realState();
assert.notDeepEqual(withFifo, before);
await assertRealState(withFifo);
await rm(fifo);
await writeFile(fifo, 'now a regular file');
await assert.rejects(assertRealState(withFifo), /real onboarding state changed/);
`);
    const result = await promisify(execFile)(process.execPath, [source], {
      env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex") },
      timeout: 15_000,
    });
    assert.equal(result.stderr, "");
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("real-state records sockets under userData by kind without failing", async () => {
  const home = await mkdtemp(join(tmpdir(), "doan-state-socket-"));
  try {
    const source = join(home, "fixture.mjs");
    await writeFile(source, `
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { realState, assertRealState } from ${JSON.stringify(new URL("./real-state.ts", import.meta.url).href)};
const dir = join(process.env.HOME, 'Library/Application Support/doan/agent-auth/profiles/p');
await mkdir(dir, { recursive: true });
const before = await realState();
const sock = join(dir, 's.sock');
const server = createServer();
const prev = process.cwd();
process.chdir(dir);
try {
  await new Promise(resolve => server.listen('s.sock', resolve));
} finally {
  process.chdir(prev);
}
try {
  const withSock = await realState();
  assert.notDeepEqual(withSock, before);
  await assertRealState(withSock);
} finally {
  await new Promise(resolve => server.close(() => resolve()));
}
await rm(sock, { force: true });
await assertRealState(before);
`);
    const result = await promisify(execFile)(process.execPath, [source], {
      env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex") },
      timeout: 15_000,
    });
    assert.equal(result.stderr, "");
  } finally { await rm(home, { recursive: true, force: true }); }
});
