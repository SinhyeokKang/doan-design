import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, chmodSync, constants, linkSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep, win32 } from "node:path";
import { isInstalledLocation, PLATFORM, type Platform } from "../platform";
import { addToUserPath, binDir, powerShellUserPath, userPathCommand, windowsSetupPlan, type UserPathIo } from "./windows";
import { PROVIDERS } from "../agentAuth/types";
import { readRegularBytesSync, readRegularFileNoFollowSync } from "../regularFile";
import { rcFileFor, type SetupItem, type SetupTarget } from "./notice";
import { swapFile, swapLink, type SwapResult } from "./swap";
import { classifyTarget, decide, installEligibility, mergeClaudeAllow, needsSystemLink, plannedTargets, record, writeFailure, type Eligibility, type Observation, type Outcome, type PlannedTarget, type ProviderDir, type Step } from "./plan";

// Reads each target right before deciding, writes only Doan's own links and rule file plus its merged Claude allow
// rules, and never creates a provider folder.

export type AdminResult = { kind: "ok" } | { kind: "cancelled" } | { kind: "failed"; message: string };
export interface AgentSetupOptions {
  home: string;
  // process.resourcesPath; `current` gets its realpath.
  resources: string;
  isPackaged: boolean;
  // The login shell's PATH; null when the probe failed.
  loginPath: string | null;
  shell: string;
  userData: string;
  // Runs a shell command as an administrator (osascriptAdmin in the app).
  runAdmin: (command: string) => Promise<AdminResult>;
  log?: (message: string) => void;
  systemBin?: string;
  // Windows: the running Doan.exe (process.execPath), %LOCALAPPDATA% and the user Path's reader and writer.
  platform?: Platform; exePath?: string; localAppData?: string; userPath?: UserPathIo;
}
// `items` is what About shows (aboutNotice); `steps` is what happened to each target, for the log and tests. pathAdded:
// this run put Doan on the Windows user Path, so a terminal that was already open does not find `doan` yet.
export interface AgentSetupResult { home: string; items: SetupItem[]; steps: Step[]; pathAdded?: true }

const CANCELLED_FILE = "agent-setup.json";
// The cap on reading a setup target that is a file, far above any Claude Code settings or rule file.
const READ_LIMIT = 16 * 1024 * 1024;
// `parent` is the resolved folder's "dev:ino", so a replacement can tell the folder was swapped; `id` is the target's.
// `bytes` is what `content` was decoded from, which a replacement compares the moved file against.
interface Seen extends Observation { stamp: string; parent: string | null; id?: string; bytes?: Buffer }
// Fatal, so bytes that are not UTF-8 are never read as U+FFFD and written back; a BOM stays in the text and fails JSON.parse.
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function decode(bytes: Buffer): string | null { try { return UTF8.decode(bytes); } catch { return null; } }

function errorCode(error: unknown): string { return typeof error === "object" && error !== null && "code" in error ? String(error.code) : "UNKNOWN"; }
function canonical(path: string): string | null { try { return realpathSync.native(path); } catch { return null; } }
// The login shell spells PATH from its own $HOME, which can be a link to the canonical HOME (POSTMORTEM 2026-10-21):
// an absolute entry that resolves to ~/.local/bin's real path, or starts with the HOME spelling, is respelled from home.
function canonicalPath(loginPath: string | null, home: string, spelled: string): string | null {
  if (loginPath === null) return null;
  const localBin = `${home}/.local/bin`, realLocalBin = canonical(localBin);
  return loginPath.split(":").map(entry => !isAbsolute(entry) ? entry
    : realLocalBin !== null && canonical(entry) === realLocalBin ? localBin
    : entry === spelled || entry.startsWith(`${spelled}/`) ? home + entry.slice(spelled.length) : entry).join(":");
}
function isDirectory(path: string): boolean { try { return statSync(path).isDirectory(); } catch { return false; } }
function kindOf(path: string): Observation["kind"] | { error: string } {
  try { const s = lstatSync(path); return s.isSymbolicLink() ? "symlink" : s.isDirectory() ? "directory" : s.isFile() ? "file" : "other"; }
  catch (error) { const code = errorCode(error); return code === "ENOENT" ? "missing" : { error: code }; }
}
// The nearest ancestor that is not a directory: a file, or a link that is broken, loops or names a file.
function blockedParent(path: string): string | null {
  const parent = dirname(path);
  if (parent === path) return null;
  const ancestor = blockedParent(parent);
  if (ancestor) return ancestor;
  const kind = kindOf(parent);
  if (kind === "symlink") return isDirectory(parent) ? null : parent;
  return kind === "directory" || kind === "missing" ? null : parent;
}
// Missing suffixes keep their names under the nearest existing real directory.
function realDirectory(path: string): string | null {
  if (kindOf(path) === "missing") {
    const parent = dirname(path);
    if (parent === path) return null;
    const real = realDirectory(parent);
    return real === null ? null : join(real, basename(path));
  }
  return isDirectory(path) ? canonical(path) : null;
}
function realTarget(path: string): string | null {
  const parent = realDirectory(dirname(path));
  return parent === null ? null : join(parent, basename(path));
}

function folderId(path: string): string | null {
  try { const s = lstatSync(path); return s.isDirectory() ? `${s.dev}:${s.ino}` : null; } catch { return null; }
}
function observe(target: PlannedTarget): Seen {
  const blocked = blockedParent(target.path);
  if (blocked) return { kind: "missing", blockedParent: blocked, real: null, stamp: `blocked:${blocked}`, parent: null };
  const kind = kindOf(target.path), real = realTarget(target.path), parent = real === null ? null : folderId(dirname(real));
  if (typeof kind !== "string") return { kind: "missing", error: kind.error, real, stamp: `error:${kind.error}`, parent };
  let value: string | null = null, bytes: Buffer | undefined, stamp = `${real}:${kind}`, id: string | undefined;
  try {
    if (kind === "symlink") value = readlinkSync(target.path);
    // The file can be swapped for a FIFO or a link after the lstat above: that read fails without a code, which lands
    // where an unreadable file does, and the next launch sees what is there.
    if (kind === "file" && target.file) bytes = readRegularFileNoFollowSync(target.path, READ_LIMIT);
    // Read through a link to the person's settings only to see whether they added the rules themselves.
    // Only a regular file: reading a link to a FIFO would block launch.
    if (kind === "symlink" && target.target === "claude-allow") { try { bytes = readRegularBytesSync(target.path); } catch { bytes = undefined; } }
    if (kind !== "missing") { const s = lstatSync(target.path); id = `${s.dev}:${s.ino}`; stamp += `:${id}:${s.mtimeMs}:${s.ctimeMs}`; }
  } catch (error) { return { kind: "missing", error: errorCode(error), real, stamp: `error:${errorCode(error)}`, parent }; }
  const content = bytes === undefined ? null : decode(bytes);
  return { kind, value, content, real, stamp: `${stamp}:${value}:${bytes?.toString("hex")}`, parent, ...(id ? { id } : {}), ...(bytes ? { bytes } : {}), ...(bytes && content === null ? { undecodable: true } : {}) };
}

// Creates the folders below `root` one at a time, so a provider folder removed mid-run is never recreated.
function ensureDirectory(root: string, dir: string): void {
  if (!statSync(root).isDirectory()) throw Object.assign(new Error(`${root} is not a directory`), { code: "ENOTDIR" });
  let at = root;
  for (const part of relative(root, dir).split(sep).filter(Boolean)) {
    at = join(at, part);
    try { mkdirSync(at); } catch (error) { if (errorCode(error) !== "EEXIST") throw error; }
  }
}

type Written = { ok: true } | { ok: false; item?: SetupItem };
// Something else took the target while Doan was writing: name it only if it is now someone else's.
function changed(target: PlannedTarget, home: string): Written {
  const now = observe(target);
  if (now.blockedParent || now.error || classifyTarget(target.target, home, now) !== "foreign") return { ok: false };
  const step = decide(target, now, home, new Map());
  return { ok: false, ...(step.action === "skip" && "item" in step ? { item: step.item } : {}) };
}

function asideName(path: string): string { return join(dirname(path), `.doan-${randomUUID()}.aside`); }
function displaced(target: PlannedTarget, at: string): Written {
  return { ok: false, item: { target: target.target, path: target.path, providers: [...target.providers], reason: "write-failed", cause: "displaced", at, code: "EEXIST" } };
}
function settled(target: PlannedTarget, home: string, result: SwapResult): Written {
  switch (result.kind) {
    case "ok": return { ok: true };
    case "changed": return changed(target, home);
    case "displaced": return displaced(target, result.at);
    case "failed": return { ok: false, item: writeFailure(target, result.code) };
  }
}

// Claude Code writes the same file, so Doan merges into what it read and publishes the result only in place of that
// very file (swap.ts swapFile): a save Claude Code makes meanwhile is kept and the next launch merges into it.
function mergeSettings(target: PlannedTarget, before: Seen, temporary: string, real: string, home: string): Written {
  const merged = mergeClaudeAllow(before.content ?? null);
  return merged.kind === "write" ? replaceFile(target, before, merged.text, temporary, real, home) : changed(target, home);
}

// Publishes `text` only in place of the very file Doan read, keeping its mode.
function replaceFile(target: PlannedTarget, before: Seen, text: string, temporary: string, real: string, home: string): Written {
  if (before.kind !== "file" || before.id === undefined || before.bytes === undefined) return changed(target, home);
  writeFileSync(temporary, text, { flag: "wx" });
  chmodSync(temporary, lstatSync(real).mode & 0o777);
  if (observe(target).stamp !== before.stamp) return changed(target, home);
  return settled(target, home, swapFile({ lstatSync, readlinkSync, renameSync, symlinkSync, linkSync, unlinkSync },
    { path: real, staged: temporary, id: before.id, bytes: before.bytes, aside: asideName(real), parent: before.parent }));
}

function write(target: PlannedTarget, action: "create" | "replace", before: Seen, home: string): Written {
  const real = before.real;
  if (real === null || real === undefined) return { ok: false, item: writeFailure(target, before.error ?? "UNKNOWN") };
  const temporary = join(dirname(real), `.doan-${randomUUID()}.tmp`);
  try {
    ensureDirectory(target.root, dirname(target.path));
    if (blockedParent(target.path) || realTarget(target.path) !== real) return changed(target, home);
    if (action === "create" && target.file) {
      writeFileSync(temporary, target.want, { flag: "wx", mode: 0o644 });
      if (observe(target).stamp !== before.stamp) return changed(target, home);
      // link(2) publishes the staged regular file exclusively; never link a symlink (macOS follows it).
      linkSync(temporary, real);
    } else if (target.target === "claude-allow") {
      return mergeSettings(target, before, temporary, real, home);
    } else if (target.file) {
      return replaceFile(target, before, target.want, temporary, real, home);
    } else if (action === "create") {
      if (observe(target).stamp !== before.stamp) return changed(target, home);
      // symlink(2) fails on an existing name, so a competitor that wins the race is kept. Windows links are junctions.
      symlinkSync(target.want, real, target.owner === undefined ? undefined : "junction");
    } else {
      if (observe(target).stamp !== before.stamp || before.value == null) return changed(target, home);
      return settled(target, home, swapLink({ lstatSync, readlinkSync, renameSync, symlinkSync, linkSync, unlinkSync },
        { path: real, want: target.want, old: before.value, aside: asideName(real), parent: before.parent, ...(target.owner === undefined ? {} : { type: "junction" as const }) }));
    }
    return { ok: true };
  } catch (error) {
    const code = errorCode(error);
    return code === "EEXIST" ? changed(target, home) : { ok: false, item: writeFailure(target, code) };
  } finally { rmSync(temporary, { force: true }); }
}

function quote(value: string): string { return `'${value.replaceAll("'", "'\\''")}'`; }
// Runs as root: only SIP-protected binaries, cleared env; the dialog's folder is root-owned, so the person cannot race it.
// `ln -h` without -f refuses a file or link, not a folder: classifyTarget must keep a folder (foreign) from reaching it.
export function adminCommand(target: Pick<PlannedTarget, "path" | "want">): string {
  const run = "/usr/bin/env -i PATH=/usr/bin:/bin";
  return `${run} /bin/mkdir -p ${quote(dirname(target.path))} && ${run} /bin/ln -s -h ${quote(target.want)} ${quote(target.path)}`;
}

function writableFolder(path: string): boolean {
  try { accessSync(path, constants.W_OK); return statSync(path).isDirectory(); } catch { return false; }
}

function cancelledBefore(userData: string): boolean {
  try { return JSON.parse(readFileSync(join(userData, CANCELLED_FILE), "utf8")).adminCancelled === true; } catch { return false; }
}

// /usr/local/bin/doan is create-only (plan.ts classifyTarget): a writable folder gets the person's own exclusive
// symlink, and only otherwise does Doan ask for administrator rights, once.
async function writeSystem(target: PlannedTarget, before: Seen, options: AgentSetupOptions, home: string, log: (message: string) => void): Promise<Written> {
  if (writableFolder(dirname(target.path))) return write(target, "create", before, home);
  const cancelled: Written = { ok: false, item: { target: target.target, path: target.path, providers: [...target.providers], reason: "admin-cancelled", rcFile: rcFileFor(options.shell) } };
  if (cancelledBefore(options.userData)) return cancelled;
  const result = await options.runAdmin(adminCommand(target));
  if (result.kind === "cancelled") {
    try { writeFileSync(join(options.userData, CANCELLED_FILE), `${JSON.stringify({ adminCancelled: true })}\n`); }
    catch (error) { log(`cannot record the cancelled administrator dialog: ${errorCode(error)}`); }
    return cancelled;
  }
  if (result.kind === "failed") log(`administrator command failed: ${result.message}`);
  const now = observe(target);
  if (now.kind === "symlink" && now.value === target.want) return { ok: true };
  return now.stamp !== before.stamp ? changed(target, home) : { ok: false, item: writeFailure(target, "administrator command failed") };
}

// Whether this copy is one agent setup and updates act on. The updater asks at launch without waiting for setup's
// login-shell probe, and must get the answer setup gets.
export function setupEligibility(options: Pick<AgentSetupOptions, "home" | "resources" | "isPackaged" | "platform" | "exePath" | "localAppData">): Eligibility {
  return (options.platform ?? PLATFORM) === "win32" ? windowsEligibility(options).eligibility : eligibilityOf(options).eligibility;
}

// Windows sets up only the per-user NSIS install (`%LOCALAPPDATA%\Programs\doan-app`), as updates do (platform.ts).
function windowsEligibility(options: Pick<AgentSetupOptions, "isPackaged" | "exePath" | "localAppData">) {
  const exePath = options.exePath ?? process.execPath, installDir = win32.dirname(exePath);
  const eligibility: Eligibility = !options.isPackaged ? "dev" : isInstalledLocation(exePath, options.localAppData ?? process.env.LOCALAPPDATA) ? "eligible" : "not-installed";
  return { installDir, eligibility };
}

function eligibilityOf(options: Pick<AgentSetupOptions, "home" | "resources" | "isPackaged">) {
  // Links are built from the canonical HOME, as the eligibility check compares real paths.
  const home = canonical(options.home) ?? options.home, resources = canonical(options.resources) ?? options.resources;
  const bundle = dirname(dirname(resources));
  return { home, resources, bundle, eligibility: installEligibility(bundle, home, options.isPackaged) };
}

export async function runAgentSetup(options: AgentSetupOptions): Promise<AgentSetupResult> {
  const log = options.log ?? ((message: string) => console.log(`doan: agent setup: ${message}`));
  if ((options.platform ?? PLATFORM) === "win32") return runWindowsSetup(options, log);
  const { home, resources, bundle, eligibility } = eligibilityOf(options);
  if (eligibility !== "eligible") {
    log(`not set up: ${eligibility} (${bundle})`);
    return { home, items: [{ target: "copy", path: bundle, providers: [...PROVIDERS], reason: "not-eligible", eligibility }], steps: [] };
  }
  const targets = plannedTargets(home, resources, providerDirs(home), needsSystemLink(canonicalPath(options.loginPath, home, options.home), home), options.systemBin);
  return { home, ...await applyTargets(targets, new Map(), options, home, log) };
}

const providerDirs = (home: string) => (["claude", "codex", "gemini"] as const satisfies readonly ProviderDir[]).filter(dir => isDirectory(join(home, `.${dir}`)));

// Windows: the install folder's resources\bin goes on the user Path (recorded as "cli", which the rule and settings
// wait for), then the junctions and files as on macOS. Paths stay whole: About shows them without `~`.
// Puts dir on the user Path. A failed read never writes; a write that landed counts even when the broadcast failed.
export async function ensureUserPath(io: UserPathIo, dir: string, log: (message: string) => void): Promise<{ pathAdded: boolean; pathItem?: SetupItem }> {
  try {
    const next = addToUserPath(await io.read(), dir);
    if (next.changed && !(await io.write(next.value)).announced) log("user Path written; Windows was not told about the change, so new terminals may need a sign-out first");
    log(`user Path: ${next.changed ? "added" : "kept"} ${dir}`);
    return { pathAdded: next.changed };
  } catch (error) {
    log(`user Path could not be written: ${error instanceof Error ? error.message : String(error)}`);
    return { pathAdded: false, pathItem: { target: "cli", path: dir, providers: [...PROVIDERS], reason: "path-failed", command: userPathCommand(dir) } };
  }
}

async function runWindowsSetup(options: AgentSetupOptions, log: (message: string) => void): Promise<AgentSetupResult> {
  const home = canonical(options.home) ?? options.home, { installDir, eligibility } = windowsEligibility(options);
  if (eligibility !== "eligible") {
    log(`not set up: ${eligibility} (${installDir})`);
    return { home, items: [{ target: "copy", path: installDir, providers: [...PROVIDERS], reason: "not-eligible", eligibility }], steps: [] };
  }
  const dir = binDir(installDir), outcomes = new Map<SetupTarget, Outcome>(), io = options.userPath ?? powerShellUserPath();
  const { pathAdded, pathItem } = await ensureUserPath(io, dir, log);
  outcomes.set("cli", { ok: pathItem === undefined, real: null, ...(pathItem ? { item: pathItem } : {}) });
  const applied = await applyTargets(windowsSetupPlan(installDir, home, providerDirs(home)), outcomes, options, home, log);
  return { home, items: [...(pathItem ? [pathItem] : []), ...applied.items], steps: applied.steps, ...(pathAdded ? { pathAdded: true as const } : {}) };
}

async function applyTargets(targets: PlannedTarget[], outcomes: Map<SetupTarget, Outcome>, options: AgentSetupOptions, home: string, log: (message: string) => void): Promise<Pick<AgentSetupResult, "items" | "steps">> {
  const items: SetupItem[] = [], steps: Step[] = [];
  for (const target of targets) {
    const before = observe(target);
    let step = decide(target, before, home, outcomes);
    let written: Written = { ok: step.action !== "skip", ...(step.action === "skip" && "item" in step ? { item: step.item } : {}) };
    if (step.action === "create" || step.action === "replace") {
      written = target.target === "system-cli" ? await writeSystem(target, before, options, home, log) : write(target, step.action, before, home);
      if (!written.ok) step = { target: target.target, path: target.path, ...(written.item ? { action: "skip", item: written.item } : { action: "changed" }) };
    }
    const item = written.ok ? undefined : written.item;
    record(outcomes, target, step, before, written.ok, item);
    if (item) items.push(item);
    steps.push(step);
    log(`${target.path}: ${step.action}${step.action === "skip" ? ` (${"item" in step ? step.item.reason : `after ${step.on}`})` : ""}`);
  }
  return { items, steps };
}

function appleScriptString(value: string): string { return `"${value.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"")}"`; }
// No timeout: the dialog waits for the person.
export function osascriptAdmin(command: string): Promise<AdminResult> {
  return new Promise(resolve => {
    execFile("/usr/bin/osascript", ["-e", `do shell script ${appleScriptString(command)} with administrator privileges`], (error, _stdout, stderr) => {
      if (!error) resolve({ kind: "ok" });
      else if (/\(-128\)/.test(String(stderr))) resolve({ kind: "cancelled" });
      else resolve({ kind: "failed", message: String(stderr).trim() || error.message });
    });
  });
}
