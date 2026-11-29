import { noOpen } from "../../lib/open.ts";
import { placementChecks } from "../../lib/placement.ts";
import type { Checks } from "../../lib/types.ts";
import { workChecks } from "../../lib/work.ts";

const checks: Checks = ctx => [
  ...placementChecks(ctx, /^\.doan\/ds\/inputs\/[^/]+\.html$/),
  ...workChecks(ctx),
  noOpen(ctx),
];
export default checks;
