import { randomBytes } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { PROJECT_IMAGE_NAME, type ProjectImage } from "./projectImage";
import type { FolderEntry } from "./view";

const VERSION = 1;
const REASONS: readonly unknown[] = ["mainEmpty", "mainMissing", "mainNotSetUp"];

// `<userData>/project-images.json`: the project image state each stored folder last went out with, so a folder still
// loading at launch draws its tile at once instead of waiting for its first `doan ls`.
export interface ProjectImageMemory {
  // The state remembered from the last run for a stored folder.
  get(path: string): ProjectImage | undefined;
  // Every published folder list; the file is rewritten only when what it holds changed.
  save(entries: readonly FolderEntry[]): void;
}

export function projectImageMemoryFile(foldersFile: string): string {
  return join(dirname(foldersFile), "project-images.json");
}

// Synchronous temp-and-rename: the file is small, and a synchronous write cannot land after a later one.
function writeAtomic(file: string, text: string): void {
  const temp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

// An entry Doan would never have written reads as nothing remembered; the path is derived again from the root.
function readImage(value: unknown): ProjectImage | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const keys = Object.keys(value);
  const field = (name: string): unknown => Reflect.get(value, name);
  if (field("kind") === "available") {
    const root = field("root"), hash = field("hash");
    if (typeof root !== "string" || !isAbsolute(root) || keys.some(key => !["kind", "root", "path", "hash"].includes(key))) return undefined;
    if (field("path") !== join(root, ".doan", PROJECT_IMAGE_NAME)) return undefined;
    if (hash !== undefined && (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash))) return undefined;
    return { kind: "available", root, path: join(root, ".doan", PROJECT_IMAGE_NAME), ...(hash === undefined ? {} : { hash }) };
  }
  if (field("kind") === "unavailable") {
    const reason = field("reason"), main = field("main");
    if (!REASONS.includes(reason) || keys.some(key => !["kind", "reason", "main"].includes(key))) return undefined;
    if (main !== undefined && (typeof main !== "string" || !isAbsolute(main))) return undefined;
    return { kind: "unavailable", reason: reason as Extract<ProjectImage, { kind: "unavailable" }>["reason"], ...(main === undefined ? {} : { main }) };
  }
  return undefined;
}

function text(folders: Map<string, ProjectImage>): string {
  // Sorted, so a new folder order alone rewrites nothing.
  return `${JSON.stringify({ v: VERSION, folders: Object.fromEntries([...folders].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) })}\n`;
}

// stored: the folders folders.json lists; a remembered folder no longer stored is dropped. A missing or unreadable file
// starts empty and the next save replaces it; a later Doan's file (`v` above 1) is neither read nor written this run.
export function openProjectImageMemory(file: string, stored: readonly string[], write: (file: string, text: string) => void = writeAtomic): ProjectImageMemory {
  const remembered = new Map<string, ProjectImage>();
  let writable = true;
  let last: string | null = null;
  let raw: string | undefined;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) console.error("doan: project image memory unreadable", error);
  }
  if (raw !== undefined) {
    try {
      const parsed: unknown = JSON.parse(raw);
      const v: unknown = typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "v") : undefined;
      const folders: unknown = typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "folders") : undefined;
      if (typeof v === "number" && v > VERSION) writable = false;
      else if (v !== VERSION || typeof folders !== "object" || folders === null || Array.isArray(folders)) throw new Error("not a project image memory");
      else {
        last = raw;
        for (const [path, value] of Object.entries(folders)) {
          const image = readImage(value);
          if (image && stored.includes(path)) remembered.set(path, image);
        }
      }
    } catch (error) {
      console.error("doan: project image memory unreadable", error);
    }
  }
  return {
    get: path => remembered.get(path),
    save(entries) {
      if (!writable) return;
      const next = text(new Map(entries.flatMap(entry => entry.projectImage ? [[entry.path, entry.projectImage] as const] : [])));
      if (next === last) return;
      try {
        write(file, next);
        last = next;
      } catch (error) {
        console.error("doan: project image memory not saved", error);
      }
    },
  };
}
