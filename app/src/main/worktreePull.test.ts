import { describe, expect, it } from "vitest";
import type { FolderEntry } from "./view";
import { pullAgentState, pullDecision, worktreeRoots } from "./worktreePull";

const talk = (working: boolean, phase: "running" | "waiting" | "ended") => ({ working, phase });
const none = { pending: new Set<string>(), conversations: () => [], work: [] };

describe("pullAgentState", () => {
  it("is working when any root of the Git worktree has a working, running or unaccepted conversation or a terminal doan work", () => {
    const roots = ["/repo", "/repo/design"];
    expect(pullAgentState(roots, none)).toBeNull();
    expect(pullAgentState(roots, { ...none, pending: new Set(["/repo/design"]) })).toBe("working");
    expect(pullAgentState(roots, { ...none, conversations: root => root === "/repo" ? [talk(true, "ended")] : [] })).toBe("working");
    expect(pullAgentState(roots, { ...none, conversations: () => [talk(false, "running")] })).toBe("working");
    expect(pullAgentState(roots, { ...none, work: [{ root: "/repo/design" }] })).toBe("working");
  });

  it("is waiting when a conversation waits for an answer and nothing works, and ignores other worktrees", () => {
    expect(pullAgentState(["/repo"], { ...none, conversations: () => [talk(false, "waiting"), talk(false, "ended")] })).toBe("waiting");
    expect(pullAgentState(["/repo"], { ...none, conversations: () => [talk(false, "waiting"), talk(false, "running")] })).toBe("working");
    expect(pullAgentState(["/repo"], { ...none, pending: new Set(["/repo-release"]), work: [{ root: "/elsewhere" }] })).toBeNull();
  });
});

describe("worktreeRoots", () => {
  it("groups the registered roots by the Git worktree top they sit in", () => {
    const tops: Record<string, string | null> = { "/repo": "/repo", "/repo/design": "/repo", "/repo-release": "/repo-release", "/plain": null };
    expect(worktreeRoots("/repo/design", Object.keys(tops), root => tops[root] ?? null)).toEqual({ top: "/repo", roots: ["/repo", "/repo/design"] });
    expect(worktreeRoots("/plain", Object.keys(tops), root => tops[root] ?? null)).toBeNull();
  });
});

describe("pullDecision", () => {
  const list = (git?: { detached?: string; branch?: string }): FolderEntry => ({ path: "/repo", kind: "list", canvases: [], servedRev: 0, ...(git ? { git: { common: "/repo/.git", worktrees: [], ...git } } : {}) });
  const base = { entry: list({ branch: "main" }), agent: null, inFlight: null } as const;

  it("lets a listed branch, and a worktree that is not set up or has a config error, pull", () => {
    expect(pullDecision(base)).toBeNull();
    expect(pullDecision({ ...base, entry: { path: "/repo", kind: "uninitialized" } })).toBeNull();
    expect(pullDecision({ ...base, entry: { path: "/repo", kind: "error", message: "bad", config: "/repo/.doan/config.json" } })).toBeNull();
  });

  it("refuses in a fixed order: unregistered, missing, reading, this pull, another worktree's, working, waiting, detached", () => {
    expect(pullDecision({ ...base, entry: undefined })).toBe("unavailable");
    expect(pullDecision({ entry: { path: "/repo", kind: "notFound" }, agent: "working", inFlight: "pulling" })).toBe("missing");
    expect(pullDecision({ entry: { path: "/repo", kind: "loading" }, agent: "working", inFlight: "pulling" })).toBe("loading");
    expect(pullDecision({ entry: list({ detached: "abc" }), agent: "working", inFlight: "pulling" })).toBe("pulling");
    expect(pullDecision({ entry: list({ detached: "abc" }), agent: "working", inFlight: "otherPulling" })).toBe("otherPulling");
    expect(pullDecision({ entry: list({ detached: "abc" }), agent: "working", inFlight: null })).toBe("working");
    expect(pullDecision({ entry: list({ detached: "abc" }), agent: "waiting", inFlight: null })).toBe("waiting");
    expect(pullDecision({ entry: list({ detached: "abc" }), agent: null, inFlight: null })).toBe("detached");
  });
});
