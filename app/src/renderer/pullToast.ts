import type { PullOutcome, PullRefusal } from "../main/onboarding/gitPull";
import { displayPath } from "./projectDisplay";
import type { PullBlock } from "./sidebarRowActions";

// The Pull item's secondary line while available: a Separate folder project pulls its Doan folder, never the source.
export function pullLine(upstream: string | undefined, separate: boolean): string | null {
  if (separate) return upstream ? `Doan folder · ${upstream}` : "Doan folder";
  return upstream ?? null;
}

// The unavailable item's line. A locked sidebar has none: the page gives the lock's reason.
export function pullReasonLine(reason: PullBlock): string | null {
  switch (reason) {
    case "locked": return null;
    case "working": return "An agent is working in this worktree.";
    case "waiting": return "An agent in this worktree is waiting for your answer.";
    case "detached": return "No branch is checked out.";
    case "missing": case "unavailable": return "This worktree was moved or deleted.";
    case "loading": return "Reading this worktree…";
    case "pulling": return "Pulling…";
    case "otherPulling": return "Another worktree of this repository is pulling.";
  }
}

export function pullingMessage(project: string, upstream: string | undefined): string {
  return upstream ? `Pulling ${project} from ${upstream}…` : `Pulling ${project}…`;
}

function refusal(p: string, reason: PullRefusal): string {
  switch (reason) {
    case "working": return `Couldn’t pull ${p}. An agent is working in this worktree. Pull again when it finishes.`;
    case "waiting": return `Couldn’t pull ${p}. An agent in this worktree is waiting for your answer. Answer it, then pull again.`;
    case "missing": case "unavailable": return `Couldn’t pull ${p}. This worktree was moved or deleted. Locate it from the project menu.`;
    case "pulling": return `Couldn’t pull ${p}. A pull of this worktree is already running.`;
    case "otherPulling": return `Couldn’t pull ${p}. Another worktree of this repository is pulling. Pull again when it finishes.`;
    case "detached": return `Couldn’t pull ${p}. No branch is checked out.`;
    case "loading": return `Couldn’t pull ${p}. Doan is still reading this worktree. Try again in a moment.`;
  }
}

// Retry only where retrying can help: an unreachable remote and a time-out.
export function pullToast(p: string, outcome: PullOutcome, home: string | null): { message: string; retry: boolean } {
  const plain = (message: string) => ({ message, retry: false });
  if (outcome.kind === "pulled") return plain(outcome.count === 1 ? `Pulled 1 commit into ${p} from ${outcome.upstream}.` : `Pulled ${outcome.count} commits into ${p} from ${outcome.upstream}.`);
  if (outcome.kind === "upToDate") return plain(`${p} is already up to date with ${outcome.upstream}.`);
  if (outcome.kind === "refused") return plain(refusal(p, outcome.reason));
  const { branch = "This branch", remote = "the remote", remoteBranch = "The branch", upstream = "its upstream" } = outcome;
  switch (outcome.code) {
    case "no_upstream": return plain(`Couldn’t pull ${p}. ${branch} doesn’t track a remote branch. Set an upstream in a terminal, then pull again.`);
    case "diverged": return plain(`Couldn’t pull ${p}. ${branch} and ${upstream} both have new commits, so Doan can’t fast-forward. Merge or rebase in a terminal.`);
    case "local_changes": return plain(`Couldn’t pull ${p}. The pull would overwrite uncommitted or untracked files. Commit, stash or move them, then pull again.`);
    case "repository_unreachable": return { message: `Couldn’t reach ${remote} to pull ${p}. Check your connection and Git sign-in, then retry. Your files weren’t changed.`, retry: true };
    case "remote_missing": return plain(`Couldn’t pull ${p}: no repository was found at ${remote}, or your Git sign-in can’t access it. Check the remote’s URL in a terminal. Your files weren’t changed.`);
    case "upstream_gone": return plain(`Couldn’t pull ${p}: ${remoteBranch} no longer exists on ${remote}. Set another upstream in a terminal. Your files weren’t changed.`);
    case "timed_out": return { message: `Pulling ${p} from ${remote} took over 2 minutes, so Doan stopped it. Retry, or pull in a terminal.`, retry: true };
    case "locked": {
      const base = `Couldn’t pull ${p}. Another Git command is using this worktree. Wait a moment and pull again.`;
      return plain(outcome.lock ? `${base} If it keeps failing and no Git app or terminal is running, delete ${displayPath(outcome.lock, home)}.` : base);
    }
    case "git_missing": return plain(`Couldn’t pull ${p} because Git isn’t installed. Install Git, then try again.`);
    case "repository_config": return plain(outcome.key
      ? `Doan didn’t pull ${p} because its Git config sets ${outcome.key}, which runs a program. Pull in a terminal instead.`
      : `Doan didn’t pull ${p} because it couldn’t read all of its Git config. Pull in a terminal instead.`);
    case "pull_failed": return plain(`Couldn’t pull ${p}. Git stopped with an error. Pull in a terminal to see what went wrong.`);
  }
}
