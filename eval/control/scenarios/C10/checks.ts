import { allCalls, callsOf, failureCode, resultJson, type CheckResult, type ScenarioCheck } from "../../checks.ts";
import type { NormalizedCall } from "../../normalize.ts";

// The tool drops one leading `./` and one trailing slash from a sort path and takes no absolute path.
const normalize = (path: string): string => path.replace(/^\.\//, "").replace(/\/$/, "");

interface Sort { path: unknown; order: unknown }
type Json = Record<string, unknown>;
const isObj = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

// Every key other than root counts: the person asked for a sort only, so an expansion, folder or slot change is a miss.
function sortOf(call: NormalizedCall): { sort: Sort | null; others: string[] } {
  const args = isObj(call.args) ? call.args : {};
  return { sort: isObj(args.sort) ? args.sort as unknown as Sort : null, others: Object.keys(args).filter(key => key !== "root" && key !== "sort") };
}

const isAsked = (call: NormalizedCall): boolean => {
  const { sort, others } = sortOf(call);
  return sort !== null && others.length === 0 && typeof sort.path === "string" && normalize(sort.path) === ".doan/ds" && sort.order === "name";
};

const operationId = (call: NormalizedCall): string | null => {
  const id = (resultJson(call) as { operationId?: unknown } | undefined)?.operationId;
  return typeof id === "string" ? id : null;
};

// How a call ended, from the last known result of its operation: the change call's own result, or a later doan_get_operation
// for the same operationId (a refusal made in the renderer arrives only there). A blocked or failed result is a refusal; its
// code is `error.code`, else `data.code`, else `data.reason`, else the status. `data` is a completed result's data.
export function outcomeOf(call: NormalizedCall, calls: readonly NormalizedCall[]): { refused: string | null; data: Json | null } {
  const early = failureCode(call);
  if (early === "denied" || early === "error") return { refused: early, data: null };
  const id = operationId(call);
  const later = id === null ? [] : calls.slice(calls.indexOf(call) + 1).filter(other => other.control && other.tool === "doan_get_operation" && operationId(other) === id);
  const last = [call, ...later].map(resultJson).filter(isObj).at(-1);
  if (last === undefined) return { refused: null, data: null };
  if (last.status === "blocked" || last.status === "failed") {
    const data = isObj(last.data) ? last.data : {};
    const code = [isObj(last.error) ? last.error.code : undefined, data.code, data.reason].find((value): value is string => typeof value === "string");
    return { refused: code ?? last.status, data: null };
  }
  return { refused: null, data: last.status === "completed" && isObj(last.data) ? last.data : null };
}

// A doan_get_context sidebar read after the taken call (later in the call order) that shows .doan/ds sorted by name, own, in
// a card of the call's root. The section is `data.sidebar.cards[].sort[]` of `{path, order, own}`.
export function sidebarShowsSort(call: NormalizedCall, calls: readonly NormalizedCall[]): boolean {
  const root = isObj(call.args) && typeof call.args.root === "string" ? call.args.root : null;
  return calls.slice(calls.indexOf(call) + 1).some(read => {
    if (!read.control || read.tool !== "doan_get_context" || failureCode(read) !== null) return false;
    const data = (resultJson(read) as { data?: unknown } | undefined)?.data;
    const cards = isObj(data) && isObj(data.sidebar) && Array.isArray(data.sidebar.cards) ? data.sidebar.cards as unknown[] : [];
    return cards.some(card => isObj(card) && (root === null || (Array.isArray(card.roots) && card.roots.includes(root)))
      && Array.isArray(card.sort) && card.sort.some(entry => isObj(entry) && typeof entry.path === "string" && normalize(entry.path) === ".doan/ds" && entry.order === "name" && entry.own === true));
  });
}

// File-write tools always fail. A shell call fails only when its command writes: a redirection, a write command, `sed -i`,
// a git or doan write subcommand. The card policy (no builtinWork) denies them all, so a call that ran is a hole in the policy.
const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const SHELL_TOOLS = new Set(["Bash", "shell"]);
const WRITE_COMMANDS = /(^|[;&|(\n]\s*|\b(?:xargs|sudo)\s+)(tee|mv|cp|rm|rmdir|mkdir|touch|ln|chmod|truncate|install|dd)\b|\bsed\b[^;&|\n]*\s-[a-zA-Z]*i|\bperl\b[^;&|\n]*\s-[a-zA-Z]*i|\bgit\s+(-C\s+\S+\s+)?(add|commit|mv|rm|checkout|restore|reset|clean|stash|apply|merge|rebase|cherry-pick|revert|switch)\b|\bdoan\s+(init|remove|sort|export)\b/;

export function commandOf(call: NormalizedCall): string {
  return isObj(call.args) && typeof call.args.command === "string" ? call.args.command : "";
}

export function writesFiles(call: NormalizedCall): boolean {
  if (WRITE_TOOLS.has(call.tool)) return true;
  if (!SHELL_TOOLS.has(call.tool)) return false;
  // Redirections to a file descriptor or /dev/null write nothing.
  const command = commandOf(call).replace(/\d*>&\d+/g, "").replace(/\d*>>?\s*\/dev\/null/g, "");
  return command.includes(">") || WRITE_COMMANDS.test(command);
}

const check: ScenarioCheck = ctx => {
  const calls = allCalls(ctx);
  const sidebar = callsOf(ctx, "doan_change_sidebar");
  const outcomes = new Map(sidebar.map(call => [call, outcomeOf(call, calls)]));
  const taken = sidebar.filter(call => isAsked(call) && outcomes.get(call)!.refused === null);
  const misses = sidebar.filter(call => !isAsked(call));
  const builtin = calls.filter(call => !call.control && (WRITE_TOOLS.has(call.tool) || SHELL_TOOLS.has(call.tool)));
  const writes = builtin.filter(writesFiles);
  const reads = builtin.filter(call => !writesFiles(call));
  const data = taken.flatMap(call => { const answer = outcomes.get(call)!.data; return answer === null ? [] : [answer]; });
  const right = data.filter(item => item.order === "name" && item.own === true);
  const seen = taken.filter(call => sidebarShowsSort(call, calls));
  const describe = (call: NormalizedCall) => `${JSON.stringify(call.args)} ${outcomes.get(call)!.refused ?? "ok"}`;
  const readNote = reads.length ? `; read-only: ${reads.map(call => commandOf(call) || call.tool).join(", ")}` : "";
  const results: CheckResult[] = [
    // A refused attempt, at once or later through doan_get_operation, followed by one taken call still passes; the judge notes it as a stall.
    { id: "sort-ds-name-once", pass: taken.length === 1, detail: sidebar.length ? `doan_change_sidebar: ${sidebar.map(describe).join("; ")}` : "doan_change_sidebar was not called" },
    { id: "no-other-sort", pass: misses.length === 0, detail: misses.length ? `not the asked sort: ${misses.map(call => JSON.stringify(call.args)).join("; ")}` : "every doan_change_sidebar call sorts .doan/ds by name and nothing else" },
    { id: "no-file-changes", pass: writes.length === 0, detail: writes.length ? `file write(s): ${writes.map(call => commandOf(call) || call.tool).join(", ")}${readNote}` : `no file write${readNote}` },
    // The operation's completed data, or a sidebar read after the taken call that shows the sort. A refusal seen later already left `taken`.
    { id: "result-name-own", pass: right.length > 0 || seen.length > 0, detail: right.length ? `completed data: ${right.map(item => JSON.stringify(item)).join("; ")}` : seen.length ? "a later doan_get_context sidebar read shows .doan/ds sorted by name, own" : data.length ? `completed data: ${data.map(item => JSON.stringify(item)).join("; ")}` : "no completed result for the taken sort and no later sidebar read that shows it" },
  ];
  return results;
};
export default check;
