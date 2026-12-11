import type { Question, QuestionOutcome, StoredAnswer } from "../main/conversation/question";
import { ACTIVITY_ACTIONS } from "../main/conversation/types";
import type { ActivityAction, Anchor, AttachmentRecord, Canvas, ConversationEvent, EditLines, FailureCode, FastUnusedReason, HandoffOrigin, HandoffVia, PermissionOption, TaskKind, TaskStatus } from "../main/conversation/types";
import { fastReason, groupIcon, splitRequest, type PresetRef } from "./homeComposer";
import { boundaryLabel, type ThreadCommands } from "./commandView";
import { PRESETS } from "../main/mcpConnectors/presets";
import { stepCount } from "./editLinesLabel";
import type { TurnEdit } from "./turnChanges";
import { windowPlatform } from "./windowPlatform";

// Every item has a key that stays the same while later events arrive.

export type MessagePart = { text: string } | { anchor: number };
// sentence: wraps instead of staying on one line (Codex's MCP startup lines). lines: absent until the edit's
// activity.result arrives. action: only on the kind it belongs to. preset: a preset read's, always with action preset.
export interface ActivityStep { key: string; kind: "edit" | "read" | "command" | "other"; verb: string; path: string | null; sentence?: true; lines?: EditLines; action?: ActivityAction; preset?: StepPreset }
// name: the catalog title, else the id main checked; icon: groupIcon's name.
export interface StepPreset { id: string; name: string; icon: string }
// The design preset list this window read (designSkills.list); absent while unread or after a failed read.
export type PresetCatalog = ReadonlyArray<{ id: string; title: string; group?: string }>;
// A subagent or background command that ended (task.done). durationMs: the record's, else from the start this window
// saw to the record; absent when neither is known.
export interface EndedTask { taskId: string; kind: TaskKind; description: string; subagentType?: string; status: TaskStatus; toolUses?: number; durationMs?: number }
// detail: a usage limit's provider wording, which may name when the limit resets. by: the conversation whose agent
// stopped the turn (the person's own Stop has none); self: that conversation is this one.
export type TurnEnd = { kind: "failed"; code: FailureCode; model?: string; detail?: string } | { kind: "interrupted"; reason: "user" | "appQuit" | "crashed"; by?: string; self?: true };
export type InterruptedBy = { by?: string; self?: true };
// The thread and the strip read a stopper and word an interruption the same way.
export function interruptedBy(by: string | undefined, conversationId: string): InterruptedBy {
  return by === undefined ? {} : { by, ...(by === conversationId ? { self: true as const } : {}) };
}
export function interruptedBody(stop: { reason: "user" | "appQuit" | "crashed" } & InterruptedBy): string {
  if (stop.reason !== "user") return "The agent stopped before it finished.";
  return stop.by === undefined ? "You stopped the agent." : stop.self ? "The agent stopped itself." : "An agent in another conversation stopped this turn.";
}
export type ThreadItem =
  // `{{n}}` parts point at `anchors` (1-based). `sending`: Send now has it in flight and the history has no event for
  // it yet (seq null).
  | { kind: "user"; key: string; seq: number | null; parts: MessagePart[]; anchors: readonly Anchor[]; preset: PresetRef | null; skills?: string[]; attachments: SentFile[]; sending?: true; viewing?: string }
  // A stopped or failed turn keeps what arrived and drops the caret.
  | { kind: "agent"; key: string; messageId: string; text: string; streaming: boolean }
  | { kind: "noReply"; key: string }
  | { kind: "fast"; key: string; seq: number; text: string; turnedOff: boolean }
  // head: the folded summary's unfolded text (collapsedSummary), or the tool's words while this is the running turn's
  // last item and the indicator names a tool (activityRun). total: the known counts' sum, never on a running head.
  | { kind: "activity"; key: string; running: boolean; head: string; total?: EditLines; steps: ActivityStep[] }
  | { kind: "permission"; key: string; seq: number; requestId: string; summary: string; reason?: string; options: PermissionOption[]; status: "pending" | "answered" | "expired"; answer: PermissionOption | null }
  // answers: what main kept of an answered one, by question id.
  // reply: answered by the next message, so it waits past its turn's end (QuestionRequest.reply).
  | { kind: "question"; key: string; seq: number; requestId: string; questions: Question[]; status: "pending" | QuestionOutcome; answers: Record<string, StoredAnswer> | null; reply?: true }
  // seq is null for the end a crash-folded turn never wrote; its key is the turn's, so it stays when later turns arrive.
  // report: the turn the provider opened itself (a report turn), which no message of the person's began.
  | { kind: "end"; key: string; seq: number | null; end: TurnEnd; report?: true }
  | { kind: "marker"; key: string; seq: number; marker: "bound"; canvas: Canvas }
  // "missed": a new canvas the turn edited and asked no handoff for. The key is the turn's and the path's, so the card
  // stays the same element through every status.
  | { kind: "canvasCard"; key: string; canvas: Canvas; drawing: boolean; drawn: boolean; handoff?: CardHandoff }
  // A handoff's first message is the earlier agent's text, never the person's, so it is not read for a preset line
  // or {{n}} markers.
  | { kind: "handoffCard"; key: string; seq: number; origin: HandoffOrigin; text: string; at: string; anchors?: Anchor[]; attachments?: SentFile[] }
  // After a /compact or /clear turn that ran.
  | { kind: "boundary"; key: string; label: string }
  // In its launching turn's activity place. seq: its record's.
  | { kind: "task"; key: string; seq: number; task: EndedTask }
  // Before a turn the provider opened itself when this task ended, in place of a person's message.
  | { kind: "report"; key: string; task: Pick<EndedTask, "kind" | "description" | "status"> }
  // After an ended turn's end, above its canvas cards; which edits make rows is the provider's (turnChanges).
  | { kind: "turnChanges"; key: string; edits: TurnEdit[] };

// via: the request's record; absent in an earlier build's, which handed off only to new canvases.
export type CardHandoff = ({ outcome: "pending" | "cancelled" | "missed" } | { outcome: "started"; target: { conversationId: string; canvas: Canvas } }
  | { outcome: "sent"; target: { conversationId: string; canvas: Canvas; title?: string }; queued: boolean } | { outcome: "refused"; reason: string }) & { via?: HandoffVia };
type CanvasCard = Extract<ThreadItem, { kind: "canvasCard" }>;

export type SentFile = AttachmentRecord;
export interface SendingMessage { id: string; text: string; anchors: readonly Anchor[]; attachments: readonly SentFile[] }

export function anchorParts(text: string): MessagePart[] {
  const parts: MessagePart[] = [];
  let at = 0;
  for (const match of text.matchAll(/\{\{([1-9][0-9]*)\}\}/g)) {
    if (match.index > at) parts.push({ text: text.slice(at, match.index) });
    parts.push({ anchor: Number(match[1]) });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

// The agent sends absolute, relative, ./ or .. paths; one outside the root stays absolute. /tmp and /private/tmp name
// the same folder on macOS. Windows paths take either separator, start with a drive and compare without case.
const WINDOWS = windowPlatform() === "win32";
const absolutePath = (path: string) => WINDOWS ? /^[A-Za-z]:[\\/]/.test(path) : path.startsWith("/");
const joined = (parts: readonly string[]) => WINDOWS ? parts.join("\\") : `/${parts.join("/")}`;
const samePart = (a: string | undefined, b: string) => WINDOWS ? a?.toLowerCase() === b.toLowerCase() : a === b;
function normal(value: string): string[] {
  const out: string[] = [];
  for (const part of value.split(WINDOWS ? /[\\/]/ : "/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop(); else out.push(part);
  }
  return out;
}

export function rootRelative(path: string, root: string): string {
  const target = normal(absolutePath(path) ? path : `${root}/${path}`);
  const roots = (WINDOWS ? [root] : [root, root.startsWith("/private/") ? root.slice("/private".length) : `/private${root}`]).map(normal);
  for (const base of roots) if (base.length <= target.length && base.every((part, i) => samePart(target[i], part))) return target.slice(base.length).join("/") || ".";
  return joined(target);
}

// The reason is its own sentence (fastReason), so it never reads as a fragment of the lead.
export function fastUnusedText(event: { reason?: FastUnusedReason; turnedOff?: true }): string {
  const lead = event.turnedOff ? "Fast was turned off." : "Fast wasn’t used for this turn.";
  return event.reason ? `${lead} ${fastReason(event.reason)}` : lead;
}

const DONE_VERB = { read: "Read", edit: "Edited" } as const;
const RUNNING_VERB = { read: "Reading", edit: "Editing" } as const;
// The words name the call, never whether it passed. A preset read's words carry its name (actionWords).
type Words = { running: string; done: string };
const ACTION_WORDS: Record<Exclude<ActivityAction, "preset">, Words> = {
  test: { running: "Running tests", done: "Ran tests" }, build: { running: "Running a build", done: "Ran a build" },
  list: { running: "Listing files", done: "Listed files" }, search: { running: "Searching files", done: "Searched files" },
  "doan-check": { running: "Checking canvases", done: "Checked canvases" }, "doan-ls": { running: "Listing canvases", done: "Listed canvases" },
  "doan-active": { running: "Reading the selection", done: "Read the selection" }, "doan-render": { running: "Rendering a preview", done: "Rendered a preview" },
  "doan-export": { running: "Exporting a canvas", done: "Exported a canvas" }, "doan-open": { running: "Opening a canvas in Doan", done: "Opened a canvas in Doan" },
  "doan-play": { running: "Playing a prototype", done: "Played a prototype" }, "doan-work": { running: "Updating work status", done: "Updated work status" },
  "doan-presets": { running: "Listing presets", done: "Listed presets" },
};
function actionWords(action: ActivityAction, preset: StepPreset | undefined): Words | undefined {
  if (action !== "preset") return Object.hasOwn(ACTION_WORDS, action) ? ACTION_WORDS[action] : undefined;
  return preset && { running: `Reading preset ${preset.name}`, done: `Read preset ${preset.name}` };
}
// main names only a catalog id (store.ts); this window's catalog may lack it or be unread, so the id stands in.
export function stepPreset(id: string, presets: PresetCatalog | undefined): StepPreset {
  const found = presets?.find(preset => preset.id === id);
  return { id, name: found?.title ?? id, icon: groupIcon(found?.group) };
}
// An action counts only on its own kind, and a preset read only with its id, as in a stored step.
export function stepAction(kind: ActivityStep["kind"], action: ActivityAction | undefined, preset: string | undefined, presets: PresetCatalog | undefined): Pick<ActivityStep, "action" | "preset"> {
  if (!action || ACTIVITY_ACTIONS[action] !== kind) return {};
  if (action !== "preset") return Object.hasOwn(ACTION_WORDS, action) ? { action } : {};
  return preset ? { action, preset: stepPreset(preset, presets) } : {};
}
type ActivityEvent = Extract<ConversationEvent, { type: "activity" }>;

// main's label (`source/<rel>`, `sources/<name>/<rel>`) is kept when the path still ends with its <rel>: it was made for the
// mapping at the time.
const SOURCE_LABEL = /^(?:source|sources\/[^/]+)(\/.+)$/;
export function activityPath(path: string, root: string, sources: ReadonlyArray<{ name?: string; path?: string }> = [], summary?: string): string {
  const parts = normal(absolutePath(path) ? path : `${root}/${path}`), absolute = joined(parts);
  const recorded = summary ? SOURCE_LABEL.exec(summary) : null;
  if (recorded && `/${parts.join("/")}`.endsWith(recorded[1]!)) return summary!;
  // The deepest source holding the path, compared as rootRelative compares (. and .., macOS /private).
  let best: { name?: string; length: number; rel: string } | undefined;
  for (const source of sources) {
    if (!source.path) continue;
    const rel = rootRelative(absolute, source.path);
    if (rel !== "." && !absolutePath(rel) && (!best || source.path.length > best.length)) best = { ...(source.name === undefined ? {} : { name: source.name }), length: source.path.length, rel };
  }
  if (best) return `${best.name === undefined ? "source" : `sources/${best.name}`}/${best.rel}`;
  return rootRelative(path, root);
}

// A command's text is never shown, only that one ran or the action main named (transport.ts).
function step(event: ActivityEvent, root: string, sources?: ReadonlyArray<{ name?: string; path?: string }>, presets?: PresetCatalog): ActivityStep {
  const path = event.path && (event.kind === "read" || event.kind === "edit") ? activityPath(event.path, root, sources, event.summary) : null;
  const named = path ? {} : stepAction(event.kind, event.action, event.preset, presets);
  const words = named.action && actionWords(named.action, named.preset);
  const verb = words ? words.done : event.kind === "command" ? "Ran a command" : event.kind === "other" || !path ? event.summary : DONE_VERB[event.kind];
  const sentence = event.kind === "other" && startupServers(event.summary) !== null;
  return { key: `s${event.seq}`, kind: event.kind, verb, path, ...(sentence ? { sentence: true as const } : {}), ...named };
}
// Codex's MCP startup lines (main/conversation/mcpStartup.ts). History is append-only, so main writes the not-ready
// line after its Waiting line; the thread shows them as one step.
const WAITING = /^Waiting for (.+)$/;
const NOT_READY = /^(.+) (?:wasn’t ready, so this turn started without it|weren’t ready, so this turn started without them)\.$/;
// connectorLabel's host of any URL parseConnectorUrl accepts. A single word that is a valid host can't be told apart,
// which is safe because folding also needs a following not-ready line for the same servers.
const PRESET_LABELS = new Set(PRESETS.map(preset => preset.label));
function isServerLabel(name: string): boolean {
  if (PRESET_LABELS.has(name)) return true;
  if (!name || /[\s/?#@\\]/.test(name) || !URL.canParse(`https://${name}/`)) return false;
  return new URL(`https://${name}/`).host === name;
}
// main bounds both lines at 512 characters by cutting the server list, so a line of that length may end in part of a
// server name or separator.
const LINE_BOUND = 512;
interface StartupServers { kind: "waiting" | "notReady"; names: string[]; cut: string | null }
function startupServers(summary: string): StartupServers | null {
  const waiting = WAITING.exec(summary), notReady = waiting ? null : NOT_READY.exec(summary);
  const list = waiting?.[1] ?? notReady?.[1];
  if (!list) return null;
  const names = list.split(/, | and /);
  let cut: string | null = null;
  if (summary.length >= LINE_BOUND) {
    // A host has no space or comma, so whatever follows one is a separator's start. One name alone never reaches the
    // bound, so a bounded line with no complete name before its cut is no startup line.
    cut = names.pop()!.split(/[ ,]/)[0]!;
    if (names.length === 0) return null;
  }
  return names.every(isServerLabel) ? { kind: waiting ? "waiting" : "notReady", names, cut: cut || null } : null;
}
// A cut item matches the waited-for name it begins, so another server's line still stays apart.
function endsWaiting(previous: ActivityStep, next: ActivityStep): boolean {
  const before = previous.sentence ? startupServers(previous.verb) : null, after = next.sentence ? startupServers(next.verb) : null;
  if (before?.kind !== "waiting" || after?.kind !== "notReady") return false;
  const waited = (name: string) => before.names.includes(name) || (before.cut !== null && name.startsWith(before.cut));
  const begins = (start: string) => before.names.some(name => name.startsWith(start)) || (before.cut !== null && (before.cut.startsWith(start) || start.startsWith(before.cut)));
  return after.names.every(waited) && (after.cut === null || begins(after.cut));
}
export function runningHead(last: ActivityStep): string {
  const words = last.action && actionWords(last.action, last.preset);
  if (words) return words.running;
  if (last.kind === "command") return "Running a command";
  return (last.kind === "read" || last.kind === "edit") && last.path ? `${RUNNING_VERB[last.kind]} ${last.path}` : last.verb;
}
// What the agent does after a tool ends: an edit followed by one of these is no longer running.
const PROGRESS = new Set<ConversationEvent["type"]>(["message.delta", "message.done", "activity", "activity.result", "permission.request", "permission.resolved", "question.request", "question.resolved"]);
// Re-exported where turnStatus.ts reads it; it lives beside the head's accessible name.
export { stepCount };

// The folded head: groups by kind in a fixed order, text only. more: a preset group's
// other presets. steps: how many of the row's steps the group stands for, which "N more steps" counts.
export interface HeadGroup { text: string; steps: number; more?: number }
// name: the accessible name before any folding, without the line counts (headName adds them).
export interface HeadSummary { groups: HeadGroup[]; steps: number; name: string }
const plural = (n: number, one: string, many: string) => n === 1 ? one : many.replace("N", String(n));
const CAP = 3;
export const moreSteps = (n: number) => plural(n, "1 more step", "N more steps");
const COUNTED: Partial<Record<ActivityAction, string>> = { "doan-render": "Rendered N previews", "doan-export": "Exported N canvases" };
// Distinct paths; a step without one counts as one.
const fileCount = (steps: readonly ActivityStep[]) => new Set(steps.map(step => step.path ?? step.key)).size;
export function collapsedSummary(all: readonly ActivityStep[]): HeadSummary {
  // Codex's MCP startup lines stay steps but say nothing of what the row did.
  const steps = all.some(step => !step.sentence) ? all.filter(step => !step.sentence) : all;
  if (steps.length === 0) return { groups: [{ text: stepCount(0), steps: 0 }], steps: 0, name: stepCount(0) };
  if (steps.length === 1) {
    const only = steps[0]!, text = only.path ? `${only.verb} ${only.path}` : only.verb;
    return { groups: [{ text, steps: 1 }], steps: 1, name: text };
  }
  const groups: (HeadGroup & { name: string })[] = [];
  const add = (members: readonly ActivityStep[], text: (n: number) => string, name?: string) => {
    if (members.length > 0) { const words = text(members.length); groups.push({ text: words, steps: members.length, name: name ?? words }); }
  };
  const presets = steps.filter(step => step.preset), ids = [...new Map(presets.map(step => [step.preset!.id, step.preset!])).values()];
  if (ids.length > 0) {
    const first = ids[0]!.name, more = ids.length - 1;
    groups.push({ text: `Preset ${first}`, steps: presets.length, ...(more ? { more } : {}), name: `Read preset ${first}${more ? ` and ${plural(more, "1 more preset", "N more presets")}` : ""}` });
  }
  const edits = steps.filter(step => step.kind === "edit");
  add(edits, () => plural(fileCount(edits), "Edited a file", "Edited N files"));
  for (const action of ["test", "build"] as const) add(steps.filter(step => step.action === action), () => ACTION_WORDS[action].done);
  const doan = [...new Set(steps.flatMap(step => step.action?.startsWith("doan-") ? [step.action as Exclude<ActivityAction, "preset">] : []))];
  for (const action of doan) {
    const counted = COUNTED[action];
    add(steps.filter(step => step.action === action), n => counted ? plural(n, ACTION_WORDS[action].done, counted) : ACTION_WORDS[action].done);
  }
  add(steps.filter(step => step.kind === "command" && !step.action), n => plural(n, "Ran a command", "Ran N commands"));
  const reads = steps.filter(step => step.kind === "read" && !step.action);
  add(reads, () => plural(fileCount(reads), "Read a file", "Read N files"));
  for (const action of ["list", "search"] as const) add(steps.filter(step => step.action === action), () => ACTION_WORDS[action].done);
  add(steps.filter(step => step.kind === "other"), n => plural(n, "Used a tool", "Used N tools"));
  const shown = groups.slice(0, CAP), rest = groups.slice(CAP).reduce((n, group) => n + group.steps, 0);
  const name = [...shown.map(group => group.name), ...(rest ? [moreSteps(rest)] : [])].join(", ");
  return { groups: groups.map(({ name: _name, ...group }) => group), steps: steps.length, name };
}
// What the head shows at each fold, widest first: at most three groups, then fewer, with the rest as "N more steps".
// Before any group is folded, a single trailing group is never folded alone. rest: the folded steps, 0 for none.
export interface HeadLevel { groups: HeadGroup[]; rest: number }
export function headLevels(summary: HeadSummary): HeadLevel[] {
  const n = summary.groups.length, levels: HeadLevel[] = [];
  for (let shown = Math.min(CAP, n); shown >= 1; shown--) {
    if (n - shown === 1 && shown < Math.min(CAP, n)) continue;
    const groups = summary.groups.slice(0, shown);
    levels.push({ groups, rest: summary.steps - groups.reduce((sum, group) => sum + group.steps, 0) });
  }
  return levels;
}
export const headText = (level: HeadLevel) => [...level.groups.map(group => group.more ? `${group.text} +${group.more}` : group.text), ...(level.rest ? [moreSteps(level.rest)] : [])].join(" · ");
export function countHead(steps: readonly ActivityStep[]): { head: string; total?: EditLines } {
  const known = steps.flatMap(step => step.lines ? [step.lines] : []);
  const head = headText(headLevels(collapsedSummary(steps))[0]!);
  if (known.length === 0) return { head };
  return { head, total: { added: known.reduce((n, l) => n + l.added, 0), removed: known.reduce((n, l) => n + l.removed, 0) } };
}

// threadItems builds new objects on every call, so the thread compares by value; items hold plain data only (no
// functions, dates or class instances).
export function sameItem(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(key => Object.hasOwn(b, key) && sameItem((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

type TaskRecord = Extract<ConversationEvent, { type: "task.done" }>;
// A record without a duration runs from the start this window saw to the record's time; none is made up otherwise.
function endedTask(event: TaskRecord, starts: ReadonlyMap<string, number> | undefined): EndedTask {
  const start = starts?.get(event.taskId), end = Date.parse(event.at);
  const durationMs = event.durationMs ?? (start !== undefined && Number.isFinite(end) ? Math.max(0, end - start) : undefined);
  return { taskId: event.taskId, kind: event.kind, description: event.description, ...event.subagentType !== undefined ? { subagentType: event.subagentType } : {}, status: event.status,
    ...event.toolUses !== undefined ? { toolUses: event.toolUses } : {}, ...durationMs !== undefined ? { durationMs } : {} };
}

// A last turn without an end while nothing is live was cut by a quit or crash: main never writes that end, so the
// thread shows it as stopped. A turn with a boundary draws it in place of No reply. starts: when the tasks this window
// saw running started (ConversationStore taskStarts).
export function threadItems(events: readonly ConversationEvent[], root: string, live: boolean, commands?: ThreadCommands, starts?: ReadonlyMap<string, number>, sources?: ReadonlyArray<{ name?: string; path?: string }>, presets?: PresetCatalog): ThreadItem[] {
  const items: ThreadItem[] = [];
  // A task's record comes after its Agent call's activity, and can come after its turn's end (even in a later turn),
  // so records are gathered first; the first record of a task counts.
  const records = new Map<string, TaskRecord>(), calls = new Set<string>();
  for (const event of events) {
    if (event.type === "task.done" && !records.has(event.taskId)) records.set(event.taskId, event);
    if (event.type === "activity" && event.kind !== "edit" && event.callId !== undefined) calls.add(`${event.turnId}\0${event.callId}`);
  }
  const byCall = new Map<string, TaskRecord>();
  for (const record of records.values()) if (record.toolUseId !== undefined && calls.has(`${record.turnId}\0${record.toolUseId}`)) byCall.set(`${record.turnId}\0${record.toolUseId}`, record);
  const taskRow = (record: TaskRecord): Extract<ThreadItem, { kind: "task" }> => ({ kind: "task", key: `T${record.turnId}:${record.taskId}`, seq: record.seq, task: endedTask(record, starts) });
  // A record of a turn that already ended goes after that turn's last step group or row, else after its first item.
  const work = new Map<string, ThreadItem>(), firstOf = new Map<string, ThreadItem>(), late = new Map<ThreadItem, ThreadItem[]>();
  const opened = new Set<string>(), continuedDrawn = new Set<string>();
  const agents = new Map<string, Extract<ThreadItem, { kind: "agent" }>>();
  // By turn and request id: a new Codex app-server numbers its requests from 0 again, so ids repeat across turns.
  const permissions = new Map<string, Extract<ThreadItem, { kind: "permission" }>>();
  // Apart from permissions, as main's fold keeps them: a resolution settles only a request of its own kind.
  const questions = new Map<string, Extract<ThreadItem, { kind: "question" }>>();
  const ended = new Set<string>(), replied = new Set<string>();
  let turn: string | null = null, group: { item: Extract<ThreadItem, { kind: "activity" }>; turnId: string } | null = null;
  const groups: { item: Extract<ThreadItem, { kind: "activity" }>; turnId: string }[] = [];
  // askTurn: each request card's turn, by the card's key.
  const turnOf = new Map<string, string>(), askTurn = new Map<string, string>();
  // Keyed by call and the activity's stored path, never the root-relative path a step shows.
  const edits = new Map<string, { step: ActivityStep; path: string | undefined }[]>();
  // canvas.drawn and handoff.missed can come after the turn's end, even after the next message, so a card goes by its
  // turn, not by its arrival, and never closes the activity group still open.
  const cards = new Map<string, CanvasCard>(), turnCards = new Map<string, CanvasCard[]>();
  const card = (turnId: string, canvas: Canvas): CanvasCard => {
    const id = `${turnId}:${canvas.path}`, held = cards.get(id);
    // The ID judges a later rename; a request's path alone lacks it.
    if (held) { if (canvas.id !== undefined && held.canvas.id === undefined) held.canvas = canvas; return held; }
    const item: CanvasCard = { kind: "canvasCard", key: `c${id}`, canvas, drawing: false, drawn: false };
    cards.set(id, item); turnCards.set(turnId, [...(turnCards.get(turnId) ?? []), item]);
    return item;
  };
  // passed: an event of the turn other than an edit came after it, so it was no longer running at the turn's end.
  const turnEdits = new Map<string, { step: ActivityStep; untracked: boolean; passed: boolean }[]>();
  const changes = (turnId: string, stopped: boolean) => {
    const list = turnEdits.get(turnId);
    if (!list) return;
    push({ kind: "turnChanges", key: `t${turnId}`, edits: list.map(({ step, untracked, passed }): TurnEdit => ({ path: step.path!, ...(step.lines ? { lines: { ...step.lines } } : {}),
      ...(untracked ? { untracked: true as const } : {}), ...(stopped && !step.lines && !untracked && !passed ? { running: true as const } : {}) })) }, turnId);
  };
  const lastOf = new Map<string, ThreadItem>();
  // keepReplies: only a turn that ended done keeps a question left for the next message, as main's fold does.
  const endTurn = (turnId: string, keepReplies = false) => {
    ended.add(turnId);
    for (const [key, message] of agents) if (message.streaming && turnOf.get(key) === turnId) message.streaming = false;
    for (const ask of [...permissions.values(), ...questions.values()]) if (ask.status === "pending" && askTurn.get(ask.key) === turnId && !(keepReplies && ask.kind === "question" && ask.reply)) ask.status = "expired";
  };
  const push = (item: ThreadItem, turnId?: string) => {
    group = null; items.push(item);
    if (turnId !== undefined) { lastOf.set(turnId, item); if (!firstOf.has(turnId)) firstOf.set(turnId, item); }
  };
  const reports = new Set<string>();
  const fromReport = (turnId: string) => reports.has(turnId) ? { report: true as const } : {};
  const foldCrashed = (turnId: string) => {
    endTurn(turnId);
    push({ kind: "end", key: `x${turnId}`, seq: null, end: { kind: "interrupted", reason: "crashed" }, ...fromReport(turnId) }, turnId);
    changes(turnId, true);
  };

  for (const event of events) {
    switch (event.type) {
      case "conversation.bound":
        push({ kind: "marker", key: `k${event.seq}`, seq: event.seq, marker: "bound", canvas: event.canvas });
        continue;
      // An earlier build's archive and restore lines: nothing is archived any more, so they draw nothing.
      case "conversation.archived": case "conversation.restored": continue;
      case "user.message": {
        // The next turn's message comes before its turn.started: an unfinished turn before it was folded.
        if (turn !== null && event.turnId !== turn && !ended.has(turn)) foldCrashed(turn);
        // A continuation's line goes once above its turn's first message; it belongs to no turn's items.
        const continued = commands?.continued.get(event.turnId);
        if (continued && !continuedDrawn.has(event.turnId)) { continuedDrawn.add(event.turnId); push({ kind: "boundary", key: `c${event.turnId}`, label: boundaryLabel(continued, commands!.provider) }); }
        if (event.origin) { push({ kind: "handoffCard", key: `u${event.seq}`, seq: event.seq, origin: event.origin, text: event.text, at: event.at, ...(event.anchors.length ? { anchors: event.anchors } : {}), ...(event.attachments?.length ? { attachments: event.attachments } : {}) }, event.turnId); continue; }
        const attachments = (event.attachments ?? []).map((a): SentFile => a.kind === "directory" ? { name: a.name, kind: a.kind, path: a.path } : { name: a.name, size: a.size, kind: a.kind, path: a.path, ...(a.lines === undefined ? {} : { lines: a.lines }), ...(a.excerpt === undefined ? {} : { excerpt: a.excerpt }) });
        const { preset, skills, body } = splitRequest(event.text, attachments.length);
        const first = !opened.has(event.turnId);
        opened.add(event.turnId);
        const command = first && commands?.turns.has(event.turnId) ? /^\/(\S+)/.exec(body)?.[1] : undefined;
        if (command !== undefined) skills.push(command);
        push({ kind: "user", key: `u${event.seq}`, seq: event.seq, parts: anchorParts(body), anchors: event.anchors, preset, ...(skills.length ? { skills } : {}), attachments, ...(event.viewing ? { viewing: event.viewing.title } : {}) }, event.turnId);
        continue;
      }
      case "turn.started":
        // A new turn without an end before it: the previous one was folded by a quit or crash.
        if (turn !== null && !ended.has(turn)) foldCrashed(turn);
        turn = event.turnId;
        // Any next turn ends a question that waited for the next message.
        for (const ask of questions.values()) if (ask.status === "pending" && ask.reply) ask.status = "expired";
        if (event.report) reports.add(event.turnId);
        for (const taskId of event.report?.taskIds ?? []) {
          const record = records.get(taskId);
          if (record) push({ kind: "report", key: `r${event.turnId}:${taskId}`, task: { kind: record.kind, description: record.description, status: record.status } }, event.turnId);
        }
        continue;
      case "task.done": {
        if (records.get(event.taskId) !== event || (event.toolUseId !== undefined && byCall.has(`${event.turnId}\0${event.toolUseId}`))) continue;
        const row = taskRow(event);
        if (event.turnId === turn && !ended.has(event.turnId)) { push(row, event.turnId); work.set(event.turnId, row); continue; }
        const after = work.get(event.turnId) ?? firstOf.get(event.turnId);
        if (after) late.set(after, [...late.get(after) ?? [], row]);
        continue;
      }
      // Written after the turn's end with the asking turn's id. One without a path (written before a turn could request
      // several) settles the turn's only requested card.
      case "handoff.resolved": {
        const asked = (turnCards.get(event.turnId) ?? []).filter(item => item.handoff);
        const item = event.canvas ? cards.get(`${event.turnId}:${event.canvas.path}`) : asked.length === 1 ? asked[0] : undefined;
        if (item?.handoff?.outcome !== "pending") continue;
        const via = item.handoff.via ?? event.via, send = via ? { via } : {};
        item.handoff = event.outcome === "started" ? { outcome: "started", target: event.target, ...send } : event.outcome === "sent" ? { outcome: "sent", target: event.target, queued: event.queued, ...send }
          : event.outcome === "refused" ? { outcome: "refused", reason: event.reason, ...send } : { outcome: event.outcome, ...send };
        continue;
      }
      case "handoff.missed": {
        const item = card(event.turnId, event.canvas);
        if (!item.handoff) item.handoff = { outcome: "missed" };
        continue;
      }
      // Written while the turn runs or up to main's settle deadline after its end.
      case "canvas.drawn":
        card(event.turnId, event.canvas).drawn = true;
        continue;
    }
    // A question left for the next message is settled after its turn's end, as in main's fold.
    if (event.type === "question.resolved" && ended.has(event.turnId)) {
      const ask = questions.get(event.requestId);
      if (ask?.status === "pending" && ask.reply) { ask.status = event.outcome; ask.answers = event.answers ?? null; }
      continue;
    }
    // Nothing after a turn's end counts, as in main's fold.
    if (event.turnId !== turn || ended.has(event.turnId)) continue;
    if (PROGRESS.has(event.type) && !(event.type === "activity" && event.kind === "edit")) for (const edit of turnEdits.get(event.turnId) ?? []) edit.passed = true;
    switch (event.type) {
      case "message.delta": case "message.done": {
        // Message ids repeat across turns (Claude's default "assistant", transport.ts), so a message is keyed by its turn.
        const key = `${event.turnId}:${event.messageId}`, held = agents.get(key);
        replied.add(event.turnId);
        if (held) {
          // Text after message.done does not count, as in main's fold.
          if (!held.streaming && event.type === "message.delta") break;
          held.text = event.type === "message.done" ? event.text : held.text + event.text;
          if (event.type === "message.done") held.streaming = false;
          group = null;
          break;
        }
        const item = { kind: "agent" as const, key: `m${key}`, messageId: event.messageId, text: event.text, streaming: event.type === "message.delta" };
        agents.set(key, item); turnOf.set(key, event.turnId);
        push(item, event.turnId);
        break;
      }
      case "activity": {
        const record = event.kind === "edit" || event.callId === undefined ? undefined : byCall.get(`${event.turnId}\0${event.callId}`);
        if (record) { const row = taskRow(record); push(row, event.turnId); work.set(event.turnId, row); break; }
        const next = step(event, root, sources, presets);
        if (event.kind === "edit" && event.callId !== undefined) {
          const id = `${event.turnId}\0${event.callId}`;
          edits.set(id, [...(edits.get(id) ?? []), { step: next, path: event.path }]);
        }
        if (event.kind === "edit" && next.path !== null) turnEdits.set(event.turnId, [...(turnEdits.get(event.turnId) ?? []), { step: next, untracked: event.callId === undefined, passed: false }]);
        const previous = group?.turnId === event.turnId ? group.item.steps.at(-1) : undefined;
        if (previous && endsWaiting(previous, next)) group!.item.steps[group!.item.steps.length - 1] = next;
        else if (group && group.turnId === event.turnId) group.item.steps.push(next);
        else {
          const item = { kind: "activity" as const, key: `a${event.seq}`, running: false, head: "", steps: [next] };
          items.push(item); lastOf.set(event.turnId, item); work.set(event.turnId, item);
          if (!firstOf.has(event.turnId)) firstOf.set(event.turnId, item);
          group = { item, turnId: event.turnId };
          groups.push(group);
        }
        break;
      }
      // Same-key results add up: an ACP call may report a path's removal and rewrite apart.
      case "activity.result": {
        const target = edits.get(`${event.turnId}\0${event.callId}`)?.find(edit => edit.path === event.path)?.step;
        if (target) target.lines = { added: (target.lines?.added ?? 0) + event.lines.added, removed: (target.lines?.removed ?? 0) + event.lines.removed };
        break;
      }
      case "permission.request": {
        const item = { kind: "permission" as const, key: `p${event.turnId}:${event.requestId}`, seq: event.seq, requestId: event.requestId, summary: event.summary, ...(event.reason ? { reason: event.reason } : {}), options: event.options, status: "pending" as const, answer: null as PermissionOption | null };
        permissions.set(`${event.turnId}\0${event.requestId}`, item); askTurn.set(item.key, event.turnId);
        push(item, event.turnId);
        break;
      }
      case "permission.resolved": {
        const ask = permissions.get(`${event.turnId}\0${event.requestId}`);
        // "expired" is main's record of a request that ended unanswered (a Stop, a turn's end), never a choice.
        if (ask && event.optionId === "expired") { ask.status = "expired"; ask.answer = null; }
        else if (ask) { ask.status = "answered"; ask.answer = ask.options.find(o => o.id === event.optionId) ?? null; }
        break;
      }
      case "question.request": {
        const item = { kind: "question" as const, key: `Q${event.requestId}`, seq: event.seq, requestId: event.requestId, questions: event.questions, status: "pending" as Extract<ThreadItem, { kind: "question" }>["status"], answers: null as Record<string, StoredAnswer> | null, ...(event.reply ? { reply: true as const } : {}) };
        questions.set(event.requestId, item); askTurn.set(item.key, event.turnId);
        push(item, event.turnId);
        break;
      }
      case "question.resolved": {
        const ask = questions.get(event.requestId);
        if (ask?.status === "pending") { ask.status = event.outcome; ask.answers = event.answers ?? null; }
        break;
      }
      case "handoff.requested": {
        const item = card(event.turnId, { path: event.canvas.path });
        if (!item.handoff) item.handoff = { outcome: "pending", ...(event.via ? { via: event.via } : {}) };
        break;
      }
      case "fast.unused":
        push({ kind: "fast", key: `f${event.seq}`, seq: event.seq, text: fastUnusedText(event), turnedOff: event.turnedOff === true }, event.turnId);
        break;
      case "turn.done": {
        endTurn(event.turnId, true);
        const boundary = commands?.turns.has(event.turnId) ? commands.boundaries.get(event.turnId) : undefined;
        if (boundary) push({ kind: "boundary", key: `b${event.turnId}`, label: boundaryLabel(boundary) }, event.turnId);
        else if (!replied.has(event.turnId)) push({ kind: "noReply", key: `n${event.seq}` }, event.turnId);
        changes(event.turnId, false);
        break;
      }
      case "turn.failed":
        endTurn(event.turnId);
        push({ kind: "end", key: `e${event.seq}`, seq: event.seq, end: { kind: "failed", code: event.code, ...(event.model !== undefined ? { model: event.model } : {}), ...(event.code === "rate_limited" && event.detail !== undefined ? { detail: event.detail } : {}) }, ...fromReport(event.turnId) }, event.turnId);
        changes(event.turnId, true);
        break;
      case "interrupted":
        endTurn(event.turnId);
        push({ kind: "end", key: `e${event.seq}`, seq: event.seq, end: { kind: "interrupted", reason: event.reason, ...interruptedBy(event.by, event.conversationId) }, ...fromReport(event.turnId) }, event.turnId);
        changes(event.turnId, true);
        break;
    }
  }
  if (!live && turn !== null && !ended.has(turn)) foldCrashed(turn);
  for (const [turnId, list] of turnCards) for (const item of list) {
    item.drawing = turnId === turn && !ended.has(turnId);
    // Nothing judges a request once main holds nothing of this conversation (main's fold: a restart's cancel).
    if (!live && item.handoff?.outcome === "pending") item.handoff = { outcome: "cancelled", ...(item.handoff.via ? { via: item.handoff.via } : {}) };
  }
  // The turn indicator says whether the last row runs (turnStatus activityRun): an activity marks a tool's start or
  // end, never both.
  for (const { item } of groups) Object.assign(item, countHead(item.steps));
  const placed = late.size === 0 ? items : items.flatMap(item => [item, ...late.get(item) ?? []]);
  return placeCards(placed, turnCards, lastOf, askTurn);
}

// While a request of the running turn waits, they go right above it, so Send now's messages come after them and the
// request stays last.
function placeCards(items: ThreadItem[], turnCards: ReadonlyMap<string, CanvasCard[]>, lastOf: ReadonlyMap<string, ThreadItem>, askTurn: ReadonlyMap<string, string>): ThreadItem[] {
  if (turnCards.size === 0) return items;
  const before = new Map<ThreadItem, CanvasCard[]>(), after = new Map<ThreadItem, CanvasCard[]>(), rest: CanvasCard[] = [];
  for (const [turnId, list] of turnCards) {
    const ask = items.find(item => waitsForPerson(item) && askTurn.get(item.key) === turnId);
    const last = lastOf.get(turnId);
    if (ask) before.set(ask, list);
    else if (last) after.set(last, list);
    else rest.push(...list);
  }
  return [...items.flatMap(item => [...(before.get(item) ?? []), item, ...(after.get(item) ?? [])]), ...rest];
}

// An open request stays last, so they sit right above the first one still waiting. main writes the history event
// before it answers Send now, so for a moment both may show.
export function withSending(items: ThreadItem[], sending: readonly SendingMessage[]): ThreadItem[] {
  if (sending.length === 0) return items;
  const messages = sending.map((message): ThreadItem => {
    const { preset, skills, body } = splitRequest(message.text, message.attachments.length);
    return { kind: "user", key: `q${message.id}`, seq: null, sending: true, parts: anchorParts(body), anchors: message.anchors, preset, ...(skills.length ? { skills } : {}), attachments: [...message.attachments] };
  });
  const ask = items.findIndex(waitsForPerson);
  const at = ask === -1 ? items.length : ask;
  return [...items.slice(0, at), ...messages, ...items.slice(at)];
}

export function waitsForPerson(item: ThreadItem): item is Extract<ThreadItem, { kind: "permission" | "question" }> {
  return (item.kind === "permission" || item.kind === "question") && item.status === "pending";
}
// For where focus goes after one is answered (composerRules.focusAfter).
export function pendingAsks(items: readonly ThreadItem[]): { requestId: string; key: string }[] {
  return items.filter(waitsForPerson).map(item => ({ requestId: item.requestId, key: item.key }));
}

// A question without a header (Antigravity's) names itself by its sentence; a secret answer is never shown.
export function questionLines(item: Extract<ThreadItem, { kind: "question" }>): string[] {
  const name = (question: Question) => question.header || question.question;
  if (item.status === "skipped" || item.status === "expired") return [`${item.status === "skipped" ? "Skipped" : "Expired without an answer"} · ${item.questions.map(name).join(", ")}`];
  return item.questions.map(question => {
    const answer = item.answers?.[question.id];
    const text = answer && !question.secret ? [...answer.selected, ...(answer.other ? [answer.other] : [])].join(", ") : "";
    return text ? `Answered · ${name(question)}: ${text}` : `Answered · ${name(question)}`;
  });
}

// Whether a scroll back within the follow band (threadMotion followBand) takes Jump to latest away.
export function scrollFollow(distanceFromBottom: number, band: number): boolean {
  return distanceFromBottom <= band;
}
