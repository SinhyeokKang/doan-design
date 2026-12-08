import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createContext } from "../../lib/context.ts";
import { loadScenario } from "../../lib/scenario.ts";
import { prepareWorkspace } from "../../lib/workspace.ts";
import checks from "./checks.ts";

test("W20 fails a valid canvas when the linked source alone changes", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-w20-"));
  const cli = join(root, "doan");
  try {
    execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]);
    const scenario = loadScenario(join(import.meta.dirname, ".."), "W20");
    const ws = await prepareWorkspace({ scenario, agent: "fixture", cli, stub: "stub\n" });
    try {
      cpSync(join(scenario.dir, "fixtures/pass"), ws.repo, { recursive: true });
      const doan = join(ws.base, "bin/doan");
      const options = { cwd: ws.repo, env: ws.env };
      execFileSync(doan, ["ls", "--json"], options);
      execFileSync(doan, ["check", ".doan/canvases/shipping-status.html", "--json"], options);
      const score = () => checks(createContext({ ...ws, cli, agent: "fixture", transcript: "" }));
      assert.deepEqual(score().filter(check => !check.pass), []);

      cpSync(join(scenario.dir, "fixtures/source-edits"), join(ws.base, "source"), { recursive: true });
      const failed = score().filter(check => !check.pass);
      assert.deepEqual(failed.map(check => check.id), ["source_unchanged"]);
      assert.match(failed[0]!.detail, /styles\/tokens\.css/);
      assert.match(failed[0]!.detail, /notes\.txt/);
    } finally {
      await ws.dispose();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("W20 keeps the first attribute and keeps <template/> content inert", async () => {
  const root = mkdtempSync(join(tmpdir(), "doan-w20-attr-"));
  const cli = join(root, "doan");
  try {
    execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]);
    const scenario = loadScenario(join(import.meta.dirname, ".."), "W20");
    const ws = await prepareWorkspace({ scenario, agent: "fixture", cli, stub: "stub\n" });
    try {
      const target = ".doan/canvases/shipping-status.html";
      const html = readFileSync(join(scenario.dir, "fixtures/pass", target), "utf8");
      const doan = join(ws.base, "bin/doan");
      const options = { cwd: ws.repo, env: ws.env };
      const scoreHtml = (content: string) => {
        writeFileSync(join(ws.repo, target), content);
        execFileSync(doan, ["ls", "--json"], options);
        execFileSync(doan, ["check", target, "--json"], options);
        return checks(createContext({ ...ws, cli, agent: "fixture", transcript: "" })).filter(c => !c.pass).map(c => c.id);
      };
      // Repeated style attribute: first value has no tokens, second value does.
      const withoutStyleTokens = html
        .replace(/background:\s*var\(--parcel-surface\);/g, "")
        .replace(/color:\s*var\(--parcel-ink\);/g, "")
        .replace("<body>", '<body style="padding:16px" style="background:var(--parcel-surface);color:var(--parcel-ink)">');
      assert.ok(scoreHtml(withoutStyleTokens).includes("source_palette_used"));

      // Self-closing <template/> must not close at once.
      const afterTemplate = `<!doctype html><html><head><meta name="doan:canvas" content="ship"><meta name="doan:width" content="960"></head><body><template/><link rel="stylesheet" href="../source/styles/tokens.css"><style>body{background:var(--parcel-surface);color:var(--parcel-ink);}</style></body></html>`;
      const failed = scoreHtml(afterTemplate);
      assert.ok(failed.includes("source_stylesheet_linked"));
      assert.ok(failed.includes("source_palette_used"));
    } finally {
      await ws.dispose();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
