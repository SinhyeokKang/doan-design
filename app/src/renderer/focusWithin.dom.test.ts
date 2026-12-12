import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build, type Rolldown } from "vite";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";

// Focus in an element that is then removed falls to the body before any effect can look (POSTMORTEM 2026-10 UX N):
// whether it was in the documents column must come from where focus last landed, a click into the document iframe too.
let dom: ElectronDom;
let script: string;

beforeAll(async () => {
  const entry = fileURLToPath(new URL("./focus-within-probe.ts", import.meta.url));
  const result = await build({ configFile: false, logLevel: "silent", plugins: [{
    name: "focus-within-probe",
    resolveId(id) { if (id === entry) return entry; },
    load(id) {
      if (id !== entry) return;
      return `import { trackFocusWithin } from "./focusWithin";
        window.tracker = trackFocusWithin(document, ".doan-docs-column");`;
    },
  }], build: { write: false, lib: { entry, formats: ["iife"], name: "Probe" } } });
  script = ((Array.isArray(result) ? result[0] : result) as Rolldown.RolldownOutput).output[0].code;
  dom = await launchElectronDom();
}, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

const DOC = `data:text/html,${encodeURIComponent("<p id=p tabindex=0>doc</p>")}`;
const inside = (frame: import("playwright").Frame) => frame.evaluate(() => (window as unknown as { tracker: { inside(): boolean } }).tracker.inside());
// What App's render does before the commit that removes the column.
const capture = (frame: import("playwright").Frame) => frame.evaluate(() => (window as unknown as { tracker: { capture(): void } }).tracker.capture());

test("focus in the document iframe or a panel button still counts after the column is removed; focus elsewhere does not", { timeout: 60_000 }, async () => {
  const html = `<!doctype html><button id=board>board</button><div class="doan-docs-column"><button id=title>title</button><iframe id=doc sandbox="allow-scripts" src="${DOC}"></iframe></div>`;
  let frame = await dom.load(html);
  frame.page().setDefaultTimeout(4_000);
  await frame.addScriptTag({ content: script });
  await frame.frameLocator("#doc").locator("#p").click();
  expect(await frame.evaluate(() => document.activeElement?.id)).toBe("doc");
  // No focus event reached this document: only the record taken before the DOM changes knows.
  await capture(frame);
  await frame.evaluate(() => document.querySelector(".doan-docs-column")!.remove());
  expect(await frame.evaluate(() => document.activeElement?.tagName ?? "null")).toBe("BODY");
  expect(await inside(frame)).toBe(true);

  frame = await dom.load(html);
  await frame.addScriptTag({ content: script });
  await frame.locator("#title").focus();
  expect(await inside(frame)).toBe(true);
  await frame.evaluate(() => document.querySelector(".doan-docs-column")!.remove());
  expect(await inside(frame)).toBe(true);

  frame = await dom.load(html);
  await frame.addScriptTag({ content: script });
  await frame.locator("#title").focus();
  await frame.locator("#board").focus();
  await capture(frame);
  await frame.evaluate(() => document.querySelector(".doan-docs-column")!.remove());
  expect(await inside(frame)).toBe(false);
});
