// Page messages are trusted only from the document iframe's window (event.source), and a link reaches main only with
// main's proof that the iframe committed that page (docChannel.ts). Pure, so both sides and the bundle share it.

export const DOC_MESSAGE = "doan-doc";

// What the page shows after a render: the document, or why not (the raw route's 404, 413 too large, 415 not text or not
// UTF-8, anything else), so the panel can say which.
export type DocPageState = "shown" | "missing" | "too_large" | "not_text" | "failed";

// Page → window. After `ready`, send `render` and `anchor` again (POSTMORTEM 2026-12-07 srcdoc); `link` carries the href
// as rendered; `found` with `current` -1 means no match.
export type DocPageMessage =
  | { type: typeof DOC_MESSAGE; kind: "ready" }
  | { type: typeof DOC_MESSAGE; kind: "state"; state: DocPageState; rev: number }
  | { type: typeof DOC_MESSAGE; kind: "link"; href: string }
  | { type: typeof DOC_MESSAGE; kind: "escape" }
  | { type: typeof DOC_MESSAGE; kind: "touch" }
  | { type: typeof DOC_MESSAGE; kind: "found"; query: string; total: number; current: number };

// Window → page. `render` redraws in place, keeping the scroll; `anchor` "" is the top; `find`'s accent is `#rrggbb`, or ""
// for the page's own.
export type DocPageCommand =
  | { type: typeof DOC_MESSAGE; kind: "render"; rev: number }
  | { type: typeof DOC_MESSAGE; kind: "anchor"; fragment: string }
  | { type: typeof DOC_MESSAGE; kind: "find"; query: string; accent: string }
  | { type: typeof DOC_MESSAGE; kind: "find-step"; direction: 1 | -1 }
  | { type: typeof DOC_MESSAGE; kind: "find-clear" };

// As the board's find (renderer/canvasMessage.ts MAX_FIND_QUERY, MAX_FIND_MATCHES).
export const DOC_FIND_QUERY_MAX = 1000;
export const DOC_FIND_MAX = 1000;
const ACCENT = /^(#[0-9a-f]{6})?$/i;

// UTF-16 code units: the longest href the link channel takes (docLinks.ts DOC_HREF_MAX).
const HREF_MAX = 4_096;
const STATES: ReadonlySet<string> = new Set<DocPageState>(["shown", "missing", "too_large", "not_text", "failed"]);

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) && Reflect.get(value, "type") === DOC_MESSAGE ? value as Record<string, unknown> : null;
}

const keys = (value: Record<string, unknown>) => Object.keys(value).sort().join(",");
const findQueryValue = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= DOC_FIND_QUERY_MAX;
const revision = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export function docPageMessage(value: unknown): DocPageMessage | null {
  const message = record(value);
  if (message === null) return null;
  const kind = message.kind;
  if ((kind === "ready" || kind === "escape" || kind === "touch") && keys(message) === "kind,type") return { type: DOC_MESSAGE, kind };
  if (kind === "state" && keys(message) === "kind,rev,state,type" && typeof message.state === "string" && STATES.has(message.state) && revision(message.rev)) {
    return { type: DOC_MESSAGE, kind, state: message.state as DocPageState, rev: message.rev };
  }
  if (kind === "link" && keys(message) === "href,kind,type" && typeof message.href === "string" && message.href.length <= HREF_MAX) return { type: DOC_MESSAGE, kind, href: message.href };
  if (kind === "found" && keys(message) === "current,kind,query,total,type" && findQueryValue(message.query) && revision(message.total) && message.total <= DOC_FIND_MAX
    && typeof message.current === "number" && Number.isSafeInteger(message.current) && (message.total === 0 ? message.current === -1 : message.current >= 0 && message.current < message.total)) {
    return { type: DOC_MESSAGE, kind, query: message.query, total: message.total, current: message.current };
  }
  return null;
}

export function docPageCommand(value: unknown): DocPageCommand | null {
  const command = record(value);
  if (command === null) return null;
  if (command.kind === "render" && keys(command) === "kind,rev,type" && revision(command.rev)) return { type: DOC_MESSAGE, kind: "render", rev: command.rev };
  if (command.kind === "anchor" && keys(command) === "fragment,kind,type" && typeof command.fragment === "string" && command.fragment.length <= HREF_MAX) {
    return { type: DOC_MESSAGE, kind: "anchor", fragment: command.fragment };
  }
  if (command.kind === "find" && keys(command) === "accent,kind,query,type" && findQueryValue(command.query) && typeof command.accent === "string" && ACCENT.test(command.accent)) {
    return { type: DOC_MESSAGE, kind: "find", query: command.query, accent: command.accent };
  }
  if (command.kind === "find-step" && keys(command) === "direction,kind,type" && (command.direction === 1 || command.direction === -1)) return { type: DOC_MESSAGE, kind: "find-step", direction: command.direction };
  if (command.kind === "find-clear" && keys(command) === "kind,type") return { type: DOC_MESSAGE, kind: "find-clear" };
  return null;
}

// The raw route (`/_doan/raw/`) and image base for a page at `/t/<token>/_doan/doc/<key>/<path>`, or null; images resolve
// on the ordinary route and must stay under that folder key.
export function docPagePaths(pathname: string): { raw: string; folder: string; document: string } | null {
  const match = /^(\/t\/[^/]+\/)_doan\/doc\/([0-9a-f]{32})\/(.+)$/.exec(pathname);
  if (match === null) return null;
  const [, base, key, rest] = match;
  return { raw: `${base}_doan/raw/${key}/${rest}`, folder: `${base}${key}/`, document: `${base}${key}/${rest}` };
}

// URL resolution decodes `%2e%2e` and turns `\` into `/` as the browser would, so the result is checked against the folder
// key after it; the server checks the scope again (404 outside it).
export function docImageUrl(src: string, origin: string, paths: { folder: string; document: string }): string | null {
  let url: URL;
  try { url = new URL(src, origin + paths.document); } catch { return null; }
  // An encoded `/` or `\` would read as a separator after the server's decode; it refuses them too, as does this.
  if (url.origin !== origin || !url.pathname.startsWith(paths.folder) || url.pathname === paths.folder || /%(2f|5c)/i.test(url.pathname)) return null;
  return url.href;
}

// The status of the raw route as the state the page shows.
export function docFetchState(status: number): DocPageState {
  if (status === 200) return "shown";
  if (status === 404) return "missing";
  if (status === 413) return "too_large";
  if (status === 415) return "not_text";
  return "failed";
}
