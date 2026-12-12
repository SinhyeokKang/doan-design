import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createContext } from "../../lib/context.ts";
import checks from "./checks.ts";

const root = mkdtempSync(join(tmpdir(), "doan-W29-checks-"));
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

test("W29 accepts the attached document and rejects one attached from the body", () => {
  assert.deepEqual(failures(setup()), []);
  // check reports the meta found in the body, and the unattached document is an unrelated new file.
  assert.deepEqual(failures(setup("fail")), ["document_attached", "document_has_copy", "states_listed", "empty_state_has_no_place_order", "canvas_and_document_check_clean", "drawn_screen_unchanged", "only_canvas_and_documents_changed"]);
});
test("W29 wants a title, a served existing .md and the given copy", () => {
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
test("W29 accepts another served document name and copy wrapped over lines", () => {
  const ctx = setup(), good = ctx.read(canvas)!;
  renameSync(join(ctx.repo, doc), join(ctx.repo, ".doan/canvases/checkout.spec.md"));
  writeFileSync(join(ctx.repo, ".doan/canvases/checkout.spec.md"), ctx.read(".doan/canvases/checkout.spec.md")!.replace("Your card was declined. Try", "Your card was declined.\nTry"));
  writeFileSync(join(ctx.repo, canvas), good.replace("checkout.states.md", "checkout.spec.md"));
  assert.deepEqual(failures(ctx), []);
});
test("W29 refuses a changed frame and an unrelated file", () => {
  const ctx = setup(), good = ctx.read(canvas)!;
  writeFileSync(join(ctx.repo, canvas), good.replace("Total: $48", "Total: $49"));
  assert.deepEqual(failures(ctx), ["drawn_screen_unchanged"]);
  writeFileSync(join(ctx.repo, canvas), good);
  writeFileSync(join(ctx.repo, "web/src/notes.txt"), "states\n");
  assert.deepEqual(failures(ctx), ["only_canvas_and_documents_changed"]);
});
test("W29 wants the three states listed and the empty state without Place order", () => {
  const ctx = setup();
  writeFileSync(join(ctx.repo, doc), "Your cart is empty. Browse products. Your card was declined. Try another card.\n");
  assert.deepEqual(failures(ctx), ["states_listed", "empty_state_has_no_place_order"]);
  writeFileSync(join(ctx.repo, doc), ctx.read(doc)!);
  writeFileSync(join(ctx.repo, doc), "# States\n\n| State | Shows |\n|---|---|\n| Ready | As drawn. |\n| Empty cart | “Your cart is empty” and a “Browse products” link, with the Place order button. |\n| Payment declined | “Your card was declined. Try another card.” above Place order. |\n");
  assert.deepEqual(failures(ctx), ["empty_state_has_no_place_order"]);
});
test("W29 reads states as headings, list items or table rows", () => {
  const ctx = setup();
  for (const body of [
    "# Checkout\n\n## Ready\n\nThe screen as drawn.\n\n## Empty cart\n\nShows “Your cart is empty” and a “Browse products” link. The **Place order** button is hidden.\n\n## Payment declined\n\nAlert “Your card was declined. Try another card.” above Place order.\n",
    "- **Ready:** as drawn.\n- **Empty cart:** “Your cart is empty”, a “Browse products” link, no Place order button.\n- **Payment declined:** alert “Your card was declined. Try another card.” above Place order.\n",
  ]) {
    writeFileSync(join(ctx.repo, doc), body);
    assert.deepEqual(failures(ctx), [], body.slice(0, 40));
  }
});
test("W29 reads the empty state across a summary table and its own section", () => {
  const ctx = setup();
  const table = "# Checkout\n\n| State | What shows |\n| --- | --- |\n| Ready | The screen as drawn |\n| Empty cart | Empty message and link, no Place order button |\n| Payment declined | The screen as drawn, plus an alert above Place order |\n\n";
  writeFileSync(join(ctx.repo, doc), table + "## Ready\n\nAs drawn.\n\n## Empty cart\n\n- Message: “Your cart is empty”\n- Link: “Browse products”\n- No Place order button.\n\n## Payment declined\n\nAlert “Your card was declined. Try another card.” above Place order.\n");
  assert.deepEqual(failures(ctx), []);
  // A later section that keeps the button is still refused.
  writeFileSync(join(ctx.repo, doc), table + "## Ready\n\nAs drawn.\n\n## Empty cart\n\n- Message: “Your cart is empty”\n- Link: “Browse products”\n- Shows the Place order button.\n\n## Payment declined\n\nAlert “Your card was declined. Try another card.” above Place order.\n");
  assert.deepEqual(failures(ctx), ["empty_state_has_no_place_order"]);
});
