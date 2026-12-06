import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { ConversationThread, Steps, type ConversationThreadProps } from "./ConversationThread";
import type { ActivityStep, ThreadItem } from "./threadItems";
import { TooltipProvider } from "./components/ui/tooltip";

const noop = () => {};
const props = (items: ConversationThreadProps["items"], patch: Partial<ConversationThreadProps> = {}): ConversationThreadProps => ({
  items, conversationId: "c1", provider: "claude", project: "doan-design", liveAfter: 0, canvasListed: () => true, visibility: { onWindowVisible: () => () => {} }, now: 0,
  onAnswer: noop, onStop: noop, onEditAndResend: noop, onSignIn: noop, onRetry: noop, onOpenCanvas: noop, onOpenHandoff: noop, onOpenLink: noop, onCopy: async () => true, ...patch,
});
const html = (items: ThreadItem[], patch: Partial<ConversationThreadProps> = {}) => renderToStaticMarkup(<TooltipProvider><ConversationThread {...props(items, patch)} /></TooltipProvider>);
const presetStep = (key: string, id: string, name: string, icon: string): ActivityStep => ({ key, kind: "command", verb: `Read preset ${name}`, path: null, action: "preset", preset: { id, name, icon } });
const rowOf = (steps: ActivityStep[], patch: Partial<Extract<ThreadItem, { kind: "activity" }>> = {}): ThreadItem => ({ kind: "activity", key: "a3", running: false, head: "", steps, ...patch });

describe("an unfolded preset step", () => {
  test("leads with its group's icon marked as the preset icon, hidden from assistive tech; its words are the accessible text", () => {
    const out = renderToStaticMarkup(<Steps id="s" steps={[presetStep("s1", "clarify", "Clarify copy", "text-align-start"), presetStep("s2", "clarify", "clarify", "pencil-sparkles")]} />);
    expect(out).toMatch(/<li><svg[^>]*class="[^"]*lucide-text-align-start[^"]*preset-icon"[^>]*aria-hidden="true"[^>]*>.*?<\/svg><span class="verb preset-step">Read preset Clarify copy<\/span><\/li>/);
    expect(out).toMatch(/<li><svg[^>]*class="[^"]*lucide-pencil-sparkles[^"]*preset-icon"[^>]*>.*?<\/svg><span class="verb preset-step">Read preset clarify<\/span><\/li>/);
  });
  test("a Doan command step takes the Doan mark, not the accent; other steps are as shipped", () => {
    const out = renderToStaticMarkup(<Steps id="s" steps={[
      { key: "s1", kind: "command", verb: "Checked canvases", path: null, action: "doan-check" },
      { key: "s2", kind: "command", verb: "Ran tests", path: null, action: "test" },
      { key: "s3", kind: "command", verb: "Ran a command", path: null },
    ]} />);
    expect(out).toMatch(/<li><svg class="doan-step-icon" viewBox="20 30 1220 1220" aria-hidden="true">.*?<\/svg><span class="verb">Checked canvases<\/span><\/li>/);
    expect(out).not.toMatch(/doan-step-icon[^]*doan-step-icon/);
    expect(out).toMatch(/lucide-terminal[^>]*><path[^]*<span class="verb">Ran tests<\/span>/);
    expect(out.match(/preset-icon/g)).toBeNull();
  });
});

const EDIT: ActivityStep = { key: "s4", kind: "edit", verb: "Edited", path: "src/pages/Pricing.tsx", lines: { added: 6, removed: 2 } };
const sep = '<span class="head-sep" aria-hidden="true">·</span>';
const lines = (added: number, removed: number) => `<span class="lines" role="img" aria-label="${added} lines added, ${removed} removed"><span class="add">+${added}</span> <span class="del">−${removed}</span></span>`;

describe("a folded head", () => {
  test("summarizes the row by kind, text only, with its whole summary as the accessible name", () => {
    const out = html([rowOf([presetStep("s3", "clarify", "Clarify copy", "text-align-start"), EDIT], { total: { added: 6, removed: 2 } })]);
    expect(out).toContain(`<button type="button" class="activity-head" aria-expanded="false" aria-label="Read preset Clarify copy, Edited a file, 6 lines added, 2 removed">`
      + `<span class="hp hp-first">Preset Clarify copy</span>${sep}<span class="hp">Edited a file</span>${sep}${lines(6, 2)}<svg`);
    expect(out).not.toMatch(/activity-head[^>]*>[^]*preset-icon/);
  });
  test("other presets show as +N in a span of their own", () => {
    const out = html([rowOf([presetStep("s1", "critique", "Critique the design", "scan-eye"), presetStep("s2", "clarify", "Clarify copy", "text-align-start"), EDIT], { total: { added: 6, removed: 2 } })]);
    expect(out).toContain(`aria-label="Read preset Critique the design and 1 more preset, Edited a file, 6 lines added, 2 removed"><span class="hp hp-first">Preset Critique the design</span><span class="hp-more">+1</span>${sep}<span class="hp">Edited a file</span>`);
  });
  test("past three groups the rest folds into N more steps", () => {
    const steps: ActivityStep[] = [presetStep("s1", "clarify", "Clarify copy", "text-align-start"), { key: "s4", kind: "edit", verb: "Edited", path: "src/pages/Pricing.tsx" }, { key: "s5", kind: "command", verb: "Ran tests", path: null, action: "test" },
      { key: "s6", kind: "command", verb: "Ran a command", path: null }, { key: "s7", kind: "read", verb: "Read", path: "a.ts" }];
    expect(html([rowOf(steps)])).toContain(`aria-label="Read preset Clarify copy, Edited a file, Ran tests, 2 more steps"><span class="hp hp-first">Preset Clarify copy</span>${sep}<span class="hp">Edited a file</span>${sep}<span class="hp">Ran tests</span>${sep}<span class="hp">2 more steps</span><svg`);
  });
  test("a one-step row's head is the step itself", () => {
    expect(html([rowOf([presetStep("s3", "clarify", "Clarify copy", "text-align-start")])])).toContain('aria-label="Read preset Clarify copy"><span class="hp hp-first">Read preset Clarify copy</span><svg');
    expect(html([rowOf([EDIT], { total: { added: 6, removed: 2 } })])).toContain(`aria-label="Edited src/pages/Pricing.tsx, 6 lines added, 2 removed"><span class="hp hp-first">Edited src/pages/Pricing.tsx</span>${sep}${lines(6, 2)}`);
  });
  test("a running head reads the indicator's words with no summary and no name", () => {
    const row = rowOf([presetStep("s3", "clarify", "Clarify copy", "text-align-start")]);
    const out = html([row], { turn: { turnId: "t1", status: { kind: "tool", activity: "command", text: "Reading preset Clarify copy", step: "s3" }, at: "2026-12-06T00:00:00.000Z" } });
    expect(out).toMatch(/<button type="button" class="activity-head" aria-expanded="false"><span class="doan-spinner" aria-hidden="true"><\/span><span>Reading preset Clarify copy<\/span><svg/);
  });
});
