import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";
import { chipAnchors } from "../main/canvasScript";
import { resolveChipTarget, type ChipReply } from "./canvasPicker";

// Real Chromium layout and computed styles for Locate's hidden-target dashed outline:
// chipAnchors measures real elements (visible, partially clipped, fully clipped, display:none, opacity:0, visibility:hidden)
// and styles.css draws the dashed outline using existing design tokens.
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const tokens = readFileSync(here("./tokens.css"), "utf8");
const styles = readFileSync(here("./styles.css"), "utf8");

let dom: ElectronDom;

beforeAll(async () => {
  dom = await launchElectronDom();
}, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

test("chipAnchors + resolveChipTarget mark hidden targets hidden, using nearest ancestor/frame box when boxless", { timeout: 60_000 }, async () => {
  const host = await dom.load(`<!doctype html><meta charset="utf-8"><iframe id="f" style="width: 400px; height: 320px; border: 0;"></iframe>`);
  const srcdoc = `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; }
    section[data-doan-frame] { position: absolute; left: 10px; top: 10px; width: 320px; height: 280px; }
    .clip { position: absolute; left: 10px; top: 10px; width: 100px; height: 80px; overflow: hidden; }
    #visible { position: absolute; left: 10px; top: 10px; width: 40px; height: 30px; }
    #partial { position: absolute; left: 80px; top: 10px; width: 60px; height: 30px; }
    #clipped { position: absolute; left: 140px; top: 10px; width: 50px; height: 30px; }
    .card { position: absolute; left: 10px; top: 100px; width: 90px; height: 40px; }
    #none { display: none; width: 50px; height: 30px; }
    .hidden-wrap { display: none; }
    #closed-details { position: absolute; left: 120px; top: 100px; width: 110px; height: 24px; }
    #transparent { position: absolute; left: 10px; top: 160px; width: 70px; height: 40px; opacity: 0; }
    #invisible { position: absolute; left: 10px; top: 210px; width: 70px; height: 40px; visibility: hidden; }
  </style>
  <section data-doan-frame="f1">
    <div class="clip">
      <div id="visible" data-doan-id="visible">v</div>
      <div id="partial" data-doan-id="partial">p</div>
      <div id="clipped" data-doan-id="clipped">c</div>
    </div>
    <div class="card">
      <div id="none" data-doan-id="none">n</div>
    </div>
    <div class="hidden-wrap">
      <div id="under-none" data-doan-id="under-none">u</div>
    </div>
    <details id="closed-details">
      <summary>More</summary>
      <div id="in-details" data-doan-id="in-details">d</div>
    </details>
    <div id="transparent" data-doan-id="transparent">t</div>
    <div id="invisible" data-doan-id="invisible">i</div>
  </section>
  <script>(${chipAnchors.toString()})("doc-1", () => ({ element: null, seq: 0 }));</script>`;

  const answer = await host.evaluate((doc: string) => new Promise<{ results: { id: string; candidates: ChipReply["candidates"] }[]; rects: Array<{ node: string; x: number; y: number; width: number; height: number; clip: { x: number; y: number; width: number; height: number } }> }>(resolve => {
    const iframe = document.getElementById("f") as HTMLIFrameElement;
    window.addEventListener("message", event => {
      if (event.data?.type === "anchors") resolve(event.data);
    }, { once: true });
    iframe.addEventListener("load", () => {
      iframe.contentWindow!.postMessage({
        type: "anchors-query",
        document: "doc-1",
        generation: 1,
        request: 1,
        targets: ["visible", "partial", "clipped", "none", "under-none", "in-details", "transparent", "invisible"].map(id => ({ id, doanId: id })),
      }, "*");
    }, { once: true });
    iframe.srcdoc = doc;
  }), srcdoc);

  const rects = new Map(answer.rects.map(({ node, ...rect }) => [node, rect]));
  const resolve = (id: string) => {
    const found = answer.results.find(r => r.id === id)!;
    return resolveChipTarget({ element: { doanId: id } }, { candidates: found.candidates, rects });
  };

  expect(resolve("visible")).toEqual({ kind: "node", node: expect.any(String), rect: { x: 30, y: 30, width: 40, height: 30 } });
  expect(resolve("partial")).toEqual({ kind: "node", node: expect.any(String), rect: { x: 100, y: 30, width: 20, height: 30 } });
  expect(resolve("clipped")).toEqual({ kind: "node", node: expect.any(String), rect: { x: 160, y: 30, width: 50, height: 30 }, hidden: true });
  // Boxless hidden targets fall back to the nearest ancestor with a box (card / details) or the target's frame.
  expect(resolve("none")).toEqual({ kind: "node", node: expect.any(String), rect: { x: 20, y: 110, width: 90, height: 40 }, hidden: true });
  expect(resolve("under-none")).toEqual({ kind: "node", node: expect.any(String), rect: { x: 10, y: 10, width: 320, height: 280 }, hidden: true });
  expect(resolve("in-details")).toEqual({ kind: "node", node: expect.any(String), rect: { x: 130, y: 110, width: 110, height: 24 }, hidden: true });
  expect(resolve("transparent")).toEqual({ kind: "node", node: expect.any(String), rect: { x: 20, y: 170, width: 70, height: 40 }, hidden: true });
  expect(resolve("invisible")).toEqual({ kind: "node", node: expect.any(String), rect: { x: 20, y: 220, width: 70, height: 40 }, hidden: true });
});

test("hidden locate mark draws a dashed outline with --text-accent while visible keeps the solid outline", { timeout: 60_000 }, async () => {
  const frame = await dom.load(`<!doctype html><meta charset="utf-8"><style>
    ${tokens}
    ${styles}
  </style>
  <div id="accent-probe" style="color: var(--text-accent)"></div>
  <div class="overlay">
    <div id="solid" class="mark jump-highlight" style="left: 20px; top: 20px; width: 100px; height: 50px;"></div>
    <div id="dashed" class="mark jump-highlight jump-hidden" style="left: 20px; top: 100px; width: 100px; height: 50px;"></div>
  </div>`);

  const measured = await frame.evaluate(() => {
    const accent = getComputedStyle(document.getElementById("accent-probe")!).color;
    const solid = document.getElementById("solid")!;
    const dashed = document.getElementById("dashed")!;
    const solidStyle = getComputedStyle(solid);
    const solidBefore = getComputedStyle(solid, "::before");
    const dashedStyle = getComputedStyle(dashed);
    const dashedBefore = getComputedStyle(dashed, "::before");
    return {
      accent,
      solid: { borderStyle: solidStyle.borderTopStyle, beforeDisplay: solidBefore.display },
      dashed: { borderStyle: dashedStyle.borderTopStyle, borderColor: dashedStyle.borderTopColor, beforeDisplay: dashedBefore.display, boxShadow: dashedStyle.boxShadow },
    };
  });

  expect(measured.solid.borderStyle).toBe("solid");
  expect(measured.solid.beforeDisplay).not.toBe("none");
  expect(measured.dashed.borderStyle).toBe("dashed");
  expect(measured.dashed.borderColor).toBe(measured.accent);
  expect(measured.dashed.beforeDisplay).toBe("none");
  expect(measured.dashed.boxShadow).toBe("none");
});
