import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { doanOwner } from "./owner.fixture";
import { listGrokSkills, listSkills } from "./runners";
import type { Prepared } from "./service";

const FIXTURE = join(__dirname, "fixtures", "grok-available-commands.json");
// A fake `grok --trust agent stdio` that replays one recorded session/new (FAKE_GROK names the scenario) with the
// fixture's placeholders swapped for real folders: setup phases as _x.ai/session/setup, the answer where it came, and
// each available_commands_update. FAKE_GROK_CUT=<n> replays only the first n events and then stays silent;
// FAKE_GROK_EXIT exits after them. The answer and what follows it go out in one write, as they can arrive together;
// FAKE_GROK_LATE holds the last line back 200 ms. FAKE_GROK_NO_SETTER never answers session/set_config_option. FAKE_GROK_EVENTS replaces the scenario's events. Any other request gets an empty result. Every client line goes to <root>/seen.
function fakeGrok(root: string): string {
  const command = join(root, "grok");
  writeFileSync(command, `#!/usr/bin/env node
const fs = require('node:fs'); const readline = require('node:readline');
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
const swap = text => text.replaceAll('/__ROOT__', ${JSON.stringify(join(root, "root"))}).replaceAll('/__HOME__', ${JSON.stringify(join(root, "home"))});
const scenario = process.env.FAKE_GROK_EVENTS ? { events: JSON.parse(process.env.FAKE_GROK_EVENTS) } : JSON.parse(swap(fs.readFileSync(${JSON.stringify(FIXTURE)}, 'utf8'))).scenarios[process.env.FAKE_GROK];
const cut = process.env.FAKE_GROK_CUT ? Number(process.env.FAKE_GROK_CUT) : scenario.events.length;
const sid = 'grok-session-1';
readline.createInterface({input:process.stdin}).on('line', line => {
 fs.appendFileSync(${JSON.stringify(join(root, "seen"))}, line + '\\n');
 const r = JSON.parse(line);
 if (r.method === 'initialize') send({jsonrpc:'2.0',id:r.id,result:{protocolVersion:1,agentCapabilities:{loadSession:true},authMethods:[]}});
 else if (r.method === 'session/new') {
  let answered = false, out = [];
  const send = value => out.push(JSON.stringify(value));
  for (const e of scenario.events.slice(0, cut)) {
   if (e.type === 'setup') send({jsonrpc:'2.0',method:'_x.ai/session/setup',params:{method:'session/new',phase:e.phase,sessionId:answered?sid:null}});
   else if (e.type === 'session_response') { answered = true; send({jsonrpc:'2.0',id:r.id,result:{sessionId:sid}}); }
   else if (e.type === 'available_commands_update') send({jsonrpc:'2.0',method:'session/update',params:{sessionId:sid,update:{sessionUpdate:'available_commands_update',availableCommands:e.availableCommands}}});
  }
  if (!answered) send({jsonrpc:'2.0',id:r.id,result:{sessionId:sid}});
  const late = process.env.FAKE_GROK_LATE ? out.pop() : null;
  process.stdout.write(out.map(l => l + '\\n').join(''));
  if (late) setTimeout(() => process.stdout.write(late + '\\n'), 200);
  if (process.env.FAKE_GROK_EXIT) process.exit(0);
 }
 else if (r.id !== undefined && !(r.method === 'session/set_config_option' && process.env.FAKE_GROK_NO_SETTER)) send({jsonrpc:'2.0',id:r.id,result:{}});
});
`, { mode: 0o700 });
  return command;
}
let root: string;
const repo = () => join(root, "root", "repo");
function layout() {
  mkdirSync(join(repo(), ".git"), { recursive: true });
  for (const path of [".grok/skills/doan/SKILL.md", ".agents/skills/alpha/SKILL.md", ".agents/skills/dup/SKILL.md", ".claude/skills/compact/SKILL.md", ".claude/commands/beta.md", "sub/.agents/skills/gamma/SKILL.md"]) {
    mkdirSync(dirname(join(repo(), path)), { recursive: true }); writeFileSync(join(repo(), path), "");
  }
  mkdirSync(join(root, "root", "outside", "escape"), { recursive: true }); writeFileSync(join(root, "root", "outside", "escape", "SKILL.md"), "");
  symlinkSync(join(root, "root", "outside", "escape"), join(repo(), ".agents", "skills", "escape"));
  mkdirSync(join(root, "root", "repo-empty"), { recursive: true });
}
function input(scenario: string, extra: { cwd?: string; installed?: string; env?: Record<string, string>; sources?: Prepared["sources"] } = {}): Prepared {
  return { ...(extra.sources ? { sources: extra.sources } : {}), command: fakeGrok(root), args: ["--trust", "agent", "stdio"], runtime: "grok", owner: doanOwner("grok"), cwd: extra.cwd ?? repo(), configDir: root,
    env: { PATH: process.env.PATH ?? "", HOME: join(root, "home"), FAKE_GROK: scenario, ...extra.env }, installed: extra.installed ?? "1.0.98" };
}
const seen = () => readFileSync(join(root, "seen"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l) as { method?: string });
beforeEach(() => { root = realpathSync.native(mkdtempSync(join(tmpdir(), "doan-grok-list-"))); layout(); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe("listSkills for Grok", () => {
  it("reads the repository's skills and the table's commands from its own session, then ends the process", async () => {
    const exited = vi.fn(), stops: (() => Promise<void>)[] = [];
    const rows = await listSkills(input("trusted-fenced-fresh-profile"), exited, stop => { stops.push(stop); });
    expect(rows).toEqual([
      { kind: "skill", name: "alpha", description: expect.any(String) },
      { kind: "skill", name: "dup", description: expect.any(String) },
      { kind: "skill", name: "beta", description: expect.any(String) },
      { kind: "command", name: "compact", description: "Compress conversation history to save context window" },
      { kind: "command", name: "session-info", description: "Show session details (model, turns, context usage)" },
    ]);
    expect(stops).toHaveLength(1);
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
    // No prompt, and no session/close: it would not remove the session folder (T1).
    const methods = seen().map(l => l.method);
    expect(methods).not.toContain("session/prompt");
    expect(methods).not.toContain("session/close");
  });
  it("waits past the answer for the update after response_ready", async () => {
    // Here the only updates come after the answer and after response_ready.
    expect((await listSkills(input("trusted-fenced-subfolder", { cwd: join(repo(), "sub") }), () => {}, () => {})).filter(r => r.kind === "skill").map(r => r.name))
      .toEqual(["gamma", "alpha", "dup", "beta"]);
  });
  // The answer can share a chunk with the lines after it, which are read before the answer is: a list before
  // response_ready must not be taken for the whole one.
  it("keeps the order of the lines that arrive with the answer", async () => {
    const path = (name: string) => join(repo(), ".agents", "skills", name, "SKILL.md");
    const list = (...names: string[]) => ({ type: "available_commands_update", availableCommands: [{ name: "compact", description: "Compress." },
      ...names.map(name => ({ name, description: `${name}.`, _meta: { scope: "local", path: path(name), bareName: name } }))] });
    const events = [{ type: "setup", phase: "agent_build" }, { type: "session_response" }, list("alpha"), { type: "setup", phase: "response_ready" }, list("alpha", "dup")];
    expect((await listSkills(input("custom", { env: { FAKE_GROK_EVENTS: JSON.stringify(events), FAKE_GROK_LATE: "1" } }), () => {}, () => {})).filter(r => r.kind === "skill").map(r => r.name))
      .toEqual(["alpha", "dup"]);
  });
  // Grok takes no additionalDirectories and --trust covers the cwd's repository only, so a linked source's skills are
  // never listed, even should Grok report one.
  it("lists no skill of a linked source", async () => {
    const linked = join(root, "linked"), skill = join(linked, ".agents", "skills", "lib", "SKILL.md");
    mkdirSync(dirname(skill), { recursive: true }); writeFileSync(skill, "");
    const events = [{ type: "session_response" }, { type: "setup", phase: "response_ready" }, { type: "available_commands_update", availableCommands: [
      { name: "lib", description: "Linked.", _meta: { scope: "local", path: skill, bareName: "lib" } },
      { name: "alpha", description: "Mine.", _meta: { scope: "local", path: join(repo(), ".agents", "skills", "alpha", "SKILL.md"), bareName: "alpha" } },
    ] }];
    const rows = await listSkills(input("custom", { sources: [{ name: "lib", path: linked }], env: { FAKE_GROK_EVENTS: JSON.stringify(events) } }), () => {}, () => {});
    expect(rows.filter(r => r.kind === "skill").map(r => r.name)).toEqual(["alpha"]);
    const opened = seen().find(l => l.method === "session/new") as { params?: Record<string, unknown> };
    expect(opened.params).not.toHaveProperty("additionalDirectories");
  });
  // The wait counts from the session/new answer: a list read sets no mode or model, so a setter that never answers
  // cannot hold it.
  it("reads the list without waiting on a turn's mode setter", async () => {
    const began = Date.now();
    const rows = await listGrokSkills(input("trusted-fenced-fresh-profile", { env: { FAKE_GROK_NO_SETTER: "1" } }), () => {}, () => {}, 2000);
    expect(rows.filter(r => r.kind === "skill").map(r => r.name)).toEqual(["alpha", "dup", "beta"]);
    expect(Date.now() - began).toBeLessThan(5000);
    expect(seen().map(l => l.method)).not.toContain("session/set_config_option");
  }, 15000);
  // Before the answer a list read keeps every phase and list in order, within a bound; past it the read fails at once
  // rather than dropping lines (one of them may be the only response_ready).
  it("fails at once when the server sends more before the answer than a list read keeps", async () => {
    const path = join(repo(), ".agents", "skills", "alpha", "SKILL.md");
    const list = { type: "available_commands_update", availableCommands: [{ name: "alpha", description: "A.", _meta: { scope: "local", path, bareName: "alpha" } }] };
    const tail = [{ type: "session_response" }, { type: "setup", phase: "response_ready" }, list];
    for (const before of [Array.from({ length: 300 }, () => ({ type: "setup", phase: "agent_build" })), Array.from({ length: 9 }, () => list)]) {
      const began = Date.now();
      await expect(listGrokSkills(input("custom", { env: { FAKE_GROK_EVENTS: JSON.stringify([...before, ...tail]) } }), () => {}, () => {}, 5000)).rejects.toThrow("session_unavailable");
      expect(Date.now() - began).toBeLessThan(3000);
    }
  }, 30000);
  // The answer at the front of the chunk resolves before the overflow behind it is read; the read must still fail, so
  // SkillCatalog stores nothing and reads again.
  it("fails when the overflow comes in the answer's own chunk, behind the answer", async () => {
    const path = join(repo(), ".agents", "skills", "alpha", "SKILL.md");
    const list = { type: "available_commands_update", availableCommands: [{ name: "alpha", description: "A.", _meta: { scope: "local", path, bareName: "alpha" } }] };
    const events = [{ type: "session_response" }, { type: "setup", phase: "response_ready" }, ...Array.from({ length: 9 }, () => list)];
    await expect(listGrokSkills(input("custom", { env: { FAKE_GROK_EVENTS: JSON.stringify(events) } }), () => {}, () => {}, 5000)).rejects.toThrow("session_unavailable");
  });
  it("answers the commands alone for a repository without project skills", async () => {
    expect(await listSkills(input("trusted-fenced-empty-repo", { cwd: join(root, "root", "repo-empty") }), () => {}, () => {})).toEqual([
      { kind: "command", name: "compact", description: "Compress conversation history to save context window" },
      { kind: "command", name: "session-info", description: "Show session details (model, turns, context usage)" },
    ]);
  });
  it("lists the skills without commands below the confirmed version or when the version is unknown", async () => {
    for (const installed of ["1.0.97", ""]) {
      const prepared = input("trusted-fenced-fresh-profile", { installed });
      if (!installed) delete prepared.installed;
      expect((await listSkills(prepared, () => {}, () => {})).map(r => r.kind), installed).toEqual(["skill", "skill", "skill"]);
    }
  });
  it("fails, rather than answering, when only updates before response_ready arrive in time", async () => {
    // untrusted-unfenced-first-run: the answer, setup phases and one update, then response_ready never comes.
    const events = (JSON.parse(readFileSync(FIXTURE, "utf8")) as { scenarios: Record<string, { events: { type: string; phase?: string }[] }> }).scenarios["untrusted-unfenced-first-run"]!.events;
    const cut = events.findIndex(e => e.phase === "response_ready");
    const exited = vi.fn();
    await expect(listGrokSkills(input("untrusted-unfenced-first-run", { env: { FAKE_GROK_CUT: String(cut) } }), exited, () => {}, 300)).rejects.toThrow("session_unavailable");
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
  });
  it("fails when the server exits before the list is whole", async () => {
    await expect(listGrokSkills(input("trusted-fenced-subfolder", { env: { FAKE_GROK_CUT: "10", FAKE_GROK_EXIT: "1" } }), () => {}, () => {}, 5000)).rejects.toThrow("process_exited");
  });
});

// Grok keeps every session as <profile>/.grok/sessions/<encoded cwd>/<id>/ and session/close does not remove it, so a
// list read, one per Grok turn end, would pile up folders: main removes that read's folder once its group is gone.
describe("the list read's own Grok session folder", () => {
  const sessions = () => join(root, ".grok", "sessions");
  const folder = (id = "grok-session-1") => join(sessions(), encodeURIComponent(repo()), id);
  const made = (path: string) => { mkdirSync(path, { recursive: true }); writeFileSync(join(path, "chat_history.jsonl"), ""); return path; };
  it("is removed after a read that answered, and only after the group is gone", async () => {
    const own = made(folder()), other = made(folder("conversation-session"));
    let atExit: boolean | undefined;
    const exited = vi.fn(() => { atExit = existsSync(own); });
    await listGrokSkills(input("trusted-fenced-fresh-profile"), exited, () => {});
    await vi.waitFor(() => expect(existsSync(own)).toBe(false));
    expect(atExit).toBe(true);
    expect(existsSync(other)).toBe(true);
    expect(existsSync(dirname(own))).toBe(true);
  });
  it("is removed after a read that failed once it had a session", async () => {
    const own = made(folder());
    await expect(listGrokSkills(input("trusted-fenced-subfolder", { env: { FAKE_GROK_CUT: "10", FAKE_GROK_EXIT: "1" } }), () => {}, () => {}, 5000)).rejects.toThrow("process_exited");
    await vi.waitFor(() => expect(existsSync(own)).toBe(false));
  });
  it("stays when the sessions folder is a link", async () => {
    const real = join(root, "elsewhere"); const own = made(join(real, encodeURIComponent(repo()), "grok-session-1"));
    mkdirSync(join(root, ".grok"), { recursive: true }); symlinkSync(real, sessions());
    const exited = vi.fn();
    await listGrokSkills(input("trusted-fenced-fresh-profile"), exited, () => {});
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(existsSync(own)).toBe(true);
  });
  it("stays, link and target, when the session folder is a link", async () => {
    const target = made(join(root, "target")); mkdirSync(dirname(folder()), { recursive: true }); symlinkSync(target, folder());
    const exited = vi.fn();
    await listGrokSkills(input("trusted-fenced-fresh-profile"), exited, () => {});
    await vi.waitFor(() => expect(exited).toHaveBeenCalledOnce());
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(lstatSync(folder()).isSymbolicLink()).toBe(true);
    expect(existsSync(join(target, "chat_history.jsonl"))).toBe(true);
  });
  it("is logged, not failed, when it cannot be removed", async () => {
    const own = made(folder()); chmodSync(dirname(own), 0o500);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await listGrokSkills(input("trusted-fenced-fresh-profile"), () => {}, () => {})).length).toBeGreaterThan(0);
      await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(expect.stringContaining("Grok list session")));
      expect(existsSync(own)).toBe(true);
    } finally { logged.mockRestore(); chmodSync(dirname(own), 0o700); }
  });
});
