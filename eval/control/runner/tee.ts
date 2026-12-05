// The line the app's main process writes for one provider message, or null to drop it. The hook evaluates this
// function's source inside main, so it must not reference anything outside itself (normalize.ts reads these lines).
export function teeLine(kind: "claude" | "codex", dir: "in" | "out", message: Record<string, unknown>, t: number): Record<string, unknown> | null {
  if (kind === "claude") return message.type === "stream_event" ? null : { t, dir, frame: message };
  return typeof message.method === "string" && message.method.endsWith("/delta") ? null : { t, ...message };
}

// One turn's lines out of every tee file of its provider, by time; a turn's window is the runner's own clock.
export function teeTextBetween(files: readonly string[], fromMs: number, toMs: number): string {
  const rows: { t: number; line: string }[] = [];
  for (const text of files)
    for (const line of text.split("\n")) {
      let t: unknown;
      try { t = (JSON.parse(line) as { t?: unknown }).t; } catch { continue; }
      if (typeof t === "number" && t >= fromMs && t <= toMs) rows.push({ t, line });
    }
  return rows.sort((a, b) => a.t - b.t).map(row => row.line).join("\n");
}

// The time of a tee file's first line, or null for an empty or unreadable one: a provider process's start.
export function teeFirstTime(text: string): number | null {
  const first = text.slice(0, text.indexOf("\n") === -1 ? undefined : text.indexOf("\n"));
  try { const t = (JSON.parse(first) as { t?: unknown }).t; return typeof t === "number" ? t : null; } catch { return null; }
}

// Whether a turn's tee text holds the provider's start of a turn: Claude's system/init, Codex's turn/start.
export function turnTeeStarted(provider: "claude" | "codex", text: string): boolean {
  for (const line of text.split("\n")) {
    let row: { dir?: unknown; method?: unknown; frame?: { type?: unknown; subtype?: unknown } };
    try { row = JSON.parse(line) as typeof row; } catch { continue; }
    if (provider === "claude" ? row.frame?.type === "system" && row.frame.subtype === "init" : row.method === "turn/start") return true;
  }
  return false;
}

// The hook names each tee file `<kind>-<pid>.jsonl` after the provider process it watched.
export function teePids(names: readonly string[]): { kind: "claude" | "codex"; pid: number }[] {
  return names.flatMap(name => {
    const match = /^(claude|codex)-([1-9][0-9]*)\.jsonl$/.exec(name);
    return match ? [{ kind: match[1] as "claude" | "codex", pid: Number(match[2]) }] : [];
  });
}

// `ps -o comm=` of a pid: a provider only if a path segment names it (Claude's binary file is named by its version).
export function isProviderProcess(kind: "claude" | "codex", comm: string): boolean {
  return comm.split("/").includes(kind);
}
