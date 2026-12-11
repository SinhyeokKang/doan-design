// Packaged builds have no DevTools or remote debugging, so a window that stays empty is explained only here, on stderr.

import type { WebContents } from "electron";

// A file URL or an absolute path keeps its last segment (with any :line:column): the rest names the person's folders.
export function scrubPaths(text: string): string {
  return text
    .replace(/file:\/\/\/?[^\s)'"]*[/\\]([^\s)'"/\\]+)/g, "$1")
    .replace(/(?:[A-Za-z]:\\|\/)(?:[^\s)'"\\/]+[\\/])+([^\s)'"\\/]+)/g, "$1");
}

export function logRendererFailures(contents: Pick<WebContents, "on" | "mainFrame">): void {
  const on = contents.on.bind(contents) as (event: string, listener: (...args: never[]) => void) => unknown;
  // Each listener reads defensively: a logger that throws would stop the event's other listeners.
  on("render-process-gone", (_event, details?: { reason: string; exitCode: number }) => {
    console.error(`doan: renderer gone: ${details?.reason ?? "unknown"} (exit ${details?.exitCode ?? "?"})`);
  });
  on("did-fail-load", (_event, code: number, description: string, _url: string, mainFrame: boolean) => {
    if (mainFrame) console.error(`doan: page failed to load: ${code} ${description}`);
  });
  on("preload-error", (_event, _path: string, error?: Error) => {
    console.error(`doan: preload failed: ${scrubPaths(String(error?.message))}`);
  });
  // The main frame only: a canvas's own errors are its author's, not Doan's.
  on("console-message", (details?: { level: string; message: string; lineNumber: number; sourceId: string; frame?: unknown }) => {
    if (!details || details.level !== "error" || details.frame !== contents.mainFrame) return;
    const source = details.sourceId ? ` (${scrubPaths(details.sourceId)}:${details.lineNumber})` : "";
    console.error(`doan: renderer error: ${scrubPaths(details.message)}${source}`);
  });
}
