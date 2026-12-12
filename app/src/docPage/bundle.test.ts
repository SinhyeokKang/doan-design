import { describe, expect, test } from "vitest";
import { DOC_BUNDLE } from "../main/docBundle";

// The page runs under `script-src` of the bundle path only (serve/docPage.ts). The entry is a module; mermaid and its
// diagrams are chunks it imports only for a document with a diagram, served from the same fixed name table.
describe("document page bundle", () => {
  const script = DOC_BUNDLE.get("doc.js")!.body as string;
  const chunks = [...DOC_BUNDLE.keys()].filter(name => name !== "doc.js" && name.endsWith(".js"));

  test("the entry is a module with the markdown renderer, within the PoC's entry size", () => {
    expect(script).toContain("user-content-");
    expect(Buffer.byteLength(script)).toBeLessThanOrEqual(186_683);
    expect(script).not.toMatch(/mermaidAPI|flowchart-v2|DOMPurify/);
  });

  test("mermaid lives in chunks, and every import names a chunk of the table", () => {
    expect(chunks.length).toBeGreaterThan(1);
    const all = chunks.map(name => DOC_BUNDLE.get(name)!.body as string).join("\n");
    expect(all).toContain("mermaidAPI");
    const imported = new Set<string>();
    for (const name of ["doc.js", ...chunks]) {
      const body = DOC_BUNDLE.get(name)!.body as string;
      expect(DOC_BUNDLE.get(name)!.type, name).toBe("text/javascript; charset=utf-8");
      const statics = body.matchAll(/(?:^|[;}\n])\s*(?:import|export)\s*(?:[\w$\s{},*]+\bfrom\s*)?["'`]([^"'`]+)["'`]/g);
      const dynamics = body.matchAll(/\bimport\(\s*["'`]([^"'`]+)["'`]\s*\)/g);
      for (const [, target] of [...statics, ...dynamics]) {
        expect(target, `${name} imports ${target}`).toMatch(/^\.\/[A-Za-z0-9_-]+\.js$/);
        expect(DOC_BUNDLE.has(target!.slice(2)), `${name} imports ${target}`).toBe(true);
        imported.add(target!.slice(2));
      }
    }
    // Every chunk is reached from the entry: the matches above found the real imports.
    expect([...imported].sort()).toEqual(expect.arrayContaining(chunks.sort()));
  });

  // elkjs (EPL-2.0 or GPL-3.0) never ships: its package names its classes org.eclipse.elk.
  test("mermaid's ELK layout is the stub that refuses it, not elkjs", () => {
    const all = chunks.map(name => DOC_BUNDLE.get(name)!.body as string).join("\n");
    expect(all).not.toContain("org.eclipse.elk");
    expect(all).toContain("ELK layout isn’t supported. Remove layout: elk to use the default layout.");
  });

  test("every name is one plain path segment", () => {
    for (const name of DOC_BUNDLE.keys()) expect(name).toMatch(/^[A-Za-z0-9_-]+\.(js|css|woff2)$/);
  });

  test("the app's own code never evaluates text and never sets an inline style", () => {
    expect(script).not.toMatch(/\beval\(|new Function\(/);
    expect(script).not.toMatch(/\.style\.|setAttribute\(["']style/);
  });

  test("ships its stylesheet", () => {
    expect(DOC_BUNDLE.get("doc.css")!.body).toContain("#doc");
  });

  // The app's own Geist file, byte for byte, which doc.css names relative to itself.
  test("ships the app's Geist face and its stylesheet loads it from the bundle", async () => {
    const { readFileSync } = await import("node:fs");
    const font = DOC_BUNDLE.get("Geist.woff2")!;
    expect(font.type).toBe("font/woff2");
    expect(Buffer.from(font.body as Uint8Array).equals(readFileSync(new URL("../renderer/public/fonts/geist/Geist.woff2", import.meta.url)))).toBe(true);
    expect(DOC_BUNDLE.get("doc.css")!.body).toMatch(/@font-face \{[^}]*font-family: "Geist";[^}]*src: url\("Geist\.woff2"\) format\("woff2"\)/);
  });
});

// The page cannot read tokens.css, so its copies of the draft's type roles are checked against the tokens here.
test("the page's body and headings carry the tokens' tracking, and its bottom padding is the draft's space-12", async () => {
  const { readFileSync } = await import("node:fs");
  const tokens = readFileSync(new URL("../renderer/tokens.css", import.meta.url), "utf8");
  const css = readFileSync(new URL("./doc.css", import.meta.url), "utf8");
  const token = (name: string) => new RegExp(`--${name}: ([^;]+);`).exec(tokens)?.[1];
  const rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  expect(rule("body")).toContain(`letter-spacing: ${token("type-body-sm-letter-spacing")};`);
  expect(rule("body")).toContain(`padding: ${token("space-4")} ${token("space-5")} ${token("space-12")};`);
  expect(rule("h1")).toContain(`letter-spacing: ${token("type-body-lg-letter-spacing")};`);
  expect(rule("h3, h4, h5, h6")).toContain(`letter-spacing: ${token("type-label-sm-letter-spacing")};`);
});
