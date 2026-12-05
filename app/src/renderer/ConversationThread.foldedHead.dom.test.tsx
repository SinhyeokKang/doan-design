import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Frame } from "playwright";
import { build, type Rolldown } from "vite";
import { afterAll, beforeAll, expect, test } from "vitest";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";
import type { ActivityStep } from "./threadItems";

// A folded head folds by measured width (FoldedHead), which only a real layout gives, so this runs in the app's Chromium
// with the shipped styles and font.

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const geist = readFileSync(here("./public/fonts/geist/Geist.woff2")).toString("base64");
const css = [
  readFileSync(here("./fonts.css"), "utf8").replace("/fonts/geist/Geist.woff2", `data:font/woff2;base64,${geist}`),
  readFileSync(here("./tokens.css"), "utf8"), readFileSync(here("./styles.css"), "utf8"),
].join("\n");

let dom: ElectronDom;
let script: string;
beforeAll(async () => {
  const entry = here("./folded-head-probe.tsx");
  const result = await build({ configFile: false, logLevel: "silent", define: { __DOAN_BUILD_YEAR__: JSON.stringify(new Date().getFullYear()), "process.env.NODE_ENV": JSON.stringify("development") }, plugins: [{
    name: "folded-head-probe",
    resolveId(id) { if (id === entry) return entry; },
    load(id) {
      if (id !== entry) return;
      return `
        import { createRoot } from "react-dom/client";
        import { ConversationThread } from "./ConversationThread";
        import { TooltipProvider } from "./components/ui/tooltip";
        const root = createRoot(document.getElementById("root"));
        const noop = () => {};
        window.draw = (steps, total) => root.render(<TooltipProvider><ConversationThread items={[{ kind: "activity", key: "a1", running: false, head: "", steps, ...(total ? { total } : {}) }]}
          conversationId="c1" provider="claude" project="p" liveAfter={0} canvasListed={() => true} visibility={{ onWindowVisible: () => () => {} }} now={0}
          onAnswer={noop} onStop={noop} onEditAndResend={noop} onSignIn={noop} onRetry={noop} onOpenCanvas={noop} onOpenHandoff={noop} onOpenLink={noop} onCopy={async () => true} /></TooltipProvider>);
      `;
    },
  }], build: { write: false, lib: { entry, formats: ["iife"], name: "Probe" } } });
  script = ((Array.isArray(result) ? result[0] : result) as Rolldown.RolldownOutput).output[0].code;
  dom = await launchElectronDom();
}, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

const preset = (key: string, id: string, name: string, icon: string): ActivityStep => ({ key, kind: "command", verb: `Read preset ${name}`, path: null, action: "preset", preset: { id, name, icon } });
const edit = (key: string, path: string): ActivityStep => ({ key, kind: "edit", verb: "Edited", path, lines: { added: 4, removed: 1 } });
const command = (key: string, action?: ActivityStep["action"]): ActivityStep => ({ key, kind: "command", verb: "Ran a command", path: null, ...(action ? { action } : {}) });
const read = (key: string, path: string): ActivityStep => ({ key, kind: "read", verb: "Read", path });
// The draft's mixed row: a preset, three files edited, tests, then commands and reads. The thread sums the edits' counts.
const MIXED: ActivityStep[] = [preset("s1", "clarify", "Clarify copy", "text-align-start"), edit("s2", "a.tsx"), edit("s3", "b.tsx"), edit("s4", "c.tsx"), command("s5", "test"),
  command("s6", "doan-check"), command("s7"), command("s8"), read("s9", "d.ts"), read("s10", "e.ts"), command("s11", "list")];

// The canvas panel; resize sets its width, the thread's own insets included.
async function open(): Promise<Frame> {
  const frame = await dom.load(`<!doctype html><meta charset="utf-8"><style>${css}</style><aside class="doan-conv-panel" id="panel" style="width:400px"><div id="root"></div></aside>`);
  frame.page().setDefaultTimeout(4_000);
  const loaded = await frame.evaluate(async () => { await document.fonts.load("14px Geist"); return [...document.fonts].some(face => face.family.replace(/"/g, "") === "Geist" && face.status === "loaded"); });
  if (!loaded) throw new Error("Geist did not load");
  await frame.addScriptTag({ content: script });
  return frame;
}
const draw = (frame: Frame, steps: ActivityStep[], total?: { added: number; removed: number }) => frame.evaluate(([steps, total]) => (window as unknown as { draw(steps: unknown, total: unknown): void }).draw(steps, total), [steps, total] as const);
const resize = (frame: Frame, width: number) => frame.evaluate(width => { document.getElementById("panel")!.style.width = `${width}px`; }, width);
// The head's visible parts once it settles, and whether its first group is cut.
const head = (frame: Frame) => frame.evaluate(async () => {
  for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
  const button = document.querySelector(".conversation-thread .activity-head")!;
  const first = button.querySelector<HTMLElement>(".hp-first")!;
  return { parts: [...button.querySelectorAll(".hp, .hp-more, .lines")].map(el => el.textContent), cut: first.scrollWidth > first.clientWidth + 0.5, name: button.getAttribute("aria-label") };
});
const NAME = "Read preset Clarify copy, Edited 3 files, Ran tests, 6 more steps, 12 lines added, 3 removed";

// The draft's longest narrow row: two presets, twelve files, tests and three more steps, +1,204 −310.
const LONGEST: ActivityStep[] = [preset("s1", "alternatives", "Generate design alternatives", "shapes"), preset("s2", "clarify", "Clarify copy", "text-align-start"),
  ...Array.from({ length: 12 }, (_, i) => ({ ...edit(`e${i}`, `f${i}.tsx`), lines: i === 0 ? { added: 1204, removed: 310 } : { added: 0, removed: 0 } })), command("s3", "test"), command("s4"), read("s5", "a.ts"), command("s6", "list")];

test("a folded head keeps three groups where they fit, folds to one group and N more steps, and unfolds when wider", { timeout: 60_000 }, async () => {
  const frame = await open();
  await resize(frame, 768);
  await draw(frame, MIXED);
  const wide = { parts: ["Preset Clarify copy", "Edited 3 files", "Ran tests", "6 more steps", "+12 −3"], cut: false, name: NAME };
  expect(await head(frame)).toEqual(wide);
  // Two groups would not fit either; the first group shows whole.
  await resize(frame, 360);
  expect(await head(frame)).toEqual({ parts: ["Preset Clarify copy", "10 more steps", "+12 −3"], cut: false, name: NAME });
  // At the panel's default 347 the narrowest fold is kept and its first group ellipsizes.
  await resize(frame, 347);
  expect(await head(frame)).toEqual({ parts: ["Preset Clarify copy", "10 more steps", "+12 −3"], cut: true, name: NAME });
  await resize(frame, 768);
  expect(await head(frame)).toEqual(wide);
});

test("where not even the first group's first word fits, the head is the step count and the total; the name stays whole", { timeout: 60_000 }, async () => {
  const frame = await open();
  await resize(frame, 280);
  await draw(frame, LONGEST);
  expect(await head(frame)).toMatchObject({ parts: ["18 steps", "+1,204 −310"],
    name: "Read preset Generate design alternatives and 1 more preset, Edited 12 files, Ran tests, 3 more steps, 1,204 lines added, 310 removed" });
  await resize(frame, 768);
  expect(await head(frame)).toMatchObject({ parts: ["Preset Generate design alternatives", "+1", "Edited 12 files", "Ran tests", "3 more steps", "+1,204 −310"], cut: false });
});

test("a preset group's +N stays whole beside its title, which ellipsizes at the narrowest fold", { timeout: 60_000 }, async () => {
  const frame = await open();
  const steps = [preset("s1", "alternatives", "Generate design alternatives", "shapes"), preset("s2", "clarify", "Clarify copy", "text-align-start"), edit("s3", "a.tsx"), command("s4", "test")];
  await resize(frame, 768);
  await draw(frame, steps);
  expect(await head(frame)).toMatchObject({ parts: ["Preset Generate design alternatives", "+1", "Edited a file", "Ran tests", "+4 −1"], cut: false });
  await resize(frame, 400);
  const narrow = await head(frame);
  expect(narrow).toMatchObject({ parts: ["Preset Generate design alternatives", "+1", "2 more steps", "+4 −1"], cut: true });
  expect(narrow.name).toBe("Read preset Generate design alternatives and 1 more preset, Edited a file, Ran tests, 4 lines added, 1 removed");
});
