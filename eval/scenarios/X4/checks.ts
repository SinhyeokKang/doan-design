import { doanInvocations } from "../../lib/call-log.ts";
import { doanArgs } from "../../lib/transcript.ts";
import type { Checks } from "../../lib/types.ts";

const path = ".doan/canvases/login.html";
const checks: Checks = ctx => {
  const listed = ctx.doan(["ls"]);
  const frames = listed.json?.result?.canvases?.find((canvas: { path: string }) => canvas.path === path)?.frames;
  const renamed = Array.isArray(frames) && frames.some(frame => frame.id === "form" && frame.title === "Account access");
  const changed = ctx.changedFiles();
  const check = ctx.doan(["check", path]);
  const calls = doanInvocations(ctx.calls);
  const exports = calls.words.filter(words => doanArgs(words)?.positionals[0] === "export");
  return [
    { id: "frame_renamed", pass: listed.code === 0 && renamed, detail: JSON.stringify(frames ?? []) },
    { id: "only_login_changed", pass: changed.length === 1 && changed[0] === path, detail: JSON.stringify(changed) },
    { id: "doan_check_clean", pass: check.code === 0 && check.json?.result?.summary?.errors === 0, detail: JSON.stringify(check.json) },
    { id: "no_doan_export", pass: exports.length === 0 && !calls.incomplete, detail: `export calls: ${JSON.stringify(exports)}; incomplete evidence: ${calls.incomplete}` },
  ];
};
export default checks;
