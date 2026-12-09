import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, sep } from "node:path";
import type { Provider } from "../agentAuth/types";
import { readRegularFileNoFollowSync } from "../regularFile";
import { COMMAND_ALLOWLIST } from "./providerCommands";
import type { Prepared } from "./service";
import { parseCliVersion, storedVersionAtLeast } from "./sessions";
import type { SkillSummary } from "./types";

// Both lists carry repository text that anyone with push access wrote, and it crosses IPC into every composer.
const ROWS = 200, NAME = 64, DESCRIPTION = 200;
// A name goes into a fixed line "Use the project skill `<name>`." and is matched as one /word in the person's text.
const UNWRITABLE = /[\s\p{Cc}`]/u;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function name(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= NAME && !UNWRITABLE.test(value);
}
function firstLine(text: string): string {
  const line = text.split(/\r?\n/, 1)[0]!.slice(0, DESCRIPTION);
  return /[\uD800-\uDBFF]$/.test(line) ? line.slice(0, -1) : line;
}
function limited(rows: SkillSummary[]): SkillSummary[] {
  const seen = new Set<string>();
  return rows.filter(r => !seen.has(r.name) && !!seen.add(r.name)).slice(0, ROWS);
}
// Agent SDK initializationResult().commands has no source field; each description ends with its source, so only the
// " (project)" tail is kept (a changed tail empties the list rather than leaking others). A skill named doan is dropped.
const PROJECT = " (project)";
export function parseClaudeSkills(commands: unknown): SkillSummary[] {
  if (!Array.isArray(commands)) throw new Error("session_unavailable");
  return limited(commands.filter(record).filter(c => c.builtin !== true && name(c.name) && c.name !== "doan" &&
    typeof c.description === "string" && c.description.endsWith(PROJECT))
    .map(c => ({ kind: "skill" as const, name: c.name as string, description: firstLine((c.description as string).slice(0, -PROJECT.length)) })));
}
// Codex app-server skills/list: {data: [{cwd, skills: [{name, description, path, scope, enabled, pluginId}], errors}]}.
// Only repository skills: "user" holds ~/.agents/skills and the Doan stubs, "system" bundled ones, pluginId a plugin's.
export function parseCodexSkills(result: unknown): SkillSummary[] {
  if (!record(result) || !Array.isArray(result.data)) throw new Error("session_unavailable");
  // A folder without its skills list is a broken answer; only single rows that do not fit are dropped.
  if (!result.data.every(folder => record(folder) && Array.isArray(folder.skills))) throw new Error("session_unavailable");
  return limited((result.data as Record<string, unknown[]>[]).flatMap(folder => folder.skills!.filter(record))
    .filter(s => s.scope === "repo" && s.enabled !== false && s.pluginId == null && name(s.name))
    .map(s => ({ kind: "skill" as const, name: s.name as string, description: typeof s.description === "string" ? firstLine(s.description) : "" })));
}
const MAX_SKILL_BYTES = 64 * 1024;
const MAX_SKILL_DIRS = ROWS * 2;
function unquoteYaml(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}
function parseFrontmatter(content: string): { name?: string; description: string } | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) return null;
  const lines = match[1]!.split(/\r?\n/);
  let skillName: string | undefined;
  let description = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const nameMatch = /^name\s*:\s*(.*)$/.exec(line);
    if (nameMatch) {
      const parsed = unquoteYaml(nameMatch[1]!);
      if (parsed) skillName = parsed;
      continue;
    }
    const descMatch = /^description\s*:\s*(.*)$/.exec(line);
    if (descMatch) {
      const rest = descMatch[1]!.trim();
      if (/^[|>][-+]?$/.test(rest)) {
        for (let j = i + 1; j < lines.length; j++) {
          const next = lines[j]!;
          if (!/^[ \t]/.test(next)) break;
          const trimmed = next.trim();
          if (trimmed) { description = trimmed; break; }
        }
      } else {
        description = unquoteYaml(rest);
      }
    }
  }
  return { ...(skillName !== undefined ? { name: skillName } : {}), description };
}
// Antigravity's ACP available_commands_update mixes built-ins and skills with no source field, so Doan scans the
// repository's .agents/skills/<dir>/SKILL.md directly (PRODUCT §3 In scope 6) with the same untrusted-text limits.
export function parseAntigravitySkills(entries: readonly { dir: string; content: string }[]): SkillSummary[] {
  const rows: SkillSummary[] = [];
  for (const entry of entries) {
    const fm = parseFrontmatter(entry.content);
    if (!fm) continue;
    const candidate = fm.name ?? entry.dir;
    if (!name(candidate) || candidate === "doan") continue;
    rows.push({ kind: "skill", name: candidate, description: firstLine(fm.description) });
  }
  return limited(rows);
}
// Grok's available_commands_update names each entry's source: _meta.scope "local" (the cwd's skill folders) or "repo"
// (those above it up to the repository root) is the project's; "user", "bundled", workflows and built-ins are not.
const GROK_PROJECT = new Set<unknown>(["local", "repo"]);
const grokProject = (c: Record<string, unknown>) => record(c._meta) && GROK_PROJECT.has(c._meta.scope);
// _meta.scope is Grok's own contract, so only Grok's rows are read by it.
const grokSkill = (provider: Provider, c: Record<string, unknown>) => provider === "grok" && grokProject(c);
// Grok reports a linked skill by its unresolved path in the repository, so the real path decides; one it renamed for a
// collision with its built-ins (name "local:compact", bareName "compact") cannot be written as the skill's own word.
export function parseGrokSkills(update: unknown, root: string): SkillSummary[] {
  if (!record(update) || update.sessionUpdate !== "available_commands_update" || !Array.isArray(update.availableCommands)) throw new Error("session_unavailable");
  const real = realpathSync.native(root);
  const within = (path: unknown) => {
    if (typeof path !== "string" || !isAbsolute(path)) return false;
    try { const resolved = realpathSync.native(path); return resolved === real || resolved.startsWith(real.endsWith(sep) ? real : real + sep); }
    // A missing file or a broken or looping link is no skill; any other error fails the read rather than store a part.
    catch (error) { if (absent(error) || errorCode(error) === "ELOOP") return false; throw error; }
  };
  return limited(update.availableCommands.filter(record).filter(c => grokProject(c) && name(c.name) && c.name !== "doan" &&
    c.name === (c._meta as Record<string, unknown>).bareName && within((c._meta as Record<string, unknown>).path))
    .map(c => ({ kind: "skill" as const, name: c.name as string, description: typeof c.description === "string" ? firstLine(c.description) : "" })));
}
// The repository root Grok reads "repo" skills up to: the nearest folder at or above cwd holding .git, else cwd.
export function grokRepositoryRoot(cwd: string): string {
  for (let dir = cwd; ; dir = dirname(dir)) {
    try { lstatSync(join(dir, ".git")); return dir; }
    catch (error) { if (!absent(error)) throw error; }
    if (dirname(dir) === dir) return cwd;
  }
}
export type GrokListEvent = { kind: "phase"; phase: string } | { kind: "commands"; update: unknown };
export type GrokListState = { state: "complete" | "empty"; update: unknown } | { state: "incomplete"; ready: boolean };
export const GROK_LIST_START: GrokListState = { state: "incomplete", ready: false };
// session/new answers before Grok's setup ends: an update before the _x.ai/session/setup phase response_ready can miss
// entries, and the first one after it is the whole list (T1, grok 1.0.98). Incomplete is a failure, never "no skills".
// One event at a time, so a read keeps only whether ready came and the first list after it.
export function grokListNext(state: GrokListState, event: GrokListEvent): GrokListState {
  if (state.state !== "incomplete") return state;
  if (event.kind === "phase") return event.phase === "response_ready" && !state.ready ? { state: "incomplete", ready: true } : state;
  if (!state.ready) return state;
  const update = event.update;
  const project = record(update) && Array.isArray(update.availableCommands) && update.availableCommands.some(c => record(c) && grokProject(c));
  return { state: project ? "complete" : "empty", update };
}
export function grokListState(events: readonly GrokListEvent[]): GrokListState {
  return events.reduce(grokListNext, GROK_LIST_START);
}
const errorCode = (error: unknown) => error instanceof Error && "code" in error ? error.code : undefined;
const absent = (error: unknown) => errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR";
// Only absence means no skills; any other failure throws so SkillCatalog keeps the last list and reads again.
function directory(path: string): boolean {
  try {
    const stat = lstatSync(path);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch (error) {
    if (absent(error)) return false;
    throw error;
  }
}
export function scanAntigravityProjectSkills(root: string): SkillSummary[] {
  const dir = join(root, ".agents", "skills");
  if (!directory(join(root, ".agents")) || !directory(dir)) return [];
  let children;
  try { children = readdirSync(dir, { withFileTypes: true }); }
  catch (error) {
    if (absent(error)) return [];
    throw error;
  }
  const dirs = children
    .filter(entry => !entry.isSymbolicLink() && entry.isDirectory())
    .map(entry => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, MAX_SKILL_DIRS);
  const entries: { dir: string; content: string }[] = [];
  for (const sub of dirs) {
    try {
      const content = readRegularFileNoFollowSync(join(dir, sub, "SKILL.md"), MAX_SKILL_BYTES).toString("utf8");
      entries.push({ dir: sub, content });
    } catch (error) {
      // A missing, linked (ELOOP), special or oversized SKILL.md (an Error without a code) is skipped.
      if (!absent(error) && errorCode(error) !== "ELOOP" && errorCode(error) !== undefined) throw error;
    }
  }
  return parseAntigravitySkills(entries);
}

// The provider's built-in commands Doan runs (providerCommands.ts), only from the confirmed version on. Claude, Codex
// and Antigravity list the whole table, with `reported` lending descriptions; other ACP rows need the server to report them.
const PLACEHOLDER = "Built-in command.";
export function allowedCommands(provider: Provider, installed: string | undefined, reported?: ReadonlyMap<string, string>): SkillSummary[] {
  const table = COMMAND_ALLOWLIST[provider];
  // `installed` keeps a +build suffix, which a stored version never has: only the core is compared.
  if (!storedVersionAtLeast(installed && parseCliVersion(installed)?.core, table.version)) return [];
  const fixed = provider === "claude" || provider === "codex" || provider === "antigravity";
  return table.commands.filter(c => fixed || reported?.has(c.name)).map(c => {
    const said = reported?.get(c.name);
    return { kind: "command" as const, name: c.name, description: said && said !== PLACEHOLDER ? said : c.description };
  });
}
// Agent SDK initializationResult().commands, the same answer parseClaudeSkills reads: its builtin rows lend descriptions.
export function parseClaudeCommands(commands: unknown, installed: string | undefined): SkillSummary[] {
  if (!Array.isArray(commands)) throw new Error("session_unavailable");
  const reported = new Map(commands.filter(record).filter(c => c.builtin === true && name(c.name) && typeof c.description === "string")
    .map(c => [c.name as string, firstLine(c.description as string)]));
  return allowedCommands("claude", installed, reported);
}
// An ACP session/update's update {sessionUpdate: "available_commands_update", availableCommands: [{name, description,
// input?}]}. Names come without the slash.
export function parseAcpCommands(provider: Provider, update: unknown, installed: string | undefined): SkillSummary[] {
  if (!record(update) || update.sessionUpdate !== "available_commands_update" || !Array.isArray(update.availableCommands)) throw new Error("session_unavailable");
  // A Grok project entry is a skill, so it never lends a built-in its description.
  const rows = update.availableCommands.filter(record).filter(c => name(c.name) && !grokSkill(provider, c));
  return allowedCommands(provider, installed, new Map(rows.map(c => [c.name as string, typeof c.description === "string" ? firstLine(c.description) : ""])));
}
// Every command name an available_commands_update reports, the ones Doan does not list included; null for one it cannot
// read, as parseAcpCommands refuses it. Grok's project entries are skills, never sent as written: the skill line wins.
export function acpReportedNames(update: unknown, provider: Provider): string[] | null {
  if (!record(update) || update.sessionUpdate !== "available_commands_update" || !Array.isArray(update.availableCommands)) return null;
  return [...new Set(update.availableCommands.filter(record).filter(c => !grokSkill(provider, c)).map(c => c.name).filter(name))].slice(0, ROWS);
}
// The commands an ACP conversation's connection last reported, pushed at the server's own times. An unreadable update
// keeps the list; another connection never shows it (POSTMORTEM 2026-11-06).
export interface AcpCommandList { connectionId: string; commands: SkillSummary[] }
export function acpCommandsAfter(previous: AcpCommandList | null, connectionId: string, provider: Provider, update: unknown, installed: string | undefined): AcpCommandList | null {
  const kept = previous?.connectionId === connectionId ? previous : null;
  try { return { connectionId, commands: parseAcpCommands(provider, update, installed) }; }
  catch { return kept; }
}

function free(input: Prepared): void {
  void input.release?.().catch(error => console.error("doan: account lease release failed", error));
}
// Skills change in the repository while the app runs, so unlike ModelCatalog this keeps a list only briefly: a key is
// read at most once in this window, and every list opening asks again after it.
const FRESH_MS = 30_000;
// Lists for Claude, Codex, Antigravity and Grok; other providers get an empty list. Every request prepares under its own lease,
// keying the list by connection and version (POSTMORTEM 2026-11-06); a failure records no time, so the next request reads again.
export class SkillCatalog {
  private last = new Map<string, { skills: SkillSummary[]; at: number }>();
  private reading = new Map<string, Promise<SkillSummary[]>>();
  constructor(private prepare: (root: string, provider: Provider) => Promise<Prepared>, private list: (input: Prepared) => Promise<SkillSummary[]>, private now: () => number = Date.now) {}
  async skills(root: string, provider: Provider): Promise<{ skills: SkillSummary[] }> {
    if (provider !== "claude" && provider !== "codex" && provider !== "antigravity" && provider !== "grok") return { skills: [] };
    const input = await this.prepare(root, provider);
    const key = JSON.stringify([root, provider, input.owner.connectionId, input.installed ?? ""]);
    const last = this.last.get(key);
    if (last && this.now() - last.at < FRESH_MS) { free(input); return { skills: last.skills }; }
    let reading = this.reading.get(key);
    if (reading) free(input);
    else {
      const started = this.list(input);
      reading = started; this.reading.set(key, started);
      const done = () => { if (this.reading.get(key) === started) this.reading.delete(key); };
      started.then(skills => { this.last.set(key, { skills, at: this.now() }); done(); }, done);
    }
    return { skills: await reading };
  }
}
