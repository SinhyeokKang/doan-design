import type { BoardExportRunning, BoardPrototypeRequest, ExportReply, WebpExportReply, WebpExportRequest } from "../main/canvasExport";
import { nodeLabel } from "../main/canvasScript";
import { WEBP_SIDE_LIMIT } from "../main/renderRect";
import { exportToast } from "./canvasRowMessages";
import { anchorRequest, type SelectionView } from "./selection";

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
