import { expect, test } from "vitest";
import { docAnchorId, docMarkdownHtml } from "./docMarkdown";
import { docExternalLinks } from "./docLinks";

const BASE = "http://127.0.0.1:4100/t/token/key/.doan/canvases/";
const image = (src: string) => new URL(src, BASE).href;
const html = (md: string) => docMarkdownHtml(md, { image });

test("GFM: tables, strikethrough, code, footnotes and autolinks", () => {
  expect(html("| a | b |\n|---|:-:|\n| 1 | 2 |")).toContain('<table>\n<thead>\n<tr>\n<th>a</th>\n<th data-align="center">b</th>');
  expect(html("~~gone~~")).toBe("<p><s>gone</s></p>\n");
  expect(html("```ts\nconst a = 1 < 2;\n```")).toBe('<pre><code class="language-ts">const a = 1 &lt; 2;\n</code></pre>\n');
  const notes = html("Text[^1]\n\n[^1]: Note.");
  expect(notes).toContain('<sup class="footnote-ref"><a href="#user-content-fn.1" id="user-content-fnref.1">[1]</a></sup>');
  expect(notes).toContain('<li id="user-content-fn.1" class="footnote-item"><p>Note. <a href="#user-content-fnref.1" class="footnote-backref">');
  expect(html("See https://example.com/a.")).toBe('<p>See <a href="https://example.com/a">https://example.com/a</a>.</p>\n');
});

test("raw HTML shows as text, block and inline", () => {
  for (const raw of ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", '<a href="javascript:alert(1)">x</a>', "<iframe src=//evil></iframe>", "<style>*{}</style>"]) {
    const out = html(`${raw}\n\nInline ${raw} too`);
    expect(out).not.toMatch(/<(script|img|a|iframe|style)\b/);
    expect(out).toContain(raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"));
  }
});

// A refused link keeps the link's shape (an anchor) but has no href, so a click has nowhere to go; the URL is never written.
test("links with a refused scheme are anchors without an href", () => {
  for (const href of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "vbscript:x", "file:///etc/passwd", "data:text/html,<script>alert(1)</script>"]) {
    const out = html(`[x](${href})`);
    expect(out).toBe('<p><a data-doan-refused="">x</a></p>\n');
    expect(out).not.toMatch(/href|script|file:|vbscript/i);
  }
  expect(html('[x](javascript:a "t")')).toBe('<p><a title="t" data-doan-refused="">x</a></p>\n');
  expect(html("[x][ref]\n\n[ref]: javascript:alert(1)")).toBe('<p><a data-doan-refused="">x</a></p>\n');
  expect(html("[![pic](pic.png)](javascript:alert(1))")).toContain('<a data-doan-refused=""><img');
  // The ordinary kinds keep their href.
  expect(html("[x](https://example.com/a) [y](other.md#h) [z](#top)")).toBe('<p><a href="https://example.com/a">x</a> <a href="other.md#h">y</a> <a href="#top">z</a></p>\n');
});

test("task items are read-only checkboxes", () => {
  const out = html("- [x] done\n- [ ] todo\n- [X] upper\n- not [ ] a task\n- [ ]\n");
  expect(out).toContain('<li class="task-list-item"><input type="checkbox" disabled checked> done</li>');
  expect(out).toContain('<li class="task-list-item"><input type="checkbox" disabled> todo</li>');
  expect(out).toContain('<li class="task-list-item"><input type="checkbox" disabled checked> upper</li>');
  expect(out).toContain("<li>not [ ] a task</li>");
  expect(out).toContain("<li>[ ]</li>");
  expect(out.match(/<input/g)).toHaveLength(3);
  expect(out).not.toMatch(/<input(?![^>]*disabled)/);
  // Outside a list item it is text.
  expect(html("[ ] plain")).toBe("<p>[ ] plain</p>\n");
});

test("relative images go through the page's resolver; anything else keeps its alt and loses its src", () => {
  expect(html("![Home](./img/home%20page.png)")).toBe(`<p><img src="${BASE}img/home%20page.png" alt="Home"></p>\n`);
  expect(html("![Up](../assets/a.png \"t\")")).toBe('<p><img src="http://127.0.0.1:4100/t/token/key/.doan/assets/a.png" alt="Up" title="t"></p>\n');
  for (const src of ["https://tracker.example/p.png", "//evil/p.png", "/abs.png", "data:image/png;base64,AA"]) {
    expect(html(`![Alt](${src})`)).toBe('<p><img alt="Alt" data-doan-image="refused"></p>\n');
  }
  // A scheme markdown-it refuses is no image at all.
  for (const src of ["javascript:alert(1)", "file:///x.png"]) expect(html(`![Alt](${src})`)).toBe('<p><img alt="Alt" data-doan-image="refused"></p>\n');
  expect(docMarkdownHtml("![Out](../../../x.png)", { image: () => null })).toBe('<p><img alt="Out" data-doan-image="refused"></p>\n');
  const seen: string[] = [];
  docMarkdownHtml("![a](a.png) ![b](https://b/b.png)", { image: src => { seen.push(src); return src; } });
  expect(seen).toEqual(["a.png"]);
});

test("an image resolver's result is escaped into the attribute", () => {
  expect(html("x")).toBe("<p>x</p>\n");
  expect(docMarkdownHtml("![a](a.png)", { image: () => 'x" onerror="alert(1)' })).toBe('<p><img src="x&quot; onerror=&quot;alert(1)" alt="a"></p>\n');
});

test("headings get GitHub's slugs under user-content-, numbered when repeated", () => {
  const out = html("# Hello, World!\n\n## Hello, World!\n\n### `code` & 한글 _em_\n\n#### !!!\n");
  expect(out).toContain('<h1 id="user-content-hello-world">');
  expect(out).toContain('<h2 id="user-content-hello-world-1">');
  expect(out).toContain('<h3 id="user-content-code--한글-em">');
  expect(out).toContain("<h4>!!!</h4>");
  // Each render counts its own slugs.
  expect(html("# Hello, World!")).toContain('<h1 id="user-content-hello-world">');
});

test("every generated id is prefixed, so none names a page global or collides with a footnote", () => {
  const out = html("# fn1\n\n# image\n\n# fnref1\n\nText[^1]\n\n[^1]: Note.");
  const ids = [...out.matchAll(/ id="([^"]*)"/g)].map(m => m[1]!);
  // A footnote id holds a "." no heading slug can hold.
  expect(ids).toEqual(["user-content-fn1", "user-content-image", "user-content-fnref1", "user-content-fnref.1", "user-content-fn.1"]);
});

test("a #fragment link lands on its heading or footnote through docAnchorId", () => {
  const out = html("# Hello, World!\n\n[go](#hello-world) [gh](#user-content-hello-world)\n\nText[^1]\n\n[^1]: Note.");
  const ids = new Set([...out.matchAll(/ id="([^"]*)"/g)].map(m => m[1]!));
  const hrefs = [...out.matchAll(/ href="#([^"]*)"/g)].map(m => m[1]!);
  expect(hrefs).toEqual(["hello-world", "user-content-hello-world", "user-content-fn.1", "user-content-fnref.1"]);
  for (const fragment of hrefs) expect(ids.has(docAnchorId(fragment))).toBe(true);
  expect(docAnchorId("")).toBe("");
});

test("a rendered external href is the form main lists from the same file", () => {
  const md = "[a](https://Example.com/a b) [b](HTTPS://b.com) <https://c.com/한글> https://d.com/x). [ref][r]\n\n[r]: https://e.com/r";
  const hrefs = [...html(md).matchAll(/<a href="([^"]*)"/g)].map(m => m[1]!.replace(/&amp;/g, "&"));
  expect(hrefs.length).toBeGreaterThanOrEqual(4);
  const listed = docExternalLinks(md);
  for (const href of hrefs) expect(listed).toContain(href);
});

// The page's CSP has no 'unsafe-inline' style (serve/docPage.ts), so alignment is an attribute doc.css reads.
test("aligned table cells carry data-align and no style attribute", () => {
  const html = docMarkdownHtml("| a | b | c |\n|:--|:-:|--:|\n| 1 | 2 | 3 |\n", { image: () => null });
  expect(html).not.toContain("style=");
  expect(html).toContain('<th data-align="left">a</th>');
  expect(html).toContain('<th data-align="center">b</th>');
  expect(html).toContain('<td data-align="right">3</td>');
});

// The page draws each block (docPage/render.ts); until then, and in place of a block it cannot draw, the source shows.
test("a mermaid fence is a placeholder holding its escaped source; other fences stay code", () => {
  expect(html("```mermaid\nflowchart TD\n  A --> B<script>\n```")).toBe('<pre class="doan-mermaid"><code>flowchart TD\n  A --&gt; B&lt;script&gt;\n</code></pre>\n');
  expect(html("```Mermaid  title\nflowchart TD\n```")).toBe('<pre class="doan-mermaid"><code>flowchart TD\n</code></pre>\n');
  expect(html("```mermaidx\nA\n```")).toBe('<pre><code class="language-mermaidx">A\n</code></pre>\n');
  expect(html("    flowchart TD")).toBe("<pre><code>flowchart TD\n</code></pre>\n");
});
