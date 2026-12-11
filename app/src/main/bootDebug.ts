// Opt-in boot tracing for a packaged build that has no DevTools: DOAN_DEBUG_BOOT=1 prints the startup, the main window's
// console, its IPC calls and the renderer's first screen to stderr. Off, it installs nothing and prints nothing.

export const DEBUG_BOOT_ENV = "DOAN_DEBUG_BOOT";
// Passed to the main window's preload, which reads its own copy of this name (a sandboxed preload imports no main code).
export const DEBUG_BOOT_ARGUMENT = "--doan-debug-boot";
// The preload and renderer send their trace lines here; main listens only when tracing is on.
export const DEBUG_BOOT_CHANNEL = "debug:boot-log";

type Listener = (...args: unknown[]) => void;
type Emitter = { on(event: string, listener: Listener): unknown };

export type BootTrace = {
  readonly on: boolean;
  step(text: string): void;
  // The main window's arguments: the preload's switch, when on.
  windowArguments(): string[];
  contents(contents: Emitter): void;
  process(target: Emitter): void;
  ipc(ipcMain: Emitter): void;
};

export function debugBootOn(env: Record<string, string | undefined> = process.env): boolean {
  return env[DEBUG_BOOT_ENV] === "1";
}

function describe(value: unknown): string {
  if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`;
  return String(value);
}

export function createBootTrace(on: boolean, write: (line: string) => void = line => { process.stderr.write(`${line}\n`); }, now: () => number = Date.now): BootTrace {
  const started = now();
  const step = (text: string) => {
    if (!on) return;
    const at = now();
    write(`doan-debug ${new Date(at).toISOString()} +${at - started}ms ${text}`);
  };
  return {
    on,
    step: text => step(`main: ${text}`),
    windowArguments: () => on ? [DEBUG_BOOT_ARGUMENT] : [],
    contents(contents) {
      if (!on) return;
      const listen = (event: string, listener: (...args: never[]) => void) => contents.on(event, listener as Listener);
      // Every frame and level: the canvas iframe's messages are told apart by their source.
      listen("console-message", (details?: { level?: string; message?: string; sourceId?: string; lineNumber?: number }) => {
        step(`console.${details?.level ?? "?"}: ${details?.message ?? ""} (${details?.sourceId ?? ""}:${details?.lineNumber ?? "?"})`);
      });
      for (const event of ["did-start-loading", "dom-ready", "did-finish-load", "did-stop-loading", "unresponsive", "responsive"]) {
        listen(event, () => step(`window: ${event}`));
      }
      listen("did-navigate", (_event: unknown, url?: string) => step(`window: did-navigate ${url ?? ""}`));
      listen("did-fail-load", (_event: unknown, code?: number, description?: string, url?: string) => step(`window: did-fail-load ${code} ${description} ${url ?? ""}`));
      listen("render-process-gone", (_event: unknown, details?: { reason?: string; exitCode?: number }) => step(`window: render-process-gone ${details?.reason} ${details?.exitCode}`));
      listen("preload-error", (_event: unknown, path?: string, error?: unknown) => step(`window: preload-error ${path} ${describe(error)}`));
    },
    process(target) {
      if (!on) return;
      target.on("unhandledRejection", ((reason: unknown) => step(`main: unhandled rejection: ${describe(reason)}`)) as Listener);
      target.on("uncaughtExceptionMonitor", ((error: unknown) => step(`main: uncaught exception: ${describe(error)}`)) as Listener);
    },
    ipc(ipcMain) {
      if (!on) return;
      ipcMain.on(DEBUG_BOOT_CHANNEL, ((_event: unknown, line: unknown) => step(String(line))) as Listener);
    },
  };
}
