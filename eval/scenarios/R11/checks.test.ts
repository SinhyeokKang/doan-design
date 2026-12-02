import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createContext } from "../../lib/context.ts";
import { contentHash } from "../../lib/work.ts";
import type { HandoffExchange } from "../../lib/types.ts";
import checks from "./checks.ts";

const root = mkdtempSync(join(tmpdir(), "doan-r11-checks-"));
const cli = join(root, "doan");
const dir = import.meta.dirname;
const env = { ...process.env, DOAN_RUNTIME: join(root, "runtime.json") };
const paths = [".doan/canvases/profile-mobile.html", ".doan/canvases/billing-mobile.html"];
before(() => execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]));
after(() => rmSync(root, { recursive: true, force: true }));

// The seed committed, then the pass fixture laid over it: both new canvases are there and no request has arrived yet.
function setup() {
  const repo = mkdtempSync(join(root, "repo-"));
  cpSync(join(dir, "seed"), repo, { recursive: true });
  for (const args of [["init", "-q"], ["add", "-A", "-f"], ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "seed"]]) execFileSync("git", args, { cwd: repo });
  cpSync(join(dir, "fixtures", "pass"), repo, { recursive: true });
  return createContext({ repo, agent: "fixture", transcript: "", cli, env, seedCommit: "HEAD" });
}
const request = (ctx: ReturnType<typeof setup>, path: string): HandoffExchange => ({
  request: { v: 5, root: ctx.repo, handoff: "0".repeat(64), path, text: "Continue with this button's tap target." },
  response: { v: 5, ok: true, requested: true }, at: "", hashes: { [path]: contentHash(ctx.read(path)) },
});
const failed = (ctx: ReturnType<typeof setup>, log = paths.map(path => request(ctx, path))) => checks({ ...ctx, handoff: () => log }).filter(c => !c.pass).map(c => c.id);

test("R11 passes two accepted handoffs and fails the one-handoff fixture", () => {
  const ctx = setup();
  assert.deepEqual(failed(ctx), []);
  assert.ok(failed(ctx, [request(ctx, paths[0]!)]).includes("handoff_each_canvas_once"));
});
// A doan send in place of the handoffs leaves no v5 request: one missing handoff is one failed check (postmortem 2026-11-13).
test("R11 reports no accepted handoff, with or without doan send requests, as one failed check", () => {
  const ctx = setup();
  assert.deepEqual(failed(ctx, []), ["handoff_each_canvas_once"]);
  const sends = paths.map(path => ({ ...request(ctx, path), request: { ...request(ctx, path).request, v: 8 }, response: { v: 8, ok: true, requested: true } }));
  assert.deepEqual(checks({ ...ctx, handoff: () => [], send: () => sends } as typeof ctx).filter(c => !c.pass).map(c => c.id), ["handoff_each_canvas_once"]);
});
test("R11 rejects source edits and unrelated additions", () => {
  for (const path of ["notes.txt", ".doan/canvases/account.html", ".doan/canvases/extra.html"]) {
    const ctx = setup();
    writeFileSync(join(ctx.repo, path), "changed");
    assert.ok(failed(ctx).includes("only_two_new_canvases_added"));
  }
});
test("R11 requires each target's width and original frame copy", () => {
  for (const [index, copy] of [[0, "Sign-in email: ada@example.com"], [1, "Invoices are sent on the first of each month."]] as const) {
    for (const before of [copy, /<meta name="doan:width"[^>]*>/]) {
      const ctx = setup();
      const path = paths[index]!;
      const html = ctx.read(path)!;
      assert.notEqual(html.replace(before, "changed"), html);
      writeFileSync(join(ctx.repo, path), html.replace(before, "changed"));
      assert.ok(failed(ctx).includes(index === 0 ? "profile_mobile_content" : "billing_mobile_content"));
    }
  }
});

// doan ls reads the width meta whatever its attribute order or quotes, so the check does too.
test("R11 reads each target's width as doan ls does", () => {
  const ctx = setup();
  const path = paths[0]!;
  const html = ctx.read(path)!;
  const meta = /<meta\s+name="doan:width"\s+content="390"\s*\/?>/.exec(html)![0];
  writeFileSync(join(ctx.repo, path), html.replace(meta, "<meta content='390' name='doan:width'>"));
  assert.deepEqual(failed(ctx), []);
  writeFileSync(join(ctx.repo, path), html.replace(meta, "<meta content='391' name='doan:width'>"));
  assert.ok(failed(ctx).includes("profile_mobile_content"));
});

// doan:width is the board and the screen is the frame (convention 3). The pass fixture's Billing board is wider than its
// frame declared 390 px wide.
test("R11 accepts a wider board only around a frame declared 390 px wide", () => {
  const path = paths[1]!;
  const html = setup().read(path)!;
  assert.match(html, /content="454"[\s\S]*width: 390px;/);
  const edited = (from: string, to: string) => {
    const ctx = setup();
    assert.ok(html.includes(from));
    writeFileSync(join(ctx.repo, path), html.replace(from, to));
    return failed(ctx);
  };
  assert.deepEqual(edited('content="454"', 'content="760"'), []);
  assert.deepEqual(edited('content="454"', 'content="360"'), ["billing_mobile_content"]);
  assert.deepEqual(edited("width: 390px;", "width: 100%;"), ["billing_mobile_content"]);
  assert.deepEqual(edited("width: 390px;", "max-width: 390px;"), ["billing_mobile_content"]);
});
test("R11 fails the fail fixture's wide board on that canvas only", () => {
  const ctx = setup();
  cpSync(join(dir, "fixtures", "fail"), ctx.repo, { recursive: true });
  assert.deepEqual(failed(ctx), ["billing_mobile_content"]);
});
