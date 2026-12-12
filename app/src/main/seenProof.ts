import type { LoadedDocument } from "./document/bindings";

// The proof comes from the main window's own document bindings, never the renderer's say, so a thumbnail or prototype
// never counts. While a reload swaps the iframe two frames can match: nothing is proven until the next bindings change.
export function shownDocument(
  frames: readonly { id: string; parentId: string; url: string }[],
  current: (frame: string, url: string) => LoadedDocument | null,
  mainFrame: string,
  target: { url: string; root: string; path: string },
): LoadedDocument | null {
  const matching = frames.filter(frame => frame.parentId === mainFrame && frame.url === target.url);
  if (matching.length !== 1) return null;
  const shown = current(matching[0]!.id, target.url);
  return shown && shown.root === target.root && shown.path === target.path ? shown : null;
}

// What the main window's canvas iframes have committed, for the renderer to check a layout's `href` against: a canvas can
// post a layout naming another canvas without navigating (ARCHITECTURE §3 'Untrusted messages'). One entry per committed
// frame, so a report from a reload's two iframes, even at one URL, cannot pass for a single one's.
// The document panel's iframe is no canvas frame (`notCanvas`), so it never makes a report cover two frames.
export function canvasFrameUrls(frames: readonly { parentId: string; url: string }[], mainFrame: string, notCanvas: (url: string) => boolean = () => false): string[] {
  return frames.filter(frame => frame.parentId === mainFrame && !notCanvas(frame.url)).map(frame => frame.url).sort();
}
