import { PLATFORM, type Platform } from "../platform";
import { windowsPathInside } from "../windowsPath";

export interface ServePath {
  folderKey: string;
  rel: string;
}

// Parses the raw request path by hand: `new URL()` would already have resolved
// `..` and `%2e%2e` and turned `\` into `/`, hiding exactly what must be rejected.
export function parseServePath(rawPath: string, token: string): ServePath | null {
  const end = rawPath.search(/[?#]/);
  const path = end === -1 ? rawPath : rawPath.slice(0, end);
  const [empty, prefix, pathToken, folderKey, ...rest] = path.split("/");
  if (empty !== "" || prefix !== "t" || token === "" || pathToken !== token || !folderKey || rest.length === 0) {
    return null;
  }
  const segments: string[] = [];
  for (const raw of rest) {
    const segment = decodeSegment(raw);
    if (segment === null) return null;
    segments.push(segment);
  }
  return { folderKey, rel: segments.join("/") };
}

function decodeSegment(raw: string): string | null {
  let segment: string;
  try {
    segment = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (segment === "" || segment === "." || segment === ".." || /[/\\\0]/.test(segment)) return null;
  return segment;
}

// Compares by path segment so `/repo2` is not inside `/repo` (ARCHITECTURE §13).
export function relInside(realRoot: string, realPath: string, platform: Platform = PLATFORM): string | null {
  if (platform === "win32") return windowsPathInside(realRoot, realPath);
  if (realPath === realRoot) return "";
  const prefix = realRoot.endsWith("/") ? realRoot : `${realRoot}/`;
  return realPath.startsWith(prefix) ? realPath.slice(prefix.length) : null;
}

// Same rule as `doan check` (`css_not_served`): equal to an entry or under it, and not held back.
export function inScope(rel: string, scope: readonly string[], platform: Platform = PLATFORM): boolean {
  return !withheld(rel, platform) && scope.some((entry) => rel === entry || rel.startsWith(`${entry}/`));
}

// Same rule as `repo.Withheld` in the CLI, whatever `.doan/config.json` lists (ARCHITECTURE §3 'Never served').
// ASCII letter case is ignored because the volume usually ignores it; only A-Z folds, since Go and JS lower-case U+0130 differently.
// On Windows a segment the filesystem may read as another name is withheld too (fails closed): an alternate data stream,
// a trailing dot or space, or an 8.3 short name by shape (`GIT~1`, `ENV~1.LOC`; a legal `logo~2.png` too, a known limit).
const SHORT_NAME = /^[^.~]{1,6}~\d{1,6}(\.[^.]{1,3})?$/i;
export function withheld(rel: string, platform: Platform = PLATFORM): boolean {
  return rel.split("/").some((segment) => {
    if (platform === "win32" && (segment.includes(":") || /[. ]$/.test(segment) || SHORT_NAME.test(segment))) return true;
    const lower = segment.replace(/[A-Z]/g, (c) => c.toLowerCase());
    return lower === ".git" || lower.startsWith(".env");
  });
}

// Source resolution in the CLI also keeps project metadata out of the virtual namespace.
export function sourceMetadata(path: string): boolean {
  const [root, directory] = path.split("/");
  return root === ".doan" && directory !== "assets" && directory !== "canvases" && directory !== "ds";
}
