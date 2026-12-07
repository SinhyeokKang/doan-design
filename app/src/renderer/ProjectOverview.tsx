import type { SidebarSlot } from "./canvasNotice";
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { DropdownMenu } from "radix-ui";
import { ChevronDown, SquarePen } from "lucide-react";
import type { Provider } from "../main/agentAuth/types";
import { readPermissionMode } from "../main/conversation/permissionMode";
import { sendNowShown } from "../main/conversation/steerSupport";
import type { ScheduledSend } from "../main/conversation/ipc";
import { liveReset, localClock, waitsForReset } from "./limitReset";
import type { AttachmentResult } from "../main/attachments";
import type { Canvas } from "../main/conversation/types";
import type { CanvasRow, FolderEntry } from "../main/view";
import type { ThumbnailHub } from "./thumbnails";
import type { HomeMemory } from "../restore/uiState";
import { requestTitleText } from "../main/conversation/requestLines";
import { messageLine } from "../main/conversation/messageText";
import { useProjectSkills } from "./useProjectSkills";
import { AlertIcon } from "./AlertIcon";
import { textSegments } from "./anchorField";
import { queuedMessage, startNewConversation, steerPhaseOf } from "./CanvasConversationPanel";
import { Tooltip, TooltipContent, TooltipTrigger, TooltipEscape } from "./components/ui/tooltip";
import { useActivationFocus } from "./activationFocus";
import { SuggestionButton } from "./ComposerParts";
import { ConversationDeleteItem, type DeleteTarget } from "./ConversationDeleteDialog";
import { ConversationHead } from "./ConversationLine";
import { announcedAgain, LIST_RETRY_IDLE, type ListRetry } from "./listRetry";
import { LIST_FAILED_TEXT, listFailedNotice, listRetryItem } from "./ListRetryButton";
import { useEditAndResend } from "./useEditAndResend";
import { focusFieldEnd } from "./chipField";
import { ConversationLoading, ConversationThread, focusConversation, openReplyLink, type CanvasChipPress, type ConversationThreadHandle, type LocateOutcome } from "./ConversationThread";
import type { ReplyAnchor } from "../main/conversation/replyAnchor";
import { copyText } from "./copyText";
import { appendQuoteToDraft } from "./threadCopy";
import { contextRing } from "./contextWindow";
import { useRingUsage } from "./ContextRing";
import { DockedComposer, type DockedFieldLink, type DockedOutcome, type DockedRequest } from "./DockedComposer";
import { carryDraft, composerTurn, draftKey, EMPTY_DRAFT, existingMode, readOnlyNotice, waitingAsk, type DockedMode } from "./dockedRules";
import { generationOf, modelsKey, type DockedSupport } from "./dockedSupport";
import type { RowAction } from "./homeCards";
import {
  attachRefusal, MAX_ATTACHMENTS, attachmentLimit, chosenAttachments, defaultEffort, defaultFast, defaultModel, fastToSend, defaultProvider, fixedPreference, MAX_PASTED_BYTES, modelOption, modelPickerView,
  selectableProvider, sendRefusal, suggestedPresets, suggestedPrompts, type AttachmentDraft, type ModelsState, type NewConversationDefault, type PresetSummary,
} from "./homeComposer";
import type { LastRequest } from "./homeConversations";
import type { StartInput, StartOutcome } from "./HomeComposerView";
import { projectConversationMenu } from "./overviewConversation";
import { entryTarget, type ListView, type OverviewRun } from "./overviewRun";
import { worktreeSwitchModel } from "./worktreeSwitchModel";
import { WorktreeSwitch } from "./WorktreeSwitch";
import { projectHue, projectInitial } from "./shellNavigation";
import type { SettingsTarget } from "./settingsSections";
import { threadItems, withSending } from "./threadItems";
import { stopBackground, threadTurn, turnOf } from "./turnStatus";
import { commandTurnLabel, firstTitleMessage, threadCommands } from "./commandView";
import { CommandCardNotice, focusPicker } from "./ComposerParts";
import type { ComposerChoice } from "./rememberChoice";
import { defaultPermission, permissionChoices, permissionPickerView } from "./permissionPicker";
import { dropAttachment } from "./conversationStore";
import { NameTip } from "./NameTip";
import { ListedGrace, listedTitle } from "./canvasCardText";

// The project conversation screen. OverviewRun decides which conversation shows; this component draws it and makes the calls to
// main the thread and composer ask for.

export interface ProjectOverviewProps {
  run: OverviewRun;
  support: DockedSupport;
  root: string;
  project: string;
  entry: FolderEntry;
  // The sidebar card's worktrees in saved order.
  slots?: ReadonlyMap<string, SidebarSlot>;
  worktrees: readonly FolderEntry[];
  homeDirectory: string | null;
  // The duplicate-ID notice (App's), under the header.
  notice: string | null;
  // Home's reason when the open Overview's project turned into a problem; Send waits on it.
  unavailable: string | null;
  list: ListView;
  // HomeRun's pending seen marks, so a status never flashes back between a mark and the next read.
  seen: ReadonlySet<string>;
  prefs: HomeMemory | null;
  defaults: NewConversationDefault | null | undefined;
  // A model or effort pick is remembered as Last used before any send.
  onRemember?(choice: ComposerChoice): void;
  now: number;
  onWorktree(root: string): void;
  // A canvas card's or handoff card's canvas, opened with that conversation in its panel, or the canvas alone.
  onOpenCanvas(canvas: Canvas, conversationId?: string): void;
  // The host's way into the composer: a handoff from the conversation shown keeps the screen while an IME composition
  // is under way.
  composerLink?: MutableRefObject<DockedFieldLink | null>;
  // A chip in an agent's reply: the host opens its canvas and moves to its target.
  onReplyChip?(link: ReplyAnchor): Promise<LocateOutcome | null>;
  // A canvas chip's press, sent or in the composer: the host opens its canvas.
  onCanvasChip?: CanvasChipPress;
  // The window's thumbnails, for the thread's canvas cards; the Overview's list shares them.
  thumbnailHub?: ThumbnailHub;
  onRetryList(): void;
  // The failed list's Retry while it reads again (HomeRun listRetry).
  listRetry?: ListRetry;
  onStart(request: StartInput, last: LastRequest): Promise<StartOutcome>;
  // A send in an existing conversation, through HomeRun so the new canvas its turn makes opens.
  onSendConversation(provider: Provider, request: Parameters<Window["doan"]["sendConversation"]>[0]): Promise<void | ScheduledSend | { error: string; missing?: string[]; replaced?: string[]; resetsAt?: string }>;
  // A problem worktree's repair actions in the branch chip's menu, as the sidebar's project menu runs them.
  onAction(name: RowAction, root: string): void | Promise<void>;
  onProjectSettings(root: string): void;
  onSettings(target: SettingsTarget): void;
  onNotice?(text: string): void;
  // A row's Delete in the title menu: the host asks for confirmation and returns focus to `trigger`. False
  // when it does not open the alert (another modal, a locked page), so the closing menu returns focus as usual.
  onDeleteConversation?(target: DeleteTarget, trigger: HTMLElement | null): boolean;
}

const NEW_PLACEHOLDER = "Ask or describe what to design, / for presets";
const REPLY_PLACEHOLDER = "Reply, / for presets";
const NEW = "";
// One empty list for a project without one, so the thread's memoized chip data keeps its identity across renders.
const NO_ROWS: readonly CanvasRow[] = [];
const NO_PRESETS: readonly PresetSummary[] = [];

// The canvas a conversation names, as main matches it: an ID on either side matches by ID only, else the path.
export function sameCanvas(a: Canvas, b: Canvas): boolean {
  return a.id !== undefined || b.id !== undefined ? a.id !== undefined && a.id === b.id : a.path === b.path;
}
// A read-only conversation has no field: its newest thread entry takes focus instead.
const focusField = () => queueMicrotask(() => {
  if (typeof document === "undefined") return;
  const field = document.querySelector<HTMLElement>(".ov-main .composer-input");
  if (field) focusFieldEnd(field); else focusConversation(document.querySelector(".ov-main"));
});

// Presents a project conversation while preserving target-bound draft recovery, actions and focus.
export function ProjectOverview(props: ProjectOverviewProps) {
  const { run, support, root, project, list } = props;
  const listedGrace = useRef<ListedGrace | null>(null);
  listedGrace.current ??= new ListedGrace();
  const listRetry = props.listRetry ?? LIST_RETRY_IDLE;
  const listed = Array.isArray(list) ? list : null;
  const view = run.view(root);
  // A failed first read leaves nothing to wait for: the column is a new conversation.
  const conversationId = view.kind === "conversation" ? view.conversationId : null;
  const waiting = view.kind === "wait" && list !== "error";
  const summary = conversationId ? listed?.find(c => c.conversationId === conversationId) : undefined;
  const thread = conversationId ? run.thread(conversationId) : null;
  // A streamed delta does not redraw App (ConversationStore.event), so the thread is redrawn from its own subscription;
  // an event merged between this render and the subscription is drawn as it starts.
  const [, redrawThread] = useState(0);
  const drawnThread = useRef(thread); drawnThread.current = thread;
  useEffect(() => {
    if (!conversationId) return;
    const stop = run.store.subscribeThread(conversationId, () => redrawThread(n => n + 1));
    if (run.thread(conversationId) !== drawnThread.current) redrawThread(n => n + 1);
    return stop;
  }, [run, conversationId]);
  const provider = conversationId ? summary?.provider ?? run.providerOf(conversationId) : null;
  // A conversation this window started is a Doan connection's; any other is known once the list names it.
  const mode: DockedMode = conversationId && provider ? existingMode(conversationId, provider, summary?.owner ?? (run.providerOf(conversationId) ? "doan" : undefined)) : { kind: "new", root };
  const readOnly = readOnlyNotice(mode) !== null;
  // Until the list names the shown conversation its owner is unknown: it may be one that can't continue.
  const pending = !!conversationId && !provider && list !== "error";
  const key = draftKey(mode);
  const draft = run.drafts.get(key) ?? EMPTY_DRAFT;
  const healthy = props.entry.kind === "list" && !props.unavailable;
  const live = conversationId ? run.live(root, conversationId) : false;

  // Presets are read once for the run; accounts come from main's snapshots.
  useEffect(() => { if (!support.presets?.ok) support.readPresets(); }, []);
  // A chip's image thumbnail lives as long as some draft holds the chip.
  const { store: runStore } = run, { drafts: heldDrafts } = runStore;
  useEffect(() => support.keepThumbnails(runStore.attachmentKeys()), [support, runStore, heldDrafts]);
  useEffect(() => window.doan.onAgentAuth(snapshot => support.setAuth(snapshot)), []);
  const ringUsage = useRingUsage(window.doan);

  // The composer's agent, model and effort, as Home decides them for a new conversation; an existing one keeps its
  // provider and starts from its own model.
  const auth = support.auth;
  const pick = support.picks[key] ?? {};
  const chosen: Provider | null = mode.kind === "new" ? pick.provider ?? defaultProvider(auth, props.prefs?.lastProvider, props.defaults ?? null) : mode.provider === "cursor" ? null : mode.provider;
  const fixed = mode.kind === "new" && chosen ? fixedPreference(props.defaults ?? null, chosen) : null;
  const lists: Partial<Record<Provider, ModelsState>> = Object.fromEntries((auth?.providers ?? []).map(status => [status.provider, support.models[modelsKey(root, status.provider, status.generation)]]));
  const listState = chosen ? lists[chosen] : undefined;
  const saved = mode.kind === "new" ? (chosen ? props.prefs?.models?.[chosen] : undefined) : summary?.model ? { model: summary.model, ...(summary.effort ? { effort: summary.effort } : {}) } : undefined;
  const model = chosen ? modelOption(listState, pick.model ?? null)?.id ?? defaultModel(listState, saved, fixed) : null;
  const option = modelOption(listState, model);
  const keepDefault = mode.kind !== "new" && chosen === "claude" && saved?.model === "default" && pick.model === undefined && option?.default;
  const sendModel = keepDefault ? "default" : model;
  const effort = pick.effort !== undefined ? defaultEffort(option, pick.effort) : defaultEffort(option, saved?.model === sendModel ? saved.effort : undefined, fixed);
  // Fast, as effort: a new conversation's from its provider's Last used, an existing one's its own stored choice.
  const fast = pick.fast ?? (mode.kind === "new" ? defaultFast(props.prefs, chosen) : summary?.fast === true);
  const picker = modelPickerView(auth, lists, { provider: chosen, model, effort, fast });
  // The mode, as the model: a new conversation's from Home's rules, an existing one's its own stored mode.
  const stored = readPermissionMode(summary?.permissionMode);
  const choices = chosen ? permissionChoices(chosen, listState) : [];
  const permission = permissionPickerView(chosen, listState, mode.kind === "new"
    ? defaultPermission(choices, pick.permissionMode, chosen ? props.prefs?.permissions?.[chosen] : undefined, fixed)
    : defaultPermission(choices, pick.permissionMode ?? support.started[key] ?? stored, undefined, null), mode.kind === "new" ? undefined : summary?.claudeRunMode);
  // The run mode for the composer's status line: undefined until the list names the conversation (DockedComposer).
  const runMode = mode.kind === "new" ? null : summary ? summary.claudeRunMode ?? null : undefined;
  const permissionMode = permission?.mode;
  // An existing conversation's send names the shown mode only once it is known: before the list names the
  // conversation, Default would overwrite the mode it was started in.
  const sentMode = mode.kind === "new" || summary || pick.permissionMode !== undefined ? permissionMode : undefined;
  useEffect(() => { if (mode.kind !== "new") support.settlePermission(key, summary ? stored : null); }, [key, stored, summary !== undefined, pick.permissionMode]);
  const choiceTouched = Object.keys(pick).length > 0;
  // An existing conversation's stored mode is remembered only when it is picked here: a model pick alone must not
  // carry a mode (Full access included) the person chose for that conversation into new ones.
  const rememberedMode = mode.kind === "new" || pick.permissionMode !== undefined ? permissionMode : undefined;
  // Only a model picked here is marked: the shown one may be the provider's default (preferenceAfterPick).
  const modelPicked = { ...(pick.model !== undefined && pick.model === model ? { modelPicked: true as const } : {}), ...(pick.effort !== undefined ? { effortPicked: true as const } : {}) };
  useEffect(() => { if (choiceTouched && chosen) props.onRemember?.({ provider: chosen, model, effort, ...modelPicked, ...(rememberedMode ? { permissionMode: rememberedMode } : {}) }); }, [choiceTouched, chosen, model, effort, rememberedMode, pick.model, pick.effort]);
  const ready = chosen !== null && (auth?.providers ?? []).some(status => status.provider === chosen && status.account !== null && selectableProvider(status));
  // A new connection of the provider has a list of its own to read.
  const generation = chosen ? generationOf(auth, chosen) : 0;
  const projectSkills = useProjectSkills(window.doan, root, chosen, conversationId ? composerTurn(thread?.events ?? null, summary, live) : "idle", generation, conversationId);
  useEffect(() => { if (healthy && chosen && ready) support.readModels(root, chosen); }, [root, healthy, chosen, ready, generation]);

  const presets = support.presets?.ok ? support.presets.result.presets : NO_PRESETS;
  const prompts = mode.kind === "new" && !waiting && ready && healthy ? suggestedPrompts(props.entry, project, presets) : [];
  const started = draft.segments.length > 0 || draft.preset !== null || draft.attachments.length > 0;

  const handle = useRef<ConversationThreadHandle | null>(null);
  // Derived from the history only when it or an input changes: App renders this for any change of its own, and a long
  // history takes tens of milliseconds to fold.
  const events = thread?.events ?? null, read = thread?.read;
  const boundaries = conversationId ? run.store.boundaries(conversationId) : null;
  const commands = useMemo(() => provider && provider !== "cursor" && events && boundaries ? threadCommands(provider, events, boundaries) : null, [provider, events, boundaries]);
  const sources = props.entry.kind === "list" ? props.entry.sources : undefined;
  const starts = conversationId ? run.store.taskStarts(conversationId) : undefined;
  const drawn = useMemo(() => read === "ready" && events ? threadItems(events, root, live, commands ?? undefined, starts, sources, presets) : null, [read, events, root, live, commands, starts, sources, presets]);
  const items = drawn ? withSending(drawn, conversationId ? run.sending(conversationId) : []) : read === "error" || read === "retrying" ? "error" as const : null;
  // A command turn takes no message into it (main refuses Send now), so its rows wait for it to end.
  const lastTurn = useMemo(() => events ? turnOf(events, live) : null, [events, live]);
  const stage = conversationId ? run.store.stageOf(conversationId) : null, tasks = conversationId ? run.store.tasksOf(conversationId) : null;
  const stopping = summary?.stopping === true;
  const turn = useMemo(() => events && Array.isArray(items) && tasks ? threadTurn(events, items, live, stage, root, stopping, turnId => commands && provider && provider !== "cursor" ? commandTurnLabel(provider, commands, turnId) : null, tasks, sources, presets) : null,
    [events, items, live, stage, root, stopping, commands, provider, tasks, sources, presets]);
  const commandRuns = !!lastTurn && !lastTurn.ended && !!commands?.turns.has(lastTurn.turnId);
  const card = run.store.card(key);
  const cardAction = (target: "modelPicker" | "permissionPicker" | "agentsSettings") => {
    if (target === "agentsSettings") props.onSettings({ section: "agents", ...(chosen ? { provider: chosen } : {}) });
    else focusPicker(document.querySelector(".ov-main .ov-foot"), target);
  };
  const dismissCard = () => { run.store.showCard(key, null); focusField(); };
  // An entry's request, also for the conversation already shown; it waits for the request's item when the list told
  // of it before its event arrived.
  const scroll = conversationId ? run.scrollRequest(conversationId) : null;
  const asking = summary?.phase === "waiting";
  // An entry lands before main raises the window and a reply can come after the person left, so these focus moves are made
  // again on activation (POSTMORTEM 2026-11-17), and only while the same conversation shows.
  const handFocus = useActivationFocus();
  const shownNow = () => { const now = run.view(root); return now.kind === "conversation" ? { conversationId: now.conversationId, revision: run.revision(root) } : null; };
  const stillShowing = (shown: { conversationId: string; revision: number }) => { const now = shownNow(); return now?.conversationId === shown.conversationId && now.revision === shown.revision; };
  useEffect(() => {
    if (!conversationId || !scroll || !Array.isArray(items)) return;
    const target = entryTarget(items, asking);
    if (target.kind === "wait") return;
    run.takeScroll(conversationId);
    if (target.kind !== "item") return;
    // The answer popover opens on the request and focuses its choice; the thread does not scroll.
    run.store.expandPopover(conversationId);
    const shown = { conversationId, revision: run.revision(root) };
    handFocus(() => { if (stillShowing(shown)) handle.current?.focusItem(target.key); });
  }, [conversationId, scroll?.seq, Array.isArray(items) ? items.length : -1, asking]);
  const canvasListed = (canvas: Canvas) => props.entry.kind === "list" && props.entry.canvases.some(row => sameCanvas(canvas, row));
  const editRequest = useEditAndResend(run.store, root, `${root}\n${key}`, () => {
    const shown = shownNow();
    if (shown) handFocus(() => { if (stillShowing(shown)) focusField(); });
  });

  // Attachments go through main, which checks each file; each answer lands on its chip wherever the draft is now.
  // Refusals go to the composer's own notice (`report`), as Home's go under its composer.
  const settle = (keys: string[], results: readonly (AttachmentResult | null)[], report: (text: string) => void) => {
    const { notices, images } = run.settleAttachments(keys, results);
    if (typeof URL.createObjectURL === "function") for (const image of images) support.setThumbnail(image.key, URL.createObjectURL(new Blob([new Uint8Array(image.thumbnail)], { type: "image/png" })));
    if (notices.length) report(notices.join(" "));
  };
  const addChips = (at: string, chips: AttachmentDraft[]) => run.setDrafts(drafts => {
    const current = drafts.get(at) ?? EMPTY_DRAFT;
    return new Map(drafts).set(at, { ...current, attachments: [...current.attachments, ...chips] });
  });
  const addFiles = (files: File[], pasted: boolean, report: (text: string) => void) => {
    const at = key;
    const limit = attachmentLimit(draft.attachments.length, files.map(file => ({ pasted: false, size: file.size })));
    if (limit.notices.length) report(limit.notices.join(" "));
    const accepted = limit.accept.map(i => files[i]!);
    if (!accepted.length) return;
    const keys = accepted.map(() => crypto.randomUUID());
    addChips(at, accepted.map((file, i) => ({ key: keys[i]!, name: file.name, kind: file.type.startsWith("image/") ? "image" : "file", pasted: false, status: "checking", size: file.size })));
    void window.doan.addAttachmentFiles(accepted).catch(() => null).then(async results => {
      if (!results) { settle(keys, keys.map(() => null), report); return; }
      // A copied screenshot has no path on disk; it attaches as a pasted image instead. A Finder item main no longer
      // finds keeps main's answer: a folder named x.png has File.type image/png too.
      const final = await Promise.all(results.map(async (result, i) => {
        const file = accepted[i]!;
        if (!pasted || result.ok || result.error !== "not_found" || !file.type.startsWith("image/") || window.doan.droppedPath(file) !== null) return result;
        if (file.size > MAX_PASTED_BYTES) return { ok: false as const, name: "Pasted image", error: "too_large" as const };
        // A page-made image whose bytes can't be read settles with the rest of its batch.
        const bytes = await file.arrayBuffer().catch(() => null);
        if (!bytes) return result;
        return window.doan.addPastedImage(bytes).catch(() => null);
      }));
      settle(keys, final, report);
    });
  };
  const addPastedText = async (text: string, meta: { lines: number; excerpt: string }, report: (text: string) => void): Promise<boolean> => {
    const at = key;
    // The store reserves the place immediately; a second paste can arrive before the next render.
    if ((run.drafts.get(at) ?? EMPTY_DRAFT).attachments.length >= MAX_ATTACHMENTS) { report(attachRefusal("limit", "Pasted text", "pastedText")); return false; }
    const chip = crypto.randomUUID();
    addChips(at, [{ key: chip, name: "Pasted text", kind: "file", pasted: true, status: "checking", ...meta }]);
    const result = await window.doan.addPastedText(text, meta).catch(() => null);
    settle([chip], [result], report);
    return !!result?.ok && [...run.drafts.values()].some(draft => draft.attachments.some(a => a.key === chip && a.status === "ready"));
  };
  const chooseFiles = (report: (text: string) => void) => {
    const at = key, mark = run.store.dropMark();
    void window.doan.chooseAttachments().catch(() => []).then(results => {
      // The sheet was open while this draft was dropped (its conversation deleted, its project removed): the files go back.
      if (run.store.droppedSince(mark, at)) { for (const result of results) if (result.ok) void window.doan.removeAttachment(result.attachment.id); return; }
      const { chosen, release, notices } = chosenAttachments((run.drafts.get(at) ?? EMPTY_DRAFT).attachments.length, results);
      for (const id of release) void window.doan.removeAttachment(id);
      const keys = chosen.map(() => crypto.randomUUID());
      addChips(at, chosen.map((result, i) => ({ key: keys[i]!, name: result.ok ? result.attachment.name : result.name, kind: "file", pasted: false, status: "checking" })));
      settle(keys, chosen, report);
      if (notices.length) report(notices.join(" "));
    });
  };

  const changedModel = pick.model !== undefined || pick.effort !== undefined;
  const changedFast = fastToSend(pick.fast, chosen, picker.effort?.fast ?? null);
  const send = async (request: DockedRequest): Promise<DockedOutcome> => {
    if (mode.kind === "new") {
      if (!chosen) return { error: "no_agent" };
      const start: StartInput = {
        root, mode: "newDesign", runtime: chosen, text: request.text, ...(request.anchors.length ? { anchors: [...request.anchors] } : {}),
        ...(model ? { model } : {}), ...(model && effort ? { effort } : {}), ...(picker.effort?.fast?.on ? { fast: true } : {}), ...(permissionMode && permissionMode !== "default" ? { permissionMode } : {}), ...(request.attachments.length ? { attachments: request.attachments } : {}),
      };
      // A command remembers only its text, as Home's does: its preset and attachments stay in this draft.
      const last: LastRequest = request.command ? { root, segments: textSegments(request.text), preset: null, attachments: [], provider: chosen, model, effort }
        : { root, segments: draft.segments, preset: draft.preset, attachments: [...draft.attachments], provider: chosen, model, effort };
      const revision = run.revision(root);
      const outcome = await props.onStart(start, last);
      if ("ok" in outcome && outcome.conversationId) {
        run.store.markSent(outcome.conversationId, request.text, 0);
        support.clearPick(key);
        if (permissionMode) support.startedIn(draftKey({ kind: "existing", conversationId: outcome.conversationId, provider: chosen }), permissionMode);
        run.started(root, outcome.conversationId, chosen, revision);
        // The column shows the started conversation unless the person chose something else meanwhile; only then does a
        // command's leftover follow it.
        const view = run.view(root);
        const follows = view.kind === "conversation" && view.conversationId === outcome.conversationId;
        return { ok: true, ...(follows ? { conversationId: outcome.conversationId } : {}) };
      }
      return "ok" in outcome ? { ok: true } : outcome;
    }
    if (readOnly || mode.provider === "cursor") return { error: "session_unavailable" };
    const revision = run.revision(root);
    // A message that waits for the usage limit's reset carries no picker change; the picks stay for the next send.
    const waits = waitsForReset(summary);
    // A message that waits for the reset becomes a queued row instead.
    const settle = waits ? null : run.store.sendPending(mode.conversationId, { id: crypto.randomUUID(), text: request.text, anchors: request.anchors, attachments: request.files ?? [] });
    const unmark = waits ? null : run.store.markSent(mode.conversationId, request.text);
    const reply = await props.onSendConversation(mode.provider, {
      conversationId: mode.conversationId, text: request.text, anchors: [...request.anchors],
      ...(waits ? {} : { ...(changedModel && sendModel ? { model: sendModel, ...(effort ? { effort } : {}) } : {}), ...changedFast, ...(sentMode ? { permissionMode: sentMode } : {}) }), ...(request.attachments.length ? { attachments: request.attachments } : {}),
    }).catch(() => ({ error: "unknown" })).finally(() => settle?.());
    if (reply && ("error" in reply || "scheduled" in reply)) unmark?.();
    if (reply && "error" in reply) return reply;
    if (reply && "scheduled" in reply) {
      run.queued(root, mode.conversationId, queuedMessage(reply.scheduled.itemId, request));
      return { ok: true, itemId: reply.scheduled.itemId };
    }
    run.sent(root, mode.conversationId, revision);
    return { ok: true };
  };
  const queue = async (request: DockedRequest): Promise<DockedOutcome> => {
    if (mode.kind === "new") return { error: "not_running" };
    if (readOnly || mode.provider === "cursor") return { error: "session_unavailable" };
    const reply = await window.doan.queueConversation({ conversationId: mode.conversationId, text: request.text, anchors: [...request.anchors], ...(request.attachments.length ? { attachments: request.attachments } : {}) }).catch(() => ({ error: "unknown" as const }));
    if ("error" in reply) return sendRefusal(reply);
    // The row keeps the request's text; the request itself is kept for the thread, where Send now moves it.
    run.queued(root, mode.conversationId, queuedMessage(reply.itemId, request));
    return { ok: true, itemId: reply.itemId };
  };

  const menuItems = listed ? projectConversationMenu(listed, props.now, props.seen) : [];
  // A command does not name the conversation (main leaves one a command started untitled until a message).
  const firstMessage = useMemo(() => events && provider ? firstTitleMessage(provider, events) : undefined, [events, provider]);
  // The lists' "Conversation" stands in once the history shows only commands; while it is read the title stays empty.
  const untitled = thread?.events.some(event => event.type === "user.message") ? "Conversation" : "";
  const title = conversationId ? summary?.title || (firstMessage ? messageLine(requestTitleText(firstMessage.text), firstMessage.anchors) : untitled) : "New conversation";
  const picked = useRef(false);
  // The title menu's trigger, where focus returns after a Delete's confirmation; `deleting` keeps the closing menu from
  // taking focus back while the alert opens.
  const titleTrigger = useRef<HTMLButtonElement | null>(null);
  const deleting = useRef(false);
  // Controlled, so a Delete tooltip's Escape closes the menu too.
  const [menuOpen, setMenuOpen] = useState(false);
  // While the list is read the trigger is unavailable but stays focusable (aria-disabled, not Radix disabled, which
  // would drop a focused trigger's focus): the menu is held closed, and one open when the read began closes for good.
  const loading = list === "loading";
  useEffect(() => { if (loading) setMenuOpen(false); }, [loading]);
  const choose = (value: string) => {
    picked.current = true;
    run.select(root, value === NEW ? null : value);
  };
  const worktrees = worktreeSwitchModel(props.worktrees, root, props.homeDirectory, undefined, props.slots);

  // The column shows the new conversation state; a failed first read is one too.
  const showsNew = conversationId === null && !waiting;
  // A preset's line and the suggestion stand in for it inside the composer (dockedRules composerPlaceholder).
  const placeholder = mode.kind === "new" ? NEW_PLACEHOLDER : REPLY_PLACEHOLDER;

  return <section className="ov ov-main" role="region" aria-label="Overview">
    <header className="ov-head panel-fade-head">
      <span className="ov-project">
        <span className={`shell-thumbnail hue-${projectHue(project)}`} aria-hidden="true">{projectInitial(project)}</span>
        <NameTip text={project}><span className="ov-project-name">{project}</span></NameTip>
        {worktrees && <WorktreeSwitch model={worktrees} onWorktree={props.onWorktree} handOffFocus
          recovery={{ action: props.onAction, projectSettings: props.onProjectSettings }} />}
      </span>
      <span className="ov-sep" aria-hidden="true">/</span>
      <span className="ov-title-wrap">
        <DropdownMenu.Root open={menuOpen && !loading} onOpenChange={open => setMenuOpen(open && !loading)}>
          <NameTip text={title}><DropdownMenu.Trigger asChild><button ref={titleTrigger} type="button" className="ov-title doan-button" data-ui-size="sm" data-ui-variant="trigger" aria-disabled={loading || undefined}>
            <span>{title}</span><ChevronDown className="chev" aria-hidden="true" /></button></DropdownMenu.Trigger></NameTip>
          <TooltipEscape value={() => setMenuOpen(false)}><DropdownMenu.Portal><DropdownMenu.Content className="doan-floating doan-menu conv-menu" aria-label="Project conversations" align="start" sideOffset={4} collisionPadding={8}
            onCloseAutoFocus={event => {
              if (deleting.current) { deleting.current = false; event.preventDefault(); return; }
              if (!picked.current) return; picked.current = false; event.preventDefault(); focusField();
            }}>
            <DropdownMenu.RadioGroup value={conversationId ?? NEW} onValueChange={choose}>
              <DropdownMenu.RadioItem value={NEW} className={`doan-menu-item conv-new${conversationId === null ? " current" : ""}`} textValue="New conversation"><SquarePen aria-hidden="true" /><span>New conversation</span></DropdownMenu.RadioItem>
              <DropdownMenu.Separator className="doan-menu-sep" />
              <DropdownMenu.Label className="doan-menu-head">{`Conversations in ${project}`}</DropdownMenu.Label>
              {list === "error" ? <div className="conv-error" role="status"><AlertIcon /><span>{announcedAgain(LIST_FAILED_TEXT, listRetry.failures)}</span>
                {listRetryItem(listRetry, props.onRetryList)}</div>
                : <div className="conv-list">{menuItems.map(item => <div key={item.conversationId} className="conv-row">
                  <DropdownMenu.RadioItem value={item.conversationId} textValue={item.title}
                    className={`doan-menu-item conv-item${item.conversationId === conversationId ? " current" : ""}`}>
                    <ConversationHead line={item} name={item.title || "Conversation"} nameClass="t" />
                    <span className="conv-preview">{item.preview}</span>
                  </DropdownMenu.RadioItem>
                  <ConversationDeleteItem conversationId={item.conversationId} title={item.title} deletable={item.deletable} onDelete={() => {
                    deleting.current = props.onDeleteConversation?.({ conversationId: item.conversationId, root, title: item.title, provider: item.provider, from: "overview" }, titleTrigger.current) === true;
                  }} onEscape={() => setMenuOpen(false)} />
                </div>)}</div>}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content></DropdownMenu.Portal></TooltipEscape>
        </DropdownMenu.Root>
      </span>
      {/* The title menu's New conversation one click away, at the header's end so it does not move with the title. */}
      <Tooltip><TooltipTrigger asChild><button type="button" className="doan-icon-button ov-new-conv" aria-label="New conversation" aria-disabled={showsNew || undefined}
        onClick={() => startNewConversation(conversationId, showsNew, id => run.select(root, id), focusField)}><SquarePen aria-hidden="true" /></button></TooltipTrigger>
        <TooltipContent>New conversation</TooltipContent></Tooltip>
    </header>
    {props.notice && <div className="doan-notice ov-notice" role="status"><AlertIcon /><span className="grow-text selectable">{props.notice}</span></div>}
    <div className="ov-scroll">
      {conversationId && provider ? <ConversationThread ref={handle} conversationId={conversationId} items={items} provider={provider} readOnly={readOnly} project={project} visibility={window.doan} homeDirectory={props.homeDirectory}
        liveAfter={thread?.liveAfter ?? Number.MAX_SAFE_INTEGER} turn={turn}
        tasks={run.store.tasksOf(conversationId)} card={card} onCardAction={cardAction} onCardDismiss={dismissCard}
        background={summary?.background ?? null} onStopBackground={turnId => stopBackground({ conversationId, turnId }, request => window.doan.interruptConversation(request)).then(failed => { if (failed) props.onNotice?.(failed); return failed === null; })} canvasListed={canvasListed}
        conversationListed={id => listedGrace.current!.listed(root, props.list, id, run.listReads(root))} conversationTitle={id => listedTitle(props.list, id)}
        onAnswer={(requestId, optionId) => window.doan.answerConversationPermission({ conversationId, requestId, optionId })}
        onAnswerQuestion={(requestId, answer) => window.doan.answerConversationQuestion({ conversationId, requestId, ...answer })}
        questionDraft={requestId => run.store.questionDraft(conversationId, requestId)} onQuestionDraft={(requestId, action) => run.store.editQuestion(conversationId, requestId, action)}
        popoverCollapsed={waiting => run.store.popoverCollapsed(conversationId, waiting)} onCollapse={waiting => run.store.collapsePopover(conversationId, waiting)} onExpand={() => run.store.expandPopover(conversationId)}
        onFocusComposer={focusField}
        onStop={() => void window.doan.interruptConversation({ conversationId }).catch(console.error)}
        limitResets={liveReset(summary?.limitResetsAt, props.now, localClock())} resendHidden={run.store.resendHidden(conversationId)}
        onEditAndResend={() => { void editRequest.request(conversationId); }}
        onSignIn={() => props.onSettings({ section: "agents", ...(provider !== "cursor" ? { provider } : {}) })}
        onRetry={() => run.retryThread(conversationId)} retry={thread ? { running: thread.read === "retrying", failures: thread.failures ?? 0 } : undefined}
        onOpenCanvas={canvas => props.onOpenCanvas(canvas, conversationId)} onOpenHandoff={(canvas, id) => props.onOpenCanvas(canvas, id)}
        onOpenLink={url => void openReplyLink(target => window.doan.openLink(target), url, text => props.onNotice?.(text))}
        onCopy={async (text, kind = "code") => { const ok = copyText(text); if (ok) props.onNotice?.(kind === "message" ? "Copied" : "Copied code"); return ok; }}
        {...(readOnly ? {} : { onQuote: (quote: string) => { run.setDrafts(drafts => new Map(drafts).set(key, appendQuoteToDraft(drafts.get(key) ?? EMPTY_DRAFT, quote))); focusField(); } })}
        {...(props.onReplyChip ? { onReplyChip: props.onReplyChip } : {})} {...(props.onCanvasChip ? { onCanvasChip: props.onCanvasChip } : {})} openCanvasId={null} canvasRows={props.entry.kind === "list" ? props.entry.canvases : NO_ROWS}
        now={props.now} {...(props.thumbnailHub ? { thumbnails: { hub: props.thumbnailHub, root } } : {})}
        localSends={run.store.localSends(conversationId)} onSpendSends={marks => run.store.spendSends(conversationId, marks)} stopping={summary?.stopping === true} />
        : waiting || conversationId ? <ConversationLoading /> : <div className="ov-col ov-new">
          {list === "error" && listFailedNotice(listRetry, props.onRetryList)}
          {card && <CommandCardNotice card={card} onAction={cardAction} onDismiss={dismissCard} />}
          {prompts.length > 0 && !started && <div className="ov-suggestions" role="group" aria-label="Suggested prompts">{prompts.map(prompt =>
            <SuggestionButton key={prompt.label} prompt={prompt} onPick={() => { run.setDrafts(drafts => new Map(drafts).set(key, { ...(drafts.get(key) ?? EMPTY_DRAFT), preset: prompt.preset, segments: textSegments(prompt.text) })); focusField(); }} />)}</div>}
        </div>}
    </div>
    <div className="ov-foot"><div className="ov-col">
      <DockedComposer onRecoverDraft={() => conversationId ? run.store.takeDraft(root, conversationId) : run.store.takeStartDraft(root)} onRestoreRequest={editRequest.request} {...(props.composerLink ? { link: props.composerLink } : {})} skills={projectSkills.skills} passthrough={projectSkills.passthrough} onSkillsWanted={projectSkills.read} onCard={next => run.store.showCard(key, next)} card={card} mode={mode} project={project} homeDirectory={props.homeDirectory} placeholder={placeholder} suggestion={summary ? summary.suggestion ?? null : undefined}
        drafts={run.drafts} onDrafts={update => run.setDrafts(update)} canvasChips={{ place: "overview", root, canvases: props.entry.kind === "list" ? props.entry.canvases : NO_ROWS }} onCanvasChip={props.onCanvasChip}
        auth={auth} picker={picker} provider={chosen} effort={effort} mappedSources={sources?.filter(source => source.state === "mapped").length ?? 0}
        onPickerOpen={() => { if (healthy) for (const group of picker.groups) if (group.read) support.readModels(root, group.provider); }}
        onPickModel={(picked, value) => support.pick(key, { ...(mode.kind === "new" ? { provider: picked } : {}), ...(picked !== chosen ? { permissionMode: undefined, fast: undefined } : {}),
          // A picked level belongs to the model it was picked for (Home keeps one per provider and model).
          ...(picked !== chosen || (value ?? null) !== model ? { effort: undefined } : {}), model: value ?? undefined })}
        onPickEffort={value => support.pick(key, { effort: value })} onPickFast={on => { support.pick(key, { fast: on }); if (chosen) props.onRemember?.({ provider: chosen, model, effort, ...modelPicked, fast: on }); }}
        permission={permission} runMode={runMode} onPickPermission={value => support.pickPermission(key, mode.kind === "new" ? null : mode.conversationId, value, summary ? stored : undefined)}
        onSettings={props.onSettings}
        presets={support.presets} suggested={suggestedPresets(props.entry, presets)}
        onPresetsOpen={() => { if (support.presets && !support.presets.ok) support.readPresets(); }} onPresetsRetry={() => support.retryPresets()}
        thumbnails={support.thumbnails} onAttach={chooseFiles} onFiles={addFiles} onPastedText={addPastedText}
        onAttachmentRemoved={attachment => dropAttachment(window.doan, attachment)}
        turn={conversationId ? composerTurn(thread?.events ?? null, summary, live) : "idle"} asks={conversationId ? waitingAsk(thread?.events ?? null) : null} canvasGone={false} unavailable={props.unavailable} context={thread ? contextRing(thread.events, commands?.usageStale) : null} pending={pending} usage={ringUsage}
        stepAside={{ waiting: asking, notice: false }}
        queued={conversationId ? run.queue(conversationId) : []}
        agentQueue={summary?.agentQueue}
        // Rows waiting for the usage limit's reset have no Send now: nothing runs to take them.
        limitResetsAt={summary?.limitResetsAt ?? null} scheduledFor={summary?.scheduledAt ?? null}
        sendNow={!!conversationId && !!provider && !readOnly && !summary?.scheduledAt && !commandRuns && sendNowShown({ provider, phase: steerPhaseOf(thread?.events ?? null, summary, live), sending: false })}
        onSendQueuedNow={itemId => conversationId ? run.store.sendQueuedNow(conversationId, itemId) : Promise.resolve({ error: "not_running" })}
        onSend={send} onQueue={queue}
        // A conversation another sign-in owns leaves for a new one in this project, taking the refused draft along.
        onStartNew={() => { run.setDrafts(drafts => carryDraft(drafts, key, draftKey({ kind: "new", root }))); run.select(root, null); }}
        onStop={() => { if (conversationId) void window.doan.interruptConversation({ conversationId }).catch(console.error); }}
        onRemoveQueued={async itemId => {
          if (!conversationId) return false;
          const reply = await window.doan.removeQueuedMessage({ conversationId, itemId }).catch(error => { console.error(error); return { error: "unknown" }; });
          if (reply && "error" in reply) return false;
          run.unqueued(conversationId, itemId);
          return true;
        }}
      />
    </div></div>
    {editRequest.dialog}
  </section>;
}
