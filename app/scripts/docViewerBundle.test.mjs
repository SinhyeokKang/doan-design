import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { docMarkdownHtml } from "../src/main/docMarkdown.ts";
import { docExternalLinks, externalUrl } from "../src/main/docLinks.ts";
import { launchElectronDom } from "../runtime/electronDom.ts";
import { buildDocBundle } from "../src/docPage/bundlePlugin.ts";
import { noticePackages } from "./notices.mjs";

const viewer = name => readFileSync(new URL(`../../cli/internal/export/viewer/${name}`, import.meta.url), "utf8");
const fixture = JSON.parse(readFileSync(new URL("../../schema/fixtures/doc-export/cases.json", import.meta.url), "utf8"));

test("the exported document scripts match their TypeScript sources", () => {
  execFileSync(process.execPath, [fileURLToPath(new URL("./docViewerBundle.mjs", import.meta.url)), "--check"]);
});

// elkjs (EPL-2.0 or GPL-3.0) never ships: its package names its classes org.eclipse.elk.
test("the exported mermaid has the ELK stub, not elkjs, and dompurify's notice under its Apache-2.0 option", () => {
  const mermaid = viewer("docMermaid.js"), notices = viewer("docMermaid.notices.txt");
  expect(mermaid).not.toContain("org.eclipse.elk");
  expect(mermaid).toContain("ELK layout isn’t supported. Remove layout: elk to use the default layout.");
  expect(notices).not.toMatch(/^elkjs /m);
  expect(notices).toMatch(/^dompurify [\d.]+ \(Apache-2\.0, chosen from MPL-2\.0 OR Apache-2\.0\)$/m);
  expect(notices).toContain("Apache License");
});

const named = file => new Set([...viewer(file).matchAll(/^(\S+) (\S+) \(/gm)].map(([, name, version]) => `${name}@${version}`));

// Code bundled inside another package's dist (named by its source map) carries its own notice too.
test("the exported mermaid's notices name the packages its dependencies bundled", () => {
  const packages = named("docMermaid.notices.txt");
  for (const pkg of ["langium@4.4.0", "chevrotain-allstar@0.5.0", "vscode-jsonrpc@9.0.3", "vscode-languageserver-protocol@3.18.4",
    "vscode-languageserver-types@3.18.4", "vscode-languageserver-textdocument@1.0.15", "vscode-uri@3.1.0", "path-browserify@1.0.1",
    "js-yaml@4.3.2", "fastdom@1.0.12"]) expect(packages, pkg).toContain(pkg);
});

test("a package bundled with no notice stops the generator", async () => {
  const dir = mkdtempSync(join(tmpdir(), "doan-notices-"));
  try {
    const host = join(dir, "node_modules", "host");
    mkdirSync(join(host, "dist"), { recursive: true });
    writeFileSync(join(host, "package.json"), JSON.stringify({ name: "host", version: "1.0.0", license: "MIT" }));
    writeFileSync(join(host, "LICENSE"), "MIT");
    writeFileSync(join(host, "dist", "a.mjs"), "export {};");
    writeFileSync(join(host, "dist", "a.mjs.map"), JSON.stringify({ sources: ["../node_modules/.pnpm/unlisted@2.0.0/node_modules/unlisted/a.js"] }));
    await expect(noticePackages([join(host, "dist", "a.mjs")])).rejects.toThrow(/host bundles unlisted@2\.0\.0.*Vendor its license/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A pnpm directory is `<name>@<version>`, then `_<peer>@<version>` suffixes; `_` is also legal inside a package name.
test("a bundled package whose name has an underscore, or that carries peer suffixes, is still named", async () => {
  const dir = mkdtempSync(join(tmpdir(), "doan-notices-"));
  try {
    const host = join(dir, "node_modules", "host");
    mkdirSync(join(host, "dist"), { recursive: true });
    writeFileSync(join(host, "package.json"), JSON.stringify({ name: "host", version: "1.0.0", license: "MIT" }));
    writeFileSync(join(host, "LICENSE"), "MIT");
    writeFileSync(join(host, "dist", "a.mjs"), "export {};");
    for (const [segment, key] of [["string_decoder@1.3.0", "string_decoder@1.3.0"], ["unlisted@2.0.0_peer@1.0.0_other_name@3.0.0", "unlisted@2.0.0"], ["@scope+pkg_x@4.0.0_peer@1.0.0", "@scope/pkg_x@4.0.0"]]) {
      writeFileSync(join(host, "dist", "a.mjs.map"), JSON.stringify({ sources: [`../node_modules/.pnpm/${segment}/node_modules/x/a.js`] }));
      await expect(noticePackages([join(host, "dist", "a.mjs")]), segment).rejects.toThrow(new RegExp(`host bundles ${key.replace(/[.\/]/g, "\\$&")}, which`));
    }
    writeFileSync(join(host, "dist", "a.mjs.map"), JSON.stringify({ sources: ["../node_modules/.pnpm/not-a-package/node_modules/x/a.js"] }));
    await expect(noticePackages([join(host, "dist", "a.mjs")])).rejects.toThrow(/not-a-package/);
    writeFileSync(join(host, "dist", "a.mjs.map"), JSON.stringify({ sources: ["../node_modules/.pnpm/node_modules/x/a.js"] }));
    await expect(noticePackages([join(host, "dist", "a.mjs")])).resolves.toBeInstanceOf(Map);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The app ships these two notices files for its document page and main's markdown converter (package.json extraResources).
test("the app's document page holds only packages the shipped notices name", async () => {
  const shipped = new Set([...named("docRender.notices.txt"), ...named("docMermaid.notices.txt")]);
  const { moduleIds } = await buildDocBundle();
  const packages = [...(await noticePackages(moduleIds)).keys()];
  expect(packages).toEqual(expect.arrayContaining(["mermaid@12.4.1", "markdown-it@15.0.3", "langium@4.4.0"]));
  expect(packages.filter(pkg => !shipped.has(pkg))).toEqual([]);
}, 120_000);

// Go's side of the same file is cli/internal/export/docmd_test.go.
test("the renderer reads the shared document fixture as Go does", () => {
  for (const c of fixture.cases) {
    if (c.images) {
      const asked = [];
      docMarkdownHtml(c.markdown, { image: src => { if (!asked.includes(src)) asked.push(src); return null; } });
      expect(asked, c.name).toEqual(c.images);
    }
    if (c.mermaid !== undefined) expect(docMarkdownHtml(c.markdown, { image: () => null }).includes('class="doan-mermaid"'), c.name).toBe(c.mermaid);
    if (c.external) expect(docExternalLinks(c.markdown), c.name).toEqual(c.external);
    if (c.externalRaw) expect([...new Set(c.externalRaw.map(externalUrl).filter(url => url !== null))], c.name).toEqual(c.external);
  }
});

// The document srcdoc as cli/internal/export/docs.go builds it: only hash-allowed scripts run.
function docPage(docs, mermaid = false) {
  const scripts = [viewer("docRender.js"), ...(mermaid ? [viewer("docMermaid.js")] : []), viewer("docFrame.js")];
  const hashes = scripts.map(s => `'sha256-${createHash("sha256").update(s).digest("base64")}'`).join(" ");
  const data = JSON.stringify({ docs }).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${hashes}; style-src 'unsafe-inline'; img-src data:; font-src data:">`
    + `<style>${viewer("doc.css")}</style><script type="application/json" id="doan-doc-data">${data}</script></head><body><main id="doc" hidden></main>`
    + scripts.map(s => `<script>${s}</script>`).join("") + "</body></html>";
}

let dom = null;
beforeAll(async () => { dom = await launchElectronDom(); }, 60_000);
afterAll(async () => { await dom?.close(); }, 30_000);

const DOCS = [
  { title: "Spec", path: ".doan/canvases/spec.md", links: ["https://example.com/listed"],
    images: { "a.png": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" },
    markdown: "# Spec\n\n<script>window.ran = 1</script> <img src=x onerror=\"window.ran = 2\">\n\n![a](a.png) ![b](b.png)\n\n"
      + "[listed](https://example.com/listed) [unlisted](https://example.com/other) [js](javascript:window.ran=3) [doc](notes.md#part) [canvas](other.html) [top](#end)\n\n"
      + "x\n\n".repeat(80) + "## End\n" },
  { title: "Notes", path: ".doan/canvases/notes.md", markdown: "# Notes\n" },
];

test("an exported document runs none of its markup and handles each kind of link", async () => {
  const frame = await dom.load(docPage(DOCS));
  const top = frame.parentFrame();
  expect(await dom.flush(frame)).toEqual([{ type: "doan-export-doc", kind: "ready" }]);
  await top.evaluate(() => document.querySelector("iframe").contentWindow.postMessage({ type: "doan-export-doc", kind: "show", path: ".doan/canvases/spec.md", fragment: "" }, "*"));
  await frame.waitForSelector("#doc h1");
  expect(await dom.flush(frame)).toContainEqual({ type: "doan-export-doc", kind: "shown", path: ".doan/canvases/spec.md" });
  expect(await frame.evaluate(() => ({
    ran: window.ran, scripts: document.querySelectorAll("#doc script, #doc [onerror]").length,
    images: [...document.querySelectorAll("#doc img")].map(img => img.getAttribute("src")?.slice(0, 14) ?? null),
    broken: [...document.querySelectorAll("#doc .doan-broken")].map(span => [span.textContent, span.querySelectorAll("svg").length]),
  }))).toEqual({ ran: undefined, scripts: 0, images: ["data:image/png"], broken: [["b", 1]] });

  for (const text of ["listed", "unlisted", "js", "doc", "canvas"]) await frame.click(`text="${text}"`);
  await frame.click('text="top"');
  expect(await frame.evaluate(() => [window.ran, window.scrollY > 0, location.href])).toEqual([undefined, true, "about:srcdoc"]);
  expect((await dom.flush(frame)).filter(m => m.kind !== "shown" && m.kind !== "ready")).toEqual([
    { type: "doan-export-doc", kind: "external", url: "https://example.com/listed" },
    { type: "doan-export-doc", kind: "doc", path: ".doan/canvases/notes.md", fragment: "part" },
  ]);
}, 60_000);

test("a diagram that asks for ELK layout shows why in its block, and the others still draw", async () => {
  const markdown = "```mermaid\n---\nconfig:\n  layout: elk\n---\nflowchart TD\n  A --> B\n```\n\n```mermaid\nflowchart TD\n  C --> D\n```\n\n```mermaid\nstateDiagram-v2\n  [*] --> E\n```\n";
  const frame = await dom.load(docPage([{ title: "Elk", path: ".doan/canvases/elk.md", markdown }], true));
  await frame.parentFrame().evaluate(() => document.querySelector("iframe").contentWindow.postMessage({ type: "doan-export-doc", kind: "show", path: ".doan/canvases/elk.md", fragment: "" }, "*"));
  await frame.waitForSelector("#doc .doan-mermaid-error", { timeout: 20_000 });
  expect(await frame.textContent("#doc .doan-mermaid-error .doan-notice")).toBe("Couldn’t draw this diagram. ELK layout isn’t supported. Remove layout: elk to use the default layout.");
  await frame.waitForFunction(() => document.querySelectorAll("#doc .doan-mermaid svg").length === 2, null, { timeout: 20_000 });
  expect(await frame.evaluate(() => document.querySelectorAll("#doc .doan-mermaid-error").length)).toBe(1);
}, 60_000);
