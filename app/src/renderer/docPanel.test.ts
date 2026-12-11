import { expect, test } from "vitest";
import { docBody, docDroppedText, docFileName, docReason, docStatus } from "./docPanel";

// Copy for each document problem and page state (design.md '문서 패널', draft frame doc-states). "unreadable" carries no
// reason from `doan ls` or the page, so its copy names all three.
test("a problem's menu line is its reason, then the next step", () => {
  expect(docReason("missing")).toBe("Can’t find this document. Run doan check in a terminal.");
  expect(docReason("not_served")).toBe("Outside the folders Doan shares with canvases. Move it into .doan/ next to its canvas.");
  expect(docReason("not_markdown")).toBe("Not a .md file. Point the doan:doc tag at a .md file.");
  expect(docReason("unreadable")).toBe("Too large, not a text file, or not UTF-8. Open it in an editor to check its contents.");
});

test("each status block names the document, and only a render failure has Retry", () => {
  const path = ".doan/canvases/checkout.notes.md";
  expect(docStatus("missing", path)).toEqual({ title: "Can’t find this document", path: { before: "Nothing is at ", code: path, after: "." }, next: "Run doan check in a terminal." });
  expect(docStatus("not_served", "docs/brief.md")).toMatchObject({ title: "This document is outside the folders Doan shares with canvases", path: { code: "docs/brief.md" } });
  expect(docStatus("not_markdown", ".doan/canvases/notes.txt")).toMatchObject({ path: { code: "notes.txt", after: " isn’t a .md file." }, next: "Point the doan:doc tag at a .md file." });
  expect(docStatus("unreadable", path)).toMatchObject({ title: "Can’t read this document", path: { code: "checkout.notes.md" } });
  expect(docStatus("failed", path)).toEqual({ title: "Doan couldn’t draw this document", retry: true });
  for (const kind of ["missing", "not_served", "not_markdown", "unreadable"] as const) expect(docStatus(kind, path).retry).toBeUndefined();
});

test("the body shows the listing's problem first, then what the page found, else the page", () => {
  expect(docBody({ problem: "missing" }, "shown")).toBe("missing");
  // A row main gave no page url cannot load.
  expect(docBody({}, null)).toBe("unreadable");
  expect(docBody({ url: "u" }, null)).toBeNull();
  expect(docBody({ url: "u" }, "shown")).toBeNull();
  for (const state of ["missing", "unreadable", "failed"] as const) expect(docBody({ url: "u" }, state)).toBe(state);
});

test("names", () => {
  expect(docFileName(".doan/canvases/a.md")).toBe("a.md");
  expect(docFileName("a.md")).toBe("a.md");
  expect(docDroppedText("Payment errors")).toBe("Payment errors is no longer bound to this canvas.");
});
