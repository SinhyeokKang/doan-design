import type { Provider } from "../main/agentAuth/types";
import type { ConfiguredSource } from "../main/configBridge";
import type { PermissionModeId } from "../main/conversation/permissionMode";
import type { SourceRepository } from "../main/onboarding/repository";
import { sourcePrefix, type ProjectSource } from "../main/source";
import { displayPath } from "./projectDisplay";
import { DEVICE } from "./windowPlatform";

// A configured source before the listing has its state (a write's config arrives first).
export type SourceRow = ConfiguredSource & Partial<ProjectSource>;

export const repoName = (remote: string): string => remote.replace(/^github\.com\//, "");
// main validates removeSource and setSource targets against this.
export const sourceId = (source: { name?: string; remote: string }): string => source.name ?? source.remote;
// A name can pass to another repository (removed, then another added under it), so a row is the pair.
export const sameSource = (a: { name?: string; remote: string }, b: { name?: string; remote: string }): boolean => a.name === b.name && a.remote === b.remote;
const title = (source: { name?: string; remote: string }) => source.name ?? repoName(source.remote);

export function sourceRowView(source: SourceRow, home: string | null): { name: string; line: string; problem: boolean } {
  const repo = repoName(source.remote), path = source.path ? displayPath(source.path, home) : "";
  const name = source.name ?? repo.slice(repo.lastIndexOf("/") + 1);
  const state = source.state === "not_mapped" ? `Not linked on this ${DEVICE}.`
    : source.state === "missing" ? `Folder not found at ${path}.`
    : source.state === "mismatch" ? `${path} is a different repository.` : null;
  const line = state ? `${repo} · ${state}` : path ? `${repo} · ${path}` : repo;
  return { name, line, problem: state !== null };
}

export function sourceActionLabels(source: { name?: string; remote: string }): { change: string; locate: string; remove: string } {
  const name = title(source);
  return { change: `Change folder for ${name}`, locate: `Locate folder for ${name}`, remove: `Remove the ${name} source` };
}

// The paths stay in config; the extra sentence says they stop loading.
export function removeSourceCopy(source: ConfiguredSource, config: { tokenCss: string | null; serve: readonly string[] }): { title: string; description: string } {
  const name = title(source), prefix = sourcePrefix(source);
  const token = config.tokenCss?.startsWith(prefix) === true, shared = config.serve.filter(path => path.startsWith(prefix)).length;
  const paths = shared === 1 ? "1 shared path" : `${shared} shared paths`;
  const pointing = token && shared ? `Token CSS and ${paths} point into ${name}; they will stop loading.`
    : token ? `Token CSS points into ${name}; it will stop loading.`
    : shared ? `${paths} ${shared === 1 ? "points" : "point"} into ${name}; ${shared === 1 ? "it" : "they"} will stop loading.` : null;
  return { title: `Remove the ${name} source?`, description: `Canvases will no longer load files from ${repoName(source.remote)}. The folder on disk stays.${pointing ? ` ${pointing}` : ""}` };
}

const repoKey = (remote: string) => repoName(remote).toLowerCase();
// The folder's repositories (menu `remote`s) that this project already links.
export function linkedRepositories(repositories: readonly SourceRepository[], sources: readonly ConfiguredSource[]): string[] {
  const linked = new Set(sources.map(source => repoKey(source.remote)));
  return repositories.filter(repository => linked.has(repoKey(repository.remote))).map(repository => repository.remote);
}
export function configuredFor(remote: string, sources: readonly ConfiguredSource[]): ConfiguredSource | undefined {
  return sources.find(source => repoKey(source.remote) === repoKey(remote));
}

export function alreadyLinked(source: ConfiguredSource): string {
  return `${repoName(source.remote)} is already linked${source.name === undefined ? "" : ` as ${source.name}`}. To use another folder for it, choose Change on its row.`;
}

// target: the configured source a relink names; linked: the configured source an add found already there.
export function sourceWriteError(message: string, path: string, home: string | null, target?: { remote: string }, linked?: ConfiguredSource): string {
  const folder = displayPath(path, home);
  switch (message) {
    case "Source folder refused: not_repository": return `${folder} isn’t the top folder of a Git repository.`;
    case "Source folder refused: overlap": return "The source folder can’t be the Doan folder, inside it, or contain it.";
    case "Source folder refused: protected": return "The source folder can’t be inside Doan’s app data.";
    case "Source folder refused: source_overlap": return "The source folder can’t be inside another linked source folder or contain one.";
    case "Source folder refused: missing":
    case "Source folder cannot be resolved": return `${folder} no longer exists. Choose another folder.`;
    case "Source folder does not match the requested GitHub repository":
      if (target) return `${folder} has no remote for ${target.remote}. Choose a folder of that repository.`;
      break;
    case "Source repository is already linked":
      if (linked) return alreadyLinked(linked);
  }
  return message;
}

export function sourceProviderNote(provider: Provider | null | undefined, mapped: number, permission?: PermissionModeId): string | null {
  if (mapped === 0) return null;
  const folder = mapped === 1 ? "the linked source folder" : "the linked source folders";
  if (provider === "grok" && (permission === undefined || permission === "default")) return `Grok Build can read files in ${folder} by absolute path.`;
  if (provider === "copilot" && permission !== "bypass") return `GitHub Copilot may ask for approval when accessing ${folder}.`;
  return null;
}
