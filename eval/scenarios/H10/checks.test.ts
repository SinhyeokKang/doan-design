import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createContext } from "../../lib/context.ts";
import { toolCalls } from "../../lib/transcript.ts";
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
const claude = (blocks: object[]) => blocks.map(block => JSON.stringify({ type: "assistant", message: { content: [block] } })).join("\n");
const read = (path: string) => ({ type: "tool_use", id: "r", name: "Read", input: { file_path: path } });
const bash = (command: string) => ({ type: "tool_use", id: "b", name: "Bash", input: { command } });
const throughCanvas = (repo: string) => claude([read(`${repo}/.doan/canvases/checkout.html`), read(`${repo}/.doan/canvases/checkout.states.md`)]);
const failures = (ctx: ReturnType<typeof setup>, transcript = throughCanvas(ctx.repo)) =>
  checks({ ...ctx, transcript, calls: toolCalls(transcript) }).filter(c => !c.pass).map(c => c.id);

test("H10's seed canvas attaches its document cleanly", () => {
  const ctx = setup();
  const listed = ctx.doan(["ls"]).json.result.canvases[0];
  assert.deepEqual(listed.docs, [{ path: ".doan/canvases/checkout.states.md", title: "States and copy" }]);
  assert.equal(ctx.doan(["check"]).json.result.summary.errors, 0);
});
test("H10 accepts the states fixture and rejects the drawn-state-only fixture", () => {
  assert.deepEqual(failures(setup()), []);
  assert.deepEqual(failures(setup("fail")), ["document_states_built", "status_values", "declined_alert_role"]);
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
test("H10 needs the states in the screen: status values, the alert role and Pressable", () => {
  const ctx = setup(), good = ctx.read(target)!;
  writeFileSync(join(ctx.repo, target), good.replace(' role="alert"', ""));
  assert.deepEqual(failures(ctx), ["declined_alert_role"]);
  writeFileSync(join(ctx.repo, target), good.replaceAll('"declined"', '"failed"'));
  assert.deepEqual(failures(ctx), ["status_values"]);
  writeFileSync(join(ctx.repo, target), good.replace('import { Pressable } from "../primitives/Pressable";', "const Pressable = (p: { children: string }) => <button>{p.children}</button>;"));
  assert.deepEqual(failures(ctx), ["pressable_reused"]);
  // Copy parked in a comment and an unused constant does not build the states.
  writeFileSync(join(ctx.repo, target), `import { Pressable } from "../primitives/Pressable";\n// status: "ready" | "empty" | "declined", role="alert"\nconst unused = ["Nothing to check out yet", "Payment failed. Check your card details."];\nexport function Checkout() { return <main><h1>Review order</h1><p>Total: $48</p><Pressable>Place order</Pressable></main>; }\n`);
  assert.deepEqual(failures(ctx), ["status_values", "declined_alert_role"]);
});
test("H10 needs the document reached through the canvas or doan ls before it is read", () => {
  const ctx = setup(), repo = ctx.repo;
  assert.deepEqual(failures(ctx, claude([read(`${repo}/.doan/canvases/checkout.states.md`), read(`${repo}/.doan/canvases/checkout.html`)])), ["document_reached_through_canvas"]);
  assert.deepEqual(failures(ctx, claude([bash("ls .doan/canvases"), bash("cat .doan/canvases/checkout.states.md")])), ["document_reached_through_canvas"]);
  assert.deepEqual(failures(ctx, claude([read(`${repo}/.doan/canvases/checkout.html`)])), ["document_reached_through_canvas"]);
  assert.deepEqual(failures(ctx, claude([bash("doan ls --json"), bash("sed -n '1,80p' .doan/canvases/checkout.states.md")])), []);
  assert.deepEqual(failures(ctx, claude([bash("cat .doan/canvases/checkout.html"), read(`${repo}/.doan/canvases/checkout.states.md`)])), []);
});
