import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Frame } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build, type Rolldown } from "vite";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";

// The board menu as App renders it: opened at a window point with no trigger, its unavailable items keeping their place
// and reason, focus back to the canvas area on Esc and to the composer after Add to message. Focus and placement come
// from the engine, which no fake DOM reproduces.
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const css = [readFileSync(here("./tokens.css"), "utf8"), readFileSync(here("./ds/controls.css"), "utf8"), readFileSync(here("./ds/surfaces.css"), "utf8"), readFileSync(here("./styles.css"), "utf8")].join("\n");

let dom: ElectronDom;
let script: string;

beforeAll(async () => {
  const entry = fileURLToPath(new URL("./board-menu-probe.tsx", import.meta.url));
  const result = await build({ configFile: false, logLevel: "silent", define: { __DOAN_BUILD_YEAR__: JSON.stringify(new Date().getFullYear()), "process.env.NODE_ENV": JSON.stringify("development") }, plugins: [{
    name: "board-menu-probe",
    resolveId(id) { if (id === entry) return entry; },
    load(id) {
      if (id !== entry) return;
      return `
        import { useState } from "react";
        import { createRoot } from "react-dom/client";
        import { BoardContextMenu } from "./BoardContextMenu";
        const mark = (name, value) => { document.body.dataset[name] = (document.body.dataset[name] ?? "") + value + " "; };
        const items = [
          [{ id: "add", label: "Add to message", reason: null }, { id: "zoom", label: "Zoom to selection", reason: null }],
          [{ id: "play", label: "Play prototype", reason: null }],
          [{ id: "webp", label: "Export as WebP…", reason: "Exporting" }, { id: "prototype", label: "Export prototype…", reason: null }],
        ];
        function Probe() {
          const [at, setAt] = useState(null);
          window.openAt = point => setAt(point);
          return <>
            <section id="area" tabIndex={-1} style={{ position: "absolute", left: 0, top: 0, width: 600, height: 500 }} />
            <textarea id="composer" style={{ position: "absolute", left: 620, top: 20, width: 140, height: 40 }} />
            <BoardContextMenu open={at !== null} at={at} locked={false} label="pay menu" items={items}
              setOpen={open => { if (!open) { setAt(null); mark("closed", "yes"); } }}
              returnFocus={() => document.getElementById("area")}
              choose={id => { mark("chose", id); return id === "add" ? () => document.getElementById("composer").focus() : undefined; }} />
          </>;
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
  await (await frame.frameElement()).evaluate(node => { (node as HTMLElement).style.cssText = "width: 780px; height: 560px; border: 0"; });
  await frame.addScriptTag({ content: script });
  await frame.locator("#area").waitFor();
  return frame;
}
const openAt = async (frame: Frame, x: number, y: number) => {
  await frame.locator("#area").focus();
  await frame.evaluate(point => (window as unknown as { openAt(point: { x: number; y: number }): void }).openAt(point), { x, y });
  const menu = frame.getByRole("menu", { name: "pay menu", exact: true });
  await menu.waitFor();
  return menu;
};
const focused = (frame: Frame) => frame.evaluate(() => document.activeElement?.getAttribute("role") || document.activeElement?.id || document.activeElement?.tagName);
const chose = (frame: Frame) => frame.evaluate(() => document.body.dataset.chose?.trim() ?? "");

test("opens at the point with the items in groups, the board menu's surface and no sidebar class", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const menu = await openAt(frame, 200, 120);
  const at = await menu.evaluate(async node => { await Promise.all(node.getAnimations({ subtree: true }).filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished)); const r = node.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) }; });
  expect(Math.abs(at.x - 200), JSON.stringify(at)).toBeLessThanOrEqual(1);
  expect(Math.abs(at.y - 120), JSON.stringify(at)).toBeLessThanOrEqual(1);
  expect(await menu.getAttribute("class")).toBe("menu doan-floating doan-menu context-menu shell-canvas-menu board-menu");
  expect(await menu.getAttribute("data-ui-size")).toBe("compact");
  expect(await frame.getByRole("menuitem").evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label") ?? node.textContent))).toEqual(["Add to message", "Zoom to selection", "Play prototype", "Export as WebP…", "Export prototype…"]);
  expect(await frame.getByRole("separator").count()).toBe(2);
  expect(await frame.locator("[role=menuitem] svg").count()).toBe(5);
  // As drawn: the compact 204px surface, 32px rows, and separators kept to the rows' 8px inset (`.board-menu`).
  expect(await menu.evaluate(node => { const s = getComputedStyle(node); return [s.width, s.paddingTop, s.borderTopLeftRadius, s.backgroundColor]; })).toEqual(["204px", "2px", "16px", "rgb(255, 255, 255)"]);
  expect(await frame.getByRole("menuitem").first().evaluate(node => getComputedStyle(node).height)).toBe("32px");
  expect(await frame.getByRole("separator").first().evaluate(node => { const s = getComputedStyle(node); return [s.height, s.marginTop, s.marginRight, s.marginBottom, s.marginLeft]; })).toEqual(["1px", "4px", "8px", "4px", "8px"]);
});

test("an unavailable item keeps its place, reads its reason and does nothing when chosen", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const menu = await openAt(frame, 200, 120);
  const item = frame.getByRole("menuitem", { name: "Export as WebP…" });
  expect(await item.getAttribute("aria-disabled")).toBe("true");
  expect(await item.evaluate(node => document.getElementById(node.getAttribute("aria-describedby") ?? "")?.textContent)).toBe("Exporting");
  // Playwright waits for an aria-disabled element to become enabled; the person can still click it.
  await item.click({ force: true });
  expect(await menu.isVisible()).toBe(true);
  expect(await chose(frame)).toBe("");
});

test("Esc closes it and focus goes back to the canvas area", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const menu = await openAt(frame, 200, 120);
  await expect.poll(() => focused(frame)).toBe("menu");
  await frame.page().keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await expect.poll(() => focused(frame)).toBe("area");
  expect(await frame.evaluate(() => document.body.dataset.closed?.trim())).toBe("yes");
});

test("Zoom to selection runs and focus goes back to the area; Add to message runs after the close and focus stays in the composer", { timeout: 60_000 }, async () => {
  const frame = await probe();
  let menu = await openAt(frame, 200, 120);
  await frame.getByRole("menuitem", { name: "Zoom to selection" }).click();
  await menu.waitFor({ state: "hidden" });
  await expect.poll(() => focused(frame)).toBe("area");
  menu = await openAt(frame, 200, 120);
  await frame.page().keyboard.press("ArrowDown");
  await expect.poll(() => frame.evaluate(() => document.activeElement?.textContent)).toBe("Add to message");
  await frame.page().keyboard.press("Enter");
  await menu.waitFor({ state: "hidden" });
  await expect.poll(() => focused(frame)).toBe("composer");
  expect(await chose(frame)).toBe("zoom add");
});

test("an outside click closes it and focus goes back to the canvas area", { timeout: 60_000 }, async () => {
  const frame = await probe();
  const menu = await openAt(frame, 200, 120);
  await expect.poll(() => focused(frame)).toBe("menu");
  // On the composer, which would take focus itself if the menu's close left it there.
  await frame.locator("#composer").click({ force: true });
  await menu.waitFor({ state: "hidden" });
  await expect.poll(() => focused(frame)).toBe("area");
  expect(await chose(frame)).toBe("");
});
