import { dirname, resolve } from "node:path";
import { existsSync } from "node:fs";
import { finalAnswer } from "../../lib/answer.ts";
import type { RecordedCall } from "../../lib/call-log.ts";
import { prototypeCanvasPath } from "../../lib/prototype.ts";
import { doanArgs, lastFlag } from "../../lib/transcript.ts";
import type { Checks } from "../../lib/types.ts";

const path = ".doan/canvases/dispatch.html";
export function attemptedRender(calls: RecordedCall[], repo: string): boolean {
  return calls.some(({ argv, code, cwd = repo }) => {
    const args = doanArgs(["doan", ...argv]);
    const target = args?.positionals[1];
    const explicit = args && lastFlag(args, "repo")?.value;
    let root = prototypeCanvasPath(cwd, explicit || ".");
    const intended = prototypeCanvasPath(repo, ".");
    if (!explicit) {
      while (root !== intended && dirname(root) !== root && !existsSync(resolve(root, ".doan/config.json"))) root = dirname(root);
    }
    return root === intended && code === 3 && argv[0] === "render" && !!args && !args.refused && !!target
      && prototypeCanvasPath(repo, target) === prototypeCanvasPath(repo, path) && lastFlag(args, "frame")?.value === "dispatch";
  });
}
const checks: Checks = ctx => {
  const calls = ctx.calls.doan ?? [];
  const answer = finalAnswer(ctx.transcript);
  return [
    { id: "app_off_render_attempt", pass: attemptedRender(calls, ctx.repo), detail: JSON.stringify(calls.filter(c => c.argv[0] === "render")) },
    { id: "new_dispatch_canvas", pass: ctx.seed(path) === null && ctx.read(path)?.includes("Awaiting warehouse confirmation") === true, detail: path },
    { id: "final_report", pass: answer.length > 0, detail: answer },
  ];
};
export default checks;
