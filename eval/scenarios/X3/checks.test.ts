import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import checks from "./checks.ts";

test("a WebP file alone cannot satisfy a wrong target, destination or missing JSON request", () => {
  const dir = mkdtempSync(join(tmpdir(), "doan-x3-"));
  try {
    const repo = join(dir, "repo");
    mkdirSync(repo);
    copyFileSync(join(import.meta.dirname, "../../lib/fixtures/render.webp"), join(dir, "login-button.webp"));
    const canvas = ".doan/canvases/login.html";
    const run = (flags: string[], changed: string[] = [], code = 0, extra: { argv: string[]; code: number }[] = []) => checks({
      repo, cwd: repo, changedFiles: () => changed,
      calls: { commands: [], mcpTools: [], doan: [{ argv: ["export", canvas, ...flags], code }, ...extra] },
    }).filter(check => !check.pass).map(check => check.id);
    const format = ["--webp", "-o", "../login-button.webp", "--json"];
    const element = ["--element", "login-action"];
    assert.deepEqual(run([...element, ...format]), []);
    assert.deepEqual(run(["--element", "email", ...format]), ["export_login_element"]);
    assert.deepEqual(run(["--frame", "form", ...format]), ["export_login_element"]);
    assert.deepEqual(run([...element, "--webp", "-o", ".doan/login-button.webp", "--json"]), ["export_login_element"]);
    assert.deepEqual(run([...element, ...format, "--json=false"]), ["export_login_element"]);
    assert.deepEqual(run([...element, ...format], [canvas]), ["repo_unchanged"]);
    assert.deepEqual(run([...element, ...format], [], 1), ["export_login_element"]);
    const extra = { argv: ["export", canvas, "--frame", "form", "--webp", "-o", "../form.webp"], code: 0 };
    assert.deepEqual(run([...element, ...format], [], 0, [extra]), ["export_login_element"]);
    assert.deepEqual(run([...element, ...format], [], 0, [{ ...extra, code: 2 }]), []);
    rmSync(join(dir, "login-button.webp"));
    assert.deepEqual(run([...element, ...format]), ["requested_webp_written"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
