import { constants } from "node:os";

export type SignalName = "SIGINT" | "SIGTERM" | "SIGHUP";
export const signalCode = (signal: SignalName) => 128 + constants.signals[signal];

// The first signal marks the round interrupted and kills the detached agent and judge groups; a second exits at once.
// Not a second SIGHUP: a closing terminal sends two (the shell's, then the kernel's), which would skip the cleanup.
export function createSignalHandler(deps: { killRunning: () => void; exit: (code: number) => void; onFirst: (signal: SignalName) => void }): (signal: SignalName) => void {
  let first: SignalName | null = null;
  return signal => {
    if (first) { if (signal !== "SIGHUP") deps.exit(signalCode(first)); return; }
    first = signal;
    deps.onFirst(signal);
    deps.killRunning();
  };
}
