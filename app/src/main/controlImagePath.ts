import { posix, win32 } from "node:path";
import { relInside, withheld } from "./serve/path";
import { PLATFORM, type Platform } from "./platform";

// What the filesystem says about the named path: where it resolves (null when gone), whether the name itself is a link,
// and whether the resolved entry is a regular file.
export interface ImagePathFacts { real: string | null; link: boolean; file: boolean }
export type ImagePathRefusal = "file_missing" | "file_outside_project" | "file_withheld" | "file_link" | "image_unsupported";
// Each scope root (the project and its linked sources) as stored and as resolved.
export interface ImageScopeRoot { written: string; real: string }

// The names the project image picker offers (configBridge THUMBNAIL_DIALOG); the CLI still judges the bytes.
const IMAGE_NAME = /\.(png|jpe?g|webp|gif)$/i;

// An agent's path is relative to the request's root or absolute, as the other control-tool paths are.
export function imagePathFor(root: string, path: string, platform: Platform = PLATFORM): string {
  return platform === "win32" ? win32.resolve(root, path) : posix.resolve(root, path);
}

const inside = (roots: readonly string[], path: string, platform: Platform) => {
  for (const root of roots) { const rel = relInside(root, path, platform); if (rel !== null) return rel; }
  return null;
};

// The path as written, judged before the filesystem is touched: a withheld name stays withheld even where reading it fails.
export function judgeImageName(typed: string, roots: readonly ImageScopeRoot[], platform: Platform = PLATFORM): ImagePathRefusal | null {
  const asWritten = inside(roots.flatMap(root => [root.written, root.real]), typed, platform);
  if (asWritten !== null && withheld(asWritten, platform)) return "file_withheld";
  return IMAGE_NAME.test(typed) ? null : "image_unsupported";
}

// The serve rule's withheld names apply as written and as resolved (ARCHITECTURE §3 'Never served'). A link is refused
// outright, so the file checked is the file the CLI reads.
export function judgeImagePath(typed: string, facts: ImagePathFacts, roots: readonly ImageScopeRoot[], platform: Platform = PLATFORM): { ok: true; path: string } | { ok: false; code: ImagePathRefusal } {
  const named = judgeImageName(typed, roots, platform);
  if (named) return { ok: false, code: named };
  if (facts.real === null) return { ok: false, code: "file_missing" };
  if (facts.link) return { ok: false, code: "file_link" };
  const asResolved = inside(roots.map(root => root.real), facts.real, platform);
  if (asResolved === null) return { ok: false, code: "file_outside_project" };
  if (withheld(asResolved, platform)) return { ok: false, code: "file_withheld" };
  if (!facts.file || !IMAGE_NAME.test(facts.real)) return { ok: false, code: "image_unsupported" };
  return { ok: true, path: facts.real };
}
