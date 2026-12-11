import { FileWarning, FolderCog, FolderX, SquareTerminal, Unlink, type LucideIcon } from "lucide-react";
import type { ProjectSource } from "../main/source";
import type { FolderEntry } from "../main/view";
import type { OpenCanvas } from "./canvasView";
import type { RowAction } from "./homeCards";
import type { SidebarSlot } from "./canvasNotice";
import { canvasStem } from "./canvasTree";
import { displayPath } from "./projectDisplay";
import { repoName } from "./sourcePresentation";
import { DEVICE } from "./windowPlatform";

// Pure; the shell owns timers, focus and inert (PRODUCT §5 items 1 and 3).

// source: a listed root with a source that isn't available on this Mac; only the app blocks it, the CLI does not.
export type ProblemKind = "notFound" | "uninitialized" | "error" | "cliError" | "source";
export type ActionVariant = "prominent" | "subtle" | "ghost";
export interface ProblemAction { name: RowAction; variant: ActionVariant }

// `newer`: kept so a Retry's read shows the same line. A source scene keeps its heading and line, which a `loading`
// entry no longer carries.
export type ShownOverlay = { kind: "problem"; entryKind: ProblemKind; newer?: true; heading?: string; line?: { text: string } } | { kind: "reading" } | null;

export type ProblemOverlayView =
  | { kind: "reading"; label: string }
  | {
    kind: "problem"; entryKind: ProblemKind; newer?: true; icon: LucideIcon; heading: string;
    // `path` is the `displayPath` text the shell draws as a code chip before `text`.
    line: { path?: string; text: string };
    // The first action is the one prominent action.
    actions: ProblemAction[];
    // Absent while `busy`, since the entry is `loading` then; the shell keeps the last text so an open Details block stays
    // filled.
    detail?: string;
    busy: boolean;
  };

const READING_LABEL = "Reading project";

const prominent = (name: RowAction): ProblemAction => ({ name, variant: "prominent" });
const ghost = (name: RowAction): ProblemAction => ({ name, variant: "ghost" });

function isProblem(entry: FolderEntry): entry is FolderEntry & { kind: Exclude<ProblemKind, "source"> } {
  return entry.kind !== "list" && entry.kind !== "loading";
}

export function sourcesUnavailable(entry: FolderEntry): ProjectSource[] {
  return entry.kind === "list" ? (entry.sources ?? []).filter(source => source.state !== "mapped") : [];
}

function sourceScene(name: string, sources: readonly ProjectSource[], home: string | null): Scene {
  const label = (source: ProjectSource) => source.name === undefined ? repoName(source.remote) : `${source.name} (${repoName(source.remote)})`;
  const heading = `${name} needs its source ${sources.length === 1 ? "repository" : "repositories"}`;
  let text: string;
  if (sources.length === 1) {
    const source = sources[0]!, path = source.path ? displayPath(source.path, home) : "";
    text = source.state === "missing" ? `The folder for ${label(source)} isn’t at ${path}. Locate it in Project Settings.`
      : source.state === "mismatch" ? `${path} is a different repository than ${repoName(source.remote)}. Choose its folder in Project Settings.`
      : `${label(source)} isn’t linked on this ${DEVICE}. Link it in Project Settings.`;
  } else if (sources.length > 3) text = `${sources.length} source repositories aren’t available on this ${DEVICE}. Fix them in Project Settings.`;
  else {
    const labels = sources.map(label), list = `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)!}`;
    text = sources.every(source => source.state === "not_mapped") ? `${list} aren’t linked on this ${DEVICE}. Link them in Project Settings.`
      : `${list} aren’t available on this ${DEVICE}. Fix them in Project Settings.`;
  }
  return { icon: Unlink, heading, line: { text }, actions: [prominent("projectSettings")] };
}

interface Scene { icon: LucideIcon; heading: string; line: { path?: string; text: string }; actions: ProblemAction[] }

function scene(kind: Exclude<ProblemKind, "source">, name: string, path: string, home: string | null, newer = false): Scene {
  switch (kind) {
    case "notFound":
      return { icon: FolderX, heading: `${name} is missing`, line: { path: displayPath(path, home), text: "was moved or deleted." }, actions: [prominent("locate"), ghost("remove")] };
    case "uninitialized":
      return { icon: FolderCog, heading: `${name} isn’t set up`, line: { text: "Set it up to use Doan in this folder." }, actions: [prominent("setUp"), ghost("remove")] };
    case "error":
      return { icon: FileWarning, heading: `Doan couldn’t read ${name}’s configuration`, line: { text: newer ? ".doan/config.json is from a newer version of Doan. Update Doan, then retry." : ".doan/config.json has an error. Fix it, then retry." }, actions: [prominent("retry"), { name: "showInFinder", variant: "subtle" }, ghost("details")] };
    case "cliError":
      return { icon: SquareTerminal, heading: `Doan couldn’t read ${name}`, line: { text: "The doan command failed while reading it. Try again." }, actions: [prominent("retry"), ghost("details"), ghost("remove")] };
  }
}

// A `loading` that follows a problem scene keeps that scene with its buttons busy, whatever `slow` says (PRODUCT §5
// item 3 'Problem states').
export function problemView(entry: FolderEntry, name: string, homeDirectory: string | null, state: { slow: boolean; shown: ShownOverlay }): ProblemOverlayView | null {
  if (entry.kind === "list") {
    const sources = sourcesUnavailable(entry);
    return sources.length ? { kind: "problem", entryKind: "source", ...sourceScene(name, sources, homeDirectory), busy: false } : null;
  }
  if (entry.kind === "loading") {
    const { shown } = state;
    if (shown?.kind === "problem") {
      const kind = shown.entryKind;
      if (kind === "source") return { kind: "problem", entryKind: kind, icon: Unlink, heading: shown.heading ?? "", line: shown.line ?? { text: "" }, actions: [prominent("projectSettings")], busy: true };
      return { kind: "problem", entryKind: kind, ...(shown.newer ? { newer: true } : {}), ...scene(kind, name, entry.path, homeDirectory, shown.newer), busy: true };
    }
    return shown?.kind === "reading" || state.slow ? { kind: "reading", label: READING_LABEL } : null;
  }
  return {
    kind: "problem", entryKind: entry.kind, ...(entry.kind === "error" && entry.newer ? { newer: true } : {}), ...scene(entry.kind, name, entry.path, homeDirectory, entry.kind === "error" && entry.newer),
    ...(entry.kind === "error" ? { detail: entry.message } : entry.kind === "cliError" ? { detail: entry.reason } : {}), busy: false,
  };
}

// Shared by the Home composer's send line and the toasts of an Open that could not go through, so every screen names
// the project the same way.
export function projectReadingLine(project: string): string { return `${project} is still being read.`; }
export function projectUnavailableLine(project: string): string { return `${project} isn’t available. Fix it from its menu in the sidebar.`; }

export function workspaceBody(screen: string, root: string | null, open: Pick<OpenCanvas, "folder"> | null): "overview" | "canvas" | null {
  if (screen !== "workspace" || root === null) return null;
  return open !== null && open.folder === root ? "canvas" : "overview";
}

export type RowSlot = { kind: "problem"; icon: LucideIcon; label: string } | { kind: "reading"; label: string } | SidebarSlot;

// A row standing for unreadable canvases (a closed group head or folder, a folded project).
export function unreadableLabel(paths: readonly string[]): string | null {
  if (!paths.length) return null;
  return `Can’t read ${paths.length === 1 ? canvasStem(paths[0]!) : `${paths.length} canvases`}. Run doan check in a terminal.`;
}

// An unreadable canvas's warning: after a permission request or question, before working (PRODUCT §5 item 1). It only
// marks, so a row carrying it acts as without it.
export function warnedSlot(slot: RowSlot | null, label: string | null): RowSlot | null {
  if (slot?.kind === "permission" || label === null) return slot;
  return { kind: "problem", icon: FileWarning, label };
}

// `slow` gates the reading spinner; `unreadable` are the paths of the unreadable canvases the row stands for.
export function sidebarSlot(entry: FolderEntry, name: string, conversationSlot: SidebarSlot | null, slow: boolean, unreadable: readonly string[] = []): RowSlot | null {
  if (conversationSlot?.kind === "permission") return conversationSlot;
  if (isProblem(entry)) {
    const { icon, heading } = scene(entry.kind, name, entry.path, null);
    return { kind: "problem", icon, label: heading };
  }
  const sources = sourcesUnavailable(entry);
  if (sources.length) return { kind: "problem", icon: Unlink, label: sourceScene(name, sources, null).heading };
  const warned = warnedSlot(null, unreadableLabel(unreadable));
  if (warned) return warned;
  if (entry.kind === "loading" && slow) return { kind: "reading", label: `Reading ${name}` };
  return conversationSlot;
}

// A disabled composer falls back to `focusCurrent` in the shell.
export function resolvedFocus(body: "overview" | "canvas"): "composer" | "canvasArea" {
  return body === "overview" ? "composer" : "canvasArea";
}
