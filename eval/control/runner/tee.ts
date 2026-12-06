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

// The hook names each tee file after the provider process it watched (teeFileName).
export function teePids(names: readonly string[]): { kind: "claude" | "codex"; pid: number }[] {
  return names.flatMap(name => {
    const match = /^(claude|codex)-([1-9][0-9]*)(?:--[A-Za-z0-9-]{1,64})?\.jsonl$/.exec(name);
    return match ? [{ kind: match[1] as "claude" | "codex", pid: Number(match[2]) }] : [];
  });
}

// `ps -o comm=` of a pid: a provider only if a path segment names it (Claude's binary file is named by its version).
export function isProviderProcess(kind: "claude" | "codex", comm: string): boolean {
  return comm.split("/").includes(kind);
}

// Confirm a leftover pid belongs to the same provider spawn from this session, not a reused pid or an older session.
export function shouldStopProvider(info: { kind: "claude" | "codex"; comm: string; processStartedAtMs: number | undefined; recordedAtMs: number | null; sessionStartedAt: number }): boolean {
  if (!isProviderProcess(info.kind, info.comm)) return false;
  if (info.processStartedAtMs === undefined || info.recordedAtMs === null) return false;
  return info.processStartedAtMs >= info.sessionStartedAt - 1000 && info.processStartedAtMs < info.recordedAtMs + 1000;
}

// Decodes UTF-8 chunks across arbitrary boundaries so multibyte characters (e.g. Korean) are not turned into U+FFFD.
// The hook evaluates this function's source inside main: it must stay self-contained.
export function createTeeLineDecoder(StringDecoderCtor: new (encoding?: BufferEncoding) => { write(buf: Buffer): string; end(): string }, onLines: (text: string) => void): { write(chunk: Buffer): void; end(): void } {
  const decoder = new StringDecoderCtor("utf8");
  let pending = "";
  return {
    write(chunk: Buffer) {
      pending += decoder.write(chunk);
      const end = pending.lastIndexOf("\n");
      if (end >= 0) {
        onLines(pending.slice(0, end));
        pending = pending.slice(end + 1);
      }
    },
    end() {
      pending += decoder.end();
      if (pending) {
        onLines(pending);
        pending = "";
      }
    },
  };
}

// A conversation's runner gets its id in DOAN_CONVERSATION_ID (service.ts openRunner); the hook names its tee file after
// it, `<kind>-<pid>--<id>.jsonl`, so a file is attributed by identity, not by when its process started (the app starts a
// receiving conversation before the runner sees the asking turn end). Spawns outside a conversation (model and skill
// listings, usage reads) carry no id. The hook evaluates this function's source inside main: it must stay self-contained.
export function teeFileName(kind: "claude" | "codex", pid: number | undefined, conversation: string | undefined): string {
  return typeof conversation === "string" && /^[A-Za-z0-9-]{1,64}$/.test(conversation) ? `${kind}-${pid}--${conversation}.jsonl` : `${kind}-${pid}.jsonl`;
}

export function teeConversation(name: string): string | null {
  return /^(?:claude|codex)-[1-9][0-9]*--([A-Za-z0-9-]{1,64})\.jsonl$/.exec(name)?.[1] ?? null;
}

// Only a process whose tee has a turn start (turnTeeStarted) ran a turn; a runner opened for a listing never does.
// The run's own turns: its conversation's files. teeTextBetween then keeps one turn's lines by time.
export function callerTurnFiles(files: ReadonlyMap<string, string>, provider: "claude" | "codex", caller: string): string[] {
  return [...files].filter(([name, text]) => teeConversation(name) === caller && turnTeeStarted(provider, text)).map(([name]) => name);
}

// Conversations the run's requests started: another conversation's files with a turn, not yet taken.
export function startedConversationFiles(files: ReadonlyMap<string, string>, provider: "claude" | "codex", caller: string, seen: ReadonlySet<string>): string[] {
  return [...files].filter(([name, text]) => {
    const conversation = teeConversation(name);
    return conversation !== null && conversation !== caller && !seen.has(name) && turnTeeStarted(provider, text);
  }).map(([name]) => name);
}
