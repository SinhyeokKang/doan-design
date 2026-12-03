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

function without(state: PlaySessions, gone: (session: PlaySession) => boolean): SessionStep {
  const closing = new Set(state.sessions.filter(gone));
  return { state: { ...state, sessions: state.sessions.filter(session => !closing.has(session)) }, closed: [...closing].map(session => session.id) };
}

function update(state: PlaySessions, id: string, change: (session: PlaySession) => PlaySession): PlaySessions {
  return { ...state, sessions: state.sessions.map(session => (session.id === id ? change(session) : session)) };
}

// The open is the new session's first request: it starts running, and main settles it once the first run answers.
export function openSession(state: PlaySessions, request: { id: string; ref: CanvasRef; path: string }, now: number): SessionStep | { error: "busy" | "quitting" } {
  if (state.quitting) return { error: "quitting" };
  let step: SessionStep = { state, closed: [] };
  if (state.sessions.length >= PLAY_SESSION_LIMIT) {
    const oldest = state.sessions.filter(session => session.running === 0).sort((a, b) => a.lastUsed - b.lastUsed)[0];
    if (oldest === undefined) return { error: "busy" };
    step = without(state, session => session === oldest);
  }
  const session: PlaySession = { ...request, lastUsed: now, running: 1 };
  return { state: { ...step.state, sessions: [...step.state.sessions, session] }, closed: step.closed };
}

export function beginSession(state: PlaySessions, id: string, now: number): PlaySessions | { error: "session_not_found" } {
  if (!state.sessions.some(session => session.id === id)) return { error: "session_not_found" };
  return update(state, id, session => ({ ...session, lastUsed: now, running: session.running + 1 }));
}

// A session closed while its request ran is already gone; its settle changes nothing.
export function settleSession(state: PlaySessions, id: string, now: number): PlaySessions {
  if (!state.sessions.some(session => session.id === id)) return state;
  return update(state, id, session => ({ ...session, lastUsed: now, running: Math.max(0, session.running - 1) }));
}

export function expireSessions(state: PlaySessions, now: number): SessionStep {
  return without(state, session => session.running === 0 && now - session.lastUsed >= PLAY_IDLE_MS);
}

// A canvas ID is the canvas wherever its file moved; a root still being read (unknown) closes nothing.
export function canvasesChanged(state: PlaySessions, resolve: Resolve): SessionStep {
  return without(state, session => resolve(session.ref, session.path).kind === "absent");
}

export function closeSession(state: PlaySessions, id: string): SessionStep {
  return without(state, session => session.id === id);
}

export function quitSessions(state: PlaySessions): SessionStep {
  return without({ ...state, quitting: true }, () => true);
}
