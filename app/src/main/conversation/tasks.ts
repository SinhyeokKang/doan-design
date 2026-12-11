import { LIMITS } from "./messageText";
import { object } from "./sessions";
import { callIdOf, storableText } from "./transport";
import { TASK_STATUSES, type LiveTask, type TaskDone, type TaskKind, type TaskStatus } from "./types";

// Running subagents and background commands, read from Claude's system/task_* and background_tasks_changed frames and
// Codex's main-thread subAgentActivity items, and the one task.done each ended task leaves. A task ends only by its
// provider's end (task_notification, a completed or interrupted activity) or by one of the two ends below, so no row is
// left running; leaving Claude's level signal ends nothing (2.1.284 sends the empty set before the last notification).
interface Row {
  taskId: string; runId?: string; toolUseId?: string; description: string; type?: string; subagentType?: string;
  toolUses?: number; tool?: string; startedAt: number; backgrounded: boolean; turnId: string; ambient: boolean; codex?: true;
  // Its own start arrived (task_started, a started activity), not only a level entry.
  started?: true;
  // A level entry said it runs on the main thread: one with run_id and no parent_task_id (2.1.332+).
  mainThread?: true;
}
interface LevelEntry { taskId: string; ambient: boolean }
// rows: every open task, shown or not, in start order. level: Claude's last background_tasks_changed set. owned: tasks
// known to run inside a subagent. ended: tasks that ended, whose later frames change nothing.
export interface TaskState { readonly rows: readonly Row[]; readonly level: readonly LevelEntry[]; readonly owned: readonly string[]; readonly ended: readonly string[] }
// A record to write with turnId, the turn that started the task (the event carries none: its envelope does).
export interface TaskEnded { turnId: string; event: TaskDone }
// changed: whether liveTasks differs from before the step. finished: a task the main thread started (not ambient, not
// inside a subagent) that ended at its notification, shown or not, with the turn that started it.
export interface TaskStep { state: TaskState; done: TaskEnded[]; changed: boolean; finished?: { taskId: string; turnId: string }[] }
// turnId: the turn running or last ended when the frame came; a task keeps the one it started in.
export interface TaskContext { turnId: string; now: number }

export function initialTasks(): TaskState { return { rows: [], level: [], owned: [], ended: [] }; }

// Agent-written text is escaped and cut to the bound the store reads task.done with.
function text(value: unknown): string { return typeof value === "string" ? value : ""; }
function bounded(value: unknown): string { return storableText(text(value)).slice(0, LIMITS.label); }
function count(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }
function subagentType(value: unknown): { subagentType?: string } { const type = bounded(value); return type ? { subagentType: type } : {}; }
// An MCP tool by its own name: the server part may be a doan-<slug> name.
function toolName(value: unknown): string { return bounded(/^mcp__.+?__(.+)$/s.exec(text(value))?.[1] ?? value); }
function status(value: unknown): TaskStatus | null { return TASK_STATUSES.find(known => known === value) ?? null; }

// A frame naming a run that sorts before the row's is late (SDK run_id); none (2.1.284) filters nothing.
function late(row: Row | undefined, run: unknown): boolean { return row?.runId !== undefined && typeof run === "string" && run < row.runId; }
function withRun(row: Row, run: unknown): Row { return typeof run === "string" && (row.runId === undefined || run > row.runId) ? { ...row, runId: run } : row; }
function newRow(taskId: string, at: TaskContext): Row { return { taskId, description: "", startedAt: at.now, backgrounded: false, turnId: at.turnId, ambient: false }; }

// Shown: a subagent, or a command once in the background. Ambient work, work inside a subagent and other task types are
// tracked but never shown or recorded.
function kindOf(row: Row, owned: readonly string[]): TaskKind | null {
  if (row.codex) return "agent";
  if (row.ambient || owned.includes(row.taskId)) return null;
  if (row.type === "local_agent") return "agent";
  return row.type === "local_bash" && row.backgrounded ? "command" : null;
}
// A command's text and description are never kept or shown (the activity rule for commands).
function live(row: Row, kind: TaskKind): LiveTask {
  return {
    taskId: row.taskId, ...(row.toolUseId ? { toolUseId: row.toolUseId } : {}), description: kind === "command" ? "" : row.description, kind,
    ...(kind === "agent" && row.subagentType ? { subagentType: row.subagentType } : {}), ...(row.toolUses !== undefined ? { toolUses: row.toolUses } : {}),
    ...(row.tool ? { tool: row.tool } : {}), startedAt: row.startedAt, backgrounded: row.backgrounded, turnId: row.turnId,
  };
}
// now: when it ended, for a Claude row's time when the provider gives none (a command, Doan's stop); a Codex row records
// none, its time only counted on screen.
function record(row: Row, kind: TaskKind, ended: TaskStatus, usage: Record<string, unknown> = {}, now?: number): TaskEnded {
  const toolUses = count(usage.tool_uses) ? usage.tool_uses : row.toolUses;
  const durationMs = count(usage.duration_ms) ? usage.duration_ms : !row.codex && now !== undefined ? Math.max(0, now - row.startedAt) : undefined;
  return { turnId: row.turnId, event: {
    type: "task.done", taskId: row.taskId, ...(row.toolUseId ? { toolUseId: row.toolUseId } : {}), description: kind === "command" ? "" : row.description, kind,
    ...(kind === "agent" && row.subagentType ? { subagentType: row.subagentType } : {}), status: ended,
    ...(toolUses !== undefined ? { toolUses } : {}), ...(durationMs !== undefined ? { durationMs } : {}),
  } };
}

// The tasks to show, in start order.
export function liveTasks(state: TaskState): LiveTask[] {
  return state.rows.flatMap(row => { const kind = kindOf(row, state.owned); return kind ? [live(row, kind)] : []; });
}
// Whether Claude's last level signal holds background work the main thread started (not ambient, not inside a
// subagent): the CLI opens a report turn when such work ends. spawnedBy: only work a turn it accepts started.
export function topLevelAlive(state: TaskState, spawnedBy?: (turnId: string) => boolean): boolean {
  return state.level.some(entry => !entry.ambient && !state.owned.includes(entry.taskId) && !state.ended.includes(entry.taskId) &&
    (!spawnedBy || spawnedBy(state.rows.find(row => row.taskId === entry.taskId)?.turnId ?? "")));
}

function step(before: TaskState, after: TaskState, done: TaskEnded[] = []): TaskStep {
  return { state: after, done, changed: JSON.stringify(liveTasks(before)) !== JSON.stringify(liveTasks(after)) };
}
function same(state: TaskState): TaskStep { return { state, done: [], changed: false }; }
function replaced(state: TaskState, row: Row): TaskState { return { ...state, rows: state.rows.map(r => r.taskId === row.taskId ? row : r) }; }

// One Claude frame; null when it is not a task frame.
export function claudeTaskFrame(state: TaskState, raw: unknown, at: TaskContext): TaskStep | null {
  if (!object(raw) || raw.type !== "system") return null;
  if (raw.subtype === "background_tasks_changed") return step(state, levelSignal(state, raw, at));
  if (raw.subtype !== "task_started" && raw.subtype !== "task_progress" && raw.subtype !== "task_updated" && raw.subtype !== "task_notification") return null;
  const taskId = callIdOf(text(raw.task_id)), row = state.rows.find(r => r.taskId === taskId);
  if (!taskId || state.ended.includes(taskId) || late(row, raw.run_id)) return same(state);
  if (raw.subtype === "task_notification") {
    const kind = row && raw.ambient !== true && kindOf(row, state.owned), ended = status(raw.status);
    const after = { ...state, rows: state.rows.filter(r => r.taskId !== taskId), ended: [...state.ended, taskId] };
    const inside = state.owned.includes(taskId) || raw.owned_by_subagent === true || (typeof raw.parent_task_id === "string" && raw.parent_task_id !== "");
    const top = row && !row.codex && !row.ambient && raw.ambient !== true && !inside ? { finished: [{ taskId, turnId: row.turnId }] } : {};
    return { ...step(state, after, row && kind && ended ? [record(row, kind, ended, object(raw.usage) ? raw.usage : {}, at.now)] : []), ...top };
  }
  if (raw.subtype === "task_started") {
    const base = row ?? newRow(taskId, at), toolUseId = callIdOf(text(raw.tool_use_id));
    const next = withRun({
      ...base, description: bounded(raw.description), ...(toolUseId ? { toolUseId } : {}), ...(typeof raw.task_type === "string" ? { type: raw.task_type } : {}),
      // is_backgrounded is the value at registration, so it never undoes a move to the background already seen.
      ...subagentType(raw.subagent_type), backgrounded: base.backgrounded || raw.is_backgrounded === true, ambient: base.ambient || raw.ambient === true, started: true,
    }, raw.run_id);
    // 2.1.284 tells work inside a subagent only by owned_by_subagent, which the SDK types leave out.
    const inside = raw.owned_by_subagent === true || (typeof raw.parent_task_id === "string" && raw.parent_task_id !== "");
    const owned = inside && !state.owned.includes(taskId) ? [...state.owned, taskId] : state.owned;
    // Ambient once known stays so, for the level entry too.
    const level = next.ambient ? state.level.map(entry => entry.taskId === taskId ? { ...entry, ambient: true } : entry) : state.level;
    return step(state, { ...(row ? replaced(state, next) : { ...state, rows: [...state.rows, next] }), owned, level });
  }
  // A task's rows start only at its start or the level signal.
  if (!row) return same(state);
  if (raw.subtype === "task_progress") {
    const usage = object(raw.usage) ? raw.usage : {}, tool = toolName(raw.last_tool_name);
    return step(state, replaced(state, withRun({ ...row, ...(count(usage.tool_uses) ? { toolUses: usage.tool_uses } : {}), ...(tool ? { tool } : {}) }, raw.run_id)));
  }
  // A patch of a newer run moves the row to that run even when it changes nothing shown.
  const patch = object(raw.patch) ? raw.patch : {};
  return step(state, replaced(state, withRun(typeof patch.is_backgrounded === "boolean" ? { ...row, backgrounded: patch.is_backgrounded } : row, raw.run_id)));
}

// The level signal is the whole set of live background work: it replaces the last one, and a task it holds first opens
// a row (it often comes before that task's task_started). An entry of an earlier run keeps that task's last entry.
function levelSignal(state: TaskState, raw: Record<string, unknown>, at: TaskContext): TaskState {
  const rows = [...state.rows], owned = [...state.owned], level: LevelEntry[] = [];
  for (const task of Array.isArray(raw.tasks) ? raw.tasks.filter(object) : []) {
    const taskId = callIdOf(text(task.task_id)), index = rows.findIndex(r => r.taskId === taskId);
    if (!taskId) continue;
    if (late(rows[index], task.run_id)) {
      const kept = state.level.find(entry => entry.taskId === taskId);
      if (kept) level.push(kept);
      continue;
    }
    if (typeof task.parent_task_id === "string" && task.parent_task_id !== "" && !owned.includes(taskId)) owned.push(taskId);
    const ambient = task.ambient === true || rows[index]?.ambient === true;
    level.push({ taskId, ambient });
    if (state.ended.includes(taskId)) continue;
    const base = rows[index] ?? newRow(taskId, at);
    const mainThread = typeof task.run_id === "string" && task.parent_task_id === undefined;
    const next = withRun({
      ...base, ...(typeof task.task_type === "string" ? { type: task.task_type } : {}), ...(base.subagentType ? {} : subagentType(task.subagent_type)),
      backgrounded: true, ambient, ...(mainThread ? { mainThread: true as const } : {}),
    }, task.run_id);
    if (index >= 0) rows[index] = next; else rows.push(next);
  }
  return { ...state, rows, owned, level };
}

// One Codex app-server notification of the conversation's main thread; null when it is not a subagent activity item.
// A subagent shows by the last segment of its agentPath, since Codex gives no description, and with no numbers.
export function codexTaskFrame(state: TaskState, raw: unknown, at: TaskContext & { sessionId: string }): TaskStep | null {
  if (!object(raw) || (raw.method !== "item/started" && raw.method !== "item/completed") || !object(raw.params) || raw.params.threadId !== at.sessionId) return null;
  const item = raw.params.item;
  if (!object(item) || item.type !== "subAgentActivity") return null;
  const taskId = callIdOf(text(item.agentThreadId));
  if (!taskId) return null;
  if (state.ended.includes(taskId)) return same(state);
  const row = state.rows.find(r => r.taskId === taskId);
  if (item.kind === "started") {
    if (row) return same(state);
    const name = text(item.agentPath).split("/").filter(Boolean).at(-1);
    return step(state, { ...state, rows: [...state.rows, { ...newRow(taskId, at), description: bounded(name), codex: true, started: true }] });
  }
  const ended: TaskStatus | null = item.kind === "completed" ? "completed" : item.kind === "interrupted" ? "stopped" : null;
  if (!ended) return same(state);
  return step(state, { ...state, rows: state.rows.filter(r => r.taskId !== taskId), ended: [...state.ended, taskId] }, row ? [record(row, "agent", ended)] : []);
}

function endAll(state: TaskState, done: TaskEnded[]): TaskStep {
  return step(state, { rows: [], level: [], owned: state.owned, ended: [...state.ended, ...state.rows.map(r => r.taskId)] }, done);
}
// Doan stopped the run (a turn's Stop, the composer slot's background Stop) and the provider sent no end: every shown open task
// is recorded as stopped, with the numbers it had and, given now, its time to the stop. A row only a 2.1.284 level entry opened is left out: that version
// tells work inside a subagent only on its task_started.
export function stopOpenTasks(state: TaskState, now?: number): TaskStep {
  return endAll(state, state.rows.flatMap(row => { const kind = (row.started || row.mainThread) && kindOf(row, state.owned); return kind ? [record(row, kind, "stopped", {}, now)] : []; }));
}
// The run ended any other way (a crash, a sign-out, a quit, a last notification that never came): open tasks go without
// a record, since nothing says how they ended.
export function dropOpenTasks(state: TaskState): TaskStep { return endAll(state, []); }
