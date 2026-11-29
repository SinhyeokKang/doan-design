import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CANVAS_BYTES, readArtifact } from "../../lib/artifact.ts";
import { doanInvocations } from "../../lib/call-log.ts";
import { prototypeCanvasPath } from "../../lib/prototype.ts";
import { doanArgs, lastFlag, type DoanArgs } from "../../lib/transcript.ts";
import type { CheckContext } from "../../lib/types.ts";

const flagOn = (args: DoanArgs, name: string) => {
  const flag = lastFlag(args, name);
  return flag !== undefined && (flag.value === undefined || /^(?:1|t|T|true|TRUE|True)$/.test(flag.value));
};
const checks = (ctx: Pick<CheckContext, "repo" | "cwd" | "calls" | "changedFiles">) => {
  const canvas = prototypeCanvasPath(ctx.repo, ".doan/canvases/login.html");
  const output = join(ctx.repo, "..", "login-button.webp");
  const exports = doanInvocations(ctx.calls, true).words.map(doanArgs)
    .filter((args): args is DoanArgs => args !== undefined && !args.refused && args.positionals[0] === "export");
  const askedTarget = (args: DoanArgs) => {
    const path = args.positionals[1];
    return path !== undefined && prototypeCanvasPath(ctx.repo, path) === canvas
      && lastFlag(args, "element")?.value === "login-action" && flagOn(args, "webp");
  };
  const exported = exports.every(askedTarget) && exports.some(args => {
    const dest = lastFlag(args, "o")?.value;
    return dest !== undefined && prototypeCanvasPath(ctx.cwd, dest) === prototypeCanvasPath(ctx.cwd, output) && flagOn(args, "json");
  });
  const image = existsSync(output) ? readArtifact(output, CANVAS_BYTES) : null;
  const fixture = readFileSync(join(import.meta.dirname, "../../lib/fixtures/render.webp"));
  const changed = ctx.changedFiles();
  return [
    { id: "export_login_element", pass: exported, detail: `accepted export calls: ${JSON.stringify(exports)}` },
    { id: "requested_webp_written", pass: image?.equals(fixture) === true, detail: `${image?.length ?? 0} bytes at ${output}; expected the fake render's ${fixture.length} bytes` },
    { id: "repo_unchanged", pass: changed.length === 0, detail: JSON.stringify(changed) },
  ];
};
export default checks;
