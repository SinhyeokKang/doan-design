import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { agentEnvironment, isolateUserInstructions, registeredCodexMcpServers, runProcess } from "./agent.ts";
import type { Agent } from "./args.ts";
import { LOG_BYTES, readArtifact } from "./artifact.ts";
import { judgeCommand, judgeFor, parseJudgement, type Judgement, type Layer } from "./judge.ts";
import { claudeFinal, lastErrorLine, usageLimitOf } from "./usage-limit.ts";
import { outsideCodexSandbox } from "./workspace.ts";

// Whether a Claude or Codex process stopped at its usage limit, from the parts usageLimitOf reads; an unreadable log is no limit.
export function hitLimit(kind: Agent, exitCode: number | null, stdoutPath: string, stderrPath: string): boolean {
  try {
    const read = (path: string) => readArtifact(path, LOG_BYTES).toString("utf8");
    return kind === "claude"
      ? usageLimitOf({ kind, exitCode, finalEvent: claudeFinal(read(stdoutPath)) })
      : usageLimitOf({ kind, exitCode, stderrTail: lastErrorLine(read(stderrPath)) });
  } catch {
    return false;
  }
}

export function judgeEnvironment(judgeAgent: Agent, env: NodeJS.ProcessEnv, cwd: string): NodeJS.ProcessEnv {
  return { ...isolateUserInstructions(judgeAgent, agentEnvironment(env), join(cwd, "codex-home")), DOAN_RUNTIME: join(cwd, "runtime.json") };
}

// `layers`: the layers this judge's prompt offers (the control judge's differ from /agent-eval's).
export async function runJudge(agent: Agent, prompt: string, dir: string, layers?: readonly Layer[]): Promise<{ judgement: Judgement | null | "usage_limit"; raw: string }> {
  const judgeAgent = judgeFor(agent);
  // The judge's Codex home holds links to the user's sign-in while the other lane's Codex agents run.
  const cwd = outsideCodexSandbox("doan-eval-judge-");
  try {
    const outFile = join(dir, "judge-last-message.txt");
    const env = judgeEnvironment(judgeAgent, process.env, cwd);
    const codexServers = judgeAgent === "codex" ? registeredCodexMcpServers(env, cwd) : [];
    const { cmd, args } = judgeCommand(judgeAgent, prompt, outFile, codexServers);
    const stdoutPath = join(dir, "judge-stdout.log"), stderrPath = join(dir, "judge-stderr.log");
    const result = await runProcess({ cmd, args, cwd, env, timeoutSec: 600, stdoutPath, stderrPath });
    const bytes = existsSync(outFile) ? readArtifact(outFile, 1 << 20) : readArtifact(stdoutPath, LOG_BYTES);
    const raw = bytes.toString("utf8");
    // The Claude judge prints plain text, so its whole stdout is its result.
    const limited = judgeAgent === "claude"
      ? usageLimitOf({ kind: "claude", exitCode: result.code, finalEvent: { isError: result.code !== 0, text: readArtifact(stdoutPath, LOG_BYTES).toString("utf8") } })
      : hitLimit("codex", result.code, stdoutPath, stderrPath);
    return { judgement: limited ? "usage_limit" : result.timedOut ? null : parseJudgement(raw, layers), raw };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
