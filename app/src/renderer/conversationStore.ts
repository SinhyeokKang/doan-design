import type { Provider } from "../main/agentAuth/types";
import type { ConversationSummary } from "../main/conversation/summary";
import type { AttachmentResult } from "../main/attachments";
import type { BoundaryKind } from "../main/conversation/commandRecords";
import type { Anchor, AttachmentRecord, BoundarySignal, Canvas, ConversationEvent, LiveTask, StageSignal, TasksSignal } from "../main/conversation/types";
import { fromMessage, normalize, plainText, type FieldSegment } from "./anchorField";
import { ATTACHMENT_LIMIT_TEXT } from "./canvasConversation";
import type { SteerPhase } from "../main/conversation/steerSupport";
import { asksPerson, stripState } from "./conversationStrip";
import { mergeEvents } from "../main/conversation/state";
import { draftKey, EMPTY_DRAFT, type DockedDraft } from "./dockedRules";
import { EMPTY_QUESTION_DRAFT, questionDraft, type QuestionDraft, type QuestionDraftAction } from "./questionDraft";
import { attachRefusal, isPastedText, issuedAttachment, readyAttachment, recordedAttachment, splitRequest, type AttachmentDraft } from "./homeComposer";
import { threadItems, type SendingMessage, type SentFile } from "./threadItems";
import { newerStage, newerTasks } from "./turnStatus";
import { messageLine } from "../main/conversation/messageText";
import { REPLACE_DRAFT, type ReplaceDraftConfirm } from "./homeConversations";
import { stripRequestLines } from "../main/conversation/requestLines";
import { STALE_MODE_CARD, type CommandCard } from "./commandView";
import { commandName } from "../main/conversation/providerCommands";
import type { LocalSend } from "./threadMotion";
import type { DoanApi } from "../preload";

// One store serves the Overview and the canvas panel, so a conversation's thread and draft are the same wherever it
// shows. Which conversation shows, seen marks and navigation stay with each screen's run.

export type DraftRecoveryOutcome = "restored" | "none" | "failed" | "cancelled";
export type RestoreRequestOutcome = "restored" | "cancelled" | "changed" | "unavailable";
export type ListView = readonly ConversationSummary[] | "loading" | "error";
// liveAfter: the history's last seq (MAX_SAFE_INTEGER while loading); an event after it arrived while the thread was
// open. failures: Retries failed in a row (the notice reads its line again on each, DESIGN 'Busy action').
export interface Thread { events: ConversationEvent[]; read: "loading" | "error" | "retrying" | "ready"; liveAfter: number; failures?: number }
// message: what the thread draws once Send now moves it there. turnId: the failed turn whose own message this row
// sends again at the usage limit's reset.
// command: queued as a provider command (DockedRequest.command), which main sends alone.
export interface QueuedMessage { id: string; text: string; message?: { text: string; anchors: readonly Anchor[]; attachments: readonly SentFile[] }; turnId?: string; command?: true }
// pressed: Send now's press order while main has not answered. The item keeps its place, so a refusal puts its row
// back where it was.
type Held = QueuedMessage & { pressed?: number };

// The prototype window has the same members on `window.doanPrototype` and no `window.doan`.
export type StoreCalls = Pick<DoanApi, "readConversation" | "takeConversationDraft" | "sendQueuedNow" | "scheduledMessages" |
  "removeAttachment" | "releaseAttachments" | "recheckAttachments" | "attachmentsFromPaths"> &
  // Only the main window takes a start's message a quit stopped.
  Partial<Pick<DoanApi, "takeStartDraft">>;

export interface ConversationStoreHost {
  list(root: string): ListView;
  // HomeRun's counts of the root's list reads: started so far, and the number of the last one that answered.
  readsStarted(root: string): number;
  readsApplied(root: string): number;
  notice(text: string): void;
  changed(): void;
  // The prototype window's folded panel leaves a returned queue to the other window: nobody would see it there.
  takesDrafts?(): boolean;
}

// Owns conversation histories and editable drafts while preserving target and request provenance.
// How many drops a waiting answer can still be checked against.
const DROP_LOG = 64;

export class ConversationStore {
  // A conversation's under its id, a new conversation's under its root or canvas.
  drafts: ReadonlyMap<string, DockedDraft> = new Map();
  private threads = new Map<string, Thread>();
  private unclaimed: ConversationEvent[] = [];
  // turn: the history's current turn when the last message was queued, the one the queue goes out after; null while
  // the history was not read.
  private queues = new Map<string, { root: string; items: Held[]; after: number; turn: string | null }>();
  private presses = 0;
  private taking = new Map<string, Promise<DraftRecoveryOutcome>>();
  // Returned drafts taken, by reads started at the take: the list still reports them until a later read.
  private taken = new Map<string, number>();
  // main hands a start message over once, so once a run is enough.
  private startsAsked = new Map<string, symbol>();
  private startsTaking = new Map<string, Promise<DraftRecoveryOutcome>>();
  // Providers of conversations started here, used before a list names them.
  private providers = new Map<string, Provider>();
  private listeners = new Set<(conversationId: string, change: "read" | "event") => void>();
  // A streamed delta reaches the hosts only this way, since it leaves the store's host alone.
  private threadListeners = new Map<string, Set<() => void>>();
  // The reply and main's list notice come in either order, so a list without the conversation is not read as it
  // having gone.
  private deletingIds = new Set<string>();
  // A late event is dropped rather than kept for a read that would bring it back.
  private deletedIds = new Set<string>();
  // Kept across the thread's redraw for another conversation or canvas; not across a reload.
  private questions = new Map<string, Map<string, QuestionDraft>>();
  // The popover's fold: the requests waiting when it was collapsed. A request that arrives later drops it, so the popover
  // stays open after that request ends. Kept here, since the thread is made anew for each conversation it shows.
  private folds = new Map<string, ReadonlySet<string>>();
  // Kept for a conversation not read yet; the indicator uses it only for the turn and seq it names.
  private stages = new Map<string, StageSignal>();
  // Running tasks, kept for a conversation not read yet too. starts: when each task this window saw running started, by
  // task id, which times a record that has no duration (a command's, Codex's) up to the record; this run only.
  private taskSets = new Map<string, TasksSignal>();
  private starts = new Map<string, ReadonlyMap<string, number>>();
  // A read again asked while the first read or a retry was out, run once that answers (reread).
  private following = new Map<string, () => boolean>();
  // Every list read drops the ones the list moved past, so a same-reset retry is read again; only the read holding the
  // current token may apply its answer.
  private schedules = new Map<string, { root: string; schedule: string; token: number }>();
  private scheduleReads = 0;
  // main rebuilds a read's boundaries from Doan's command turns, so they outlive a restart; this run's signals may name
  // the same turn in either order.
  private bounds = new Map<string, Map<string, BoundaryKind>>();
  // A continuation's boundary may name a command turn that has its own, so the two are held apart.
  private joins = new Map<string, Map<string, BoundaryKind>>();
  // The last continuation this run's signals added, by conversation, for the composer to read out once (seq grows).
  private joinNotices = new Map<string, { seq: number; kind: BoundaryKind }>();
  private joinSeq = 0;
  // Cards of built-ins Doan does not run, by draft key: this run only, shared by every screen showing the draft.
  private cards = new Map<string, CommandCard>();
  private pendingSends = new Map<string, { message: SendingMessage; after: number }[]>();
  // For the thread's entry motion. queueMarks outlive the queue's rows, which may leave before that message arrives.
  private sends = new Map<string, LocalSend[]>();
  private queueMarks = new Map<string, LocalSend>();

  constructor(private host: ConversationStoreHost, private calls: StoreCalls) {}

  subscribe(listener: (conversationId: string, change: "read" | "event") => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  subscribeThread(conversationId: string, listener: () => void): () => void {
    const held = this.threadListeners.get(conversationId) ?? new Set();
    this.threadListeners.set(conversationId, held.add(listener));
    return () => { held.delete(listener); if (!held.size && this.threadListeners.get(conversationId) === held) this.threadListeners.delete(conversationId); };
  }
  thread(conversationId: string): Thread | null { return this.threads.get(conversationId) ?? null; }
  providerOf(conversationId: string): Provider | null { return this.providers.get(conversationId) ?? null; }
  started(conversationId: string, provider: Provider): void { this.providers.set(conversationId, provider); }
  // What Send now has in flight shows in the thread instead.
  queue(conversationId: string): readonly QueuedMessage[] {
    return (this.queues.get(conversationId)?.items ?? []).flatMap(({ pressed, ...item }) => pressed === undefined ? [item] : []);
  }
  sending(conversationId: string): readonly SendingMessage[] {
    const events = this.threads.get(conversationId)?.events ?? [];
    const pending = (this.pendingSends.get(conversationId) ?? []).filter(send => !events.some(event => event.seq > send.after && event.type === "user.message")).map(send => send.message);
    return [...(this.queues.get(conversationId)?.items ?? []).filter(item => item.pressed !== undefined).sort((a, b) => a.pressed! - b.pressed!)
      .map(item => ({ id: item.id, ...item.message ?? { text: item.text, anchors: [], attachments: [] } })), ...pending];
  }
  // A send may wait for the previous turn's handoffs to settle (at most 10 s), and the thread would show nothing
  // meanwhile, so it shows as sending until its turn's own message arrives or the returned settle runs.
  sendPending(conversationId: string, message: SendingMessage): () => void {
    const after = Math.max(0, ...(this.threads.get(conversationId)?.events ?? []).map(event => event.seq));
    const send = { message, after };
    this.pendingSends.set(conversationId, [...this.pendingSends.get(conversationId) ?? [], send]);
    this.host.changed();
    return () => {
      const left = (this.pendingSends.get(conversationId) ?? []).filter(item => item !== send);
      if (left.length) this.pendingSends.set(conversationId, left); else this.pendingSends.delete(conversationId);
      this.host.changed();
    };
  }
  // after: the conversation's last seq (0 for a new conversation). The returned call drops it.
  markSent(conversationId: string, text: string, after = this.lastSeq(conversationId)): () => void {
    const mark: LocalSend = { text, after };
    this.sends.set(conversationId, [...this.sends.get(conversationId) ?? [], mark]);
    return () => this.spendSends(conversationId, [mark]);
  }
  localSends(conversationId: string): readonly LocalSend[] {
    const sends = this.sends.get(conversationId) ?? [], queue = this.queueMarks.get(conversationId);
    return queue ? [...sends, queue] : sends;
  }
  spendSends(conversationId: string, marks: readonly LocalSend[]): void {
    const left = (this.sends.get(conversationId) ?? []).filter(mark => !marks.includes(mark));
    if (left.length) this.sends.set(conversationId, left); else this.sends.delete(conversationId);
    const queue = this.queueMarks.get(conversationId);
    if (queue && marks.includes(queue)) this.queueMarks.delete(conversationId);
  }
  private lastSeq(conversationId: string): number {
    return Math.max(0, ...(this.threads.get(conversationId)?.events ?? []).map(event => event.seq));
  }
  // Marks the queued rows as main's flush will send them (queue.ts); syncQueues skips it, so the mark outlives sent rows.
  private markQueue(conversationId: string): void {
    const queue = this.queues.get(conversationId), provider = this.providerOf(conversationId) ?? this.summaryOf(conversationId)?.provider;
    const items = (queue?.items ?? []).filter(item => item.pressed === undefined).map(item => ({ ...item.message ?? { text: item.text, anchors: [], attachments: [] }, command: item.command === true }));
    // main's asIs: the provider's table, or an ACP command the composer marked as it queued it.
    if (items.length) this.queueMarks.set(conversationId, { text: queuedText(items, item => item.command || (provider !== undefined && provider !== "cursor" && commandName(provider, item.text) !== null)), after: this.lastSeq(conversationId) });
    else this.queueMarks.delete(conversationId);
  }
  private summaryOf(conversationId: string): ConversationSummary | undefined {
    const root = this.queues.get(conversationId)?.root, list = root === undefined ? null : this.host.list(root);
    return Array.isArray(list) ? list.find(item => item.conversationId === conversationId) : undefined;
  }
  queued(root: string, conversationId: string, item: QueuedMessage): void {
    const queue = this.queues.get(conversationId);
    this.queues.set(conversationId, { root, items: [...queue?.items ?? [], item], after: this.host.readsStarted(root), turn: this.currentTurn(conversationId) });
    this.markQueue(conversationId);
    this.host.changed();
  }
  unqueued(conversationId: string, itemId: string): void {
    const queue = this.queues.get(conversationId);
    if (!queue) return;
    this.queues.set(conversationId, { ...queue, items: queue.items.filter(item => item.id !== itemId) });
    this.markQueue(conversationId);
    this.host.changed();
  }
  // The row leaves the queue at the press and comes back to its place on a refusal. `turnRuns` reads the store at the
  // refusal, not the last draw: an end event merged before the screen drew it decides.
  async sendQueuedNow(conversationId: string, itemId: string): Promise<void | { error: string; turnRuns?: boolean }> {
    const item = this.queues.get(conversationId)?.items.find(entry => entry.id === itemId);
    if (!item || !this.markQueued(conversationId, itemId, true)) return { error: "stale" };
    const unmark = this.markSent(conversationId, item.message?.text ?? item.text);
    const reply = await this.calls.sendQueuedNow({ conversationId, itemId }).catch(() => ({ error: "unknown" }));
    if (!reply || !("error" in reply)) { this.unqueued(conversationId, itemId); return reply; }
    unmark();
    this.markQueued(conversationId, itemId, false);
    return { error: reply.error, turnRuns: this.turnRuns(conversationId) };
  }
  private turnRuns(conversationId: string): boolean {
    const root = this.queues.get(conversationId)?.root;
    if (root === undefined) return false;
    const list = this.host.list(root);
    const summary = Array.isArray(list) ? list.find(item => item.conversationId === conversationId) : undefined;
    const phase = steerPhaseOf(this.threads.get(conversationId)?.events ?? null, summary, this.live(root, conversationId));
    return phase === "running" || phase === "waiting";
  }
  private markQueued(conversationId: string, itemId: string, sending: boolean): boolean {
    const queue = this.queues.get(conversationId);
    const item = queue?.items.find(entry => entry.id === itemId);
    if (!queue || !item || (item.pressed !== undefined) === sending) return false;
    const { pressed: _, ...rest } = item;
    // main's read leaves out the message Send now has in flight, so only a read started from now can say main sent it.
    const after = sending ? queue.after : this.host.readsStarted(queue.root);
    this.queues.set(conversationId, { ...queue, after, items: queue.items.map(entry => entry === item ? sending ? { ...rest, pressed: ++this.presses } : rest : entry) });
    this.markQueue(conversationId);
    this.host.changed();
    return true;
  }
  // Main's count leaves out a queue on its way out after its turn ended, so the rows stay until the next turn opens and
  // the composer keeps Stop over them.
  syncQueues(): void {
    for (const [id, held] of this.schedules) if (this.scheduleOf(held.root, id) !== held.schedule) this.schedules.delete(id);
    for (const [id, queue] of this.queues) {
      const list = this.host.list(queue.root);
      const c = Array.isArray(list) ? list.find(item => item.conversationId === id) : undefined;
      if (!c || c.queued !== 0 || this.host.readsApplied(queue.root) <= queue.after) continue;
      const flushing = !c.returnedDraft && (queue.turn === null || this.currentTurn(id) === queue.turn) &&
        steerPhaseOf(this.threads.get(id)?.events ?? null, c, this.live(queue.root, id)) === "holding";
      if (flushing) continue;
      const items = queue.items.filter(item => item.pressed !== undefined);
      if (items.length < queue.items.length) this.queues.set(id, { ...queue, items });
    }
  }
  // main's count dips while a scheduled send goes out and comes back on a reschedule, so the rows' read mark moves to
  // the reads started from now.
  readScheduled(root: string, conversationId: string): void {
    const schedule = this.scheduleOf(root, conversationId);
    if (schedule === null) { this.schedules.delete(conversationId); return; }
    if (this.schedules.get(conversationId)?.schedule === schedule) return;
    const token = ++this.scheduleReads;
    this.schedules.set(conversationId, { root, schedule, token });
    void this.calls.scheduledMessages({ conversationId }).catch(error => { console.error(error); return null; }).then(reply => {
      if (this.schedules.get(conversationId)?.token !== token) return;
      // A failed read, or a list that moved on meanwhile, leaves the schedule to be read again on the next sync.
      if (!Array.isArray(reply) || this.scheduleOf(root, conversationId) !== schedule) { this.schedules.delete(conversationId); return; }
      if (this.deletedIds.has(conversationId)) return;
      const items = reply.map((item): QueuedMessage => ({ id: item.itemId, text: messageLine(stripRequestLines(item.text), item.anchors), message: { text: item.text, anchors: item.anchors, attachments: item.attachments }, ...(item.turnId ? { turnId: item.turnId } : {}) }));
      this.queues.set(conversationId, { root, items, after: this.host.readsStarted(root), turn: this.currentTurn(conversationId) });
      this.markQueue(conversationId);
      this.host.changed();
    });
  }
  private scheduleOf(root: string, conversationId: string): string | null {
    const list = this.host.list(root);
    const c = Array.isArray(list) ? list.find(item => item.conversationId === conversationId) : undefined;
    return c?.scheduledAt ? `${c.scheduledAt}\n${c.queued}` : null;
  }
  // The failed turn's message waits queued for the reset; Edit and resend would send it twice, so it hides until that
  // row is removed.
  resendHidden(conversationId: string): boolean {
    const ends = (this.threads.get(conversationId)?.events ?? []).filter(event => event.type === "turn.done" || event.type === "turn.failed" || event.type === "interrupted");
    const end = ends.at(-1);
    return end?.type === "turn.failed" && (this.queues.get(conversationId)?.items ?? []).some(item => item.turnId === end.turnId);
  }
  questionDraft(conversationId: string, requestId: string): QuestionDraft {
    return this.questions.get(conversationId)?.get(requestId) ?? EMPTY_QUESTION_DRAFT;
  }
  editQuestion(conversationId: string, requestId: string, action: QuestionDraftAction): void {
    // A refusal that arrives after question.resolved (or the delete) cleared the draft would bring it back for good.
    if (this.deletedIds.has(conversationId) || this.resolvedQuestion(conversationId, requestId)) return;
    const before = this.questionDraft(conversationId, requestId), next = questionDraft(before, action);
    if (next === before) return;
    this.questions.set(conversationId, new Map(this.questions.get(conversationId)).set(requestId, next));
    this.host.changed();
  }
  // waiting: the ids of the requests waiting now.
  popoverCollapsed(conversationId: string, waiting: readonly string[]): boolean {
    const covers = this.folds.get(conversationId);
    return covers !== undefined && waiting.length > 0 && waiting.every(id => covers.has(id));
  }
  collapsePopover(conversationId: string, waiting: readonly string[]): void {
    if (this.deletedIds.has(conversationId) || waiting.length === 0) return;
    this.folds.set(conversationId, new Set(waiting));
    this.host.changed();
  }
  expandPopover(conversationId: string): void {
    if (this.folds.delete(conversationId)) this.host.changed();
  }
  private unfold(conversationId: string, requestId: string): void {
    const covers = this.folds.get(conversationId);
    if (!covers?.has(requestId)) return;
    const left = new Set(covers);
    left.delete(requestId);
    if (left.size) this.folds.set(conversationId, left); else this.folds.delete(conversationId);
  }
  private resolvedQuestion(conversationId: string, requestId: string): boolean {
    const events = this.threads.get(conversationId)?.events ?? this.unclaimed;
    return events.some(event => event.conversationId === conversationId && event.type === "question.resolved" && event.requestId === requestId);
  }
  // The keys of every attachment chip a draft holds.
  attachmentKeys(): Set<string> {
    return new Set([...this.drafts.values()].flatMap(draft => draft.attachments.map(a => a.key)));
  }
  setDrafts(update: (drafts: ReadonlyMap<string, DockedDraft>) => ReadonlyMap<string, DockedDraft>): void {
    this.drafts = update(this.drafts);
    this.host.changed();
  }
  startDelete(conversationId: string): void { this.deletingIds.add(conversationId); }
  cancelDelete(conversationId: string): void { this.deletingIds.delete(conversationId); }
  deleting(conversationId: string): boolean { return this.deletingIds.has(conversationId); }
  // A list read before main deleted it still names it until the next read answers.
  withoutDeleted(list: readonly ConversationSummary[]): readonly ConversationSummary[] {
    return list.filter(c => !this.deletedIds.has(c.conversationId));
  }
  // The new conversation's draft stays.
  deleted(conversationId: string): void {
    this.deletingIds.delete(conversationId);
    this.deletedIds.add(conversationId);
    this.dropDrafts(key => key === `conversation:${conversationId}`);
    this.threads.delete(conversationId);
    this.questions.delete(conversationId);
    this.folds.delete(conversationId);
    this.stages.delete(conversationId);
    this.taskSets.delete(conversationId);
    this.starts.delete(conversationId);
    this.following.delete(conversationId);
    this.queues.delete(conversationId);
    this.sends.delete(conversationId);
    this.queueMarks.delete(conversationId);
    this.schedules.delete(conversationId);
    this.taking.delete(conversationId);
    this.taken.delete(conversationId);
    this.providers.delete(conversationId);
    this.unclaimed = this.unclaimed.filter(event => event.conversationId !== conversationId);
    this.host.changed();
  }
  // What an answer that was waited for (a file sheet) checks: the predicates of recent drops, so a key with no draft yet is
  // covered too.
  private drops: { mark: number; drop: (key: string) => boolean }[] = [];
  private dropMarks = 0;
  dropMark(): number { return this.dropMarks; }
  droppedSince(mark: number, key: string): boolean { return this.drops.some(item => item.mark > mark && item.drop(key)); }
  dropDrafts(drop: (key: string) => boolean): void {
    this.drops = [...this.drops, { mark: ++this.dropMarks, drop }].slice(-DROP_LOG);
    for (const key of this.startsAsked.keys()) if (drop(key)) { this.startsAsked.delete(key); this.startsTaking.delete(key); }
    for (const [key, draft] of this.drafts) if (drop(key)) dropAll(this.calls, draft);
    this.drafts = new Map([...this.drafts].filter(([key]) => !drop(key)));
  }
  // The field element stays the same, so focus and the IME are not cut. An empty draft leaves the destination's
  // earlier one.
  moveDraft(from: string, to: string): void {
    const draft = this.drafts.get(from);
    if (!draft) return;
    const next = new Map(this.drafts);
    next.delete(from);
    if (!emptyDraft(draft)) next.set(to, draft);
    this.drafts = next;
  }
  retryThread(conversationId: string): void {
    const thread = this.threads.get(conversationId);
    if (!thread || thread.read !== "error") return;
    this.threads.set(conversationId, { ...thread, read: "retrying" });
    this.readThread(conversationId);
    this.host.changed();
  }
  // A conversation gone from the list may have moved the chip; a chip removed meanwhile releases its file.
  settleAttachments(keys: readonly string[], results: readonly (AttachmentResult | null)[]): { notices: string[]; images: { key: string; thumbnail: Uint8Array }[] } {
    const notices: string[] = [], images: { key: string; thumbnail: Uint8Array }[] = [];
    const drafts = new Map(this.drafts);
    keys.forEach((key, i) => {
      const result = results[i] ?? null;
      const owner = [...drafts].find(([, draft]) => draft.attachments.some(a => a.key === key));
      if (!owner) { if (result?.ok) void this.calls.removeAttachment(result.attachment.id).catch(() => false); return; }
      const [at, draft] = owner;
      const chip = draft.attachments.find(a => a.key === key)!;
      if (!result || !result.ok) {
        drafts.set(at, { ...draft, attachments: draft.attachments.filter(a => a.key !== key) });
        notices.push(attachRefusal(result ? result.error : "unreadable", result ? result.name : chip.name, isPastedText(chip) ? "pastedText" : "file"));
        return;
      }
      const { attachment } = result;
      if (attachment.kind === "image" && attachment.thumbnail) images.push({ key, thumbnail: attachment.thumbnail });
      const ready = readyAttachment(key, attachment);
      drafts.set(at, { ...draft, attachments: draft.attachments.map(a => a.key === key ? ready : a) });
    });
    this.drafts = drafts;
    this.host.changed();
    return { notices, images };
  }
  // null when the draft is empty or already that request, so it is replaced at once.
  editAndResendConfirm(conversationId: string): ReplaceDraftConfirm | null {
    const message = [...this.threads.get(conversationId)?.events ?? []].reverse().find(event => event.type === "user.message");
    const draft = this.drafts.get(`conversation:${conversationId}`);
    if (message?.type !== "user.message" || !draft || emptyDraft(draft)) return null;
    const records = message.attachments ?? [];
    const { preset, body } = splitRequest(message.text, records.length);
    const same = JSON.stringify(normalize([...draft.segments])) === JSON.stringify(normalize(fromMessage(body, message.anchors)))
      && (draft.preset?.id ?? null) === (preset?.id ?? null)
      && draft.attachments.length === records.length && draft.attachments.every((a, i) => a.path === records[i]!.path);
    return same ? null : { ...REPLACE_DRAFT, body: "Your draft will be replaced by the last request you sent in this conversation." };
  }
  // Restores a failed person's request while its turn is unchanged; Replace decides over the draft as it stands then.
  async restoreFailedRequest(root: string, conversationId: string, decisions: { replace(confirm: ReplaceDraftConfirm): Promise<boolean>; begin(): Promise<boolean>; current(): boolean }): Promise<RestoreRequestOutcome> {
    const events = this.threads.get(conversationId)?.events ?? [];
    const message = [...events].reverse().find(event => event.type === "user.message");
    const boundary = [...events].reverse().find(event => event.type === "turn.started" || event.type === "turn.done" || event.type === "turn.failed" || event.type === "interrupted");
    // Uses the displayed thread fold, including a crash end synthesized from a completed list read.
    const recoverable = () => {
      const items = threadItems(this.threads.get(conversationId)?.events ?? [], root, this.live(root, conversationId)).reverse();
      const end = items.findIndex(item => item.kind === "end");
      const user = items.findIndex(item => item.kind === "user" || item.kind === "handoffCard");
      return end >= 0 && user > end && items[user]?.kind === "user";
    };
    if (message?.type !== "user.message" || message.origin || !boundary || boundary.turnId !== message.turnId || !recoverable() || this.resendHidden(conversationId)) return "unavailable";
    // The inspected request is an immutable store snapshot.
    const unchanged = () => {
      const current = this.threads.get(conversationId)?.events ?? [];
      return decisions.current() && !this.deletedIds.has(conversationId) &&
        [...current].reverse().find(event => event.type === "user.message") === message &&
        [...current].reverse().find(event => event.type === "turn.started" || event.type === "turn.done" || event.type === "turn.failed" || event.type === "interrupted") === boundary && recoverable() && !this.resendHidden(conversationId);
    };
    const key = `conversation:${conversationId}`, confirm = this.editAndResendConfirm(conversationId);
    let decided = this.drafts.get(key);
    if (confirm) {
      if (!await decisions.replace(confirm)) return "cancelled";
      decided = this.drafts.get(key);
    }
    if (!unchanged()) return "changed";
    if (!await decisions.begin()) return "cancelled";
    // Typing after the decision point is the person's own, so it is kept.
    if (!unchanged() || this.drafts.get(key) !== decided) return "changed";
    return await this.editAndResend(conversationId, unchanged) ? "restored" : "changed";
  }
  // Not applied when the person changed that draft while its files were issued again.
  async editAndResend(conversationId: string, current: () => boolean = () => true): Promise<boolean> {
    const message = [...this.threads.get(conversationId)?.events ?? []].reverse().find(event => event.type === "user.message");
    if (message?.type !== "user.message") return false;
    const key = `conversation:${conversationId}`, before = this.drafts.get(key);
    const restored = await draftFrom(this.calls, message.text, message.anchors, message.attachments ?? []);
    if (this.drafts.get(key) !== before || this.deletedIds.has(conversationId) || !current()) {
      // Not applied: the files issued for it go back.
      for (const attachment of restored.attachments) if (attachment.id) void this.calls.removeAttachment(attachment.id).catch(() => false);
      return false;
    }
    // The restored chips are issued afresh, so every file of the replaced draft goes back, except those a send still
    // being prepared took from it: main takes them when it accepts that send.
    if (!(this.pendingSends.get(conversationId) ?? []).length) dropAll(this.calls, before);
    this.setDrafts(drafts => new Map(drafts).set(key, restored));
    return true;
  }
  live(root: string, conversationId: string): boolean {
    const thread = this.threads.get(conversationId);
    if (thread?.events.some(event => event.seq > thread.liveAfter)) return true;
    const list = this.host.list(root);
    const c = Array.isArray(list) ? list.find(item => item.conversationId === conversationId) : undefined;
    return !c || c.phase !== "ended" || c.working;
  }

  // Applies an incoming event to its tracked history and notifies that conversation's listeners.
  event(event: ConversationEvent): void {
    if (this.deletedIds.has(event.conversationId)) return;
    if (event.type === "question.resolved") this.questions.get(event.conversationId)?.delete(event.requestId);
    if (event.type === "question.resolved" || event.type === "permission.resolved") this.unfold(event.conversationId, event.requestId);
    if ((event.type === "question.request" || event.type === "permission.request") && this.folds.get(event.conversationId)?.has(event.requestId) === false) this.expandPopover(event.conversationId);
    const thread = this.threads.get(event.conversationId);
    if (!thread) { this.unclaimed = [...this.unclaimed, event].slice(-500); return; }
    // Tracked histories are already ordered and deduplicated; only a replay or an out-of-order event needs a merge.
    const lastSeq = thread.events.at(-1)?.seq ?? 0;
    const events = Number.isSafeInteger(event.seq) && event.seq > lastSeq
      ? [...thread.events, event] : mergeEvents(thread.events, [event], event.conversationId);
    this.threads.set(event.conversationId, { ...thread, events });
    // A flushed turn's start can come before the list read that drops the flushing rows, which would offer Send now for
    // the message it already carries. Only a start ends that hold, so other events skip the sync.
    if (event.type === "turn.started") this.syncQueues();
    this.tell(event.conversationId, "event");
    for (const listener of [...this.threadListeners.get(event.conversationId) ?? []]) listener();
    // A delta arrives every few tens of ms and only the conversation's own hosts draw it; redrawing all of App for each
    // is too costly.
    if (event.type !== "message.delta") this.host.changed();
  }
  // Either may come first, so newerStage orders them by rev against the history's current turn.
  stage(signal: StageSignal): void {
    if (this.deletedIds.has(signal.conversationId)) return;
    const held = this.stages.get(signal.conversationId) ?? null;
    const next = newerStage(held, signal, this.currentTurn(signal.conversationId));
    if (next === held || next === null) return;
    this.stages.set(signal.conversationId, next);
    this.host.changed();
  }
  stageOf(conversationId: string): StageSignal | null { return this.stages.get(conversationId) ?? null; }
  tasks(signal: TasksSignal): void {
    if (this.deletedIds.has(signal.conversationId)) return;
    const held = this.taskSets.get(signal.conversationId) ?? null;
    const next = newerTasks(held, signal);
    if (next === held) return;
    this.taskSets.set(signal.conversationId, next);
    const known = this.taskStarts(signal.conversationId), fresh = next.tasks.filter(task => !known.has(task.taskId));
    if (fresh.length) this.starts.set(signal.conversationId, new Map([...known, ...fresh.map(task => [task.taskId, task.startedAt] as const)]));
    this.host.changed();
  }
  tasksOf(conversationId: string): readonly LiveTask[] { return this.taskSets.get(conversationId)?.tasks ?? NO_TASKS; }
  taskStarts(conversationId: string): ReadonlyMap<string, number> { return this.starts.get(conversationId) ?? NO_STARTS; }
  boundaries(conversationId: string): ReadonlyMap<string, BoundaryKind> { return this.bounds.get(conversationId) ?? NO_BOUNDARIES; }
  continued(conversationId: string): ReadonlyMap<string, BoundaryKind> { return this.joins.get(conversationId) ?? NO_BOUNDARIES; }
  joinNotice(conversationId: string): { seq: number; kind: BoundaryKind } | null { return this.joinNotices.get(conversationId) ?? null; }
  boundary(signal: BoundarySignal): void {
    if (this.deletedIds.has(signal.conversationId)) return;
    const joined = (signal.kind === "continued" || signal.kind === "continuedEmpty") && !this.joins.get(signal.conversationId)?.has(signal.turnId);
    if (!this.addBoundaries(signal.conversationId, [signal])) return;
    if (joined) this.joinNotices.set(signal.conversationId, { seq: ++this.joinSeq, kind: signal.kind });
    this.host.changed();
  }
  private addBoundaries(conversationId: string, boundaries: readonly { turnId: string; kind: BoundaryKind }[]): boolean {
    const joined = (kind: BoundaryKind) => kind === "continued" || kind === "continuedEmpty";
    const commands = this.addTo(this.bounds, conversationId, boundaries.filter(boundary => !joined(boundary.kind)));
    return this.addTo(this.joins, conversationId, boundaries.filter(boundary => joined(boundary.kind))) || commands;
  }
  private addTo(maps: Map<string, Map<string, BoundaryKind>>, conversationId: string, boundaries: readonly { turnId: string; kind: BoundaryKind }[]): boolean {
    const held = maps.get(conversationId);
    const fresh = boundaries.filter(boundary => held?.get(boundary.turnId) !== boundary.kind);
    if (fresh.length === 0) return false;
    // A new map, so a screen holding the last one sees the change.
    maps.set(conversationId, new Map([...held ?? [], ...fresh.map(boundary => [boundary.turnId, boundary.kind] as const)]));
    return true;
  }
  card(key: string): CommandCard | null { return this.cards.get(key) ?? null; }
  showCard(key: string, card: CommandCard | null): void {
    if ((this.cards.get(key) ?? null) === card) return;
    if (card) this.cards.set(key, card); else this.cards.delete(key);
    this.host.changed();
  }
  private currentTurn(conversationId: string): string | null {
    const events = this.threads.get(conversationId)?.events ?? [];
    for (let i = events.length - 1; i >= 0; i--) if (events[i]!.type === "turn.started") return events[i]!.turnId;
    return null;
  }
  // Subscribed first (App), then read: events that came meanwhile merge by seq.
  track(conversationId: string): boolean {
    if (this.threads.has(conversationId)) return this.threads.get(conversationId)!.read === "ready";
    const buffered = this.unclaimed.filter(event => event.conversationId === conversationId);
    this.unclaimed = this.unclaimed.filter(event => event.conversationId !== conversationId);
    this.threads.set(conversationId, { events: mergeEvents([], buffered, conversationId), read: "loading", liveAfter: Number.MAX_SAFE_INTEGER });
    this.readThread(conversationId);
    return false;
  }
  // A thread main sent no pushes for meanwhile (the prototype window's, while another canvas played) is read again; the
  // reply merges by seq and its task set by rev. current: whether the reply still applies when it comes (a newer play
  // reads again itself). A failed read again keeps the thread as it was.
  // A first read or a retry still out was asked before this play, so its answer may predate it: this read follows it.
  reread(conversationId: string, current: () => boolean = () => true): void {
    const read = this.threads.get(conversationId)?.read;
    if (read === "ready" || read === "error") this.readThread(conversationId, current);
    else if (read === "loading" || read === "retrying") this.following.set(conversationId, current);
  }
  private readThread(conversationId: string, current: () => boolean = () => true): void {
    void this.calls.readConversation({ conversationId }).catch(() => ({ error: "unknown" })).then(reply => {
      this.applyRead(conversationId, current, reply);
      const next = this.following.get(conversationId), read = this.threads.get(conversationId)?.read;
      if (next && read !== "loading" && read !== "retrying") { this.following.delete(conversationId); this.reread(conversationId, next); }
    });
  }
  private applyRead(conversationId: string, current: () => boolean, reply: Awaited<ReturnType<StoreCalls["readConversation"]>> | { error: string }): void {
    const thread = this.threads.get(conversationId);
    if (!thread || !current()) return;
    if ("error" in reply) {
      if (thread.read === "ready") return;
      this.threads.set(conversationId, { ...thread, read: "error", failures: thread.read === "retrying" ? (thread.failures ?? 0) + 1 : 0 });
      this.host.changed();
      return;
    }
    // Declared required, but the reply crosses IPC and a partial one is tolerated.
    const tolerated: { lastSeq?: number; commands?: typeof reply.commands; tasks?: TasksSignal } = reply;
    const events = mergeEvents(reply.events, thread.events, conversationId);
    // A read again only moves the mark on: what came while away is history, and a slower earlier reply never turns
    // later events back into news.
    const lastSeq = tolerated.lastSeq ?? events.at(-1)?.seq ?? 0;
    this.threads.set(conversationId, { events, read: "ready", liveAfter: thread.read === "ready" ? Math.max(thread.liveAfter, lastSeq) : lastSeq });
    if (tolerated.commands) this.addBoundaries(conversationId, tolerated.commands.boundaries);
    // After the set: stage() reads the current turn from the merged history.
    if (reply.stage) this.stage(reply.stage);
    if (tolerated.tasks) this.tasks(tolerated.tasks);
    this.tell(conversationId, "read");
    this.host.changed();
  }
  private tell(conversationId: string, change: "read" | "event"): void {
    for (const listener of this.listeners) listener(conversationId, change);
  }
  // Merges the returned queue into its conversation draft and settles after all file references are recovered.
  takeDraft(root: string, conversationId: string): Promise<DraftRecoveryOutcome> {
    if (this.host.takesDrafts?.() === false) return Promise.resolve("none");
    const pending = this.taking.get(conversationId);
    if (pending) return pending;
    const list = this.host.list(root);
    const c = Array.isArray(list) ? list.find(item => item.conversationId === conversationId) : undefined;
    if (!c?.returnedDraft || c.provider === "cursor") return Promise.resolve("none");
    const took = this.taken.get(conversationId);
    if (took !== undefined && this.host.readsApplied(root) <= took) return Promise.resolve("none");
    const operation = this.calls.takeConversationDraft({ conversationId }).catch(() => null).then(async (reply): Promise<DraftRecoveryOutcome> => {
      this.taken.set(conversationId, this.host.readsStarted(root));
      if (!reply || "error" in reply) return reply ? "failed" : "none";
      const returned = await draftFrom(this.calls, reply.text, reply.anchors, reply.attachments, reply.ids);
      if (this.deletedIds.has(conversationId)) {
        for (const attachment of returned.attachments) dropAttachment(this.calls, attachment);
        return "cancelled";
      }
      this.addReturned(`conversation:${conversationId}`, returned);
      if (reply.reason === "attachment_limit") this.host.notice(ATTACHMENT_LIMIT_TEXT);
      if (reply.reason === "command_mode_stale") this.showCard(`conversation:${conversationId}`, { ...STALE_MODE_CARD });
      return "restored";
    }).finally(() => { if (this.taking.get(conversationId) === operation) this.taking.delete(conversationId); });
    this.taking.set(conversationId, operation);
    return operation;
  }
  // Merges a saved first message into its new composer once and settles after file admission.
  takeStartDraft(root: string, canvas?: Canvas): Promise<DraftRecoveryOutcome> {
    const request = { root, ...(canvas ? { canvas } : {}) };
    const key = draftKey({ kind: "new", ...request }), pending = this.startsTaking.get(key);
    if (pending) return pending;
    const operation = restoreStartDraft(this.calls, this.startsAsked, key, request, draft => this.addReturned(key, draft))
      .finally(() => { if (this.startsTaking.get(key) === operation) this.startsTaking.delete(key); });
    this.startsTaking.set(key, operation);
    return operation;
  }
  private addReturned(key: string, returned: DockedDraft): void {
    this.setDrafts(drafts => {
      const current = drafts.get(key) ?? EMPTY_DRAFT;
      // What the person typed meanwhile stays first. Chips stay segments, so the returned markers are not numbered against
      // the current draft's.
      const between: FieldSegment[] = current.segments.length && returned.segments.length ? [{ kind: "text", text: "\n\n" }] : [];
      const segments = normalize([...current.segments, ...between, ...returned.segments]);
      return new Map(drafts).set(key, { ...current, segments, preset: current.preset ?? returned.preset, attachments: [...current.attachments, ...returned.attachments], shape: plainText(segments).includes("\n") || returned.attachments.length ? "box" : current.shape });
    });
  }
}

const NO_BOUNDARIES: ReadonlyMap<string, BoundaryKind> = new Map();
const NO_TASKS: readonly LiveTask[] = [];
const NO_STARTS: ReadonlyMap<string, number> = new Map();

// A judged turn with work left (a queue about to go out) has nothing to take the message. The merged events' end wins
// over a list that has not caught up.
export function steerPhaseOf(events: readonly ConversationEvent[] | null, summary: ConversationSummary | undefined, live: boolean): SteerPhase {
  const kind = events && events.length ? stripState(events).kind : null;
  if (kind !== null && asksPerson(kind)) return "waiting";
  if ((kind === "starting" || kind === "working") && live) return "running";
  const ended = kind === "done" || kind === "failed" || kind === "interrupted";
  if (!ended && summary?.phase === "waiting") return "waiting";
  if (!ended && summary?.phase === "running") return "running";
  return summary?.working ? "holding" : "ended";
}
// A held id is released after the remove, which put it back aside as sent; a pasted file stays on disk.
export function dropAttachment(calls: Pick<StoreCalls, "removeAttachment" | "releaseAttachments">, attachment: AttachmentDraft): void {
  const id = attachment.id; if (!id) return;
  const removed = calls.removeAttachment(id);
  void (attachment.held ? removed.then(() => calls.releaseAttachments([id])) : removed).catch(console.error);
}
// Mirrors main/conversation/queue.ts nextQueued and combineQueued, which the renderer cannot import (attachments.ts
// reaches Node modules).
function queuedText<T extends { text: string; anchors: readonly Anchor[] }>(items: readonly T[], isCommand: (item: T) => boolean): string {
  const end = items.findIndex(isCommand);
  const next = end === 0 ? items.slice(0, 1) : items.slice(0, end === -1 ? items.length : end);
  let offset = 0;
  return next.map(item => {
    const text = item.text.replace(/\{\{([1-9][0-9]*)\}\}/g, (_match, n: string) => `{{${Number(n) + offset}}}`);
    offset += item.anchors.length;
    return text;
  }).join("\n\n");
}
// A pasted image is deleted, a returned queue's id released (main attachments.ts remove).
function dropAll(calls: StoreCalls, draft: DockedDraft | undefined): void {
  for (const attachment of draft?.attachments ?? []) dropAttachment(calls, attachment);
}
const emptyDraft = (draft: DockedDraft) => draft.segments.length === 0 && !draft.preset && draft.attachments.length === 0;

// Remove invalidates a take even if the same key has been registered and asked for again before main answers.
// Restores only the current registration's saved first message and releases stale recovered files.
export async function restoreStartDraft(calls: StoreCalls, asked: Map<string, symbol>, key: string, request: { root: string; canvas?: Canvas }, restore: (draft: DockedDraft) => void): Promise<DraftRecoveryOutcome> {
  if (!calls.takeStartDraft || asked.has(key)) return "none";
  const token = Symbol();
  asked.set(key, token);
  const reply = await calls.takeStartDraft(request).catch(() => ({ error: "unknown" }));
  if (asked.get(key) !== token) return "cancelled";
  if (!reply) return "none";
  if ("error" in reply) { asked.delete(key); return "failed"; }
  const draft = await draftFrom(calls, reply.text, reply.anchors, reply.attachments);
  if (asked.get(key) === token) { restore(draft); return "restored"; }
  dropAll(calls, draft); return "cancelled";
}

// A moved file comes back as a missing chip. held ids are checked again as the same file or folder, so one replaced
// since comes back Replaced.
export async function draftFrom(calls: StoreCalls, text: string, anchors: readonly Anchor[], records: readonly AttachmentRecord[], held: readonly (string | null)[] = []): Promise<DockedDraft> {
  const { preset, body } = splitRequest(text, records.length);
  const heldIds = records.flatMap((_, i) => { const id = held[i]; return id ? [id] : []; }), fresh = records.filter((_, i) => !held[i]);
  const [rechecked, issued] = await Promise.all([
    heldIds.length ? calls.recheckAttachments(heldIds).catch(() => null) : [],
    fresh.length ? calls.attachmentsFromPaths(fresh.map(record => record.path), fresh.map(({ lines, excerpt }) => ({ ...(lines === undefined ? {} : { lines }), ...(excerpt === undefined ? {} : { excerpt }) }))).catch(() => null) : [],
  ]);
  let next = 0;
  const attachments = records.map((record, i): AttachmentDraft => {
    const key = crypto.randomUUID(), id = held[i];
    if (id) {
      const result = rechecked?.find(item => item.id === id);
      return { ...result?.ok ? readyAttachment(key, result.attachment) : { ...recordedAttachment(key, record), id, ...(result?.error === "replaced" ? { status: "replaced" as const } : {}) }, held: true };
    }
    const { chip, release } = issuedAttachment(key, record, issued?.[next++]);
    if (release) void calls.removeAttachment(release).catch(() => false);
    return chip;
  });
  return { segments: fromMessage(body, anchors), preset: preset ? { ...preset, description: "", scope: "" } : null, attachments, shape: body.includes("\n") || attachments.length ? "box" : "capsule" };
}
