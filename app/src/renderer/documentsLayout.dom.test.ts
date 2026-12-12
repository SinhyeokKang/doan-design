import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";
import { canvasPanelsLayout, documentsColumnWidth, measuredShell } from "./rightPanelSize";

// The board keeps 360 beside an open documents panel dragged to its maximum, whether the sidebar shows (the column then
// holds the 8px gap too) or not: the shell grid with the app's CSS, the column width and the shell measure App uses.
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const css = [readFileSync(here("./tokens.css"), "utf8"), readFileSync(here("./ds/controls.css"), "utf8"), readFileSync(here("./ds/surfaces.css"), "utf8"), readFileSync(here("./styles.css"), "utf8")].join("\n");
let dom: ElectronDom;
beforeAll(async () => { dom = await launchElectronDom(); }, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

const SHELL = `<!doctype html><meta charset="utf-8"><style>${css} html, body { margin: 0; height: 100%; }</style>
<main class="app-shell workspace" style="height: 600px; --doan-right-width: 320px; --doan-inspector-width: 0px; --doan-docs-column: 0px">
  <header class="top shell-top"></header><aside class="side shell-side"></aside><div class="doan-docs-column"></div>
  <div class="doan-canvas-panel"></div><div class="doan-insp-column"></div><div class="doan-conv-column"></div></main>`;

for (const sidebarHidden of [false, true]) {
  test(`with the sidebar ${sidebarHidden ? "hidden" : "shown"} the board stops at 360 beside the widest documents panel`, { timeout: 60_000 }, async () => {
    const frame = await dom.load(SHELL);
    await (await frame.frameElement()).evaluate(node => { (node as HTMLElement).style.cssText = "width: 1280px; height: 600px; border: 0"; });
    if (sidebarHidden) await frame.evaluate(() => document.documentElement.setAttribute("data-sidebar", "hidden"));
    const measure = () => frame.evaluate(() => {
      const main = document.querySelector("main")!, canvas = main.querySelector<HTMLElement>(":scope > .doan-canvas-panel")!;
      const right = main.getBoundingClientRect().left + main.clientWidth - (Number.parseFloat(getComputedStyle(main).paddingRight) || 0);
      return { right, canvasLeft: canvas.getBoundingClientRect().left, documents: main.querySelector(":scope > .doan-docs-column")!.getBoundingClientRect().width,
        board: canvas.getBoundingClientRect().width, window: innerWidth };
    });
    const folded = await measure();
    const shell = measuredShell(folded.right, folded.canvasLeft, folded.documents);
    const layout = canvasPanelsLayout({ windowWidth: folded.window, shellWidth: shell, conversation: { open: true, width: 320 }, inspector: { open: false }, documents: { open: true, width: 5000 } });
    await frame.evaluate(column => { const main = document.querySelector("main")!; main.dataset.docs = "open"; main.style.setProperty("--doan-docs-column", `${column}px`); },
      documentsColumnWidth(layout.documents.width, true, sidebarHidden));
    const open = await measure();
    expect(measuredShell(open.right, open.canvasLeft, open.documents)).toBe(shell);
    expect(open.board).toBe(360);
  });
}
