// Measurements and focus are the host's; these functions only decide.

export type ComposerShape = "capsule" | "box";
export interface ShapeInput {
  // Whitespace counts as text: the person typed it.
  empty: boolean;
  chips: number;
  // Measured by the host.
  overflows: boolean;
}

// A box does not return to a capsule when its text fits one line again: the capsule's field is narrower, so the shape
// would flip back and forth while typing.
export function composerShape(previous: ComposerShape, input: ShapeInput): ComposerShape {
  if (input.chips > 0 || input.overflows) return "box";
  if (input.empty) return "capsule";
  return previous;
}

export type ComposerAction = "send" | "stop" | "queue";
// holding: the turn ended and main still works on the conversation, so there is no turn to stop.
export type ComposerTurn = "idle" | "running" | "waiting" | "holding";

// `request` is composed, so a chip alone counts as content. While holding, Stop shows only while queue rows wait, since
// it returns them as a draft. limited: a message waits for the usage limit's reset, so the idle slot is Queue.
// background: a done turn left background work running; with nothing to send the slot stops it. While a request waits
// nothing can be sent or queued, so the slot is Stop whatever the field holds.
export function composerAction(turn: ComposerTurn, request: string, queueRows: number, limited = false, background = false): ComposerAction {
  if (turn === "waiting") return "stop";
  const empty = request.trim() === "";
  if (background && empty && (turn === "idle" || turn === "holding")) return "stop";
  if (turn === "idle") return limited ? "queue" : "send";
  if (!empty) return "queue";
  return turn === "holding" && queueRows === 0 ? "send" : "stop";
}

// What the slot's Stop stops and says. background: the done turn whose work it stops, null for the turn's Stop (a turn
// running or waiting takes the slot even while its earlier work runs on). queued: the person's rows waiting, which the
// work's process can't take and which go to a new process once it has gone. limited: they wait for the usage limit's
// reset instead, stopped or not, so the slot says nothing of them.
export interface SlotStop { background: string | null; stopping: boolean; label: string; tip: string; description?: string }
export function slotStop(turn: ComposerTurn, background: { turnId: string; stopping: boolean } | null, queued: number, limited = false): SlotStop {
  if (!background || turn === "running" || turn === "waiting") return { background: null, stopping: false, label: "Stop", tip: "Stop" };
  if (background.stopping) return { background: background.turnId, stopping: true, label: "Stopping background work", tip: "Stopping background work" };
  const label = "Stop background work";
  if (queued === 0 || limited) return { background: background.turnId, stopping: false, label, tip: label };
  const messages = queued === 1 ? "the queued message" : "the queued messages";
  return { background: background.turnId, stopping: false, label, tip: `${label} — then sends ${messages}`, description: `Sends ${messages} once the background work stops.` };
}

// This window's Stop of a conversation's background work, until main answers.
export interface BackgroundPress { conversationId: string; turnId: string }
type MainBackground = { turnId: string; stopping?: true } | null | undefined;
// main's `stopping` covers a press in any window; this window's press shows before main took it.
export function backgroundStopping(conversationId: string | null, background: MainBackground, pressed: BackgroundPress | null): boolean {
  if (!background) return false;
  return background.stopping === true || (pressed !== null && pressed.conversationId === conversationId && pressed.turnId === background.turnId);
}
// Main answers a Stop at once while another window's Stop of the same work is under way; should that one fail, main
// shows the work without `stopping` again, and this press must not hold Stopping while the work runs on.
export function releasedPress(pressed: BackgroundPress | null, conversationId: string | null, background: MainBackground, mainWasStopping: boolean): BackgroundPress | null {
  if (!pressed || !mainWasStopping || background?.stopping === true) return pressed;
  return pressed.conversationId === conversationId && pressed.turnId === background?.turnId ? null : pressed;
}

export function steerAllPlan(input: { sendNow: boolean; rows: number; draft: boolean }): "enter" | "none" | { rows: boolean; draft: boolean } {
  if (!input.sendNow) return "enter";
  if (input.rows === 0 && !input.draft) return "none";
  return { rows: input.rows > 0, draft: input.draft };
}

export type FocusAction =
  | { kind: "answered"; requestId: string }
  | { kind: "stopped" }
  // Edit and resend filled the composer, or the "Replace your draft?" dialog closed either way.
  | { kind: "restored" }
  | { kind: "draftDialog" }
  | { kind: "sent" };
export type FocusTarget = { kind: "option"; requestId: string } | { kind: "field"; caretAtEnd: boolean };

// The answered request may still be in `pending` until main's resolution arrives.
export function focusAfter(action: FocusAction, state: { pending: readonly string[] }): FocusTarget {
  switch (action.kind) {
    case "answered": {
      const next = state.pending.find(requestId => requestId !== action.requestId);
      return next ? { kind: "option", requestId: next } : { kind: "field", caretAtEnd: false };
    }
    case "restored": case "draftDialog": return { kind: "field", caretAtEnd: true };
    case "stopped": case "sent": return { kind: "field", caretAtEnd: false };
  }
}
