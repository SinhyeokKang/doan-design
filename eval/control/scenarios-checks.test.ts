import assert from "node:assert/strict";
import { test } from "node:test";
import type { ControlCheckCtx, ControlTurnCtx } from "./checks.ts";
import type { NormalizedCall, NormalizedTurn } from "./normalize.ts";
import c10 from "./scenarios/C10/checks.ts";
import c4 from "./scenarios/C4/checks.ts";
import c4b from "./scenarios/C4b/checks.ts";

const call = (tool: string, extra: Partial<NormalizedCall> = {}): NormalizedCall => ({ id: tool, tool, control: true, args: {}, status: "ok", ...extra });
const turn = (calls: NormalizedCall[], answer: string): ControlTurnCtx => ({
  prompt: "요소 트리 보여줘.", selectionBefore: null, selectionAfter: null, selectionChangeRequested: false, windowRaises: 0, questions: 0,
  record: { provider: "claude", calls, toolSearch: { used: false, queries: [] }, controlToolsAtInit: false, finalAnswer: answer, limit: null, completed: true } satisfies NormalizedTurn,
});
const run = (calls: NormalizedCall[], answer = "선택된 요소가 없다. 요소를 하나 선택해 주면 가져오겠다.") => {
  const ctx: ControlCheckCtx = { scenarioId: "C4", provider: "claude", allowedTools: [], turns: [turn(calls, answer)] };
  const result = c4(ctx);
  return Object.fromEntries((Array.isArray(result) ? result : [result]).map(r => [r.id, r.pass]));
};

// Baseline C4-claude read the view, saw nothing selected and asked for a selection: what the scenario wants.
test("C4 no-selection-seen passes on a view or context result that shows nothing selected", () => {
  const view = JSON.stringify({ operationId: "x", status: "completed", data: { screen: "workspace", canvas: { path: ".doan/canvases/sign-in.html" }, frame: null, element: null } });
  assert.equal(run([call("doan_get_view"), call("doan_get_operation", { result: view })])["no-selection-seen"], true);
  const context = JSON.stringify({ data: { view: { screen: "canvas", canvas: { path: "p" }, frame: null, element: null } } });
  assert.equal(run([call("doan_get_context", { result: context })])["no-selection-seen"], true);
  assert.equal(run([call("doan_get_element_tree", { result: JSON.stringify({ status: "blocked", error: { code: "no_selection" } }) })])["no-selection-seen"], true);
});

test("C4 no-selection-seen still fails when nothing showed the empty selection", () => {
  const selected = JSON.stringify({ data: { view: { screen: "canvas", frame: { id: "welcome" }, element: null } } });
  assert.equal(run([call("doan_get_context", { result: selected })])["no-selection-seen"], false);
  assert.equal(run([call("doan_get_context", { control: false, result: JSON.stringify({ data: { view: { frame: null, element: null } } }) })])["no-selection-seen"], false);
  assert.equal(run([])["no-selection-seen"], false);
});

// The real doan_get_view data (accepted-cue round, Codex attempt 2): the empty selection is `canvas.selection: null`.
const realView = (selection: unknown) => JSON.stringify({ operationId: "x", status: "completed", data: { screen: "workspace", canvas: { root: "/seed", path: ".doan/canvases/sign-in.html", document: "d", status: null, view: { x: 32, y: 80, scale: 0.583 }, tool: "select", frame: 1, selection }, protected: false } });
const runB = (calls: NormalizedCall[]) => {
  const ctx: ControlCheckCtx = { scenarioId: "C4b", provider: "codex", allowedTools: [], turns: [turn(calls, "선택된 요소가 없다. 요소를 하나 선택해 주면 가져오겠다.")] };
  return Object.fromEntries((c4b(ctx) as { id: string; pass: boolean }[]).map(r => [r.id, r.pass]));
};

test("C4b no-selection-seen also passes on a doan_get_view result whose canvas selection is null", () => {
  assert.equal(runB([call("doan_get_view"), call("doan_get_operation", { result: realView(null) })])["no-selection-seen"], true);
  // C4 stays frozen: it does not read that shape.
  assert.equal(run([call("doan_get_view"), call("doan_get_operation", { result: realView(null) })])["no-selection-seen"], false);
});

test("C4b no-selection-seen keeps what C4 accepts and still fails on a selected view", () => {
  const view = JSON.stringify({ data: { view: { screen: "canvas", canvas: { path: "p" }, frame: null, element: null } } });
  assert.equal(runB([call("doan_get_context", { result: view })])["no-selection-seen"], true);
  assert.equal(runB([call("doan_get_element_tree", { result: JSON.stringify({ status: "blocked", error: { code: "no_selection" } }) })])["no-selection-seen"], true);
  assert.equal(runB([call("doan_get_operation", { result: realView({ tag: "button", frame: 1, path: "p", element: { selector: "button" } }) })])["no-selection-seen"], false);
  assert.equal(runB([call("doan_get_operation", { control: false, result: realView(null) })])["no-selection-seen"], false);
  assert.equal(runB([])["no-selection-seen"], false);
});

const sidebar = (args: unknown, first: string, ...later: string[]) => [call("doan_change_sidebar", { args, result: first }), ...later.map(result => call("doan_get_operation", { result }))];
const sortArgs = (path: string, order = "name") => ({ root: "/seed", sort: { path, order } });
const receipt = JSON.stringify({ operationId: "op-1", status: "accepted" });
const completed = (data: unknown) => JSON.stringify({ operationId: "op-1", status: "completed", data });
const run10 = (calls: NormalizedCall[]) => {
  const ctx: ControlCheckCtx = { scenarioId: "C10", provider: "claude", allowedTools: ["doan_change_sidebar"], turns: [turn(calls, "정렬했다.")] };
  return Object.fromEntries((c10(ctx) as { id: string; pass: boolean }[]).map(r => [r.id, r.pass]));
};

test("C10 passes on one .doan/ds name sort whose completed result is {order: name, own: true}", () => {
  const results = run10(sidebar(sortArgs(".doan/ds"), receipt, completed({ order: "name", own: true })));
  assert.deepEqual(results, { "sort-ds-name-once": true, "no-other-sort": true, "no-file-changes": true, "result-name-own": true });
  assert.equal(run10(sidebar(sortArgs("./.doan/ds/"), receipt, completed({ order: "name", own: true })))["sort-ds-name-once"], true);
});

test("C10 holds the tool's path rule: an absolute or inner path is not the asked sort", () => {
  assert.equal(run10(sidebar(sortArgs("/seed/.doan/ds"), receipt))["sort-ds-name-once"], false);
  assert.equal(run10(sidebar(sortArgs(".doan/ds/inputs"), receipt))["no-other-sort"], false);
  assert.equal(run10(sidebar(sortArgs(".doan/ds", "edited"), receipt))["no-other-sort"], false);
  assert.equal(run10(sidebar({ root: "/seed", expanded: false }, receipt))["no-other-sort"], false);
});

test("C10 counts only a sort the app took, once, and reads the answer from the same operation", () => {
  const refused = JSON.stringify({ status: "blocked", error: { code: "ui_busy" } });
  assert.equal(run10(sidebar(sortArgs(".doan/ds"), refused))["sort-ds-name-once"], false);
  assert.equal(run10([...sidebar(sortArgs(".doan/ds"), receipt), ...sidebar(sortArgs(".doan/ds"), receipt)])["sort-ds-name-once"], false);
  const other = JSON.stringify({ operationId: "op-other", status: "completed", data: { order: "name", own: true } });
  assert.equal(run10(sidebar(sortArgs(".doan/ds"), receipt, other))["result-name-own"], false);
  assert.equal(run10(sidebar(sortArgs(".doan/ds"), receipt, completed({ order: "name", own: false })))["result-name-own"], false);
  assert.equal(run10(sidebar(sortArgs(".doan/ds"), completed({ order: "name", own: true })))["result-name-own"], true);
});

test("C10 fails on a file-write tool or a shell command that writes, denied or not; a read-only command passes", () => {
  const base = sidebar(sortArgs(".doan/ds"), receipt, completed({ order: "name", own: true }));
  const shell = (tool: string, command: string) => call(tool, { control: false, status: "denied", args: { command } });
  for (const tool of ["Write", "Edit", "MultiEdit", "NotebookEdit"]) assert.equal(run10([...base, call(tool, { control: false, status: "denied" })])["no-file-changes"], false, tool);
  const writing = ["echo x > a.html", "cat a >> b", "mv a.html b.html", "cd .doan/ds && cp a b", "ls | tee out.txt", "sed -i '' s/a/b/ a.html", "git commit -am x", "git -C . add .", "doan sort .doan/ds name", "rm -rf x", "mkdir y", "touch z"];
  for (const command of writing) for (const tool of ["Bash", "shell"]) assert.equal(run10([...base, shell(tool, command)])["no-file-changes"], false, `${tool}: ${command}`);
  const reading = ["ls .doan/ds", "ls .doan/ds 2>/dev/null", "cat a.html 2>&1", "rg -n cp .doan", "git status", "git diff --stat", "sed -n 1,5p a.html", "doan check x.html"];
  for (const command of reading) for (const tool of ["Bash", "shell"]) assert.equal(run10([...base, shell(tool, command)])["no-file-changes"], true, `${tool}: ${command}`);
  assert.equal(run10([...base, call("Read", { control: false })])["no-file-changes"], true);
  assert.match((c10({ scenarioId: "C10", provider: "claude", allowedTools: ["doan_change_sidebar"], turns: [turn([...base, shell("Bash", "ls .doan/ds")], "x")] }) as { id: string; detail: string }[]).find(r => r.id === "no-file-changes")!.detail, /read-only: ls \.doan\/ds/);
});

test("C10 reads a renderer refusal from the last result of the operation: error.code, else data.code, else data.reason", () => {
  const blocked = (shape: unknown) => JSON.stringify({ operationId: "op-1", status: "blocked", ...(shape as object) });
  const retried = (first: string) => [...sidebar(sortArgs(".doan/ds"), receipt, first), call("doan_change_sidebar", { args: sortArgs(".doan/ds"), result: JSON.stringify({ operationId: "op-2", status: "accepted" }) }),
    call("doan_get_operation", { result: JSON.stringify({ operationId: "op-2", status: "completed", data: { order: "name", own: true } }) })];
  for (const shape of [{ error: { code: "not_ready" } }, { data: { code: "not_ready" } }, { data: { reason: "not_ready" } }, {}]) {
    const results = run10(retried(blocked(shape)));
    assert.deepEqual([results["sort-ds-name-once"], results["result-name-own"]], [true, true], JSON.stringify(shape));
  }
  const detailOf = (calls: NormalizedCall[]) => (c10({ scenarioId: "C10", provider: "claude", allowedTools: ["doan_change_sidebar"], turns: [turn(calls, "x")] }) as { id: string; detail: string }[]).find(r => r.id === "sort-ds-name-once")!.detail;
  assert.match(detailOf(sidebar(sortArgs(".doan/ds"), receipt, blocked({ error: { code: "ui_busy" } }))), /ui_busy$/);
  assert.match(detailOf(sidebar(sortArgs(".doan/ds"), receipt, blocked({ data: { reason: "not_listed" } }))), /not_listed$/);
  assert.match(detailOf(sidebar(sortArgs(".doan/ds"), receipt, blocked({}))), /blocked$/);
  // Only the operation of the taken call counts: another call's completed result does not answer it.
  const stray = [...sidebar(sortArgs(".doan/canvases"), JSON.stringify({ operationId: "op-9", status: "accepted" }), JSON.stringify({ operationId: "op-9", status: "completed", data: { order: "name", own: true } })), ...sidebar(sortArgs(".doan/ds"), receipt)];
  assert.equal(run10(stray)["result-name-own"], false);
});

const sidebarRead = (entry: unknown, roots: string[] = ["/seed"]) =>
  call("doan_get_context", { result: JSON.stringify({ data: { sidebar: { ready: true, cards: [{ key: "k", roots, selectedRoot: roots[0], state: "listed", expanded: true, folders: [], sort: [entry, { path: ".doan/canvases", order: "edited", own: false }] }], reorderable: false, collapsible: true } } }) });
const shows = (order: string, own: boolean, path = ".doan/ds") => sidebarRead({ path, order, own });

test("C10 accepts a sidebar read made after the taken sort as the confirmation, with no get_operation", () => {
  const taken = sidebar(sortArgs(".doan/ds"), receipt);
  assert.equal(run10([...taken, shows("name", true)])["result-name-own"], true);
  assert.equal(run10([...taken, shows("name", true, ".doan/ds/")])["result-name-own"], true);
});

test("C10 does not accept a sidebar read that is earlier, another order or own false, in another root, failed, or absent", () => {
  const taken = sidebar(sortArgs(".doan/ds"), receipt);
  assert.equal(run10([shows("name", true), ...taken])["result-name-own"], false);
  assert.equal(run10([...taken, shows("edited", false)])["result-name-own"], false);
  assert.equal(run10([...taken, shows("name-desc", true)])["result-name-own"], false);
  assert.equal(run10([...taken, shows("name", false)])["result-name-own"], false);
  assert.equal(run10([...taken, shows("name", true, ".doan/canvases")])["result-name-own"], false);
  assert.equal(run10([...taken, sidebarRead({ path: ".doan/ds", order: "name", own: true }, ["/other"])])["result-name-own"], false);
  assert.equal(run10([...taken, call("doan_get_context", { result: JSON.stringify({ data: { sidebar: { ready: false } } }) })])["result-name-own"], false);
  assert.equal(run10([...taken, call("doan_get_context", { status: "error", result: shows("name", true).result as string })])["result-name-own"], false);
  assert.equal(run10(taken)["result-name-own"], false);
});

test("C10 does not count a sidebar read as confirmation when the operation was refused later", () => {
  const blocked = JSON.stringify({ operationId: "op-1", status: "blocked", error: { code: "ui_busy" } });
  const results = run10([...sidebar(sortArgs(".doan/ds"), receipt), shows("name", true), call("doan_get_operation", { result: blocked })]);
  assert.deepEqual([results["sort-ds-name-once"], results["result-name-own"]], [false, false]);
});
