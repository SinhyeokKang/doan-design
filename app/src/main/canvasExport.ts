import { randomBytes, randomUUID } from "node:crypto";
import { constants, realpathSync } from "node:fs";
import { lstat, open, rename, rm, stat } from "node:fs/promises";
import { posix } from "node:path";
import type { CliRun } from "./folderState";
import { trashRequest, trashTarget } from "./canvasTrash";
import type { AnchorRequest } from "../renderer/selection";
import type { RenderFailure, RenderResult, RenderTarget } from "./renderWindow";
import type { ExportTarget } from "./prototype/ipc";
import type { WindowKind } from "./senderAllowed";
import type { FolderEntry } from "./view";

// The renderer names a listed row only; main picks the file through the save panel and keeps the path it wrote.

// Only what the renderer's toasts need; the CLI's absolute output path stays in main. `reveal` is valid only for a
// file main itself just wrote; `first` and `largest` are repo-relative as the CLI wrote them.
export type ExportReply =
  | { kind: "cancelled" }
  | { kind: "exported"; external: number; linkedFrames?: number; reveal: string }
  | { kind: "failed"; reason: "refused"; count: number; first: string }
  | { kind: "failed"; reason: "tooLarge"; largest: string | null }
  | { kind: "failed"; reason: "unreadable" | "insideDoan" | "failed" | "notFound" | "notMarked" }
  | { kind: "refused"; reason: "notListed" | "exporting" | "changed" };
export type ExportOutcome = Exclude<ExportReply, { kind: "cancelled" | "refused" | "exported" }> | { kind: "exported"; external: number; linkedFrames?: number };

export const EXPORT_REFUSED: ExportReply = { kind: "refused", reason: "notListed" };

// The board context menu's exports, main window only. Show in Finder for their `exported` replies is canvas:revealExport.
export const BOARD_EXPORT_CHANNELS = {
  webp: "board:exportWebp",
  prototype: "board:exportPrototype",
  // To the main window once the person chose a file and the render or CLI run starts (BoardExportRunning).
  running: "board:exportRunning",
} as const;

export { WEBP_SIDE_LIMIT } from "./renderRect";

// Export as WebP…: the selection's anchor as the renderer sends it to re-find the selection after a reload. Main finds
// the target in a freshly loaded canvas in the same order: a unique data-doan-id, the selector, the frame id. `tag`
// (the element's tag name) only names the file when the anchor has no frame or data-doan-id.
export interface WebpExportRequest { root: string; path: string; anchor: AnchorRequest; tag?: string }
export type WebpExportReply =
  | { kind: "cancelled" }
  | { kind: "exported"; reveal: string }
  // notFound: no target in the freshly loaded canvas; empty: zero width or height; tooLarge: a side over WEBP_SIDE_LIMIT;
  // renderFailed: load failure, time-out or no measurement; busy: another WebP render runs; failed: the file write.
  | { kind: "failed"; reason: "notFound" | "empty" | "tooLarge" | "renderFailed" | "busy" | "insideDoan" | "failed" }
  | { kind: "refused"; reason: "notListed" | "exporting" };

// Export prototype… on the board: the prototype window's CLI run for a frame of the shown canvas. Replies as ExportReply.
export interface BoardPrototypeRequest { root: string; path: string; frame: string }

export interface BoardExportRunning { root: string; path: string; kind: "webp" | "prototype" }

// The save panel's suggested name: the file stem, never the canvas `<title>` (the viewer and sidebar use the stem).
export function exportName(path: string): string {
  const name = posix.basename(path);
  const stem = name.toLowerCase().endsWith(".html") ? name.slice(0, -".html".length) : name;
  return `${stem || name}.html`;
}

// The prototype window's suggested name, `<canvas stem>-<frame id>.html`. A frame ID may hold characters a file name
// cannot (`/`) or that Finder shows as `/` (`:`), and control characters; each becomes a hyphen.
export function prototypeExportName(path: string, frame: string): string {
  const stem = exportName(path).slice(0, -".html".length);
  const name = posix.basename(path).toLowerCase() === ".html" ? frame : `${stem}-${frame}`;
  return `${name.replace(/[/:\u0000-\u001f\u007f]/g, "-")}.html`;
}

// Export as WebP…'s suggested name, `<canvas stem>-<name>.webp`: the frame id, else the data-doan-id, else the tag, the
// first that is not empty; the stem alone when none is. Characters as in prototypeExportName.
export function webpExportName(path: string, target: { frame?: string | undefined; doanId?: string | undefined; tag?: string | undefined }): string {
  const stem = exportName(path).slice(0, -".html".length);
  const id = [target.frame, target.doanId, target.tag].find(name => name !== undefined && name !== "");
  const name = id === undefined ? stem : posix.basename(path).toLowerCase() === ".html" ? id : `${stem}-${id}`;
  return `${name.replace(/[/:\u0000-\u001f\u007f]/g, "-")}.webp`;
}

// The CLI lists items one per line as `- <item>: <detail>`, the detail never containing ": " (contract with
// `cli/internal/cli/export.go`). Other lines are prose.
function listed(message: string): string[] {
  return message.split("\n").filter(line => line.startsWith("- ")).map(line => {
    const item = line.slice(2), cut = item.lastIndexOf(": ");
    return cut > 0 ? item.slice(0, cut) : item;
  });
}

// Case-insensitive: on a case-insensitive disk `.DOAN` is the same directory.
const hasDoan = (dir: string) => dir.split("/").some(segment => segment.toLowerCase() === ".doan");
// As the CLI judges it (`UnderDoan`, cli/internal/export/target.go): by the output's folder as spelled or where it
// really leads, and by the spelling alone when it cannot be resolved.
function insideDoan(output: string): boolean {
  const dir = posix.dirname(output);
  if (hasDoan(dir)) return true;
  try { return hasDoan(realpathSync.native(dir)); } catch { return false; }
}

// `prototype`: the run had `--prototype`, so only a result that says so is the file asked for. A `linkedFrames` that is
// not a count reads as none: the file is written either way.
export function interpretExport(run: CliRun, output: string, prototype = false): ExportOutcome {
  let value: unknown;
  try { value = JSON.parse(run.stdout); } catch { return { kind: "failed", reason: "failed" }; }
  if (typeof value !== "object" || value === null || Reflect.get(value, "v") !== 1) return { kind: "failed", reason: "failed" };
  if (Reflect.get(value, "ok") === true && run.exitCode === 0) {
    const result: unknown = Reflect.get(value, "result");
    const external: unknown = typeof result === "object" && result !== null ? Reflect.get(result, "external") : undefined;
    const count = Array.isArray(external) ? external.filter(url => typeof url === "string").length : 0;
    if (!prototype) return { kind: "exported", external: count };
    if (typeof result !== "object" || result === null || Reflect.get(result, "prototype") !== true) return { kind: "failed", reason: "failed" };
    const linked: unknown = Reflect.get(result, "linkedFrames");
    return { kind: "exported", external: count, linkedFrames: Number.isSafeInteger(linked) && (linked as number) >= 0 ? linked as number : 0 };
  }
  const error: unknown = Reflect.get(value, "error");
  const code: unknown = typeof error === "object" && error !== null ? Reflect.get(error, "code") : undefined;
  const message: unknown = typeof error === "object" && error !== null ? Reflect.get(error, "message") : undefined;
  const lines = typeof message === "string" ? listed(message) : [];
  switch (code) {
    case "export_refused": return lines[0] === undefined ? { kind: "failed", reason: "unreadable" } : { kind: "failed", reason: "refused", count: lines.length, first: lines[0] };
    case "frame_not_found": return { kind: "failed", reason: "notFound" };
    case "not_prototype": return { kind: "failed", reason: "notMarked" };
    case "export_too_large": return { kind: "failed", reason: "tooLarge", largest: lines[0] ?? null };
    // The CLI refuses an output under `.doan` as a usage error; any other usage error is the app's own fault.
    case "usage_error": return insideDoan(output) ? { kind: "failed", reason: "insideDoan" } : { kind: "failed", reason: "failed" };
    default: return { kind: "failed", reason: "failed" };
  }
}

export interface CanvasExportDeps {
  entries(): readonly FolderEntry[];
  // The save panel with `name` as its default file name; null when the person cancelled.
  choose(name: string): Promise<string | null>;
  // The person chose a file and the CLI is about to run: the window starts its progress toast and disables the item.
  // Never sent for a cancelled panel or a refused request.
  running(root: string, path: string): void;
  run(root: string, path: string, output: string): Promise<CliRun>;
  reveal(path: string): void;
}

export interface CanvasExport {
  export(value: unknown): Promise<ExportReply>;
  reveal(value: unknown): void;
}

// A frame of a listed canvas row, for the prototype window's Export (prototype/ipc.ts).
export type { ExportTarget };

// Show in Finder ids of recent exports; an older toast's button does nothing.
const REVEAL_LIMIT = 16;

type Refusal = Extract<ExportReply, { kind: "refused" }>;
type FlowReply = { kind: "cancelled" } | { kind: "refused"; reason: "exporting" } | { kind: "failed"; reason: "failed" };

// The flow every export shares: a lock held from the request through the panel and the run, then the Show in Finder id
// of a written file. `attempt` calls `running` right before its run and `wrote` for the file it wrote. Each instance
// has its own lock and ids.
function exportFlow(choose: (name: string) => Promise<string | null>, reveal: (path: string) => void) {
  const exporting = new Set<string>();
  const written = new Map<string, string>();
  return {
    async start<R>(lock: string, name: string, running: () => void, attempt: (output: string, wrote: () => string, running: () => void) => Promise<R>): Promise<R | FlowReply> {
      if (exporting.has(lock)) return { kind: "refused", reason: "exporting" };
      exporting.add(lock);
      try {
        const output = await choose(name);
        if (output === null) return { kind: "cancelled" };
        return await attempt(output, () => {
          const id = randomUUID();
          written.set(id, output);
          for (const old of written.keys()) if (written.size > REVEAL_LIMIT) written.delete(old);
          return id;
        }, running);
      } catch {
        return { kind: "failed", reason: "failed" };
      } finally {
        exporting.delete(lock);
      }
    },
    reveal(value: unknown) {
      const path = typeof value === "string" ? written.get(value) : undefined;
      if (path !== undefined) reveal(path);
    },
  };
}

// The CLI's outcome with the Show in Finder id of the file it wrote.
const revealed = (outcome: ExportOutcome, wrote: () => string): ExportReply => (outcome.kind === "exported" ? { ...outcome, reveal: wrote() } : outcome);

export function createCanvasExport(deps: CanvasExportDeps): CanvasExport {
  const flow = exportFlow(deps.choose, deps.reveal);
  return {
    async export(value) {
      // Move to Trash's checks: a registered root whose list holds this exact canvas path.
      const request = trashRequest(value);
      if (request === null) return EXPORT_REFUSED;
      const target = trashTarget(deps.entries(), request);
      if ("kind" in target) return EXPORT_REFUSED;
      // Held per root and path.
      return flow.start(`${target.root}\n${target.path}`, exportName(target.path), () => deps.running(target.root, target.path),
        async (output, wrote, running) => { running(); return revealed(interpretExport(await deps.run(target.root, target.path, output), output), wrote); });
    },
    reveal: flow.reveal,
  };
}

export interface PrototypeExportDeps {
  // The clicked target if it is still the one playing (controller.exportTarget), else main's refusal.
  target(kind: WindowKind, value: unknown): ExportTarget | Refusal;
  // The save panel, a sheet of the prototype window; null when cancelled or the window is gone.
  choose(name: string): Promise<string | null>;
  running(target: ExportTarget): void;
  run(target: ExportTarget, output: string): Promise<CliRun>;
  reveal(path: string): void;
}

export interface PrototypeExport {
  export(kind: WindowKind, value: unknown): Promise<ExportReply>;
  reveal(value: unknown): void;
}

// The prototype window's Export: one export at a time for the window, whatever frame it plays meanwhile. Nothing here
// waits on the window, so one closed mid-run still gets its file written.
export function createPrototypeExport(deps: PrototypeExportDeps): PrototypeExport {
  const flow = exportFlow(deps.choose, deps.reveal);
  return {
    async export(kind, value) {
      const target = deps.target(kind, value);
      if ("kind" in target) return target;
      return flow.start("window", prototypeExportName(target.path, target.frame), () => deps.running(target),
        async (output, wrote, running) => { running(); return revealed(interpretExport(await deps.run(target, output), output, true), wrote); });
    },
    reveal: flow.reveal,
  };
}

export interface BoardExportDeps {
  entries(): readonly FolderEntry[];
  // The save panel, a sheet of the main window, with `name` as its default file name; null when cancelled.
  choose(name: string, kind: BoardExportRunning["kind"]): Promise<string | null>;
  running(running: BoardExportRunning): void;
  render(root: string, path: string, target: RenderTarget): Promise<RenderResult>;
  run(root: string, path: string, frame: string, output: string): Promise<CliRun>;
  reveal(path: string): void;
}

export interface BoardExport {
  webp(value: unknown): Promise<WebpExportReply>;
  prototype(value: unknown): Promise<ExportReply>;
  reveal(value: unknown): void;
}

// Request strings come from the renderer; the selector and ids came from the canvas.
const MAX_REQUEST_STRING = 4096;
const TAG = /^[a-z][a-z0-9-]{0,63}$/i;
const requestString = (value: unknown, empty = true): value is string => typeof value === "string" && value.length <= MAX_REQUEST_STRING && (empty || value !== "");

function anchorOf(value: unknown): AnchorRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const anchor: AnchorRequest = {};
  for (const key of ["frame", "doanId", "selector"] as const) {
    const field: unknown = Reflect.get(value, key);
    if (field === undefined) continue;
    if (!requestString(field)) return null;
    anchor[key] = field;
  }
  return Object.keys(anchor).length > 0 ? anchor : null;
}

const RENDER_REASON: Record<RenderFailure, Extract<WebpExportReply, { kind: "failed" }>["reason"]> = {
  target_not_found: "notFound", target_empty: "empty", target_too_large: "tooLarge", render_failed: "renderFailed", busy: "busy",
  // Gone from the list after the request was checked.
  canvas_not_found: "failed",
};

// The temporary name beside the chosen file, as the CLI names its own (export.go exportTempPrefix), within 255 bytes.
function tempName(name: string): string {
  let kept = name;
  while (Buffer.byteLength(kept) > 255 - ".".length - ".doan-".length - 12) kept = Array.from(kept).slice(0, -1).join("");
  return `.${kept}.doan-${randomBytes(6).toString("hex")}`;
}

// The app's only write of a file: one the person chose in its own panel, written as the CLI writes an export
// (export.go writeExportWith). The folder is checked now; the returned write goes only into that same folder, through a
// new temporary file renamed over the chosen name, so a failure keeps the old file and a link at that name is replaced,
// never written through.
async function chosenFile(output: string): Promise<(bytes: Uint8Array) => Promise<void>> {
  const dir = posix.dirname(output);
  const checked = await stat(dir);
  if (!checked.isDirectory()) throw new Error("not a folder");
  const same = async () => {
    const now = await stat(dir);
    if (now.dev !== checked.dev || now.ino !== checked.ino) throw new Error("the folder changed");
  };
  return async bytes => {
    await same();
    if ((await lstat(output).catch(() => null))?.isDirectory()) throw new Error("a folder has the chosen name");
    const temp = posix.join(dir, tempName(posix.basename(output)));
    // O_EXCL and O_NOFOLLOW: never write through something already at the temporary name.
    const file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
    try {
      try { await file.writeFile(bytes); } finally { await file.close(); }
      await same();
      await rename(temp, output);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  };
}

// The board context menu's exports: one export per canvas at a time across both, and Show in Finder ids of their own.
// The app writes only the file the person chose in its own panel.
export function createBoardExport(deps: BoardExportDeps): BoardExport {
  // Only Export as WebP… suggests a .webp name.
  const flow = exportFlow(name => deps.choose(name, name.endsWith(".webp") ? "webp" : "prototype"), deps.reveal);
  const listed = (value: unknown) => {
    const request = trashRequest(value);
    const target = request === null ? null : trashTarget(deps.entries(), request);
    return target === null || "kind" in target ? null : target;
  };
  const start = <R>(kind: BoardExportRunning["kind"], root: string, path: string, name: string, attempt: (output: string, wrote: () => string, running: () => void) => Promise<R>) =>
    flow.start(`${root}\n${path}`, name, () => deps.running({ root, path, kind }), attempt);
  return {
    async webp(value) {
      const target = listed(value);
      const anchor = typeof value === "object" && value !== null ? anchorOf(Reflect.get(value, "anchor")) : null;
      const tag: unknown = typeof value === "object" && value !== null ? Reflect.get(value, "tag") : undefined;
      if (target === null || anchor === null || (tag !== undefined && (typeof tag !== "string" || !TAG.test(tag)))) return { kind: "refused", reason: "notListed" };
      const name = webpExportName(target.path, { frame: anchor.frame, doanId: anchor.doanId, tag });
      return start("webp", target.root, target.path, name, async (output, wrote, running): Promise<WebpExportReply> => {
        if (insideDoan(output)) return { kind: "failed", reason: "insideDoan" };
        const write = await chosenFile(output);
        running();
        const result = await deps.render(target.root, target.path, { anchor });
        if (!result.ok) return { kind: "failed", reason: RENDER_REASON[result.code] };
        await write(result.webp);
        return { kind: "exported", reveal: wrote() };
      });
    },
    async prototype(value) {
      const target = listed(value);
      const frame: unknown = typeof value === "object" && value !== null ? Reflect.get(value, "frame") : undefined;
      if (target === null || !requestString(frame, false)) return EXPORT_REFUSED;
      return start("prototype", target.root, target.path, prototypeExportName(target.path, frame),
        async (output, wrote, running) => { running(); return revealed(interpretExport(await deps.run(target.root, target.path, frame, output), output, true), wrote); });
    },
    reveal: flow.reveal,
  };
}
