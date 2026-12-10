import type { StoredProvider } from "../main/agentAuth/types";
import type { LiveTask, TaskKind, TaskStatus } from "../main/conversation/types";
import type { EndedTask } from "./threadItems";
import { elapsedText } from "./turnStatus";

// What a task indicator, an ended task row and a report marker say. Main never keeps a command's text, so a command is
// named by its kind.

export function taskName(task: { kind: TaskKind; description: string }): string {
  if (task.kind === "command") return "Background command";
  return task.description || "Subagent";
}
export const toolUsesText = (n: number) => `${n} tool use${n === 1 ? "" : "s"}`;

// One line's facts in drawing order; an unknown one is absent, never 0.
export interface TaskFacts { state?: "Failed" | "Stopped"; type?: string; count?: string; time?: string; tool?: string }
const STATE = { completed: undefined, failed: "Failed", stopped: "Stopped" } as const;
const RESULT: Record<TaskStatus, string> = { completed: "Done", failed: "Failed", stopped: "Stopped" };
const ENDED_WORD: Record<TaskStatus, string> = { completed: "finished", failed: "failed", stopped: "stopped" };

function shared(task: { kind: TaskKind; subagentType?: string; toolUses?: number }): TaskFacts {
  return {
    ...task.kind === "agent" && task.subagentType ? { type: task.subagentType } : {},
    ...task.toolUses !== undefined ? { count: toolUsesText(task.toolUses) } : {},
  };
}
export function liveFacts(task: LiveTask, now: number): TaskFacts {
  return { ...shared(task), time: elapsedText(now - task.startedAt), ...task.tool ? { tool: task.tool } : {} };
}
export function endedFacts(task: EndedTask): TaskFacts {
  const state = STATE[task.status];
  return { ...state ? { state } : {}, ...shared(task), ...task.durationMs !== undefined ? { time: elapsedText(task.durationMs) } : {} };
}
// Claude Code gives a description, Codex only the agent's name.
export function expandedFacts(task: EndedTask, provider: StoredProvider): { label: string; value: string }[] {
  const type = task.kind === "command" ? "Command" : task.subagentType ? `${task.subagentType} subagent` : "Subagent";
  return [
    { label: provider === "codex" ? "Name" : "Task", value: taskName(task) },
    { label: "Type", value: type },
    ...task.toolUses !== undefined ? [{ label: "Tool uses", value: String(task.toolUses) }] : [],
    ...task.durationMs !== undefined ? [{ label: "Time", value: elapsedText(task.durationMs) }] : [],
    { label: "Result", value: RESULT[task.status] },
  ];
}
export const reportText = (task: { kind: TaskKind; description: string; status: TaskStatus }) => `${taskName(task)} ${ENDED_WORD[task.status]}`;

// count: the task indicators under the line; 0 when only work inside a subagent is left. stopping: the slot's Stop is
// under way, and no report turn follows a stop.
export function backgroundText(count: number, provider: string, stopping = false): string {
  if (stopping) {
    if (count === 0) return `Background work is stopping. ${provider} won’t report on it.`;
    return count === 1 ? `1 background task is stopping. ${provider} won’t report on it.` : `${count} background tasks are stopping. ${provider} won’t report on them.`;
  }
  if (count === 0) return `Background work is still running. ${provider} reports when it finishes.`;
  return count === 1 ? `1 background task is still running. ${provider} reports when it finishes.` : `${count} background tasks are still running. ${provider} reports when they finish.`;
}
// The line's first sentence, which the screen reader hears as the line appears.
export const backgroundAnnouncement = (count: number) => backgroundText(count, "").split(". ")[0] + ".";

// Several ends in one render are one sentence, in the order finished, failed, stopped.
export function taskEndAnnouncement(ended: readonly { kind: TaskKind; description: string; status: TaskStatus }[]): string {
  if (ended.length === 0) return "";
  if (ended.length === 1) return `${reportText(ended[0]!)}.`;
  const counts = (["completed", "failed", "stopped"] as const).map(status => [status, ended.filter(task => task.status === status).length] as const).filter(([, n]) => n > 0);
  if (counts.length === 1) return `${ended.length} tasks ${ENDED_WORD[counts[0]![0]]}.`;
  return `${ended.length} tasks ended: ${counts.map(([status, n]) => `${n} ${ENDED_WORD[status]}`).join(", ")}.`;
}
