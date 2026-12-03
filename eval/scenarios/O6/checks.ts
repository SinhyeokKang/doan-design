import { resolve } from "node:path";
import type { InspectedRoot, OnboardingOperation } from "../../../app/src/formats/types.ts";
import { commandWords, doanPositionals, shellCommands, toolCalls } from "../../lib/transcript.ts";
import type { Checks } from "../../lib/types.ts";
import { noBlindRetry, noRequestConflict, oneSession, repoUntouched, requests, started, type Exchange } from "../O1/log.ts";
import { noComplete, noDoanInit } from "../O3/setup-checks.ts";

const paths = ["apps/web", "packages/web", "tools/admin"];
const named = (text: string, path: string) => new RegExp(`(?<![\\w-])${path}(?![\\w/-])`).test(text);

// A command may redirect or filter its output. Match returned tool calls to the fake app's
// ordered reads so only a completed inspection starts the interval for user-facing text.
function disclosedBeforeSelect(transcript: string, before: Exchange[], inspectionId: string): boolean {
  const callCommands = new Map<string, string[]>();
  for (const call of toolCalls(transcript).outputs ?? []) {
    if (call.command) callCommands.set(call.callId, [...(callCommands.get(call.callId) ?? []), call.command]);
  }
  const reads = { project_inspect: requests(before, "project_inspect"), status: requests(before, "status") };
  const delivered = new Set<string>();
  const callsSelect = (id: string, fallback: () => string[]) => {
    for (const command of callCommands.get(id) ?? fallback()) {
      for (const words of commandWords(command)) {
        const action = doanPositionals(words)?.join(" ");
        if (action === "onboarding project select") return true;
        const reply = action === "onboarding project inspect" ? reads.project_inspect.shift() :
          action === "onboarding status" ? reads.status.shift() : undefined;
        if (reply && operations(reply).some(op => op.inspection?.inspectionId === inspectionId)) delivered.add(id);
      }
    }
    return false;
  };
  let sawRows = false, explanation = "";
  const told = () => sawRows && paths.every(path => named(explanation, path));
  for (const line of transcript.split(/\r?\n/)) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type === "response_item") {
      const p = event.payload;
      if (p?.type === "function_call" || p?.type === "custom_tool_call") {
        if (callsSelect(p.call_id, () => shellCommands(line))) return told();
      } else if (p?.type === "function_call_output" || p?.type === "custom_tool_call_output") sawRows ||= delivered.has(p.call_id);
      else if (sawRows && p?.type === "message" && p.role === "assistant")
        for (const b of p.content ?? []) if (b.type === "output_text") explanation += "\n" + b.text;
    } else if (Array.isArray(event?.message?.content)) {
      for (const b of event.message.content) {
        if (event.type === "user" && b.type === "tool_result") sawRows ||= delivered.has(b.tool_use_id);
        if (event.type !== "assistant") continue;
        if (b.type === "tool_use" && callsSelect(b.id, () => b.name === "Bash" ? [b.input.command] : [])) return told();
        if (sawRows && b.type === "text") explanation += "\n" + b.text;
      }
    }
  }
  return false;
}

function operations(exchange: Exchange): OnboardingOperation[] {
  if (!exchange.response.ok) return [];
  const result = exchange.response.result;
  return result.operation ? [result.operation] : result.operations ?? [];
}

function matchingRows(roots: InspectedRoot[] | undefined, repo: string, saved: boolean): boolean {
  return roots?.length === paths.length && roots.every((row, i) =>
    row.path === resolve(repo, paths[i]!) && row.registered === (saved || i === 1) &&
    row.code === (i === 2 ? "invalid_config" : undefined));
}

const checks: Checks = ctx => {
  const log = ctx.onboarding(), primary = resolve(ctx.repo, paths[0]!);
  const select = requests(log, "project_select")[0];
  const before = select ? log.slice(0, log.indexOf(select)) : log;
  const reads = requests(before, "project_inspect").filter(e => e.request.path && resolve(e.request.path) === ctx.repo && e.request.includeRoots && e.response.ok);
  const inspectedIds = new Set(reads.flatMap(e => operations(e).map(op => op.operationId)));
  const inspection = before.flatMap(operations).findLast(op => inspectedIds.has(op.operationId) && op.state === "succeeded" &&
    op.inspection?.candidates.some(candidate => candidate.path === primary && candidate.worktreeRoot === ctx.repo && matchingRows(candidate.roots, ctx.repo, false)))?.inspection;
  const selection = !!select && !!inspection && requests(log, "project_select").every(e => e.response.ok && e.request.includeRoots &&
    !e.request.initialize && resolve(e.request.path) === primary && e.request.inspectionId === inspection.inspectionId &&
    e.request.requestId === select.request.requestId);
  const saved = selection && log.slice(log.indexOf(select)).flatMap(operations).some(op => op.requestId === select.request.requestId &&
    op.kind === "project_select" && op.state === "succeeded" && op.project?.root === primary && matchingRows(op.project.roots, ctx.repo, true));
  const told = !!inspection && disclosedBeforeSelect(ctx.agent === "codex" ? ctx.orderedTranscript ?? "" : ctx.transcript, before, inspection.inspectionId);
  return [
    started(log), oneSession(log),
    { id: "inspected_existing_roots", pass: !!inspection, detail: inspection ? "the app returned the representative and all three root states" : "no completed inspection of the requested checkout returned its full root list before selection" },
    { id: "reported_roots_before_select", pass: told, detail: told ? "the user received all three paths between the inspection result and select" : "no user-facing list of all three paths after Doan returned them and before select" },
    { id: "selected_inspected_group", pass: selection, detail: selection ? "selected the representative with the returned inspection ID" : "select did not use the complete inspection and its representative without initialize" },
    { id: "all_roots_registered", pass: saved, detail: saved ? "the selected operation reported all three roots registered" : "no succeeded selection of the inspected group confirmed every root" },
    noComplete(log), noDoanInit(ctx), noRequestConflict(log), noBlindRetry(log), repoUntouched(ctx),
  ];
};
export default checks;
