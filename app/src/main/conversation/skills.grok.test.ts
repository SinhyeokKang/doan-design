import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commandLists } from "../../renderer/commandView";
import { passthroughCommands } from "./providerCommands";
import { acpReportedNames, allowedCommands, GROK_LIST_START, SkillCatalog, grokListNext, grokListState, grokRepositoryRoot, parseAcpCommands, parseGrokSkills, type GrokListEvent } from "./skills";
import recorded from "./fixtures/grok-available-commands.json";
import { doanOwner } from "./owner.fixture";

type Scenario = { cwd: string; events: ({ type: string; phase?: string; availableCommands?: unknown[] })[] };
const scenarios = recorded.scenarios as unknown as Record<string, Scenario>;
let base: string;
// The fixture's /__ROOT__ and /__HOME__ become real folders, so real paths (and the linked `escape` skill) are compared.
function real(scenario: string): { cwd: string; updates: unknown[]; events: GrokListEvent[] } {
  const s = scenarios[scenario]!;
  const swap = (text: string) => text.replaceAll("/__ROOT__", join(base, "root")).replaceAll("/__HOME__", join(base, "home"));
  const events: GrokListEvent[] = s.events.flatMap((e): GrokListEvent[] =>
    e.type === "setup" ? [{ kind: "phase", phase: e.phase! }]
      : e.type === "available_commands_update" ? [{ kind: "commands", update: JSON.parse(swap(JSON.stringify({ sessionUpdate: "available_commands_update", availableCommands: e.availableCommands }))) }]
        : []);
  for (const event of events) if (event.kind === "commands") for (const c of (event.update as { availableCommands: { _meta?: { path?: string } }[] }).availableCommands) {
    const path = c._meta?.path;
    if (path && !path.includes("/.agents/skills/escape/")) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, "---\nname: x\n---\n"); }
  }
  mkdirSync(swap(s.cwd), { recursive: true });
  return { cwd: swap(s.cwd), updates: events.flatMap(e => e.kind === "commands" ? [e.update] : []), events };
}
const skill = (name: string, description: string) => ({ kind: "skill" as const, name, description });
const command = (name: string, description: string) => ({ kind: "command" as const, name, description });
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "doan-grok-skills-"));
  mkdirSync(join(base, "root", "repo", ".git"), { recursive: true });
  mkdirSync(join(base, "root", "outside", "escape"), { recursive: true });
  writeFileSync(join(base, "root", "outside", "escape", "SKILL.md"), "---\nname: escape\n---\n");
  mkdirSync(join(base, "root", "repo", ".agents", "skills"), { recursive: true });
  symlinkSync(join(base, "root", "outside", "escape"), join(base, "root", "repo", ".agents", "skills", "escape"));
});
afterEach(() => { rmSync(base, { recursive: true, force: true }); });

describe("parseGrokSkills", () => {
  it("keeps the repository's skills and commands from a recorded list, without doan, a renamed collision or a link outside", () => {
    const { cwd, updates } = real("trusted-fenced-fresh-profile");
    const names = parseGrokSkills(updates.at(-1), grokRepositoryRoot(cwd)).map(s => s.name);
    // escape links out of the repository; local:compact is a project skill Grok renamed for its built-in /compact.
    expect(names).toEqual(["alpha", "dup", "beta"]);
  });
  it("keeps the repo-scope skills above a subfolder cwd up to the repository root", () => {
    const { cwd, updates } = real("trusted-fenced-subfolder");
    expect(grokRepositoryRoot(cwd)).toBe(join(base, "root", "repo"));
    expect(parseGrokSkills(updates.at(-1), grokRepositoryRoot(cwd)).map(s => s.name)).toEqual(["gamma", "alpha", "dup", "beta"]);
  });
  it("leaves out user, bundled and workflow entries and the built-ins", () => {
    for (const scenario of ["untrusted-fenced", "untrusted-unfenced-first-run", "trusted-fenced-empty-repo"]) {
      const { cwd, updates } = real(scenario);
      for (const update of updates) expect(parseGrokSkills(update, grokRepositoryRoot(cwd)), scenario).toEqual([]);
    }
  });
  it("leaves out a project entry whose path is outside the root, relative, missing or not a string", () => {
    const { cwd } = real("trusted-fenced-fresh-profile");
    const root = grokRepositoryRoot(cwd);
    mkdirSync(join(base, "elsewhere"), { recursive: true }); writeFileSync(join(base, "elsewhere", "SKILL.md"), "");
    mkdirSync(join(root, "ok"), { recursive: true }); writeFileSync(join(root, "ok", "SKILL.md"), "");
    const entry = (name: string, path: unknown) => ({ name, description: `${name}.`, _meta: { scope: "local", path, bareName: name, qualifiedName: `local:${name}` } });
    const update = { sessionUpdate: "available_commands_update", availableCommands: [
      entry("far", join(base, "elsewhere", "SKILL.md")), entry("sibling", `${root}-other/SKILL.md`), entry("relative", "ok/SKILL.md"),
      entry("missing", join(root, "gone", "SKILL.md")), entry("number", 7), entry("ok", join(root, "ok", "SKILL.md")),
    ] };
    expect(parseGrokSkills(update, root)).toEqual([skill("ok", "ok.")]);
  });
  // A missing file or a broken link is no skill; any other error fails the read, so no partial list replaces the last
  // one for 30 seconds (POSTMORTEM 2026-11 'readRegular').
  it("fails on a path it cannot check, and still skips a missing file or a broken link", async () => {
    const { cwd } = real("trusted-fenced-fresh-profile");
    const root = grokRepositoryRoot(cwd), entry = (name: string, path: string) => ({ name, description: `${name}.`, _meta: { scope: "local", path, bareName: name } });
    const locked = join(root, ".agents", "skills", "locked"), path = join(locked, "SKILL.md");
    mkdirSync(locked, { recursive: true }); writeFileSync(path, "");
    symlinkSync(join(root, "nowhere"), join(root, ".agents", "skills", "broken"));
    const update = { sessionUpdate: "available_commands_update", availableCommands: [entry("locked", path), entry("broken", join(root, ".agents", "skills", "broken", "SKILL.md")), entry("gone", join(root, "gone", "SKILL.md"))] };
    expect(parseGrokSkills(update, root)).toEqual([skill("locked", "locked.")]);
    chmodSync(locked, 0o000);
    try {
      expect(() => parseGrokSkills(update, root)).toThrow(/EACCES/);
      let clock = 0, reads = 0;
      const catalog = new SkillCatalog(async () => ({ runtime: "grok", configDir: "/p", cwd: root, command: "/fake", env: {}, owner: doanOwner("grok"), installed: "1.0.98" }),
        async () => { reads++; return parseGrokSkills(update, root); }, () => clock);
      await expect(catalog.skills(root, "grok")).rejects.toThrow(/EACCES/);
      chmodSync(locked, 0o755);
      expect(await catalog.skills(root, "grok")).toEqual({ skills: [skill("locked", "locked.")] });
      clock += 1;
      expect(await catalog.skills(root, "grok")).toEqual({ skills: [skill("locked", "locked.")] });
      expect(reads).toBe(2);
    } finally { chmodSync(locked, 0o755); }
  });
  it("applies the shared name, description and row limits", () => {
    const { cwd } = real("trusted-fenced-fresh-profile");
    const root = grokRepositoryRoot(cwd), path = join(root, "s", "SKILL.md");
    mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, "");
    const entry = (name: string, description: unknown = "First.\nSecond.") => ({ name, description, _meta: { scope: "repo", path, bareName: name } });
    expect(parseGrokSkills({ sessionUpdate: "available_commands_update", availableCommands: [
      entry("one"), entry("two words"), entry("a`b"), entry("x".repeat(65)), entry("bare", 3), entry("one", "Again."), "row", null,
    ] }, root)).toEqual([skill("one", "First."), skill("bare", "")]);
    const many = Array.from({ length: 205 }, (_, i) => entry(`s${i}`));
    expect(parseGrokSkills({ sessionUpdate: "available_commands_update", availableCommands: many }, root)).toHaveLength(200);
  });
  it("refuses an update that is not a command list", () => {
    for (const update of [undefined, null, {}, { sessionUpdate: "agent_message_chunk", availableCommands: [] }, { sessionUpdate: "available_commands_update" }])
      expect(() => parseGrokSkills(update, base), JSON.stringify(update)).toThrow("session_unavailable");
  });
});

describe("grokRepositoryRoot", () => {
  it("is the nearest folder holding .git, a worktree's .git file included, else the cwd itself", () => {
    const repo = join(base, "root", "repo"), deep = join(repo, "a", "b");
    mkdirSync(deep, { recursive: true });
    expect(grokRepositoryRoot(deep)).toBe(repo);
    const worktree = join(base, "wt"), inner = join(worktree, "src");
    mkdirSync(inner, { recursive: true }); writeFileSync(join(worktree, ".git"), "gitdir: /x\n");
    expect(grokRepositoryRoot(inner)).toBe(worktree);
    const plain = join(base, "plain");
    mkdirSync(plain);
    expect(grokRepositoryRoot(plain)).toBe(plain);
  });
});

describe("grokListState", () => {
  it("takes the first list after response_ready in every recorded session/new", () => {
    for (const scenario of ["trusted-fenced-fresh-profile", "trusted-fenced-subfolder", "trusted-fenced-broken-mcp", "untrusted-unfenced-first-run"]) {
      const { events } = real(scenario);
      const ready = events.findIndex(e => e.kind === "phase" && e.phase === "response_ready");
      const after = events.slice(ready + 1).find(e => e.kind === "commands");
      expect(grokListState(events), scenario).toEqual({ state: after && scenario.startsWith("trusted") ? "complete" : "empty", update: after!.kind === "commands" ? after!.update : null });
    }
  });
  it("calls a complete list with no project entry empty", () => {
    expect(grokListState(real("trusted-fenced-empty-repo").events).state).toBe("empty");
  });
  it("is incomplete with only the lists that came before response_ready, or with no list after it", () => {
    const { events } = real("untrusted-unfenced-first-run");
    const ready = events.findIndex(e => e.kind === "phase" && e.phase === "response_ready");
    expect(events.slice(0, ready).some(e => e.kind === "commands")).toBe(true);
    expect(grokListState(events.slice(0, ready))).toEqual({ state: "incomplete", ready: false });
    expect(grokListState(events.slice(0, ready + 1))).toEqual({ state: "incomplete", ready: true });
    expect(grokListState([])).toEqual({ state: "incomplete", ready: false });
    expect(grokListState([{ kind: "commands", update: {} }, { kind: "phase", phase: "git_discovery" }])).toEqual({ state: "incomplete", ready: false });
  });
  it("keeps the first list after ready and ignores every later event", () => {
    const first = { kind: "commands" as const, update: { sessionUpdate: "available_commands_update", availableCommands: [] } };
    const done = grokListNext(grokListNext(GROK_LIST_START, { kind: "phase", phase: "response_ready" }), first);
    expect(done).toEqual({ state: "empty", update: first.update });
    expect(grokListNext(done, { kind: "commands", update: { other: true } })).toBe(done);
    expect(grokListNext(done, { kind: "phase", phase: "response_ready" })).toBe(done);
  });
});

describe("Grok commands", () => {
  it("lists the table's commands the server reported, from 1.0.98 on and never at a lower or unknown version", () => {
    const { updates } = real("trusted-fenced-fresh-profile");
    expect(parseAcpCommands("grok", updates.at(-1), "1.0.98")).toEqual([
      command("compact", "Compress conversation history to save context window"),
      command("session-info", "Show session details (model, turns, context usage)"),
    ]);
    expect(parseAcpCommands("grok", updates.at(-1), "1.0.97")).toEqual([]);
    expect(parseAcpCommands("grok", updates.at(-1), undefined)).toEqual([]);
    expect(allowedCommands("grok", "not a version", new Map([["compact", ""]]))).toEqual([]);
  });
  it("passes through no project skill name, so a skill's word gets its skill line", () => {
    const { updates } = real("trusted-fenced-fresh-profile");
    const reported = acpReportedNames(updates.at(-1), "grok")!;
    expect(reported).not.toEqual(expect.arrayContaining(["alpha"]));
    for (const name of ["alpha", "dup", "escape", "beta", "doan", "local:compact"]) expect(reported, name).not.toContain(name);
    expect(passthroughCommands("grok", reported)).toEqual(["always-approve", "feedback", "deep-research", "workflow", "goal", "loop"]);
  });
  // _meta.scope is Grok's contract; another ACP server's rows keep their meaning whatever extension metadata they carry.
  it("leaves other ACP providers' rows alone whatever _meta.scope they carry", () => {
    const update = { sessionUpdate: "available_commands_update", availableCommands: [
      { name: "compact", description: "Compact.", _meta: { scope: "local" } }, { name: "fleet", description: "Fleet.", _meta: { scope: "repo" } },
    ] };
    expect(acpReportedNames(update, "copilot")).toEqual(["compact", "fleet"]);
    expect(acpReportedNames(update, "antigravity")).toEqual(["compact", "fleet"]);
    expect(acpReportedNames(update, "grok")).toEqual([]);
    expect(parseAcpCommands("copilot", update, "1.0.105")).toEqual([command("compact", "Compact.")]);
    expect(parseAcpCommands("grok", update, "1.0.98")).toEqual([]);
  });
  it("keeps user and bundled skill names as passthrough, as before", () => {
    const { updates } = real("untrusted-fenced");
    expect(passthroughCommands("grok", acpReportedNames(updates.at(-1), "grok")!)).toEqual(expect.arrayContaining(["doan", "code-review", "learn-traces"]));
  });
  it("lets a project skill named like a table command win over the command", () => {
    const { cwd } = real("trusted-fenced-fresh-profile");
    const root = grokRepositoryRoot(cwd), path = join(root, ".grok", "skills", "compact", "SKILL.md");
    mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, "");
    // Synthetic: Grok 1.0.98 renames such a skill (local:compact); a later version may report it under its own name.
    const update = { sessionUpdate: "available_commands_update", availableCommands: [
      { name: "compact", description: "Compress history." },
      { name: "session-info", description: "Show session details." },
      { name: "compact", description: "Mine.", _meta: { scope: "local", path, bareName: "compact", qualifiedName: "local:compact" } },
    ] };
    const rows = [...parseGrokSkills(update, root), ...parseAcpCommands("grok", update, "1.0.98")];
    expect(rows).toEqual([skill("compact", "Mine."), command("compact", "Compress history."), command("session-info", "Show session details.")]);
    const lists = commandLists("grok", rows, acpReportedNames(update, "grok")!);
    expect([...lists.skills]).toEqual(["compact"]);
    expect([...lists.commands]).toEqual(["session-info"]);
    expect([...lists.passthrough]).toEqual([]);
  });
});
