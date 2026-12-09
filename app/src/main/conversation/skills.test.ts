import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseAntigravitySkills, parseClaudeSkills, parseCodexSkills, scanAntigravityProjectSkills, SkillCatalog } from "./skills";
import type { Prepared } from "./service";
import type { SkillSummary } from "./types";
// Recorded answers from a probe repository, with generic rows: Claude initializationResult().commands and Codex
// skills/list {cwds: [root], forceReload: true} for an untrusted project.
import claude318 from "./fixtures/skills-claude-2.1.318.json";
import claude284 from "./fixtures/skills-claude-2.1.284.json";
import codex166 from "./fixtures/skills-codex-0.166.0.json";
import codex158 from "./fixtures/skills-codex-0.158.0.json";

const LONG = `long-${"x".repeat(59)}`;
const probe = (name: string, kind = "skill") => ({ kind: "skill" as const, name, description: `Probe ${kind} ${name} for the Doan PoC.` });

describe("parseClaudeSkills", () => {
  it("keeps only the project rows of a recorded answer, at the current and the minimum version, without the source tail", () => {
    const expected = [probe("a"), probe("d"), probe("ends-bang!"), probe(LONG), probe("manual"), probe("Upper-Case"), probe("한글스킬"),
      probe("b", "command"), { kind: "skill", name: "sub:x", description: "Probe nested command x for the Doan PoC." }];
    expect(parseClaudeSkills(claude318.commands)).toEqual(expected);
    expect(parseClaudeSkills(claude284.commands)).toEqual(expected);
  });
  it("leaves out built-in commands, the user-scope doan stub, claude.ai sync rows and MCP prompts", () => {
    expect(parseClaudeSkills([
      { name: "compact", description: "Built-in command.", argumentHint: "", builtin: true },
      { name: "fake-builtin", description: "Looks local. (project)", argumentHint: "", builtin: true },
      { name: "doan", description: "Create and revise design canvases with the doan CLI and app. (user)", argumentHint: "" },
      { name: "synced", description: "Synced skill. (claude.ai sync)", argumentHint: "", aliases: ["anthropic-skills:synced"] },
      { name: "probe:probe-prompt", description: "A prompt. (MCP)", argumentHint: "" },
      { name: "plain", description: "No source tail", argumentHint: "" },
      { name: "kept", description: "Kept. (project)", argumentHint: "" },
    ])).toEqual([{ kind: "skill", name: "kept", description: "Kept." }]);
  });
  // A project skill named doan is hidden too: the name alone tells the stub apart, and hiding such a skill is accepted.
  it("leaves out a project row named doan", () => {
    expect(parseClaudeSkills([{ name: "doan", description: "Repo skill. (project)" }])).toEqual([]);
  });
  it("refuses names that cannot be written as one word in a fixed line", () => {
    expect(parseClaudeSkills([
      { name: "", description: "Empty. (project)" },
      { name: "two words", description: "Space. (project)" },
      { name: "tab\tname", description: "Tab. (project)" },
      { name: "line\nbreak", description: "Newline. (project)" },
      { name: "nb sp", description: "NBSP. (project)" },
      { name: "tick`name", description: "Backtick. (project)" },
      { name: "nul\u0000name", description: "Control. (project)" },
      { name: `${LONG}y`, description: "65 code units. (project)" },
      { name: LONG, description: "64 code units. (project)" },
      { name: 7, description: "Number. (project)" },
      { description: "No name. (project)" },
      "row", null,
    ])).toEqual([{ kind: "skill", name: LONG, description: "64 code units." }]);
  });
  it("keeps the first row of a name", () => {
    expect(parseClaudeSkills([
      { name: "deploy", description: "First. (project)" },
      { name: "deploy", description: "Second. (project)" },
    ])).toEqual([{ kind: "skill", name: "deploy", description: "First." }]);
  });
  it("keeps only the description's first line, up to 200 code units, and allows an empty one", () => {
    const long = "y".repeat(250);
    expect(parseClaudeSkills([
      { name: "multi", description: "First line\nsecond line (project)" },
      { name: "crlf", description: "First line\r\nsecond (project)" },
      { name: "long", description: `${long} (project)` },
      { name: "pair", description: `${"z".repeat(199)}😀 (project)` },
      { name: "bare", description: " (project)" },
      { name: "tail-only", description: "(project)" },
    ])).toEqual([
      { kind: "skill", name: "multi", description: "First line" },
      { kind: "skill", name: "crlf", description: "First line" },
      { kind: "skill", name: "long", description: "y".repeat(200) },
      // A cut that would split a surrogate pair drops the whole character.
      { kind: "skill", name: "pair", description: "z".repeat(199) },
      { kind: "skill", name: "bare", description: "" },
    ]);
  });
  it("keeps at most 200 rows", () => {
    const rows = Array.from({ length: 250 }, (_, i) => ({ name: `s${i}`, description: `Skill ${i}. (project)` }));
    const parsed = parseClaudeSkills(rows);
    expect(parsed).toHaveLength(200);
    expect(parsed.at(-1)).toEqual({ kind: "skill", name: "s199", description: "Skill 199." });
  });
  it("refuses an answer that is not a list", () => {
    for (const answer of [undefined, null, {}, "commands"]) expect(() => parseClaudeSkills(answer)).toThrow("session_unavailable");
  });
});

describe("parseCodexSkills", () => {
  it("keeps only the repository rows of a recorded answer, at the current and the minimum version", () => {
    const expected = [probe("Upper-Codex"), probe("c"), probe("d"), probe("manualc")];
    expect(parseCodexSkills(codex166)).toEqual(expected);
    expect(parseCodexSkills(codex158)).toEqual(expected);
  });
  it("leaves out other scopes, disabled skills and plugin skills, and ignores the errors list", () => {
    const row = (name: string, extra: Record<string, unknown>) => ({ name, description: `${name}.`, path: `/r/.agents/skills/${name}/SKILL.md`, scope: "repo", enabled: true, pluginId: null, ...extra });
    expect(parseCodexSkills({ data: [
      { cwd: "/r", skills: [
        row("user", { scope: "user" }), row("system", { scope: "system" }), row("admin", { scope: "admin" }),
        row("off", { enabled: false }), row("plugin", { pluginId: "market/plugin" }),
        row("no-flag", { enabled: undefined, pluginId: undefined }), row("kept", {}),
      ], errors: [{ path: "/r/.agents/skills/broken/SKILL.md", message: "missing YAML frontmatter delimited by ---" }] },
    ] })).toEqual([{ kind: "skill", name: "no-flag", description: "no-flag." }, { kind: "skill", name: "kept", description: "kept." }]);
  });
  it("unwraps every folder's list, keeps the first row of a name and skips invalid skill rows", () => {
    expect(parseCodexSkills({ data: [
      { cwd: "/r", skills: [{ name: "a", description: "A first.", scope: "repo" }, { name: "two words", description: "x", scope: "repo" }, "row"] },
      { cwd: "/r/sub", skills: [] },
      { cwd: "/r/other", skills: [{ name: "a", description: "A again.", scope: "repo" }, { name: "b", scope: "repo" }] },
    ] })).toEqual([{ kind: "skill", name: "a", description: "A first." }, { kind: "skill", name: "b", description: "" }]);
    expect(parseCodexSkills({ data: [{ cwd: "/r", skills: [], errors: [] }] })).toEqual([]);
  });
  // A folder without its skills list is a broken answer, not an empty folder: an empty success would replace the list
  // the host shows and be kept as fresh.
  it("refuses an answer with a folder entry that has no skills list", () => {
    const good = { cwd: "/r", skills: [{ name: "a", description: "A.", scope: "repo" }] };
    for (const folder of [{ cwd: "/r/sub", skills: null }, {}, { cwd: "/r/sub", skills: "none" }, { cwd: "/r/sub", skills: {} }, "folder", null])
      expect(() => parseCodexSkills({ data: [good, folder] }), JSON.stringify(folder)).toThrow("session_unavailable");
  });
  it("applies the same description and row limits", () => {
    const skills = Array.from({ length: 250 }, (_, i) => ({ name: `s${i}`, description: `${"d".repeat(300)}\nmore`, scope: "repo", enabled: true }));
    const parsed = parseCodexSkills({ data: [{ cwd: "/r", skills, errors: [] }] });
    expect(parsed).toHaveLength(200);
    expect(parsed[0]).toEqual({ kind: "skill", name: "s0", description: "d".repeat(200) });
  });
  it("refuses an answer without a data list", () => {
    for (const answer of [undefined, null, [], { data: {} }, { skills: [] }]) expect(() => parseCodexSkills(answer)).toThrow("session_unavailable");
  });
});

describe("parseAntigravitySkills", () => {
  const md = (name: string | null, description?: string) => [
    "---",
    ...(name !== null ? [`name: ${name}`] : []),
    ...(description !== undefined ? [`description: ${description}`] : []),
    "---",
    "Body text.",
  ].join("\n");
  it("parses YAML frontmatter skills, falls back to directory name when name is omitted, and strips quotes", () => {
    expect(parseAntigravitySkills([
      { dir: "deploy", content: md("deploy", "Ship the app.") },
      { dir: "quoted", content: md('"quoted-skill"', "'Single quoted desc.'") },
      { dir: "fallback-dir", content: md(null, "Uses folder name.") },
      { dir: "block-desc", content: "---\nname: block-desc\ndescription: |\n  First block line.\n  Second block line.\n---\nBody" },
      { dir: "no-desc", content: "---\nname: no-desc\n---\nBody" },
    ])).toEqual([
      { kind: "skill", name: "deploy", description: "Ship the app." },
      { kind: "skill", name: "quoted-skill", description: "Single quoted desc." },
      { kind: "skill", name: "fallback-dir", description: "Uses folder name." },
      { kind: "skill", name: "block-desc", description: "First block line." },
      { kind: "skill", name: "no-desc", description: "" },
    ]);
  });
  it("drops the doan stub, invalid names, missing frontmatter, and duplicate names, and enforces row and length limits", () => {
    expect(parseAntigravitySkills([
      { dir: "doan", content: md("doan", "Doan stub.") },
      { dir: "no-fm", content: "# Just markdown\nNo frontmatter." },
      { dir: "bad-space", content: md("two words", "Space.") },
      { dir: "bad-tick", content: md("tick`name", "Backtick.") },
      { dir: "too-long", content: md(`${LONG}y`, "65 chars.") },
      { dir: "first", content: md("dup", "First.") },
      { dir: "second", content: md("dup", "Second.") },
      { dir: "surrogate", content: md(LONG, `${"z".repeat(199)}😀`) },
    ])).toEqual([
      { kind: "skill", name: "dup", description: "First." },
      { kind: "skill", name: LONG, description: "z".repeat(199) },
    ]);
    const many = Array.from({ length: 250 }, (_, i) => ({ dir: `s${i}`, content: md(`s${i}`, `${"d".repeat(250)}`) }));
    const parsed = parseAntigravitySkills(many);
    expect(parsed).toHaveLength(200);
    expect(parsed[0]).toEqual({ kind: "skill", name: "s0", description: "d".repeat(200) });
  });
});

describe("scanAntigravityProjectSkills", () => {
  it("reads .agents/skills/<dir>/SKILL.md in sorted order and skips symlinks, non-directories, and oversized files", () => {
    const root = mkdtempSync(join(tmpdir(), "doan-agy-skills-"));
    try {
      const skills = join(root, ".agents", "skills");
      mkdirSync(join(skills, "beta"), { recursive: true });
      mkdirSync(join(skills, "alpha"), { recursive: true });
      mkdirSync(join(skills, "doan"), { recursive: true });
      mkdirSync(join(skills, "oversized"), { recursive: true });
      mkdirSync(join(skills, "linked-file"), { recursive: true });
      const outside = join(root, "outside");
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, "SKILL.md"), "---\nname: escaped\ndescription: Outside.\n---\n");
      writeFileSync(join(skills, "beta", "SKILL.md"), "---\nname: beta\ndescription: Beta skill.\n---\n");
      writeFileSync(join(skills, "alpha", "SKILL.md"), "---\nname: alpha\ndescription: Alpha skill.\n---\n");
      writeFileSync(join(skills, "doan", "SKILL.md"), "---\nname: doan\ndescription: Stub.\n---\n");
      writeFileSync(join(skills, "oversized", "SKILL.md"), "---\nname: oversized\ndescription: Huge.\n---\n" + "x".repeat(70 * 1024));
      writeFileSync(join(skills, "stray.md"), "---\nname: stray\n---\n");
      symlinkSync(outside, join(skills, "linked-dir"));
      symlinkSync(join(outside, "SKILL.md"), join(skills, "linked-file", "SKILL.md"));

      expect(scanAntigravityProjectSkills(root)).toEqual([
        { kind: "skill", name: "alpha", description: "Alpha skill." },
        { kind: "skill", name: "beta", description: "Beta skill." },
      ]);
      expect(scanAntigravityProjectSkills(join(root, "missing"))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("skips .agents/skills when .agents or .agents/skills is a symlink", () => {
    const root = mkdtempSync(join(tmpdir(), "doan-agy-skills-link-"));
    try {
      const target = join(root, "real-skills");
      mkdirSync(join(target, "demo"), { recursive: true });
      writeFileSync(join(target, "demo", "SKILL.md"), "---\nname: demo\ndescription: Demo.\n---\n");
      mkdirSync(join(root, ".agents"), { recursive: true });
      symlinkSync(target, join(root, ".agents", "skills"));
      expect(scanAntigravityProjectSkills(root)).toEqual([]);

      const repo2 = join(root, "repo2");
      const externalAgents = join(root, "external-agents");
      mkdirSync(repo2, { recursive: true });
      mkdirSync(join(externalAgents, "skills", "escaped"), { recursive: true });
      writeFileSync(join(externalAgents, "skills", "escaped", "SKILL.md"), "---\nname: escaped\ndescription: Outside.\n---\n");
      symlinkSync(externalAgents, join(repo2, ".agents"));
      expect(scanAntigravityProjectSkills(repo2)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("scanAntigravityProjectSkills read failures", () => {
  // POSTMORTEM 2026-11-18: only absence is "no skills"; any other failure must reach SkillCatalog as a failed read,
  // which stores no time and keeps the last list (PRODUCT §5 'Project skills').
  it("throws when .agents/skills cannot be listed, instead of answering an empty list", () => {
    const root = mkdtempSync(join(tmpdir(), "doan-agy-skills-eacces-"));
    const skills = join(root, ".agents", "skills");
    try {
      mkdirSync(join(skills, "alpha"), { recursive: true });
      writeFileSync(join(skills, "alpha", "SKILL.md"), "---\nname: alpha\ndescription: Alpha.\n---\n");
      chmodSync(skills, 0o000);
      expect(() => scanAntigravityProjectSkills(root)).toThrow(expect.objectContaining({ code: "EACCES" }));
    } finally {
      chmodSync(skills, 0o700);
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("throws when a SKILL.md cannot be read for a reason other than absence, a link or its size", () => {
    const root = mkdtempSync(join(tmpdir(), "doan-agy-skills-file-eacces-"));
    const file = join(root, ".agents", "skills", "alpha", "SKILL.md");
    try {
      mkdirSync(join(root, ".agents", "skills", "alpha"), { recursive: true });
      mkdirSync(join(root, ".agents", "skills", "no-file"), { recursive: true });
      writeFileSync(file, "---\nname: alpha\ndescription: Alpha.\n---\n");
      chmodSync(file, 0o000);
      expect(() => scanAntigravityProjectSkills(root)).toThrow(expect.objectContaining({ code: "EACCES" }));
      chmodSync(file, 0o600);
      expect(scanAntigravityProjectSkills(root)).toEqual([{ kind: "skill", name: "alpha", description: "Alpha." }]);
    } finally {
      chmodSync(file, 0o600);
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("answers an empty list when .agents or .agents/skills is absent or not a directory", () => {
    const root = mkdtempSync(join(tmpdir(), "doan-agy-skills-absent-"));
    try {
      expect(scanAntigravityProjectSkills(root)).toEqual([]);
      writeFileSync(join(root, ".agents"), "file");
      expect(scanAntigravityProjectSkills(root)).toEqual([]);
      rmSync(join(root, ".agents"));
      mkdirSync(join(root, ".agents"));
      expect(scanAntigravityProjectSkills(root)).toEqual([]);
      writeFileSync(join(root, ".agents", "skills"), "file");
      expect(scanAntigravityProjectSkills(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("SkillCatalog", () => {
  const DEPLOY: SkillSummary[] = [{ kind: "skill", name: "deploy", description: "Ship." }];
  function catalog(read: (input: Prepared) => Promise<SkillSummary[]> = async () => DEPLOY) {
    let clock = 1_000_000;
    let connectionId = "conn-a", installed = "1.0.0";
    const release = vi.fn(async () => {});
    const owner = (id: string) => ({ kind: "doan" as const, provider: "claude" as const, connectionId: id, accountId: "acct", workspaceId: "org", profile: "p" });
    const prepare = vi.fn(async (root: string, provider: Prepared["runtime"]): Promise<Prepared> => ({ runtime: provider, configDir: "/p", cwd: root, command: "/fake", env: {}, owner: owner(connectionId), installed, release }));
    const list = vi.fn(read);
    return { catalog: new SkillCatalog(prepare, list, () => clock), prepare, list, release, advance: (ms: number) => { clock += ms; }, connect: (id: string) => { connectionId = id; }, install: (version: string) => { installed = version; } };
  }
  it("answers an empty list for Copilot without opening anything, and reads Antigravity and Grok", async () => {
    const h = catalog();
    expect(await h.catalog.skills("/repo", "copilot")).toEqual({ skills: [] });
    expect(h.prepare).not.toHaveBeenCalled();
    expect(await h.catalog.skills("/repo", "antigravity")).toEqual({ skills: DEPLOY });
    expect(h.prepare).toHaveBeenCalledWith("/repo", "antigravity");
    expect(await h.catalog.skills("/repo", "grok")).toEqual({ skills: DEPLOY });
    expect(h.prepare).toHaveBeenCalledWith("/repo", "grok");
    expect(h.list).toHaveBeenCalledTimes(2);
  });
  // An incomplete or failed Grok read (listGrokSkills rejects) stores no time, so the next opening reads again.
  it("reads Grok again at once after an incomplete read, and keeps a complete one for 30 seconds", async () => {
    let fail = true;
    const h = catalog(async () => { if (fail) throw new Error("session_unavailable"); return DEPLOY; });
    await expect(h.catalog.skills("/repo", "grok")).rejects.toThrow("session_unavailable");
    fail = false;
    expect(await h.catalog.skills("/repo", "grok")).toEqual({ skills: DEPLOY });
    fail = true;
    expect(await h.catalog.skills("/repo", "grok")).toEqual({ skills: DEPLOY });
    expect(h.list).toHaveBeenCalledTimes(2);
  });
  it("reads a folder and provider at most once in 30 seconds and again after that", async () => {
    const h = catalog();
    expect(await h.catalog.skills("/repo", "claude")).toEqual({ skills: DEPLOY });
    h.advance(29_999);
    expect(await h.catalog.skills("/repo", "claude")).toEqual({ skills: DEPLOY });
    expect(h.list).toHaveBeenCalledOnce();
    h.advance(1);
    await h.catalog.skills("/repo", "claude");
    expect(h.list).toHaveBeenCalledTimes(2);
  });
  it("keeps folders and providers apart", async () => {
    const h = catalog(async input => [{ kind: "skill" as const, name: `${input.runtime}-${input.cwd.slice(1)}`, description: "" }]);
    expect(await h.catalog.skills("/a", "claude")).toEqual({ skills: [{ kind: "skill", name: "claude-a", description: "" }] });
    expect(await h.catalog.skills("/a", "codex")).toEqual({ skills: [{ kind: "skill", name: "codex-a", description: "" }] });
    expect(await h.catalog.skills("/b", "claude")).toEqual({ skills: [{ kind: "skill", name: "claude-b", description: "" }] });
    expect(h.list).toHaveBeenCalledTimes(3);
  });
  it("opens the provider once for requests of the same folder and provider that arrive together", async () => {
    let finish!: (skills: SkillSummary[]) => void;
    const h = catalog(() => new Promise(resolve => { finish = resolve; }));
    const first = h.catalog.skills("/repo", "codex"), second = h.catalog.skills("/repo", "codex");
    await vi.waitFor(() => expect(h.list).toHaveBeenCalledOnce());
    finish(DEPLOY);
    expect(await Promise.all([first, second])).toEqual([{ skills: DEPLOY }, { skills: DEPLOY }]);
    // Each request prepares (that reads the connection the key needs); the one that shares the read frees its lease.
    expect(h.prepare).toHaveBeenCalledTimes(2);
    expect(h.release).toHaveBeenCalledOnce();
  });
  it("frees the lease of a request answered from the last list", async () => {
    const h = catalog();
    await h.catalog.skills("/repo", "claude");
    expect(h.release).not.toHaveBeenCalled();
    await h.catalog.skills("/repo", "claude");
    expect(h.list).toHaveBeenCalledOnce();
    expect(h.release).toHaveBeenCalledOnce();
  });
  it("reads again after TTL when the answer turned malformed, and again at once after that failure", async () => {
    let answer: unknown = { data: [{ cwd: "/repo", skills: [{ name: "deploy", description: "Ship.", scope: "repo" }] }] };
    const h = catalog(async () => parseCodexSkills(answer));
    expect(await h.catalog.skills("/repo", "codex")).toEqual({ skills: DEPLOY });
    h.advance(30_000);
    answer = { data: [{ cwd: "/repo", skills: null }] };
    await expect(h.catalog.skills("/repo", "codex")).rejects.toThrow("session_unavailable");
    answer = { data: [{ cwd: "/repo", skills: [] }] };
    expect(await h.catalog.skills("/repo", "codex")).toEqual({ skills: [] });
    expect(h.list).toHaveBeenCalledTimes(3);
  });
  // POSTMORTEM 2026-11-06: a value read for a connection is keyed by it, so a sign-out or reconnection inside the window
  // is not answered from the previous connection's list.
  it("reads again within 30 seconds when the connection changed, and passes a sign-out's error on", async () => {
    const h = catalog();
    expect(await h.catalog.skills("/repo", "claude")).toEqual({ skills: DEPLOY });
    h.prepare.mockRejectedValueOnce(new Error("not_logged_in"));
    await expect(h.catalog.skills("/repo", "claude")).rejects.toThrow("not_logged_in");
    h.connect("conn-b");
    h.list.mockResolvedValueOnce([{ kind: "skill", name: "other", description: "" }]);
    expect(await h.catalog.skills("/repo", "claude")).toEqual({ skills: [{ kind: "skill", name: "other", description: "" }] });
    expect(h.list).toHaveBeenCalledTimes(2);
  });
  it("reads again when the installed version changed", async () => {
    const h = catalog();
    await h.catalog.skills("/repo", "codex");
    h.install("0.167.0");
    await h.catalog.skills("/repo", "codex");
    expect(h.list).toHaveBeenCalledTimes(2);
  });
  it.each(["old first", "new first"] as const)("keeps a read under the previous connection out of the new one's list (%s)", async order => {
    const finish: Record<string, (skills: SkillSummary[]) => void> = {};
    const h = catalog(input => new Promise(resolve => { finish[input.owner!.connectionId] = resolve; }));
    const old = h.catalog.skills("/repo", "claude");
    await vi.waitFor(() => expect(finish["conn-a"]).toBeDefined());
    h.connect("conn-b");
    const current = h.catalog.skills("/repo", "claude");
    await vi.waitFor(() => expect(finish["conn-b"]).toBeDefined());
    const OLD: SkillSummary[] = [{ kind: "skill", name: "old", description: "" }], NEW: SkillSummary[] = [{ kind: "skill", name: "new", description: "" }];
    if (order === "old first") { finish["conn-a"]!(OLD); finish["conn-b"]!(NEW); } else { finish["conn-b"]!(NEW); finish["conn-a"]!(OLD); }
    expect(await old).toEqual({ skills: OLD });
    expect(await current).toEqual({ skills: NEW });
    expect(await h.catalog.skills("/repo", "claude")).toEqual({ skills: NEW });
    expect(h.list).toHaveBeenCalledTimes(2);
  });
  it("passes a failure on and reads again at once on the next request", async () => {
    const h = catalog();
    h.list.mockRejectedValueOnce(new Error("not_logged_in"));
    await expect(h.catalog.skills("/repo", "claude")).rejects.toThrow("not_logged_in");
    expect(await h.catalog.skills("/repo", "claude")).toEqual({ skills: DEPLOY });
    expect(h.list).toHaveBeenCalledTimes(2);
  });
  it("passes a preparation failure on without reading and tries again on the next request", async () => {
    const h = catalog();
    h.prepare.mockRejectedValueOnce(new Error("cli_missing"));
    await expect(h.catalog.skills("/repo", "codex")).rejects.toThrow("cli_missing");
    expect(h.list).not.toHaveBeenCalled();
    expect(await h.catalog.skills("/repo", "codex")).toEqual({ skills: DEPLOY });
  });
  // A failed read after a success does not refresh the time: the next request reads again instead of serving the old list.
  it("does not count a failed read as a fresh one", async () => {
    const h = catalog();
    await h.catalog.skills("/repo", "claude");
    h.advance(30_000);
    h.list.mockRejectedValueOnce(new Error("process_exited"));
    await expect(h.catalog.skills("/repo", "claude")).rejects.toThrow("process_exited");
    expect(await h.catalog.skills("/repo", "claude")).toEqual({ skills: DEPLOY });
    expect(h.list).toHaveBeenCalledTimes(3);
  });
});
