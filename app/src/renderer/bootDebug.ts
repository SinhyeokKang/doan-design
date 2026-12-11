// The renderer's half of main/bootDebug.ts: with DOAN_DEBUG_BOOT=1 it reports the first commit, errors and what the first
// screen looks like after a while. Off (window.doan.debugBoot false) every function returns without doing anything.

import { createElement, useEffect, type ReactNode } from "react";
import type { RootOptions } from "react-dom/client";

type Sink = { debugBoot: boolean; debugLog(text: string): void };

function describe(value: unknown): string {
  if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`;
  try { return typeof value === "string" ? value : JSON.stringify(value); } catch { return String(value); }
}

export function bootDebug(sink: Sink | undefined, text: string): void {
  if (sink?.debugBoot) sink.debugLog(`renderer: ${text}`);
}

// The elements that decide whether anything shows: the root, the first-run overlay and its Welcome scene.
const PROBES = ["#root", "#root > *", "dialog.ob-overlay", ".ob-chrome", ".ob-welcome-scene", ".ob-welcome-scene h1", ".home-shell"];

export function screenSnapshot(doc: Document): string {
  const parts = [`platform=${doc.documentElement.getAttribute("data-platform") ?? "-"}`, `viewport=${doc.defaultView?.innerWidth}x${doc.defaultView?.innerHeight}`];
  for (const selector of PROBES) {
    const node = doc.querySelector(selector);
    if (!node) { parts.push(`${selector}: none`); continue; }
    const rect = node.getBoundingClientRect();
    const style = doc.defaultView?.getComputedStyle(node);
    const open = node instanceof HTMLDialogElement ? ` open=${node.open} modal=${node.matches(":modal")}` : "";
    parts.push(`${selector}: ${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)} display=${style?.display} visibility=${style?.visibility} opacity=${style?.opacity}${open} children=${node.childElementCount} text=${node.textContent.length}`);
  }
  return parts.join(" | ");
}

export function installBootDebug(sink: Sink | undefined, win: Window = window): void {
  if (!sink?.debugBoot) return;
  win.addEventListener("error", event => bootDebug(sink, `error: ${describe(event.error ?? event.message)}`));
  win.addEventListener("unhandledrejection", event => bootDebug(sink, `unhandled rejection: ${describe(event.reason)}`));
  for (const ms of [500, 2000, 5000, 15000]) win.setTimeout(() => bootDebug(sink, `screen @${ms}ms: ${screenSnapshot(win.document)}`), ms);
}

// React root options that report caught, uncaught and recovered render errors; none when off.
export function bootRootOptions(sink: Sink | undefined): RootOptions {
  if (!sink?.debugBoot) return {};
  return {
    onCaughtError: (error: unknown, info: { componentStack?: string | undefined }) => bootDebug(sink, `render error (caught): ${describe(error)}${info.componentStack ?? ""}`),
    onRecoverableError: (error: unknown) => bootDebug(sink, `render error (recovered): ${describe(error)}`),
  };
}

// Wraps the app to log its first commit; returns the app unchanged when off.
export function withFirstCommit(sink: Sink | undefined, app: ReactNode): ReactNode {
  if (!sink?.debugBoot) return app;
  return createElement(FirstCommit, { sink }, app);
}

let committed = false;
function FirstCommit({ sink, children }: { sink: Sink; children?: ReactNode }) {
  useEffect(() => {
    if (committed) return;
    committed = true;
    bootDebug(sink, `first commit: ${screenSnapshot(document)}`);
  }, []);
  return children;
}
