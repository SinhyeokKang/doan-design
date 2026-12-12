import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Frame } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build, type Rolldown } from "vite";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";

// The sidebar's row menus in Chromium with styles.css: right-click and Ctrl-click on the rows that have a menu button,
// the Sort by menu of group heads and folder rows, focus after a sort, and the button's place over the status slot.
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
// Tailwind's sr-only, which styles.css takes from its @import that a plain stylesheet cannot load.
const SR_ONLY = ".sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border-width: 0; }";
const css = [readFileSync(here("./tokens.css"), "utf8"), readFileSync(here("./ds/controls.css"), "utf8"), readFileSync(here("./ds/surfaces.css"), "utf8"), readFileSync(here("./styles.css"), "utf8"), SR_ONLY].join("\n");

let dom: ElectronDom;
let script: string;

beforeAll(async () => {
  const entry = fileURLToPath(new URL("./sidebar-menus-probe.tsx", import.meta.url));
  const result = await build({ configFile: false, logLevel: "silent", define: { __DOAN_BUILD_YEAR__: JSON.stringify(new Date().getFullYear()), "process.env.NODE_ENV": JSON.stringify("development") }, plugins: [{
    name: "sidebar-menus-probe", enforce: "pre",
    // NameTip counts its renders (one per drawn row's name), so a test can see which rows a render redrew.
    resolveId(id, importer) { if (id === entry) return entry; if (id === "./NameTip" && importer?.endsWith("ShellSidebar.tsx")) return "\0counted-nametip"; },
    load(id) {
      if (id === "\0counted-nametip") return `import { NameTip as Real } from ${JSON.stringify(fileURLToPath(new URL("./NameTip.tsx", import.meta.url)))}; export function NameTip(props) { window.NAMETIPS = (window.NAMETIPS ?? 0) + 1; return Real(props); }`;
      if (id !== entry) return;
      return `
        import { useState } from "react";
        import { createRoot } from "react-dom/client";
        import { ShellSidebar } from "./ShellSidebar";
        import { TooltipProvider } from "./components/ui/tooltip";
        import { chooseOrder } from "./canvasOrder";
        const row = (path, mtimeMs) => ({ path, url: "u-" + path, id: path, mtimeMs });
        // Last edited: inputs (its z-select is newest), b-color, a-type; inside inputs z-select, a-button.
        window.CANVASES = [row(".doan/ds/b-color.html", 30), row(".doan/ds/a-type.html", 10), row(".doan/ds/inputs/z-select.html", 50), row(".doan/ds/inputs/a-button.html", 20)];
        const count = name => { document.body.dataset[name] = String(Number(document.body.dataset[name] ?? 0) + 1); };
        function Probe() {
          const [state, setState] = useState({ canvases: window.CANVASES, sort: undefined, locked: false, folders: [".doan/ds/inputs"], groups: undefined, slots: undefined, height: 540 });
          window.set = patch => setState(previous => ({ ...previous, ...patch }));
          const loaded = state.loaded ?? "/w/a";
          const card = { key: "p", name: "demo", rows: [{ path: "/w/a", kind: "list", servedRev: 0, canvases: state.canvases }, ...(state.second ? [{ path: "/w/b", kind: "list", servedRev: 0, canvases: state.canvases }] : [])] };
          const project = { roots: card.rows.map(row => row.path), selectedRoot: loaded, expanded: true, folders: state.folders, ...(state.groups ? { groups: state.groups } : {}), ...(state.sort ? { sort: state.sort } : {}) };
          // others: more projects after demo, each { key, canvases, expanded, folders, groups }.
          const others = (state.others ?? []).map(other => ({ card: { key: other.key, name: other.key, rows: [{ path: "/w/" + other.key, kind: "list", servedRev: 0, canvases: other.canvases ?? [] }] },
            project: { roots: ["/w/" + other.key], selectedRoot: "/w/" + other.key, expanded: !!other.expanded, ...(other.folders ? { folders: other.folders } : {}), ...(other.groups ? { groups: other.groups } : {}) } }));
          const canvas = state.canvas ?? ".doan/ds/inputs/a-button.html";
          // Two or more conversations on the viewed canvas show its list.
          const conversations = state.conversations && { list: () => state.conversations.map((title, index) => ({ conversationId: "c" + index, canvas: { path: canvas, id: state.canvases.find(row => row.path === canvas)?.id }, title, owner: "doan", provider: "claude", fromHome: false, phase: "ended", unseen: false, queued: 0, working: false,
            lastActivityAt: new Date(Date.parse("2026-11-14T12:00:00.000Z") - index * 60_000).toISOString(), preview: "" })), shown: "c0", seen: new Set(), now: Date.parse("2026-11-14T12:00:00.000Z"), folded: false, bare: new Map(), fold: () => {}, open: () => {}, remove: () => {} };
          return <TooltipProvider><div style={{ display: "grid", width: state.width ?? 220, height: state.height }}>
            <ShellSidebar cards={state.demoLast ? [...others.map(other => other.card), card] : [card, ...others.map(other => other.card)]} projects={{ p: project, ...Object.fromEntries(others.map(other => [other.card.key, other.project])) }} loaded={loaded} canvas={canvas} homeDirectory={null}
              conversations={conversations} reorderable reorder={async (key, slot) => { document.body.dataset.reordered = key + " " + slot; return false; }}
              search={() => {}} toggle={() => count("toggled")} disclose={() => {}} toggleGroup={() => count("groupToggled")} setFolders={() => count("foldersSet")}
              worktree={() => {}} open={(_root, row) => { document.body.dataset.opened = row.path; }} overview={() => {}} action={() => {}} remove={async () => {}} projectSettings={() => {}}
              canvasMenu={{ blocked: () => false, exporting: () => false, exportCanvas: () => {}, copyPath: () => {}, trash: () => {} }} goHome={() => count("home")}
              markRead={{ saving: () => !!state.saving, mark: root => { document.body.dataset.marked = root; } }}
              pull={state.pull && { item: () => state.pull.item, press: () => { count("pulled"); return state.pull.refuse ?? null; } }}
              collapseAll={{ collapsible: !!state.collapsible, collapsed: state.collapsed ?? 0, run: () => { count("collapseRuns"); setState(previous => ({ ...previous, collapsible: false, collapsed: (previous.collapsed ?? 0) + 1 })); } }} addProjects={() => count("added")}
              slots={state.slots} locked={state.locked} lockReason={state.locked ? "Settings is in the middle of a change." : null}
              sort={(key, path, order) => { document.body.dataset.sorted = key + " " + path + " " + order; setState(previous => ({ ...previous, sort: chooseOrder(previous.sort, path, order) })); }} />
          </div></TooltipProvider>;
        }
        createRoot(document.querySelector("main")).render(<Probe />);
      `;
    },
  }], build: { write: false, lib: { entry, formats: ["iife"], name: "Probe" } } });
  script = ((Array.isArray(result) ? result[0] : result) as Rolldown.RolldownOutput).output[0].code;
  dom = await launchElectronDom();
}, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

type Patch = Record<string, unknown>;
async function probe(patch: Patch = {}): Promise<Frame> {
  const frame = await dom.load(`<!doctype html><meta charset="utf-8"><style>${css} body { margin: 0; }</style><main></main>`);
  frame.page().setDefaultTimeout(4_000);
  // The srcdoc frame is 300×150 by default; the menus need room to open where they are asked.
  await (await frame.frameElement()).evaluate(node => { (node as HTMLElement).style.cssText = "width: 780px; height: 560px; border: 0"; });
  await frame.addScriptTag({ content: script });
  await frame.getByRole("treeitem", { name: "demo" }).waitFor();
  if (Object.keys(patch).length) await set(frame, patch);
  return frame;
}
const set = (frame: Frame, patch: Patch) => frame.evaluate(patch => (window as unknown as { set(patch: Patch): void }).set(patch), patch);
const treeitem = (frame: Frame, name: string) => frame.getByRole("treeitem", { name, exact: true });
const visibleRows = (frame: Frame) => frame.evaluate(() => [...document.querySelectorAll('[role="treeitem"]')].map(row => row.getAttribute("aria-label")));
const focusedLabel = (frame: Frame) => frame.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName);
// After the menu's entry animation, which scales it from its origin.
const box = (frame: Frame, selector: string) => frame.locator(selector).evaluate(async node => { await Promise.all(node.getAnimations({ subtree: true }).filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished)); const r = node.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; });
// A right-click event as the engine sends it, so its default can be read back.
const contextDefaultPrevented = (frame: Frame, name: string) => frame.evaluate(name => {
  const row = [...document.querySelectorAll('[role="treeitem"], .shell-home-row')].find(item => (item.getAttribute("aria-label") ?? item.textContent) === name)!;
  const r = row.getBoundingClientRect();
  return !row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 10, button: 2 }));
}, name);
const radios = (frame: Frame) => frame.getByRole("menuitemradio").evaluateAll(items => items.map(item => [item.textContent, item.getAttribute("aria-checked")]));

test("group heads, the empty group's head included, and folder rows have a Sort by menu that checks the order in effect", { timeout: 60_000 }, async () => {
  const frame = await probe();
  for (const name of ["Design system menu", "Canvases menu", "inputs menu"]) expect(await frame.getByRole("button", { name, exact: true }).count(), name).toBe(1);
  await treeitem(frame, "Design system").hover();
  await frame.getByRole("button", { name: "Design system menu" }).click();
  const menu = frame.getByRole("menu", { name: "Design system menu" });
  await menu.waitFor();
  expect(await menu.getByRole("group", { name: "Sort by" }).count()).toBe(1);
  expect(await radios(frame)).toEqual([["Last edited", "true"], ["Name (A–Z)", "false"], ["Name (Z–A)", "false"]]);
  // The model picker's check: 12 wide in its 16px slot, not the menu's 16px icon size.
  expect(await menu.locator(".check-slot > svg").evaluate(node => [getComputedStyle(node).width, getComputedStyle(node).height])).toEqual(["12px", "16px"]);
  await frame.getByRole("menuitemradio", { name: "Name (A–Z)" }).click();
  await menu.waitFor({ state: "hidden" });
  expect(await frame.locator("body").getAttribute("data-sorted")).toBe("p .doan/ds name");
  // Under Name the group lists its folder and canvases by name.
  expect(await visibleRows(frame)).toEqual(["demo", "Design system", "a-type", "b-color", "inputs", "a-button", "z-select", "Canvases"]);
  // inputs has no order of its own, so its menu checks the inherited Name, unmarked.
  await treeitem(frame, "inputs").hover();
  await frame.getByRole("button", { name: "inputs menu" }).click();
  await frame.getByRole("menu", { name: "inputs menu" }).waitFor();
  expect(await radios(frame)).toEqual([["Last edited", "false"], ["Name (A–Z)", "true"], ["Name (Z–A)", "false"]]);
});

test("the project menu closes when its card's selected worktree moves while it is open, and focus goes back to its button", { timeout: 60_000 }, async () => {
  const frame = await probe({ second: true, saving: true });
  await frame.getByRole("button", { name: "demo menu" }).focus();
  await frame.page().keyboard.press("Enter");
  const menu = frame.getByRole("menu", { name: "demo menu" });
  await menu.waitFor();
  expect(await menu.getByRole("menuitem", { name: "Mark all as read" }).count()).toBe(1);
  await set(frame, { loaded: "/w/b" });
  await menu.waitFor({ state: "hidden" });
  await expect.poll(() => focusedLabel(frame)).toBe("demo menu");
  expect(await frame.locator("body").getAttribute("data-marked")).toBeNull();
});

test("the Sort by items carry their order's icon, and Name (Z–A) lists names descending, inherited by folders below", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await treeitem(frame, "Design system").hover();
  await frame.getByRole("button", { name: "Design system menu" }).click();
  const menu = frame.getByRole("menu", { name: "Design system menu" });
  await menu.waitFor();
  expect(await menu.locator(".sort-item > svg:first-child").evaluateAll(icons => icons.map(icon => [...icon.classList].find(name => name !== "lucide" && name.startsWith("lucide-"))))).toEqual(["lucide-calendar-arrow-down", "lucide-arrow-down-a-z", "lucide-arrow-down-z-a"]);
  expect(await menu.locator(".sort-item .check-slot > svg").count()).toBe(1);
  // 16px leading icons in subtle ink, left of the label; the check stays the 12px one at the row's end.
  expect(await menu.locator(".sort-item > svg:first-child").evaluateAll(icons => icons.map(icon => { const s = getComputedStyle(icon), label = icon.nextElementSibling!.getBoundingClientRect();
    return [s.width, s.height, s.color, icon.getBoundingClientRect().right <= label.left]; }))).toEqual(Array(3).fill(["16px", "16px", "rgb(82, 82, 82)", true]));
  await frame.getByRole("menuitemradio", { name: "Name (Z–A)" }).click();
  await menu.waitFor({ state: "hidden" });
  expect(await frame.locator("body").getAttribute("data-sorted")).toBe("p .doan/ds name-desc");
  expect(await visibleRows(frame)).toEqual(["demo", "Design system", "inputs", "z-select", "a-button", "b-color", "a-type", "Canvases"]);
});

test.each([
["demo", "demo menu"], ["a-type", "a-type menu"], ["Design system", "Design system menu"], ["inputs", "inputs menu"]
])("right-clicking the %s row opens its own menu at the pointer and focus returns to its button on close", { timeout: 60_000 }, async (row, menuName) => {
  const frame = await probe();
  expect(await contextDefaultPrevented(frame, row)).toBe(true);
  await frame.page().keyboard.press("Escape");
  // In the frame's own coordinates (a locator's boundingBox is the top window's).
  const target = treeitem(frame, row), at = await target.evaluate(node => { const r = node.getBoundingClientRect(); return { x: r.left, y: r.top }; });
  await target.click({ button: "right", position: { x: 24, y: 12 } });
  const menu = frame.getByRole("menu", { name: menuName });
  await menu.waitFor();
  const placed = await box(frame, '[role="menu"]'), point = { x: Math.round(at.x + 24), y: Math.round(at.y + 12) };
  expect(Math.abs(placed.x - point.x), JSON.stringify({ placed, point })).toBeLessThanOrEqual(1);
  expect(Math.abs(placed.y - point.y), JSON.stringify({ placed, point })).toBeLessThanOrEqual(1);
  // The row's button reads open while the menu shows, as when the button opened it (the modal menu hides it from roles).
  expect(await frame.locator(`button[aria-label="${menuName}"]`).getAttribute("aria-expanded")).toBe("true");
  await frame.page().keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await expect.poll(() => focusedLabel(frame)).toBe(menuName);
});

test("a right-click or Ctrl-click on a row never acts as its press: no canvas opens, no group or folder toggles", { timeout: 60_000 }, async () => {
  const frame = await probe();
  for (const row of ["a-type", "Design system", "inputs", "demo"]) {
    await treeitem(frame, row).click({ button: "right", position: { x: 24, y: 12 } });
    await frame.page().keyboard.press("Escape");
    // A Ctrl-click opens the row's own menu at the pointer, as a right-click does.
    const at = await treeitem(frame, row).evaluate(node => { const r = node.getBoundingClientRect(); return { x: Math.round(r.left + 24), y: Math.round(r.top + 12) }; });
    await treeitem(frame, row).click({ modifiers: ["Control"], position: { x: 24, y: 12 } });
    const menu = frame.getByRole("menu", { name: `${row} menu`, exact: true });
    await menu.waitFor();
    const placed = await box(frame, '[role="menu"]');
    expect([Math.abs(placed.x - at.x), Math.abs(placed.y - at.y)].every(gap => gap <= 1), JSON.stringify({ row, placed, at })).toBe(true);
    await frame.page().keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await expect.poll(() => focusedLabel(frame)).toBe(`${row} menu`);
  }
  const body = frame.locator("body");
  expect([await body.getAttribute("data-opened"), await body.getAttribute("data-group-toggled"), await body.getAttribute("data-folders-set"), await body.getAttribute("data-toggled")]).toEqual([null, null, null, null]);
});

test("the Home row has no menu: a right-click opens nothing and keeps its native default", { timeout: 60_000 }, async () => {
  const frame = await probe();
  expect(await contextDefaultPrevented(frame, "Home")).toBe(false);
  await frame.locator(".shell-home-row").click({ button: "right" });
  expect(await frame.getByRole("menu").count()).toBe(0);
});

test("while the page is locked a right-click opens what the row's button would: the project menu, and no canvas, group or folder menu", { timeout: 60_000 }, async () => {
  const frame = await probe({ locked: true });
  // Locked rows are aria-disabled, which Playwright waits on unless forced.
  for (const row of ["a-type", "Design system", "inputs"]) {
    await treeitem(frame, row).click({ button: "right", position: { x: 24, y: 12 }, force: true });
    expect(await frame.getByRole("menu").count(), row).toBe(0);
    expect(await frame.getByRole("button", { name: `${row} menu` }).getAttribute("aria-disabled"), row).toBe("true");
  }
  await treeitem(frame, "demo").click({ button: "right", position: { x: 24, y: 12 }, force: true });
  await frame.getByRole("menu", { name: "demo menu" }).waitFor();
});

test("Tab moves from a group head to its menu button, Enter and Space open it, Esc closes it back onto the button", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const head = treeitem(frame, "Design system"), button = frame.getByRole("button", { name: "Design system menu" });
  await head.focus();
  await frame.page().keyboard.press("Tab");
  await expect.poll(() => focusedLabel(frame)).toBe("Design system menu");
  // Keyboard focus on the button shows it in the row.
  expect(await button.evaluate(node => getComputedStyle(node).clipPath)).toBe("none");
  for (const key of ["Enter", " "]) {
    await frame.page().keyboard.press(key);
    await frame.getByRole("menu", { name: "Design system menu" }).waitFor();
    await frame.page().keyboard.press("Escape");
    await frame.getByRole("menu").waitFor({ state: "hidden" });
    await expect.poll(() => focusedLabel(frame)).toBe("Design system menu");
  }
  expect(await frame.locator("body").getAttribute("data-group-toggled")).toBeNull();
});

test("while locked the head's button stays in the focus order but opens nothing", { timeout: 60_000 }, async () => {
  const frame = await probe({ locked: true });
  await treeitem(frame, "inputs").focus();
  await frame.page().keyboard.press("Tab");
  await expect.poll(() => focusedLabel(frame)).toBe("inputs menu");
  await frame.page().keyboard.press("Enter");
  await frame.page().keyboard.press(" ");
  expect(await frame.getByRole("menu").count()).toBe(0);
});

test("at rest the button is hidden visually only; shown, it takes the closed head's count and status mark places, which stay named", { timeout: 60_000 }, async () => {
  const frame = await probe({ groups: { ds: false } });
  // Slots are a Map, set from inside the page.
  await frame.evaluate(() => (window as unknown as { set(patch: Record<string, unknown>): void }).set({ slots: new Map([["/w/a\n.doan/ds/a-type.html", { kind: "working", label: "Codex is working" }]]) }));
  const head = treeitem(frame, "Design system");
  const styles = () => head.evaluate(row => {
    const of = (selector: string) => getComputedStyle(row.querySelector(selector)!);
    return { button: [of(".shell-more").display, of(".shell-more").clipPath], count: of(".shell-group-count").clipPath, slot: of(".row-slot").clipPath, label: Math.round(row.querySelector(".shell-group-label")!.getBoundingClientRect().width) };
  });
  // The pointer may still be where an earlier test left it, over this row.
  await frame.page().mouse.move(790, 590);
  const rest = await styles();
  expect(rest.button[0]).not.toBe("none");
  expect(rest.button[1]).toBe("inset(50%)");
  expect([rest.count, rest.slot]).toEqual(["none", "none"]);
  await head.hover();
  const shown = await styles();
  expect([shown.button[1], shown.count, shown.slot]).toEqual(["none", "inset(50%)", "inset(50%)"]);
  // The label keeps (at least) its width at rest: the button never pushes it narrower.
  expect(shown.label).toBeGreaterThanOrEqual(rest.label);
  expect(await frame.getByRole("img", { name: "Codex is working" }).count()).toBe(1);
  const row = await box(frame, '[role="treeitem"][aria-label="Design system"]'), more = await box(frame, 'button[aria-label="Design system menu"]');
  expect(more.x + more.w, JSON.stringify({ row, more })).toBe(row.x + row.w);
});

test("choosing an order keeps focus on the row's button, the current canvas and open folders, and moves only the rows below", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await treeitem(frame, "inputs").focus();
  await frame.page().keyboard.press("Tab");
  await frame.page().keyboard.press("Enter");
  await frame.getByRole("menu", { name: "inputs menu" }).waitFor();
  await frame.getByRole("menuitemradio", { name: "Name (A–Z)" }).focus();
  await frame.page().keyboard.press("Enter");
  await frame.getByRole("menu").waitFor({ state: "hidden" });
  expect(await visibleRows(frame)).toEqual(["demo", "Design system", "inputs", "a-button", "z-select", "b-color", "a-type", "Canvases"]);
  await expect.poll(() => focusedLabel(frame)).toBe("inputs menu");
  expect(await treeitem(frame, "inputs").getAttribute("aria-expanded")).toBe("true");
  expect(await treeitem(frame, "a-button").getAttribute("aria-current")).toBe("location");
});

test("a sort that moves the focused row keeps its focus and scrolls it back into the list's view", { timeout: 60_000 }, async () => {
  const frame = await probe({ height: 200 });
  const row = treeitem(frame, "a-type");
  await row.focus();
  await set(frame, { sort: { ".doan/ds": "name" } });
  await expect.poll(() => visibleRows(frame)).toEqual(["demo", "Design system", "a-type", "b-color", "inputs", "a-button", "z-select", "Canvases"]);
  await expect.poll(() => focusedLabel(frame)).toBe("a-type");
  const shown = await frame.evaluate(() => {
    const list = document.querySelector(".shell-projects")!.getBoundingClientRect(), item = document.activeElement!.getBoundingClientRect();
    return item.top >= list.top - 0.5 && item.bottom <= list.bottom + 0.5;
  });
  expect(shown).toBe(true);
});

test("a folder that vanishes while its menu is open closes the menu and hands focus to the row before it", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await treeitem(frame, "inputs").focus();
  await frame.page().keyboard.press("Tab");
  await frame.page().keyboard.press("Enter");
  await frame.getByRole("menu", { name: "inputs menu" }).waitFor();
  await frame.evaluate(() => { const w = window as unknown as { CANVASES: { path: string }[]; set(patch: Record<string, unknown>): void }; w.set({ canvases: w.CANVASES.filter(row => !row.path.includes("/inputs/")) }); });
  await frame.getByRole("menu").waitFor({ state: "hidden" });
  await expect.poll(() => focusedLabel(frame)).toBe("Design system");
});

test("a sort leaves focus where it is when it was not on a sidebar row: a page focused elsewhere is not pulled back", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await treeitem(frame, "a-type").focus();
  await frame.evaluate(() => (document.activeElement as HTMLElement).blur());
  await set(frame, { sort: { ".doan/ds": "name" } });
  await expect.poll(() => visibleRows(frame)).toEqual(["demo", "Design system", "a-type", "b-color", "inputs", "a-button", "z-select", "Canvases"]);
  expect(await frame.evaluate(() => document.activeElement === document.body)).toBe(true);
});

test("an unavailable Mark all as read keeps its place after Overview, its 16px icon on the label's line and its reason 2px under it", { timeout: 60_000 }, async () => {
  const frame = await probe({ saving: true });
  await frame.getByRole("button", { name: "demo menu" }).focus();
  await frame.page().keyboard.press("Enter");
  const menu = frame.getByRole("menu", { name: "demo menu" });
  await menu.waitFor();
  // The probe's worktree has nothing unread, so only a save in flight keeps the item, unavailable with that reason.
  const read = await menu.locator('.doan-menu-item[aria-label="Mark all as read"]').evaluate(item => {
    const icon = item.querySelector(":scope > svg")!, label = item.querySelector(".shell-menu-text > span")!, reason = item.querySelector(".shell-menu-reason")!;
    const top = item.getBoundingClientRect().top, px = (el: Element) => getComputedStyle(el);
    return { disabled: item.getAttribute("aria-disabled"), previous: item.previousElementSibling?.textContent, icon: [[...icon.classList].includes("lucide-check-check"), px(icon).width, px(icon).height, px(icon).color, icon.getBoundingClientRect().top - top],
      label: [label.textContent, label.getBoundingClientRect().top - top, label.getBoundingClientRect().height], reason: [reason.textContent, reason.getBoundingClientRect().top - label.getBoundingClientRect().bottom, px(reason).fontSize, px(reason).lineHeight, px(reason).color] };
  });
  expect(read).toEqual({ disabled: "true", previous: "Overview", icon: [true, "16px", "16px", "rgb(149, 149, 149)", 8], label: ["Mark all as read", 6, 20], reason: ["Saving read state…", 2, "12px", "16px", "rgb(95, 95, 95)"] });
  // With nothing unread and no save in flight the item is not drawn.
  await set(frame, { saving: false });
  await expect.poll(() => menu.getByRole("menuitem", { name: "Mark all as read" }).count()).toBe(0);
});

// Pull's place and lines (draft worktree-pull 'menu-available', 'menu-unavailable', 'menu-refused').
const pullItem = (frame: Frame) => frame.getByRole("menu", { name: "demo menu" }).locator(".doan-menu-item").filter({ hasText: /^Pull/ });
async function openProjectMenu(frame: Frame) {
  await frame.getByRole("button", { name: "demo menu" }).focus();
  await frame.page().keyboard.press("Enter");
  await frame.getByRole("menu", { name: "demo menu" }).waitFor();
}
const pullLayout = (frame: Frame) => pullItem(frame).evaluate(item => {
  const icon = item.querySelector(":scope > svg")!, label = item.querySelector(".shell-menu-text > span"), line = item.querySelector(".shell-menu-reason");
  const top = item.getBoundingClientRect().top, px = (el: Element) => getComputedStyle(el);
  return { previous: item.previousElementSibling?.textContent, disabled: item.getAttribute("aria-disabled"), described: line ? item.getAttribute("aria-describedby") === line.id : null,
    icon: [[...icon.classList].includes("lucide-arrow-down-to-line"), px(icon).width, Math.round(icon.getBoundingClientRect().top - top)],
    label: label && Math.round(label.getBoundingClientRect().top - top), line: line && [line.textContent, Math.round(line.getBoundingClientRect().top - label!.getBoundingClientRect().bottom), px(line).fontSize, px(line).lineHeight, px(line).whiteSpace, px(line).textOverflow, Math.round(line.getBoundingClientRect().height)] };
});

test("Pull sits after Overview with its upstream on one cut line under the label, its icon on the label's line, or as one line before any upstream", { timeout: 60_000 }, async () => {
  const frame = await probe({ pull: { item: { disabled: false, line: "origin/feature/very-long-branch-name-for-the-new-onboarding" } } });
  await openProjectMenu(frame);
  expect(await pullLayout(frame)).toEqual({ previous: "Overview", disabled: null, described: true, icon: [true, "16px", 8], label: 6,
    line: ["origin/feature/very-long-branch-name-for-the-new-onboarding", 2, "12px", "16px", "nowrap", "ellipsis", 16] });
  await set(frame, { pull: { item: { disabled: false, line: null } } });
  await expect.poll(() => pullItem(frame).evaluate(item => [item.textContent, item.querySelector(".shell-menu-reason"), item.getAttribute("aria-describedby")])).toEqual(["Pull", null, null]);
});

test("an unavailable Pull wraps its reason and does not run; a locked sidebar's Pull has no line of its own", { timeout: 60_000 }, async () => {
  const frame = await probe({ pull: { item: { disabled: true, line: "An agent in this worktree is waiting for your answer." } } });
  await openProjectMenu(frame);
  const layout = await pullLayout(frame);
  expect(layout).toMatchObject({ disabled: "true", described: true, icon: [true, "16px", 8], label: 6 });
  expect(layout.line!.slice(0, 5)).toEqual(["An agent in this worktree is waiting for your answer.", 2, "12px", "16px", "normal"]);
  expect(layout.line![6]).toBeGreaterThan(16);
  await pullItem(frame).click({ force: true });
  expect(await frame.locator("body").getAttribute("data-pulled")).toBeNull();
  expect(await frame.getByRole("menu", { name: "demo menu" }).count()).toBe(1);
  await set(frame, { pull: { item: { disabled: true, line: null } } });
  await expect.poll(() => pullItem(frame).evaluate(item => [item.textContent, item.getAttribute("aria-disabled")])).toEqual(["Pull", "true"]);
});

test("a refused press keeps the menu open with the reason as Pull's line; a press that starts closes it and focus goes back to the menu button", { timeout: 60_000 }, async () => {
  const frame = await probe({ pull: { item: { disabled: false, line: "origin/main" }, refuse: "An agent is working in this worktree." } });
  await openProjectMenu(frame);
  await pullItem(frame).click();
  expect(await frame.locator("body").getAttribute("data-pulled")).toBe("1");
  await expect.poll(() => pullLayout(frame)).toMatchObject({ disabled: "true", line: ["An agent is working in this worktree.", 2, "12px", "16px", "normal", "clip", 32] });
  await frame.page().keyboard.press("Escape");
  await frame.getByRole("menu", { name: "demo menu" }).waitFor({ state: "detached" });
  await set(frame, { pull: { item: { disabled: false, line: "origin/main" } } });
  await openProjectMenu(frame);
  expect(await pullLayout(frame)).toMatchObject({ disabled: null, line: ["origin/main", 2, "12px", "16px", "nowrap", "ellipsis", 16] });
  await pullItem(frame).focus();
  await frame.page().keyboard.press("Enter");
  await expect.poll(() => frame.locator("body").getAttribute("data-pulled")).toBe("2");
  await frame.getByRole("menu", { name: "demo menu" }).waitFor({ state: "detached" });
  await expect.poll(() => focusedLabel(frame)).toBe("demo menu");
});

test("a two-line worktree row puts its icon on the name's line, as the reasoned rows do", { timeout: 60_000 }, async () => {
  const frame = await probe({ second: true });
  await openProjectMenu(frame);
  const rows = await frame.getByRole("menu", { name: "demo menu" }).locator(".shell-worktree").evaluateAll(items => items.map(item => {
    const icon = item.querySelector(":scope > svg")!, name = item.querySelector(":scope > span > span")!, top = item.getBoundingClientRect().top;
    return [getComputedStyle(item).alignItems, Math.round(icon.getBoundingClientRect().top - top), Math.round(name.getBoundingClientRect().top - top)];
  }));
  expect(rows).toEqual([["flex-start", 8, 6], ["flex-start", 8, 6]]);
});

// Behaviour the sidebar keeps however many rows it draws (PRODUCT §5 item 1): keyboard moves to rows out of view, the
// Tab entry point, focus recovery, what a screen reader reads and where the rows and the drag's insertion line sit.
const many = (count: number, dir = ".doan/canvases/") => Array.from({ length: count }, (_, index) => {
  const name = `c-${String(index).padStart(3, "0")}`;
  return { path: `${dir}${name}.html`, url: `u-${name}`, id: name, mtimeMs: 10_000 - index };
});
// The focused element's box against the scrolled list's, in px.
const inView = (frame: Frame) => frame.evaluate(() => {
  const list = document.querySelector(".shell-projects")!.getBoundingClientRect(), item = document.activeElement!.getBoundingClientRect();
  return { top: Math.round(item.top - list.top), bottom: Math.round(list.bottom - item.bottom) };
});
const scrollTo = (frame: Frame, top: number) => frame.evaluate(top => { document.querySelector(".shell-projects")!.scrollTop = top; }, top);
// What a screen reader gets for each tree item: explicit aria-posinset and aria-setsize, else the item's place among the
// tree items of its nearest tree or group; the group name is the nearest named group's.
const readTree = (frame: Frame) => frame.evaluate(() => [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].map(item => {
  const container = item.parentElement!.closest('[role="group"], [role="tree"]')!;
  const siblings = [...container.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter(other => other.parentElement!.closest('[role="group"], [role="tree"]') === container);
  const posinset = Number(item.getAttribute("aria-posinset") ?? siblings.indexOf(item) + 1), setsize = Number(item.getAttribute("aria-setsize") ?? siblings.length);
  return [item.getAttribute("aria-label"), Number(item.getAttribute("aria-level")), item.getAttribute("aria-expanded"), posinset, setsize, item.closest('[role="group"][aria-label]')?.getAttribute("aria-label") ?? null];
}));
const errorRow = { path: ".doan/canvases/broken.html", url: "u-broken", error: { code: "bad", message: "Unreadable" } };
const MIXED = {
  canvases: [{ path: ".doan/ds/b-color.html", url: "u-b", id: "b", mtimeMs: 30 }, { path: ".doan/ds/inputs/a-button.html", url: "u-a", id: "a", mtimeMs: 20 }, errorRow],
  others: [{ key: "zeta" }, { key: "omega", expanded: true, canvases: [{ path: ".doan/canvases/x.html", url: "u-x", id: "x", mtimeMs: 2 }, { path: ".doan/canvases/y.html", url: "u-y", id: "y", mtimeMs: 1 }] }],
  conversations: ["One", "Two"],
};
// Three projects that fit the frame: demo's groups closed, zeta folded, omega with two rows.
const DRAG = { groups: { ds: false, canvases: false }, others: [{ key: "zeta" }, { key: "omega", expanded: true, groups: { ds: false }, canvases: [{ path: ".doan/canvases/x.html", url: "u-x", id: "x", mtimeMs: 2 }, { path: ".doan/canvases/y.html", url: "u-y", id: "y", mtimeMs: 1 }] }] };

test("End and Home move to rows out of view and scroll only as far as it takes; typeahead reaches them too", { timeout: 60_000 }, async () => {
  const frame = await probe({ height: 200, canvases: many(60), folders: [] });
  await treeitem(frame, "demo").focus();
  await frame.page().keyboard.press("End");
  await expect.poll(() => focusedLabel(frame)).toBe("c-059");
  expect((await inView(frame)).bottom).toBe(0);
  await frame.page().keyboard.press("Home");
  await expect.poll(() => focusedLabel(frame)).toBe("demo");
  expect((await inView(frame)).top).toBe(0);
  await frame.page().keyboard.type("c-03");
  await expect.poll(() => focusedLabel(frame)).toBe("c-030");
  expect((await inView(frame)).bottom).toBe(0);
  await frame.page().keyboard.press("ArrowUp");
  await expect.poll(() => focusedLabel(frame)).toBe("c-029");
  const place = await inView(frame);
  expect(place.top).toBeGreaterThanOrEqual(0); expect(place.bottom).toBeGreaterThanOrEqual(0);
});

test("Tab enters the tree at its roving row while that row is scrolled out of view", { timeout: 60_000 }, async () => {
  const frame = await probe({ height: 200, canvases: many(60), folders: [] });
  await treeitem(frame, "demo").focus();
  await frame.page().keyboard.press("End");
  await expect.poll(() => focusedLabel(frame)).toBe("c-059");
  // The heading's Add Projects is the last stop before the tree.
  await frame.getByRole("button", { name: "Add Projects", exact: true }).focus();
  await scrollTo(frame, 0);
  await frame.page().keyboard.press("Tab");
  expect(await focusedLabel(frame)).toBe("c-059");
});

test("a canvas row that leaves the list while its menu is open closes the menu and hands focus to the next row of its group", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await treeitem(frame, "b-color").focus();
  await frame.page().keyboard.press("Tab");
  await frame.page().keyboard.press("Enter");
  await frame.getByRole("menu", { name: "b-color menu" }).waitFor();
  await frame.evaluate(() => { const w = window as unknown as { CANVASES: { path: string }[]; set(patch: Record<string, unknown>): void }; w.set({ canvases: w.CANVASES.filter(row => !row.path.endsWith("b-color.html")) }); });
  await frame.getByRole("menu").waitFor({ state: "hidden" });
  await expect.poll(() => focusedLabel(frame)).toBe("a-type");
});

// A removal from outside (`doan remove`, a file change) can land while the window is in the background; activation then
// restores focus to the removed row's place, so the recovery is made again on the window's focus (POSTMORTEM 2026-11-17).
const inBackground = (frame: Frame) => frame.evaluate(() => { (document as unknown as { hasFocus(): boolean }).hasFocus = () => false; });
// Activation as the platform does it: focus lands on another control, then the window's focus event fires.
const activate = (frame: Frame) => frame.evaluate(async () => {
  (document.querySelector("button") as HTMLElement).focus();
  (document as unknown as { hasFocus(): boolean }).hasFocus = () => true;
  window.dispatchEvent(new Event("focus"));
  await new Promise(done => setTimeout(done, 20));
});

test("a canvas row removed while its menu is open in a background window keeps its recovered focus through activation", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await treeitem(frame, "b-color").focus();
  await frame.page().keyboard.press("Tab");
  await frame.page().keyboard.press("Enter");
  await frame.getByRole("menu", { name: "b-color menu" }).waitFor();
  await inBackground(frame);
  await frame.evaluate(() => { const w = window as unknown as { CANVASES: { path: string }[]; set(patch: Record<string, unknown>): void }; w.set({ canvases: w.CANVASES.filter(row => !row.path.endsWith("b-color.html")) }); });
  await frame.getByRole("menu").waitFor({ state: "hidden" });
  await expect.poll(() => focusedLabel(frame)).toBe("a-type");
  await activate(frame);
  expect(await focusedLabel(frame)).toBe("a-type");
});

test("a folder removed while its Sort by menu is open in a background window keeps its recovered focus through activation", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await treeitem(frame, "inputs").focus();
  await frame.page().keyboard.press("Tab");
  await frame.page().keyboard.press("Enter");
  await frame.getByRole("menu", { name: "inputs menu" }).waitFor();
  await inBackground(frame);
  await frame.evaluate(() => { const w = window as unknown as { CANVASES: { path: string }[]; set(patch: Record<string, unknown>): void }; w.set({ canvases: w.CANVASES.filter(row => !row.path.includes("/inputs/")) }); });
  await frame.getByRole("menu").waitFor({ state: "hidden" });
  await expect.poll(() => focusedLabel(frame)).toBe("Design system");
  await activate(frame);
  expect(await focusedLabel(frame)).toBe("Design system");
});

test("a project removed while its menu is open in a background window keeps its recovered focus through activation", { timeout: 60_000 }, async () => {
  const frame = await probe({ others: [{ key: "zeta" }, { key: "omega" }] });
  await frame.getByRole("button", { name: "zeta menu" }).focus();
  await frame.page().keyboard.press("Enter");
  await frame.getByRole("menu", { name: "zeta menu" }).waitFor();
  await inBackground(frame);
  await set(frame, { others: [{ key: "omega" }] });
  await frame.getByRole("menu").waitFor({ state: "hidden" });
  await expect.poll(() => focusedLabel(frame)).toBe("omega");
  await activate(frame);
  expect(await focusedLabel(frame)).toBe("omega");
});

test("closing the folder that holds focus hands it to the folder row",{ timeout: 60_000 }, async () => {
  const frame = await probe();
  await treeitem(frame, "a-button").focus();
  await set(frame, { folders: [] });
  await expect.poll(() => focusedLabel(frame)).toBe("inputs");
});

test("a file change that moves the focused row keeps focus on it", { timeout: 60_000 }, async () => {
  const rows = many(40);
  const frame = await probe({ height: 200, canvases: rows, folders: [] });
  await treeitem(frame, "demo").focus();
  await frame.page().keyboard.type("c-005");
  await expect.poll(() => focusedLabel(frame)).toBe("c-005");
  // c-005 becomes the oldest: Last edited moves it to the end of its group.
  await set(frame, { canvases: rows.map(row => row.id === "c-005" ? { ...row, mtimeMs: 1 } : row) });
  await expect.poll(() => visibleRows(frame).then(names => names.at(-1))).toBe("c-005");
  await expect.poll(() => focusedLabel(frame)).toBe("c-005");
});

test("the tree reads each row's name, level, expanded state, place among its siblings and the conversation list's name", { timeout: 60_000 }, async () => {
  const frame = await probe(MIXED);
  expect(await readTree(frame)).toEqual([
    ["demo", 1, "true", 1, 3, null],
    ["Design system", 2, "true", 1, 2, null], ["b-color", 3, null, 1, 2, null], ["inputs", 3, "true", 2, 2, null],
    ["a-button", 4, "true", 1, 1, null], ["One", 5, null, 1, 2, "Conversations"], ["Two", 5, null, 2, 2, "Conversations"],
    ["Canvases", 2, "true", 2, 2, null], ["broken", 3, null, 1, 1, null],
    ["zeta", 1, "false", 2, 3, null],
    ["omega", 1, "true", 3, 3, null], ["Design system", 2, "true", 1, 2, null], ["Canvases", 2, "true", 2, 2, null], ["x", 3, null, 1, 2, null], ["y", 3, null, 2, 2, null],
  ]);
});

test("rows, the empty group's line and the conversation list keep their places and sizes, an unreadable row adding no line", { timeout: 60_000 }, async () => {
  const frame = await probe({ ...MIXED, height: 900 });
  const boxes = await frame.evaluate(() => {
    const list = document.querySelector<HTMLElement>(".shell-projects")!, origin = list.getBoundingClientRect().top - list.scrollTop;
    return { height: list.scrollHeight, boxes: [...list.querySelectorAll<HTMLElement>('[role="treeitem"], .shell-empty, .shell-conv-list')].map(node => {
      const r = node.getBoundingClientRect(), lead = node.querySelector(":scope > .shell-lead, :scope > svg, :scope > .shell-conv-title");
      return [node.getAttribute("aria-label") ?? node.className, Math.round(r.top - origin), Math.round(r.left), Math.round(r.width), Math.round(r.height), ...(lead ? [Math.round(lead.getBoundingClientRect().left)] : [])];
    }) };
  });
  expect(boxes).toEqual(GEOMETRY);
});

test("a dragged project's insertion line sits centred in the gap before each place, and after the last block at the end", { timeout: 60_000 }, async () => {
  const frame = await probe(DRAG);
  const mouse = frame.page().mouse;
  const box = async (name: string) => (await treeitem(frame, name).boundingBox())!;
  const line = async () => { const node = frame.locator(".project-drop-line"); if (!await node.count()) return null; const b = await node.boundingBox(); return b && b.y + b.height / 2; };
  const demo = await box("demo"), zeta = await box("zeta"), omega = await box("omega"), y = await box("y");
  await mouse.move(demo.x + 60, demo.y + 16);
  await mouse.down();
  await mouse.move(demo.x + 60, demo.y + 30, { steps: 3 });
  // Over zeta's lower half: the place before omega.
  await mouse.move(zeta.x + 60, zeta.y + 24, { steps: 3 });
  await expect.poll(line).toBeCloseTo((zeta.y + zeta.height + omega.y) / 2, 0);
  // Over omega's last row's lower half: the end, 4px under the last block.
  await mouse.move(y.x + 60, y.y + 24, { steps: 3 });
  await expect.poll(line).toBeCloseTo(y.y + y.height + 4, 0);
  await mouse.up();
  await expect.poll(() => frame.locator("body").getAttribute("data-reordered")).toBe("p 3");
});

test("a project dragged to the top shows the line centred in the 8px under the Projects heading; over its own place none shows", { timeout: 60_000 }, async () => {
  const frame = await probe(DRAG);
  const mouse = frame.page().mouse;
  const line = async () => { const node = frame.locator(".project-drop-line"); if (!await node.count()) return null; const b = await node.boundingBox(); return b && b.y + b.height / 2; };
  const demo = (await treeitem(frame, "demo").boundingBox())!, omega = (await treeitem(frame, "omega").boundingBox())!;
  await mouse.move(omega.x + 60, omega.y + 16);
  await mouse.down();
  await mouse.move(omega.x + 60, omega.y + 30, { steps: 3 });
  await mouse.move(demo.x + 60, demo.y + 4, { steps: 3 });
  await expect.poll(line).toBeCloseTo(demo.y - 4, 0);
  await mouse.move(omega.x + 60, omega.y + 16, { steps: 3 });
  await expect.poll(line).toBeNull();
  await mouse.up();
  expect(await frame.locator("body").getAttribute("data-reordered")).toBeNull();
});

test("a drag held at the list's top edge scrolls it up and shows the line once the first place is in view", { timeout: 60_000 }, async () => {
  const frame = await probe({ canvases: many(40), folders: [], height: 300, others: [{ key: "zeta" }] });
  await scrollTo(frame, 100_000);
  const zeta = (await treeitem(frame, "zeta").boundingBox())!;
  const list = (await frame.locator(".shell-projects").boundingBox())!;
  const mouse = frame.page().mouse;
  await mouse.move(zeta.x + 60, zeta.y + 16);
  await mouse.down();
  await mouse.move(zeta.x + 60, zeta.y + 30, { steps: 3 });
  await mouse.move(zeta.x + 60, list.y + 2, { steps: 5 });
  await expect.poll(() => frame.evaluate(() => document.querySelector(".shell-projects")!.scrollTop), { timeout: 10_000 }).toBe(0);
  await expect.poll(() => frame.locator(".project-drop-line").count()).toBe(1);
  await mouse.up();
  await expect.poll(() => frame.locator("body").getAttribute("data-reordered")).toBe("zeta 0");
});
// At 220px: [name or class, top in the scrolled list, left, width, height, lead's left].
// A project's first group head starts 2px under its row; a conversation row's title follows its 14px logo and the 8px gap.
const GEOMETRY = { height: 604, boxes: [
  ["demo", 32, 8, 204, 32, 18],
  ["Design system", 66, 8, 204, 32, 18],
  ["b-color", 98, 8, 204, 32, 42],
  ["inputs", 130, 8, 204, 32, 42],
  ["a-button", 162, 8, 204, 32, 66],
  ["Conversations", 194, 8, 204, 64],
  ["One", 194, 8, 204, 32, 112],
  ["Two", 226, 8, 204, 32, 112],
  ["Canvases", 258, 8, 204, 32, 18],
  ["broken", 290, 8, 204, 32, 42],
  ["zeta", 330, 8, 204, 32, 18],
  ["omega", 370, 8, 204, 32, 18],
  ["Design system", 404, 8, 204, 32, 18],
  ["shell-empty", 438, 42, 160, 42],
  ["Canvases", 488, 8, 204, 32, 18],
  ["x", 520, 8, 204, 32, 42],
  ["y", 552, 8, 204, 32, 42],
] };

// The virtual list (PRODUCT §5 item 1 rules kept with only the rows near the view drawn).
const drawnCount = (frame: Frame) => frame.evaluate(() => document.querySelectorAll('[role="treeitem"]').length);
const topOf = (frame: Frame, name: string) => frame.evaluate(name => {
  const row = [...document.querySelectorAll('[role="treeitem"]')].find(item => item.getAttribute("aria-label") === name);
  return row ? Math.round(row.getBoundingClientRect().top - document.querySelector(".shell-projects")!.getBoundingClientRect().top) : null;
}, name);

test("draws only the rows near the view and draws others as they scroll in, each read at its place among all rows", { timeout: 60_000 }, async () => {
  const frame = await probe({ height: 300, canvases: many(300), folders: [] });
  const drawn = await drawnCount(frame);
  expect(drawn).toBeGreaterThan(5); expect(drawn).toBeLessThan(100);
  expect(await topOf(frame, "c-150")).toBeNull();
  await scrollTo(frame, 150 * 32);
  await expect.poll(() => topOf(frame, "c-150")).not.toBeNull();
  expect((await readTree(frame)).find(row => row[0] === "c-150")).toEqual(["c-150", 3, null, 151, 300, null]);
  // The whole list keeps its height: the last row is reachable by scrolling.
  await scrollTo(frame, 100_000);
  await expect.poll(() => topOf(frame, "c-299")).not.toBeNull();
});

test("a focused row and an open row menu stay drawn while the list scrolls away; the menu stays open", { timeout: 60_000 }, async () => {
  const frame = await probe({ height: 300, canvases: many(300), folders: [] });
  await treeitem(frame, "c-002").focus();
  await frame.page().keyboard.press("Tab");
  await frame.page().keyboard.press("Enter");
  const menu = frame.getByRole("menu", { name: "c-002 menu" });
  await menu.waitFor();
  await scrollTo(frame, 200 * 32);
  await expect.poll(() => topOf(frame, "c-200")).not.toBeNull();
  expect(await menu.isVisible()).toBe(true);
  expect(await topOf(frame, "c-002")).not.toBeNull();
  await frame.page().keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await expect.poll(() => focusedLabel(frame)).toBe("c-002 menu");
});

test("rows that open above the view leave the row at its top where it was", { timeout: 60_000 }, async () => {
  const frame = await probe({ height: 300, canvases: [...many(3, ".doan/ds/inputs/"), ...many(300)].map((row, index) => ({ ...row, id: `${row.id}-${index}` })), folders: [] });
  await scrollTo(frame, 100 * 32);
  await expect.poll(() => topOf(frame, "c-100")).not.toBeNull();
  const name = await frame.evaluate(() => {
    const list = document.querySelector(".shell-projects")!.getBoundingClientRect();
    return [...document.querySelectorAll('[role="treeitem"]')].find(row => row.getBoundingClientRect().top >= list.top)!.getAttribute("aria-label")!;
  });
  const before = await topOf(frame, name), height = () => frame.evaluate(() => document.querySelector(".shell-projects")!.scrollHeight);
  const total = await height();
  await set(frame, { folders: [".doan/ds/inputs"] });
  // The folder's three rows are drawn into the list above the view.
  await expect.poll(height).toBe(total + 3 * 32);
  await expect.poll(() => topOf(frame, name)).toBe(before);
});

const scrollTopOf = (frame: Frame) => frame.evaluate(() => document.querySelector(".shell-projects")!.scrollTop);
test("a canvas at the view's top that a file change moves away leaves the view where it was", { timeout: 60_000 }, async () => {
  const rows = many(300);
  const frame = await probe({ height: 300, canvases: rows, folders: [] });
  await scrollTo(frame, 100 * 32);
  await expect.poll(() => topOf(frame, "c-100")).not.toBeNull();
  const first = await frame.evaluate(() => {
    const list = document.querySelector(".shell-projects")!.getBoundingClientRect();
    return [...document.querySelectorAll('[role="treeitem"]')].find(row => row.getBoundingClientRect().bottom > list.top)!.getAttribute("aria-label")!;
  });
  const next = `c-${String(Number(first.slice(2)) + 1).padStart(3, "0")}`, before = await topOf(frame, next), scrolled = await scrollTopOf(frame);
  // The top canvas becomes the newest: Last edited moves it to the head of its group, far above the view.
  await set(frame, { canvases: rows.map(row => row.id === first ? { ...row, mtimeMs: 99_999 } : row) });
  await expect.poll(() => topOf(frame, first)).toBeNull();
  await expect.poll(() => topOf(frame, next)).toBe(before);
  expect(await scrollTopOf(frame)).toBe(scrolled);
});

test("with the Projects heading in view, moving the first project leaves the view where it was", { timeout: 60_000 }, async () => {
  const frame = await probe({ height: 300, canvases: many(100), folders: [], others: [{ key: "zeta" }] });
  await scrollTo(frame, 10);
  await expect.poll(() => scrollTopOf(frame)).toBe(10);
  await set(frame, { demoLast: true });
  await expect.poll(() => visibleRows(frame).then(names => names[0])).toBe("zeta");
  expect(await scrollTopOf(frame)).toBe(10);
});

test("End across read-error rows not yet measured leaves the last row in view once they are", { timeout: 60_000 }, async () => {
  // At 160px a read error wraps taller than its estimate.
  const broken = Array.from({ length: 20 }, (_, index) => ({ path: `.doan/canvases/e-${String(index).padStart(3, "0")}.html`, url: `u-e${index}`, id: `e${index}`, mtimeMs: 100 - index, error: { code: "bad", message: "Unreadable" } }));
  const frame = await probe({ height: 300, width: 160, canvases: [...many(40), ...broken], folders: [] });
  await treeitem(frame, "demo").focus();
  await frame.page().keyboard.press("End");
  await expect.poll(() => focusedLabel(frame)).toBe("e-019");
  await frame.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 200)))));
  const place = await inView(frame);
  expect(place.top).toBeGreaterThanOrEqual(0); expect(place.bottom).toBeGreaterThanOrEqual(0);
  // Typeahead and ↑ back across them keep the row in view too.
  await frame.page().keyboard.type("e-00");
  await expect.poll(() => focusedLabel(frame)).toBe("e-000");
  await frame.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 200)))));
  const again = await inView(frame);
  expect(again.top).toBeGreaterThanOrEqual(0); expect(again.bottom).toBeGreaterThanOrEqual(0);
});

test("hundreds of rows opening above the view keep the rows in view drawn in the next frame", { timeout: 60_000 }, async () => {
  const frame = await probe({ height: 300, canvases: [...many(300, ".doan/ds/inputs/"), ...many(300)].map((row, index) => ({ ...row, id: `${row.id}-${index}` })), folders: [] });
  await scrollTo(frame, 100 * 32);
  await expect.poll(() => topOf(frame, "c-100")).not.toBeNull();
  const blank = await frame.evaluate(() => new Promise<boolean>(done => {
    const scroller = document.querySelector<HTMLElement>(".shell-projects")!;
    // The anchor's scroll event comes before any redraw it would ask for: some row must already cross the list's view.
    scroller.addEventListener("scroll", () => {
      const list = scroller.getBoundingClientRect();
      done(![...document.querySelectorAll('[role="treeitem"]')].some(row => { const r = row.getBoundingClientRect(); return r.bottom > list.top && r.top < list.bottom; }));
    }, { once: true, capture: true });
    (window as unknown as { set(patch: Record<string, unknown>): void }).set({ folders: [".doan/ds/inputs"] });
  }));
  expect(blank).toBe(false);
  expect(await topOf(frame, "c-100")).not.toBeNull();
});

test("a scroll that keeps rows drawn renders only the rows it newly draws", { timeout: 60_000 }, async () => {
  const frame = await probe({ height: 300, canvases: many(300), folders: [] });
  const state = () => frame.evaluate(() => ({ names: [...document.querySelectorAll('[role="treeitem"]')].map(row => row.getAttribute("aria-label")!), renders: (window as unknown as { NAMETIPS?: number }).NAMETIPS ?? 0 }));
  await scrollTo(frame, 50 * 32);
  await expect.poll(() => topOf(frame, "c-050")).not.toBeNull();
  await frame.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const before = await state();
  await scrollTo(frame, 58 * 32);
  await expect.poll(() => state().then(now => now.names.includes("c-066"))).toBe(true);
  await frame.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const after = await state(), added = after.names.filter(name => !before.names.includes(name));
  expect(after.names.filter(name => before.names.includes(name)).length).toBeGreaterThan(10);
  expect(after.renders - before.renders).toBeLessThanOrEqual(added.length);
});

// Rows that stay drawn are drawn again when what they show changes without a scroll: a prop (the page lock) and the
// sidebar's own state (the roving row). Catches a content version that misses an input.
test("rows that stay drawn update when the page locks or the roving row moves, with no scroll", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const disabled = () => frame.evaluate(() => [...document.querySelectorAll('[role="treeitem"]')].map(row => row.getAttribute("aria-disabled")));
  const roving = () => frame.evaluate(() => [...document.querySelectorAll('[role="treeitem"][tabindex="0"]')].map(row => row.getAttribute("aria-label")));
  expect(new Set(await disabled())).toEqual(new Set([null]));
  await set(frame, { locked: true });
  await expect.poll(async () => new Set(await disabled())).toEqual(new Set(["true"]));
  await set(frame, { locked: false });
  await treeitem(frame, "demo").focus();
  expect(await roving()).toEqual(["demo"]);
  await frame.page().keyboard.press("ArrowDown");
  await expect.poll(() => focusedLabel(frame)).toBe("Design system");
  await expect.poll(roving).toEqual(["Design system"]);
});

// The Projects heading's actions (PRODUCT §5 item 1): Tab order, focus when Collapse all goes, its status line and a drag.
test("Tab goes Search, Home, Collapse all projects, Add Projects, then the tree", { timeout: 60_000 }, async () => {
  const frame = await probe({ collapsible: true });
  await frame.locator(".shell-search").focus();
  const order: unknown[] = [];
  for (let step = 0; step < 4; step++) { await frame.page().keyboard.press("Tab"); order.push(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent)); }
  expect(order).toEqual(["Home", "Collapse all projects", "Add Projects", "demo"]);
});

test("Collapse all from its focused button hands focus to Add Projects and says Projects collapsed.; Add Projects keeps its place", { timeout: 60_000 }, async () => {
  const frame = await probe({ collapsible: true });
  const add = frame.getByRole("button", { name: "Add Projects", exact: true });
  const before = (await add.boundingBox())!;
  await frame.getByRole("button", { name: "Collapse all projects" }).focus();
  await frame.page().keyboard.press("Enter");
  await expect.poll(() => frame.locator("body").getAttribute("data-collapse-runs")).toBe("1");
  await expect.poll(() => frame.getByRole("button", { name: "Collapse all projects" }).count()).toBe(0);
  await expect.poll(() => focusedLabel(frame)).toBe("Add Projects");
  expect(await frame.getByRole("status").textContent()).toBe("Projects collapsed.");
  const after = (await add.boundingBox())!;
  expect([after.x, after.y]).toEqual([before.x, before.y]);
  await frame.page().keyboard.press("Enter");
  await expect.poll(() => frame.locator("body").getAttribute("data-added")).toBe("1");
});

test("a collapse App runs (⌥L, the View menu) leaves focus elsewhere where it is", { timeout: 60_000 }, async () => {
  const frame = await probe({ collapsible: true });
  await treeitem(frame, "demo").focus();
  await set(frame, { collapsible: false, collapsed: 1 });
  await expect.poll(() => frame.getByRole("status").textContent()).toBe("Projects collapsed.");
  expect(await focusedLabel(frame)).toBe("demo");
});

test("a collapse during a project drag cancels the drag", { timeout: 60_000 }, async () => {
  const frame = await probe({ ...DRAG, collapsible: true });
  const mouse = frame.page().mouse;
  const demo = (await treeitem(frame, "demo").boundingBox())!, zeta = (await treeitem(frame, "zeta").boundingBox())!;
  await mouse.move(demo.x + 60, demo.y + 16);
  await mouse.down();
  await mouse.move(demo.x + 60, demo.y + 30, { steps: 3 });
  await mouse.move(zeta.x + 60, zeta.y + 24, { steps: 3 });
  await expect.poll(() => frame.locator(".project-drop-line").count()).toBe(1);
  await set(frame, { collapsible: false, collapsed: 1 });
  await expect.poll(() => frame.locator(".project-drag-ghost").count()).toBe(0);
  await mouse.up();
  expect(await frame.locator("body").getAttribute("data-reordered")).toBeNull();
});

test("a locked Add Projects takes no hover or pressed fill and reads as unavailable", { timeout: 60_000 }, async () => {
  const frame = await probe({ locked: true });
  const add = frame.getByRole("button", { name: "Add Projects", exact: true });
  const fill = () => add.evaluate(node => getComputedStyle(node).backgroundColor);
  await add.hover();
  await expect.poll(() => add.evaluate(node => node.matches(":hover"))).toBe(true);
  await expect.poll(fill, { timeout: 2_000 }).toBe("rgba(0, 0, 0, 0)");
  await frame.page().mouse.down();
  await expect.poll(fill, { timeout: 2_000 }).toBe("rgba(0, 0, 0, 0)");
  await frame.page().mouse.up();
  expect(await add.getAttribute("aria-disabled")).toBe("true");
  expect(await frame.locator("body").getAttribute("data-added")).toBeNull();
});
