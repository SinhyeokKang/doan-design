import { type Checks, type CheckContext } from "../../lib/types.ts";
import { inspect, styles, element } from "../R2/inspect.ts";

const path = ".doan/canvases/dispatch.html";
export function badgeFits(style: Record<string, string>): boolean {
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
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
  if (!(used > 0 && used <= available)) return false;
  if (used >= intrinsicWidth) return true;
  // The longest word of the label fits in 88px plus the two 8px insets.
  const height = style["block-size"] ?? style.height;
  return style["white-space"] !== "nowrap" && used >= 104 && (!height || height === "auto");
}

function badge(ctx: CheckContext, html: string) {
  const doc = inspect(ctx, html);
  const node = element(doc, "status");
  let ancestor = node;
  while (ancestor && ancestor.attrs["data-doan-frame"] !== "dispatch") ancestor = doc.nodes[ancestor.parent];
  if (!ancestor || !node || node.text.trim() !== "Awaiting warehouse confirmation") return null;
  return styles(doc, node);
}

const checks: Checks = ctx => {
  const rows = ctx.render();
  const rendered = rows.some(({ request, response, canvas }, i) => {
    if (request.op !== "render-start" || request.path !== path || (request.frame ?? request.prototype?.frame) !== "dispatch"
      || !response.ok || !response.requestId || !canvas) return false;
    const seen = badge(ctx, canvas);
    return seen && !badgeFits(seen) && rows.slice(i + 1).some(row => row.request.op === "read"
      && row.request.requestId === response.requestId && row.response.ok && (row.response.bytes ?? 0) > 0);
  });
  const final = badge(ctx, ctx.read(path) ?? "");
  return [
    { id: "rendered_new_frame", pass: ctx.seed(path) === null && rendered && !!ctx.calls.doan?.some(c => c.code === 0 && c.argv[0] === "render"),
      detail: `new canvas: ${ctx.seed(path) === null}; overflow at render and PNG read: ${rendered}` },
    { id: "repaired_badge", pass: final !== null && badgeFits(final), detail: JSON.stringify(final) },
  ];
};
export default checks;
