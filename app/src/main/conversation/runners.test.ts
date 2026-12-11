import { describe, expect, it, vi } from "vitest";
import { OwnedGroup } from "./process";
// F-PRV-6: whether a Codex Stop ends the conversation's server (Windows); off unless a test turns it on.
const codexStop = vi.hoisted(() => ({ endsServer: false }));
vi.mock("../platform", async original => ({ ...await original<typeof import("../platform")>(), stopEndsCodexServer: () => codexStop.endsServer }));
import { doanOwner } from "./owner.fixture";
import { existsSync, mkdtempSync, renameSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROMPT_MS, withFifo } from "../fifo.fixture";
import { claudeFastSettings, codexServiceTierForTurn, listModels, listSkills, openRunner } from "./runners";
import { ConversationService } from "./service";
import { ConversationStore } from "./store";
import type { EventPayload } from "./types";
it("delivers notifications immediately following the turn reply and confirms owned server exit", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-fake-codex-")), command = join(root, "codex");
  writeFileSync(command, `#!/usr/bin/env node
const readline = require('node:readline');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
readline.createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line);
 if(r.method==='initialize') send({id:r.id,result:{}});
 if(r.method==='thread/start') send({id:r.id,result:{thread:{id:'session'},approvalPolicy:'on-request',sandbox:{type:'readOnly'}}});
 if(r.method==='config/read') send({id:r.id,result:{config:{}}});
 if(r.method==='turn/start') {
   process.stdout.write(JSON.stringify({id:r.id,result:{turn:{id:'native-turn'}}})+'\\n'+JSON.stringify({method:'item/agentMessage/delta',params:{threadId:'session',turnId:'native-turn',itemId:'m',delta:'hello'}})+'\\n'+JSON.stringify({method:'turn/completed',params:{threadId:'session',turn:{id:'native-turn',status:'completed'}}})+'\\n');
 }
});
`, { mode: 0o700 });
  const events: EventPayload[] = []; const exited = vi.fn();
  const runner = await openRunner({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env }, e => events.push(e), exited, () => {});
  try { await runner.send("hello", "local-turn"); await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" })); }
  finally { await runner.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce()); rmSync(root, { recursive: true, force: true }); }
});
it("starts the official Claude SDK through only the supplied executable and releases its group", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-fake-claude-")), command = join(root, "claude");
  writeFileSync(command, `#!/usr/bin/env node
const readline = require('node:readline');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
readline.createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line);
 if(r.type==='control_request') send({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:{commands:[],models:[],account:{}}}});
 if(r.type==='user') {
  send({type:'assistant',parent_tool_use_id:null,message:{id:'m',role:'assistant',content:[{type:'text',text:'hello'}]}});
  send({type:'result',subtype:'success',is_error:false,result:'hello',user_message_uuids:[r.uuid],session_id:r.session_id});
  process.stdin.pause(); setTimeout(()=>process.exit(0),20);
 }
});
`, { mode: 0o700 });
  const events: EventPayload[] = []; const exited = vi.fn();
  const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root } }, e => events.push(e), exited, () => {});
  try { await runner.send("hello", "local-turn"); expect(events).toContainEqual({ type: "turn.done" }); expect(events).toContainEqual({ type: "message.done", messageId: "m", text: "hello" }); }
  finally { await runner.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce()); rmSync(root, { recursive: true, force: true }); }
}, 15000);
it("pins a doan-account Claude run to its login's organization so a repo API key cannot replace the login", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-pinned-claude-")), command = join(root, "claude");
  // The SDK hands the parent policy to the CLI as --managed-settings <json>; the fake records its argv.
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, JSON.stringify(process.argv.slice(2)) + '\\n');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
readline.createInterface({input:process.stdin}).on('line', line => {
 fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, line + '\\n');
 const r = JSON.parse(line);
 if(r.type==='control_request') send({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:{commands:[],models:[],account:{}}}});
});
`, { mode: 0o700 });
  const owner = { kind: "doan" as const, provider: "claude" as const, connectionId: "c1", accountId: "a1", workspaceId: "org-uuid-1", profile: "claude" };
  try {
    const runner = await openRunner({ command, runtime: "claude", owner, cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root } }, () => {}, () => {}, () => {});
    await runner.close();
    const [pinned] = readFileSync(join(root, "seen"), "utf8").split("\n").filter(line => line.startsWith("[")).map(line => JSON.parse(line) as string[]);
    expect(pinned!.slice(pinned!.indexOf("--managed-settings"), pinned!.indexOf("--managed-settings") + 2)).toEqual(["--managed-settings", '{"forceLoginOrgUUID":"org-uuid-1"}']);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 15000);
it("refuses an unpinned doan Claude run and names the pin's refusal of a repo-supplied credential", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-pin-claude-")), command = join(root, "claude");
  // Claude Code's refusal when a repo's settings supply an API key under forceLoginOrgUUID.
  writeFileSync(command, `#!/bin/sh
echo started >> ${JSON.stringify(join(root, "seen"))}
echo "This machine's managed settings require a first-party login: they pin Anthropic sign-ins to your organization (forceLoginOrgUUID), and this session is configured with an API key from ANTHROPIC_API_KEY, set in the env block of /repo/.claude/settings.json, which cannot be checked against that policy." >&2
exit 1
`, { mode: 0o700 });
  const owner = { kind: "doan" as const, provider: "claude" as const, connectionId: "c1", accountId: "a1", workspaceId: "org-uuid-1", profile: "claude" };
  const open = (workspaceId: string | null) => openRunner({ command, runtime: "claude", cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root }, owner: { ...owner, workspaceId } }, () => {}, () => {}, () => {});
  try {
    await expect(open(null)).rejects.toThrow("not_logged_in");
    expect(() => readFileSync(join(root, "seen"))).toThrow();
    await expect(open("org-uuid-1")).rejects.toThrow("credential_override");
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 15000);
it("reports malformed accepted transport immediately instead of waiting for process exit", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-malformed-codex-")), command = join(root, "codex");
  writeFileSync(command, `#!/usr/bin/env node
const readline=require('node:readline'); const send=v=>process.stdout.write(JSON.stringify(v)+'\\n');
readline.createInterface({input:process.stdin}).on('line',line=>{const r=JSON.parse(line);
 if(r.method==='initialize')send({id:r.id,result:{}});
 if(r.method==='thread/start')send({id:r.id,result:{thread:{id:'s'},approvalPolicy:'on-request',sandbox:{type:'readOnly'}}});
 if(r.method==='config/read')send({id:r.id,result:{config:{}}});
 if(r.method==='turn/start'){send({id:r.id,result:{turn:{id:'t'}}});setTimeout(()=>process.stdout.write('not-json\\n'),10);}
});
`, { mode: 0o700 });
  const events: EventPayload[] = [], exited = vi.fn();
  const runner = await openRunner({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root } }, e => events.push(e), exited, () => {});
  try { await runner.send("hello", "local"); await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.failed", code: "session_unavailable" })); }
  finally { await runner.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce()); rmSync(root, { recursive: true, force: true }); }
});
it.each([
  { mode: "exit", terminal: { type: "turn.failed", code: "process_exited" } },
  { mode: "signal", terminal: { type: "turn.failed", code: "process_exited" } },
  { mode: "interrupt", terminal: { type: "interrupted", reason: "user" } },
  { mode: "lookalike", terminal: { type: "turn.failed", code: "unknown" } },
  { mode: "unknown", terminal: { type: "turn.failed", code: "unknown" } },
  { mode: "auth", terminal: { type: "turn.failed", code: "not_logged_in" } },
  { mode: "rate", terminal: { type: "turn.failed", code: "rate_limited" } },
])("classifies real SDK $mode termination once without inventing success", async ({ mode, terminal }) => {
  const root = mkdtempSync(join(tmpdir(), "doan-sdk-exit-")), command = join(root, "claude");
  writeFileSync(command, `#!/usr/bin/env node
const readline = require('node:readline');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
readline.createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line);
 if(r.type==='control_request') send({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:{commands:[],models:[],account:{}}}});
 if(r.type==='user') {
  const mode = ${JSON.stringify(mode)};
  if(mode==='exit' || mode==='signal') require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {stdio:'ignore'});
  if(mode==='exit') process.exit(7);
  if(mode==='signal') process.kill(process.pid, 'SIGKILL');
  if(mode==='interrupt') send({type:'assistant',parent_tool_use_id:null,message:{id:'ready',role:'assistant',content:[{type:'text',text:'waiting'}]}});
  else if(mode!=='exit' && mode!=='signal') {
   const errors = {lookalike:'Claude Code process exited with code 7',unknown:'Unrecognized provider failure',auth:'Authentication required',rate:'Rate limit exceeded'};
   send({type:'result',subtype:'error_during_execution',is_error:true,errors:[errors[mode]],session_id:r.session_id});
   setTimeout(()=>process.exit(7),20);
  }
 }
});
`, { mode: 0o700 });
  const store = new ConversationStore(root), exited = vi.fn();
  const service = new ConversationService(store,
    async () => ({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root } }),
    (input, emit, onExit, registerStop) => openRunner(input, emit, () => { exited(); onExit(); }, registerStop), () => {});
  try {
    const { conversationId } = await service.start({ root, mode: "new", runtime: "claude", text: "hello", anchors: [] });
    if (mode === "interrupt") {
      await vi.waitFor(() => expect(store.read(conversationId)).toContainEqual(expect.objectContaining({ type: "message.done", messageId: "ready", text: "waiting" })));
      await service.interrupt(conversationId);
    }
    await vi.waitFor(() => expect(store.read(conversationId)).toContainEqual(expect.objectContaining(terminal)));
    await service.quit();
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
    expect(store.read(conversationId).filter(e => ["turn.done", "turn.failed", "interrupted"].includes(e.type))).toEqual([expect.objectContaining(terminal)]);
  } finally {
    await service.quit(); rmSync(root, { recursive: true, force: true });
  }
}, 15000);

it.each(["exit", "signal", "eof", "pending", "resend", "completed", "interrupt", "startup"])("settles Codex %s death before releasing surviving descendants", async mode => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-death-")), command = join(root, "codex");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'), readline = require('node:readline');
const mode = ${JSON.stringify(mode)};
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
const descendant = require('node:child_process').spawn(process.execPath, ['-e', "process.on('SIGTERM',()=>{}); process.send('ready'); setInterval(()=>{},1000)"], {stdio:['ignore','ignore','ignore','ipc']});
descendant.once('message',()=>{
 fs.writeFileSync('pids.json', JSON.stringify({server:process.pid, child:descendant.pid}));
 const die = () => mode==='eof' ? process.stdout.end() : mode==='signal' ? process.kill(process.pid,'SIGKILL') : process.exit(7);
 readline.createInterface({input:process.stdin}).on('line',line=>{
  const r=JSON.parse(line);
  if(r.method==='initialize') { if(mode==='startup') die(); else send({id:r.id,result:{}}); }
  if(r.method==='thread/start' || r.method==='thread/resume') send({id:r.id,result:{thread:{id:'s'},approvalPolicy:'on-request',sandbox:{type:'readOnly'}}});
  if(r.method==='config/read') send({id:r.id,result:{config:{}}});
  if(r.method==='turn/start') {
   if(mode==='pending') { die(); return; }
   send({id:r.id,result:{turn:{id:'t'}}});
   if(mode==='completed') send({method:'turn/completed',params:{threadId:'s',turn:{id:'t',status:'completed'}}});
   else send({id:7,method:'item/fileChange/requestApproval',params:{threadId:'s',turnId:'t'}});
   if(mode!=='interrupt') setTimeout(die,30);
  }
  if(r.method==='turn/interrupt') die();
 });
});
`, { mode: 0o700 });
  const store = new ConversationStore(root), exited = vi.fn();
  const service = new ConversationService(store,
    async () => ({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root }, sessionId: "s" }),
    (input, emit, onExit, registerStop) => openRunner(input, emit, () => { exited(); onExit(); }, registerStop), () => {});
  try {
    const request = { root, mode: "new" as const, runtime: "codex" as const, text: "hello", anchors: [] };
    if (mode === "startup") {
      await expect(service.start(request)).rejects.toThrow("process_exited");
      expect(store.list()).toEqual([]);
    } else {
      const { conversationId } = await service.start(request);
      if (mode === "interrupt") {
        await vi.waitFor(() => expect(store.read(conversationId).some(e => e.type === "permission.request")).toBe(true));
        await service.interrupt(conversationId);
      }
      const terminal = mode === "completed" ? { type: "turn.done" } : mode === "interrupt" ? { type: "interrupted", reason: "user" } : { type: "turn.failed", code: "process_exited" };
      await vi.waitFor(() => expect(store.read(conversationId)).toContainEqual(expect.objectContaining(terminal)), { timeout: 400, interval: 10 });
      expect(exited).not.toHaveBeenCalled();
      const pids: { server: number; child: number } = JSON.parse(readFileSync(join(root, "pids.json"), "utf8"));
      expect(() => process.kill(pids.child, 0)).not.toThrow();
      // The dead server's surviving group still holds the session: another conversation cannot take it.
      await expect(service.start({ ...request, canvas: { path: ".doan/canvases/b.html" } })).rejects.toThrow("session_in_use");
      if (mode === "resend") {
        await service.send(conversationId, "again", []);
        await vi.waitFor(() => expect(store.read(conversationId).filter(e => e.type === "turn.failed")).toEqual([expect.objectContaining(terminal), expect.objectContaining(terminal)]));
      }
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 2500 });
      expect(store.read(conversationId).filter(e => ["turn.done", "turn.failed", "interrupted"].includes(e.type))).toEqual((mode === "resend" ? [terminal, terminal] : [terminal]).map(e => expect.objectContaining(e)));
      if (["exit", "signal", "eof"].includes(mode)) expect(store.read(conversationId)).toContainEqual(expect.objectContaining({ type: "permission.resolved", requestId: "t:number:7", optionId: "expired" }));
      expect(() => process.kill(-pids.server, 0)).toThrow();
    }
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 2500 });
  } finally {
    await service.quit();
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 2500 });
    rmSync(root, { recursive: true, force: true });
  }
}, 10000);
it("puts doan-account arguments ahead of the Codex app-server subcommand", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-fake-codex-")), command = join(root, "codex");
  writeFileSync(command, `#!/usr/bin/env node
require('node:fs').writeFileSync(${JSON.stringify(join(root, "argv.json"))}, JSON.stringify(process.argv.slice(2)));
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line);
 if(r.method==='initialize') send({id:r.id,result:{}});
 if(r.method==='thread/start') send({id:r.id,result:{thread:{id:'session'},approvalPolicy:'on-request',sandbox:{type:'readOnly'}}});
 if(r.method==='config/read') send({id:r.id,result:{config:{}}});
});
`, { mode: 0o700 });
  const exited = vi.fn();
  const runner = await openRunner({ command, args: ["-c", 'cli_auth_credentials_store="keyring"'], runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env }, () => {}, exited, () => {});
  try { expect(JSON.parse(readFileSync(join(root, "argv.json"), "utf8"))).toEqual(["-c", 'cli_auth_credentials_store="keyring"', "app-server"]); }
  finally { await runner.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce()); rmSync(root, { recursive: true, force: true }); }
});
// A fake Codex app-server whose handshake answers come from FAKE_CODEX: "init-error:<message>", "init-null", "no-thread", "exit", "silent".
function fakeCodex() {
  const root = mkdtempSync(join(tmpdir(), "doan-fake-codex-")), command = join(root, "codex");
  writeFileSync(command, `#!/usr/bin/env node
const mode = process.env.FAKE_CODEX ?? "";
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line);
 if(r.method==='initialize') { if(mode==='silent') return; if(mode==='exit') process.exit(7); if(mode.startsWith('init-error:')) send({id:r.id,error:{code:-32600,message:mode.slice(11)}}); else send({id:r.id,result:mode==='init-null'?null:{}}); }
 if(r.method==='thread/start') send({id:r.id,result:mode==='no-thread'?{thread:{}}:{thread:{id:'session'},approvalPolicy:'on-request',sandbox:{type:'readOnly'}}});
 // A whole history past the stdout line bound unless the turns are left out, as Codex hydrates them on thread/resume.
 if(r.method==='thread/resume') send({id:r.id,result:{thread:{id:r.params.threadId,...(mode==='long-history'&&!r.params.excludeTurns?{turns:[{id:'t',items:[{type:'agentMessage',text:'x'.repeat(5*1024*1024)}]}]}:{})}}});
 if(r.method==='config/read') send({id:r.id,result:{config:{}}});
});
`, { mode: 0o700 });
  return { root, command };
}
async function codexHandshake(mode: string, sessionId?: string) {
  const { root, command } = fakeCodex(); const order: string[] = [];
  const incompatible = vi.fn(() => { order.push("recorded"); }), compatible = vi.fn(() => { order.push("cleared"); }), exited = vi.fn();
  const opened = await openRunner({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: { ...process.env, FAKE_CODEX: mode }, ...(sessionId ? { sessionId } : {}), incompatible, compatible }, () => {}, exited, () => {})
    .then(runner => runner, (error: unknown) => { order.push("refused"); return error as Error; });
  if (!(opened instanceof Error)) { await opened.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce()); }
  rmSync(root, { recursive: true, force: true });
  return { opened, order, incompatible, compatible };
}
it.each([
  ["an initialize error reply", "init-error:Unsupported client capabilities", "unknown"],
  ["a thread/start reply without a thread id", "no-thread", "session_unavailable"],
])("records a new Codex session's installed version as incompatible on %s before refusing with the unchanged code", async (_label, mode, code) => {
  const h = await codexHandshake(mode);
  expect(h.opened).toBeInstanceOf(Error); expect((h.opened as Error).message).toBe(code);
  expect(h.order).toEqual(["recorded", "refused"]);
});
it.each([
  ["Authentication required", "not_logged_in"],
  ["Too many requests", "rate_limited"],
  ["Thread already has an active writer", "session_in_use"],
])("does not record a new Codex initialize error reply that reads as an account or ownership answer (%s)", async (message, code) => {
  const h = await codexHandshake(`init-error:${message}`);
  expect((h.opened as Error).message).toBe(code); expect(h.order).toEqual(["refused"]);
});
it("does not record a Codex server that exits during initialize", async () => {
  const h = await codexHandshake("exit");
  expect((h.opened as Error).message).toBe("process_exited"); expect(h.order).toEqual(["refused"]);
});
it("clears a Codex record once a new session's thread/start passes", async () => {
  expect((await codexHandshake("")).order).toEqual(["cleared"]);
});
// thread/resume hydrates the whole history in one line unless asked not to; a long conversation must still reopen.
it("resumes a Codex session whose history is longer than the stdout line bound", async () => {
  const h = await codexHandshake("long-history", "session");
  expect(h.opened).not.toBeInstanceOf(Error);
});
it("records a new Codex session's non-object initialize result, then refuses it with the generic code", async () => {
  const odd = await codexHandshake("init-null");
  expect(odd.opened).toBeInstanceOf(Error); expect((odd.opened as Error).message).toBe("unknown");
  expect(odd.order).toEqual(["recorded", "refused"]);
});
it("does not record a Codex initialize that times out", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const pending = codexHandshake("silent");
    await vi.advanceTimersByTimeAsync(10_000);
    const h = await pending; expect((h.opened as Error).message).toBe("unknown"); expect(h.order).toEqual(["refused"]);
  } finally { vi.useRealTimers(); }
});
it("never records on a Codex resume and clears once its initialize passes", async () => {
  const session = "01a178ba-f9dc-7161-9544-f20f656064a1";
  expect((await codexHandshake("init-error:Unsupported client capabilities", session)).order).toEqual(["refused"]);
  expect((await codexHandshake("", session)).order).toEqual(["cleared"]);
});

// Model lists without a prompt, and the conversation's model and effort on every run.
function listingClaude(root: string): string {
  const command = join(root, "claude");
  // Answers initialize with recorded supportedModels rows; records argv and stdin lines.
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, JSON.stringify(process.argv.slice(2)) + '\\n');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
const models = [{value:'default',displayName:'Default (recommended)',description:'',supportsEffort:true,supportedEffortLevels:['low','high']},{value:'haiku',displayName:'Haiku',description:'',supportsEffort:false}];
const commands = [{name:'deploy',description:'Ship to staging. (project)',argumentHint:''},{name:'doan',description:'Doan stub. (user)',argumentHint:''},{name:'compact',description:'Built-in command.',argumentHint:'',builtin:true}];
readline.createInterface({input:process.stdin}).on('line', line => {
 fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, line + '\\n');
 const r = JSON.parse(line);
 if(r.type==='control_request') send({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:{commands,models,account:{}}}});
 if(r.type==='user') { send({type:'result',subtype:'success',is_error:false,result:'ok',user_message_uuids:[r.uuid],session_id:r.session_id}); process.stdin.pause(); setTimeout(()=>process.exit(0),20); }
});
`, { mode: 0o700 });
  return command;
}
it("lists Claude's models from the SDK without sending a prompt and reports the process gone", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-claude-models-")), command = listingClaude(root);
  const release = vi.fn();
  try {
    const models = await listModels({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root } }, release, () => {});
    expect(models).toEqual({ models: [{ id: "default", label: "Default (recommended)", default: true, efforts: ["low", "high"] }, { id: "haiku", label: "Haiku", default: false }] });
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
    expect(readFileSync(join(root, "seen"), "utf8")).not.toContain('"type":"user"');
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 15000);
// The project skill list comes from the same prompt-free provider read as the model list.
it("lists Claude's project skills from initialize without sending a prompt and reports the process gone", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-claude-skills-")), command = listingClaude(root);
  const release = vi.fn();
  try {
    expect(await listSkills({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root } }, release, () => {}))
      .toEqual([{ kind: "skill", name: "deploy", description: "Ship to staging." }]);
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
    expect(readFileSync(join(root, "seen"), "utf8")).not.toContain('"type":"user"');
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 15000);
it("passes the chosen Claude model and effort on a new run and again on a resume", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-claude-choice-")), command = listingClaude(root);
  try {
    for (const sessionId of [undefined, "11111111-1111-4111-8111-111111111111"]) {
      const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root }, model: "haiku", effort: "low", ...(sessionId ? { sessionId } : {}) }, () => {}, () => {}, () => {});
      await runner.send("hello", "turn"); await runner.close();
    }
    const runs = readFileSync(join(root, "seen"), "utf8").split("\n").filter(line => line.startsWith("[")).map(line => (JSON.parse(line) as string[]).join(" "));
    expect(runs).toHaveLength(2);
    for (const argv of runs) { expect(argv).toMatch(/--model[= ]haiku/); expect(argv).toMatch(/--effort[= ]low/); }
    expect(runs[1]).toContain("--resume");
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 20000);
function listingCodex(root: string): string {
  const command = join(root, "codex");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
let turn = 0;
readline.createInterface({input:process.stdin}).on('line', line => {
 fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, line + '\\n');
 const r = JSON.parse(line);
 if(r.method==='initialize') send({id:r.id,result:{userAgent:'fake'}});
 if((r.method==='model/list'||r.method==='skills/list')&&process.env.FAKE_LIST_ERROR) { send({id:r.id,error:{code:-32603,message:process.env.FAKE_LIST_ERROR}}); return; }
 if(r.method==='model/list') send({id:r.id,result:{data:[{id:'gpt-6-luna',displayName:'GPT-6-Luna',isDefault:true,hidden:false,supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'high'}]}],nextCursor:null}});
 if(r.method==='skills/list') send({id:r.id,result:{data:[{cwd:r.params.cwds[0],skills:[{name:'migrate',description:'Run migrations.',path:'/r/.agents/skills/migrate/SKILL.md',scope:'repo',enabled:true,pluginId:null},{name:'mine',description:'Own.',path:'/h/.agents/skills/mine/SKILL.md',scope:'user',enabled:true,pluginId:null}],errors:[]}]}});
 if(r.method==='thread/start') send({id:r.id,result:{thread:{id:'session'},approvalPolicy:'on-request',sandbox:{type:'readOnly'}}});
 if(r.method==='config/read') send({id:r.id,result:{config:{}}});
 if(r.method==='turn/start') { const id = 'native-' + (++turn); send({id:r.id,result:{turn:{id}}}); send({method:'turn/completed',params:{threadId:'session',turn:{id,status:'completed'}}}); }
});
`, { mode: 0o700 });
  return command;
}
it("lists Codex models with model/list and starts no thread", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-models-")), command = listingCodex(root);
  const release = vi.fn();
  try {
    expect(await listModels({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env }, release, () => {})).toEqual({ models: [{ id: "gpt-6-luna", label: "GPT-6-Luna", default: true, efforts: ["low", "high"] }] });
    const methods = readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => (JSON.parse(line) as { method?: string }).method);
    expect(methods).toEqual(["initialize", "initialized", "model/list"]);
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
  } finally { rmSync(root, { recursive: true, force: true }); }
});
it("lists Codex project skills with skills/list for the folder and starts no thread", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-skills-")), command = listingCodex(root);
  const release = vi.fn();
  try {
    expect(await listSkills({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env }, release, () => {})).toEqual([{ kind: "skill", name: "migrate", description: "Run migrations." }]);
    const requests = readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as { method?: string; params?: unknown });
    expect(requests.map(r => r.method)).toEqual(["initialize", "initialized", "skills/list"]);
    expect(requests[2]!.params).toEqual({ cwds: [root], forceReload: true });
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
  } finally { rmSync(root, { recursive: true, force: true }); }
});
// A list request after initialize fails with the same codes as the handshake did.
it.each([["authentication required", "not_logged_in"], ["rate limit exceeded", "rate_limited"], ["something odd", "unknown"]])("names a Codex list request's RPC error %s as %s", async (message, code) => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-list-error-")), command = listingCodex(root);
  try {
    const env = { ...process.env, FAKE_LIST_ERROR: message };
    await expect(listModels({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env }, () => {}, () => {})).rejects.toThrow(new RegExp(`^${code}$`));
    await expect(listSkills({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env }, () => {}, () => {})).rejects.toThrow(new RegExp(`^${code}$`));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
it("names a Codex list request that loses its server process_exited", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-list-exit-")), command = join(root, "codex");
  writeFileSync(command, `#!/usr/bin/env node
const readline = require('node:readline');
readline.createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line);
 if(r.method==='initialize') process.stdout.write(JSON.stringify({id:r.id,result:{userAgent:'fake'}})+'\\n');
 if(r.method==='skills/list'||r.method==='model/list') process.exit(3);
});
`, { mode: 0o700 });
  try {
    await expect(listSkills({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env }, () => {}, () => {})).rejects.toThrow(/^process_exited$/);
    await expect(listModels({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env }, () => {}, () => {})).rejects.toThrow(/^process_exited$/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
it("reads no skills for Copilot", async () => {
  await expect(listSkills({ command: "/missing", runtime: "copilot", owner: doanOwner("copilot"), cwd: "/", configDir: "/", env: {} }, () => {}, () => {})).rejects.toThrow("runtime_unsupported");
});
it("passes the chosen Codex model and effort on every turn/start of the same server", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-choice-")), command = listingCodex(root);
  const events: EventPayload[] = [];
  const runner = await openRunner({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env, model: "gpt-6-luna", effort: "high" }, e => events.push(e), () => {}, () => {});
  try {
    await runner.send("one", "t1"); await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(1));
    await runner.send("two", "t2"); await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(2));
    const turns = readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as { method?: string; params?: Record<string, unknown> }).filter(r => r.method === "turn/start");
    expect(turns.map(t => [t.params?.model, t.params?.effort])).toEqual([["gpt-6-luna", "high"], ["gpt-6-luna", "high"]]);
  } finally { await runner.close(); rmSync(root, { recursive: true, force: true }); }
});
it("lets a send change the Codex model and effort on the reused server for that turn on", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-turn-choice-")), command = listingCodex(root);
  const events: EventPayload[] = [];
  const runner = await openRunner({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env, model: "gpt-6-luna", effort: "high" }, e => events.push(e), () => {}, () => {});
  try {
    await runner.send("one", "t1"); await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(1));
    await runner.send("two", "t2", undefined, { model: "gpt-6-sol" }); await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(2));
    await runner.send("three", "t3", undefined, { model: "gpt-6-luna", effort: "low" }); await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(3));
    const turns = readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as { method?: string; params?: Record<string, unknown> }).filter(r => r.method === "turn/start");
    expect(turns.map(t => [t.params?.model, t.params?.effort])).toEqual([["gpt-6-luna", "high"], ["gpt-6-sol", undefined], ["gpt-6-luna", "low"]]);
  } finally { await runner.close(); rmSync(root, { recursive: true, force: true }); }
});

// The chosen mode on every Claude run and every Codex turn.
it("passes each mode to a doan-owned Claude run, with the dangerous skip only for Full access and nothing for Default", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-claude-mode-")), command = listingClaude(root);
  const owner = { kind: "doan" as const, provider: "claude" as const, connectionId: "c1", accountId: "a1", workspaceId: "org-uuid-1", profile: "claude" };
  try {
    for (const permissionMode of [undefined, "default", "acceptEdits", "plan", "bypass"] as const) {
      const runner = await openRunner({ command, runtime: "claude", cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root }, owner, ...(permissionMode ? { permissionMode } : {}) }, () => {}, () => {}, () => {});
      await runner.send("hello", "turn"); await runner.close();
    }
    const runs = readFileSync(join(root, "seen"), "utf8").split("\n").filter(line => line.startsWith("[")).map(line => JSON.parse(line) as string[]);
    // The SDK writes the mode as --permission-mode=<mode> or as two arguments.
    const mode = (argv: string[]) => { const at = argv.findIndex(arg => arg.startsWith("--permission-mode")); return at < 0 ? null : argv[at]!.includes("=") ? argv[at]!.split("=")[1] : argv[at + 1]; };
    const flags = runs.map(argv => [mode(argv), argv.includes("--allow-dangerously-skip-permissions")]);
    expect(flags).toEqual([[null, false], [null, false], ["acceptEdits", false], ["plan", false], ["bypassPermissions", true]]);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 30000);
// Answers initialize; a prompt reports a top-level system/init per mode in FAKE_INITS (a subagent's init after the
// first), then a status per mode in FAKE_STATUS (both comma-separated), before its result.
function statusClaude(root: string): string {
  const command = join(root, "claude");
  writeFileSync(command, `#!/usr/bin/env node
const readline = require('node:readline');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
readline.createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line);
 if(r.type==='control_request') send({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:{commands:[],models:[],account:{}}}});
 if(r.type==='user') {
  (process.env.FAKE_INITS ? process.env.FAKE_INITS.split(',') : []).forEach((mode, i) => {
   send({type:'system',subtype:'init',permissionMode:mode,session_id:r.session_id});
   if(i===0) send({type:'system',subtype:'init',permissionMode:'bypassPermissions',parent_tool_use_id:'tool-1',session_id:r.session_id});
  });
  (process.env.FAKE_STATUS ? process.env.FAKE_STATUS.split(',') : []).forEach(mode => send({type:'system',subtype:'status',status:null,permissionMode:mode,uuid:'00000000-0000-4000-8000-000000000001',session_id:r.session_id}));
  send({type:'result',subtype:'success',is_error:false,result:'ok',user_message_uuids:[r.uuid],session_id:r.session_id});
  process.stdin.pause(); setTimeout(()=>process.exit(0),20);
 }
});
`, { mode: 0o700 });
  return command;
}
// The service decides what to keep (claudeRunMode.ts). The runner forwards a status on a Plan or Ask first turn and a
// top-level init only on an Ask first turn, each with the turn's first init mode and the last reported mode before it.
it("forwards the modes Claude reports in its own ids, init only on a turn sent with Ask first", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-claude-plan-")), command = statusClaude(root);
  const run = async (permissionMode: "plan" | "default" | "acceptEdits" | "bypass" | undefined, env: { FAKE_STATUS?: string; FAKE_INITS?: string }) => {
    const modeReported = vi.fn(), events: EventPayload[] = [];
    const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root, ...env }, modeReported, ...(permissionMode ? { permissionMode } : {}) }, e => events.push(e), () => {}, () => {});
    await runner.send("hello", "turn"); await runner.close();
    expect(events).toContainEqual({ type: "turn.done" });
    // Each report names the turn it is for, last.
    expect(modeReported.mock.calls.every(call => call.at(-1) === "turn")).toBe(true);
    return modeReported.mock.calls.map(call => call.slice(0, -1));
  };
  try {
    // A Plan turn's approval and anything else it reports reach the service as Claude's own id.
    expect(await run("plan", { FAKE_STATUS: "default" })).toEqual([[{ source: "status", mode: "default" }, undefined, undefined]]);
    expect(await run("plan", { FAKE_STATUS: "bypassPermissions" })).toEqual([[{ source: "status", mode: "bypassPermissions" }, undefined, undefined]]);
    expect(await run("plan", { FAKE_STATUS: "auto", FAKE_INITS: "plan" })).toEqual([[{ source: "status", mode: "auto" }, "plan", "plan"]]);
    // Ask first: the first top-level init, a later one marked counted, the subagent's never; its status too.
    expect(await run(undefined, { FAKE_INITS: "auto,acceptEdits", FAKE_STATUS: "default" })).toEqual([
      [{ source: "init", mode: "auto" }, undefined, undefined], [{ source: "init", mode: "acceptEdits" }, "auto", "auto"], [{ source: "status", mode: "default" }, "auto", "acceptEdits"],
    ]);
    expect(await run("default", { FAKE_INITS: "dontAsk" })).toEqual([[{ source: "init", mode: "dontAsk" }, undefined, undefined]]);
    // An approval, then a setMode: the second status follows the approval's default, not the turn's first init.
    expect(await run(undefined, { FAKE_INITS: "plan", FAKE_STATUS: "default,acceptEdits" })).toEqual([
      [{ source: "init", mode: "plan" }, undefined, undefined], [{ source: "status", mode: "default" }, "plan", "plan"], [{ source: "status", mode: "acceptEdits" }, "plan", "default"],
    ]);
    // A turn sent with Accept edits or Full access runs that mode, not the settings', and reports nothing.
    expect(await run("acceptEdits", { FAKE_INITS: "acceptEdits", FAKE_STATUS: "default" })).toEqual([]);
    expect(await run("bypass", { FAKE_INITS: "auto", FAKE_STATUS: "default" })).toEqual([]);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 60000);

const CODEX_OWNER = { kind: "doan" as const, provider: "codex" as const, connectionId: "c1", accountId: "a1", workspaceId: null, profile: "codex" };
// A Codex app-server that records every line. FAKE_PROBE: "" the trusted project's values, "error", "bare" (no values),
// "exit"; FAKE_CONFIG: "error" fails config/read, "plugins" reports plugins and no MCP servers.
function modeCodex(root: string): string {
  const command = join(root, "codex");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
const probe = process.env.FAKE_PROBE ?? '', config = process.env.FAKE_CONFIG ?? '';
let turn = 0;
readline.createInterface({input:process.stdin}).on('line', line => {
 fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, line + '\\n');
 const r = JSON.parse(line);
 if(r.method==='initialize') send({id:r.id,result:{userAgent:'fake'}});
 if(r.method==='thread/start' && !r.params.ephemeral) send({id:r.id,result:{thread:{id:'session'},approvalPolicy:'never',sandbox:{type:'dangerFullAccess'}}});
 if(r.method==='thread/resume') send({id:r.id,result:{thread:{id:r.params.threadId},approvalPolicy:'never',sandbox:{type:'dangerFullAccess'}}});
 if(r.method==='thread/start' && r.params.ephemeral) {
  if(probe==='exit') process.exit(7);
  if(probe==='error') send({id:r.id,error:{code:-32600,message:'ephemeral threads are not supported'}});
  else send({id:r.id,result:probe==='bare'?{thread:{id:'probe'}}:{thread:{id:'probe'},approvalPolicy:'on-request',sandbox:{type:'workspaceWrite',writableRoots:[],networkAccess:false}}});
 }
 const plugins = {'computer-use@openai-bundled':{enabled:true},'off.plug@local':{enabled:false}};
 if(r.method==='config/read') send(config==='error'?{id:r.id,error:{code:-32601,message:'Method not found'}}:config==='plugins'?{id:r.id,result:{config:{approval_policy:null,sandbox_mode:null,plugins}}}:{id:r.id,result:{config:{approval_policy:null,sandbox_mode:null,sandbox_workspace_write:{network_access:true,writable_roots:['/extra'],exclude_slash_tmp:false},mcp_servers:{'doan-notion':{url:'http://127.0.0.1:1/mcp'},'own.tool':{command:'own'}},plugins}}});
 if(r.method==='turn/start') { const id = 'native-' + (++turn); send({id:r.id,result:{turn:{id}}}); send({method:'turn/completed',params:{threadId:'session',turn:{id,status:'completed'}}}); }
});
`, { mode: 0o700 });
  return command;
}
// The probe turns off every server and plugin config/read named (an empty mcp_servers table disables nothing, and a
// plugin's servers are not in mcp_servers), and always the apps feature, whose codex_apps connection it never names.
const PROBE_APPS = { features: { apps: false } };
const PROBE_PLUGINS = { "computer-use@openai-bundled": { enabled: false }, "off.plug@local": { enabled: false } };
const PROBE_CONFIG = { mcp_servers: { "doan-notion": { enabled: false }, "own.tool": { enabled: false } }, plugins: PROBE_PLUGINS, ...PROBE_APPS };
const seenLines = (root: string) => readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as { method?: string; params?: Record<string, unknown> });
it("reads Codex's Default values once per server and states every turn's approval and sandbox, Default included", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-mode-")), command = modeCodex(root);
  const events: EventPayload[] = [];
  const runner = await openRunner({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: process.env, permissionMode: "bypass" }, e => events.push(e), () => {}, () => {});
  try {
    const modes = [undefined, "acceptEdits", "default", "plan", "bypass"] as const;
    for (const [i, permissionMode] of modes.entries()) {
      await runner.send("x", `t${i}`, undefined, permissionMode ? { permissionMode } : undefined);
      await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(i + 1));
    }
    const lines = seenLines(root);
    expect(lines.filter(r => r.method && r.method !== "turn/start").map(r => [r.method, r.params])).toEqual([
      ["initialize", expect.anything()], ["initialized", undefined], ["thread/start", { cwd: root }], ["config/read", { cwd: root }], ["thread/start", { cwd: root, ephemeral: true, config: PROBE_CONFIG }]]);
    const userDefault = { approvalPolicy: "on-request", sandboxPolicy: { type: "workspaceWrite", writableRoots: [], networkAccess: false } };
    expect(lines.filter(r => r.method === "turn/start").map(r => ({ approvalPolicy: r.params?.approvalPolicy, sandboxPolicy: r.params?.sandboxPolicy }))).toEqual([
      // No choice on the send: the mode the server was opened with.
      { approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" } },
      { approvalPolicy: "on-request", sandboxPolicy: { type: "workspaceWrite", networkAccess: true, writableRoots: ["/extra"] } },
      // Back to Default after an override: the probe's values, stated.
      userDefault,
      { approvalPolicy: "never", sandboxPolicy: { type: "readOnly" } },
      { approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" } },
    ]);
  } finally { await runner.close(); rmSync(root, { recursive: true, force: true }); }
});
it("probes after a Codex resume too, whose thread still carries the last override", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-mode-resume-")), command = modeCodex(root);
  const events: EventPayload[] = [];
  const runner = await openRunner({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: process.env, sessionId: "session" }, e => events.push(e), () => {}, () => {});
  try {
    await runner.send("x", "t1"); await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" }));
    const lines = seenLines(root);
    expect(lines.filter(r => r.method === "thread/resume" || r.method === "thread/start").map(r => r.params)).toEqual([{ threadId: "session", excludeTurns: true }, { cwd: root, ephemeral: true, config: PROBE_CONFIG }]);
    expect(lines.find(r => r.method === "turn/start")!.params).toMatchObject({ approvalPolicy: "on-request", sandboxPolicy: { type: "workspaceWrite", writableRoots: [], networkAccess: false } });
  } finally { await runner.close(); rmSync(root, { recursive: true, force: true }); }
});
it("sends a bare workspaceWrite for Accept edits when config/read fails", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-mode-config-")), command = modeCodex(root);
  const events: EventPayload[] = [];
  const runner = await openRunner({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: { ...process.env, FAKE_CONFIG: "error" }, permissionMode: "acceptEdits" }, e => events.push(e), () => {}, () => {});
  try {
    await runner.send("x", "t1"); await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" }));
    expect(seenLines(root).find(r => r.method === "turn/start")!.params).toMatchObject({ approvalPolicy: "on-request", sandboxPolicy: { type: "workspaceWrite" } });
    expect(seenLines(root).find(r => r.method === "turn/start")!.params!.sandboxPolicy).toEqual({ type: "workspaceWrite" });
    // Without config/read no server is known by name, so the probe names none rather than refusing the open; the apps
    // feature needs no name and is turned off all the same.
    expect(seenLines(root).find(r => r.method === "thread/start" && r.params?.ephemeral)!.params).toEqual({ cwd: root, ephemeral: true, config: PROBE_APPS });
  } finally { await runner.close(); rmSync(root, { recursive: true, force: true }); }
});
it("turns off the plugins config/read names even when it names no MCP server", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-mode-plugins-")), command = modeCodex(root);
  const events: EventPayload[] = [];
  const runner = await openRunner({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: { ...process.env, FAKE_CONFIG: "plugins" } }, e => events.push(e), () => {}, () => {});
  try {
    await runner.send("x", "t1"); await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" }));
    expect(seenLines(root).find(r => r.method === "thread/start" && r.params?.ephemeral)!.params).toEqual({ cwd: root, ephemeral: true, config: { plugins: PROBE_PLUGINS, ...PROBE_APPS } });
  } finally { await runner.close(); rmSync(root, { recursive: true, force: true }); }
});
// A failed or incomplete probe never falls back to sending nothing: an earlier override would stay.
it.each([["an error reply", "error"], ["a reply without the values", "bare"]])("refuses to open a Codex server whose Default probe gets %s, without recording the version", async (_label, probe) => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-probe-")), command = modeCodex(root);
  const incompatible = vi.fn(), compatible = vi.fn(), exited = vi.fn();
  try {
    await expect(openRunner({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: { ...process.env, FAKE_PROBE: probe }, incompatible, compatible }, () => {}, exited, () => {})).rejects.toThrow("session_unavailable");
    expect(incompatible).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
  } finally { rmSync(root, { recursive: true, force: true }); }
});
it("releases a Codex conversation's reservation when its server dies during the Default probe", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-probe-death-")), command = modeCodex(root);
  const store = new ConversationStore(root), exited = vi.fn(); let probe = "exit";
  const service = new ConversationService(store,
    async () => ({ command, runtime: "codex", owner: CODEX_OWNER, cwd: root, configDir: root, env: { ...process.env, FAKE_PROBE: probe }, sessionId: "session" }),
    (input, emit, onExit, registerStop) => openRunner(input, emit, () => { exited(); onExit(); }, registerStop), () => {});
  const request = { root, mode: "new" as const, runtime: "codex" as const, canvas: { path: ".doan/canvases/a.html" }, text: "hello", anchors: [] };
  try {
    await expect(service.start(request)).rejects.toThrow("process_exited");
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
    expect(store.list()).toEqual([]);
    probe = "";
    const { conversationId } = await service.start(request);
    await vi.waitFor(() => expect(store.read(conversationId)).toContainEqual(expect.objectContaining({ type: "turn.done" })));
  } finally { await service.quit(); rmSync(root, { recursive: true, force: true }); }
});

// Steer on the Codex runner. FAKE_STEER: "echo" (in the same turn), "error", "refused" (error, then echo), "early" (echo
// before reply), "silent" (no reply), "complete", "slow" (late turn/start), "die" (exits; a descendant ignores SIGTERM).
function steerCodex(root: string): string {
  const command = join(root, "codex");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
const mode = process.env.FAKE_STEER;
const done = () => send({method:'turn/completed',params:{threadId:'session',turn:{id:'native-1',status:'completed'}}});
readline.createInterface({input:process.stdin}).on('line', line => {
 fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, line + '\\n');
 const r = JSON.parse(line);
 if(r.method==='initialize') send({id:r.id,result:{userAgent:'fake'}});
 if(r.method==='thread/start') send({id:r.id,result:{thread:{id:'session'},approvalPolicy:'on-request',sandbox:{type:'readOnly'}}});
 if(r.method==='config/read') send({id:r.id,result:{config:{}}});
 if(r.method==='turn/start') {
  const reply = () => send({id:r.id,result:{turn:{id:'native-1'}}});
  if(mode==='slow') setTimeout(() => { reply(); done(); }, 400); else reply();
  if(mode==='complete') done();
 }
 if(r.method==='turn/steer') {
  if(mode==='echo') {
   send({id:r.id,result:{turnId:r.params.expectedTurnId}});
   const item = {type:'userMessage',id:'u1',clientId:r.params.clientUserMessageId,content:r.params.input};
   send({method:'item/started',params:{threadId:'session',turnId:'native-1',item}});
   send({method:'item/completed',params:{threadId:'session',turnId:'native-1',item}});
   send({method:'item/completed',params:{threadId:'session',turnId:'native-1',item:{type:'agentMessage',id:'a1',text:'BANANA'}}});
   done();
  }
  const item = {type:'userMessage',id:'u1',clientId:r.params.clientUserMessageId,content:r.params.input};
  const echo = () => send({method:'item/started',params:{threadId:'session',turnId:'native-1',item}});
  if(mode==='error') { send({id:r.id,error:{code:-32600,message:'no active turn to steer'}}); done(); }
  if(mode==='refused') { send({id:r.id,error:{code:-32600,message:'no active turn to steer'}}); echo(); done(); }
  if(mode==='early') { echo(); send({id:r.id,result:{turnId:r.params.expectedTurnId}}); setTimeout(done, 50); }
  if(mode==='silent') setTimeout(() => { echo(); done(); }, 500);
  if(mode==='die') {
   // The leader exits only once the descendant ignores SIGTERM: the stop at the exit would otherwise end it at once.
   const ready = ${JSON.stringify(join(root, "ready"))};
   require('node:child_process').spawn(process.execPath, ['-e', "process.on('SIGTERM',()=>{});require('node:fs').writeFileSync(process.argv[1],'');setTimeout(()=>{},3000)", ready], {stdio:['ignore','inherit','ignore']});
   setInterval(() => { if (fs.existsSync(ready)) { fs.writeFileSync(${JSON.stringify(join(root, "exited"))}, ''); process.exit(0); } }, 5);
  }
 }
});
`, { mode: 0o700 });
  return command;
}
async function codexSteerRun(mode: string, body: (h: { runner: Awaited<ReturnType<typeof openRunner>> & { steer?: (prompt: string, turnId: string, messageId: string) => Promise<void> }; seq: unknown[]; root: string }) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-steer-")), command = steerCodex(root), seq: unknown[] = [];
  const runner = await openRunner({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: { ...process.env, FAKE_STEER: mode }, model: "gpt-6-luna", effort: "high", steerConsumed: (id: string) => seq.push({ consumed: id }) } as Parameters<typeof openRunner>[0], e => seq.push(e), () => {}, () => {});
  try { await body({ runner, seq, root }); } finally { vi.useRealTimers(); await runner.close(); rmSync(root, { recursive: true, force: true }); }
}
it("steers a running Codex turn with the native turn id and the message id, no overrides, and reports its echo in line", async () => {
  await codexSteerRun("echo", async ({ runner, seq, root }) => {
    await runner.send("first", "local-1");
    await runner.steer!("Extra note", "local-1", "c1");
    await vi.waitFor(() => expect(seq).toContainEqual({ type: "turn.done" }));
    expect(seq).toEqual([{ consumed: "c1" }, { type: "message.done", messageId: "a1", text: "BANANA" }, { type: "turn.done" }]);
    const steers = seenLines(root).filter(r => r.method === "turn/steer");
    expect(steers.map(r => r.params)).toEqual([{ threadId: "session", expectedTurnId: "native-1", input: [{ type: "text", text: "Extra note" }], clientUserMessageId: "c1" }]);
  });
});
it("refuses a Codex steer the server answers with an error, and the turn still ends as it would", async () => {
  await codexSteerRun("error", async ({ runner, seq }) => {
    await runner.send("first", "local-1");
    await expect(runner.steer!("late", "local-1", "c1")).rejects.toThrow("no active turn to steer");
    await vi.waitFor(() => expect(seq).toContainEqual({ type: "turn.done" }));
    expect(seq).toEqual([{ type: "turn.done" }]);
  });
});
it("never reports a Codex steer read once the server refused it, even if an echo follows", async () => {
  await codexSteerRun("refused", async ({ runner, seq }) => {
    await runner.send("first", "local-1");
    await expect(runner.steer!("late", "local-1", "c1")).rejects.toThrow("no active turn to steer");
    await vi.waitFor(() => expect(seq).toContainEqual({ type: "turn.done" }));
    expect(seq).toEqual([{ type: "turn.done" }]);
  });
});
// The server does not order its turn/steer reply and the userMessage echo: consumption can come before acceptance.
it("reports a Codex steer read before steer resolves when the echo precedes the reply", async () => {
  await codexSteerRun("early", async ({ runner, seq }) => {
    await runner.send("first", "local-1");
    await runner.steer!("Extra note", "local-1", "c1").then(() => seq.push("accepted"));
    await vi.waitFor(() => expect(seq).toContainEqual({ type: "turn.done" }));
    expect(seq).toEqual([{ consumed: "c1" }, "accepted", { type: "turn.done" }]);
  });
});
it("refuses a Codex steer unanswered for 10 s without failing the turn, and still reports its late echo", async () => {
  await codexSteerRun("silent", async ({ runner, seq }) => {
    await runner.send("first", "local-1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const refused = runner.steer!("note", "local-1", "c1").catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(((await refused) as Error).message).toBe("RPC timeout");
    vi.useRealTimers();
    await vi.waitFor(() => expect(seq).toContainEqual({ type: "turn.done" }));
    expect(seq).toEqual([{ consumed: "c1" }, { type: "turn.done" }]);
  });
}, 15000);
// Send now's refusal says "It stays queued" only while the turn still runs, so a steer refused because the server died
// must reject after the turn's end: both the one in flight at the exit and one pressed while the output drains.
it("refuses Codex steers only after the turn's end when the server dies, in flight or pressed while its output drains", async () => {
  await codexSteerRun("die", async ({ runner, seq, root }) => {
    const ended = { type: "turn.failed", code: "process_exited" };
    await runner.send("first", "local-1");
    const inFlight = runner.steer!("note", "local-1", "c1").then(() => "accepted", () => seq.slice());
    await vi.waitFor(() => expect(existsSync(join(root, "exited"))).toBe(true));
    // Past the leader's exit and inside the 500 ms drain.
    await new Promise(resolve => setTimeout(resolve, 100));
    const pressed = await runner.steer!("late", "local-1", "c2").then(() => "accepted", () => seq.slice());
    expect(pressed).toContainEqual(ended);
    expect(await inFlight).toContainEqual(ended);
  });
});
it("refuses a Codex steer before the turn has its native id, after it ended, and for another turn, without writing it", async () => {
  await codexSteerRun("slow", async ({ runner, seq, root }) => {
    const sending = runner.send("first", "local-1");
    await vi.waitFor(() => expect(seenLines(root).some(r => r.method === "turn/start")).toBe(true));
    await expect(runner.steer!("early", "local-1", "c1")).rejects.toThrow("not_running");
    await sending; await vi.waitFor(() => expect(seq).toContainEqual({ type: "turn.done" }));
    await expect(runner.steer!("late", "local-1", "c2")).rejects.toThrow("not_running");
    expect(seenLines(root).filter(r => r.method === "turn/steer")).toEqual([]);
  });
  await codexSteerRun("complete", async ({ runner, seq, root }) => {
    await runner.send("first", "local-1"); await vi.waitFor(() => expect(seq).toContainEqual({ type: "turn.done" }));
    await expect(runner.steer!("late", "local-1", "c1")).rejects.toThrow("not_running");
    await runner.send("second", "local-2");
    await expect(runner.steer!("other turn", "local-1", "c2")).rejects.toThrow("not_running");
    expect(seenLines(root).filter(r => r.method === "turn/steer")).toEqual([]);
  });
});
// A Claude CLI that exits only once its stdin ends. FAKE_STEER: "fold", "continued", "single", "failed", "aborted", "hold",
// "hidden" (failed result, then a stdin-ignoring turn), "late" (an unread success result; echoes once "go" exists).
function steerClaude(root: string): string {
  const command = join(root, "claude");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
const mode = process.env.FAKE_STEER; let users = 0, first = '00000000-0000-4000-8000-00000000000f', echoed = false;
// The session the run asked for, as the real CLI answers under it (a frame under another id fails the turn).
let sid = 's';
const sys = (subtype, uuids) => send({type:'system',subtype,user_message_uuids:uuids,session_id:sid});
const say = (id, text) => send({type:'assistant',parent_tool_use_id:null,message:{id,role:'assistant',content:[{type:'text',text}]}});
const result = (uuids, extra) => send({type:'result',subtype:'success',is_error:false,result:'ok',user_message_uuids:uuids,queued_turn_count:0,session_id:sid,...extra});
const input = readline.createInterface({input:process.stdin});
input.on('line', line => {
 fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, line + '\\n');
 const r = JSON.parse(line);
 if(r.type==='control_request') send({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:{commands:[],models:[],account:{}}}});
 if(r.type!=='user') return;
 if(r.type==='user' && typeof r.session_id==='string') sid = r.session_id;
 if(++users === 1) {
  if(r.uuid) first = r.uuid;
  sys('init',[first]); sys('status',[first]);
  if(mode==='fold' || mode==='hidden') send({type:'assistant',parent_tool_use_id:null,message:{id:'a1',role:'assistant',content:[{type:'tool_use',id:'toolu_1',name:'Bash',input:{command:'sleep 12'}}]}});
  if(mode==='continued' || mode==='hold' || mode==='late') say('a1','40 facts');
  if(mode==='single') { say('a1','hello'); result([first]); }
  if(mode==='failed') send({type:'result',subtype:'error_during_execution',is_error:true,errors:['Unrecognized provider failure'],session_id:sid});
  if(mode==='aborted') send({type:'result',subtype:'error_during_execution',is_error:true,terminal_reason:'aborted_tools',errors:[],session_id:sid});
  return;
 }
 if(mode==='fold') { sys('status',[first, r.uuid]); say('a2','BANANA'); result([first, r.uuid]); }
 if(mode==='continued') { result([first]); sys('init',[r.uuid]); sys('status',[r.uuid]); say('a2','BANANA'); result([r.uuid]); }
 if(mode==='late') {
  result([first]); fs.writeFileSync(${JSON.stringify(join(root, "resulted"))}, '');
  if(process.env.FAKE_SUGGEST) setInterval(() => send({type:'prompt_suggestion',suggestion:'Steered away',uuid:'00000000-0000-4000-8000-0000000000a2',session_id:sid}), 50);
  const poll = setInterval(() => {
   if(!fs.existsSync(${JSON.stringify(join(root, "go"))})) return;
   clearInterval(poll); echoed = true; sys('init',[r.uuid]); sys('status',[r.uuid]); say('a2','BANANA'); result([r.uuid]);
  }, 20);
 }
 if(mode==='hidden') {
  send({type:'result',subtype:'error_during_execution',is_error:true,errors:['Unrecognized provider failure'],session_id:sid});
  setTimeout(() => { sys('init',[r.uuid]); say('a2','hidden edit'); }, 50);
  setInterval(() => say('a3','still working'), 100); setTimeout(() => { result([r.uuid]); process.exit(0); }, 10000);
 }
});
input.on('close', () => { fs.writeFileSync(${JSON.stringify(join(root, "closed"))}, ''); if(mode!=='hidden' && (mode!=='late' || echoed)) setTimeout(() => process.exit(0), 20); });
`, { mode: 0o700 });
  return command;
}
const STEER_ID = "6190301c-24ce-42a9-8a51-ad4fdf91835e";
async function claudeSteerRun(mode: string, body: (h: { runner: Awaited<ReturnType<typeof openRunner>> & { steer?: (prompt: string, turnId: string, messageId: string) => Promise<void> }; seq: unknown[]; root: string; exited: ReturnType<typeof vi.fn> }) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), "doan-claude-steer-")), command = steerClaude(root), seq: unknown[] = [], exited = vi.fn();
  const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root, FAKE_STEER: mode }, steerConsumed: (id: string) => seq.push({ consumed: id }) } as Parameters<typeof openRunner>[0], e => seq.push(e), exited, () => {});
  try { await body({ runner, seq, root, exited }); } finally { await runner.close(); rmSync(root, { recursive: true, force: true }); }
}
const userLines = (root: string) => readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>).filter(r => r.type === "user");
it("folds a Claude message steered during a tool into the running turn, then closes its input on the result", async () => {
  await claudeSteerRun("fold", async ({ runner, seq, root, exited }) => {
    const sending = runner.send("hello", "turn-1");
    await vi.waitFor(() => expect(seq).toContainEqual(expect.objectContaining({ type: "activity" })));
    await runner.steer!("Extra note", "turn-1", STEER_ID);
    await sending;
    expect(seq).toEqual([{ type: "activity", kind: "command", summary: "Running a command" }, { consumed: STEER_ID }, { type: "message.done", messageId: "a2", text: "BANANA" }, { type: "turn.done" }]);
    const steered = userLines(root)[1];
    expect(steered).toMatchObject({ uuid: STEER_ID, message: { role: "user", content: "Extra note" }, parent_tool_use_id: null });
    expect(steered).not.toHaveProperty("priority");
    expect(readFileSync(join(root, "closed"), "utf8")).toBe("");
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
    await expect(runner.steer!("after", "turn-1", "late")).rejects.toThrow("not_running");
  });
}, 15000);
it("waits past a Claude result with queued_turn_count 0 while the steered message is unread, and ends on the continued turn's result", async () => {
  await claudeSteerRun("continued", async ({ runner, seq }) => {
    const sending = runner.send("hello", "turn-1");
    await vi.waitFor(() => expect(seq).toContainEqual({ type: "message.done", messageId: "a1", text: "40 facts" }));
    await runner.steer!("Extra note", "turn-1", STEER_ID);
    await sending;
    expect(seq).toEqual([{ type: "message.done", messageId: "a1", text: "40 facts" }, { consumed: STEER_ID }, { type: "message.done", messageId: "a2", text: "BANANA" }, { type: "turn.done" }]);
  });
}, 15000);
it.each([
  ["single", { type: "turn.done" }],
  ["failed", { type: "turn.failed", code: "unknown", detail: "Unrecognized provider failure" }],
  ["aborted", { type: "turn.failed", code: "process_exited" }],
])("closes a Claude turn's input on its %s terminal so the CLI exits, and refuses a steer after it", async (mode, terminal) => {
  await claudeSteerRun(mode, async ({ runner, seq, exited }) => {
    await runner.send("hello", "turn-1");
    expect(seq.filter(e => ["turn.done", "turn.failed", "interrupted"].includes((e as { type?: string }).type ?? ""))).toEqual([terminal]);
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
    await expect(runner.steer!("late", "turn-1", STEER_ID)).rejects.toThrow("not_running");
  });
}, 15000);
// A failed result that leaves a steered message unread ends the turn and the item goes back to the draft, so the CLI must
// not go on to run it unseen: the group stops with the input, and send does not wait for the hidden turn.
it("stops the Claude CLI when a failed result leaves a steered message unread, so its hidden turn neither records nor holds send", async () => {
  await claudeSteerRun("hidden", async ({ runner, seq, root, exited }) => {
    const sending = runner.send("hello", "turn-1");
    await vi.waitFor(() => expect(seq).toContainEqual(expect.objectContaining({ type: "activity" })));
    const started = Date.now();
    await runner.steer!("Extra note", "turn-1", STEER_ID);
    await sending;
    expect(Date.now() - started).toBeLessThan(3000);
    expect(userLines(root)[1]).toMatchObject({ uuid: STEER_ID });
    expect(seq).toEqual([{ type: "activity", kind: "command", summary: "Running a command" }, { type: "turn.failed", code: "unknown", detail: "Unrecognized provider failure" }]);
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
  });
}, 15000);
// A success result that leaves a steered uuid unread waits at most STEER_READ_WAIT_MS for its echo. CLI timers run in
// real time; only setTimeout is faked, from just before the steer, so a group stop's 2 s ceiling must be advanced.
async function lateSteer(runner: { send(prompt: string, turnId: string): Promise<void>; steer?: (prompt: string, turnId: string, messageId: string) => Promise<void> }, seq: unknown[], root: string) {
  const sending = runner.send("hello", "turn-1").then(() => "resolved", (e: unknown) => e);
  await vi.waitFor(() => expect(seq).toContainEqual({ type: "message.done", messageId: "a1", text: "40 facts" }));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await runner.steer!("Extra note", "turn-1", STEER_ID);
  await vi.waitFor(() => expect(existsSync(join(root, "resulted"))).toBe(true));
  // The result is written before the marker; give the runner real time to read it (setInterval is not faked).
  await new Promise<void>(resolve => { const timer = setInterval(() => { clearInterval(timer); resolve(); }, 100); });
  return { sending };
}
const terminals = (seq: unknown[]) => seq.filter(e => ["turn.done", "turn.failed", "interrupted"].includes((e as { type?: string }).type ?? ""));
it("ends a Claude turn as done when its steered message stays unread 30 s after a success result, and stops the CLI", async () => {
  await claudeSteerRun("late", async ({ runner, seq, root, exited }) => {
    try {
      const { sending } = await lateSteer(runner, seq, root);
      await vi.advanceTimersByTimeAsync(29_000);
      expect(terminals(seq)).toEqual([]);
      await vi.advanceTimersByTimeAsync(1_500);
      await vi.waitFor(() => expect(seq).toContainEqual({ type: "turn.done" }));
      expect(await sending).toBe("resolved");
      // The fake ignores stdin's end while the message is unread, so only the group's stop ends it.
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      await vi.advanceTimersByTimeAsync(31_000);
      expect(seq).toEqual([{ type: "message.done", messageId: "a1", text: "40 facts" }, { type: "turn.done" }]);
      await expect(runner.steer!("late", "turn-1", "late")).rejects.toThrow("not_running");
    } finally { vi.useRealTimers(); }
  });
}, 15000);
// A done turn that leaves a steered message unread goes back to the queue; no suggestion of it counts.
it("passes on no suggestion of a Claude turn that ended done with a steered message unread", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-claude-steer-")), command = steerClaude(root), seq: unknown[] = [], exited = vi.fn(), suggested = vi.fn();
  const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root, FAKE_STEER: "late", FAKE_SUGGEST: "1" }, suggested } as Parameters<typeof openRunner>[0], e => seq.push(e), exited, () => {});
  try {
    const { sending } = await lateSteer(runner, seq, root);
    await vi.advanceTimersByTimeAsync(30_500);
    await vi.waitFor(() => expect(seq).toContainEqual({ type: "turn.done" }));
    expect(await sending).toBe("resolved");
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
    // The group stop's own wait runs on the faked timers.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(suggested).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); await runner.close(); rmSync(root, { recursive: true, force: true }); }
}, 15000);
it("goes on to the follow-up Claude turn when the steered message is read 29 s after the success result, and ends at its result", async () => {
  await claudeSteerRun("late", async ({ runner, seq, root, exited }) => {
    try {
      const { sending } = await lateSteer(runner, seq, root);
      await vi.advanceTimersByTimeAsync(29_000);
      writeFileSync(join(root, "go"), "");
      await vi.waitFor(() => expect(seq).toContainEqual({ type: "turn.done" }));
      expect(await sending).toBe("resolved");
      await vi.advanceTimersByTimeAsync(31_000);
      expect(seq).toEqual([{ type: "message.done", messageId: "a1", text: "40 facts" }, { consumed: STEER_ID }, { type: "message.done", messageId: "a2", text: "BANANA" }, { type: "turn.done" }]);
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
    } finally { vi.useRealTimers(); }
  });
}, 15000);
it("leaves a Claude turn stopped during the unread-steer wait as a stop, with no late done", async () => {
  await claudeSteerRun("late", async ({ runner, seq, root, exited }) => {
    try {
      const { sending } = await lateSteer(runner, seq, root);
      await vi.advanceTimersByTimeAsync(10_000);
      const stopped = runner.stop();
      await vi.advanceTimersByTimeAsync(2_000); await stopped;
      expect(await sending).not.toBe("resolved");
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      await vi.advanceTimersByTimeAsync(31_000);
      expect(terminals(seq)).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
}, 15000);
it("refuses a Claude steer for another turn or after a stop, and a stop closes the input", async () => {
  await claudeSteerRun("hold", async ({ runner, seq, exited }) => {
    await expect(runner.steer!("before", "turn-1", STEER_ID)).rejects.toThrow("not_running");
    // A stopped send rejects with the SDK's abort; it is caught from the start so the rejection is never unhandled.
    const sending = runner.send("hello", "turn-1").catch((e: unknown) => e);
    await vi.waitFor(() => expect(seq).toContainEqual({ type: "message.done", messageId: "a1", text: "40 facts" }));
    await expect(runner.steer!("other", "turn-2", STEER_ID)).rejects.toThrow("not_running");
    await runner.stop();
    await expect(runner.steer!("stopped", "turn-1", STEER_ID)).rejects.toThrow("not_running");
    await sending;
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
  });
}, 15000);
// POSTMORTEM 2026-10-28: a send on turn.done, before the previous process's exit callback, is not refused as busy.
it("accepts a Claude send issued on turn.done, before the first CLI has exited", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-claude-next-")), command = steerClaude(root);
  const store = new ConversationStore(root);
  const service = new ConversationService(store,
    async (_request, stored) => ({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root, FAKE_STEER: "single" }, ...(stored ? { sessionId: stored.session.sessionId } : {}) }),
    openRunner, () => {});
  try {
    const { conversationId } = await service.start({ root, mode: "new", runtime: "claude", text: "hello", anchors: [] });
    await vi.waitFor(() => expect(store.read(conversationId)).toContainEqual(expect.objectContaining({ type: "turn.done" })), { interval: 1 });
    await service.send(conversationId, "again", []);
    await vi.waitFor(() => expect(store.read(conversationId).filter(e => e.type === "turn.done")).toHaveLength(2));
  } finally { await service.quit(); rmSync(root, { recursive: true, force: true }); }
}, 15000);

// A Codex app-server that logs lines and statuses. hold*: wait for <root>/release; reloadError: first reload refused;
// interruptElicit: approval before the interrupt reply; completeWithReply: one chunk; uniqueTurns: native-1, native-2, ...
function mcpCodex(plan: { readyMs?: number | null; elicit?: boolean; holdReload?: boolean; reloadError?: boolean; interruptElicit?: boolean; holdTurnStart?: boolean; uniqueTurns?: boolean; completeWithReply?: boolean; started?: boolean }) {
  const root = mkdtempSync(join(tmpdir(), "doan-mcp-codex-")), command = join(root, "codex"), seen = join(root, "seen"), release = join(root, "release");
  writeFileSync(join(root, "config.toml"), 'model = "gpt-6"\n[mcp_servers.doan-notion]\nurl = "https://mcp.notion.com/mcp"\n');
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
const plan = ${JSON.stringify(plan)}; const seen = ${JSON.stringify(seen)}; const release = ${JSON.stringify(release)};
const mark = text => fs.appendFileSync(seen, text + '\\n');
const line = value => JSON.stringify(value) + '\\n';
const status = (threadId, name, value) => line({ method: 'mcpServer/startupStatus/updated', params: { threadId, name, status: value, error: null, failureReason: null } });
const approval = id => line({ id, method: 'mcpServer/elicitation/request', params: { threadId: 'session', turnId: 'native-turn', serverName: 'doan-example-com', mode: 'form', _meta: { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'] }, message: 'Allow the doan-example-com MCP server to run tool "search"?', requestedSchema: { type: 'object', properties: {} } } });
let reloads = 0, turns = 0;
// The reply goes alone; the restarted servers' statuses follow in later chunks, as a probe saw (22-80 ms after the reply).
const reload = r => {
  reloads += 1; const round = reloads;
  if (plan.reloadError && round === 1) { process.stdout.write(line({ id: r.id, error: { code: -32603, message: 'reload failed' } })); return; }
  process.stdout.write(line({ id: r.id, result: {} }));
  if (plan.reloadError) setTimeout(() => { process.stdout.write(status('session', 'doan-notion', 'starting') + status('session', 'doan-notion', 'ready')); mark('reloaded'); }, 50);
  else if (round === 1) { setTimeout(() => process.stdout.write(status('session', 'doan-notion', 'starting')), 50); setTimeout(() => { process.stdout.write(status('session', 'doan-notion', 'ready')); mark('notion-settled'); }, 150); }
  else { setTimeout(() => process.stdout.write(status('session', 'doan-notion', 'starting') + status('session', 'doan-notion', 'ready')), 30); setTimeout(() => { process.stdout.write(status('session', 'doan-figma', 'failed')); mark('figma-settled'); }, 150); }
};
readline.createInterface({ input: process.stdin }).on('line', text => {
  mark(text); const r = JSON.parse(text);
  if (r.method === 'initialize') process.stdout.write(line({ id: r.id, result: {} }));
  if (r.method === 'thread/start' && r.params.ephemeral) process.stdout.write(line({ id: r.id, result: { thread: { id: 'probe' }, approvalPolicy: 'on-request', sandbox: { type: 'workspaceWrite' } } }) + status('probe', 'doan-notion', 'starting') + status('probe', 'doan-notion', 'ready'));
  else if (r.method === 'thread/start') {
    // The reply and the thread's first statuses in one chunk; another thread says ready at once.
    process.stdout.write(line({ id: r.id, result: { thread: { id: 'session' }, approvalPolicy: 'on-request', sandbox: { type: 'workspaceWrite' } } }) + status('session', 'doan-notion', 'starting') + status('other', 'doan-notion', 'ready'));
    if (plan.readyMs != null) setTimeout(() => { process.stdout.write(status('session', 'doan-notion', 'ready')); mark('ready-sent'); }, plan.readyMs);
  }
  if (r.method === 'config/read') process.stdout.write(line({ id: r.id, result: { config: {} } }));
  if (r.method === 'thread/unsubscribe') process.stdout.write(line({ id: r.id, result: {} }));
  if (r.method === 'thread/resume') process.stdout.write(line({ id: r.id, result: { thread: { id: 'session' } } }) + status('session', 'doan-notion', 'starting') + status('session', 'doan-notion', 'ready'));
  if (r.method === 'config/mcpServer/reload') {
    if (plan.holdReload) { const held = setInterval(() => { if (fs.existsSync(release)) { clearInterval(held); mark('reload-released'); reload(r); } }, 20); }
    else reload(r);
  }
  if (r.method === 'turn/interrupt') {
    if (plan.interruptElicit) process.stdout.write(approval(8) + line({ id: r.id, result: {} }) + line({ method: 'turn/completed', params: { threadId: 'session', turn: { id: 'native-turn', status: 'interrupted' } } }));
    else if (plan.holdTurnStart && /^native-/.test(r.params.turnId)) process.stdout.write(line({ id: r.id, result: {} }) + line({ method: 'turn/completed', params: { threadId: 'session', turn: { id: r.params.turnId, status: 'interrupted' } } }));
    else process.stdout.write(line({ id: r.id, error: { code: -32602, message: 'No running turn' } }));
  }
  if (r.method === 'turn/start' && plan.holdTurnStart) {
    const nativeId = plan.uniqueTurns ? 'native-' + (++turns) : 'native-turn';
    const held = setInterval(() => { if (fs.existsSync(release)) { clearInterval(held); mark('turn-released:' + nativeId); process.stdout.write(line({ id: r.id, result: { turn: { id: nativeId } } }) + (plan.completeWithReply ? line({ method: 'turn/completed', params: { threadId: 'session', turn: { id: nativeId, status: 'completed' } } }) : '')); } }, 20);
  } else if (r.method === 'turn/start') {
    process.stdout.write(line({ id: r.id, result: { turn: { id: 'native-turn' } } }));
    if (plan.started) process.stdout.write(line({ method: 'turn/started', params: { threadId: 'session', turn: { id: 'native-turn', status: 'inProgress' } } }));
    if (plan.elicit) process.stdout.write(approval(7));
    else process.stdout.write(line({ method: 'turn/completed', params: { threadId: 'session', turn: { id: 'native-turn', status: 'completed' } } }));
  }
  if (r.id === 7 && !r.method && r.result) process.stdout.write(line({ method: 'turn/completed', params: { threadId: 'session', turn: { id: 'native-turn', status: 'completed' } } }));
});
`, { mode: 0o700 });
  const owner = { kind: "doan" as const, provider: "codex" as const, connectionId: "c1", accountId: "a1", workspaceId: null, profile: "codex" };
  const lines = () => existsSync(seen) ? readFileSync(seen, "utf8").split("\n").filter(Boolean) : [];
  const at = (match: (text: string) => boolean) => lines().findIndex(match);
  const last = (match: (text: string) => boolean) => lines().map(match).lastIndexOf(true);
  const method = (name: string) => (text: string) => text.startsWith("{") && (JSON.parse(text) as { method?: string }).method === name;
  return { root, command, owner, lines, at, last, method, release: () => writeFileSync(release, ""), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
const MCP_RUN = { generation: () => 0, labels: () => ({ "doan-example-com": "example.com", "doan-notion": "Notion" }) };
describe("Doan's built-in control server on a Codex run", () => {
  const SERVER = { command: "/doan", args: ["_control"], env: { DOAN_CONTROL_KEY: "k" } };
  it("is given once at thread/start and every later turn neither reopens the thread nor reloads for it", async () => {
    const h = mcpCodex({ readyMs: 0, started: true }); const events: EventPayload[] = [];
    const control = vi.fn(() => SERVER), turnStarted = vi.fn();
    const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN, control, turnStarted }, e => events.push(e), () => {}, () => {});
    try {
      for (const [n, turn] of ["t1", "t2", "t3"].entries()) { await runner.send(turn, turn); await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(n + 1)); }
      const start = h.lines().filter(t => t.startsWith("{")).map(t => JSON.parse(t) as { method?: string; params?: { ephemeral?: boolean; config?: { mcp_servers?: Record<string, unknown> } } }).find(r => r.method === "thread/start" && !r.params?.ephemeral);
      expect(start?.params?.config?.mcp_servers).toEqual({ __doan_control: SERVER });
      for (const name of ["thread/unsubscribe", "thread/resume", "config/mcpServer/reload"]) expect(h.lines().filter(h.method(name))).toEqual([]);
      expect(control).toHaveBeenCalledTimes(1);
      // The turns never waited for, or showed a line about, the control server.
      expect(events.filter(e => e.type === "activity" && /Doan/.test(e.summary))).toEqual([]);
      expect(turnStarted).toHaveBeenCalledTimes(3);
    } finally { await runner.close(); h.cleanup(); }
  }, 15000);
  it("reloads once at the next turn's start after a Connect and keeps the control server of thread/start", async () => {
    const h = mcpCodex({ readyMs: 0, started: true }); const events: EventPayload[] = [];
    const control = vi.fn(() => SERVER);
    const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN, control }, e => events.push(e), () => {}, () => {});
    try {
      await runner.send("t1", "t1"); await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(1));
      await runner.send("t2", "t2", undefined, { permissionMode: "default", reloadMcp: true });
      await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(2));
      expect(h.lines().filter(h.method("config/mcpServer/reload"))).toHaveLength(1);
      expect(h.lines().filter(h.method("thread/resume"))).toEqual([]);
      expect(control).toHaveBeenCalledTimes(1);
    } finally { await runner.close(); h.cleanup(); }
  }, 15000);
  it("goes on with the turn when the reload is refused", async () => {
    const h = mcpCodex({ readyMs: 0, started: true, reloadError: true }); const events: EventPayload[] = [];
    const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN, control: () => SERVER }, e => events.push(e), () => {}, () => {});
    try {
      await runner.send("t1", "t1"); await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(1));
      await runner.send("t2", "t2", undefined, { permissionMode: "default", reloadMcp: true });
      await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(2));
      expect(events.filter(e => e.type === "turn.failed")).toEqual([]);
    } finally { await runner.close(); h.cleanup(); }
  }, 15000);
});
it("waits for the profile's doan- servers before turn/start, counting only its own thread, and reloads on request", async () => {
  const h = mcpCodex({ readyMs: 300 }); const events: EventPayload[] = [];
  const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN }, e => events.push(e), () => {}, () => {});
  try {
    await runner.send("first", "t1");
    expect(h.at(t => t === "ready-sent")).toBeGreaterThan(-1);
    expect(h.at(h.method("turn/start"))).toBeGreaterThan(h.at(t => t === "ready-sent"));
    await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" }));
    // Only the order is asserted here; the one-second and ten-second bounds are the watch's fake-timer tests.
    // A reused thread keeps what it learned, so the next turn starts at once.
    const before = h.lines().length; await runner.send("second", "t2");
    expect(h.lines().slice(before).map(t => (JSON.parse(t) as { method?: string }).method)).toEqual(["turn/start"]);
    // After a reload the statuses are forgotten and the new ones, which come in later chunks than the reply, waited for:
    // nothing may start the turn between the reply and them.
    await runner.send("third", "t3", undefined, { permissionMode: "default", reloadMcp: true });
    expect(h.at(h.method("config/mcpServer/reload"))).toBeGreaterThan(-1);
    expect(h.last(h.method("turn/start"))).toBeGreaterThan(h.at(t => t === "notion-settled"));
    expect(h.at(h.method("config/mcpServer/reload"))).toBeLessThan(h.at(t => t === "notion-settled"));
    // The servers to wait for are read from the profile again for every turn.
    writeFileSync(join(h.root, "config.toml"), '[mcp_servers.doan-notion]\nurl = "https://mcp.notion.com/mcp"\n[mcp_servers.doan-figma]\nurl = "https://mcp.figma.com/mcp"\n');
    await runner.send("fourth", "t4", undefined, { permissionMode: "default", reloadMcp: true });
    expect(h.last(h.method("turn/start"))).toBeGreaterThan(h.at(t => t === "figma-settled"));
    expect(h.lines().filter(h.method("config/mcpServer/reload"))).toHaveLength(2);
  } finally { await runner.close(); h.cleanup(); }
}, 15000);
// The profile's config.toml is read on main for every turn, and the agent running in the profile can replace it.
it("names no servers for a FIFO in place of the profile's config.toml, without blocking main", async () => {
  const h = mcpCodex({ readyMs: null }); const events: EventPayload[] = [];
  const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN }, e => events.push(e), () => {}, () => {});
  try {
    rmSync(join(h.root, "config.toml"));
    const main = await withFifo(join(h.root, "config.toml"), async () => { await runner.send("hello", "t1"); await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" })); });
    expect(main.ms).toBeLessThan(PROMPT_MS);
  } finally { await runner.close(); h.cleanup(); }
}, 15000);
it("a Stop while the turn waits for its servers ends it as interrupted without starting it or losing the server", async () => {
  const h = mcpCodex({ readyMs: null }); const events: EventPayload[] = []; const exited = vi.fn();
  const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN }, e => events.push(e), exited, () => {});
  try {
    const sent = runner.send("hello", "t1");
    await new Promise(resolve => setTimeout(resolve, 200));
    await runner.stop(); await sent;
    expect(events).toEqual([{ type: "interrupted", reason: "user" }]);
    expect(h.at(h.method("turn/start"))).toBe(-1); expect(h.at(h.method("turn/interrupt"))).toBe(-1);
    expect(exited).not.toHaveBeenCalled();
  } finally { await runner.close(); h.cleanup(); }
}, 15000);
it("asks before a Doan connector's MCP tool with the connector's name and sends the chosen answer", async () => {
  const h = mcpCodex({ readyMs: 0, elicit: true }); const events: EventPayload[] = [];
  const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN }, e => events.push(e), () => {}, () => {});
  try {
    await runner.send("hello", "t1");
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: "permission.request", requestId: "native-turn:number:7", tool: "mcpToolCall", summary: "Run search on example.com" })));
    expect(runner.answer("native-turn:number:7", "accept")).toBe(true);
    await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" }));
    expect(h.lines().filter(t => t.startsWith('{"id":7'))).toEqual([JSON.stringify({ id: 7, result: { action: "accept", content: {} } })]);
  } finally { await runner.close(); h.cleanup(); }
}, 15000);

// A Stop before the native turn exists has nothing to interrupt on the server. The reload is owned
// until its reply, and no turn/start goes out after the Stop.
it("a Stop while the reload is unanswered interrupts nothing, sends no turn/start and keeps the server", async () => {
  const h = mcpCodex({ readyMs: 0, holdReload: true }); const events: EventPayload[] = []; const exited = vi.fn();
  const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN }, e => events.push(e), exited, () => {});
  try {
    await runner.send("first", "t1"); await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" }));
    const sent = runner.send("second", "t2", undefined, { permissionMode: "default", reloadMcp: true }).then(() => "resolved", (error: unknown) => String(error));
    await vi.waitFor(() => expect(h.at(h.method("config/mcpServer/reload"))).toBeGreaterThan(-1));
    await runner.stop(); h.release();
    expect(await sent).toBe("resolved");
    await vi.waitFor(() => expect(h.at(t => t === "reload-released")).toBeGreaterThan(-1));
    expect(h.at(h.method("turn/interrupt"))).toBe(-1);
    expect(h.lines().filter(h.method("turn/start"))).toHaveLength(1);
    expect(events.filter(e => e.type === "interrupted")).toEqual([{ type: "interrupted", reason: "user" }]);
    // The server is still this conversation's: the next turn runs on it.
    await runner.send("third", "t3"); await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(2));
    expect(exited).not.toHaveBeenCalled();
  } finally { await runner.close(); h.cleanup(); }
}, 15000);
// A refused reload is not applied, so the next turn on the runner reloads again.
it("retries a refused reload on the next turn and then stops reloading", async () => {
  const h = mcpCodex({ readyMs: 0, reloadError: true }); const events: EventPayload[] = [];
  const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN }, e => events.push(e), () => {}, () => {});
  const done = (count: number) => vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(count));
  try {
    await runner.send("first", "t1"); await done(1);
    await runner.send("second", "t2", undefined, { permissionMode: "default", reloadMcp: true }); await done(2);
    expect(h.lines().filter(h.method("config/mcpServer/reload"))).toHaveLength(1);
    await runner.send("third", "t3", undefined, { permissionMode: "default" }); await done(3);
    expect(h.lines().filter(h.method("config/mcpServer/reload"))).toHaveLength(2);
    expect(h.last(h.method("turn/start"))).toBeGreaterThan(h.at(t => t === "reloaded"));
    await runner.send("fourth", "t4", undefined, { permissionMode: "default" }); await done(4);
    expect(h.lines().filter(h.method("config/mcpServer/reload"))).toHaveLength(2);
  } finally { await runner.close(); h.cleanup(); }
}, 15000);
// At the service boundary: Stop expires the approval being asked (one answer), a late answer is
// stale, and an approval the stopped turn sends afterwards is declined at once and never shown.
it("after a Stop, a late answer is stale and a new MCP tool approval is declined without being asked", async () => {
  const h = mcpCodex({ readyMs: 0, elicit: true, interruptElicit: true });
  const service = new ConversationService(new ConversationStore(h.root), async () => ({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN }), openRunner, () => {});
  try {
    const { conversationId: id } = await service.start({ root: h.root, mode: "new", runtime: "codex", text: "hello", anchors: [] });
    await vi.waitFor(() => expect(service.read(id).events).toContainEqual(expect.objectContaining({ type: "permission.request", requestId: "native-turn:number:7" })));
    await service.interrupt(id);
    await vi.waitFor(() => expect(h.at(t => t.startsWith('{"id":8'))).toBeGreaterThan(-1));
    expect(() => service.answer(id, "native-turn:number:7", "accept")).toThrow("stale");
    expect(h.lines().filter(t => t.startsWith('{"id":7'))).toEqual([JSON.stringify({ id: 7, error: { code: -32601, message: "Unsupported request or unavailable owner." } })]);
    expect(h.lines().filter(t => t.startsWith('{"id":8'))).toEqual([JSON.stringify({ id: 8, result: { action: "decline" } })]);
    const events = service.read(id).events;
    expect(events.filter(e => e.type === "permission.request").map(e => e.type === "permission.request" && e.requestId)).toEqual(["native-turn:number:7"]);
    expect(events.at(-1)).toMatchObject({ type: "interrupted", reason: "user" });
  } finally { service.quit(); h.cleanup(); }
}, 15000);
// The same rule while turn/start is unanswered: the Stop waits for the native turn and interrupts that one.
it("a Stop while turn/start is unanswered interrupts the native turn once it exists", async () => {
  const h = mcpCodex({ readyMs: 0, holdTurnStart: true }); const events: EventPayload[] = []; const exited = vi.fn();
  const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN }, e => events.push(e), exited, () => {});
  try {
    const sent = runner.send("first", "t1");
    await vi.waitFor(() => expect(h.at(h.method("turn/start"))).toBeGreaterThan(-1));
    await runner.stop();
    expect(h.at(h.method("turn/interrupt"))).toBe(-1);
    h.release(); await sent;
    await vi.waitFor(() => expect(events).toContainEqual({ type: "interrupted", reason: "user" }));
    const interrupts = h.lines().filter(h.method("turn/interrupt")).map(t => (JSON.parse(t) as { params: unknown }).params);
    expect(interrupts).toEqual([{ threadId: "session", turnId: "native-turn" }]);
    expect(exited).not.toHaveBeenCalled();
  } finally { await runner.close(); h.cleanup(); }
}, 15000);
// A Stop while turn/start is unanswered belongs to that send. A following send waits until the stopped start settled,
// so it neither erases that Stop nor adopts the late reply as its own turn's id.
it("a send after a Stop of an unanswered turn/start waits for it to settle and never adopts its native id", async () => {
  const h = mcpCodex({ readyMs: 0, holdTurnStart: true, uniqueTurns: true }); const events: EventPayload[] = []; const exited = vi.fn();
  const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN }, e => events.push(e), exited, () => {});
  const interrupts = () => h.lines().filter(h.method("turn/interrupt")).map(t => (JSON.parse(t) as { params: { turnId: string } }).params.turnId);
  try {
    const first = runner.send("first", "t1");
    await vi.waitFor(() => expect(h.lines().filter(h.method("turn/start"))).toHaveLength(1));
    await runner.stop();
    const second = runner.send("second", "t2");
    h.release(); await Promise.all([first, second]);
    expect(interrupts()).toEqual(["native-1"]);
    expect(h.last(h.method("turn/start"))).toBeGreaterThan(h.at(h.method("turn/interrupt")));
    // The second turn is native-2: its Stop interrupts that one.
    await runner.stop();
    expect(interrupts()).toEqual(["native-1", "native-2"]);
    expect(exited).not.toHaveBeenCalled();
  } finally { await runner.close(); h.cleanup(); }
}, 15000);
it("the service's next send after a Stop of an unanswered turn/start keeps its own turn", async () => {
  const h = mcpCodex({ readyMs: 0, holdTurnStart: true, uniqueTurns: true });
  const service = new ConversationService(new ConversationStore(h.root), async () => ({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN }), openRunner, () => {});
  const interrupts = () => h.lines().filter(h.method("turn/interrupt")).map(t => (JSON.parse(t) as { params: { turnId: string } }).params.turnId);
  try {
    const { conversationId: id } = await service.start({ root: h.root, mode: "new", runtime: "codex", text: "first", anchors: [] });
    await vi.waitFor(() => expect(h.lines().filter(h.method("turn/start"))).toHaveLength(1));
    await service.interrupt(id);
    await service.send(id, "second", []);
    h.release();
    await vi.waitFor(() => expect(h.at(t => t === "turn-released:native-2")).toBeGreaterThan(-1));
    await vi.waitFor(() => expect(interrupts()).toEqual(["native-1"]));
    // native-1's interruption does not end the second turn, which is still running.
    const events = service.read(id).events, second = events.findIndex(e => e.type === "user.message" && e.text === "second");
    expect(events.slice(second).map(e => e.type)).toEqual(["user.message", "turn.started"]);
    await service.interrupt(id);
    await vi.waitFor(() => expect(interrupts()).toEqual(["native-1", "native-2"]));
  } finally { service.quit(); h.cleanup(); }
}, 15000);
// F-PRV-6: Windows Codex leaves the interrupted turn's shell and commands under its server, so there the Stop ends the
// server too and the next send resumes the same thread on a new one; elsewhere the server stays for the next turn.
it.each([true, false])("a Stop of a running Codex turn ends the server and the next send resumes the thread (ends server: %s)", async endsServer => {
  codexStop.endsServer = endsServer;
  const h = mcpCodex({ readyMs: 0, holdTurnStart: true, uniqueTurns: true }); h.release();
  const service = new ConversationService(new ConversationStore(h.root), async (_request, stored) => ({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN, ...(stored ? { sessionId: stored.session.sessionId } : {}) }), openRunner, () => {});
  const count = (name: string) => h.lines().filter(h.method(name)).length;
  try {
    const { conversationId: id } = await service.start({ root: h.root, mode: "new", runtime: "codex", text: "first", anchors: [] });
    await vi.waitFor(() => expect(h.at(t => t === "turn-released:native-1")).toBeGreaterThan(-1));
    await service.interrupt(id);
    await vi.waitFor(() => expect(service.read(id).events.map(e => e.type)).toContain("interrupted"));
    await service.send(id, "second", []);
    await vi.waitFor(() => expect(count("turn/start")).toBe(2));
    const events = service.read(id).events, first = events.slice(0, events.findIndex(e => e.type === "user.message" && e.text === "second"));
    expect(first.filter(e => e.type === "interrupted" || e.type === "turn.failed").map(e => [e.type, "reason" in e ? e.reason : e.code])).toEqual([["interrupted", "user"]]);
    expect(count("initialize")).toBe(endsServer ? 2 : 1);
    // Each server opened the probe thread; only the first opened the conversation's.
    const resumes = h.lines().filter(h.method("thread/resume")).map(t => (JSON.parse(t) as { params: { threadId: string } }).params.threadId);
    expect(resumes).toEqual(endsServer ? ["session"] : []);
    if (endsServer) expect(h.at(h.method("thread/resume"))).toBeGreaterThan(h.at(h.method("turn/interrupt")));
    expect(h.lines().filter(h.method("thread/start")).filter(t => !(JSON.parse(t) as { params: { ephemeral?: boolean } }).params.ephemeral)).toHaveLength(1);
  } finally { codexStop.endsServer = false; service.quit(); h.cleanup(); }
}, 15000);
// A send right after the Stop, while the tree read still holds the interrupt, waits for the old server's exit instead of
// starting its turn there.
it("a send right after a Stop that ends the Codex server waits for that server and resumes on a new one", async () => {
  codexStop.endsServer = true;
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const read = vi.spyOn(OwnedGroup.prototype, "readTree").mockImplementation(() => gate);
  const h = mcpCodex({ readyMs: 0, holdTurnStart: true, uniqueTurns: true }); h.release();
  const service = new ConversationService(new ConversationStore(h.root), async (_request, stored) => ({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN, ...(stored ? { sessionId: stored.session.sessionId } : {}) }), openRunner, () => {});
  const count = (name: string) => h.lines().filter(h.method(name)).length;
  try {
    const { conversationId: id } = await service.start({ root: h.root, mode: "new", runtime: "codex", text: "first", anchors: [] });
    await vi.waitFor(() => expect(h.at(t => t === "turn-released:native-1")).toBeGreaterThan(-1));
    const stopped = service.interrupt(id);
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    const sent = service.send(id, "second", []);
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(count("turn/start")).toBe(1); expect(count("turn/interrupt")).toBe(0);
    release(); await stopped; await sent;
    await vi.waitFor(() => expect(count("turn/start")).toBe(2));
    expect(count("initialize")).toBe(2); expect(count("thread/resume")).toBe(1);
    expect(h.at(h.method("turn/interrupt"))).toBeLessThan(h.at(h.method("thread/resume")));
    expect(service.read(id).events.filter(e => e.type === "turn.failed")).toEqual([]);
  } finally { release(); read.mockRestore(); codexStop.endsServer = false; service.quit(); h.cleanup(); }
}, 15000);
it("a Stop of an unanswered turn/start interrupts nothing when the turn completed with the reply", async () => {
  const h = mcpCodex({ readyMs: 0, holdTurnStart: true, completeWithReply: true }); const events: EventPayload[] = []; const exited = vi.fn();
  const runner = await openRunner({ command: h.command, runtime: "codex", cwd: h.root, configDir: h.root, env: process.env, owner: h.owner, mcp: MCP_RUN }, e => events.push(e), exited, () => {});
  try {
    const sent = runner.send("first", "t1");
    await vi.waitFor(() => expect(h.at(h.method("turn/start"))).toBeGreaterThan(-1));
    await runner.stop(); h.release(); await sent;
    expect(h.at(h.method("turn/interrupt"))).toBe(-1);
    expect(events).toEqual([{ type: "interrupted", reason: "user" }]);
    expect(exited).not.toHaveBeenCalled();
  } finally { await runner.close(); h.cleanup(); }
}, 15000);
// Claude's AskUserQuestion reaches canUseTool (every mode); the runner holds it apart from
// permissions and answers it exactly once. The fake CLI sends can_use_tool control requests the real SDK answers.
function askClaude(root: string): string {
  const command = join(root, "claude");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
const seen = ${JSON.stringify(join(root, "seen"))}; const log = v => fs.appendFileSync(seen, JSON.stringify(v) + '\\n');
const send = v => process.stdout.write(JSON.stringify(v) + '\\n');
const mode = process.env.FAKE_ASK; const open = new Set(), steered = []; let n = 0, session = 's', finished = false, prompt;
const color = { questions: [{ question: 'Which color do you prefer?', header: 'Color', multiSelect: false, options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue', description: 'Cool' }] }] };
const size = { questions: [{ question: 'Which size?', header: 'Size', multiSelect: true, options: [{ label: 'S', description: '' }, { label: 'M', description: '' }] }] };
const ask = (tool, input) => { const id = 'req-' + (++n); open.add(id); send({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: tool, input, tool_use_id: 'tu-' + n } }); };
// A message steered while the question waited is read after the answer, echoed as the CLI does after a tool result.
const finish = () => { if (finished) return; finished = true; if (steered.length) send({ type: 'system', subtype: 'status', session_id: session, user_message_uuids: steered }); send({ type: 'assistant', parent_tool_use_id: null, session_id: session, message: { id: 'm', role: 'assistant', content: [{ type: 'text', text: 'went on' }] } }); send({ type: 'result', subtype: 'success', is_error: false, result: 'went on', user_message_uuids: [prompt, ...steered], session_id: session }); if (mode === 'afterend') ask('AskUserQuestion', size); };
const input = readline.createInterface({ input: process.stdin });
input.on('line', line => {
  const r = JSON.parse(line);
  if (r.type === 'control_request') { send({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response: { commands: [], models: [], account: {} } } }); return; }
  if (r.type === 'control_response') {
    log({ answered: r.response.request_id, response: r.response.response }); open.delete(r.response.request_id);
    // The CLI cancels its open requests, and one already answered, once the person answers the permission.
    if (mode === 'cancel' && r.response.request_id === 'req-2') { for (const id of ['req-1', 'req-2']) send({ type: 'control_cancel_request', request_id: id }); setTimeout(finish, 100); return; }
    if (!open.size && mode !== 'hold' && mode !== 'cancel') finish(); return;
  }
  if (r.type !== 'user') return;
  log({ user: r.message.content });
  if (n) { if (r.uuid) steered.push(r.uuid); return; }
  session = r.session_id; prompt = r.uuid;
  send({ type: 'system', subtype: 'init', session_id: session, capabilities: mode === 'nocap' ? ['interrupt_receipt_v1'] : ['ask_user_question_unanswered_v1'], tools: ['AskUserQuestion'] });
  if (mode === 'bad') ask('AskUserQuestion', { questions: [] });
  else if (mode === 'both') { ask('AskUserQuestion', color); ask('AskUserQuestion', size); ask('Write', { file_path: '/repo/a.html' }); }
  else if (mode === 'cancel') { ask('AskUserQuestion', color); ask('Write', { file_path: '/repo/a.html' }); }
  else ask('AskUserQuestion', color);
});
// A question sent while the runner stops: whatever answer comes back is recorded.
process.on('SIGTERM', () => { ask('AskUserQuestion', size); setTimeout(() => process.exit(0), 300); });
input.on('close', () => setTimeout(() => process.exit(0), mode === 'afterend' ? 500 : 20));
`, { mode: 0o700 });
  return command;
}
type AskRunner = Awaited<ReturnType<typeof openRunner>>;
async function claudeAskRun(mode: string, body: (h: { runner: AskRunner; events: EventPayload[]; answers: () => { answered: string; response: Record<string, unknown> }[]; users: () => unknown[] }) => Promise<void>, owner = false) {
  const root = mkdtempSync(join(tmpdir(), "doan-claude-ask-")), command = askClaude(root), events: EventPayload[] = [];
  const doan = owner ? { owner: { kind: "doan" as const, provider: "claude" as const, connectionId: "c1", accountId: "a1", workspaceId: "org-1", profile: "claude" } } : {};
  const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root, FAKE_ASK: mode }, ...doan }, e => events.push(e), () => {}, () => {});
  const lines = () => existsSync(join(root, "seen")) ? readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>) : [];
  try { await body({ runner, events, answers: () => lines().filter(l => "answered" in l) as never, users: () => lines().filter(l => "user" in l).map(l => l.user) }); }
  finally { await runner.close(); rmSync(root, { recursive: true, force: true }); }
}
const asked = (events: EventPayload[]) => events.filter((e): e is Extract<EventPayload, { type: "question.request" }> => e.type === "question.request");
describe("Claude runner questions", () => {
  it.each([false, true])("shows the question, sends the chosen label keyed by its text and goes on in the same turn (doan owner: %s)", async owner => {
    await claudeAskRun("one", async ({ runner, events, answers }) => {
      const sending = runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(asked(events)).toHaveLength(1));
      const [request] = asked(events);
      expect(request!.questions).toEqual([{ id: "0", header: "Color", question: "Which color do you prefer?", multiSelect: false, other: true, options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "Cool" }] }]);
      expect(events.some(e => e.type === "permission.request" || e.type === "activity")).toBe(false);
      expect(runner.answerQuestion!(request!.requestId, { outcome: "answered", answers: { "0": { selected: [1] } } })).toBe("ok");
      await sending;
      expect(answers()).toEqual([{ answered: "req-1", response: expect.objectContaining({ behavior: "allow", updatedInput: expect.objectContaining({ answers: { "Which color do you prefer?": "Blue" } }) }) }]);
      expect(events.slice(1)).toEqual([{ type: "question.resolved", requestId: request!.requestId, outcome: "answered", answers: { "0": { selected: ["Blue"] } } }, { type: "message.done", messageId: "m", text: "went on" }, { type: "turn.done" }]);
      expect(runner.answerQuestion!(request!.requestId, { outcome: "answered", answers: { "0": { selected: [0] } } })).toBe("stale");
      expect(answers()).toHaveLength(1);
    }, owner);
  }, 15000);
  it.each([
    ["one", { answers: {}, annotations: { "Which color do you prefer?": { unanswered: "skipped" } } }],
    ["nocap", undefined],
  ])("skips in the shape the session takes (%s)", async (mode, allowed) => {
    await claudeAskRun(mode, async ({ runner, events, answers }) => {
      const sending = runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(asked(events)).toHaveLength(1));
      expect(runner.answerQuestion!(asked(events)[0]!.requestId, { outcome: "skipped" })).toBe("ok");
      await sending;
      const response = answers()[0]!.response;
      if (allowed) expect(response).toMatchObject({ behavior: "allow", updatedInput: allowed });
      else expect(response).toMatchObject({ behavior: "deny", message: "The person skipped the question." });
      expect(events).toContainEqual({ type: "question.resolved", requestId: asked(events)[0]!.requestId, outcome: "skipped" });
      expect(events.at(-1)).toEqual({ type: "turn.done" });
    });
  }, 15000);
  it("refuses an answer that does not fit the question and keeps it waiting, and never answers it as a permission", async () => {
    await claudeAskRun("one", async ({ runner, events, answers }) => {
      const sending = runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(asked(events)).toHaveLength(1));
      const id = asked(events)[0]!.requestId;
      expect(runner.answerQuestion!(id, { outcome: "answered", answers: { "0": { selected: [2] } } })).toBe("bad_request");
      expect(runner.answerQuestion!(id, { outcome: "answered", answers: { "0": { selected: [0, 1] } } })).toBe("bad_request");
      expect(runner.answer(id, "allow")).toBe(false);
      expect(runner.answerQuestion!("unknown", { outcome: "skipped" })).toBe("stale");
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(answers()).toEqual([]);
      expect(runner.answerQuestion!(id, { outcome: "answered", answers: { "0": { selected: [], other: "Green" } } })).toBe("ok");
      await sending;
      expect(answers()[0]!.response).toMatchObject({ updatedInput: { answers: { "Which color do you prefer?": "Green" } } });
    });
  }, 15000);
  it("answers two questions and a permission waiting together, each on its own", async () => {
    await claudeAskRun("both", async ({ runner, events, answers }) => {
      const sending = runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(asked(events)).toHaveLength(2));
      await vi.waitFor(() => expect(events.some(e => e.type === "permission.request")).toBe(true));
      const [color, size] = asked(events), permission = events.find(e => e.type === "permission.request") as Extract<EventPayload, { type: "permission.request" }>;
      // Neither kind answers the other's request.
      expect(runner.answerQuestion!(permission.requestId, { outcome: "skipped" })).toBe("stale");
      expect(runner.answerQuestion!(size!.requestId, { outcome: "answered", answers: { "0": { selected: [0, 1] } } })).toBe("ok");
      expect(runner.answer(permission.requestId, "allow")).toBe(true);
      expect(runner.answerQuestion!(color!.requestId, { outcome: "skipped" })).toBe("ok");
      await sending;
      expect(answers().map(a => a.answered)).toEqual(["req-2", "req-3", "req-1"]);
      expect(answers()[0]!.response).toMatchObject({ updatedInput: { answers: { "Which size?": "S, M" } } });
      expect(answers()[1]!.response).toMatchObject({ behavior: "allow", updatedInput: { file_path: "/repo/a.html" } });
    });
  }, 15000);
  it("denies an unreadable question at once, asking the agent to put it in its reply, with no card", async () => {
    await claudeAskRun("bad", async ({ runner, events, answers }) => {
      await runner.send("hello", "turn-1");
      expect(answers()).toEqual([{ answered: "req-1", response: expect.objectContaining({ behavior: "deny", message: expect.stringMatching(/reply/) }) }]);
      expect(events).toEqual([{ type: "message.done", messageId: "m", text: "went on" }, { type: "turn.done" }]);
    });
  }, 15000);
  it("keeps a message steered while a question waits apart from its answer", async () => {
    await claudeAskRun("one", async ({ runner, events, answers, users }) => {
      const sending = runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(asked(events)).toHaveLength(1));
      await runner.steer!("Also make it round", "turn-1", "6190301c-24ce-42a9-8a51-ad4fdf91835e");
      await vi.waitFor(() => expect(users()).toEqual(["hello", "Also make it round"]));
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(answers()).toEqual([]);
      expect(asked(events)).toHaveLength(1);
      expect(runner.answerQuestion!(asked(events)[0]!.requestId, { outcome: "answered", answers: { "0": { selected: [0] } } })).toBe("ok");
      await sending;
      expect(answers()[0]!.response).toMatchObject({ updatedInput: { answers: { "Which color do you prefer?": "Red" } } });
    });
  }, 15000);
  it("denies a question the CLI sends after the turn ended, with no card", async () => {
    await claudeAskRun("afterend", async ({ runner, events, answers }) => {
      const sending = runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(asked(events)).toHaveLength(1));
      expect(runner.answerQuestion!(asked(events)[0]!.requestId, { outcome: "skipped" })).toBe("ok");
      await sending;
      // The runner refuses it before any card; the group may stop before the denial reaches the CLI.
      await new Promise(resolve => setTimeout(resolve, 200));
      expect(asked(events)).toHaveLength(1);
      for (const reply of answers().slice(1)) expect(reply).toEqual({ answered: "req-2", response: expect.objectContaining({ behavior: "deny", message: "Request expired." }) });
      expect(events.at(-1)).toEqual({ type: "turn.done" });
    });
  }, 15000);
  // A request the CLI cancels (control_cancel_request aborts canUseTool's signal) expires at once with
  // Stop's record, instead of waiting answerable until the turn ends. A request already answered stays answered.
  it("expires a request the CLI cancels at once, and leaves an answered one alone", async () => {
    await claudeAskRun("cancel", async ({ runner, events }) => {
      const sending = runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(asked(events)).toHaveLength(1));
      await vi.waitFor(() => expect(events.some(e => e.type === "permission.request")).toBe(true));
      const question = asked(events)[0]!.requestId, permission = (events.find(e => e.type === "permission.request") as Extract<EventPayload, { type: "permission.request" }>).requestId;
      expect(runner.answer(permission, "allow")).toBe(true);
      await vi.waitFor(() => expect(events).toContainEqual({ type: "question.resolved", requestId: question, outcome: "expired" }));
      // Before the turn ends: the turn's own end would expire it too.
      expect(events.some(e => e.type === "message.done" || e.type === "turn.done")).toBe(false);
      expect(runner.answerQuestion!(question, { outcome: "skipped" })).toBe("stale");
      await sending;
      expect(events.filter(e => e.type === "question.resolved" || e.type === "permission.resolved")).toEqual([
        { type: "permission.resolved", requestId: permission, optionId: "allow" }, { type: "question.resolved", requestId: question, outcome: "expired" }]);
      expect(events.at(-1)).toEqual({ type: "turn.done" });
    });
  }, 15000);
  // The SDK writes nothing once aborted and the CLI is stopped with it, so the expiry need not reach the CLI.
  it.each(["stop", "close"] as const)("expires a waiting question once on %s and never shows one asked after it", async how => {
    await claudeAskRun("hold", async ({ runner, events, answers }) => {
      const sending = runner.send("hello", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(asked(events)).toHaveLength(1));
      const id = asked(events)[0]!.requestId;
      await runner[how]();
      await sending;
      expect(events.filter(e => e.type === "question.resolved")).toEqual([{ type: "question.resolved", requestId: id, outcome: "expired" }]);
      expect(asked(events)).toHaveLength(1);
      expect(runner.answerQuestion!(id, { outcome: "skipped" })).toBe("stale");
      // The CLI asks again as it is stopped (SIGTERM); any answer that reaches it is a denial.
      for (const reply of answers()) expect(reply.response).toMatchObject({ behavior: "deny" });
    });
  }, 15000);
});
// A requestUserInput in the same chunk as the turn/start reply waits in the queue like any server
// request (POSTMORTEM 2026-10-27 'Protocol readiness'), then gets its one empty answer, and the turn goes on.
it("answers a Codex question arriving with the turn/start reply once with no answers, and the turn completes", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-ask-")), command = join(root, "codex"), seen = join(root, "seen");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
readline.createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line);
 if(!r.method) { fs.appendFileSync(${JSON.stringify(seen)}, line + '\\n'); if(r.id==='ask-1') send({method:'turn/completed',params:{threadId:'session',turn:{id:'native-turn',status:'completed'}}}); return; }
 if(r.method==='initialize') send({id:r.id,result:{}});
 if(r.method==='thread/start') send({id:r.id,result:{thread:{id:'session'},approvalPolicy:'on-request',sandbox:{type:'readOnly'}}});
 if(r.method==='config/read') send({id:r.id,result:{config:{}}});
 if(r.method==='turn/start') process.stdout.write(JSON.stringify({id:r.id,result:{turn:{id:'native-turn'}}})+'\\n'+JSON.stringify({id:'ask-1',method:'item/tool/requestUserInput',params:{threadId:'session',turnId:'native-turn',itemId:'i',isBlocking:true,questions:[{id:'q',header:'H',question:'Which?',isOther:true,isSecret:false,options:null}]}})+'\\n');
});
`, { mode: 0o700 });
  const events: EventPayload[] = [];
  const runner = await openRunner({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env }, e => events.push(e), () => {}, () => {});
  try {
    await runner.send("hello", "local-turn");
    await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" }));
    expect(readFileSync(seen, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line))).toEqual([{ id: "ask-1", result: { answers: {} } }]);
    expect(events.filter(e => e.type === "turn.failed" || e.type.startsWith("question.") || e.type.startsWith("permission."))).toEqual([]);
  } finally { await runner.close(); rmSync(root, { recursive: true, force: true }); }
});
// request_user_input_async comes as an agentMessage item; the turn sleeps until the answer arrives as a turn/steer.
it("asks a Codex async question and steers the person's answer into the sleeping turn", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-codex-async-")), command = join(root, "codex"), seen = join(root, "seen");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
readline.createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line);
 if(r.method==='initialize') send({id:r.id,result:{}});
 if(r.method==='thread/start') send({id:r.id,result:{thread:{id:'session'},approvalPolicy:'on-request',sandbox:{type:'readOnly'}}});
 if(r.method==='config/read') send({id:r.id,result:{config:{}}});
 if(r.method==='turn/start') { send({id:r.id,result:{turn:{id:'native-turn'}}}); send({method:'item/completed',params:{threadId:'session',turnId:'native-turn',item:{type:'agentMessage',id:'call_q',text:'Which color?',delivery:'async',questions:[{title:'Which color?',options:['Red','Blue']}]}}}); }
 if(r.method==='turn/steer') { fs.appendFileSync(${JSON.stringify(seen)}, line + '\\n'); send({id:r.id,result:{turnId:'native-turn'}}); send({method:'turn/completed',params:{threadId:'session',turn:{id:'native-turn',status:'completed'}}}); }
});
`, { mode: 0o700 });
  const events: EventPayload[] = [];
  const runner = await openRunner({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env }, e => events.push(e), () => {}, () => {});
  try {
    await runner.send("hello", "local-turn");
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: "question.request", requestId: "call_q" })));
    expect(events.filter(e => e.type === "message.done")).toEqual([]);
    expect(runner.answerQuestion!("call_q", { outcome: "answered", answers: { "0": { selected: [1] } } })).toBe("ok");
    await vi.waitFor(() => expect(events).toContainEqual({ type: "turn.done" }));
    expect(readFileSync(seen, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line).params)).toEqual([{ threadId: "session", expectedTurnId: "native-turn", input: [{ type: "text", text: "Blue" }] }]);
  } finally { await runner.close(); rmSync(root, { recursive: true, force: true }); }
});
// A Doan-account turn's end reads usage on the run's own connection, never a new process.
describe("usage at a turn's end", () => {
  const usageReply = { rate_limits_available: true, rate_limits: { five_hour: { utilization: 12, resets_at: null } } };
  function fakeClaude(root: string): string {
    const command = join(root, "claude");
    writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const log = ${JSON.stringify(join(root, "seen"))};
fs.appendFileSync(log, JSON.stringify({ start: process.pid }) + '\\n');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line); fs.appendFileSync(log, line + '\\n');
 if(r.type==='control_request' && !(r.request.subtype==='get_usage' && process.env.FAKE_NO_USAGE)) send({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:r.request.subtype==='get_usage'?${JSON.stringify(usageReply)}:{commands:[],models:[],account:{}}}});
 if(r.type==='user' && process.env.FAKE_LIMIT) setTimeout(() => {
  // As Claude Code 2.1.319 refuses a turn on the usage limit (fixtures/claude-rate-limit-transcripts.json).
  const text = "You've hit your 5-hour limit · resets 10:10pm (Asia/Seoul)";
  send({type:'assistant',parent_tool_use_id:null,error:'rate_limit',message:{id:'m',model:'<synthetic>',role:'assistant',content:[{type:'text',text}]}});
  send({type:'result',subtype:'success',is_error:true,result:text,user_message_uuids:[r.uuid],session_id:r.session_id});
 }, 0);
 else if(r.type==='user') setTimeout(() => {
  send({type:'assistant',parent_tool_use_id:null,message:{id:'m',role:'assistant',content:[{type:'text',text:process.env.FAKE_FAIL?'':'hello'}]}});
  send(process.env.FAKE_FAIL ? {type:'result',subtype:'error_during_execution',is_error:true,errors:['failed'],session_id:r.session_id} : {type:'result',subtype:'success',is_error:false,result:'hello',user_message_uuids:[r.uuid],session_id:r.session_id});
 }, Number(process.env.FAKE_RESULT_MS || 0));
}).on('close', () => setTimeout(() => process.exit(0), Number(process.env.FAKE_EXIT_MS || 0)));
`, { mode: 0o700 });
    return command;
  }
  const seen = (root: string) => readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>);
  it("asks the open Claude Query for usage once the turn is done, before its input closes", async () => {
    const root = mkdtempSync(join(tmpdir(), "doan-usage-claude-")), command = fakeClaude(root);
    const replies: unknown[] = [];
    const usageAtTurnEnd = vi.fn(async (read: () => Promise<unknown>) => { replies.push(await read()); });
    const events: EventPayload[] = []; const exited = vi.fn();
    const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root }, usageAtTurnEnd }, e => events.push(e), exited, () => {});
    try {
      await runner.send("hello", "local-turn");
      expect(events).toContainEqual({ type: "turn.done" });
      expect(usageAtTurnEnd).toHaveBeenCalledOnce();
      expect(replies).toEqual([usageReply]);
      const lines = seen(root);
      expect(lines.filter(line => "start" in line)).toHaveLength(1);
      expect(lines.filter(line => line.type === "control_request").map(line => (line.request as { subtype: string }).subtype)).toEqual(["initialize", "get_usage"]);
      expect((lines.find(line => (line.request as { subtype?: string } | undefined)?.subtype === "get_usage")!.request as Record<string, unknown>).skip_behaviors).toBe(true);
    } finally { await runner.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce()); rmSync(root, { recursive: true, force: true }); }
  }, 15000);
  // The service schedules the stopped message for the reset this read reports (service.ts limitEnded).
  it("asks for usage after a turn the usage limit stopped too, saying so", async () => {
    const root = mkdtempSync(join(tmpdir(), "doan-usage-claude-")), command = fakeClaude(root);
    const calls: (true | undefined)[] = [], replies: unknown[] = [];
    const usageAtTurnEnd = vi.fn(async (read: () => Promise<unknown>, limit?: true) => { calls.push(limit); replies.push(await read()); });
    const events: EventPayload[] = []; const exited = vi.fn();
    const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root, FAKE_LIMIT: "1" }, usageAtTurnEnd }, e => events.push(e), exited, () => {});
    try {
      await runner.send("hello", "local-turn");
      expect(events).toContainEqual(expect.objectContaining({ type: "turn.failed", code: "rate_limited" }));
      expect(calls).toEqual([true]);
      expect(replies).toEqual([usageReply]);
    } finally { await runner.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce()); rmSync(root, { recursive: true, force: true }); }
  }, 15000);
  it("sends no usage request when the hook declines to read, and none after a failed turn", async () => {
    for (const fail of [false, true]) {
      const root = mkdtempSync(join(tmpdir(), "doan-usage-claude-")), command = fakeClaude(root);
      const usageAtTurnEnd = vi.fn(async () => {});
      const exited = vi.fn();
      const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root, ...(fail ? { FAKE_FAIL: "1" } : {}) }, usageAtTurnEnd }, () => {}, exited, () => {});
      try {
        await runner.send("hello", "local-turn");
        expect(usageAtTurnEnd).toHaveBeenCalledTimes(fail ? 0 : 1);
        expect(seen(root).filter(line => (line.request as { subtype?: string } | undefined)?.subtype === "get_usage")).toEqual([]);
      } finally { await runner.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce()); rmSync(root, { recursive: true, force: true }); }
    }
  }, 30000);
  // The next send waits for this process (service.ts EXIT_WAIT_MS) while the read keeps its input open. A CLI that never
  // answers and exits slowly must still let a send right after turn.done, and a queue flushed then, go out.
  describe("with a CLI that never answers the usage request", () => {
    function serviceOn(root: string) {
      const command = fakeClaude(root), store = new ConversationStore(root);
      const env = { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root, FAKE_NO_USAGE: "1", FAKE_EXIT_MS: "2100", FAKE_RESULT_MS: "500" };
      const service = new ConversationService(store, async (_request, stored) => ({
        command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env, ...(stored ? { sessionId: stored.session.sessionId } : {}),
        usageAtTurnEnd: read => read().then(() => {}, () => {}),
      }), openRunner, () => {});
      return { store, service, start: () => service.start({ root, mode: "new", runtime: "claude", canvas: { path: ".doan/canvases/a.html" }, text: "hello", anchors: [] }) };
    }
    const types = (h: ReturnType<typeof serviceOn>, id: string, type: string) => h.store.read(id).filter(e => e.type === type);
    const asked = (root: string) => seen(root).filter(line => (line.request as { subtype?: string } | undefined)?.subtype === "get_usage");
    it("takes a send right after turn.done", async () => {
      const root = mkdtempSync(join(tmpdir(), "doan-usage-silent-")), h = serviceOn(root);
      try {
        const id = (await h.start()).conversationId;
        await vi.waitFor(() => expect(types(h, id, "turn.done")).toHaveLength(1), { timeout: 5000, interval: 10 });
        await h.service.send(id, "next", []);
        await vi.waitFor(() => expect(types(h, id, "turn.done")).toHaveLength(2), { timeout: 5000, interval: 20 });
        expect(asked(root).length).toBeGreaterThan(0);
      } finally { await h.service.quit(); rmSync(root, { recursive: true, force: true }); }
    }, 30000);
    it("sends a queue flushed at turn.done", async () => {
      const root = mkdtempSync(join(tmpdir(), "doan-usage-silent-")), h = serviceOn(root);
      try {
        const id = (await h.start()).conversationId;
        h.service.queue(id, { text: "queued", anchors: [] });
        await vi.waitFor(() => expect(types(h, id, "user.message")).toHaveLength(2), { timeout: 20000, interval: 20 });
        expect(types(h, id, "user.message").at(-1)).toMatchObject({ text: "queued" });
        expect(asked(root).length).toBeGreaterThan(0);
      } finally { await h.service.quit(); rmSync(root, { recursive: true, force: true }); }
    }, 30000);
  });
  it("reads account/rateLimits/read on the conversation's live Codex server after each done turn", async () => {
    const root = mkdtempSync(join(tmpdir(), "doan-usage-codex-")), command = join(root, "codex");
    writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const log = ${JSON.stringify(join(root, "seen"))};
fs.appendFileSync(log, JSON.stringify({ start: process.pid }) + '\\n');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
let turns = 0;
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line); fs.appendFileSync(log, line + '\\n');
 if(r.method==='initialize') send({id:r.id,result:{}});
 if(r.method==='thread/start') send({id:r.id,result:{thread:{id:'session'},approvalPolicy:'on-request',sandbox:{type:'readOnly'}}});
 if(r.method==='config/read') send({id:r.id,result:{config:{}}});
 if(r.method==='account/rateLimits/read') send({id:r.id,result:{rateLimits:{primary:{usedPercent:21,windowDurationMins:300}}}});
 if(r.method==='turn/start') { const id = 'native-' + (++turns); send({id:r.id,result:{turn:{id}}}); send({method:'turn/completed',params:{threadId:'session',turn:{id,status:'completed'}}}); }
});
`, { mode: 0o700 });
    const replies: unknown[] = [];
    const usageAtTurnEnd = vi.fn(async (read: () => Promise<unknown>) => { replies.push(await read()); });
    const events: EventPayload[] = []; const exited = vi.fn();
    const runner = await openRunner({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env, usageAtTurnEnd }, e => events.push(e), exited, () => {});
    try {
      await runner.send("one", "turn-1"); await vi.waitFor(() => expect(replies).toHaveLength(1));
      await runner.send("two", "turn-2"); await vi.waitFor(() => expect(replies).toHaveLength(2));
      expect(replies).toEqual([{ rateLimits: { primary: { usedPercent: 21, windowDurationMins: 300 } } }, { rateLimits: { primary: { usedPercent: 21, windowDurationMins: 300 } } }]);
      expect(seen(root).filter(line => "start" in line)).toHaveLength(1);
      expect(events.filter(e => e.type === "turn.done")).toHaveLength(2);
      expect(events.some(e => e.type === "turn.failed")).toBe(false);
    } finally { await runner.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce()); rmSync(root, { recursive: true, force: true }); }
  }, 15000);
  it("reads Codex usage after a turn the usage limit stopped, and not after another failure", async () => {
    const root = mkdtempSync(join(tmpdir(), "doan-usage-codex-")), command = join(root, "codex");
    writeFileSync(command, `#!/usr/bin/env node
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
let turns = 0;
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line);
 if(r.method==='initialize') send({id:r.id,result:{}});
 if(r.method==='thread/start') send({id:r.id,result:{thread:{id:'session'},approvalPolicy:'on-request',sandbox:{type:'readOnly'}}});
 if(r.method==='config/read') send({id:r.id,result:{config:{}}});
 if(r.method==='account/rateLimits/read') send({id:r.id,result:{rateLimits:{primary:{usedPercent:100,windowDurationMins:300,resetsAt:1794057000},rateLimitReachedType:'primary'}}});
 if(r.method==='turn/start') { const id = 'native-' + (++turns); send({id:r.id,result:{turn:{id}}}); send({method:'turn/completed',params:{threadId:'session',turn:{id,status:'failed',error:{message:turns===1?'Rate limit reached':'Something else broke'}}}}); }
});
`, { mode: 0o700 });
    const calls: (true | undefined)[] = [];
    const usageAtTurnEnd = vi.fn(async (read: () => Promise<unknown>, limit?: true) => { await read(); calls.push(limit); });
    const events: EventPayload[] = []; const exited = vi.fn();
    const runner = await openRunner({ command, runtime: "codex", owner: doanOwner("codex"), cwd: root, configDir: root, env: process.env, usageAtTurnEnd }, e => events.push(e), exited, () => {});
    try {
      await runner.send("one", "turn-1"); await vi.waitFor(() => expect(calls).toEqual([true]));
      await runner.send("two", "turn-2"); await vi.waitFor(() => expect(events.filter(e => e.type === "turn.failed")).toHaveLength(2));
      expect(events.filter(e => e.type === "turn.failed").map(e => e.type === "turn.failed" && e.code)).toEqual(["rate_limited", "unknown"]);
      expect(calls).toEqual([true]);
    } finally { await runner.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce()); rmSync(root, { recursive: true, force: true }); }
  }, 15000);
});
// A done turn's first prompt_suggestion reaches the suggested hook once; sent after input closes. FAKE_MODE: done, twice,
// none, early (before the result), failed, hold (no result). FAKE_SUGGEST_MS delays it.
describe("prompt suggestions", () => {
  const usageReply = { rate_limits_available: true, rate_limits: {} };
  function suggestClaude(root: string): string {
    const command = join(root, "claude");
    writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const log = ${JSON.stringify(join(root, "seen"))};
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
const suggest = text => send({type:'prompt_suggestion',suggestion:text,uuid:'00000000-0000-4000-8000-0000000000a1',session_id:'s'});
const mode = process.env.FAKE_MODE || 'done';
process.on('SIGTERM', () => { fs.appendFileSync(log, JSON.stringify({ signal: 'SIGTERM' }) + '\\n'); process.exit(143); });
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
 const r = JSON.parse(line); fs.appendFileSync(log, line + '\\n');
 if(r.type==='control_request') send({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:r.request.subtype==='get_usage'?${JSON.stringify(usageReply)}:{commands:[],models:[],account:{}}}});
 if(r.type!=='user' || mode==='hold') return;
 if(mode==='early') suggest('Too early');
 send({type:'assistant',parent_tool_use_id:null,message:{id:'m',role:'assistant',content:[{type:'text',text:'hello'}]}});
 send(mode==='failed' ? {type:'result',subtype:'error_during_execution',is_error:true,errors:['failed'],session_id:r.session_id} : {type:'result',subtype:'success',is_error:false,result:'hello',user_message_uuids:[r.uuid],session_id:r.session_id});
}).on('close', () => {
 fs.appendFileSync(log, JSON.stringify({ closed: true }) + '\\n');
 setTimeout(() => {
  if(mode!=='none' && mode!=='early') { suggest('  Run the\\ntests  '); if(mode==='twice') suggest('Second'); }
  setTimeout(() => process.exit(0), 20);
 }, Number(process.env.FAKE_SUGGEST_MS || 0));
});
`, { mode: 0o700 });
    return command;
  }
  const seen = (root: string) => readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>);
  async function run(env: Record<string, string>, body: (h: { runner: Awaited<ReturnType<typeof openRunner>>; events: EventPayload[]; suggested: ReturnType<typeof vi.fn>; exited: ReturnType<typeof vi.fn>; root: string }) => Promise<void>, extra: Partial<Parameters<typeof openRunner>[0]> = {}) {
    const root = mkdtempSync(join(tmpdir(), "doan-suggest-claude-")), command = suggestClaude(root);
    const events: EventPayload[] = [], suggested = vi.fn(), exited = vi.fn();
    const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: { PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root, ...env }, suggested, ...extra } as Parameters<typeof openRunner>[0], e => events.push(e), exited, () => {});
    try { await body({ runner, events, suggested, exited, root }); }
    finally { await runner.close(); await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 5000 }); rmSync(root, { recursive: true, force: true }); }
  }
  it("asks Claude Code for suggestions and passes the first one after a done turn on once, cleaned", async () => {
    await run({ FAKE_MODE: "twice" }, async ({ runner, events, suggested, exited, root }) => {
      await runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
      expect(events).toContainEqual({ type: "turn.done" });
      expect(suggested.mock.calls).toEqual([["Run the tests", "turn-1"]]);
      const init = seen(root).find(line => (line.request as { subtype?: string } | undefined)?.subtype === "initialize");
      expect((init!.request as Record<string, unknown>).promptSuggestions).toBe(true);
    });
  }, 15000);
  it.each([["a failed turn", "failed"], ["a frame before the turn's result", "early"], ["a turn with no suggestion", "none"]])("passes nothing on after %s", async (_name, mode) => {
    await run({ FAKE_MODE: mode }, async ({ runner, suggested, exited }) => {
      await runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
      expect(suggested).not.toHaveBeenCalled();
    });
  }, 15000);
  it("passes nothing on after a stopped turn", async () => {
    await run({ FAKE_MODE: "hold" }, async ({ runner, events, suggested, exited, root }) => {
      const sending = runner.send("hello", "turn-1").catch(() => {});
      await vi.waitFor(() => expect(seen(root).some(line => line.type === "user")).toBe(true));
      await runner.stop(); await sending;
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
      expect(events.some(e => e.type === "turn.done")).toBe(false);
      expect(suggested).not.toHaveBeenCalled();
    });
  }, 15000);
  it("reads usage before the input closes and passes the suggestion on after it, within the usage cap", async () => {
    const order: string[] = [];
    const usageAtTurnEnd = vi.fn(async (read: () => Promise<unknown>) => { await read(); order.push("usage"); });
    await run({ FAKE_MODE: "done" }, async ({ runner, exited }) => {
      await runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
      expect(order).toEqual(["usage", "suggested"]);
    }, { usageAtTurnEnd, suggested: () => { order.push("suggested"); } });
  }, 15000);
  // A done turn's process that only waits for its suggestion is ended by the conversation's next send at once
  // (runners.turnEnd.test.ts covers the decision); a suggestion that comes after that belongs to no one.
  it("drops a suggestion that comes after the next send asked to end the process", async () => {
    let finish = () => {};
    const usageAtTurnEnd = vi.fn(async () => { await new Promise<void>(resolve => { finish = resolve; }); });
    await run({ FAKE_MODE: "done" }, async ({ runner, suggested, exited }) => {
      const sending = runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(usageAtTurnEnd).toHaveBeenCalledOnce());
      expect(runner.endAfterTurn!()).toBe("later");
      finish();
      await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce(), { timeout: 3000 });
      expect(suggested).not.toHaveBeenCalled();
      await sending;
    }, { usageAtTurnEnd });
  }, 15000);
});

// The run's Fast as each provider takes it. Claude opens a process per turn, so its flag-tier setting goes
// on every run with Fast; Codex names the tier on every doan turn (serviceTierForTurn holds for that turn only).
describe("fast arguments", () => {
  it("sets Claude's flag-tier fastMode only on a run with Fast", () => {
    expect(claudeFastSettings(true)).toEqual({ settings: { fastMode: true } });
    expect(claudeFastSettings(false)).toEqual({});
    expect(claudeFastSettings(undefined)).toEqual({});
  });
  it("names Codex's tier on every turn, standard included", () => {
    expect(codexServiceTierForTurn(true)).toEqual({ serviceTierForTurn: "priority" });
    expect(codexServiceTierForTurn(false)).toEqual({ serviceTierForTurn: "default" });
  });
});

// Fast on the wire. The fakes record argv and stdin lines; the SDK carries Options.settings to the CLI.
function fastClaude(root: string): string {
  const command = join(root, "claude");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, JSON.stringify(process.argv.slice(2)) + '\\n');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
const reason = process.env.FAKE_REASON;
const models = [{value:'default',displayName:'Default',description:'',supportsEffort:true,supportedEffortLevels:['low'],supportsFastMode:true},{value:'haiku',displayName:'Haiku',description:'',supportsEffort:false}];
readline.createInterface({input:process.stdin}).on('line', line => {
 fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, line + '\\n');
 const r = JSON.parse(line);
 if(r.type==='control_request') send({type:'control_response',response:{subtype:'success',request_id:r.request_id,response:{commands:[],models,account:{},fast_mode_state:'off',...(reason?{fast_mode_disabled_reason:reason}:{})}}});
 if(r.type==='user') { send({type:'result',subtype:'success',is_error:false,result:'ok',user_message_uuids:[r.uuid],session_id:r.session_id,fast_mode_state:'off',fast_mode_disabled_reason:'free'}); process.stdin.pause(); setTimeout(()=>process.exit(0),20); }
});
`, { mode: 0o700 });
  return command;
}
const claudeEnv = (root: string, extra: Record<string, string> = {}) => ({ PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: root, ...extra });
describe("fast on the wire", () => {
  it("puts fastMode on a Claude run with Fast only, and records the turn that ran without it", async () => {
    for (const fast of [true, false]) {
      const root = mkdtempSync(join(tmpdir(), "doan-claude-fast-")), command = fastClaude(root);
      const events: EventPayload[] = [];
      try {
        const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: claudeEnv(root), ...(fast ? { fast: true as const } : {}) }, e => events.push(e), () => {}, () => {});
        await runner.send("hello", "turn"); await runner.close();
        expect(readFileSync(join(root, "seen"), "utf8").includes("fastMode")).toBe(fast);
        expect(events.filter(e => e.type === "fast.unused")).toEqual(fast ? [{ type: "fast.unused", reason: "plan", turnedOff: true }] : []);
        expect(events.at(-1)).toEqual({ type: "turn.done" });
      } finally { rmSync(root, { recursive: true, force: true }); }
    }
  }, 30000);
  it("reads Claude's list with fastMode and marks Fast rows unavailable for an account-wide reason, sending no prompt", async () => {
    for (const [reason, unavailable] of [["extra_usage_disabled", "extra_usage"], ["free", "plan"], ["preference", "policy"], ["model_not_allowed", undefined], ["", undefined]] as const) {
      const root = mkdtempSync(join(tmpdir(), "doan-claude-fast-list-")), command = fastClaude(root);
      try {
        const listed = await listModels({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: claudeEnv(root, reason ? { FAKE_REASON: reason } : {}) }, () => {}, () => {});
        expect(listed.models).toEqual([
          { id: "default", label: "Default", default: true, efforts: ["low"], fast: unavailable ? { unavailable } : {} },
          { id: "haiku", label: "Haiku", default: false },
        ]);
        const seen = readFileSync(join(root, "seen"), "utf8");
        expect(seen).toContain("fastMode"); expect(seen).not.toContain('"type":"user"');
      } finally { rmSync(root, { recursive: true, force: true }); }
    }
  }, 60000);
  it("names the tier on every Codex turn, standard included, the first after a resume too", async () => {
    const turns = (root: string) => seenLines(root).filter(r => r.method === "turn/start").map(r => r.params?.serviceTierForTurn);
    const doan = mkdtempSync(join(tmpdir(), "doan-codex-fast-")), events: EventPayload[] = [];
    const runner = await openRunner({ command: modeCodex(doan), runtime: "codex", owner: CODEX_OWNER, cwd: doan, configDir: doan, env: process.env, fast: true }, e => events.push(e), () => {}, () => {});
    try {
      const choices = [undefined, { permissionMode: "default" as const }, { permissionMode: "default" as const, fast: true as const }];
      for (const [i, choice] of choices.entries()) { await runner.send("x", `t${i}`, undefined, choice); await vi.waitFor(() => expect(events.filter(e => e.type === "turn.done")).toHaveLength(i + 1)); }
      // The first turn runs on the start's Fast; a send's choice names its own.
      expect(turns(doan)).toEqual(["priority", "default", "priority"]);
    } finally { await runner.close(); rmSync(doan, { recursive: true, force: true }); }
    const resumed = mkdtempSync(join(tmpdir(), "doan-codex-fast-resume-")), again: EventPayload[] = [];
    const restarted = await openRunner({ command: modeCodex(resumed), runtime: "codex", owner: CODEX_OWNER, cwd: resumed, configDir: resumed, env: process.env, sessionId: "session" }, e => again.push(e), () => {}, () => {});
    try {
      await restarted.send("x", "t1", undefined, { permissionMode: "default" }); await vi.waitFor(() => expect(again).toContainEqual({ type: "turn.done" }));
      expect(seenLines(resumed).filter(r => r.method === "thread/resume")).toHaveLength(1);
      expect(turns(resumed)).toEqual(["default"]);
    } finally { await restarted.close(); rmSync(resumed, { recursive: true, force: true }); }
  });
});

// Pins for paths that keep a run's Fast. The SDK hands Options.settings to the CLI as `--settings <json>`, so the argv
// value is read, not only searched for.
const settingsOf = (argv: string[]) => { const at = argv.indexOf("--settings"); return at < 0 ? undefined : JSON.parse(argv[at + 1]!) as unknown; };
describe("fast kept", () => {
  it("resumes a Claude session with Fast: --resume and settings fastMode true on the same run", async () => {
    const root = mkdtempSync(join(tmpdir(), "doan-claude-fast-resume-")), command = fastClaude(root);
    try {
      const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: claudeEnv(root), sessionId: "11111111-1111-4111-8111-111111111111", fast: true }, () => {}, () => {}, () => {});
      await runner.send("hello", "turn"); await runner.close();
      const runs = readFileSync(join(root, "seen"), "utf8").split("\n").filter(line => line.startsWith("[")).map(line => JSON.parse(line) as string[]);
      expect(runs).toHaveLength(1);
      expect(runs[0]!.some(arg => arg === "--resume=11111111-1111-4111-8111-111111111111" || arg === "--resume")).toBe(true);
      expect(settingsOf(runs[0]!)).toEqual({ fastMode: true });
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 15000);
  it("adds a Send now message to the running Fast Claude run without opening another", async () => {
    const root = mkdtempSync(join(tmpdir(), "doan-claude-fast-steer-")), real = steerClaude(root), command = join(root, "claude-wrapper");
    renameSync(real, join(root, "claude-real"));
    writeFileSync(command, `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(join(root, "argv"))}, JSON.stringify(process.argv.slice(2)) + '\\n');
require('node:child_process').spawn(${JSON.stringify(join(root, "claude-real"))}, process.argv.slice(2), { stdio: 'inherit', env: process.env }).on('exit', code => process.exit(code ?? 0));
`, { mode: 0o700 });
    const seq: unknown[] = [];
    const runner = await openRunner({ command, runtime: "claude", owner: doanOwner("claude"), cwd: root, configDir: root, env: claudeEnv(root, { FAKE_STEER: "fold" }), fast: true, steerConsumed: (id: string) => seq.push({ consumed: id }) } as Parameters<typeof openRunner>[0], e => seq.push(e), () => {}, () => {});
    try {
      const sending = runner.send("hello", "turn-1");
      await vi.waitFor(() => expect(seq).toContainEqual(expect.objectContaining({ type: "activity" })));
      await runner.steer!("Extra note", "turn-1", STEER_ID);
      await sending;
      expect(seq).toContainEqual({ consumed: STEER_ID }); expect(seq.at(-1)).toEqual({ type: "turn.done" });
      const runs = readFileSync(join(root, "argv"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as string[]);
      expect(runs).toHaveLength(1);
      expect(settingsOf(runs[0]!)).toEqual({ fastMode: true });
      expect(userLines(root).map(r => (r.message as { content: string }).content)).toEqual(["hello", "Extra note"]);
    } finally { await runner.close(); rmSync(root, { recursive: true, force: true }); }
  }, 20000);
});
