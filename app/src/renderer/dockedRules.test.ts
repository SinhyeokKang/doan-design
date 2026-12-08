import { describe, expect, test } from "vitest";
import type { AuthSnapshot } from "../main/agentAuth/ipc";
import { authStatus } from "../main/agentAuth/state";
import { CONVERSATION_ERRORS } from "../main/conversation/ipc";
import type { AuthState, Provider, ToolFacts } from "../main/agentAuth/types";
import type { ConversationSummary } from "../main/conversation/summary";
import type { Anchor, ConversationEvent } from "../main/conversation/types";
import { textSegments } from "./anchorField";
import { composerAction } from "./composerRules";
import {
  canvasGoneText, composerPlaceholder, composerTurn, dockedAvailability, dockedMessage, dockedPicker, dockedRefusal, draftKey, EMPTY_DRAFT, existingMode, LEGACY_EXTERNAL_NOTICE,
  readOnlyDescription, readOnlyNotice, waitingAsk, type DockedDraft, type DockedInput, type PlaceholderInput,
} from "./dockedRules";
import { presetPlaceholder, type AttachmentDraft, type ModelPickerView, type PresetSummary } from "./homeComposer";

const FACTS: ToolFacts = { cli: "found", version: "supported", tools: "ready" };
function status(provider: Provider, patch: Partial<AuthState> = {}, facts: ToolFacts = FACTS) {
  const state: AuthState = { provider, generation: 1, verified: true, expired: false, connection: { provider, connectionId: "c", profile: provider, account: { id: "a", workspace: "org", email: "ada@example.com" } }, attempt: null, error: null, phase: "connected", ...patch };
  return authStatus(state, facts, 1);
}
const auth = (...providers: ReturnType<typeof status>[]): AuthSnapshot => ({ revision: 1, providers });
const READY = auth(status("claude"), status("codex"));
const EXISTING = { kind: "existing", conversationId: "c1", provider: "claude" } as const;
// `text` is typed text only; chips go in `segments`.
const draft = ({ text, ...patch }: Partial<DockedDraft> & { text?: string }): DockedDraft => ({ ...EMPTY_DRAFT, ...(text === undefined ? {} : { segments: textSegments(text) }), ...patch });
const payment: Anchor = { frame: { id: "payment", title: "Payment" } };
const file = (patch: Partial<AttachmentDraft>): AttachmentDraft => ({ key: "k", id: "id", name: "notes.md", kind: "file", pasted: false, status: "ready", ...patch });
const input = (patch: Partial<DockedInput>): DockedInput => ({ skills: [], mode: EXISTING, project: "doan-design", auth: READY, provider: "claude", draft: draft({ text: "Make it lighter" }), turn: "idle", sending: false, ...patch });

describe("draftKey", () => {
  test("keeps drafts per conversation, and a new conversation's draft per root", () => {
    expect(draftKey(EXISTING)).toBe("conversation:c1");
    expect(draftKey({ kind: "new", root: "/code/doan" })).toBe("root:/code/doan");
    expect(draftKey({ kind: "new", root: "/code/doan" })).not.toBe(draftKey({ kind: "new", root: "/code/acme" }));
  });
  test("a canvas panel's new conversation keeps its draft per canvas of a root", () => {
    const billing = { path: ".doan/canvases/billing.html", id: "billing" };
    const canvasNew = draftKey({ kind: "new", root: "/code/doan", canvas: billing });
    expect(canvasNew).not.toBe(draftKey({ kind: "new", root: "/code/doan" }));
    expect(canvasNew).not.toBe(draftKey({ kind: "new", root: "/code/acme", canvas: billing }));
    expect(canvasNew).not.toBe(draftKey({ kind: "new", root: "/code/doan", canvas: { path: ".doan/canvases/home.html", id: "home" } }));
    // A moved canvas keeps its id and its draft.
    expect(draftKey({ kind: "new", root: "/code/doan", canvas: { ...billing, path: ".doan/canvases/pay/billing.html" } })).toBe(canvasNew);
    // Without an id, the path; an id and a path that read alike stay apart.
    expect(draftKey({ kind: "new", root: "/code/doan", canvas: { path: "billing" } })).not.toBe(draftKey({ kind: "new", root: "/code/doan", canvas: { path: "x", id: "billing" } }));
  });
});

// A conversation that can't continue: a retired provider's, or one that ran on the person's own setup.
describe("readOnlyNotice", () => {
  test("a legacy external conversation reads with its provider's mark, a Cursor one with Cursor's, a Doan one not at all", () => {
    expect(readOnlyNotice(existingMode("c", "claude", "legacy-external"))).toEqual({ text: LEGACY_EXTERNAL_NOTICE, provider: "claude" });
    expect(readOnlyNotice(existingMode("c", "codex", "legacy-external"))).toEqual({ text: LEGACY_EXTERNAL_NOTICE, provider: "codex" });
    expect(readOnlyNotice(existingMode("c", "cursor", "doan"))).toEqual({ text: "Cursor was replaced by Grok Build, so this conversation can’t continue.", provider: "cursor" });
    expect(readOnlyNotice(existingMode("c", "claude", "doan"))).toBeNull();
    expect(readOnlyNotice({ kind: "new", root: "/r" })).toBeNull();
  });
  test("keeps the confirmed copy, whose first sentence describes the tools it turns off", () => {
    expect(LEGACY_EXTERNAL_NOTICE).toBe("This conversation ran with your own Claude Code or Codex setup, which Doan no longer uses, so it can’t continue. Start a new conversation to keep working.");
    expect(readOnlyDescription({ text: LEGACY_EXTERNAL_NOTICE })).toBe("This conversation ran with your own Claude Code or Codex setup, which Doan no longer uses, so it can’t continue.");
    expect(readOnlyDescription({ text: "Cursor was replaced by Grok Build, so this conversation can’t continue." })).toBe("Cursor was replaced by Grok Build, so this conversation can’t continue.");
  });
  test("a Doan conversation's mode carries no owner, so its draft key and every rule stay as they were", () => {
    expect(existingMode("c", "claude", "doan")).toEqual({ kind: "existing", conversationId: "c", provider: "claude" });
    expect(existingMode("c", "claude", undefined)).toEqual({ kind: "existing", conversationId: "c", provider: "claude" });
    expect(draftKey(existingMode("c", "claude", "legacy-external"))).toBe("conversation:c");
  });
});

describe("dockedAvailability", () => {
  test("a legacy external conversation holds Send with its notice, whatever the draft or the account", () => {
    expect(dockedAvailability(input({ mode: existingMode("c1", "claude", "legacy-external") }))).toEqual({ enabled: false, reason: { text: LEGACY_EXTERNAL_NOTICE } });
    expect(dockedAvailability(input({ mode: existingMode("c1", "codex", "legacy-external"), auth: auth() }))).toEqual({ enabled: false, reason: { text: LEGACY_EXTERNAL_NOTICE } });
  });
  test("an existing conversation needs its provider's Doan account", () => {
    expect(dockedAvailability(input({ mode: { kind: "existing", conversationId: "c", provider: "codex" }, auth: auth() })).enabled).toBe(false);
  });
  // A problem project's open Overview keeps its thread readable and Send says why, as Home does.
  test("an unavailable project holds Send with its reason before anything else", () => {
    const text = "doan-design isn’t available. Fix it from its menu in the sidebar.";
    expect(dockedAvailability(input({ unavailable: text }))).toEqual({ enabled: false, reason: { text } });
    expect(dockedAvailability(input({ unavailable: text, draft: EMPTY_DRAFT, auth: auth() }))).toEqual({ enabled: false, reason: { text } });
  });
  test("a ready draft sends with no line", () => {
    expect(dockedAvailability(input({}))).toEqual({ enabled: true, reason: null });
  });
  test("an empty field shows no line and does not send", () => {
    expect(dockedAvailability(input({ draft: EMPTY_DRAFT }))).toEqual({ enabled: false, reason: null });
  });
  test("while a send is pending there is no line", () => {
    expect(dockedAvailability(input({ sending: true }))).toEqual({ enabled: false, reason: null });
  });
  test("Home's draft reasons: length, anchor markers, checking and a moved file (as an alert)", () => {
    expect(dockedAvailability(input({ draft: draft({ text: "x".repeat(32769) }) })).reason).toEqual({ text: "Shorten the message to send it." });
    expect(dockedAvailability(input({ draft: draft({ text: "Use {{1}} here" }) })).reason).toEqual({ text: "Remove {{ and }} from the message to send it." });
    expect(dockedAvailability(input({ draft: draft({ attachments: [file({ status: "checking" })] }) })).reason).toEqual({ text: "Checking attachments" });
    expect(dockedAvailability(input({ draft: draft({ attachments: [file({ status: "missing" })] }) })).reason).toEqual({ text: "notes.md was moved or deleted. Remove it, or attach it again.", alert: true });
  });
  test("a typed {{1}} is refused even with a chip in the draft; the chip's own marker is not (BT handoff)", () => {
    const chip = { kind: "chip" as const, anchor: payment };
    expect(dockedAvailability(input({ draft: draft({ segments: [{ kind: "text", text: "Use {{1}} near " }, chip] }) })).reason).toEqual({ text: "Remove {{ and }} from the message to send it." });
    expect(dockedAvailability(input({ draft: draft({ segments: [{ kind: "text", text: "Move " }, chip] }) }))).toEqual({ enabled: true, reason: null });
    expect(dockedAvailability(input({ draft: draft({ segments: [chip] }) }))).toEqual({ enabled: true, reason: null });
    expect(dockedAvailability(input({ draft: draft({ text: "   " }) }))).toEqual({ enabled: false, reason: null });
  });
  test("while this conversation runs, text queues with no line", () => {
    expect(dockedAvailability(input({ turn: "running" }))).toEqual({ enabled: true, reason: null });
  });
  // The agent reads a queued or sent-now message only after the answer, so nothing goes out while a request waits.
  test("while a question or permission request waits, Send is unavailable and its tooltip names the request", () => {
    expect(dockedAvailability(input({ turn: "waiting", asks: "question" }))).toEqual({ enabled: false, reason: { text: "Answer the question first", tipOnly: true } });
    expect(dockedAvailability(input({ turn: "waiting", asks: "permission" }))).toEqual({ enabled: false, reason: { text: "Answer the permission request first", tipOnly: true } });
    expect(dockedAvailability(input({ turn: "waiting", asks: "question", draft: EMPTY_DRAFT }))).toEqual({ enabled: false, reason: { text: "Answer the question first", tipOnly: true } });
    // The list can tell of the wait before its event arrives; the permission wording stands in until then.
    expect(dockedAvailability(input({ turn: "waiting" }))).toEqual({ enabled: false, reason: { text: "Answer the permission request first", tipOnly: true } });
    // A draft problem is still the draft's own line once the wait ends; during it the wait comes first.
    expect(dockedAvailability(input({ turn: "waiting", asks: "question", draft: draft({ text: "x".repeat(32769) }) })).reason).toEqual({ text: "Answer the question first", tipOnly: true });
  });
  // While main still works on an ended turn (holding), text queues.
  test("while this conversation holds after its turn, text queues", () => {
    expect(dockedAvailability(input({ turn: "holding" }))).toEqual({ enabled: true, reason: null });
    expect(dockedAvailability(input({ turn: "holding", draft: EMPTY_DRAFT }))).toEqual({ enabled: false, reason: null });
  });
  test("a fixed provider that cannot run offers its fix in Settings, not another agent", () => {
    expect(dockedAvailability(input({ auth: auth(status("claude", { expired: true, phase: "reauthRequired" })) })).reason)
      .toEqual({ text: "Claude Code’s sign-in expired.", action: { label: "Sign in again", target: { section: "agents", provider: "claude" } } });
    expect(dockedAvailability(input({ auth: auth(status("claude", {}, { ...FACTS, version: "unsupported" })) })).reason)
      .toEqual({ text: "Claude Code needs an update.", action: { label: "Update", target: { section: "agents", provider: "claude" } } });
    expect(dockedAvailability(input({ auth: auth(status("codex")) })).reason)
      .toEqual({ text: "Claude Code isn’t connected.", action: { label: "Open Agents settings", target: { section: "agents", provider: "claude" } } });
  });
  test("an existing Codex conversation keeps its Update recovery for an incompatible version", () => {
    const incompatible = auth(status("codex", {}, { ...FACTS, version: "incompatible" }));
    expect(dockedAvailability(input({ mode: { ...EXISTING, provider: "codex" }, auth: incompatible })))
      .toEqual({ enabled: false, reason: { text: "Codex needs an update.", action: { label: "Update", target: { section: "agents", provider: "codex" } } } });
  });
  test("new-conversation mode uses Home's agent reasons", () => {
    const fresh = { kind: "new", root: "/r" } as const;
    expect(dockedAvailability(input({ mode: fresh, provider: null })).reason).toEqual({ text: "No agent is ready to run.", tipOnly: true });
    expect(dockedAvailability(input({ mode: fresh, auth: auth(status("claude", { expired: true, phase: "reauthRequired" })) })).reason)
      .toEqual({ text: "Claude Code can’t run right now. Choose another agent." });
  });
});

describe("dockedMessage", () => {
  test("chips become numbered markers after the preset line; anchors go beside the text", () => {
    const preset = { id: "critique", title: "Critique the design", description: "", scope: "" };
    const segments = [{ kind: "text" as const, text: "Look at " }, { kind: "chip" as const, anchor: payment }];
    expect(dockedMessage(draft({ segments }))).toEqual({ text: "Look at {{1}}", anchors: [payment] });
    expect(dockedMessage(draft({ segments, preset }))).toEqual({ text: "Use the Doan design preset `critique` (Critique the design).\n\nLook at {{1}}", anchors: [payment] });
    expect(dockedMessage(EMPTY_DRAFT)).toEqual({ text: "", anchors: [] });
  });
});

describe("dockedRefusal", () => {
  // Project conversations run side by side, so main refuses none for another conversation of the project.
  test("a conversation's busy is a notice", () => {
    expect(dockedRefusal("busy", EXISTING, "claude", "doan-design")).toEqual({ kind: "notice", text: "Claude Code is finishing a previous run. Try again in a moment." });
  });
  test("canvas_not_found replaces the composer with the canvas-gone line", () => {
    expect(dockedRefusal("canvas_not_found", EXISTING, "claude", "doan-design")).toEqual({ kind: "gone" });
    expect(canvasGoneText("doan-design")).toBe("This conversation’s canvas is no longer in doan-design, so it can’t continue.");
  });
  test("a start uses Home's start copy; a send has its own", () => {
    expect(dockedRefusal("rate_limited", { kind: "new", root: "/r" }, "codex", "doan-design")).toEqual({ kind: "notice", text: "Codex reached a usage limit. Send again after it resets." });
    expect(dockedRefusal("busy", EXISTING, "claude", "doan-design")).toEqual({ kind: "notice", text: "Claude Code is finishing a previous run. Try again in a moment." });
    expect(dockedRefusal("rate_limited", EXISTING, "claude", "doan-design")).toEqual({ kind: "notice", text: "Claude Code reached a usage limit. Send again after it resets." });
    expect(dockedRefusal("bad_request", EXISTING, "claude", "doan-design")).toEqual({ kind: "notice", text: "Couldn’t send your message. Try again." });
    expect(dockedRefusal("session_in_use", EXISTING, "claude", "doan-design")).toEqual({ kind: "notice", text: "Claude Code is still using this session. Try again when it finishes." });
    // The code alone does not tell an expired sign-in from none.
    expect(dockedRefusal("not_logged_in", EXISTING, "claude", "doan-design")).toEqual({ kind: "notice", text: "Sign in to Claude Code in Settings > Agents, then send again." });
  });
  test("a Grok Build or Copilot send refused on its usage limit says to send again after it resets", () => {
    expect(dockedRefusal("rate_limited", { ...EXISTING, provider: "grok" }, "grok", "doan-design")).toEqual({ kind: "notice", text: "Grok Build reached a usage limit. Send again after it resets." });
    expect(dockedRefusal("rate_limited", { kind: "new", root: "/r" }, "grok", "doan-design")).toEqual({ kind: "notice", text: "Grok Build reached a usage limit. Send again after it resets." });
    expect(dockedRefusal("rate_limited", { ...EXISTING, provider: "copilot" }, "copilot", "doan-design")).toEqual({ kind: "notice", text: "GitHub Copilot reached a usage limit. Send again after it resets." });
  });
  test("a conversation of another account or an earlier sign-in says so and offers a new conversation, not Retry", () => {
    const other = "This conversation’s session belongs to another Claude Code account, so it can’t continue here. To continue it, sign out, then sign in to that account in Settings > Agents.";
    const earlier = "This conversation’s session belongs to an earlier Codex sign-in, so it can’t continue here.";
    for (const mode of [EXISTING]) {
      expect(dockedRefusal("account_changed", mode, "claude", "doan-design")).toEqual({ kind: "notice", text: other, startNew: true });
      expect(dockedRefusal("sign_in_changed", mode, "codex", "doan-design")).toEqual({ kind: "notice", text: earlier, startNew: true });
    }
  });
  // An old session (an Antigravity conversation from the former server) or a stored session a below-minimum CLI cannot
  // open: sending again gives the same refusal, so the notice offers a new conversation instead of a retry.
  test("a conversation whose session isn't available says it can't continue and offers a new conversation", () => {
    const text = "This conversation’s session isn’t available, so it can’t continue here.";
    expect(dockedRefusal("session_unavailable", { ...EXISTING, provider: "antigravity" }, "antigravity", "doan-design")).toEqual({ kind: "notice", text, startNew: true });
    expect(dockedRefusal("session_unavailable", EXISTING, "claude", "doan-design")).toEqual({ kind: "notice", text, startNew: true });
  });
  test("a conversation of another organization of a Claude Code account says so and offers a new conversation, not Retry", () => {
    const text = "This conversation’s session belongs to another organization of your Claude Code account, so it can’t continue here. To continue it, sign in to the organization this conversation started in.";
    for (const mode of [EXISTING]) {
      expect(dockedRefusal("workspace_changed", mode, "claude", "doan-design")).toEqual({ kind: "notice", text, startNew: true });
    }
  });
  // Sending again gets the same refusal until the queue empties or the key is removed, so neither says "Try again."
  test("a full queue and a project's own API key each get their own line, without Try again", () => {
    expect(dockedRefusal("queue_limit", EXISTING, "claude", "doan-design")).toEqual({ kind: "notice", text: "Too much is already queued. Remove a queued message, or wait for the queue to go out, then send again." });
    expect(dockedRefusal("credential_override", EXISTING, "claude", "doan-design")).toEqual({ kind: "notice", text: "Claude Code refused to run: this project’s Claude settings supply their own API key. Remove it, then send again." });
  });
  test("a refusal that sending again would repeat says what to do instead of Try again", () => {
    const refused = (code: string) => dockedRefusal(code, EXISTING, "claude", "doan-design");
    expect(refused("cli_missing")).toEqual({ kind: "notice", text: "Claude Code isn’t installed on this Mac. Install it in Settings > Agents, then send again." });
    expect(refused("runtime_unsupported")).toEqual({ kind: "notice", text: "Doan doesn’t support this version of Claude Code. Update it, then send again." });
  });
  test("a conversation with no session reads and offers what an unavailable one does", () => {
    expect(dockedRefusal("no_session", EXISTING, "claude", "doan-design")).toEqual({ kind: "notice", text: "This conversation’s session isn’t available, so it can’t continue here.", startNew: true });
  });
  // A failed download usually passes on a later try.
  test("a failed download asks to check the connection and try again", () => {
    expect(dockedRefusal("cli_install_failed", EXISTING, "claude", "doan-design")).toEqual({ kind: "notice", text: "Doan couldn’t download what Claude Code needs. Check the connection and try again." });
  });
  // A code main adds to its list fails here until it has a line of its own or is added below.
  test("main's refusal codes either have their own line or are named as ones the fallback may meet", () => {
    // These can pass on a later try, are worded by the host before this rule, or do not answer a send.
    const fallback = ["bad_request", "command_mode_stale", "project_not_open", "no_agent", "process_exited", "unknown", "not_found", "stale", "not_running"];
    const generic = CONVERSATION_ERRORS.filter(code => {
      const refusal = dockedRefusal(code, EXISTING, "claude", "doan-design");
      return refusal.kind === "notice" && refusal.text === "Couldn’t send your message. Try again.";
    });
    expect([...generic].sort()).toEqual([...fallback].sort());
  });
  test("a refused start offers Retry exactly where Home does", () => {
    const start = { kind: "new", root: "/r" } as const;
    for (const code of ["process_exited", "busy", "session_unavailable", "session_in_use", "runtime_unsupported", "cli_install_failed", "unknown"]) {
      expect(dockedRefusal(code, start, "claude", "doan-design")).toMatchObject({ kind: "notice", retry: true });
    }
    for (const code of ["not_logged_in", "cli_missing", "rate_limited", "credential_override", "no_agent"]) {
      expect(dockedRefusal(code, start, "claude", "doan-design")).not.toHaveProperty("retry");
    }
    expect(dockedRefusal("busy", EXISTING, "claude", "doan-design")).not.toHaveProperty("retry");
  });
});

describe("dockedPicker", () => {
  const view: ModelPickerView = {
    trigger: { provider: "claude", label: "Opus 5.5", ariaLabel: "Agent: Claude Code, model Opus 5.5", placeholder: false, isDefault: false },
    groups: [
      { provider: "claude", name: "Claude Code", selectable: true, cause: null, note: null, read: false, rows: [] },
      { provider: "codex", name: "Codex", selectable: true, cause: null, note: null, read: false, rows: [] },
    ],
    effort: null,
  };
  test("an existing conversation lists only its provider and names the model with the provider", () => {
    const picked = dockedPicker(view, EXISTING);
    expect(picked.trigger).toEqual({ provider: "claude", label: "Opus 5.5", ariaLabel: "Model: Opus 5.5 (Claude Code)", placeholder: false, isDefault: false });
    expect(picked.groups.map(group => group.provider)).toEqual(["claude"]);
  });
  test("the default row's name ends with default; with no model the trigger names its drawer", () => {
    const shown = dockedPicker({ ...view, trigger: { ...view.trigger, ariaLabel: "Agent: Claude Code, model Opus 5.5, default", isDefault: true } }, EXISTING);
    expect(shown.trigger).toEqual({ provider: "claude", label: "Opus 5.5", ariaLabel: "Model: Opus 5.5, default (Claude Code)", placeholder: false, isDefault: true });
    const none = dockedPicker({ ...view, trigger: { provider: "claude", label: "Model", ariaLabel: "Agent: Claude Code, model not chosen", placeholder: true, isDefault: false } }, EXISTING);
    expect(none.trigger).toEqual({ provider: "claude", label: "Model", ariaLabel: "Model: not chosen (Claude Code)", placeholder: true, isDefault: false });
    // Another provider's trigger never shows on a conversation that keeps its own.
    const other = dockedPicker({ ...view, trigger: { provider: "codex", label: "GPT-6-Luna", ariaLabel: "Agent: Codex, model GPT-6-Luna, default", placeholder: false, isDefault: true } }, EXISTING);
    expect(other.trigger).toEqual({ provider: "claude", label: "Model", ariaLabel: "Model: not chosen (Claude Code)", placeholder: true, isDefault: false });
  });
  test("new-conversation mode keeps Home's picker", () => {
    expect(dockedPicker(view, { kind: "new", root: "/r" })).toBe(view);
  });
});

// One rule decides the drawn text and whether the suggestion shows, so the →-key check
// can never disagree with what the field shows.
describe("composerPlaceholder", () => {
  const preset: PresetSummary = { id: "polish", title: "Polish", description: "Final pass", scope: "canvas" };
  const SUGGESTION = "Make the header lighter";
  const placeholder = (patch: Partial<PlaceholderInput>) => composerPlaceholder({ readOnly: false, preset: null, empty: true, mode: "existing", text: "Reply, / for presets", suggestion: SUGGESTION, ...patch });
  test("an empty field of an existing conversation shows the suggestion in the placeholder's place", () => {
    expect(placeholder({})).toEqual({ text: SUGGESTION, suggestion: SUGGESTION });
  });
  test("read-only, then a preset, win over the suggestion, which wins over the host's own text", () => {
    expect(placeholder({ readOnly: true })).toEqual({ text: "Reply, / for presets", suggestion: null });
    expect(placeholder({ readOnly: true, preset })).toEqual({ text: presetPlaceholder(preset), suggestion: null });
    expect(placeholder({ preset })).toEqual({ text: presetPlaceholder(preset), suggestion: null });
    expect(placeholder({ suggestion: null })).toEqual({ text: "Reply, / for presets", suggestion: null });
    expect(placeholder({ suggestion: undefined })).toEqual({ text: "Reply, / for presets", suggestion: null });
  });
  test("a field holding text or a chip shows no suggestion; attachments alone keep it (the field is still empty)", () => {
    expect(placeholder({ empty: false })).toEqual({ text: "Reply, / for presets", suggestion: null });
    // A preset stands in for the text only while the field is empty.
    expect(placeholder({ empty: false, preset })).toEqual({ text: "Reply, / for presets", suggestion: null });
  });
  test("only an existing conversation shows one; the hosts' own texts pass through unchanged", () => {
    expect(placeholder({ mode: "new", text: "Ask or describe what to design, / for presets" })).toEqual({ text: "Ask or describe what to design, / for presets", suggestion: null });
    expect(placeholder({ mode: "new", text: "Ask, / for presets" })).toEqual({ text: "Ask, / for presets", suggestion: null });
    expect(placeholder({ suggestion: "" })).toEqual({ text: "Reply, / for presets", suggestion: null });
  });
});

describe("composerTurn", () => {
  let seq = 0;
  const ev = (payload: Record<string, unknown>, turnId = "t1"): ConversationEvent => ({ v: 1, conversationId: "c1", seq: ++seq, turnId, at: "2026-11-09T00:00:00Z", ...payload } as ConversationEvent);
  const opened = () => { seq = 0; return [ev({ type: "user.message", text: "Draw it", anchors: [] }), ev({ type: "turn.started" })]; };
  const summary = (patch: Partial<ConversationSummary>) => ({ phase: "ended", working: false, ...patch } as ConversationSummary);
  const ends = [{ type: "turn.done" }, { type: "turn.failed", code: "unknown" }, { type: "interrupted", reason: "user" }];

  test("a terminal while main still works on the conversation holds; once it does not, idle", () => {
    for (const end of ends) {
      const events = [...opened(), ev(end)];
      expect(composerTurn(events, summary({ working: true }), true)).toBe("holding");
      expect(composerTurn(events, summary({ working: false }), true)).toBe("idle");
      expect(composerTurn(events, summary({ working: true }), false)).toBe("holding");
    }
  });
  test("the events' end wins over a list that still says the turn runs or waits", () => {
    const events = [...opened(), ev({ type: "turn.done" })];
    expect(composerTurn(events, summary({ phase: "running", working: true }), true)).toBe("holding");
    expect(composerTurn(events, summary({ phase: "waiting", working: true }), true)).toBe("holding");
    expect(composerTurn(events, summary({ phase: "running", working: false }), true)).toBe("idle");
  });
  test("a permission or question waits; a started or working turn that main holds runs", () => {
    const options = [{ id: "a", label: "Allow once", kind: "allow" }];
    expect(composerTurn([...opened(), ev({ type: "permission.request", requestId: "r1", tool: "Bash", summary: "Run", options })], summary({ working: true }), true)).toBe("waiting");
    expect(composerTurn([...opened(), ev({ type: "question.request", requestId: "q1", questions: [{ id: "0", header: "", question: "Which?", options: [{ label: "A" }], multiSelect: false, other: false }] })], summary({ working: true }), true)).toBe("waiting");
    expect(composerTurn(opened(), summary({ working: true }), true)).toBe("running");
    expect(composerTurn([...opened(), ev({ type: "activity", kind: "read", path: "a.ts", summary: "a.ts" })], summary({}), true)).toBe("running");
  });
  test("waitingAsk names the request the answer popover shows first, and none once nothing waits", () => {
    const options = [{ id: "a", label: "Allow once", kind: "allow" }];
    const permission = ev({ type: "permission.request", requestId: "r1", tool: "Bash", summary: "Run", options });
    const question = (id: string) => ev({ type: "question.request", requestId: id, questions: [{ id: "0", header: "", question: "Which?", options: [{ label: "A" }], multiSelect: false, other: false }] });
    expect(waitingAsk([...opened(), permission])).toBe("permission");
    expect(waitingAsk([...opened(), question("q1")])).toBe("question");
    // Oldest open first, as the popover shows them.
    const events = [...opened(), question("q1")];
    expect(waitingAsk([...events, ev({ type: "permission.request", requestId: "r2", tool: "Bash", summary: "Run", options })])).toBe("question");
    expect(waitingAsk(opened())).toBeNull();
    expect(waitingAsk([...opened(), permission, ev({ type: "turn.done" })])).toBeNull();
    expect(waitingAsk(null)).toBeNull();
    expect(waitingAsk([])).toBeNull();
  });
  test("with composerAction: a held turn is a disabled Send, Queue with text, Stop while queue rows wait or go out", () => {
    const events = [...opened(), ev({ type: "turn.done" })];
    const held = composerTurn(events, summary({ working: true, queued: 1 }), true);
    expect(composerAction(held, "", 0)).toBe("send");
    expect(dockedAvailability(input({ turn: held, draft: EMPTY_DRAFT })).enabled).toBe(false);
    expect(composerAction(held, "Also the caption", 0)).toBe("queue");
    expect(composerAction(held, "", 1)).toBe("stop");
    // Main sends the queue (its list counts no row once all are sending); the rows stay drawn until a read shows them sent.
    expect(composerAction(composerTurn(events, summary({ working: true, queued: 0 }), true), "", 1)).toBe("stop");
    expect(composerAction(composerTurn(opened(), summary({ working: true }), true), "", 0)).toBe("stop");
  });
  test("without events, or with a turn main does not hold: the list's phase and work flag, as before", () => {
    expect(composerTurn(null, summary({ phase: "waiting", working: true }), false)).toBe("waiting");
    expect(composerTurn([], summary({ phase: "running", working: true }), false)).toBe("running");
    expect(composerTurn(null, summary({ working: true }), false)).toBe("running");
    expect(composerTurn(null, summary({}), false)).toBe("idle");
    expect(composerTurn(null, undefined, false)).toBe("idle");
    expect(composerTurn(opened(), summary({ working: true }), false)).toBe("running");
    expect(composerTurn(opened(), summary({}), false)).toBe("idle");
  });
});

describe("at the usage limit", () => {
  test("a refused start names the reset time when main gave one", () => {
    expect(dockedRefusal("rate_limited", { kind: "new", root: "/r" }, "codex", "doan-design", "at 3:00\u202fPM"))
      .toEqual({ kind: "notice", text: "Codex reached a usage limit. Send again after it resets at 3:00\u202fPM." });
  });
});
