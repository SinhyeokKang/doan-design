import type { AuthSnapshot } from "../main/agentAuth/ipc";
import type { Provider, StoredProvider } from "../main/agentAuth/types";
import type { ConversationSummary } from "../main/conversation/summary";
import type { Anchor, Canvas, ConversationEvent } from "../main/conversation/types";
import { hasContent, sameSegments, toMessage, typedText, type FieldSegment } from "./anchorField";
import { pickerAction, PROVIDER_NAMES, type SettingsAction } from "./agentAuthView";
import type { ComposerShape, ComposerTurn } from "./composerRules";
import { asksPerson, stripState } from "./conversationStrip";
import {
  agentProblem, composeRequest, draftProblem, presetPlaceholder, startErrorView, type AttachmentDraft, type ModelPickerView, type PresetSummary,
} from "./homeComposer";
import { DEVICE } from "./windowPlatform";

// The docked composer's rules: its host owns the conversation, lists and calls to main; these only decide.

export const LEGACY_CURSOR_NOTICE = "Cursor was replaced by Grok Build, so this conversation can’t continue.";
export const LEGACY_EXTERNAL_NOTICE = "This conversation ran with your own Claude Code or Codex setup, which Doan no longer uses, so it can’t continue. Start a new conversation to keep working.";

// owner: absent for a Doan connection's conversation; "legacy-external" for one that ran on the person's own setup.
export type DockedMode =
  | { kind: "existing"; conversationId: string; provider: StoredProvider; owner?: "legacy-external" }
  | { kind: "new"; root: string; canvas?: Canvas };

// A conversation that can't continue shows this notice in the composer's place: a retired provider's, or one that ran on
// the person's own setup. The provider is the one whose mark the notice carries.
export function readOnlyNotice(mode: DockedMode): { text: string; provider: StoredProvider } | null {
  if (mode.kind !== "existing") return null;
  if (mode.provider === "cursor") return { text: LEGACY_CURSOR_NOTICE, provider: "cursor" };
  return mode.owner === "legacy-external" ? { text: LEGACY_EXTERNAL_NOTICE, provider: mode.provider } : null;
}
// The notice's first sentence, which describes a tool turned off by it.
export function readOnlyDescription(notice: { text: string }): string {
  return notice.text.split(/(?<=\.)\s/, 1)[0]!;
}
// The host's mode for a listed or started conversation, with its owner as the list names it.
export function existingMode(conversationId: string, provider: StoredProvider, owner: ConversationSummary["owner"] | undefined): DockedMode {
  return { kind: "existing", conversationId, provider, ...(owner === "legacy-external" ? { owner } : {}) };
}

export interface DockedDraft {
  // Converted to {text, anchors} only when sent.
  segments: readonly FieldSegment[]; preset: PresetSummary | null; attachments: readonly AttachmentDraft[];
  // A box whose text fits one line again stays a box (composerShape), also after a switch back.
  shape: ComposerShape;
}
export const EMPTY_DRAFT: DockedDraft = { segments: [], preset: null, attachments: [], shape: "capsule" };

// A canvas is keyed by its id when it has one, so a moved canvas keeps its draft.
export function draftKey(mode: DockedMode): string {
  if (mode.kind === "existing") return `conversation:${mode.conversationId}`;
  const canvas = mode.canvas;
  if (!canvas) return `root:${mode.root}`;
  return `canvas:${JSON.stringify([mode.root, canvas.id === undefined ? "path" : "id", canvas.id ?? canvas.path])}`;
}

// alert: a moved or deleted file, shown as an error notice as on Home; tipOnly: Send's tooltip and description, no line;
// the other reasons are a quiet line.
export interface DockedReason { text: string; action?: SettingsAction; alert?: true; tipOnly?: true }

export interface DockedInput {
  mode: DockedMode; project: string; auth: AuthSnapshot | null | undefined;
  // null: none ready.
  provider: Provider | null;
  draft: DockedDraft;
  skills: readonly string[];
  turn: ComposerTurn;
  // What the waiting turn asks first (waitingAsk); null or absent while the events do not show it yet.
  asks?: "permission" | "question" | null;
  sending: boolean;
  // Send waits with Home's reason, whatever the draft holds.
  unavailable?: string | null;
}

// The list lags the merged events. An ended turn while the list still says working holds, as steerPhaseOf orders it;
// otherwise the list decides, and a working list reads running here.
export function composerTurn(events: readonly ConversationEvent[] | null, summary: ConversationSummary | undefined, live: boolean): ComposerTurn {
  const kind = events && events.length ? stripState(events).kind : null;
  if (kind !== null && asksPerson(kind)) return "waiting";
  if ((kind === "starting" || kind === "working") && live) return "running";
  if (kind === "done" || kind === "failed" || kind === "interrupted") return summary?.working ? "holding" : "idle";
  if (summary?.phase === "waiting") return "waiting";
  return summary?.working ? "running" : "idle";
}

// The answer popover's first request, oldest first as stripState finds it.
export function waitingAsk(events: readonly ConversationEvent[] | null): "permission" | "question" | null {
  if (!events || events.length === 0) return null;
  const kind = stripState(events).kind;
  return asksPerson(kind) ? kind : null;
}

// While a request waits nothing is sent or queued: the agent would read it only after the answer.
export function waitReason(asks: DockedInput["asks"]): string {
  return asks === "question" ? "Answer the question first" : "Answer the permission request first";
}

export function dockedAvailability(input: DockedInput): { enabled: boolean; reason: DockedReason | null } {
  const { draft, mode } = input;
  const off = (reason: DockedReason | null) => ({ enabled: false, reason });
  const existing = mode.kind === "existing" ? mode.provider : null;
  const readOnly = readOnlyNotice(mode);
  if (readOnly) return off({ text: readOnly.text });
  if (input.sending) return off(null);
  if (input.unavailable) return off({ text: input.unavailable });
  const agent = mode.kind === "new" ? agentProblem(input.auth, input.provider) : existing === null || existing === "cursor" ? null : providerProblem(input.auth, existing);
  if (agent) return off({ text: agent.text, ...("kind" in agent && agent.kind === "noAgent" ? { tipOnly: true as const } : {}), ...("action" in agent ? { action: agent.action } : {}) });
  if (input.turn === "waiting") return off({ text: waitReason(input.asks), tipOnly: true });
  if (!hasContent(draft.segments) && !draft.preset && draft.attachments.length === 0) return off(null);
  const problem = draftProblem(draft.segments, draft.preset, draft.attachments, input.skills);
  return problem ? off({ text: problem.text, ...(problem.kind === "attachmentMissing" ? { alert: true as const } : {}) }) : { enabled: true, reason: null };
}

// The provider is fixed, so it offers its own fix in Settings rather than another agent.
function providerProblem(auth: AuthSnapshot | null | undefined, provider: Provider): DockedReason | null {
  if (!auth) return null;
  const status = auth.providers.find(item => item.provider === provider);
  const name = PROVIDER_NAMES[provider];
  if (!status || status.account === null) return { text: `${name} isn’t connected.`, action: { label: "Open Agents settings", target: { section: "agents", provider } } };
  const action = pickerAction(status);
  if (!action) return null;
  if (action.label === "Sign in again") return { text: `${name}’s sign-in expired.`, action };
  const incompatible = !status.readiness.ready && status.readiness.cause === "version_incompatible";
  if (action.label === "Update" || incompatible) return { text: `${name} needs an update.`, action: { ...action, label: "Update" } };
  return { text: `${name} can’t run right now.`, action };
}

export function dockedMessage(draft: DockedDraft, skills: readonly string[] = []): { text: string; anchors: Anchor[] } {
  const message = toMessage(draft.segments) ?? { text: typedText(draft.segments), anchors: [] };
  return { text: composeRequest(message.text, draft.preset, skills, draft.attachments.length), anchors: message.anchors };
}

// A canvas that is gone replaces the composer. blocked keeps the draft in a field that takes no input, with the reason
// line.
export type DockedRefusal = { kind: "gone" } | { kind: "notice"; text: string; retry?: boolean; startNew?: boolean }
  | { kind: "blocked"; text: string; action?: SettingsAction };
export function hasDraft(draft: DockedDraft | undefined): draft is DockedDraft {
  return draft !== undefined && (draft.segments.length > 0 || draft.preset !== null || draft.attachments.length > 0);
}
export const sameDraft = (a: DockedDraft, b: DockedDraft) => sameSegments(a.segments, b.segments) && (a.preset?.id ?? null) === (b.preset?.id ?? null)
  && a.attachments.map(item => item.key).join("\n") === b.attachments.map(item => item.key).join("\n");
// An accepted send settles its draft to `left` only if unchanged since; a start moves `left` to the new
// conversation unless that draft already holds something.
export function settleSent(drafts: ReadonlyMap<string, DockedDraft>, at: string, sent: DockedDraft, left: DockedDraft, to?: string): ReadonlyMap<string, DockedDraft> {
  if (!sameDraft(drafts.get(at) ?? EMPTY_DRAFT, sent)) return drafts;
  if (to !== undefined && to !== at && hasDraft(left) && !hasDraft(drafts.get(to))) return new Map(drafts).set(to, left).set(at, EMPTY_DRAFT);
  return new Map(drafts).set(at, left);
}
// The two share that field; a draft already waiting there stays.
export function carryDraft(drafts: ReadonlyMap<string, DockedDraft>, from: string, to: string): ReadonlyMap<string, DockedDraft> {
  const draft = drafts.get(from), waiting = drafts.get(to);
  if (!draft || (waiting && (waiting.segments.length || waiting.preset || waiting.attachments.length))) return drafts;
  return new Map(drafts).set(to, draft).set(from, EMPTY_DRAFT);
}
// Only a start names the reset.
export function dockedRefusal(code: string, mode: DockedMode, provider: Provider, project: string, resets: string | null = null): DockedRefusal {
  if (code === "canvas_not_found") return { kind: "gone" };
  if (mode.kind === "new") {
    const view = startErrorView(code, provider, project, resets);
    return { kind: "notice", text: view.text, ...(view.retry ? { retry: true } : {}) };
  }
  const p = PROVIDER_NAMES[provider];
  // Retry never runs a conversation another sign-in owns, so the notice offers a new conversation instead.
  if (Object.hasOwn(OTHER_SIGN_IN, code)) return { kind: "notice", text: OTHER_SIGN_IN[code]!(p), startNew: true };
  // Sending again gets the same refusal (a session the CLI cannot open, or a CLI below the minimum), so no retry.
  if (code === "session_unavailable" || code === "no_session") return { kind: "notice", text: "This conversation’s session isn’t available, so it can’t continue here.", startNew: true };
  const text = SEND_ERRORS[code]?.(p) ?? "Couldn’t send your message. Try again.";
  return { kind: "notice", text };
}
const OTHER_SIGN_IN: Record<string, (p: string) => string> = {
  account_changed: p => `This conversation’s session belongs to another ${p} account, so it can’t continue here. To continue it, sign out, then sign in to that account in Settings > Agents.`,
  // Only the organization differs; signing in to that organization brings the conversation back.
  workspace_changed: p => `This conversation’s session belongs to another organization of your ${p} account, so it can’t continue here. To continue it, sign in to the organization this conversation started in.`,
  // The account may be the same, so never "another account".
  sign_in_changed: p => `This conversation’s session belongs to an earlier ${p} sign-in, so it can’t continue here.`,
};
const SEND_ERRORS: Record<string, (p: string) => string> = {
  busy: p => `${p} is finishing a previous run. Try again in a moment.`,
  // The code alone does not tell an expired sign-in from none.
  not_logged_in: p => `Sign in to ${p} in Settings > Agents, then send again.`,
  rate_limited: p => `${p} reached a usage limit. Send again after it resets.`,
  // The holder may be a terminal or a Doan conversation's background work; the window cannot tell which.
  session_in_use: p => `${p} is still using this session. Try again when it finishes.`,
  // Sending again gets the same refusal until a queued message goes out or is removed.
  queue_limit: () => "Too much is already queued. Remove a queued message, or wait for the queue to go out, then send again.",
  // The project's own key stays in its settings until the person removes it.
  credential_override: p => `${p} refused to run: this project’s Claude settings supply their own API key. Remove it, then send again.`,
  // Sending again meets the same missing or unusable install.
  cli_missing: p => `${p} isn’t installed on this ${DEVICE}. Install it in Settings > Agents, then send again.`,
  runtime_unsupported: p => `Doan doesn’t support this version of ${p}. Update it, then send again.`,
  // A download that failed usually passes on a later try.
  cli_install_failed: p => `Doan couldn’t download what ${p} needs. Check the connection and try again.`,
};

// One rule for both hosts, so the → key (takesSuggestion) reads the same answer the field draws. `empty`: no text and
// no chip (attachments may be there).
export interface PlaceholderInput {
  readOnly: boolean; preset: PresetSummary | null; empty: boolean; mode: DockedMode["kind"]; text: string;
  suggestion: string | null | undefined;
}
export function composerPlaceholder(input: PlaceholderInput): { text: string; suggestion: string | null } {
  if (input.preset && input.empty) return { text: presetPlaceholder(input.preset), suggestion: null };
  if (input.readOnly || !input.empty || input.mode !== "existing" || !input.suggestion) return { text: input.text, suggestion: null };
  return { text: input.suggestion, suggestion: input.suggestion };
}

export function canvasGoneText(project: string): string {
  return `This conversation’s canvas is no longer in ${project}, so it can’t continue.`;
}

// The picker lists only that provider's models and names the model with the provider in brackets.
export function dockedPicker(view: ModelPickerView, mode: DockedMode): ModelPickerView {
  if (mode.kind === "new" || mode.provider === "cursor") return view;
  const name = PROVIDER_NAMES[mode.provider];
  const mine = view.trigger.provider === mode.provider && !view.trigger.placeholder;
  const trigger = mine
    ? { ...view.trigger, provider: mode.provider, ariaLabel: `Model: ${view.trigger.label}${view.trigger.isDefault ? ", default" : ""} (${name})` }
    : { provider: mode.provider, label: "Model", ariaLabel: `Model: not chosen (${name})`, placeholder: true, isDefault: false };
  return {
    ...view,
    trigger,
    groups: view.groups.filter(group => group.provider === mode.provider),
  };
}
