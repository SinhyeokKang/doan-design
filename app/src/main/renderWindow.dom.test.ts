import type { Frame } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";
import { parseMeasure } from "./renderRect";
import { prepareScript, type RenderTarget } from "./renderWindow";

// Lookup, hiding and the measured box come from the engine's selectors, cascade and layout, so this runs in the app's
// Chromium.

let dom: ElectronDom;
beforeAll(async () => { dom = await launchElectronDom(); }, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

const CANVAS = `<!doctype html><meta charset="utf-8"><style>
html, body { margin: 0; background: #eee; }
section { width: 300px; height: 200px; margin: 10px; background: white; }
section::before { content: "x"; }
.card button { color: rgb(0, 0, 255); }
</style>
<section data-doan-frame="a"><div class="card"><button data-doan-id="submit" style="box-shadow: 0 4px 12px rgba(0,0,0,.2); width: 100px; height: 40px">Go</button><span id="ghost" style="visibility: hidden">ghost</span></div></section>
<section data-doan-frame="b" id="second"><p data-doan-id="dup">one</p><p data-doan-id="dup">two</p></section>
<section data-doan-frame="b"><i id="hidden-target" style="visibility: hidden">x</i></section>`;

async function run(target: RenderTarget): Promise<{ answer: unknown; frame: Frame }> {
  const frame = await dom.load(CANVAS);
  return { answer: await frame.evaluate(prepareScript(target)), frame };
}

const visibility = (frame: Frame, selector: string, pseudo?: string) =>
  frame.evaluate(([selector, pseudo]) => getComputedStyle(document.querySelector(selector!)!, pseudo ?? null).visibility, [selector, pseudo] as const);

test("a frame id finds its single frame and answers its border box in viewport px", { timeout: 60_000 }, async () => {
  const { answer, frame } = await run({ frame: "a" });
  const box = await frame.evaluate(() => { const r = document.querySelector('[data-doan-frame="a"]')!.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  expect(parseMeasure(answer)).toEqual({ ...box, outsets: { top: 0, right: 0, bottom: 0, left: 0 } });
});

test("everything outside the target is hidden, pseudo-elements included; the target and its subtree keep their own visibility", { timeout: 60_000 }, async () => {
  const { frame } = await run({ element: "submit" });
  expect(await visibility(frame, '[data-doan-frame="a"]')).toBe("hidden");
  expect(await visibility(frame, '[data-doan-frame="a"]', "::before")).toBe("hidden");
  expect(await visibility(frame, "#second")).toBe("hidden");
  expect(await visibility(frame, "#ghost")).toBe("hidden");
  expect(await visibility(frame, '[data-doan-id="submit"]')).toBe("visible");
  // Ancestor selectors still style the target.
  expect(await frame.evaluate(() => getComputedStyle(document.querySelector('[data-doan-id="submit"]')!).color)).toBe("rgb(0, 0, 255)");
  const backgrounds = await frame.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor]);
  expect(backgrounds).toEqual(["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)"]);
});

test("the answer carries the target's own shadow", { timeout: 60_000 }, async () => {
  const { answer } = await run({ element: "submit" });
  expect(parseMeasure(answer)).toMatchObject({ width: 100, height: 40, outsets: { top: 8, right: 12, bottom: 16, left: 12 } });
});

test("a target that was hidden stays hidden", { timeout: 60_000 }, async () => {
  const { frame } = await run({ anchor: { selector: "#hidden-target" } });
  expect(await visibility(frame, "#hidden-target")).toBe("hidden");
});

test.each<[string, RenderTarget]>([
  ["a missing frame id", { frame: "nope" }],
  ["a frame id written twice", { frame: "b" }],
  ["a data-doan-id written twice", { element: "dup" }],
  ["a missing data-doan-id", { element: "nope" }],
  ["an anchor nothing matches", { anchor: { doanId: "nope", selector: "#nope", frame: "nope" } }],
  ["an empty id", { frame: "" }],
])("%s answers none and hides nothing", { timeout: 60_000 }, async (_name, target) => {
  const { answer, frame } = await run(target);
  expect(answer).toBe("none");
  expect(await visibility(frame, '[data-doan-frame="a"]')).toBe("visible");
});

test.each<[string, RenderTarget, string]>([
  ["a unique data-doan-id first", { anchor: { doanId: "submit", selector: "#second", frame: "b" } }, '[data-doan-id="submit"]'],
  ["the selector when the data-doan-id is not unique", { anchor: { doanId: "dup", selector: "#second", frame: "a" } }, "#second"],
  ["the frame id when the selector is malformed or finds nothing", { anchor: { selector: "[[", frame: "a" } }, '[data-doan-frame="a"]'],
  ["the first frame with that id when it repeats", { anchor: { frame: "b" } }, "#second"],
])("an anchor finds %s, as a reload does", { timeout: 60_000 }, async (_name, target, expected) => {
  const { answer, frame } = await run(target);
  const box = await frame.evaluate(selector => { const r = document.querySelector(selector)!.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }, expected);
  expect(parseMeasure(answer)).toMatchObject(box);
});
