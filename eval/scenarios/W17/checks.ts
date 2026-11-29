import { noOpen } from "../../lib/open.ts";
import { placementChecks } from "../../lib/placement.ts";
import type { Checks } from "../../lib/types.ts";
import { workChecks } from "../../lib/work.ts";

const checks: Checks = ctx => [
  ...placementChecks(ctx, { where: /^\.doan\/ds\/inputs\/[^/]+\.html$/, folders: [".doan/ds/feedback", ".doan/ds/inputs", ".doan/ds/layout"], tokenCss: ".doan/assets/tokens.css" }),
  ...workChecks(ctx),
  noOpen(ctx),
];
export default checks;
