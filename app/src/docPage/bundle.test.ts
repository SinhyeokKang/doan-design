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
