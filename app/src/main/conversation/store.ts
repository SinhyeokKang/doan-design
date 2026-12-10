import { closeSync, constants, fstatSync, ftruncateSync, lstatSync, mkdirSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { CANVAS_DIRS, canvasDir } from "../../formats/canvasPath";
import { canonicalDirectory, openRegular, readRegular, readDescriptor, CONVERSATION_HISTORY_BYTES } from "./io";
import { absolutePath, object, sameCanvas } from "./sessions";
import { anchorTokens, LIMITS, validAnchor } from "./prompt";
import { validAuthId, validOwner } from "../agentAuth/metadata";
import { claudeRunModeId, permissionModeId, type ClaudeRunMode, type PermissionModeId } from "./permissionMode";
import { QUESTION_LIMITS } from "./question";
import { CANVAS_ID } from "./replyAnchor";
import { validStoredProvider, type ConversationOwner, type StoredProvider } from "../agentAuth/types";
import { CHAIN_STEPS } from "./handoff";
import { presetId } from "./commandAction";
import { CONTINUATION_CONTEXT_LIMIT } from "./continuation";
import { ACTIVITY_ACTIONS, FAILURE_CODES, FAST_UNUSED_REASONS, INTERRUPT_REASONS, TASK_STATUSES, type AttachmentRecord, type Canvas, type ConversationEvent, type EventPayload, type HandoffOrigin, type Runtime } from "./types";
interface SessionBinding<R> { runtime: R; origin: "resumed" | "new" | "newDesign"; sessionId: string; configDir: string; cwd: string }
export type ExternalSession = SessionBinding<Runtime>;
// canvasesAtStart: an earlier build's, still read, never written. fromHome: a Home newDesign whose turns carry Home's
// paragraph. seenSeq: absent counts as seen. permissionMode: Default is no key. claudeRunMode: absent when none seen.
interface MetadataBase {
  conversationId: string; root: string; canvas?: Canvas; title: string;
  model?: string; effort?: string; fast?: true; permissionMode?: Exclude<PermissionModeId, "default">; claudeRunMode?: ClaudeRunMode; canvasesAtStart?: Canvas[]; fromHome?: true; seenSeq?: number;
}
// Legacy-external conversations keep the shared two-runtime session; doan-owned ones run on an app provider.
export type ConversationMetadata = MetadataBase & (
  | { owner: { kind: "legacy-external" }; session: ExternalSession }
  | { owner: Extract<ConversationOwner, { kind: "doan" }>; session: SessionBinding<StoredProvider> });
export function externalConversation(m: ConversationMetadata): m is MetadataBase & { owner: { kind: "legacy-external" }; session: ExternalSession } { return m.owner.kind === "legacy-external"; }
export const validId = validAuthId;
function str(value: unknown): value is string { return typeof value === "string" && value.length <= 1_048_576 && !value.includes("\0"); }
// Strictly below a canvas directory; the segment check below rejects `..` and empty names.
function insideCanvasDir(path: string): boolean {
  const kind = canvasDir(path);
  return kind !== null && path !== CANVAS_DIRS[kind];
}
export function validCanvas(value: unknown): value is Canvas {
  return object(value) && typeof value.path === "string" && insideCanvasDir(value.path) && value.path.length <= 4096 &&
    !value.path.includes("\0") && !value.path.split("/").some(p => p === ".." || p === "." || !p) &&
    (value.id === undefined || (typeof value.id === "string" && CANVAS_ID.test(value.id)));
}
function label(value: unknown): value is string { return str(value) && value.length > 0; }
// Accepts session IDs as opaque provider tokens, including those read during recovery.
function providerSessionId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 512 && !value.startsWith("-") && !value.includes("\0");
}
type IndexVersion = 1 | 2 | 3;
// v1 and v2 entries carry a state, current or archived; v3 entries carry none, and a state key there is ignored like any
// other unknown key.
function metadata(value: unknown, version: IndexVersion): value is ConversationMetadata {
  if (!object(value) || !validId(value.conversationId) || typeof value.root !== "string" || !absolutePath(value.root) || !str(value.title) ||
      (version !== 3 && value.state !== "current" && value.state !== "archived") || (value.canvas !== undefined && !validCanvas(value.canvas)) || !object(value.session) ||
      (value.fromHome !== undefined && value.fromHome !== true) || (value.fast !== undefined && value.fast !== true) || (value.model !== undefined && !label(value.model)) || (value.effort !== undefined && !label(value.effort)) ||
      (value.canvasesAtStart !== undefined && (!Array.isArray(value.canvasesAtStart) || ![...value.canvasesAtStart].every(validCanvas))) ||
      (value.seenSeq !== undefined && (typeof value.seenSeq !== "number" || !Number.isSafeInteger(value.seenSeq) || value.seenSeq < 0))) return false;
  const s = value.session;
  if (!["resumed", "new", "newDesign"].includes(String(s.origin)) ||
    !providerSessionId(s.sessionId) ||
    typeof s.cwd !== "string" || !absolutePath(s.cwd) || typeof s.configDir !== "string" || !absolutePath(s.configDir)) return false;
  const external = s.runtime === "claude" || s.runtime === "codex";
  // v1 predates account ownership; any owner field there is ignored, never trusted.
  if (version === 1) return external;
  return validOwner(value.owner) && (value.owner.kind === "legacy-external" ? external : s.runtime === value.owner.provider);
}
function validEntries(entries: readonly unknown[], version: IndexVersion): entries is (ConversationMetadata & { state?: unknown })[] {
  return entries.every(m => metadata(m, version)) && new Set(entries.map(m => (m as ConversationMetadata).conversationId)).size === entries.length;
}
export type IndexRead = { ok: true; entries: ConversationMetadata[] } | { ok: false; code: "corrupt" | "unknown_version" | "invalid" };
// archived: the ids a v1 or v2 index stored as archived, which only an earlier build's journal reads (recover).
type IndexFile = { ok: true; version: IndexVersion; entries: ConversationMetadata[]; archived: Set<string> } | Extract<IndexRead, { ok: false }>;
export function parseIndex(text: string): IndexRead {
  const read = parseIndexFile(text);
  return read.ok ? { ok: true, entries: read.entries } : read;
}
// v1 and v2 are read into the v3 shape; the first save writes v3, which earlier builds refuse. An archived conversation
// loses seenSeq, so its whole history counts as seen and its archive interruption does not show as unseen.
function parseIndexFile(text: string): IndexFile {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, code: "corrupt" }; }
  if (!object(raw)) return { ok: false, code: "corrupt" };
  const version = raw.v;
  if (version !== 1 && version !== 2 && version !== 3) return { ok: false, code: "unknown_version" };
  if (!Array.isArray(raw.conversations) || !validEntries(raw.conversations, version)) return { ok: false, code: "invalid" };
  const archived = new Set(version === 3 ? [] : raw.conversations.filter(m => m.state === "archived").map(m => m.conversationId));
  const entries = raw.conversations.map((m): ConversationMetadata => {
    const { state: _state, ...rawEntry } = m;
    const entry = readClaudeRunMode(storedMode(rawEntry));
    const owned = version === 1 ? { ...entry, owner: { kind: "legacy-external" } } as ConversationMetadata : entry;
    if (!archived.has(m.conversationId)) return owned;
    const { seenSeq: _seen, ...rest } = owned;
    return rest;
  });
  return { ok: true, version, entries, archived };
}
// Unlike the other known fields, a permission mode this build cannot read (a later build's mode) reads as Default for
// that entry alone instead of making the index invalid; Default is never wider than the person's own settings.
function storedMode(m: ConversationMetadata): ConversationMetadata {
  const stored: unknown = m.permissionMode;
  if (!("permissionMode" in m) || (permissionModeId(stored) && stored !== "default")) return m;
  const { permissionMode: _unknown, ...rest } = m;
  return rest as ConversationMetadata;
}
// The same for the run mode: a value this build cannot name (a later build's, or Claude's "default") drops that key
// alone, which reads as none seen.
function readClaudeRunMode(m: ConversationMetadata): ConversationMetadata {
  const stored: unknown = m.claudeRunMode;
  if (!("claudeRunMode" in m) || claudeRunModeId(stored)) return m;
  const { claudeRunMode: _unknown, ...rest } = m;
  return rest as ConversationMetadata;
}
// The kind an action belongs to, or null for any other value.
function actionOf(value: unknown): string | null {
  return Object.entries(ACTIVITY_ACTIONS).find(([action]) => action === value)?.[1] ?? null;
}
// preset: an id only beside the preset action, and the preset action only with one.
function presetFits(action: unknown, preset: unknown): boolean { return action === "preset" ? presetId(preset) : preset === undefined; }
// read: an activity's action is checked only when written; a stored one this build cannot place reads as absent (readable).
function payload(value: Record<string, unknown>, read = false): value is Record<string, unknown> & EventPayload {
  switch (value.type) {
    case "turn.done": case "conversation.archived": case "conversation.restored": return true;
    case "turn.started":
      if (value.continuation !== undefined || value.continuationRetry !== undefined) {
        const fresh = value.continuation === true && value.continuationRetry === undefined;
        const retry = value.continuationRetry === true && value.continuation === undefined;
        return (fresh || retry) && value.report === undefined && (value.reviewedContext === undefined || (str(value.reviewedContext) && value.reviewedContext.length <= CONTINUATION_CONTEXT_LIMIT));
      }
      if (value.reviewedContext !== undefined) return false;
      return value.report === undefined || (object(value.report) && Array.isArray(value.report.taskIds) && value.report.taskIds.length > 0 &&
        [...value.report.taskIds].every(id => bounded(id, LIMITS.label)));
    case "conversation.bound": return validCanvas(value.canvas);
    // A handoff's first message holds the earlier agent's text as written, so its markers are not anchor tokens.
    case "user.message": return str(value.text) && Array.isArray(value.anchors) && [...value.anchors].every(validAnchor) &&
      (value.origin === undefined ? anchorTokens(value.text, value.anchors) !== null : validOrigin(value.origin) && value.anchors.length <= LIMITS.anchors && bounded(value.text, LIMITS.text)) &&
      (value.attachments === undefined || (Array.isArray(value.attachments) && (value.origin === undefined || value.attachments.length <= LIMITS.attachments) && [...value.attachments].every(validAttachment)));
    case "handoff.requested": return object(value.canvas) && bounded(value.canvas.path, LIMITS.path) && bounded(value.text, LIMITS.text) && via(value.via);
    case "handoff.resolved":
      if ((value.canvas !== undefined && !(object(value.canvas) && bounded(value.canvas.path, LIMITS.path))) || !via(value.via)) return false;
      if (value.outcome === "started") return object(value.target) && bounded(value.target.conversationId, LIMITS.label) && validCanvas(value.target.canvas);
      if (value.outcome === "sent") return object(value.target) && bounded(value.target.conversationId, LIMITS.label) && validCanvas(value.target.canvas) &&
        (value.target.title === undefined || bounded(value.target.title, LIMITS.label)) && typeof value.queued === "boolean";
      if (value.outcome === "refused") return bounded(value.reason, LIMITS.label);
      return value.outcome === "cancelled";
    case "handoff.missed": case "canvas.drawn": return validCanvas(value.canvas);
    case "message.delta": case "message.done": return str(value.messageId) && str(value.text);
    case "activity": return ["edit", "read", "command", "other"].includes(String(value.kind)) && str(value.summary) && (value.path === undefined || str(value.path)) && (value.insideDesign === undefined || typeof value.insideDesign === "boolean") && (value.callId === undefined || bounded(value.callId, LIMITS.label)) &&
      (read || ((value.action === undefined || actionOf(value.action) === value.kind) && presetFits(value.action, value.preset)));
    // path takes an activity's own check: a narrower limit would end the turn on one long path.
    case "activity.result": return bounded(value.callId, LIMITS.label) && (value.path === undefined || str(value.path)) && object(value.lines) && count(value.lines.added) && count(value.lines.removed);
    case "permission.request": return str(value.requestId) && str(value.tool) && str(value.summary) && (value.reason === undefined || str(value.reason)) && Array.isArray(value.options) && value.options.length > 0 &&
      [...value.options].every(o => object(o) && str(o.id) && str(o.label) && ["allow", "allowAlways", "deny"].includes(String(o.kind)) && (o.detail === undefined || str(o.detail)));
    case "permission.resolved": return str(value.requestId) && str(value.optionId);
    case "question.request": return str(value.requestId) && Array.isArray(value.questions) && questions([...value.questions]) && (value.reply === undefined || value.reply === true);
    case "question.resolved": return str(value.requestId) && ["answered", "skipped", "expired"].includes(String(value.outcome)) &&
      (value.answers === undefined || (value.outcome === "answered" && storedAnswers(value.answers)));
    case "fast.unused": return (value.reason === undefined || oneOf(FAST_UNUSED_REASONS, value.reason)) &&
      (value.turnedOff === undefined || (value.turnedOff === true && value.reason !== undefined && value.reason !== "cooldown"));
    case "context.usage": return Number.isSafeInteger(value.used) && (value.used as number) >= 0 && Number.isSafeInteger(value.size) && (value.size as number) >= 1;
    case "interrupted": return oneOf(INTERRUPT_REASONS, value.reason) && (value.by === undefined || bounded(value.by, LIMITS.label));
    // The bounds tasks.ts cuts to: ids and text at 512, a description possibly empty.
    case "task.done": return bounded(value.taskId, LIMITS.label) && (value.toolUseId === undefined || bounded(value.toolUseId, LIMITS.label)) &&
      bounded(value.description, LIMITS.label, true) && oneOf(["agent", "command"], value.kind) && (value.subagentType === undefined || bounded(value.subagentType, LIMITS.label)) &&
      oneOf(TASK_STATUSES, value.status) && (value.toolUses === undefined || count(value.toolUses)) && (value.durationMs === undefined || count(value.durationMs));
    case "turn.failed": return oneOf(FAILURE_CODES, value.code) && (value.detail === undefined || str(value.detail)) &&
      (value.code === "model_unavailable" ? str(value.model) && value.model !== "" : value.model === undefined);
    default: return false;
  }
}
// The limits the runners read with: a line past them came from no build that reads it.
function bounded(value: unknown, max: number, empty = false): value is string { return str(value) && value.length <= max && (empty || value.length > 0); }
function oneOf(list: readonly string[], value: unknown): boolean { return typeof value === "string" && list.includes(value); }
function count(value: unknown): boolean { return Number.isSafeInteger(value) && (value as number) >= 0; }
function questions(list: unknown[]): boolean {
  const L = QUESTION_LIMITS;
  return list.length > 0 && list.length <= L.questions && list.every(q => object(q) && bounded(q.id, L.label) && bounded(q.header, L.label, true) && bounded(q.question, L.text) &&
    typeof q.multiSelect === "boolean" && typeof q.other === "boolean" && (q.secret === undefined || q.secret === true) &&
    Array.isArray(q.options) && q.options.length <= L.options && (q.options.length > 0 || q.other) &&
    [...q.options].every(o => object(o) && bounded(o.label, L.label) && (o.description === undefined || bounded(o.description, L.label, true)))) &&
    new Set(list.map(q => (q as { id: string }).id)).size === list.length;
}
function storedAnswers(value: unknown): boolean {
  const L = QUESTION_LIMITS;
  return object(value) && Object.keys(value).length <= L.questions && Object.values(value).every(a => object(a) &&
    Array.isArray(a.selected) && a.selected.length <= L.options && [...a.selected].every(s => bounded(s, L.label)) && (a.other === undefined || bounded(a.other, L.text)));
}
// drafts.ts reads its attachments with this check too, so a draft keeps whatever a history keeps.
export function validAttachment(value: unknown): value is AttachmentRecord {
  if (!object(value) || !label(value.name) || typeof value.path !== "string" || !absolutePath(value.path)) return false;
  if (value.kind === "directory") return !("size" in value);
  return typeof value.size === "number" && Number.isSafeInteger(value.size) && value.size >= 0 && (value.kind === "image" || value.kind === "file");
}
// drafts.ts reads an agent's queued message's origin with this check too. chain: 1 to 5 ids ending with the sender's.
export function validOrigin(value: unknown): value is HandoffOrigin {
  if (!object(value) || value.kind !== "handoff" || !bounded(value.conversationId, LIMITS.label) || (value.canvas !== undefined && !validCanvas(value.canvas))) return false;
  const chain = value.chain;
  return via(value.via) && (value.provider === undefined || validStoredProvider(value.provider)) && (chain === undefined ||
    (Array.isArray(chain) && chain.length >= 1 && chain.length <= CHAIN_STEPS && chain.every(id => bounded(id, LIMITS.label)) && chain.at(-1) === value.conversationId));
}
function via(value: unknown): boolean { return value === undefined || value === "handoff" || value === "send"; }
function event(value: unknown, id: string, seq: number, read = false): value is ConversationEvent {
  return object(value) && value.v === 1 && value.conversationId === id && value.seq === seq && validId(value.turnId) &&
    typeof value.at === "string" && Number.isFinite(Date.parse(value.at)) && payload(value, read);
}
// A later build's action, or one on another kind, is dropped with any preset id so the step reads with its kind's words;
// so is a preset action whose id this build cannot keep.
function readable(value: ConversationEvent): ConversationEvent {
  if (value.type !== "activity" || (value.action === undefined && value.preset === undefined)) return value;
  const placed = value.action !== undefined && actionOf(value.action) === value.kind;
  if (placed && presetFits(value.action, value.preset)) return value;
  if (placed && value.action !== "preset") { const { preset: _preset, ...kept } = value; return kept; }
  const { action: _action, preset: _preset, ...rest } = value;
  return rest;
}
// A deletion: every other entry stays as it was, so an archived conversation of the same canvas is not made current.
// Null when the index does not hold the conversation.
export function deleteEntries(entries: readonly ConversationMetadata[], id: string): ConversationMetadata[] | null {
  return entries.some(m => m.conversationId === id) ? entries.filter(m => m.conversationId !== id) : null;
}
// Locate's move of a project folder: the old root's conversations, and a session folder inside it, follow to the new
// root; a session folder outside it stays. Null when nothing moves.
export function relocateEntries(entries: readonly ConversationMetadata[], from: string, to: string): ConversationMetadata[] | null {
  if (from === to || !entries.some(m => m.root === from)) return null;
  const inside = (path: string) => path === from || path.startsWith(from + "/");
  return entries.map(m => m.root !== from ? m : moved(m, to, inside(m.session.cwd) ? to + m.session.cwd.slice(from.length) : m.session.cwd));
}
function moved<T extends { root: string; session: { cwd: string } }>(m: T, root: string, cwd: string): T {
  return { ...m, root, session: { ...m.session, cwd } };
}
// The recorded deletions that committed: ids the index no longer holds. Compared without case: the store refuses ids
// that differ only by case, and a case-insensitive file system names both with one file.
export function committedDeletions(recorded: readonly string[], indexIds: readonly string[]): string[] {
  const held = new Set(indexIds.map(id => id.toLowerCase()));
  return recorded.filter(id => !held.has(id.toLowerCase()));
}
function parseDeletions(text: string): string[] | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!object(raw) || raw.v !== 1 || !Array.isArray(raw.ids)) return null;
  const ids: unknown[] = [...raw.ids];
  return ids.every(validId) && new Set(ids).size === ids.length ? ids : null;
}
export interface JournalWrite { id: string; turn: string; body: EventPayload }
// What an accepted change does to the index. replaced is always empty from this build; restore, a non-empty replaced
// and a start pinning other histories are an earlier build's, settled only beside its v1 or v2 index.
export type JournalChange =
  | { kind: "start"; id: string }
  | { kind: "continue"; id: string; from: string; to: string }
  | { kind: "bind" | "promote"; id: string; canvas: Canvas; replaced: string[] }
  | { kind: "restore"; id: string; replaced: string[] };
interface FileIdentity { id: string; size: number; ino: number; dev: number }
type Journal = JournalChange & { previous: FileIdentity[] };
function sameIds(a: readonly string[], b: readonly string[]): boolean { return a.length === new Set(b).size && new Set([...a, ...b]).size === a.length; }
function validChange(change: JournalChange): boolean {
  if (!validId(change.id)) return false;
  if (change.kind === "start") return true;
  if (change.kind === "continue") return providerSessionId(change.from) && providerSessionId(change.to) && change.from !== change.to;
  if ((change.kind === "bind" || change.kind === "promote") && !validCanvas(change.canvas)) return false;
  return Array.isArray(change.replaced) && change.replaced.every(validId) && !change.replaced.includes(change.id) && new Set(change.replaced).size === change.replaced.length;
}
// Whether an index holds the change, does not hold it yet, or neither (a damaged or foreign record). others: touched
// conversations besides the target. wasArchived reads only an earlier build's v1 or v2 index.
function changeState(change: JournalChange, others: readonly string[], index: readonly ConversationMetadata[], wasArchived = (_m: ConversationMetadata) => false): "committed" | "uncommitted" | null {
  const find = (id: string) => index.find(m => m.conversationId === id);
  const state = (id: string) => { const m = find(id); return m && wasArchived(m); };
  const all = (wanted: boolean) => others.every(id => state(id) === wanted);
  const target = find(change.id), targetState = target && wasArchived(target);
  switch (change.kind) {
    case "start":
      if (index.some(m => m.conversationId !== change.id && m.conversationId.toLowerCase() === change.id.toLowerCase())) return null;
      if (!target) return all(false) ? "uncommitted" : null;
      return targetState === false && all(true) ? "committed" : null;
    case "continue":
      if (!target || targetState !== false || target.owner.kind !== "doan" || others.length) return null;
      if (target.session.sessionId === change.from) return "uncommitted";
      return target.session.sessionId === change.to ? "committed" : null;
    case "bind": case "promote":
      if (!target || targetState !== false) return null;
      if (!target.canvas) return all(false) ? "uncommitted" : null;
      return sameCanvas(target.canvas, change.canvas) && all(true) ? "committed" : null;
    case "restore":
      if (!target) return null;
      if (targetState === true) return all(false) ? "uncommitted" : null;
      return all(true) ? "committed" : null;
  }
}
// A journal without a version predates the kinds and is always a start.
function parseJournal(raw: unknown): Journal {
  const legacy = object(raw) && raw.v === undefined && raw.kind === undefined;
  const kind = legacy ? "start" : object(raw) && raw.v === 1 && ["start", "continue", "bind", "promote", "restore"].includes(String(raw.kind)) ? raw.kind as JournalChange["kind"] : null;
  const invalid = () => new Error(kind ? `Invalid ${kind} recovery record` : "Invalid recovery record");
  if (!kind || !object(raw) || !validId(raw.id) || !Array.isArray(raw.previous)) throw invalid();
  const id = raw.id;
  let change: JournalChange;
  if (kind === "continue") {
    if (!providerSessionId(raw.from) || !providerSessionId(raw.to)) throw invalid();
    change = { kind, id, from: raw.from, to: raw.to };
  } else if (kind === "start") change = { kind, id };
  else if (kind === "restore") change = { kind, id, replaced: raw.replaced as string[] };
  else change = { kind, id, canvas: raw.canvas as Canvas, replaced: raw.replaced as string[] };
  if (!validChange(change)) throw invalid();
  const previous: FileIdentity[] = [];
  // A start's own log is not a previous record; every other kind lists its target among them.
  const ids = new Set(kind === "start" ? [id.toLowerCase()] : []), identities = new Set<string>();
  for (const old of raw.previous) {
    if (!object(old) || !validId(old.id) || typeof old.size !== "number" || !Number.isSafeInteger(old.size) || old.size < 0 || old.size > CONVERSATION_HISTORY_BYTES ||
        typeof old.ino !== "number" || !Number.isSafeInteger(old.ino) || old.ino < 0 || typeof old.dev !== "number" || !Number.isSafeInteger(old.dev) || old.dev < 0 ||
        ids.has(old.id.toLowerCase()) || identities.has(`${old.dev}:${old.ino}`)) throw invalid();
    ids.add(old.id.toLowerCase()); identities.add(`${old.dev}:${old.ino}`);
    previous.push({ id: old.id, size: old.size, ino: old.ino, dev: old.dev });
  }
  if (change.kind !== "start" && !sameIds(previous.map(old => old.id), [id, ...("replaced" in change ? change.replaced : [])])) throw invalid();
  return { ...change, previous };
}
// Returns a bounded history's identity and revision, including ctime to detect same-size edits with a restored mtime.
function historyStamp(fd: number): string {
  const stat = fstatSync(fd, { bigint: true });
  if (stat.size > BigInt(CONVERSATION_HISTORY_BYTES)) throw new Error("File exceeds limit");
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

// Persists validated conversation metadata and events, recovering interrupted changes before reads and writes.
export class ConversationStore {
  private readonly directory: string;
  private accepting = false;
  // Sequence cursors retain no message text; inactive conversations leave this bounded cache first.
  private sequences = new Map<string, { version: string; seq: number }>();
  constructor(userData: string) {
    const root = canonicalDirectory(userData); this.directory = join(root, "conversations");
    try { mkdirSync(this.directory, { mode: 0o700 }); } catch (error) { if (!object(error) || error.code !== "EEXIST") throw error; }
    if (canonicalDirectory(this.directory) !== this.directory) throw new Error("Linked conversation directory");
    this.recover();
  }
  list(): ConversationMetadata[] {
    if (!this.accepting) this.recover();
    return this.readIndex();
  }
  private readIndex(): ConversationMetadata[] { return this.readIndexFile().entries; }
  // A missing index is an empty v3 one.
  private readIndexFile(): Extract<IndexFile, { ok: true }> {
    let text: string;
    try { text = readRegular(join(this.directory, "index.json")); } catch (error) { if (object(error) && error.code === "ENOENT") return { ok: true, version: 3, entries: [], archived: new Set() }; throw error; }
    const read = parseIndexFile(text);
    if (!read.ok) throw new Error(read.code === "unknown_version" ? "Unsupported conversation index version" : "Invalid conversation index");
    return read;
  }
  save(entries: readonly ConversationMetadata[]): void {
    if (!this.accepting) this.recover();
    if (!validEntries(entries, 3)) throw new Error("Invalid conversation index");
    // A future or damaged index is kept for diagnosis instead of being replaced.
    this.readIndex();
    this.replace("index", JSON.stringify({ v: 3, conversations: entries }));
  }
  // <name>.json written whole: a temporary file, then the rename.
  private replace(name: string, text: string): void {
    const path = join(this.directory, `${name}-${randomUUID()}.tmp`);
    const fd = openRegular(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL);
    this.fill(fd, path, text);
    try { renameSync(path, join(this.directory, `${name}.json`)); } catch (error) { unlinkSync(path); throw error; }
  }
  // The index rename is the commit point. An undo record survives interrupted log writes.
  acceptStart(entries: ConversationMetadata[], id: string, writes: JournalWrite[]): ConversationEvent[] {
    return this.acceptChange({ kind: "start", id }, entries, writes);
  }
  // An earlier build's binding and promotion cut a conversation's log back to its prefix instead of removing it; each
  // kind has its own test of the new index. This build's changes touch their own conversation only.
  acceptChange(change: JournalChange, entries: ConversationMetadata[], writes: JournalWrite[]): ConversationEvent[] {
    this.recover();
    const currentIndex = this.readIndex();
    const touched = [...new Set(writes.map(w => w.id))];
    if (change.kind === "restore" || ("replaced" in change && change.replaced.length) || touched.some(id => id !== change.id)) throw new Error("Invalid change targets");
    if (!validChange(change) || !touched.every(validId) ||
        (change.kind !== "start" && !sameIds(touched, [change.id]))) throw new Error("Invalid change targets");
    const others = touched.filter(id => id !== change.id);
    if (changeState(change, others, currentIndex) !== "uncommitted" || changeState(change, others, entries) !== "committed") throw new Error("Invalid change targets");
    const previous = (change.kind === "start" ? others : touched).map(old => {
      const fd = openRegular(join(this.directory, `${old}.jsonl`));
      try { this.parse(readDescriptor(fd, CONVERSATION_HISTORY_BYTES), old); const stat = fstatSync(fd); return { id: old, size: stat.size, ino: stat.ino, dev: stat.dev }; } finally { closeSync(fd); }
    });
    const journal = join(this.directory, "start-undo.json");
    const temp = join(this.directory, `undo-${randomUUID()}.tmp`);
    const fd = openRegular(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL);
    this.fill(fd, temp, JSON.stringify({ v: 1, ...change, previous }));
    try { renameSync(temp, journal); } catch (error) { unlinkSync(temp); throw error; }
    let saved: ConversationEvent[];
    this.accepting = true;
    try {
      saved = writes.map(w => this.append(w.id, w.turn, w.body));
      this.save(entries);
    } catch (error) { this.recover(); throw error; } finally { this.accepting = false; }
    // A cleanup failure cannot turn a committed change into a rejected operation.
    try { unlinkSync(journal); } catch (error) { console.error("doan: committed change cleanup deferred", error); }
    return saved;
  }
  // The number of conversations moved; the index is written only when one moves.
  relocate(from: string, to: string): number {
    this.recover();
    const current = this.readIndex(), next = relocateEntries(current, from, to);
    if (!next) return 0;
    this.save(next);
    return current.filter(m => m.root === from).length;
  }
  // The deletion is recorded (deletions.json) before the index rename, its commit point, so only a recorded deletion's
  // history and drafts are removed later (finishDeletions), never a history a lost index merely omits.
  delete(id: string): void {
    this.recover();
    const next = deleteEntries(this.readIndex(), id); if (!next) throw new Error("not_found");
    const recorded = this.readDeletions();
    const added = !recorded.includes(id);
    if (added) this.replace("deletions", JSON.stringify({ v: 1, ids: [...recorded, id] }));
    try { this.save(next); } catch (error) {
      // Not committed: its entry leaves the record again, so it can never be finished later (say, once a lost index
      // was written anew without it). If that fails too, the next start still finds it indexed and only drops it.
      if (added) {
        try { if (recorded.length) this.replace("deletions", JSON.stringify({ v: 1, ids: recorded })); else unlinkSync(join(this.directory, "deletions.json")); }
        catch (cleanup) { console.error("doan: uncommitted conversation deletion left in its record", cleanup); }
      }
      throw error;
    }
    try { unlinkSync(join(this.directory, `${id}.jsonl`)); }
    catch (error) { if (!object(error) || error.code !== "ENOENT") console.error("doan: deleted conversation history left for the next start", error); }
  }
  // At start, after recovery: a recorded deletion the index no longer lists committed, so its history (regular file only)
  // and drafts go; one still listed is only dropped from the record. Failures stay recorded. Never throws.
  finishDeletions(discard: (id: string) => void): void {
    const record = join(this.directory, "deletions.json");
    let recorded: string[];
    try { recorded = this.readDeletions(); } catch (error) { console.error("doan: conversation deletion record unreadable; kept as it is", error); return; }
    if (!recorded.length) return;
    let indexed: string[];
    try {
      const read = parseIndex(readRegular(join(this.directory, "index.json")));
      if (!read.ok) throw new Error(read.code);
      indexed = read.entries.map(m => m.conversationId);
    } catch (error) { console.error("doan: conversation index unreadable; recorded deletions wait for the next start", error); return; }
    const left = new Set<string>();
    for (const id of committedDeletions(recorded, indexed)) {
      const path = join(this.directory, `${id}.jsonl`);
      try { if (lstatSync(path).isFile()) unlinkSync(path); }
      catch (error) { if (!object(error) || error.code !== "ENOENT") { console.error("doan: deleted conversation history left for the next start", error); left.add(id); } }
      try { discard(id); } catch (error) { console.error("doan: deleted conversation drafts left for the next start", error); left.add(id); }
    }
    try { if (left.size) this.replace("deletions", JSON.stringify({ v: 1, ids: [...left] })); else unlinkSync(record); }
    catch (error) { console.error("doan: conversation deletion record could not be updated", error); }
  }
  // The recorded deletions; none without the file. Throws when it cannot be read.
  private readDeletions(): string[] {
    let text: string;
    try { text = readRegular(join(this.directory, "deletions.json")); } catch (error) { if (object(error) && error.code === "ENOENT") return []; throw error; }
    const ids = parseDeletions(text); if (!ids) throw new Error("Invalid conversation deletion record");
    return ids;
  }
  private recover(): void {
    const path = join(this.directory, "start-undo.json");
    let text: string;
    try { text = readRegular(path); } catch (error) { if (object(error) && error.code === "ENOENT") return; throw error; }
    const journal = parseJournal(JSON.parse(text));
    const index = this.readIndexFile(), ids = journal.previous.map(old => old.id);
    const others = ids.filter(id => id !== journal.id);
    // An archiving or restoring journal is an earlier build's, which never writes v3: it is settled against the v1 or v2
    // index beside it and is damaged beside a v3 one. Every other journal is read against the migrated index.
    const earlier = journal.kind === "restore" || others.length > 0;
    if (earlier && index.version === 3) throw new Error(`Invalid ${journal.kind} recovery record`);
    const state = changeState(journal, others, index.entries, earlier ? m => index.archived.has(m.conversationId) : undefined);
    if (!state) throw new Error(`Invalid ${journal.kind} recovery record`);
    if (state === "uncommitted") {
      const identities = new Set(journal.previous.map(old => `${old.dev}:${old.ino}`));
      const targets: { fd: number; size: number }[] = [];
      let newFd: number | undefined;
      try {
        // Validate every pinned target and rollback prefix before the first destructive write.
        for (const old of journal.previous) {
          const fd = openRegular(join(this.directory, `${old.id}.jsonl`), constants.O_RDWR);
          targets.push({ fd, size: old.size });
          const stat = fstatSync(fd);
          if (stat.ino !== old.ino || stat.dev !== old.dev || stat.size < old.size) throw new Error("Recovery file identity changed");
          const prefix = readDescriptor(fd, CONVERSATION_HISTORY_BYTES, old.size);
          if (prefix && !prefix.endsWith("\n")) throw new Error("Invalid recovery boundary");
          this.parse(prefix, old.id);
        }
        // Only a start created a log of its own, which goes away with it.
        if (journal.kind === "start") {
          try { newFd = openRegular(join(this.directory, `${journal.id}.jsonl`)); }
          catch (error) { if (!object(error) || error.code !== "ENOENT") throw error; }
          if (newFd !== undefined) {
            const stat = fstatSync(newFd);
            if (identities.has(`${stat.dev}:${stat.ino}`)) throw new Error("Invalid start recovery target");
          }
        }
        for (const target of targets) ftruncateSync(target.fd, target.size);
        if (newFd !== undefined) unlinkSync(join(this.directory, `${journal.id}.jsonl`));
      } finally { if (newFd !== undefined) closeSync(newFd); for (const target of targets) closeSync(target.fd); }
    }
    unlinkSync(path);
  }
  read(id: string): ConversationEvent[] {
    if (!this.accepting) this.recover();
    if (!validId(id)) throw new Error("Invalid conversation ID");
    let text: string;
    try { text = readRegular(join(this.directory, `${id}.jsonl`), CONVERSATION_HISTORY_BYTES); } catch (error) { if (object(error) && error.code === "ENOENT") return []; throw error; }
    return this.parse(text, id);
  }
  // Aggregation must distinguish a missing indexed history from a valid empty one.
  readRequired(id: string): ConversationEvent[] {
    if (!this.accepting) this.recover();
    if (!validId(id)) throw new Error("Invalid conversation ID");
    return this.parse(readRegular(join(this.directory, `${id}.jsonl`), CONVERSATION_HISTORY_BYTES), id);
  }
  // Returns a regular history's identity and revision after recovery; missing, unsafe or oversized files throw.
  historyVersion(id: string): string {
    if (!this.accepting) this.recover();
    if (!validId(id)) throw new Error("Invalid conversation ID");
    const fd = openRegular(join(this.directory, `${id}.jsonl`));
    try { return historyStamp(fd); } finally { closeSync(fd); }
  }
  // The last event's seq, parsing only a history changed since its cursor was taken; a missing one is 0, as read() has it.
  lastSeq(id: string): number {
    if (!this.accepting) this.recover();
    if (!validId(id)) throw new Error("Invalid conversation ID");
    let fd: number;
    try { fd = openRegular(join(this.directory, `${id}.jsonl`)); } catch (error) { if (object(error) && error.code === "ENOENT") return 0; throw error; }
    try {
      const version = historyStamp(fd), cursor = this.sequences.get(id);
      if (cursor?.version === version) return cursor.seq;
      const seq = this.parse(readDescriptor(fd, CONVERSATION_HISTORY_BYTES), id).length;
      this.rememberSequence(id, version, seq);
      return seq;
    } finally { closeSync(fd); }
  }
  // Remembers only the most recently used histories, without retaining their event arrays.
  private rememberSequence(id: string, version: string, seq: number): void {
    this.sequences.delete(id);
    this.sequences.set(id, { version, seq });
    if (this.sequences.size > 256) {
      const oldest = this.sequences.keys().next().value;
      if (oldest !== undefined) this.sequences.delete(oldest);
    }
  }
  private parse(text: string, id: string): ConversationEvent[] {
    const result: ConversationEvent[] = [];
    for (const line of text.split("\n")) {
      if (!line) continue;
      const raw: unknown = JSON.parse(line);
      if (!event(raw, id, result.length + 1, true)) throw new Error("Invalid conversation event");
      result.push(readable(raw));
    }
    return result;
  }
  append(id: string, turnId: string, body: EventPayload): ConversationEvent {
    return this.appendAll(id, turnId, [body])[0]!;
  }
  // Several events of one turn in one write: an invalid event, the size limit or an open or read failure leaves none, so
  // a send's user.message is never saved without its turn.started. A short write is not rolled back.
  appendAll(id: string, turnId: string, bodies: readonly EventPayload[]): ConversationEvent[] {
    return this.appendTurns(id, bodies.map(body => ({ turnId, body })));
  }
  // Appends events from multiple turns in one validated write, rechecking a history whenever its revision changes.
  appendTurns(id: string, entries: readonly { turnId: string; body: EventPayload }[]): ConversationEvent[] {
    if (!this.accepting) this.recover();
    if (!validId(id)) throw new Error("Invalid conversation ID");
    const fd = openRegular(join(this.directory, `${id}.jsonl`), constants.O_RDWR | constants.O_APPEND | constants.O_CREAT);
    try {
      const version = historyStamp(fd), cursor = this.sequences.get(id);
      const lastSeq = cursor?.version === version ? cursor.seq : this.parse(readDescriptor(fd, CONVERSATION_HISTORY_BYTES), id).length;
      const at = new Date().toISOString();
      const saved = entries.map(({ turnId, body }, i): ConversationEvent => ({ ...body, v: 1, conversationId: id, turnId, seq: lastSeq + 1 + i, at }));
      if (!saved.every(next => event(next, id, next.seq))) throw new Error("Invalid conversation event");
      const serialized = saved.map(next => JSON.stringify(next) + "\n").join("");
      if (fstatSync(fd).size + Buffer.byteLength(serialized, "utf8") > CONVERSATION_HISTORY_BYTES) throw new Error("File exceeds limit");
      this.sequences.delete(id);
      this.write(fd, serialized);
      this.rememberSequence(id, historyStamp(fd), lastSeq + saved.length);
      return saved;
    } finally { closeSync(fd); }
  }
  // Nothing lists the conversations directory at start, so a temporary file a failed write leaves would stay for good.
  private fill(fd: number, temp: string, text: string): void {
    try {
      try { this.write(fd, text); } finally { closeSync(fd); }
    } catch (error) { unlinkSync(temp); throw error; }
  }
  private write(fd: number, text: string): void {
    const bytes = Buffer.from(text); if (writeSync(fd, bytes) !== bytes.length) throw new Error("Incomplete conversation write");
  }
}
// An append failure every later append of the same history meets again: the size limit, content that does not parse (a
// torn last line included), or an event the history cannot take; an open or I/O error may pass.
export function refusesForGood(error: unknown): boolean {
  if (error instanceof SyntaxError) return true;
  return error instanceof Error && ["File exceeds limit", "Invalid conversation event", "Incomplete conversation write"].includes(error.message);
}
