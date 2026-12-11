import { docExternalLinks, docLinkTarget } from "./docLinks";
import type { FolderEntry } from "./view";

// The document panel's link channel (preload `docLink`): the renderer passes on a link the document iframe posted, and
// main decides it. A canvas can post the same message, so main acts only for a document page main made for a listed
// document of that canvas, which exactly one iframe of the window committed (POSTMORTEM 2026-12-07 layout message).

export interface DocLinkRequest { root: string; canvas: string; url: string; href: string }

// What the renderer does next: scroll the page (`anchor`), show another bound document in the panel (`doc`, then its
// fragment), open a canvas and frame (`canvas`), nothing (`external`: main opens `url` in the browser; `refused`).
export type DocLinkAnswer =
  | { kind: "anchor"; fragment: string }
  | { kind: "doc"; path: string; fragment?: string }
  | { kind: "canvas"; path: string; frame?: string }
  | { kind: "external"; url: string }
  | { kind: "refused" };

const LIMIT = 8_192;

export function docLinkRequest(value: unknown): DocLinkRequest | null {
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).sort().join(",") !== "canvas,href,root,url") return null;
  const { root, canvas, url, href } = value as Record<string, unknown>;
  return typeof root === "string" && typeof canvas === "string" && typeof url === "string" && typeof href === "string" &&
    root.length <= LIMIT && canvas.length <= LIMIT && url.length <= LIMIT && href.length <= LIMIT ? { root, canvas, url, href } : null;
}

// The listed document whose page is `url`, on `canvas` in `root`, with the canvas's documents and the root's canvases.
export function docOfLink(entries: readonly FolderEntry[], request: Pick<DocLinkRequest, "root" | "canvas" | "url">): { path: string; docs: { path: string }[]; canvases: string[] } | null {
  const entry = entries.find(item => item.path === request.root);
  if (entry?.kind !== "list") return null;
  const row = entry.canvases.find(item => item.path === request.canvas);
  const doc = row?.docs?.find(item => item.url !== undefined && item.url === request.url);
  if (!row?.docs || !doc) return null;
  return { path: doc.path, docs: row.docs, canvases: entry.canvases.map(item => item.path) };
}

// Main's proof from the window's committed frames: exactly one of the main frame's own iframes shows that page. A reload
// keeping two, or a page a canvas nested inside itself, proves nothing.
export function docFrameProven(frames: readonly { parentId: string; url: string }[], mainFrame: string, url: string): boolean {
  return frames.filter(frame => frame.parentId === mainFrame && frame.url === url).length === 1;
}

// `markdown`: the document as main reads it now (null when it cannot), for the external links it holds. Main never
// renders it; the list is a linear scan (docLinks.ts docExternalLinks).
export function docLinkDecision(href: string, doc: { path: string; docs: readonly { path: string }[]; canvases: readonly string[] }, markdown: () => string | null): DocLinkAnswer {
  const target = docLinkTarget(href, doc.path, doc.docs);
  switch (target.kind) {
    case "anchor": return target;
    case "doc": return target;
    case "canvas": return doc.canvases.includes(target.path) ? target : { kind: "refused" };
    case "external": {
      const text = markdown();
      return text !== null && docExternalLinks(text).includes(target.url) ? target : { kind: "refused" };
    }
    default: return { kind: "refused" };
  }
}
