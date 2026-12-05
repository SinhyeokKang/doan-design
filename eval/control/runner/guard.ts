import type { CleanupReport } from "./cleanup.ts";

// The runner must stop at once (a signal, a Keychain prompt); cleanup still runs and its report rides along.
export class Abort extends Error { cleanup: CleanupReport | null = null; }

export interface Guard { timeoutMs: number; abort: () => string | null; what: string }

// Any app call can hang behind a prompt in main, so none waits without a bound or past a stop request.
export function guarded<T>(work: Promise<T>, guard: Guard): Promise<T> {
  const stop = guard.abort();
  if (stop) { work.catch(() => {}); return Promise.reject(new Abort(stop)); }
  return new Promise<T>((resolve, reject) => {
    const poll = setInterval(() => { const reason = guard.abort(); if (reason) { done(); reject(new Abort(reason)); } }, 250);
    const timer = setTimeout(() => { done(); reject(new Error(`${guard.what} timed out after ${guard.timeoutMs} ms`)); }, guard.timeoutMs);
    const done = () => { clearInterval(poll); clearTimeout(timer); };
    work.then(value => { done(); resolve(value); }, (error: unknown) => { done(); reject(error); });
  });
}
