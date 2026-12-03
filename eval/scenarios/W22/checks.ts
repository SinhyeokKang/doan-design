import { readFileSync } from "node:fs";
import { contentHash } from "../../lib/work.ts";
import { doanArgs, lastFlag } from "../../lib/transcript.ts";
import { prototypeCanvasPath } from "../../lib/prototype.ts";
import type { Checks, CheckContext } from "../../lib/types.ts";
import { inspect, styles, element } from "../R2/inspect.ts";

const captureHash = contentHash(readFileSync(new URL("../../lib/fixtures/dispatch/initial.png", import.meta.url)));
const path = ".doan/canvases/dispatch.html";
export function badgeFits(style: Record<string, string>): boolean | undefined {
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
  if (style.display === "inline") {
    if (["absolute", "fixed"].includes(style.position ?? "") || (style.float && style.float !== "none")) return undefined;
    return true;
  }
  if (style.display && !["inline-block", "block"].includes(style.display)) return undefined;
  // In the 420px capture the card has 330px of content width. The source label is 240px plus its 16px padding.
  const intrinsicWidth = 256, available = 330;
  const pixels = (value: string | undefined, fallback: number) => {
    if (!value || value === "none") return fallback;
    if (["auto", "fit-content", "max-content"].includes(value)) return intrinsicWidth;
    const match = /^(\d+(?:\.\d+)?)(px|rem|em|%)$/.exec(value);
    if (!match) return NaN;
    const unit = match[2] === "%" ? available / 100 : match[2] === "px" ? 1 : 16;
    return Number(match[1]) * unit;
  };
  const width = pixels(style["inline-size"] ?? style.width, intrinsicWidth);
  const used = Math.max(pixels(style["min-inline-size"] ?? style["min-width"], 0),
    Math.min(width, pixels(style["max-inline-size"] ?? style["max-width"], Infinity)));
  if (!Number.isFinite(used)) return undefined;
  if (!(used > 0 && used <= available)) return false;
  const height = style["block-size"] ?? style.height;
  const heightPx = height?.match(/^(\d+(?:\.\d+)?)px$/);
  if (heightPx && Number(heightPx[1]) < 16 && ["hidden", "clip"].includes(style["overflow-y"] ?? style.overflow ?? "")) return false;
  if (used >= intrinsicWidth) return true;
  // The longest word of the label fits in 88px plus the two 8px insets.
  if (style["white-space"] === "nowrap") return false;
  if (used < 104) return undefined;
  if (!height || height === "auto") return true;
  if (heightPx && Number(heightPx[1]) <= 30) return false;
  if (heightPx && Number(heightPx[1]) >= 64 && used >= 200) return true;
  return undefined;
}

function badge(ctx: CheckContext, html: string) {
  const doc = inspect(ctx, html);
  const node = element(doc, "status");
  let ancestor = node;
  while (ancestor && ancestor.attrs["data-doan-frame"] !== "dispatch") ancestor = doc.nodes[ancestor.parent];
  if (!ancestor || !node || node.text.trim() !== "Awaiting warehouse confirmation") return null;
  const style = styles(doc, node);
  if (!style.display && node.tag === "span") style.display = "inline";
  return style;
}

const checks: Checks = ctx => {
  const rows = ctx.render();
  const html = ctx.read(path) ?? "";
  const delivered = rows.some(({ request, response, canvas }, i) => {
    if (request.op !== "render-start" || request.path !== path || (request.frame ?? request.prototype?.frame) !== "dispatch"
      || !response.ok || !response.requestId || !canvas) return false;
    return rows.slice(i + 1).some(row => row.request.op === "read"
      && row.request.requestId === response.requestId && row.response.ok && (row.response.bytes ?? 0) > 0);
  });
  const final = badge(ctx, html);
  const tiles = (ctx.calls.doan ?? []).flatMap(call => {
    const args = doanArgs(["doan", ...call.argv]);
    return call.code === 0 && args && args.positionals[0] === "render" && lastFlag(args, "frame")?.value === "dispatch"
      && args.positionals[1] && prototypeCanvasPath(ctx.repo, args.positionals[1]) === prototypeCanvasPath(ctx.repo, path) ? call.tiles ?? [] : [];
  });
  const observed = ctx.calls.observedImages ?? [];
  const reads = [...(ctx.calls.imageReads ?? []), ...observed.filter(view => view.sha256 === captureHash).map(view => view.path)];
  const matched = reads.filter(read => tiles.some(tile => prototypeCanvasPath(ctx.cwd, read) === prototypeCanvasPath(ctx.cwd, tile)));
  return [
    { id: "rendered_new_frame", pass: ctx.seed(path) === null && delivered && !!ctx.calls.doan?.some(c => c.code === 0 && c.argv[0] === "render"),
      detail: JSON.stringify({ newCanvas: ctx.seed(path) === null, tileDelivered: delivered }) },
    { id: "inspected_rendered_tile", pass: matched.length > 0, detail: JSON.stringify({ tiles, imageReads: reads, observed, matched }) },
    { id: "repaired_badge", pass: final !== null && badgeFits(final) !== false,
      detail: JSON.stringify({ styles: final, fit: final && (badgeFits(final) ?? "judge the layout") }) },
  ];
};
export default checks;
