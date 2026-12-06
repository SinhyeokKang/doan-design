import { expect, test } from "vitest";
import { sidebarSortPath, sortShown } from "./sidebarSortPath";

// The control sort target: a group directory or a folder below it, repo-relative, judged as typed (never cleaned), so
// `..` or `//` cannot name another folder. One leading `./` and one trailing slash are dropped.
test("a group or a folder below it is the target, with one leading ./ or trailing slash dropped", () => {
  for (const [given, want] of [
    [".doan/ds", ".doan/ds"], [".doan/ds/", ".doan/ds"], [".doan/canvases", ".doan/canvases"],
    [".doan/ds/inputs", ".doan/ds/inputs"], [".doan/ds/inputs/", ".doan/ds/inputs"],
    [".doan/canvases/web/checkout", ".doan/canvases/web/checkout"], [".doan/canvases/My Pages", ".doan/canvases/My Pages"],
    ["./.doan/ds", ".doan/ds"],
    // A folder that does not exist is the list's not_found, not a spelling error.
    [".doan/ds/missing", ".doan/ds/missing"],
  ] as const) expect(sidebarSortPath(given), given).toBe(want);
});

test("anything else is refused: outside the groups, dot segments, empty segments, backslashes, canvas files and absolute paths", () => {
  for (const given of [
    "", ".doan", ".doan/", ".doan/assets", ".doan/config.json", "src", "src/components",
    ".doan/ds/.hidden", ".doan/canvases/web/.drafts", ".doan/ds/./inputs", ".doan/ds/inputs/..", ".doan/ds/..",
    ".doan/ds//inputs", ".doan/ds//", ".doan/ds/inputs//",
    ".doan/ds/inputs/text.html", ".doan/canvases/home.html", ".doan/canvases/web/home.html", ".doan/ds/button.html",
    "/elsewhere/.doan/ds", "/Users/me/repo/.doan/ds",
    // Cleaning would turn these into a valid folder; the typed spelling is what is judged.
    ".doan/ds/../../.doan/ds/inputs", ".doan//ds/inputs", ".doan/./ds/inputs", "./.doan/ds/../ds/inputs", "././.doan/ds",
    ".doan\\ds", ".doan\\ds\\inputs",
  ]) expect(sidebarSortPath(given), given).toBeNull();
});

const list = (canvases: string[]) => ({ kind: "list", canvases: canvases.map(path => ({ path })) });

test("a group shows whenever its root was listed, empty or not; a folder only while a listed canvas sits below it", () => {
  const repo = list([".doan/ds/inputs/text.html", ".doan/canvases/web/checkout/pay.html", ".doan/canvases/home.html"]);
  for (const path of [".doan/ds", ".doan/canvases", ".doan/ds/inputs", ".doan/canvases/web", ".doan/canvases/web/checkout"]) expect(sortShown(repo, path), path).toBe(true);
  for (const path of [".doan/ds", ".doan/canvases"]) expect(sortShown(list([]), path), path).toBe(true);
  // A missing or renamed folder, a canvas's own path as a prefix, a sibling with the same start.
  for (const path of [".doan/ds/missing", ".doan/ds/inputs/text", ".doan/ds/input", ".doan/canvases/web/check", ".doan/canvases/home", ".doan/canvases/Web"])
    expect(sortShown(repo, path), path).toBe(false);
  // A root whose list could not be read, or is still being read, shows no groups.
  for (const kind of ["loading", "error", "notFound", "uninitialized"]) expect(sortShown({ kind }, ".doan/ds"), kind).toBe(false);
});
