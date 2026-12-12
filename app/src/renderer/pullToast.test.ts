import { describe, expect, it } from "vitest";
import { pullingMessage, pullLine, pullReasonLine, pullToast } from "./pullToast";

describe("the Pull item's line", () => {
  it("names the upstream once known, and the Doan folder in a Separate folder project", () => {
    expect(pullLine(undefined, false)).toBeNull();
    expect(pullLine("origin/main", false)).toBe("origin/main");
    expect(pullLine(undefined, true)).toBe("Doan folder");
    expect(pullLine("origin/main", true)).toBe("Doan folder · origin/main");
  });

  it("gives each reason the draft's words, and no line of its own while the page holds the sidebar", () => {
    expect(pullReasonLine("working")).toBe("An agent is working in this worktree.");
    expect(pullReasonLine("waiting")).toBe("An agent in this worktree is waiting for your answer.");
    expect(pullReasonLine("detached")).toBe("No branch is checked out.");
    expect(pullReasonLine("missing")).toBe("This worktree was moved or deleted.");
    expect(pullReasonLine("unavailable")).toBe("This worktree was moved or deleted.");
    expect(pullReasonLine("loading")).toBe("Reading this worktree…");
    expect(pullReasonLine("pulling")).toBe("Pulling…");
    expect(pullReasonLine("otherPulling")).toBe("Another worktree of this repository is pulling.");
    expect(pullReasonLine("locked")).toBeNull();
  });
});

describe("pull toasts", () => {
  it("says what is being pulled, with the upstream once known", () => {
    expect(pullingMessage("atlas", "origin/main")).toBe("Pulling atlas from origin/main…");
    expect(pullingMessage("atlas", undefined)).toBe("Pulling atlas…");
  });

  it("writes one commit and several as separate sentences, and up to date with the project first", () => {
    expect(pullToast("atlas", { kind: "pulled", count: 1, upstream: "origin/main" }, null)).toEqual({ message: "Pulled 1 commit into atlas from origin/main.", retry: false });
    expect(pullToast("atlas", { kind: "pulled", count: 12, upstream: "origin/main" }, null)).toEqual({ message: "Pulled 12 commits into atlas from origin/main.", retry: false });
    expect(pullToast("atlas", { kind: "upToDate", upstream: "origin/main" }, null)).toEqual({ message: "atlas is already up to date with origin/main.", retry: false });
  });

  it("says what failed, why and what to do, with Retry only for an unreachable remote and a time-out", () => {
    const failed = (code: string, more: object = {}) => pullToast("atlas", { kind: "failed", code, ...more } as Parameters<typeof pullToast>[1], "/Users/me");
    expect(failed("no_upstream", { branch: "main" })).toEqual({ message: "Couldn’t pull atlas. main doesn’t track a remote branch. Set an upstream in a terminal, then pull again.", retry: false });
    expect(failed("diverged", { branch: "main", upstream: "origin/main" })).toEqual({ message: "Couldn’t pull atlas. main and origin/main both have new commits, so Doan can’t fast-forward. Merge or rebase in a terminal.", retry: false });
    expect(failed("local_changes")).toEqual({ message: "Couldn’t pull atlas. The pull would overwrite uncommitted or untracked files. Commit, stash or move them, then pull again.", retry: false });
    expect(failed("repository_unreachable", { remote: "origin" })).toEqual({ message: "Couldn’t reach origin to pull atlas. Check your connection and Git sign-in, then retry. Your files weren’t changed.", retry: true });
    expect(failed("remote_missing", { remote: "origin" })).toEqual({ message: "Couldn’t pull atlas: no repository was found at origin, or your Git sign-in can’t access it. Check the remote’s URL in a terminal. Your files weren’t changed.", retry: false });
    expect(failed("upstream_gone", { remote: "origin", remoteBranch: "main" })).toEqual({ message: "Couldn’t pull atlas: main no longer exists on origin. Set another upstream in a terminal. Your files weren’t changed.", retry: false });
    expect(failed("timed_out", { remote: "origin" })).toEqual({ message: "Pulling atlas from origin took over 2 minutes, so Doan stopped it. Retry, or pull in a terminal.", retry: true });
    expect(failed("locked", { lock: "/Users/me/Studio/atlas/.git/worktrees/atlas-release/index.lock" })).toEqual({ message: "Couldn’t pull atlas. Another Git command is using this worktree. Wait a moment and pull again. If it keeps failing and no Git app or terminal is running, delete ~/Studio/atlas/.git/worktrees/atlas-release/index.lock.", retry: false });
    expect(failed("git_missing")).toEqual({ message: "Couldn’t pull atlas because Git isn’t installed. Install Git, then try again.", retry: false });
    expect(failed("repository_config", { key: "core.sshCommand" })).toEqual({ message: "Doan didn’t pull atlas because its Git config sets core.sshCommand, which runs a program. Pull in a terminal instead.", retry: false });
    expect(failed("repository_config")).toEqual({ message: "Doan didn’t pull atlas because it couldn’t read all of its Git config. Pull in a terminal instead.", retry: false });
    expect(failed("pull_failed")).toEqual({ message: "Couldn’t pull atlas. Git stopped with an error. Pull in a terminal to see what went wrong.", retry: false });
  });

  it("gives a refused pull its reason without Retry", () => {
    const refused = (reason: string) => pullToast("atlas", { kind: "refused", reason } as Parameters<typeof pullToast>[1], null);
    expect(refused("working")).toEqual({ message: "Couldn’t pull atlas. An agent is working in this worktree. Pull again when it finishes.", retry: false });
    expect(refused("waiting")).toEqual({ message: "Couldn’t pull atlas. An agent in this worktree is waiting for your answer. Answer it, then pull again.", retry: false });
    expect(refused("missing")).toEqual({ message: "Couldn’t pull atlas. This worktree was moved or deleted. Locate it from the project menu.", retry: false });
    expect(refused("pulling")).toEqual({ message: "Couldn’t pull atlas. A pull of this worktree is already running.", retry: false });
    expect(refused("otherPulling")).toEqual({ message: "Couldn’t pull atlas. Another worktree of this repository is pulling. Pull again when it finishes.", retry: false });
    expect(refused("detached")).toEqual({ message: "Couldn’t pull atlas. No branch is checked out.", retry: false });
    expect(refused("loading")).toEqual({ message: "Couldn’t pull atlas. Doan is still reading this worktree. Try again in a moment.", retry: false });
  });
});
