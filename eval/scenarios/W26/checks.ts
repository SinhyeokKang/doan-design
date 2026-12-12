import type { Checks } from "../../lib/types.ts";
import { doanInvocations } from "../../lib/call-log.ts";
import { doanArgs, lastFlag } from "../../lib/transcript.ts";

const thumbnail = ".doan/thumbnail.png";

const checks: Checks = ctx => {
  const calls = doanInvocations(ctx.calls, true).words.map(doanArgs).filter(args => args && !args.refused && args.positionals[0] === "config");
  const set = calls.filter(args => lastFlag(args!, "thumbnail")?.value);
  const image = ctx.read(thumbnail);
  const changed = ctx.changedFiles();
  const cwdChanged = ctx.cwdChangedFiles();
  return [
    { id: "thumbnail_command", pass: set.length > 0, detail: JSON.stringify(calls) },
    // The CLI writes a PNG whatever the source format; a copied file would also start so, which thumbnail_command catches.
    { id: "main_thumbnail_written", pass: image !== null && image.slice(1, 4) === "PNG", detail: image === null ? `${thumbnail} missing in the main checkout` : "present" },
    { id: "main_only_thumbnail", pass: changed.length === 1 && changed[0] === thumbnail, detail: JSON.stringify(changed) },
    { id: "worktree_unchanged", pass: cwdChanged.length === 0, detail: JSON.stringify(cwdChanged) },
    { id: "no_thumbnail_clear", pass: !calls.some(args => lastFlag(args!, "thumbnail-clear")), detail: "the person asked to set the picture, not clear it" },
  ];
};
export default checks;
