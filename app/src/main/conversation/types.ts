import type { Question, QuestionOutcome, StoredAnswer } from "./question";
import type { Viewing } from "./prompt";
export type Runtime = "claude" | "codex";
export interface Canvas { path: string; id?: string }
export interface Anchor {
  frame?: { id: string; title?: string };
  // selector is absent only on a reply chip: it names the element by its doan id alone. A person's
  // anchor always has one, and validAnchor rejects one without.
  element?: { doanId?: string; selector?: string; text?: string; tag?: string };
  point?: { frameId?: string; dx: number; dy: number };
  // Another canvas, alone: never with frame, element or point. path is repo-relative.
  canvas?: { path: string; id: string };
}
// model_unavailable: the provider has no such model for this account, so the turn ended before it did any work.
// The store reads a turn end only with one of these values (store.ts payload).
export const FAILURE_CODES = ["runtime_unsupported", "cli_missing", "not_logged_in", "session_unavailable", "session_in_use", "process_exited", "rate_limited", "model_unavailable", "prompt_unread", "unknown"] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];
// detail: what a choice saves beyond this request (a rule, a setting), shown before the person picks it.
export interface PermissionOption { id: string; label: string; kind: "allow" | "allowAlways" | "deny"; detail?: string }
// summary: what the approval lets run (the command, the files, the permissions); reason: the agent's own words about it.
export interface PermissionRequest {
  type: "permission.request"; requestId: string; tool: string; summary: string; reason?: string; options: PermissionOption[];
}
// An agent's question to the person; it waits in the turn like a permission request. reply: it came as the turn ended
// (Antigravity's), waits past that end and is answered by the next message.
export interface QuestionRequest { type: "question.request"; requestId: string; questions: Question[]; reply?: true }
// answers: only when answered, per question id; a secret question's answer is never kept.
export interface QuestionResolved { type: "question.resolved"; requestId: string; outcome: QuestionOutcome; answers?: Record<string, StoredAnswer> }
// A file or folder the person attached by local path; doan sends the path, not the bytes. A folder has no size: main
// never walks it to count one.
export type AttachmentRecord = ({ name: string; size: number; kind: "image" | "file"; path: string } | { name: string; kind: "directory"; path: string }) & { lines?: number; excerpt?: string };
// handoff: a new conversation takes the work over; send: a message to the canvas's latest conversation.
export type HandoffVia = "handoff" | "send";
// A message another conversation's agent sent: the sending conversation and its canvas (absent for a project one). Its
// text is that agent's, never read for {{n}} markers. via, chain, provider: absent in an earlier build's record, which
// reads as a handoff whose chain is its sender alone (handoff.ts originLink). chain: 1 to 5 conversation ids from the
// step-0 conversation to the sender, so its length is the receiving turn's step. provider: the sender's, for its logo.
// An earlier build reads only an origin with a canvas.
export interface HandoffOrigin { kind: "handoff"; conversationId: string; canvas?: Canvas; via?: HandoffVia; chain?: string[]; provider?: import("../agentAuth/types").StoredProvider }
// reason: a judgement's reason (handoff.ts HandoffReason) or the refused start's code. target sits in its own object
// because the event's envelope already has a conversationId, the history's own. sent: a send reached target, at once or
// queued behind its turn; target.title: that conversation's title at delivery (absent when it had none), which names it
// after a deletion. An earlier build cannot read a history that holds a sent line.
export type HandoffResolution = { outcome: "started"; target: { conversationId: string; canvas: Canvas } } | { outcome: "sent"; target: { conversationId: string; canvas: Canvas; title?: string }; queued: boolean } | { outcome: "refused"; reason: string } | { outcome: "cancelled" };
// A row of the conversation "skills" method: a project skill or a built-in command Doan runs (providerCommands.ts).
// Type-only here, since the renderer imports it; the parsers live in skills.ts.
export interface SkillSummary { kind: "skill" | "command"; name: string; description: string }
export interface EditLines { added: number; removed: number }
export const FAST_UNUSED_REASONS = ["plan", "extra_usage", "model", "policy", "cooldown"] as const;
export type FastUnusedReason = (typeof FAST_UNUSED_REASONS)[number];
export const INTERRUPT_REASONS = ["user", "appQuit", "crashed"] as const;
export const TASK_STATUSES = ["completed", "failed", "stopped"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
// agent: a subagent (Claude's Agent tool, a Codex subagent); command: a background shell command.
export type TaskKind = "agent" | "command";
// A fixed action, never the command or its arguments, and only on its own kind (ACTIVITY_ACTIONS). preset: a design
// preset read, whose catalog id goes beside it as the only part of a command a record keeps.
export type DoanAction = "doan-check" | "doan-ls" | "doan-active" | "doan-render" | "doan-export" | "doan-open" | "doan-play" | "doan-work" | "doan-presets";
export type ActivityAction = "test" | "build" | "list" | "search" | "preset" | DoanAction;
export const ACTIVITY_ACTIONS: Readonly<Record<ActivityAction, "command" | "read">> = {
  test: "command", build: "command", list: "read", search: "read", preset: "command",
  "doan-check": "command", "doan-ls": "command", "doan-active": "command", "doan-render": "command", "doan-export": "command",
  "doan-open": "command", "doan-play": "command", "doan-work": "command", "doan-presets": "command",
};
export type EventPayload =
  // viewing: the document the main window's panel showed at Send (prompt.ts recordedViewing).
  | { type: "user.message"; text: string; anchors: Anchor[]; attachments?: AttachmentRecord[]; origin?: HandoffOrigin; viewing?: Viewing }
  // report: only on a turn the agent's CLI opened by itself when top-level background work ended, with no person's
  // message; taskIds name the tasks whose ends opened it (their task.done records). An older build ignores the key.
  | { type: "turn.started"; report?: { taskIds: string[] } }
  | { type: "message.delta"; messageId: string; text: string }
  | { type: "message.done"; messageId: string; text: string }
  // callId: an edit's, the key of its activity.result (ARCHITECTURE §7 'Edit line counts'); Claude's Agent call's, the
  // tool_use_id its task.done names. action: what the call was, a test or build on a command, a list or search on a
  // read; absent in records from before it existed. preset: the catalog id, always and only with action preset.
  | { type: "activity"; kind: "edit" | "read" | "command" | "other"; path?: string; insideDesign?: boolean; summary: string; callId?: string; action?: ActivityAction; preset?: string }
  // An older Doan cannot read a history that holds one.
  | { type: "activity.result"; callId: string; path?: string; lines: EditLines }
  | PermissionRequest
  | { type: "permission.resolved"; requestId: string; optionId: string }
  | QuestionRequest
  | QuestionResolved
  | { type: "fast.unused"; reason?: FastUnusedReason; turnedOff?: true }
  | { type: "context.usage"; used: number; size: number }
  | { type: "turn.done" }
  // model: the model ID the provider's error named, kept so the thread reads the same cause once loaded again; only and
  // always with model_unavailable.
  | { type: "turn.failed"; code: FailureCode; detail?: string; model?: string }
  // by: the conversation whose agent stopped this turn; absent for the person's own Stop. Builds before it read it as that Stop.
  | { type: "interrupted"; reason: (typeof INTERRUPT_REASONS)[number]; by?: string }
  // archived and restored: written only by earlier builds, which archived a canvas's previous conversation and made an
  // archived one current again; still read, never written by this build.
  | { type: "conversation.archived" }
  // An earlier build bound a project conversation to this canvas (promotion); still read, never written by this build.
  | { type: "conversation.bound"; canvas: Canvas }
  | { type: "conversation.restored" }
  // The turn asked for a handoff (in that turn); its resolution comes once the turn ended and was judged, with the
  // requesting turn's id. A request a restart finds unresolved reads as cancelled.
  // via: absent on a line an earlier build wrote, a handoff.
  | { type: "handoff.requested"; canvas: { path: string }; text: string; via?: HandoffVia }
  // canvas: the path of the request it resolves, since a turn may ask for several. A line written before that has none
  // and resolves the turn's only request.
  | ({ type: "handoff.resolved"; canvas?: { path: string }; via?: HandoffVia } & HandoffResolution)
  // A new canvas the guided turn edited and asked no handoff for, with the turn's id; Doan starts nothing on it. The ID
  // tells later whether that canvas is gone or was renamed.
  | { type: "handoff.missed"; canvas: Canvas }
  // A new canvas the turn drew (any turn: project or canvas), written once it is listed, with the turn's
  // id; the canvas's card is built from it.
  | { type: "canvas.drawn"; canvas: Canvas }
  // A subagent or background command that ended, written once with the turn that started it (tasks.ts). description: the
  // agent's, a Codex subagent's name, or empty for a command, whose text is never kept. toolUses, durationMs: only as the
  // provider reported them. An older Doan cannot read a history that holds one.
  | { type: "task.done"; taskId: string; toolUseId?: string; description: string; kind: TaskKind; subagentType?: string; status: TaskStatus; toolUses?: number; durationMs?: number };
export type ConversationEvent = EventPayload & { v: 1; conversationId: string; seq: number; turnId: string; at: string };
// waitingPermission: waiting for the person's answer, to a permission request or a question.
export type TurnState = "idle" | "starting" | "streaming" | "waitingPermission" | "failed" | "interrupted";
// runtime is an app provider here: reservations cover doan-account sessions of every provider.
export interface SessionKey { runtime: import("../agentAuth/types").Provider; configDir: string; sessionId: string }
export interface Reservation { owner: string; key: SessionKey | null }
export interface TransportState {
  // Claude only: the uuid of the turn's own prompt until the CLI reads it (runners.ts send).
  prompt?: string;
  terminal: boolean;
  stop: "user" | "appQuit" | null;
  messageId: string;
  textBlock: number | null;
  completedMessages: string[];
  activities: string[];
  fileSummaries: Record<string, string>;
  // Message ids steered into this turn and not yet read by the agent; absent where nothing steers.
  steered?: string[];
  // The turn's last context value, emitted right before its done or failed terminal (finish, finishAcp).
  context?: { used: number; size: number };
  // Claude only: the last top-level call's input tokens and model; its window comes with the result.
  claudeCall?: { used: number; model: string };
  // Claude only: the run asked for Fast (Prepared.fast), and the last result's verdict when it did not get it
  // (claudeFastOutcome), emitted right before a done or failed terminal's context value.
  fastRequested?: true;
  fastUnused?: FastUnused;
  // Claude only: the failure code an assistant frame's `error` named (claudeFrame); a failed result takes it over its text.
  claudeFailure?: FailureCode;
  // Claude only: pending edit tool_use ids → their activity's stored path ("" for none); `activities` holds every tool.
  claudeEdits?: Record<string, string>;
  // Codex only: pending fileChange item ids → their activities' stored paths ("" for none).
  codexEdits?: Record<string, string[]>;
  // Claude only: the index of the thinking block now streaming, whose stop ends the thinking stage.
  thinkingBlock?: number;
  // Claude only: the turn compacted the context (a top-level compact_boundary), with the tokens it left when the CLI
  // said; its output after the boundary is the CLI's record, not text for the thread.
  compacted?: { post?: number };
  // The turn's tool calls still running, in the order they started; absent when none runs. A tool's end reports general
  // only once this is empty, so a sibling's end never hides a tool still running. Every path that ends the turn clears it.
  running?: string[];
  // Calls among running that only wait on subagents: Claude's Agent calls, Codex's main-thread wait.
  waits?: string[];
  // Codex only: main-thread items in progress, of any type but subAgentActivity (a notice about a subagent), whether or
  // not they make activity; the wait is the turn's only work only while it is the only one here.
  codexItems?: string[];
}
export type FastUnused = Extract<EventPayload, { type: "fast.unused" }>;
// What a live turn is doing now, read from provider frames beside the events and never stored. A tool stage follows the
// activity rules: a path, a summary of at most 512 characters, no shell command text, no connector tool input.
export type TurnStage =
  | { kind: "thinking" }
  | { kind: "tool"; activity: "read" | "edit" | "command" | "other"; path?: string; summary: string; action?: ActivityAction; preset?: string }
  // Every call the turn runs only waits on subagents; the count is the renderer's, from the turn's live agent tasks.
  | { kind: "subagents" }
  | { kind: "general" };
// A stage as main sends it to the renderer. seq: the conversation's last written event seq when it was sent, which
// orders it against events; rev: a per-live-turn counter, which orders stages that share a seq.
export interface StageSignal { conversationId: string; turnId: string; seq: number; rev: number; stage: TurnStage }
export type TaskDone = Extract<EventPayload, { type: "task.done" }>;
// A subagent or background command still running, as main pushes it beside the events and never stores it (tasks.ts
// liveTasks). description: as task.done's. toolUses: absent while unknown, which is not 0. tool: the tool it runs now, by
// name. startedAt: main's Date.now() when the task first showed. turnId: the turn that started it, which a later turn
// does not change.
export interface LiveTask {
  taskId: string; toolUseId?: string; description: string; kind: TaskKind; subagentType?: string; toolUses?: number; tool?: string;
  startedAt: number; backgrounded: boolean; turnId: string;
}
// A conversation's whole set of live tasks in start order, empty once none runs. rev grows with every set main sends, in
// any turn or run, so keep the highest: this push and a readConversation reply's tasks are unordered.
export interface TasksSignal { conversationId: string; rev: number; tasks: LiveTask[] }
// A command turn's boundary as the provider reported it in this run (conversation:boundary), never stored: after a
// restart the thread rebuilds it from the record (service read, commandTurns.ts).
export interface BoundarySignal { conversationId: string; turnId: string; kind: import("./commandRecords").BoundaryKind }
// stage: the turn's stage after this frame, sent after its events; absent when the frame tells nothing new.
export interface TransportResult { state: TransportState; events: EventPayload[]; stage?: TurnStage }
export interface PermissionChoice { option: PermissionOption; response: unknown }
export interface PendingPermission { event: PermissionRequest; choices: PermissionChoice[] }
