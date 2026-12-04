import type { Frame } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";
import { MAX_MEASURE_LENGTH, MAX_SHADOW_LENGTH, parseMeasure } from "./renderRect";
import { prepareScript, READ_BACKGROUND, READ_PROTOTYPE_BACKGROUND, type RenderTarget } from "./renderWindow";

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

// The canvas's own answer is bounded before it leaves the frame; main checks it again.
test("a box-shadow up to the limit comes back whole; one past it makes the answer null, not a longer string", { timeout: 60_000 }, async () => {
  const shadows = (count: number) => Array.from({ length: count }, (_, i) => `rgb(0, 0, 0) ${i % 9}px 1px 0px 0px`).join(", ");
  const measureWith = async (count: number) => {
    const frame = await dom.load(`<!doctype html><div data-doan-id="t" style="width: 10px; height: 10px; box-shadow: ${shadows(count)}"></div>`);
    const computed = await frame.evaluate(() => getComputedStyle(document.querySelector("[data-doan-id]")!).boxShadow.length);
    return { computed, answer: await frame.evaluate(prepareScript({ element: "t" })) };
  };
  let count = 1;
  while ((await measureWith(count + 1)).computed <= MAX_SHADOW_LENGTH) count++;
  const fits = await measureWith(count), over = await measureWith(count + 1);
  expect(fits.computed).toBeLessThanOrEqual(MAX_SHADOW_LENGTH);
  expect(typeof fits.answer).toBe("string");
  expect((fits.answer as string).length).toBeLessThanOrEqual(MAX_MEASURE_LENGTH);
  expect(parseMeasure(fits.answer)).not.toBeNull();
  expect(over.computed).toBeGreaterThan(MAX_SHADOW_LENGTH);
  expect(over.answer).toBeNull();
});

test("a canvas that fakes the computed box-shadow with a long string or an object gets a null answer", { timeout: 60_000 }, async () => {
  for (const fake of ['"x".repeat(1e6)', '({ length: 3, toString() { return "x".repeat(1e6); } })']) {
    const frame = await dom.load(`<!doctype html><div data-doan-id="t" style="width: 10px; height: 10px"></div><script>
const real = getComputedStyle;
window.getComputedStyle = (el, pseudo) => new Proxy(real(el, pseudo), { get: (style, key) => key === "boxShadow" ? ${fake} : Reflect.get(style, key) });
</script>`);
    expect(await frame.evaluate(prepareScript({ element: "t" })), fake).toBeNull();
  }
});

const fields = (answer: unknown) => (answer as string).split("\n")[0]!.split(" ").map(Number);

test("an untransformed target answers the identity and its own size", { timeout: 60_000 }, async () => {
  const frame = await dom.load(`<!doctype html><div data-doan-id="p" style="width: 20.5px; height: 10px"></div>`);
  expect(fields(await frame.evaluate(prepareScript({ element: "p" }))).slice(6)).toEqual([1, 0, 0, 1, 20.5, 10]);
});

test.each<[string, string, number[]]>([
  ["a scale", `<div style="transform: scale(2); transform-origin: 0 0"><div data-doan-id="t" style="width: 20px; height: 10px"></div></div>`, [2, 0, 0, 2, 20, 10]],
  ["a zoom", `<div style="zoom: 2"><div data-doan-id="t" style="width: 20px; height: 10px"></div></div>`, [2, 0, 0, 2, 20, 10]],
  ["a quarter turn", `<div style="transform: rotate(90deg)"><div data-doan-id="t" style="width: 300px; height: 1px"></div></div>`, [0, 1, -1, 0, 300, 1]],
  ["its own scale property and an ancestor's transform", `<div style="transform: scale(2)"><div data-doan-id="t" style="scale: 1.5; width: 20px; height: 10px"></div></div>`, [3, 0, 0, 3, 20, 10]],
  ["an SVG viewBox", `<svg width="100" height="100" viewBox="0 0 50 50"><rect data-doan-id="t" x="5" y="5" width="10" height="10"/></svg>`, [2, 0, 0, 2, 10, 10]],
])("a target under %s answers the accumulated transform and its own size", { timeout: 60_000 }, async (_name, body, expected) => {
  const frame = await dom.load(`<!doctype html><style>body { margin: 0 }</style>${body}`);
  const answer = fields(await frame.evaluate(prepareScript({ element: "t" }))).slice(6);
  expect(answer).toHaveLength(6);
  answer.forEach((value, i) => expect(value, String(i)).toBeCloseTo(expected[i]!, 5));
});

test("every number the canvas fakes is coerced, and an answer that would end up too long is null", { timeout: 60_000 }, async () => {
  // A shadow just under its own limit, and every number as long as JavaScript writes one: only the finished answer is
  // over MAX_MEASURE_LENGTH.
  const shadow = Array.from({ length: 59 }, (_, i) => `rgb(0, 0, 0) ${i % 9}px 1px 0px 0px`).join(", ");
  const frame = await dom.load(`<!doctype html><div data-doan-id="t" style="width: 10px; height: 10px; box-shadow: ${shadow}"></div><script>
const long = -1.2345678901234567e-300;
Element.prototype.getBoundingClientRect = function () { return { x: { valueOf: () => long }, y: long, width: -long, height: -long }; };
for (const key of ["offsetWidth", "offsetHeight"]) Object.defineProperty(HTMLElement.prototype, key, { get: () => -long });
window.DOMMatrix = class { constructor() { this.a = long; this.b = long; this.c = long; this.d = long; } multiply() { return this; } scale() { return this; } };
const real = getComputedStyle;
const fake = { outlineStyle: "solid", outlineWidth: (-long) + "px", outlineOffset: long + "px" };
window.getComputedStyle = (el, pseudo) => new Proxy(real(el, pseudo), { get: (style, key) => key in fake ? fake[key] : Reflect.get(style, key) });
</script>`);
  const shadowLength = await frame.evaluate(() => getComputedStyle(document.querySelector("[data-doan-id]")!).boxShadow.length);
  expect(shadowLength).toBeGreaterThan(MAX_MEASURE_LENGTH - 12 * 25);
  expect(shadowLength).toBeLessThanOrEqual(MAX_SHADOW_LENGTH);
  expect(await frame.evaluate(prepareScript({ element: "t" }))).toBeNull();
});

test.each([
  ["the root's own background", "html { background: rgb(1, 2, 3); } body { background: rgb(4, 5, 6); }", "rgb(1, 2, 3)"],
  ["the body's when the root has none", "body { background: oklch(0.5 0.1 200); }", "oklch(0.5 0.1 200)"],
  ["transparent when neither has one", "", "rgba(0, 0, 0, 0)"],
])("the background read answers %s as computed", { timeout: 60_000 }, async (_name, style, expected) => {
  const frame = await dom.load(`<!doctype html><style>${style}</style><p>x</p>`);
  expect(await frame.evaluate(READ_BACKGROUND)).toBe(expected);
});

test("the prototype background read sees the root's color under the run's clear rule and puts the rule back", { timeout: 60_000 }, async () => {
  const frame = await dom.load(`<!doctype html><html data-doan-proto-clear><style>html { background: rgb(1, 2, 3); } [data-doan-proto-clear] { background: none !important; }</style><p>x</p></html>`);
  expect(await frame.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  expect(await frame.evaluate(READ_PROTOTYPE_BACKGROUND)).toBe("rgb(1, 2, 3)");
  expect(await frame.evaluate(() => document.documentElement.hasAttribute("data-doan-proto-clear"))).toBe(true);
});

test("the prototype background read leaves a root without the clear rule as it is", { timeout: 60_000 }, async () => {
  const frame = await dom.load(`<!doctype html><style>body { background: rgb(4, 5, 6); }</style><p>x</p>`);
  expect(await frame.evaluate(READ_PROTOTYPE_BACKGROUND)).toBe("rgb(4, 5, 6)");
  expect(await frame.evaluate(() => document.documentElement.hasAttribute("data-doan-proto-clear"))).toBe(false);
});
