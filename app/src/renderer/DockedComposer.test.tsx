import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import type { AuthSnapshot } from "../main/agentAuth/ipc";
import { authStatus } from "../main/agentAuth/state";
import type { AuthState, Provider } from "../main/agentAuth/types";
import { textSegments } from "./anchorField";
import { TooltipProvider } from "./components/ui/tooltip";
import { DockedComposer, type DockedComposerProps } from "./DockedComposer";
import { draftKey, EMPTY_DRAFT, type DockedDraft } from "./dockedRules";
import type { ModelPickerView } from "./homeComposer";
import { permissionPickerView } from "./permissionPicker";

// Static markup with mocked handlers (ARCHITECTURE §7 'Home tests without a DOM'). Real focus and IME across a shape
// change are left to /runtime-test.

function status(provider: Provider) {
  const state: AuthState = { provider, generation: 1, verified: true, expired: false, connection: { provider, connectionId: "c", profile: provider, account: { id: "a", workspace: "org", email: "ada@example.com" } }, attempt: null, error: null, phase: "connected" };
  return authStatus(state, { cli: "found", version: "supported", tools: "ready" }, 1);
}
const AUTH: AuthSnapshot = { revision: 1, providers: [status("claude"), status("codex")] };
const PICKER: ModelPickerView = {
  trigger: { provider: "claude", label: "Opus 5.5", ariaLabel: "Agent: Claude Code, model Opus 5.5", placeholder: false, isDefault: false },
  groups: [{ provider: "claude", name: "Claude Code", selectable: true, cause: null, note: null, read: false, rows: [] }],
  effort: { label: "High", ariaLabel: "Effort: High", placeholder: false, menuLabel: "Effort for Opus 5.5", title: "Effort · Opus 5.5", unset: { label: "Default", description: "Set by Claude Code", selected: false }, options: [], fast: null },
};
const MODE = { kind: "existing", conversationId: "c1", provider: "claude" } as const;
const ok = async () => ({ ok: true as const });
// `text` is typed text only; the field draws no children in static markup (ChipField draws them once mounted).
function render(patch: Partial<DockedComposerProps> = {}, { text, ...draft }: Partial<DockedDraft> & { text?: string } = {}) {
  const props: DockedComposerProps = {
    skills: [], onSkillsWanted: () => {},
    mode: MODE, project: "doan-design", homeDirectory: "/Users/ada", placeholder: "Reply, / for presets",
    drafts: new Map([[draftKey(patch.mode ?? MODE), { ...EMPTY_DRAFT, ...(text === undefined ? {} : { segments: textSegments(text) }), ...draft }]]), onDrafts: () => {},
    auth: AUTH, picker: PICKER, provider: "claude", effort: "high",
    onPickerOpen: () => {}, onPickModel: () => {}, onPickEffort: () => {}, onPickFast: () => {}, onSettings: () => {},
    presets: undefined, suggested: [], onPresetsOpen: () => {}, onPresetsRetry: async () => false,
    thumbnails: {}, onPastedText: async () => false, onAttach: () => {}, onFiles: () => {}, onAttachmentRemoved: () => {},
    turn: "idle", canvasGone: false, queued: [],
    onSend: ok, onQueue: ok, onStop: () => {}, onRemoveQueued: async () => true,
    ...patch,
  };
  return renderToStaticMarkup(<TooltipProvider><DockedComposer {...props} /></TooltipProvider>);
}

test("both shapes draw the same field at the same place; only data-shape differs", () => {
  const text = "Keep the settings groups but move Notifications above Agents";
  const capsule = render({}, { text, shape: "capsule" }), box = render({}, { text, shape: "box" });
  expect(capsule).toContain('data-shape="capsule"');
  expect(box).toBe(capsule.replace('data-shape="capsule"', 'data-shape="box"'));
  // DOM order: field, Presets, Send in the card, then Attach, the model and effort in the tray.
  const order = ["composer-input", 'aria-label="Design presets"', 'aria-label="Send"', 'aria-label="Attach files or folders"', "composer-agent", "composer-effort"].map(part => capsule.indexOf(part));
  expect(order.every(at => at >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
});

test("an existing conversation names its model with the fixed provider, on xs buttons", () => {
  const html = render();
  expect(html).toMatch(/class="composer-agent doan-button" data-ui-size="xs" data-ui-variant="trigger" aria-label="Model: Opus 5.5 \(Claude Code\)"/);
  expect(html).toMatch(/class="composer-effort doan-button" data-ui-size="xs"/);
  expect(html).toContain('aria-placeholder="Reply, / for presets"');
  expect(html).toContain('class="composer-input doan-scroll" aria-label="Message" tabindex="0" contentEditable="true"');
});

test("new-conversation mode keeps Home's agent label", () => {
  const html = render({ mode: { kind: "new", root: "/code/doan" }, placeholder: "Ask about doan-design, / for presets" });
  expect(html).toContain('aria-label="Agent: Claude Code, model Opus 5.5"');
  expect(html).toContain('placeholder="Ask about doan-design, / for presets"');
});

test("while the turn runs, Send's place is Stop on an empty field and Queue with text", () => {
  const stop = render({ turn: "running" });
  expect(stop).toMatch(/class="composer-send doan-icon-button composer-stop" data-ui-variant="accent" aria-label="Stop"/);
  expect(stop).not.toMatch(/aria-label="Stop"[^>]*disabled/);
  const queue = render({ turn: "running", queued: [{ id: "q1", text: "Also make the caption shorter" }] }, { text: "Use the shorter label" });
  expect(queue).toMatch(/class="composer-send doan-icon-button" data-ui-variant="accent" aria-label="Queue"/);
  // Queued messages sit above the card in the order sent; without Send now offered a row has Remove only, described
  // by its text.
  expect(queue).toMatch(/<div class="queue" role="list" aria-label="Queued messages"><div class="queue-entry" role="listitem"><div class="queue-item">.*<span class="queue-text" id="([^"]+)">Also make the caption shorter<\/span><button type="button" class="chip-remove doan-icon-button" data-ui-size="xs" aria-label="Remove queued message" aria-describedby="\1"[^>]*>/);
  expect(queue.indexOf('class="queue"')).toBeLessThan(queue.indexOf("composer-card"));
  // The row's icon reads as a message not sent yet, not a clock.
  expect(queue).toMatch(/<div class="queue-item"><svg[^>]*class="lucide lucide-message-square-dashed[^"]*" aria-hidden="true"/);
  expect(queue).not.toContain("lucide-clock");
  // Queued messages do not change the slot: an empty field still offers Stop.
  expect(render({ turn: "running", queued: [{ id: "q1", text: "x" }] })).toContain('aria-label="Stop"');
});

// The agent reads a queued or sent-now message only after the answer (PRODUCT §5 item 1 'Send now').
const WAITING = { turn: "waiting", sendNow: true, onSendQueuedNow: async () => {}, queued: [{ id: "q1", text: "Also the caption" }] } as const;
test.each([["question", "Answer the question first"], ["permission", "Answer the permission request first"]] as const)("while a %s waits, the slot is Stop with text in the field, and every row's Send now is unavailable with the reason as tooltip and description", (asks, reason) => {
  const html = render({ ...WAITING, asks }, { text: "Use the shorter label" });
  // Nothing can be sent or queued now, so the slot stops the turn; the answer popover has no Stop of its own.
  expect(html).toMatch(/class="composer-send doan-icon-button composer-stop" data-ui-variant="accent" aria-label="Stop"/);
  expect(html).not.toMatch(/aria-label="Stop"[^>]*(disabled|aria-disabled)/);
  expect(html).not.toContain('aria-label="Queue"');
  const send = /<button type="button"[^>]*class="doan-button queue-send"[^>]*>Send now<\/button>/.exec(html)?.[0] ?? "";
  expect(send).toContain('aria-disabled="true"');
  expect(send).toContain('data-disabled=""');
  const ids = /aria-describedby="([^"]+)"/.exec(send)?.[1]?.split(" ") ?? [];
  const described = ids.map(id => new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(html)?.[1]);
  expect(described).toContain(reason);
  expect(described).toContain("Also the caption");
  // No line under the card, and no Control+Enter while nothing can be sent now.
  expect(html).not.toContain("composer-reason");
  expect(html).not.toContain("Answer or stop the request above.");
  expect(html).not.toContain("aria-keyshortcuts");
});

test("while a request waits, an empty field still offers Stop", () => {
  const html = render({ ...WAITING, asks: "question" });
  expect(html).toMatch(/class="composer-send doan-icon-button composer-stop" data-ui-variant="accent" aria-label="Stop"/);
  expect(html).not.toMatch(/aria-label="Stop"[^>]*(disabled|aria-disabled)/);
});

// Background work a done turn left running: the slot names what it stops (composerRules slotStop).
describe("background work left running", () => {
  const background = (stopping = false) => ({ background: { turnId: "t1", stopping }, onStopBackground: () => {} });
  test("an empty field: Stop background work, as its name and tooltip, pressable", () => {
    const html = render(background());
    expect(html).toMatch(/<button type="button" class="composer-send doan-icon-button composer-stop" data-ui-variant="accent" aria-label="Stop background work"[^>]*>/);
    expect(html).not.toMatch(/aria-label="Stop background work"[^>]*(disabled|aria-busy)/);
  });
  test("with the next message's suggestion as placeholder, the slot is still Stop", () => {
    const html = render({ ...background(), suggestion: "Check the checkout page on mobile" });
    expect(html).toContain("Check the checkout page on mobile");
    expect(html).toContain('aria-label="Stop background work"');
  });
  test("with queued messages the process can't take, the description says they go once the work stops", () => {
    const one = render({ ...background(), queued: [{ id: "q1", text: "Also the caption" }] });
    const described = /aria-label="Stop background work"[^>]*aria-describedby="([^"]+)"[^>]*>.*?<span id="\1" class="sr-only">([^<]+)<\/span><\/button>/.exec(one);
    expect(described?.[2]).toBe("Sends the queued message once the background work stops.");
    const two = render({ ...background(), queued: [{ id: "q1", text: "Also the caption" }, { id: "q2", text: "And the footer" }] });
    expect(two).toContain("Sends the queued messages once the background work stops.");
  });
  test("at the usage limit, queued messages add no description", () => {
    const html = render({ ...background(), queued: [{ id: "q1", text: "Also the caption" }], limitResetsAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect(html).toContain('aria-label="Stop background work"');
    expect(html).not.toContain("once the background work stops");
  });
  test("stopping: a spinner, named so, focusable but not pressable", () => {
    const html = render(background(true));
    const slot = /<button type="button" class="composer-send doan-icon-button composer-stop" data-ui-variant="accent" aria-label="Stopping background work"[^>]*>(.*?)<\/button>/.exec(html);
    expect(slot?.[0]).toContain('aria-disabled="true"');
    expect(slot?.[0]).toContain('data-disabled=""');
    expect(slot?.[0]).not.toMatch(/ disabled=""/);
    expect(slot?.[1]).toContain('<span class="doan-spinner" aria-hidden="true"></span>');
  });
  test("while a turn runs, the slot is the turn's Stop", () => {
    expect(render({ ...background(), turn: "running" })).toMatch(/composer-stop" data-ui-variant="accent" aria-label="Stop"/);
  });
});

test("once nothing waits, Send now and Queue come back with their usual tooltips", () => {
  const html = render({ ...WAITING, turn: "running", asks: null }, { text: "Use the shorter label" });
  expect(html).toMatch(/aria-label="Queue"(?![^>]*aria-disabled)/);
  const send = /<button type="button"[^>]*class="doan-button queue-send"[^>]*>Send now<\/button>/.exec(html)?.[0] ?? "";
  expect(send).not.toContain("aria-disabled");
  expect(html).toContain('aria-keyshortcuts="Control+Enter"');
});

test("a conversation whose canvas is gone shows the line instead of the composer", () => {
  const html = render({ mode: { kind: "existing", conversationId: "c1", provider: "claude" }, canvasGone: true });
  expect(html).not.toContain("composer-input");
  expect(html).toMatch(/<div class="doan-notice" role="status"><svg[^>]*doan-alert-icon[^>]*>.*?<\/svg><span class="grow-text selectable">This conversation’s canvas/);
  expect(html).toContain("This conversation’s canvas is no longer in doan-design, so it can’t continue.");
});

test("an anchor chip in the text makes the box, as an attachment chip does", () => {
  const html = render({}, { segments: [{ kind: "text", text: "Make " }, { kind: "chip", anchor: { frame: { id: "payment", title: "Payment" } } }], shape: "capsule" });
  expect(html).toContain('data-shape="box"');
  expect(render({}, { text: "Make it quieter", shape: "capsule" })).toContain('data-shape="capsule"');
});

test("a chip makes the box and draws the chip row before the field", () => {
  const html = render({}, { attachments: [{ key: "k", id: "a", name: "notes.md", kind: "file", pasted: false, status: "ready", size: 4096 }], shape: "box" });
  expect(html).toContain('data-shape="box"');
  expect(html.indexOf("composer-chips")).toBeLessThan(html.indexOf("composer-input"));
});

// Pick from canvas at the left end of the model row, pressed while the canvas picks; aria-disabled (not disabled) so its
// reason shows as a tooltip.
test("the canvas panel's composer draws Pick from canvas first in the model row", () => {
  const html = render({ pick: { pressed: false, enabled: true, reason: null, onToggle: () => {} } });
  expect(html).toMatch(/<div class="composer-tray"><button type="button" class="doan-icon-button composer-attach" data-ui-size="xs" aria-label="Attach files or folders"[^>]*><svg[^]*?<\/button><button type="button" class="doan-icon-button composer-pick" data-ui-size="xs" aria-label="Pick from canvas" aria-pressed="false"/);
  expect(html.indexOf("composer-pick")).toBeLessThan(html.indexOf("composer-agent"));
  expect(render({ pick: { pressed: true, enabled: true, reason: null, onToggle: () => {} } })).toContain('aria-label="Pick from canvas" aria-pressed="true"');
  const off = render({ pick: { pressed: false, enabled: false, reason: "Pick from canvas isn’t available while the canvas can’t be shown.", onToggle: () => {} } });
  expect(off).toMatch(/aria-label="Pick from canvas" aria-pressed="false" aria-disabled="true"/);
  expect(off).not.toMatch(/composer-pick"[^>]*disabled=""/);
  expect(render()).not.toContain("composer-pick");
});


// Attach sits outside the card, first in the tray: the card keeps only Presets and Send around the field.
test("the card holds no Attach; the tray starts with it at xs", () => {
  const html = render();
  const card = html.slice(html.indexOf("composer-card"), html.indexOf("composer-tray"));
  expect(card).not.toContain("Attach files");
  expect(html).toMatch(/<div class="composer-tray"><button type="button" class="doan-icon-button composer-attach" data-ui-size="xs" aria-label="Attach files or folders"/);
  expect(render({ locked: true, unavailable: "This page isn’t in the list." })).toMatch(/composer-attach" data-ui-size="xs" aria-label="Attach files or folders" disabled=""/);
});

test("docked CSS: no grid area for Attach in the card; the tray's Attach takes the quiet and disabled inks", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).not.toMatch(/grid-template-areas: "[^"]*attach/);
  expect(css).toMatch(/\.docked \.composer-tray :is\(\.composer-attach, \.composer-pick\) \{[^}]*color: var\(--text-subtle\)/);
  expect(css).toMatch(/\.docked \.composer-tray :is\(\.composer-attach, \.composer-pick\):is\(:disabled, \[aria-disabled="true"\]\) \{ color: var\(--text-disabled\); \}/);
});

// Full access: the danger ink on the trigger's own fills, no warning capsule; the menu row's icon matches.
test("permission CSS: Full access is danger ink with no warning fill", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toContain(':is(.doan-button.composer-permission, .doan-button.settings-select)[data-mode="bypass"] { color: var(--text-danger); }');
  expect(css).toContain('.doan-menu .perm-item[data-mode="bypass"] > svg:first-child { color: var(--text-danger); }');
  expect(css).not.toMatch(/\[data-mode="bypass"\][^{]*\{[^}]*(--affordance-warning|--text-warning)/);
});

// Full access from Claude Code's settings: the stored mode stays Ask first, so data-warning carries the same danger ink,
// and the docked tray's standard-ink rule leaves it alone as it leaves stored Full access.
test("permission CSS: a Full access run mode warns as stored Full access does", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toContain('.doan-button.composer-permission[data-warning] { color: var(--text-danger); }');
  expect(css).toContain('.composer-permission[data-warning] .chev { color: currentColor; }');
  expect(css).toContain('.docked .composer-tray :is(.composer-agent, .composer-effort, .composer-permission:not([data-mode="bypass"]):not([data-warning])):not(:disabled) { color: var(--text-standard); }');
  expect(css).not.toMatch(/\[data-warning\][^{]*\{[^}]*(--affordance-warning|--text-warning)/);
});

// A draft that points at 32 places shows the reason line under the composer; removing one place takes it away (Pick from
// canvas, Add and ⌘L stay unavailable meanwhile, App's part).
test("a draft at 32 places shows the limit line under the composer until a chip goes", () => {
  const chips = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: "chip" as const, anchor: { frame: { id: `frame-${i}` } } }));
  const pick = { pressed: false, enabled: false, reason: "A message can point at up to 32 places. Remove one to add another.", onToggle: () => {} };
  const line = '<div class="composer-reason docked-reason" role="status"><span>A message can point at up to 32 places. Remove one to add another.</span></div>';
  expect(render({ pick }, { segments: chips(32) })).toContain(line);
  // The same place twice counts once.
  expect(render({ pick: { ...pick, enabled: true, reason: null } }, { segments: [...chips(31), ...chips(1)] })).not.toContain(line);
  expect(render({ pick: { ...pick, enabled: true, reason: null } }, { segments: chips(31) })).not.toContain(line);
  // Only the canvas panel's composer takes chips from the canvas.
  expect(render({}, { segments: chips(32) })).not.toContain(line);
});

// The picker follows Effort in the tray; each label is a `.label` the width steps hide, and the trigger keeps its tooltip
// and aria-label.
test("the permission picker follows Effort in the tray, at xs, with its mode and a tooltip", () => {
  const html = render({ permission: permissionPickerView("claude", undefined, "plan"), onPickPermission: () => {} });
  expect(html).toMatch(/class="composer-permission doan-button" data-ui-size="xs" data-ui-variant="trigger" data-mode="plan" aria-label="Permission: Plan \(read-only\)"/);
  expect(html).toContain('<span class="label">Plan (read-only)</span>');
  expect(html.indexOf("composer-effort")).toBeLessThan(html.indexOf("composer-permission"));
  expect(html).toMatch(/class="composer-effort doan-button"[^>]*>.*?<span class="label">High<\/span>/);
  expect(render({ permission: null, onPickPermission: () => {} })).not.toContain("composer-permission");
});

// The run-mode trigger names the observed mode in its label, aria-label and tooltip, and carries data-run-mode for its own
// width step; plain Ask first carries neither.
test("a run-mode trigger in the tray names Claude Code's mode and carries data-run-mode", () => {
  const html = render({ permission: permissionPickerView("claude", undefined, "default", "auto"), onPickPermission: () => {} });
  expect(html).toMatch(/class="composer-permission doan-button" data-ui-size="xs" data-ui-variant="trigger" data-mode="default" aria-label="Permission: Ask first, Claude Code settings run Auto mode"[^>]*data-run-mode="auto"/);
  expect(html).toContain('<span class="label">Ask first · Auto</span>');
  expect(html).not.toContain("data-warning");
  const plain = render({ permission: permissionPickerView("claude", undefined, "default"), onPickPermission: () => {} });
  expect(plain).not.toContain("data-run-mode");
  expect(plain).not.toContain("data-warning");
});

test("the docked Effort trigger shows Fast on", () => {
  const picker = { ...PICKER, effort: { ...PICKER.effort!, ariaLabel: "Effort: High, Fast on", fast: { on: true } } };
  expect(render({ picker })).toMatch(/class="composer-effort doan-button" data-ui-size="xs"[^>]*aria-label="Effort: High, Fast on"[^>]*>.*?lucide-zap/);
});

test("a folder chip in the draft shows the folder icon, its name and Folder; a replaced one the warning and Replaced", () => {
  const folder = { key: "f", id: "f", name: "references", kind: "directory" as const, pasted: false, path: "/Users/ada/Projects/Atlas/references" };
  const ready = render({}, { attachments: [{ ...folder, status: "ready" }] });
  expect(ready).toMatch(/<span class="attach-chip"[^>]*><span class="file-icon" aria-hidden="true"><svg[^>]*lucide-folder[^>]*>.*?<\/svg><\/span><span class="attach-text"><b>references<\/b><small>Folder<\/small><\/span><button type="button"[^>]*aria-label="Remove references"/);
  const replaced = render({}, { attachments: [{ ...folder, status: "replaced" }] });
  expect(replaced).toMatch(/<span class="attach-chip problem"[^>]*><span class="file-icon" aria-hidden="true"><svg[^>]*lucide-triangle-alert[^>]*>.*?<\/svg><\/span><span class="attach-text"><b>references<\/b><small>Replaced<\/small>/);
});

// A queued message with a folder shows the first folder's icon and name before its text, +N for the other attachments, and
// the full list in its tooltip and accessible name.
test("a queued message with a folder names it inline, counts the rest and describes every attachment to its buttons", () => {
  const attachments = [
    { name: "brand-guidelines.pdf", size: 1, kind: "file" as const, path: "/Users/ada/Projects/Atlas/brand-guidelines.pdf" },
    { name: "references", kind: "directory" as const, path: "/Users/ada/Projects/Atlas/references" },
  ];
  const rows = render({ turn: "running", sendNow: true, onSendQueuedNow: async () => {}, queued: [{ id: "q1", text: "Use these references for the next design.", message: { attachments } }] });
  expect(rows).toMatch(/<div class="queue-item"><svg[^>]*lucide-message-square-dashed[^>]*>.*?<\/svg><span class="queue-attachment" role="group" id="([^"]+)" aria-label="Attachments: brand-guidelines.pdf — ~\/Projects\/Atlas\/brand-guidelines.pdf; references — ~\/Projects\/Atlas\/references"[^>]*><svg[^>]*lucide-folder[^>]*>.*?<\/svg><span class="name">references<\/span><span class="count">\+1<\/span><\/span><span class="queue-text" id="([^"]+)">Use these references for the next design.<\/span><button type="button" class="doan-button queue-send"[^>]*aria-describedby="\1 \2"[^>]*>Send now<\/button><button type="button" class="chip-remove doan-icon-button"[^>]*aria-describedby="\1 \2"/);
  // A queued message with files only keeps its row as it was.
  const files = render({ turn: "running", queued: [{ id: "q1", text: "x", message: { attachments: [attachments[0]!] } }] });
  expect(files).not.toContain("queue-attachment");
  expect(files).toMatch(/aria-describedby="[^" ]+"[^>]*>/);
});

// The shared xs subtle capsule.
test("a row that offers Send now draws it between the text and Remove as the subtle capsule", () => {
  const rows = render({ turn: "running", sendNow: true, onSendQueuedNow: async () => {}, queued: [{ id: "q1", text: "Also make the caption shorter" }] });
  expect(rows).toMatch(/<span class="queue-text" id="([^"]+)">Also make the caption shorter<\/span><button type="button" class="doan-button queue-send" data-ui-size="xs" data-ui-variant="subtle" aria-describedby="\1"[^>]*>Send now<\/button><button type="button" class="chip-remove doan-icon-button" data-ui-size="xs" aria-label="Remove queued message" aria-describedby="\1"[^>]*>/);
  expect(rows).not.toContain("Sending");
  // Not offered (an unsupported provider, a turn that does not run): Remove only.
  expect(render({ turn: "running", sendNow: false, onSendQueuedNow: async () => {}, queued: [{ id: "q1", text: "x" }] })).not.toContain("Send now");
});


// The docked field is one line tall, so an empty box draws its placeholder on one line with an ellipsis; a wrapped one would
// overflow the field and scroll it. The full text stays aria-placeholder.
test("the empty box's placeholder stays on one line and ends in an ellipsis", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toContain('.docked[data-shape="box"] .composer-input[data-empty]::before { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }');
});

// A 16px ring at the tray's right end with no text in it; its name and description carry the percent and the token counts.
const CONTEXT = { value: 42, percent: 42, used: 84_000, size: 200_000 };
const RING = /<button type="button" class="context-ring" aria-label="Context window 42% used · last turn" aria-description="84K of 200K tokens" aria-haspopup="dialog" aria-expanded="false"[^>]*><span class="context-ring-dial" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke-width="3" aria-hidden="true"><circle class="track" cx="12" cy="12" r="10.5"><\/circle><circle class="value" cx="12" cy="12" r="10.5" pathLength="100" stroke-dasharray="42 100"><\/circle><\/svg><\/span><\/button><\/div>/;
const tray = (html: string) => html.slice(html.indexOf('<div class="composer-tray">'));

// The ring is a button, the tray's last control in Tab order, and stays enabled while the turn runs: that is when its values
// are wanted most.
test("a recorded value draws the ring as the tray's last child, a button in Tab order with no visible text", () => {
  const html = render({ context: CONTEXT });
  expect(tray(html)).toMatch(new RegExp(`^<div class="composer-tray">[^]*?${RING.source}`));
  const ring = /<button type="button" class="context-ring"[^]*?<\/button>/.exec(html)![0];
  expect(ring.replace(/<[^>]*>/g, "")).toBe("");
  expect(ring).not.toContain("tabindex");
  expect(ring).not.toContain("disabled");
  expect(ring).not.toMatch(/<button[^>]*class="context-ring"[^>]*data-band/);
  expect(/<button type="button" class="context-ring"[^>]*>/.exec(render({ context: CONTEXT, turn: "running" }))![0]).not.toContain("disabled");
});

test("without a value the tray and the card are as before the ring", () => {
  expect(render({ context: null })).toBe(render());
  expect(render()).not.toContain("context-ring");
  const card = (html: string) => html.slice(html.indexOf("composer-card"), html.indexOf("composer-tray"));
  expect(card(render({ context: CONTEXT }))).toBe(card(render()));
  const running = { turn: "running" as const, queued: [{ id: "q1", text: "x" }] };
  expect(card(render({ ...running, context: CONTEXT }))).toBe(card(render(running)));
});

test("the ring stays last whichever pickers show, and while the turn runs", () => {
  const last = (html: string) => expect(tray(html)).toMatch(new RegExp(`^<div class="composer-tray">[^]*?${RING.source}`));
  last(render({ context: CONTEXT, pick: { pressed: false, enabled: true, reason: null, onToggle: () => {} }, permission: permissionPickerView("claude", undefined, "plan") }));
  last(render({ context: CONTEXT, picker: { ...PICKER, effort: null } }));
  last(render({ context: CONTEXT, turn: "running" }));
  last(render({ context: CONTEXT, turn: "running", queued: [{ id: "q1", text: "x" }] }, { text: "more" }));
});

test("the ring takes the danger band from 70% of the unrounded ratio and fills at 100 past the window", () => {
  expect(render({ context: { value: 69.9, percent: 69.9, used: 699_000, size: 1_000_000 } })).toMatch(/aria-label="Context window 69% used · last turn" aria-description="699K of 1M tokens"(?![^>]*data-band)/);
  expect(render({ context: { value: 70, percent: 70, used: 140_000, size: 200_000 } })).toMatch(/<button type="button" class="context-ring" aria-label="Context window 70% used · last turn"[^>]*data-band="full"/);
  const over = render({ context: { value: 100, percent: 104, used: 208_000, size: 200_000 } });
  expect(over).toContain('aria-label="Context window 104% used · last turn" aria-description="208K of 200K tokens"');
  expect(over).toContain('stroke-dasharray="100 100"');
});

test("a conversation whose canvas is gone has no ring", () => {
  expect(render({ mode: { kind: "existing", conversationId: "c1", provider: "claude" }, canvasGone: true, context: CONTEXT })).not.toContain("context-ring");
  expect(render({ mode: { kind: "existing", conversationId: "c1", provider: "claude" }, context: CONTEXT })).toContain("context-ring");
});

// Every tray control 2px apart, the ring 4px after the last picker (tray gap 2 + its start margin 2), the tray's 12px end
// padding after.
test("context ring CSS: 16px, no shrink, 2px start margin in the docked tray, track and danger inks", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toContain(".docked .composer-tray { justify-content: flex-end; gap: var(--space-half); min-height: var(--size-control-sm); padding: var(--space-1) var(--space-3) 0; }");
  expect(css).toContain(".docked .composer-tray .context-ring { margin-inline-start: var(--space-half); }");
  expect(css).toMatch(/\.context-ring \{[^}]*flex: none;[^}]*width: var\(--size-icon\); height: var\(--size-icon\);/);
  expect(css).toContain(".context-ring .track { stroke: var(--border-track); }");
  expect(css).toContain(".context-ring .value { stroke: var(--affordance-prominent); }");
  expect(css).toContain('.context-ring[data-band="full"] .value { stroke: var(--border-danger); }');
});

// The steps keep the model name whole beside the labels.
test("docked tray steps: Permission's label hides below a 432 content width, Effort's below 384", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toContain("@container (max-width: 431px) { .docked .composer-permission .label { display: none; } }");
  expect(css).toContain("@container (max-width: 383px) { .docked .composer-effort .label { display: none; } }");
  expect(css).not.toContain("@container (max-width: 287px)");
  // A trigger showing Claude Code's run mode has the longer label, so only it hides its label earlier, below 514.
  expect(css).toContain("@container (max-width: 513px) { .docked .composer-permission[data-run-mode] .label { display: none; } }");
  // A drawer's name in a trigger is drawn in the metadata ink.
  expect(css).toMatch(/\.doan-button \.label\.placeholder \{ color: var\(--text-metadata\); \}/);
});

// In the docked tray a value reads in the standard ink and a drawer's name in the metadata ink; a disabled trigger and Full
// access keep their own inks.
test("docked tray CSS: trigger values in the standard ink, drawer names in the metadata ink", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  expect(css).toContain('.docked .composer-tray :is(.composer-agent, .composer-effort, .composer-permission:not([data-mode="bypass"]):not([data-warning])):not(:disabled) { color: var(--text-standard); }');
  expect(css).toContain(".doan-button .label.placeholder { color: var(--text-metadata); }");
  expect(css).toContain(".composer-tray .doan-button { margin-left: calc(-1 * var(--space-2)); font-size: var(--type-caption-size); line-height: var(--type-caption-line-height); letter-spacing: var(--type-caption-letter-spacing); font-weight: var(--type-weight-regular); }");
  // Weightless, so Full access's ink still outranks it and a disabled trigger takes the shared disabled ink.
  expect(css).toContain(".composer-tray .doan-button:where(:not(:disabled, [data-disabled])) { color: var(--text-subtle); }");
});

// The docked buddy stands on the card's top edge (the shell, dockedBuddyShell.ts, reads these attributes).
const slotTag = (html: string) => /<div class="docked-buddy-slot"[^>]*><\/div>/.exec(html)?.[0] ?? null;
test("the card carries the docked buddy's slot, decorative and out of the tab order, with the reasons the buddy steps aside for", () => {
  expect(slotTag(render())).toBe('<div class="docked-buddy-slot" aria-hidden="true"></div>');
  // The slot is the card's first child, ahead of the chips and the field.
  expect(render()).toContain('<div class="composer-card"><div class="docked-buddy-slot"');
  expect(slotTag(render({ queued: [{ id: "q1", text: "Next" }] }))).toBe('<div class="docked-buddy-slot" aria-hidden="true" data-queue=""></div>');
  expect(slotTag(render({ stepAside: { waiting: true, notice: false } }))).toBe('<div class="docked-buddy-slot" aria-hidden="true" data-waiting=""></div>');
  expect(slotTag(render({ stepAside: { waiting: false, notice: true } }))).toBe('<div class="docked-buddy-slot" aria-hidden="true" data-notice=""></div>');
  // A card that takes no input (a canvas outside the list or sharing its ID); a reason alone does not lock it.
  expect(slotTag(render({ unavailable: "This page is not a listed canvas.", locked: true }))).toBe('<div class="docked-buddy-slot" aria-hidden="true" data-accepts="false"></div>');
  expect(slotTag(render({ unavailable: "Waiting for the project" }))).toBe('<div class="docked-buddy-slot" aria-hidden="true"></div>');
  // The slash popover opens inside the card, where nothing else wakes the buddy's parked loop.
  expect(slotTag(render({}, { text: "/" }))).toBe('<div class="docked-buddy-slot" aria-hidden="true" data-popover=""></div>');
  // No card, no floor.
  expect(slotTag(render({ canvasGone: true }))).toBeNull();
});

test("the buddy's layers: an absolute 0-high slot under the queue and Jump to latest, only the hit target taking the pointer, the 88px window clipping it", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  const rule = (selector: string) => { const at = css.indexOf(`\n${selector} {`); return at < 0 ? "" : css.slice(at + selector.length + 3, css.indexOf("}", at)).trim(); };
  const z = (selector: string) => Number(/z-index: (\d+);/.exec(rule(selector))?.[1]);
  expect(rule(".docked-buddy-slot")).toBe("position: absolute; inset: 0 0 auto; height: 0; z-index: 2; pointer-events: none;");
  expect(z(".docked > .queue")).toBeGreaterThan(z(".docked-buddy-slot"));
  expect(rule(".docked > .queue")).toContain("position: relative;");
  // Jump to latest shares the slot's stacking context (the thread makes none), so it needs its own z-index.
  expect(z(".conversation-thread .jump-latest")).toBeGreaterThan(z(".docked-buddy-slot"));
  expect(rule(".conversation-thread .jump-latest")).toContain("position: absolute;");
  // The canvas panel's notice rows sit right above the card, inside the slot's stacking context.
  expect(z(".cp-scroll > .doan-notice")).toBeGreaterThan(z(".docked-buddy-slot"));
  expect(rule(".cp-scroll > .doan-notice")).toContain("position: relative;");
  for (const selector of [".docked-buddy", ".docked-buddy-shadow", ".docked-buddy-window", ".docked-buddy-host"]) expect(rule(selector)).toContain("pointer-events: none;");
  expect(rule(".docked-buddy-window")).toBe("position: absolute; left: 0; right: 0; top: -88px; height: 88px; overflow: hidden; pointer-events: none;");
  expect(rule(".docked-buddy-host")).toContain("width: 56px; height: 56px;");
  // The silhouette-clipped hit target is the one thing that takes the pointer; the shell hides it when not shown.
  expect(rule(".docked-buddy-hit")).toBe("position: absolute; inset: 0; pointer-events: auto; cursor: pointer;");
  expect(rule(".docked-buddy-host > [hidden]")).toBe("display: none;");
  // The toolbar is the slot's containing block; the card already is.
  expect(rule(".doan-canvas-bottom > .doan-canvas-tools")).toBe("position: relative;");
  expect(rule(".docked .composer-card")).toContain("position: relative;");
  // Under every portalled menu and tooltip (50), toast (6) and the problem overlay (5).
  expect(z(".docked-buddy-slot")).toBeLessThan(5);
});

// The row's own ink must not outweigh the shared disabled ink, or an unavailable Send now reads as pressable.
test("an unavailable Send now takes the shared disabled ink", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  const rules = [...css.matchAll(/([^{}]*\.queue-send[^{}]*)\{[^}]*color: var\(--text-standard\)/g)].map(match => match[1]!.trim());
  expect(rules.length).toBeGreaterThan(0);
  expect(rules.every(selector => selector.includes(":not([data-disabled])"))).toBe(true);
});

test("the Viewing line names the document the documents panel shows, under the schedule line and above the card", () => {
  const html = render({ viewing: "Checkout spec" });
  expect(html).toContain('<div class="composer-viewing"><svg');
  expect(html).toContain("<span>Viewing <span class=\"title\">Checkout spec</span></span>");
  expect(html.indexOf("queue-schedule")).toBeLessThan(html.indexOf("composer-viewing"));
  expect(html.indexOf("composer-viewing")).toBeLessThan(html.indexOf("composer-input"));
  for (const viewing of [null, undefined]) expect(render(viewing === undefined ? {} : { viewing })).not.toContain("composer-viewing");
  // The line takes the buddy's floor above the card, as the queue does: the buddy steps aside.
  expect(html).toMatch(/class="docked-buddy-slot"[^>]*data-queue=""/);
  expect(render()).not.toMatch(/class="docked-buddy-slot"[^>]*data-queue=""/);
});
