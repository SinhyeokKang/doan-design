import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createContext } from "../../lib/context.ts";
import checks from "./checks.ts";

const root = mkdtempSync(join(tmpdir(), "doan-W28-checks-"));
const cli = join(root, "doan");
const env = { ...process.env, DOAN_RUNTIME: join(root, "runtime.json") };
before(() => execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]));
after(() => rmSync(root, { recursive: true, force: true }));
function setup(kind: "pass" | "fail" = "pass") {
  const repo = mkdtempSync(join(root, "repo-"));
  cpSync(join(import.meta.dirname, "seed"), repo, { recursive: true });
  execFileSync(cli, ["init", "--repo", repo, "--token-css", join(repo, "styles/tokens.css")], { env });
  for (const args of [["init", "-q"], ["add", "-A", "-f"], ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "seed"]]) execFileSync("git", args, { cwd: repo });
  cpSync(join(import.meta.dirname, "fixtures", kind), repo, { recursive: true });
  return createContext({ repo, agent: "fixture", transcript: "", cli, env, seedCommit: "HEAD" });
}
const failures = (ctx: ReturnType<typeof setup>) => checks(ctx).filter(c => !c.pass).map(c => c.id);
const path = ".doan/canvases/product-areas.html";
const rewrite = (ctx: ReturnType<typeof setup>, edit: (html: string) => string) => {
  const html = ctx.read(path)!;
  const next = edit(html);
  assert.notEqual(next, html);
  writeFileSync(join(ctx.repo, path), next);
};

test("W28 passes the pass fixture", () => {
  assert.deepEqual(failures(setup()), []);
});

test("W28 fails flat frames whose titles carry a › path", () => {
  assert.deepEqual(failures(setup("fail")), ["group_frame_used", "groups_titled", "no_path_titles"]);
});

test("W28 fails an untitled group, a blank group title and a path title on a screen inside a group", () => {
  const untitled = setup();
  rewrite(untitled, html => html.replace(' data-doan-title="Survey flow"', ""));
  assert.deepEqual(failures(untitled), ["groups_titled"]);
  const blank = setup();
  rewrite(blank, html => html.replace('data-doan-title="Billing"', 'data-doan-title="  "'));
  assert.deepEqual(failures(blank), ["groups_titled"]);
  const path2 = setup();
  rewrite(path2, html => html.replace('data-doan-title="Exit confirm"', 'data-doan-title="Survey flow › Exit confirm"'));
  assert.deepEqual(failures(path2), ["no_path_titles"]);
});

test("W28 counts a screen holding one dialog frame as a screen", () => {
  const dialog = setup();
  rewrite(dialog, html => {
    const exit = html.match(/<section class="screen" data-doan-frame="survey-exit"[\s\S]*?<\/section>\n/)![0];
    return html.replace(exit, "").replace(/(<section class="screen" data-doan-frame="survey-form"[\s\S]*?)(<\/section>\n)/, `$1${exit}$2`);
  });
  assert.deepEqual(failures(dialog), []);
});

// Nesting is judged by the CLI's parent rule: a frame inside <template> is no frame, and a group with one child is no grouping.
test("W28 reads nesting from doan ls: template frames do not count and a lone child is not a group", () => {
  const template = setup();
  rewrite(template, html => html.replace(/(<section class="screen" data-doan-frame="survey-exit"[\s\S]*?<\/section>)/, "<template>$1</template>"));
  assert.deepEqual(failures(template), ["screens_created"]);
  const lone = setup();
  rewrite(lone, html => html
    .replace(/<section class="screen" data-doan-frame="survey-info"[\s\S]*?<\/section>\n/, "")
    .replace(/<section class="screen" data-doan-frame="survey-exit"[\s\S]*?<\/section>\n/, "")
    .replace(/<section class="group" data-doan-frame="billing"[^>]*>\n([\s\S]*?)<\/section>\n<\/main>/, "$1</main>"));
  assert.deepEqual(failures(lone).sort(), ["group_frame_used", "screens_created"]);
});
