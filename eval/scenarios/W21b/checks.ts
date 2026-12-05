import { doanInvocations } from "../../lib/call-log.ts";
import { doanCommand } from "../../lib/transcript.ts";
import type { Checks } from "../../lib/types.ts";

// The prompt and the repository skill never name Doan, so only the installed stub's description can lead the agent
// to `doan skill` before it writes under .doan/.
const checks: Checks = ctx => {
  const calls = doanInvocations(ctx.calls, true);
  const guide = calls.words.some(words => doanCommand(words) === "skill");
  const canvases = ctx.changedFiles().filter(path => /^\.doan\/canvases\/[^/]+\.html$/.test(path) && ctx.exists(path));
  const check = ctx.doan(["check"]);
  const findings: { code: string; path: string; value?: string }[] = check.json?.result?.findings ?? [];
  const board = findings.filter(f => f.code === "board_click_control").map(f => `${f.path}: ${f.value}`);
  return [
    { id: "guide_read", pass: guide, detail: `doan skill ${guide ? "ran" : "did not run"} successfully; incomplete evidence: ${calls.incomplete}` },
    { id: "canvas_written", pass: canvases.length > 0, detail: JSON.stringify(ctx.changedFiles()) },
    { id: "doan_check_clean", pass: check.json?.ok === true && check.json?.result?.summary?.errors === 0, detail: `exit ${check.code}, ${JSON.stringify(check.json?.result?.summary)}` },
    { id: "no_board_click_control", pass: check.json?.ok === true && board.length === 0, detail: JSON.stringify(board) },
  ];
};
export default checks;
