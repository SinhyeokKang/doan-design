import type { CleanupReport } from "./cleanup.ts";

// The runner must stop at once (a signal, a Keychain prompt); cleanup still runs and its report rides along.
export class Abort extends Error { cleanup: CleanupReport | null = null; }

export interface Guard { timeoutMs: number; abort: () => string | null; what: string }

// Any app call can hang behind a prompt in main, so none waits without a bound or past a stop request.
// Given as a function, the call is made only after the stop check, so a stopped round sends the app nothing more.
export function guarded<T>(call: Promise<T> | (() => Promise<T>), guard: Guard): Promise<T> {
  const stop = guard.abort();
  if (stop) { if (typeof call !== "function") call.catch(() => {}); return Promise.reject(new Abort(stop)); }
  const work = typeof call === "function" ? call() : call;
  return new Promise<T>((resolve, reject) => {
    const poll = setInterval(() => { const reason = guard.abort(); if (reason) { done(); reject(new Abort(reason)); } }, 250);
    const timer = setTimeout(() => { done(); reject(new Error(`${guard.what} timed out after ${guard.timeoutMs} ms`)); }, guard.timeoutMs);
    const done = () => { clearInterval(poll); clearTimeout(timer); };
    work.then(value => { done(); resolve(value); }, (error: unknown) => { done(); reject(error); });
  });
}
