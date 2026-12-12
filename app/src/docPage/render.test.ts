import { parseHTML } from "linkedom";
import { afterEach, expect, test, vi } from "vitest";
import { renderDocument } from "./render";

// The renderer's mermaid step with the loader standing in: a chunk that fails to load is told with a fixed reason, never
// the browser's message, which names the bundle URL and so the session token.
afterEach(() => vi.unstubAllGlobals());

test("a diagram whose renderer could not load keeps its source under a fixed reason", async () => {
  const { document } = parseHTML("<!doctype html><html><body></body></html>");
  vi.stubGlobal("document", document);
  const load = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module: http://127.0.0.1:4100/t/SECRET/_doan/bundle/c-x.js"));
  const holder = await renderDocument("```mermaid\nflowchart TD\n  A --> B\n```\n", { image: () => null }, load);
  const notice = holder.querySelector(".doan-mermaid-error [role=note]")!.textContent;
  expect(notice).toBe("Couldn’t draw this diagram. Doan couldn’t load its diagram renderer.");
  expect(holder.innerHTML).not.toContain("SECRET");
  expect(holder.querySelector(".doan-mermaid-error pre code")!.textContent).toBe("flowchart TD\n  A --> B\n");
});
