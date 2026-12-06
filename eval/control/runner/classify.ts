import type { NormalizedTurn } from "../normalize.ts";

// What a run's facts say about whether it measured anything; null means every turn ran and was recorded.
export interface RunFacts {
  setupError: string | null;
  // The session's own error (an exception outside a turn), stack included.
  runError: string | null;
  prompts: number;
  // teeStarted: the turn's tee window has the provider's init or turn/start line. failed: the app's turn.failed
  // (code and detail), so the provider ended the turn, not the agent.
  turns: readonly { error: string | null; teeStarted: boolean; timedOut?: boolean; failed?: string | null }[];
}

// An empty tee means the runner saw nothing of the turn (a provider started another way, a tee that never attached):
// counting that as the agent's fail would be a silent mismeasure.
export function runSetupError(facts: RunFacts): string | null {
  if (facts.setupError !== null) return facts.setupError;
  if (facts.runError !== null) return `run error: ${facts.runError.split("\n")[0]}`;
  const failed = facts.turns.find(turn => turn.error !== null);
  if (failed) return failed.error;
  const providerFailed = facts.turns.find(turn => turn.failed);
  if (providerFailed?.failed) return `turn failed: ${providerFailed.failed.split("\n")[0]}`;
  const blind = facts.turns.findIndex(turn => !turn.teeStarted);
  if (blind >= 0) return `no tee lines for turn ${blind + 1}`;
  // Fewer turns than prompts with nothing above to explain it is left to the scenario's checks.
  return null;
}

export function runSignedOut(turns: readonly { failed?: string | null }[]): boolean {
  return turns.some(turn => !!turn.failed && signedOutError(turn.failed));
}

// Match only the app's own rate_limited failure code, not arbitrary prose in another failure's detail.
export function usageLimitError(text: string): boolean {
  return /^rate_limited(?::|$)/.test(text);
}

// A real usage/rate limit completes the provider's error frame and fails the app turn; detect it before setup_error.
export function runUsageLimited(turns: readonly { failed?: string | null; normalized?: Pick<NormalizedTurn, "limit"> }[]): boolean {
  return turns.some(turn => !!turn.failed && (usageLimitError(turn.failed) || turn.normalized?.limit != null));
}

// Only the provider's own sign-in errors; a word such as "catalog" or "logs" is not one.
export function signedOutError(text: string): boolean {
  return /\bnot[_ ]logged[_ ]in\b|\bsigned[_ ]out\b|\bsign in again\b|\bunauthori[sz]ed\b|\bauthentication (required|failed)\b|\blogin required\b/i.test(text);
}

// A turn the runner stopped at its timeout measured nothing, the run's own or a received turn it followed.
export function runTimedOut(turns: readonly { timedOut: boolean }[], followed: readonly { timedOut: boolean }[]): boolean {
  return turns.some(turn => turn.timedOut) || followed.some(turn => turn.timedOut);
}
