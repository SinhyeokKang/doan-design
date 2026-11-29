import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Frame } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";

// Which part an ellipsis cuts is the engine's flex and text layout, which no fake DOM reproduces, so this runs in the
// app's Chromium. The markup is CanvasController's label (its parts are pinned in CanvasController.test.ts).

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const tokens = readFileSync(here("./tokens.css"), "utf8");
const labelRules = readFileSync(here("./styles.css"), "utf8").split("\n").filter(line => /^\.frame-label/.test(line)).join("\n");
const geist = readFileSync(here("./public/fonts/geist/Geist.woff2")).toString("base64");
const PLAY = '<svg class="frame-label-play" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/></svg>';
const label = (id: string, width: number, play: boolean, number: string, name: string) =>
  `<div class="frame-label-hit" style="left: 0; top: ${id === "a" ? 0 : 40}px; max-width: ${width}px"><div id="${id}" class="frame-label${play ? " playable" : ""}">${play ? PLAY : ""}<span class="frame-label-num">${number} </span><span class="frame-label-text">${name}</span></div></div>`;

let dom: ElectronDom;
let frame: Frame;

beforeAll(async () => {
  dom = await launchElectronDom();
  frame = await dom.load(`<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: "Geist"; src: url(data:font/woff2;base64,${geist}) format("woff2"); font-weight: 100 900; }
${tokens}
body { margin: 24px; }
.board { position: relative; width: 400px; height: 100px; }
${labelRules}
</style><div class="board"><div class="frame-labels">${label("a", 56, true, "1000.", "A long frame name")}${label("b", 56, false, "1000.", "A long frame name")}</div></div>`);
  await frame.evaluate(() => document.fonts.ready.then(() => undefined));
}, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

const parts = (id: string) => frame.evaluate(id => {
  const el = document.getElementById(id)!;
  const box = el.getBoundingClientRect();
  const part = (selector: string) => {
    const node = el.querySelector(selector);
    if (node === null) return null;
    const rect = node.getBoundingClientRect();
    return { text: node.textContent, cut: node.scrollWidth > node.clientWidth, inside: rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5 };
  };
  return { width: box.width, play: part(".frame-label-play"), number: part(".frame-label-num"), name: part(".frame-label-text") };
}, id);

test("at 56 px a four-digit number and the Play icon stay whole; only the name is cut", { timeout: 60_000 }, async () => {
  const shown = await parts("a");
  expect(shown.width).toBeLessThanOrEqual(56);
  expect(shown.play?.inside).toBe(true);
  expect(shown.number).toEqual({ text: "1000. ", cut: false, inside: true });
  expect(shown.name).toMatchObject({ text: "A long frame name", cut: true, inside: true });
});

test("without Play the number also stays whole and the name takes the cut", { timeout: 60_000 }, async () => {
  const shown = await parts("b");
  expect(shown.width).toBeLessThanOrEqual(56);
  expect(shown.play).toBeNull();
  expect(shown.number).toEqual({ text: "1000. ", cut: false, inside: true });
  expect(shown.name).toMatchObject({ cut: true, inside: true });
});
