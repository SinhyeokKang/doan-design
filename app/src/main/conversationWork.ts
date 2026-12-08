import type { WorkRequest } from "../formats/types";
import type { Provider } from "./agentAuth/types";
import type { Canvas } from "./conversation/types";

// An app conversation's last `doan work update`, in main's memory only: one per conversation,
// cleared when its turn ends. turnId: the turn it was accepted in, the renderer's follow key with conversationId.
export interface ConversationWork { conversationId: string; root: string; path: string; frame?: string; note?: string; touched: number; turnId: string }
export type ConversationUpdate = Extract<WorkRequest, { conversation: string }>;
// A conversation's current turn as ConversationService sees it now. running: accepted and not ended. canvas: the canvas
// the conversation is bound to; provider: the agent it runs on, both as `doan work` replies describe it to other sessions.
export interface LiveTurn { root: string; turnId: string; running: boolean; provider: Provider; canvas?: Canvas }

const FIELDS = ["conversationId", "root", "path", "frame", "note", "touched", "turnId"] as const;
// Accepted only in that conversation's running turn on the request's root; any other update is dropped, and its answer
// lists no others (ARCHITECTURE §4 'Other sessions').
export function conversationWorkAccepted(request: ConversationUpdate, live: ReadonlyMap<string, LiveTurn>): boolean {
  const turn = live.get(request.conversation);
  return turn?.running === true && turn.root === request.root;
}
// The request names the conversation but no turn: a previous turn's update that arrives after the next turn was
// accepted counts for the new turn.
export function applyConversationWork(state: readonly ConversationWork[], request: ConversationUpdate, live: ReadonlyMap<string, LiveTurn>, now: number): readonly ConversationWork[] {
  const turn = live.get(request.conversation);
  if (!turn || !conversationWorkAccepted(request, live)) return state;
  const work: ConversationWork = { conversationId: request.conversation, root: request.root, path: request.path,
    ...(request.frame !== undefined ? { frame: request.frame } : {}), ...(request.note !== undefined ? { note: request.note } : {}), touched: now, turnId: turn.turnId };
  const index = state.findIndex(item => item.conversationId === request.conversation);
  // An identical update in the same ms keeps the state, so main does not publish it again.
  const current = state[index];
  if (current && FIELDS.every(field => current[field] === work[field])) return state;
  return index === -1 ? [...state, work] : state.map((item, i) => i === index ? work : item);
}
export function endConversationWork(state: readonly ConversationWork[], conversationId: string): readonly ConversationWork[] {
  return state.some(item => item.conversationId === conversationId) ? state.filter(item => item.conversationId !== conversationId) : state;
}
