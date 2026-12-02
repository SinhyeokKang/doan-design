import type { Provider } from "./agentAuth/types";
import type { PermissionModeId } from "./conversation/permissionMode";

export interface ProjectSource {
  remote: string;
  state: "mapped" | "not_mapped" | "missing" | "mismatch";
  path?: string;
  scope: string[];
}

export function projectSource(value: unknown): ProjectSource | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { remote, state, path, scope } = value as Record<string, unknown>;
  if (typeof remote !== "string" || (state !== "mapped" && state !== "not_mapped" && state !== "missing" && state !== "mismatch") ||
    (path !== undefined && (typeof path !== "string" || !path.startsWith("/"))) || (state !== "not_mapped" && path === undefined) ||
    !Array.isArray(scope) || !scope.every((p): p is string => typeof p === "string" && p !== "" && !p.split("/").some(segment => !segment || segment === "." || segment === ".."))) return undefined;
  return { remote, state, ...(path ? { path } : {}), scope };
}

// Called on a normalized absolute activity path. It labels the display only; the history keeps the provider path.
export function sourceLabel(path: string, sourcePath?: string): string {
  return sourcePath && path.startsWith(sourcePath + "/") ? "source/" + path.slice(sourcePath.length + 1) : path;
}

export function sourceNoticeState(source?: ProjectSource): string | null {
  if (!source || source.state === "mapped") return null;
  const remote = source.remote.replace(/^github\.com\//, "");
  if (source.state === "missing") return `Source folder not found at ${source.path}.`;
  if (source.state === "mismatch") return `${source.path} is a different repository than ${remote}.`;
  return `This project's source, ${remote}, isn't linked on this Mac.`;
}

// A Codex profile describes its Accept edits roots at server start; other modes select their own existing profiles.
export function agentDirectories(provider: Provider, mode: PermissionModeId, path?: string): string[] {
  // Grok rejects additionalDirectories. The prompt already carries the linked source's absolute path.
  if (!path || provider === "copilot" || provider === "grok" || (provider === "codex" && mode !== "acceptEdits")) return [];
  return [path];
}
