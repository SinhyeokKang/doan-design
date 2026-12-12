import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, unlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { _electron, type ElectronApplication, type Frame, type Page } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { closeElectron } from "../../runtime/electronDom";
import { DOC_BUNDLE } from "../main/docBundle";
import { docPageUrl } from "../main/serve/docPage";
import { startServer, type LocalServer } from "../main/serve/server";

// The page as the app shows it: the real server, bundle and CSP, in a sandboxed iframe whose parent collects its
// messages as the renderer would. Rendering, the CSP and the click handling come from the engine. runtime/electronDom
// allows no network, so this window allows only this test's loopback server.
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-doc-page-")));
const repo = join(tmp, "repo");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
let app: ElectronApplication | null = null;
let win: Page;
const electronDir = mkdtempSync(join(tmpdir(), "doan-doc-electron-"));
let server: LocalServer;
let key: string;

beforeAll(async () => {
  mkdirSync(join(repo, ".doan/canvases/app"), { recursive: true });
  mkdirSync(join(repo, "docs"), { recursive: true });
  writeFileSync(join(repo, ".doan/canvases/app/shot.png"), PNG);
  writeFileSync(join(repo, "docs/outside.png"), PNG);
  writeFileSync(join(repo, ".doan/canvases/app/home.spec.md"), [
    "# Home spec", "", "[Other](other%20spec.md) and [Site](https://example.com/a) and [Bad](%6Aavascript:alert(1))", "",
    "[Refused](javascript:alert(1)) and [File](file:///etc/passwd) and [Final](other%20spec.md)", "",
    "<script>window.ran = true</script><img src=x onerror=\"window.ran = true\">", "",
    "![shot](shot.png) ![unserved](../../../docs/outside.png) ![away](../../../../../../x.png)", "", "- [x] done", "", "| L | C | R |", "|:--|:-:|--:|", "| 1 | 2 | 3 |", "", "## States", "",
  ].join("\n"));
  server = await startServer(() => {}, DOC_BUNDLE);
  key = server.addFolder({ root: repo, scope: [".doan/canvases"] });
  const packageDir = dirname(createRequire(import.meta.url).resolve("electron/package.json"));
  const pathFile = join(packageDir, "path.txt");
  const binary = existsSync(pathFile) ? join(packageDir, "dist", readFileSync(pathFile, "utf8").trim()) : "";
  if (!existsSync(binary)) throw new Error("The Electron binary is missing: run `node -e \"require('electron')\"` in app/ once.");
  const main = join(electronDir, "main.cjs");
  writeFileSync(main, `
const { app, BrowserWindow, session } = require("electron");
app.dock?.hide();
app.on("window-all-closed", () => app.quit());
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !/^(about|data):|^http:\\/\\/127\\.0\\.0\\.1:${server.port}\\//.test(details.url) }));
  const win = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  void win.loadURL("about:blank");
});`);
  app = await _electron.launch({ executablePath: binary, args: [main, `--user-data-dir=${join(electronDir, "user-data")}`], timeout: 15_000 });
  win = await app.firstWindow({ timeout: 15_000 });
  await win.waitForLoadState("load");
  win.setDefaultTimeout(8_000);
}, 60_000);

afterAll(async () => {
  await closeElectron(app, electronDir);
  await server?.close();
  rmSync(tmp, { recursive: true, force: true });
}, 30_000);

type Message = { kind?: string; state?: string; rev?: number; href?: string };

// `anchor` is posted the moment the page says ready, as the panel does for a link to another document with a fragment.
async function show(rel: string, anchor?: string): Promise<{ outer: Frame; page: Frame; url: string }> {
  const url = docPageUrl(`http://127.0.0.1:${server.port}/t/${server.token}/${key}/`, rel)!;
  await win.evaluate(([src, fragment]) => {
    document.body.innerHTML = "";
    const top = window as unknown as { got: unknown[] };
    top.got = [];
    const iframe = document.createElement("iframe");
    iframe.id = "doc";
    iframe.sandbox.add("allow-scripts");
    iframe.style.cssText = "width:600px;height:400px";
    window.onmessage = event => {
      if (event.source !== iframe.contentWindow) return;
      top.got.push(event.data);
      if (fragment !== undefined && (event.data as { kind?: string }).kind === "ready") iframe.contentWindow!.postMessage({ type: "doan-doc", kind: "anchor", fragment }, "*");
    };
    iframe.src = src!;
    document.body.append(iframe);
  }, [url, anchor] as const);
  const outer = win.mainFrame();
  await outer.waitForFunction(() => (window as unknown as { got: Message[] }).got.some(message => message.kind === "state"));
  const page = outer.childFrames()[0]!;
  return { outer, page, url };
}

const got = (outer: Frame) => outer.evaluate(() => (window as unknown as { got: Message[] }).got);

test("renders the document with raw HTML as text and the folder's images only", async () => {
  const { outer, page } = await show(".doan/canvases/app/home.spec.md");
  expect(await got(outer)).toContainEqual({ type: "doan-doc", kind: "ready" });
  expect(await got(outer)).toContainEqual({ type: "doan-doc", kind: "state", state: "shown", rev: 0 });
  expect(await page.locator("h1").textContent()).toBe("Home spec");
  expect(await page.locator("#user-content-states").count()).toBe(1);
  expect(await page.locator("#doc script").count()).toBe(0);
  expect(await page.locator("#doc").textContent()).toContain("<script>");
  expect(await page.evaluate(() => (window as unknown as { ran?: boolean }).ran)).toBeUndefined();
  await page.waitForFunction(() => (document.querySelector("img[alt=shot]") as HTMLImageElement | null)?.naturalWidth === 1);
  // Inside the folder but outside the served scope (the server's 404) and refused: the image-off icon and the alt text.
  await page.waitForFunction(() => document.querySelector("img[alt=unserved]") === null);
  expect(await page.locator("#doc img").evaluateAll(imgs => imgs.map(img => img.getAttribute("alt")))).toEqual(["shot"]);
  const broken = page.locator("#doc .doan-broken");
  expect(await broken.allTextContents()).toEqual(expect.arrayContaining(["unserved", "away"]));
  expect(await broken.first().evaluate(span => {
    const icon = span.querySelector("svg")!;
    return { display: getComputedStyle(span).display, color: getComputedStyle(span).color, icon: [icon.getBoundingClientRect().width, getComputedStyle(icon).color] };
  })).toEqual({ display: "inline-flex", color: "rgb(82, 82, 82)", icon: [16, "rgb(95, 95, 95)"] });
  expect(await page.locator("input[type=checkbox]").isDisabled()).toBe(true);
  // The CSP refuses style attributes, so alignment comes from data-align and doc.css.
  expect(await page.locator("td").evaluateAll(cells => cells.map(cell => getComputedStyle(cell).textAlign))).toEqual(["left", "center", "right"]);
});

test("a link click goes to the window as the rendered href, and the page never navigates", async () => {
  const { outer, page, url } = await show(".doan/canvases/app/home.spec.md");
  for (const name of ["Other", "Site", "Bad"]) await page.getByText(name, { exact: true }).click();
  await outer.waitForFunction(() => (window as unknown as { got: Message[] }).got.filter(message => message.kind === "link").length === 3);
  expect((await got(outer)).filter(message => message.kind === "link").map(message => message.href)).toEqual(["other%20spec.md", "https://example.com/a", "%6Aavascript:alert(1)"]);
  expect(page.url()).toBe(url);
});

// A refused scheme is drawn as a link but has no href: a click posts nothing and the page stays where it is.
test("a link with a refused scheme looks like a link, has no href, and does nothing when clicked", async () => {
  const { outer, page, url } = await show(".doan/canvases/app/home.spec.md");
  const look = (name: string) => page.getByText(name, { exact: true }).evaluate(node => { const style = getComputedStyle(node); return [node.tagName, style.color, style.textDecorationLine, style.cursor]; });
  const normal = await look("Other");
  for (const name of ["Refused", "File"]) {
    const link = page.getByText(name, { exact: true });
    expect(await link.getAttribute("href")).toBeNull();
    expect(await look(name)).toEqual(normal);
    await link.click();
  }
  // Final's message arrives after anything the refused clicks would have posted.
  await page.getByText("Final", { exact: true }).click();
  await outer.waitForFunction(() => (window as unknown as { got: Message[] }).got.some(message => message.kind === "link"));
  expect((await got(outer)).filter(message => message.kind === "link").map(message => message.href)).toEqual(["other%20spec.md"]);
  expect(page.url()).toBe(url);
});

test("Esc goes to the window; a render command draws the changed file in place", async () => {
  const file = join(repo, ".doan/canvases/app/changing.md");
  writeFileSync(file, "# First\n");
  const { outer, page } = await show(".doan/canvases/app/changing.md");
  await page.locator("h1").click();
  await page.page().keyboard.press("Escape");
  await outer.waitForFunction(() => (window as unknown as { got: Message[] }).got.some(message => message.kind === "escape"));
  writeFileSync(file, "# Second\n");
  await outer.evaluate(() => (document.getElementById("doc") as HTMLIFrameElement).contentWindow!.postMessage({ type: "doan-doc", kind: "render", rev: 1 }, "*"));
  await outer.waitForFunction(() => (window as unknown as { got: Message[] }).got.some(message => message.kind === "state" && message.rev === 1));
  expect(await page.locator("h1").textContent()).toBe("Second");
  unlinkSync(file);
  await outer.evaluate(() => (document.getElementById("doc") as HTMLIFrameElement).contentWindow!.postMessage({ type: "doan-doc", kind: "render", rev: 2 }, "*"));
  await outer.waitForFunction(() => (window as unknown as { got: Message[] }).got.some(message => message.kind === "state" && message.rev === 2));
  expect((await got(outer)).find(message => message.rev === 2)?.state).toBe("missing");
});

// The panel sends a fragment for another document right after that page's ready, before its first render has drawn
// the heading; a mermaid block above it keeps that render slow.
test("an anchor sent at ready scrolls to its heading once the first render has drawn it, also after a diagram", async () => {
  writeFileSync(join(repo, ".doan/canvases/app/target.md"), [
    "# Target", "", "```mermaid", "flowchart TD", "  A --> B", "```", "",
    ...Array.from({ length: 60 }, (_, i) => `Line ${i}`), "", "## Section B", "", ...Array.from({ length: 60 }, (_, i) => `More ${i}`),
  ].join("\n\n"));
  const { outer, page } = await show(".doan/canvases/app/target.md", "section-b");
  expect(await page.locator(".doan-mermaid svg").count()).toBe(1);
  await expect.poll(() => page.evaluate(() => Math.round(document.getElementById("user-content-section-b")!.getBoundingClientRect().top)), { timeout: 3_000 }).toBe(0);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  // Once drawn, an anchor (a link within the document) scrolls at once; "" is the top.
  await send(outer, { kind: "anchor", fragment: "" });
  await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 3_000 }).toBe(0);
});

// The page draws in the app's face: Geist from the bundle, allowed by the CSP's font-src, not a fallback.
test("the page loads the bundled Geist face and its text uses it", async () => {
  const { page } = await show(".doan/canvases/app/home.spec.md");
  await page.waitForFunction(() => document.fonts.status === "loaded");
  const face = await page.evaluate(async () => {
    await document.fonts.load('14px "Geist"');
    return { loaded: [...document.fonts].filter(font => font.family.replace(/"/g, "") === "Geist").map(font => font.status), family: getComputedStyle(document.querySelector("h1")!).fontFamily, check: document.fonts.check('14px "Geist"') };
  });
  expect(face.loaded).toEqual(["loaded"]);
  expect(face.check).toBe(true);
  expect(face.family.startsWith('Geist') || face.family.startsWith('"Geist"')).toBe(true);
});

// Mermaid runs in the page with securityLevel "strict"; the CSP's style-src 'unsafe-inline' lets its styles apply.
test("a mermaid flowchart draws as a styled SVG in its block, and the page says shown once it is drawn", async () => {
  writeFileSync(join(repo, ".doan/canvases/app/flow.md"), ["# Flow", "", "```mermaid", "flowchart TD", "  Cart --> Pay", "```", "", "After"].join("\n"));
  const { page } = await show(".doan/canvases/app/flow.md");
  expect(await page.locator("pre.doan-mermaid").count()).toBe(0);
  const svg = page.locator(".doan-mermaid svg");
  expect(await svg.count()).toBe(1);
  expect(await page.locator(".doan-mermaid").textContent()).toContain("Cart");
  // Without the inline styles mermaid's shapes fill black (the PoC's no-inline-style run).
  const fill = await page.locator(".doan-mermaid svg .node rect, .doan-mermaid svg .node path").first().evaluate(node => getComputedStyle(node).fill);
  expect(fill).not.toBe("rgb(0, 0, 0)");
  expect(await page.locator("p").last().textContent()).toBe("After");
});

test("a broken mermaid block shows why and its source in place, and the rest still draws", async () => {
  const source = "flowchart TD\n  Cart --\n";
  writeFileSync(join(repo, ".doan/canvases/app/broken.md"), ["# Broken", "", "```mermaid", "flowchart TD", "  Cart --", "```", "", "```mermaid", "flowchart TD", "  A --> B", "```", "", "After"].join("\n"));
  const { outer, page } = await show(".doan/canvases/app/broken.md");
  expect((await got(outer)).filter(message => message.kind === "state").map(message => message.state)).toEqual(["shown"]);
  const error = page.locator(".doan-mermaid-error");
  expect(await error.count()).toBe(1);
  const reason = await error.locator("[role=note]").textContent();
  expect(reason).toMatch(/^Couldn’t draw this diagram\. \S/);
  expect(await error.locator("pre code").textContent()).toBe(source);
  expect(await page.locator(".doan-mermaid svg").count()).toBe(1);
  expect(await page.locator("p").last().textContent()).toBe("After");
  // Mermaid's own error drawing never reaches the page.
  expect(await page.locator("body > :not(#doc)").evaluateAll(nodes => nodes.filter(node => node.tagName !== "SCRIPT").length)).toBe(0);
});

// elkjs is a stub (elkStub.ts): a diagram that asks for ELK says so in its block; the default layout still draws.
test("a diagram that asks for ELK layout shows why in its block, and diagrams without it draw", async () => {
  writeFileSync(join(repo, ".doan/canvases/app/elk.md"), ["```mermaid", "---", "config:", "  layout: elk", "---", "flowchart TD", "  A --> B", "```", "", "```mermaid", "stateDiagram-v2", "  [*] --> C", "```"].join("\n"));
  const { outer, page } = await show(".doan/canvases/app/elk.md");
  expect((await got(outer)).filter(message => message.kind === "state").map(message => message.state)).toEqual(["shown"]);
  expect(await page.locator(".doan-mermaid-error [role=note]").textContent()).toBe("Couldn’t draw this diagram. ELK layout isn’t supported. Remove layout: elk to use the default layout.");
  expect(await page.locator(".doan-mermaid svg").count()).toBe(1);
});

test("a diagram's labels and click lines run nothing", async () => {
  writeFileSync(join(repo, ".doan/canvases/app/hostile.md"), ["```mermaid", "flowchart TD", "  A[\"<img src=x onerror='window.ran=1'>\"] --> B", "  click A call ran()", "  click B \"javascript:window.ran=2\"", "```"].join("\n"));
  const { page } = await show(".doan/canvases/app/hostile.md");
  await page.locator(".doan-mermaid svg, .doan-mermaid-error").first().waitFor();
  for (const node of await page.locator(".doan-mermaid svg .node").all()) await node.click({ force: true }).catch(() => undefined);
  expect(await page.evaluate(() => (window as unknown as { ran?: unknown }).ran)).toBeUndefined();
  // Mermaid's sanitizer keeps a label's tag but none of its handlers.
  expect(await page.locator("#doc *").evaluateAll(nodes => nodes.flatMap(node => [...node.attributes].map(attribute => attribute.name)).filter(name => name.startsWith("on")))).toEqual([]);
});

test("a document without a diagram loads no mermaid chunk", async () => {
  const { page } = await show(".doan/canvases/app/home.spec.md");
  const scripts = await page.evaluate(() => performance.getEntriesByType("resource").map(entry => new URL(entry.name).pathname.split("/").pop()).filter(name => name!.endsWith(".js")));
  expect(scripts).toEqual(["doc.js"]);
});

// Find runs inside the page over the rendered text, as the board's find folds it (canvasScript findText), and paints with
// CSS Custom Highlights: no element is added or changed.
const send = (outer: Frame, command: Record<string, unknown>) => outer.evaluate(value => (document.getElementById("doc") as HTMLIFrameElement).contentWindow!.postMessage({ type: "doan-doc", ...value }, "*"), command);
const founds = async (outer: Frame) => (await got(outer)).filter(message => message.kind === "found") as unknown as { query: string; total: number; current: number }[];
const highlights = (page: Frame) => page.evaluate(() => ({ all: CSS.highlights.get("doan-find")?.size ?? 0, current: [...(CSS.highlights.get("doan-find-current") ?? [])].map(range => range.toString()) }));

test("find counts text, code and table cells but not a diagram's labels, and paints the matches", async () => {
  writeFileSync(join(repo, ".doan/canvases/app/find.md"), ["# Card states", "", "| State | Copy |", "|---|---|", "| Declined | Your CARD was declined. |", "", "```ts", "const card = 1;", "```", "", "```mermaid", "flowchart TD", "  A[Card accepted?] --> B", "```", "", "Narrow  screens fold the card fields."].join("\n"));
  const { outer, page } = await show(".doan/canvases/app/find.md");
  const before = await page.locator("#doc").innerHTML();
  await send(outer, { kind: "find", query: "card", accent: "" });
  await outer.waitForFunction(() => (window as unknown as { got: Message[] }).got.some(message => message.kind === "found"));
  expect(await founds(outer)).toEqual([{ type: "doan-doc", kind: "found", query: "card", total: 4, current: 0 }]);
  // The current match is painted on its own layer, the other three on the other.
  expect(await highlights(page)).toEqual({ all: 3, current: ["Card"] });
  expect(await page.locator("#doc").innerHTML()).toBe(before);
  // Whitespace and a no-break space fold to one space, as on the board.
  await send(outer, { kind: "find", query: "card fields", accent: "" });
  await outer.waitForFunction(() => (window as unknown as { got: Message[] }).got.filter(message => message.kind === "found").length === 2);
  expect((await founds(outer)).at(-1)).toMatchObject({ total: 1, current: 0 });
});

test("find steps wrap both ways, a missing query finds nothing, and clear removes the paint", async () => {
  writeFileSync(join(repo, ".doan/canvases/app/steps.md"), "one two\n\none two\n\none\n");
  const { outer, page } = await show(".doan/canvases/app/steps.md");
  const next = async (count: number) => outer.waitForFunction(n => (window as unknown as { got: Message[] }).got.filter(message => message.kind === "found").length === n, count);
  await send(outer, { kind: "find", query: "two", accent: "" }); await next(1);
  await send(outer, { kind: "find-step", direction: 1 }); await next(2);
  await send(outer, { kind: "find-step", direction: 1 }); await next(3);
  await send(outer, { kind: "find-step", direction: -1 }); await next(4);
  expect((await founds(outer)).map(found => found.current)).toEqual([0, 1, 0, 1]);
  await send(outer, { kind: "find", query: "three", accent: "" }); await next(5);
  expect((await founds(outer)).at(-1)).toMatchObject({ query: "three", total: 0, current: -1 });
  await send(outer, { kind: "find", query: "one", accent: "" }); await next(6);
  expect((await highlights(page)).all).toBe(2);
  await send(outer, { kind: "find-clear" });
  await expect.poll(() => highlights(page)).toEqual({ all: 0, current: [] });
});

test("the current match is scrolled into view; the colours follow the window's accent", async () => {
  writeFileSync(join(repo, ".doan/canvases/app/long.md"), [...Array.from({ length: 80 }, (_, i) => `Line ${i}`), "", "Needle here"].join("\n\n"));
  const { outer, page } = await show(".doan/canvases/app/long.md");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await send(outer, { kind: "find", query: "needle", accent: "#00ff00" });
  await outer.waitForFunction(() => (window as unknown as { got: Message[] }).got.some(message => message.kind === "found"));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const rect = await page.evaluate(() => { const range = [...CSS.highlights.get("doan-find-current")!][0] as Range; const box = range.getBoundingClientRect(); return { top: box.top, bottom: box.bottom, height: innerHeight }; });
  expect(rect.top).toBeGreaterThanOrEqual(56);
  expect(rect.bottom).toBeLessThanOrEqual(rect.height);
  const sheet = await page.evaluate(() => document.adoptedStyleSheets.flatMap(item => [...item.cssRules].map(rule => rule.cssText)).join("\n"));
  expect(sheet).toContain("rgba(0, 255, 0, 0.2)");
  expect(sheet).toContain("rgba(0, 255, 0, 0.55)");
});

test("a redraw finds again and answers, keeping the current match where it can", async () => {
  const file = join(repo, ".doan/canvases/app/again.md");
  writeFileSync(file, "a x\n\na x\n\na x\n");
  const { outer } = await show(".doan/canvases/app/again.md");
  const next = async (count: number) => outer.waitForFunction(n => (window as unknown as { got: Message[] }).got.filter(message => message.kind === "found").length === n, count);
  await send(outer, { kind: "find", query: "x", accent: "" }); await next(1);
  await send(outer, { kind: "find-step", direction: -1 }); await next(2);
  writeFileSync(file, "a x\n\na x\n");
  await send(outer, { kind: "render", rev: 1 }); await next(3);
  expect((await founds(outer)).map(found => [found.total, found.current])).toEqual([[3, 0], [3, 2], [2, 1]]);
});

// ⌘F's area touched last (App findTouched): a wheel run is told once per 250 ms, but a press, a key, or a wheel after
// the pointer came back from outside the page is told at once, so a switch to the document is never dropped.
test("touch: a press or key is told at once, a wheel run once, and again after the pointer comes back", async () => {
  writeFileSync(join(repo, ".doan/canvases/app/touch.md"), Array.from({ length: 80 }, (_, i) => `Line ${i}`).join("\n\n"));
  const { outer, page } = await show(".doan/canvases/app/touch.md");
  const touches = async () => (await got(outer)).filter(message => message.kind === "touch").length;
  const mouse = page.page().mouse;
  await mouse.move(100, 100);
  await mouse.wheel(0, 40);
  await mouse.wheel(0, 40);
  await expect.poll(touches).toBe(1);
  await mouse.down(); await mouse.up();
  await expect.poll(touches).toBe(2);
  // Out of the page (the iframe sits at the window's top start) and back within 250 ms.
  await mouse.move(700, 500);
  await mouse.move(100, 100);
  await mouse.wheel(0, 40);
  await expect.poll(touches).toBe(3);
});
