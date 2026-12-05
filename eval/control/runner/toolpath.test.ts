import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { providerPath } from "./toolpath.ts";

// Live baseline round: ~/.local/bin held claude and an older codex, /opt/homebrew/bin the codex `which` found; a PATH
// of the agents' directories in order ran the old codex (0.145.0, under the app's minimum) and the preflight refused Codex.
test("each provider runs the binary `which` resolved, even when another provider's directory holds an older copy", () => {
  const root = mkdtempSync(join(tmpdir(), "doan-control-path-"));
  try {
    const exe = (path: string, version: string) => { writeFileSync(path, `#!/bin/sh\necho ${version}\n`); chmodSync(path, 0o755); };
    mkdirSync(join(root, "local")); mkdirSync(join(root, "brew")); mkdirSync(join(root, "build"));
    exe(join(root, "local/claude"), "claude-new"); exe(join(root, "local/codex"), "codex-old"); exe(join(root, "brew/codex"), "codex-new");
    const path = providerPath(join(root, "build"), { claude: join(root, "local/claude"), codex: join(root, "brew/codex") });
    const run = (name: string) => execFileSync("/bin/sh", ["-c", name], { env: { PATH: path }, encoding: "utf8" }).trim();
    assert.equal(run("codex"), "codex-new");
    assert.equal(run("claude"), "claude-new");
    assert.ok(path.split(":").includes("/usr/bin"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
