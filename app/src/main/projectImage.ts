import { createHash } from "node:crypto";
import { lstatSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { gitDirs } from "./onboarding/gitConfig";
import { readRegularFileNoFollowSync } from "./regularFile";
import { homeOrAbove } from "./storage";
import type { GitInfo } from "./view";

// The project image: one 256×256 PNG the CLI writes (`doan config --thumbnail`) under the thumbnail root's `.doan/`.
// Main only reads it; it is never served.
export const PROJECT_IMAGE_NAME = "thumbnail.png";
// The stored file's cap, not the source image's (20 MiB, 8192 px): the CLI always writes 256 px.
export const PROJECT_IMAGE_MAX_BYTES = 1024 * 1024;
export const PROJECT_IMAGE_MAX_SIDE = 1024;
// The CLI's atomic write goes through `.thumbnail-<random>.tmp` beside the file.
export const PROJECT_IMAGE_TEMP = /^\.thumbnail-.+\.tmp$/;

export function isProjectImageName(name: string): boolean {
  return name === PROJECT_IMAGE_NAME || PROJECT_IMAGE_TEMP.test(name);
}

// Why a project has no shared thumbnail root: Git names no main checkout (a bare repository, unreadable metadata); the
// main checkout was deleted or moved; or it has no `.doan/config.json` at this root's place in the repository.
export type ThumbnailUnavailable = "mainEmpty" | "mainMissing" | "mainNotSetUp";

// The facts the root is resolved from, as the CLI's `thumbnail.RootFacts`. git is false only for a folder in no Git
// repository; main is the main checkout's path at the root's place, whether or not that path exists; mainExists says
// the main checkout itself exists, mainSetUp that main holds a Doan config.
export interface RootFacts { root: string; git: boolean; main?: string; mainExists: boolean; mainSetUp: boolean }

// Whose `.doan/thumbnail.png` a folder shows: the same case table as the CLI's `thumbnail.ResolveRoot`.
export type ThumbnailRoot =
  | { kind: "root"; root: string }
  // main: the main checkout's path the message names, when it can be told.
  | { kind: "unavailable"; reason: ThumbnailUnavailable; main?: string };

export function resolveRoot(facts: RootFacts): ThumbnailRoot {
  const main = facts.main ? { main: facts.main } : {};
  if (!facts.git) return { kind: "root", root: facts.root };
  if (!facts.main) return { kind: "unavailable", reason: "mainEmpty" };
  if (!facts.mainExists) return { kind: "unavailable", reason: "mainMissing", ...main };
  if (!facts.mainSetUp) return { kind: "unavailable", reason: "mainNotSetUp", ...main };
  return { kind: "root", root: facts.main };
}

// The facts but mainSetUp, from a folder's listing, as the CLI's `thumbnail.FindRoot` (ARCHITECTURE §12 'Project image').
// checkout: the main checkout itself, when it existed at the listing, so a later republish can tell it was deleted.
export type ListingFacts = Omit<RootFacts, "mainSetUp"> & { checkout?: string };

export function listingFacts(root: string, git: GitInfo | undefined, storageReason: string | undefined): ListingFacts {
  if (storageReason === "not_git") return { root, git: false, mainExists: false };
  if (git) {
    const checkout = dirname(git.common);
    if (sameDirectory(join(checkout, ".git"), git.common)) return { root, git: true, main: join(checkout, ...(git.rel ?? ".").split("/")), mainExists: true, checkout };
    const tree = git.rel === undefined || git.rel === "." ? root : resolve(root, ...git.rel.split("/").map(() => ".."));
    if (ownGitdir(tree, git.common)) return { root, git: true, main: root, mainExists: true, checkout: tree };
    return { root, git: true, mainExists: false };
  }
  const main = brokenWorktreeMain(root);
  return { root, git: true, mainExists: false, ...(main === undefined ? {} : { main }) };
}

// A checkout whose gitdir is the common directory (a submodule, a --separate-git-dir checkout) is its own main checkout.
function ownGitdir(tree: string, common: string): boolean {
  const dirs = gitDirs(tree);
  return "gitDir" in dirs && dirs.gitDir === dirs.commonDir && sameDirectory(dirs.gitDir, common);
}

// The same facts read from the Git metadata on disk, for a folder `doan ls` gave no git info (a problem row): the nearest
// `.git` at or above it, none at or above home (as the CLI); null when the folder is not a directory.
export function diskFacts(root: string, home: string): ListingFacts | null {
  try {
    if (!statSync(root).isDirectory()) return null;
  } catch {
    return null;
  }
  for (let tree = root; !homeOrAbove(tree, home); tree = dirname(tree)) {
    try {
      lstatSync(join(tree, ".git"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { root, git: true, mainExists: false };
      if (dirname(tree) === tree) break;
      continue;
    }
    const dirs = gitDirs(tree);
    // A linked worktree whose gitdir is gone: where its main checkout was (brokenWorktreeMain).
    if (!("gitDir" in dirs) || !directoryAt(dirs.gitDir)) return listingFacts(root, undefined, undefined);
    const rel = relative(tree, root).split(sep).join("/") || ".";
    return listingFacts(root, { common: dirs.commonDir, rel, worktrees: [] }, undefined);
  }
  return listingFacts(root, undefined, "not_git");
}

// Facts that resolve to a thumbnail root already known (a remembered one, projectImageMemory.ts) as it is.
export function knownRootFacts(root: string): ListingFacts {
  return { root, git: false, mainExists: false };
}

function directoryAt(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

// The folder whose `.doan/` is watched: the folder itself outside Git, the main checkout's path when it exists, else none.
export function thumbnailCandidate(facts: ListingFacts): string | null {
  if (!facts.git) return facts.root;
  return facts.mainExists && facts.main ? facts.main : null;
}

function sameDirectory(a: string, b: string): boolean {
  try {
    const left = statSync(a), right = statSync(b);
    return left.isDirectory() && left.dev === right.dev && left.ino === right.ino;
  } catch {
    return false;
  }
}

// Where a linked worktree's main checkout was, when the worktree's `.git` file links to a gitdir that no longer exists
// (`<main>/.git/worktrees/<name>`) and that main checkout is gone too.
function brokenWorktreeMain(root: string): string | undefined {
  for (let tree = root; ; tree = dirname(tree)) {
    const marker = join(tree, ".git");
    let size: number;
    try {
      const stat = lstatSync(marker);
      if (!stat.isFile()) return undefined;
      size = stat.size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(tree) === tree) return undefined;
      continue;
    }
    if (size > 4096) return undefined;
    let target: string;
    try {
      const text = readRegularFileNoFollowSync(marker, 4096).toString("utf8").trim();
      if (!text.startsWith("gitdir:")) return undefined;
      target = text.slice("gitdir:".length).trim();
    } catch {
      return undefined;
    }
    if (!isAbsolute(target)) target = join(tree, target);
    try {
      statSync(target);
      return undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return undefined;
    }
    const worktrees = dirname(normalize(target));
    const common = dirname(worktrees);
    if (basename(worktrees) !== "worktrees" || basename(common) !== ".git") return undefined;
    // A pruned link whose main checkout still exists is unreadable metadata (mainEmpty), not a missing main checkout.
    try {
      lstatSync(dirname(common));
      return undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return undefined;
    }
    return join(dirname(common), relative(tree, root));
  }
}

// What the folder list carries for the renderer: whether the image can be shown or changed, and the hash of the file
// so every surface keys one Blob URL by it. hash is absent when there is no valid file.
export type ProjectImage =
  // root: the thumbnail root (shared by the project's worktrees); path: the file's absolute path, for the tooltip.
  | { kind: "available"; root: string; path: string; hash?: string }
  | { kind: "unavailable"; reason: ThumbnailUnavailable; main?: string };

export function projectImage(resolved: ThumbnailRoot, hash: string | null): ProjectImage {
  if (resolved.kind === "unavailable") return resolved;
  return { kind: "available", root: resolved.root, path: join(resolved.root, ".doan", PROJECT_IMAGE_NAME), ...(hash === null ? {} : { hash }) };
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// A PNG whose first chunk is a 13-byte IHDR with both sides 1..1024, within 1 MiB; nothing is decoded here (the
// renderer's <img> decodes).
export function checkProjectImage(bytes: Uint8Array): boolean {
  if (bytes.length < 24 || bytes.length > PROJECT_IMAGE_MAX_BYTES) return false;
  if (!PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return false;
  const width = view.getUint32(16), height = view.getUint32(20);
  return width >= 1 && height >= 1 && width <= PROJECT_IMAGE_MAX_SIDE && height <= PROJECT_IMAGE_MAX_SIDE;
}

// Also the reply of `projectImage:get`: the bytes and the hash of exactly those bytes.
export interface ProjectImageFile { hash: string; bytes: Uint8Array }

// `projectImage:get`'s request: exactly { root } with a thumbnail root the folder list named.
export function projectImageRequest(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).length !== 1) return null;
  const root: unknown = Reflect.get(value, "root");
  return typeof root === "string" ? root : null;
}

// Reads `<root>/.doan/thumbnail.png` without following a link at `.doan` or at the file (O_NOFOLLOW, O_NONBLOCK, as
// attachments' readChecked); null for no file, a link, a special file or one that fails the check.
export function readProjectImage(root: string): ProjectImageFile | null {
  const dir = join(root, ".doan");
  try {
    if (!lstatSync(dir).isDirectory()) return null;
    const bytes = readRegularFileNoFollowSync(join(dir, PROJECT_IMAGE_NAME), PROJECT_IMAGE_MAX_BYTES);
    if (!checkProjectImage(bytes)) return null;
    return { hash: createHash("sha256").update(bytes).digest("hex"), bytes: new Uint8Array(bytes) };
  } catch {
    return null;
  }
}

// A main checkout counts as set up when its `.doan/config.json` is a file (`.doan` itself not a link).
export function hasDoanConfig(root: string): boolean {
  try {
    return lstatSync(join(root, ".doan")).isDirectory() && statSync(join(root, ".doan", "config.json")).isFile();
  } catch {
    return false;
  }
}
