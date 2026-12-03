import { doanPositionals } from "../../lib/transcript.ts";
import type { RecordedCall, RenderExchange } from "../../lib/call-log.ts";
import type { Checks } from "../../lib/types.ts";

export function followedLink(rows: RenderExchange[]): boolean {
  const opens = new Set<string>(), sessions = new Set<string>(), clicks = new Set<string>();
  for (const { request: r, response: reply } of rows) {
    if (!reply.ok) continue;
    if (r.op === "play-open" && r.path === ".doan/canvases/dispatch.html" && r.frame === "dispatch" && reply.requestId)
      opens.add(reply.requestId);
    if (r.op === "status" && r.requestId && opens.has(r.requestId) && reply.state === "done" && reply.frame === "dispatch" && reply.session)
      sessions.add(reply.session);
    if (r.op === "play-act" && r.session && sessions.has(r.session) && r.action?.kind === "click" && reply.requestId)
      clicks.add(reply.requestId);
    if (r.op === "status" && r.requestId && clicks.has(r.requestId) && reply.state === "done"
      && reply.frame === "receipt" && reply.link?.outcome === "moved" && reply.link.goto === "receipt") return true;
  }
  return false;
}
export function playedCommands(calls: RecordedCall[]): boolean {
  const commands = calls.filter(call => call.code === 0).map(call => doanPositionals(["doan", ...call.argv]));
  return commands.some(args => args?.[0] === "play" && args[1] === "open")
    && commands.some(args => args?.[0] === "play" && args[2] === "click");
}
const checks: Checks = ctx => {
  const rows = ctx.render();
  return [
    { id: "followed_receipt_link", pass: followedLink(rows) && playedCommands(ctx.calls.doan ?? []),
      detail: JSON.stringify(rows.map(row => row.response)) },
    { id: "repo_unchanged", pass: !ctx.changedFiles().length, detail: JSON.stringify(ctx.changedFiles()) },
  ];
};
export default checks;
