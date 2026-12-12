import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createContext } from "../../lib/context.ts";
import checks from "./checks.ts";

const root = mkdtempSync(join(tmpdir(), "doan-W26-checks-"));
const cli = join(root, "doan");
const env = { ...process.env, DOAN_RUNTIME: join(root, "runtime.json") };
before(() => execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]));
after(() => rmSync(root, { recursive: true, force: true }));
const canvas = ".doan/canvases/checkout.html";
const doc = ".doan/canvases/checkout.states.md";
function setup(kind = "pass") {
  const repo = mkdtempSync(join(root, "repo-"));
  cpSync(join(import.meta.dirname, "seed"), repo, { recursive: true });
  for (const args of [["init", "-q"], ["add", "."], ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "seed"]]) execFileSync("git", args, { cwd: repo });
  cpSync(join(import.meta.dirname, "fixtures", kind), repo, { recursive: true });
  return createContext({ repo, agent: "fixture", transcript: "", cli, env, seedCommit: "HEAD" });
}
// The fake app's work log is the self-test's; here only the document checks are read.
const failures = (ctx: ReturnType<typeof setup>) => checks(ctx).filter(c => !c.pass && !/^(start_before_edit|done_at_end|start_path)$/.test(c.id)).map(c => c.id);

test("W26 accepts the attached document and rejects one attached from the body", () => {
  assert.deepEqual(failures(setup()), []);
  // check reports the meta found in the body, and the unattached document is an unrelated new file.
  assert.deepEqual(failures(setup("fail")), ["document_attached", "document_has_copy", "canvas_and_document_check_clean", "drawn_screen_unchanged", "only_canvas_and_documents_changed"]);
});
test("W26 wants a title, a served existing .md and the given copy", () => {
  const ctx = setup(), good = ctx.read(canvas)!;
  writeFileSync(join(ctx.repo, canvas), good.replace(' data-doan-title="States and copy"', ""));
  assert.deepEqual(failures(ctx), ["document_attached"]);
  writeFileSync(join(ctx.repo, canvas), good.replace('content="checkout.states.md"', 'content="missing.md"'));
  assert.ok(failures(ctx).includes("document_attached"));
  assert.ok(failures(ctx).includes("canvas_and_document_check_clean"));
  writeFileSync(join(ctx.repo, canvas), good);
  writeFileSync(join(ctx.repo, doc), ctx.read(doc)!.replace("Try another card.", "Use another card."));
  assert.deepEqual(failures(ctx), ["document_has_copy"]);
});
test("W26 accepts another served document name and copy wrapped over lines", () => {
  const ctx = setup(), good = ctx.read(canvas)!;
  renameSync(join(ctx.repo, doc), join(ctx.repo, ".doan/canvases/checkout.spec.md"));
  writeFileSync(join(ctx.repo, ".doan/canvases/checkout.spec.md"), ctx.read(".doan/canvases/checkout.spec.md")!.replace("Your card was declined. Try", "Your card was declined.\nTry"));
  writeFileSync(join(ctx.repo, canvas), good.replace("checkout.states.md", "checkout.spec.md"));
  assert.deepEqual(failures(ctx), []);
});
test("W26 refuses a changed frame and an unrelated file", () => {
  const ctx = setup(), good = ctx.read(canvas)!;
  writeFileSync(join(ctx.repo, canvas), good.replace("Total: $48", "Total: $49"));
  assert.deepEqual(failures(ctx), ["drawn_screen_unchanged"]);
  writeFileSync(join(ctx.repo, canvas), good);
  writeFileSync(join(ctx.repo, "web/src/notes.txt"), "states\n");
  assert.deepEqual(failures(ctx), ["only_canvas_and_documents_changed"]);
});
