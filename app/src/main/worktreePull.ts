import type { PullRefusal } from "./onboarding/gitPull";
import type { FolderEntry } from "./view";

// Pull is judged per Git worktree: an agent in any project registered inside it may be editing the files a pull
// changes, as projectRemovalBusy and cliRemove judge their roots.
export interface AgentSignals {
  // Unaccepted starts and sends (ConversationService.pendingRoots).
  pending: ReadonlySet<string>;
  conversations(root: string): readonly { working: boolean; phase: string }[];
  // Terminal `doan work`.
  work: readonly { root: string }[];
}

// A registered root a running pull holds up: its own worktree's, or another worktree's of the same repository.
export interface PullState { root: string; state: "pulling" | "otherPulling" }

export function pullAgentState(roots: readonly string[], signals: AgentSignals): "working" | "waiting" | null {
  let waiting = false;
  for (const root of roots) {
    if (signals.pending.has(root) || signals.work.some(item => item.root === root)) return "working";
    for (const c of signals.conversations(root)) {
      if (c.working || c.phase === "running") return "working";
      if (c.phase === "waiting") waiting = true;
    }
  }
  return waiting ? "waiting" : null;
}

export function worktreeRoots(root: string, registered: readonly string[], topOf: (root: string) => string | null): { top: string; roots: string[] } | null {
  const top = topOf(root);
  return top === null ? null : { top, roots: registered.filter(path => topOf(path) === top) };
}

// Checked again on every press: the menu's state can be older than this.
export function pullDecision(input: { entry: FolderEntry | undefined; agent: "working" | "waiting" | null; inFlight: "pulling" | "otherPulling" | null }): PullRefusal | null {
  const { entry } = input;
  if (!entry) return "unavailable";
  if (entry.kind === "notFound") return "missing";
  if (entry.kind === "loading") return "loading";
  if (input.inFlight) return input.inFlight;
  if (input.agent) return input.agent;
  if (entry.kind === "list" && entry.git?.detached !== undefined) return "detached";
  return null;
}
