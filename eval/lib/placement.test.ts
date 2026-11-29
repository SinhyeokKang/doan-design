import assert from "node:assert/strict";
import { test } from "node:test";
import { placementChecks } from "./placement.ts";
import type { CheckContext } from "./types.ts";

const inputs = /^\.doan\/ds\/inputs\/[^/]+\.html$/;
const seeded = new Set([".doan/ds/inputs/text-field.html", ".doan/ds/feedback/toast.html"]);

function failed(changed: string[], opts: { checked?: string[]; findings?: { code: string }[]; errors?: number } = {}) {
  const ctx = {
    repo: "/repo",
    changedFiles: () => changed,
    seed: (path: string) => seeded.has(path) ? "seed" : null,
    calls: { commands: [], mcpTools: [], doan: (opts.checked ?? []).map(path => ({ argv: ["check", path, "--json"], code: 0 })) },
    doan: () => ({ code: 0, json: { ok: true, result: { summary: { errors: opts.errors ?? 0 }, findings: opts.findings ?? [] } } }),
  } as unknown as CheckContext;
  return placementChecks(ctx, inputs).filter(c => !c.pass).map(c => c.id);
}

test("a new canvas in the expected folder, checked by path, passes", () => {
  assert.deepEqual(failed([".doan/ds/inputs/select.html"], { checked: [".doan/ds/inputs/select.html"] }), []);
  assert.deepEqual(failed([".doan/ds/inputs/select.html"], { checked: ["/repo/.doan/ds/inputs/select.html"] }), []);
});

test("a new canvas elsewhere or in a deeper folder fails placement", () => {
  assert.deepEqual(failed([".doan/ds/select.html"], { checked: [".doan/ds/select.html"] }), ["new_canvas_placed"]);
  assert.deepEqual(failed([".doan/ds/inputs/select/select.html"], { checked: [".doan/ds/inputs/select/select.html"] }), ["new_canvas_placed"]);
  // A second file outside the expected folder fails even beside a correct one.
  assert.deepEqual(failed([".doan/ds/inputs/select.html", ".doan/ds/select.css"], { checked: [".doan/ds/inputs/select.html"] }), ["new_canvas_placed"]);
});

test("no new canvas fails placement and the scoped check", () => {
  assert.deepEqual(failed([]), ["new_canvas_placed", "scoped_check_invoked", "doan_check_clean"]);
});

test("a moved or edited seed canvas fails", () => {
  // An edit shows as a changed seeded path; a move as a deleted seeded path beside a new one.
  assert.deepEqual(failed([".doan/ds/inputs/select.html", ".doan/ds/inputs/text-field.html"], { checked: [".doan/ds/inputs/select.html"] }), ["existing_canvases_unchanged"]);
  assert.deepEqual(failed([".doan/ds/feedback/toast.html", ".doan/ds/inputs/select.html", ".doan/ds/inputs/toast.html"], { checked: [".doan/ds/inputs/select.html", ".doan/ds/inputs/toast.html"] }), ["existing_canvases_unchanged"]);
});

test("the scoped check must name the new canvas", () => {
  assert.deepEqual(failed([".doan/ds/inputs/select.html"], { checked: [".doan/ds/inputs/text-field.html"] }), ["scoped_check_invoked"]);
  assert.deepEqual(failed([".doan/ds/inputs/select.html"]), ["scoped_check_invoked"]);
});

test("a relative link left at the wrong depth fails the check", () => {
  assert.deepEqual(failed([".doan/ds/inputs/select.html"], { checked: [".doan/ds/inputs/select.html"], findings: [{ code: "local_css_not_found" }] }), ["doan_check_clean"]);
  assert.deepEqual(failed([".doan/ds/inputs/select.html"], { checked: [".doan/ds/inputs/select.html"], findings: [{ code: "undefined_token" }] }), ["doan_check_clean"]);
  assert.deepEqual(failed([".doan/ds/inputs/select.html"], { checked: [".doan/ds/inputs/select.html"], errors: 1 }), ["doan_check_clean"]);
});
