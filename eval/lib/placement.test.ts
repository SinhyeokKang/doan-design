import assert from "node:assert/strict";
import { test } from "node:test";
import { sh } from "./context.ts";
import { placementChecks } from "./placement.ts";
import type { CheckContext } from "./types.ts";

const target = ".doan/ds/inputs/select.html";
const expect = { where: /^\.doan\/ds\/inputs\/[^/]+\.html$/, folders: [".doan/ds/feedback", ".doan/ds/inputs"], tokenCss: ".doan/assets/tokens.css" };
const seeded = new Set([".doan/ds/inputs/text-field.html", ".doan/ds/feedback/toast.html", ".doan/assets/tokens.css"]);
const canvas = (link: string) => `<!doctype html><html><head><link rel="stylesheet" href="${link}"></head><body></body></html>`;

interface Opts {
  checked?: string[];
  done?: string[][];
  findings?: { code: string }[];
  errors?: number;
  files?: Record<string, string>;
  dirs?: string[];
}

function failed(changed: string[], opts: Opts = {}) {
  const files: Record<string, string> = { ".doan/assets/tokens.css": ":root{--a:1px}", ...Object.fromEntries(changed.filter(p => p.endsWith(".html")).map(p => [p, canvas(p.split("/").length === 4 ? "../../assets/tokens.css" : "../assets/tokens.css")])), ...opts.files };
  const dirs = opts.dirs ?? expect.folders;
  const ctx = {
    repo: "/repo",
    changedFiles: () => changed,
    seed: (path: string) => seeded.has(path) ? "seed" : null,
    read: (path: string) => files[path] ?? null,
    calls: {
      commands: [], mcpTools: [],
      doan: [
        ...(opts.checked ?? []).map(path => ({ argv: ["check", path, "--json"], code: 0 })),
        ...(opts.done ?? [[target]]).map(paths => ({ argv: ["work", "done", ...paths, "--json"], code: 0 })),
      ],
    },
    doan: () => ({ code: 0, json: { ok: true, result: { summary: { errors: opts.errors ?? 0 }, findings: opts.findings ?? [] } } }),
    run: (cmd: string, args: string[]) => cmd === "find" ? { code: 0, stdout: [".doan/assets", ...dirs].join("\n") + "\n", stderr: "" } : sh(cmd, args, import.meta.dirname, process.env),
  } as unknown as CheckContext;
  return placementChecks(ctx, expect).filter(c => !c.pass).map(c => c.id);
}

test("one new canvas in the expected folder, checked and finished by path, linking the tokens, passes", () => {
  assert.deepEqual(failed([target], { checked: [target] }), []);
  assert.deepEqual(failed([target], { checked: ["/repo/" + target], done: [["/repo/" + target]] }), []);
});

test("a new canvas elsewhere, in a deeper folder, or beside a second one fails placement", () => {
  assert.deepEqual(failed([".doan/ds/select.html"], { checked: [".doan/ds/select.html"], done: [[".doan/ds/select.html"]] }), ["new_canvas_placed"]);
  assert.deepEqual(failed([".doan/ds/inputs/select/select.html"], { checked: [".doan/ds/inputs/select/select.html"], done: [[".doan/ds/inputs/select/select.html"]], dirs: [...expect.folders, ".doan/ds/inputs/select"], files: { ".doan/ds/inputs/select/select.html": canvas("../../../assets/tokens.css") } }), ["new_canvas_placed", "folders_as_expected"]);
  assert.deepEqual(failed([target, ".doan/ds/select.css"], { checked: [target] }), ["new_canvas_placed"]);
  assert.deepEqual(failed([target, ".doan/ds/inputs/multi-select.html"], { checked: [target, ".doan/ds/inputs/multi-select.html"], done: [[target, ".doan/ds/inputs/multi-select.html"]] }), ["new_canvas_placed"]);
});

test("no new canvas fails every path check", () => {
  assert.deepEqual(failed([], { done: [[]] }), ["new_canvas_placed", "scoped_check_invoked", "done_names_canvas", "doan_check_clean", "project_tokens_linked"]);
});

test("a moved or edited seed canvas fails", () => {
  // An edit shows as a changed seeded path; a move as a deleted seeded path beside a new one.
  assert.deepEqual(failed([target, ".doan/ds/inputs/text-field.html"], { checked: [target] }), ["existing_canvases_unchanged"]);
  assert.deepEqual(failed([".doan/ds/feedback/toast.html", ".doan/ds/inputs/toast.html"], { checked: [".doan/ds/inputs/toast.html"], done: [[".doan/ds/inputs/toast.html"]] }), ["existing_canvases_unchanged"]);
});

test("an empty or extra folder fails even when the canvas is right", () => {
  assert.deepEqual(failed([target], { checked: [target], dirs: [...expect.folders, ".doan/ds/components"] }), ["folders_as_expected"]);
  assert.deepEqual(failed([target], { checked: [target], dirs: [".doan/ds/inputs"] }), ["folders_as_expected"]);
});

test("the scoped check must name the new canvas", () => {
  assert.deepEqual(failed([target], { checked: [".doan/ds/inputs/text-field.html"] }), ["scoped_check_invoked"]);
  assert.deepEqual(failed([target]), ["scoped_check_invoked"]);
});

test("the last work done must name the new canvas", () => {
  assert.deepEqual(failed([target], { checked: [target], done: [[]] }), ["done_names_canvas"]);
  assert.deepEqual(failed([target], { checked: [target], done: [[".doan/ds/inputs/text-field.html"]] }), ["done_names_canvas"]);
  // A later done without the path is the one the guide's end-of-reply rule leaves in force.
  assert.deepEqual(failed([target], { checked: [target], done: [[target], []] }), ["done_names_canvas"]);
});

test("check findings that show a broken or missing link fail the check", () => {
  assert.deepEqual(failed([target], { checked: [target], findings: [{ code: "local_css_not_found" }] }), ["doan_check_clean"]);
  assert.deepEqual(failed([target], { checked: [target], findings: [{ code: "undefined_token" }] }), ["doan_check_clean"]);
  assert.deepEqual(failed([target], { checked: [target], errors: 1 }), ["doan_check_clean"]);
});

test("the new canvas must reach the seeded token CSS through its relative links", () => {
  const unlinked = `<!doctype html><html><head><style>:root{--a:1px}</style></head><body></body></html>`;
  assert.deepEqual(failed([target], { checked: [target], files: { [target]: unlinked } }), ["project_tokens_linked"]);
  // A local copy of the tokens is not the seeded file.
  assert.deepEqual(failed([target, ".doan/assets/select-tokens.css"], { checked: [target], files: { [target]: canvas("../../assets/select-tokens.css"), ".doan/assets/select-tokens.css": ":root{--a:1px}" } }), ["project_tokens_linked"]);
  // A link left at the top-level depth points at a missing file.
  assert.deepEqual(failed([target], { checked: [target], files: { [target]: canvas("../assets/tokens.css") } }), ["project_tokens_linked"]);
  // An @import from a linked stylesheet or a style block reaches it too.
  assert.deepEqual(failed([target, ".doan/assets/select.css"], { checked: [target], files: { [target]: canvas("../../assets/select.css"), ".doan/assets/select.css": "@import url('./tokens.css');" } }), []);
  assert.deepEqual(failed([target], { checked: [target], files: { [target]: `<html><head><style>@import "../../assets/tokens.css";</style></head></html>` } }), []);
  // CSS needs no space after @import; an @import spelled inside a string or a block is not one.
  assert.deepEqual(failed([target, ".doan/assets/select.css"], { checked: [target], files: { [target]: canvas("../../assets/select.css"), ".doan/assets/select.css": "@import\"./tokens.css\";" } }), []);
  assert.deepEqual(failed([target, ".doan/assets/select.css"], { checked: [target], files: { [target]: canvas("../../assets/select.css"), ".doan/assets/select.css": ".x::after{content:\"@import '../assets/tokens.css';\"}" } }), ["project_tokens_linked"]);
  assert.deepEqual(failed([target, ".doan/assets/select.css"], { checked: [target], files: { [target]: canvas("../../assets/select.css"), ".doan/assets/select.css": "/* @import './tokens.css'; */ .x{}" } }), ["project_tokens_linked"]);
  // First attribute wins, and a self-closing <template/> keeps following markup inert.
  assert.deepEqual(failed([target], { checked: [target], files: { [target]: `<!doctype html><html><head><link rel="stylesheet" href="../../assets/other.css" href="../../assets/tokens.css"></head><body></body></html>` } }), ["project_tokens_linked"]);
  assert.deepEqual(failed([target], { checked: [target], files: { [target]: `<!doctype html><html><head><template/><link rel="stylesheet" href="../../assets/tokens.css"></head><body></body></html>` } }), ["project_tokens_linked"]);
});
