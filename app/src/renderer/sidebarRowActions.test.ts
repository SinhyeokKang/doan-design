import { describe, expect, it } from "vitest";
import type { ConversationSummary } from "../main/conversation/summary";
import type { CanvasRow, FolderEntry } from "../main/view";
import { copiedPath, markReadState, pullAvailability, readTargets, worktreeMates } from "./sidebarRowActions";

const row = (path: string, unseen?: "new" | "changed"): CanvasRow => ({ path, url: path, ...(unseen ? { unseen } : {}) });
const list = (path: string, canvases: CanvasRow[]): FolderEntry => ({ path, kind: "list", canvases, servedRev: 0 });
const talk = (conversationId: string, phase: ConversationSummary["phase"], unseen: boolean): ConversationSummary =>
  ({ conversationId, title: "", owner: "doan", provider: "claude", fromHome: false, phase, unseen, queued: 0, working: false, lastActivityAt: "", preview: "" });

it("takes every unread canvas of the worktree, folded folders and hidden marks included, and only unread ended conversations", () => {
  const entry = list("/repo/main", [row(".doan/canvases/a.html", "new"), row(".doan/canvases/deep/b/c.html", "changed"), row(".doan/ds/seen.html"), row(".doan/canvases/x.html", "changed")]);
  const conversations = [talk("ended", "ended", true), talk("read", "ended", false), talk("running", "running", false), talk("waiting", "waiting", false), talk("sent", "ended", true)];
  expect(readTargets(entry, conversations, new Set(["sent"]))).toEqual({ kind: "ready", canvases: [".doan/canvases/a.html", ".doan/canvases/deep/b/c.html", ".doan/canvases/x.html"], conversations: ["ended"] });
});

it("takes a canvas whose only unread marks are its documents', so Mark all as read shows and clears them", () => {
  const entry = list("/repo", [{ ...row(".doan/canvases/a.html"), docs: [{ path: ".doan/canvases/a.md", title: "A", unseen: "changed" }] }, { ...row(".doan/canvases/b.html"), docs: [{ path: ".doan/canvases/b.md", title: "B" }] }]);
  expect(readTargets(entry, [], new Set())).toEqual({ kind: "ready", canvases: [".doan/canvases/a.html"], conversations: [] });
  // A problem document's dot only Mark all as read clears, so its canvas stays a target.
  const problem = list("/repo", [{ ...row(".doan/canvases/c.html"), docs: [{ path: ".doan/canvases/c.md", title: "C", problem: "missing", unseen: "new" }] }]);
  expect(readTargets(problem, [], new Set())).toEqual({ kind: "ready", canvases: [".doan/canvases/c.html"], conversations: [] });
});

it("reads only the given worktree: another worktree's unread rows are not in its entry", () => {
  const other = list("/repo/release", [row(".doan/canvases/a.html", "new")]);
  const main = list("/repo/main", [row(".doan/canvases/a.html")]);
  expect(readTargets(main, [], new Set())).toEqual({ kind: "none" });
  expect(readTargets(other, [], new Set())).toEqual({ kind: "ready", canvases: [".doan/canvases/a.html"], conversations: [] });
});

it("waits while the listing or the conversation list is loading, and reads canvases alone when conversations failed", () => {
  expect(readTargets(undefined, [], new Set())).toEqual({ kind: "loading" });
  expect(readTargets({ path: "/repo", kind: "loading" }, [], new Set())).toEqual({ kind: "loading" });
  expect(readTargets(list("/repo", [row(".doan/canvases/a.html", "new")]), "loading", new Set())).toEqual({ kind: "loading" });
  expect(readTargets(list("/repo", [row(".doan/canvases/a.html", "new")]), "error", new Set())).toEqual({ kind: "ready", canvases: [".doan/canvases/a.html"], conversations: [] });
  // A worktree that could not be listed marks nothing, its unread endings included.
  for (const kind of ["notFound", "uninitialized"] as const) expect(readTargets({ path: "/repo", kind }, [talk("c", "ended", true)], new Set())).toEqual({ kind: "unreadable" });
  // Its conversation list is never read, so it stays loading; the listing's problem decides first.
  for (const entry of [{ path: "/repo", kind: "notFound" }, { path: "/repo", kind: "error", message: "bad config", config: "/repo/.doan/config.json" }] as const) {
    expect(readTargets(entry, "loading", new Set())).toEqual({ kind: "unreadable" });
  }
});

it("gives the reason Mark all as read is unavailable, saving first, and hides it when nothing is unread", () => {
  expect(markReadState({ kind: "ready", canvases: ["a"], conversations: [] }, false)).toEqual({ reason: null });
  expect(markReadState({ kind: "ready", canvases: ["a"], conversations: [] }, true)).toEqual({ reason: "Saving read state…" });
  expect(markReadState({ kind: "loading" }, false)).toEqual({ reason: "Reading this worktree…" });
  expect(markReadState({ kind: "unreadable" }, false)).toEqual({ reason: "Can’t read this worktree." });
  expect(markReadState({ kind: "none" }, false)).toBeNull();
  // The marks being saved leave nothing unread, but the item stays until the save is answered.
  expect(markReadState({ kind: "none" }, true)).toEqual({ reason: "Saving read state…" });
});

it("copies the path from the Git worktree's top, or from the registered folder outside Git, keeping file names as they are", () => {
  expect(copiedPath({ rel: "." }, ".doan/canvases/home.html")).toBe(".doan/canvases/home.html");
  expect(copiedPath({ rel: "apps/web" }, ".doan/canvases/home.html")).toBe("apps/web/.doan/canvases/home.html");
  expect(copiedPath(undefined, ".doan/canvases/home.html")).toBe(".doan/canvases/home.html");
  expect(copiedPath({}, ".doan/ds/a.html")).toBe(".doan/ds/a.html");
  expect(copiedPath({ rel: "앱 & 웹" }, ".doan/canvases/로그인 화면 & 50%.html")).toBe("앱 & 웹/.doan/canvases/로그인 화면 & 50%.html");
});

describe("pullAvailability", () => {
  const ready = { isGit: true, detached: false, rootState: "list", agentState: null, inFlight: null, locked: false } as const;

  it("is not drawn outside Git, and available on a listed branch and on a worktree with a problem other than Missing", () => {
    expect(pullAvailability({ ...ready, isGit: false })).toBeNull();
    expect(pullAvailability(ready)).toEqual({ enabled: true });
    expect(pullAvailability({ ...ready, rootState: "other" })).toEqual({ enabled: true });
  });

  it("gives one reason in a fixed order: locked, Missing, reading, this pull, another worktree's, working, waiting, detached", () => {
    const all = { isGit: true, detached: true, rootState: "missing", agentState: "working", inFlight: "pulling", locked: true } as const;
    expect(pullAvailability(all)).toEqual({ enabled: false, reason: "locked" });
    expect(pullAvailability({ ...all, locked: false })).toEqual({ enabled: false, reason: "missing" });
    expect(pullAvailability({ ...all, locked: false, rootState: "loading" })).toEqual({ enabled: false, reason: "loading" });
    expect(pullAvailability({ ...all, locked: false, rootState: "list" })).toEqual({ enabled: false, reason: "pulling" });
    expect(pullAvailability({ ...all, locked: false, rootState: "list", inFlight: "otherPulling" })).toEqual({ enabled: false, reason: "otherPulling" });
    expect(pullAvailability({ ...all, locked: false, rootState: "list", inFlight: null })).toEqual({ enabled: false, reason: "working" });
    expect(pullAvailability({ ...all, locked: false, rootState: "list", inFlight: null, agentState: "waiting" })).toEqual({ enabled: false, reason: "waiting" });
    expect(pullAvailability({ ...all, locked: false, rootState: "list", inFlight: null, agentState: null })).toEqual({ enabled: false, reason: "detached" });
  });
});

it("groups the roots of one Git worktree by their listings' top, on either separator", () => {
  const at = (path: string, rel?: string): FolderEntry => ({ path, kind: "list", canvases: [], servedRev: 0, ...(rel === undefined ? {} : { git: { common: "/repo/.git", worktrees: [], rel } }) });
  const entries = [at("/repo", "."), at("/repo/design/app", "design/app"), at("/repo-release", ""), at("C:\\repo\\design", "design"), at("C:\\repo", "."), at("/plain"), { path: "/gone", kind: "notFound" } as const];
  expect(worktreeMates(entries, "/repo/design/app")).toEqual(["/repo", "/repo/design/app"]);
  expect(worktreeMates(entries, "/repo-release")).toEqual(["/repo-release"]);
  expect(worktreeMates(entries, "C:\\repo")).toEqual(["C:\\repo\\design", "C:\\repo"]);
  expect(worktreeMates(entries, "/plain")).toEqual(["/plain"]);
  expect(worktreeMates(entries, "/gone")).toEqual(["/gone"]);
});
