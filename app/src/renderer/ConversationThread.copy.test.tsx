import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, test } from "vitest";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";
import { CanvasCard, ConversationThread, Steps, type ConversationThreadProps } from "./ConversationThread";
import { TooltipProvider } from "./components/ui/tooltip";

let dom: ElectronDom;
beforeAll(async () => { dom = await launchElectronDom(); }, 30_000);
afterAll(async () => { await dom?.close(); }, 30_000);
const css = ["tokens.css", "ds/controls.css", "styles.css"].map(file => readFileSync(new URL(file, import.meta.url), "utf8").replace(/^@import .*;$/gm, "")).join("\n");
const noop = () => {};

for (const pressable of [false, true]) {
  test(`sent chip selection keeps inline names and list whitespace (${pressable ? "button" : "span"})`, async () => {
    const texts = ["Align {{1}} - stays", "- Align {{1}} - stays\n  * Keep {{1}} inline\n    3. {{1}} end\n\nAfter {{1}}."];
    const props: ConversationThreadProps = {
      items: texts.map((text, i) => ({ kind: "user", key: `u${i}`, seq: i + 1, anchors: [{ frame: { id: "hero", title: "Hero" } }], preset: null, attachments: [],
        parts: text.split(/(\{\{1\}\})/).map(part => part === "{{1}}" ? { anchor: 1 } : { text: part }) })),
      conversationId: "copy", provider: "claude", project: "copy", liveAfter: 0, canvasListed: () => true,
      visibility: { onWindowVisible: () => noop }, now: 0, onAnswer: noop, onStop: noop, onEditAndResend: noop,
      onSignIn: noop, onRetry: noop, onOpenCanvas: noop, onOpenLink: noop, onCopy: async () => true,
      ...(pressable ? { onLocate: async () => "shown" as const } : {}),
    };
    const frame = await dom.load(`<style>${css}</style>${renderToStaticMarkup(<TooltipProvider><ConversationThread {...props} /></TooltipProvider>)}`);
    const selected = await frame.evaluate(() => [...document.querySelectorAll(".bubble")].map(bubble => {
      const range = document.createRange(); range.selectNodeContents(bubble);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
      return selection.toString();
    }));
    expect(selected).toEqual(texts.map(text => text.replaceAll("{{1}}", "Hero")));
  });
}

// POSTMORTEM 2026-11-22 and 2026-11-08: a canvas chip copies as its visible name only, not its "Open <name>" button
// name, and puts no line break around it.
for (const pressable of [false, true]) {
  test(`a sent canvas chip copies as its name, inline (${pressable ? "button" : "span"})`, async () => {
    const texts = ["Use {{1}} - and {{2}}", "- Like {{1}}\n  * then {{2}} end"];
    const props: ConversationThreadProps = {
      items: texts.map((text, i) => ({ kind: "user", key: `u${i}`, seq: i + 1, preset: null, attachments: [],
        anchors: [{ canvas: { path: ".doan/canvases/checkout-flow.html", id: "checkout" } }, { canvas: { path: ".doan/ds/buttons.html", id: "buttons" } }],
        parts: text.split(/(\{\{[12]\}\})/).map(part => part === "{{1}}" ? { anchor: 1 } : part === "{{2}}" ? { anchor: 2 } : { text: part }) })),
      conversationId: "copy", provider: "claude", project: "copy", liveAfter: 0, canvasListed: () => true,
      visibility: { onWindowVisible: () => noop }, now: 0, onAnswer: noop, onStop: noop, onEditAndResend: noop,
      onSignIn: noop, onRetry: noop, onOpenCanvas: noop, onOpenLink: noop, onCopy: async () => true,
      ...(pressable ? { onCanvasChip: async () => null } : {}),
    };
    const frame = await dom.load(`<style>${css}</style>${renderToStaticMarkup(<TooltipProvider><ConversationThread {...props} /></TooltipProvider>)}`);
    const selected = await frame.evaluate(() => [...document.querySelectorAll(".bubble")].map(bubble => {
      const range = document.createRange(); range.selectNodeContents(bubble);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
      return selection.toString();
    }));
    expect(selected).toEqual(texts.map(text => text.replaceAll("{{1}}", "checkout-flow").replaceAll("{{2}}", "buttons")));
  });
}

test("a copied edit step gives its verb, path and counts on their own lines, without the counts' spoken name", async () => {
  const markup = renderToStaticMarkup(<div className="conversation-thread"><Steps id="s" steps={[
    { key: "s1", kind: "edit", verb: "Edited", path: "a.ts", lines: { added: 12, removed: 3 } },
    { key: "s2", kind: "edit", verb: "Edited", path: "b.ts" },
  ]} /></div>);
  const frame = await dom.load(`<style>${css}</style>${markup}`);
  const selected = await frame.evaluate(() => [...document.querySelectorAll(".activity-steps li")].map(step => {
    const range = document.createRange(); range.selectNodeContents(step);
    const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    return selection.toString();
  }));
  expect(selected).toEqual(["Edited\na.ts\n+12 −3", "Edited\nb.ts"]);
});

for (const state of [{ drawing: true, drawn: false }, { drawing: false, drawn: true }, { drawing: false, drawn: false }]) {
  test(`the canvas card Open stays subtle and small (${JSON.stringify(state)})`, () => {
    const canvas = { id: "checkout", path: ".doan/canvases/checkout.html" };
    const markup = renderToStaticMarkup(<TooltipProvider><CanvasCard
      entry={{ kind: "canvasCard", key: "card", canvas, ...state }}
      context={{ root: "/r", rows: [{ ...canvas, url: "u" }], thumbnails: new Map(), now: 0 }}
      project="copy" provider="claude" canvasListed={() => true} onOpen={noop} /></TooltipProvider>);
    expect(markup).toContain('class="doan-button cc-open" data-ui-size="sm" data-ui-variant="subtle"');
  });
}

test("message action bars appear only on completed non-empty user and agent messages and preserve disabled Quote ink", async () => {
  const props: ConversationThreadProps = {
    conversationId: "actions",
    provider: "claude",
    project: "acme-web",
    liveAfter: 0,
    canvasListed: () => true,
    visibility: { onWindowVisible: () => noop },
    now: Date.parse("2026-11-01T15:00:00Z"),
    onAnswer: noop,
    onStop: noop,
    onEditAndResend: noop,
    onSignIn: noop,
    onRetry: noop,
    onOpenCanvas: noop,
    onOpenLink: noop,
    onCopy: async () => true,
    onQuote: noop,
    quoteDisabled: true,
    quoteDisabledReason: "This canvas isn’t in acme-web.",
    items: [
      { kind: "user", key: "u-done", seq: 1, parts: [{ text: "Tighten spacing." }], anchors: [], preset: null, attachments: [] },
      { kind: "agent", key: "a-done", messageId: "m2", text: "Updated padding to 16 px.", streaming: false },
      { kind: "agent", key: "a-partial", messageId: "m3", text: "Partial reply before stop.", streaming: false },
      { kind: "end", key: "e-stop", seq: 4, end: { kind: "interrupted", reason: "user" } },
      { kind: "agent", key: "a-stream", messageId: "m5", text: "Still streaming…", streaming: true },
      { kind: "agent", key: "a-blank", messageId: "m6", text: "   \n  ", streaming: false },
      { kind: "user", key: "u-sending", seq: 7, parts: [{ text: "Sending now" }], anchors: [], preset: null, attachments: [], sending: true },
      { kind: "user", key: "u-attach", seq: 8, parts: [], anchors: [], preset: null, attachments: [{ kind: "file", name: "spec.md", size: 10, path: "/tmp/spec.md" }] },
      { kind: "user", key: "u-preset", seq: 9, parts: [], anchors: [], preset: { id: "p1", title: "Audit" }, attachments: [] },
      { kind: "handoffCard", key: "h-1", seq: 10, text: "From overview", at: "2026-11-01T14:58:00Z", origin: { kind: "handoff", conversationId: "c0" } },
      { kind: "noReply", key: "nr-1" },
    ],
  };
  const frame = await dom.load(`<style>${css}</style>${renderToStaticMarkup(<TooltipProvider><ConversationThread {...props} /></TooltipProvider>)}`);
  const report = await frame.evaluate(() => {
    const byItem = (key: string) => {
      const item = document.querySelector(`[data-item="${key}"]`);
      const bar = item?.querySelector(":scope > .msg-actions");
      const labels = bar ? [...bar.querySelectorAll("button")].map(btn => btn.getAttribute("aria-label")) : [];
      return { hasBar: !!bar, end: bar?.classList.contains("end") ?? false, labels };
    };
    const quoteBtn = document.querySelector('[data-item="a-done"] button[aria-label="Quote in message"]') as HTMLElement | null;
    const describedBy = quoteBtn?.getAttribute("aria-describedby") ?? null;
    const reasonText = describedBy ? document.getElementById(describedBy)?.textContent ?? null : null;
    const probe = document.createElement("span");
    probe.style.color = "var(--text-disabled)";
    document.body.appendChild(probe);
    const disabledColor = getComputedStyle(probe).color;
    probe.remove();
    return {
      uDone: byItem("u-done"),
      aDone: byItem("a-done"),
      aPartial: byItem("a-partial"),
      eStop: byItem("e-stop"),
      aStream: byItem("a-stream"),
      aBlank: byItem("a-blank"),
      uSending: byItem("u-sending"),
      uAttach: byItem("u-attach"),
      uPreset: byItem("u-preset"),
      handoff: byItem("h-1"),
      noReply: byItem("nr-1"),
      quoteAriaDisabled: quoteBtn?.getAttribute("aria-disabled") ?? null,
      quoteDataDisabled: quoteBtn?.hasAttribute("data-disabled") ?? false,
      quoteReason: reasonText,
      quoteColorMatchesDisabled: quoteBtn ? getComputedStyle(quoteBtn).color === disabledColor : false,
    };
  });
  expect(report.uDone).toEqual({ hasBar: true, end: true, labels: ["Copy message"] });
  expect(report.aDone).toEqual({ hasBar: true, end: false, labels: ["Copy message", "Quote in message"] });
  expect(report.aPartial).toEqual({ hasBar: true, end: false, labels: ["Copy message", "Quote in message"] });
  for (const excluded of [report.eStop, report.aStream, report.aBlank, report.uSending, report.uAttach, report.uPreset, report.handoff, report.noReply]) {
    expect(excluded.hasBar).toBe(false);
  }
  expect(report.quoteAriaDisabled).toBe("true");
  expect(report.quoteDataDisabled).toBe(true);
  expect(report.quoteReason).toBe("This canvas isn’t in acme-web.");
  expect(report.quoteColorMatchesDisabled).toBe(true);
});
