import { CLAUDE_LIMIT_NOTICE, CODEX_LIMIT_NOTICE } from "../../app/src/main/conversation/usageLimit.ts";

// What a Claude process said last: its final result, and the synthetic assistant message Claude Code writes for an
// account problem right before it. A judge's plain-text output is its result.
export interface ClaudeFinal { isError: boolean; text: string; synthetic?: string }

// Only these parts are read, so the same words in a prompt, a transcript or a judgement do not count. Codex repeats the
// prompt on stderr, so only the last error line of a failed run is read.
export interface LimitSource { kind: "claude" | "codex"; exitCode: number | null; finalEvent?: ClaudeFinal | undefined; stderrTail?: string | undefined }

export function usageLimitOf(source: LimitSource): boolean {
  if (source.kind === "claude") {
    const final = source.finalEvent;
    if (!final?.isError) return false;
    return [final.text, final.synthetic].some(text => text !== undefined && CLAUDE_LIMIT_NOTICE.test(text.trim()));
  }
  return source.exitCode !== 0 && source.stderrTail !== undefined && CODEX_LIMIT_NOTICE.test(source.stderrTail);
}

// The last `result` event of a stream-json stdout and the synthetic message of the last assistant event before it
// (other events may sit between them); undefined when the run ended without a result (timed out or killed).
export function claudeFinal(stdout: string): ClaudeFinal | undefined {
  let assistant: Record<string, unknown> | undefined;
  let final: ClaudeFinal | undefined;
  for (const line of stdout.split(/\r?\n/)) {
    let event: unknown;
    try { event = JSON.parse(line); } catch { continue; }
    if (typeof event !== "object" || event === null) continue;
    const e = event as Record<string, unknown>;
    if (e.type === "result") {
      const message = assistant?.message as { model?: unknown; content?: unknown } | undefined;
      const synthetic = message?.model === "<synthetic>" && Array.isArray(message.content)
        ? message.content.flatMap(block => typeof block?.text === "string" ? [block.text as string] : []).join("\n")
        : undefined;
      final = { isError: e.is_error === true, text: typeof e.result === "string" ? e.result : "", ...(synthetic === undefined ? {} : { synthetic }) };
      assistant = undefined;
    }
    if (e.type === "assistant") assistant = e;
  }
  return final;
}

export function lastErrorLine(stderr: string): string | undefined {
  return stderr.split(/\r?\n/).filter(line => /\berror\b/i.test(line)).at(-1);
}
