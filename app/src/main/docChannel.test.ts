import { describe, expect, test } from "vitest";
import { docFrameProven, docLinkDecision, docLinkRequest, docOfLink } from "./docChannel";
import type { FolderEntry } from "./view";

const url = "http://127.0.0.1:1/t/tok/_doan/doc/0123456789abcdef0123456789abcdef/.doan/canvases/app/home.spec.md";
const entries: FolderEntry[] = [{
  path: "/repo", kind: "list", servedRev: 0, canvases: [
    { path: ".doan/canvases/app/home.html", url: "c1", docs: [{ path: ".doan/canvases/app/home.spec.md", title: "Spec", url }, { path: ".doan/canvases/app/other spec.md", title: "Other", url: "u2" }, { path: ".doan/canvases/gone.md", title: "gone", problem: "missing" }] },
    { path: ".doan/canvases/app/page.html", url: "c2" },
  ],
}];

describe("docLinkRequest", () => {
  test("takes exactly root, canvas, url and href as strings", () => {
    expect(docLinkRequest({ root: "/r", canvas: "c", url: "u", href: "h" })).toEqual({ root: "/r", canvas: "c", url: "u", href: "h" });
    expect(docLinkRequest({ root: "/r", canvas: "c", url: "u" })).toBeNull();
    expect(docLinkRequest({ root: "/r", canvas: "c", url: "u", href: "h", path: "x" })).toBeNull();
    expect(docLinkRequest({ root: "/r", canvas: "c", url: "u", href: 1 })).toBeNull();
    expect(docLinkRequest({ root: "/r", canvas: "c", url: "u", href: "h".repeat(8193) })).toBeNull();
  });
});

describe("docOfLink", () => {
  test("finds the listed document by the page URL main made for that canvas", () => {
    expect(docOfLink(entries, { root: "/repo", canvas: ".doan/canvases/app/home.html", url })).toMatchObject({ path: ".doan/canvases/app/home.spec.md", canvases: [".doan/canvases/app/home.html", ".doan/canvases/app/page.html"] });
  });

  test("refuses a URL of another canvas, another root or none at all", () => {
    expect(docOfLink(entries, { root: "/repo", canvas: ".doan/canvases/app/page.html", url })).toBeNull();
    expect(docOfLink(entries, { root: "/other", canvas: ".doan/canvases/app/home.html", url })).toBeNull();
    expect(docOfLink(entries, { root: "/repo", canvas: ".doan/canvases/app/home.html", url: "c1" })).toBeNull();
  });
});

describe("docFrameProven", () => {
  test("needs exactly one of the main frame's iframes committed at the page", () => {
    expect(docFrameProven([{ parentId: "main", url: "c1" }, { parentId: "main", url }], "main", url)).toBe(true);
    expect(docFrameProven([{ parentId: "main", url: "c1" }], "main", url)).toBe(false);
    expect(docFrameProven([{ parentId: "main", url }, { parentId: "main", url }], "main", url)).toBe(false);
    // A canvas that loaded the page into its own iframe proves nothing.
    expect(docFrameProven([{ parentId: "canvas", url }], "main", url)).toBe(false);
  });
});

describe("docLinkDecision", () => {
  const doc = docOfLink(entries, { root: "/repo", canvas: ".doan/canvases/app/home.html", url })!;
  const markdown = "See [site](https://example.com/a) and <https://example.com/b>.";

  test("a heading, a bound document, a listed canvas and frame", () => {
    expect(docLinkDecision("#states", doc, () => null)).toEqual({ kind: "anchor", fragment: "states" });
    expect(docLinkDecision("other%20spec.md#a", doc, () => null)).toEqual({ kind: "doc", path: ".doan/canvases/app/other spec.md", fragment: "a" });
    expect(docLinkDecision("page.html#hero", doc, () => null)).toEqual({ kind: "canvas", path: ".doan/canvases/app/page.html", frame: "hero" });
  });

  test("an external link opens only when main's own read of the file lists it", () => {
    expect(docLinkDecision("https://example.com/a", doc, () => markdown)).toEqual({ kind: "external", url: "https://example.com/a" });
    expect(docLinkDecision("https://example.com/b", doc, () => markdown)).toEqual({ kind: "external", url: "https://example.com/b" });
    expect(docLinkDecision("https://evil.example/", doc, () => markdown)).toEqual({ kind: "refused" });
    expect(docLinkDecision("https://example.com/a", doc, () => null)).toEqual({ kind: "refused" });
  });

  test("an unlisted canvas, an unbound document and other schemes are refused", () => {
    for (const href of ["missing.html", "../shared.md", "javascript:alert(1)", "%6Aavascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "//example.com", "/etc/passwd"]) {
      expect(docLinkDecision(href, doc, () => markdown), href).toEqual({ kind: "refused" });
    }
  });
});
