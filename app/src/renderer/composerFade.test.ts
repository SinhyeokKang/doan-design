import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

test("the composer foot's top padding fades the thread running under it, without a stacking layer of its own", () => {
  expect(css).toContain(":is(.cp-foot, .ov-foot) { position: relative; margin-block-start: calc(-1 * var(--space-3)); background: linear-gradient(to bottom, transparent, var(--surface-panel) var(--space-3)); }");
  const foot = css.match(/:is\(\.cp-foot, \.ov-foot\) \{[^}]*\}/g) ?? [];
  expect(foot.join("\n")).not.toMatch(/z-index|isolation/);
  expect(css).toContain(".ov-foot { flex: none; padding: var(--space-3) 0 var(--space-4); }");
  expect(css).toContain(".cp-foot { flex: none; padding: var(--space-3); }");
});

test("content without a thread scroller (suggestions, notices, the resume choice) stays clear of the fade", () => {
  expect(css).toContain(":is(.cp-scroll, .ov-scroll):not(:has(> .conversation-thread > .thread-scroll)) { padding-block-end: var(--space-3); }");
});

test("the composer foot paints solid in either accessibility mode", () => {
  expect(css).toMatch(/@media \(prefers-reduced-transparency: reduce\), \(forced-colors: active\)\s*\{\s*:is\(\.cp-foot, \.ov-foot\) \{ background: var\(--surface-panel\); \}/);
});

test("the last message, the answer popover and Jump to latest keep their places above the foot", () => {
  expect(css).toContain(".ov-main .thread-scroll { padding: var(--space-2) var(--space-6) calc(var(--space-8) + var(--space-3)); }");
  expect(css).toContain(".doan-conv-panel .thread-scroll { padding: var(--space-2) var(--space-4) calc(var(--space-8) + var(--space-3)); }");
  expect(css).toMatch(/\.conversation-thread \.ap \{ position: absolute; z-index: 1; inset-inline: 0; bottom: var\(--space-3\);/);
  expect(css).toMatch(/\.conversation-thread \.jump-latest \{ position: absolute; left: 50%; bottom: calc\(var\(--ap-inset, 0px\) \+ var\(--space-3\) \+ var\(--space-3\)\);/);
});
