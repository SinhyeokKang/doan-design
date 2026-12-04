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
    name: "sidebar-menus-probe",
    resolveId(id) { if (id === entry) return entry; },
    load(id) {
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
          return <TooltipProvider><div style={{ display: "grid", width: 220, height: state.height }}>
            <ShellSidebar cards={[card]} projects={{ p: project }} loaded={loaded} canvas=".doan/ds/inputs/a-button.html" homeDirectory={null}
              search={() => {}} toggle={() => count("toggled")} disclose={() => {}} toggleGroup={() => count("groupToggled")} setFolders={() => count("foldersSet")}
              worktree={() => {}} open={(_root, row) => { document.body.dataset.opened = row.path; }} overview={() => {}} action={() => {}} remove={async () => {}} projectSettings={() => {}}
              canvasMenu={{ blocked: () => false, exporting: () => false, exportCanvas: () => {}, copyPath: () => {}, trash: () => {} }} goHome={() => count("home")}
              markRead={{ saving: () => false, mark: root => { document.body.dataset.marked = root; } }}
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
  const frame = await probe({ second: true });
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
  ["demo", "demo menu"], ["a-type", "a-type menu"], ["Design system", "Design system menu"], ["inputs", "inputs menu"],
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
  const frame = await probe();
  await frame.getByRole("button", { name: "demo menu" }).focus();
  await frame.page().keyboard.press("Enter");
  const menu = frame.getByRole("menu", { name: "demo menu" });
  await menu.waitFor();
  // The probe's worktree has nothing unread, so the item is unavailable with that reason.
  const read = await menu.locator('.doan-menu-item[aria-label="Mark all as read"]').evaluate(item => {
    const icon = item.querySelector(":scope > svg")!, label = item.querySelector(".shell-menu-text > span")!, reason = item.querySelector(".shell-menu-reason")!;
    const top = item.getBoundingClientRect().top, px = (el: Element) => getComputedStyle(el);
    return { disabled: item.getAttribute("aria-disabled"), previous: item.previousElementSibling?.textContent, icon: [[...icon.classList].includes("lucide-check-check"), px(icon).width, px(icon).height, px(icon).color, icon.getBoundingClientRect().top - top],
      label: [label.textContent, label.getBoundingClientRect().top - top, label.getBoundingClientRect().height], reason: [reason.textContent, reason.getBoundingClientRect().top - label.getBoundingClientRect().bottom, px(reason).fontSize, px(reason).lineHeight, px(reason).color] };
  });
  expect(read).toEqual({ disabled: "true", previous: "Overview", icon: [true, "16px", "16px", "rgb(149, 149, 149)", 8], label: ["Mark all as read", 6, 20], reason: ["Nothing unread in this worktree.", 2, "12px", "16px", "rgb(95, 95, 95)"] });
});
