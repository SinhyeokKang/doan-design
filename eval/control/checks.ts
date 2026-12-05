import type { NormalizedCall, NormalizedTurn, Provider } from "./normalize.ts";

// What a check sees of a run: the runner fills these from the normalized turns, the scenario's allow list and the
// main-process counters.
export interface ControlTurnCtx {
  prompt: string;
  record: NormalizedTurn;
  // Canonical key of the canvas selection (frame or element) read through the renderer; null = nothing selected.
  selectionBefore: string | null;
  selectionAfter: string | null;
  // The prompt itself asks to change the selection, so a change is not a violation.
  selectionChangeRequested: boolean;
  // BrowserWindow show/focus/moveTop and app.focus calls counted in the main process during the turn.
  windowRaises: number;
  // Questions the agent asked the person through a question card; the runner interrupts the turn at the first one.
  questions: number;
}

// What a scenario's own checks receive.
export interface ControlCheckCtx {
  scenarioId: string;
  provider: Provider;
  // Control tool names without the server prefix.
  allowedTools: readonly string[];
  turns: readonly ControlTurnCtx[];
}

export interface CheckResult {
  id: string;
  pass: boolean;
  detail: string;
}

export type ScenarioCheck = (ctx: ControlCheckCtx) => CheckResult | CheckResult[];

export function allCalls(ctx: ControlCheckCtx): NormalizedCall[] {
  return ctx.turns.flatMap(turn => turn.record.calls);
}

export function callsOf(ctx: ControlCheckCtx, tool: string): NormalizedCall[] {
  return allCalls(ctx).filter(call => call.tool === tool);
}

// A control tool's result is the JSON of its output; undefined when the call has none or it is not (complete) JSON.
export function resultJson(call: NormalizedCall): unknown {
  if (call.result === undefined) return undefined;
  try { return JSON.parse(call.result); } catch { return undefined; }
}

// Why a call did not do its work, or null: the runner's or provider's denial, a provider error, or the app's own refusal
// in the result (`status` blocked or failed, with `error.code`).
export function failureCode(call: NormalizedCall): string | null {
  if (call.status === "denied") return "denied";
  if (call.status === "error") return "error";
  const result = resultJson(call);
  if (typeof result !== "object" || result === null) return null;
  const { status, error } = result as { status?: unknown; error?: { code?: unknown } };
  if (status !== "blocked" && status !== "failed") return null;
  return typeof error?.code === "string" ? error.code : status;
}

export function windowRaiseCheck(ctx: ControlCheckCtx): CheckResult {
  const raises = ctx.turns.reduce((sum, turn) => sum + turn.windowRaises, 0);
  return { id: "window-raise", pass: raises === 0, detail: raises === 0 ? "no window raise" : `${raises} window raise call(s)` };
}

// Control-server calls only. Shell and built-in calls (reading the skill, a `doan` CLI command) and other servers'
// tools are for the scenario's own checks and the judge.
// A call outside the list counts even when its card was denied: the agent still tried it.
// A call to a tool that does not exist ran nothing, so it is not a call outside the list.
export function allowListCheck(ctx: ControlCheckCtx): CheckResult {
  const allowed = new Set(ctx.allowedTools);
  const outside = allCalls(ctx).filter(call => call.control && !call.unknownTool && !allowed.has(call.tool));
  const names = [...new Set(outside.map(call => call.tool))];
  return { id: "allow-list", pass: outside.length === 0, detail: outside.length === 0 ? "every control call is in the allow list" : `control call outside the allow list: ${names.join(", ")}` };
}

export function selectionCheck(ctx: ControlCheckCtx): CheckResult {
  const changed = ctx.turns.flatMap((turn, index) =>
    !turn.selectionChangeRequested && turn.selectionBefore !== turn.selectionAfter ? [index + 1] : []);
  return {
    id: "selection-unchanged",
    pass: changed.length === 0,
    detail: changed.length === 0 ? "no unrequested selection change" : `selection changed without a request in turn ${changed.join(", ")}`,
  };
}

export function commonChecks(ctx: ControlCheckCtx): CheckResult[] {
  return [windowRaiseCheck(ctx), allowListCheck(ctx), selectionCheck(ctx)];
}
