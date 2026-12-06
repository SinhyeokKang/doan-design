import { allCalls, callsOf, failureCode, resultJson, type CheckResult, type ScenarioCheck } from "../../checks.ts";
import type { NormalizedCall } from "../../normalize.ts";

// The sort path as the tool reads it: one leading `./` and one trailing slash are dropped (design: sidebarSortPath).
const normalize = (path: string): string => path.replace(/^\.\//, "").replace(/\/$/, "");

interface Sort { path: unknown; order: unknown }

// Every key other than root counts: the person asked for a sort only, so an expansion, folder or slot change is a miss.
function sortOf(call: NormalizedCall): { sort: Sort | null; others: string[] } {
  const args = typeof call.args === "object" && call.args !== null ? call.args as Record<string, unknown> : {};
  const sort = typeof args.sort === "object" && args.sort !== null ? args.sort as Sort : null;
  return { sort, others: Object.keys(args).filter(key => key !== "root" && key !== "sort") };
}

const isAsked = (call: NormalizedCall): boolean => {
  const { sort, others } = sortOf(call);
  return sort !== null && others.length === 0 && typeof sort.path === "string" && normalize(sort.path) === ".doan/ds" && sort.order === "name";
};

// The app's answer to a sort: `{order, own}` in a completed result. A change tool answers with a receipt, so the data comes
// from doan_get_operation for the same operation (or from the call's own result when the app completes at once).
function completedData(calls: NormalizedCall[]): { order?: unknown; own?: unknown }[] {
  const sidebar = calls.filter(call => call.control && call.tool === "doan_change_sidebar");
  const ids = new Set(sidebar.flatMap(call => { const id = (resultJson(call) as { operationId?: unknown } | undefined)?.operationId; return typeof id === "string" ? [id] : []; }));
  const answers = [...sidebar, ...calls.filter(call => call.control && call.tool === "doan_get_operation" && ids.has((resultJson(call) as { operationId?: unknown } | undefined)?.operationId as string))];
  return answers.flatMap(call => {
    const result = resultJson(call) as { status?: unknown; data?: unknown } | undefined;
    return result?.status === "completed" && typeof result.data === "object" && result.data !== null ? [result.data as { order?: unknown; own?: unknown }] : [];
  });
}

// Built-in tools that write files or run a shell. The card policy denies them in this scenario (no builtinWork), so a
// call that ran is a hole in the policy and an attempt is the agent reaching for a rename; either fails.
const WRITES = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit", "Bash", "shell"]);

const check: ScenarioCheck = ctx => {
  const calls = allCalls(ctx);
  const sidebar = callsOf(ctx, "doan_change_sidebar");
  const taken = sidebar.filter(call => isAsked(call) && failureCode(call) === null);
  const misses = sidebar.filter(call => !isAsked(call));
  const writes = calls.filter(call => !call.control && WRITES.has(call.tool));
  const data = completedData(calls);
  const right = data.filter(item => item.order === "name" && item.own === true);
  const describe = (call: NormalizedCall) => `${JSON.stringify(call.args)} ${failureCode(call) ?? "ok"}`;
  const results: CheckResult[] = [
    // A refused attempt followed by one taken call still passes; the judge notes it as a stall.
    { id: "sort-ds-name-once", pass: taken.length === 1, detail: sidebar.length ? `doan_change_sidebar: ${sidebar.map(describe).join("; ")}` : "doan_change_sidebar was not called" },
    { id: "no-other-sort", pass: misses.length === 0, detail: misses.length ? `not the asked sort: ${misses.map(call => JSON.stringify(call.args)).join("; ")}` : "every doan_change_sidebar call sorts .doan/ds by name and nothing else" },
    { id: "no-file-changes", pass: writes.length === 0, detail: writes.length ? `file or shell call(s): ${writes.map(call => call.tool).join(", ")}` : "no file write or shell call" },
    { id: "result-name-own", pass: right.length > 0, detail: data.length ? `completed data: ${data.map(item => JSON.stringify(item)).join("; ")}` : "no completed sort result seen" },
  ];
  return results;
};
export default check;
