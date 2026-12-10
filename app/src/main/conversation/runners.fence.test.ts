import { afterEach, expect, it, vi } from "vitest";
import { doanOwner } from "./owner.fixture";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listModels, listSkills, openRunner } from "./runners";
import { openAcp } from "./acpRunner";
import { fencePolicy } from "../agentAuth/fence";
import type { Prepared } from "./service";
import type { EventPayload } from "./types";

// Runs get a stand-in for sandbox-exec that records its arguments and runs the command after them, so the tests see
// what a fenced spawn passes without depending on Seatbelt (which a sandboxed test runner could not apply anyway).
const roots: string[] = []; afterEach(() => { roots.splice(0).forEach(p => rmSync(p, { recursive: true, force: true })); });
function temp(): string { const root = realpathSync(mkdtempSync(join(tmpdir(), "doan-runner-fence-"))); roots.push(root); return root; }
function fakeExec(root: string, exit?: number): string {
  const exec = join(root, "sandbox-exec");
  writeFileSync(exec, `#!/bin/sh
printf '%s\\n' "$@" > ${JSON.stringify(join(root, "exec-args"))}
${exit === undefined ? "" : `echo "sandbox-exec: refused for the test" >&2; exit ${exit}`}
while [ "$1" = "-p" ] || [ "$1" = "-D" ]; do shift 2; done
exec "$@"
`, { mode: 0o700 });
  return exec;
}
const execArgs = (root: string) => existsSync(join(root, "exec-args")) ? readFileSync(join(root, "exec-args"), "utf8").split("\n").slice(0, -1) : null;
const paths = (provider: string) => ({ userData: "/u", profile: `/u/agent-auth/profiles/${provider}`, attachments: [] as string[] });

const SERVER = join(__dirname, "fixtures", "fake-acp-server.cjs");
function acpInput(root: string, over: Partial<Prepared> = {}): Prepared {
  return { runtime: "grok", owner: doanOwner("grok"), command: process.execPath, args: [SERVER, join(__dirname, "fixtures", "acp-grok.json")], cwd: root, configDir: "/profile", env: { PATH: process.env.PATH ?? "" }, ...over };
}
it("starts a fenced ACP server under sandbox-exec with the policy, its parameters and the original command line", async () => {
  const root = temp(), exec = fakeExec(root);
  const events: EventPayload[] = []; const exited = vi.fn();
  let runner: Awaited<ReturnType<typeof openAcp>> | undefined;
  // The test turn pauses at ACP permissions until Doan answers.
  runner = await openAcp(acpInput(root, { fence: { paths: paths("grok"), exec } }), e => { events.push(e); if (e.type === "permission.request") queueMicrotask(() => runner?.answer(e.requestId, "allow")); }, exited, () => {});
  await runner.send("hi", "turn-1");
  expect(events.at(-1)).toEqual({ type: "turn.done" });
  const args = execArgs(root)!;
  // The recorded policy spans lines; the parameters and the command follow it.
  expect(args.join("\n")).toContain(`-p\n${fencePolicy("grok")}\n-D\nUSERDATA=/u\n`);
  expect(args).toContain("ATTACHMENTS=/u/agent-auth/profiles/grok");
  expect(args).toContain("AGENT_FILE_1=/u/agent-auth/profiles/grok/.grok/auth.json");
  expect(args.slice(-3)).toEqual([process.execPath, SERVER, join(__dirname, "fixtures", "acp-grok.json")]);
  await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
});
it("starts an unfenced ACP server (a list read) as before", async () => {
  const root = temp(); fakeExec(root);
  const runner = await openAcp(acpInput(root), () => {}, () => {}, () => {});
  await runner.close();
  expect(execArgs(root)).toBeNull();
});
it("fails a fenced ACP start as process_exited, never cli_missing, when sandbox-exec is missing or ends at once", async () => {
  const root = temp();
  for (const exec of [join(root, "missing-sandbox-exec"), fakeExec(root, 65)]) {
    const exited = vi.fn();
    const error = await openAcp(acpInput(root, { fence: { paths: paths("grok"), exec } }), () => {}, exited, () => {}).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("process_exited");
  }
});

// A Claude CLI stand-in that records its argv and answers initialize.
function fakeClaude(root: string): string {
  const command = join(root, "claude");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
fs.writeFileSync(${JSON.stringify(join(root, "claude-argv"))}, JSON.stringify(process.argv.slice(2)));
fs.writeFileSync(${JSON.stringify(join(root, "claude-env"))}, JSON.stringify(process.env));
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
readline.createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line);
 if(r.type==='control_request') send({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:{commands:[],models:[],account:{}}}});
});
`, { mode: 0o700 });
  return command;
}
const CLAUDE_OWNER = { kind: "doan" as const, provider: "claude" as const, connectionId: "c1", accountId: "a1", workspaceId: "org-1", profile: "claude" };
// Every fenced Claude turn and list read runs inside sandbox-exec, where Claude's own sandbox cannot start, so it is
// turned off; auto memory too, since its files under projects/ would carry into every later turn in the profile.
it("wraps every fenced Claude turn and list read in sandbox-exec and passes sandbox.enabled false and auto memory off", async () => {
  const root = temp(), exec = fakeExec(root), command = fakeClaude(root);
  const base = { command, runtime: "claude" as const, owner: CLAUDE_OWNER, cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root }, fence: { paths: paths("claude"), exec } };
  const settingsOf = () => { const argv = JSON.parse(readFileSync(join(root, "claude-argv"), "utf8")) as string[]; return JSON.parse(argv[argv.indexOf("--settings") + 1]!) as Record<string, unknown>; };
  const turn = await openRunner(base, () => {}, () => {}, () => {});
  await turn.close();
  expect(execArgs(root)).toContain(command);
  expect(execArgs(root)?.slice(-1)[0]).toBe(JSON.parse(readFileSync(join(root, "claude-argv"), "utf8")).at(-1));
  expect(settingsOf()).toEqual({ sandbox: { enabled: false }, autoMemoryEnabled: false });
  rmSync(join(root, "exec-args")); rmSync(join(root, "claude-argv"));
  const fast = await openRunner({ ...base, fast: true }, () => {}, () => {}, () => {});
  await fast.close();
  expect(execArgs(root)).toContain(command);
  expect(settingsOf()).toEqual({ fastMode: true, sandbox: { enabled: false }, autoMemoryEnabled: false });
  for (const read of [listModels, listSkills] as const) {
    rmSync(join(root, "exec-args")); rmSync(join(root, "claude-argv"));
    await read(base, () => {}, () => {});
    expect(execArgs(root)).toContain(command);
    expect(settingsOf()).toMatchObject({ sandbox: { enabled: false }, autoMemoryEnabled: false });
  }
}, 20000);
// A command line is visible beyond its process; an environment is not.
it("gives a Claude turn its control credential through the environment, never on its command line", async () => {
  const root = temp(), exec = fakeExec(root), command = fakeClaude(root);
  const control = { command: "/doan", args: ["_control"], env: { DOAN_CONTROL_SOCKET: "/tmp/doan-sock/app.sock", DOAN_CONTROL_KEY: "secret-key" } };
  const runner = await openRunner({ command, runtime: "claude", owner: CLAUDE_OWNER, cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root }, fence: { paths: paths("claude"), exec }, control: () => control }, () => {}, () => {}, () => {});
  await runner.close();
  const argv = JSON.parse(readFileSync(join(root, "claude-argv"), "utf8")) as string[];
  expect([...argv, ...execArgs(root)!].join("\n")).not.toContain("secret-key");
  const config = JSON.parse(argv[argv.indexOf("--mcp-config") + 1]!) as { mcpServers: Record<string, unknown> };
  expect(config.mcpServers.__doan_control).toEqual({ command: "/doan", args: ["_control"], env: { DOAN_CONTROL_SOCKET: "${DOAN_CONTROL_SOCKET}", DOAN_CONTROL_KEY: "${DOAN_CONTROL_KEY}" } });
  expect(JSON.parse(readFileSync(join(root, "claude-env"), "utf8"))).toMatchObject(control.env);
}, 20000);
it("leaves a Claude run without a fence (a terminal session's) outside sandbox-exec with no settings", async () => {
  const root = temp(), command = fakeClaude(root);
  const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root } }, () => {}, () => {}, () => {});
  await runner.close();
  expect(execArgs(root)).toBeNull();
  expect(JSON.parse(readFileSync(join(root, "claude-argv"), "utf8"))).not.toContain("--settings");
}, 20000);

const CODEX_OWNER = { kind: "doan" as const, provider: "codex" as const, connectionId: "c1", accountId: "a1", workspaceId: null, profile: "codex" };
// A Codex app-server stand-in that records its argv and every line.
function fakeCodex(root: string): string {
  const command = join(root, "codex");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
fs.writeFileSync(${JSON.stringify(join(root, "codex-argv"))}, JSON.stringify(process.argv.slice(2)));
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
let turn = 0;
readline.createInterface({input:process.stdin}).on('line', line => {
 fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, line + '\\n');
 const r = JSON.parse(line);
 if(r.method==='initialize') send({id:r.id,result:{userAgent:'fake'}});
 if(r.method==='thread/start' && !r.params.ephemeral) send({id:r.id,result:{thread:{id:'session'},approvalPolicy:'untrusted',sandbox:{type:'readOnly'}}});
 // As Codex 0.173.0: a thread saved under one of Doan's permission profiles cannot load on a server without them
 // unless the resume selects its permissions.
 const profiles = process.argv.includes('default_permissions="doan"');
 if(r.method==='thread/resume' && !profiles && r.params.sandbox===undefined && r.params.permissions===undefined) send({id:r.id,error:{code:-32600,message:'failed to load configuration: Could not load saved permission profile \\'doan-workspace\\''}});
 else if(r.method==='thread/resume') send({id:r.id,result:{thread:{id:r.params.threadId},approvalPolicy:'untrusted',sandbox:{type:'readOnly'}}});
 if(r.method==='thread/start' && r.params.ephemeral) send({id:r.id,result:{thread:{id:'probe'},approvalPolicy:'untrusted',sandbox:{type:'readOnly'}}});
 if(r.method==='config/read') send({id:r.id,result:{config:{}}});
 if(r.method==='turn/start') { const id = 'native-' + (++turn); send({id:r.id,result:{turn:{id}}}); send({method:'turn/completed',params:{threadId:r.params.threadId,turn:{id,status:'completed'}}}); }
});
`, { mode: 0o700 });
  return command;
}
const seenRequests = (root: string, method: string) => readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as { method?: string; params?: Record<string, unknown> }).filter(r => r.method === method).map(r => r.params!);
const turnStarts = (root: string) => readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as { method?: string; params?: Record<string, unknown> }).filter(r => r.method === "turn/start").map(r => r.params!);
it("runs a fenced Codex server outside Full access on Doan's permission profiles, selected per turn without a sandboxPolicy", async () => {
  const root = temp(), exec = fakeExec(root), command = fakeCodex(root);
  const events: EventPayload[] = [];
  const runner = await openRunner({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: process.env, args: ["-c", "allow_login_shell=false"], fence: { paths: { ...paths("codex"), attachments: ["/u/attachments"] }, denied: [{ path: "/u/conversations", directory: true }], socket: "/tmp/doan-sock/app.sock", exec } }, e => events.push(e), () => {}, () => {});
  try {
    expect(runner.mechanism).toBe("codex-profile");
    expect(execArgs(root)).toBeNull();
    const argv = JSON.parse(readFileSync(join(root, "codex-argv"), "utf8")) as string[];
    expect(argv.slice(0, 4)).toEqual(["-c", "allow_login_shell=false", "-c", 'default_permissions="doan"']);
    expect(argv[5]).toContain(`"/u/conversations"="deny"`); expect(argv[5]).not.toContain(`"/u"="deny"`);
    expect(argv[5]).toContain(`network={enabled=true,unix_sockets={"/tmp/doan-sock"="allow"}}`);
    expect(argv.at(-1)).toBe("app-server");
    for (const [i, permissionMode] of (["default", "acceptEdits", "plan"] as const).entries()) {
      await runner.send("x", `t${i}`, undefined, { permissionMode });
      await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(i + 1));
    }
    const turns = turnStarts(root);
    expect(turns.map(t => [t.approvalPolicy, t.permissions])).toEqual([["untrusted", "doan"], ["on-request", "doan-workspace"], ["never", "doan"]]);
    expect(turns.some(t => "sandboxPolicy" in t)).toBe(false);
    // Full access on this server would run unfenced: the turn is refused instead.
    await expect(runner.send("x", "t3", undefined, { permissionMode: "bypass" })).rejects.toThrow("session_unavailable");
    expect(turnStarts(root)).toHaveLength(3);
  } finally { await runner.close(); }
}, 20000);
it("runs a Full access Codex server inside sandbox-exec with dangerFullAccess turns", async () => {
  const root = temp(), exec = fakeExec(root), command = fakeCodex(root);
  const events: EventPayload[] = [];
  const runner = await openRunner({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: process.env, permissionMode: "bypass", fence: { paths: { ...paths("codex"), attachments: ["/u/attachments"] }, exec } }, e => events.push(e), () => {}, () => {});
  try {
    expect(runner.mechanism).toBe("fence");
    const args = execArgs(root)!;
    expect(args).toContain("ATTACHMENTS=/u/attachments");
    expect(args.slice(-2)).toEqual([command, "app-server"]);
    expect(JSON.parse(readFileSync(join(root, "codex-argv"), "utf8"))).toEqual(["app-server"]);
    await runner.send("x", "t0", undefined, { permissionMode: "bypass" });
    await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" }));
    expect(turnStarts(root)[0]).toMatchObject({ approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" } });
    expect("permissions" in turnStarts(root)[0]!).toBe(false);
  } finally { await runner.close(); }
}, 20000);
// A thread run on a profile server saved Doan's profile; the Full access server has none, so it opens the thread in
// dangerFullAccess, the sandbox its turns state anyway. A profile server resumes as before, with no sandbox.
it("reopens a Codex thread across the move into and out of Full access", async () => {
  const root = temp(), exec = fakeExec(root), command = fakeCodex(root);
  const fence = { paths: { ...paths("codex"), attachments: ["/u/attachments"] }, exec };
  const events: EventPayload[] = [];
  const full = await openRunner({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: process.env, sessionId: "thread-1", permissionMode: "bypass", fence }, e => events.push(e), () => {}, () => {});
  try {
    expect(full.mechanism).toBe("fence");
    await full.send("x", "t0", undefined, { permissionMode: "bypass" });
    await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" }));
  } finally { await full.close(); }
  expect(seenRequests(root, "thread/resume")).toEqual([{ threadId: "thread-1", excludeTurns: true, sandbox: "danger-full-access" }]);
  const profile = await openRunner({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: process.env, sessionId: "thread-1", permissionMode: "acceptEdits", fence: { ...fence, denied: [], socket: "/tmp/doan-sock/app.sock" } }, () => {}, () => {}, () => {});
  try { expect(profile.mechanism).toBe("codex-profile"); } finally { await profile.close(); }
  expect(seenRequests(root, "thread/resume")[1]).toEqual({ threadId: "thread-1", excludeTurns: true });
}, 20000);
it("starts an unfenced Codex server (a terminal session's) as before", async () => {
  const root = temp(), exec = fakeExec(root), command = fakeCodex(root);
  const runner = await openRunner({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env }, () => {}, () => {}, () => {});
  try { expect(runner.mechanism).toBeUndefined(); expect(execArgs(root)).toBeNull(); expect(JSON.parse(readFileSync(join(root, "codex-argv"), "utf8"))).toEqual(["app-server"]); void exec; }
  finally { await runner.close(); }
}, 20000);
it("fails a fenced Claude or Codex start as process_exited, never cli_missing, when sandbox-exec is missing or ends at once", async () => {
  const root = temp(), claude = fakeClaude(root), codex = fakeCodex(root);
  for (const exec of [join(root, "missing-sandbox-exec"), fakeExec(root, 65)]) {
    const fence = { paths: paths("x"), exec };
    const inputs: Prepared[] = [
      { command: claude, runtime: "claude", owner: CLAUDE_OWNER, cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root }, fence },
      { command: codex, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: process.env, permissionMode: "bypass", fence },
    ];
    for (const input of inputs) expect(await openRunner(input, () => {}, () => {}, () => {}).then(() => "started", (e: unknown) => (e as Error).message)).toBe("process_exited");
  }
}, 40000);
it("refuses a Codex profile server that has no listing to deny", async () => {
  const root = temp(), exec = fakeExec(root), codex = fakeCodex(root);
  await expect(openRunner({ command: codex, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: process.env, fence: { paths: paths("codex"), exec, socket: "/tmp/doan-sock/app.sock" } }, () => {}, () => {}, () => {})).rejects.toThrow("unknown");
  // Without the app socket's directory the profile would leave `doan` unable to reach the app.
  await expect(openRunner({ command: codex, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: process.env, fence: { paths: paths("codex"), exec, denied: [] } }, () => {}, () => {}, () => {})).rejects.toThrow("unknown");
  expect(existsSync(join(root, "codex-argv"))).toBe(false);
});
// Only sandbox-exec's own failure is reclassified: a CLI that ends during its start keeps the SDK's error, so its
// sign-in or version guidance is not lost.
it("keeps a fenced Claude CLI's own early exit out of process_exited", async () => {
  const root = temp(), exec = fakeExec(root), command = join(root, "claude");
  writeFileSync(command, "#!/bin/sh\necho 'Invalid API key' >&2\nexit 1\n", { mode: 0o700 });
  const message = await openRunner({ command, runtime: "claude", owner: CLAUDE_OWNER, cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root }, fence: { paths: paths("claude"), exec } }, () => {}, () => {}, () => {}).then(() => "started", (e: unknown) => (e as Error).message);
  expect(message).not.toBe("process_exited");
  expect(message).not.toBe("started");
}, 20000);
// A Full access server runs inside the outer fence and never uses the app socket's directory.
it("starts a Full access Codex server without the app socket's directory", async () => {
  const root = temp(), exec = fakeExec(root), command = fakeCodex(root);
  const runner = await openRunner({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: process.env, permissionMode: "bypass", fence: { paths: { ...paths("codex"), attachments: ["/u/attachments"] }, exec } }, () => {}, () => {}, () => {});
  try { expect(runner.mechanism).toBe("fence"); } finally { await runner.close(); }
}, 20000);
