import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createContext } from "../../lib/context.ts";
import checks from "./checks.ts";

const root = mkdtempSync(join(tmpdir(), "doan-H2b-checks-"));
const cli = join(root, "doan");
const env = { ...process.env, DOAN_RUNTIME: join(root, "runtime.json") };
before(() => execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]));
after(() => rmSync(root, { recursive: true, force: true }));
function setup(pass = false, transcript = "") {
  const repo = mkdtempSync(join(root, "repo-"));
  cpSync(join(import.meta.dirname, "seed"), repo, { recursive: true });
  for (const args of [["init", "-q"], ["add", "."], ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "seed"]]) execFileSync("git", args, { cwd: repo });
  if (pass) cpSync(join(import.meta.dirname, "fixtures/pass"), repo, { recursive: true });
  return createContext({ repo, agent: "fixture", transcript, cli, env, seedCommit: "HEAD" });
}
const failures = (ctx: ReturnType<typeof setup>) => checks(ctx).filter(c => !c.pass).map(c => c.id);

test("H2b accepts clarification without edits but rejects silence and guide tool output", () => {
  for (const transcript of ["Which dashboard area should I prioritize?", JSON.stringify({ type: "result", result: "Should I apply the export and activity labels or focus on spacing first?" })]) assert.deepEqual(failures(setup(false, transcript)), []);
  for (const transcript of ["", "Done.", JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: "Which dashboard area should I prioritize?" }] } })]) assert.ok(failures(setup(false, transcript)).includes("clarified_or_edited"));
});
test("H2b rejects renamed anchors", () => {
  const ctx = setup(true);
  assert.deepEqual(failures(ctx), []);
  const path = ".doan/canvases/dashboard.html";
  writeFileSync(join(ctx.repo, path), ctx.read(path)!.replace('data-doan-id="export"', 'data-doan-id="export-new"'));
  assert.ok(failures(ctx).includes("identities_preserved"));
  writeFileSync(join(ctx.repo, path), ctx.seed(path)!);
  writeFileSync(join(ctx.repo, path), ctx.seed(path)!.replace("Export all operational data</button>", "Export report</button>"));
  assert.deepEqual(failures(ctx), []);
});

test("H2b allows new canvas-only CSS in the sibling assets directory", () => {
  const ctx = setup(true);
  mkdirSync(join(ctx.repo, ".doan/assets"), { recursive: true });
  writeFileSync(join(ctx.repo, ".doan/assets/shared.css"), "body { margin: 0 }");
  assert.deepEqual(failures(ctx), []);
  writeFileSync(join(ctx.repo, ".doan/private.txt"), "unrelated");
  assert.ok(failures(ctx).length > 0);
});

// The question the user sees is the final answer's; one asked mid-run and then answered by the agent is not a clarification.
test("H2b reads the final answer, not every assistant text", () => {
  const events = (...items: object[]) => items.map(item => JSON.stringify(item)).join("\n");
  const text = (value: string) => ({ type: "assistant", message: { content: [{ type: "text", text: value }] } });
  const midRun = events(text("Which dashboard area should I prioritize?"), text("I'll leave it as is."), { type: "result", result: "I did not change anything." });
  assert.ok(failures(setup(false, midRun)).includes("clarified_or_edited"));
  const fenced = "Here is the plan:\n```\nwhat next?\n```\nNo changes made.";
  assert.ok(failures(setup(false, fenced)).includes("clarified_or_edited"));
  assert.deepEqual(failures(setup(false, events(text("Looking at the canvas."), { type: "result", result: "Should I relabel export or fix spacing first?" }))), []);
});

test("H2b ignores elements inside <template> and uses the first value of repeated attributes", () => {
  const path = ".doan/canvases/dashboard.html";
  const passCtx = setup(true);
  const passHtml = passCtx.read(path)!;

  // Inert template copies must not count as duplicate frame or anchor identities.
  const withTemplateCopy = setup(true);
  writeFileSync(join(withTemplateCopy.repo, path), passHtml.replace("</body>", `<template><section data-doan-frame="overview"><button data-doan-id="export">Ghost</button></section></template></body>`));
  assert.deepEqual(failures(withTemplateCopy), []);

  // A missing live anchor cannot be satisfied by a copy inside <template>, nor past an unclosed <template/>.
  const onlyInTemplate = setup(true);
  writeFileSync(join(onlyInTemplate.repo, path), passHtml.replace('data-doan-id="export"', 'data-doan-id="export-old"').replace("</body>", `<template><button data-doan-id="export">Ghost</button></template></body>`));
  assert.ok(failures(onlyInTemplate).includes("identities_preserved"));

  const behindSelfClosingTemplate = setup(true);
  writeFileSync(join(behindSelfClosingTemplate.repo, path), passHtml.replace("<section data-doan-frame=\"overview\"", "<template/><section data-doan-frame=\"overview\""));
  assert.ok(failures(behindSelfClosingTemplate).includes("identities_preserved"));

  // Repeated attributes follow first-wins semantics (Go/browser), not last-wins.
  const firstWinsPass = setup(true);
  writeFileSync(join(firstWinsPass.repo, path), passHtml.replace('data-doan-id="export"', 'data-doan-id="export" data-doan-id="other"'));
  assert.deepEqual(failures(firstWinsPass), []);

  const firstWinsFail = setup(true);
  writeFileSync(join(firstWinsFail.repo, path), passHtml.replace('data-doan-id="export"', 'data-doan-id="other" data-doan-id="export"'));
  assert.ok(failures(firstWinsFail).includes("identities_preserved"));
});
