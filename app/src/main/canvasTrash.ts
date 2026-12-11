import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { createFingerprints } from "./seenFingerprint";
import { lstat, realpath } from "node:fs/promises";
import { join, relative, isAbsolute, sep } from "node:path";
import { canvasKind } from "../formats/canvasPath";
import type { ConversationSummary } from "./conversation/summary";
import { sameCanvas } from "./conversation/sessions";
import type { Canvas } from "./conversation/types";
import type { FolderEntry } from "./view";
import type { WorkItem } from "./workState";

// The renderer's root and path are only keys into main's own folder list (ARCHITECTURE §7 'Main boundary'); every file
// touched is the listed row's path under the registered root.

export interface TrashRequest { root: string; path: string }
export interface TrashTarget { root: string; path: string; id?: string }
export type TrashRefusal = "busy" | "notListed" | "notFile" | "failed";
export interface TrashRefused { kind: "refused"; reason: TrashRefusal }
export type TrashPlanReply = { kind: "ready" } | TrashRefused;
export type TrashReply = { kind: "trashed" } | TrashRefused;

const refused = (reason: TrashRefusal): TrashRefused => ({ kind: "refused", reason });
export const TRASH_REFUSED: TrashRefused = refused("notListed");

export function trashRequest(value: unknown): TrashRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const root: unknown = Reflect.get(value, "root"), path: unknown = Reflect.get(value, "path");
  return typeof root === "string" && typeof path === "string" ? { root, path } : null;
}

// Checks 1 and 2: a registered root whose list holds this exact path as a canvas. Only the canvas file moves; no other
// file under `.doan/` goes with it, even one named after the canvas id.
export function trashTarget(entries: readonly FolderEntry[], request: TrashRequest): TrashTarget | TrashRefused {
  const entry = entries.find(candidate => candidate.path === request.root);
  if (entry?.kind !== "list") return refused("notListed");
  const row = entry.canvases.find(candidate => candidate.path === request.path);
  if (row === undefined || canvasKind(row.path) === null) return refused("notListed");
  const id = row.id || undefined;
  return { root: entry.path, path: row.path, ...(id ? { id } : {}) };
}

// Check 5, main's grounds over this root only (worktrees share ids and paths). A project conversation's drawing or a
// handoff's target is deliberately not held (ARCHITECTURE §7 'Canvas row menu IPC').
export function trashBusy(
  target: Pick<TrashTarget, "root" | "path" | "id">,
  conversations: readonly ConversationSummary[],
  work: readonly WorkItem[],
  starting: readonly Canvas[] = [],
): boolean {
  const canvas: Canvas = target.id ? { path: target.path, id: target.id } : { path: target.path };
  if (starting.some(start => sameCanvas(start, canvas))) return true;
  // Running, waiting for an answer or `working`: the renderer's trashBlock reads the same set, so an enabled item is not
  // refused as busy for a conversation state alone. Every conversation of the canvas counts.
  if (conversations.some(c => c.canvas !== undefined && sameCanvas(c.canvas, canvas) && (c.working || c.phase !== "ended"))) return true;
  return work.some(item => item.root === target.root && item.path === target.path);
}

const code = (error: unknown): unknown => typeof error === "object" && error !== null ? Reflect.get(error, "code") : undefined;

// Checks 3 and 4 on the disk now: no symlinked segment, a regular file inside the root (ARCHITECTURE §7 'Canvas row
// menu IPC'). The check-then-trashItem gap is accepted for one person-confirmed action.
export async function checkCanvasFile(root: string, path: string): Promise<"ok" | TrashRefusal> {
  const segments = path.split("/");
  try {
    for (let i = 1; i <= segments.length; i++) {
      const info = await lstat(join(root, ...segments.slice(0, i)));
      if (info.isSymbolicLink()) return "notFile";
      if (i < segments.length ? !info.isDirectory() : !info.isFile()) return "notFile";
    }
    const [realRoot, realCanvas] = await Promise.all([realpath(root), realpath(join(root, path))]);
    const inside = relative(realRoot, realCanvas);
    return inside !== "" && !isAbsolute(inside) && inside.split(sep)[0] !== ".." ? "ok" : "notFile";
  } catch (error) {
    return code(error) === "ENOENT" || code(error) === "ENOTDIR" ? "notListed" : "failed";
  }
}

export interface CanvasTrashDeps {
  entries(): readonly FolderEntry[];
  // Check 5 for the listed row; it may throw (an unreadable conversation index), which refuses as failed.
  busy(target: TrashTarget): boolean;
  trashItem(path: string): Promise<void>;
  // The canvas went: what it leaves behind goes with it (its starts a quit stopped, drafts.ts discardCanvasStarts).
  trashed(root: string, canvas: Canvas): void;
}

export type InspectedTrashReply = TrashReply | { kind: "changed" };
export interface CanvasTrash {
  inspect(value: unknown): Promise<({ kind: "ready"; expectedState: string }) | TrashRefused>;
  trashInspected(value: unknown, expectedState: string): Promise<InspectedTrashReply>;
  plan(value: unknown): Promise<TrashPlanReply>;
  trash(value: unknown): Promise<TrashReply>;
}

// Owns listed-canvas Trash admission, final file checks and successful removal cleanup.
export function createCanvasTrash(deps: CanvasTrashDeps): CanvasTrash {
  // A second request for a row still being moved is refused; the dialog closes on confirm, so only a race reaches it.
  const moving = new Set<string>();
  const fingerprints = createFingerprints();
  // File identity and content are both preconditions; equal bytes in a replacement file still count as a change.
  const stamp = (info: { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }): string => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
  // Pins file identity and bytes to the listed canvas state used by a later Trash request.
  const inspected = async (target: TrashTarget): Promise<{ state: string; stamp: string } | null> => {
    try {
      const before = stamp(await lstat(join(target.root, target.path), { bigint: true }));
      const hash = await fingerprints.of(target.root, target.path);
      const after = stamp(await lstat(join(target.root, target.path), { bigint: true }));
      if (!hash || before !== after) return null;
      return { state: createHash("sha256").update(JSON.stringify([target, after, hash.raw])).digest("hex"), stamp: after };
    } catch { return null; }
  };

  // Checks 1 to 5 in order, every time: the plan and the move each read the list and the disk again.
  async function checked(value: unknown): Promise<TrashTarget | TrashRefused> {
    const request = trashRequest(value);
    if (request === null) return refused("notListed");
    const target = trashTarget(deps.entries(), request);
    if ("kind" in target) return target;
    const file = await checkCanvasFile(target.root, target.path);
    if (file !== "ok") return refused(file);
    try {
      if (deps.busy(target)) return refused("busy");
    } catch {
      return refused("failed");
    }
    return target;
  }

  // Both single and inspected requests share the same final file/busy checks and cleanup path.
  function move(value: unknown): Promise<TrashReply>;
  function move(value: unknown, expectedState: string): Promise<InspectedTrashReply>;
  async function move(value: unknown, expectedState?: string): Promise<InspectedTrashReply> {
    const request = trashRequest(value);
    if (request === null) return refused("notListed");
    const key = `${request.root}\n${request.path}`;
    if (moving.has(key)) return refused("failed");
    moving.add(key);
    try {
      let target = await checked(request);
      if ("kind" in target) return target;
      if (expectedState !== undefined) {
        const proof = await inspected(target);
        if (!proof || proof.state !== expectedState) return { kind: "changed" };
        const final = await checked(request);
        if ("kind" in final) return final;
        const current = trashTarget(deps.entries(), request);
        if ("kind" in current) return current;
        // No awaited check separates this last identity/busy check from starting the native Trash operation.
        if (JSON.stringify(current) !== JSON.stringify(target) || stamp(lstatSync(join(target.root, target.path), { bigint: true })) !== proof.stamp) return { kind: "changed" };
        if (deps.busy(current)) return refused("busy");
        target = current;
      }
      try { await deps.trashItem(join(target.root, target.path)); }
      catch { return refused("failed"); }
      const listed = deps.entries().find(entry => entry.path === target.root);
      const shared = target.id !== undefined && listed?.kind === "list" && listed.canvases.some(row => row.id === target.id && row.path !== target.path);
      deps.trashed(target.root, { path: target.path, ...(target.id !== undefined && !shared ? { id: target.id } : {}) });
      return { kind: "trashed" };
    } catch { return refused("failed"); }
    finally { moving.delete(key); }
  }
  return {
    async plan(value) {
      const target = await checked(value);
      return "kind" in target ? target : { kind: "ready" };
    },
    // Returns a proof only for a currently safe, idle listed canvas file.
    async inspect(value) {
      const target = await checked(value);
      if ("kind" in target) return target;
      const proof = await inspected(target);
      return proof ? { kind: "ready", expectedState: proof.state } : refused("failed");
    },
    // Executes the single-target path with its final safety and busy checks.
    trash: value => move(value),
    // Executes only the inspected file version after repeating the shared final checks.
    trashInspected: (value, expectedState) => move(value, expectedState),
  };
}
