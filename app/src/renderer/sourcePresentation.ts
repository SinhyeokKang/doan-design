import type { Provider } from "../main/agentAuth/types";
import type { PermissionModeId } from "../main/conversation/permissionMode";
import { sourceNoticeState, type ProjectSource } from "../main/source";
import { displayPath } from "./projectDisplay";

export function sourceStatusText(source: ProjectSource | undefined, home: string | null): string | null {
  if (source?.state === "not_mapped") return `This project’s source, ${source.remote.replace(/^github\.com\//, "")}, isn’t linked on this Mac.`;
  return sourceNoticeState(source?.path ? { ...source, path: displayPath(source.path, home) } : source);
}

export function sourceWriteError(message: string, path: string, home: string | null, source?: ProjectSource): string {
  const folder = displayPath(path, home);
  switch (message) {
    case "Source folder refused: not_repository": return `${folder} isn’t the top folder of a Git repository.`;
    case "Source folder refused: overlap": return "The source folder can’t be the Doan folder, inside it, or contain it.";
    case "Source folder refused: protected": return "The source folder can’t be inside Doan’s app data.";
    case "Source folder does not match the requested GitHub repository":
      if (source) return `${folder} has no remote for ${source.remote}. Choose a folder of that repository.`;
  }
  return message;
}

export function sourceProviderNote(provider: Provider | null | undefined, mapped: boolean, permission?: PermissionModeId): string | null {
  if (!mapped) return null;
  if (provider === "grok" && (permission === undefined || permission === "default")) return "Grok Build can read files in the linked source folder by absolute path.";
  if (provider === "copilot" && permission !== "bypass") return "GitHub Copilot may ask for approval when accessing the linked source folder.";
  return null;
}
