import { fileURLToPath } from "node:url";
import type { Frame } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build, type Rolldown } from "vite";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";

// The control sort and the person's Sort by menu under real React (createRoot, StrictMode), at transition and discrete
// priority, both writing from the latest snapshot as App does. Each control answer must match what ends up stored, and
// neither write may drop the other. A hook double that runs updaters at once cannot show this.
let dom: ElectronDom;
let script: string;

beforeAll(async () => {
  const entry = fileURLToPath(new URL("./shell-sort-probe.tsx", import.meta.url));
  const result = await build({ configFile: false, logLevel: "silent", define: { __DOAN_BUILD_YEAR__: JSON.stringify(new Date().getFullYear()), "process.env.NODE_ENV": JSON.stringify("development") }, plugins: [{
    name: "shell-sort-probe",
    resolveId(id) { if (id === entry) return entry; },
    load(id) {
      if (id !== entry) return;
      return `
        import { StrictMode, startTransition, useRef, useState } from "react";
        import { createRoot } from "react-dom/client";
        import { flushSync } from "react-dom";
        import { sortRequestStep, updateLatest, withSort } from "./shellSort";
        import { chooseOrder } from "./canvasOrder";
        const answers = [];
        window.probe = { answers, startTransition, flushSync };
        // Wired as App wires them: the menu writes through the latest projects; the control decides from them, writes, answers.
        function Probe() {
          const [projects, setProjects] = useState({ p: { roots: ["/r"], expanded: true } });
          const latest = useRef(projects);
          const update = change => updateLatest(latest, setProjects, change);
          window.probe.request = request => {
            const step = sortRequestStep(latest.current, "p", ["/r"], request);
            update(() => step.projects);
            answers.push({ id: request.id, ...step.result });
          };
          window.probe.menu = (path, order) => update(previous => ({ ...previous, p: withSort(previous.p, sort => chooseOrder(sort, path, order)) }));
          return <output id="stored">{JSON.stringify(projects.p?.sort ?? null)}</output>;
        }
        createRoot(document.querySelector("main")).render(<StrictMode><Probe /></StrictMode>);
      `;
    },
  }], build: { write: false, lib: { entry, formats: ["iife"], name: "Probe" } } });
  script = ((Array.isArray(result) ? result[0] : result) as Rolldown.RolldownOutput).output[0].code;
  dom = await launchElectronDom();
}, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

async function probe(): Promise<Frame> {
  const frame = await dom.load("<!doctype html><meta charset=\"utf-8\"><main></main>");
  frame.page().setDefaultTimeout(4_000);
  await frame.addScriptTag({ content: script });
  await frame.locator("#stored").waitFor({ state: "attached" });
  return frame;
}
const stored = (frame: Frame) => frame.locator("#stored").textContent();
type Answer = { id: string; order: string; own: boolean };
const answers = (frame: Frame) => frame.evaluate(() => (window as unknown as { probe: { answers: Answer[] } }).probe.answers);
type Probe = { startTransition(run: () => void): void; flushSync(run: () => void): void; request(request: { id: string; path: string; order: string }): void; menu(path: string, order: string): void };

test("control sorts at transition and discrete priority answer what ends up stored", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await frame.evaluate(() => {
    const probe = (window as unknown as { probe: Probe }).probe;
    probe.startTransition(() => probe.request({ id: "1", path: ".doan/ds", order: "name" }));
    probe.flushSync(() => probe.request({ id: "2", path: ".doan/ds/inputs", order: "name" }));
  });
  await expect.poll(() => stored(frame)).toBe(JSON.stringify({ ".doan/ds": "name" }));
  expect(await answers(frame)).toEqual([{ id: "1", order: "name", own: true }, { id: "2", order: "name", own: false }]);
});

test("the person's menu and the control tool racing at different priorities keep both choices and answer from the same snapshot", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await frame.evaluate(() => {
    const probe = (window as unknown as { probe: Probe }).probe;
    probe.startTransition(() => probe.menu(".doan/ds", "name"));
    // The menu's parent choice is not rendered yet; the control still sees it, so name is inherited, not own.
    probe.flushSync(() => probe.request({ id: "1", path: ".doan/ds/inputs", order: "name" }));
    probe.startTransition(() => probe.request({ id: "2", path: ".doan/canvases", order: "name-desc" }));
    probe.flushSync(() => probe.menu(".doan/canvases/web", "edited"));
  });
  await expect.poll(() => stored(frame)).toBe(JSON.stringify({ ".doan/ds": "name", ".doan/canvases": "name-desc", ".doan/canvases/web": "edited" }));
  expect(await answers(frame)).toEqual([{ id: "1", order: "name", own: false }, { id: "2", order: "name-desc", own: true }]);
});
