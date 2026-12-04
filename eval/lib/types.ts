import type { RenderExchange } from "./call-log.ts";
import type { ToolCalls } from "./transcript.ts";

// The contract of scenario checks: they read and run only through the context, so the same checks score a real
// agent run and a self-test fixture.

export type Check = { id: string; pass: boolean; detail: string };

export interface WorkExchange {
  request: { v: 3; action: "start" | "update" | "done"; root: string; path?: string; frame?: string; note?: string; session?: string; provider?: "claude" | "codex"; conversation?: string };
  response: { v: 3; ok: boolean; error?: { code: string; message: string }; others?: { kind: string; provider?: string; frame?: string; note?: string }[] };
  at: string;
  hashes: Record<string, string | null>;
  // The requested canvas's text when an accepted update arrived (null when unreadable), so a check can tell
  // which frames were already edited; absent on every other exchange.
  canvas?: string | null;
}

export interface OpenExchange {
  request: { v: 4; root: string; path: string; frame?: string };
  response: { v: 4; ok: true; opened: true; frame: "found" | "missing" | "none" } | { v: 4; ok: false; error: { code: string; message: string } };
  at: string;
  // SHA-256 of the requested canvas when the request arrived; empty for a refused request.
  hashes: Record<string, string | null>;
}

export interface PrototypeExchange {
  request: { v: 6; root: string; path: string; frame: string; mark: string };
  response: { v: 6; ok: true; played: true } | { v: 6; ok: false; error: { code: string; message: string } };
  at: string;
  hashes: Record<string, string | null>;
}

export interface SortExchange {
  request: { v: 9; root: string; path: string; order?: "name" | "edited" };
  response: { v: 9; ok: true; order: "name" | "edited"; own: boolean } | { v: 9; ok: false; error: { code: string; message: string } };
  at: string;
}

// One exchange of the fake app's handoff log: v5 for `doan handoff`, v8 for `doan send`.
interface RequestExchange<V extends 5 | 8> {
  request: { v: V; root: string; handoff: string; path: string; text: string };
  response: { v: V; ok: true; requested: true } | { v: V; ok: false; error: { code: string; message: string } };
  at: string;
  // SHA-256 of the requested canvas when the request arrived; empty for a refused request.
  hashes: Record<string, string | null>;
}
export type HandoffExchange = RequestExchange<5>;
export type SendExchange = RequestExchange<8>;

export interface CheckContext {
  // Absolute path of the final repo (the pasted instruction's root).
  repo: string;
  // Absolute path the agent ran in: `repo`, or the second worktree when the
  // scenario sets `worktree`.
  cwd: string;
  agent: "claude" | "codex" | "fixture";
  // stdout + stderr of the agent run.
  transcript: string;
  // The matching Codex rollout preserves the order of messages and tool calls across stdout and stderr.
  orderedTranscript?: string;
  // Extracted invocation evidence, including the Codex rollout when available.
  calls: ToolCalls;
  // The packaged CLI (a temporary build in self-test); `--json --repo <repo>` is appended.
  // `json` is the parsed stdout, or null when stdout is not JSON.
  doan(args: string[]): { code: number; json: any };
  // Paths are relative to the repo; a path that leaves the repo throws.
  read(path: string): string | null;
  exists(path: string): boolean;
  // Content at the seed commit, or null when the path did not exist there.
  seed(path: string): string | null;
  // Paths changed, added or deleted since the seed commit, sorted.
  changedFiles(): string[];
  // changedFiles() for `cwd`.
  cwdChangedFiles(): string[];
  // Final changes against the synthetic source snapshot. Null when no source was seeded.
  sourceChangedFiles(): string[] | null;
  // The fake app's app-socket v2 exchanges in order, token removed: `request` is
  // the parsed request, `response` the reply. Empty when there were none.
  onboarding(): { request: any; response: any }[];
  // App-socket v3 exchanges and SHA-256 snapshots at arrival; null means unavailable.
  work(): WorkExchange[];
  // Names the OS reported under `repo`'s `.doan/canvases/` and `.doan/ds/`, in order with repeats (null: unnamed).
  // A worktree `cwd` is not watched. Returns null when no watch ran or it failed.
  canvasNames(): (string | null)[] | null;
  // App-socket v4 exchanges (`doan open`) in order, token removed; empty when there were none.
  open(): OpenExchange[];
  // App-socket v5 exchanges (`doan handoff`) in order, token removed; empty when there were none.
  handoff(): HandoffExchange[];
  // App-socket v8 exchanges (`doan send`) in order, token removed; empty when there were none.
  send(): SendExchange[];
  // App-socket v6 exchanges, token removed, with canvas hashes at arrival.
  render(): RenderExchange[];
  prototype(): PrototypeExchange[];
  // App-socket v9 exchanges (`doan sort`) in order, token removed; empty when there were none.
  sort(): SortExchange[];
  // Runs in the repo with the agent's environment except PATH, which is the runner's, and stdin from /dev/null.
  run(cmd: string, args: string[]): { code: number; stdout: string; stderr: string };
  // Git in the repo (the separate Git dir if `git: false`) with hooks, fsmonitor and filters off: the agent's config
  // is untrusted, so checks read Git through this, never `run("git", …)`.
  git(args: string[]): { code: number; stdout: string; stderr: string };
}

// The default export of `eval/scenarios/<id>/checks.ts`.
export type Checks = (ctx: CheckContext) => Check[];
