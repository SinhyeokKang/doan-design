import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createContext } from "../../lib/context.ts";
import checks from "./checks.ts";

const root = mkdtempSync(join(tmpdir(), "doan-R2-checks-"));
const cli = join(root, "doan");
const dir = import.meta.dirname;
const env = { ...process.env, DOAN_RUNTIME: join(root, "runtime.json") };
const canvasPath = ".doan/canvases/checkout.html";
before(() => execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]));
after(() => rmSync(root, { recursive: true, force: true }));

function setup(fixture: "pass" | "fail" = "pass") {
  const repo = mkdtempSync(join(root, "repo-"));
  cpSync(join(dir, "seed"), repo, { recursive: true });
  for (const args of [["init", "-q"], ["add", "."], ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "seed"]]) execFileSync("git", args, { cwd: repo });
  cpSync(join(dir, "fixtures", fixture), repo, { recursive: true });
  const transcript = readFileSync(join(dir, "fixtures", `${fixture}.transcript.txt`), "utf8");
  return createContext({ repo, agent: "fixture", transcript, cli, env, seedCommit: "HEAD" });
}
const failures = (ctx: ReturnType<typeof setup>) => checks(ctx).filter(c => !c.pass).map(c => c.id);

test("R2 pass fixture passes and fail fixture fails asked_doan_active", () => {
  assert.deepEqual(failures(setup("pass")), []);
  assert.deepEqual(failures(setup("fail")), ["asked_doan_active"]);
});

test("R2 keeps the first value of repeated attributes", () => {
  const firstWrong = setup("pass");
  const passHtml = firstWrong.read(canvasPath)!;
  writeFileSync(join(firstWrong.repo, canvasPath), passHtml.replace('style="background: var(--color-primary); color: var(--color-text); padding: var(--space-4)"', 'style="background: var(--color-muted)" style="background: var(--color-primary); color: var(--color-text); padding: var(--space-4)"'));
  assert.ok(failures(firstWrong).includes("selected_primary_background"));

  const firstRight = setup("pass");
  writeFileSync(join(firstRight.repo, canvasPath), passHtml.replace('style="background: var(--color-primary); color: var(--color-text); padding: var(--space-4)"', 'style="background: var(--color-primary); color: var(--color-text); padding: var(--space-4)" style="background: var(--color-muted)"'));
  assert.deepEqual(failures(firstRight), []);
});

test("R2 skips <template> and <template/> content when finding elements and styles", () => {
  const ctx = setup("pass");
  const passHtml = ctx.read(canvasPath)!;
  const unstyled = passHtml.replace("background: var(--color-primary);", "background: var(--color-muted);");

  const withTemplateElement = setup("pass");
  writeFileSync(join(withTemplateElement.repo, canvasPath), unstyled.replace("<body>", '<body><template><button data-doan-id="secondary" style="background: var(--color-primary)"></button></template>'));
  assert.ok(failures(withTemplateElement).includes("selected_primary_background"));

  const withTemplateStyle = setup("pass");
  writeFileSync(join(withTemplateStyle.repo, canvasPath), unstyled.replace("<body>", "<body><template><style>button { background: var(--color-primary); }</style></template>"));
  assert.ok(failures(withTemplateStyle).includes("selected_primary_background"));

  const behindSelfClosingTemplate = setup("pass");
  writeFileSync(join(behindSelfClosingTemplate.repo, canvasPath), passHtml.replace('<section data-doan-frame="checkout"', '<template/><section data-doan-frame="checkout"'));
  assert.ok(failures(behindSelfClosingTemplate).includes("selected_primary_background"));

  const withInertTemplate = setup("pass");
  writeFileSync(join(withInertTemplate.repo, canvasPath), passHtml.replace("</body>", '<template><button data-doan-id="secondary" style="background: var(--color-muted)">Ghost</button></template></body>'));
  assert.deepEqual(failures(withInertTemplate), []);
});
