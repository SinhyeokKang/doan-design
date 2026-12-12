import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
// The body of the rule whose selector list is exactly `selector`, at the start of a line.
function rule(css: string, selector: string): string {
  const at = css.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  const start = at + selector.length + 3;
  return css.slice(start, css.indexOf("}", start)).trim();
}

const styles = read("./styles.css");

// DESIGN 'Scrollbars': `.doan-scroll` is the one thin bar; no rule restates it.
describe("scrollers take .doan-scroll instead of their own scrollbar rules", () => {
  test.each([".conversation-thread .md-code pre", ".conversation-thread .md-table", ".conversation-thread .thread-scroll", ".composer-input"])("%s sets no scrollbar property", selector => {
    expect(rule(styles, selector)).not.toMatch(/scrollbar-/);
  });
});

// DESIGN 'Type roles': secondary lines in the sidebar are captions (12/16 with caption tracking), not 11/14 or 12/18.
describe("sidebar secondary lines are captions", () => {
  const caption = ["font-size: var(--type-caption-size);", "line-height: var(--type-caption-line-height);", "letter-spacing: var(--type-caption-letter-spacing);"];
  test("a worktree's path sits 2px under its name in caption type", () => {
    const body = rule(styles, ".shell-worktree small");
    for (const declaration of caption) expect(body).toContain(declaration);
    expect(body).toContain("margin-top: var(--space-half);");
  });
  test("the canvas group's empty line is a caption", () => {
    const body = rule(styles, ".shell-empty");
    for (const declaration of caption) expect(body).toContain(declaration);
  });
  test("a project skill row's description carries caption tracking", () => {
    expect(rule(styles, ".preset-desc")).toContain("letter-spacing: var(--type-caption-letter-spacing);");
  });
});

// DESIGN 'Radii': the small steps are named for their use; every computed corner stays the same.
describe("small corners read the radius steps", () => {
  test.each([".anchor-chip", ".suggestion-value", ".skill-word"])("%s, a word-sized highlight, uses --radius-word", selector => {
    expect(rule(styles, selector)).toContain("border-radius: var(--radius-word);");
  });
  test.each([".shell-disclosure", ".badge-bubble", ".settings-page code", ".problem-heading p code"])("%s uses --radius-inline", selector => {
    expect(rule(styles, selector)).toContain("border-radius: var(--radius-inline);");
  });
  test("the checkbox uses --radius-inline", () => {
    expect(read("./ds/controls.css")).toMatch(/\.doan-checkbox \{[^}]*border-radius: var\(--radius-inline\);/);
  });
  test("project thumbnails take a quarter of their side from one rule", () => {
    expect(rule(styles, ".shell-thumbnail")).toContain("border-radius: var(--radius-thumbnail);");
    expect(rule(styles, ":is(.home-project, .project-item) .shell-thumbnail")).not.toContain("border-radius");
    expect(rule(styles, ".project-settings-title-row > .project-image-well.shell-thumbnail")).not.toContain("border-radius");
  });
});

describe("scrollers carry .doan-scroll in markup", () => {
  test("the thread, its code blocks and tables, and the composer field", () => {
    const thread = read("./ConversationThread.tsx"), parts = read("./ComposerParts.tsx");
    expect(thread).toContain('<pre className="doan-scroll">');
    expect(thread).toContain('<div className="md-table doan-scroll">');
    expect(thread).toContain('<div className="thread-scroll doan-scroll"');
    expect(parts).toContain('className="composer-input doan-scroll"');
  });
});

// DESIGN 'No coloured edge stripes': a narrow list's read failure is an inline error.
describe("narrow list read failures are inline errors", () => {
  test.each([".rp-error", ".conv-error"])("%s takes the danger ink", selector => {
    expect(rule(styles, selector)).toContain("color: var(--text-danger);");
  });
  test.each(["./ProjectOverview.tsx", "./CanvasConversationPanel.tsx", "./prototype/PrototypeConversation.tsx", "./CanvasConversationList.tsx"])("%s leads its failure line with the alert icon", name => {
    expect(read(name)).toMatch(/className="(?:conv|rp)-error" role="status"><AlertIcon \/>/);
  });
});

// Rows and status chips set what they show: no base `.row` or `.err` rule.
test("no legacy .row or .err base rule remains", () => {
  for (const selector of [".row", ".row .g", ".row:hover", ".err"]) expect(styles).not.toContain(`\n${selector} {`);
});

// Find highlights: the text range's hue, told apart by intensity only (no corner, no line); the bar sits over the top
// column and the tools (z-index 3).
describe("find highlights and the find bar", () => {
  test("a match is a 20 % accent fill and the current match 55 %, with no edge", () => {
    expect(rule(styles, ".find-hit")).toBe("position: absolute; background: color-mix(in srgb, var(--affordance-accent) 20%, transparent);");
    expect(rule(styles, ".find-hit.current")).toBe("background: color-mix(in srgb, var(--affordance-accent) 55%, transparent);");
  });
  test("the highlight layer lies under the selection marks and takes no pointer", () => {
    expect(rule(styles, ".find-hits")).toBe("position: absolute; inset: 0; z-index: -1; pointer-events: none;");
  });
  test("the bar floats 16 px in from the board's top end, 360 wide or the board less 32, over the top column", () => {
    expect(rule(styles, ".doan-find")).toContain("z-index: 4;");
    expect(rule(styles, ".doan-find")).toContain("width: min(360px, calc(100% - 2 * var(--space-4)));");
  });
});

// design.md 'renderer — 표시' and 'ImageWell': one image rule for every thumbnail; the well's drag highlight survives
// forced colours (POSTMORTEM 2026-11-26), and an unavailable or busy well never shows the edit mark.
describe("project image", () => {
  test("an image fills its thumbnail with the panel behind transparent parts", () => {
    expect(rule(styles, ".shell-thumbnail.has-image")).toBe("background: var(--surface-panel);");
    expect(rule(styles, ".shell-thumbnail.has-image > img")).toContain("object-fit: cover;");
  });
  test("the well's drag outline turns into a Highlight border under forced colours", () => {
    expect(styles).toContain("@media (forced-colors: active) { .project-image-well.is-drop { outline: 2px solid Highlight; } }");
  });
  test("the dim and Pencil show on hover, keyboard focus, an accepted drag and an open menu, never while unavailable", () => {
    expect(rule(styles, '.project-image-well:is(:hover, :focus-visible, .is-drop, [aria-expanded="true"]):not([aria-disabled="true"]) .project-image-cover')).toBe("visibility: visible;");
  });
  test("the image menu's icons are 16 px in the subtle ink, so its rows stay 32 px", () => {
    expect(rule(styles, ".project-image-menu .doan-menu-item > svg")).toBe("flex: none; width: var(--size-icon); height: var(--size-icon); color: var(--text-subtle);");
  });
});
