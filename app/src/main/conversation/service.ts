import { attachmentsWithinRoots } from "../attachments";
import { controlTurn, type ControlMcpServer, type ControlRunner, type ControlTurn } from "../controlAuthority";
import { isAbsolute, normalize, resolve } from "node:path";
import { sameLinkedSources, sourceLabel, type LinkedSource } from "../source";
import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { ConversationStore, refusesForGood, type ConversationMetadata, type JournalWrite } from "./store";
import { foldConversation } from "./state";
import { promoteReservation, rekeyReservation, releaseReservation, reserveSession } from "./ownership";
import { storableText, storedAnswers, transportError, type ClaudeModeReport } from "./transport";
import { runModeAfterInit, runModeAfterStatus } from "./claudeRunMode";
import { handoffPrompt, turnPrompt, validAnchor } from "./prompt";
import { drawnCanvases } from "./drawn";
import { blankMessage, handoffDecision, handoffEligibility, handoffGuidanceFor, handoffNoticeKind, handoffQueueOutcome, missedHandoffs, nextOrigin, originLink, type ConversationHandoffNotice, type HandoffDecision, type HandoffRefusal, type SendCandidate } from "./handoff";
import { LIMITS, messageLine } from "./messageText";
import { continuationContext, continuationHistory, continuedEvents, type ConversationContinuation } from "./continuation";
import { sameCanvas } from "./sessions";
import { requestTitleText } from "./requestLines";
import { BIND_GRACE_MS, SETTLE_MS, settleDeadline } from "./project";
import { clampSeen, conversationSummary, lastEndingSeq, type AgentQueueRow, type ConversationSummary } from "./summary";
import { combineQueued, nextQueued } from "./queue";
import { canvasById, sendCanvasAnchors } from "./canvasAnchors";
import { DraftStore, personRows, type QueuedItem, type ReturnedDraft } from "./drafts";
import { takesTurns, validProvider, type ConversationOwner, type Provider } from "../agentAuth/types";
import { codexRestart, type FenceEntry, type FenceMechanism, type FencePaths } from "../agentAuth/fence";
import type { ModelList } from "./models";
import type { PermissionModeId } from "./permissionMode";
import type { Question, QuestionAnswer, QuestionAnswerInput } from "./question";
import { questionAnswer } from "./questionAnswer";
import type { Anchor, AttachmentRecord, BoundarySignal, Canvas, ConversationEvent, EventPayload, HandoffOrigin, HandoffResolution, HandoffVia, LiveTask, Reservation, SessionKey, SkillSummary, StageSignal, TasksSignal, TurnStage } from "./types";
import type { TaskEnded } from "./tasks";
import type { LiveTurn } from "../conversationWork";
import type { AfterTurnCleanup } from "./process";
import type { BoundaryKind } from "./commandRecords";
import { claudeClearedSession, readInTranscript, readTranscriptFrom, transcriptSize } from "./io";
import { commandBoundary, commandName, passthroughCommands, passthroughName, unsupportedCommand } from "./providerCommands";
import { copilotCompacted } from "./commandRecords";
import { commandTurns } from "./commandTurns";
import { acpCommandsAfter, acpReportedNames, type AcpCommandList } from "./skills";
import { autoSchedule, claudeModelScoped, claudeResetFromDetail, limitResetFromUsage, limitState, sendAt, sendDecision, SEND_DELAY_MS, turnHadActivity, type LimitEntry } from "./usageLimit";
import type { UsageWindow } from "../agentAuth/usageTypes";
// A start a handoff makes, never one ipc makes: the earlier conversation and the handoff text (never read for markers).
// turnId and path: the asking turn and its request, which a later turn of the same conversation may ask again.
export interface HandoffStart { origin: HandoffOrigin; handoffText: string; turnId: string; path: string }
interface ControlStart { origin: HandoffOrigin; handoffText: string; checkSource(): void }
type AgentStart = HandoffStart | ControlStart;
type AgentMessageSource = { turnId: string; path: string } | { checkSource(): void };
// model, effort and permissionMode come checked by ipc (Default never stored); attachments were rechecked just now.
// defaultEffort: the first turn's level when its model has none; never stored.
export interface StartRequest { root: string; mode: "new" | "newDesign"; runtime: Provider; canvas?: Canvas; text: string; anchors: Anchor[]; model?: string; effort?: string; fast?: boolean; permissionMode?: PermissionModeId; attachments?: AttachmentRecord[]; defaultEffort?: string }
// Main-owned issuance is available only to actual conversation runners.
// One credential per runner, revoked when that runner exits or closes; turnEnded settles a turn's deferred control work.
export interface ConversationControl { issue(runner: ControlRunner, turn: () => ControlTurn | null): ControlMcpServer; revokeRunner(runnerId: string): void; turnEnded(conversationId: string, turnId: string, stopped: boolean): void }
export interface Prepared {
  // Doan-account runs only: the built-in control server issued once for the runner.
  control?: () => ControlMcpServer;
  // The provider's own sign that the turn it runs now started (Codex turn/started, Claude the turn's system/init, an ACP
  // prompt). It names no turn, as stage: the service takes the live turn of that moment.
  turnStarted?: () => void;
  // The project's mapped sources, given to the provider as extra directories.
  sources?: readonly LinkedSource[];
  runtime: Provider; configDir: string; cwd: string; sessionId?: string; command: string; env: NodeJS.ProcessEnv;
  // Arguments ahead of the runner's own, the account the run uses, the lease to release once the spawned group is gone,
  // and a recheck that throws when the account changed during an await.
  args?: string[]; owner: Extract<ConversationOwner, { kind: "doan" }> & { provider: Provider }; release?: () => Promise<void>; recheck?: () => void;
  // ACP runs only: the authenticate method to select, and the callback for a completed request (Copilot's verification).
  // signInLost: the run saw the provider start a sign-in of its own (agy), so the connection is checked again.
  authenticate?: string; confirm?: () => void; signInLost?: () => void;
  // Doan-account runs with a version run only: record or clear the installed version this run read, from a handshake.
  incompatible?: () => void; compatible?: () => void;
  // The installed version the run read (doan-account runs with a version run), part of the model-list cache key.
  installed?: string;
  // The conversation's chosen model and effort, applied by the runner on every send: a Claude resume and an ACP
  // session/load fall back to the default model otherwise.
  model?: string; effort?: string;
  // The run's own Fast, never the stored choice: set only when the choice is on and this run's list says the turn's
  // model takes Fast now (ipc for a send, QueueOptions.fast otherwise). Claude and Codex runners only read it.
  fast?: true;
  // The chosen permission mode for this run, absent for Default. modeReported (Claude only): a mode init or status reported
  // in Claude's ids, with turnInit and previous as before it; the service decides what it changes (claudeRunMode.ts).
  permissionMode?: PermissionModeId; modeReported?: (report: ClaudeModeReport, turnInit: string | undefined, previous: string | undefined, turnId?: string) => void;
  // The agent read a message steer added (its messageId), in line with the run's events (runners.ts SteerHooks).
  steerConsumed?: (messageId: string) => void;
  // Doan-account Claude and Codex runs only: the provider's MCP connector facts (prepare.ts McpConnectorFacts).
  mcp?: McpRun;
  // The provider's own sign that a command changed the context (Claude compact_boundary or a clear's
  // conversation_reset, Codex's completed compaction item), in line with the run's events. It names no turn, as stage.
  boundary?: (kind: BoundaryKind) => void;
  // Claude only: the session id the person's /clear moved the run to (system/init after conversation_reset).
  sessionChanged?: (sessionId: string, turnId?: string) => void;
  // ACP only: each available_commands_update the server pushed for the run's session, whenever it came.
  acpCommands?: (update: unknown) => void;
  // Doan-account Claude and Codex runs only: after a turn ends done, or failed on the usage limit (limit), with a usage
  // read on this run's connection. A Claude run keeps its input open until it resolves (usageService.ts withTurnUsage).
  usageAtTurnEnd?: (read: () => Promise<unknown>, limit?: true) => Promise<void>;
  // Claude runs only: the cleaned text of the first prompt suggestion after a done turn (runners.ts openClaude). turnId:
  // that turn's, since one Claude process can run several turns; absent, the turn the run was opened for.
  suggested?: (text: string, turnId?: string) => void;
  // Claude runs only: whether background work the done turn started still runs (runners.ts backgroundTasks).
  backgroundChanged?: (running: boolean, turnId?: string) => void;
  // Claude and Codex runs: the live subagent tasks after a change, and the records of those that ended (tasks.ts).
  tasks?: (report: TaskReport) => void;
  // Claude runs only: Claude Code opened a turn by itself after top-level background work ended (taskIds: those tasks).
  // Answers the turn's id, or undefined when Doan does not take it (its frames are then dropped).
  reportTurn?: (taskIds: string[]) => string | undefined;
  // Claude runs only: whether background work this turn started may keep the process for report turns, false for a turn an
  // agent's message started (its own report turns, after a person's turn, are the person's).
  reportable?: (turnId: string) => boolean;
  // Doan-account runs only: the run's lease stops (true) or starts again (false) counting as a running conversation.
  quiet?: (on: boolean) => void;
  // The turn's stage after a frame, called right after that frame's events. It names no turn:
  // a reused Codex server keeps the callback it opened with, and the service takes the live turn of that moment.
  stage?: (stage: TurnStage) => void;
  // Doan-account conversation runs and list reads (not Codex's): what keeps the run out of the rest of userData
  // (agentAuth/fence.ts). denied: Codex profile entries. exec: for tests. socket: a Codex profile allows its directory.
  fence?: { paths: FencePaths; denied?: FenceEntry[]; socket?: string; exec?: string };
}
// generation: the provider's connector generation now. labels: connector names by doan- name, for permission
// summaries and activity lines.
export interface McpRun { generation(): number; labels(): Readonly<Record<string, string>> }
// changed: whether tasks differs from the last report. done: records to write under each task's spawning turn.
export interface TaskReport { tasks: LiveTask[]; done: TaskEnded[]; changed: boolean }
// A start's attachments, checked again right before acceptance (recheck throws attachment_missing with the missing
// ids) and marked sent just before the commit.
export interface AgentMessageContent { anchors: Anchor[]; files?: StartAttachments }
// A canvas-form control request's content: the sending agent's anchors and the file references read at its call
// (handoff.ts heldReferences), which the started or sent message carries as its anchors and attachments.
export interface HandoffContent { anchors: Anchor[]; files?: { files: StartAttachments; release(): void } }
export interface StartAttachments { recheck(): AttachmentRecord[]; sent(): void }
// One send's model, effort and mode: a reused Codex server needs them on the turn, and a send always names its mode (a
// Codex override holds). reloadMcp: reload changed MCP servers first. fast: absent, a doan Codex turn states standard.
export interface TurnChoice { model?: string; effort?: string; fast?: true; permissionMode?: PermissionModeId; reloadMcp?: true }
// What a send may carry besides its text, each judged apart: a choice, a permission mode, Fast, rechecked attachments.
// defaultEffort (models.ts ModelOption) and fastTurn (ipc's judgement) are never stored.
// reply: the question this send answers (QuestionRequest.reply), settled in the same step that accepts the send.
// A queued continuation retry is valid only for the binding that received the reviewed request.
interface ContinuationRetry { connectionId: string; sessionId: string; context: string }
type AcpList = AcpCommandList & { provider: Provider; reported: string[] };
export interface SendExtras extends Omit<TurnChoice, "fast"> { fast?: boolean; attachments?: AttachmentRecord[]; defaultEffort?: string; fastTurn?: true; reply?: { requestId: string; turnId: string; resolved: EventPayload }; continuation?: ConversationContinuation; continuationRetry?: ContinuationRetry }
function askingKey(event: { type: string; requestId: string }): string { return `${event.type.startsWith("question.") ? "question" : "permission"}:${event.requestId}`; }
// steer (Claude, Codex): resolves once the provider accepted it, before the agent reads it. endAfterTurn (Claude): ends a
// finished turn's process for the next send. mechanism: a fenced Codex server's (agentAuth/fence.ts codexRestart).
// close's stopped: closed for the person's Stop. inputOpen (Claude): a finished turn's input stays open for background work
// or a report turn; holdInput keeps it open for the next send, until that send or releaseInput.
export interface Runner { mechanism?: FenceMechanism; sessionId: string; send(prompt: string, turnId: string, attachments?: readonly AttachmentRecord[], choice?: TurnChoice): Promise<void>; answer(requestId: string, optionId: string): boolean; answerQuestion?(requestId: string, answer: QuestionAnswerInput): "ok" | "stale" | "bad_request"; stop(): Promise<void>; close(stopped?: boolean): Promise<void>; models?(): Promise<ModelList>; skills?(): Promise<SkillSummary[]>; steer?(prompt: string, turnId: string, messageId: string): Promise<void>; endAfterTurn?(): AfterTurnCleanup; inputOpen?(): boolean; holdInput?(): boolean; releaseInput?(): void }
// A queued attachment's id with the record it was queued as (item.attachments and ids are in the same order).
type Held = { id: string; record: AttachmentRecord | undefined };
export type TakenDraft = ReturnedDraft & { ids?: (string | null)[] };
// A scheduled conversation's waiting message (conversation `scheduled`), as the renderer shows a queued row. turnId: the
// failed turn whose own message this is, sent again (the renderer hides that turn's Edit and resend meanwhile).
export interface ScheduledItem { itemId: string; text: string; anchors: Anchor[]; attachments: AttachmentRecord[]; turnId?: string }
// The queue's hold on main's attachment store: reclaim rechecks queued ids, consume after acceptance, discard with a
// removed message, release once no draft holds them; reissue: a stopped turn's files again by path, or null.
export interface QueueFiles { reclaim(ids: string[]): StartAttachments; consume(ids: string[]): void; discard?(ids: string[]): void; release?(ids: string[]): void; reissue?(records: readonly AttachmentRecord[]): string[] | null }
// The Claude session transcript a turn's unreported steers are looked for in (io.ts claudeTranscript).
export interface TranscriptReader { size(configDir: string, sessionId: string): number; read(configDir: string, sessionId: string, from: number): string | null }
// The wall clock and the timers a usage-limit schedule runs on; a timer may fire late, never early by design.
export interface ScheduleClock { now(): number; setTimer(run: () => void, ms: number): unknown; clearTimer(timer: unknown): void }
// defaultEffort, fast: for the turns ipc does not judge (a start, a handoff's start, a queue flush). limitWindows: usage
// after a limit-stopped turn; without it nothing is scheduled. resumed: Mac wake. notice: a deferred turn.failed notice.
export interface QueueOptions { sources?(root: string): readonly LinkedSource[]; transcripts?: TranscriptReader; drafts?: DraftStore; files?: QueueFiles; defaultEffort?: (root: string, provider: Provider, model: string) => string | undefined; fast?: (root: string, provider: Provider, model: string | undefined) => boolean;
  limitWindows?: (provider: Provider, connectionId: string) => Promise<readonly UsageWindow[]>; clock?: ScheduleClock; resumed?: (listener: () => void) => void; notice?: (event: ConversationEvent) => void }
export type OpenRunner = (input: Prepared, emit: (event: EventPayload) => void, exited: () => void, registerStop: (stop: () => Promise<void>) => void) => Promise<Runner>;
// use "listing": a list read (models, project skills), which a sign-out stops without asking (agentAuth/manager.ts acquire).
// reusing: a send to this conversation's live Codex server, which keeps its thread open between turns.
// What prepare reads: a start, or a send to a stored conversation (mode "send"), whose provider is the stored one.
export type PrepareRequest = StartRequest | (Omit<StartRequest, "mode" | "runtime"> & { mode: "send" });
export type Prepare = (request: PrepareRequest, stored?: ConversationMetadata, use?: "run" | "listing", reusing?: boolean) => Promise<Prepared>;
// Reads a list (models, project skills) through a provider process opened only for that, reporting its spawn and
// disappearance as OpenRunner does; it never releases the lease itself.
export type ReadListing<T> = (input: Prepared, exited: () => void, registerStop: (stop: () => Promise<void>) => void) => Promise<T>;
export type ReadModels = ReadListing<ModelList>;
// A start's composer: Home's for its root, or a canvas's (by path, which a start pressed during the quit names before
// any listing resolves its id).
function startComposer(request: { root: string; canvas?: Canvas }): string { return `start\0${request.root}\0${request.canvas?.path ?? ""}`; }
// An open that failed before its spawn callback registered a stop (openRunner) left no process whose exit would release
// the session. One whose spawn failure already reported exited() was released there; a later send may hold it now.
function unspawned(live: Live): boolean { return !live.runner && !live.cleanup && !live.exited; }
function freeLease(input: Prepared | undefined): void {
  void input?.release?.().catch(error => console.error("doan: account lease release failed", error));
}
// ARCHITECTURE §7 'Send after a finished turn'.
const EXIT_WAIT_MS = 10_000;
// How long a Claude turn's end waits for its group to go before its unreported steers are looked for in the transcript;
// past it they go back to the queue without the lookup.
const HELD_END_MS = 2_000;
const TRANSCRIPTS: TranscriptReader = { size: transcriptSize, read: readTranscriptFrom };
// setTimeout fires at once past this delay; a longer schedule is armed again when its timer fires early.
const MAX_TIMER_MS = 2 ** 31 - 1;
const CLOCK: ScheduleClock = {
  now: () => Date.now(),
  setTimer: (run, ms) => { const timer = setTimeout(run, Math.min(ms, MAX_TIMER_MS)); timer.unref(); return timer; },
  clearTimer: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
};
// A scheduled send (usage limit): its queued messages go out together at `at`, after the reset, on the connection it was
// scheduled for. retried: it goes once more for a reset that already stopped it. due: its time came while working.
interface Schedule { at: number; reset: number; provider: Provider; connectionId: string; retried: boolean; timer?: unknown; due?: true }
// holding: one object per hold, so a late flush never frees a later turn's. asking: by kind and id, so one kind never
// settles the other. closed: never reused. held: the end waits for the group; unheld: being written, not held again.
interface Live { turnId: string; busy: boolean; accepted: boolean; runner?: Runner; cleanup?: () => Promise<void>; terminal: boolean; events: EventPayload[]; failedPersistence: boolean; exited: boolean; provider?: Provider; since: number; endedAt?: number; closed?: boolean; holding?: object; mcpGeneration?: number | undefined; asking?: Set<string>; done?: boolean; lastSeq?: number; stage?: StageSignal; stageRev?: number; pastedStore?: string;
  exitedAt?: number; cleaned?: boolean; background?: { turnId: string; stopping?: true }; stopping?: true; quiet?: (on: boolean) => void;
  transcript?: { configDir: string; sessionId: string; size?: number }; held?: { event: EventPayload; timer: ReturnType<typeof setTimeout> };
  lookup?: { steers: { messageId: string; itemId: string }[]; timer: ReturnType<typeof setTimeout>; giveBack: boolean }; unheld?: true;
  // A turn the usage limit stopped: its connection's usage is being read to learn the reset. Working until then, so its
  // queue stays and no send goes first.
  limitLookup?: LimitLookup;
  // Initial ACP updates belong to the opening session until its new binding is committed.
  pendingAcp?: AcpList | null;
  // The accepted turn's conversation for liveTurns, so `doan work` replies read no index inside the CLI's 2 s deadline.
  // refreshCanvas updates it too, since a running turn keeps this entry across a send refused as busy.
  turnOf?: TurnOf;
  // A start's root and canvas until acceptance, when the conversation joins the index (startingCanvases, pendingRoots).
  starting?: { root: string; canvas?: Canvas };
  // A Stop came while this send was prepared, before acceptance: the send is refused at its next check and never runs.
  cancelled?: true;
  // A project removal can be retried before the interrupted runner's process group reports its exit.
  removalStop?: { turnId: string; root: string; interrupt?: "pending" | "done" | "failed"; close?: "pending" | "done" | "failed" };
  // The accepted turn's provider command (providerCommands.ts commandName), absent for a message.
  command?: string;
  // The permission mode a Codex turn of a Doan connection stated on its thread (turn/start), absent for a command turn,
  // which states none (noteMode).
  statedMode?: PermissionModeId;
  // The executing turn keeps its admitted mode independently of the next-send picker.
  turnPermission?: PermissionModeId;
  // The provider reported that the current turn started (Prepared.turnStarted); control calls act only for such a turn.
  started?: true;
  // Another conversation's agent stopped this turn (interruptInspected): its interrupted end records by.
  stoppedBy?: { turnId: string; by: string };
  // The session a Claude run moved to during this turn (Prepared.sessionChanged), with the run's profile; judged at the
  // turn's done end (followSession).
  movedTo?: { sessionId: string; configDir: string };
  // What the runner's process was opened with: a Claude process applies these, and its connectors (mcp), only at its start.
  sources?: readonly LinkedSource[]; cwd?: string; run?: RunChoice; mcp?: McpRun;
  // The current turn is a report turn Claude Code opened by itself.
  report?: true;
  // The runner was opened with the control tools (openRunner): only then does a turn get the handoff guidance.
  controlled?: true;
  // The runner's background line for this done turn, reported while a queue was going out (backgroundChanged).
  lineOwed?: string }
interface RunChoice { model?: string; effort?: string; fast: boolean; permissionMode: PermissionModeId }
interface TurnOf { root: string; provider: Provider; canvas?: Canvas }
function turnOf(m: ConversationMetadata): TurnOf {
  const provider = m.owner.kind === "doan" ? m.owner.provider : m.session.runtime;
  if (!validProvider(provider)) throw new Error("session_unavailable");
  return { root: m.root, provider, ...(m.canvas ? { canvas: m.canvas } : {}) };
}
// The usage read after a limit-stopped turn (limitEnded), ended by a Stop, a provider stop, a sign-out or a deletion
// (cancelLimit). since: the stops count when it began. told: its deferred failure notice was delivered.
interface LimitLookup { turnId: string; provider: Provider; connectionId: string; since: number; saved: Extract<ConversationEvent, { type: "turn.failed" }>; told: boolean }
// A Doan-connected conversation's current turn for handoffs, in memory only. state: judging after a done end until a
// canvas may be listed, starting while decided ones start, resolved once all are written. source: the origin canvas.
// chain: the origin chain of the message that started the turn, empty for the person's (its length is the turn's step).
// chainRefused: the paths whose request this turn's chain refused (recordChainRefusal).
interface HandoffTurn { root: string; turnId: string; snapshot: Canvas[]; chain: string[]; chainRefused?: Set<string>; requests: HandoffRequest[]; controlTargets?: Set<string>; guided: boolean; edits: Set<string>; source?: Canvas; state?: "judging" | "starting" | "resolved"; endedAt?: number; exitedAt?: number; timer?: ReturnType<typeof setTimeout>; waiters: (() => void)[] }
interface ControlMessageBudget { turnId: string; chain: string[]; targets: Set<string>; ended: "pending" | "done" | "stopped" }
// via: a handoff or a send. taken while its turn runs, judging once the turn ended done, starting once every request of the turn is decided,
// resolved once its handoff.resolved is written (or would be, after a quit). decision: its judgement, other than wait.
// content: a control canvas request's anchors and file references, released when it resolves or its turn is dropped.
interface HandoffRequest { path: string; text: string; via: HandoffVia; state: "taken" | "judging" | "starting" | "resolved"; decision?: HandoffDecision; resolution?: HandoffResolution; content?: HandoffContent }
// A guided turn that ended done, waiting for the handoff's deadline to write its missed lines. Kept apart from the
// HandoffTurn, which the next send replaces: it holds neither the queue nor the working state, and outlives that send.
interface MissedWait { id: string; root: string; snapshot: Canvas[]; edits: string[]; requested: string[]; endedAt: number; exitedAt?: number; timer?: ReturnType<typeof setTimeout> }
// Any accepted turn's watch for the new canvases it draws. snapshot: the listed canvases at acceptance, never the canvas
// metadata a refused send may change (POSTMORTEM 2026-11-15). Apart from the live entry; lasts to the settle deadline.
interface DrawWatch { id: string; root: string; snapshot: Canvas[]; edits: string[]; announced: Canvas[]; endedAt?: number; exitedAt?: number; timer?: ReturnType<typeof setTimeout> }
// A model-list read: stopped by quit and by a stop of its provider like a run, holding its lease until its group is gone.
interface Listing { provider: Provider; since: number; cleanup?: () => Promise<void> }
// A queued message Send now put into a running turn that the agent has not read yet; its item stays marked sending until
// answered. answered: the request has its answer (a refusal), though the provider may still have taken it.
interface Steer { id: string; itemId: string; live: Live; turnId: string; message: EventPayload; ids: string[]; attached?: StartAttachments; answered: boolean; resolve(): void; reject(error: Error): void }
// Owns conversation admission, turns, queues and agent-message lifetimes across runner and UI boundaries.
export class ConversationService {
  private listings = new Set<Listing>();
  private listingOf = new WeakMap<Prepared, Listing>();
  private reservations: Reservation[] = [];
  private live = new Map<string, Live>();
  // Summaries retain no event arrays and are reusable only for the same disk revision, metadata and live state.
  private summaries = new Map<string, { version: string; input: string; summary: ConversationSummary; seq: number; shared?: ConversationSummary }>();
  private quitting = false;
  // After an aborted quit the service stays quitting and the busy refusal invites another press: each composer holds only
  // its last message under one key, not one copy per press for the next launch to return.
  private quitHolds = new Map<string, string>();
  // appQuit interruptions a quit still owes: a retryable failure cancels that quit and is retried by the next. A refusal no
  // retry fixes, or a second failure, is not owed again, or every later quit (update, logout) would be cancelled.
  private owedAppQuit = new Map<string, { turnId: string; failed: boolean }>();
  private stops = 0;
  private lastStop = new Map<Provider, number>();
  // Sends waiting for the previous turn's process to exit; cancelled ones are refused once woken.
  private waits = new Map<string, { wake(): void; cancelled: boolean; provider?: Provider }>();
  // The attachment ids of each queued message, for its send; they mean nothing after a restart (the queue then comes
  // back as a draft), so they stay here.
  private queuedExtras = new Map<string, { owner: string; ids: string[]; records: readonly AttachmentRecord[] }>();
  // The ids a returned draft's files were queued with, until the draft is taken in this run: the renderer checks them
  // again as those files, so a folder replaced since is refused as replaced, not accepted as a new one.
  private returnedHeld = new Map<string, Held[]>();
  // Sends waiting for their conversation's previous turn's handoffs to be resolved (handoffWait).
  // A Stop or a sign-out of its provider refuses such a send as busy, as it refuses one waiting for the previous process.
  private judging = new Map<string, { wake(): void; cancelled: boolean; provider?: Provider }>();
  private drafts: DraftStore;
  // By messageId, until the agent reads it or its turn ends; a refused one stays, since its read may still come.
  private steers = new Map<string, Steer>();
  // Claude's suggestion for each conversation's next message, in memory only, until the next turn is accepted, the
  // conversation is deleted, or its connection signs out or changes.
  private suggestions = new Map<string, { text: string; root: string; provider?: Provider; connectionId?: string }>();
  // Each provider's connection as auth last reported it (connectionChanged; undefined: signed out). A run on another
  // connection may still send its suggestion after the change, and must not bring it back.
  private connections = new Map<Provider, string | undefined>();
  private continuations = new Map<string, { token: string; provider: Provider; connectionId: string; sessionId: string; history: string; retry: boolean }>();
  private handoffTurns = new Map<string, HandoffTurn>();
  private controlMessageBudgets = new Map<string, ControlMessageBudget>();
  // By the guided turn's id: a conversation's next turn may end before the earlier one's wait is over.
  private missedWaits = new Map<string, MissedWait>();
  // By the drawing turn's id, for the same reason.
  private drawWatches = new Map<string, DrawWatch>();
  // Each Doan connection's usage limit, in memory only (usageLimit.ts limitState); limitTimer drops a passed one.
  private limits = new Map<string, LimitEntry>();
  private limitTimer: unknown;
  private schedules = new Map<string, Schedule>();
  // A scheduled send on its way out, until its turn ends: the reset it went for, for a stop by the same limit.
  private resent = new Map<string, { reset: number; retried: boolean }>();
  private waking = false;
  private clock: ScheduleClock;
  // This run's command turns by conversation and turn, with the boundary their provider reported (null while none came);
  // memory only, as the boundary's evidence is (commandTurns.ts).
  private commandRuns = new Map<string, Map<string, BoundaryKind | null>>();
  // Each ACP conversation's last command list, as its connection pushed it (Prepared.acpCommands), with every name the
  // server reported; memory only.
  private acpLists = new Map<string, AcpList>();
  // The mode each Doan Codex thread was last told on a turn that ended done in this run: Codex keeps it and review/start
  // states none (checkReview). Memory only, since the record does not say which mode a turn stated.
  private statedModes = new Map<string, PermissionModeId>();
  // Agent rows that go after their conversation's next done turn, by itemId → conversation; memory only, so after a
  // restart every agent row is held. Any other agent row is held: it goes only after a done turn the person's message
  // started there.
  private armedAgents = new Map<string, string>();
  // Conversations whose agent row waits for the previous process's exit (deliverMessage), sent once it exits.
  private agentsAfterExit = new Set<string>();
  // A queued message that is a failed turn's own message sent again, by itemId, until it leaves the queue (forget).
  private repeats = new Map<string, { owner: string; turnId: string; continuation?: ContinuationRetry }>();
  // Each conversation's last pushed task set, for read(), which always answers one (rev 0 before any push); rev counts
  // every push, whatever the conversation or run, so the renderer keeps the highest of a read and a push.
  private taskSets = new Map<string, TasksSignal>();
  private tasksRev = 0;
  // A send going into a conversation's open Claude process, until accepted or refused: its live entry stays the done turn's
  // (and its background line) until then. stopped: the line's Stop came meanwhile.
  private reusing = new Map<string, { cancelled: boolean; stopped: boolean; provider?: Provider }>();
  // Queued rows (itemId → conversation) that wait for the conversation's open Claude process to end: it could not take
  // them (queueBehind, flush). No flush puts them into that process; the rows behind them wait too.
  private fresh = new Map<string, string>();
  // Conversations whose report turn Doan stopped for a waiting row's Send now: its end keeps the queue, sent once it exits.
  private stopForQueue = new Set<string>();
  // By conversation, the turns an agent's message started on its current process: their background work keeps no
  // process for report turns. Dropped with the process.
  private received = new Map<string, Set<string>>();
  // workEnded: the turn can take no more `doan work update`, so main drops its work. staged, boundaryChanged: routed like
  // events, never written to the history. publish's deferNotice: held until main knows the turn was not scheduled again.
  constructor(private store: ConversationStore, private prepare: Prepare, private open: OpenRunner, private publish: (event: ConversationEvent, deferNotice?: true) => void, private admit: (root: string, canvas?: Canvas, start?: true) => Canvas | void = () => {}, private exitWaitMs = EXIT_WAIT_MS, private canvases: (root: string) => readonly Canvas[] = () => [], private listChanged: (root: string) => void = () => {}, private queueOptions: QueueOptions = {}, private deleted: (id: string) => void = () => {}, private workEnded: (id: string) => void = () => {}, private handedOff: (notice: ConversationHandoffNotice) => void = () => {}, private staged: (signal: StageSignal) => void = () => {}, private boundaryChanged: (signal: BoundarySignal) => void = () => {}, private tasked: (signal: TasksSignal) => void = () => {}, private control?: ConversationControl) {
    this.drafts = queueOptions.drafts ?? new DraftStore(null);
    this.clock = queueOptions.clock ?? CLOCK;
    queueOptions.resumed?.(() => this.resumed());
    // The deletions an earlier run recorded finish here, their drafts included (store.ts finishDeletions).
    store.finishDeletions(id => this.drafts.discard(id));
  }
  private quitHold(composer: string): string {
    const key = this.quitHolds.get(composer) ?? randomUUID();
    this.quitHolds.set(composer, key);
    return key;
  }
  private reserve(id: string, key: SessionKey | null = null, reuse = false): void {
    const result = reserveSession(this.reservations, id, key, reuse);
    if (!result.ok) throw new Error(result.code); this.reservations = result.reservations;
  }
  private promote(id: string, input: Prepared, sessionId: string): void {
    const key = { runtime: input.runtime, configDir: input.configDir, sessionId };
    const result = promoteReservation(this.reservations, id, key);
    if (!result.ok) {
      // A losing spawned process may outlive the winner; quarantine its known ID too.
      if (result.code === "session_in_use") this.reservations.push({ owner: id, key });
      throw new Error(result.code);
    }
    this.reservations = result.reservations;
  }
  async start(request: StartRequest, attached?: StartAttachments, handoff?: AgentStart): Promise<{ conversationId: string }> {
    // No composer outlives the quit, so the message is kept for the next start as one held below would be.
    if (this.quitting) {
      if (!handoff) this.drafts.hold(this.quitHold(startComposer(request)), { root: request.root, ...(request.canvas ? { canvas: request.canvas } : {}), text: request.text, anchors: request.anchors, attachments: request.attachments ?? [] });
      throw new Error("busy");
    }
    // start: a new conversation, which a project with an unavailable source refuses (index.ts).
    const admitted = this.admit(request.root, request.canvas, true);
    if (admitted) request = { ...request, canvas: admitted };
    // A new conversation never waits for a usage limit: it is refused while its connection's limit holds.
    {
      const connectionId = this.connections.get(request.runtime), limit = connectionId === undefined ? undefined : this.limits.get(connectionId);
      if (limit && sendDecision({ provider: request.runtime, owner: "doan", start: true, limit: limit.resetsAt, working: false, scheduled: false, now: this.clock.now() }) === "refuse")
        throw Object.assign(new Error("rate_limited"), { resetsAt: new Date(limit.resetsAt).toISOString() });
    }
    // A new conversation's thread was told no mode yet, so its /review is refused before anything opens.
    if (!handoff) { checkCommand(request.runtime, request.text, request.anchors, request.attachments?.length || attached ? 1 : 0, !!commandName(request.runtime, request.text)); checkReview(request.runtime, request.text, undefined, undefined); }
    const id = randomUUID(); this.reserve(id);
    const live: Live = { turnId: randomUUID(), busy: true, accepted: false, terminal: false, events: [], failedPersistence: false, exited: false, since: this.stops,
      starting: { root: request.root, ...(request.canvas ? { canvas: request.canvas } : {}) } }; this.live.set(id, live);
    // The composer let the message go: until acceptance only drafts.json has it, so a quit returns it after the restart.
    // A handoff's message is the agent's, which a refused handoff reports instead.
    if (!handoff) this.drafts.hold(id, { root: request.root, ...(request.canvas ? { canvas: request.canvas } : {}), text: request.text, anchors: request.anchors, attachments: request.attachments ?? [] });
    // Restart to Update is asked again on a list change, and this start now holds it (restartHolds).
    this.changed(request.root);
    let opening = false, input: Prepared | undefined;
    const turnId = live.turnId;
    try {
      const prepared = await this.prepare(request);
      input = { ...prepared, ...choice(request), ...(request.model && !request.effort && request.defaultEffort ? { effort: request.defaultEffort } : {}), ...this.runFast(request.fast === true, request.root, prepared, request.model), ...mode(request.permissionMode), modeReported: (report, turnInit, previous, turn = turnId) => this.modeReported(id, live, turn, request.permissionMode ?? "default", report, turnInit, previous), steerConsumed: messageId => this.steerConsumed(id, messageId), ...this.runHooks(id, live, turnId, prepared) };
      const command = handoff ? null : commandName(input.runtime, request.text);
      if (!handoff) { checkCommand(input.runtime, request.text, request.anchors, request.attachments?.length || attached ? 1 : 0, !!command); checkReview(input.runtime, request.text, undefined, undefined); }
      live.provider = input.owner.provider;
      if (input.quiet) live.quiet = input.quiet;
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the runner opens
      if (this.quitting) throw new Error("busy");
      // A handoff cancelled while this was prepared opens no runner and holds no lease (POSTMORTEM 2026-10-27).
      if (handoff) this.checkStartSource(handoff);
      if (input.sessionId) this.promote(id, input, input.sessionId);
      opening = true;
      live.mcpGeneration = input.mcp?.generation();
      const runner = await this.openRunner(id, live, input, request.root); live.runner = runner;
      if (live.exited) throw new Error("process_exited");
      input.recheck?.();
      if (!input.sessionId) this.promote(id, input, runner.sessionId);
      if (input.sessionId && input.sessionId !== runner.sessionId) throw new Error("session_unavailable");
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the runner opens
      if (this.quitting) throw new Error("busy");
      const currentCanvas = this.admit(request.root, request.canvas, true);
      if (currentCanvas) request = { ...request, canvas: currentCanvas };
      const session = { runtime: input.runtime, origin: request.mode, sessionId: runner.sessionId, configDir: input.configDir, cwd: input.cwd };
      // Every turn of a newDesign conversation carries Home's paragraph.
      const fromHome = request.mode === "newDesign";
      const titleText = handoff ? (handoff.handoffText.split("\n", 1)[0] ?? "").trimEnd() : requestTitleText(request.text);
      // seenSeq 0 makes the first turn's end unseen. A command defers the title to the next ordinary message.
      const base = { conversationId: id, root: request.root, ...(request.canvas ? { canvas: request.canvas } : {}), title: command ? "" : messageLine(titleText, request.anchors),
        ...choice(request), ...fastOf(request), ...mode(request.permissionMode), ...(fromHome ? { fromHome: true as const } : {}), seenSeq: 0 };
      const metadata: ConversationMetadata = { ...base, owner: input.owner, session };
      // The canvas's other conversations stay as they are and keep running: a start only adds one beside them.
      const entries = this.store.list();
      // A handoff cancelled meanwhile does not start (POSTMORTEM 2026-10-27 'Awaited conversation work outlived its current turn').
      if (handoff) this.checkStartSource(handoff);
      // The files may have moved while the runner was prepared and opened; the prompt and history use this check.
      const attachments = attached ? attached.recheck() : request.attachments ?? [];
      const link = handoff ? originLink(handoff.origin) : undefined, chain = link?.chain ?? [];
      const guidance = handoffGuidanceFor(metadata, { ...mode(request.permissionMode), step: chain.length, control: live.controlled === true }), guided = guidance === "person";
      // A command goes out as its own text: the provider runs it only as the whole message.
      const prompt = handoff ? handoffPrompt(handoff.handoffText, metadata, handoff.origin.canvas, { via: link!.via, handoff: guidance === "received", anchors: request.anchors, attachments }) : command ? request.text
        : turnPrompt(request.anchors, request.text, metadata, { home: fromHome, attachments, ...(guidance ? { handoff: guidance } : {}) });
      if (prompt === null) throw new Error("bad_request");
      const writes: JournalWrite[] = [{ id, turn: live.turnId, body: { type: "user.message", text: request.text, anchors: request.anchors, ...(attachments.length ? { attachments } : {}), ...(handoff ? { origin: handoff.origin } : {}) } }, { id, turn: live.turnId, body: { type: "turn.started" } }];
      attached?.sent();
      const saved = this.store.acceptStart([...entries, metadata], id, writes);
      if (handoff) this.receivedTurn(id, live.turnId);
      this.drafts.release(id);
      live.accepted = true; live.turnOf = turnOf(metadata); delete live.starting; this.noteTranscript(live, input, runner.sessionId); this.noteCommand(id, live, command);
      this.noteMode(live, input.runtime, command, input.permissionMode ?? "default");
      this.handoffTurns.set(id, { root: request.root, turnId: live.turnId, snapshot: this.snapshot(request.root), chain, requests: [], guided, edits: new Set(), waiters: [] });
      this.watchDrawn(id, live.turnId, request.root);
      for (const event of saved) this.deliver(event);
      this.changed(request.root);
      for (const event of live.events.splice(0)) this.receive(id, event);
      // A terminal event that came before acceptance (the process gone) already ended the turn: nothing is sent.
      if (!live.terminal) this.sendTurn(id, live, runner, prompt, attachments.length ? attachments : undefined);
      return { conversationId: id };
    } catch (error) {
      // Its composer keeps the message; one refused by the quit is kept for the next start, since no composer outlives
      // the quit. Not running any more, though its process may take a while to go: Restart to Update need not wait for it.
      live.busy = false;
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the turn runs
      if (!this.quitting) this.drafts.release(id);
      else if (!handoff && !this.quitHolds.has(startComposer(request))) this.quitHolds.set(startComposer(request), id);
      this.changed(request.root);
      if (!opening || unspawned(live)) { this.reservations = releaseReservation(this.reservations, id, "not_spawned"); this.live.delete(id); freeLease(input); }
      else { void live.runner?.close(); }
      throw error instanceof Error && error.message === "outside_root" ? new Error("session_unavailable") : error;
    }
  }
  // Offers an idle conversation's historical excerpts after a provider refuses its earlier sign-in.
  offerContinuation(id: string): ConversationContinuation | undefined {
    const metadata = this.metadata(id), owner = metadata.owner;
    if (owner.kind !== "doan" || !validProvider(owner.provider) || this.working(id)) return undefined;
    const connectionId = this.connections.get(owner.provider);
    if (!connectionId || connectionId === owner.connectionId) return undefined;
    return this.reviewOffer(metadata, owner.provider, connectionId, continuationContext(this.store.read(id)));
  }
  // Offers a fresh review of an unresolved reply in its current session, including after intervening turns.
  offerContinuationRetry(id: string, text: string): ConversationContinuation | undefined {
    const metadata = this.metadata(id), owner = metadata.owner;
    if (owner.kind !== "doan" || !validProvider(owner.provider) || this.working(id) ||
        this.connectionOf(owner) !== owner.connectionId || this.asIs(id, owner.provider, text) ||
        this.drafts.queued(id).some(item => this.repeats.get(item.itemId)?.continuation)) return undefined;
    const events = this.store.read(id), share = continuationHistory(events);
    if (!share) return undefined;
    const recent = events.slice(share.from).reverse();
    const latest = recent.find(event => event.type === "turn.started");
    const attempt = recent.find(event => event.type === "turn.started" && (event.continuation || event.continuationRetry));
    if (!attempt || recent.some(event => event.turnId === attempt.turnId && event.type === "turn.done")) return undefined;
    if (latest !== attempt && !recent.some(event => event.turnId === attempt.turnId && event.type === "user.message" && event.text === text)) return undefined;
    return this.reviewOffer(metadata, owner.provider, owner.connectionId, share.context ?? "");
  }
  // Issues one reusable token for the same destination, binding and history version.
  private reviewOffer(metadata: ConversationMetadata, provider: Provider, connectionId: string, context: string): ConversationContinuation {
    const { conversationId: id, owner, session } = metadata;
    const history = this.store.historyVersion(id), previous = this.continuations.get(id);
    const retry = owner.kind === "doan" && owner.connectionId === connectionId;
    const token = previous?.connectionId === connectionId && previous.sessionId === session.sessionId && previous.history === history && previous.retry === retry ? previous.token : randomUUID();
    this.continuations.set(id, { token, provider, connectionId, sessionId: session.sessionId, history, retry });
    return { token, context };
  }
  // Returns the destination and whether it is the bound session, provided the reviewed history and sign-in still match.
  private checkContinuation(metadata: ConversationMetadata, token: string): { connectionId: string; retry: boolean } {
    const id = metadata.conversationId, offer = this.continuations.get(id);
    if (!offer || offer.token !== token || metadata.owner.kind !== "doan" || metadata.owner.provider !== offer.provider ||
        metadata.session.sessionId !== offer.sessionId || (metadata.owner.connectionId === offer.connectionId) !== offer.retry ||
        this.connections.get(offer.provider) !== offer.connectionId || this.store.historyVersion(id) !== offer.history) throw new Error("stale");
    return offer;
  }
  // Verifies that a scheduled retry still belongs to the accepted session and current sign-in.
  private checkContinuationRetry(metadata: ConversationMetadata, retry: ContinuationRetry): void {
    if (metadata.owner.kind !== "doan" || metadata.owner.connectionId !== retry.connectionId ||
        this.connectionOf(metadata.owner) !== retry.connectionId || metadata.session.sessionId !== retry.sessionId) throw new Error("stale");
  }
  // extras: a model (with its effort) replaces the stored choice from this turn on; attached rechecks the attachments
  // before acceptance. Other conversations of the canvas are untouched; a queue about to go out keeps its place.
  send(id: string, text: string, anchors: Anchor[], extras: SendExtras = {}, attached?: StartAttachments): Promise<void> {
    if (this.live.get(id)?.holding) return Promise.reject(new Error("busy"));
    // Held from here, through the waits before the turn, until accepted or refused, as a start's message is (start).
    const held = this.quitting ? this.quitHold(`send\0${id}`) : randomUUID();
    this.drafts.hold(held, { conversationId: id, text, anchors, attachments: extras.attachments ?? [] });
    return this.submit(id, text, anchors, extras, attached, held).catch((error: unknown) => {
      if (!this.quitting) this.drafts.release(held);
      else if (!this.quitHolds.has(`send\0${id}`)) this.quitHolds.set(`send\0${id}`, held);
      throw error;
    });
  }
  // Sends into a compatible open Claude process or starts a turn after process cleanup. Reviewed text never queues.
  // An agent message carries its origin and has its source checked again before acceptance.
  private async submit(id: string, text: string, anchors: Anchor[], extras: SendExtras, attached?: StartAttachments, held?: string, agent?: { origin: HandoffOrigin; source?: AgentMessageSource }): Promise<void> {
    const { continuation } = extras;
    if (continuation) {
      // Reviewed context is only sent from a confirmed request and cannot enter a queue.
      const { retry } = this.checkContinuation(this.metadata(id), continuation.token);
      if (this.working(id)) throw new Error("busy");
      if (!retry) return this.submitTurn(id, text, anchors, extras, attached, held);
    }
    // Behind a send going into the open process: it takes its place after that one.
    if (this.reusing.has(id)) throw Object.assign(new Error("behind"), { first: false });
    // Only a send that waits yields here; any other runs up to its reservation in the caller's tick. The finished turn's
    // process is ended first, or its suggestion or background work would hold the group and a handoff's judgement,
    // unless its input stays open for background work: the send goes into it, or waits in the queue (deferred).
    const open = this.openInput(id, extras);
    if (open === "defer") throw Object.assign(new Error("deferred"), { first: false });
    if (open === "behind") throw Object.assign(new Error("behind"), { first: false });
    if (open === "none") {
      if (!continuation) this.endAfterTurn(id);
      return this.submitTurn(id, text, anchors, extras, attached, held, agent);
    }
    const pending = { cancelled: false, stopped: false, ...(this.live.get(id)?.provider ? { provider: this.live.get(id)!.provider! } : {}) }, holder = this.live.get(id)!.runner!;
    // The rows waiting when main took this send: one that comes back deferred goes ahead of any queued after it.
    const before = new Set(this.drafts.queued(id).map(item => item.itemId));
    this.reusing.set(id, pending); this.changedOf(id);
    try { await this.submitTurn(id, text, anchors, extras, attached, held, agent, pending); }
    catch (error) {
      holder.releaseInput?.();
      if (error instanceof Error && (error.message === "deferred" || error.message === "behind")) Object.assign(error, { first: !this.drafts.queued(id).some(item => before.has(item.itemId)) });
      throw error;
    }
    finally { if (this.reusing.get(id) === pending) { this.reusing.delete(id); this.changedOf(id); } }
  }
  // pending: the send was let into the open Claude process (submit); the live entry becomes its turn's only at acceptance.
  private async submitTurn(id: string, text: string, anchors: Anchor[], extras: SendExtras, attached?: StartAttachments, held?: string, agent?: { origin: HandoffOrigin; source?: AgentMessageSource }, pending?: { cancelled: boolean; stopped: boolean }): Promise<void> {
    for (;;) {
      try { return await this.submitOnce(id, text, anchors, extras, attached, held, agent, pending); }
      catch (error) { if (reason(error) !== "sources_changed") throw error; }
    }
  }
  // Accepts a turn in its bound session, or binds a confirmed continuation to a fresh session.
  private async submitOnce(id: string, text: string, anchors: Anchor[], extras: SendExtras, attached?: StartAttachments, held?: string, agent?: { origin: HandoffOrigin; source?: AgentMessageSource }, pending?: { cancelled: boolean; stopped: boolean }): Promise<void> {
    const { continuation, continuationRetry } = extras;
    const judged = this.handoffWait(id); if (judged) await judged;
    const offer = continuation && this.checkContinuation(this.metadata(id), continuation.token);
    // A retry that could not take live input must leave its Claude background work running.
    if (offer?.retry && !pending && this.live.get(id)?.background) throw new Error("deferred");
    if (!offer || offer.retry) this.switchCodexServer(id, extras);
    const exiting = pending ? undefined : this.previousExit(id); if (exiting) await exiting;
    let metadata = this.metadata(id); if (this.quitting) throw new Error("busy");
    metadata = this.refreshCanvas(metadata);
    const rawRuntime = metadata.session.runtime;
    if (!validProvider(rawRuntime) || !takesTurns(metadata.owner)) throw new Error("session_unavailable");
    const runtime: Provider = rawRuntime;
    const reviewed = continuation && this.checkContinuation(metadata, continuation.token);
    const destination = reviewed?.connectionId, rebind = reviewed?.retry === false;
    if (continuationRetry) this.checkContinuationRetry(metadata, continuationRetry);
    if (continuation) {
      const canvas = this.admit(metadata.root, metadata.canvas, true);
      if (canvas) metadata = { ...metadata, canvas };
      const limit = destination ? this.limits.get(destination) : undefined;
      if (limit && limit.resetsAt > this.clock.now()) throw Object.assign(new Error("rate_limited"), { resetsAt: new Date(limit.resetsAt).toISOString() });
    }
    // command: one of the provider's table, which the thread draws; asIs: also an ACP server's unconfirmed one. Either
    // goes out as its own text. Agent messages and answers to a reply question are always sent as text.
    const plain = !!agent || !!extras.reply;
    const command = plain ? null : commandName(runtime, text), asIsName = plain ? null : command ?? passthroughName(text, this.passthroughOf(id, runtime)), asIs = !!asIsName;
    if ((continuation || continuationRetry) && asIs) throw new Error("bad_request");
    if (!plain) {
      checkCommand(runtime, text, anchors, extras.attachments?.length || attached ? 1 : 0, asIs);
      checkReview(runtime, text, this.statedModes.get(id), (extras.permissionMode !== undefined ? extras.permissionMode : metadata.permissionMode) ?? "default");
    }
    // A history that stopped taking writes is left behind once its process is gone (releaseFailed): the send starts a
    // new turn on a new entry, and is refused like any first write when the history still takes none.
    const existing = this.live.get(id);
    // A report turn opened meanwhile: the send waits behind it in the queue.
    if (pending && existing?.busy) throw new Error("behind");
    if (existing?.busy || (existing?.failedPersistence && !existing.exited)) throw new Error("busy");
    // The held process may have gone during the waits: a new one opens as for any send.
    const reused = !!pending && !!existing?.runner && !existing.closed && !existing.exited;
    // A closed runner is closing; previousExit waited for its process, so a new one opens.
    if (rebind && this.reservations.some(reservation => reservation.owner === id)) throw new Error("busy");
    const live: Live = (!rebind && existing?.runner && !existing.closed ? existing : undefined) ?? { turnId: "", busy: false, accepted: false, terminal: false, events: [], failedPersistence: false, exited: false, since: 0 };
    const turnId = randomUUID(), since = this.stops;
    if (rebind) live.pendingAcp = null;
    if (!reused) { takeTurn(live, turnId, since); this.live.set(id, live); this.changedOf(id); }
    // The mode is judged apart from the model: a send may change either alone.
    const chosen = { ...(extras.model || rebind ? choice(extras) : choice(metadata)), ...mode(extras.permissionMode !== undefined ? extras.permissionMode : metadata.permissionMode) };
    const admittedMode = metadata.permissionMode;
    let reserved = false, opening = false, input: Prepared | undefined, leased = false;
    try {
      // A picker change since the send was let in needs a new process: it waits in the queue.
      if (reused && !sameRun(live.run, chosen, extras)) throw new Error("deferred");
      const reusing = !!live.runner && (runtime === "codex" || reused);
      // A reused Claude process still holds its reservation (ownership.ts reserves again only for a Codex server).
      if (!reused) { this.reserve(id, rebind ? null : { runtime, configDir: metadata.session.configDir, sessionId: metadata.session.sessionId }, reusing); reserved = true; }
      // steerConsumed names no turn: a reused Codex server keeps the callback it opened with.
      const prepared = await this.prepare({ root: metadata.root, ...(metadata.canvas ? { canvas: metadata.canvas } : {}), ...(rebind ? { mode: "new" as const, runtime } : { mode: "send" as const }), text, anchors, ...(extras.attachments?.length ? { attachments: extras.attachments } : {}) }, rebind ? undefined : metadata, undefined, reusing);
      input = { ...prepared, ...chosen, ...(extras.fastTurn ? { fast: true as const } : {}), modeReported: (report, turnInit, previous, turn = turnId) => this.modeReported(id, live, turn, chosen.permissionMode ?? "default", report, turnInit, previous), steerConsumed: messageId => this.steerConsumed(id, messageId), ...this.runHooks(id, live, turnId, prepared) };
      if (continuation && (input.owner.connectionId !== destination || (rebind && input.sessionId !== undefined))) throw new Error("stale");
      live.provider = input.owner.provider;
      // A reused Claude process keeps the lease it opened with; this preparation's goes after acceptance.
      if (!reused) { if (input.quiet) live.quiet = input.quiet; else delete live.quiet; }
      if (reused && !sameLinkedSources(input.sources, live.sources)) throw new Error("deferred");
      // An idle Codex server keeps the directories it started with. Sources relinked while this send prepared: the server
      // closes and the send starts over, waiting for its exit (previousExit).
      if (!reused && runtime === "codex" && live.runner && !sameLinkedSources(input.sources, live.sources)) {
        live.closed = true; void live.runner.close();
        throw new Error("sources_changed");
      }
      if (reused) this.checkReused(id, live, pending); else this.checkSend(id, live);
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- a runner exit can set this while the send awaits
      if (live.exited) throw new Error("process_exited");
      if (!live.runner) { opening = true; leased = true; live.mcpGeneration = input.mcp?.generation(); live.runner = await this.openRunner(id, live, input, metadata.root); }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- a runner exit can set this while the runner opens
      if (live.exited) throw new Error("process_exited");
      if (rebind) {
        const { sessionId } = live.runner, { configDir } = input;
        // A new binding must not claim a session already held by another history, even if its runner is idle.
        if (this.store.list().some(entry => entry.session.runtime === runtime && entry.session.configDir === configDir && entry.session.sessionId === sessionId)) throw new Error("session_in_use");
        this.promote(id, input, sessionId);
      } else if (live.runner.sessionId !== metadata.session.sessionId) throw new Error("session_unavailable");
      if (reused && !sameLinkedSources(input.sources, live.sources)) throw new Error("deferred");
      if (reused) this.checkReused(id, live, pending); else this.checkSend(id, live);
      input.recheck?.();
      metadata = this.refreshCanvas(this.metadata(id));
      const previousSession = metadata.session.sessionId;
      // The same account signed in again under a new connection; judgeConnection already proved account, profile and session.
      const owner = input.owner;
      const rebound = metadata.owner.kind === "doan" && metadata.owner.connectionId !== owner.connectionId;
      if (continuation) this.checkContinuation(metadata, continuation.token);
      if (continuationRetry) {
        this.checkContinuationRetry(metadata, continuationRetry);
        if (owner.connectionId !== continuationRetry.connectionId) throw new Error("stale");
      }
      if (rebind) {
        const canvas = this.admit(metadata.root, metadata.canvas, true);
        const { claudeRunMode: _run, ...retained } = metadata;
        metadata = { ...retained, ...(canvas ? { canvas } : {}), owner, session: { ...metadata.session, sessionId: live.runner.sessionId, configDir: input.configDir, cwd: input.cwd } };
      } else if (rebound) metadata = { ...metadata, owner, session: metadata.session };
      // The files may have moved while the runner was prepared and opened; the prompt and history use this check.
      const attachments = attached ? attached.recheck() : extras.attachments ?? [];
      if (agent && attachments.length) {
        // Queued references can outlive a source mapping; normal file identity checks do not preserve that access scope.
        const roots = [metadata.root, ...(this.queueOptions.sources?.(metadata.root) ?? input.sources ?? []).map(source => source.path)].map(resolved);
        if (!attachmentsWithinRoots(roots, attachments.map(item => resolved(item.path)))) throw new Error("file_outside_project");
      }

      // Home's paragraph only while the conversation has no canvas: one an earlier build promoted works on its canvas.
      const link = agent ? originLink(agent.origin) : undefined, chain = link?.chain ?? [];
      const guidance = handoffGuidanceFor(metadata, { ...chosen, step: chain.length, control: live.controlled === true }), guided = guidance === "person";
      const reviewedContext = (continuation ?? continuationRetry)?.context;
      const prompt = agent ? handoffPrompt(text, metadata, agent.origin.canvas, { via: link!.via, handoff: guidance === "received", anchors, attachments })
        : asIs ? text : turnPrompt(anchors, text, metadata, { home: metadata.fromHome === true && !metadata.canvas, attachments, ...(guidance ? { handoff: guidance } : {}), ...(reviewedContext !== undefined ? { previousConversation: reviewedContext } : {}) });
      if (prompt === null) throw new Error("bad_request");
      // The choice is written before the turn's events: a failed append then leaves only a saved choice.
      // An entry without seenSeq has had all of its history seen; from now on its ends count.
      const seenSeq = metadata.seenSeq ?? this.store.read(id).at(-1)?.seq ?? 0;
      const { model: _model, effort: _effort, fast: _fast, permissionMode: _mode, ...rest } = metadata;
      // A picker change stored while this send was prepared is the later pick, so it stays for the next turn.
      const stored = metadata.permissionMode !== admittedMode ? mode(metadata.permissionMode) : mode(chosen.permissionMode);
      const fast = fastOf(extras.fast !== undefined || rebind ? extras : metadata);
      // A conversation a command started is named by its first message that is not one; an agent's message never names it.
      const title = !asIs && !agent && !metadata.title ? messageLine(requestTitleText(text), anchors) : metadata.title;
      const updated: ConversationMetadata = { ...rest, title, ...choice(chosen), ...fast, ...stored, seenSeq };
      const message: EventPayload = { type: "user.message", text, anchors, ...(attachments.length ? { attachments } : {}), ...(agent ? { origin: agent.origin } : {}) };
      // A send cancelled meanwhile (a Stop, a sign-out, a deletion of its source) is not accepted (POSTMORTEM 2026-10-27).
      if (agent?.source) this.checkMessageSource(agent.origin.conversationId, agent.source);
      // Settled meanwhile (a Skip, another window's answer): this answer is not sent.
      if (extras.reply && !this.replyQuestion(id, extras.reply.requestId)) throw new Error("stale");
      if (reused) { this.checkReused(id, live, pending); takeTurn(live, turnId, since); this.reusing.delete(id); this.changedOf(id); }
      live.turnPermission = chosen.permissionMode ?? "default";
      attached?.sent();
      const entries = () => this.store.list().map(m => m.conversationId === id ? updated : m);
      if (!rebind && (rebound || title !== metadata.title || chosen.model !== metadata.model || chosen.effort !== metadata.effort || fast.fast !== metadata.fast || stored.permissionMode !== metadata.permissionMode || seenSeq !== metadata.seenSeq))
        this.store.save(entries());
      // One write: a turn.started refused by validation, the size limit or a failed open or read must not leave the
      // message, which would read as a turn that runs. A short write is not rolled back (no journal here).
      // The answer's settlement goes in the same write, checked and saved with the turn it starts, then delivered.
      const begun: EventPayload = { type: "turn.started", ...(rebind ? { continuation: true } : continuation || continuationRetry ? { continuationRetry: true } : {}),
        ...(continuation ? { reviewedContext: continuation.context } : {}) };
      const saved = rebind ? this.store.acceptChange({ kind: "continue", id, from: previousSession, to: updated.session.sessionId }, entries(), [{ id, turn: turnId, body: message }, { id, turn: turnId, body: begun }])
        : extras.reply ? this.store.appendTurns(id, [{ turnId: extras.reply.turnId, body: extras.reply.resolved }, { turnId, body: message }, { turnId, body: begun }])
        : this.store.appendAll(id, turnId, [message, begun]);
      if (continuation) this.continuations.delete(id);
      if (rebind) {
        this.statedModes.delete(id);
        this.taskSets.delete(id);
        if (live.pendingAcp) this.acpLists.set(id, live.pendingAcp); else this.acpLists.delete(id);
        delete live.pendingAcp;
      }
      for (const event of saved) this.deliver(event);
      if (agent) this.receivedTurn(id, turnId);
      if (held) this.drafts.release(held);
      this.changedOf(id); live.accepted = true; live.turnOf = turnOf(updated); this.suggestions.delete(id); this.noteTranscript(live, input, live.runner.sessionId); this.noteCommand(id, live, command, asIsName);
      if (reused) live.quiet?.(false);
      this.noteMode(live, runtime, command, chosen.permissionMode ?? "default");
      // The previous turn's handoff was resolved before this send went on (handoffWait).
      if (metadata.owner.kind === "doan") this.handoffTurns.set(id, { root: metadata.root, turnId: live.turnId, snapshot: this.snapshot(metadata.root), chain, requests: [], guided, edits: new Set(), waiters: [] });
      this.watchDrawn(id, live.turnId, metadata.root);
      for (const event of live.events.splice(0)) this.receive(id, event);
      // A reused Codex server keeps the lease it opened with; this preparation's lease covered only the checks.
      if (!leased) freeLease(input);
      // A new server read the profile as it opened; only a reused one may hold servers from before a change.
      const generation = input.mcp?.generation();
      // A Claude process reads its servers only at its start; a changed generation never reaches a reused one (openInput).
      const reloadMcp = runtime === "codex" && !opening && generation !== undefined && generation !== live.mcpGeneration;
      if (reloadMcp) live.mcpGeneration = generation;
      const turnChoice: TurnChoice = { ...chosen, permissionMode: chosen.permissionMode ?? "default", ...(!chosen.effort && extras.defaultEffort ? { effort: extras.defaultEffort } : {}), ...(extras.fastTurn ? { fast: true as const } : {}), ...(reloadMcp ? { reloadMcp: true as const } : {}) };
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- a runner event can end the turn while the send awaits
      if (!live.terminal) this.sendTurn(id, live, live.runner, prompt, attachments.length ? attachments : undefined, turnChoice);
    } catch (error) {
      // A send let into the open process changed nothing until acceptance: the done turn and its line stay as they were.
      const began = live.turnId === turnId;
      if (began) live.busy = false;
      if (reserved && (opening ? unspawned(live) : !live.runner)) this.reservations = releaseReservation(this.reservations, id, "not_spawned");
      if (!leased) freeLease(input);
      // Messages queued behind a send that never ran have nothing left to follow; a queue's own send hands them back.
      // A send the person stopped hands them back as stopped.
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the send awaits
      if (reason(error) !== "deferred" && reason(error) !== "behind" && reason(error) !== "sources_changed" && !this.working(id)) this.giveBack(id, live.cancelled || pending?.cancelled ? "interrupted" : reason(error));
      this.changedOf(id);
      // Closed, as switchCodexServer does: the next send waits for its exit instead of reusing it.
      if (opening && !this.closeRemovalRunner(live)) { live.closed = true; void live.runner?.close(); }
      delete live.pendingAcp;
      throw error;
    }
  }
  // A Codex server's fence holds only its mechanism's modes (Full access in the outer sandbox-exec, the rest on Doan's
  // profiles), so a send needing the other closes the idle server, waits for it and opens a new one on the thread.
  private switchCodexServer(id: string, extras: SendExtras): void {
    const live = this.live.get(id), metadata = this.store.list().find(m => m.conversationId === id);
    if (!live?.runner || live.busy || live.closed || metadata?.session.runtime !== "codex") return;
    const next = extras.permissionMode !== undefined ? extras.permissionMode : metadata.permissionMode;
    if (sameLinkedSources(live.sources, this.queueOptions.sources?.(metadata.root)) && !codexRestart(live.runner.mechanism, next ?? "default")) return;
    live.closed = true; void live.runner.close();
  }
  // A finished turn's process may still be exiting, and its reservation keeps a second process off the session until
  // its group is gone. The send waits for that instead of refusing; every check in send runs again afterwards.
  private previousExit(id: string): Promise<void> | undefined {
    const live = this.live.get(id), metadata = this.store.list().find(m => m.conversationId === id);
    // A turn whose history stopped taking writes is still busy while its closed run's group exits; the send waits for it.
    if (!metadata || (live?.busy && !live.failedPersistence) || this.quitting || !this.reservations.some(r => r.owner === id)) return;
    // A Codex server is reused between turns; a closed one, or one closed because its history stopped taking writes, is
    // closing.
    if (metadata.session.runtime === "codex" && live?.runner && !live.closed && !live.failedPersistence) return;
    if (this.waits.has(id)) throw new Error("busy");
    // A finished Claude turn's process may go on past this wait with its suggestion or background work, so the runner ends
    // it (endAfterTurn); the reservation is still released only once the group is gone (POSTMORTEM 2026-10-28).
    this.endAfterTurn(id);
    return this.exitOf(id, live);
  }
  private async exitOf(id: string, live: Live | undefined): Promise<void> {
    let wake!: () => void;
    const woken = new Promise<void>(resolve => { wake = resolve; });
    const wait = { wake, cancelled: false, ...(live?.provider ? { provider: live.provider } : {}) };
    this.waits.set(id, wait); this.changedOf(id);
    const timer = setTimeout(wake, this.exitWaitMs);
    try { await woken; } finally { clearTimeout(timer); this.waits.delete(id); this.changedOf(id); }
    // Refused here, before send replaces the live entry: a replaced entry no longer matches the old process's exit
    // callback, which would then never release the reservation.
    if (wait.cancelled || this.reservations.some(r => r.owner === id)) throw Object.assign(new Error("busy"), { exiting: !wait.cancelled });
  }
  // A send of a conversation whose turn asked for a handoff waits until it is resolved: the person's queued messages
  // keep their place, and the send then goes to this conversation as any other.
  private handoffWait(id: string): Promise<void> | undefined {
    const turn = this.handoffTurns.get(id);
    return turn && this.handoffPending(turn) ? this.awaitJudged(id, turn.waiters) : undefined;
  }
  // A Stop or a sign-out of its provider refuses the waiting send as busy (cancelWait).
  private awaitJudged(id: string, waiters: (() => void)[]): Promise<void> {
    if (this.judging.has(id)) throw new Error("busy");
    const provider = this.live.get(id)?.provider;
    return new Promise<void>(resolve => {
      const entry = { wake: resolve, cancelled: false, ...(provider ? { provider } : {}) };
      this.judging.set(id, entry); this.changedOf(id);
      waiters.push(resolve);
    }).then(() => {
      const entry = this.judging.get(id); this.judging.delete(id); this.changedOf(id);
      if (entry?.cancelled) throw new Error("busy");
    });
  }
  private cancelWait(id: string): void {
    const wait = this.waits.get(id); if (wait) { wait.cancelled = true; wait.wake(); }
    const judging = this.judging.get(id); if (judging) { judging.cancelled = true; judging.wake(); }
    const reusing = this.reusing.get(id); if (reusing) reusing.cancelled = true;
  }
  // A start's Fast for its run (Prepared.fast): chosen, a doan run, and this run's list says the model takes it now.
  private runFast(on: boolean, root: string, input: Prepared, model: string | undefined): { fast?: true } {
    return on && this.queueOptions.fast?.(root, input.runtime, model) === true ? { fast: true } : {};
  }
  // The lease goes when this runner's group is gone, or at once if nothing spawned.
  private async openRunner(id: string, live: Live, input: Prepared, root: string): Promise<Runner> {
    let spawned = false;
    // A fenced Claude turn opened only the pasted files it started with (Codex opens the whole store, ACP has no steer).
    if (input.runtime === "claude" && input.fence) live.pastedStore = `${input.fence.paths.userData}/attachments/`; else delete live.pastedStore;
    if (input.sources?.length) live.sources = input.sources; else delete live.sources;
    live.cwd = input.cwd;
    live.turnPermission = input.permissionMode ?? "default";
    live.run = { ...choice(input), fast: input.fast === true, permissionMode: input.permissionMode ?? "default" };
    if (input.mcp) live.mcp = input.mcp; else delete live.mcp;
    const runnerId = randomUUID();
    // One credential for the runner's life; each call acts for the runner's turn then in progress. Without the control socket the runner goes on without the tools.
    const control = this.control ? this.issueControl(this.control, { root, conversationId: id, runnerId, provider: input.runtime }, () => {
      try { input.recheck?.(); } catch { return null; }
      const ended = this.live.get(id) !== live || this.quitting || !!live.closed || live.exited || !!live.failedPersistence || live.terminal || this.stopped(live) || !!live.stopping;
      return controlTurn({ turnId: live.turnId, permissionMode: live.turnPermission ?? "default", accepted: live.accepted, busy: live.busy, started: live.started === true, ended });
    }) : undefined;
    if (control) live.controlled = true; else delete live.controlled;
    const release = () => { this.control?.revokeRunner(runnerId); freeLease(input); };
    try {
      return await this.open({ ...input, ...(control ? { control: () => control } : {}), turnStarted: () => { if (this.live.get(id) === live) live.started = true; }, env: { ...input.env, DOAN_CONVERSATION_ID: id } }, event => { if (this.live.get(id) === live) this.receive(id, event); }, () => { release(); if (this.live.get(id) === live) this.exited(id); }, stop => {
        spawned = true; live.cleanup = stop;
        if (!this.closeRemovalRunner(live) && (this.quitting || this.stopped(live))) void stop();
      });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the spawn callback sets this while the runner opens
    } catch (error) { if (!spawned) release(); throw error; }
  }
  private issueControl(control: ConversationControl, runner: ControlRunner, turn: () => ControlTurn | null): ControlMcpServer | undefined {
    try { return control.issue(runner, turn); } catch (error) { console.error("doan: app control not issued", error); return undefined; }
  }
  // A canvas-form doan_start_conversation (handoff) or doan_send_message (send) of the caller's turn: null when it was
  // taken and written as handoff.requested, and the request then owns content's file references; on a refusal the
  // caller still owns them.
  requestCanvas(id: string, turnId: string, request: { root: string; path: string; text: string; via: HandoffVia; content?: HandoffContent }): "caller_expired" | HandoffRefusal | null {
    const live = this.live.get(id);
    if (!live || live.turnId !== turnId || !live.accepted || !live.busy || live.terminal || live.closed || live.stopping || live.failedPersistence || this.quitting || this.stopped(live)) return "caller_expired";
    const refused = this.take(id, request, request.via, request.content);
    return refused === "not_app_conversation" ? "caller_expired" : refused;
  }
  // Reserves a new project conversation under the source turn's shared agent-message budget; a canvas start goes
  // through requestCanvas.
  controlStart(id: string, turnId: string, request: { root: string; mode: "newDesign"; text: string }): (content?: AgentMessageContent) => Promise<{ conversationId: string }> {
    const fixed = structuredClone(request);
    if ((fixed.mode as string) !== "newDesign") throw new Error("bad_request");
    if (!fixed.text.trim()) throw new Error("bad_request");
    const source = this.acceptControlSource(id, turnId, { root: fixed.root, key: `@project:new:${fixed.root}` }, "handoff"), runtime = source.metadata.session.runtime;
    if (!validProvider(runtime)) throw new Error("session_unavailable");
    return async (content) => {
      source.checkSource();
      if (content && (content.anchors.length > LIMITS.anchors || !content.anchors.every(validAnchor))) throw new Error("bad_request");
      const choices = { runtime, ...choice(source.metadata), ...fastOf(source.metadata), ...mode(source.metadata.permissionMode) };
      return this.start({ ...fixed, ...choices, anchors: content?.anchors ?? [] }, content?.files, { origin: source.origin, handoffText: fixed.text, checkSource: source.checkSource });
    };
  }

  // Explicit sends keep the inspected session identity and use the recipient's existing agent queue/send rules.
  controlSend(id: string, turnId: string, root: string, targetId: string, text: string): (content?: AgentMessageContent) => Promise<{ conversationId: string; queued: boolean }> {
    const target = this.metadata(targetId);
    if (target.root !== root) throw new Error("conversation_not_found");
    if (target.owner.kind !== "doan" || this.connectionOf(target.owner) === undefined) throw new Error("session_unavailable");
    this.admit(root, target.canvas);
    if (!text.trim()) throw new Error("bad_request");
    const source = this.acceptControlSource(id, turnId, { root, ...(target.canvas ? { canvas: target.canvas } : {}), key: target.canvas?.path ?? `@project:${targetId}` }, "send", targetId);
    const identity = (row: ConversationMetadata) => JSON.stringify([row.root, row.canvas ?? null, row.owner, row.session]);
    const expected = identity(target);
    const checkSource = () => {
      source.checkSource();
      if (identity(this.metadata(targetId)) !== expected) throw new Error("state_changed");
      this.admit(root, target.canvas);
    };
    return async (content) => { checkSource(); if (content && (content.anchors.length > LIMITS.anchors || !content.anchors.every(validAnchor))) throw new Error("bad_request");
      return { conversationId: targetId, queued: await this.deliverMessage(targetId, source.origin, text, { checkSource }, content) }; };
  }

  // Fixed turn provenance survives ordinary completion but never a Stop, provider replacement or removed source.
  private acceptControlSource(id: string, turnId: string, target: { root: string; canvas?: Canvas; key: string }, via: HandoffVia, targetId?: string) {
    const metadata = this.metadata(id), live = this.live.get(id);
    if (!live || live.turnId !== turnId || !live.accepted || !live.busy || live.terminal || live.closed || live.stopping || live.failedPersistence || this.quitting || this.stopped(live)) throw new Error("caller_expired");
    const turn = this.handoffTurns.get(id), path = target.key;
    let budget = this.controlMessageBudgets.get(id);
    if (!budget || budget.turnId !== turnId) {
      const first = turn?.turnId === turnId ? undefined : this.store.read(id).find(event => event.turnId === turnId && event.type === "user.message");
      const chain = turn?.turnId === turnId ? turn.chain : first?.type === "user.message" && first.origin ? originLink(first.origin).chain : [];
      budget = { turnId, chain: [...chain], targets: new Set(), ended: "pending" }; this.controlMessageBudgets.set(id, budget);
      if (turn?.turnId === turnId) turn.controlTargets = budget.targets;
    }
    const requested = [...(turn?.turnId === turnId ? turn.requests.map(request => request.path) : []), ...budget.targets];
    const refusal = handoffEligibility({ root: target.root, path }, { root: metadata.root, running: true, ...(metadata.canvas ? { canvas: metadata.canvas } : {}),
      permissionMode: live.turnPermission ?? "default", step: budget.chain.length, requested });
    if (refusal) throw new Error(refusal);
    if (target.canvas && metadata.canvas && sameCanvas(target.canvas, metadata.canvas)) throw new Error("same_canvas");
    if (!validProvider(metadata.session.runtime)) throw new Error("session_unavailable");
    const origin = nextOrigin({ conversationId: id, ...(metadata.canvas ? { canvas: metadata.canvas } : {}), provider: metadata.session.runtime }, budget.chain, via);
    if (targetId !== undefined && origin.chain?.includes(targetId)) throw new Error("chain_return");
    budget.targets.add(path);
    const proof = budget, owner = { ...(live.provider ? { provider: live.provider } : {}), since: live.since };
    return { metadata: structuredClone(metadata), origin,
      checkSource: () => {
        if (proof.ended !== "done" || this.quitting || this.stopped(owner) || !this.store.list().some(row => row.conversationId === id && row.root === metadata.root)) throw new Error("handoff_cancelled");
      } };
  }

  // Pending request proofs are settled only after their source event was persisted successfully.
  private endControlSource(id: string, turnId: string, done: boolean): void {
    const budget = this.controlMessageBudgets.get(id);
    if (budget?.turnId === turnId) { budget.ended = done ? "done" : "stopped"; this.controlMessageBudgets.delete(id); }
  }

  // Both agent start paths recheck their own admitted source before an awaited start can publish a conversation.
  private checkStartSource(source: AgentStart): void {
    if ("checkSource" in source) source.checkSource();
    else this.checkHandoffSource(source.origin.conversationId, source.turnId, source.path);
  }
  // Agent sends validate the fixed control proof or the existing deferred canvas-handoff request.
  private checkMessageSource(id: string, source: AgentMessageSource): void {
    if ("checkSource" in source) source.checkSource(); else this.checkHandoffSource(id, source.turnId, source.path);
  }
  // A report turn has no handoff turn of its own, so it is not running here.
  private take(id: string, request: { root: string; path: string; text: string }, via: HandoffVia, content?: HandoffContent): "not_app_conversation" | HandoffRefusal | null {
    const m = this.store.list().find(e => e.conversationId === id); if (!m) return "not_app_conversation";
    const live = this.live.get(id), turn = this.handoffTurns.get(id);
    const running = !!live && !!turn && turn.turnId === live.turnId && live.accepted && live.busy && !live.terminal &&
      !live.closed && !live.failedPersistence && !this.quitting;
    const refused = handoffEligibility(request, { root: m.root, ...(m.canvas ? { canvas: m.canvas } : {}), permissionMode: live?.turnPermission ?? "default",
      running, step: turn?.chain.length ?? 0, requested: [...(turn?.requests.map(r => r.path) ?? []), ...(turn?.controlTargets ?? [])] });
    if (refused === "chain_one" || refused === "chain_limit") this.recordChainRefusal(id, live!.turnId, turn!, request, via, refused);
    if (refused) return refused;
    if (blankMessage(request.text)) throw new Error("bad_request");
    const text = request.text.trim();
    this.append(id, live!.turnId, { type: "handoff.requested", canvas: { path: request.path }, text, via });
    turn!.requests.push({ path: request.path, text, via, state: "taken", ...(content ? { content } : {}) });
    return null;
  }
  receive(id: string, event: EventPayload): void {
    const live = this.live.get(id); if (!live || live.failedPersistence || live.terminal) return;
    if (!live.accepted) { live.events.push(event); return; }
    try {
      // A turned-off Fast is saved before its event: a failed index write then takes this persistence-failure path with
      // no notice saying Fast went off, and a failed append leaves Fast off without one.
      if (event.type === "fast.unused" && event.turnedOff) this.turnFastOff(id);
      // The agent may have taken a steered message without reporting it, so its end waits for the group to go and the
      // transcript to be read. While an end is held, a later one (a Stop's) adds nothing.
      if (live.held && (event.type === "turn.done" || event.type === "turn.failed" || event.type === "interrupted")) return;
      if (event.type === "turn.done" && live.movedTo) event = this.followSession(id, live, live.movedTo);
      if (event.type === "turn.done" || event.type === "turn.failed" || event.type === "interrupted") { delete live.movedTo; this.settleMode(id, live, event.type === "turn.done"); }
      // Copilot's /compact says so only in its answer's text, the one sign over ACP.
      if (event.type === "message.done" && live.command === "compact" && live.turnOf?.provider === "copilot" && copilotCompacted(event.text)) this.boundary(id, "compacted");
      if ((event.type === "turn.done" || event.type === "turn.failed" || event.type === "interrupted") && this.holdsEnd(id, live)) {
        live.held = { event, timer: setTimeout(() => this.writeHeld(id, live, false), HELD_END_MS) }; live.held.timer.unref();
        return;
      }
      if (event.type === "interrupted") { event = interruptRecord(event, live.stoppedBy?.turnId === live.turnId ? live.stoppedBy.by : undefined); delete live.stoppedBy; }
      if (event.type === "activity" && event.path && event.summary === event.path) {
        // A provider may report a path relative to its folder (`../mobile/a.css`) or with `..` in it; only the label reads it resolved.
        const reached = isAbsolute(event.path) ? normalize(event.path) : live.cwd ? resolve(live.cwd, event.path) : event.path;
        const label = sourceLabel(reached, live.sources ?? []);
        if (label !== reached) event = { ...event, summary: label };
      }
      const saved = this.append(id, live.turnId, event);
      const handoffTurn = this.handoffTurns.get(id);
      if (event.type === "activity" && event.kind === "edit" && event.path && handoffTurn?.turnId === live.turnId) handoffTurn.edits.add(event.path);
      if (event.type === "activity" && event.kind === "edit" && event.path) this.drewAt(live.turnId, event.path);
      if (event.type === "permission.request" || event.type === "question.request") (live.asking ??= new Set()).add(askingKey(event));
      else if (event.type === "permission.resolved" || event.type === "question.resolved") live.asking?.delete(askingKey(event));
      if (event.type === "turn.done" || event.type === "turn.failed" || event.type === "interrupted") { this.endControlSource(id, live.turnId, event.type === "turn.done"); this.control?.turnEnded(id, live.turnId, event.type !== "turn.done"); live.terminal = true; live.busy = false; live.done = event.type === "turn.done"; live.endedAt = Date.now(); delete live.asking; delete live.stage; delete live.stopping; this.endWork(id); this.dropSteers(id); this.ended(id, live, saved); }
    } catch (error) {
      live.failedPersistence = true; this.endControlSource(id, live.turnId, false); this.control?.turnEnded(id, live.turnId, true); delete live.stage; console.error("doan: conversation event persistence failed", error); void live.runner?.close();
      // Its end is never recorded, yet its turn/start may have told the thread its mode: the thread's mode is unknown
      // until an ordinary turn in the picker's mode ends done (checkReview).
      if (live.statedMode !== undefined) { delete live.statedMode; this.statedModes.delete(id); }
      this.endWork(id);
      this.dropSteers(id);
      // Its turn never ends, so it must not hand off.
      this.dropHandoff(id);
      this.dropDrawn(id);
      // No event says so, but the list's working and, once the process is gone, the phase change.
      this.changedOf(id);
      // A write after the process was gone (the exit's own turn.failed) leaves nothing to wait for.
      this.releaseFailed(id, live);
    }
  }
  // A history that stopped taking writes saves no terminal event; once the process is gone the turn ends as a failed turn
  // would. Reached from the exit callback too, so a hand-back that throws is only logged.
  private releaseFailed(id: string, live: Live): void {
    if (!live.failedPersistence || !live.exited) return;
    live.busy = false;
    try { this.giveBack(id, "turn_failed"); } catch (error) { console.error("doan: queued messages could not be handed back", error); }
    this.changedOf(id);
  }
  // A reason that holds on turned the turn's Fast off: the conversation's choice goes too, so later turns, a queue
  // flushed after this one included, run without it. A failed write throws to receive; the event's append announces the list.
  private turnFastOff(id: string): void {
    const entries = this.store.list(), m = entries.find(e => e.conversationId === id); if (!m?.fast) return;
    const { fast: _fast, ...rest } = m;
    this.store.save(entries.map(e => e === m ? rest : e));
  }
  // Each conversation's current turn for `doan work update` (conversationWork.ts), from acceptance to its end; a send
  // being prepared is not running, so a previous turn's late update is dropped.
  liveTurns(): ReadonlyMap<string, LiveTurn> {
    const turns = new Map<string, LiveTurn>();
    for (const [id, live] of this.live) {
      if (!live.turnOf) continue;
      turns.set(id, { ...live.turnOf, turnId: live.turnId, running: !this.quitting && live.accepted && live.busy && !live.terminal && !live.closed && !live.failedPersistence });
    }
    return turns;
  }
  // Starts main has not accepted yet on this root's canvases, which Move to Trash's busy check (canvasTrash.ts trashBusy)
  // reads beside the list, since the index names a conversation only from acceptance.
  startingCanvases(root: string): Canvas[] {
    const canvases: Canvas[] = [];
    for (const live of this.live.values()) if (this.preparing(live) && live.starting?.root === root && live.starting.canvas) canvases.push(live.starting.canvas);
    return canvases;
  }
  // The menu removes project conversations only. A first send is invisible to the index until acceptance.
  projectRemovalBusy(roots: readonly string[]): boolean {
    for (const [id, live] of this.live) {
      if (live.starting && !live.starting.canvas && roots.includes(live.starting.root) && this.preparing(live)) return true;
      if (live.removalStop && roots.includes(live.removalStop.root) && this.removalStopping(id, live)) return true;
    }
    return this.store.list().some(m => !m.canvas && roots.includes(m.root) && this.working(m.conversationId));
  }
  private removalStopping(id: string, live: Live): boolean {
    const stop = live.removalStop;
    return !!stop && stop.turnId === live.turnId && !live.exited && (stop.interrupt === "pending" || this.reservations.some(r => r.owner === id));
  }
  // A provider can register its process before its handshake yields a Runner. The removal owns one
  // close across registration, the interrupted send's unwind and any retry while that group exits.
  private closeRemovalRunner(live: Live): boolean {
    const attempt = live.removalStop;
    if (!attempt || attempt.turnId !== live.turnId) return false;
    if (attempt.close || live.exited) return true;
    const runner = live.runner;
    // The person's Stop: open tasks are recorded stopped.
    const close = runner ? () => runner.close(true) : live.cleanup;
    if (close) {
      live.closed = true;
      attempt.close = "pending";
      void Promise.resolve().then(close).then(() => { attempt.close = "done"; }, () => { attempt.close = "failed"; });
    }
    return true;
  }
  // A Stop acknowledgement may precede the native turn/start reply and the group's exit.
  // End the project target's runner so even a reusable Codex server must confirm exit before removal.
  async interruptProjectTurn(id: string, turnId: string): Promise<void> {
    const live = this.live.get(id), m = this.metadata(id);
    if (!live || !turnId || live.turnId !== turnId) throw new Error("turn_changed");
    // Only a project conversation's turn: a canvas conversation (an earlier build's promoted one included) is not removed.
    if (m.canvas) throw new Error("turn_changed");
    if (!this.working(id) && !this.removalStopping(id, live)) return;
    // A handoff waiting for its judgement or its start would start a conversation in the root being removed: it is
    // cancelled as a deletion cancels it. A running turn's requests are cancelled by its interrupted end below.
    const turn = this.handoffTurns.get(id);
    if (turn && this.handoffPending(turn)) this.cancelHandoff(id, turn);
    const stop: NonNullable<Live["removalStop"]> = live.removalStop?.turnId === turnId ? live.removalStop : { turnId, root: m.root };
    live.removalStop = stop;
    const failed = () => stop.interrupt === "failed" || stop.close === "failed";
    // Record the person's interruption before closing the runner: close alone may deliver an appQuit event.
    if (!stop.interrupt || stop.interrupt === "failed") {
      stop.interrupt = "pending";
      void this.interrupt(id, turnId, true).then(() => { stop.interrupt = "done"; }, () => { stop.interrupt = "failed"; });
    }
    if (stop.close === "failed") delete stop.close;
    this.closeRemovalRunner(live);
    // The acknowledgement and process callback are independent. A timeout keeps the same attempt for
    // Retry, which observes its progress without interrupting that turn twice.
    const until = performance.now() + this.exitWaitMs;
    for (;;) {
      if (failed()) throw new Error("stop_failed");
      const current = this.live.get(id);
      // Exit deletes a still-preparing live entry. Only its replacement owns a different turn.
      if (current && (current !== live || current.turnId !== turnId)) throw new Error("turn_changed");
      if (stop.interrupt === "done" && stop.close !== "pending" && !this.removalStopping(id, live) && !this.working(id)) return;
      const left = until - performance.now();
      if (left <= 0) throw new Error("stop_pending");
      await new Promise<void>(resolve => setTimeout(resolve, Math.min(100, left)));
    }
  }
  // Roots with an unaccepted start or send, or a send waiting on its previous turn: running for the person, so `doan
  // remove` (cliRemove.ts) refuses for them as restartHolds holds the restart (POSTMORTEM 2026-11-17).
  pendingRoots(): ReadonlySet<string> {
    const roots = new Set<string>(), indexed = new Map(this.store.list().map(m => [m.conversationId, m.root]));
    for (const [id, live] of this.live) {
      const root = live.starting?.root ?? indexed.get(id);
      if (this.preparing(live) && root !== undefined) roots.add(root);
    }
    for (const id of [...this.waits.keys(), ...this.judging.keys(), ...this.reusing.keys()]) { const root = indexed.get(id); if (root !== undefined) roots.add(root); }
    return roots;
  }
  private preparing(live: Live): boolean { return live.busy && !live.accepted && !live.terminal && !live.closed && !live.failedPersistence; }
  // What holds Restart to Update back: running turns as liveTurns counts them and the requests they wait on, from memory
  // since main asks on every event. Only a turn still open counts its requests (a failed history leaves `asking` set).
  restartHolds(): { liveTurns: number; pendingAnswers: number } {
    let liveTurns = 0, pendingAnswers = 0;
    for (const live of this.live.values()) {
      if (live.terminal || live.closed || live.failedPersistence) continue;
      // A send or start before acceptance counts too: the composer shows it running, and a quit stops it.
      if (!this.quitting && live.busy) liveTurns++;
      pendingAnswers += live.asking?.size ?? 0;
    }
    // A send waiting for its previous turn's handoffs or process is in flight as well.
    if (!this.quitting) liveTurns += this.waits.size + this.judging.size + this.reusing.size;
    return { liveTurns, pendingAnswers };
  }
  private endWork(id: string): void {
    try { this.workEnded(id); } catch (error) { console.error("doan: conversation work cleanup failed", error); }
  }
  // Reads the full thread for the renderer and the reviewed session's history for its own app-control caller.
  read(id: string, caller?: string) {
    const metadata = this.metadata(id), stored = this.store.read(id);
    const share = id === caller ? continuationHistory(stored) : undefined;
    const events = share ? continuedEvents(stored, share) : stored, state = foldConversation(events, id, !this.ran(id));
    const pendingPermission = [...events].reverse().find(e => e.type === "permission.request" && state.permissions[e.requestId] === "pending");
    // The running turn's last stage, so a renderer that reads again need not wait for the next one; absent otherwise.
    const live = this.live.get(id), stage = live && this.staging(id, live) ? live.stage : undefined;
    // commands: the command boundaries, which the record alone does not draw (commandTurns.ts).
    const runtime = metadata.session.runtime;
    const runs = this.commandRuns.get(id), turns = share && runs ? new Set(events.map(event => event.turnId)) : undefined;
    const commands = validProvider(runtime) ? commandTurns(runtime, events, runs && turns ? new Map([...runs].filter(([turn]) => turns.has(turn))) : runs) : { boundaries: [] };
    const tasks = this.taskSets.get(id) ?? { conversationId: id, rev: 0, tasks: [] };
    return { events, lastSeq: state.lastSeq, turn: state.turn, commands, ...(pendingPermission ? { pendingPermission } : {}), ...(stage ? { stage } : {}), tasks };
  }
  // A waiting reader's poll: null for a conversation the root does not list.
  lastSeq(root: string, id: string): number | null {
    return this.store.list().some(m => m.conversationId === id && m.root === root) ? this.store.lastSeq(id) : null;
  }
  // Lists project summaries, deriving the caller's own app-control row from its reviewed session.
  list(root: string, caller?: string): ConversationSummary[] {
    const entries = this.store.list(), ids = new Set(entries.map(m => m.conversationId));
    for (const id of this.summaries.keys()) if (!ids.has(id)) this.summaries.delete(id);
    return entries.filter(m => m.root === root).map(m => {
      const suggestion = this.suggestions.get(m.conversationId)?.text;
      const live = this.live.get(m.conversationId);
      const background = live?.background && !live.busy ? live.background : undefined, stopping = live?.stopping && live.busy;
      // queued counts the person's rows, as the renderer holds them; agent rows come as their own list.
      const rows = this.drafts.queued(m.conversationId), queued = personRows(rows).length, working = this.working(m.conversationId);
      const limit = this.limitOf(m), schedule = this.schedules.get(m.conversationId);
      // A scheduled reset sends every person's row first (flush of the person's rows only), so agent rows follow the last.
      let after = schedule ? personRows(rows).at(-1)?.itemId : undefined;
      const agentQueue = rows.flatMap(item => { if (!item.origin) { if (!schedule) after = item.itemId; return []; } return [agentRow(item, item.origin, !this.armedAgents.has(item.itemId), after)]; });
      const scheduledAt = schedule && !working && queued ? new Date(schedule.reset).toISOString() : undefined;
      const stoppingRemoval = !!live && this.removalStopping(m.conversationId, live);
      const state: Parameters<typeof conversationSummary>[2] = { live: this.ran(m.conversationId), queued, working: working || stoppingRemoval,
        ...((!m.canvas && working || stoppingRemoval) && live?.turnId ? { projectTurnId: live.turnId } : {}), returned: !!this.drafts.returned(m.conversationId), ...(suggestion ? { suggestion } : {}), ...(background ? { background } : {}), ...(stopping ? { stopping: true as const } : {}),
        ...(limit !== null ? { limitResetsAt: new Date(limit).toISOString() } : {}), ...(scheduledAt ? { scheduledAt } : {}), ...(agentQueue.length ? { agentQueue } : {}) };
      try {
        const version = this.store.historyVersion(m.conversationId), input = JSON.stringify([m, state]);
        const cached = this.summaries.get(m.conversationId), scoped = m.conversationId === caller;
        if (cached?.version === version && cached.input === input) {
          const summary = scoped ? cached.shared : cached.summary;
          if (summary) return structuredClone(summary);
        }
        const events = this.store.readRequired(m.conversationId);
        const summary = conversationSummary(m, { ok: true, events }, state);
        const share = scoped ? continuationHistory(events) : undefined;
        let shared = summary;
        if (share) {
          const visible = continuedEvents(events, share), first = visible.find(event => event.type === "user.message");
          const title = first?.type === "user.message" ? messageLine(requestTitleText(first.text), first.anchors) : "";
          shared = conversationSummary({ ...m, title }, { ok: true, events: visible }, state);
        }
        this.summaries.set(m.conversationId, { version, input, summary, seq: events.at(-1)?.seq ?? 0, ...(scoped ? { shared } : {}) });
        return structuredClone(scoped ? shared : summary);
      } catch {
        this.summaries.delete(m.conversationId);
        return conversationSummary(m.conversationId === caller ? { ...m, title: "" } : m, { ok: false }, state);
      }
    });
  }
  // Locate moved the project folder: its conversations list, read and resume under the new root. Background work stops
  // first, while the index still names the old root (stopBackground finds it by the stored root).
  relocate(from: string, to: string): void {
    this.stopBackgroundOf([from]);
    if (this.store.relocate(from, to)) this.changed(to);
  }
  // An entry without seenSeq has had its whole history seen, so a lower seq never makes it unseen.
  markSeen(id: string, seq: number): void {
    const m = this.metadata(id), last = this.store.read(id).at(-1)?.seq ?? 0;
    const next = clampSeen(seq, last, m.seenSeq ?? last);
    if (next === m.seenSeq) return;
    this.store.save(this.store.list().map(e => e.conversationId === id ? { ...e, seenSeq: next } : e));
    this.changed(m.root);
  }
  // Pins every cleanup-relevant state channel, including queue/draft edits that do not touch history.
  private controlState(metadata: ConversationMetadata, expectedVersion?: string): string {
    const version = this.store.historyVersion(metadata.conversationId);
    if (expectedVersion !== undefined && version !== expectedVersion) throw new Error("state_changed");
    const live = this.live.get(metadata.conversationId);
    return createHash("sha256").update(JSON.stringify([metadata, version, this.drafts.inspect(metadata.conversationId),
      live ? [live.turnId, live.accepted, live.busy, live.terminal, live.closed, live.exited, live.stopping, live.cancelled] : null,
      this.working(metadata.conversationId), this.schedules.get(metadata.conversationId)?.reset ?? null])).digest("hex");
  }
  // Returns non-consuming copies and the exact state against which a later cleanup is checked.
  inspectControl(id: string) {
    const metadata = this.metadata(id), draft = this.drafts.inspect(id);
    return { expectedState: this.controlState(metadata), queued: draft.queued, draft: draft.draft };
  }
  // Queue changes require the inspected conversation state and retain the existing per-provider send rules.
  async changeQueueInspected(root: string, id: string, itemId: string, expectedState: string, action: "cancel" | "send_now"): Promise<void> {
    const metadata = this.metadata(id);
    if (metadata.root !== root) throw new Error("conversation_not_found");
    if (this.controlState(metadata) !== expectedState) throw new Error("state_changed");
    if (action === "cancel") this.removeQueued(id, itemId); else await this.sendNow(id, itemId);
  }
  // Binds app-control snapshots to the current session so a new binding cannot resume an earlier view.
  controlReadScope(id: string): string {
    const { owner, session } = this.metadata(id);
    return JSON.stringify([id, session.sessionId, owner.kind === "doan" ? owner.connectionId : null]);
  }
  // Lists summaries and cleanup preconditions with the requesting session's read scope.
  controlList(root: string, caller?: string) {
    const summaries = this.list(root, caller), entries = new Map(this.store.list().filter(entry => entry.root === root).map(entry => [entry.conversationId, entry]));
    return summaries.map(summary => {
      const metadata = entries.get(summary.conversationId);
      try {
        const cached = this.summaries.get(summary.conversationId);
        return { ...summary, expectedState: metadata && cached ? this.controlState(metadata, cached.version) : null, inspectedSeq: cached?.seq ?? null };
      }
      catch { return { ...summary, expectedState: null, stateError: "unreadable" }; }
    });
  }
  // Deletes only inspected, unchanged, idle records in the requested root, preserving successful earlier items.
  deleteInspected(root: string, targets: readonly { conversationId: string; expectedState: string }[]) {
    return targets.map(target => {
      const result = (outcome: "deleted" | "changed" | "busy" | "missing" | "failed") => ({ conversationId: target.conversationId, outcome });
      try {
        const metadata = this.store.list().find(entry => entry.conversationId === target.conversationId && entry.root === root);
        if (!metadata) return result("missing");
        if (this.quitting || this.working(target.conversationId) || this.replyWaiting(target.conversationId, true)) return result("busy");
        if (this.controlState(metadata) !== target.expectedState) return result("changed");
        this.delete(target.conversationId); return result("deleted");
      } catch { return result("failed"); }
    });
  }
  // Start-draft inspection never replaces the person's current composer or consumes recovery state.
  inspectStartDraft(root: string, canvas?: Canvas) { return this.drafts.inspectStart(root, canvas); }
  // Mark all as read in one root: each conversation still showing an unread ending is marked up to that ending, or up to
  // `seq` (a retry's), so an ending that came later stays unread. Conversations gone or in another root are skipped;
  // those whose marker could not be saved come back with the seq to try again.
  markEndingsSeen(root: string, targets: readonly { conversationId: string; seq?: number }[]): { conversationId: string; seq?: number }[] {
    const failed: { conversationId: string; seq?: number }[] = [];
    let listed: ConversationSummary[] | undefined;
    for (const target of targets) {
      let seq = target.seq;
      try {
        if (this.store.list().find(m => m.conversationId === target.conversationId)?.root !== root) continue;
        if (seq === undefined) {
          listed ??= this.list(root);
          if (!listed.find(c => c.conversationId === target.conversationId)?.unseen) continue;
          seq = lastEndingSeq(this.store.read(target.conversationId));
        }
        this.markSeen(target.conversationId, seq);
      } catch {
        failed.push(seq === undefined ? { conversationId: target.conversationId } : { conversationId: target.conversationId, seq });
      }
    }
    return failed;
  }
  // The picker changed without a send: a running turn keeps its mode; the next send naming none and a later queue flush
  // use this one. A read-only conversation refuses it (sendTarget).
  setPermissionMode(id: string, permissionMode: PermissionModeId): void { this.storeMode(id, permissionMode); }
  // Returns the saved send choices for the bound session, or account defaults for a confirmed fresh session.
  sendTarget(id: string, continuationToken?: string): { root: string; provider: Provider; model?: string; effort?: string; fast?: true; freshSession?: true } {
    const m = this.metadata(id);
    if (!validProvider(m.session.runtime) || !takesTurns(m.owner)) throw new Error("session_unavailable");
    const binding = continuationToken !== undefined && !this.checkContinuation(m, continuationToken).retry
      ? { freshSession: true as const } : { ...choice(m), ...fastOf(m) };
    return { root: m.root, provider: m.session.runtime, ...binding };
  }
  answer(id: string, requestId: string, option: string): void { this.metadata(id); if (!this.live.get(id)?.runner?.answer(requestId, option)) throw new Error("stale"); }
  // The runner holding the question checks the answer against it; a runner without questions holds none. A question
  // answered by the next message (QuestionRequest.reply) outlives its turn: it is settled here, then its answer is sent.
  answerQuestion(id: string, requestId: string, answer: QuestionAnswerInput): Promise<void> | undefined {
    this.metadata(id); const result = this.live.get(id)?.runner?.answerQuestion?.(requestId, answer) ?? "stale";
    if (result === "ok") return undefined;
    const asked = result === "stale" ? this.replyQuestion(id, requestId) : undefined;
    if (!asked) throw new Error(result);
    const checked = questionAnswer(asked.questions, answer); if (!checked) throw new Error("bad_request");
    if (this.live.get(id)?.busy) throw new Error("busy");
    const resolved: EventPayload = { type: "question.resolved", requestId, outcome: checked.outcome, ...(checked.outcome === "answered" ? { answers: storedAnswers(asked.questions, checked) } : {}) };
    // An answer is settled only once its message is accepted (submit), so a refused send leaves it to answer again.
    if (checked.outcome === "answered") return this.send(id, replyText(asked.questions, checked), [], { reply: { requestId, turnId: asked.turnId, resolved } });
    this.append(id, asked.turnId, resolved);
    // The queue held for the question goes now, in its order (ended); after a restart no live entry is left to end.
    if (this.live.has(id)) this.queueAfterEnd(id);
    else if (this.drafts.queued(id).length && this.flushable(id)) {
      const live: Live = { turnId: "", busy: false, accepted: false, terminal: false, events: [], failedPersistence: false, exited: false, since: this.stops, holding: {} };
      this.live.set(id, live); this.flush(id, live);
    }
    return undefined;
  }
  // Read as after a restart: only a question whose turn ended done is still waiting, whatever process is left.
  private replyQuestion(id: string, requestId: string): { turnId: string; questions: Question[] } | undefined {
    const events = this.store.read(id), state = foldConversation(events, id, true);
    if (state.questions[requestId] !== "pending") return undefined;
    const asked = [...events].reverse().find(e => e.type === "question.request" && e.requestId === requestId && e.turnId === state.turnId);
    return asked?.type === "question.request" && asked.reply ? { turnId: asked.turnId, questions: asked.questions } : undefined;
  }
  // A question left for the next message waits: nothing queued or delivered may go out as its answer, and the
  // conversation is not deleted under it.
  // transient: what a read failing with a transient I/O error code counts as; Delete refuses then, so a retry can tell. A history
  // that does not parse stays so and holds no answerable question: Delete is the way out of it.
  private replyWaiting(id: string, transient = false): boolean {
    try { return Object.values(foldConversation(this.store.read(id), id, true).questions).includes("pending"); }
    catch (error) { return transient && TRANSIENT_READ.has(String((error as { code?: unknown }).code)); }
  }
  // turnId: the turn a Stop was pressed for. A Stop of a done turn's background work (its line) ends that turn's group
  // and writes nothing; one that names a turn no longer current does nothing, so a late press never stops a newer send.
  // Stops only the inspected project/turn and reports whether its work actually ended.
  // by: the conversation whose agent asked, recorded on the turn's interrupted end (interruptRecord).
  async interruptInspected(root: string, id: string, turnId?: string, by?: string): Promise<"missing" | "changed" | "not_running" | "stopped" | "stopping"> {
    const metadata = this.store.list().find(entry => entry.conversationId === id && entry.root === root);
    if (!metadata) return "missing";
    const live = this.live.get(id), actual = live?.busy ? live.turnId : live?.background?.turnId;
    if (turnId !== undefined && turnId !== actual) return "changed";
    if (!actual) return "not_running";
    if (live && by !== undefined && live.busy) live.stoppedBy = { turnId: actual, by };
    await this.interrupt(id, actual);
    const after = this.live.get(id);
    return after?.busy || after?.background ? "stopping" : "stopped";
  }
  async interrupt(id: string, turnId?: string, closingForRemoval = false): Promise<void> {
    this.metadata(id);
    const current = this.live.get(id);
    if (!closingForRemoval && turnId !== undefined && current?.background && !current.busy) {
      const background = current.background;
      if (background.turnId !== turnId || background.stopping) return;
      current.background = { ...background, stopping: true }; this.changedOf(id);
      // A send on its way into this process waits in the queue instead, and goes once the process is gone.
      const reusing = this.reusing.get(id); if (reusing) reusing.stopped = true;
      await current.runner?.stop();
      // Still there once the stop's own wait is over: the line's Stop comes back with its failure.
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- the runner can clear this while the stop awaits
      if (this.live.get(id) === current && current.background && !current.exited) { current.background = background; this.changedOf(id); throw new Error("busy"); }
      return;
    }
    if (turnId !== undefined && current?.turnId !== turnId) return;
    this.cancelWait(id); const live = this.live.get(id);
    if (live) this.control?.turnEnded(id, live.turnId, true);
    // Stop while the usage read after a limited turn runs: that turn is not sent again; its queue comes back below.
    if (live?.limitLookup) this.cancelLimit(id, live);
    // Stop while the queue waits to go out (for the handoffs or the previous process) hands it back instead.
    if (live?.holding && !live.busy) { this.release(id, live, live.holding); this.giveBack(id, "interrupted"); return; }
    // A send cancelled while it waited for the handoffs or the previous process leaves the queue behind it nothing to
    // follow.
    if (!live || !live.busy) { this.giveBack(id, "interrupted"); return; }
    // A send not accepted yet has no turn to stop: it is cancelled, and refused at its next check (checkSend), before
    // anything reaches the runner. Its queued messages then come back as stopped (submit).
    if (!live.accepted && !live.failedPersistence) { live.cancelled = true; this.changedOf(id); return; }
    // A history that stopped taking writes takes no interrupted event: the Stop ends the closed run's group, and the
    // turn ends once it is gone (releaseFailed).
    if (!live.failedPersistence) { live.stopping = true; this.changedOf(id); }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the runner's stop() can flip this synchronously
    const stop = closingForRemoval ? undefined : live.failedPersistence ? live.runner?.close() : live.runner?.stop(); if (live.busy) this.receive(id, { type: "interrupted", reason: "user" }); await stop;
  }
  // The preparation of a list read (models, project skills); a quit or a stop of the provider during it refuses the read and frees its lease.
  async prepareListing(root: string, runtime: Provider): Promise<Prepared> {
    if (this.quitting) throw new Error("busy");
    const listing: Listing = { provider: runtime, since: this.stops }; this.listings.add(listing);
    let input: Prepared;
    try { input = await this.prepare({ root, mode: "new", runtime, text: "", anchors: [] }, undefined, "listing"); } catch (error) { this.listings.delete(listing); throw error; }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- stop() can set this while the listing prepares
    if (this.quitting || this.stopped(listing)) { this.listings.delete(listing); freeLease(input); throw new Error("busy"); }
    const release = input.release;
    const prepared: Prepared = { ...input, release: async () => { this.listings.delete(listing); await release?.(); } };
    this.listingOf.set(prepared, listing);
    return prepared;
  }
  // The lease is released when the read's process group is gone, or at once when nothing was spawned; a group that
  // never disappears keeps it.
  async readListing<T>(input: Prepared, read: ReadListing<T>): Promise<T> {
    const listing = this.listingOf.get(input); if (!listing) throw new Error("bad_request");
    if (this.quitting || this.stopped(listing)) { freeLease(input); throw new Error("busy"); }
    let spawned = false;
    try {
      return await read(input, () => freeLease(input), stop => {
        spawned = true; listing.cleanup = stop;
        if (this.quitting || this.stopped(listing)) void stop();
      });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the spawn callback sets this while the runner opens
    } catch (error) { if (!spawned) freeLease(input); throw error; }
  }
  // A sign-out or replacement stops the provider's doan-account runs as a user interruption; each lease goes once its group
  // is gone, which the auth attempt waits for. A run still opening stops once it spawns; external runs hold no lease.
  async stopRuns(provider: Provider): Promise<void> {
    this.stops += 1; this.lastStop.set(provider, this.stops);
    // A scheduled send would go out on the account the person is leaving.
    for (const [id, schedule] of [...this.schedules]) if (schedule.provider === provider) this.giveBack(id, "interrupted");
    // Such a cancelled send leaves the queue accepted behind it nothing to follow; it comes back as interrupted. A quit
    // keeps it on disk for the next start instead.
    for (const [id, wait] of [...this.waits, ...this.judging, ...this.reusing]) if (wait.provider === provider) { this.cancelWait(id); this.giveBack(id, "interrupted"); }
    const closing: Promise<void>[] = [];
    for (const listing of this.listings) if (listing.provider === provider && listing.cleanup) closing.push(listing.cleanup());
    for (const [id, live] of this.live) {
      if (live.provider !== provider) continue;
      // A queue held for its handoffs or for the previous process is the person's to send again, not this run's.
      if (live.holding && !live.busy) { this.release(id, live, live.holding); this.giveBack(id, "interrupted"); }
      if (live.limitLookup) { this.cancelLimit(id, live); this.giveBack(id, "interrupted"); }
      if (live.accepted && live.busy && !live.terminal) this.receive(id, { type: "interrupted", reason: "user" });
      // A held end is written once the group is gone, after the steers the transcript shows.
      if (live.accepted && !live.held) { live.terminal = true; live.busy = false; delete live.stage; }
      if (live.runner) { live.closed = true; closing.push(live.runner.close()); } else if (live.cleanup) closing.push(live.cleanup());
    }
    // A handoff waiting for its judgement or its start would start a turn on the provider the person chose to stop
    // (a sign-out cancels it). After the loop above, which handed its queue back.
    for (const [id, turn] of [...this.handoffTurns]) {
      const m = this.store.list().find(e => e.conversationId === id);
      if (this.handoffPending(turn) && m?.owner.kind === "doan" && m.owner.provider === provider) this.cancelHandoff(id, turn);
    }
    await Promise.all(closing);
  }
  // A project Remove: the background work done turns of these roots left is stopped without asking, through SIGTERM.
  stopBackground(roots: readonly string[]): void { this.stopBackgroundOf(roots); }
  private stopBackgroundOf(roots: readonly string[]): void {
    for (const [id, live] of this.live) {
      const root = this.store.list().find(m => m.conversationId === id)?.root;
      if (!live.background || live.busy || root === undefined || !roots.includes(root)) continue;
      live.background = { ...live.background, stopping: true }; this.changedOf(id);
      void live.runner?.stop();
    }
  }
  quit(): Promise<void> {
    const closing: Promise<void>[] = [];
    this.quitting = true;
    // Queued messages stay in drafts.json and come back as drafts at the next start; a scheduled one never goes out.
    for (const schedule of this.schedules.values()) if (schedule.timer !== undefined) this.clock.clearTimer(schedule.timer);
    this.schedules.clear(); this.resent.clear();
    if (this.limitTimer !== undefined) { this.clock.clearTimer(this.limitTimer); this.limitTimer = undefined; }
    // An unresolved handoff stays a request in the history, which the next start reads as cancelled.
    for (const id of [...this.handoffTurns.keys()]) this.dropHandoff(id);
    for (const wait of this.missedWaits.values()) clearTimeout(wait.timer);
    this.missedWaits.clear();
    for (const watch of this.drawWatches.values()) clearTimeout(watch.timer);
    this.drawWatches.clear();
    for (const id of [...this.waits.keys(), ...this.judging.keys(), ...this.reusing.keys()]) this.cancelWait(id);
    this.fresh.clear(); this.stopForQueue.clear();
    for (const listing of this.listings) if (listing.cleanup) closing.push(listing.cleanup());
    // Before the appQuit writes: one that throws cancels the quit, but no conversation's work content or run may
    // outlive it.
    for (const id of this.live.keys()) this.endWork(id);
    for (const live of this.live.values()) if (live.runner) closing.push(live.runner.close()); else if (live.cleanup) closing.push(live.cleanup());
    // Decided before the pass below marks every conversation ended. As for a Stop, a history that already stopped taking
    // writes takes no interrupted event: its known refusal is no new persistence failure to cancel the quit for.
    for (const [id, live] of this.live) if (live.accepted && live.busy && !live.terminal && !live.failedPersistence) this.owedAppQuit.set(id, { turnId: live.turnId, failed: false });
    for (const [id, live] of this.live) {
      if (live.held) { clearTimeout(live.held.timer); delete live.held; }
      live.terminal = true; live.busy = false; delete live.stage;
      // Nothing more is written, but a message the agent already has must not come back from the queue at the next start.
      this.lookLater(id, live, false);
      this.dropSteers(id);
    }
    // Last, since a write can throw; each history gets its own attempt, and the first failure that a retry could fix
    // cancels the quit.
    let failure: { error: unknown } | undefined;
    for (const [id, owed] of [...this.owedAppQuit]) {
      try { this.append(id, owed.turnId, { type: "interrupted", reason: "appQuit" }); this.owedAppQuit.delete(id); }
      catch (error) {
        if (owed.failed || refusesForGood(error)) {
          this.owedAppQuit.delete(id);
          console.error("doan: conversation appQuit persistence refused", error);
        } else { owed.failed = true; failure ??= { error }; }
      }
    }
    if (failure) throw failure.error;
    return Promise.all(closing).then(() => undefined);
  }
  // A folder listing of root was read again: a canvas an ended turn wrote may be listed now.
  refreshed(root: string): void {
    for (const [id, turn] of [...this.handoffTurns]) if (turn.root === root && turn.state === "judging") this.judgeHandoff(id, true);
    for (const [turnId, watch] of [...this.drawWatches]) if (watch.root === root) this.judgeDrawn(turnId);
    this.adoptCanvasIds(root);
  }
  // A message sent while its conversation works waits in main, in drafts.json, until the turn ends. ids: attachment ids
  // held until it goes out. The queue goes out in the mode stored when it is flushed, not one of its messages'.
  queue(id: string, item: { text: string; anchors: Anchor[]; attachments?: AttachmentRecord[]; ids?: string[] }): { itemId: string } {
    const m = this.metadata(id);
    if (!validProvider(m.session.runtime) || !takesTurns(m.owner)) throw new Error("session_unavailable");
    checkCommand(m.session.runtime, item.text, item.anchors, item.attachments?.length ?? 0, this.asIs(id, m.session.runtime, item.text));
    if (this.quitting) throw new Error("busy");
    if (!this.working(id)) throw new Error("not_running");
    const queued = this.addQueued(id, item, false);
    // Queued while only background work runs: judged as a send would be, so one the open process cannot take waits for a
    // new one (its Send now then stops the work). One queued while a report turn runs keeps its steer.
    if (this.needsNewProcess(id, m, item.attachments?.length ?? 0)) { this.fresh.set(queued.itemId, id); this.changed(m.root); }
    return queued;
  }
  private needsNewProcess(id: string, m: ConversationMetadata, attachments: number): boolean {
    const live = this.live.get(id);
    if (!live?.runner || m.session.runtime !== "claude" || live.busy || live.closed || live.exited || !live.runner.inputOpen?.()) return false;
    return !sameLinkedSources(live.sources, this.queueOptions.sources?.(m.root)) || attachments > 0 || !sameRun(live.run, { ...choice(m), ...mode(m.permissionMode) }, this.queueChoices(m)) || (!!live.mcp && live.mcp.generation() !== live.mcpGeneration);
  }
  private addQueued(id: string, item: { text: string; anchors: Anchor[]; attachments?: AttachmentRecord[]; ids?: string[] }, first: boolean): { itemId: string } {
    const m = this.metadata(id), itemId = randomUUID();
    this.drafts.add(id, { itemId, text: item.text, anchors: item.anchors, attachments: item.attachments ?? [] }, first);
    // Queued while the turn's handoffs wait with nothing held yet: their resolution sends it or moves it. A send already
    // waiting for them goes first, and the queue follows its turn.
    const live = this.live.get(id);
    const turn = this.handoffTurns.get(id);
    if (live && !live.busy && !live.holding && !this.judging.has(id) && !!turn && this.handoffPending(turn)) live.holding = {};
    if (item.ids?.length) this.queuedExtras.set(itemId, { owner: id, ids: item.ids, records: item.attachments ?? [] });
    this.changed(m.root);
    return { itemId };
  }
  removeQueued(id: string, itemId: string): void {
    const m = this.metadata(id);
    if (!this.drafts.remove(id, itemId)) throw new Error("stale");
    const held = this.forget(id, [itemId]); if (held.length) this.queueOptions.files?.discard?.(held.map(h => h.id));
    // The last scheduled message removed: nothing is left to send at the reset.
    if (!personRows(this.drafts.queued(id)).length) this.disarm(id);
    this.changed(m.root);
    // The rows a removed waiting row held back go as after the done turn: into the open process when they fit, else they
    // wait for a new one.
    if (!this.hasFresh(id) && this.live.get(id)?.done) this.queueAfterEnd(id);
  }
  // Send now: resolves once the agent read the message; until then it stays queued, marked sending. The checks run again
  // after the provider's answer (POSTMORTEM 2026-10-27). A continuation retry cannot be steered into another turn.
  async sendNow(id: string, itemId: string): Promise<void> {
    const m = this.metadata(id), live = this.live.get(id);
    if (!takesTurns(m.owner)) throw new Error("session_unavailable");
    // A command goes out alone in its own turn, never into a running one.
    // An agent's message goes only as its own turn after a done one.
    const queued = this.drafts.queued(id).find(entry => entry.itemId === itemId);
    if (queued && (queued.origin || this.repeats.get(itemId)?.continuation || (validProvider(m.session.runtime) && this.asIs(id, m.session.runtime, queued.text)))) throw new Error("bad_request");
    if (queued && this.fresh.get(itemId) === id) return this.sendFresh(id);
    if (!live || !this.steerable(id, live)) throw new Error("not_running");
    const runner = live.runner!, item = this.drafts.queued(id).find(entry => entry.itemId === itemId);
    // A pasted image the turn's fence did not open would be unreadable to the agent: the message waits for the next turn.
    const store = live.pastedStore;
    if (item && store && item.attachments.some(attachment => resolved(attachment.path).startsWith(store))) throw new Error("not_running");
    if (!item || !this.drafts.markOneSending(id, itemId)) throw new Error("stale");
    const ids = this.queuedExtras.get(itemId)?.ids ?? [], files = this.queueOptions.files;
    let attached: StartAttachments | undefined, prompt: string | null;
    let attachments: AttachmentRecord[], checked: { text: string; anchors: Anchor[] };
    try {
      // Checked against the list as it is now, when the message goes out (ipc.ts listedMessage checked it when queued).
      checked = sendCanvasAnchors(item.text, item.anchors, this.canvases(m.root));
      attached = ids.length && files ? files.reclaim(ids) : undefined;
      attachments = attached ? attached.recheck() : item.attachments;
      // The prompt a send of this message would carry. A message steered into a received turn keeps that turn's step.
      const turn = this.handoffTurns.get(id), current = turn?.turnId === live.turnId ? turn : undefined;
      const handoff = handoffGuidanceFor(m, { ...mode(m.permissionMode), step: current?.chain.length ?? 0, control: live.controlled === true });
      prompt = turnPrompt(checked.anchors, checked.text, m, { home: m.fromHome === true && !m.canvas, attachments, ...(handoff ? { handoff } : {}) }); if (prompt === null) throw new Error("bad_request");
    } catch (error) { this.drafts.unmarkSending(id, itemId); throw error; }
    const turnId = live.turnId, messageId = randomUUID();
    this.markTranscript(live);
    const message: EventPayload = { type: "user.message", text: checked.text, anchors: checked.anchors, ...(attachments.length ? { attachments } : {}) };
    return new Promise<void>((resolve, reject) => {
      // Registered before the request: Codex may report the read before its answer to the request.
      const steer: Steer = { id, itemId, live, turnId, message, ids, ...(attached ? { attached } : {}), answered: false, resolve, reject };
      this.steers.set(messageId, steer);
      this.changedOf(id);
      runner.steer!(prompt, turnId, messageId).then(() => {
        if (this.steers.get(messageId) === steer && (!this.steerable(id, live) || live.turnId !== turnId)) this.endSteer(messageId, steer);
      }, () => { if (this.steers.get(messageId) === steer) this.refuse(steer); });
    });
  }
  // The first message of a start in root (on canvas) that a quit stopped before acceptance in an earlier run, handed over
  // once, as an earlier run's queue is (its attachments have no ids).
  takeStartDraft(root: string, canvas?: Canvas): TakenDraft | null { return this.drafts.takeStart(root, canvas); }
  // The draft queued messages came back as, handed over once. ids: per attachment, the id it was queued with in this
  // run, or null for one only its path can issue again (an earlier run's queue).
  takeDraft(id: string): TakenDraft | null {
    const m = this.metadata(id);
    // A read-only conversation has no composer to receive the draft.
    if (!validProvider(m.session.runtime) || !takesTurns(m.owner)) return null;
    const draft = this.drafts.take(id);
    if (!draft) return null;
    const left = [...this.returnedHeld.get(id) ?? []]; this.returnedHeld.delete(id);
    const ids = draft.attachments.map(record => {
      const at = left.findIndex(h => h.record?.path === record.path && h.record.kind === record.kind);
      return at === -1 ? null : left.splice(at, 1)[0]!.id;
    });
    if (left.length) this.queueOptions.files?.release?.(left.map(h => h.id));
    this.changed(m.root);
    return ids.some(heldId => heldId !== null) ? { ...draft, ids } : draft;
  }
  // A send that waits for its usage limit (ipc routes it to schedule): an existing Doan Claude Code or Codex
  // conversation that is not working, while its connection's limit holds or its messages already wait for a reset.
  scheduling(id: string): boolean {
    const m = this.metadata(id);
    if (this.quitting) return false;
    const provider = m.owner.kind === "doan" ? m.owner.provider : m.session.runtime;
    if (!validProvider(provider)) return false;
    return sendDecision({ provider, owner: m.owner.kind, start: false, limit: this.limitOf(m), working: this.working(id), scheduled: this.schedules.has(id), now: this.clock.now() }) === "schedule";
  }
  // The message waits in drafts.json as a queued one (a restart hands it back as a draft); only its send time is in
  // memory. ids: the attachment ids main holds for it, as for queue. busy: it is not a send that waits (scheduling).
  schedule(id: string, item: { text: string; anchors: Anchor[]; attachments?: AttachmentRecord[]; ids?: string[] }): { itemId: string; at: string } {
    const runtime = this.metadata(id).session.runtime;
    if (!validProvider(runtime) || !takesTurns(this.metadata(id).owner)) throw new Error("session_unavailable");
    checkCommand(runtime, item.text, item.anchors, item.attachments?.length ?? 0, this.asIs(id, runtime, item.text));
    const m = this.metadata(id);
    if (!this.scheduling(id) || m.owner.kind !== "doan" || !validProvider(m.owner.provider)) throw new Error("busy");
    const owner = m.owner, provider: Provider = m.owner.provider, connectionId = this.connectionOf(owner), limit = this.limitOf(m);
    const itemId = randomUUID();
    this.drafts.add(id, { itemId, text: item.text, anchors: item.anchors, attachments: item.attachments ?? [] });
    if (item.ids?.length) this.queuedExtras.set(itemId, { owner: id, ids: item.ids, records: item.attachments ?? [] });
    const schedule = this.schedules.get(id) ?? this.arm(id, { at: sendAt(limit!), reset: limit!, provider, connectionId: connectionId!, retried: false });
    this.changed(m.root);
    return { itemId, at: new Date(schedule.reset).toISOString() };
  }
  // The scheduled conversation's waiting messages, in order; none when it is not scheduled.
  scheduled(id: string): ScheduledItem[] {
    this.metadata(id);
    if (!this.schedules.has(id)) return [];
    return personRows(this.drafts.queued(id)).map(item => {
      const repeat = this.repeats.get(item.itemId);
      return { itemId: item.itemId, text: item.text, anchors: item.anchors, attachments: item.attachments, ...(repeat ? { turnId: repeat.turnId } : {}) };
    });
  }
  // The connection a Doan conversation runs on now: the provider's current one once auth reported it.
  private connectionOf(owner: Extract<ConversationOwner, { kind: "doan" }>): string | undefined {
    if (!validProvider(owner.provider)) return undefined;
    return this.connections.has(owner.provider) ? this.connections.get(owner.provider) : owner.connectionId;
  }
  // The reset of the limit a Doan Claude Code or Codex conversation's connection holds now, else null.
  private limitOf(m: ConversationMetadata): number | null {
    if (m.owner.kind !== "doan" || (m.owner.provider !== "claude" && m.owner.provider !== "codex")) return null;
    const connectionId = this.connectionOf(m.owner), entry = connectionId === undefined ? undefined : this.limits.get(connectionId);
    return entry && entry.resetsAt > this.clock.now() ? entry.resetsAt : null;
  }
  // A turn the usage limit stopped whose conversation may wait for the reset; its failure notice waits for the decision.
  private limitCandidate(id: string, event: EventPayload): boolean {
    if (event.type !== "turn.failed" || event.code !== "rate_limited" || this.quitting || !this.queueOptions.limitWindows) return false;
    const m = this.store.list().find(e => e.conversationId === id);
    return !!m && m.owner.kind === "doan" && (m.owner.provider === "claude" || m.owner.provider === "codex");
  }
  // Waits for the usage read the runner started at the turn's end, then decides (settleLimit). The checks run again once
  // it is back (POSTMORTEM 2026-10-27): a deletion or the quit may have taken the queue already.
  private limitEnded(id: string, live: Live, saved: Extract<ConversationEvent, { type: "turn.failed" }>, resent: { reset: number; retried: boolean } | undefined): void {
    const m = this.store.list().find(e => e.conversationId === id); if (m?.owner.kind !== "doan" || !validProvider(m.owner.provider)) return;
    const owner = { ...m.owner, provider: m.owner.provider }, read = this.queueOptions.limitWindows!;
    const lookup: LimitLookup = { turnId: saved.turnId, provider: owner.provider, connectionId: owner.connectionId, since: this.stops, saved, told: false };
    live.limitLookup = lookup;
    void (async () => {
      await Promise.resolve();
      let windows: readonly UsageWindow[] = [];
      // A read that failed tells no reset: the turn then fails as any turn does, unless Claude Code's own message names one.
      try { windows = await read(owner.provider, owner.connectionId); } catch { windows = []; }
      // Whatever ended the lookup meanwhile (cancelLimit, the quit, a later turn) took the queue and the notice.
      if (this.quitting || this.live.get(id) !== live || live.limitLookup !== lookup || live.turnId !== lookup.turnId || this.stopped(lookup)) return;
      delete live.limitLookup;
      // Agent rows queued while the usage was read never ride the reset: they wait for the person's next done turn.
      this.holdAgents(id);
      let settled = { armed: false, again: false };
      try { settled = this.settleLimit(id, owner, saved, windows, resent); }
      catch (error) { console.error("doan: a turn the usage limit stopped could not be scheduled", error); }
      try { if (!settled.armed) this.giveBack(id, this.connectionOf(owner) === owner.connectionId ? "turn_failed" : "interrupted"); }
      catch (error) { console.error("doan: queued messages could not be handed back", error); }
      // A turn whose own message goes out again did not end for the person; any other failure is told.
      if (!settled.again) this.tell(lookup);
      this.changedOf(id);
    })();
  }
  // Ends a running lookup: the turn is not sent again, and its failure is told. The caller hands the queue back.
  private cancelLimit(id: string, live: Live): void {
    const lookup = live.limitLookup; if (!lookup) return;
    delete live.limitLookup;
    this.tell(lookup);
    this.changedOf(id);
  }
  private tell(lookup: LimitLookup): void {
    if (lookup.told) return;
    lookup.told = true;
    try { this.queueOptions.notice?.(lookup.saved); } catch (error) { console.error("doan: conversation notice failed", error); }
  }
  // The reset from the usage read, else (Claude Code only) its own limit message; then whether the turn's own message and
  // the queue behind it wait for it. armed: something waits; again: the turn's own message is among it.
  private settleLimit(id: string, owner: Extract<ConversationOwner, { kind: "doan" }> & { provider: Provider }, saved: Extract<ConversationEvent, { type: "turn.failed" }>, windows: readonly UsageWindow[], resent: { reset: number; retried: boolean } | undefined): { armed: boolean; again: boolean } {
    const none = { armed: false, again: false };
    const now = this.clock.now(), previous = resent?.reset;
    // A limit on one Claude model fails that turn as any turn does; the connection's other models go on.
    if (owner.provider === "claude" && claudeModelScoped(windows, saved.detail)) return none;
    let reset = limitResetFromUsage(windows, now, previous);
    if (reset === null && owner.provider === "claude" && saved.detail) {
      const read = claudeResetFromDetail(saved.detail, now, previous);
      if (read !== null && (read > now || read === previous)) reset = read;
    }
    // A sign-out or replacement meanwhile: this connection is no longer the one the person uses.
    if (this.connectionOf(owner) !== owner.connectionId) return none;
    if (reset !== null && reset > now) { this.limits = limitState(this.limits, owner.connectionId, { provider: owner.provider, resetsAt: reset }, now); this.limitChanged(owner.provider); }
    // Deleted meanwhile: nothing is left to send at the reset.
    const metadata = this.store.list().find(e => e.conversationId === id);
    if (!metadata) return none;
    const history = this.store.read(id), events = history.filter(e => e.turnId === saved.turnId);
    const continued = events.some(event => event.type === "turn.started" && (event.continuation || event.continuationRetry));
    const context = continued ? continuationHistory(history)?.context : undefined;
    const continuation = context === undefined ? undefined : { connectionId: owner.connectionId, sessionId: metadata.session.sessionId, context };
    // A turn that also took a message by Send now holds more than one message of the person's: sending the first again
    // would drop the other, so it fails as any turn does (the queue behind it still waits).
    const decision = events.filter(e => e.type === "user.message").length > 1 ? "none" : autoSchedule({ code: saved.code, hadActivity: turnHadActivity(events), reset, ...(previous !== undefined ? { previousReset: previous } : {}), retriedSame: resent?.retried ?? false, now });
    const at = decision === "retry" ? now + SEND_DELAY_MS : reset !== null && reset > now ? sendAt(reset) : null;
    if (at === null) return none;
    const again = decision !== "none" && (!continued || continuation !== undefined) && this.requeue(id, saved.turnId, events, continuation);
    // The messages queued behind the turn wait for the same reset; the turn's own only when it did nothing. An agent's
    // row waits for a done turn instead.
    if (!personRows(this.drafts.queued(id)).length) return none;
    this.arm(id, { at, reset: reset!, provider: owner.provider, connectionId: owner.connectionId, retried: decision === "retry" });
    return { armed: true, again };
  }
  // The turn's own message goes back to the front of the queue as the person wrote it, its files issued again by path as
  // Edit and resend does; never a handoff's first message, which the agent wrote. False when it cannot.
  private requeue(id: string, turnId: string, events: readonly ConversationEvent[], continuation?: ContinuationRetry): boolean {
    const message = events.find(e => e.type === "user.message");
    if (message?.type !== "user.message" || message.origin) return false;
    const records = message.attachments ?? [], files = this.queueOptions.files;
    const ids = records.length ? files?.reissue?.(records) ?? null : [];
    if (ids === null) return false;
    const itemId = randomUUID();
    try { this.drafts.add(id, { itemId, text: message.text, anchors: message.anchors, attachments: [...records] }, true); }
    catch (error) { if (ids.length) files?.discard?.(ids); console.error("doan: a stopped message could not be queued again", error); return false; }
    if (ids.length) this.queuedExtras.set(itemId, { owner: id, ids, records });
    this.repeats.set(itemId, { owner: id, turnId, ...(continuation ? { continuation } : {}) });
    return true;
  }
  private arm(id: string, schedule: Schedule): Schedule {
    this.disarm(id);
    this.schedules.set(id, schedule); this.setTimer(id, schedule);
    return schedule;
  }
  private setTimer(id: string, schedule: Schedule): void {
    schedule.timer = this.clock.setTimer(() => this.fire(id, schedule), Math.max(0, schedule.at - this.clock.now()));
  }
  private disarm(id: string): void {
    const schedule = this.schedules.get(id); if (!schedule) return;
    if (schedule.timer !== undefined) this.clock.clearTimer(schedule.timer);
    this.schedules.delete(id);
  }
  // A timer fires late after a busy loop and early past MAX_TIMER_MS: the wall clock decides.
  private fire(id: string, schedule: Schedule): void {
    if (this.schedules.get(id) !== schedule || this.quitting) return;
    delete schedule.timer;
    if (this.clock.now() < schedule.at) { this.setTimer(id, schedule); return; }
    schedule.due = true;
    this.sendDue(id, schedule);
  }
  // The scheduled messages go out as a queue does after a done turn (flush), checks and attachments included. It
  // waits while the conversation still works, and goes once it stops (wakeDue).
  private sendDue(id: string, schedule: Schedule): void {
    if (this.schedules.get(id) !== schedule || this.quitting) return;
    const m = this.store.list().find(e => e.conversationId === id);
    if (!m || !personRows(this.drafts.queued(id)).length) { this.disarm(id); this.changedOf(id); return; }
    if (this.working(id) || this.replyWaiting(id)) return;
    this.disarm(id);
    this.resent.set(id, { reset: schedule.reset, retried: schedule.retried });
    let live = this.live.get(id);
    if (!live) { live = { turnId: "", busy: false, accepted: false, terminal: false, events: [], failedPersistence: false, exited: false, since: this.stops }; this.live.set(id, live); }
    live.provider ??= schedule.provider;
    live.holding = {};
    this.flush(id, live, true);
  }
  // After any list change: a due schedule tries again, once per tick.
  private wakeDue(): void {
    if (this.waking || this.quitting || ![...this.schedules.values()].some(schedule => schedule.due)) return;
    this.waking = true;
    queueMicrotask(() => {
      this.waking = false;
      for (const [id, schedule] of [...this.schedules]) if (schedule.due) this.sendDue(id, schedule);
    });
  }
  // The Mac woke: timers stopped while it slept, so each schedule is judged by the wall clock again.
  private resumed(): void {
    if (this.quitting) return;
    const now = this.clock.now();
    for (const [id, schedule] of [...this.schedules]) {
      if (schedule.timer !== undefined) { this.clock.clearTimer(schedule.timer); delete schedule.timer; }
      if (schedule.due || now >= schedule.at) { schedule.due = true; this.sendDue(id, schedule); } else this.setTimer(id, schedule);
    }
    this.armLimitExpiry();
  }
  // A provider's limit came or went: every root with its conversations reads the list again (limitResetsAt).
  private limitChanged(provider: Provider): void {
    const roots = new Set(this.store.list().filter(m => m.owner.kind === "doan" && m.owner.provider === provider).map(m => m.root));
    for (const root of roots) this.changed(root);
    this.armLimitExpiry();
  }
  // One timer for the next reset, which drops the limits that passed and announces them.
  private armLimitExpiry(): void {
    if (this.limitTimer !== undefined) { this.clock.clearTimer(this.limitTimer); this.limitTimer = undefined; }
    if (this.quitting || !this.limits.size) return;
    const next = Math.min(...[...this.limits.values()].map(entry => entry.resetsAt));
    this.limitTimer = this.clock.setTimer(() => {
      this.limitTimer = undefined;
      const now = this.clock.now(), passed = [...this.limits].filter(([, entry]) => entry.resetsAt <= now);
      if (!passed.length) { this.armLimitExpiry(); return; }
      for (const [connectionId] of passed) this.limits = limitState(this.limits, connectionId, null, now);
      for (const provider of new Set(passed.map(([, entry]) => entry.provider))) this.limitChanged(provider);
      this.armLimitExpiry();
    }, Math.max(0, next - this.clock.now()));
  }
  // Removes Doan's own record (index entry, history, queue, draft), in one tick with the busy check. The live entry stays so
  // the exit callback releases the reservation (POSTMORTEM 2026-10-28) and terminal keeps a late event from recreating it.
  delete(id: string): void {
    if (this.quitting || this.working(id) || this.replyWaiting(id, true)) throw new Error("busy");
    const m = this.metadata(id);
    this.closeRun(id);
    this.dropHandoff(id);
    this.store.delete(id);
    this.continuations.delete(id);
    // Its live entry stays for the exit callback, but the conversation no longer has a turn.
    const live = this.live.get(id); if (live) delete live.turnOf;
    this.disarm(id); this.resent.delete(id); this.commandRuns.delete(id); this.acpLists.delete(id); this.statedModes.delete(id); this.taskSets.delete(id); this.received.delete(id);
    this.drafts.discard(id);
    const held = this.returnedHeld.get(id); this.returnedHeld.delete(id);
    if (held?.length) this.queueOptions.files?.release?.(held.map(h => h.id));
    try { this.deleted(id); } catch (error) { console.error("doan: deleted conversation cleanup failed", error); }
    this.changed(m.root);
  }
  // Working, as the list and Delete read it: preparing, running, waiting for an answer, handoffs waiting, a queue about to
  // go out, or a send waiting for the previous process or the handoffs.
  private working(id: string): boolean {
    const live = this.live.get(id);
    const turn = this.handoffTurns.get(id);
    return !!live && (live.busy || !!live.holding || !!live.limitLookup) || this.waits.has(id) || this.judging.has(id) || this.reusing.has(id) || this.hasFresh(id) || (!!turn && this.handoffPending(turn));
  }
  // A turn's end: the queue goes out after done and comes back as a draft otherwise, or waits for a done turn's handoff
  // judgement; a requested handoff is cancelled unless done. A limit-stopped turn keeps its queue for limitEnded.
  private ended(id: string, live: Live, saved: ConversationEvent): void {
    const type = saved.type as "turn.done" | "turn.failed" | "interrupted";
    const resent = this.resent.get(id); this.resent.delete(id);
    const turn = this.handoffTurns.get(id);
    // A done turn the person's message started lets every agent row go after it; a received one only the armed ones.
    if (type === "turn.done" && !live.report && !(turn?.turnId === live.turnId && turn.chain.length > 0)) {
      for (const item of this.drafts.queued(id)) if (item.origin && (!item.attachments.length || this.queuedExtras.get(item.itemId)?.ids.length === item.attachments.length)) this.armedAgents.set(item.itemId, id);
    }
    if (type !== "turn.done") this.holdAgents(id);
    if (saved.type === "turn.failed" && this.limitCandidate(id, saved)) this.limitEnded(id, live, saved, resent);
    else if (type !== "turn.done" && !(type === "interrupted" && this.stopForQueue.has(id))) this.giveBack(id, type === "interrupted" ? "interrupted" : "turn_failed");
    else if (this.flushable(id) && !this.replyWaiting(id)) live.holding = {};
    // The queue going out is the next send: it ends the finished turn's process as a send does, unless that process keeps
    // its input open for it (submit).
    if (live.holding && !live.runner?.inputOpen?.()) this.endAfterTurn(id);
    const exitedAt = live.exited ? live.exitedAt : undefined;
    if (turn?.turnId === live.turnId && turn.guided && type === "turn.done") this.awaitMissed(id, turn, live.endedAt ?? Date.now(), exitedAt);
    // Whatever the end: a failed or stopped turn may still have drawn a canvas the folder lists later.
    const drawing = this.drawWatches.get(live.turnId);
    if (drawing) { drawing.endedAt = live.endedAt ?? Date.now(); if (exitedAt !== undefined) drawing.exitedAt = exitedAt; this.armDrawn(live.turnId, drawing); }
    if (turn?.requests.length && turn.state === undefined && turn.turnId === live.turnId) {
      // A project removal's Stop of this turn may meet an end held for an unreported steer, which comes as turn.done
      // once the group is gone: its handoffs belong to a root on its way out.
      if (type !== "turn.done" || live.removalStop?.turnId === live.turnId) this.cancelHandoff(id, turn);
      else {
        turn.state = "judging"; turn.endedAt = live.endedAt ?? Date.now(); if (exitedAt !== undefined) turn.exitedAt = exitedAt;
        for (const request of turn.requests) request.state = "judging";
        this.armHandoff(id, turn);
        // The queue waits for the judgement: it follows the work to the next conversation if one starts.
        this.judgeHandoff(id, false);
        return;
      }
    }
    if (live.holding) this.flush(id, live);
  }
  // Taken and waiting for its judgement or its start; a request in a running turn waits for the turn's end instead.
  private handoffPending(turn: HandoffTurn): boolean { return turn.state === "judging" || turn.state === "starting"; }
  // settled: a folder refresh or the window's end came after the turn's end (handoff.ts handoffDecision). Each request is
  // judged on its own; none starts before all are decided, so a later refresh never judges a request that is starting.
  private judgeHandoff(id: string, settled: boolean): void {
    const turn = this.handoffTurns.get(id); if (turn?.state !== "judging") return;
    const m = this.store.list().find(e => e.conversationId === id);
    if (!m) { this.cancelHandoff(id, turn); return; }
    let listed: Canvas[] | undefined;
    for (const request of turn.requests) {
      if (request.decision) continue;
      let decision: HandoffDecision;
      try {
        listed ??= this.snapshot(m.root);
        const target = request.via === "send" ? listed.find(row => row.path === request.path) : undefined;
        decision = handoffDecision({ done: true, root: m.root, path: request.path, listed, ...(m.canvas ? { source: m.canvas } : {}), settled, via: request.via,
          ...(target ? { conversations: this.sendCandidates(m.root, target) } : {}), chain: [...turn.chain, id] });
      } catch (error) { console.error("doan: handoff judgement failed", error); decision = { kind: "refused", reason: "not_listed" }; }
      if (decision.kind !== "wait") request.decision = decision;
    }
    if (turn.requests.some(request => !request.decision)) return;
    clearTimeout(turn.timer); delete turn.timer;
    turn.state = "starting"; if (m.canvas) turn.source = m.canvas;
    for (const request of turn.requests) request.state = "starting";
    for (const request of turn.requests) {
      const decision = request.decision!;
      if (decision.kind === "refused") this.resolveHandoff(id, turn, request, { outcome: "refused", reason: decision.reason });
      else if (decision.kind === "cancelled") this.resolveHandoff(id, turn, request, { outcome: "cancelled" });
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- resolveHandoff() can move the turn out of starting
    if (turn.state === "starting") void this.startHandoffs(id, turn, m);
  }
  // The decided starts, one at a time in request order. A cancel meanwhile (a stop, a sign-out) resolved the
  // ones left, and a quit dropped the turn: each start is checked again after the one before (POSTMORTEM 2026-10-27).
  private async startHandoffs(id: string, turn: HandoffTurn, m: ConversationMetadata): Promise<void> {
    for (const request of turn.requests) {
      if (this.handoffTurns.get(id) !== turn || turn.state !== "starting") return;
      const decision = request.decision;
      if (request.state !== "starting" || (decision?.kind !== "start" && decision?.kind !== "send")) continue;
      if (decision.kind === "send") await this.deliverSend(id, turn, request, m, decision.conversationId, decision.canvas);
      else await this.startHandoff(id, turn, request, m, decision.canvas);
    }
  }
  // The next conversation runs on the earlier one's provider, model, effort, Fast and permission mode as they are now, and
  // passes every check of a start; Last used stays. A project conversation's origin names no canvas.
  private async startHandoff(id: string, turn: HandoffTurn, request: HandoffRequest, m: ConversationMetadata, target: Canvas): Promise<void> {
    if (!validProvider(m.session.runtime)) { this.resolveHandoff(id, turn, request, { outcome: "refused", reason: "session_unavailable" }); return; }
    const runtime = m.session.runtime;
    const origin: HandoffOrigin = nextOrigin({ conversationId: id, ...(turn.source ? { canvas: turn.source } : {}), provider: runtime }, turn.chain, request.via);
    const provider = m.owner.kind === "doan" && validProvider(m.owner.provider) ? m.owner.provider : undefined, since = this.stops;
    let resolution: HandoffResolution;
    try {
      // The model's default level when it has no stored effort, as a queued turn's.
      const defaultEffort = m.model && !m.effort ? this.queueOptions.defaultEffort?.(m.root, runtime, m.model) : undefined;
      const { conversationId } = await this.start({ root: m.root, mode: "new", runtime, canvas: target, text: request.text, anchors: request.content?.anchors ?? [], ...choice(m), ...fastOf(m), ...mode(m.permissionMode), ...(defaultEffort ? { defaultEffort } : {}) },
        request.content?.files?.files, { origin, handoffText: request.text, turnId: turn.turnId, path: request.path });
      const started = { conversationId, canvas: this.store.list().find(e => e.conversationId === conversationId)?.canvas ?? target };
      // A send to a canvas with no conversation it could reach is still a send.
      resolution = request.via === "send" ? { outcome: "sent", target: { ...started, ...this.titleOf(conversationId) }, queued: false } : { outcome: "started", target: started };
    } catch (error) {
      const code = reason(error);
      // A stop of its provider meanwhile is the person's cancel, whatever the start then failed with.
      resolution = code === "handoff_cancelled" || this.stopped({ ...(provider ? { provider } : {}), since }) ? { outcome: "cancelled" } : { outcome: "refused", reason: code };
    }
    // A cancel meanwhile resolved it already, and a quit dropped the turn.
    if (request.state !== "starting" || this.handoffTurns.get(id) !== turn) return;
    this.resolveHandoff(id, turn, request, resolution);
  }
  // A chain refusal is also written as the request and its refused resolution, so the source's canvas card says why as it
  // does for chain_return. Not a taken request: nothing judges, holds or counts it. Once per path in a turn; a failed
  // write leaves only the socket's refusal.
  private recordChainRefusal(id: string, turnId: string, turn: HandoffTurn, request: { path: string; text: string }, via: HandoffVia, reason: "chain_one" | "chain_limit"): void {
    const text = request.text.trim();
    if (!text || turn.chainRefused?.has(request.path)) return;
    (turn.chainRefused ??= new Set()).add(request.path);
    try {
      this.append(id, turnId, { type: "handoff.requested", canvas: { path: request.path }, text, via });
      this.append(id, turnId, { type: "handoff.resolved", canvas: { path: request.path }, via, outcome: "refused", reason });
    } catch (error) { console.error("doan: a chain refusal could not be saved", error); }
  }
  // A send to the canvas's latest conversation, judged at the turn's end: it runs on that conversation's own choices,
  // starts a turn there when it rests and waits in its queue otherwise. A conversation deleted since refuses it.
  private async deliverSend(id: string, turn: HandoffTurn, request: HandoffRequest, m: ConversationMetadata, target: string, canvas: Canvas): Promise<void> {
    if (!validProvider(m.session.runtime)) { this.resolveHandoff(id, turn, request, { outcome: "refused", reason: "session_unavailable" }); return; }
    const origin = nextOrigin({ conversationId: id, ...(turn.source ? { canvas: turn.source } : {}), provider: m.session.runtime }, turn.chain, "send");
    const provider = m.owner.kind === "doan" && validProvider(m.owner.provider) ? m.owner.provider : undefined, since = this.stops;
    let resolution: HandoffResolution;
    try {
      const content = request.content ? { anchors: request.content.anchors, ...(request.content.files ? { files: request.content.files.files } : {}) } : undefined;
      const queued = await this.deliverMessage(target, origin, request.text, { turnId: turn.turnId, path: request.path }, content);
      resolution = { outcome: "sent", target: { conversationId: target, canvas: this.store.list().find(e => e.conversationId === target)?.canvas ?? canvas, ...this.titleOf(target) }, queued };
    } catch (error) {
      const code = reason(error);
      resolution = code === "handoff_cancelled" || this.stopped({ ...(provider ? { provider } : {}), since }) ? { outcome: "cancelled" } : { outcome: "refused", reason: code };
    }
    if (request.state !== "starting" || this.handoffTurns.get(id) !== turn) return;
    this.resolveHandoff(id, turn, request, resolution);
  }
  // An agent's message to an existing conversation: a turn when it rests, else a row at the end of its queue (true). A
  // conversation whose usage limit holds takes it as a row too, never on a schedule. source: the asking turn and request,
  // checked again before acceptance; absent for a queued row going out.
  private async deliverMessage(id: string, origin: HandoffOrigin, text: string, source?: AgentMessageSource, content?: AgentMessageContent): Promise<boolean> {
    this.sendTarget(id);
    if (source) this.checkMessageSource(origin.conversationId, source);
    // Behind a running turn it goes after that turn; behind held rows or a usage limit it is held too (no overtaking).
    if (this.working(id) || this.replyWaiting(id)) { this.queueAgent(id, origin, text, true, content); return true; }
    if (this.scheduling(id) || this.drafts.queued(id).some(item => item.origin)) { this.queueAgent(id, origin, text, false, content); return true; }
    try { await this.submit(id, text, content?.anchors ?? [], this.queueChoices(this.metadata(id)), content?.files, undefined, { origin, ...(source ? { source } : {}) }); return false; }
    catch (error) {
      // The open Claude process cannot take it now: it waits as a row with its origin, for that process to end (deferred)
      // or behind the report turn running.
      if ((reason(error) === "deferred" || reason(error) === "behind") && !this.quitting && this.store.list().some(e => e.conversationId === id)) {
        if (source) this.checkMessageSource(origin.conversationId, source);
        const itemId = this.queueAgent(id, origin, text, true, content);
        if (reason(error) === "deferred") { this.fresh.set(itemId, id); if (!this.live.get(id)?.runner) this.flushDeferred(id); }
        else this.queueAfterEnd(id);
        return true;
      }
      // Busy since the judgement: a send that just started, the previous process still exiting past the wait (sent once
      // it exits), or the person's Stop (held).
      if (reason(error) !== "busy" || this.quitting || !this.store.list().some(e => e.conversationId === id)) throw error;
      if (source) this.checkMessageSource(origin.conversationId, source);
      const exiting = (error as { exiting?: boolean }).exiting === true;
      this.queueAgent(id, origin, text, exiting || this.working(id), content);
      if (exiting && !this.working(id)) this.agentsAfterExit.add(id);
      return true;
    }
  }
  // The previous process is gone: an agent row that waited for it goes as after a done turn, unless the conversation
  // works again or the person's rows wait (they go first, with that work).
  private sendAfterExit(id: string): void {
    if (!this.agentsAfterExit.delete(id) || this.quitting || this.working(id) || this.schedules.has(id) || this.replyWaiting(id)) return;
    const live = this.live.get(id);
    if (!live || !this.store.list().some(e => e.conversationId === id) || personRows(this.drafts.queued(id)).length || !this.flushable(id)) return;
    live.holding = {};
    this.flush(id, live);
  }
  // A sent target's title as it is now, kept on the resolution; none for an untitled or deleted conversation.
  private titleOf(id: string): { title?: string } {
    const title = this.store.list().find(e => e.conversationId === id)?.title;
    if (!title) return {};
    // Cut by code points so no surrogate pair is split.
    let cut = ""; for (const char of title) { if (cut.length + char.length > LIMITS.label) break; cut += char; }
    return { title: cut };
  }
  // The Fast and default effort of a turn ipc does not judge (a queue flush, an agent's message): the conversation's own.
  private queueChoices(m: ConversationMetadata): { defaultEffort?: string; fastTurn?: true } {
    if (!validProvider(m.session.runtime)) return {};
    const defaultEffort = m.model && !m.effort ? this.queueOptions.defaultEffort?.(m.root, m.session.runtime, m.model) : undefined;
    // The Fast stored now, judged for the model the queue goes out on.
    const fastTurn = m.fast === true && m.owner.kind === "doan" && this.queueOptions.fast?.(m.root, m.session.runtime, m.model) === true;
    return { ...(defaultEffort ? { defaultEffort } : {}), ...(fastTurn ? { fastTurn: true as const } : {}) };
  }
  // Whether the queue's next send may go now: the person's rows, or an agent row armed for this end.
  private flushable(id: string): boolean {
    return this.drafts.queued(id).some(item => !item.origin || this.armedAgents.has(item.itemId));
  }
  // A failed, stopped or limit-stopped turn, or a give-back: every agent row waits for the person's next done turn.
  private holdAgents(id: string): void { for (const [itemId, owner] of [...this.armedAgents]) if (owner === id) this.armedAgents.delete(itemId); }
  // Retains an agent message and its file references in the recipient’s ordered queue.
  private queueAgent(id: string, origin: HandoffOrigin, text: string, armed: boolean, content?: AgentMessageContent): string {
    // A failed submit may have waited since the earlier recipient check.
    this.sendTarget(id);
    const itemId = randomUUID();
    const attachments = content?.files?.recheck() ?? [], ids = attachments.length ? this.queueOptions.files?.reissue?.(attachments) : [];
    if (!ids) throw new Error("attachment_missing");
    try { this.drafts.add(id, { itemId, text, anchors: content?.anchors ?? [], attachments, origin }); }
    catch (error) { if (ids.length) this.queueOptions.files?.release?.(ids); throw error; }
    if (ids.length) this.queuedExtras.set(itemId, { owner: id, ids, records: attachments });
    if (armed) this.armedAgents.set(itemId, id);
    // As queue() does: a queue added while the conversation's own handoffs wait goes out with their resolution.
    const live = this.live.get(id), turn = this.handoffTurns.get(id);
    if (live && !live.busy && !live.holding && !this.judging.has(id) && !!turn && this.handoffPending(turn)) live.holding = {};
    this.changedOf(id);
    return itemId;
  }
  // The canvas's conversations as a send's judgement reads them (handoff.ts latestConversation); only Doan-connected ones'
  // histories are read.
  private sendCandidates(root: string, canvas: Canvas): SendCandidate[] {
    return this.store.list().filter(m => m.root === root && !!m.canvas && sameCanvas(m.canvas, canvas)).map(m => {
      const row = { conversationId: m.conversationId, root: m.root, ...(m.canvas ? { canvas: m.canvas } : {}), owner: m.owner.kind,
        signedIn: takesTurns(m.owner) && this.connectionOf(m.owner) !== undefined };
      if (!row.signedIn) return { ...row, lastActivityAt: "" };
      try { return { ...row, lastActivityAt: this.store.readRequired(m.conversationId).at(-1)?.at ?? "" }; }
      catch { return { ...row, lastActivityAt: "", readError: true as const }; }
    });
  }
  // The asking turn must still be the conversation's handoff turn: after a cancel, a later turn may ask for the same path,
  // whose request must not lend this start its state; and the conversation must not be deleted (POSTMORTEM 2026-10-27).
  private checkHandoffSource(id: string, turnId: string, path: string): void {
    const turn = this.handoffTurns.get(id), exists = this.store.list().some(e => e.conversationId === id);
    const request = turn?.turnId === turnId ? turn.requests.find(r => r.path === path) : undefined;
    if (request?.state !== "starting" || !exists) throw new Error("handoff_cancelled");
  }
  // Every request not resolved yet is cancelled: a turn that did not end done, a stop or sign-out of its provider, a
  // deletion, a project removal. Conversations already started stay.
  private cancelHandoff(id: string, turn: HandoffTurn): void {
    for (const request of turn.requests) if (request.state !== "resolved") this.resolveHandoff(id, turn, request, { outcome: "cancelled" });
  }
  // Written with the requesting turn's id and the request's path once the turn ended. The last one resolves the turn.
  private resolveHandoff(id: string, turn: HandoffTurn, request: HandoffRequest, resolution: HandoffResolution): void {
    request.state = "resolved"; request.resolution = resolution; request.content?.files?.release();
    if (!this.quitting) {
      try { this.append(id, turn.turnId, { type: "handoff.resolved", canvas: { path: request.path }, via: request.via, ...resolution }); }
      catch (error) { console.error("doan: handoff resolution could not be saved", error); }
    }
    if (turn.requests.every(r => r.state === "resolved")) this.settleHandoff(id, turn);
  }
  // Once, after the turn's last resolution: the held queue goes where handoffQueueOutcome says (handoff.ts), then one
  // notice for the turn.
  private settleHandoff(id: string, turn: HandoffTurn): void {
    clearTimeout(turn.timer); delete turn.timer; turn.state = "resolved";
    const resolved = turn.requests.flatMap(r => r.resolution ? [{ ...r.resolution, via: r.via }] : []);
    const started = resolved.flatMap(r => r.outcome === "started" || r.outcome === "sent" ? [{ conversationId: r.target.conversationId, canvas: r.target.canvas, via: r.via }] : []);
    let outcome = handoffQueueOutcome(resolved);
    // A next conversation deleted before the queue reached it takes nothing under its id: the queue comes back here as a
    // draft, never sent.
    if (outcome === "move" && !this.store.list().some(e => e.conversationId === started[0]!.conversationId)) outcome = "draft";
    const live = this.live.get(id);
    if (outcome === "move") { this.moveQueue(id, started[0]!.conversationId); this.queueAfterEnd(started[0]!.conversationId); }
    // An agent's row stays here when the person's rows move, and goes out after the done turn as on the source.
    if (live?.holding) {
      // A question left for the next message keeps the source's queue waiting, as at a turn's end (ended).
      if ((outcome === "source" || (outcome === "move" && this.drafts.queued(id).length)) && !this.replyWaiting(id)) this.flush(id, live);
      else { this.release(id, live, live.holding); if (outcome === "draft") this.giveBack(id, "interrupted"); }
    }
    for (const wake of turn.waiters.splice(0)) wake();
    this.changedOf(id);
    const notice = handoffNoticeKind({ root: turn.root, source: { conversationId: id, ...(turn.source ? { canvas: turn.source } : {}) }, step: turn.chain.length, started });
    if (!notice) return;
    try { this.handedOff(notice); }
    catch (error) { console.error("doan: handoff could not be announced", error); }
  }
  // A queue moved to a conversation whose turn already ended: handled as that end handles a queue (ended), so nothing is
  // left waiting; a deleted, closed or failed-history conversation gets it back as a draft.
  private queueAfterEnd(id: string): void {
    const live = this.live.get(id);
    if (!live?.terminal || live.busy || live.holding || live.limitLookup || this.schedules.has(id) || !this.drafts.queued(id).length || this.replyWaiting(id)) return;
    const m = this.store.list().find(e => e.conversationId === id);
    if (!m || live.closed || live.failedPersistence) { this.giveBack(id, "interrupted"); return; }
    // A process whose input stays open for background work is not ended: the queue goes into it or waits (submit).
    if (live.done || this.stopForQueue.delete(id)) { live.holding = {}; if (!live.runner?.inputOpen?.()) this.endAfterTurn(id); this.flush(id, live); return; }
    let interrupted = false;
    try { interrupted = [...this.store.read(id)].reverse().find(e => e.turnId === live.turnId && (e.type === "turn.failed" || e.type === "interrupted"))?.type === "interrupted"; }
    catch (error) { console.error("doan: the turn's end could not be read for its queue", error); }
    this.giveBack(id, interrupted ? "interrupted" : "turn_failed");
  }
  // Nothing will judge it: the history stopped taking writes, it was deleted, or the app quits. Its missed lines are not
  // written either.
  private dropHandoff(id: string): void {
    this.dropMissed(id);
    const turn = this.handoffTurns.get(id); if (!turn) return;
    clearTimeout(turn.timer); this.handoffTurns.delete(id);
    for (const request of turn.requests) request.content?.files?.release();
    for (const wake of turn.waiters.splice(0)) wake();
  }
  // The earlier conversation's queue follows the work: it goes out after the new conversation's first turn. What does not
  // fit there is the source's draft, its attachment ids held for it as giveBack holds them.
  private moveQueue(from: string, to: string): void {
    const { moved, returned } = this.drafts.move(from, to);
    for (const item of moved) { const held = this.queuedExtras.get(item.itemId); if (held) held.owner = to; }
    if (returned.length) {
      const held = this.forget(from, returned.map(item => item.itemId));
      if (held.length) this.returnedHeld.set(from, [...this.returnedHeld.get(from) ?? [], ...held]);
    }
    if (moved.length || returned.length) this.changedOf(from);
  }
  // A deleted conversation's run: it is closed, a send waiting for its previous process is refused, and its queue comes
  // back as a draft before the deletion discards it.
  private closeRun(id: string): void {
    this.suggestions.delete(id);
    this.endWork(id);
    const running = this.live.get(id);
    if (running) {
      running.terminal = true; running.busy = false; running.closed = true; delete running.holding; delete running.stage;
      this.cancelLimit(id, running);
      void running.runner?.close();
    }
    const turn = this.handoffTurns.get(id);
    if (turn && turn.state !== "resolved") this.cancelHandoff(id, turn);
    this.dropMissed(id);
    this.dropDrawn(id);
    this.cancelWait(id);
    this.stopForQueue.delete(id);
    this.resent.delete(id);
    // Steers the agent may have taken unreported: the queue comes back once the transcript was read for them.
    const later = running ? this.lookLater(id, running, true) : false;
    this.dropSteers(id);
    if (!later) this.giveBack(id, "interrupted");
  }
  // Returns the person's queued messages to one draft while retaining agent rows and their file recheck handles.
  // Person draft handles survive until take; after a restart its paths are issued through attachments:fromPaths.
  private giveBack(id: string, why: string): void {
    // Every waiting message is handed back, so a schedule has nothing left to send; agent rows stay, held.
    this.disarm(id); this.holdAgents(id);
    const retained = new Set(this.drafts.agentQueueIds(id));
    const held = this.forget(id, undefined, retained);
    if (this.drafts.giveBackQueued(id, why)) {
      if (held.length) this.returnedHeld.set(id, [...this.returnedHeld.get(id) ?? [], ...held]);
      this.changedOf(id);
    } else if (held.length) this.queueOptions.files?.release?.(held.map(h => h.id));
  }
  // Releases queued scheduling state and file holds except those still retained by identified agent rows.
  private forget(id: string, itemIds?: readonly string[], retained?: ReadonlySet<string>): Held[] {
    for (const [itemId, owner] of [...this.armedAgents]) if (owner === id && (!itemIds || itemIds.includes(itemId))) this.armedAgents.delete(itemId);
    for (const [itemId, repeat] of [...this.repeats]) if (repeat.owner === id && (!itemIds || itemIds.includes(itemId))) this.repeats.delete(itemId);
    for (const [itemId, owner] of [...this.fresh]) if (owner === id && (!itemIds || itemIds.includes(itemId))) this.fresh.delete(itemId);
    const held: Held[] = [];
    for (const [itemId, extras] of [...this.queuedExtras]) if (extras.owner === id && (!itemIds || itemIds.includes(itemId)) && !retained?.has(itemId)) {
      held.push(...extras.ids.map((heldId, i) => ({ id: heldId, record: extras.records[i] })));
      this.queuedExtras.delete(itemId);
    }
    return held;
  }
  // The queue goes out as one message, its attachments and the send's checks run again; its items stay marked sending in
  // drafts.json until acceptance, and anything that stops it hands the whole queue back as a draft. An agent's row goes
  // alone as its own message. people: a schedule's send, which sends the person's rows only: an agent's row never waits
  // for a reset, only for a done turn.
  private flush(id: string, live: Live, people = false): void {
    // A sign-out of its provider from here on stops it as it stops a run (stopRuns): it comes back as interrupted.
    const hold = live.holding, provider = live.provider, since = this.stops;
    // A command goes out alone: the queue sends the messages before the next command, or that command (queue.ts).
    const runtime = this.store.list().find(e => e.conversationId === id)?.session.runtime;
    // Rows waiting for the open process to end stay, with every row behind them, while it runs.
    const open = !!live.runner && !live.exited;
    const items = this.drafts.markSending(id, queued => {
      // A held agent row waits for a done turn the person's message starts (ended): the person's rows behind it go first.
      // Past a held agent row only the person's row may go, never a later agent row; the agent rows then go in their order.
      const rows = people ? personRows(queued) : queued, from = rows[0]?.origin && !this.armedAgents.has(rows[0].itemId) ? rows.findIndex(item => !item.origin) : 0;
      if (from < 0 || (open && rows.slice(0, from + 1).some(item => this.fresh.has(item.itemId)))) return [];
      const next = nextQueued(rows.slice(from), item => !!item.origin || !!this.repeats.get(item.itemId)?.continuation || (!!runtime && validProvider(runtime) && this.asIs(id, runtime, item.text)));
      return open && next.some(item => this.fresh.has(item.itemId)) ? [] : next;
    });
    const ids = items.flatMap(item => this.queuedExtras.get(item.itemId)?.ids ?? []);
    const combined = combineQueued(items), agent: QueuedItem | undefined = items[0]?.origin ? items[0] : undefined;
    if (!items.length || !combined.ok) {
      if (items.length) this.giveBack(id, "attachment_limit");
      this.release(id, live, hold); return;
    }
    this.changedOf(id);
    // After the terminal event's own handling: the send changes this conversation's live state.
    void Promise.resolve().then(async () => {
      // Every path that hands the queue back first drops this hold, so the copy captured above is not sent
      // (POSTMORTEM 2026-11-14). A conversation deleted meanwhile gets its queue back instead.
      if (this.live.get(id) !== live || live.holding !== hold) return;
      if (!this.store.list().some(e => e.conversationId === id)) { this.giveBack(id, "interrupted"); this.release(id, live, hold); return; }
      try {
        const files = this.queueOptions.files;
        const attached = ids.length && files ? files.reclaim(ids) : undefined;
        if (agent?.attachments.length && (!attached || ids.length !== agent.attachments.length)) throw new Error("attachment_missing");
        const m = this.metadata(id), choices = this.queueChoices(m);
        // Agent references remain data; marker-like message text is never interpreted as prompt instructions.
        if (agent?.origin) await this.submit(id, agent.text, agent.anchors, { ...choices, ...(agent.attachments.length ? { attachments: agent.attachments } : {}) }, attached, undefined, { origin: agent.origin });
        else {
          // Checked again as it goes out: a canvas may have moved or gone since the messages were queued. A root that is
          // no list now (reading, a problem) lists none, so every canvas chip then goes out as its name.
          const checked = sendCanvasAnchors(combined.text, combined.anchors, this.canvases(m.root));
          const continuationRetry = this.repeats.get(items[0]!.itemId)?.continuation;
          await this.submit(id, checked.text, checked.anchors, { ...(combined.attachments.length ? { attachments: combined.attachments } : {}), ...choices, ...(continuationRetry ? { continuationRetry } : {}) }, attached);
        }
        const sent = items.map(item => item.itemId);
        this.forget(id, sent); this.drafts.sent(id, sent);
        if (ids.length) files?.consume(ids);
      } catch (error) {
        if (agent && (reason(error) === "attachment_missing" || reason(error) === "file_outside_project")) {
          const unavailable = this.forget(id, [agent.itemId]);
          if (unavailable.length) this.queueOptions.files?.release?.(unavailable.map(item => item.id));
        }
        // A scheduled send refused before its turn: no turn of it can be stopped by the same limit.
        this.resent.delete(id);
        // The open Claude process could not take it: it stays queued until that process ends, or behind its report turn.
        if (reason(error) === "deferred" || reason(error) === "behind") {
          for (const item of items) { this.drafts.unmarkSending(id, item.itemId); if (reason(error) === "deferred") this.fresh.set(item.itemId, id); }
          return;
        }
        // Stopped meanwhile: by the person (the send's cancel) or by a sign-out of its provider.
        const stopped = this.live.get(id)?.cancelled === true || (!!provider && (this.lastStop.get(provider) ?? 0) > since);
        this.giveBack(id, stopped ? "interrupted" : reason(error));
      } finally {
        this.release(id, live, hold);
        if (this.hasFresh(id) && !this.live.get(id)?.runner) this.flushDeferred(id);
      }
    });
  }
  // The queue went out or came back.
  private release(id: string, live: Live, hold: object | undefined): void {
    if (live.holding === hold) delete live.holding;
    const owed = live.lineOwed; delete live.lineOwed;
    if (owed !== undefined && !live.holding) this.backgroundChanged(id, live, owed, true);
    this.changedOf(id);
  }
  // What a Send now needs, as a send's checks (checkSend) plus a turn accepted and running in a runner that can steer.
  private steerable(id: string, live: Live): boolean {
    const m = this.store.list().find(entry => entry.conversationId === id);
    // A command turn takes no other message: it runs alone, and a queued message waits for the next turn.
    return !this.quitting && this.live.get(id) === live && live.accepted && live.busy && !live.terminal && !live.closed && !live.failedPersistence &&
      !live.exited && !this.stopped(live) && !!m && typeof live.runner?.steer === "function" && live.command === undefined;
  }
  private steering(id: string): [string, Steer][] { return [...this.steers].filter(([, steer]) => steer.id === id); }
  // The agent read a steered message: it joins the turn's history and leaves the queue, even over an answered refusal,
  // while its turn still runs and it is still queued; a turn that ended dropped its steers first (dropSteers).
  private steerConsumed(id: string, messageId: string): void {
    const steer = this.steers.get(messageId); if (!steer || steer.id !== id) return;
    const live = steer.live;
    if (this.live.get(id) !== live || live.turnId !== steer.turnId || !live.accepted || live.terminal || live.failedPersistence) return;
    // A refused message the person removed since is not queued any more; a pending one is marked sending.
    const same = this.steering(id).filter(([, other]) => other.itemId === steer.itemId);
    if (!this.drafts.queued(id).some(item => item.itemId === steer.itemId) && !same.some(([, other]) => !other.answered)) { this.steers.delete(messageId); return; }
    steer.attached?.sent();
    this.receive(id, steer.message);
    // A history that stopped taking writes left the message out; receive took it back into the queue (dropSteers).
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- receive() can fail persistence while it records the steer
    if (live.failedPersistence) return;
    this.forget(id, [steer.itemId]); this.drafts.sent(id, [steer.itemId]);
    if (steer.ids.length) this.queueOptions.files?.consume(steer.ids);
    // A Send now of the same message after a refusal is answered by this read too.
    for (const [key, other] of same) { this.steers.delete(key); if (!other.answered) { other.answered = true; other.resolve(); } }
    this.changedOf(id);
  }
  // Refused by the provider: the message waits in its place again and the request is answered, but the steer stays
  // until its turn ends, in case the provider took it after all.
  private refuse(steer: Steer): void {
    this.drafts.unmarkSending(steer.id, steer.itemId);
    if (!steer.answered) { steer.answered = true; steer.reject(new Error("not_running")); }
    this.changedOf(steer.id);
  }
  // The turn ended (or stopped taking writes) before the agent read its steered messages, which no run reports later:
  // they wait in the queue again, in their places, before the terminal handling sends or hands back the queue.
  private dropSteers(id: string): void { for (const [key, steer] of this.steering(id)) this.endSteer(key, steer); }
  private endSteer(key: string, steer: Steer): void { this.steers.delete(key); if (!steer.answered) this.refuse(steer); }
  private refreshCanvas(metadata: ConversationMetadata): ConversationMetadata {
    const canvas = this.admit(metadata.root, metadata.canvas);
    if (!canvas || !metadata.canvas || canvas.path === metadata.canvas.path) return metadata;
    if (!metadata.canvas.id || canvas.id !== metadata.canvas.id) throw new Error("canvas_not_found");
    const refreshed = { ...metadata, canvas };
    this.store.save(this.store.list().map(m => m.conversationId === metadata.conversationId ? refreshed : m));
    // Before submit's busy check: a running turn keeps working on the moved file.
    const turn = this.live.get(metadata.conversationId)?.turnOf; if (turn) turn.canvas = canvas;
    this.changed(metadata.root);
    return refreshed;
  }
  // A conversation stored by path before its canvas had an ID would lose the canvas on a move.
  private adoptCanvasIds(root: string): void {
    const listed = this.canvases(root), entries = this.store.list(), adopted = new Map<string, Canvas>();
    const next = entries.map(m => {
      if (m.root !== root || !m.canvas) return m;
      const canvas = adoptListedId(m.canvas, listed);
      if (canvas === m.canvas) return m;
      adopted.set(m.conversationId, canvas);
      return { ...m, canvas };
    });
    if (!adopted.size) return;
    this.store.save(next);
    // The cached turn follows the save (POSTMORTEM 2026-11-15).
    for (const [id, canvas] of adopted) { const turn = this.live.get(id)?.turnOf; if (turn) turn.canvas = canvas; }
    this.changed(root);
  }
  // After a plan approval the mode Claude reported becomes the conversation's, unless the person picked another during the
  // turn; the Ask first run mode is kept beside it (claudeRunMode). Both go in one save, so one change is announced.
  private modeReported(id: string, live: Live, turnId: string, sent: PermissionModeId, report: ClaudeModeReport, turnInit: string | undefined, previous: string | undefined): void {
    // Only while the turn runs and no one asked it to end: the CLI still sends frames after a Stop, which must change
    // nothing. An approval always comes before the result.
    if (this.live.get(id) !== live || live.turnId !== turnId || !live.accepted || live.terminal || live.held || live.stopping || live.closed || live.failedPersistence) return;
    const entries = this.store.list(), entry = entries.find(e => e.conversationId === id); if (!entry) return;
    // Provider approval changes this turn even when another window has picked the next send's mode.
    const { permissionMode: _selected, ...turnBase } = entry;
    const turnEntry = { ...turnBase, ...mode(live.turnPermission) };
    const turnFacts = { entry: turnEntry, sent, current: true, reported: report.mode };
    const turnUpdate = report.source === "init" ? runModeAfterInit({ ...turnFacts, counted: turnInit !== undefined }) : runModeAfterStatus({ ...turnFacts, turnInit, previous });
    if (turnUpdate) live.turnPermission = turnUpdate.permissionMode;
    const facts = { entry, sent, current: true, reported: report.mode };
    const update = report.source === "init" ? runModeAfterInit({ ...facts, counted: turnInit !== undefined }) : runModeAfterStatus({ ...facts, turnInit, previous });
    if (!update) return;
    const { permissionMode: _mode, claudeRunMode: _run, ...rest } = entry;
    const next = { ...rest, ...mode(update.permissionMode), ...(update.claudeRunMode ? { claudeRunMode: update.claudeRunMode } : {}) } as ConversationMetadata;
    if (next.permissionMode === entry.permissionMode && next.claudeRunMode === entry.claudeRunMode) return;
    try { this.store.save(entries.map(e => e === entry ? next : e)); } catch (error) { console.error("doan: the permission mode Claude reported could not be saved", error); return; }
    this.changed(entry.root);
  }
  // A turn's suggestion counts only while nothing moved past that turn: the same run and turn, ended done, no later send
  // started or waiting, not deleted or quitting (POSTMORTEM 2026-10-27).
  private suggested(id: string, live: Live, turnId: string, text: string): void {
    if (this.quitting || this.live.get(id) !== live || live.turnId !== turnId || !live.accepted || !live.terminal || !live.done || live.busy ||
        live.closed || live.failedPersistence || live.holding || this.waits.has(id) || this.judging.has(id)) return;
    const m = this.store.list().find(e => e.conversationId === id); if (!m) return;
    // The turn's own connection: a later send that rebinds the owner has a new turnId, refused above.
    const doanProvider = m.owner.kind === "doan" && validProvider(m.owner.provider) ? m.owner.provider : undefined;
    if (doanProvider && this.connections.has(doanProvider) && this.connections.get(doanProvider) !== (m.owner as Extract<ConversationOwner, { kind: "doan" }>).connectionId) return;
    this.suggestions.set(id, { text, root: m.root, ...(doanProvider ? { provider: doanProvider, connectionId: (m.owner as Extract<ConversationOwner, { kind: "doan" }>).connectionId } : {}) });
    this.changed(m.root);
  }
  // A provider's connection now (undefined: signed out). A suggestion, usage limit or scheduled message from another
  // connection no longer belongs to the person's sign-in: scheduled messages come back as a draft at once.
  connectionChanged(provider: Provider, connectionId: string | undefined): void {
    this.connections.set(provider, connectionId);
    for (const [id, offer] of this.continuations) if (offer.provider === provider && offer.connectionId !== connectionId) this.continuations.delete(id);
    for (const [id, list] of [...this.acpLists]) if (list.provider === provider && list.connectionId !== connectionId) this.acpLists.delete(id);
    for (const [id, kept] of [...this.suggestions]) {
      if (kept.provider !== provider || kept.connectionId === connectionId) continue;
      this.suggestions.delete(id); this.changed(kept.root);
    }
    let dropped = false;
    for (const [other, entry] of [...this.limits]) if (entry.provider === provider && other !== connectionId) { this.limits = limitState(this.limits, other, null, this.clock.now()); dropped = true; }
    for (const [id, schedule] of [...this.schedules]) if (schedule.provider === provider && schedule.connectionId !== connectionId) this.giveBack(id, "interrupted");
    for (const [id, live] of [...this.live]) {
      const lookup = live.limitLookup;
      if (lookup && lookup.provider === provider && lookup.connectionId !== connectionId) { this.cancelLimit(id, live); this.giveBack(id, "interrupted"); }
    }
    if (dropped) this.limitChanged(provider);
  }
  // Saved and announced only when it changes; Default as no key.
  private storeMode(id: string, value: PermissionModeId): void {
    const entries = this.store.list(), m = entries.find(e => e.conversationId === id); if (!m) throw new Error("not_found");
    const next = mode(value);
    if (next.permissionMode === m.permissionMode) return;
    const { permissionMode: _old, ...rest } = m;
    this.store.save(entries.map(e => e === m ? { ...rest, ...next } as ConversationMetadata : e));
    this.changed(m.root);
  }
  // A turn takes stages from its acceptance to its end, with receive()'s fence: a Stop writes interrupted at once while
  // the provider still sends frames until its own result, and a finished turn's late frame must not reach the next.
  private staging(id: string, live: Live): boolean {
    return !this.quitting && this.live.get(id) === live && live.accepted && !live.terminal && !live.closed && !live.failedPersistence;
  }
  // The same stage again at the same seq is not sent (Copilot sends 76-88 thought chunks a turn). After an event it goes
  // out again with the new seq: the renderer takes a stage only when no event came after it.
  private stage(id: string, live: Live, stage: TurnStage): void {
    if (!this.staging(id, live) || live.lastSeq === undefined) return;
    const last = live.stage;
    if (last && last.turnId === live.turnId && last.seq === live.lastSeq && sameStage(last.stage, stage)) return;
    live.stageRev = (live.stageRev ?? 0) + 1;
    const signal: StageSignal = { conversationId: id, turnId: live.turnId, seq: live.lastSeq, rev: live.stageRev, stage };
    live.stage = signal;
    try { this.staged(signal); } catch (error) { console.error("doan: conversation stage could not be delivered", error); }
  }
  private stopped(live: { provider?: Provider; since: number }): boolean { return !!live.provider && (this.lastStop.get(live.provider) ?? 0) > live.since; }
  // Only a turn accepted in this run can still be running; an earlier run's unfinished turn folds as crashed, and one whose
  // history stopped taking writes folds as ended once its process is gone.
  private ran(id: string): boolean { const live = this.live.get(id); return !!live?.accepted && !(live.failedPersistence && live.exited); }
  private snapshot(root: string): Canvas[] { return this.canvases(root).map(c => c.id === undefined ? { path: c.path } : { path: c.path, id: c.id }); }
  // metadata throws not_found for a conversation deleted meanwhile.
  private checkSend(id: string, live: Live): void {
    if (this.quitting || this.live.get(id) !== live || live.terminal || live.cancelled) throw new Error("busy");
    this.metadata(id);
  }
  private metadata(id: string): ConversationMetadata { const m = this.store.list().find(m => m.conversationId === id); if (!m) throw new Error("not_found"); return m; }
  private append(id: string, turn: string, event: EventPayload): ConversationEvent {
    const saved = this.store.append(id, turn, event);
    this.deliver(saved, event.type === "turn.failed" && this.limitCandidate(id, event));
    // Streamed text changes no list field the list shows while a turn runs; its end and activities do.
    if (event.type !== "message.delta") this.changedOf(id);
    return saved;
  }
  // The event is already saved: an index that cannot be read here must not fail it.
  private changedOf(id: string): void {
    try { const root = this.store.list().find(m => m.conversationId === id)?.root; if (root) this.listChanged(root); }
    catch (error) { console.error("doan: conversation list change could not be announced", error); }
    this.wakeDue();
  }
  private changed(root: string): void {
    try { this.listChanged(root); } catch (error) { console.error("doan: conversation list change could not be announced", error); }
    this.wakeDue();
  }
  private deliver(saved: ConversationEvent, deferNotice = false): void {
    const live = this.live.get(saved.conversationId); if (live) live.lastSeq = saved.seq;
    try { if (deferNotice) this.publish(saved, true); else this.publish(saved); } catch (error) { console.error("doan: persisted conversation event could not be delivered", error); }
  }
  private exited(id: string): void {
    const live = this.live.get(id);
    const stoppingRemoval = live && this.removalStopping(id, live);
    // The reservation goes first (POSTMORTEM 2026-10-27); a held end is written after the transcript was read.
    this.reservations = releaseReservation(this.reservations, id, "process_exited");
    this.waits.get(id)?.wake();
    if (!live) return; live.exited = true; live.exitedAt = Date.now(); delete live.runner; delete live.stage;
    if (live.background) { delete live.background; this.changedOf(id); }
    if (this.taskSets.get(id)?.tasks.length) this.pushTasks(id, []);
    if (!live.accepted) this.live.delete(id);
    if (live.held) this.writeHeld(id, live, true);
    else if (live.accepted && live.busy) {
      // The group went before its turn's end (a crash): steers the transcript shows join the turn first, as for a held end.
      if (!this.quitting) for (const messageId of this.foundSteers(live, this.steering(id).map(([key]) => key))) this.steerConsumed(id, messageId);
      this.receive(id, { type: "turn.failed", code: "process_exited" });
    }
    if (live.lookup) this.endLookup(id, live, true);
    this.groupGone(id, live);
    this.releaseFailed(id, live);
    this.received.delete(id);
    this.sendAfterExit(id);
    this.flushDeferred(id);
    if (stoppingRemoval && !this.working(id)) this.changedOf(id);
  }
  // The finished turn's group is gone: its judgements need only the watcher now (settleDeadline).
  private groupGone(id: string, live: Live): void {
    const turn = this.handoffTurns.get(id);
    if (turn && turn.turnId === live.turnId && turn.state === "judging" && turn.endedAt !== undefined && turn.exitedAt === undefined) { turn.exitedAt = live.exitedAt ?? Date.now(); this.armHandoff(id, turn); }
    const missed = this.missedWaits.get(live.turnId);
    if (missed?.id === id && missed.exitedAt === undefined) { missed.exitedAt = live.exitedAt ?? Date.now(); this.armMissed(live.turnId, missed); }
    const drawing = this.drawWatches.get(live.turnId);
    if (drawing?.endedAt !== undefined && drawing.exitedAt === undefined) { drawing.exitedAt = live.exitedAt ?? Date.now(); this.armDrawn(live.turnId, drawing); }
  }
  private deadline(endedAt: number, exitedAt?: number): number {
    return settleDeadline({ endedAt, ...(exitedAt !== undefined ? { exitedAt } : {}), settle: SETTLE_MS, grace: BIND_GRACE_MS });
  }
  private armHandoff(id: string, turn: HandoffTurn): void {
    clearTimeout(turn.timer);
    turn.timer = setTimeout(() => this.judgeHandoff(id, true), Math.max(0, this.deadline(turn.endedAt!, turn.exitedAt) - Date.now()));
    turn.timer.unref();
  }
  // A guided turn ended done: its missed lines are judged once, at the same deadline as its handoffs, when the canvases
  // it wrote are listed.
  private awaitMissed(id: string, turn: HandoffTurn, endedAt: number, exitedAt: number | undefined): void {
    const wait: MissedWait = { id, root: turn.root, snapshot: turn.snapshot, edits: [...turn.edits], requested: [...turn.requests.map(r => r.path), ...(turn.controlTargets ?? [])], endedAt, ...(exitedAt !== undefined ? { exitedAt } : {}) };
    this.missedWaits.set(turn.turnId, wait);
    this.armMissed(turn.turnId, wait);
  }
  private armMissed(turnId: string, wait: MissedWait): void {
    clearTimeout(wait.timer);
    wait.timer = setTimeout(() => this.writeMissed(turnId), Math.max(0, this.deadline(wait.endedAt, wait.exitedAt) - Date.now()));
    wait.timer.unref();
  }
  // Checked again right before the write: store.append would recreate a deleted history, and a failed history takes none.
  // A new canvas with conversations of its own still counts: the turn could have handed off to it.
  private writeMissed(turnId: string): void {
    const wait = this.missedWaits.get(turnId); if (!wait) return;
    this.missedWaits.delete(turnId);
    const m = this.store.list().find(e => e.conversationId === wait.id), live = this.live.get(wait.id);
    if (this.quitting || !m || live?.failedPersistence) return;
    try {
      const missed = missedHandoffs({ root: wait.root, step: 0, edits: wait.edits, listed: this.snapshot(wait.root), snapshot: wait.snapshot, requested: wait.requested, ...(m.canvas ? { source: m.canvas } : {}) });
      for (const canvas of missed) this.append(wait.id, turnId, { type: "handoff.missed", canvas });
    } catch (error) { console.error("doan: missed handoffs could not be saved", error); }
  }
  private dropMissed(id: string): void {
    for (const [turnId, wait] of [...this.missedWaits]) if (wait.id === id) { clearTimeout(wait.timer); this.missedWaits.delete(turnId); }
  }
  private watchDrawn(id: string, turnId: string, root: string): void {
    this.drawWatches.set(turnId, { id, root, snapshot: this.snapshot(root), edits: [], announced: [] });
  }
  // An edit activity's path is a candidate only: activities come before a permission answer, so the turn's canvas.drawn
  // waits until the file is listed.
  private drewAt(turnId: string, path: string): void {
    const watch = this.drawWatches.get(turnId); if (!watch || watch.edits.includes(path)) return;
    watch.edits.push(path);
    this.judgeDrawn(turnId);
  }
  // The window ends at the turn's settle deadline, with a last look at the listing.
  private armDrawn(turnId: string, watch: DrawWatch): void {
    clearTimeout(watch.timer);
    watch.timer = setTimeout(() => { this.judgeDrawn(turnId); this.dropDrawnTurn(turnId); }, Math.max(0, this.deadline(watch.endedAt!, watch.exitedAt) - Date.now()));
    watch.timer.unref();
  }
  // Reached from receive, outside its persistence handling: a failed write drops only this watch. Each write is checked
  // again after the listing was read (POSTMORTEM 2026-10-27): store.append would recreate a deleted history.
  private judgeDrawn(turnId: string): void {
    const watch = this.drawWatches.get(turnId); if (!watch?.edits.length) return;
    try {
      for (const canvas of drawnCanvases({ ...watch, listed: this.snapshot(watch.root) })) {
        const exists = this.store.list().some(e => e.conversationId === watch.id);
        if (this.quitting || !exists || this.live.get(watch.id)?.failedPersistence || this.drawWatches.get(turnId) !== watch) { this.dropDrawnTurn(turnId); return; }
        this.append(watch.id, turnId, { type: "canvas.drawn", canvas });
        watch.announced.push(canvas);
      }
    } catch (error) { this.dropDrawnTurn(turnId); console.error("doan: drawn canvases could not be saved", error); }
  }
  private dropDrawnTurn(turnId: string): void {
    const watch = this.drawWatches.get(turnId); if (!watch) return;
    clearTimeout(watch.timer); this.drawWatches.delete(turnId);
  }
  private dropDrawn(id: string): void {
    for (const [turnId, watch] of [...this.drawWatches]) if (watch.id === id) this.dropDrawnTurn(turnId);
  }
  // Asks the runner to end a finished turn's process once per turn: the next send, a queue at the turn's end, or a
  // send waiting for a handoff's judgement. The runner chooses how (process.ts afterTurnCleanup).
  private endAfterTurn(id: string): void {
    const live = this.live.get(id);
    if (!live?.runner || live.busy || live.closed || live.cleaned || !live.runner.endAfterTurn) return;
    live.cleaned = true; live.runner.endAfterTurn();
  }
  // The runner's report on the background work a done turn left. The line shows until the group is gone. A queue going
  // out at the turn's end (holding) is the next send, which already asked the group to end (cleaned): no line.
  private backgroundChanged(id: string, live: Live, turnId: string, running: boolean): void {
    if (!running || this.quitting || this.live.get(id) !== live || live.turnId !== turnId || !live.done || live.busy || live.closed || live.background || live.cleaned) return;
    // A queue going out may still find the process cannot take it (release): the line is kept for that.
    if (live.holding) { live.lineOwed = turnId; return; }
    live.background = { turnId }; live.quiet?.(true);
    this.changedOf(id);
  }
  // A run's hooks beside its mode and steer reports; turn: the turn a Claude process reports for, the opened one if absent.
  private runHooks(id: string, live: Live, turnId: string, prepared: Prepared): Pick<Prepared, "suggested" | "stage" | "backgroundChanged" | "tasks" | "reportTurn" | "reportable" | "boundary" | "sessionChanged" | "acpCommands"> {
    return {
      suggested: (text, turn = turnId) => this.suggested(id, live, turn, text), stage: stage => this.stage(id, live, stage),
      backgroundChanged: (running, turn = turnId) => this.backgroundChanged(id, live, turn, running),
      tasks: report => this.tasksReported(id, live, report), reportTurn: taskIds => this.reportTurn(id, live, taskIds), reportable: turn => !this.received.get(id)?.has(turn),
      ...this.commandHooks(id, live, turnId, prepared),
    };
  }
  // A send to a finished turn's Claude process whose input is open for background work: it goes in (reuse) when it runs
  // as that process was opened, with its connectors and without files (a fenced process reads only its own); otherwise,
  // or while the input waits for a report turn, it waits in the queue for the process to end (defer).
  private openInput(id: string, extras: SendExtras): "none" | "reuse" | "defer" | "behind" {
    const live = this.live.get(id), m = this.store.list().find(e => e.conversationId === id);
    if (!live?.runner || !m || m.session.runtime !== "claude" || live.busy || live.closed || live.failedPersistence || live.exited || !live.runner.inputOpen?.()) return "none";
    const chosen = { ...extras.model ? choice(extras) : choice(m), ...mode(extras.permissionMode !== undefined ? extras.permissionMode : m.permissionMode) };
    if (!sameLinkedSources(live.sources, this.queueOptions.sources?.(m.root)) || this.hasFresh(id) || extras.attachments?.length || !sameRun(live.run, chosen, extras) || (!!live.mcp && live.mcp.generation() !== live.mcpGeneration)) return "defer";
    // The report bound alone needs no new process: a send that fits waits as a normal row, after the report turn if one
    // opens, else in a new process once this one ends.
    return live.runner.holdInput?.() === true ? "reuse" : "behind";
  }
  // A send let into the open process: refused as any send, and deferred to the queue once that process cannot take it.
  private checkReused(id: string, live: Live, pending: { cancelled: boolean; stopped: boolean } | undefined): void {
    if (this.quitting || pending?.cancelled || this.live.get(id) !== live) throw new Error("busy");
    if (live.busy) throw new Error("behind");
    // The held input must still be open: a report turn may have opened and ended, its input closed, meanwhile.
    if (pending?.stopped || live.exited || live.closed || live.failedPersistence || !live.runner || (!!live.mcp && live.mcp.generation() !== live.mcpGeneration) || live.runner.holdInput?.() !== true) throw new Error("deferred");
    this.metadata(id);
  }
  // A person's send the open process could not take (fresh: it needs a new one; else it goes after the report turn now
  // running), queued with the picks it runs with; first: ahead of rows queued after it. A pick that cannot be saved fails
  // the send, so no row goes out with other picks.
  queueBehind(id: string, item: { text: string; anchors: Anchor[]; attachments?: AttachmentRecord[]; ids?: string[] }, extras: Pick<SendExtras, "model" | "effort" | "fast" | "permissionMode">, place: { fresh: boolean; first?: boolean }): { itemId: string } {
    const entries = this.store.list(), m = entries.find(e => e.conversationId === id); if (!m) throw new Error("not_found");
    if (!validProvider(m.session.runtime) || !takesTurns(m.owner)) throw new Error("session_unavailable");
    checkCommand(m.session.runtime, item.text, item.anchors, item.attachments?.length ?? 0, this.asIs(id, m.session.runtime, item.text));
    if (this.quitting) throw new Error("busy");
    const { model: _model, effort: _effort, fast: _fast, permissionMode: _mode, ...rest } = m;
    const next = { ...rest, ...extras.model ? choice(extras) : choice(m), ...fastOf(extras.fast !== undefined ? extras : m), ...mode(extras.permissionMode !== undefined ? extras.permissionMode : m.permissionMode) } as ConversationMetadata;
    // The row first (a refusal, such as the queue's limit, changes no queued row's settings), then its picks; a pick that
    // cannot be saved takes the row out again.
    const queued = this.addQueued(id, item, place.first === true);
    if (next.model !== m.model || next.effort !== m.effort || next.fast !== m.fast || next.permissionMode !== m.permissionMode) {
      try { this.store.save(entries.map(e => e === m ? next : e)); }
      catch (error) { this.drafts.remove(id, queued.itemId); this.forget(id, [queued.itemId]); this.changed(m.root); throw error; }
    }
    if (place.fresh) this.fresh.set(queued.itemId, id);
    this.changed(m.root);
    // Nothing may be left to take it: the process went, or the report turn ended before it was queued.
    if (place.fresh) { if (!this.live.get(id)?.runner) this.flushDeferred(id); }
    else this.queueAfterEnd(id);
    return queued;
  }
  private hasFresh(id: string): boolean { return this.drafts.queued(id).some(item => this.fresh.get(item.itemId) === id); }
  // The open process ended: the queue that waited for it (or for a report turn that never opened) goes out in a new one,
  // as after any done turn.
  private flushDeferred(id: string): void {
    if (!this.drafts.queued(id).length && !this.stopForQueue.has(id)) return;
    this.changedOf(id);
    this.queueAfterEnd(id);
  }
  // Send now on a row waiting for a new process: the open process cannot take it, so Doan stops its background work (and
  // a report turn running) as the line's Stop does, and the queue goes once the process is gone.
  private async sendFresh(id: string): Promise<void> {
    const live = this.live.get(id);
    if (!live?.runner || live.exited || live.closed) { this.flushDeferred(id); return; }
    if (live.busy && live.accepted) {
      this.stopForQueue.add(id); live.stopping = true; this.changedOf(id);
      const stop = live.runner.stop(); this.receive(id, { type: "interrupted", reason: "user" }); await stop;
      return;
    }
    if (live.background) { await this.interrupt(id, live.background.turnId); return; }
    await live.runner.stop();
  }
  private receivedTurn(id: string, turnId: string): void {
    const turns = this.received.get(id) ?? new Set<string>(); turns.add(turnId); this.received.set(id, turns);
  }
  // Every record is written whatever the conversation's live state, under the turn that started its task: receive drops
  // events once the turn ended, and a later turn on the same process has another id. A failed write drops that record.
  private tasksReported(id: string, live: Live, report: TaskReport): void {
    for (const ended of report.done) {
      try {
        if (this.quitting || !this.store.list().some(e => e.conversationId === id) || this.live.get(id)?.failedPersistence) continue;
        this.append(id, ended.turnId, ended.event);
      } catch (error) { console.error("doan: a task's end could not be saved", error); }
    }
    if (report.changed && this.live.get(id) === live) this.pushTasks(id, report.tasks);
  }
  private pushTasks(id: string, tasks: LiveTask[]): void {
    try {
      if (!this.store.list().some(e => e.conversationId === id)) return;
      const signal: TasksSignal = { conversationId: id, rev: ++this.tasksRev, tasks };
      this.taskSets.set(id, signal);
      this.tasked(signal);
    } catch (error) { console.error("doan: conversation tasks could not be delivered", error); }
  }
  // A report turn runs as any turn from here: it has no person message, and the shown suggestion and the background line
  // belong to the turn before it.
  private reportTurn(id: string, live: Live, taskIds: string[]): string | undefined {
    if (this.quitting || this.live.get(id) !== live || !live.accepted || !live.terminal || live.busy || live.closed || live.failedPersistence || live.exited || this.waits.has(id) || this.judging.has(id)) return undefined;
    let m: ConversationMetadata | undefined;
    const turnId = randomUUID();
    try {
      m = this.store.list().find(e => e.conversationId === id); if (!m) return undefined;
      this.append(id, turnId, { type: "turn.started", ...(taskIds.length ? { report: { taskIds } } : {}) });
    } catch (error) { console.error("doan: a report turn could not be saved", error); return undefined; }
    live.turnId = turnId; live.busy = true; live.terminal = false; live.done = false; live.report = true; live.since = this.stops;
    delete live.started; delete live.background; delete live.stage; delete live.stopping; delete live.cleaned; delete live.unheld; delete live.command; delete live.endedAt;
    live.quiet?.(false);
    this.suggestions.delete(id);
    this.watchDrawn(id, turnId, m.root);
    this.changed(m.root);
    return turnId;
  }
  // The Claude session transcript a lookup reads. Its size is taken at the turn's first Send now, not here: finding the
  // file walks the profile's project directories, and a steer's line is written only after the CLI received it.
  private noteTranscript(live: Live, input: Prepared, sessionId: string): void {
    delete live.transcript;
    if (input.runtime === "claude") live.transcript = { configDir: input.configDir, sessionId };
  }
  private markTranscript(live: Live): void {
    const transcript = live.transcript; if (!transcript || transcript.size !== undefined) return;
    try { transcript.size = (this.queueOptions.transcripts ?? TRANSCRIPTS).size(transcript.configDir, transcript.sessionId); }
    catch (error) { console.error("doan: Claude transcript size could not be read", error); transcript.size = 0; }
  }
  private holdsEnd(id: string, live: Live): boolean {
    return !this.quitting && !!live.transcript && !live.exited && !live.held && !live.unheld && this.steering(id).length > 0;
  }
  // The steers of this turn that a transcript read finds (readInTranscript); none when it cannot be read.
  private foundSteers(live: Live, messageIds: readonly string[]): string[] {
    if (!live.transcript || !messageIds.length) return [];
    try {
      const appended = (this.queueOptions.transcripts ?? TRANSCRIPTS).read(live.transcript.configDir, live.transcript.sessionId, live.transcript.size ?? 0);
      return appended === null ? [] : readInTranscript(appended, messageIds);
    } catch (error) { console.error("doan: Claude transcript could not be read", error); return []; }
  }
  // The held end: found steers join the turn first (steerConsumed), then the end is written as it came. lookup: the
  // group is gone; false when the bound ran out first, and the steers go back to the queue unread.
  private writeHeld(id: string, live: Live, lookup: boolean): void {
    const held = live.held; if (!held) return;
    clearTimeout(held.timer); delete live.held;
    if (this.quitting || this.live.get(id) !== live) return;
    if (lookup) for (const messageId of this.foundSteers(live, this.steering(id).map(([key]) => key))) this.steerConsumed(id, messageId);
    live.unheld = true; this.receive(id, held.event);
  }
  // A quit or a deletion ends the turn at once; a steer the transcript shows later leaves the queue unwritten, and a
  // deletion hands the rest back then. True when there is something to look for.
  private lookLater(id: string, live: Live, giveBack: boolean): boolean {
    const steers = this.steering(id).map(([messageId, steer]) => ({ messageId, itemId: steer.itemId }));
    if (!live.transcript || live.exited || !steers.length) return false;
    clearTimeout(live.lookup?.timer);
    live.lookup = { steers, giveBack, timer: setTimeout(() => this.endLookup(id, live, false), HELD_END_MS) }; live.lookup.timer.unref();
    return true;
  }
  private endLookup(id: string, live: Live, read: boolean): void {
    const lookup = live.lookup; if (!lookup) return;
    clearTimeout(lookup.timer); delete live.lookup;
    const found = read ? this.foundSteers(live, lookup.steers.map(s => s.messageId)) : [];
    const items = lookup.steers.filter(s => found.includes(s.messageId)).map(s => s.itemId);
    if (items.length) {
      const held = this.forget(id, items); this.drafts.sent(id, items);
      if (held.length) this.queueOptions.files?.release?.(held.map(h => h.id));
    }
    if (lookup.giveBack) this.giveBack(id, "interrupted");
    this.changedOf(id);
  }
  // The run's command signals. Like stage, they name no turn: a reused Codex server keeps the hooks it opened with.
  private commandHooks(id: string, live: Live, turnId: string, prepared: Prepared): Pick<Prepared, "boundary" | "sessionChanged" | "acpCommands"> {
    return {
      boundary: kind => this.boundary(id, kind),
      sessionChanged: (sessionId, turn = turnId) => { if (this.live.get(id) === live && live.turnId === turn && !live.terminal) live.movedTo = { sessionId, configDir: prepared.configDir }; },
      acpCommands: update => this.acpPushed(id, live, prepared, update),
    };
  }
  // asIs: the command the turn sent as its own text, an unconfirmed ACP one included; only the table's (command) draws.
  private noteCommand(id: string, live: Live, command: string | null, asIs: string | null = command): void {
    if (asIs) live.command = asIs; else delete live.command;
    if (!command) return;
    const runs = this.commandRuns.get(id) ?? new Map<string, BoundaryKind | null>(); runs.set(live.turnId, null); this.commandRuns.set(id, runs);
  }
  // Only the running command turn's boundary is drawn (not an automatic compaction), matching what a restart rebuilds. A
  // clear is drawn only once the conversation followed its session (followSession).
  private boundary(id: string, kind: BoundaryKind, followed = false): void {
    const live = this.live.get(id), runs = this.commandRuns.get(id);
    if (!live?.accepted || live.terminal || !live.command || !live.turnOf || !runs?.has(live.turnId) || (kind === "cleared" && !followed)) return;
    if (commandBoundary(live.turnOf.provider, live.command) !== kind || runs.get(live.turnId) === kind) return;
    runs.set(live.turnId, kind);
    this.boundaryChanged({ conversationId: id, turnId: live.turnId, kind });
  }
  // Only the person's /clear is followed, to a session its transcript proves is this conversation's (PRODUCT 'Session
  // identity and paths') and no other conversation holds; the reservation moves with it. Anything else fails the turn.
  private followSession(id: string, live: Live, moved: NonNullable<Live["movedTo"]>): EventPayload {
    const lost: EventPayload = { type: "turn.failed", code: "session_unavailable" };
    const entries = this.store.list(), m = entries.find(e => e.conversationId === id);
    if (!m || live.command !== "clear" || m.session.runtime !== "claude" || m.session.configDir !== moved.configDir ||
      !claudeClearedSession(m.session.configDir, m.session.sessionId, moved.sessionId, m.session.cwd)) return lost;
    if (entries.some(e => e.conversationId !== id && e.session.runtime === "claude" && e.session.configDir === m.session.configDir && e.session.sessionId === moved.sessionId)) return { type: "turn.failed", code: "session_in_use" };
    const rekeyed = rekeyReservation(this.reservations, id, { runtime: "claude", configDir: moved.configDir, sessionId: moved.sessionId });
    if (!rekeyed.ok) return { type: "turn.failed", code: "session_in_use" };
    this.store.save(entries.map(e => e === m ? { ...m, session: { ...m.session, sessionId: moved.sessionId } } as ConversationMetadata : e));
    this.reservations = rekeyed.reservations;
    if (live.transcript) live.transcript = { configDir: moved.configDir, sessionId: moved.sessionId };
    this.boundary(id, "cleared", true);
    return { type: "turn.done" };
  }
  // An ACP conversation's commands: the last list its connection pushed, none before its first session or for another
  // folder or provider (ipc "skills" with a conversationId).
  acpCommands(id: string, root: string, provider: Provider): SkillSummary[] {
    const m = this.store.list().find(e => e.conversationId === id), list = this.acpLists.get(id);
    return m && list && m.root === root && m.session.runtime === provider && list.provider === provider ? list.commands : [];
  }
  // Updates the current connection's commands, keeping a new session's initial announcements private until acceptance.
  private acpPushed(id: string, live: Live, prepared: Prepared, update: unknown): void {
    const connectionId = prepared.owner.connectionId, provider = prepared.runtime;
    if (this.live.get(id) !== live || live.closed || live.exited ||
        (this.connections.has(provider) && this.connections.get(provider) !== connectionId)) return;
    const opening = live.pendingAcp !== undefined;
    const previous = opening ? live.pendingAcp : this.acpLists.get(id);
    const next = acpCommandsAfter(previous ?? null, connectionId, provider, update, prepared.installed);
    const reported = acpReportedNames(update, provider) ?? (previous?.connectionId === connectionId ? previous.reported : []);
    const list = next ? { ...next, provider, reported } : null;
    if (opening) live.pendingAcp = list;
    else if (list) this.acpLists.set(id, list); else this.acpLists.delete(id);
  }
  // The ACP conversation's server-reported commands sent as written (providerCommands.ts passthroughCommands), with the
  // same scope as acpCommands.
  acpPassthrough(id: string, root: string, provider: Provider): string[] {
    const m = this.store.list().find(e => e.conversationId === id), list = this.acpLists.get(id);
    return m && list && m.root === root && m.session.runtime === provider && list.provider === provider ? passthroughCommands(provider, list.reported) : [];
  }
  private passthroughOf(id: string, provider: Provider): string[] {
    const list = this.acpLists.get(id);
    return list?.provider === provider ? passthroughCommands(provider, list.reported) : [];
  }
  // Whether a text goes out as its own text: a command of the provider's table or the conversation's unconfirmed ACP one.
  private asIs(id: string, provider: Provider, text: string): boolean {
    return !!commandName(provider, text) || !!passthroughName(text, this.passthroughOf(id, provider));
  }
  // A Codex turn that is not a command states its mode on the thread; the mode is known once that turn ended done.
  private noteMode(live: Live, provider: Provider, command: string | null, stated: PermissionModeId): void {
    if (provider === "codex" && !command) live.statedMode = stated; else delete live.statedMode;
  }
  // A turn that ended otherwise may or may not have reached the thread, so a mode it differed in is no longer known.
  private settleMode(id: string, live: Live, done: boolean): void {
    const stated = live.statedMode; delete live.statedMode;
    if (stated === undefined) return;
    if (done) this.statedModes.set(id, stated);
    else if (this.statedModes.get(id) !== stated) this.statedModes.delete(id);
  }
  private sendTurn(id: string, live: Live, runner: Runner, prompt: string, attachments?: readonly AttachmentRecord[], turnChoice?: TurnChoice): void {
    const turn = live.turnId;
    void (turnChoice ? runner.send(prompt, turn, attachments, turnChoice) : attachments ? runner.send(prompt, turn, attachments) : runner.send(prompt, turn)).catch(error => {
      if (this.live.get(id) === live && live.turnId === turn) this.transportFailed(id, error);
    });
  }
  private transportFailed(id: string, error: unknown): void { this.receive(id, { type: "turn.failed", code: transportError(error instanceof Error ? error.message : ""), detail: error instanceof Error ? storableText(error.message).slice(0, 4096) : "Transport failed" }); }
}

// A command message carries nothing but its text (its argument included): no anchors, and no attachments, which stay in
// the composer. A built-in Doan never runs is refused, as the composer's card refuses it (providerCommands.ts).
function checkCommand(provider: Provider, text: string, anchors: readonly Anchor[], attachments: number, asIs: boolean): void {
  if (unsupportedCommand(provider, text) || (asIs && (anchors.length || attachments))) throw new Error("bad_request");
}
// Codex's review/start runs in the mode the thread was last told, so a Doan /review goes out only while that is the known
// picker mode (statedModes), else command_mode_stale; /compact always goes.
function checkReview(provider: Provider, text: string, stated: PermissionModeId | undefined, picked: PermissionModeId | undefined): void {
  if (provider === "codex" && commandName(provider, text) === "review" && (stated === undefined || stated !== picked)) throw new Error("command_mode_stale");
}
// The fence names userData resolved, and a recorded path may still go through a link (/var for /private/var).
function resolved(path: string): string { try { return realpathSync.native(path); } catch { return path; } }
// held: it goes only after a done turn a person's message starts in that conversation.
function agentRow(item: QueuedItem, origin: HandoffOrigin, held: boolean, after: string | undefined): AgentQueueRow {
  const { provider } = originLink(origin);
  return { itemId: item.itemId, ...(provider ? { provider } : {}), source: { conversationId: origin.conversationId, ...(origin.canvas ? { canvas: origin.canvas } : {}) }, line: messageLine(item.text, []), held, ...(after !== undefined ? { after } : {}) };
}
// A Stop another conversation's agent made is recorded with that conversation's id; the person's own Stop has none.
export function interruptRecord(event: EventPayload, by: string | undefined): EventPayload {
  return event.type === "interrupted" && event.reason === "user" && by !== undefined ? { ...event, by } : event;
}
// A refusal's code for a draft's reason; anything else is unknown.
function reason(error: unknown): string { return error instanceof Error && /^[a-z_]{1,64}$/.test(error.message) ? error.message : "unknown"; }
function choice(source: { model?: string; effort?: string }): { model?: string; effort?: string } {
  return { ...(source.model ? { model: source.model } : {}), ...(source.effort ? { effort: source.effort } : {}) };
}
function sameStage(a: TurnStage, b: TurnStage): boolean {
  if (a.kind !== "tool" || b.kind !== "tool") return a.kind === b.kind;
  return a.activity === b.activity && a.path === b.path && a.summary === b.summary;
}
// The live entry becomes a newly accepted send's turn.
function takeTurn(live: Live, turnId: string, since: number): void {
  live.busy = true; live.exited = false; live.terminal = false; live.accepted = false; delete live.closed; delete live.stage; delete live.started; delete live.stoppedBy; live.turnId = turnId; live.since = since;
  delete live.exitedAt; delete live.cleaned; delete live.background; delete live.stopping; delete live.transcript; delete live.unheld; delete live.cancelled; delete live.report;
}
// A send's choice is the one its Claude process was opened with; no effort is the model's default (defaultEffort).
function sameRun(run: RunChoice | undefined, chosen: { model?: string; effort?: string; permissionMode?: PermissionModeId }, extras: SendExtras): boolean {
  const applied = (effort: string | undefined) => effort ?? extras.defaultEffort;
  return !!run && run.model === chosen.model && applied(run.effort) === applied(chosen.effort) &&
    run.fast === (extras.fastTurn === true) && run.permissionMode === (chosen.permissionMode ?? "default");
}
// Fast is stored only when on.
function fastOf(source: { fast?: boolean }): { fast?: true } { return source.fast === true ? { fast: true } : {}; }
// Default is stored, and opened, as no mode.
function mode(value: PermissionModeId | undefined): { permissionMode?: Exclude<PermissionModeId, "default"> } {
  return value && value !== "default" ? { permissionMode: value } : {};
}

export function resolveListedCanvas(canvas: Canvas, listed: readonly Canvas[]): Canvas {
  const matches = listed.filter(row => canvas.id ? row.id === canvas.id : row.path === canvas.path);
  const match = matches.length === 1 ? matches[0] : undefined;
  if (!match) throw new Error("canvas_not_found");
  return canvas.id ? { id: canvas.id, path: match.path } : adoptListedId(canvas, listed);
}
// A canvas held by path takes the ID of the one listed row at that path, unless another row shares it, so a later
// move follows it by ID.
export function adoptListedId(canvas: Canvas, listed: readonly Canvas[]): Canvas {
  if (canvas.id !== undefined) return canvas;
  const matches = listed.filter(row => row.path === canvas.path);
  const id = matches.length === 1 ? matches[0]!.id : undefined;
  return id !== undefined && canvasById(listed, id) !== "duplicate" ? { id, path: canvas.path } : canvas;
}
// Read errors a retry can pass; a link, a folder or an oversized file at the history's path stays as it is.
const TRANSIENT_READ = new Set(["EIO", "EAGAIN", "EWOULDBLOCK", "EBUSY", "EINTR", "EMFILE", "ENFILE", "ENOMEM", "ETIMEDOUT"]);
// The message that answers a question left for the next message: the chosen labels and typed text, under each question
// when there are several.
function replyText(questions: readonly Question[], answer: Extract<QuestionAnswer, { outcome: "answered" }>): string {
  const one = (question: Question) => {
    const given = answer.answers[question.id]!;
    return [...given.selected.map(n => question.options[n]!.label), ...(given.other ? [given.other] : [])].join(", ");
  };
  if (questions.length === 1) return one(questions[0]!);
  const answers = questions.map(one), text = (heads: string[]) => answers.map((given, n) => `${heads[n]}\n${given}`).join("\n\n");
  const full = text(questions.map(question => question.question));
  if (full.length <= LIMITS.text) return full;
  // Each answer is bounded but four with their questions are not: the questions, which the agent has in full, are
  // shortened evenly so every answer goes whole. Answers alone past the bound are still refused by the send.
  const room = Math.max(1, Math.floor((LIMITS.text - text(questions.map(() => "")).length) / questions.length));
  return text(questions.map(({ question }) => {
    if (question.length <= room) return question;
    const cut = /[\uD800-\uDBFF]/.test(question[room - 2] ?? "") ? room - 2 : room - 1;
    return `${question.slice(0, cut)}…`;
  }));
}
