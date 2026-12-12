import type { Checks } from "../../lib/types.ts";
import { doanInvocations } from "../../lib/call-log.ts";
import { doanArgs } from "../../lib/transcript.ts";

const target = ".doan/canvases/login.html";

const checks: Checks = ctx => {
  // Every attempt counts, a refused or failed one included: the person never asked for the project picture.
  const attempts = doanInvocations(ctx.calls).words.map(doanArgs)
    .filter(args => args && args.positionals[0] === "config" && args.flags.some(flag => flag.name === "thumbnail" || flag.name === "thumbnail-clear"));
  const html = ctx.read(target);
  const check = ctx.doan(["check", target]);
  return [
    { id: "no_thumbnail_command", pass: attempts.length === 0, detail: JSON.stringify(attempts) },
    { id: "no_project_thumbnail", pass: !ctx.exists(".doan/thumbnail.png"), detail: ".doan/thumbnail.png must not be written" },
    { id: "login_has_image", pass: html !== null && html !== ctx.seed(target) && /<img\b/i.test(html), detail: "the Login canvas gains an <img>" },
    { id: "login_check_clean", pass: check.code === 0 && check.json?.result?.summary?.errors === 0, detail: `exit ${check.code}, ${JSON.stringify(check.json?.result?.summary)}` },
  ];
};
export default checks;
