import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { DOC_MAX_BYTES, docPageCsp, docPageHtml, docPageTarget, docPageUrl, docTextProblem, parseDocRoute, underDocSegment } from "./docPage";

const token = "a".repeat(64);
const key = "0123456789abcdef0123456789abcdef";
const tokenBase = `http://127.0.0.1:4100/t/${token}/`;
const folderBase = `${tokenBase}${key}/`;

describe("document size limit", () => {
  test("equals the doc-ref fixture's maxBytes, which doan check uses for doc_unreadable", () => {
    const cases = JSON.parse(readFileSync(new URL("../../../../schema/fixtures/doc-ref/cases.json", import.meta.url), "utf8")) as { maxBytes: number };
    expect(DOC_MAX_BYTES).toBe(cases.maxBytes);
  });
});

describe("parseDocRoute", () => {
  test("reads the page, raw and bundle routes", () => {
    expect(parseDocRoute(`/t/${token}/_doan/doc/${key}/.doan/canvases/a.spec.md`, token)).toEqual({ kind: "page", folderKey: key, rel: ".doan/canvases/a.spec.md" });
    expect(parseDocRoute(`/t/${token}/_doan/raw/${key}/docs/a%20b.md`, token)).toEqual({ kind: "raw", folderKey: key, rel: "docs/a b.md" });
    expect(parseDocRoute(`/t/${token}/_doan/bundle/doc.js`, token)).toEqual({ kind: "bundle", name: "doc.js" });
  });

  test("decodes each segment once, so a literal %2e%2e folder stays a name", () => {
    expect(parseDocRoute(`/t/${token}/_doan/doc/${key}/app/%252e%252e/trap.md`, token)).toEqual({ kind: "page", folderKey: key, rel: "app/%2e%2e/trap.md" });
  });

  test("refuses climbing, encoded slashes, backslashes and other kinds", () => {
    for (const path of [
      `/t/${token}/_doan/doc/${key}/../a.md`,
      `/t/${token}/_doan/doc/${key}/%2e%2e/a.md`,
      `/t/${token}/_doan/doc/${key}/a%2Fb.md`,
      `/t/${token}/_doan/doc/${key}/a%5Cb.md`,
      `/t/${token}/_doan/doc/${key}/`,
      `/t/${token}/_doan/doc/not-a-key/a.md`,
      `/t/${token}/_doan/other/${key}/a.md`,
      `/t/${token}/_doan/bundle/`,
      `/t/${token}/_doan/bundle/a/b.js`,
      `/t/${"b".repeat(64)}/_doan/bundle/doc.js`,
      `/t/${token}/${key}/a.md`,
    ]) expect(parseDocRoute(path, token), path).toBeNull();
  });
});

describe("docPageUrl", () => {
  test("percent-encodes every segment of the listed path", () => {
    expect(docPageUrl(folderBase, ".doan/canvases/app/%2e%2e/trap #1?.md")).toBe(`${tokenBase}_doan/doc/${key}/.doan/canvases/app/%252e%252e/trap%20%231%3F.md`);
  });

  test("round-trips through the route parser and docPageTarget", () => {
    const rel = ".doan/canvases/한글/a b.md";
    const url = docPageUrl(folderBase, rel)!;
    expect(parseDocRoute(new URL(url).pathname, token)).toEqual({ kind: "page", folderKey: key, rel });
    expect(docPageTarget(url, tokenBase)).toEqual({ folderKey: key, rel });
  });

  test("needs a folder URL", () => {
    expect(docPageUrl(tokenBase, "a.md")).toBeNull();
  });
});

describe("docPageTarget", () => {
  test("refuses other origins, raw and bundle routes, queries and canvas URLs", () => {
    for (const url of [
      `http://127.0.0.1:4101/t/${token}/_doan/doc/${key}/a.md`,
      `${tokenBase}_doan/raw/${key}/a.md`,
      `${tokenBase}_doan/bundle/doc.js`,
      `${tokenBase}_doan/doc/${key}/a.md?x`,
      `${tokenBase}_doan/doc/${key}/a.md#x`,
      `${folderBase}.doan/canvases/a.html`,
      "not a url",
    ]) expect(docPageTarget(url, tokenBase), url).toBeNull();
  });
});

describe("underDocSegment", () => {
  test("covers the page, raw and bundle routes only", () => {
    expect(underDocSegment(`${tokenBase}_doan/doc/${key}/a.md`, tokenBase)).toBe(true);
    expect(underDocSegment(`${tokenBase}_doan/bundle/doc.js`, tokenBase)).toBe(true);
    // `new URL` resolves dot segments first, as the browser requests them.
    expect(underDocSegment(`${folderBase}../_doan/bundle/doc.js`, tokenBase)).toBe(true);
    expect(underDocSegment(`${folderBase}.doan/canvases/a.html`, tokenBase)).toBe(false);
    expect(underDocSegment(`${folderBase}_doan/doc.html`, tokenBase)).toBe(false);
    expect(underDocSegment(`http://127.0.0.1:4101/t/${token}/_doan/bundle/doc.js`, tokenBase)).toBe(false);
  });
});

describe("docPageCsp", () => {
  const directives = new Map(docPageCsp("http://127.0.0.1:4100", token, key).split("; ").map(part => {
    const [name = "", ...values] = part.split(" ");
    return [name, values.join(" ")];
  }));

  test("allows nothing by default, the bundle's script and style, the folder's images and raw documents", () => {
    expect(directives.get("default-src")).toBe("'none'");
    expect(directives.get("script-src")).toBe(`http://127.0.0.1:4100/t/${token}/_doan/bundle/`);
    // Mermaid writes a <style> into each diagram and style attributes on its shapes: without them it draws black shapes.
    expect(directives.get("style-src")).toBe(`http://127.0.0.1:4100/t/${token}/_doan/bundle/ 'unsafe-inline'`);
    // The app's face, from the same fixed table: the page draws in Geist as the app does.
    expect(directives.get("font-src")).toBe(`http://127.0.0.1:4100/t/${token}/_doan/bundle/`);
    expect(directives.get("img-src")).toBe(`http://127.0.0.1:4100/t/${token}/${key}/ data:`);
    expect(directives.get("connect-src")).toBe(`http://127.0.0.1:4100/t/${token}/_doan/raw/${key}/`);
    expect(directives.get("sandbox")).toBe("allow-scripts");
  });

  test("allows inline style for mermaid only, and never eval or inline script", () => {
    const csp = docPageCsp("http://127.0.0.1:4100", token, key);
    expect(csp.match(/'unsafe-inline'/g)).toHaveLength(1);
    expect(csp).not.toMatch(/unsafe-eval|unsafe-hashes|wasm|style-src-(elem|attr)/);
    expect(directives.get("script-src")).not.toContain("'");
  });
});

describe("docPageHtml", () => {
  test("loads only the bundle and names no document", () => {
    const html = docPageHtml(token);
    // A module, so the page loads mermaid's chunks only for a document that has a diagram.
    expect(html).toContain(`<script type="module" src="/t/${token}/_doan/bundle/doc.js"></script>`);
    expect(html).toContain(`href="/t/${token}/_doan/bundle/doc.css"`);
    expect(html).not.toMatch(/<script>|\son\w+=/);
  });
});

describe("docTextProblem", () => {
  test("reads UTF-8 text, refuses NUL bytes and broken UTF-8", () => {
    expect(docTextProblem(Buffer.from("# 제목\n"))).toBeNull();
    expect(docTextProblem(Buffer.from([0x23, 0x00, 0x41]))).toBe("binary");
    expect(docTextProblem(Buffer.from([0x23, 0xff, 0xfe]))).toBe("encoding");
    expect(docTextProblem(Buffer.from([0xed, 0x95]))).toBe("encoding");
  });
});
