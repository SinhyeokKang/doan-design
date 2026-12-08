import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
function rule(css: string, selector: string): string | null {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? null : css.slice(at + selector.length + 2, css.indexOf("}", at)).trim();
}

test("the lg button is 48px with 16/24 text and 12/32 padding; default 40 and sm 32 stay", () => {
  const css = read("./controls.css");
  expect(rule(css, '.doan-button[data-ui-size="lg"]')).toBe("min-height: var(--size-control-lg); padding: var(--space-3) var(--space-8); font-size: var(--type-label-size); line-height: var(--type-label-line-height); letter-spacing: var(--type-label-letter-spacing);");
  expect(css).toContain(".doan-button[data-ui-size=\"sm\"] { min-height: var(--size-control-sm); padding: var(--space-1h) var(--space-4); }");
  expect(rule(css, ".doan-button")).toContain("min-height: var(--size-control);\n  padding: var(--space-2) var(--space-6);");
  const tokens = read("../tokens.css");
  for (const [name, value] of [["--size-control-lg", "48px"], ["--size-control", "40px"], ["--size-control-sm", "32px"], ["--type-label-size", "16px"], ["--type-label-line-height", "24px"]]) expect(tokens).toContain(`${name}: ${value};`);
});

test("every notice shares one style on the base class; tones colour the text only and doan-panel changes only the surface", () => {
  const css = read("./surfaces.css");
  const base = rule(css, ".doan-notice")!;
  for (const declaration of ["align-items: flex-start;", "gap: var(--space-1h);", "padding: var(--space-3) var(--space-4);", "border-radius: var(--radius-row);", "color: var(--text-standard);", "font-size: var(--type-body-sm-size);", "line-height: var(--type-body-sm-line-height);"]) expect(base).toContain(declaration);
  expect(rule(css, ".doan-notice.warning")).toBe("color: var(--text-warning);");
  expect(rule(css, ".doan-notice.error")).toBe("color: var(--text-danger);");
  expect(rule(css, ".doan-notice.ok")).toBe("color: var(--text-success);");
  expect(rule(css, ".doan-notice.doan-panel")).toBe("background: var(--surface-panel);");
  // Inline actions centre vertically in the notice; the icon stays on the first text line.
  expect(css).toContain(".doan-notice > :is(.doan-button, :has(> .doan-button)) { flex: none; align-self: center; margin-block: calc((var(--type-body-sm-line-height) - var(--size-control-sm)) / 2); }");
  expect(css).toContain(".doan-alert-icon { flex: none; margin-block: calc((var(--type-body-sm-line-height) - var(--size-icon)) / 2); }");
  expect(css).not.toMatch(/\.doan-notice[^{]*\.doan-alert-icon\s*\{[^}]*color/);
});

// A stacked action row drops the one-line rule's negative block margins, which would eat the bottom padding.
test("a stacked notice wraps its action group onto its own end-aligned row, 8px under the text, with no negative margins", () => {
  const css = read("./surfaces.css");
  expect(rule(css, ".doan-notice.stacked")).toBe("flex-wrap: wrap; row-gap: var(--space-2);");
  expect(rule(css, ".doan-notice.stacked > :has(> .doan-button)")).toBe("flex-basis: 100%; justify-content: flex-end; margin-block: 0;");
  expect(css).toContain(".doan-notice > :is(.doan-button, :has(> .doan-button)) { flex: none; align-self: center; margin-block: calc((var(--type-body-sm-line-height) - var(--size-control-sm)) / 2); }");
});

test("a notice's text parts take no ink of their own, so the title, body, lines and agent names follow the tone", () => {
  // Code chips and buttons keep their own ink; every other text inside a notice inherits the notice's tone colour.
  const parts = /\.(ob-notice-title|ob-notice-body|strip-text|setup-notice-body|setup-notice-list|setup-notice-item|setup-notice-agents|grow-text)(?![\w-])/;
  const sources = [read("./surfaces.css"), read("../styles.css")].join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const inked: string[] = [];
  for (const [, selectors, body] of sources.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const colours = body!.split(";").some(d => d.split(":")[0]!.trim() === "color");
    if (!colours) continue;
    // :not(...) arguments exclude elements, so they do not make a rule target a notice.
    for (const selector of selectors!.split(",").map(s => s.trim().replace(/:not\([^)]*\)/g, ""))) {
      const subject = selector.split(/[\s>+~]+/).at(-1)!;
      const insideNotice = /\.(doan-notice|convo-strip|setup-notice)(?![\w-])/.test(selector) && !/^(code|button|a|\.doan-button|\.doan-kbd)\b/.test(subject) && selector.trim() !== subject;
      if (parts.test(selector) || insideNotice) inked.push(`${selector} { ${body!.trim()} }`);
    }
  }
  expect(inked).toEqual([]);
});

// DESIGN 'Notices': a notice's reason line is the one exception, a metadata-ink caption on every screen.
test("a notice's reason line is a caption in the metadata ink, the same on every screen", () => {
  const sources = [read("./surfaces.css"), read("../styles.css")].join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const reasons = [".ob-notice-reason", ".project-settings-notice-reason"];
  for (const reason of reasons) {
    const declarations = [...sources.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selectors]) => selectors!.split(",").some(s => s.trim().replace(/:not\([^)]*\)/g, "").split(/[\s>+~]+/).at(-1) === reason))
      .flatMap(([, , body]) => body!.split(";").map(d => d.trim()).filter(Boolean));
    const value = (property: string) => declarations.filter(d => d.split(":")[0]!.trim() === property).map(d => d.slice(d.indexOf(":") + 1).trim());
    expect(value("color"), reason).toEqual(["var(--text-metadata)"]);
    expect(value("font-size"), reason).toEqual(["var(--type-caption-size)"]);
    expect(value("line-height"), reason).toEqual(["var(--type-caption-line-height)"]);
    expect(value("letter-spacing"), reason).toEqual(["var(--type-caption-letter-spacing)"]);
  }
});

test("screens set only outer margins on a notice: no per-screen padding, gap, type, ink or alignment", () => {
  const notice = /\.(doan-notice|composer-notice|settings-notice|ob-list-notice|ob-project-notice|ob-drop-notice|setup-notice|convo-strip)(?![\w-])/;
  const sources = [read("./surfaces.css"), read("../styles.css")].join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const shared = new Set([".doan-notice", ".doan-notice.warning", ".doan-notice.error", ".doan-notice.ok", ".doan-notice.doan-panel", ".doan-notice.doan-panel:focus-visible", ".doan-notice.stacked"]);
  const offenders: string[] = [];
  for (const [, selectors, body] of sources.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const selector of selectors!.split(",").map(s => s.trim())) {
      // The rule's subject is the last compound selector, without :not(...) arguments.
      const subject = selector.replace(/:not\([^)]*\)/g, "").split(/[\s>+~]+/).at(-1)!;
      if (!notice.test(subject) || shared.has(selector)) continue;
      const properties = body!.split(";").map(d => d.split(":")[0]!.trim()).filter(Boolean);
      // Stacking (position, z-index) is layering above the buddy slot, not a per-screen look.
      if (properties.some(prop => !prop.startsWith("margin") && prop !== "position" && prop !== "z-index")) offenders.push(`${selector} { ${body!.trim()} }`);
    }
  }
  expect(offenders).toEqual([]);
});

test("quiet, trigger and accent own their hover and pressed fills, so the shared opaque rules skip them", () => {
  const css = read("./controls.css");
  const excluded = ':not([data-ui-variant="prominent"], [data-ui-variant="quiet"], [data-ui-variant="trigger"], [data-ui-variant="accent"], [data-ui-placement="chrome"])';
  expect(css).toContain(`:is(.doan-button, .doan-icon-button)${excluded}:hover:not(:disabled, [data-disabled], [aria-busy="true"]) { background: var(--affordance-subtle-hover); }`);
  expect(css).toContain(`:is(.doan-button, .doan-icon-button)${excluded}:is(:active, [aria-haspopup][aria-expanded="true"], [data-state="open"]):not(:disabled, [data-disabled], [aria-busy="true"]) { background: var(--affordance-subtle-pressed); }`);
  // A disabled Send keeps the disabled fill instead of vanishing like a ghost button.
  expect(css).toContain(':is(.doan-button, .doan-icon-button):not([data-ui-variant="prominent"], [data-ui-variant="subtle"], [data-ui-variant="panel"], [data-ui-variant="accent"]):is(:disabled, [data-disabled]) { background: transparent; }');
});

// DESIGN 'Busy action': shared hover and pressed fills skip data-disabled like native disabled; a busy confirm
// or Retry keeps its resting fill, so a control that cannot be pressed does not look pressable.
test("every shared hover and pressed fill skips a data-disabled or busy button as it skips a disabled one", () => {
  const css = read("./controls.css");
  const fills = css.split("\n").filter(line => /^\s*(:is\(\.doan-button, \.doan-icon-button\)|\.doan-button|\.doan-icon-button)[^{]*(:hover|:active|\[data-state="open"\])[^{]*:not\(:disabled/.test(line));
  expect(fills.length).toBe(14);
  for (const line of fills) expect(line, line).toContain(':not(:disabled, [data-disabled], [aria-busy="true"]) {');
  const styles = read("../styles.css");
  expect(styles).not.toMatch(/\.doan-button\[data-disabled\]:hover \{/);
});

test("panel rests on the panel white for a notice's inset fill, hovers one step darker, takes subtle's pressed fill and the shared disabled fill", () => {
  const css = read("./controls.css");
  expect(css).toContain(':is(.doan-button, .doan-icon-button)[data-ui-variant="panel"] { background: var(--surface-panel); }');
  // The panel hover comes after the shared opaque hover of the same weight, so it wins.
  const hover = ':is(.doan-button, .doan-icon-button)[data-ui-variant="panel"]:hover:not(:disabled, [data-disabled], [aria-busy="true"]) { background: var(--affordance-panel-hover); }';
  expect(css.indexOf(hover)).toBeGreaterThan(css.indexOf(':hover:not(:disabled, [data-disabled], [aria-busy="true"]) { background: var(--affordance-subtle-hover); }'));
  expect(read("../tokens.css")).toContain("--affordance-panel-hover: var(--neutral-3);");
  expect(css).not.toMatch(/:not\([^)]*\[data-ui-variant="panel"\][^)]*\):hover/);
  expect(css).not.toMatch(/:not\([^)]*\[data-ui-variant="panel"\][^)]*\):is\(:active/);
  expect(css).toMatch(/:not\(\[data-ui-variant="prominent"\], \[data-ui-variant="subtle"\], \[data-ui-variant="panel"\], \[data-ui-variant="accent"\]\):is\(:disabled, \[data-disabled\]\) \{ background: transparent; \}/);
});

test("quiet is the header capsule's backdrop with a blur, and steps one backdrop layer on hover and pressed", () => {
  const css = read("./controls.css");
  expect(rule(css, '.doan-button[data-ui-variant="quiet"]')).toBe("background: var(--affordance-backdrop-hover); -webkit-backdrop-filter: blur(var(--blur-md)); backdrop-filter: blur(var(--blur-md));");
  expect(css).toContain('.doan-button[data-ui-variant="quiet"]:hover:not(:disabled, [data-disabled], [aria-busy="true"]) { box-shadow: inset 0 0 0 100vmax var(--affordance-backdrop-hover); }');
  expect(css).toContain('.doan-button[data-ui-variant="quiet"]:is(:active, [aria-haspopup][aria-expanded="true"], [data-state="open"]):not(:disabled, [data-disabled], [aria-busy="true"]) { box-shadow: inset 0 0 0 100vmax var(--affordance-backdrop-pressed); }');
  expect(css).toMatch(/@media \(prefers-reduced-transparency: reduce\) \{\s*\.doan-button\[data-ui-variant="quiet"\] \{ background: var\(--affordance-subtle\); -webkit-backdrop-filter: none; backdrop-filter: none; \}/);
  expect(rule(css, ":is(.doan-button, .doan-icon-button)")).toContain("box-shadow var(--time-state) var(--ease-state)");
});

test("the xs button is 24px with caption type, 4/8 padding and 14px icons, before the trigger rule", () => {
  const css = read("./controls.css");
  expect(rule(css, '.doan-button[data-ui-size="xs"]')).toBe("min-height: var(--size-control-xs); padding: var(--space-1) var(--space-2); gap: var(--space-1); font-size: var(--type-caption-size); line-height: var(--type-caption-line-height); letter-spacing: var(--type-caption-letter-spacing);");
  expect(rule(css, '.doan-button[data-ui-size="xs"] > svg')).toBe("width: var(--size-icon-sm); height: var(--size-icon-sm);");
  // Trigger keeps its 8px inline padding at every size, so it must still come after the size rules.
  expect(css.indexOf('.doan-button[data-ui-variant="trigger"] {')).toBeGreaterThan(css.indexOf('.doan-button[data-ui-size="xs"] {'));
  expect(read("../tokens.css")).toContain("--size-control-xs: 24px;");
});

test("trigger has no fill at rest, 8px inline padding after the size rules, and the backdrop fill on hover and open", () => {
  const css = read("./controls.css");
  expect(rule(css, '.doan-button[data-ui-variant="trigger"]')).toBe("padding-inline: var(--space-2);");
  expect(css.indexOf('.doan-button[data-ui-variant="trigger"] {')).toBeGreaterThan(css.indexOf('.doan-button[data-ui-size="lg"] {'));
  expect(css).toContain('.doan-button[data-ui-variant="trigger"]:hover:not(:disabled, [data-disabled], [aria-busy="true"]) { background: var(--affordance-backdrop-hover); }');
  expect(css).toContain('.doan-button[data-ui-variant="trigger"]:is([aria-haspopup][aria-expanded="true"], [data-state="open"]):not(:disabled, [data-disabled], [aria-busy="true"]) { background: var(--affordance-backdrop-hover); }');
  expect(css).toContain('.doan-button[data-ui-variant="trigger"]:active:not(:disabled, [data-disabled], [aria-busy="true"]) { background: var(--affordance-backdrop-pressed); }');
});

test("icon button size xs is a 24px pill with the small icon; variant accent is the violet fill", () => {
  const css = read("./controls.css");
  expect(rule(css, '.doan-icon-button[data-ui-size="xs"]')).toBe("width: var(--size-control-xs); height: var(--size-control-xs); border-radius: var(--radius-pill);");
  expect(rule(css, '.doan-icon-button[data-ui-size="xs"] > svg')).toBe("width: var(--size-icon-sm); height: var(--size-icon-sm);");
  expect(rule(css, '.doan-icon-button[data-ui-variant="accent"]')).toBe("border-radius: var(--radius-pill); background: var(--affordance-accent); color: var(--text-on-accent);");
  // An aria-disabled Send drawn disabled (data-disabled, its reason in the tooltip) keeps the disabled fill under the pointer.
  expect(css).toContain('.doan-icon-button[data-ui-variant="accent"]:hover:not(:disabled, [data-disabled], [aria-busy="true"]) { background: var(--affordance-accent-hover); }');
  expect(css).toContain('.doan-icon-button[data-ui-variant="accent"]:is(:active, [aria-haspopup][aria-expanded="true"], [data-state="open"]):not(:disabled, [data-disabled], [aria-busy="true"]) { background: var(--affordance-accent-pressed); }');
  // The accent resting fill must come before the shared disabled rule of equal weight, which then wins.
  expect(css.indexOf('.doan-icon-button[data-ui-variant="accent"] {')).toBeLessThan(css.indexOf(":is(.doan-button, .doan-icon-button):is(:disabled, [data-disabled]) {"));
});

test("a toast puts its message and action on one row and sits at the window's bottom-right", () => {
  const surfaces = read("./surfaces.css");
  expect(rule(surfaces, ".doan-toast")).toBe("display: flex;\n  align-items: center;\n  gap: var(--space-3);\n  width: min(384px, calc(100vw - 2 * var(--space-4)));\n  padding: var(--space-3);\n  overflow-wrap: anywhere;");
  expect(rule(surfaces, ".doan-toast .msg")).toContain("flex: 1; min-width: 0;");
  const styles = read("../styles.css");
  expect(rule(styles, ".toast")).toBe("position: absolute; right: var(--space-4); bottom: var(--space-4); z-index: 6;");
  expect(styles).not.toContain("~ .toast");
});

test("menu rows are 32px from the primitive: 6px block insets around the 20px line, with no local project-menu override", () => {
  expect(rule(read("./surfaces.css"), ".doan-menu-item")).toContain("min-height: var(--size-control-sm);\n  padding: var(--space-1h) var(--space-3);");
  expect(read("../styles.css")).not.toMatch(/\.shell-project-menu \.doan-menu-item[^{]*\{[^}]*padding-block/);
});

test("the switch is a 36 × 20 button[role=switch] with a 14px thumb as its own constants, prominent when on", () => {
  const css = read("./controls.css");
  const track = rule(css, '.doan-switch[role="switch"]');
  expect(track).toContain("width: 36px;\n  height: 20px;\n  padding: 2px;");
  expect(track).toContain("box-sizing: border-box;");
  expect(track).toContain("border: 1px solid var(--border-standard);");
  expect(track).toContain("border-radius: var(--radius-pill);");
  expect(track).toContain("background: var(--affordance-subtle-hover);");
  expect(track).not.toContain("--size-icon");
  const thumb = rule(css, '.doan-switch[role="switch"]::before');
  expect(thumb).toContain("width: 14px;\n  height: 14px;");
  expect(thumb).toContain("background: var(--text-on-prominent);");
  expect(thumb).not.toContain("--size-icon");
  expect(css).toContain('.doan-switch[role="switch"][aria-checked="true"] { border-color: var(--affordance-prominent); background: var(--affordance-prominent); }');
  expect(css).toContain('.doan-switch[role="switch"][aria-checked="true"]::before { transform: translateX(16px); }');
});

test("a disabled switch takes the disabled fill and keeps its position; focus shows the shared ring", () => {
  const css = read("./controls.css");
  expect(css).toContain('.doan-switch[role="switch"]:disabled { border-color: transparent; background: var(--affordance-disabled); cursor: default; }');
  expect(css).toContain('.doan-switch[role="switch"]:disabled::before { background: var(--surface-panel); box-shadow: none; }');
  expect(css).toContain('.doan-switch[role="switch"]:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 2px; }');
  const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce) {"));
  expect(reduced).toMatch(/^@media \(prefers-reduced-motion: reduce\) \{(\n  [^\n]*)*\n  \.doan-switch\[role="switch"\], \.doan-switch\[role="switch"\]::before \{ transition: none; \}\n\}/);
});

test("a settings group is a bordered container of rows split by lines, and each row is a title column and a trailing control", () => {
  const css = read("./surfaces.css");
  const group = rule(css, ".doan-settings-group");
  expect(group).toContain("padding: 0 var(--space-4);");
  expect(group).toContain("border: 1px solid var(--border-standard);");
  expect(group).toContain("border-radius: var(--radius-container);");
  expect(css).toContain(".doan-settings-group > * + * { border-block-start: 1px solid var(--border-standard); }");
  const row = rule(css, ".doan-preference-row");
  expect(row).toContain("grid-template-columns: minmax(0, 1fr) auto;");
  // No row gap: a line under the row (a notice, a helper) sets its own distance.
  expect(row).toContain("gap: 0 var(--space-4);");
  expect(row).toContain("padding: var(--space-3) 0;");
  expect(rule(css, ".doan-preference-row-content")).toContain("gap: var(--space-half);");
  expect(rule(css, ".doan-preference-row-label")).toContain("font-size: var(--type-body-sm-size);");
  expect(rule(css, ".doan-preference-row-label")).toContain("font-weight: var(--type-weight-medium);");
  expect(rule(css, ".doan-preference-row-description")).toContain("font-size: var(--type-caption-size);");
  expect(rule(css, ".doan-preference-row-description")).toContain("color: var(--text-subtle);");
  expect(rule(css, ".doan-preference-row-trailing")).toContain("justify-content: flex-end;");
  expect(css).toContain(".doan-preference-row[data-disabled] :is(.doan-preference-row-label, .doan-preference-row-description) { color: var(--text-disabled); }");
});

test("in a narrow group a button control moves under the title; a switch stays beside it", () => {
  const css = read("./surfaces.css");
  expect(rule(css, ".doan-settings-group")).toContain("container-type: inline-size;");
  expect(css).toMatch(/@container \(max-width: 24rem\) \{\s*\.doan-preference-row-trailing:has\(button:not\(\[role="switch"\]\)\) \{ grid-column: 1 \/ -1; justify-content: flex-start; \}/);
});

// Radix copies the content's z-index onto its fixed portal wrapper; with none the wrapper paints
// under `.ov { z-index: 1 }`.
test("portalled floating surfaces stack above the Overview", () => {
  const surfaces = read("./surfaces.css");
  const layer = rule(surfaces, "[data-radix-popper-content-wrapper] > .doan-floating");
  expect(layer).not.toBeNull();
  const z = (text: string | null) => Number(/z-index:\s*(\d+)/.exec(text ?? "")?.[1] ?? NaN);
  const overview = /^\.ov \{[^}]*\}/m.exec(read("../styles.css"))![0];
  expect(z(layer)).toBeGreaterThan(z(overview));
});

// Chromium turns ::-webkit-scrollbar off once scrollbar-width or -color is set, so menus must set neither.
test("menus share the quiet scrollbar and keep its track inside their corners", () => {
  const css = read("./surfaces.css");
  expect(css).toContain(".doan-scroll { scrollbar-width: thin; scrollbar-color: transparent transparent; }");
  expect(css).not.toMatch(/doan-menu[^{]*\{[^}]*scrollbar-(width|color)/);
  expect(css).toContain(".doan-menu::-webkit-scrollbar { width: var(--space-2); height: var(--space-2); }");
  expect(css).toContain(".doan-menu::-webkit-scrollbar-thumb { border-radius: var(--radius-pill); background: var(--menu-scrollbar-thumb); }");
  expect(css).toContain(".doan-menu::-webkit-scrollbar-track { margin: var(--radius-container); }");
  expect(css).toContain('.doan-menu[data-ui-size="compact"]::-webkit-scrollbar-track { margin: var(--radius-row); }');
});

// DESIGN 'Scrollbars': not :focus-within (open dialogs and menus hold focus); menus count item focus; colour only.
// A menu inherits the thumb colour because Electron 45 does not repaint a thumb whose own :hover rule changes.
test("scrollbar thumbs show only while the scroller is hovered or holds keyboard focus", () => {
  const css = read("./surfaces.css");
  expect(rule(css, ".doan-scroll:is(:hover, :focus-visible, :has(:focus-visible))")).toBe("scrollbar-color: var(--scrollbar-thumb-quiet) transparent;");
  expect(rule(css, ".doan-menu:is(:hover, :has(:focus-visible))")).toBe("--menu-scrollbar-thumb: var(--scrollbar-thumb-quiet);");
  expect(css).toContain(":root { --menu-scrollbar-thumb: transparent; }");
  expect(css).not.toMatch(/^\.doan-menu:[^{\n]*::-webkit-scrollbar/m);
  expect(css).not.toMatch(/doan-(scroll|menu)[^{]*:focus-within/);
  expect(css).not.toMatch(/doan-(scroll|menu)[^{,]*:(hover|focus-visible)[^{]*\{[^}]*(scrollbar-width|width|height)\s*:/);
});

test("every modal dialog scrolls with the quiet scrollbar, and there is no second scrollbar class", async () => {
  const { readdirSync } = await import("node:fs");
  const dir = new URL("../", import.meta.url);
  const sources = readdirSync(dir).filter(name => name.endsWith(".tsx") && !name.includes(".test.")).map(name => [name, readFileSync(new URL(name, dir), "utf8")] as const);
  const dialogs = sources.flatMap(([name, text]) => [...text.matchAll(/<dialog [^>]*?className=(?:"([^"]*)"|\{([^}]*)\})/g)].map(match => [name, match[1] ?? match[2] ?? ""] as const)).filter(([, names]) => names.includes("doan-dialog"));
  expect(dialogs.length).toBeGreaterThanOrEqual(10);
  for (const [name, names] of dialogs) expect(`${name}: ${names}`).toContain("doan-scroll");
  for (const [, text] of sources) expect(text).not.toContain("native-scroll");
  expect(read("../styles.css")).not.toContain("native-scroll");
});

// A listbox row takes the menu fill from focus, or hover while the list has none; the `/` list keeps rows
// unfocusable and moves one highlight.
test("a focusable option row fills like a highlighted menu row while focused, or hovered when the list has no focus", () => {
  const css = read("./surfaces.css");
  // A row inside a role="group" section of the listbox (the Presets drawer's Doan presets tab) hovers the same way.
  expect(css).toContain('.doan-menu-item[role="option"][tabindex]:focus,\n[role="listbox"]:not(:has(:focus)) > .doan-menu-item[role="option"][tabindex]:hover,\n[role="listbox"]:not(:has(:focus)) > [role="group"] > .doan-menu-item[role="option"][tabindex]:hover { background: var(--affordance-floating-hover); }');
  expect(read("../styles.css")).not.toContain(".doan-frame-row:focus");
});

// The sidebar sits over native vibrancy, which backdrop-filter cannot sample, so its project menu takes the
// opaque popover fill.
test("the sidebar project menu is opaque while every other dropdown keeps the glass", () => {
  const styles = read("../styles.css");
  expect(rule(styles, ":is(.context-menu, .shell-side-menu).doan-floating")).toBe("background: var(--surface-popover); backdrop-filter: none;");
  // The shared context menu carries the opaque surface; only the sidebar's callers add its focus-ownership class.
  expect(read("../ShellSidebar.tsx")).toContain('className: "shell-project-menu shell-side-menu"');
  expect(read("../contextMenu.tsx")).toContain("className={`menu doan-floating doan-menu context-menu ${props.className}`}");
  // The Home and Overview worktree menus open over the opaque panel, where the glass works.
  for (const file of ["../HomeComposerView.tsx", "../ProjectOverview.tsx"]) expect(read(file)).not.toContain("shell-side-menu");
  expect(read("./surfaces.css")).toContain(".doan-floating { background: var(--surface-elevated-glass); backdrop-filter: blur(var(--blur-sm)); }");
});

// POSTMORTEM 2026-11-02 (menus under the Overview, Tab walking into the draft): `[hidden]` must keep winning,
// so neither layer nor marquee sets display, and the area keeps clipping.
test("the capture layer sits in the drag layer's place, under the canvas chrome and portalled surfaces", () => {
  const styles = read("../styles.css");
  const z = (text: string | null) => Number(/z-index:\s*(\d+)/.exec(text ?? "")?.[1] ?? NaN);
  const layer = rule(styles, ".capture-layer");
  expect(layer).toBe("position: absolute; inset: 0; z-index: 0; cursor: crosshair;");
  expect(z(layer)).toBe(z(rule(styles, ".drag-layer")));
  for (const chrome of [".doan-canvas-bottom", ".doan-canvas-top", ".doan-agent-glow"]) expect(z(layer)).toBeLessThan(z(rule(styles, chrome)));
  expect(z(layer)).toBeLessThan(z(rule(read("./surfaces.css"), "[data-radix-popper-content-wrapper] > .doan-floating")));
  expect(rule(styles, ".capture-marquee")).toBe("position: absolute; border: 1px solid var(--border-focus); box-shadow: 0 0 0 1px var(--surface-panel); background: var(--affordance-backdrop-hover); pointer-events: none;");
  expect(styles).not.toMatch(/\.capture-(layer|marquee)[^{]*\{[^}]*display/);
  expect(rule(styles, ".doan-canvas-panel > .area")).toContain("overflow: clip;");
});

// POSTMORTEM 2026-11-03 (focus dropped to body): hide with opacity only, so the focused tool keeps focus.
// !important beats the glow's animation; the CSP blocks inline <style>.
test("the capture snapshot hides app marks with opacity alone", () => {
  const styles = read("../styles.css");
  const hide = /\[data-capture-snapshot\] :is\(([^)]*(?:\([^)]*\)[^)]*)*)\) \{([^}]*)\}/.exec(styles);
  expect(hide).not.toBeNull();
  const targets = hide![1]!.split(",").map(target => target.trim());
  expect(targets.sort()).toEqual([".capture-marquee", ".doan-agent-artist", ".doan-agent-glow", ".doan-canvas-bottom", ".doan-canvas-top", ".overlay", ".toast", ".star-prompt", "[data-radix-popper-content-wrapper]", ".docked-buddy", ".doan-find"].sort());
  expect(hide![2]!.trim()).toBe("opacity: 0 !important;");
  expect(styles).not.toMatch(/\[data-capture-snapshot\][^{]*\{[^}]*(visibility|display)/);
});

// A tooltip is a label: it never takes a click, so a closing (fading) or open capsule over a neighbouring control
// does not swallow the click meant for that control.
test("tooltips never take pointer events", () => {
  expect(rule(read("./surfaces.css"), ".doan-tooltip")).toContain("pointer-events: none;");
  // Radix's positioned wrapper is the capsule's size and would still take the press.
  expect(rule(read("./surfaces.css"), "[data-radix-popper-content-wrapper]:has(> .doan-tooltip)")).toBe("pointer-events: none;");
});

// A toggle group wraps chrome icon buttons in one track. The raised item must beat the chrome :active rule
// (0,5,0), or the pointer press would swap the raised panel fill for the pressed backdrop.
test("a toggle group is a 2px track on the hover backdrop, its pressed item raised on the panel fill above the chrome states", () => {
  const css = read("./controls.css");
  expect(rule(css, ".doan-toggle-group")).toBe("display: flex;\n  padding: var(--space-half);\n  border-radius: var(--radius-chip);\n  background: var(--affordance-backdrop-hover);");
  const tokens = read("../tokens.css");
  for (const [name, value] of [["--space-half", "2px"], ["--radius-chip", "12px"], ["--radius-toolbar-icon", "10px"]]) expect(tokens).toContain(`${name}: ${value};`);
  expect(rule(css, '.doan-toggle-group .doan-icon-button[aria-pressed="false"]:not(:disabled)')).toBe("color: var(--text-subtle);");
  const pressed = '.doan-toggle-group[role="group"] .doan-icon-button[data-ui-placement="chrome"][aria-pressed="true"]:not(:disabled)';
  expect(rule(css, pressed)).toBe("background: var(--surface-panel); box-shadow: var(--shadow-panel); color: var(--text-standard);");
  // 0,6,0 against the chrome :active rule's 0,5,0, and after it, so hover and press keep the raised fill.
  expect(css.indexOf(pressed)).toBeGreaterThan(css.indexOf('.doan-icon-button[data-ui-placement="chrome"]:is(:active, [aria-haspopup][aria-expanded="true"], [data-state="open"]):not(:disabled) { background: var(--affordance-backdrop-pressed); }'));
  // The unpressed ink skips a disabled item, whose ink the shared disabled rule sets at lower weight.
  expect(css.indexOf(':is(.doan-button, .doan-icon-button):is(:disabled, [data-disabled]) { background: var(--affordance-disabled)')).toBeGreaterThan(-1);
});

// Every sheet the renderer loads: the pages' stylesheet links and their relative @imports, so a new sheet is read too.
function loadedSheets(): { name: string; css: string }[] {
  const root = new URL("../", import.meta.url), seen = new Set<string>(), out: { name: string; css: string }[] = [];
  const visit = (url: URL) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    const css = readFileSync(url, "utf8");
    out.push({ name: url.href.slice(root.href.length), css });
    for (const m of css.matchAll(/@import\s+"(\.{1,2}\/[^"]+)"/g)) visit(new URL(m[1]!, url));
  };
  for (const page of ["../index.html", "../prototype.html"]) {
    const url = new URL(page, import.meta.url);
    for (const m of readFileSync(url, "utf8").matchAll(/<link rel="stylesheet" href="([^"]+)"/g)) visit(new URL(m[1]!, url));
  }
  return out;
}
// Each style rule's selector list and declarations; at-rule preludes are skipped, nested rules read on their own.
function styleRules(css: string): { selectors: string[]; body: string }[] {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{([^{}]*)/g)]
    .map((m) => ({ list: (m[1] ?? "").trim(), body: m[2] ?? "" })).filter(({ list }) => !list.startsWith("@"))
    .map(({ list, body }) => ({ selectors: splitTop(list, (c) => c === ","), body }));
}
// Splits at depth 0 (outside () and []), dropping empty pieces.
function splitTop(text: string, at: (c: string) => boolean): string[] {
  const out: string[] = []; let depth = 0, from = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? ",";
    if (c === "(" || c === "[") depth++; else if (c === ")" || c === "]") depth--;
    else if (i === text.length || (depth === 0 && at(c))) { out.push(text.slice(from, i).trim()); from = i + 1; }
  }
  return out.filter(Boolean);
}
// Compounds and combinators in order, split outside () and []: ".a > .b .c" → [".a", ">", ".b", " ", ".c"].
function compounds(selector: string): string[] {
  const out: string[] = []; let depth = 0, current = "", combinator = "";
  const flush = () => { if (!current) return; if (out.length) out.push(combinator || " "); out.push(current); current = ""; combinator = ""; };
  for (const c of selector.trim()) {
    if (c === "(" || c === "[") depth++; else if (c === ")" || c === "]") depth--;
    if (depth === 0 && /[\s>+~]/.test(c)) { flush(); if (!/\s/.test(c)) combinator = c; continue; }
    current += c;
  }
  flush();
  return out;
}
const outsideParens = (compound: string) => compound.replace(/\((?:[^()]|\([^()]*\))*\)/g, "()");
const DS_CONTROL = /doan-(button|icon-button|menu-item)(?![\w-])/;

// Why a screen rule may reach a spinner inside a DS control, or null when its shape cannot: the spinner is the subject,
// named outside any pseudo-class, under a direct parent the rule names by class or id (a DS control is never a <p>),
// which is not a DS control. Any other selector that mentions a spinner fails rather than being skipped.
function spinnerReach(selector: string): string | null {
  if (!/doan-spinner(?![\w-])/.test(selector)) return null;
  if (selector.includes("&")) return "nested";
  const parts = compounds(selector), subject = parts.at(-1)!;
  if (!/\.doan-spinner(?![\w-])/.test(outsideParens(subject)) || /doan-spinner/.test(subject.replace(/\.doan-spinner(?![\w-])/, "")) || parts.slice(0, -1).some((p) => /doan-spinner/.test(p))) return "spinner is not the plain subject";
  if (parts.at(-2) !== ">") return "no direct parent";
  const parent = parts.at(-3)!;
  if (!/[.#]/.test(outsideParens(parent)) && !/^p$/.test(parent)) return "parent names no class or id";
  if (DS_CONTROL.test(parent)) return "parent is a DS control";
  return null;
}

// One shared rule draws every spinner inside a button or menu row in its ink. A screen rule reaches only a spinner
// whose direct parent it names, and never one directly inside a DS control, so it cannot override the shared rule.
test("a spinner inside a button or menu row is 14px in its ink, from one shared rule no screen rule reaches", () => {
  const css = read("./controls.css");
  expect(rule(css, ":is(.doan-button, .doan-icon-button, .doan-menu-item) > .doan-spinner"))
    .toBe("width: var(--size-icon-sm); height: var(--size-icon-sm); border-color: color-mix(in srgb, currentColor 30%, transparent); border-top-color: currentColor;");
  for (const selector of [".canvas-status > * > .doan-spinner", ".x > button > .doan-spinner", ".x > [aria-busy] > .doan-spinner", ".x > :not(p) > .doan-spinner",
    ".x > :is(.y) > .doan-spinner", "& > .doan-spinner", ":where(.doan-spinner, .c)", ":is(.doan-spinner, .c)", ".x .doan-spinner", ".x > .doan-button.y > .doan-spinner",
    ".doan-spinner", ".x:has(.doan-spinner) > .y", ".x > .y > :is(.doan-spinner)"]) expect(spinnerReach(selector), selector).not.toBeNull();
  for (const selector of [".row-slot > .doan-spinner", ".canvas-status > p > .doan-spinner", ".conversation-thread .msg-sending > .doan-spinner", ".x > .y:not(.z) > .doan-spinner.w"])
    expect(spinnerReach(selector), selector).toBeNull();
  const sheets = loadedSheets().filter(({ name }) => name !== "ds/controls.css");
  expect(sheets.map(({ name }) => name)).toEqual(expect.arrayContaining(["styles.css", "doany.css", "ds/surfaces.css"]));
  let spinnerRules = 0;
  for (const { name, css: sheet } of sheets) for (const { selectors } of styleRules(sheet)) for (const selector of selectors) {
    if (!/doan-spinner/.test(selector)) continue;
    spinnerRules++;
    expect(spinnerReach(selector), `${name}: ${selector}`).toBeNull();
  }
  expect(spinnerRules).toBeGreaterThan(0);
});

// POSTMORTEM 2026-11-26 (aria-disabled Send kept its dark label): a screen rule that inks a DS button, icon button or menu
// row loads after the shared disabled rule and wins at the same weight, so it names a disabled state (excluding it, or
// drawing it). The rules below name none; each control is never natively disabled or data-disabled, or keeps its ink on
// purpose, as noted.
test("screen rules that ink a DS control leave its disabled ink to the shared rule", () => {
  const unchecked = new Set([
    ".ob-steps .doan-button.current", // the current step is never disabled
    ":is(.ob-steps .doan-button, .shell-modes button).current",
    ".shell-projects-action.doan-icon-button", // aria-disabled only, drawn by its own rule
    ".shell-more.doan-icon-button",
    ".composer-tools > .doan-icon-button:not(.composer-send)", // :disabled restated below; never data-disabled alone
    ':is(.doan-button.composer-permission, .doan-button.settings-select)[data-mode="bypass"]', // Full access keeps its danger ink
    ".doan-button.composer-permission[data-warning]",
    ".conversation-thread .md-code .doan-icon-button",
    ".conversation-thread .marker .doan-button", // :disabled restated below
    ".conv-menu .doan-menu-item.current",
    ".conv-delete.doan-icon-button", // aria-disabled only, drawn by its own rule
    ".cv-delete.doan-icon-button",
    ".doan-canvas-head .doan-icon-button", // :disabled restated below; Radix sets data-disabled with disabled
    ".doan-canvas-tools .doan-icon-button", // aria-disabled only, drawn by its own rule
    ".doan-conv-head .doan-icon-button",
    ".conversation-thread .ap-head .doan-icon-button",
    ".doan-find .doan-icon-button", // aria-disabled only, drawn by its own rule
    ".doan-agent .doan-button.doan-agent-action",
  ]);
  const found: string[] = [];
  for (const { name, css } of loadedSheets().filter(({ name }) => !name.startsWith("ds/"))) for (const { selectors, body } of styleRules(css)) {
    if (!/(^|;)\s*(color|background|background-color|border-color)\s*:/.test(body)) continue;
    for (const selector of selectors) {
      const subject = compounds(selector).at(-1)!;
      if (DS_CONTROL.test(subject) && !subject.includes("::") && !subject.includes("disabled")) found.push(`${name}: ${selector}`);
    }
  }
  expect(found.filter((at) => !unchecked.has(at.slice(at.indexOf(": ") + 2))), "inks a DS control without a disabled state").toEqual([]);
  expect([...unchecked].filter((selector) => !found.some((at) => at.endsWith(`: ${selector}`))), "no longer found").toEqual([]);
});

// Unavailable controls, busy ones included, use the arrow cursor.
test("unavailable controls use the default cursor: no not-allowed or progress cursor in the renderer's styles", () => {
  const css = read("./controls.css");
  expect(rule(css, ":is(.doan-button, .doan-icon-button):is(:disabled, [data-disabled])")).toBe("background: var(--affordance-disabled); color: var(--text-disabled); cursor: default;");
  expect(rule(css, ':is(.doan-button, .doan-icon-button)[aria-disabled="true"]')).toBe("cursor: default;");
  expect(rule(css, ":is(.doan-input, .doan-textarea):disabled")).toBe("background: var(--affordance-disabled); color: var(--text-disabled); cursor: default;");
  expect(css).toContain(".doan-checkbox:is(:disabled, [data-disabled]) { border-color: var(--affordance-disabled); background: var(--affordance-disabled); color: var(--text-disabled); cursor: default; }");
  for (const name of ["./controls.css", "./surfaces.css", "../styles.css"]) {
    expect(read(name), name).not.toContain("not-allowed");
    expect(read(name), name).not.toContain("cursor: progress");
  }
});

test("an unavailable conversation title trigger takes the disabled ink and no hover or pressed fill", () => {
  const styles = read("../styles.css");
  expect(rule(styles, '.ov-title.doan-button[aria-disabled="true"]')).toBe("color: var(--text-disabled);");
  expect(rule(styles, '.ov-title.doan-button[data-ui-variant="trigger"][aria-disabled="true"]:is(:hover, :active)')).toBe("background: transparent;");
});

test("zoom and history buttons at their limit take the disabled ink and no hover or pressed fill", () => {
  const styles = read("../styles.css");
  expect(styles).toContain('.doan-canvas-zoom > .doan-icon-button[aria-disabled="true"] { color: var(--text-disabled); }');
  // Prefixed by the tools group so it outweighs the shared pressed rule, whose :is() counts its two-attribute argument.
  expect(styles).toContain('.doan-canvas-head-tools .doan-canvas-zoom > .doan-icon-button[aria-disabled="true"]:is(:hover, :active) { background: transparent; }');
  expect(styles).toContain('.shell-top .shell-history .doan-icon-button[aria-disabled="true"]:active { background: transparent; }');
});

// The trailing label option: the field wraps the text control and its label, so typed text never runs under the label;
// the input's size, fill, corner and focus edge stay the shared input's.
test("an input with a trailing label keeps the input's focus edge on the field", () => {
  const css = read("./controls.css");
  expect(rule(css, ".doan-input[data-ui-trailing]")).toBe("display: flex; align-items: center; padding-block: 0;");
  expect(rule(css, ".doan-input[data-ui-trailing]:focus-within")).toBe("border-color: var(--border-prominent);");
  expect(rule(css, ".doan-input-label")).toContain("font-variant-numeric: tabular-nums;");
  expect(rule(css, ".doan-input-label")).toContain("color: var(--text-subtle);");
});
