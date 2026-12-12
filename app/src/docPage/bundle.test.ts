import { describe, expect, test } from "vitest";
import { DOC_BUNDLE } from "../main/docBundle";

// The page runs under `script-src` of the bundle path only and `style-src` without 'unsafe-inline' (serve/docPage.ts).
describe("document page bundle", () => {
  const script = DOC_BUNDLE.get("doc.js")!.body;

  test("is one classic script with the markdown renderer and no module loads", () => {
    expect(script.length).toBeGreaterThan(1000);
    expect(script).not.toMatch(/\bimport\s*\(|^\s*import\s|^\s*export\s/m);
  });

  test("never evaluates text and never sets an inline style", () => {
    expect(script).not.toMatch(/\beval\(|new Function\(/);
    expect(script).not.toMatch(/\.style\.|setAttribute\(["']style/);
  });

  test("ships its stylesheet", () => {
    expect(DOC_BUNDLE.get("doc.css")!.body).toContain("#doc");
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
