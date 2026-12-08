import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { CANVAS_DIRS, canvasDir, canvasKind, sameCanvas } from "./canvasPath";

// Main binds a conversation to a canvas and the renderer lists it by this one rule.
test.each([
  ["the same id at another path", { path: "a.html", id: "x" }, { path: "b.html", id: "x" }, true],
  ["another id at the same path", { path: "a.html", id: "x" }, { path: "a.html", id: "y" }, false],
  ["an id on one side only", { path: "a.html", id: "x" }, { path: "a.html" }, false],
  ["the same path without ids", { path: "a.html" }, { path: "a.html" }, true],
  ["another path without ids", { path: "a.html" }, { path: "b.html" }, false],
])("sameCanvas: %s", (_name, a, b, same) => {
  expect(sameCanvas(a, b)).toBe(same);
  expect(sameCanvas(b, a)).toBe(same);
});

describe("canvasKind", () => {
  test.each([
    [".doan/canvases/a.html", "canvases"],
    [".doan/canvases/sub/deep/a.html", "canvases"],
    [".doan/ds/button.html", "ds"],
    [".doan/ds/forms/input.html", "ds"],
  ])("%s is a %s canvas", (path, kind) => {
    expect(canvasKind(path)).toBe(kind);
  });

  test.each([
    ["the ds directory itself", ".doan/ds"],
    ["the ds directory with a slash", ".doan/ds/"],
    ["the canvases directory itself", ".doan/canvases"],
    ["a look-alike directory", ".doan/dsx/a.html"],
    ["another look-alike", ".doan/canvases-old/a.html"],
    ["a stylesheet", ".doan/ds/tokens.css"],
    [".htm", ".doan/ds/a.htm"],
    // Every path grammar (work, open, handoff, links) is lower-case, so only a lower-case .html is listed.
    ["an upper-case extension", ".doan/ds/A.HTML"],
    ["a mixed-case extension", ".doan/canvases/b.Html"],
    ["a dot file", ".doan/ds/.a.html"],
    ["a file in a dot folder", ".doan/canvases/.cache/a.html"],
    ["an empty segment", ".doan/ds//a.html"],
    ["a temporary save", ".doan/ds/a.html.tmp.1.ab"],
    ["the assets directory", ".doan/assets/a.html"],
    ["outside .doan", "ds/a.html"],
    ["a comment file", ".doan/comments/a.jsonl"],
  ])("%s is not a canvas", (_label, path) => {
    expect(canvasKind(path)).toBeNull();
  });
});

describe("canvasDir", () => {
  test.each([
    [".doan/ds", "ds"],
    [".doan/ds/", "ds"],
    [".doan/ds/tokens.css", "ds"],
    [".doan/ds/.a.html", "ds"],
    [".doan/canvases", "canvases"],
    [".doan/canvases/sub", "canvases"],
  ])("%s is in %s", (path, kind) => {
    expect(canvasDir(path)).toBe(kind);
  });

  test.each([".doan", ".doan/dsx", ".doan/dsx/a.html", ".doan/assets/a.css", "../.doan/ds/a.html", ""])("%s is in neither", (path) => {
    expect(canvasDir(path)).toBeNull();
  });

  test("names both directories", () => {
    expect(CANVAS_DIRS).toEqual({ ds: ".doan/ds", canvases: ".doan/canvases" });
  });
});

// The socket schemas' path pattern is this listing rule, at any depth; the CLI's canvas_path_test.go reads the same fixtures.
// v10's path is on its start request.
const schemaDir = join(__dirname, "../../../schema");
type PathRequest = { properties: { path: { pattern: string } } };
for (const v of [3, 4, 6, 10]) test(`canvasKind agrees with app-socket v${v}'s path pattern and path fixtures`, () => {
  const schema = JSON.parse(readFileSync(join(schemaDir, `app-socket.v${v}.schema.json`), "utf8")) as { $defs: { request: PathRequest } | { startRequest: PathRequest } };
  const pattern = new RegExp(("startRequest" in schema.$defs ? schema.$defs.startRequest : schema.$defs.request).properties.path.pattern);
  const kinds: readonly string[] = ["canvases", "ds"];
  const fixtures = join(schemaDir, "fixtures", `app-socket-v${v}`, "request");
  let seen = 0, nested = 0;
  for (const kind of ["valid", "invalid"] as const) for (const name of readdirSync(join(fixtures, kind))) {
    const path: unknown = Reflect.get(JSON.parse(readFileSync(join(fixtures, kind, name), "utf8")) as object, "path");
    if (typeof path !== "string" || (kind === "invalid" && !name.startsWith("path-"))) continue;
    const listed = canvasKind(path);
    expect(listed !== null && kinds.includes(listed), `${kind}/${name}`).toBe(kind === "valid");
    expect(pattern.test(path), `pattern ${kind}/${name}`).toBe(kind === "valid");
    seen++;
    if (kind === "valid" && path.split("/").length > 4) nested++;
  }
  expect(seen).toBeGreaterThan(10);
  expect(nested).toBeGreaterThanOrEqual(2);
});
