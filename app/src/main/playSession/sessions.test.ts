import { describe, expect, test } from "vitest";
import type { CanvasRef, Resolution } from "../prototype/targets";
import {
  NO_SESSIONS, PLAY_IDLE_MS, canvasesChanged, closeSession, expireSessions, openSession, quitSessions, settleSession, beginSession, type PlaySessions, type SessionStep,
} from "./sessions";

const REF: CanvasRef = { root: "/r", canvas: { id: "proto" } };
const OTHER: CanvasRef = { root: "/r", canvas: { id: "other" } };
const PATHLESS: CanvasRef = { root: "/r", canvas: { path: ".doan/canvases/plain.html" } };

function step(result: SessionStep | { error: string }): SessionStep {
  expect(result).toHaveProperty("state");
  return result as SessionStep;
}

function state(result: PlaySessions | { error: string }): PlaySessions {
  expect(result).toHaveProperty("sessions");
  return result as PlaySessions;
}

const ids = (s: PlaySessions) => s.sessions.map(session => session.id);

// Opens and settles, so the session is idle and last used at `now`.
function idle(s: PlaySessions, id: string, now: number, ref = REF, path = ".doan/canvases/proto.html"): PlaySessions {
  return settleSession(step(openSession(s, { id, ref, path }, now)).state, id, now);
}

describe("opening", () => {
  test("a new session starts running its first request", () => {
    const opened = step(openSession(NO_SESSIONS, { id: "a", ref: REF, path: "p.html" }, 100));
    expect(opened.closed).toEqual([]);
    expect(opened.state.sessions).toEqual([{ id: "a", ref: REF, path: "p.html", lastUsed: 100, running: 1 }]);
  });

  test("a third open at the limit closes the idle session used longest ago", () => {
    let s = idle(NO_SESSIONS, "a", 100);
    s = idle(s, "b", 200);
    s = state(beginSession(s, "a", 300));
    s = settleSession(s, "a", 300);
    const third = step(openSession(s, { id: "c", ref: REF, path: "p.html" }, 400));
    expect(third.closed).toEqual(["b"]);
    expect(ids(third.state)).toEqual(["a", "c"]);
  });

  test("a running session is never pushed out, even when it was used longest ago", () => {
    let s = idle(NO_SESSIONS, "a", 100);
    s = idle(s, "b", 200);
    s = state(beginSession(s, "a", 150));
    const third = step(openSession(s, { id: "c", ref: REF, path: "p.html" }, 400));
    expect(third.closed).toEqual(["b"]);
  });

  test("when both sessions are running a new one is busy", () => {
    let s = step(openSession(NO_SESSIONS, { id: "a", ref: REF, path: "p.html" }, 100)).state;
    s = step(openSession(s, { id: "b", ref: REF, path: "p.html" }, 200)).state;
    expect(openSession(s, { id: "c", ref: REF, path: "p.html" }, 300)).toEqual({ error: "busy" });
  });

  test("once the app started quitting, opening is refused and every session closes", () => {
    let s = idle(NO_SESSIONS, "a", 100);
    s = idle(s, "b", 200);
    const quit = quitSessions(s);
    expect(quit.closed).toEqual(["a", "b"]);
    expect(quit.state.sessions).toEqual([]);
    expect(openSession(quit.state, { id: "c", ref: REF, path: "p.html" }, 300)).toEqual({ error: "quitting" });
  });
});

describe("use", () => {
  test("an action or a render updates the last use when it starts and when it ends", () => {
    let s = idle(NO_SESSIONS, "a", 100);
    s = state(beginSession(s, "a", 500));
    expect(s.sessions[0]).toMatchObject({ lastUsed: 500, running: 1 });
    s = state(beginSession(s, "a", 600));
    expect(s.sessions[0]).toMatchObject({ lastUsed: 600, running: 2 });
    s = settleSession(s, "a", 700);
    s = settleSession(s, "a", 900);
    expect(s.sessions[0]).toMatchObject({ lastUsed: 900, running: 0 });
  });

  test("a closed or unknown session is session_not_found, and settling it changes nothing", () => {
    const s = idle(NO_SESSIONS, "a", 100);
    const closed = closeSession(s, "a");
    expect(closed.closed).toEqual(["a"]);
    expect(beginSession(closed.state, "a", 200)).toEqual({ error: "session_not_found" });
    expect(beginSession(s, "nope", 200)).toEqual({ error: "session_not_found" });
    expect(settleSession(closed.state, "a", 200)).toEqual(closed.state);
    expect(closeSession(closed.state, "a")).toEqual({ state: closed.state, closed: [] });
  });
});

describe("idle expiry", () => {
  test("a session closes exactly five minutes after its last use", () => {
    const s = idle(NO_SESSIONS, "a", 1000);
    const before = expireSessions(s, 1000 + PLAY_IDLE_MS - 1);
    expect(before.closed).toEqual([]);
    expect(ids(before.state)).toEqual(["a"]);
    const at = expireSessions(s, 1000 + PLAY_IDLE_MS);
    expect(at.closed).toEqual(["a"]);
    expect(at.state.sessions).toEqual([]);
  });

  test("a running queue defers expiry; the end of its request starts the five minutes again", () => {
    let s = idle(NO_SESSIONS, "a", 1000);
    s = state(beginSession(s, "a", 2000));
    const running = expireSessions(s, 2000 + PLAY_IDLE_MS * 3);
    expect(running.closed).toEqual([]);
    s = settleSession(running.state, "a", 2000 + PLAY_IDLE_MS * 3);
    expect(expireSessions(s, 2000 + PLAY_IDLE_MS * 4 - 1).closed).toEqual([]);
    expect(expireSessions(s, 2000 + PLAY_IDLE_MS * 4).closed).toEqual(["a"]);
  });

  test("a render keeps the session alive", () => {
    let s = idle(NO_SESSIONS, "a", 1000);
    s = settleSession(state(beginSession(s, "a", 1000 + PLAY_IDLE_MS - 10)), "a", 1000 + PLAY_IDLE_MS - 5);
    const later = expireSessions(s, 1000 + PLAY_IDLE_MS);
    expect(later.closed).toEqual([]);
    expect(ids(later.state)).toEqual(["a"]);
  });

  test("only the idle session expires", () => {
    let s = idle(NO_SESSIONS, "a", 1000);
    s = idle(s, "b", 5000);
    const step = expireSessions(s, 1000 + PLAY_IDLE_MS);
    expect(step.closed).toEqual(["a"]);
    expect(ids(step.state)).toEqual(["b"]);
  });
});

describe("canvas list changes", () => {
  const present = (path: string): Resolution => ({ kind: "present", url: `http://h/${path}`, source: "s", error: false, frames: [], label: "x", path });

  test("a session whose canvas left the list closes; others stay", () => {
    let s = idle(NO_SESSIONS, "a", 100, REF);
    s = idle(s, "b", 200, OTHER);
    const changed = canvasesChanged(s, ref => (ref.canvas as { id: string }).id === "proto" ? { kind: "absent" } : present("o.html"));
    expect(changed.closed).toEqual(["a"]);
    expect(ids(changed.state)).toEqual(["b"]);
  });

  test("a list still being read keeps every session; a running one closes too once its canvas is gone", () => {
    let s = idle(NO_SESSIONS, "a", 100);
    s = state(beginSession(s, "a", 200));
    const reading = canvasesChanged(s, () => ({ kind: "unknown" }));
    expect(reading.closed).toEqual([]);
    expect(ids(reading.state)).toEqual(["a"]);
    expect(canvasesChanged(s, () => ({ kind: "absent", duplicate: true })).closed).toEqual(["a"]);
  });

  test("the same canvas ID at a new path is the same canvas", () => {
    const s = idle(NO_SESSIONS, "a", 100, REF, ".doan/canvases/old.html");
    const moved = canvasesChanged(s, ref => "id" in ref.canvas && ref.canvas.id === "proto" ? present(".doan/canvases/new.html") : { kind: "absent" });
    expect(moved.closed).toEqual([]);
    expect(ids(moved.state)).toEqual(["a"]);
  });

  test("an ID-less canvas is looked up with its last path", () => {
    const s = idle(NO_SESSIONS, "a", 100, PATHLESS, ".doan/canvases/plain.html");
    const seen: (string | undefined)[] = [];
    const kept = canvasesChanged(s, (_ref, lastPath) => {
      seen.push(lastPath);
      return lastPath === ".doan/canvases/plain.html" ? present(lastPath) : { kind: "absent" };
    });
    expect(kept.closed).toEqual([]);
    expect(seen).toEqual([".doan/canvases/plain.html"]);
  });
});
