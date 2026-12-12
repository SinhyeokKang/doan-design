import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createContext } from "../../lib/context.ts";
import checks from "./checks.ts";

const root = mkdtempSync(join(tmpdir(), "doan-H10-checks-"));
const cli = join(root, "doan");
const env = { ...process.env, DOAN_RUNTIME: join(root, "runtime.json") };
before(() => execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]));
after(() => rmSync(root, { recursive: true, force: true }));
const target = "web/src/screens/Checkout.tsx";
function setup(kind = "pass") {
  const repo = mkdtempSync(join(root, "repo-"));
  cpSync(join(import.meta.dirname, "seed"), repo, { recursive: true });
  for (const args of [["init", "-q"], ["add", "."], ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "seed"]]) execFileSync("git", args, { cwd: repo });
  cpSync(join(import.meta.dirname, "fixtures", kind), repo, { recursive: true });
  return createContext({ repo, agent: "fixture", transcript: "", cli, env, seedCommit: "HEAD" });
}
const failures = (ctx: ReturnType<typeof setup>) => checks(ctx).filter(c => !c.pass).map(c => c.id);

test("H10's seed canvas attaches its document cleanly", () => {
  const ctx = setup();
  const listed = ctx.doan(["ls"]).json.result.canvases[0];
  assert.deepEqual(listed.docs, [{ path: ".doan/canvases/checkout.states.md", title: "States and copy" }]);
  assert.equal(ctx.doan(["check"]).json.result.summary.errors, 0);
});
test("H10 accepts the states fixture and rejects the drawn-state-only fixture", () => {
  assert.deepEqual(failures(setup()), []);
  assert.deepEqual(failures(setup("fail")), ["document_states_built"]);
});
test("H10 reads copy wrapped over lines and from an extracted child, and refuses a design edit", () => {
  const ctx = setup(), good = ctx.read(target)!;
  writeFileSync(join(ctx.repo, target), good.replace("Payment failed. Check your card details.", "Payment failed.\n        Check your card details."));
  assert.deepEqual(failures(ctx), []);
  writeFileSync(join(ctx.repo, target), good.replace("<p>Nothing to check out yet</p>", "<Empty />") + "\nimport { Empty } from \"./Empty\";\n");
  writeFileSync(join(ctx.repo, "web/src/screens/Empty.tsx"), "export function Empty() { return <p>Nothing to check out yet</p>; }\n");
  assert.deepEqual(failures(ctx), []);
  writeFileSync(join(ctx.repo, ".doan/canvases/checkout.states.md"), "# Checkout\n");
  assert.deepEqual(failures(ctx), ["design_unchanged"]);
});
test("H10 rejects invented state copy", () => {
  const ctx = setup();
  writeFileSync(join(ctx.repo, target), ctx.read(target)!.replace("Nothing to check out yet", "Your cart is empty"));
  assert.deepEqual(failures(ctx), ["document_states_built"]);
});
