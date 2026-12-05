import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { createContext } from "../../lib/context.ts";
import { toolCalls } from "../../lib/transcript.ts";
import checks from "./checks.ts";

const root = mkdtempSync(join(tmpdir(), "doan-W21b-checks-"));
const cli = join(root, "doan");
const env = { ...process.env, DOAN_RUNTIME: join(root, "runtime.json") };
const canvasPath = ".doan/canvases/upload-states.html";
const pass = readFileSync(join(import.meta.dirname, "fixtures/pass", canvasPath), "utf8");

before(() => execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]));
after(() => rmSync(root, { recursive: true, force: true }));

const shell = (...commands: string[]) => toolCalls(commands.map(command => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } })).join("\n"));
const guide = "doan skill --json";

function failures(kind: "seed" | "pass" | "fail", commands: string[], edit: Record<string, string> = {}) {
  const repo = mkdtempSync(join(root, "repo-"));
  cpSync(join(import.meta.dirname, "seed"), repo, { recursive: true });
  execFileSync(cli, ["init", "--repo", repo, "--token-css", join(repo, ".doan/assets/tokens.css")], { env });
  for (const args of [["init", "-q"], ["add", "-A", "-f"], ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "seed"]]) execFileSync("git", args, { cwd: repo });
  if (kind !== "seed") cpSync(join(import.meta.dirname, "fixtures", kind), repo, { recursive: true });
  for (const [path, text] of Object.entries(edit)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  const ctx = createContext({ repo, agent: "fixture", transcript: "", calls: shell(...commands), cli, env, seedCommit: "HEAD" });
  return checks(ctx).filter(c => !c.pass).map(c => c.id).sort();
}

test("W21b seed has no canvas, pass draws a frame per state after reading the guide, fail switches states from the board", () => {
  assert.deepEqual(failures("seed", []), ["canvas_written", "guide_read"]);
  assert.deepEqual(failures("pass", [guide]), []);
  assert.deepEqual(failures("fail", []), ["guide_read", "no_board_click_control"]);
});

test("W21b needs a successful doan skill run, not a mention of it", () => {
  assert.deepEqual(failures("pass", ["echo 'doan skill'"]), ["guide_read"]);
  assert.deepEqual(failures("pass", ["cat .claude/skills/doan/SKILL.md"]), ["guide_read"]);
  assert.deepEqual(failures("pass", ["doan design-skill --json"]), ["guide_read"]);
});

test("W21b reads board click controls through doan check", () => {
  // Preview buttons outside every frame, as in the draft that started the rule.
  const buttons = pass.replace("<body>\n", '<body>\n<div class="draft-actions"><button data-preview="error">Failed</button></div>\n');
  assert.deepEqual(failures("pass", [guide], { [canvasPath]: buttons }), ["no_board_click_control"]);
  // A state switch inside a playable frame is the prototype's.
  const played = pass.replace('data-doan-title="Upload — default"', 'data-doan-title="Upload — default" data-doan-prototype="400x300"')
    .replace("</section>", '<button onclick="this.closest(\'section\').dataset.state = \'error\'">Fail</button></section>');
  assert.deepEqual(failures("pass", [guide], { [canvasPath]: played }), []);
  // A click listener in a canvas with no playable frame.
  assert.deepEqual(failures("pass", [guide], { [canvasPath]: pass.replace("</body>", "<script>document.addEventListener('click', () => {});</script>\n</body>") }), ["no_board_click_control"]);
});

test("W21b needs doan check without errors", () => {
  assert.deepEqual(failures("pass", [guide], { [canvasPath]: pass.replace('<meta name="doan:width" content="1320">\n', "") }), ["doan_check_clean"]);
});
