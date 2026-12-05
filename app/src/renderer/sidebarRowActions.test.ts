import { expect, it } from "vitest";
import type { ConversationSummary } from "../main/conversation/summary";
import type { CanvasRow, FolderEntry } from "../main/view";
import { copiedPath, markReadState, readTargets } from "./sidebarRowActions";

const row = (path: string, unseen?: "new" | "changed"): CanvasRow => ({ path, url: path, ...(unseen ? { unseen } : {}) });
const list = (path: string, canvases: CanvasRow[]): FolderEntry => ({ path, kind: "list", canvases, servedRev: 0 });
const talk = (conversationId: string, phase: ConversationSummary["phase"], unseen: boolean): ConversationSummary =>
  ({ conversationId, title: "", owner: "doan", provider: "claude", fromHome: false, phase, unseen, queued: 0, working: false, lastActivityAt: "", preview: "" });

it("takes every unread canvas of the worktree, folded folders and hidden marks included, and only unread ended conversations", () => {
  const entry = list("/repo/main", [row(".doan/canvases/a.html", "new"), row(".doan/canvases/deep/b/c.html", "changed"), row(".doan/ds/seen.html"), row(".doan/canvases/x.html", "changed")]);
  const conversations = [talk("ended", "ended", true), talk("read", "ended", false), talk("running", "running", false), talk("waiting", "waiting", false), talk("sent", "ended", true)];
  expect(readTargets(entry, conversations, new Set(["sent"]))).toEqual({ kind: "ready", canvases: [".doan/canvases/a.html", ".doan/canvases/deep/b/c.html", ".doan/canvases/x.html"], conversations: ["ended"] });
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
