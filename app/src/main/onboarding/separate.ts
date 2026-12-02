import { lstat, mkdir, rmdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { SeparatePlan, SeparatePreview } from "./separatePlan";
import { homeOrAbove } from "../storage";
import { relInside } from "../serve/path";
import { canonicalFolder, confirmProject, plannedChanges, type ProjectDeps, type ProjectOutcome } from "./projects";
import { needsRepositoryChoice } from "./repository";
import { readSourceRepositories } from "./gitConfig";

async function present(path: string): Promise<boolean> {
  try { await lstat(path); return true; } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

export async function defaultDoanFolder(path: string, remote: string, deps: Pick<ProjectDeps, "ls">): Promise<string> {
  const base = join(dirname(path), basename(remote) + "-doan");
  for (let n = 1; ; n++) {
    const folder = n === 1 ? base : base + "-" + n;
    if (!await present(folder)) return folder;
    if (await canonicalFolder(folder) !== folder) continue;
    const state = await deps.ls({ repo: folder });
    if (state.kind === "list" && state.sources?.some(source => source.remote === "github.com/" + remote)) return folder;
  }
}

export async function previewSeparate(path: string, folder: string | undefined, selected: string | undefined, deps: Pick<ProjectDeps, "ls" | "home" | "userData">, cloneRemote?: string): Promise<SeparatePreview> {
  const userData = deps.userData ? await canonicalFolder(deps.userData) ?? deps.userData : undefined;
  if (userData && relInside(userData, path) !== null) return { repositories: [], error: "The source folder cannot be inside Doan’s app data." };
  const candidates = cloneRemote ? { repositories: [{ remote: cloneRemote, names: [] }] } : readSourceRepositories(path, deps.home());
  const { repositories } = candidates;
  const first = repositories[0];
  if (!first) return { ...candidates, error: "This folder needs a GitHub repository to use a separate Doan folder." };
  const remote = selected?.toLowerCase() ?? (needsRepositoryChoice(candidates) ? null : first.remote);
  if (remote && !repositories.some(r => r.remote === remote)) return { ...candidates, error: "The selected repository is no longer in this folder." };
  const target = folder ?? await defaultDoanFolder(path, remote ?? first.remote, deps);
  const newFolder = !await present(target);
  const parent = await canonicalFolder(dirname(target));
  if (!parent) return { ...candidates, error: "This folder’s parent is unavailable." };
  const doanFolder = newFolder ? join(parent, basename(target)) : await canonicalFolder(target);
  if (!doanFolder || (userData && relInside(userData, doanFolder) !== null) || relInside(doanFolder, path) !== null || relInside(path, doanFolder) !== null || homeOrAbove(doanFolder, deps.home()))
    return { ...candidates, error: "Choose a Doan folder separate from the app folder." };
  const state = await deps.ls({ cwd: newFolder ? parent : doanFolder });
  if (state.kind === "list" && (newFolder || state.root !== doanFolder)) return { ...candidates, error: "This folder is inside a Doan project." };
  const linked = state.kind === "list" ? state.sources ?? [] : [];
  if (state.kind === "list" && !linked.some(source => repositories.some(r => source.remote === "github.com/" + r.remote) && (!remote || source.remote === "github.com/" + remote)))
    return { ...candidates, error: `${doanFolder} already has Doan files${linked.length ? ", linked to " + linked.map(source => source.remote.replace(/^github\.com\//, "")).join(", ") : " with no source repository"}. Choose a folder without Doan files.` };
  if (state.kind !== "list" && state.kind !== "uninitialized") return { ...candidates, error: "Doan couldn’t read this project." };
  const changes = await plannedChanges(doanFolder, state);
  if ((state.kind === "uninitialized" && state.notGit) || (state.kind === "list" && state.storageReason === "not_git")) changes.push(".git/");
  changes.push(".git/info/doan-source");
  return { ...candidates, plan: { path, doanFolder, remote, ...(!selected && !cloneRemote && remote ? { requiresSingleRemote: true as const } : {}), newFolder, existingProject: state.kind === "list", changes } };
}

export async function selectSeparate(expected: SeparatePlan, deps: ProjectDeps, initialize: (plan: SeparatePlan, remote: string) => Promise<ProjectOutcome>, requiredRemote?: string): Promise<ProjectOutcome> {
  const { path, remote, doanFolder } = expected;
  const refusal = { ok: false as const, code: "project_unavailable" as const };
  if (!remote || await canonicalFolder(path) !== path) return refusal;
  const { plan, repositories } = await previewSeparate(path, doanFolder, expected.requiresSingleRemote ? undefined : remote, deps);
  if (requiredRemote && (requiredRemote !== remote || !repositories.some(r => r.remote === requiredRemote))) return { ok: false, code: "remote_mismatch" };
  if (!plan || JSON.stringify(plan) !== JSON.stringify(expected)) return refusal;
  if (plan.newFolder) await mkdir(doanFolder);
  const created = plan.newFolder ? await lstat(doanFolder) : null;
  let result: ProjectOutcome;
  try { result = await initialize(plan, remote); }
  catch { result = { ok: false, code: "init_failed" }; }
  if (!result.ok) {
    if (created) {
      try {
        const current = await lstat(doanFolder);
        if (created.dev === current.dev && created.ino === current.ino) await rmdir(doanFolder);
      } catch { return { ok: false, code: "cleanup_failed", message: `Setup failed and the new folder remains at ${doanFolder}.` }; }
    }
    return result;
  }
  if (await deps.add(doanFolder) !== doanFolder) return refusal;
  return confirmProject(doanFolder, deps);
}
