import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { DOC_HREF_MAX, docExternalLinks, docLinkTarget, externalUrl, isRelativeRef } from "./docLinks";

const DOC = ".doan/canvases/03-canvas/home.spec.md";
const DOCS = [{ path: DOC }, { path: ".doan/canvases/03-canvas/home.copy.md" }, { path: ".doan/assets/shared notes.md" }];
const target = (href: string) => docLinkTarget(href, DOC, DOCS);

test("#heading stays in the document, percent-decoded", () => {
  expect(target("#states")).toEqual({ kind: "anchor", fragment: "states" });
  expect(target("#%ED%95%9C%EA%B8%80")).toEqual({ kind: "anchor", fragment: "한글" });
  expect(target("#")).toEqual({ kind: "anchor", fragment: "" });
  expect(target("home.spec.md#states")).toEqual({ kind: "anchor", fragment: "states" });
  expect(target("./home.spec.md")).toEqual({ kind: "anchor", fragment: "" });
});

test("another document the canvas binds opens in the panel, matched to the listing by string", () => {
  expect(target("home.copy.md")).toEqual({ kind: "doc", path: ".doan/canvases/03-canvas/home.copy.md" });
  expect(target("./home.copy.md#tone")).toEqual({ kind: "doc", path: ".doan/canvases/03-canvas/home.copy.md", fragment: "tone" });
  expect(target("../../assets/shared%20notes.md")).toEqual({ kind: "doc", path: ".doan/assets/shared notes.md" });
  // Not bound to this canvas, or spelled differently from the listing: refused.
  expect(target("other.md")).toEqual({ kind: "refused" });
  expect(target("HOME.COPY.md")).toEqual({ kind: "refused" });
  expect(target("home.copy.MD")).toEqual({ kind: "refused" });
});

test("a canvas link opens that canvas, and its fragment names the frame", () => {
  expect(target("other.html")).toEqual({ kind: "canvas", path: ".doan/canvases/03-canvas/other.html" });
  expect(target("other.html#checkout")).toEqual({ kind: "canvas", path: ".doan/canvases/03-canvas/other.html", frame: "checkout" });
  expect(target("../../ds/tokens.html#")).toEqual({ kind: "canvas", path: ".doan/ds/tokens.html" });
  // Only what the listing would call a canvas.
  for (const href of ["other.HTML", "../../assets/page.html", "../.hidden/a.html", "other.css", "image.png"]) expect(target(href)).toEqual({ kind: "refused" });
});

test("http(s) links are external, normalized as URLs", () => {
  expect(target("https://example.com/a b")).toEqual({ kind: "external", url: "https://example.com/a%20b" });
  expect(target("HTTP://Example.com")).toEqual({ kind: "external", url: "http://example.com/" });
  expect(target("https://例え.jp/パス")).toEqual({ kind: "external", url: "https://xn--r8jz45g.jp/%E3%83%91%E3%82%B9" });
});

test.each([
  "javascript:alert(1)", "JavaScript:alert(1)", "file:///etc/passwd", "data:text/html,<script>", "mailto:a@b.c", "ftp://x.com", "doan://open",
  "https:", "https://", "//evil.com/x", "/abs/path.md", "\\\\server\\share.md", "a\\b.md", "../../../../../x.md",
  "home.copy.md?x=1", "a//b.html", "dir/", "%2e%2e%2f%2e%2e%2fx.md", "a%2fb.html", "a%5cb.html", "%E0%A4%A.md", "#%E0%A4%A",
  "other.html\n", "", " ", "\u0000", "x".repeat(DOC_HREF_MAX + 1),
  // A decoded fragment with a control or format character, for an anchor and a frame alike.
  "#%00x", "#a%0Ab", "#%E2%80%AEevil", "#%E2%80%A8", "other.html#%0Aa%00", "other.html#%E2%80%8Bf", "home.copy.md#%7F",
])("refuses %j", href => {
  expect(target(href)).toEqual({ kind: "refused" });
});

test("dot segments resolve inside the repository and never climb above it", () => {
  expect(target("./a/../home.copy.md")).toEqual({ kind: "doc", path: ".doan/canvases/03-canvas/home.copy.md" });
  expect(target("%2e%2e/03-canvas/other.html")).toEqual({ kind: "canvas", path: ".doan/canvases/03-canvas/other.html" });
  expect(docLinkTarget("../x.md", "top.md", [{ path: "x.md" }])).toEqual({ kind: "refused" });
});

test("isRelativeRef and externalUrl", () => {
  for (const ref of ["a.png", "./img/a%20b.png", "../x.png", "a.png#x"]) expect(isRelativeRef(ref)).toBe(true);
  for (const ref of ["", "/a.png", "//h/a.png", "https://h/a.png", "data:image/png;base64,AA", "a\\b.png", "a\tb.png", "C:/x.png"]) expect(isRelativeRef(ref)).toBe(false);
  expect(externalUrl("https://a.com/x?q=1#f")).toBe("https://a.com/x?q=1#f");
  for (const raw of ["ftp://a.com", "https://a.com\\@b.com", "https://a.com/\u0001", "javascript:x", "https://", "x"]) expect(externalUrl(raw)).toBeNull();
});

test("the external list holds every http(s) URL the file writes, as the page writes its href", () => {
  const md = [
    "[a](https://a.com/p) and [b](<https://b.com/q>) and <https://c.com>",
    "Bare https://d.com/x. Then (see https://e.com/y) and **https://f.com**",
    "[g](https://g.com/a_(b)) [h](https://h.com \"title\")",
    "[ref]: https://i.com/r",
    "[j](https://j.com)[k](https://k.com)",
    "dup https://a.com/p",
    "`not code? https://l.com`",
  ].join("\n");
  // A superset: each URL also with its run up to whitespace and without trailing punctuation, as written in the file.
  expect(docExternalLinks(md)).toEqual([
    "https://a.com/p", "https://a.com/p)", "https://b.com/q", "https://c.com/", "https://d.com/x.", "https://d.com/x", "https://e.com/y", "https://e.com/y)",
    "https://f.com**/", "https://f.com/", "https://g.com/a_(b)", "https://g.com/a_(b))", "https://h.com/", "https://i.com/r", "https://j.com/", "https://j.com)/",
    "https://k.com/", "https://k.com)/", "https://l.com/",
  ]);
  expect(docExternalLinks("javascript:alert(1) file:///x mailto:a@b.c data:text/html,x //evil.com")).toEqual([]);
  expect(docExternalLinks("")).toEqual([]);
});

test("the external list is read in linear time on crafted input", () => {
  const many = (piece: string) => piece.repeat(240_000 / piece.length);
  const run = " ".repeat(60_000);
  for (const text of [
    many("https://"), many("http://a"), many("https://a("), many("https://a)"), many("[a](https://a.com/"), many("<https://"), many("https://a..."),
    `https://a)${".".repeat(240_000)}`, many("https://a "),
    `https://a${"(".repeat(240_000)}`, `https://a${".".repeat(240_000)}`, `https://a${")".repeat(240_000)}`, many("hhhhhhhh"), many("HTTP://a."), `${run}https://a${run}`,
  ]) {
    const started = performance.now();
    docExternalLinks(text);
    expect(performance.now() - started).toBeLessThan(500);
  }
});

// The shared href cases (schema/fixtures/doc-ref, also read by Go): a path is a document when the canvas binds it.
describe("doc-ref href fixture", () => {
  const fixture = JSON.parse(readFileSync(new URL("../../../schema/fixtures/doc-ref/cases.json", import.meta.url), "utf8")) as {
    href: { name: string; doc: string; href: string; expect: { anchor?: string; path?: string; fragment?: string; external?: string; refused?: true } }[];
  };
  test("has cases", () => expect(fixture.href.length).toBeGreaterThan(0));
  for (const item of fixture.href) {
    test(item.name, () => {
      const path = item.expect.path;
      const docs = [{ path: item.doc }, ...(path?.endsWith(".md") ? [{ path }] : [])];
      const target = docLinkTarget(item.href, item.doc, docs);
      const fragment = item.expect.fragment;
      if (item.expect.anchor !== undefined) expect(target).toEqual({ kind: "anchor", fragment: item.expect.anchor });
      else if (path === item.doc) expect(target).toEqual({ kind: "anchor", fragment: fragment ?? "" });
      else if (path?.endsWith(".md")) expect(target).toEqual({ kind: "doc", path, ...(fragment === undefined ? {} : { fragment }) });
      else if (path?.endsWith(".html")) expect(target).toEqual({ kind: "canvas", path, ...(fragment === undefined ? {} : { frame: fragment }) });
      else if (item.expect.external !== undefined) expect(target).toEqual({ kind: "external", url: externalUrl(item.expect.external) });
      else expect(target).toEqual({ kind: "refused" });
    });
  }
});
