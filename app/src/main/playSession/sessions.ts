// The app's play sessions as plain state: main owns one value, feeds it requests and clock ticks, and closes the windows
// of the sessions each step returns in `closed`.
import type { Resolve } from "../prototype/windowState";
import type { CanvasRef } from "../prototype/targets";

export const PLAY_SESSION_LIMIT = 2;
export const PLAY_IDLE_MS = 5 * 60 * 1000;

export interface PlaySession {
  readonly id: string;
  readonly ref: CanvasRef;
  // The canvas row's path when the session opened, so an ID-less canvas is still found (resolveTarget's lastPath).
  readonly path: string;
  readonly lastUsed: number;
  // Requests in the session's queue, the one running included; a session with any is never closed for idleness or
  // pushed out by a new one.
  readonly running: number;
}

export interface PlaySessions {
  readonly sessions: readonly PlaySession[];
  readonly quitting: boolean;
}

export interface SessionStep {
  state: PlaySessions;
  closed: string[];
}

export const NO_SESSIONS: PlaySessions = { sessions: [], quitting: false };

// The open is the new session's first request: it starts running, and main settles it once the first run answers.
export function openSession(_state: PlaySessions, _request: { id: string; ref: CanvasRef; path: string }, _now: number): SessionStep | { error: "busy" | "quitting" } {
  return { state: NO_SESSIONS, closed: [] };
}

export function useSession(_state: PlaySessions, _id: string, _now: number): PlaySessions | { error: "session_not_found" } {
  return NO_SESSIONS;
}

export function settleSession(_state: PlaySessions, _id: string, _now: number): PlaySessions {
  return NO_SESSIONS;
}

export function expireSessions(_state: PlaySessions, _now: number): SessionStep {
  return { state: NO_SESSIONS, closed: [] };
}

export function canvasesChanged(_state: PlaySessions, _resolve: Resolve): SessionStep {
  return { state: NO_SESSIONS, closed: [] };
}

export function closeSession(_state: PlaySessions, _id: string): SessionStep {
  return { state: NO_SESSIONS, closed: [] };
}

export function quitSessions(_state: PlaySessions): SessionStep {
  return { state: NO_SESSIONS, closed: [] };
}
