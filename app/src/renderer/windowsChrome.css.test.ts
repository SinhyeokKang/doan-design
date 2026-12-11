import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// The Windows chrome's rules, pinned as written: the app cannot run as Windows here, so their computed values are only
// measurable on a Windows machine. Each rule is keyed on data-platform="win32", so macOS's computed styles do not change.
const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
const rule = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return css.slice(start + selector.length + 2, css.indexOf("}", start)).trim();
};

test("the header's right padding grows by the caption width, with fallbacks, and none in full screen", () => {
  expect(rule(':root[data-platform="win32"]')).toBe("--titlebar-inset: calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw));");
  expect(rule(':root[data-platform="win32"][data-fullscreen]')).toBe("--titlebar-inset: 0px;");
  // 8 header padding + 8 shell margin: the right group ends 16 before the caption buttons, as before the edge on macOS.
  expect(rule(':root[data-platform="win32"] .shell-top.top')).toBe("padding-right: calc(8px + var(--titlebar-inset));");
});

test("≡ at x16 (8 shell margin + 8 header padding, the slot's start), 32 square, corner 10, pressed while open, kept in full screen", () => {
  expect(rule(".menu-space")).toBe("display: flex; align-items: center;");
  expect(rule(".menu-button.doan-icon-button")).toBe("width: var(--size-control-sm); height: var(--size-control-sm); border-radius: var(--radius-toolbar-icon);");
  // Pressed while the menu is open: the shared chrome rule for [aria-haspopup][aria-expanded="true"].
  expect(readFileSync(new URL("./ds/controls.css", import.meta.url), "utf8")).toContain('.doan-icon-button[data-ui-placement="chrome"]:is(:active, [aria-haspopup][aria-expanded="true"], [data-state="open"]):not(:disabled, [data-disabled], [aria-busy="true"]) { background: var(--affordance-backdrop-pressed); }');
  expect(rule(':root[data-platform="win32"][data-fullscreen] .shell-top .traffic-space')).toBe("width: 72px;");
});

test("the prototype header's right group and name keep clear of the caption buttons", () => {
  expect(rule(':root[data-platform="win32"] .pw-right')).toBe("right: calc(var(--space-2) + var(--titlebar-inset));");
  expect(rule(':root[data-platform="win32"] .pw:not(.name-row) .pw-name')).toBe("right: calc(var(--space-2) + var(--space-10) + var(--pw-right) + var(--titlebar-inset));");
});

// F-DS-8: the hidden full copy keeps its width while folded, or the width the fold is decided by flips with the fold.
test("folding leaves the hidden full copy at its full width", () => {
  expect(css).not.toContain('.shell-top .update-anchor.icon-only .update-indicator[data-ui-variant="subtle"] {');
  expect(css).not.toMatch(/\.icon-only[^{}]*\.update-ghost(?!\))/);
});

// F-DS-9: at the 639 minimum, New conversation and Hide conversation sat under the caption buttons.
test("the prototype window's open conversation panel head keeps clear of the caption buttons", () => {
  expect(rule(':root[data-platform="win32"] .pw > .doan-conv-column .doan-conv-head')).toBe("padding-right: calc(var(--space-2) + var(--titlebar-inset));");
  // The shared head keeps its 8 on macOS; the inset is 0 in full screen by the :root rule above.
  expect(rule(".doan-conv-head")).toContain("padding-right: var(--space-2);");
});

test("first run's chrome takes the inset and ≡ at x16, y12", () => {
  expect(rule(':root[data-platform="win32"] .ob-chrome')).toBe("padding-right: var(--titlebar-inset);");
  expect(rule(".ob-chrome > .menu-button")).toBe("position: absolute; left: var(--space-4); top: var(--space-3); -webkit-app-region: no-drag;");
});

test("the zoom menu grows to its widest Windows row, never under 184", () => {
  expect(rule(':root[data-platform="win32"] .doan-zoom-menu')).toBe("min-width: 184px; width: max-content;");
});

test("the folded update button is 32 square, centred, with the disabled ink when disabled", () => {
  expect(rule('.shell-top .update-anchor.icon-only .update-indicator:not(.update-ghost)[data-ui-variant="subtle"]')).toBe("width: var(--size-control-sm); padding: 0; justify-content: center;");
  expect(rule('.shell-top .update-anchor.icon-only .update-indicator[data-ui-variant="subtle"]:disabled')).toBe("color: var(--text-disabled);");
});

test("Project Settings' add menu takes the folder menu's 16 px icons", () => {
  expect(rule(".doan-folder-menu .doan-menu-item > svg, .remote-item > svg")).toBe("flex: none; width: var(--size-icon); height: var(--size-icon);");
});
