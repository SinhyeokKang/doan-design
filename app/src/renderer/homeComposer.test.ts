import { expect, test } from "vitest";
import type { AuthSnapshot } from "../main/agentAuth/ipc";
import { authStatus } from "../main/agentAuth/state";
import { PROVIDERS, type AccountIdentity, type AuthState, type AuthStatusDto, type Provider, type ToolFacts } from "../main/agentAuth/types";
import type { CanvasRow, FolderEntry } from "../main/view";
import { MAX_ATTACHMENTS as MAIN_MAX_ATTACHMENTS, MAX_IMAGE_BYTES } from "../main/attachments";
import { threadItems } from "./threadItems";
import { validateSendExtras } from "../main/conversation/ipc";
import { LIMITS } from "../main/conversation/messageText";
import { textSegments } from "./anchorField";
import {
  attachmentChipView, attachmentLimit, chosenAttachments, chipRemoval, composeRequest, defaultEffort, defaultFast, defaultModel, FAST_PROVIDERS, fastToSend, defaultProject, defaultProvider, fixedPreference,
  GREETINGS, greetingText, foldRows, olderOrder, lockedOlderSide, heldScrollTop, NO_OLDER, olderLabel, olderOpened, olderToggled, groupIcon, groupLabel, isSubmitKey, steerKey, takesSuggestion, lengthCounter, MAX_ATTACHMENTS, MAX_PASTED_BYTES, modelPickerView, pickGreeting, presetListView,
  draftProblem, presetPlaceholder, rootForProject, searchDrawer, selectableProvider, sendAvailability, sendRefusal, slashQuery, startErrorView, suggestedPresets,
  suggestedPrompts, TEXT_LIMIT, attachRefusal, markRefused, queueAttachmentSummary, readyAttachment, recordedAttachment, sentFileView,
  type AttachmentDraft, type ModelsState, type PresetListReply, type PresetSummary, type SendInput,
} from "./homeComposer";

// The catalog's order and groups; titles and scopes are the CLI's, abbreviated here.
const CATALOG: [string, string, string][] = [
  ["context", "Gather design context", "start"], ["shape", "Shape a first screen", "start"], ["document", "Document the design system", "start"], ["extract", "Extract components", "start"],
  ["critique", "Critique the design", "review"], ["audit", "Audit quality", "review"],
  ["polish", "Polish the details", "refine"], ["bolder", "Make it bolder", "refine"], ["quieter", "Make it quieter", "refine"], ["layout", "Fix the layout", "refine"], ["typeset", "Set the type", "refine"], ["colorize", "Add color", "refine"],
  ["distill", "Distill the screen", "content"], ["clarify", "Clarify the copy", "content"], ["harden", "Harden for real conditions", "content"], ["onboard", "Design onboarding", "content"],
  ["adapt", "Adapt to devices", "explore"], ["animate", "Animate it", "explore"], ["delight", "Add delight", "explore"], ["generate", "Generate options", "explore"],
];
const PRESETS: PresetSummary[] = CATALOG.map(([id, title, group]) => ({ id, title, description: `About ${id}.`, scope: `${id} scope`, group }));
const UNGROUPED: PresetSummary[] = PRESETS.map(({ group: _group, ...rest }) => rest);
const preset = (id: string) => PRESETS.find(p => p.id === id)!;
const listed = (presets = PRESETS): PresetListReply => ({ v: 1, ok: true, result: { version: "0.9.0", presets } });

function canvas(path: string, extra: Partial<CanvasRow> = {}): CanvasRow { return { path, url: `doan://x/${path}`, ...extra }; }
function list(path: string, canvases: CanvasRow[] = [], git?: { common: string; main?: string; branch?: string }): FolderEntry {
  return { path, kind: "list", canvases, servedRev: 1, ...(git ? { git: { worktrees: [], ...git } } : {}) };
}
const missing = (path: string): FolderEntry => ({ path, kind: "notFound" });

const FACTS: ToolFacts = { cli: "found", version: "supported", tools: "ready" };
const ACCOUNT: AccountIdentity = { id: "acct", workspace: "org", email: "ada@example.com" };
function dto(provider: Provider, f: { connected?: boolean; verified?: boolean; expired?: boolean; facts?: Partial<ToolFacts> } = {}): AuthStatusDto {
  const connected = f.connected ?? true;
  const state: AuthState = {
    provider, generation: 1, verified: f.verified ?? true, expired: f.expired ?? false,
    connection: connected ? { provider, connectionId: "c", profile: provider, account: ACCOUNT } : null,
    attempt: null, error: null, phase: connected ? (f.expired ? "reauthRequired" : "connected") : "disconnected",
  };
  return authStatus(state, { ...FACTS, ...f.facts }, 1);
}
const snapshot = (...providers: AuthStatusDto[]): AuthSnapshot => ({ revision: 1, providers });

function attachment(name: string, extra: Partial<AttachmentDraft> = {}): AttachmentDraft {
  return { key: name, name, kind: "file", pasted: false, status: "ready", size: 1000, path: `/Users/ada/Desktop/${name}`, ...extra };
}
const base = (over: Partial<SendInput> = {}): SendInput => ({
  skills: [], projects: 1, root: list("/r/doan-design"), projectName: "doan-design", auth: snapshot(dto("claude")), provider: "claude",
  text: textSegments("Draw a pricing page."), preset: null, attachments: [], sending: false, ...over,
});

test("a request without a preset is the user's text without the blank lines around it", () => {
  expect(composeRequest("\n \n Draw a pricing page.\n\n", null, [], 0)).toBe(" Draw a pricing page.");
});

// The first line's indentation may be a list's depth, so only blank lines (whitespace-only ones too) go.
test("a list keeps its markers, its depth spaces and the first line's indentation", () => {
  expect(composeRequest("\t\n  - a\n    - b\n1. c  \n \u3000\n", null, [], 0)).toBe("  - a\n    - b\n1. c  ");
  expect(composeRequest("- a\n\n- b", preset("document"), [], 0)).toBe("Use the Doan design preset `document` (Document the design system).\n\n- a\n\n- b");
});

test("a preset adds its one-line header, a blank line, then the user's text", () => {
  expect(composeRequest("Turn the onboarding screens into a design system.", preset("document"), [], 0))
    .toBe("Use the Doan design preset `document` (Document the design system).\n\nTurn the onboarding screens into a design system.");
});

test("a preset alone sends only its header line, even with attachments", () => {
  expect(composeRequest("   ", preset("critique"), [], 0)).toBe("Use the Doan design preset `critique` (Critique the design).");
  expect(composeRequest("", preset("critique"), [], 2)).toBe("Use the Doan design preset `critique` (Critique the design).");
});

test("attachments alone send the fixed sentence; nothing at all sends nothing", () => {
  expect(composeRequest(" \n ", null, [], 1)).toBe("Look at the attached files.");
  expect(composeRequest(" \n\t\n ", null, [], 0)).toBe("");
  expect(composeRequest("", null, [], 0)).toBe("");
});

test("the placeholder asks for a target once a preset is chosen", () => {
  expect(presetPlaceholder(null)).toBe("Describe what to design, / for presets");
  expect(presetPlaceholder(preset("polish"))).toBe("Which canvas or screen? Add details…");
});

test("the limit counts the user's text plus the preset header: 32,768 sends, 32,769 does not", () => {
  const header = composeRequest("", preset("polish"), [], 0).length + 2;
  const at = "a".repeat(TEXT_LIMIT - header), over = at + "a";
  expect(composeRequest(at, preset("polish"), [], 0)).toHaveLength(TEXT_LIMIT);
  expect(TEXT_LIMIT).toBe(LIMITS.text);
  expect(sendAvailability(base({ text: textSegments(at), preset: preset("polish") }))).toEqual({ enabled: true, reason: null });
  expect(sendAvailability(base({ text: textSegments(over), preset: preset("polish") }))).toEqual({ enabled: false, reason: { kind: "overLimit", text: "Shorten the message to send it." } });
  expect(sendAvailability(base({ text: textSegments("a".repeat(TEXT_LIMIT)) })).enabled).toBe(true);
  expect(sendAvailability(base({ text: textSegments("a".repeat(TEXT_LIMIT + 1)) })).enabled).toBe(false);
});

test("the counter appears from 90% of the limit and says how far over", () => {
  expect(lengthCounter(Math.ceil(TEXT_LIMIT * 0.9) - 1)).toBeNull();
  expect(lengthCounter(TEXT_LIMIT - 2412)).toBe("2,412 characters left");
  expect(lengthCounter(TEXT_LIMIT - 1)).toBe("1 character left");
  expect(lengthCounter(TEXT_LIMIT)).toBe("0 characters left");
  expect(lengthCounter(TEXT_LIMIT + 1318)).toBe("1,318 characters over the limit");
  expect(lengthCounter(TEXT_LIMIT + 1)).toBe("1 character over the limit");
});

test("{{ or }} in the text blocks Send with the draft's reason", () => {
  for (const text of ["Use {{ here", "and }} there"]) {
    expect(sendAvailability(base({ text: textSegments(text) }))).toEqual({ enabled: false, reason: { kind: "anchorMarkers", text: "Remove {{ and }} from the message to send it." } });
  }
  expect(sendAvailability(base({ text: textSegments("single { and } are fine") })).enabled).toBe(true);
});

test("draftProblem checks only what was typed: a chip passes, typed braces do not, even as a valid marker", () => {
  const frame = { frame: { id: "payment" } };
  const text = (t: string) => ({ kind: "text" as const, text: t }), chip = { kind: "chip" as const, anchor: frame };
  const markers = { kind: "anchorMarkers", text: "Remove {{ and }} from the message to send it." };
  expect(draftProblem([chip], null, [], [])).toBeNull();
  expect(draftProblem([text("Move "), chip, text(" left of "), chip], null, [], [])).toBeNull();
  // Braces typed on both sides of a chip are separate pieces.
  expect(draftProblem([text("{"), chip, text("}")], null, [], [])).toBeNull();
  // Main removes every {{n}} from the joined message, so what is left on each side of a chip can join into a stray pair.
  expect(draftProblem([text("}"), chip, text("}")], null, [], [])).toEqual(markers);
  expect(draftProblem([text("{"), chip, text("{")], null, [], [])).toEqual(markers);
  expect(draftProblem([text("Literal {{1}} then "), chip], null, [], [])).toEqual(markers);
  expect(draftProblem([chip, text(" then }}")], null, [], [])).toEqual(markers);
  // Text segments next to each other read as one piece.
  expect(draftProblem([text("Use {"), text("{ here"), chip], null, [], [])).toEqual(markers);
  expect(draftProblem([chip], { id: "clarify", title: "Clarify" }, [], [])).toBeNull();
  // A plain string is typed text, so any marker in it was typed.
  expect(draftProblem("Move {{1}}", null, [], [])).toEqual(markers);
  expect(draftProblem([text("x".repeat(32_767)), chip], null, [], [])).toEqual({ kind: "overLimit", text: "Shorten the message to send it." });
});

test("an empty composer disables Send without a reason line; a preset or an attachment alone can be sent", () => {
  expect(sendAvailability(base({ text: textSegments("  \n") }))).toEqual({ enabled: false, reason: null });
  expect(sendAvailability(base({ text: textSegments(""), preset: preset("shape") }))).toEqual({ enabled: true, reason: null });
  expect(sendAvailability(base({ text: textSegments(""), attachments: [attachment("brief.pdf")] }))).toEqual({ enabled: true, reason: null });
});

test("no project, an unhealthy project, and no chosen agent each give their reason", () => {
  expect(sendAvailability(base({ projects: 0, root: null, projectName: "" }))).toEqual({ enabled: false, reason: { kind: "noProject", text: "Add a project to send." } });
  expect(sendAvailability(base({ root: missing("/r/old-site"), projectName: "old-site" })))
    .toEqual({ enabled: false, reason: { kind: "projectUnavailable", text: "old-site isn’t available. Fix it from its menu in the sidebar." } });
  // A project still being read has nothing to fix in its menu.
  expect(sendAvailability(base({ root: { path: "/r/new-site", kind: "loading" }, projectName: "new-site" })))
    .toEqual({ enabled: false, reason: { kind: "projectUnavailable", text: "new-site is still being read." } });
  expect(sendAvailability(base({ auth: snapshot(dto("claude", { expired: true })), provider: null })))
    .toEqual({ enabled: false, reason: { kind: "noAgent", text: "No agent is ready to run." } });
  expect(sendAvailability(base({ auth: snapshot(), provider: null }))).toEqual({ enabled: false, reason: { kind: "noAgent", text: "No agent is ready to run." } });
  expect(sendAvailability(base({ auth: undefined, provider: null })).enabled).toBe(false);
});

test("a chosen agent that is no longer ready keeps the choice and blocks Send while another can run", () => {
  const auth = snapshot(dto("claude", { expired: true }), dto("codex"));
  expect(sendAvailability(base({ auth, provider: "claude" })))
    .toEqual({ enabled: false, reason: { kind: "agentUnavailable", text: "Claude Code can’t run right now. Choose another agent." } });
  expect(sendAvailability(base({ auth: snapshot(dto("claude"), dto("codex", { connected: false })), provider: "codex" })).reason?.kind).toBe("agentUnavailable");
});

test("the only agent, once chosen, keeps its own reason when its sign-in expires or it is signed out", () => {
  const unavailable = { enabled: false, reason: { kind: "agentUnavailable", text: "Claude Code can’t run right now. Choose another agent." } };
  expect(sendAvailability(base({ auth: snapshot(dto("claude", { expired: true })), provider: "claude" }))).toEqual(unavailable);
  expect(sendAvailability(base({ auth: snapshot(dto("claude", { connected: false })), provider: "claude" }))).toEqual(unavailable);
});

test("an unverified agent after a restart can be sent with", () => {
  expect(sendAvailability(base({ auth: snapshot(dto("claude", { verified: false })) }))).toEqual({ enabled: true, reason: null });
});

test("attachments being checked, and one that moved, block Send", () => {
  expect(sendAvailability(base({ attachments: [attachment("notes.md", { status: "checking" })] })))
    .toEqual({ enabled: false, reason: { kind: "checking", text: "Checking attachments" } });
  expect(sendAvailability(base({ attachments: [attachment("brand-guidelines.pdf", { status: "missing" })] })))
    .toEqual({ enabled: false, reason: { kind: "attachmentMissing", text: "brand-guidelines.pdf was moved or deleted. Remove it, or attach it again." } });
});

test("while sending, Send is disabled without a reason line", () => {
  expect(sendAvailability(base({ sending: true }))).toEqual({ enabled: false, reason: null });
});

test("every start refusal has the draft's wording and Retry only where retrying can help", () => {
  const view = (code: string) => startErrorView(code, "claude", "doan-design");
  expect(view("not_logged_in")).toEqual({ text: "Couldn’t start with Claude Code: its sign-in has expired. Choose another agent.", retry: false });
  expect(view("cli_missing")).toEqual({ text: "Couldn’t start with Claude Code: it isn’t installed on this Mac. Choose another agent.", retry: false });
  expect(view("runtime_unsupported")).toEqual({ text: "Couldn’t start with Claude Code: Doan doesn’t support this version. Update it, then try again.", retry: true });
  expect(view("busy")).toEqual({ text: "Claude Code is finishing a previous run. Try again in a moment.", retry: true });
  expect(view("credential_override")).toEqual({ text: "Claude Code refused to run: this project’s Claude settings supply their own API key. Remove it, or choose another agent.", retry: false });
  expect(view("cli_install_failed")).toEqual({ text: "Couldn’t start the conversation. Try again.", retry: true });
  expect(view("rate_limited")).toEqual({ text: "Claude Code reached a usage limit. Send again after it resets.", retry: false });
  expect(view("process_exited")).toEqual({ text: "Claude Code stopped before it could start. Try again.", retry: true });
  expect(view("session_unavailable")).toEqual({ text: "Couldn’t start with Claude Code right now. Try again, or choose another agent.", retry: true });
  expect(view("session_in_use")).toEqual({ text: "Claude Code is busy with another session. Try again in a moment.", retry: true });
  expect(view("project_not_open")).toEqual({ text: "doan-design isn’t available. Fix it from its menu in the sidebar.", retry: false });
  expect(view("no_agent")).toEqual({ text: "No agent is ready to run.", retry: false });
  for (const code of ["bad_request", "unknown", "something_new"]) expect(view(code)).toEqual({ text: "Couldn’t start the conversation. Try again.", retry: true });
});

const DOAN = list("/r/doan-design", [], { common: "/r/doan-design/.git", main: "/r/doan-design", branch: "main" });
const DOAN_WT = list("/r/wt/doan-home", [], { common: "/r/doan-design/.git", main: "/r/doan-design", branch: "feat-doan-home" });
const MALMOI = list("/r/malmoi");
const OLD = missing("/r/old-site");

test("the first-run handoff root wins, then the loaded workspace, then the last Home send, then the first healthy root", () => {
  const entries = [OLD, MALMOI, DOAN, DOAN_WT];
  const none = new Map<string, string>();
  expect(defaultProject(entries, none, { handoff: "/r/wt/doan-home", loaded: "/r/malmoi", lastRoot: "/r/doan-design" }).root).toBe("/r/wt/doan-home");
  expect(defaultProject(entries, none, { loaded: "/r/malmoi", lastRoot: "/r/doan-design" }).root).toBe("/r/malmoi");
  expect(defaultProject(entries, none, { lastRoot: "/r/doan-design" }).root).toBe("/r/doan-design");
  expect(defaultProject(entries, none, {}).root).toBe("/r/malmoi");
});

test("a handoff root that is missing or unhealthy falls through to the next choice", () => {
  const none = new Map<string, string>();
  expect(defaultProject([OLD, MALMOI, DOAN], none, { handoff: "/r/gone", loaded: "/r/doan-design" }).root).toBe("/r/doan-design");
  expect(defaultProject([OLD, MALMOI, DOAN], none, { handoff: "/r/old-site", lastRoot: "/r/gone" }).root).toBe("/r/malmoi");
});

test("a chosen root that became unhealthy stays chosen; Send then refuses", () => {
  const result = defaultProject([missing("/r/doan-design"), MALMOI], new Map(), { current: { root: "/r/doan-design", name: "doan-design" }, loaded: "/r/malmoi" });
  expect(result).toEqual({ root: "/r/doan-design", announcement: null });
  expect(sendAvailability(base({ root: missing("/r/doan-design") })).reason?.kind).toBe("projectUnavailable");
});

test("a chosen root that was removed falls back to the first healthy root and says so", () => {
  expect(defaultProject([OLD, MALMOI], new Map(), { current: { root: "/r/doan-design", name: "doan-design" }, loaded: "/r/old-site", lastRoot: "/r/doan-design" }))
    .toEqual({ root: "/r/malmoi", announcement: "doan-design was removed. Choose another project." });
});

test("with every root unhealthy the first root is chosen so its reason shows; with no projects nothing is", () => {
  expect(defaultProject([OLD, missing("/r/b")], new Map(), {}).root).toBe("/r/old-site");
  expect(defaultProject([], new Map(), { lastRoot: "/r/doan-design" })).toEqual({ root: null, announcement: null });
});

test("switching project picks the sidebar's remembered worktree, else the first healthy root", () => {
  const rows = [missing("/r/doan-design"), DOAN_WT, list("/r/wt/review")];
  expect(rootForProject(rows, "/r/wt/review")).toBe("/r/wt/review");
  expect(rootForProject(rows, "/r/elsewhere")).toBe("/r/wt/doan-home");
  expect(rootForProject(rows, undefined)).toBe("/r/wt/doan-home");
  expect(rootForProject([missing("/r/a"), missing("/r/b")], undefined)).toBe("/r/a");
});

test("connected providers that are ready or unverified can be chosen; others cannot", () => {
  expect(selectableProvider(dto("claude"))).toBe(true);
  expect(selectableProvider(dto("claude", { verified: false }))).toBe(true);
  expect(selectableProvider(dto("claude", { expired: true }))).toBe(false);
  expect(selectableProvider(dto("grok", { facts: { version: "unsupported" } }))).toBe(false);
  expect(selectableProvider(dto("codex", { connected: false }))).toBe(false);
});

test("the default agent is the last one sent from Home while it can run, else the first ready one in order", () => {
  const auth = snapshot(dto("claude"), dto("codex"), dto("copilot", { verified: false }));
  expect(defaultProvider(auth, "codex")).toBe("codex");
  expect(defaultProvider(auth, "copilot")).toBe("copilot");
  expect(defaultProvider(snapshot(dto("claude", { expired: true }), dto("codex")), "claude")).toBe("codex");
  expect(defaultProvider(auth, undefined)).toBe("claude");
  // After a restart every connection is unverified.
  expect(defaultProvider(snapshot(dto("claude", { verified: false }), dto("codex", { verified: false })), undefined)).toBe("claude");
  expect(defaultProvider(snapshot(dto("claude", { connected: false }), dto("codex", { expired: true })), "claude")).toBeNull();
  expect(defaultProvider(null, "claude")).toBeNull();
  expect(defaultProvider(undefined, "claude")).toBeNull();
});

const OPUS = { id: "opus", label: "Opus 5.5", default: true, efforts: ["low", "medium", "high", "max"] };
const SONNET = { id: "sonnet", label: "Sonnet 5.5", default: false, efforts: ["low", "high"] };
const HAIKU = { id: "haiku", label: "Haiku 5.5", default: false };
const CLAUDE_MODELS: ModelsState = { models: [OPUS, SONNET, HAIKU] };

test("no model is chosen before this run has received the provider's list, whatever ui-state remembers", () => {
  expect(defaultModel(undefined, { model: "sonnet" })).toBeNull();
  expect(defaultModel("loading", { model: "sonnet" })).toBeNull();
  expect(defaultModel({ error: "unavailable" }, { model: "sonnet" })).toBeNull();
});

test("a received list uses the remembered model when listed, else the provider's default", () => {
  expect(defaultModel(CLAUDE_MODELS, { model: "sonnet" })).toBe("sonnet");
  expect(defaultModel(CLAUDE_MODELS, { model: "retired" })).toBe("opus");
  expect(defaultModel(CLAUDE_MODELS, undefined)).toBe("opus");
  expect(defaultModel({ models: [HAIKU] }, undefined)).toBeNull();
});

test("effort returns to the level last chosen for that model only when the model offers it", () => {
  expect(defaultEffort(OPUS, "high")).toBe("high");
  expect(defaultEffort(SONNET, "medium")).toBeNull();
  expect(defaultEffort(HAIKU, "high")).toBeNull();
  expect(defaultEffort(null, "high")).toBeNull();
  expect(defaultEffort(OPUS, undefined)).toBeNull();
});

test("the picker lists connected providers only, in order, with model rows and the Effort hint", () => {
  const auth = snapshot(dto("claude"), dto("codex"), dto("grok", { connected: false }), dto("copilot", { expired: true }));
  const view = modelPickerView(auth, { claude: CLAUDE_MODELS }, { provider: "claude", model: "opus", effort: "high" });
  expect(view.groups.map(g => g.provider)).toEqual(["claude", "codex", "copilot"]);
  expect(view.groups[0]).toMatchObject({ name: "Claude Code", selectable: true, cause: null, note: null, read: false });
  expect(view.groups[0]!.rows).toEqual([
    { kind: "model", id: "opus", label: "Opus 5.5", effort: true, selected: true, isDefault: true },
    { kind: "model", id: "sonnet", label: "Sonnet 5.5", effort: true, selected: false, isDefault: false },
    { kind: "model", id: "haiku", label: "Haiku 5.5", effort: false, selected: false, isDefault: false },
  ]);
  expect(view.trigger).toEqual({ provider: "claude", label: "Opus 5.5", ariaLabel: "Agent: Claude Code, model Opus 5.5, default", placeholder: false, isDefault: true });
  expect(view.effort).toEqual({
    label: "High", ariaLabel: "Effort: High", placeholder: false, menuLabel: "Effort for Opus 5.5", title: "Effort · Opus 5.5",
    unset: { label: "Default", description: "Set by Claude Code", selected: false },
    options: [{ id: "low", label: "Low", selected: false }, { id: "medium", label: "Medium", selected: false }, { id: "high", label: "High", selected: true }, { id: "max", label: "Max", selected: false }],
    fast: null,
  });
});

test("a provider that cannot run is a disabled group with its readiness cause for the shared short status", () => {
  const view = modelPickerView(snapshot(dto("claude"), dto("copilot", { expired: true }), dto("grok", { facts: { version: "unsupported" } })), {}, { provider: "claude", model: null, effort: null });
  expect(view.groups.find(g => g.provider === "copilot")).toMatchObject({ selectable: false, cause: "reauth_required", rows: [] });
  expect(view.groups.find(g => g.provider === "grok")).toMatchObject({ selectable: false, cause: "version_unsupported", rows: [] });
});

test("an unverified provider stays selectable and carries its cause", () => {
  const view = modelPickerView(snapshot(dto("antigravity", { verified: false })), {}, { provider: "antigravity", model: null, effort: null });
  expect(view.groups[0]).toMatchObject({ selectable: true, cause: "unverified" });
});

test("a provider without a list yet has a Default row and asks to be read when its group opens; loading and failure keep it", () => {
  const auth = snapshot(dto("claude"), dto("codex"));
  const choice = { provider: "codex" as const, model: null, effort: null };
  const unread = modelPickerView(auth, {}, choice).groups[1]!;
  expect(unread).toMatchObject({ read: true, note: null, rows: [{ kind: "default", label: "Default", selected: true }] });
  // The reading note sits in the group head over the Default row.
  const loading = modelPickerView(auth, { codex: "loading" }, choice).groups[1]!;
  expect(loading).toMatchObject({ read: false, note: "Loading models", rows: [{ kind: "default", label: "Default", selected: true }] });
  // An empty list is an answer; a failed read is asked again when the group opens, as Settings > Agents' Retry does.
  expect(modelPickerView(auth, { codex: { models: [] } }, choice).groups[1]).toMatchObject({ read: false, note: "Models unavailable", rows: [{ kind: "default", label: "Default", selected: true }] });
  expect(modelPickerView(auth, { codex: { error: "unavailable" } }, choice).groups[1]).toMatchObject({ read: true, note: "Models unavailable", rows: [{ kind: "default", label: "Default", selected: true }] });
  // With no model chosen the trigger names its drawer; the group head names the provider.
  for (const state of [undefined, "loading", { error: "unavailable" }] as ModelsState[]) {
    expect(modelPickerView(auth, { codex: state }, choice).trigger).toEqual({ provider: "codex", label: "Model", ariaLabel: "Agent: Codex, model not chosen", placeholder: true, isDefault: false });
  }
  expect(modelPickerView(auth, {}, choice).effort).toBeNull();
});

// Copilot lists its models without a request, so it is read like the others.
test("Copilot's list is read automatically like every other provider's, with no lazy-read row", () => {
  const group = modelPickerView(snapshot(dto("copilot")), {}, { provider: "copilot", model: null, effort: null }).groups[0]!;
  expect(group).toMatchObject({ read: true, rows: [{ kind: "default", label: "Default", selected: true }] });
  expect(JSON.stringify(group)).not.toContain("Load models");
});

test("the effort capsule shows only for a model with levels; an unchosen level names the drawer when the default is unknown", () => {
  const auth = snapshot(dto("claude"));
  expect(modelPickerView(auth, { claude: CLAUDE_MODELS }, { provider: "claude", model: "haiku", effort: null }).effort).toBeNull();
  expect(modelPickerView(auth, { claude: CLAUDE_MODELS }, { provider: "claude", model: "sonnet", effort: null }).effort).toMatchObject({ label: "Effort", ariaLabel: "Effort: default", placeholder: true });
  expect(modelPickerView(auth, { claude: { models: [{ ...OPUS, efforts: ["xhigh"] }] } }, { provider: "claude", model: "opus", effort: "xhigh" }).effort?.label).toBe("Extra high");
  // A chosen model that is no longer listed reads as no model.
  expect(modelPickerView(auth, { claude: CLAUDE_MODELS }, { provider: "claude", model: "retired", effort: "high" })).toMatchObject({ trigger: { label: "Model", placeholder: true }, effort: null });
});

const LUNA = { id: "gpt-6-luna", label: "GPT-6-Luna", default: true, efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" };
const TERRA = { id: "gpt-5.6-terra", label: "GPT-5.6-Terra", default: false, efforts: ["low", "medium", "high"] };
const CODEX_MODELS: ModelsState = { models: [LUNA, TERRA] };
// Main's paired list: Claude Code's default row carries its model's name and there is no separate opus row.
const CLAUDE_DEFAULT = { id: "default", label: "Opus 5.5", default: true, efforts: ["low", "medium", "high", "max"] };
const PAIRED: ModelsState = { models: [CLAUDE_DEFAULT, SONNET, HAIKU] };

test("the model menu marks every provider's default row, whichever provider is chosen", () => {
  const auth = snapshot(dto("claude"), dto("codex"));
  const view = modelPickerView(auth, { claude: PAIRED, codex: CODEX_MODELS }, { provider: "codex", model: "gpt-5.6-terra", effort: null });
  expect(view.groups[0]!.rows.map(row => row.kind === "model" && [row.id, row.isDefault, row.selected])).toEqual([["default", true, false], ["sonnet", false, false], ["haiku", false, false]]);
  expect(view.groups[1]!.rows.map(row => row.kind === "model" && [row.id, row.isDefault, row.selected])).toEqual([["gpt-6-luna", true, false], ["gpt-5.6-terra", false, true]]);
  expect(view.trigger).toEqual({ provider: "codex", label: "GPT-5.6-Terra", ariaLabel: "Agent: Codex, model GPT-5.6-Terra", placeholder: false, isDefault: false });
});

test("after switching provider, the trigger names its drawer until the new provider's list is read", () => {
  const auth = snapshot(dto("claude"), dto("codex"));
  // The composer resolves the model from the new provider's list, which is not read yet, so no model is chosen.
  const view = modelPickerView(auth, { claude: PAIRED, codex: "loading" }, { provider: "codex", model: defaultModel("loading", undefined), effort: null });
  expect(view.trigger).toMatchObject({ provider: "codex", label: "Model", placeholder: true });
  // The other group keeps its default mark, unselected.
  expect(view.groups[0]!.rows[0]).toMatchObject({ id: "default", isDefault: true, selected: false });
});

test("the trigger follows defaultModel: a fixed Settings default beats Last used (POSTMORTEM 2026-11-02)", () => {
  const auth = snapshot(dto("claude"));
  const trigger = (model: string | null) => modelPickerView(auth, { claude: PAIRED }, { provider: "claude", model, effort: null }).trigger;
  expect(trigger(defaultModel(PAIRED, { model: "sonnet" }, { provider: "claude", model: "haiku" }))).toMatchObject({ label: "Haiku 5.5", isDefault: false });
  // A fixed agent without a model is the provider's default, not the model remembered.
  expect(trigger(defaultModel(PAIRED, { model: "sonnet" }, { provider: "claude" }))).toMatchObject({ label: "Opus 5.5", isDefault: true, ariaLabel: "Agent: Claude Code, model Opus 5.5, default" });
  expect(trigger(defaultModel(PAIRED, { model: "sonnet" }, null))).toMatchObject({ label: "Sonnet 5.5", isDefault: false });
});

test("an existing conversation's stored model: listed, no longer listed (an older \"opus\"), or never stored", () => {
  const auth = snapshot(dto("claude"));
  const trigger = (stored: string | undefined) => modelPickerView(auth, { claude: PAIRED }, { provider: "claude", model: defaultModel(PAIRED, stored ? { model: stored } : undefined), effort: null }).trigger;
  expect(trigger("sonnet")).toMatchObject({ label: "Sonnet 5.5", isDefault: false, ariaLabel: "Agent: Claude Code, model Sonnet 5.5" });
  expect(trigger("opus")).toMatchObject({ label: "Opus 5.5", isDefault: true, ariaLabel: "Agent: Claude Code, model Opus 5.5, default" });
  expect(trigger(undefined)).toMatchObject({ label: "Opus 5.5", isDefault: true });
});

test("effort with nothing chosen shows Codex's default level, else the drawer's name; the Default row stays out of the options", () => {
  const auth = snapshot(dto("claude"), dto("codex"));
  const effort = (provider: Provider, models: ModelsState, model: string, level: string | null, fast?: boolean) =>
    modelPickerView(auth, { [provider]: models }, { provider, model, effort: level, ...(fast === undefined ? {} : { fast }) }).effort!;
  const luna = effort("codex", CODEX_MODELS, "gpt-6-luna", null);
  expect(luna).toMatchObject({ label: "Medium", ariaLabel: "Effort: Medium, default", placeholder: false, unset: { label: "Default", description: "Medium for this model", selected: true } });
  expect(luna.options.map(item => item.id)).toEqual(["low", "medium", "high", "xhigh"]);
  expect(luna.options.some(item => item.selected)).toBe(false);
  // A Codex model without a default level, and Claude Code, which never gives one.
  expect(effort("codex", CODEX_MODELS, "gpt-5.6-terra", null)).toMatchObject({ label: "Effort", ariaLabel: "Effort: default", placeholder: true, unset: { description: "Set by Codex", selected: true } });
  expect(effort("claude", PAIRED, "default", null)).toMatchObject({ label: "Effort", ariaLabel: "Effort: default", placeholder: true, unset: { description: "Set by Claude Code", selected: true } });
  // A chosen level, even the default's own, is a choice: no default tail, the Default row unchecked.
  expect(effort("codex", CODEX_MODELS, "gpt-6-luna", "medium")).toMatchObject({ label: "Medium", ariaLabel: "Effort: Medium", placeholder: false, unset: { selected: false } });
  expect(effort("codex", CODEX_MODELS, "gpt-6-luna", "xhigh")).toMatchObject({ label: "Extra high", ariaLabel: "Effort: Extra high" });
  // Fast keeps its tail after the default one.
  expect(effort("claude", { models: [{ ...CLAUDE_DEFAULT, fast: {} }] }, "default", null, true).ariaLabel).toBe("Effort: default, Fast on");
  expect(effort("codex", { models: [{ ...LUNA, fast: {} }] }, "gpt-6-luna", null, false).ariaLabel).toBe("Effort: Medium, default, Fast off");
});

test("ACP: the default mark sits on the current model's row only, and nowhere when it is not listed", () => {
  const auth = snapshot(dto("copilot"), dto("antigravity"));
  const marks = (provider: Provider, models: ModelsState) => {
    const view = modelPickerView(auth, { [provider]: models }, { provider, model: defaultModel(models, undefined), effort: null });
    return { trigger: view.trigger, rows: view.groups.find(group => group.provider === provider)!.rows };
  };
  // Copilot's second `auto` is dropped in main (parseAcpModels), so one row is left to carry the mark.
  const copilot = marks("copilot", { models: [{ id: "auto", label: "Auto", default: true }, { id: "gpt-5.6", label: "GPT-5.6", default: false }] });
  expect(copilot.rows.filter(row => row.kind === "model" && row.isDefault).map(row => row.kind === "model" && row.id)).toEqual(["auto"]);
  expect(copilot.trigger).toMatchObject({ label: "Auto", isDefault: true, ariaLabel: "Agent: GitHub Copilot, model Auto, default" });
  // Antigravity puts the effort in the model id: only the current one of the three is the default.
  const ids = ["gemini-3-pro-low", "gemini-3-pro-medium", "gemini-3-pro-high"];
  const antigravity = marks("antigravity", { models: ids.map(id => ({ id, label: id, default: id === "gemini-3-pro-medium" })) });
  expect(antigravity.rows.map(row => row.kind === "model" && row.isDefault)).toEqual([false, true, false]);
  const none = marks("antigravity", { models: ids.map(id => ({ id, label: id, default: false })) });
  expect(none.rows.some(row => row.kind === "model" && row.isDefault)).toBe(false);
  expect(none.trigger).toMatchObject({ label: "Model", placeholder: true });
});

test("with no agent that can run the trigger says so", () => {
  const view = modelPickerView(snapshot(dto("claude", { expired: true })), {}, { provider: null, model: null, effort: null });
  expect(view.trigger).toEqual({ provider: null, label: "No agent ready", ariaLabel: "Agent: none ready", placeholder: false, isDefault: false });
  expect(modelPickerView(undefined, {}, { provider: null, model: null, effort: null }).groups).toEqual([]);
});

test("suggested presets follow the project's canvases, skipping ids the CLI did not list", () => {
  expect(suggestedPresets(list("/r/p"), PRESETS).map(p => p.id)).toEqual(["context", "shape", "document"]);
  expect(suggestedPresets(list("/r/p", [canvas(".doan/canvases/home.html")]), PRESETS).map(p => p.id)).toEqual(["document", "critique", "polish"]);
  expect(suggestedPresets(list("/r/p", [canvas(".doan/ds/button.html"), canvas(".doan/canvases/home.html")]), PRESETS).map(p => p.id)).toEqual(["critique", "polish"]);
  expect(suggestedPresets(list("/r/p"), PRESETS.filter(p => p.id !== "shape")).map(p => p.id)).toEqual(["context", "document"]);
  expect(suggestedPresets(missing("/r/p"), PRESETS)).toEqual([]);
  expect(suggestedPresets(null, PRESETS)).toEqual([]);
});

// Only .doan/canvases/ counts as screens, and only .doan/ds/ as a design system.
test("design-system canvases alone leave the project without canvases, minus document", () => {
  expect(suggestedPresets(list("/r/p", [canvas(".doan/ds/color.html"), canvas(".doan/ds/button.html")]), PRESETS).map(p => p.id)).toEqual(["context", "shape"]);
  expect(suggestedPrompts(list("/r/p", [canvas(".doan/ds/color.html")]), "p", PRESETS).map(p => p.label)).toEqual(["Get to know this project", "Plan the first screen"]);
});

test("a legacy .doan/canvases/design-system.html counts as a screen", () => {
  expect(suggestedPresets(list("/r/p", [canvas(".doan/canvases/design-system.html"), canvas(".doan/canvases/home.html")]), PRESETS).map(p => p.id)).toEqual(["document", "critique", "polish"]);
  expect(suggestedPresets(list("/r/p", [canvas(".doan/canvases/tokens.html", { id: "design-system" })]), PRESETS).map(p => p.id)).toEqual(["document", "critique", "polish"]);
  const legacy = list("/r/p", [canvas(".doan/canvases/design-system.html", { mtimeMs: 2 })]);
  expect(suggestedPrompts(legacy, "p", PRESETS).map(p => p.label)).toEqual(["Document the design system of p", "Review the design-system canvas", "Polish the design-system canvas"]);
});

test("suggested prompts name the target canvas by recency and fill a sentence with its path", () => {
  const entry = list("/r/doan-design", [
    canvas(".doan/canvases/app-shell.html", { mtimeMs: 10 }),
    canvas(".doan/canvases/doan-onboarding.html", { mtimeMs: 30 }),
    canvas(".doan/canvases/projects-home.html", { mtimeMs: 20 }),
  ]);
  expect(suggestedPrompts(entry, "doan-design", PRESETS)).toEqual([
    { label: "Document the design system of doan-design", parts: [{ text: "Document the design system of ", value: false }, { text: "doan-design", value: true }], preset: preset("document"), text: "Document the design system of doan-design." },
    { label: "Review the doan-onboarding canvas", parts: [{ text: "Review the ", value: false }, { text: "doan-onboarding", value: true }, { text: " canvas", value: false }], preset: preset("critique"), text: "Review the doan-onboarding canvas (.doan/canvases/doan-onboarding.html)." },
    { label: "Polish the projects-home canvas", parts: [{ text: "Polish the ", value: false }, { text: "projects-home", value: true }, { text: " canvas", value: false }], preset: preset("polish"), text: "Polish the projects-home canvas (.doan/canvases/projects-home.html)." },
  ]);
});

test("one canvas is both critiqued and polished; a design-system canvas drops the document prompt and is never a target; file stems name canvases", () => {
  const one = list("/r/p", [canvas(".doan/canvases/home.html", {})]);
  expect(suggestedPrompts(one, "p", PRESETS).map(p => p.label)).toEqual(["Document the design system of p", "Review the home canvas", "Polish the home canvas"]);
  const ds = list("/r/p", [canvas(".doan/ds/button.html", { mtimeMs: 3 }), canvas(".doan/canvases/home.html", { mtimeMs: 2 }), canvas(".doan/canvases/list.html", { mtimeMs: 1 })]);
  expect(suggestedPrompts(ds, "p", PRESETS).map(p => p.label)).toEqual(["Review the home canvas", "Polish the list canvas"]);
});

test("a project without canvases gets the three starting prompts; missing presets are skipped", () => {
  expect(suggestedPrompts(list("/r/p"), "p", PRESETS)).toEqual([
    { label: "Get to know this project", parts: [{ text: "Get to know this project", value: false }], preset: preset("context"), text: "Get to know this project." },
    { label: "Plan the first screen", parts: [{ text: "Plan the first screen", value: false }], preset: preset("shape"), text: "Plan the first screen." },
    { label: "Document the design system", parts: [{ text: "Document the design system", value: false }], preset: preset("document"), text: "Document the design system." },
  ]);
  expect(suggestedPrompts(list("/r/p"), "p", PRESETS.filter(p => p.id !== "context")).map(p => p.preset.id)).toEqual(["shape", "document"]);
  expect(suggestedPrompts(missing("/r/p"), "p", PRESETS)).toEqual([]);
});

test("suggested prompt parts join back to the label and mark only the project and canvas names as values", () => {
  const entry = list("/r/p", [canvas(".doan/canvases/context-window_ring.html", { mtimeMs: 2 }), canvas(".doan/canvases/home.html", { mtimeMs: 1 })]);
  const prompts = suggestedPrompts(entry, "my-project", PRESETS);
  expect(prompts.map(p => p.parts.map(part => part.text).join(""))).toEqual(prompts.map(p => p.label));
  expect(prompts.map(p => p.parts.filter(part => part.value).map(part => part.text))).toEqual([["my-project"], ["context-window_ring"], ["home"]]);
  expect(prompts[1]!.text).toBe("Review the context-window_ring canvas (.doan/canvases/context-window_ring.html).");
  const starting = suggestedPrompts(list("/r/p"), "p", PRESETS);
  expect(starting.every(p => p.parts.length === 1 && !p.parts[0]!.value)).toBe(true);
});

test("search matches every token over title, id, scope and description, NFC and case-insensitive, prefix first", () => {
  const ids = (presets: readonly PresetSummary[], query: string) => searchDrawer(presets, [], query).map(r => r.id);
  expect(ids(PRESETS, "cri")).toEqual(["critique"]);
  // Equal scores keep catalog order; "the" inside "Gather" is only a substring.
  expect(ids(PRESETS, "THE DESIGN")).toEqual(["document", "critique", "context"]);
  expect(ids(PRESETS, "  ")).toEqual(PRESETS.map(p => p.id));
  expect(ids(PRESETS, "edge-case")).toEqual([]);
  expect(ids([{ id: "cafe", title: "Café", description: "", scope: "" }], "café".normalize("NFD"))).toEqual(["cafe"]);
  // Word start ranks above a substring.
  const rows: PresetSummary[] = [{ id: "a", title: "Overlay", description: "", scope: "" }, { id: "b", title: "Fix the layout", description: "", scope: "" }];
  expect(ids(rows, "lay")).toEqual(["b", "a"]);
});

test("a skill word start outranks a preset substring after a supplementary letter", () => {
  const presets = [{ id: "a", title: "𠮷art", description: "", scope: "" }];
  const skills = [{ kind: "skill", name: "b", description: "x art" }] as const;
  expect(searchDrawer(presets, skills, "art").map(row => row.key)).toEqual(["skill:b", "preset:a"]);
});

test("the list view is loading until the first reply", () => {
  expect(presetListView(undefined, { project: "doan-design", suggested: [], query: "", tab: null })).toEqual({ kind: "loading", text: "Loading presets" });
});

test("a CLI failure explains why with Retry; a refusal has no Retry; an older CLI asks for an update", () => {
  const failed = (reason: "unavailable" | "timeout" | "invalid_response" | "failed"): PresetListReply => ({ v: 1, ok: false, error: { code: "cli_error", reason, message: "x", nextSteps: [] } });
  const opts = { project: "p", suggested: [], query: "", tab: null };
  expect(presetListView(failed("timeout"), opts)).toEqual({ kind: "error", text: "Doan couldn’t read the design presets: the doan command didn’t answer in time. You can still send without one.", retry: true });
  expect(presetListView(failed("unavailable"), opts)).toEqual({ kind: "error", text: "Doan couldn’t read the design presets: the doan command couldn’t start. You can still send without one.", retry: true });
  expect(presetListView(failed("invalid_response"), opts)).toEqual({ kind: "error", text: "Doan couldn’t read the design presets: Doan couldn’t read the command’s answer. You can still send without one.", retry: true });
  expect(presetListView(failed("failed"), opts)).toEqual({ kind: "error", text: "Doan couldn’t read the design presets: the doan command stopped without a result. You can still send without one.", retry: true });
  expect(presetListView({ v: 1, ok: false, error: { code: "request_refused", message: "x", nextSteps: [] } }, opts))
    .toEqual({ kind: "error", text: "Doan refused this preset request. You can still send without a preset.", retry: false });
  expect(presetListView({ v: 1, ok: false, error: { code: "usage_error", message: "x", nextSteps: [] } }, opts))
    .toEqual({ kind: "olderCli", text: "This version of the doan command has no design presets. Update Doan to use them." });
  expect(presetListView({ v: 1, ok: false, error: { code: "internal_error", message: "x", nextSteps: [] } }, opts))
    .toEqual({ kind: "error", text: "Doan couldn’t read the design presets. You can still send without one.", retry: true });
});

const presetSection = (presets: readonly PresetSummary[], key: string) => ({ title: groupLabel(key), key: `group:${key}`, icon: groupIcon(key),
  rows: presets.filter(p => p.group === key).map(p => ({ kind: "preset", key: `preset:${p.id}`, icon: groupIcon(p.group), id: p.id, title: p.title, description: p.description, scope: p.scope, tooltip: `${p.description} (/${p.id})`, group: null })) });
const DOAN_TAB = { key: "presets", label: "Doan presets", icon: "library-big" };

test("Suggested and Doan presets are the tabs; Suggested opens first with its plain head", () => {
  const suggested = [preset("document"), preset("critique"), preset("polish")];
  const view = presetListView(listed(), { project: "doan-design", suggested, query: "", tab: null });
  expect(view.kind).toBe("list");
  if (view.kind !== "list") return;
  expect(view.tabs).toEqual([
    { key: "suggested", label: "Suggested", icon: "pencil-sparkles", selected: true },
    { ...DOAN_TAB, selected: false },
  ]);
  expect(view.sections).toEqual([{ title: "Suggested for doan-design", rows: suggested.map(p => ({ kind: "preset", key: `preset:${p.id}`, icon: groupIcon(p.group), id: p.id, title: p.title, description: p.description, scope: p.scope, tooltip: `${p.description} (/${p.id})`, group: null })) }]);
  expect(view.label).toBeUndefined();
});

test("the Doan presets tab is one list of the five groups in catalog order, each under its icon head, named Doan presets", () => {
  const view = presetListView(listed(), { project: "doan-design", suggested: [preset("critique")], query: "", tab: "presets" });
  if (view.kind !== "list") throw new Error("list");
  expect(view.tabs.map(t => [t.key, t.selected])).toEqual([["suggested", false], ["presets", true]]);
  expect(view.sections).toEqual(["start", "review", "refine", "content", "explore"].map(key => presetSection(PRESETS, key)));
  expect(view.sections.map(s => [s.title, s.icon])).toEqual([["Start", "compass"], ["Review", "scan-eye"], ["Refine", "paintbrush"], ["Content", "text-align-start"], ["Explore", "shapes"]]);
  expect(view.sections.flatMap(s => s.rows).map(r => r.id)).toEqual(PRESETS.map(p => p.id));
  expect(view.label).toBe("Doan presets");
});

test("with no suggestions, skills or commands the one Doan presets tab draws no tab row", () => {
  const view = presetListView(listed(), { project: "p", suggested: [], query: "", tab: null });
  if (view.kind !== "list") throw new Error("list");
  expect(view.tabs).toEqual([]);
  expect(view.sections.map(s => s.title)).toEqual(["Start", "Review", "Refine", "Content", "Explore"]);
  expect(view.label).toBe("Doan presets");
});

test("with no suggestions but skills and commands, Doan presets is first and chosen", () => {
  const skills = [{ kind: "skill", name: "deploy", description: "" }, { kind: "command", name: "clear", description: "" }] as const;
  const view = presetListView(listed(), { project: "p", suggested: [], query: "", tab: null, skills });
  if (view.kind !== "list") throw new Error("list");
  expect(view.tabs.map(t => [t.key, t.selected])).toEqual([["presets", true], ["project", false], ["commands", false]]);
  expect(view.sections).toHaveLength(5);
});

test("a group without presets has no head, and an unknown group follows the five with its key and the default icon", () => {
  const lab = { id: "x", title: "X", description: "d", scope: "s", group: "lab" };
  const presets = [lab, ...PRESETS.filter(p => p.group !== "content")];
  const view = presetListView(listed(presets), { project: "p", suggested: [], query: "", tab: null });
  if (view.kind !== "list") throw new Error("list");
  expect(view.sections.map(s => [s.title, s.icon])).toEqual([["Start", "compass"], ["Review", "scan-eye"], ["Refine", "paintbrush"], ["Explore", "shapes"], ["lab", "pencil-sparkles"]]);
  expect(view.sections.at(-1)!.rows.map(r => r.id)).toEqual(["x"]);
});

test("an old Doan presets tab key or a vanished tab falls back to the first tab", () => {
  for (const tab of ["refine", "project", "commands"]) {
    const view = presetListView(listed(), { project: "p", suggested: [preset("critique")], query: "", tab });
    if (view.kind !== "list") throw new Error("list");
    expect(view.tabs.find(t => t.selected)?.key).toBe("suggested");
  }
});

test("a query searches every group, drops the tabs and names each row's group", () => {
  const view = presetListView(listed(), { project: "p", suggested: [preset("critique")], query: "cri", tab: "refine" });
  expect(view).toEqual({ kind: "list", tabs: [], sections: [{ title: null, rows: [{ kind: "preset", key: "preset:critique", icon: "scan-eye", id: "critique", title: "Critique the design", description: "About critique.", scope: "critique scope", tooltip: "About critique. (/critique)", group: "Review" }] }], summary: "1 preset matches cri" });
  const two = presetListView(listed(), { project: "p", suggested: [], query: "the", tab: null });
  if (two.kind !== "list") throw new Error("list");
  expect(two.summary).toBe(`${two.sections[0]!.rows.length} presets match the`);
});

test("no match says so with the query", () => {
  expect(presetListView(listed(), { project: "p", suggested: [], query: "wireframe", tab: null })).toEqual({ kind: "empty", text: "No presets match “wireframe”." });
});

test("an older CLI without groups keeps the tabs and shows one Doan presets list without heads", () => {
  const view = presetListView(listed(UNGROUPED), { project: "p", suggested: [UNGROUPED[0]!], query: "", tab: "presets" });
  if (view.kind !== "list") throw new Error("list");
  expect(view.tabs.map(t => t.key)).toEqual(["suggested", "presets"]);
  expect(view.sections).toEqual([{ title: null, rows: UNGROUPED.map(p => ({ kind: "preset", key: `preset:${p.id}`, icon: "pencil-sparkles", id: p.id, title: p.title, description: p.description, scope: p.scope, tooltip: `${p.description} (/${p.id})`, group: null })) }]);
  expect(view.label).toBe("Doan presets");
  const plain = presetListView(listed(UNGROUPED), { project: "p", suggested: [], query: "", tab: null });
  if (plain.kind !== "list") throw new Error("list");
  expect(plain.tabs).toEqual([]);
  expect(plain.sections.map(s => [s.title, s.rows.length])).toEqual([[null, 20]]);
});

test("the / list has no tabs: an empty query lists every preset in catalog order with its group", () => {
  const view = presetListView(listed(), { project: "p", suggested: [preset("critique")], query: "", tab: null, slash: true });
  if (view.kind !== "list") throw new Error("list");
  expect(view.tabs).toEqual([]);
  expect(view.sections[0]!.rows.map(r => r.id)).toEqual(PRESETS.map(p => p.id));
  expect(view.sections[0]!.rows[0]!.group).toBe("Start");
});

test("the greeting never repeats the previous one and drops the project question without a project", () => {
  expect(GREETINGS).toEqual(["What should we design today?", "What are we making next?", "What would you like to change?", "What’s next for <project>?", "Where should we start?"]);
  for (let i = 0; i < 10; i++) {
    const r = i / 10;
    expect(pickGreeting(GREETINGS[0]!, () => r, true)).not.toBe(GREETINGS[0]);
    expect(pickGreeting(null, () => r, false)).not.toContain("<project>");
  }
  expect(pickGreeting(null, () => 0, true)).toBe(GREETINGS[0]);
  expect(pickGreeting(null, () => 0.999, true)).toBe(GREETINGS[4]);
  expect(pickGreeting(GREETINGS[4]!, () => 0.999, true)).toBe(GREETINGS[3]);
});

test("the greeting keeps its sentence and follows only the chosen project's name", () => {
  const picked = pickGreeting(null, () => 0.7, true);
  expect(picked).toBe("What’s next for <project>?");
  expect(greetingText(picked, "doan-design")).toBe("What’s next for doan-design?");
  expect(greetingText(picked, "malmoi")).toBe("What’s next for malmoi?");
  expect(greetingText(picked, null)).toBe("What should we design today?");
  expect(greetingText("Where should we start?", "malmoi")).toBe("Where should we start?");
});

test("Enter sends, Shift+Enter and Enter during IME composition do not", () => {
  const key = (over: Partial<Parameters<typeof isSubmitKey>[0]>) => isSubmitKey({ key: "Enter", shiftKey: false, isComposing: false, keyCode: 13, ...over });
  expect(key({})).toBe(true);
  expect(key({ shiftKey: true })).toBe(false);
  expect(key({ isComposing: true })).toBe(false);
  expect(key({ keyCode: 229 })).toBe(false);
  expect(key({ key: "a", keyCode: 65 })).toBe(false);
});

test("/ at the very start of the field opens the preset query until dismissed", () => {
  expect(slashQuery("/", false)).toBe("");
  expect(slashQuery("/cri", false)).toBe("cri");
  expect(slashQuery("/cri tic", false)).toBe("cri tic");
  expect(slashQuery("/cri", true)).toBeNull();
  expect(slashQuery(" /cri", false)).toBeNull();
  expect(slashQuery("Draw /cri", false)).toBeNull();
  expect(slashQuery("/cri\nmore", false)).toBeNull();
  expect(slashQuery("", false)).toBeNull();
});

// main takes at most 10 paths per pick and refuses the rest as limit; they join the draft's own overflow
// in one counted notice.
test("a pick of more than ten leaves the rest out with one counted notice, and releases what no longer fits", () => {
  const ok = (id: string) => ({ ok: true as const, attachment: { id, name: id, kind: "directory" as const, path: `/p/${id}`, pasted: false } });
  const over = (name: string) => ({ ok: false as const, name, error: "limit" as const });
  const ten = Array.from({ length: 10 }, (_, i) => ok(`a${i}`));
  const eleven = chosenAttachments(0, [...ten, over("a10")]);
  expect(eleven.chosen).toEqual(ten);
  expect(eleven.release).toEqual([]);
  expect(eleven.notices).toEqual(["Only 10 attachments can be added. 1 was left out."]);
  const unreadable = { ok: false as const, name: "locked", error: "unreadable" as const };
  const crowded = chosenAttachments(8, [unreadable, ...ten, over("x")]);
  expect(crowded.chosen).toEqual([unreadable, ...ten.slice(0, 2)]);
  expect(crowded.release).toEqual(ten.slice(2).map(r => r.attachment.id));
  expect(crowded.notices).toEqual(["Only 10 attachments can be added. 9 were left out."]);
  expect(chosenAttachments(0, [ok("a")])).toEqual({ chosen: [ok("a")], release: [], notices: [] });
});

test("ten attachments fit; the eleventh is left out with a count", () => {
  expect(MAX_ATTACHMENTS).toBe(10);
  expect(MAX_ATTACHMENTS).toBe(LIMITS.attachments);
  expect(MAX_ATTACHMENTS).toBe(MAIN_MAX_ATTACHMENTS);
  expect(attachmentLimit(9, [{ pasted: false, size: 1 }])).toEqual({ accept: [0], notices: [] });
  expect(attachmentLimit(9, [{ pasted: false, size: 1 }, { pasted: false, size: 1 }])).toEqual({ accept: [0], notices: ["Only 10 attachments can be added. 1 was left out."] });
  expect(attachmentLimit(8, Array.from({ length: 4 }, () => ({ pasted: false, size: 1 })))).toEqual({ accept: [0, 1], notices: ["Only 10 attachments can be added. 2 were left out."] });
  expect(attachmentLimit(10, [{ pasted: true, size: 1 }]).accept).toEqual([]);
});

test("a pasted image may be 50 MB, not a byte more; local files have no size limit", () => {
  expect(MAX_PASTED_BYTES).toBe(50 * 1024 * 1024);
  expect(MAX_PASTED_BYTES).toBe(MAX_IMAGE_BYTES);
  expect(attachmentLimit(0, [{ pasted: true, size: MAX_PASTED_BYTES }])).toEqual({ accept: [0], notices: [] });
  expect(attachmentLimit(0, [{ pasted: true, size: MAX_PASTED_BYTES + 1 }])).toEqual({ accept: [], notices: ["This image is over 50 MB, so it wasn’t attached."] });
  expect(attachmentLimit(0, [{ pasted: false, size: MAX_PASTED_BYTES * 4 }])).toEqual({ accept: [0], notices: [] });
  // An oversized paste does not take one of the ten places.
  expect(attachmentLimit(9, [{ pasted: true, size: MAX_PASTED_BYTES + 1 }, { pasted: false, size: 1 }])).toEqual({ accept: [1], notices: ["This image is over 50 MB, so it wasn’t attached."] });
});

test("chips show type and size, a checking state, a pasted image and a moved file", () => {
  const home = "/Users/ada";
  expect(attachmentChipView(attachment("onboarding.png", { kind: "image", size: 412 * 1024 }), home))
    .toEqual({ label: "onboarding.png", meta: "PNG · 412 KB", tooltip: "~/Desktop/onboarding.png", removeLabel: "Remove onboarding.png", thumbnail: true, folder: false, notice: null, problem: false });
  expect(attachmentChipView(attachment("brand-guidelines.pdf", { size: 1.2 * 1024 * 1024 }), home).meta).toBe("PDF · 1.2 MB");
  expect(attachmentChipView(attachment("tiny.txt", { size: 900 }), home).meta).toBe("TXT · 900 B");
  expect(attachmentChipView(attachment("Makefile", { size: 2048 }), home).meta).toBe("2 KB");
  expect(attachmentChipView((({ size: _size, ...rest }) => rest)(attachment("research-notes.md", { status: "checking" })), home)).toMatchObject({ meta: "Checking", thumbnail: false, problem: false });
  expect(attachmentChipView(attachment("ignored.png", { kind: "image", pasted: true, size: 2.4 * 1024 * 1024, path: "/Users/ada/Library/doan/attachments/a1/pasted-1.png" }), home))
    .toMatchObject({ label: "Pasted image", meta: "PNG · 2.4 MB", removeLabel: "Remove pasted image", thumbnail: true });
  expect(attachmentChipView(attachment("brand-guidelines.pdf", { status: "missing" }), home))
    .toMatchObject({ meta: "Moved or deleted", problem: true, notice: "brand-guidelines.pdf was moved or deleted. Remove it, or attach it again." });
});

test("a canvas capture chip is named Canvas capture, also while checking and when moved; only a pasted capture-named file is one", () => {
  const home = "/Users/ada";
  const name = "canvas-capture-2026-11-05T01-02-03-456Z.png";
  expect(attachmentChipView(attachment(name, { kind: "image", pasted: true, size: 2.4 * 1024 * 1024, path: `/Users/ada/Library/doan/attachments/a1/${name}` }), home))
    .toMatchObject({ label: "Canvas capture", meta: "PNG · 2.4 MB", removeLabel: "Remove canvas capture", thumbnail: true, notice: null, problem: false });
  expect(attachmentChipView((({ size: _size, ...rest }) => rest)(attachment(name, { kind: "image", pasted: true, status: "checking" })), home))
    .toMatchObject({ label: "Canvas capture", meta: "Checking", removeLabel: "Remove canvas capture" });
  expect(attachmentChipView(attachment(name, { kind: "image", pasted: true, status: "missing" }), home))
    .toMatchObject({ label: "Canvas capture", notice: "Canvas capture was moved or deleted. Remove it, or attach it again.", problem: true });
  // A path attachment that happens to share the name keeps its file name, and another paste stays a pasted image.
  expect(attachmentChipView(attachment(name, { kind: "image", pasted: false, size: 1024 }), home))
    .toMatchObject({ label: name, meta: "PNG · 1 KB", removeLabel: `Remove ${name}` });
  expect(attachmentChipView(attachment(name, { kind: "image", pasted: false, status: "missing" }), home).notice)
    .toBe(`${name} was moved or deleted. Remove it, or attach it again.`);
  expect(attachmentChipView(attachment("pasted-2026-11-05T01-02-03-456Z.png", { kind: "image", pasted: true, size: 1024 }), home))
    .toMatchObject({ label: "Pasted image", removeLabel: "Remove pasted image" });
});

test("a folder chip shows its name, Folder and its path, never a size or a thumbnail, in every state", () => {
  const home = "/Users/ada";
  const folder = (extra: Partial<AttachmentDraft> = {}): AttachmentDraft => ({ key: "f", name: "references", kind: "directory", pasted: false, status: "ready", path: "/Users/ada/Projects/Atlas/references", ...extra });
  expect(attachmentChipView(folder(), home))
    .toEqual({ label: "references", meta: "Folder", tooltip: "~/Projects/Atlas/references", removeLabel: "Remove references", thumbnail: false, folder: true, notice: null, problem: false });
  // A folder named like an image is still a folder.
  expect(attachmentChipView(folder({ name: "shots.png", path: "/Volumes/Shared/shots.png" }), home)).toMatchObject({ label: "shots.png", meta: "Folder", tooltip: "/Volumes/Shared/shots.png", thumbnail: false, folder: true });
  expect(attachmentChipView(folder({ status: "checking" }), home)).toMatchObject({ meta: "Checking", problem: false });
  expect(attachmentChipView(folder({ status: "missing" }), home))
    .toMatchObject({ meta: "Moved or deleted", problem: true, notice: "references was moved or deleted. Remove it, or attach it again." });
  expect(attachmentChipView(folder({ status: "replaced" }), home))
    .toMatchObject({ meta: "Replaced", folder: true, problem: true, notice: "references now points to a different folder. Remove it, or attach it again." });
});

test("a replaced folder keeps the draft and blocks the send with its notice, like a moved file", () => {
  const replaced: AttachmentDraft = { key: "f", name: "references", kind: "directory", pasted: false, status: "replaced", path: "/Users/ada/references" };
  expect(draftProblem("", null, [replaced], [])).toEqual({ kind: "attachmentMissing", text: "references now points to a different folder. Remove it, or attach it again." });
  expect(draftProblem("", null, [attachment("a.txt", { status: "missing" }), replaced], [])).toMatchObject({ text: "a.txt was moved or deleted. Remove it, or attach it again." });
  // A folder alone is a request: no message is needed.
  expect(draftProblem("", null, [{ ...replaced, status: "ready" }], [])).toBeNull();
  expect(composeRequest("", null, [], 1)).toBe("Look at the attached files.");
});

test("a refused send marks its replaced folders Replaced and its other missing attachments Moved or deleted", () => {
  const drafts: AttachmentDraft[] = [
    { key: "a", id: "1", name: "a.txt", kind: "file", pasted: false, status: "ready", size: 1, path: "/a.txt" },
    { key: "b", id: "2", name: "refs", kind: "directory", pasted: false, status: "ready", path: "/refs" },
    { key: "c", id: "3", name: "kept", kind: "directory", pasted: false, status: "ready", path: "/kept" },
    { key: "d", name: "checking.txt", kind: "file", pasted: false, status: "checking" },
  ];
  expect(markRefused(drafts, ["1", "2"], ["2"]).map(a => a.status)).toEqual(["missing", "replaced", "ready", "checking"]);
  expect(markRefused(drafts, ["2"], undefined).map(a => a.status)).toEqual(["ready", "missing", "ready", "checking"]);
});

test("a refused attachment names files and folders; the count refusal names attachments", () => {
  expect(attachRefusal("not_file", "pipe")).toBe("pipe isn’t a file or folder, so it wasn’t attached.");
  expect(attachRefusal("unreadable", "private-assets")).toBe("private-assets couldn’t be read, so it wasn’t attached.");
  expect(attachRefusal("limit", "x")).toBe("Only 10 attachments can be added.");
  expect(attachRefusal("not_found", "gone.txt")).toBe("gone.txt wasn’t found, so it wasn’t attached.");
  expect(attachRefusal("not_image", "fake.png")).toBe("fake.png isn’t a readable image, so it wasn’t attached.");
  expect(attachRefusal("too_large", "Pasted image")).toBe("This image is over 50 MB, so it wasn’t attached.");
  expect(attachRefusal("capture_failed", "Canvas capture")).toBe("Couldn’t capture the canvas. Try again.");
  expect(attachRefusal("something_new", "x.txt")).toBe("x.txt couldn’t be read, so it wasn’t attached.");
});

test("a checked attachment and a recorded one become draft chips of their own kind; a folder carries no size", () => {
  expect(readyAttachment("k", { id: "1", name: "references", kind: "directory", path: "/refs", pasted: false }))
    .toEqual({ key: "k", id: "1", name: "references", kind: "directory", pasted: false, status: "ready", path: "/refs" });
  expect(readyAttachment("k", { id: "2", name: "a.png", kind: "image", size: 3, path: "/a.png", pasted: true, thumbnail: new Uint8Array([1]) }))
    .toEqual({ key: "k", id: "2", name: "a.png", kind: "image", pasted: true, status: "ready", size: 3, path: "/a.png" });
  expect(recordedAttachment("k", { name: "references", kind: "directory", path: "/refs" }))
    .toEqual({ key: "k", name: "references", kind: "directory", pasted: false, status: "missing", path: "/refs" });
  expect(recordedAttachment("k", { name: "notes.md", size: 0, kind: "file", path: "/notes.md" }))
    .toEqual({ key: "k", name: "notes.md", kind: "file", pasted: false, status: "missing", size: 0, path: "/notes.md" });
});

test("a queued message names its first folder and how many other attachments it holds, and lists every one in full", () => {
  const home = "/Users/ada";
  const folder = (name: string) => ({ name, kind: "directory" as const, path: `/Users/ada/Projects/Atlas/${name}` });
  const file = (name: string) => ({ name, kind: "file" as const, size: 1, path: `/Users/ada/Projects/Atlas/${name}` });
  expect(queueAttachmentSummary([], home)).toBeNull();
  // Files alone keep the row as it was.
  expect(queueAttachmentSummary([file("brand-guidelines.pdf")], home)).toBeNull();
  expect(queueAttachmentSummary([folder("references")], home)).toEqual({ name: "references", more: null, items: [{ name: "references", path: "~/Projects/Atlas/references" }],
    label: "Attachments: references — ~/Projects/Atlas/references" });
  expect(queueAttachmentSummary([file("brand-guidelines.pdf"), folder("references")], home)).toEqual({ name: "references", more: "+1",
    items: [{ name: "brand-guidelines.pdf", path: "~/Projects/Atlas/brand-guidelines.pdf" }, { name: "references", path: "~/Projects/Atlas/references" }],
    label: "Attachments: brand-guidelines.pdf — ~/Projects/Atlas/brand-guidelines.pdf; references — ~/Projects/Atlas/references" });
  const many = [folder("checkout-reference-screens-for-accessibility-review"), file("brand-guidelines.pdf"), folder("mobile-screens"), file("research-notes.pdf")];
  expect(queueAttachmentSummary(many, home)).toMatchObject({ name: "checkout-reference-screens-for-accessibility-review", more: "+3" });
  expect(queueAttachmentSummary(many, home)!.items).toHaveLength(4);
});

test("a sent folder shows Folder and its path; a sent file its size", () => {
  const home = "/Users/ada";
  expect(sentFileView({ name: "references", kind: "directory", path: "/Users/ada/Projects/Atlas/references" }, home)).toEqual({ label: "references", meta: "Folder", tooltip: "~/Projects/Atlas/references", folder: true });
  expect(sentFileView({ name: "spec.md", kind: "file", size: 6144, path: "/Users/ada/spec.md" }, home)).toEqual({ label: "spec.md", meta: "6 KB", tooltip: null, folder: false });
});

test("Backspace at the start of an empty field removes the preset chip first, then the last attachment", () => {
  const chips = [{ label: "a.png" }, { label: "b.pdf" }, { label: "Document the design system", preset: true }];
  const empty = { text: "", caret: 0 };
  expect(chipRemoval(chips, { kind: "backspace", ...empty })).toEqual({ remove: 2, announcement: "Removed Document the design system", focus: "textarea" });
  expect(chipRemoval(chips.slice(0, 2), { kind: "backspace", ...empty })).toEqual({ remove: 1, announcement: "Removed b.pdf", focus: "textarea" });
  expect(chipRemoval(chips, { kind: "backspace", text: "x", caret: 0 })).toBeNull();
  expect(chipRemoval(chips, { kind: "backspace", text: "", caret: 1 })).toBeNull();
  expect(chipRemoval([], { kind: "backspace", ...empty })).toBeNull();
});

test("removing a chip with × moves focus to the next chip's ×, else the field", () => {
  const chips = [{ label: "a.png" }, { label: "b.pdf" }, { label: "Critique the design", preset: true }];
  expect(chipRemoval(chips, { kind: "button", index: 0 })).toEqual({ remove: 0, announcement: "Removed a.png", focus: 0 });
  expect(chipRemoval(chips, { kind: "button", index: 1 })).toEqual({ remove: 1, announcement: "Removed b.pdf", focus: 1 });
  expect(chipRemoval(chips, { kind: "button", index: 2 })).toEqual({ remove: 2, announcement: "Removed Critique the design", focus: "textarea" });
  expect(chipRemoval(chips, { kind: "button", index: 5 })).toBeNull();
});

test("group keys map to their names and icons; an unknown key keeps its name and the default icon", () => {
  expect(["start", "review", "refine", "content", "explore", "lab", undefined].map(k => [groupLabel(k), groupIcon(k)])).toEqual([
    ["Start", "compass"], ["Review", "scan-eye"], ["Refine", "paintbrush"], ["Content", "text-align-start"], ["Explore", "shapes"], ["lab", "pencil-sparkles"], [null, "pencil-sparkles"],
  ]);
});

// The Settings preference comes first, then the last-sent rules.
test("new conversation default: the fixed agent wins over the last one sent while it can run", () => {
  const auth = snapshot(dto("claude"), dto("codex"), dto("copilot", { verified: false }));
  expect(defaultProvider(auth, "claude", { provider: "codex" })).toBe("codex");
  // After a restart connections read unverified; main checks them on send, so the fixed one still applies.
  expect(defaultProvider(auth, "claude", { provider: "copilot" })).toBe("copilot");
  expect(defaultProvider(auth, "codex", null)).toBe("codex");
});

test("new conversation default: a fixed agent that is not signed in or cannot run falls back to the last one sent, then the first ready", () => {
  const auth = snapshot(dto("claude"), dto("codex", { expired: true }), dto("grok", { connected: false }));
  expect(defaultProvider(auth, "claude", { provider: "codex" })).toBe("claude");
  expect(defaultProvider(auth, undefined, { provider: "grok" })).toBe("claude");
  expect(defaultProvider(snapshot(dto("codex", { expired: true })), "claude", { provider: "codex" })).toBeNull();
});

test("new conversation default: the fixed preference applies only to its own agent", () => {
  expect(fixedPreference({ provider: "claude", model: "sonnet" }, "claude")).toEqual({ provider: "claude", model: "sonnet" });
  expect(fixedPreference({ provider: "claude", model: "sonnet" }, "codex")).toBeNull();
  expect(fixedPreference(null, "claude")).toBeNull();
});

test("new conversation default: the fixed model when this project lists it, else the provider's default, never the remembered one", () => {
  expect(defaultModel(CLAUDE_MODELS, { model: "sonnet" }, { provider: "claude", model: "haiku" })).toBe("haiku");
  expect(defaultModel(CLAUDE_MODELS, { model: "sonnet" }, { provider: "claude", model: "retired" })).toBe("opus");
  // Model Default in Settings is the provider's default, not the model sent last.
  expect(defaultModel(CLAUDE_MODELS, { model: "sonnet" }, { provider: "claude" })).toBe("opus");
  expect(defaultModel("loading", { model: "sonnet" }, { provider: "claude", model: "haiku" })).toBeNull();
  expect(defaultModel(CLAUDE_MODELS, { model: "sonnet" }, null)).toBe("sonnet");
});

test("new conversation default: the fixed effort when the model offers it, else the provider's default, never the remembered one", () => {
  expect(defaultEffort(OPUS, "low", { provider: "claude", model: "opus", effort: "high" })).toBe("high");
  expect(defaultEffort(SONNET, "low", { provider: "claude", model: "opus", effort: "max" })).toBeNull();
  expect(defaultEffort(OPUS, "low", { provider: "claude", model: "opus" })).toBeNull();
  expect(defaultEffort(OPUS, "low", null)).toBe("low");
});


test("steerKey accepts only Control+Enter outside IME composition", () => {
  const event = { key: "Enter", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 13 };
  expect(steerKey(event)).toBe(true);
  for (const change of [{ key: "a" }, { ctrlKey: false }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }, { keyCode: 229 }]) {
    expect(steerKey({ ...event, ...change })).toBe(false);
  }
});

// Only a plain → or Tab on an empty field outside IME composition takes the
// suggestion shown; every modifier keeps its own meaning (selection, word and line moves, Shift+Tab's focus move).
test.each([["ArrowRight", 39], ["Tab", 9]])("takesSuggestion accepts only a plain %s on an empty field while a suggestion shows", (key, keyCode) => {
  const event = { key, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, isComposing: false, keyCode };
  const state = { suggestion: "Make the header lighter", empty: true, composing: false };
  expect(takesSuggestion(event, state)).toBe(true);
  for (const change of [{ key: "ArrowLeft", keyCode: 37 }, { key: "Enter", keyCode: 13 }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: true }, { isComposing: true }, { keyCode: 229 }]) {
    expect(takesSuggestion({ ...event, ...change }, state)).toBe(false);
  }
  for (const change of [{ suggestion: null }, { empty: false }, { composing: true }]) {
    expect(takesSuggestion(event, { ...state, ...change })).toBe(false);
  }
});

const FAST_OPUS = { ...OPUS, fast: {} };
const SOL = { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", default: true, efforts: ["low", "high"], fast: { description: "2x speed, increased usage" } };
test("the switch row shows only for a Claude or Codex model with Fast and effort levels, and never in Settings", () => {
  const auth = snapshot(dto("claude"), dto("codex"), dto("grok"));
  const claude: ModelsState = { models: [FAST_OPUS, SONNET, { ...HAIKU, fast: {} }] };
  // choice null: the composer offers no Fast (Settings), so the choice has no fast field.
  const fast = (provider: Provider, models: ModelsState, model: string | null, choice: boolean | null = true) =>
    modelPickerView(auth, { [provider]: models }, { provider, model, effort: "high", ...(choice === null ? {} : { fast: choice }) }).effort?.fast;
  expect(fast("claude", claude, "opus")).toEqual({ on: true, description: "Same model, faster output. Requires usage credits." });
  expect(fast("codex", { models: [SOL] }, "gpt-6.1-sol", false)).toEqual({ on: false, description: "2x speed, increased usage" });
  // A Codex tier without a description has none.
  expect(fast("codex", { models: [{ ...SOL, fast: {} }] }, "gpt-6.1-sol")).toEqual({ on: true });
  // No Fast: a model without it, no model, a model without levels, an ACP provider, Settings.
  expect(fast("claude", claude, "sonnet")).toBeNull();
  expect(modelPickerView(auth, { claude: "loading" }, { provider: "claude", model: null, effort: null, fast: true }).effort).toBeNull();
  expect(fast("claude", claude, "haiku")).toBeUndefined();
  expect(fast("grok", { models: [{ id: "auto", label: "Auto", default: true, efforts: ["high"], fast: {} }] }, "auto")).toBeNull();
  expect(fast("claude", claude, "opus", null)).toBeNull();
});

test("Fast on or off changes the trigger's name, never its label; an unavailable row is off with its reason", () => {
  const auth = snapshot(dto("claude"));
  const view = (fast: boolean, models: ModelsState = { models: [FAST_OPUS] }) => modelPickerView(auth, { claude: models }, { provider: "claude", model: "opus", effort: "high", fast }).effort!;
  expect(view(true)).toMatchObject({ label: "High", ariaLabel: "Effort: High, Fast on" });
  expect(view(false)).toMatchObject({ label: "High", ariaLabel: "Effort: High, Fast off" });
  const unavailable = view(true, { models: [{ ...OPUS, fast: { unavailable: "extra_usage" } }] });
  expect(unavailable).toMatchObject({ label: "High", ariaLabel: "Effort: High" });
  expect(unavailable.fast).toEqual({ on: false, description: "Extra usage is turned off for this account.", unavailable: "extra_usage" });
  expect(modelPickerView(auth, { claude: { models: [OPUS] } }, { provider: "claude", model: "opus", effort: "high", fast: true }).effort).toMatchObject({ ariaLabel: "Effort: High", fast: null });
});

test("a new conversation starts from its provider's Last used Fast, whatever the model or a fixed default", () => {
  const memory = { fast: { codex: true as const } };
  expect(defaultFast(memory, "codex")).toBe(true);
  expect(defaultFast(memory, "claude")).toBe(false);
  expect(defaultFast(null, "codex")).toBe(false);
  expect(defaultFast(memory, null)).toBe(false);
});

// An existing conversation's send stores an off whatever the model; an on only for a usable row; a terminal
// session (provider null) and an ACP provider send neither.
test("an existing conversation's send names an off always and an on only while it can be used", () => {
  expect(fastToSend(undefined, "claude", { on: true })).toEqual({});
  expect(fastToSend(false, "claude", null)).toEqual({ fast: false });
  expect(fastToSend(true, "codex", { on: true })).toEqual({ fast: true });
  expect(fastToSend(true, "claude", null)).toEqual({});
  expect(fastToSend(true, "claude", { on: false, unavailable: "plan" })).toEqual({});
  expect(fastToSend(false, null, null)).toEqual({});
  expect(fastToSend(false, "grok", null)).toEqual({});
});

const F_C55 = { id: "claude-opus-5-5", label: "Opus 5.5", default: true };
const F_C48 = { id: "claude-opus-4-8", label: "Opus 4.8", default: false, older: true as const };
const F_SOL = { id: "gpt-6.1-sol", label: "GPT-6.1-Sol", default: true };
const F_OLD_SOL = { id: "gpt-6-sol", label: "GPT-6-Sol", default: false, older: true as const };
const F_OLD_TERRA = { id: "gpt-5.6-terra", label: "GPT-5.6-Terra", default: false, older: true as const };
const FOLDING: Partial<Record<Provider, ModelsState>> = { claude: { models: [F_C55, F_C48] }, codex: { models: [F_SOL, F_OLD_SOL, F_OLD_TERRA] } };

test("rows keep older models marked, so picking one checks it and names it on the trigger instead of returning to Default", () => {
  const view = modelPickerView(snapshot(dto("claude"), dto("codex")), FOLDING, { provider: "codex", model: "gpt-6-sol", effort: null });
  expect(view.groups[1]!.rows).toEqual([
    { kind: "model", id: "gpt-6.1-sol", label: "GPT-6.1-Sol", effort: false, selected: false, isDefault: true },
    { kind: "model", id: "gpt-6-sol", label: "GPT-6-Sol", effort: false, selected: true, isDefault: false, older: true },
    { kind: "model", id: "gpt-5.6-terra", label: "GPT-5.6-Terra", effort: false, selected: false, isDefault: false, older: true },
  ]);
  expect(view.trigger).toMatchObject({ label: "GPT-6-Sol", placeholder: false });
  const { current, older } = foldRows(view.groups[1]!.rows);
  expect(current.map(r => r.kind === "model" && r.id)).toEqual(["gpt-6.1-sol"]);
  expect(older.map(r => r.kind === "model" && r.id)).toEqual(["gpt-6-sol", "gpt-5.6-terra"]);
});

test("no line before a list is read, after it failed, for an empty list or a list without older models", () => {
  const auth = snapshot(dto("codex"));
  const choice = { provider: "codex" as const, model: null, effort: null };
  for (const state of [undefined, "loading", { error: "unavailable" }, { models: [] }, { models: [F_SOL] }] as ModelsState[]) {
    expect(foldRows(modelPickerView(auth, { codex: state }, choice).groups[0]!.rows).older.length).toBe(0);
  }
});

test("the line's accessible name starts with its visible label, then the provider and the count", () => {
  expect(olderLabel("Grok Build", 22)).toBe("Older models (Grok Build), 22");
});

test("opening, or a list arriving, unfolds only the groups whose checked row is older", () => {
  const auth = snapshot(dto("claude"), dto("codex"));
  const groups = (model: string | null, models = FOLDING) => modelPickerView(auth, models, { provider: "codex", model, effort: null }).groups;
  expect(olderOpened(NO_OLDER, groups("gpt-6-sol"))).toEqual({ open: ["codex"], touched: [] });
  expect(olderOpened(NO_OLDER, groups("gpt-6.1-sol"))).toBe(NO_OLDER);
  // A chosen model the list does not name checks nothing, so nothing unfolds.
  expect(olderOpened(NO_OLDER, groups("retired"))).toBe(NO_OLDER);
  // Before the list: nothing to unfold; once it arrives with the chosen older model, its group unfolds.
  expect(olderOpened(NO_OLDER, groups("gpt-6-sol", { claude: FOLDING.claude, codex: "loading" }))).toBe(NO_OLDER);
  const opened = olderOpened(NO_OLDER, groups("gpt-6-sol"));
  expect(olderOpened(opened, groups("gpt-6-sol"))).toBe(opened);
});

test("a group the person toggled stays as they left it when a list arrives", () => {
  const auth = snapshot(dto("claude"), dto("codex"));
  const closed = olderToggled(olderToggled(NO_OLDER, "codex", true), "codex", false);
  expect(closed).toEqual({ open: [], touched: ["codex"] });
  expect(olderOpened(closed, modelPickerView(auth, FOLDING, { provider: "codex", model: "gpt-6-sol", effort: null }).groups)).toBe(closed);
  // Groups fold and unfold apart.
  expect(olderToggled(olderToggled(NO_OLDER, "codex", true), "claude", true)).toEqual({ open: ["codex", "claude"], touched: ["codex", "claude"] });
});

// main classifies each list it reads (models.ts olderIds); the view keeps no fold state of its own.
test("a replacement list read after an account change carries its own older marks into the view", () => {
  const auth = snapshot(dto("codex"));
  const choice = { provider: "codex" as const, model: "gpt-6-sol", effort: null };
  expect(foldRows(modelPickerView(auth, { codex: FOLDING.codex }, choice).groups[0]!.rows).older.length).toBe(2);
  const next = modelPickerView(auth, { codex: { models: [F_SOL, { id: F_OLD_SOL.id, label: F_OLD_SOL.label, default: false }] } }, choice).groups[0]!;
  expect(foldRows(next.rows).older.length).toBe(0);
  expect(olderOpened(NO_OLDER, [next])).toBe(NO_OLDER);
});

test("a toggle scrolls the menu by the line's move so the line keeps its place, within the menu's scroll range", () => {
  expect(heldScrollTop({ scrollTop: 100, maxScrollTop: 600, lineBefore: 300, lineAfter: 180 })).toBe(0);
  expect(heldScrollTop({ scrollTop: 100, maxScrollTop: 600, lineBefore: 300, lineAfter: 420 })).toBe(220);
  expect(heldScrollTop({ scrollTop: 100, maxScrollTop: 600, lineBefore: 300, lineAfter: 250 })).toBe(50);
  // No scroll range: the line cannot be held and moves.
  expect(heldScrollTop({ scrollTop: 0, maxScrollTop: 0, lineBefore: 300, lineAfter: 180 })).toBe(0);
  expect(heldScrollTop({ scrollTop: 500, maxScrollTop: 560, lineBefore: 300, lineAfter: 420 })).toBe(560);
});


test("older rows follow the painted side, keep provider order and leave the line last above", () => {
  const rows = ["GPT-6-Sol", "GPT-5.6-Sol", "GPT-5.6-Terra", "GPT-5.6-Luna"];
  expect(olderOrder("Older models", rows, "top")).toEqual([...rows, "Older models"]);
  expect(olderOrder("Older models", rows, "bottom")).toEqual(["Older models", ...rows]);
  expect(olderOrder("Older models", [], "top")).toEqual(["Older models"]);
});

test("above-line expansion uses the residual growth as scroll without moving the line", () => {
  // Codex + Copilot: 128px inserted above, 60px of menu growth, 68px of new scroll range.
  expect(heldScrollTop({ scrollTop: 0, maxScrollTop: 68, lineBefore: 343.5, lineAfter: 411.5 })).toBe(68);
  // Already capped: all inserted rows become scroll, and folding reverses it.
  expect(heldScrollTop({ scrollTop: 23, maxScrollTop: 1073, lineBefore: 465.5, lineAfter: 593.5 })).toBe(151);
  expect(heldScrollTop({ scrollTop: 151, maxScrollTop: 945, lineBefore: 465.5, lineAfter: 337.5 })).toBe(23);
  // A short upward menu grows by exactly the inserted height; the line does not move.
  expect(heldScrollTop({ scrollTop: 0, maxScrollTop: 0, lineBefore: 420.5, lineAfter: 420.5 })).toBe(0);
});


test("an open model menu keeps its first painted side until close releases the lock", () => {
  expect(lockedOlderSide(null, undefined)).toBeNull();
  const bottom = lockedOlderSide(null, "bottom");
  expect(bottom).toBe("bottom");
  expect(lockedOlderSide(bottom, "top")).toBe("bottom");
  const top = lockedOlderSide(null, "top");
  expect(top).toBe("top");
  expect(lockedOlderSide(top, "bottom")).toBe("top");
  expect(lockedOlderSide(null, "left")).toBeNull();
});

// A start refused by the usage limit names the reset when main knows it.
test("a usage-limit start refusal names the reset time when it is known", () => {
  expect(startErrorView("rate_limited", "claude", "doan-design", "at 3:00\u202fPM")).toEqual({ text: "Claude Code reached a usage limit. Send again after it resets at 3:00\u202fPM.", retry: false });
  expect(startErrorView("rate_limited", "codex", "doan-design", "Thursday at 3:00\u202fPM").text).toBe("Codex reached a usage limit. Send again after it resets Thursday at 3:00\u202fPM.");
  expect(startErrorView("rate_limited", "claude", "doan-design", null).text).toBe("Claude Code reached a usage limit. Send again after it resets.");
  expect(startErrorView("busy", "claude", "doan-design", "at 3:00\u202fPM").text).toBe("Claude Code is finishing a previous run. Try again in a moment.");
});

test("a refusal keeps main's usage-limit reset time", () => {
  expect(sendRefusal({ error: "rate_limited", resetsAt: "2026-11-13T06:00:00.000Z" })).toEqual({ error: "rate_limited", resetsAt: "2026-11-13T06:00:00.000Z" });
  expect(sendRefusal({ error: "rate_limited", resetsAt: 5 })).toEqual({ error: "rate_limited" });
});


test("pasted text uses its label, line count and excerpt in restored chips, sent bubbles and queue summaries", () => {
  const record = { name: "pasted-text-2026-11-24T08-20-00-000Z.txt", kind: "file" as const, size: 1000, path: "/u/attachments/t/pasted-text-2026-11-24T08-20-00-000Z.txt", lines: 24, excerpt: "Checkout spec" };
  for (const chip of [readyAttachment("t", { ...record, id: "t", pasted: true }), recordedAttachment("t", record)]) {
    expect(attachmentChipView(chip, null)).toMatchObject({ label: "Pasted text", meta: chip.status === "missing" ? "Moved or deleted" : "24 lines", tooltip: "Checkout spec", removeLabel: "Remove pasted text", thumbnail: false });
  }
  expect(attachmentChipView(recordedAttachment("t", record), null).notice).toBe("Pasted text was moved or deleted. Remove it, or paste the text again.");
  const entry = threadItems([{ v: 1, conversationId: "c", seq: 1, turnId: "t", at: "2026-11-24T00:00:00Z", type: "user.message", text: "Go", anchors: [], attachments: [record] }], "/u", false)[0];
  expect(entry).toMatchObject({ kind: "user", attachments: [record] });
  if (entry?.kind !== "user") throw new Error("Expected a user message");
  expect(sentFileView(entry.attachments[0]!, null)).toEqual({ label: "Pasted text", meta: "24 lines", tooltip: "Checkout spec", folder: false });
  expect(queueAttachmentSummary([record], null)).toMatchObject({ name: "Pasted text", items: [{ name: "Pasted text, 24 lines", path: "Checkout spec" }], label: "Attachments: Pasted text, 24 lines — Checkout spec" });
  expect(attachmentChipView(readyAttachment("t", { ...record, id: "t", pasted: true, lines: 1, excerpt: "" }), null)).toMatchObject({ meta: "1 line", tooltip: "" });
  expect(sentFileView({ name: record.name, kind: "file", size: 1000, path: record.path, excerpt: "" }, null)).toMatchObject({ label: "Pasted text", meta: "", tooltip: "" });
  expect(attachRefusal("too_large", "Pasted text", "pastedText")).toBe("This text is over 50 MB, so it wasn’t attached.");
  expect(attachRefusal("unreadable", "Pasted text", "pastedText")).toBe("Couldn’t save the pasted text. Paste it again.");
  expect(attachRefusal("limit", "Pasted text", "pastedText")).toBe("Only 10 attachments can be added, so the pasted text wasn’t added. Remove one and paste again.");
});


test.each(["pasted-text-notes.txt", "Pasted text", "pasted-text-2026-11-24T08-20-00-000Z.txt"])("a user's own %s keeps file presentation and refusal copy", name => {
  const record = { name, kind: "file" as const, size: 1000, path: `/Users/ada/${name}` };
  const ready = readyAttachment("user", { ...record, id: "user", pasted: false });
  const missing = recordedAttachment("user", record);
  expect(attachmentChipView(ready, null)).toMatchObject({ label: name, meta: name.endsWith(".txt") ? "TXT · 1000 B" : "1000 B", tooltip: record.path, removeLabel: `Remove ${name}` });
  expect(attachmentChipView(missing, null).notice).toBe(`${name} was moved or deleted. Remove it, or attach it again.`);
  expect(sentFileView(record, null)).toEqual({ label: name, meta: "1000 B", tooltip: null, folder: false });
  expect(queueAttachmentSummary([record], null)).toBeNull();
  expect(attachRefusal("unreadable", name)).toBe(`${name} couldn’t be read, so it wasn’t attached.`);
});

test("a queue shows Pasted text only and keeps its line count in the tooltip and accessible name", () => {
  const record = { name: "pasted-text-2026-11-24T08-20-00-000Z.txt", kind: "file" as const, size: 1000, path: "/u/pasted-text-2026-11-24T08-20-00-000Z.txt", lines: 12, excerpt: "Checkout spec" };
  expect(queueAttachmentSummary([record], null)).toEqual({ name: "Pasted text", more: null, pastedText: true, items: [{ name: "Pasted text, 12 lines", path: "Checkout spec" }], label: "Attachments: Pasted text, 12 lines — Checkout spec" });
  const { lines: _lines, ...noLines } = record;
  expect(queueAttachmentSummary([noLines], null)).toMatchObject({ name: "Pasted text", items: [{ name: "Pasted text", path: "Checkout spec" }], label: "Attachments: Pasted text — Checkout spec" });
});

// main's Fast gate (validateSendExtras) is a literal check; this keeps the renderer's list the same set.
test("the providers that offer Fast are the ones main's send accepts Fast for", () => {
  for (const provider of PROVIDERS) {
    const send = () => validateSendExtras({ fast: false }, "/w", provider, {});
    if (FAST_PROVIDERS.includes(provider)) expect(send()).toMatchObject({ fast: false }); else expect(send).toThrow("bad_request");
  }
});

test("a project with an unavailable source sends nowhere until it is linked", () => {
  const blocked = { ...list("/r/doan-design"), sources: [{ name: "web", remote: "github.com/acme/web", state: "not_mapped" as const, scope: [] }] };
  expect(sendAvailability(base({ root: blocked }))).toEqual({ enabled: false, reason: { kind: "projectUnavailable", text: "doan-design isn’t available. Fix it from its menu in the sidebar." } });
});

// PRODUCT §5 item 1: reordering projects never changes the project the composer already shows.
test("the root the composer shows stays when only the order of the healthy roots changed", () => {
  const none = new Map<string, string>();
  const shown = (root: string, healthy: string[]) => ({ root, healthy });
  expect(defaultProject([DOAN, MALMOI], none, { shown: shown("/r/malmoi", ["/r/malmoi", "/r/doan-design"]) }).root).toBe("/r/malmoi");
  expect(defaultProject([OLD, DOAN, MALMOI], none, { shown: shown("/r/old-site", ["/r/doan-design", "/r/malmoi"]) }).root).toBe("/r/doan-design");
  // The loaded workspace and the last Home send still come first.
  expect(defaultProject([DOAN, MALMOI], none, { loaded: "/r/doan-design", shown: shown("/r/malmoi", ["/r/doan-design", "/r/malmoi"]) }).root).toBe("/r/doan-design");
});

test("a root that turns healthy ahead of the shown one takes the default, as without a reorder", () => {
  const none = new Map<string, string>();
  // MALMOI listed first while DOAN was still reading; then DOAN lists.
  expect(defaultProject([DOAN, MALMOI], none, { shown: { root: "/r/malmoi", healthy: ["/r/malmoi"] } }).root).toBe("/r/doan-design");
});
