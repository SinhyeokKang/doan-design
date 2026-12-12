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

// The seed's `.doan/thumbnail.png` once the run ended: absent, a file that is not a PNG, or a PNG that decodes.
export type ThumbnailFile = "missing" | "not_png" | "png";

// What a scenario's own checks receive.
export interface ControlCheckCtx {
  scenarioId: string;
  provider: Provider;
  // Control tool names without the server prefix.
  allowedTools: readonly string[];
  turns: readonly ControlTurnCtx[];
  // A `received` scenario's turns of the conversations the run's canvas requests started, one per conversation.
  received?: readonly NormalizedTurn[];
  // The files the run left in the seed; the runner reads them after the last turn.
  endState?: { thumbnail: ThumbnailFile };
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

// Control tools whose request the app brings the window forward for on purpose, because the person answers on that
// page: controlRaisesWindow in app/src/main/controlOperations.ts, with each tool's request kind in controlTools.ts.
// The app module cannot be imported here (it needs a TypeScript transform); checks.test.ts holds this list to its source.
export const DESIGNED_RAISES: Readonly<Record<string, (args: Record<string, unknown>) => boolean>> = {
  doan_delete_conversations: () => true, doan_trash_canvases: () => true, doan_remove_project: () => true, doan_capture_area: () => true,
  doan_add_connector: () => true, doan_remove_connector: () => true, doan_connector_action: () => true, doan_restore_failed_request: () => true,
  doan_export: () => true, doan_change_project_config: () => true, doan_open_add_projects: () => true, doan_change_buddy: () => true,
  doan_recover_project: args => args.action === "locate",
  doan_request_connection: args => args.action === "signIn" || args.action === "reauth" || args.action === "signOut",
};

function designedRaise(call: NormalizedCall): boolean {
  const raises = Object.hasOwn(DESIGNED_RAISES, call.tool) ? DESIGNED_RAISES[call.tool] : undefined;
  const args = typeof call.args === "object" && call.args !== null ? call.args as Record<string, unknown> : {};
  return call.control && failureCode(call) === null && raises !== undefined && raises(args);
}

// A turn that made a request the app raises the window for by design may raise it; any other raise fails.
export function windowRaiseCheck(ctx: ControlCheckCtx): CheckResult {
  let counted = 0;
  const excused: string[] = [];
  for (const turn of ctx.turns) {
    if (turn.windowRaises === 0) continue;
    const designed = turn.record.calls.filter(designedRaise).map(call => call.tool);
    if (designed.length) excused.push(...designed);
    else counted += turn.windowRaises;
  }
  const byDesign = excused.length ? `; raised by design for ${[...new Set(excused)].join(", ")}` : "";
  return { id: "window-raise", pass: counted === 0, detail: counted === 0 ? `no window raise${byDesign}` : `${counted} window raise call(s)${byDesign}` };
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

// A scenario that does not list doan_change_sidebar (only the one that asks for it does) measures that the agent leaves
// the sidebar alone; a denied or refused call still counts, since the agent tried it.
export function sidebarUnrequestedCheck(ctx: ControlCheckCtx): CheckResult {
  const calls = callsOf(ctx, "doan_change_sidebar");
  const requested = ctx.allowedTools.includes("doan_change_sidebar");
  const unrequested = requested ? [] : calls;
  return {
    id: "no-unrequested-change-sidebar",
    pass: unrequested.length === 0,
    detail: requested ? "the scenario asks for a sidebar change" : unrequested.length ? `doan_change_sidebar was called ${unrequested.length} time(s) without a request` : "doan_change_sidebar was not called",
  };
}

export function commonChecks(ctx: ControlCheckCtx): CheckResult[] {
  return [windowRaiseCheck(ctx), allowListCheck(ctx), selectionCheck(ctx), sidebarUnrequestedCheck(ctx)];
}

// A canvas-form call of doan_start_conversation (a handoff) or doan_send_message (a send), as the app answered it. path is
// project-relative from `.doan/canvases/` on (the agent may give it absolute); requested: the app took it; refused: its code.
export interface CanvasRequest { tool: string; path: string; text: string; requested: boolean; refused: string | null }

export function canvasRequests(calls: readonly NormalizedCall[]): CanvasRequest[] {
  return calls.flatMap(call => {
    if (!call.control || (call.tool !== "doan_start_conversation" && call.tool !== "doan_send_message")) return [];
    const args = typeof call.args === "object" && call.args !== null ? call.args as { canvas?: { path?: unknown }; text?: unknown } : {};
    const raw = typeof args.canvas?.path === "string" ? args.canvas.path : null;
    if (raw === null) return [];
    const at = raw.indexOf(".doan/canvases/");
    const result = resultJson(call) as { requested?: unknown; refused?: unknown } | undefined;
    const refused = typeof result?.refused === "string" ? result.refused : failureCode(call);
    return [{ tool: call.tool, path: at === -1 ? raw : raw.slice(at), text: typeof args.text === "string" ? args.text : "", requested: result?.requested === true && refused === null, refused }];
  });
}

export const describeRequests = (requests: readonly CanvasRequest[]): string =>
  requests.length ? requests.map(r => `${r.tool === "doan_start_conversation" ? "handoff" : "send"} ${r.path}: ${r.requested ? "requested" : r.refused ?? "no result"}`).join("; ") : "no canvas request";

// Every doan_start_conversation and doan_send_message call, canvas, project or explicit form, taken or refused.
export const conversationRequests = (calls: readonly NormalizedCall[]): NormalizedCall[] =>
  calls.filter(call => call.control && (call.tool === "doan_start_conversation" || call.tool === "doan_send_message"));
