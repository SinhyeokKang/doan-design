import { canvasKind } from "../formats/canvasPath";

// Pure and DOM-free: main reads a clicked link with it, and the sandboxed document page bundles it through docMarkdown.ts.

// A link from a document: a heading in the same document, another document the canvas binds, a canvas (and frame), or an
// external page. Anything else is refused, and a refused link does nothing.
export type DocLinkTarget =
  | { kind: "anchor"; fragment: string }
  | { kind: "doc"; path: string; fragment?: string }
  | { kind: "canvas"; path: string; frame?: string }
  | { kind: "external"; url: string }
  | { kind: "refused" };

// UTF-16 code units, like LIMITS.path: longer hrefs are refused, and longer URLs never reach the external list.
export const DOC_HREF_MAX = 4_096;

const CONTROL = /[\u0000-\u001f\u007f]/;
// A decoded fragment names a heading or a frame; main may show it, so it holds no line break, NUL or bidi override.
const FRAGMENT_REFUSED = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

// A reference resolved against the document's own directory: no scheme, no leading slash, no backslash.
export function isRelativeRef(ref: string): boolean {
  return ref.length > 0 && ref.length <= DOC_HREF_MAX && !CONTROL.test(ref) && !ref.includes("\\") && !SCHEME.test(ref) && !ref.startsWith("/");
}

// The one form both sides compare: the document page writes rendered http(s) hrefs with it, and main normalizes what it
// extracts from the .md with it, so a listed link matches the href the page reports.
export function externalUrl(raw: string): string | null {
  if (raw.length > DOC_HREF_MAX || CONTROL.test(raw) || raw.includes("\\") || !/^https?:\/\//i.test(raw)) return null;
  const url = parseUrl(raw);
  return url !== null && (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "" ? url.href : null;
}

// URL.parse, not the throwing constructor: crafted input can hold thousands of unparsable candidates. The fallback is for
// an exported file opened in a browser without URL.parse.
function parseUrl(raw: string): URL | null {
  if (typeof URL.parse === "function") return URL.parse(raw);
  try { return new URL(raw); } catch { return null; }
}

function decode(part: string): string | null {
  try { return decodeURIComponent(part); } catch { return null; }
}

function decodeFragment(part: string): string | null {
  const fragment = decode(part);
  return fragment === null || FRAGMENT_REFUSED.test(fragment) ? null : fragment;
}

// `href` as the page reports it, `docPath` the document's repo-relative path, `canvasDocs` the canvas's listed documents
// (`doan ls` docs). Documents match by exact string: the listing already carries the on-disk spelling.
export function docLinkTarget(href: string, docPath: string, canvasDocs: readonly { path: string }[]): DocLinkTarget {
  const refused = { kind: "refused" } as const;
  if (href.length > DOC_HREF_MAX || CONTROL.test(href) || href.includes("\\")) return refused;
  if (href.startsWith("#")) {
    const fragment = decodeFragment(href.slice(1));
    return fragment === null ? refused : { kind: "anchor", fragment };
  }
  if (SCHEME.test(href)) {
    const url = /^https?:/i.test(href) ? externalUrl(href) : null;
    return url === null ? refused : { kind: "external", url };
  }
  if (!isRelativeRef(href)) return refused;
  const hash = href.indexOf("#");
  const rawPath = hash < 0 ? href : href.slice(0, hash);
  const fragment = hash < 0 ? undefined : decodeFragment(href.slice(hash + 1));
  if (fragment === null || rawPath === "" || rawPath.includes("?")) return refused;
  const segments = docPath.split("/").slice(0, -1);
  const parts = rawPath.split("/");
  for (const raw of parts) {
    const part = decode(raw);
    // An encoded separator would name a different file than the one the reader sees.
    if (part === null || part.includes("/") || part.includes("\\") || CONTROL.test(part)) return refused;
    if (part === "") return refused;
    if (part === ".") continue;
    if (part === "..") { if (segments.pop() === undefined) return refused; continue; }
    segments.push(part);
  }
  const path = segments.join("/");
  const withFragment = fragment === undefined || fragment === "" ? {} : { fragment };
  if (path.endsWith(".md")) {
    if (path === docPath) return { kind: "anchor", fragment: fragment ?? "" };
    return canvasDocs.some(doc => doc.path === path) ? { kind: "doc", path, ...withFragment } : refused;
  }
  if (canvasKind(path) === null) return refused;
  return fragment === undefined || fragment === "" ? { kind: "canvas", path } : { kind: "canvas", path, frame: fragment };
}

const STOP = new Set([..." \t\n\r\f\v<>\"`[]"]);
const TRAILING = new Set([..."?!.,:;*_~'\""]);

// Every http(s) URL written in a .md, normalized by externalUrl, in order and without repeats. Main opens an external
// link only when it is listed here. One pass: each URL run is read once and scanning resumes after it, so crafted input
// stays linear (POSTMORTEM 2026-11-30). The list may miss an exotic form (an escaped or entity-encoded character, a URL
// with spaces in angle brackets); such a link then does nothing, and nothing outside the file is ever listed.
export function docExternalLinks(markdown: string): string[] {
  const found = new Set<string>();
  const add = (raw: string) => { const url = externalUrl(raw); if (url !== null) found.add(url); };
  let i = 0;
  while (i < markdown.length) {
    const c = markdown.charCodeAt(i);
    if ((c !== 0x68 && c !== 0x48) || !/^https?:\/\//i.test(markdown.slice(i, i + 8))) { i++; continue; }
    // The run ends at whitespace, a control character or a delimiter; a destination also ends at its first unbalanced ")".
    let end = i, depth = 0, paren = -1;
    for (; end < markdown.length; end++) {
      const ch = markdown[end]!;
      if (STOP.has(ch) || CONTROL.test(ch) || /\s/.test(ch)) break;
      if (ch === "(") depth++;
      else if (ch === ")" && --depth < 0 && paren < 0) paren = end;
    }
    for (const stop of paren < 0 ? [end] : [paren, end]) {
      let trimmed = stop;
      while (trimmed > i && TRAILING.has(markdown[trimmed - 1]!)) trimmed--;
      add(markdown.slice(i, stop));
      if (trimmed < stop) add(markdown.slice(i, trimmed));
    }
    i = Math.max(end, i + 1);
  }
  return [...found];
}
