import { expect, test } from "vitest";
import { sourceProviderNote } from "./sourcePresentation";

test("Grok Build explains how to read the linked source in Ask first", () => {
  expect(sourceProviderNote("grok", true, "default")).toBe("Grok Build can read files in the linked source folder by absolute path.");
  expect(sourceProviderNote("grok", false, "default")).toBeNull();
  expect(sourceProviderNote("grok", true, "plan")).toBeNull();
});

test("the other providers keep their linked-source guidance", () => {
  expect(sourceProviderNote("copilot", true, "plan")).toBe("GitHub Copilot may ask for approval when accessing the linked source folder.");
  expect(sourceProviderNote("copilot", true, "bypass")).toBeNull();
  for (const provider of ["claude", "codex", "antigravity"] as const) {
    expect(sourceProviderNote(provider, true, "default")).toBeNull();
  }
});
