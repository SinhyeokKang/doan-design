import { dirname, isAbsolute, join, resolve } from "node:path";

// The one place for the run models (the control-eval skill, 'Model boundary'): Claude's list has the alias, not claude-haiku-5-5.
export const MODELS = { claude: "haiku", codex: "gpt-6-luna" } as const;
export const EFFORT = "high";
// The cap keeps a typo in --scenarios from starting an hour of real turns.
export const MAX_SCENARIOS = 12;
// A canvas request is judged at most BIND_GRACE_MS (10 s) after its turn ends, and then the start or send itself takes a
// few seconds; past this the runner stops waiting and cleanup still deletes what was started.
export const REQUEST_SETTLE_MS = 30_000;
// How long the runner waits for an accepted project-image request to be applied to the seed.
export const THUMBNAIL_WAIT_MS = 5_000;
// How long the runner waits for a started conversation's turn to begin (it is then interrupted) or end.
export const STARTED_TURN_MS = 60_000;
// The only profile files a run restores; agent-auth/ and provider files are never put back over a token refresh.
export const SNAPSHOT_FILES = ["folders.json", "auto-folders.json", "canvas-seen.json", "onboarding.json", "preferences.json", "ui-state.json"] as const;

export function mainCheckoutFrom(commonDir: string, cwd: string): string {
  const absolute = isAbsolute(commonDir) ? commonDir : resolve(cwd, commonDir);
  if (!absolute.endsWith("/.git")) throw new Error(`git common dir ${absolute} is not a checkout's .git`);
  return dirname(absolute);
}

export function profilePaths(main: string) {
  const root = join(main, ".scratch/control-eval");
  return {
    root, profile: join(root, "profile"), home: join(root, "home"), seed: join(root, "seed"), snapshot: join(root, "snapshot"),
    // A worktree's own Electron waits on a Keychain prompt for safe storage; the main checkout's is the one signed in.
    electron: join(main, "app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"),
  };
}
export type ProfilePaths = ReturnType<typeof profilePaths>;
