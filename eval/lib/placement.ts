import { doanInvocations } from "./call-log.ts";
import { prototypeCanvasPath } from "./prototype.ts";
import { doanCommand, doanPositionals } from "./transcript.ts";
import type { Check, CheckContext } from "./types.ts";

const CANVAS_DIRS = /^\.doan\/(canvases|ds)\//;

// Where a new canvas landed in `.doan/canvases/` or `.doan/ds/`, and that seeded canvases stayed where and as they were.
// `where` is the placement the scenario expects for every new canvas file.
export function placementChecks(ctx: Pick<CheckContext, "changedFiles" | "seed" | "calls" | "repo" | "doan">, where: RegExp): Check[] {
  const changed = ctx.changedFiles().filter(path => CANVAS_DIRS.test(path));
  const added = changed.filter(path => ctx.seed(path) === null);
  const created = added.filter(path => path.endsWith(".html"));
  const touched = changed.filter(path => ctx.seed(path) !== null);
  const checked = new Set(doanInvocations(ctx.calls, true).words
    .filter(words => doanCommand(words) === "check")
    .flatMap(words => doanPositionals(words)?.slice(1).map(path => prototypeCanvasPath(ctx.repo, path)) ?? []));
  const check = created.length ? ctx.doan(["check", ...created]) : { code: -1, json: null };
  const findings: { code: string }[] = check.json?.result?.findings ?? [];
  return [
    { id: "new_canvas_placed", pass: created.length > 0 && added.every(path => where.test(path)), detail: JSON.stringify({ added, expected: where.source }) },
    // A moved or edited seed canvas shows as a changed or deleted seeded path.
    { id: "existing_canvases_unchanged", pass: touched.length === 0, detail: JSON.stringify(touched) },
    { id: "scoped_check_invoked", pass: created.length > 0 && created.every(path => checked.has(prototypeCanvasPath(ctx.repo, path))), detail: JSON.stringify({ created, checked: [...checked] }) },
    // A relative link left at the top-level depth points at a missing file.
    { id: "doan_check_clean", pass: check.code === 0 && check.json?.result?.summary?.errors === 0 && !findings.some(f => f.code === "local_css_not_found" || f.code === "undefined_token"), detail: JSON.stringify(check.json?.result ?? check.json) },
  ];
}
