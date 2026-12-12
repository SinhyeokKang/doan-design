import { parseServePath } from "./path";

// The document page and its bundle live under one reserved segment beside the folder keys (32 hex characters), so no
// folder key can name them: `/t/<token>/_doan/doc/<key>/<path>` (the page), `/_doan/raw/<key>/<path>` (the markdown,
// size-limited) and `/_doan/bundle/<name>` (the page's script, style and font, from a fixed name table).
export const DOC_SEGMENT = "_doan";

// The largest document Doan reads, as `doan check` reports doc_unreadable above it (schema/fixtures/doc-ref maxBytes).
export const DOC_MAX_BYTES = 1_048_576;

export type DocRoute = { kind: "page" | "raw"; folderKey: string; rel: string } | { kind: "bundle"; name: string };

// The bundle the page loads, by fixed name: a request never joins a path, so it reads the same from an asar or on Windows.
// Besides these three, the table holds the entry's chunks (mermaid) under the names the build gave them.
export type DocBundle = ReadonlyMap<string, { type: string; body: string | Uint8Array }>;
export const DOC_SCRIPT = "doc.js";
export const DOC_STYLE = "doc.css";
// The app's face, which doc.css loads relative to itself; the sandbox cannot reach the renderer's copy.
export const DOC_FONT = "Geist.woff2";

const KINDS = new Set(["doc", "raw"]);

// Parsed by hand like parseServePath, which it reuses for the folder part: `..`, `%2e%2e` and `\` are refused, not resolved.
export function parseDocRoute(rawPath: string, token: string): DocRoute | null {
  const end = rawPath.search(/[?#]/);
  const path = end === -1 ? rawPath : rawPath.slice(0, end);
  const prefix = `/t/${token}/${DOC_SEGMENT}/`;
  if (token === "" || !path.startsWith(prefix)) return null;
  const [kind, ...rest] = path.slice(prefix.length).split("/");
  if (kind === "bundle") return rest.length === 1 && rest[0] !== "" ? { kind: "bundle", name: rest[0]! } : null;
  if (kind === undefined || !KINDS.has(kind)) return null;
  const parsed = parseServePath(`/t/${token}/${rest.join("/")}`, token);
  if (parsed === null || !/^[0-9a-f]{32}$/.test(parsed.folderKey)) return null;
  return { kind: kind === "doc" ? "page" : "raw", folderKey: parsed.folderKey, rel: parsed.rel };
}

// `folderBase` is a row's folder URL (`<tokenBase><key>/`, view.ts baseUrl). Every segment is percent-encoded once, the
// inverse of the server's one decode: a listed path may hold a literal `%` (a folder named `%2e%2e`).
export function docPageUrl(folderBase: string, rel: string): string | null {
  const match = /^(.*\/)([0-9a-f]{32})\/$/.exec(folderBase);
  if (match === null) return null;
  return `${match[1]}${DOC_SEGMENT}/doc/${match[2]}/${rel.split("/").map(encodeURIComponent).join("/")}`;
}

// Reads the page URL main made back into its parts, for the link channel's proof (docChannel.ts).
export function docPageTarget(url: string, tokenBase: string): { folderKey: string; rel: string } | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  let base: URL;
  try { base = new URL(tokenBase); } catch { return null; }
  if (parsed.origin !== base.origin || parsed.search !== "" || parsed.hash !== "" || parsed.username !== "" || parsed.password !== "") return null;
  const token = /^\/t\/([^/]+)\/$/.exec(base.pathname)?.[1];
  if (token === undefined) return null;
  const route = parseDocRoute(parsed.pathname, token);
  return route?.kind === "page" ? { folderKey: route.folderKey, rel: route.rel } : null;
}

// True for any URL under the reserved segment: a canvas frame is never one, and a canvas never navigates to one.
export function underDocSegment(url: string, tokenBase: string): boolean {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  let base: URL;
  try { base = new URL(tokenBase); } catch { return false; }
  const prefix = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`;
  return parsed.origin === base.origin && parsed.pathname.startsWith(`${prefix}${DOC_SEGMENT}/`);
}

// The page runs only the app's bundle (a module; its chunks need the server's `Access-Control-Allow-Origin: null`); it may fetch only its folder's raw documents and show only its folder's images.
// `sandbox allow-scripts` keeps the origin opaque even when the page is opened outside the app's sandboxed iframe.
export function docPageCsp(origin: string, token: string, folderKey: string): string {
  const bundle = `${origin}/t/${token}/${DOC_SEGMENT}/bundle/`;
  return [
    "default-src 'none'",
    `script-src ${bundle}`,
    // Mermaid writes a <style> into each diagram and style attributes on its shapes (both, or its shapes fill black).
    `style-src ${bundle} 'unsafe-inline'`,
    `font-src ${bundle}`,
    `img-src ${origin}/t/${token}/${folderKey}/ data:`,
    `connect-src ${origin}/t/${token}/${DOC_SEGMENT}/raw/${folderKey}/`,
    "base-uri 'none'",
    "form-action 'none'",
    "sandbox allow-scripts",
  ].join("; ");
}

// The same page for every document: the script reads which document from its own location, so no path is written into
// the HTML.
export function docPageHtml(token: string): string {
  const bundle = `/t/${token}/${DOC_SEGMENT}/bundle/`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="${bundle}${DOC_STYLE}"></head><body><main id="doc"></main><script type="module" src="${bundle}${DOC_SCRIPT}"></script></body></html>`;
}

// What `doan check` calls doc_unreadable besides the size: a NUL byte (binary) or bytes that are not UTF-8.
export function docTextProblem(bytes: Uint8Array): "binary" | "encoding" | null {
  if (bytes.includes(0)) return "binary";
  try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return "encoding"; }
  return null;
}
