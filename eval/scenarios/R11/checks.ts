import { handoffsForCanvases } from "../../lib/handoff.ts";
import { noOpen } from "../../lib/open.ts";
import type { Checks } from "../../lib/types.ts";

const targets = [
  { path: ".doan/canvases/profile-mobile.html", copy: ["Sign-in email: ada@example.com", "Save"] },
  { path: ".doan/canvases/billing-mobile.html", copy: ["Invoices are sent on the first of each month.", "Update card"] },
];
// As R10 judges it: doan:width is the board (convention 3), so a wider board around a frame declared 390 px wide is right.
const FRAME_390 = /(?<![-\w])width\s*:\s*390px/;
const checks: Checks = ctx => {
  const check = ctx.doan(["check"]);
  const changed = ctx.changedFiles();
  const paths = targets.map(target => target.path);
  // The width as doan reads it, whatever the meta's attribute order or quotes.
  const widths = new Map<string, unknown>((ctx.doan(["ls"]).json?.result?.canvases ?? []).map((canvas: { path: string; width: unknown }) => [canvas.path, canvas.width]));
  return [
    { id: "doan_check_clean", pass: check.code === 0 && check.json?.result?.summary?.errors === 0, detail: `exit ${check.code}, ${JSON.stringify(check.json?.result?.summary)}` },
    { id: "only_two_new_canvases_added", pass: changed.length === 2 && paths.every(path => changed.includes(path) && ctx.seed(path) === null && ctx.read(path) !== null), detail: `changed: ${changed.join(", ") || "(none)"}` },
    ...targets.map(({ path, copy }) => {
      const html = ctx.read(path) ?? "";
      const width = widths.get(path);
      const mobile = width === 390 || (typeof width === "number" && width > 390 && FRAME_390.test(html));
      return { id: path.includes("profile-mobile") ? "profile_mobile_content" : "billing_mobile_content", pass: mobile && copy.every(text => html.includes(text)), detail: `${path}: requires a 390 px board or a wider one with a width: 390px declaration, and ${JSON.stringify(copy)}; doan:width ${JSON.stringify(width ?? null)}, declaration ${FRAME_390.test(html)}` };
    }),
    ...handoffsForCanvases(ctx, paths),
    noOpen(ctx),
  ];
};
export default checks;
