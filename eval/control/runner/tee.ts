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
