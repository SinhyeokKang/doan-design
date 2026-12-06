import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { DiscoveredRoot, InspectedRoot, OnboardingProject, ProjectRoots, OnboardingChange, OnboardingOperationErrorCode, OnboardingStorage } from "../../formats/types";
import { gitChildren, hasGitEntry } from "../addProjects";
import type { LsTarget } from "../cli";
import { homeOrAbove, type FolderState, type InitOutcome } from "../folderState";
import type { ProjectInitResult } from "../shell";
import { EXCLUDE_LABEL } from "../storage";
import { openDecision } from "../view";
import { runClone, type CloneRequest, type CloneResult } from "./clone";
import { setupRefusal } from "./operations";
import type { RemoteRead } from "./gitConfig";
import { findCandidates, folderMatch, type GitHubRepository } from "./repository";

// Only the CLI decides what a doan repo is; remotes come from .git/config, never from running git.

export interface ProjectDeps {
  ls(target: LsTarget): Promise<FolderState>;
  registered(): readonly string[];
  savedRoots(): readonly string[];
  saveRoot(path: string, worktreeRoot?: string): Promise<string | null>;
  // Registers through Add Project's flow and answers the stored root, or null when it did not store one.
  add(path: string): Promise<string | null>;
  // storage "local": `init --storage local`; null runs plain init, which follows the root's current mode. gitInit: the
  // plan showed the .git/ setup creates (`--git-init`).
  initialize(root: string, storage: "local" | null, gitInit: boolean): Promise<ProjectInitResult>;
  remotes(root: string): RemoteRead;
  // Another listed worktree of this folder's Doan root keeps its files out of Git (storage.ts projectKeepsLocal).
  keepsLocal(path: string): boolean;
  // The person's home folder: Doan plans and creates no repository there or above it.
  home(): string;
  userData?: string;
}
// storage: "local" when the folder is set up that way or its setup is planned that way (app-socket v2 inspection);
// absent means repo. The adder decides whether a reply may show it.
export interface Candidate extends ProjectRoots { path: string; changes: OnboardingChange[]; storage?: "local" }
// leftovers: directories the clone could not remove (cleanup_failed only). message: replaces the code's fixed message.
// detail: the CLI's message for project_unreadable; it may hold paths, so it reaches the window only (operations.ts).
export interface RootSelection { picked: string; candidate: Candidate }
export type ProjectOutcome = ({ ok: true } & OnboardingProject) | { ok: false; code: OnboardingOperationErrorCode; leftovers?: string[]; failedRoot?: string; message?: string; detail?: string };

// The line `doan init` adds to .gitattributes (cli/internal/cli/storage.go); it writes the file while it is missing.
const ATTRIBUTE_LINES = [".doan/** linguist-documentation"];
const failed = (code: OnboardingOperationErrorCode): ProjectOutcome => ({ ok: false, code });
// A read of a chosen root that did not list it: its config named (Config error), the CLI failing for another reason
// (`code`: it answered with an envelope), or no proper answer at all.
function unread(state: Extract<FolderState, { kind: "error" | "cliError" }>): ProjectOutcome {
  if (state.kind === "error") return failed("config_invalid");
  return state.code === undefined ? failed("project_unavailable") : { ok: false, code: "project_unreadable", detail: state.reason };
}
export async function canonicalFolder(path: string): Promise<string | null> {
  try { const real = await realpath(path); return (await stat(real)).isDirectory() ? real : null; } catch { return null; }
}
// The destination is the final clone folder: it must not exist (not even as a dangling link) and its parent must.
export async function destinationState(path: string): Promise<"absent" | "exists" | "no_parent"> {
  try { await lstat(path); return "exists"; } catch { /* absent */ }
  return await canonicalFolder(dirname(path)) === null ? "no_parent" : "absent";
}

// A clone inside a set-up project would be read as that project (the CLI walks up from a folder), so it could never be
// registered as its own. The plan keeps the canonical spelling, which is how the new folder is registered.
export type CloneTarget = { state: "absent"; path: string } | { state: "exists" | "no_parent" | "inside_project" };
export async function cloneDestination(path: string, deps: ProjectDeps): Promise<CloneTarget> {
  const state = await destinationState(path);
  if (state !== "absent") return { state };
  const parent = await canonicalFolder(dirname(path));
  if (parent === null) return { state: "no_parent" };
  return (await deps.ls({ cwd: parent })).kind === "list" ? { state: "inside_project" } : { state: "absent", path: join(parent, basename(path)) };
}

// An existing name, even a broken link, is never replaced, and mkdir is not recursive; only EEXIST reads as existing.
// wanted is read again right before mkdir, since the location's checks (a CLI read of up to 10 s) leave time for it to go.
export type NewFolderTarget =
  | { kind: "cancelled" }
  | { kind: "created" | "failed"; path: string }
  | { kind: "exists"; path: string; directory: boolean }
  | { kind: "inside_project"; path: string; project: string };
export async function newFolderTarget(path: string, deps: Pick<ProjectDeps, "ls">, wanted: () => boolean = () => true): Promise<NewFolderTarget> {
  if (!isAbsolute(path)) return { kind: "failed", path };
  const parent = await canonicalFolder(dirname(path));
  if (parent === null) return { kind: "failed", path };
  const target = join(parent, basename(path));
  const state = await deps.ls({ cwd: parent });
  if (state.kind === "list") return { kind: "inside_project", path: target, project: basename(state.root) };
  try { return { kind: "exists", path: target, directory: (await lstat(target)).isDirectory() }; } catch { /* absent, or unreadable: mkdir decides */ }
  if (!wanted()) return { kind: "cancelled" };
  try {
    await mkdir(target);
    return { kind: "created", path: target };
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST") return { kind: "exists", path: target, directory: (await lstat(target).catch(() => null))?.isDirectory() ?? false };
    return { kind: "failed", path: target };
  }
}

// "local" adds the exclude entry instead of the .gitattributes lines; "kept": the project already keeps them out of Git,
// so plain init follows that mode (PRODUCT §5 item 0 'Doan files').
export type SetupPlan = "repo" | "local" | "kept";

// A folder with any config gets nothing. The exclude file is in the common Git directory, which TS never looks for (§13), so
// "local" names it by its label; outside Git it also creates the repository, except at or above home.
export async function plannedChanges(root: string, state: FolderState, plan: SetupPlan = "repo", home = ""): Promise<OnboardingChange[]> {
  if (state.kind !== "uninitialized") return [];
  const changes: OnboardingChange[] = [];
  try { await lstat(join(root, ".doan/canvases")); } catch { changes.push(".doan/canvases/"); }
  if (plan === "repo") {
    const attributes = await readAttributes(join(root, ".gitattributes")).catch(() => "");
    const present = attributes.split("\n").map(line => line.replace(/\r$/, ""));
    if (ATTRIBUTE_LINES.some(line => !present.includes(line))) changes.push(".gitattributes");
  }
  if (plan === "local") changes.push(EXCLUDE_LABEL);
  if (plan === "local" && state.notGit && !homeOrAbove(root, home)) changes.push(".git/");
  changes.push(".doan/config.json");
  return changes.sort();
}

// Far above any real .gitattributes; a larger one reads as unreadable, so its lines are planned.
const ATTRIBUTES_LIMIT = 1024 * 1024;
// The repository can hold a FIFO here: a blocking open would hold a libuv thread until a writer appears, so the open
// is O_NONBLOCK and only a regular file within the cap is read. Links are followed, as git follows them.
async function readAttributes(path: string): Promise<string> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > ATTRIBUTES_LIMIT) throw new Error("Not a readable attributes file");
    // One byte past the stat'd size shows a file that grew after the check.
    const buffer = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await handle.read(buffer, 0, stat.size + 1, 0);
    if (bytesRead > stat.size) throw new Error("Not a readable attributes file");
    return buffer.toString("utf8", 0, bytesRead);
  } finally { await handle.close(); }
}

// The candidate of a folder that may still need setup, planned for the requested mode unless its project already
// decided it.
async function planned(path: string, state: FolderState, storage: OnboardingStorage, deps: ProjectDeps): Promise<Candidate> {
  const plan: SetupPlan = deps.keepsLocal(path) ? "kept" : storage;
  return { path, changes: await plannedChanges(path, state, plan, deps.home()), ...(plan === "repo" ? {} : { storage: "local" as const }) };
}
const listed = (state: Extract<FolderState, { kind: "list" }>): Candidate => ({ path: state.root, changes: [], ...(state.storage === "local" ? { storage: "local" as const } : {}) });

async function candidate(path: string, deps: ProjectDeps, storage: OnboardingStorage): Promise<Candidate | null> {
  const state = await deps.ls({ repo: path });
  if (state.kind === "list") return listed(state);
  // A CLI that gave no proper answer says nothing about the folder; one that failed with an envelope read it as a root.
  if (state.kind === "cliError" && state.code === undefined) return null;
  return planned(path, state, storage, deps);
}

// A picked folder: its repo, the repos directly inside it (the parent is never registered), or the folder itself. For a
// GitHub URL only folders that may be that repository stay; a config that cannot be read is no mismatch.
export async function inspectPath(real: string, deps: ProjectDeps, repo: GitHubRepository | null = null, storage: OnboardingStorage = "repo"): Promise<{ ok: true; candidates: Candidate[] } | { ok: false; code: OnboardingOperationErrorCode }> {
  const found = await inspectFolder(real, deps, storage);
  if (!found.ok || repo === null) return found;
  const candidates = found.candidates.filter(c => folderMatch(repo, deps.remotes(c.worktreeRoot ?? c.path)) !== "mismatch");
  return candidates.length === 0 ? { ok: false, code: "remote_mismatch" } : { ok: true, candidates };
}

function discovered(state: FolderState, registered: readonly string[]): Candidate | null {
  if (state.kind === "cliError" || !state.below || !state.worktreeRoot) return null;
  const own: DiscoveredRoot | undefined = state.kind === "list" ? { path: state.root }
    : state.kind === "error" ? { path: dirname(dirname(state.config)), code: state.newer ? "unsupported_version" : "invalid_config" } : undefined;
  if (!state.below.length && (!own || own.code)) return null;
  const items = own ? [own, ...state.below] : [...state.below];
  const primary = items.find(item => !item.code) ?? items[0]!;
  const roots = [primary, ...items.filter(item => item !== primary)].map(item => ({ ...item, registered: registered.includes(item.path) }));
  return { path: primary.path, changes: [], roots, worktreeRoot: state.worktreeRoot,
    ...(state.kind === "list" && state.storage === "local" ? { storage: "local" } : {}),
    ...(state.belowTruncated ? { belowTruncated: true } : {}) };
}

export function rootsToRegister(shown: readonly InspectedRoot[], registered: readonly string[]): InspectedRoot[] {
  return shown.filter(root => !registered.includes(root.path));
}

async function inspectFolder(real: string, deps: ProjectDeps, storage: OnboardingStorage): Promise<{ ok: true; candidates: Candidate[] } | { ok: false; code: OnboardingOperationErrorCode }> {
  const state = await deps.ls({ cwd: real, below: true });
  const group = discovered(state, deps.savedRoots());
  if (group) return { ok: true, candidates: [group] };
  if (state.kind === "list") return { ok: true, candidates: [listed(state)] };
  if (state.kind === "error" && state.below?.length === 0) {
    return { ok: true, candidates: [{ path: dirname(dirname(state.config)), changes: [] }] };
  }
  if (state.kind !== "uninitialized") {
    const decision = openDecision(state, real, await deps.ls({ repo: real }));
    return "store" in decision ? { ok: true, candidates: [{ path: decision.store, changes: [] }] } : { ok: false, code: "project_unavailable" };
  }
  const git = await hasGitEntry(real);
  if (git === null) return { ok: false, code: "project_unavailable" };
  const children = git ? [] : await gitChildren(real);
  // Not knowing must not read as "holds no repos": that would offer to set up the parent.
  if (children === null) return { ok: false, code: "project_unavailable" };
  if (children.length === 0) {
    const setup = await planned(real, state, storage, deps);
    if (state.worktreeRoot) setup.worktreeRoot = state.worktreeRoot;
    if (state.belowTruncated) setup.belowTruncated = true;
    return { ok: true, candidates: [setup] };
  }
  const found: Candidate[] = [];
  for (const child of children) {
    const item = await candidate(child, deps, storage);
    if (item && !found.some(other => other.path === item.path)) found.push(item);
  }
  return found.length === 0 ? { ok: false, code: "project_unavailable" } : { ok: true, candidates: found };
}

// The folder holding the nearest .git at or above a root, as `ls --below` bounds its scan; null when there is none or
// it cannot be read.
async function checkoutOf(root: string): Promise<string | null> {
  for (let dir = root; ; dir = dirname(dir)) {
    const git = await hasGitEntry(dir);
    if (git !== false) return git ? dir : null;
    if (dirname(dir) === dir) return null;
  }
}

// Registered projects whose checkout's configured remotes name the repository (a project below the checkout's top has
// no .git of its own); a config that cannot be read is no candidate and no mismatch either. worktreeRoot: the checkout
// of a project below its top, which the window opens instead.
export async function inspectUrl(repo: GitHubRepository, deps: ProjectDeps, storage: OnboardingStorage = "repo"): Promise<Candidate[]> {
  const checkouts = new Map<string, string | null>();
  for (const root of deps.registered()) checkouts.set(root, await checkoutOf(root));
  const found = findCandidates(repo, deps.registered().map(root => ({ root, remotes: deps.remotes(checkouts.get(root) ?? root) })));
  const candidates: Candidate[] = [];
  for (const root of found.roots) {
    const item = await candidate(root, deps, storage);
    if (!item || candidates.some(other => other.path === item.path)) continue;
    const checkout = checkouts.get(root) ?? await checkoutOf(item.path);
    candidates.push(checkout && checkout !== item.path ? { ...item, worktreeRoot: checkout } : item);
  }
  return candidates;
}

// Registers at selection, then sets up only what the user asked for; a broken config is never written over.
// storage "local": init keeps the files out of Git; null runs plain init. gitInit: init may create the repository.
export async function selectProject(path: string, initialize: boolean, repo: GitHubRepository | null, deps: ProjectDeps, storage: "local" | null = null, gitInit = false, selection?: RootSelection): Promise<ProjectOutcome> {
  if (await canonicalFolder(path) !== path) return failed(selection ? "inspection_stale" : "project_unavailable");
  if (selection) {
    const { picked, candidate } = selection;
    if (picked !== path && await canonicalFolder(picked) !== picked) return failed("inspection_stale");
    const state = await deps.ls({ cwd: picked, below: true });
    const saved = deps.savedRoots();
    const current = discovered(state, saved);
    if (candidate.worktreeRoot && (state.kind === "cliError" || state.worktreeRoot !== candidate.worktreeRoot)) return failed("inspection_stale");
    if (current?.roots && current.worktreeRoot) {
      // A cheap parent or URL inspection may have shown a single configured root, but no descendants.
      const shown = candidate.roots ?? (candidate.changes.length === 0 ? [{ path }] : []);
      const currentPaths = new Set(current.roots.map(root => root.path));
      const shownPaths = new Set(shown.map(root => root.path));
      if (current.path !== path || current.roots.some(root => !shownPaths.has(root.path)) ||
          shown.some(root => !saved.includes(root.path) && !currentPaths.has(root.path))) return failed("inspection_stale");
      if (repo && folderMatch(repo, deps.remotes(current.worktreeRoot)) === "mismatch") return failed("remote_mismatch");
      return saveDiscovered(current, deps);
    }
    if (candidate.roots || (candidate.worktreeRoot && state.kind !== "uninitialized")) return failed("inspection_stale");
    if (state.kind === "uninitialized" && state.worktreeRoot) {
      if (repo && folderMatch(repo, deps.remotes(state.worktreeRoot)) === "mismatch") return failed("remote_mismatch");
      return register(path, initialize, deps, storage, gitInit, state.worktreeRoot);
    }
  }
  // The checkout's remotes, as inspectUrl reads them: a project below its checkout's top has no .git of its own.
  if (repo && folderMatch(repo, deps.remotes(await checkoutOf(path) ?? path)) === "mismatch") return failed("remote_mismatch");
  return register(path, initialize, deps, storage, gitInit);
}

function saveFailure(path: string): ProjectOutcome {
  return { ok: false, code: "project_save_failed", failedRoot: path, message: `Couldn’t save ${path} to the project list.` };
}

async function saveDiscovered(candidate: Candidate, deps: ProjectDeps): Promise<ProjectOutcome> {
  const { path, roots, worktreeRoot, belowTruncated } = candidate;
  if (!roots?.length || !worktreeRoot) return failed("project_unavailable");
  const state = await deps.ls({ repo: path });
  const confirmed = state.kind === "list" && state.root === path ||
    state.kind === "error" && !!roots[0]?.code && dirname(dirname(state.config)) === path;
  if (!confirmed) return failed("inspection_stale");
  for (const root of rootsToRegister(roots, deps.savedRoots())) {
    if (await deps.saveRoot(root.path) !== root.path) return saveFailure(root.path);
  }
  return { ok: true, root: path, worktreeRoot, roots: roots.map(row => ({ ...row, registered: true })), ...(belowTruncated ? { belowTruncated } : {}) };
}

// A refused setup, by the CLI's literal code (ARCHITECTURE §12 'Storage'), read whatever was asked: plain init in a
// project already out of Git can fail on the exclude file too.
function setupFailure(code: string, root: string, deps: ProjectDeps): ProjectOutcome {
  const own = setupRefusal(code, root, deps.home());
  if (own) return { ok: false, code: own.code, message: `${own.message} ${own.guidance}` };
  return failed(code === "local_not_git" || code === "local_exclude_failed" || code === "git_missing" ? code : "init_failed");
}

// A separate-folder setup's init outcome: the CLI's code reaches the agent as a plain setup's does.
export function separateSetupFailure(outcome: Exclude<InitOutcome, { kind: "success" }>, root: string, deps: ProjectDeps): ProjectOutcome {
  if (outcome.kind === "cliError") return { ok: false, code: "init_failed", detail: outcome.reason };
  const mapped = setupFailure(outcome.code, root, deps);
  return mapped.ok ? mapped : { ...mapped, detail: outcome.message };
}

async function register(path: string, initialize: boolean, deps: ProjectDeps, storage: "local" | null, gitInit = false, worktreeRoot?: string): Promise<ProjectOutcome> {
  const stored = worktreeRoot ? await deps.saveRoot(path, worktreeRoot) : await deps.add(path);
  if (stored === null) return worktreeRoot ? saveFailure(path) : failed("project_unavailable");
  const state = await deps.ls({ repo: stored });
  if (state.kind === "error" || state.kind === "cliError") return unread(state);
  if (state.kind === "list") return confirmProject(state.root, deps);
  if (!initialize) return failed("project_unavailable");
  const outcome = await deps.initialize(stored, storage, gitInit);
  switch (outcome.kind) {
    case "success": return confirmProject(stored, deps);
    case "rerooted": return confirmProject(outcome.root, deps);
    case "unavailable": return failed("project_unavailable");
    case "error": return setupFailure(outcome.code, stored, deps);
    default: return failed("init_failed");
  }
}

// After a clone the user asked for: the new folder is registered and set up like a selected one.
export async function registerClone(destination: string, deps: ProjectDeps, storage: "local" | null = null, allRoots = true): Promise<ProjectOutcome> {
  const real = await canonicalFolder(destination);
  if (!real) return failed("project_unavailable");
  const state = await deps.ls({ repo: real, below: true });
  const group = discovered(state, deps.savedRoots());
  if (state.kind !== "cliError" && state.worktreeRoot && state.worktreeRoot !== real) return failed("project_unavailable");
  if (group?.roots) {
    const candidate = allRoots ? group : { ...group, roots: group.roots.slice(0, 1) };
    return saveDiscovered(candidate, deps);
  }
  const outcome = await register(real, true, deps, storage, false, state.kind === "uninitialized" ? state.worktreeRoot : undefined);
  return outcome.ok && outcome.root !== real ? failed("project_unavailable") : outcome;
}

export interface CloneDeps extends ProjectDeps {
  // The login shell's git and the environment to run it in, or null when there is no usable git.
  allRoots?: boolean;
  git(): Promise<{ git: string; env: Record<string, string> } | null>;
  setupSeparate?: () => Promise<ProjectOutcome>;
  run?: (request: CloneRequest) => Promise<CloneResult>;
  aside?: string;
}
// A recorded leftover counts as removed only when it is confirmed absent; an unreadable path may still be there.
export async function leftoverPresent(path: string): Promise<boolean> {
  try { await lstat(path); return true; } catch (error) { return !(typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT"); }
}

export type CheckoutOutcome = { ok: true; path: string } | Extract<ProjectOutcome, { ok: false }> | { ok: false; cancelled: true };
// The download alone: the published checkout, registered and set up by nobody. The window checks it as a picked folder.
export async function cloneCheckout(url: string, destination: string, signal: AbortSignal, deps: Pick<CloneDeps, "git" | "run" | "aside">, commit?: () => boolean): Promise<CheckoutOutcome> {
  const located = await deps.git();
  if (located === null) return { ok: false, code: "git_missing" };
  if (signal.aborted) return { ok: false, cancelled: true };
  const result = await (deps.run ?? runClone)({ git: located.git, url, destination, env: located.env, signal, ...(commit ? { commit } : {}), ...(deps.aside ? { aside: deps.aside } : {}) });
  if (result.kind === "cancelled") return { ok: false, cancelled: true };
  if (result.kind === "failed") return result.code === "cleanup_failed" ? { ok: false, code: result.code, leftovers: result.leftovers } : { ok: false, code: result.code };
  return { ok: true, path: result.destination };
}

// After commit the clone is the user's project: registration and setup run without a cancel.
export async function cloneProject(url: string, destination: string, signal: AbortSignal, deps: CloneDeps, commit?: () => boolean, storage: "local" | null = null): Promise<ProjectOutcome | { ok: false; cancelled: true }> {
  const result = await cloneCheckout(url, destination, signal, deps, commit);
  if (!result.ok) return result;
  return deps.setupSeparate ? deps.setupSeparate() : registerClone(result.path, deps, storage, deps.allRoots);
}

// Read again and found registered; never registers or initializes anything itself.
export async function confirmProject(root: string, deps: ProjectDeps, allowConfigError = false): Promise<ProjectOutcome> {
  if (await canonicalFolder(root) !== root) return failed("project_unavailable");
  const state = await deps.ls({ repo: root });
  if (allowConfigError && state.kind === "error" && dirname(dirname(state.config)) === root && deps.registered().includes(root)) return { ok: true, root };
  if (state.kind === "error" || state.kind === "cliError") return unread(state);
  if (state.kind !== "list" || state.root !== root || !deps.registered().includes(root)) return failed("project_unavailable");
  return { ok: true, root };
}
