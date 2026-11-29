import { fileURLToPath } from "node:url";
import type { Frame } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build, type Rolldown } from "vite";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";

// `doan sort` requests under real React (createRoot, StrictMode): a write at transition priority and one at discrete
// priority, and a request whose render React delays past its expiry. Each answer must match what is stored, and no
// change or answer may happen after a request expired. A hook double that runs updaters at once cannot show either.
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
        import { sortRequestStep, updateLatest } from "./shellSort";
        const answers = [];
        let clock = 0;
        window.probe = { answers, setClock: time => { clock = time; }, startTransition, flushSync };
        // Wired as App wires them: decide from the latest projects, write, answer.
        function Probe() {
          const [projects, setProjects] = useState({ p: { roots: ["/r"], expanded: true } });
          const latest = useRef(projects);
          const update = change => updateLatest(latest, setProjects, change);
          window.probe.request = request => {
            const step = sortRequestStep(latest.current, "p", ["/r"], request, clock);
            if (!step) return;
            if (step.projects) update(() => step.projects);
            answers.push({ at: clock, id: request.id, expires: request.expires, ...step.result });
          };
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
type Answer = { at: number; id: string; expires: number; kind: string; order: string; own: boolean };
const answers = (frame: Frame) => frame.evaluate(() => (window as unknown as { probe: { answers: Answer[] } }).probe.answers);

test("a parent change at transition priority and a child change at discrete priority answer what ends up stored", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await frame.evaluate(() => {
    type Request = { id: string; path: string; order?: string; expires: number };
    const probe = (window as unknown as { probe: { setClock(time: number): void; startTransition(run: () => void): void; flushSync(run: () => void): void; request(request: Request): void } }).probe;
    probe.setClock(1);
    probe.startTransition(() => probe.request({ id: "1", root: "/r", path: ".doan/ds", order: "name", expires: 100 } as Request));
    probe.flushSync(() => probe.request({ id: "2", root: "/r", path: ".doan/ds/inputs", order: "name", expires: 100 } as Request));
  });
  await expect.poll(() => stored(frame)).toBe(JSON.stringify({ ".doan/ds": "name" }));
  expect((await answers(frame)).map(({ id, order, own }) => ({ id, order, own }))).toEqual([{ id: "1", order: "name", own: true }, { id: "2", order: "name", own: false }]);
});

test("a request valid when handled is decided and answered then, even if React renders it after expiry; one handled after expiry does nothing", { timeout: 60_000 }, async () => {
  const frame = await probe();
  await frame.evaluate(() => {
    type Request = { id: string; path: string; order?: string; expires: number };
    const probe = (window as unknown as { probe: { setClock(time: number): void; startTransition(run: () => void): void; request(request: Request): void } }).probe;
    probe.setClock(9);
    // React has not rendered this one yet when the clock passes its expiry.
    probe.startTransition(() => probe.request({ id: "1", root: "/r", path: ".doan/ds", order: "name", expires: 10 } as Request));
    probe.setClock(11);
    probe.request({ id: "2", root: "/r", path: ".doan/canvases", order: "name", expires: 10 } as Request);
    probe.request({ id: "3", root: "/r", path: ".doan/ds/inputs", order: "edited", expires: 20 } as Request);
  });
  await expect.poll(() => stored(frame)).toBe(JSON.stringify({ ".doan/ds": "name", ".doan/ds/inputs": "edited" }));
  const sent = await answers(frame);
  expect(sent.map(({ id, at, own }) => ({ id, at, own }))).toEqual([{ id: "1", at: 9, own: true }, { id: "3", at: 11, own: true }]);
  for (const answer of sent) expect(answer.at, answer.id).toBeLessThan(answer.expires);
});
