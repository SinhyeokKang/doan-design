import type { BoardExportRunning, BoardPrototypeRequest, ExportReply, WebpBatchExportReply, WebpBatchExportRequest, WebpBatchTarget, WebpExportReply, WebpExportRequest } from "../main/canvasExport";
import { nodeLabel } from "../main/canvasScript";
import { WEBP_SIDE_LIMIT } from "../main/renderRect";
import { exportToast } from "./canvasRowMessages";
import { anchorRequest, type AnchorRequest, type SelectionView } from "./selection";

// The board menu's Export as WebP… and Export prototype…: main opens the save panel and runs them (ARCHITECTURE §7
// 'Canvas row menu IPC' for the canvas Export they follow). These are the requests and the toasts.

export type BoardExportKind = BoardExportRunning["kind"];

// "Exporting" is per canvas and kind; main's one lock per canvas refuses the other kind meanwhile.
export const boardExportKey = (root: string, path: string, kind: BoardExportKind) => `${root}\n${path}\n${kind}`;

// The toasts name the target as the inspector names it, taken at the ask: the selection can change during the export.
// The canvas names it from its own text nodes; without that name, the whole text stands in.
export function boardTargetName(target: SelectionView): string {
  if (target.name !== undefined) return target.name;
  const frame = target.element === undefined ? target.frame : undefined;
  const doanId = target.element?.doanId;
  return nodeLabel({ tag: target.tag, ...(frame ? { frame } : {}), ...(doanId ? { doanId } : {}), text: target.element?.text ?? "" });
}

// Main refuses a whole request whose tag it cannot use for a file name, so such a tag is left out.
const FILE_TAG = /^[a-z][a-z0-9-]{0,63}$/i;

export function webpRequest(root: string, path: string, target: SelectionView): WebpExportRequest {
  return { root, path, anchor: anchorRequest(target), ...(FILE_TAG.test(target.tag) ? { tag: target.tag } : {}) };
}

export function boardPrototypeRequest(root: string, path: string, target: SelectionView): BoardPrototypeRequest | null {
  const frame = target.element === undefined ? target.frame?.id : undefined;
  return frame ? { root, path, frame } : null;
}

const BUSY = "Another export is running. Try again when it ends.";
const FAILED: Record<Extract<WebpExportReply, { kind: "failed" | "refused" }>["reason"], string> = {
  notFound: "It isn’t there when the canvas file first opens, as after a click that shows it. Export the frame that holds it, or ask your agent to show it without a click.",
  empty: "It has no size when the canvas file first opens. Export the frame that holds it instead.",
  tooLarge: `It’s wider or taller than ${WEBP_SIDE_LIMIT.toLocaleString("en-US")} px, the most a WebP image can hold at 2×.`,
  renderFailed: "Doan couldn’t draw the canvas. Try again.",
  busy: BUSY,
  exporting: BUSY,
  insideDoan: "Choose a folder outside .doan.",
  failed: "Try again.",
  notListed: "Try again.",
};

// The prototype window's Export toasts, but a refusal because the canvas's other board export runs says so.
export function boardPrototypeToast(name: string, reply: ExportReply): { text: string; reveal?: string } | null {
  if (reply.kind === "refused" && reply.reason === "exporting") return { text: `Couldn’t export “${name}”. ${BUSY}` };
  return exportToast(name, reply, true);
}

// null for a cancelled save panel. The progress and success sentences are the canvas Export's (canvasRowMessages.ts).
export function webpExportToast(name: string, reply: WebpExportReply): { text: string; reveal?: string } | null {
  if (reply.kind === "cancelled") return null;
  if (reply.kind === "exported") return { text: `Exported “${name}”.`, reveal: reply.reveal };
  return { text: `Couldn’t export “${name}”. ${FAILED[reply.reason]}` };
}

export type WebpBatchNameTarget =
  | { anchor: AnchorRequest; tag?: string | undefined }
  | { frame?: string | undefined; doanId?: string | undefined; tag?: string | undefined };

const SAFE_FILENAME_CHARS = /[/:\u0000-\u001f\u007f]/g;

function targetNameParts(target: WebpBatchNameTarget): { frame?: string | undefined; doanId?: string | undefined; tag?: string | undefined } {
  return "anchor" in target ? { frame: target.anchor.frame, doanId: target.anchor.doanId, tag: target.tag } : target;
}

// APFS and HFS+ fold case and Unicode normalization, so two names with the same key are one file.
const fileKey = (name: string) => name.normalize("NFC").toLowerCase();

// `omitStem`: the canvas file is named only `.html`, so its files carry no stem prefix.
export function webpBatchNames(targets: readonly WebpBatchNameTarget[], stem: string, omitStem = false): string[] {
  const used = new Set<string>();
  return targets.map(target => {
    const parts = targetNameParts(target);
    const id = [parts.frame, parts.doanId, parts.tag].find(name => name !== undefined && name !== "");
    const raw = id === undefined ? stem : omitStem ? id : `${stem}-${id}`;
    const base = raw.replace(SAFE_FILENAME_CHARS, "-");
    let candidate = `${base}.webp`;
    if (used.has(fileKey(candidate))) {
      let suffix = 2;
      while (used.has(fileKey(`${base}-${suffix}.webp`))) suffix += 1;
      candidate = `${base}-${suffix}.webp`;
    }
    used.add(fileKey(candidate));
    return candidate;
  });
}

export type WebpBatchFailureReason = Extract<WebpExportReply, { kind: "failed" | "refused" }>["reason"];
export type WebpBatchItemResult =
  | { name: string; kind: "exported"; reveal?: string }
  | { name: string; kind: "failed" | "refused"; reason: WebpBatchFailureReason };

export function webpBatchProgress(index: number, total: number): string {
  return `Exporting ${index} of ${total}`;
}

export function webpBatchSummary(results: readonly WebpBatchItemResult[]): { text: string; reveal?: string } {
  const total = results.length;
  const reveal = results.find((item): item is Extract<WebpBatchItemResult, { kind: "exported" }> => item.kind === "exported" && item.reveal !== undefined)?.reveal;
  const failures = results
    .filter((item): item is Extract<WebpBatchItemResult, { kind: "failed" | "refused" }> => item.kind !== "exported")
    .map(item => ({ name: item.name, reason: item.reason }));
  const listed = () => failures.map(failure => `Couldn’t export “${failure.name}”. ${FAILED[failure.reason]}`).join(" ");
  let text: string;
  if (failures.length === 0) {
    text = `Exported ${total} as WebP.`;
  } else if (failures.length < total) {
    text = `Exported ${total - failures.length} of ${total}. ${listed()}`;
  } else {
    const first = failures[0]!.reason;
    text = failures.every(failure => failure.reason === first) ? `Couldn’t export ${total} as WebP. ${FAILED[first]}` : listed();
  }
  return { text, ...(reveal !== undefined ? { reveal } : {}) };
}

export function webpBatchRequest(root: string, path: string, targets: readonly SelectionView[]): WebpBatchExportRequest {
  return {
    root,
    path,
    targets: targets.map((target): WebpBatchTarget => ({
      anchor: anchorRequest(target),
      ...(FILE_TAG.test(target.tag) ? { tag: target.tag } : {}),
    })),
  };
}

export function webpBatchToast(names: readonly string[], reply: WebpBatchExportReply): { text: string; reveal?: string } | null {
  if (reply.kind === "cancelled") return null;
  const results: WebpBatchItemResult[] = reply.kind === "done"
    ? reply.items.map((item, index) => item.kind === "exported"
      ? { name: names[index]!, kind: "exported", ...(reply.reveal !== undefined ? { reveal: reply.reveal } : {}) }
      : { name: names[index]!, kind: "failed", reason: item.reason })
    : names.map(name => ({ name, kind: reply.kind, reason: reply.reason }));
  return webpBatchSummary(results);
}
