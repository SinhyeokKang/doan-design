import type { Provider } from "./agentAuth/types";
import type { PermissionModeId } from "./conversation/permissionMode";

// `name` is present only in a config v3 project; a v2 project has one unnamed source served under `.doan/source/`.
export interface ProjectSource {
  name?: string;
  remote: string;
  state: "mapped" | "not_mapped" | "missing" | "mismatch";
  path?: string;
  scope: string[];
}

// A mapped source a run may read and edit: its real root and, in v3, its name.
export interface LinkedSource { name?: string; path: string }

// Same rule as the CLI's `ValidateSourceName`.
const SOURCE_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function projectSource(value: unknown): ProjectSource | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { name, remote, state, path, scope } = value as Record<string, unknown>;
  if ((name !== undefined && (typeof name !== "string" || !SOURCE_NAME.test(name))) ||
    typeof remote !== "string" || (state !== "mapped" && state !== "not_mapped" && state !== "missing" && state !== "mismatch") ||
    (path !== undefined && (typeof path !== "string" || !path.startsWith("/"))) || (state !== "not_mapped" && path === undefined) ||
    !Array.isArray(scope) || !scope.every((p): p is string => typeof p === "string" && p !== "" && !p.split("/").some(segment => !segment || segment === "." || segment === ".."))) return undefined;
  return { ...(name === undefined ? {} : { name }), remote, state, ...(path ? { path } : {}), scope };
}

// `doan ls`'s `sources`. The server routes by name, so an unnamed source must be the only one and names are unique.
export function projectSources(value: unknown): ProjectSource[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const sources = value.map(projectSource);
  if (!sources.every((source): source is ProjectSource => source !== undefined)) return undefined;
  const names = sources.map(source => source.name);
  if (names.includes(undefined) ? sources.length !== 1 : new Set(names).size !== names.length) return undefined;
  return sources;
}

export function sourcePrefix(source: { name?: string }): string {
  return source.name === undefined ? ".doan/source/" : `.doan/sources/${source.name}/`;
}

export function linkedSources(sources: readonly ProjectSource[] | undefined): LinkedSource[] {
  return (sources ?? []).flatMap(source => source.state === "mapped" && source.path ? [{ ...(source.name === undefined ? {} : { name: source.name }), path: source.path }] : []);
}

export function sameLinkedSources(a: readonly LinkedSource[] | undefined, b: readonly LinkedSource[] | undefined): boolean {
  const key = (sources: readonly LinkedSource[] | undefined) => JSON.stringify((sources ?? []).map(source => [source.name ?? null, source.path]).sort());
  return key(a) === key(b);
}

// Called on a normalized absolute activity path. It labels the display only; the history keeps the provider path.
export function sourceLabel(path: string, sources: ReadonlyArray<{ name?: string; path?: string }>): string {
  let best: { name?: string; path: string } | undefined;
  for (const source of sources) {
    if (source.path && path.startsWith(source.path + "/") && (!best || source.path.length > best.path.length)) best = { ...source, path: source.path };
  }
  if (!best) return path;
  return sourcePrefix(best).slice(".doan/".length) + path.slice(best.path.length + 1);
}

export function sourceNoticeState(source?: ProjectSource): string | null {
  if (!source || source.state === "mapped") return null;
  const remote = source.remote.replace(/^github\.com\//, "");
  if (source.state === "missing") return `Source folder not found at ${source.path}.`;
  if (source.state === "mismatch") return `${source.path} is a different repository than ${remote}.`;
  return `This project's source, ${remote}, isn't linked on this Mac.`;
}

// A Codex profile describes its Accept edits roots at server start; other modes select their own existing profiles.
export function agentDirectories(provider: Provider, mode: PermissionModeId, paths: readonly string[]): string[] {
  // Grok rejects additionalDirectories. The prompt already carries the linked sources' absolute paths.
  if (provider === "copilot" || provider === "grok" || (provider === "codex" && mode !== "acceptEdits")) return [];
  return [...new Set(paths)].sort();
}
