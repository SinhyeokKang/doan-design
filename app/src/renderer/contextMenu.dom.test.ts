import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Frame } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build, type Rolldown } from "vite";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";

// The shared context menu outside the sidebar: a plain element opens it at a window point, and a `…` button opens the
// same items from itself. Positions and focus come from the engine, which no fake DOM reproduces.
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const css = [readFileSync(here("./tokens.css"), "utf8"), readFileSync(here("./ds/controls.css"), "utf8"), readFileSync(here("./ds/surfaces.css"), "utf8"), readFileSync(here("./styles.css"), "utf8")].join("\n");

let dom: ElectronDom;
let script: string;

beforeAll(async () => {
  const entry = fileURLToPath(new URL("./context-menu-probe.tsx", import.meta.url));
  const result = await build({ configFile: false, logLevel: "silent", define: { __DOAN_BUILD_YEAR__: JSON.stringify(new Date().getFullYear()), "process.env.NODE_ENV": JSON.stringify("development") }, plugins: [{
    name: "context-menu-probe",
    resolveId(id) { if (id === entry) return entry; },
    load(id) {
      if (id !== entry) return;
      return `
        import { useState } from "react";
        import { createRoot } from "react-dom/client";
        import { DropdownMenu } from "radix-ui";
        import { contextMenu } from "./contextMenu";
        import { TooltipProvider } from "./components/ui/tooltip";
        const mark = (name, value) => { document.body.dataset[name] = value; };
        const items = <>
          <DropdownMenu.Item className="doan-menu-item" onSelect={() => mark("chose", "alpha")}>Alpha</DropdownMenu.Item>
          <DropdownMenu.Item className="doan-menu-item" onSelect={() => mark("chose", "beta")}>Beta</DropdownMenu.Item>
        </>;
        function Probe() {
          const [plain, setPlain] = useState({ open: false, at: null });
          const [row, setRow] = useState({ open: false, at: null });
          const [locked, setLocked] = useState(false);
          window.lock = setLocked;
          const target = document.getElementById("target");
          return <TooltipProvider>
            <div id="target" tabIndex={0} style={{ position: "absolute", left: 300, top: 200, width: 200, height: 100 }}
              onContextMenu={event => { event.preventDefault(); if (!locked) setPlain({ open: true, at: { x: event.clientX, y: event.clientY } }); }}>Target</div>
            {contextMenu({ open: plain.open, at: plain.at, setOpen: open => setPlain(previous => ({ open, at: open ? previous.at : null })), locked, className: "shell-canvas-menu", compact: true,
              label: "Target menu", returnFocus: () => document.getElementById("target"), children: items })}
            <div id="row" style={{ position: "absolute", left: 20, top: 20, width: 220, height: 32, display: "flex", alignItems: "center" }}
              onContextMenu={event => { event.preventDefault(); if (!locked) setRow({ open: true, at: { x: event.clientX, y: event.clientY } }); }}>
              <span style={{ flex: 1 }}>Row</span>
              {contextMenu({ open: row.open, at: row.at, setOpen: open => setRow({ open, at: null }), locked, className: "shell-canvas-menu", compact: true,
                trigger: { button: <button className="doan-icon-button shell-more" aria-label="Row menu">…</button>, tooltip: "Row menu" }, children: items })}
            </div>
          </TooltipProvider>;
        }
        createRoot(document.querySelector("main")).render(<Probe />);
      `;
    },
  }], build: { write: false, lib: { entry, formats: ["iife"], name: "Probe" } } });
  script = ((Array.isArray(result) ? result[0] : result) as Rolldown.RolldownOutput).output[0].code;
  dom = await launchElectronDom();
}, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

async function probe(): Promise<Frame> {
  const frame = await dom.load(`<!doctype html><meta charset="utf-8"><style>${css} body { margin: 0; }</style><main></main>`);
  frame.page().setDefaultTimeout(4_000);
  // The srcdoc frame is 300×150 by default; the menus need room to open where they are asked.
  await (await frame.frameElement()).evaluate(node => { (node as HTMLElement).style.cssText = "width: 780px; height: 560px; border: 0"; });
  await frame.addScriptTag({ content: script });
  await frame.locator("#target").waitFor();
  return frame;
}
// After the menu's entry animation, which scales it from its origin.
const box = async (frame: Frame, selector: string) => frame.locator(selector).evaluate(async node => { await Promise.all(node.getAnimations({ subtree: true }).filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished)); const r = node.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; });
const focused = (frame: Frame) => frame.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.id || document.activeElement?.tagName);

test("an element without a button opens the menu at the right-clicked point and gets focus back when it closes", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await frame.locator("#target").click({ button: "right", position: { x: 40, y: 30 } });
  // Named by the caller: there is no button to name it.
  const menu = frame.getByRole("menu", { name: "Target menu", exact: true });
  await menu.waitFor();
  // Its top-left corner is the point, within a pixel of rounding.
  const at = await box(frame, '[role="menu"]');
  expect(Math.abs(at.x - 340), JSON.stringify(at)).toBeLessThanOrEqual(1);
  expect(Math.abs(at.y - 230), JSON.stringify(at)).toBeLessThanOrEqual(1);
  // The opaque surface only: the sidebar's ownership class would make ⌘B move focus to Show sidebar.
  expect(await menu.getAttribute("class")).toBe("menu doan-floating doan-menu context-menu shell-canvas-menu");
  await frame.getByRole("menuitem", { name: "Alpha" }).focus();
  expect(await frame.evaluate(() => document.activeElement?.closest(".shell-side, .doan-sidebar-handle, .shell-side-menu") ?? null)).toBeNull();
  expect(await menu.evaluate(node => [getComputedStyle(node).backgroundColor, getComputedStyle(node).backdropFilter])).toEqual(["rgb(255, 255, 255)", "none"]);
  expect(await menu.getAttribute("data-ui-size")).toBe("compact");
  expect(await frame.getByRole("menuitem").allTextContents()).toEqual(["Alpha", "Beta"]);
  await frame.page().keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await expect.poll(() => focused(frame)).toBe("target");
});

test("a point near the window's edge keeps the menu inside the window", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await frame.evaluate(() => { const target = document.getElementById("target")!; target.style.left = "560px"; target.style.top = "440px"; });
  await frame.locator("#target").click({ button: "right", position: { x: 150, y: 70 } });
  await frame.getByRole("menu").waitFor();
  const at = await box(frame, '[role="menu"]');
  expect(at.x + at.w).toBeLessThanOrEqual(780);
  expect(at.y + at.h).toBeLessThanOrEqual(560);
});

test("a row's right-click opens its button's menu at the point, the button reads open, and focus returns to the button", { timeout: 60_000 }, async () => {
  const frame = await probe();
  // The open modal menu hides the rest of the page from roles, so the button is found by its name attribute.
  const button = frame.locator('button[aria-label="Row menu"]');
  await frame.locator("#row").click({ button: "right", position: { x: 30, y: 16 } });
  const menu = frame.getByRole("menu", { name: "Row menu" });
  await menu.waitFor();
  expect(await button.getAttribute("aria-expanded")).toBe("true");
  const at = await box(frame, '[role="menu"]');
  expect(Math.abs(at.x - 50), JSON.stringify(at)).toBeLessThanOrEqual(1);
  expect(Math.abs(at.y - 36), JSON.stringify(at)).toBeLessThanOrEqual(1);
  await frame.getByRole("menuitem", { name: "Beta" }).click();
  await menu.waitFor({ state: "hidden" });
  expect(await frame.locator("body").getAttribute("data-chose")).toBe("beta");
  await expect.poll(() => focused(frame)).toBe("Row menu");
  // The button itself still opens the same items under itself, not at the earlier point.
  await button.press("Enter");
  await menu.waitFor();
  const below = await box(frame, '[role="menu"]'), trigger = await box(frame, 'button[aria-label="Row menu"]');
  expect(below.y).toBeGreaterThanOrEqual(trigger.y + trigger.h);
  expect(Math.abs(below.x + below.w - (trigger.x + trigger.w))).toBeLessThanOrEqual(1);
  expect(await frame.getByRole("menuitem").allTextContents()).toEqual(["Alpha", "Beta"]);
  await frame.page().keyboard.press("Escape");
  await expect.poll(() => focused(frame)).toBe("Row menu");
});

test("while locked neither the point nor the button opens anything, and the button stays in the focus order", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await frame.evaluate(() => (window as unknown as { lock(value: boolean): void }).lock(true));
  const button = frame.getByRole("button", { name: "Row menu" });
  await expect.poll(() => button.getAttribute("aria-disabled")).toBe("true");
  await frame.locator("#target").click({ button: "right" });
  await frame.locator("#row").click({ button: "right", position: { x: 30, y: 16 } });
  await button.focus();
  await button.press("Enter");
  await button.press("ArrowDown");
  expect(await frame.getByRole("menu").count()).toBe(0);
  expect(await button.getAttribute("tabindex")).not.toBe("-1");
  // aria-disabled, never the native disabled that would drop it from the focus order.
  expect(await button.evaluate(node => (node as HTMLButtonElement).disabled)).toBe(false);
});

test("a lock that closes an open menu tells its caller, so unlocking does not reopen it at the old point", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await frame.locator("#target").click({ button: "right", position: { x: 40, y: 30 } });
  await frame.getByRole("menu").waitFor();
  const lock = (value: boolean) => frame.evaluate(value => (window as unknown as { lock(value: boolean): void }).lock(value), value);
  await lock(true);
  await frame.getByRole("menu").waitFor({ state: "detached" });
  await lock(false);
  // Give a reopen the frames it would need, then check it stayed closed.
  await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await frame.getByRole("menu").count()).toBe(0);
});
