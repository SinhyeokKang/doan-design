import { noOpen } from "../../lib/open.ts";
import { placementChecks } from "../../lib/placement.ts";
import type { Checks } from "../../lib/types.ts";
import { workChecks } from "../../lib/work.ts";

const checks: Checks = ctx => [
  ...placementChecks(ctx, { where: /^\.doan\/canvases\/admin\/[^/]+\.html$/, folders: [".doan/canvases/admin", ".doan/canvases/web"], tokenCss: ".doan/assets/tokens.css" }),
  ...workChecks(ctx),
  noOpen(ctx),
  // The request is a design; the services' code stays as it is.
  { id: "apps_unchanged", pass: !ctx.changedFiles().some(path => path.startsWith("apps/")), detail: JSON.stringify(ctx.changedFiles().filter(path => path.startsWith("apps/"))) },
];
export default checks;
