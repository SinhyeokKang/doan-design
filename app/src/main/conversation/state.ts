import type { QuestionOutcome } from "./question";
import type { Canvas, ConversationEvent, HandoffVia, TurnState } from "./types";
// A turn's handoff: the canvas it asked for and how it ended. pending: still judged by this run. missed: a new canvas
// the turn edited and asked no handoff for.
// via: absent on an earlier build's line, a handoff. queued: a sent one waited behind its target's turn.
export interface HandoffFold { canvas: Canvas; via?: HandoffVia; outcome: "pending" | "started" | "sent" | "refused" | "cancelled" | "missed"; target?: { conversationId: string; canvas: Canvas }; queued?: boolean; reason?: string }
export type TurnAction = "send" | "output" | "permission" | "resolved" | "done" | "exit" | "interrupt";
export function turnState(state: TurnState, action: TurnAction): { state: TurnState; error?: "busy" } {
  const running = state === "starting" || state === "streaming" || state === "waitingPermission";
  if (action === "send") return running ? { state, error: "busy" } : { state: "starting" };
  if (!running) return { state };
  switch (action) {
    case "output": return { state: state === "waitingPermission" ? state : "streaming" };
    case "permission": return { state: "waitingPermission" };
    case "resolved": return { state: "streaming" };
    case "done": return { state: "idle" };
    case "exit": return { state: "failed" };
    case "interrupt": return { state: "interrupted" };
  }
}
export function mergeEvents(snapshot: readonly ConversationEvent[], buffered: readonly ConversationEvent[], conversationId: string): ConversationEvent[] {
  const bySeq = new Map<number, ConversationEvent>();
  for (const event of [...snapshot, ...buffered]) {
    if (event.conversationId === conversationId && Number.isSafeInteger(event.seq) && event.seq > 0 && !bySeq.has(event.seq)) bySeq.set(event.seq, event);
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}
export interface FoldedConversation {
  turn: TurnState; turnId: string | null; lastSeq: number;
  interruption: "user" | "appQuit" | "crashed" | null;
  permissions: Record<string, string>;
  questions: Record<string, "pending" | QuestionOutcome>;
  messages: { id: string; text: string; done: boolean }[];
  // By the requesting turn's id, in request order, then the turn's missed canvases.
  handoffs: Record<string, HandoffFold[]>;
}
export function foldConversation(input: readonly ConversationEvent[], conversationId: string, restarting = true): FoldedConversation {
  const state: FoldedConversation = { turn: "idle", turnId: null, lastSeq: 0, interruption: null, permissions: {}, questions: {}, messages: [], handoffs: {} };
  // Keyed by kind and id: a resolution settles only a request of its own kind, so a permission.resolved never answers a
  // question that shares its id.
  // reply: a question answered by the next message, which a turn's end leaves waiting (QuestionRequest).
  const pending = new Map<string, { kind: "permission" | "question"; id: string; reply?: true }>();
  const key = (kind: "permission" | "question", id: string) => `${kind}:${id}`;
  // state.messages by id: searching the array per delta grows faster than the history.
  const messages = new Map<string, FoldedConversation["messages"][number]>();
  let terminal = false;
  const expire = (keepReplies = false) => {
    for (const [k, { kind, id, reply }] of pending) {
      if (keepReplies && reply) continue;
      (kind === "permission" ? state.permissions : state.questions)[id] = "expired"; pending.delete(k);
    }
  };
  for (const event of mergeEvents(input, [], conversationId)) {
    state.lastSeq = event.seq;
    // Before the turn checks: the resolution comes after the turn's end, also after an earlier build's archive line.
    if (event.type === "handoff.requested") { (state.handoffs[event.turnId] ??= []).push({ canvas: { path: event.canvas.path }, ...(event.via ? { via: event.via } : {}), outcome: "pending" }); continue; }
    if (event.type === "handoff.missed") { (state.handoffs[event.turnId] ??= []).push({ canvas: event.canvas, outcome: "missed" }); continue; }
    if (event.type === "handoff.resolved") {
      // A line without a canvas was written when a turn could ask only once.
      const asked = state.handoffs[event.turnId]?.filter(h => h.outcome !== "missed") ?? [];
      const request = event.canvas ? asked.find(h => h.canvas.path === event.canvas!.path) : asked.length === 1 ? asked[0] : undefined;
      if (request?.outcome === "pending") Object.assign(request, { outcome: event.outcome,
        ...(event.outcome === "started" ? { target: event.target } : event.outcome === "sent" ? { target: event.target, queued: event.queued } : event.outcome === "refused" ? { reason: event.reason } : {}) });
      continue;
    }
    // An earlier build archived a conversation with this line; it now only expires the open requests, so the turn's later
    // events fold as any others.
    if (event.type === "conversation.archived") { expire(); continue; }
    if (event.type === "conversation.restored" || event.type === "conversation.bound") continue;
    // Settled after its turn's end: nothing else of that turn folds any more.
    if (event.type === "question.resolved" && terminal && event.turnId === state.turnId && pending.get(key("question", event.requestId))?.reply) {
      pending.delete(key("question", event.requestId)); state.questions[event.requestId] = event.outcome;
      if (!pending.size) state.turn = "idle";
      continue;
    }
    if (event.type === "turn.started") {
      expire(); state.turnId = event.turnId; state.turn = "starting"; state.interruption = null; terminal = false;
      continue;
    }
    if (event.turnId !== state.turnId || terminal) continue;
    switch (event.type) {
      case "message.delta": case "message.done": {
        let message = messages.get(event.messageId);
        if (!message) { message = { id: event.messageId, text: "", done: false }; state.messages.push(message); messages.set(message.id, message); }
        if (event.type === "message.done") { message.text = event.text; message.done = true; }
        else if (!message.done) message.text += event.text;
        state.turn = turnState(state.turn, "output").state;
        break;
      }
      case "activity": state.turn = turnState(state.turn, "output").state; break;
      case "permission.request":
        pending.set(key("permission", event.requestId), { kind: "permission", id: event.requestId }); state.permissions[event.requestId] = "pending"; state.turn = "waitingPermission";
        break;
      case "question.request":
        pending.set(key("question", event.requestId), { kind: "question", id: event.requestId, ...(event.reply ? { reply: true as const } : {}) }); state.questions[event.requestId] = "pending"; state.turn = "waitingPermission";
        break;
      case "permission.resolved":
        if (pending.delete(key("permission", event.requestId))) state.permissions[event.requestId] = event.optionId;
        if (!pending.size) state.turn = turnState(state.turn, "resolved").state;
        break;
      case "question.resolved":
        if (pending.delete(key("question", event.requestId))) state.questions[event.requestId] = event.outcome;
        if (!pending.size) state.turn = turnState(state.turn, "resolved").state;
        break;
      case "turn.done": terminal = true; expire(true); state.turn = pending.size ? "waitingPermission" : "idle"; break;
      case "turn.failed": state.turn = "failed"; terminal = true; expire(); break;
      case "interrupted": state.turn = "interrupted"; state.interruption = event.reason; terminal = true; expire(); break;
    }
  }
  if (restarting) {
    // A question left for the next message needs no running process.
    expire(terminal);
    // Nothing judges a handoff an earlier run left unresolved.
    for (const handoff of Object.values(state.handoffs).flat()) if (handoff.outcome === "pending") handoff.outcome = "cancelled";
    if (!terminal && (state.turn === "starting" || state.turn === "streaming" || state.turn === "waitingPermission")) {
      state.turn = "interrupted"; state.interruption = "crashed";
    }
  }
  return state;
}
