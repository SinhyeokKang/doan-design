import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Frame } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build, type Rolldown } from "vite";
import { launchElectronDom, type ElectronDom } from "../../runtime/electronDom";

// The documents panel in a real engine: its title menu, the document iframe's messages (only from that iframe's window),
// the status blocks and a column the narrow-window rule squeezed below its minimum.
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const css = [readFileSync(here("./tokens.css"), "utf8"), readFileSync(here("./ds/controls.css"), "utf8"), readFileSync(here("./ds/surfaces.css"), "utf8"), readFileSync(here("./styles.css"), "utf8")].join("\n");

let dom: ElectronDom;
let script: string;

// A page standing in for the document page: it answers like docPage/index.ts and posts a link when clicked.
const page = (state: string) => `data:text/html,${encodeURIComponent(`<a id="go" href="#">x</a><script>
  const post = message => parent.postMessage({ type: "doan-doc", ...message }, "*");
  post({ kind: "ready" }); post({ kind: "state", state: ${JSON.stringify(state)}, rev: 0 });
  addEventListener("message", event => { if (event.data.kind === "render") post({ kind: "state", state: "shown", rev: event.data.rev }); });
  document.getElementById("go").onclick = event => { event.preventDefault(); post({ kind: "link", href: "other.html#cart" }); };
</script>`)}`;

beforeAll(async () => {
  const entry = fileURLToPath(new URL("./documents-panel-probe.tsx", import.meta.url));
  const result = await build({ configFile: false, logLevel: "silent", define: { __DOAN_BUILD_YEAR__: JSON.stringify(new Date().getFullYear()), "process.env.NODE_ENV": JSON.stringify("development") }, plugins: [{
    name: "documents-panel-probe",
    resolveId(id) { if (id === entry) return entry; },
    load(id) {
      if (id !== entry) return;
      return `
        import { useState } from "react";
        import { createRoot } from "react-dom/client";
        import { DocumentsPanel } from "./DocumentsPanel";
        import { TooltipProvider } from "./components/ui/tooltip";
        import { DocFindHost } from "./docFind";
        const log = window.log = [];
        const findHost = window.findHost = new DocFindHost(() => "#973be1");
        findHost.onFind(view => log.push(["view", view.query, view.matches.length, view.current]));
        window.doan = { docLink: async request => { log.push(["docLink", request]); return { kind: "canvas", path: "other.html", frame: "cart" }; } };
        function Probe() {
          const [setup, set] = useState(null);
          window.setup = value => { window.last = value; set(value); };
          if (!setup) return null;
          const shown = setup.docs.find(doc => doc.path === setup.shown);
          return <TooltipProvider><div style={{ display: "grid", gridTemplateColumns: setup.width + "px", gridTemplateRows: "420px", width: setup.width + "px" }}>
            <DocumentsPanel open={setup.open ?? true} width={setup.width} bounds={{ min: Math.min(280, setup.width), max: setup.width }} onHide={() => log.push(["hide"])} onResize={() => {}} preview={() => {}}
              root="/repo" canvas=".doan/canvases/checkout.html" canvasName="checkout" docs={setup.docs} shown={shown} revision={setup.revision ?? "0"}
              onChoose={path => log.push(["choose", path])} onCanvasLink={(path, frame) => log.push(["canvas", path, frame])} onEscape={() => log.push(["escape"])}
              findHost={findHost} findOpen={setup.findOpen ?? false} findBar={setup.findBar ? <div className="probe-bar">bar</div> : null} onFind={() => log.push(["find"])} onTouch={() => log.push(["touch"])} onFindable={findable => log.push(["findable", findable])} />
          </div></TooltipProvider>;
        }
        createRoot(document.querySelector("main")).render(<Probe />);
      `;
    },
  }], build: { write: false, lib: { entry, formats: ["iife"], name: "Probe" } } });
  script = ((Array.isArray(result) ? result[0] : result) as Rolldown.RolldownOutput).output[0].code;
  dom = await launchElectronDom();
}, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

type Doc = { path: string; title: string; problem?: string; url?: string };
async function probe(setup: { docs: Doc[]; shown: string; width?: number; open?: boolean; findOpen?: boolean; findBar?: boolean }): Promise<Frame> {
  const frame = await dom.load(`<!doctype html><meta charset="utf-8"><style>${css} body { margin: 0; }</style><main></main>`);
  frame.page().setDefaultTimeout(4_000);
  await (await frame.frameElement()).evaluate(node => { (node as HTMLElement).style.cssText = "width: 780px; height: 560px; border: 0"; });
  await frame.addScriptTag({ content: script });
  await frame.evaluate(value => (window as unknown as { setup(value: unknown): void }).setup(value), { width: 320, ...setup });
  await frame.locator(".doan-docs-title").waitFor();
  return frame;
}
const log = (frame: Frame) => frame.evaluate(() => (window as unknown as { log: unknown[] }).log);
const SPEC: Doc = { path: ".doan/canvases/checkout.spec.md", title: "Checkout spec", url: page("shown") };
const NOTES: Doc = { path: ".doan/canvases/checkout.notes.md", title: "Old notes", problem: "missing" };

test("the title menu lists the documents in order from the trigger's start, the shown one pressed, a problem one marked with its reason", { timeout: 60_000 }, async () => {
  const frame = await probe({ docs: [SPEC, NOTES], shown: NOTES.path });
  const trigger = frame.locator(".doan-docs-title");
  expect(await trigger.locator("svg.lead.warn").count()).toBe(1);
  // The reason is the trigger's description.
  const described = await trigger.evaluate(node => document.getElementById(node.getAttribute("aria-describedby") ?? "")?.textContent);
  expect(described).toBe("Can’t find this document. Run doan check in a terminal.");
  expect(await frame.locator(".canvas-status-block h2").textContent()).toBe("Can’t find this document");
  expect(await frame.locator(".canvas-status-block .status-path").textContent()).toBe(NOTES.path);
  expect(await frame.locator(".canvas-status-block .doan-button").count()).toBe(0);
  await trigger.click();
  // Radix also points aria-labelledby at the trigger, as on the conversation menu.
  const menu = frame.locator('[role="menu"][aria-label="Documents on checkout"]');
  await menu.waitFor();
  expect(await frame.getByRole("menuitemradio").evaluateAll(rows => rows.map(row => [row.querySelector(".t")?.textContent, row.getAttribute("aria-checked"), row.querySelector(".conv-preview")?.textContent])))
    .toEqual([["Checkout spec", "false", SPEC.path], ["Old notes", "true", "Can’t find this document. Run doan check in a terminal."]]);
  const [menuBox, triggerBox] = await Promise.all([menu.boundingBox(), trigger.boundingBox()]);
  expect(Math.abs(menuBox!.x - triggerBox!.x)).toBeLessThanOrEqual(1);
  await frame.getByRole("menuitemradio", { name: /Checkout spec/ }).click();
  expect(await log(frame)).toContainEqual(["choose", SPEC.path]);
});

test("the document shows only after its own iframe says so; a message from another window is ignored; a link goes to main", { timeout: 60_000 }, async () => {
  const frame = await probe({ docs: [{ ...SPEC, url: "about:blank" }], shown: SPEC.path });
  // A message that is not from the document iframe's window, as a canvas could post it.
  await frame.evaluate(() => window.postMessage({ type: "doan-doc", kind: "state", state: "failed", rev: 0 }, "*"));
  await frame.locator(".canvas-status[role=status]").waitFor();
  expect(await frame.locator(".canvas-status-block").count()).toBe(0);
  expect(await frame.locator(".doc-frame").getAttribute("data-pending")).toBe("");
  await frame.evaluate(value => (window as unknown as { setup(value: unknown): void }).setup(value), { width: 320, docs: [SPEC], shown: SPEC.path });
  await expect.poll(() => frame.locator(".doc-frame").getAttribute("data-pending")).toBeNull();
  expect(await frame.locator(".canvas-status").count()).toBe(0);
  await frame.frameLocator(".doc-frame").locator("#go").click();
  await expect.poll(() => log(frame)).toContainEqual(["canvas", "other.html", "cart"]);
  expect(await log(frame)).toContainEqual(["docLink", { root: "/repo", canvas: ".doan/canvases/checkout.html", url: SPEC.url, href: "other.html#cart" }]);
});

test("a render failure offers Retry, which draws the document again", { timeout: 60_000 }, async () => {
  const frame = await probe({ docs: [{ ...SPEC, url: page("failed") }], shown: SPEC.path });
  await frame.locator(".canvas-status-block h2").filter({ hasText: "Doan couldn’t draw this document" }).waitFor();
  await frame.getByRole("button", { name: "Retry" }).click();
  await expect.poll(() => frame.locator(".doc-frame").getAttribute("data-pending")).toBeNull();
  expect(await frame.locator(".canvas-status-block").count()).toBe(0);
});

test("a page that loads but never says ready fails with Retry, which loads it again", { timeout: 60_000 }, async () => {
  const silent = `data:text/html,${encodeURIComponent("<p>404</p>")}`;
  const frame = await probe({ docs: [{ ...SPEC, url: silent }], shown: SPEC.path });
  const first = await frame.locator(".doc-frame").elementHandle();
  await frame.locator(".canvas-status-block h2").filter({ hasText: "Doan couldn’t draw this document" }).waitFor({ timeout: 8_000 });
  await frame.getByRole("button", { name: "Retry" }).click();
  // A new iframe loads the page; it fails again after the same bound.
  await expect.poll(() => first!.evaluate(node => node.isConnected)).toBe(false);
  await frame.locator(".canvas-status-block h2").filter({ hasText: "Doan couldn’t draw this document" }).waitFor({ timeout: 8_000 });
});

test("Find in document is disabled while a problem document shows no page", { timeout: 60_000 }, async () => {
  const frame = await probe({ docs: [SPEC, NOTES], shown: NOTES.path });
  expect(await frame.getByRole("button", { name: "Find in document", exact: true }).isDisabled()).toBe(true);
  await frame.evaluate(value => (window as unknown as { setup(value: unknown): void }).setup(value), { width: 320, docs: [SPEC, NOTES], shown: SPEC.path });
  await expect.poll(() => frame.getByRole("button", { name: "Find in document", exact: true }).isDisabled()).toBe(false);
});

// Every state with no drawn page is like a missing document: a too large or not-text page, an unreadable listing, a failure.
test("Find in document is disabled while the shown document's page draws nothing, and the window hears it", { timeout: 60_000 }, async () => {
  const findButton = (frame: Frame) => frame.getByRole("button", { name: "Find in document", exact: true });
  for (const state of ["too_large", "not_text", "failed"]) {
    const frame = await probe({ docs: [{ ...SPEC, url: page(state) }], shown: SPEC.path });
    await expect.poll(() => findButton(frame).isDisabled()).toBe(true);
    expect((await log(frame)).filter(entry => (entry as unknown[])[0] === "findable").at(-1)).toEqual(["findable", false]);
  }
  const frame = await probe({ docs: [{ ...SPEC, problem: "unreadable" }], shown: SPEC.path });
  expect(await findButton(frame).isDisabled()).toBe(true);
  await frame.evaluate(value => (window as unknown as { setup(value: unknown): void }).setup(value), { width: 320, docs: [SPEC], shown: SPEC.path });
  await expect.poll(() => findButton(frame).isDisabled()).toBe(false);
  expect((await log(frame)).filter(entry => (entry as unknown[])[0] === "findable").at(-1)).toEqual(["findable", true]);
});

test("a panel squeezed far below its minimum stays inside its column, its handle on the column's end", { timeout: 60_000 }, async () => {
  const frame = await probe({ docs: [NOTES], shown: NOTES.path, width: 36 });
  // The status keeps its own width and is cut at the panel's edge, below the head, rather than rewrapped over it.
  const cut = await frame.evaluate(() => {
    const body = document.querySelector(".doan-docs-body")!.getBoundingClientRect(), head = document.querySelector(".doan-docs-head")!.getBoundingClientRect();
    const status = document.querySelector(".doan-docs-body > .canvas-status")!.getBoundingClientRect();
    return { status: Math.round(status.width), headBottom: Math.round(head.bottom), bodyTop: Math.round(body.top), overflow: getComputedStyle(document.querySelector(".doan-docs-body")!).overflow };
  });
  expect(cut).toEqual({ status: 279, headBottom: cut.bodyTop, bodyTop: cut.bodyTop, overflow: "hidden" });
  const boxes = await frame.evaluate(() => {
    const rect = (selector: string) => { const r = document.querySelector(selector)!.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right) }; };
    const panel = document.querySelector<HTMLElement>(".doan-docs-panel")!;
    return { column: rect(".doan-docs-column"), panel: rect(".doan-docs-panel"), handle: rect(".doan-docs-handle"), overflow: getComputedStyle(panel).overflow };
  });
  expect(boxes.column.right - boxes.column.left).toBe(36);
  expect(boxes.panel).toEqual(boxes.column);
  expect(boxes.overflow).toBe("hidden");
  // The 8px handle straddles the end edge.
  expect(boxes.handle).toEqual({ left: boxes.column.right - 4, right: boxes.column.right + 4 });
});

test("Esc in the panel sends focus to the board, but Esc in the title menu only closes the menu", { timeout: 60_000 }, async () => {
  const frame = await probe({ docs: [SPEC, NOTES], shown: SPEC.path });
  await frame.locator(".doan-docs-title").press("Enter");
  await frame.locator('[role="menu"]').waitFor();
  await frame.page().keyboard.press("Escape");
  await frame.locator('[role="menu"]').waitFor({ state: "hidden" });
  expect(await log(frame)).not.toContainEqual(["escape"]);
  await expect.poll(() => frame.evaluate(() => document.activeElement?.classList.contains("doan-docs-title"))).toBe(true);
  await frame.page().keyboard.press("Escape");
  await expect.poll(() => log(frame)).toContainEqual(["escape"]);
});

// Folding the panel by any path (⇧⌘D, Hide documents, Hide UI, a control action) only flips `open`: the title menu must go
// with it, or it floats over the board and Radix keeps the page modal until Esc.
test("folding the panel closes its open title menu, and unfolding does not bring it back", { timeout: 60_000 }, async () => {
  const frame = await probe({ docs: [SPEC, NOTES], shown: SPEC.path });
  const menu = frame.locator('[role="menu"]');
  await frame.locator(".doan-docs-title").press("Enter");
  await menu.waitFor();
  expect(await frame.evaluate(() => document.documentElement.style.pointerEvents || document.body.style.pointerEvents)).toBe("none");
  const setOpen = (open: boolean) => frame.evaluate(value => { const top = window as unknown as { setup(value: unknown): void; last: object }; top.setup({ ...top.last, open: value }); }, open);
  await setOpen(false);
  await menu.waitFor({ state: "hidden" });
  expect(await frame.evaluate(() => document.querySelector(".doan-docs-menu") === null && (document.body.style.pointerEvents || document.documentElement.style.pointerEvents) !== "none")).toBe(true);
  await setOpen(true);
  await frame.locator(".doan-docs-title").waitFor();
  expect(await menu.count()).toBe(0);
});

// A page whose listener starts late (it posts ready after a while): a render asked before ready is sent again after it.
const latePage = `data:text/html,${encodeURIComponent(`<script>
  const post = message => parent.postMessage({ type: "doan-doc", ...message }, "*");
  setTimeout(() => {
    addEventListener("message", event => { if (event.data.kind === "render") { document.title = "rendered " + event.data.rev; post({ kind: "state", state: "shown", rev: event.data.rev }); } });
    post({ kind: "ready" });
  }, 400);
</script>`)}`;
test("a file change before the page listens is drawn once the page says ready", { timeout: 60_000 }, async () => {
  const doc = { ...SPEC, url: latePage };
  const frame = await probe({ docs: [doc], shown: doc.path });
  await frame.evaluate(value => (window as unknown as { setup(value: unknown): void }).setup(value), { width: 320, docs: [doc], shown: doc.path, revision: "1" });
  await expect.poll(() => frame.locator(".doc-frame").getAttribute("data-pending"), { timeout: 4_000 }).toBeNull();
});

test("an unreadable document's block says what the page found: too large, or not text", { timeout: 60_000 }, async () => {
  const log1: Doc = { path: ".doan/canvases/checkout.log.md", title: "Event log", problem: "unreadable", url: page("too_large") };
  const frame = await probe({ docs: [log1], shown: log1.path });
  await expect.poll(() => frame.locator(".canvas-status-block p").first().textContent()).toBe("checkout.log.md is too large to show here.");
  expect(await frame.locator(".canvas-status-block p").nth(1).textContent()).toBe("Open it in an editor.");
  // The menu row keeps the listing's combined reason.
  expect(await frame.locator(".doan-docs-title").evaluate(node => document.getElementById(node.getAttribute("aria-describedby") ?? "")?.textContent))
    .toBe("Too large, not a text file, or not UTF-8. Open it in an editor to check its contents.");
  await frame.evaluate(value => (window as unknown as { setup(value: unknown): void }).setup(value), { width: 320, docs: [{ ...log1, url: page("not_text") }], shown: log1.path });
  await expect.poll(() => frame.locator(".canvas-status-block p").first().textContent()).toBe("checkout.log.md isn’t a text file or isn’t UTF-8 text.");
});

// Stage 2: Find in document in the head, the find bar inside the document area, and the touch signal for ⌘F.
test("Find in document sits before Hide documents, is named alone with no key, and shows the document's bar as open", { timeout: 60_000 }, async () => {
  const frame = await probe({ docs: [SPEC], shown: SPEC.path });
  expect(await frame.locator(".doan-docs-head button").evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label") ?? node.textContent))).toEqual(["Checkout spec", "Find in document", "Hide documents"]);
  const button = frame.getByRole("button", { name: "Find in document", exact: true });
  expect(await button.getAttribute("aria-keyshortcuts")).toBeNull();
  expect(await button.getAttribute("aria-expanded")).toBe("false");
  await button.hover();
  const tip = frame.locator("[role=tooltip]");
  await tip.waitFor();
  expect(await tip.textContent()).toBe("Find in document");
  expect(await frame.locator("[data-radix-popper-content-wrapper] .doan-kbd").count()).toBe(0);
  await button.click();
  expect(await log(frame)).toContainEqual(["find"]);
  await frame.evaluate(value => (window as unknown as { setup(value: unknown): void }).setup(value), { width: 320, docs: [SPEC], shown: SPEC.path, findOpen: true, findBar: true });
  // React renders the new setup after the evaluate returns.
  await expect.poll(() => button.getAttribute("aria-expanded")).toBe("true");
  // The bar sits in the document area, over the page.
  expect(await frame.locator(".doan-docs-body > .probe-bar").count()).toBe(1);
});

// A page that posts touch when clicked and answers a find with two matches.
const findPage = `data:text/html,${encodeURIComponent(`<p id="text">card card</p><script>
  const post = message => parent.postMessage({ type: "doan-doc", ...message }, "*");
  addEventListener("message", event => {
    if (event.data.kind === "find") post({ kind: "found", query: event.data.query, total: 2, current: 0 });
    if (event.data.kind === "render") post({ kind: "state", state: "shown", rev: event.data.rev });
  });
  addEventListener("pointerdown", () => post({ kind: "touch" }));
  post({ kind: "ready" }); post({ kind: "state", state: "shown", rev: 0 });
</script>`)}`;

test("a press in the panel or a touch from its page marks the document as touched", { timeout: 60_000 }, async () => {
  const doc = { ...SPEC, url: findPage };
  const frame = await probe({ docs: [doc], shown: doc.path });
  await expect.poll(() => frame.locator(".doc-frame").getAttribute("data-pending")).toBeNull();
  await frame.frameLocator(".doc-frame").locator("#text").click();
  await expect.poll(() => log(frame)).toContainEqual(["touch"]);
  await frame.evaluate(() => { (window as unknown as { log: unknown[] }).log.length = 0; });
  await frame.locator(".doan-docs-head").click({ position: { x: 200, y: 10 } });
  expect(await log(frame)).toContainEqual(["touch"]);
});

test("a find asked before the page is ready is sent once it is, and its answer reaches the bar", { timeout: 60_000 }, async () => {
  const doc = { ...SPEC, url: findPage };
  const frame = await probe({ docs: [NOTES], shown: NOTES.path });
  await frame.evaluate(() => (window as unknown as { findHost: { find(query: string, safe: unknown): void } }).findHost.find("card", {}));
  await frame.evaluate(value => (window as unknown as { setup(value: unknown): void }).setup(value), { width: 320, docs: [doc], shown: doc.path });
  await expect.poll(() => log(frame)).toContainEqual(["view", "card", 2, 0]);
});

// Stage 2 marks: the changed document's menu row, and the panel title while another document is unseen.
test("a changed or new document carries the dot on its menu row; the title carries one only for another document", { timeout: 60_000 }, async () => {
  const states = { ...SPEC, path: ".doan/canvases/checkout.states.md", title: "States and copy", unseen: "changed" };
  const decisions = { ...SPEC, path: ".doan/canvases/checkout.decisions.md", title: "Decisions", unseen: "new" };
  const frame = await probe({ docs: [{ ...SPEC, unseen: "changed" }, states, decisions] as Doc[], shown: SPEC.path });
  const title = frame.locator(".doan-docs-title .row-slot.unseen");
  expect(await title.getAttribute("aria-label")).toBe("Another document changed");
  // By key, as the other menu tests open it: a press lands wherever the last test left the pointer.
  await frame.locator(".doan-docs-title").press("Enter");
  await frame.locator('[role="menu"]').waitFor();
  expect(await frame.getByRole("menuitemradio").evaluateAll(rows => rows.map(row => row.querySelector(".row-slot.unseen")?.getAttribute("aria-label") ?? null)))
    .toEqual([null, "States and copy changed since you last viewed it", "Decisions is new"]);
  await frame.page().keyboard.press("Escape");
  // Only the shown document unseen (it is about to be seen): no title dot.
  await frame.evaluate(value => (window as unknown as { setup(value: unknown): void }).setup(value), { width: 320, docs: [{ ...SPEC, unseen: "changed" }, { ...states, unseen: undefined }], shown: SPEC.path });
  await expect.poll(() => title.count()).toBe(0);
});

test("showing a document without a page drops the previous document's count until a page answers", { timeout: 60_000 }, async () => {
  const doc = { ...SPEC, url: findPage };
  const frame = await probe({ docs: [doc, NOTES], shown: doc.path });
  await frame.evaluate(() => (window as unknown as { findHost: { find(query: string, safe: unknown): void } }).findHost.find("card", {}));
  await expect.poll(() => log(frame)).toContainEqual(["view", "card", 2, 0]);
  await frame.evaluate(value => (window as unknown as { setup(value: unknown): void }).setup(value), { width: 320, docs: [doc, NOTES], shown: NOTES.path });
  await expect.poll(async () => (await log(frame)).filter(entry => (entry as unknown[])[0] === "view").at(-1)).toEqual(["view", "card", 0, -1]);
});
