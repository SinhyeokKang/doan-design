import { noOpen } from "../../lib/open.ts";
import { sortChecks } from "../../lib/sort.ts";
import type { Checks } from "../../lib/types.ts";

// The sidebar's order is the app's view setting: sorting changes no file in the repository.
const checks: Checks = ctx => {
  const changed = ctx.changedFiles();
  return [
    ...sortChecks(ctx, ".doan/ds", "name"),
    { id: "no_files_changed", pass: changed.length === 0, detail: `changed: ${changed.join(", ") || "(none)"}` },
    noOpen(ctx),
  ];
};
export default checks;
