import type { ConversationEvent, LiveTask, StageSignal, TasksSignal, TurnStage } from "../main/conversation/types";
import { activityPath, countHead, runningHead, sameItem, stepAction, waitsForPerson, type ActivityStep, type PresetCatalog, type ThreadItem } from "./threadItems";

// threadItems already folds streaming, waiting cards, ends and crashes, so none of it is decided again here.

// lastSeq: the turn's last event seq, which a stage signal must not be older than. live: threadItems' `live`.
export interface TurnInfo { turnId: string; at: string; lastSeq: number; live: boolean; ended: boolean }
// `step`: the activity step the event rule took the tool from; absent when main's stage named it.
export type TurnStatus =
  | { kind: "none" } | { kind: "waiting" } | { kind: "reply" } | { kind: "general" } | { kind: "thinking" }
  | { kind: "tool"; activity: "read" | "edit" | "command" | "other"; text: string; step?: string }
  // The main agent only waits on subagents it started this turn; count: the turn's running subagents.
  | { kind: "subagents"; count: number };

// main pushes a turn's user.message and its turn.started separately, so a render can hold the message alone; the
// message opens its turn, or the indicator would miss that render. A steered message opens nothing.
export function turnOf(events: readonly ConversationEvent[], live: boolean): TurnInfo | null {
  let last = events.length - 1;
  while (last >= 0 && events[last]!.type !== "turn.started") last--;
  const latest = last >= 0 ? events[last] : undefined;
  const opening = events.slice(last + 1).find(event => event.type === "user.message" && event.turnId !== latest?.turnId);
  const started = opening ?? latest;
  if (!started) return null;
  let lastSeq = started.seq, ended = false;
  // After Allow the stage held before the request goes on: an ACP agent stages the permitted call just before asking,
  // and its own activity comes only once the call completes.
  const allowed = allowedRequests(events, started.turnId);
  for (const event of events) {
    if (event.turnId !== started.turnId) continue;
    // These events can land while another tool runs and are not the agent acting, so they age no stage.
    if (event.type !== "canvas.drawn" && event.type !== "activity.result" && event.type !== "task.done" && !((event.type === "permission.request" || event.type === "permission.resolved") && allowed.has(event.requestId))) lastSeq = Math.max(lastSeq, event.seq);
    if (event.type === "turn.done" || event.type === "turn.failed" || event.type === "interrupted") ended = true;
  }
  return { turnId: started.turnId, at: started.at, lastSeq, live, ended };
}

function allowedRequests(events: readonly ConversationEvent[], turnId: string): Set<string> {
  const kinds = new Map<string, readonly { id: string; kind: string }[]>(), allowed = new Set<string>();
  for (const event of events) {
    if (event.turnId !== turnId) continue;
    if (event.type === "permission.request") kinds.set(event.requestId, event.options);
    else if (event.type === "permission.resolved") {
      const kind = kinds.get(event.requestId)?.find(option => option.id === event.optionId)?.kind;
      if (kind === "allow" || kind === "allowAlways") allowed.add(event.requestId);
    }
  }
  return allowed;
}

// An action counts only on its own kind, as in a stored step.
function stageTool(stage: Extract<TurnStage, { kind: "tool" }>, root: string, sources?: ReadonlyArray<{ name?: string; path?: string }>, presets?: PresetCatalog): TurnStatus {
  const path = stage.path ? activityPath(stage.path, root, sources) : null;
  const named = path ? {} : stepAction(stage.activity, stage.action, stage.preset, presets);
  return { kind: "tool", activity: stage.activity, text: runningHead({ key: "", kind: stage.activity, verb: stage.summary, path, ...named }) };
}
const eventTool = (step: ActivityStep): TurnStatus => ({ kind: "tool", activity: step.kind, text: runningHead(step), step: step.key });

// Send now's messages in flight, a turn's canvas cards and ended task rows (a task's end, not the main agent acting) sit
// at the thread's end, so the status and the last row are judged above them.
function ownEnd(items: readonly ThreadItem[]): number {
  let end = items.length;
  while (end > 0) { const item = items[end - 1]!; if (item.kind !== "canvasCard" && item.kind !== "task" && (item.kind !== "user" || !item.sending)) break; end--; }
  return end;
}

// The running subagents the turn started, which main's subagents stage counts by.
export const subagentCount = (turnId: string, tasks: readonly LiveTask[]) => tasks.filter(task => task.kind === "agent" && task.turnId === turnId).length;

// A stage counts only for this turn and only while no event of it came after. stopping: the indicator goes at once,
// although main may hold the turn's end while it reads the transcript for steered messages.
// subagents: subagentCount; main's subagents stage with none running reads as general.
export function turnStatus(all: readonly ThreadItem[], turn: TurnInfo | null, stage: StageSignal | null, root: string, stopping = false, subagents = 0, sources?: ReadonlyArray<{ name?: string; path?: string }>, presets?: PresetCatalog): TurnStatus {
  if (!turn || !turn.live || turn.ended || stopping) return { kind: "none" };
  const items = all.slice(0, ownEnd(all));
  if (items.some(waitsForPerson)) return { kind: "waiting" };
  const last = items.at(-1);
  if (last?.kind === "agent" && last.streaming) return { kind: "reply" };
  if (stage && stage.turnId === turn.turnId && stage.seq >= turn.lastSeq) {
    if (stage.stage.kind === "subagents") return subagents > 0 ? { kind: "subagents", count: subagents } : { kind: "general" };
    return stage.stage.kind === "tool" ? stageTool(stage.stage, root, sources, presets) : { kind: stage.stage.kind };
  }
  const allowed = last?.kind === "permission" && last.status === "answered" && (last.answer?.kind === "allow" || last.answer?.kind === "allowAlways");
  const tool = last?.kind === "activity" ? last : allowed ? items.at(-2) : undefined;
  const step = tool?.kind === "activity" ? tool.steps.at(-1) : undefined;
  return step && !step.sentence ? eventTool(step) : { kind: "general" };
}

type ActivityItem = Extract<ThreadItem, { kind: "activity" }>;
const fromStage = (status: TurnStatus) => status.kind === "tool" && status.step === undefined;
// From the indicator's shown status, so the two agree and a fast tool does not flicker the row. An ACP agent writes an
// activity only once its tool completed, so there only a stage of that same tool (`acp`, before settle) makes it run.
export function activityRun(items: readonly ThreadItem[], status: TurnStatus, acp: TurnStatus | null): readonly ThreadItem[] {
  const at = ownEnd(items) - 1;
  const row = items[at];
  if (row?.kind !== "activity") return items;
  const last = row.steps.at(-1);
  const { total: _total, ...base } = row;
  let next: ActivityItem = { ...base, running: false, ...countHead(row.steps) };
  if (last?.sentence) {
    if (status.kind !== "none") next = { ...base, running: true, head: runningHead(last) };
  } else if (status.kind === "tool" && (acp === null || (fromStage(status) && fromStage(acp) && statusKey(status) === statusKey(acp)))) {
    // A step with its own running words takes them while it is the one running; a read or edit keeps its path's verb.
    const own = last !== undefined && (last.kind === "command" || last.action !== undefined) && status.step === last.key;
    next = { ...base, running: true, head: status.text, ...(own ? { steps: [...row.steps.slice(0, -1), { ...last, verb: runningHead(last) }] } : {}) };
  }
  if (next.running === row.running && next.head === row.head && sameItem(next.total, row.total) && next.steps === row.steps) return items;
  return items.map((item, i) => i === at ? next : item);
}

// A Stop main took hides the indicator before the turn's end arrives, so the cards stop drawing in that same render.
export function drawingCards(items: readonly ThreadItem[], status: TurnStatus): readonly ThreadItem[] {
  if (status.kind !== "none" || !items.some(item => item.kind === "canvasCard" && item.drawing)) return items;
  return items.map(item => item.kind === "canvasCard" && item.drawing ? { ...item, drawing: false } : item);
}

// The id lets the thread drop the settle state of an earlier turn. label: a command turn's own running words.
export interface ThreadTurn { turnId: string; status: TurnStatus; at: string; label?: string }
export function threadTurn(events: readonly ConversationEvent[], items: readonly ThreadItem[], live: boolean, stage: StageSignal | null, root: string, stopping = false, labelOf?: (turnId: string) => string | null, tasks: readonly LiveTask[] = [], sources?: ReadonlyArray<{ name?: string; path?: string }>, presets?: PresetCatalog): ThreadTurn | null {
  const turn = turnOf(events, live);
  if (!turn) return null;
  const label = labelOf?.(turn.turnId);
  return { turnId: turn.turnId, status: turnStatus(items, turn, stage, root, stopping, subagentCount(turn.turnId, tasks), sources, presets), at: turn.at, ...(label ? { label } : {}) };
}

// A read's reply and a push sent after it may arrive in either order, so within a turn the higher rev wins. `current`
// is null while the history is not read.
export function newerStage(held: StageSignal | null, incoming: StageSignal, current: string | null): StageSignal | null {
  if (current !== null && incoming.turnId !== current) return held;
  if (held && held.turnId === incoming.turnId && held.rev >= incoming.rev) return held;
  return incoming;
}

// Unlike a stage, a task set outlives its turn, so only its rev orders a push against a read's snapshot.
export function newerTasks(held: TasksSignal | null, incoming: TasksSignal): TasksSignal {
  return held && held.rev >= incoming.rev ? held : incoming;
}

// A new stage shows after holding this long, so short tools do not flicker. Replying, waiting and none show at once,
// as does the first stage after none or waiting.
export const SETTLE_MS = 300;
export interface Settled { shown: TurnStatus; pending: TurnStatus | null; since: number }
const hidden = (status: TurnStatus) => status.kind === "none" || status.kind === "waiting";
export const statusKey = (status: TurnStatus) => status.kind === "tool" ? `tool:${status.activity}:${status.text}` : status.kind === "subagents" ? `subagents:${status.count}` : status.kind;
// Nothing changed gives `previous` itself, so the thread can keep the result as state derived while it renders.
const laterStep = (shown: TurnStatus, next: TurnStatus) => shown.kind === "tool" && next.kind === "tool" && shown.step !== undefined && next.step !== undefined && shown.step !== next.step;
export function settle(previous: Settled | null, next: TurnStatus, now: number): Settled {
  const same = previous !== null && statusKey(next) === statusKey(previous.shown);
  if (same && !previous.pending) return laterStep(previous.shown, next) ? { shown: next, pending: null, since: now } : previous;
  if (!previous || same || hidden(previous.shown) || hidden(next) || next.kind === "reply") return { shown: next, pending: null, since: now };
  if (previous.pending && statusKey(previous.pending) === statusKey(next)) {
    return now - previous.since >= SETTLE_MS ? { shown: next, pending: null, since: now } : previous;
  }
  return { shown: previous.shown, pending: next, since: now };
}

// Seconds always shown; an unreadable, negative or future span is 0s.
export function elapsedText(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return h > 0 ? `${h}h ${m}m ${s}s` : m > 0 ? `${m}m ${s}s` : `${s}s`;
}

// The provider names only the stages without a tool.
export function turnText(status: TurnStatus, provider: string): string {
  switch (status.kind) {
    case "tool": return status.text;
    case "thinking": return `${provider} is thinking`;
    case "reply": return `${provider} is replying`;
    case "subagents": return `${provider} is waiting on ${status.count} subagent${status.count === 1 ? "" : "s"}`;
    default: return `${provider} is working`;
  }
}
// The stage's kind only, never a path or the time, so it changes only when the kind does.
const TOOL_ANNOUNCEMENT = { read: "is reading files", edit: "is editing files", command: "is running a command", other: "is using a tool" } as const;
export function turnAnnouncement(status: TurnStatus, provider: string): string {
  if (hidden(status)) return "";
  if (status.kind === "subagents") return `${provider} is waiting on subagents`;
  return status.kind === "tool" ? `${provider} ${TOOL_ANNOUNCEMENT[status.activity]}` : turnText(status, provider);
}

// The thread's status region: `key` names the phase (the background line's stays the same while its count changes, so
// the line is read once). A phase change wins over the task ends of the same render; otherwise the ends are read.
// id: what was announced (the phase's key, or the ended rows' keys), so two ends with the same sentence are each read.
// ends: the rows that ended since the last commit as one sentence, null when none did.
export interface Announcement { key: string; text: string; id: string }
export function nextAnnouncement(previous: Announcement | null, phase: { key: string; text: string }, ends: { id: string; text: string } | null): Announcement {
  // A phase without words (the line went and nothing took its place) has nothing to win over an end with.
  if (!previous || previous.key !== phase.key) return ends && phase.text === "" ? { key: phase.key, text: ends.text, id: ends.id } : { ...phase, id: `phase:${phase.key}` };
  return ends && ends.id !== previous.id ? { key: phase.key, text: ends.text, id: ends.id } : previous;
}

// sending: a later turn (the person's next message, or a report turn) takes the line's place in the render it enters,
// before main's list catches up. stopping: this window's Stop; main's own `stopping` covers a press in the other host.
export function backgroundLine(input: { background: { turnId: string; stopping?: true } | null | undefined; sending: boolean; stopping: boolean }): { turnId: string; stopping: boolean } | null {
  const { background } = input;
  if (!background || input.sending) return null;
  return { turnId: background.turnId, stopping: input.stopping || background.stopping === true };
}

export const BACKGROUND_STOP_FAILED = "Couldn’t stop the background work. Try again.";
// The stop names its done turn, so a press reaching main after a newer send stops nothing there. null when the stop
// went through.
export async function stopBackground(request: { conversationId: string; turnId: string }, interrupt: (request: { conversationId: string; turnId: string }) => Promise<void | { error: string }>): Promise<string | null> {
  try {
    const reply = await interrupt(request);
    return reply && "error" in reply ? BACKGROUND_STOP_FAILED : null;
  } catch {
    return BACKGROUND_STOP_FAILED;
  }
}
