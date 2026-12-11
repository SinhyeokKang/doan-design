import { expect, test } from "vitest";
import { docSelection } from "./docSelection";

const docs = (...paths: string[]) => paths.map(path => ({ path }));
const abc = docs("a.md", "b.md", "c.md");

test("nothing remembered shows the first document", () => {
  expect(docSelection(abc, undefined)).toEqual({ path: "a.md" });
});

test("a remembered document still bound is shown, matched by path when the order changes", () => {
  expect(docSelection(abc, "b.md")).toEqual({ path: "b.md" });
  expect(docSelection(docs("c.md", "b.md", "a.md"), "b.md", abc)).toEqual({ path: "b.md" });
});

test("the shown document leaves: the next one after it that stays, and the toast names the one that left", () => {
  expect(docSelection(docs("a.md", "c.md"), "b.md", abc)).toEqual({ path: "c.md", dropped: "b.md" });
  // The one right after it left too: the next that stays.
  expect(docSelection(docs("a.md", "d.md"), "b.md", docs("a.md", "b.md", "c.md", "d.md"))).toEqual({ path: "d.md", dropped: "b.md" });
});

test("the last one in the list leaves: the last document left", () => {
  expect(docSelection(docs("a.md", "b.md"), "c.md", abc)).toEqual({ path: "b.md", dropped: "c.md" });
  expect(docSelection(docs("x.md", "a.md"), "c.md", abc)).toEqual({ path: "a.md", dropped: "c.md" });
});

test("every document leaves: the panel closes", () => {
  expect(docSelection([], "b.md", abc)).toEqual({ path: null, dropped: "b.md" });
  expect(docSelection([], undefined, abc)).toEqual({ path: null });
  expect(docSelection([], undefined)).toEqual({ path: null });
});

test("a remembered path the previous list never had is no drop: the first document, no toast", () => {
  expect(docSelection(abc, "gone.md", abc)).toEqual({ path: "a.md" });
  expect(docSelection(abc, "gone.md")).toEqual({ path: "a.md" });
});
