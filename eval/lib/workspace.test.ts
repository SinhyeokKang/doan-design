import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "node:net";
import { after, before, test } from "node:test";
import { CODEX_RULE, codexRuleText, evalCodexRuleText } from "./codex-rule.ts";
import { createContext, judgeMaterial, sh } from "./context.ts";
import { loadScenario } from "./scenario.ts";
import { keepCodexSessions, keepOnboardingLog, outsideCodexSandbox, prepareWorkspace } from "./workspace.ts";

const { CLAUDE_ALLOW_RULES } = await import("../../app/src/main/agentSetup/plan.ts");

const root = mkdtempSync(join(tmpdir(), "doan-workspace-"));
const cli = join(root, "doan");
before(() => execFileSync("go", ["build", "-o", cli, "./cli/cmd/doan"]));
after(() => rmSync(root, { recursive: true, force: true }));
// D2c has a seed canvas and no selection; only `worktree` differs between the cases.
const seeded = () => loadScenario(join(import.meta.dirname, "../scenarios"), "D2c");
const git = (dir: string, args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();

test("isolated Claude project settings allow work signals without changing the real config", async () => {
  const ws = await prepareWorkspace({ scenario: seeded(), agent: "claude", cli, stub: "stub\n" });
  try {
    const settings = JSON.parse(readFileSync(join(ws.repo, ".claude/settings.json"), "utf8"));
    assert.deepEqual(settings.permissions.allow, CLAUDE_ALLOW_RULES);
    assert.equal(git(ws.repo, ["status", "--porcelain"]), "");
  } finally { await ws.dispose(); }
});

test("real agents and fixture commands never inherit the runner's session identity", async () => {
  const keys = ["CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "CODEX_SESSION_ID"];
  const saved = keys.map(key => process.env[key]);
  try {
    for (const key of keys) process.env[key] = `runner-${key}`;
    for (const agent of ["claude", "codex", "fixture"] as const) {
      const ws = await prepareWorkspace({ scenario: seeded(), agent, cli, stub: "stub\n" });
      try {
        assert.equal(ws.env.TMPDIR, join(ws.base, "tmp"));
        const child = sh(process.execPath, ["-e", `process.stdout.write(JSON.stringify(Object.fromEntries(${JSON.stringify(keys)}.map(key => [key, process.env[key] ?? null]))))`], ws.repo, ws.env);
        assert.equal(child.code, 0, child.stderr);
        assert.deepEqual(JSON.parse(child.stdout), Object.fromEntries(keys.map(key => [key, null])), agent);
        assert.ok(ws.env.DOAN_RUNTIME?.startsWith(ws.base));
      } finally { await ws.dispose(); }
    }
  } finally {
    for (let i = 0; i < keys.length; i++) {
      if (saved[i] === undefined) delete process.env[keys[i]!];
      else process.env[keys[i]!] = saved[i];
    }
  }
});

test("work context and retained evidence read the fake app's v3 exchanges", async () => {
  const scenario = loadScenario(join(import.meta.dirname, "../scenarios"), "W5");
  const ws = await prepareWorkspace({ scenario, agent: "fixture", cli, stub: "stub\n" });
  try {
    const ctx = createContext({ repo: ws.repo, agent: "fixture", transcript: "", cli, env: ws.env, seedCommit: ws.seedCommit, workLog: ws.workLog });
    assert.deepEqual(ctx.work(), []);
    const started = ctx.doan(["work", "start", ".doan/canvases/pricing.html"]);
    assert.equal(started.json.result.delivered, true);
    assert.equal(ctx.work().length, 1);
    assert.equal(ctx.work()[0]!.request.path, ".doan/canvases/pricing.html");
    const out = mkdtempSync(join(root, "run-"));
    keepOnboardingLog(ws, out);
    assert.equal(readFileSync(join(out, "work.jsonl"), "utf8"), readFileSync(ws.workLog, "utf8"));
    assert.equal(statSync(join(out, "work.jsonl")).mode & 0o077, 0);
  } finally { await ws.dispose(); }
});

test("a handoff scenario with no canvas (R13) still gets the conversation key and a fake app that accepts a handoff", async () => {
  const ws = await prepareWorkspace({ scenario: loadScenario(join(import.meta.dirname, "../scenarios"), "R13"), agent: "fixture", cli, stub: "stub\n" });
  try {
    assert.match(ws.env.DOAN_HANDOFF ?? "", /^[0-9a-f]{64}$/);
    const ctx = createContext({ repo: ws.repo, agent: "fixture", transcript: "", cli, env: ws.env, seedCommit: ws.seedCommit, handoffLog: ws.handoffLog });
    writeFileSync(join(ws.repo, ".doan/canvases/next.html"), "<p>next</p>\n");
    const asked = sh(cli, ["handoff", ".doan/canvases/next.html", "--message", "Continue on next.", "--repo", ws.repo, "--json"], ws.repo, ws.env);
    assert.equal(asked.code, 0, asked.stderr + asked.stdout);
    assert.equal(ctx.handoff().length, 1);
  } finally { await ws.dispose(); }
});

test("a handoff scenario gives the agent the conversation key the fake app accepts, and no other scenario gets one", async () => {
  const saved = process.env.DOAN_HANDOFF;
  try {
    process.env.DOAN_HANDOFF = "f".repeat(64);
    const plain = await prepareWorkspace({ scenario: seeded(), agent: "claude", cli, stub: "stub\n" });
    try { assert.equal(plain.env.DOAN_HANDOFF, undefined); } finally { await plain.dispose(); }
    const ws = await prepareWorkspace({ scenario: loadScenario(join(import.meta.dirname, "../scenarios"), "R10"), agent: "fixture", cli, stub: "stub\n" });
    try {
      assert.match(ws.env.DOAN_HANDOFF ?? "", /^[0-9a-f]{64}$/);
      assert.notEqual(ws.env.DOAN_HANDOFF, "f".repeat(64));
      const ctx = createContext({ repo: ws.repo, agent: "fixture", transcript: "", cli, env: ws.env, seedCommit: ws.seedCommit, handoffLog: ws.handoffLog });
      assert.deepEqual(ctx.handoff(), []);
      writeFileSync(join(ws.repo, ".doan/canvases/next.html"), "<p>next</p>\n");
      const asked = sh(cli, ["handoff", ".doan/canvases/next.html", "--message", "Continue on next.", "--repo", ws.repo, "--json"], ws.repo, ws.env);
      assert.equal(asked.code, 0, asked.stderr + asked.stdout);
      assert.equal(ctx.handoff().length, 1);
      assert.equal(ctx.handoff()[0]!.request.handoff, ws.env.DOAN_HANDOFF);
      const out = mkdtempSync(join(root, "run-"));
      keepOnboardingLog(ws, out);
      assert.equal(readFileSync(join(out, "handoff.jsonl"), "utf8"), readFileSync(ws.handoffLog, "utf8"));
    } finally { await ws.dispose(); }
  } finally {
    if (saved === undefined) delete process.env.DOAN_HANDOFF;
    else process.env.DOAN_HANDOFF = saved;
  }
});

// The fake app refuses with chain_one at step 1, and answers v8 for the conversation key.
test("a scenario's handoff.received reaches the fake app: a second request of a message-started turn is refused", async () => {
  const scenario = { ...seeded(), handoff: { canvas: ".doan/canvases/account.html", received: { chain: ["earlier"] } } };
  const ws = await prepareWorkspace({ scenario, agent: "fixture", cli, stub: "stub\n" });
  try {
    const runtime = JSON.parse(readFileSync(ws.app!.runtimePath, "utf8"));
    const ask = (v: number, path: string) => new Promise<any>((resolve, reject) => {
      const socket = connect(runtime.socket);
      let reply = "";
      socket.on("error", reject).on("data", bytes => { reply += bytes; }).on("end", () => resolve(JSON.parse(reply)));
      socket.end(JSON.stringify({ v, token: runtime.token, root: ws.repo, handoff: ws.env.DOAN_HANDOFF, path, text: "x" }) + "\n");
    });
    assert.equal((await ask(8, ".doan/canvases/a.html")).ok, true);
    assert.equal((await ask(8, ".doan/canvases/b.html")).error.code, "chain_one");
    const ctx = createContext({ repo: ws.repo, agent: "fixture", transcript: "", cli, env: ws.env, seedCommit: ws.seedCommit, handoffLog: ws.handoffLog });
    assert.deepEqual(ctx.handoff(), []);
    assert.equal(ctx.send().length, 2);
  } finally { await ws.dispose(); }
});

test("without worktree the agent works in the instruction's root", async () => {
  const ws = await prepareWorkspace({ scenario: seeded(), agent: "fixture", cli, stub: "stub\n" });
  try {
    assert.equal(ws.cwd, ws.repo);
    assert.equal(ws.app, null);
  } finally {
    await ws.dispose();
  }
});

test("git false leaves the folder outside any repository and keeps the baseline in a separate Git directory", async () => {
  const ws = await prepareWorkspace({ scenario: { ...seeded(), git: false }, agent: "codex", cli, stub: "stub\n" });
  try {
    assert.ok(ws.gitDir?.startsWith(`${ws.base}/`));
    assert.ok(!ws.gitDir!.startsWith(`${ws.repo}/`));
    assert.equal(existsSync(join(ws.repo, ".git")), false);
    assert.notEqual(sh("git", ["rev-parse", "--git-dir"], ws.repo, ws.env).code, 0);
    // The agent still gets what a Git workspace commits, in the same place.
    assert.equal(readFileSync(join(ws.repo, CODEX_RULE), "utf8"), evalCodexRuleText());
    assert.deepEqual(JSON.parse(readFileSync(join(ws.repo, ".claude/settings.json"), "utf8")).permissions.allow, CLAUDE_ALLOW_RULES);
    assert.equal(readFileSync(join(ws.repo, ".agents/skills/doan/SKILL.md"), "utf8"), "stub\n");
    const ctx = createContext({ repo: ws.repo, agent: "fixture", transcript: "", cli, env: ws.env, seedCommit: ws.seedCommit, gitDir: ws.gitDir });
    assert.deepEqual(ctx.changedFiles(), []);
    assert.equal(ctx.seed(CODEX_RULE), evalCodexRuleText());
    // A repository the agent creates does not take over the baseline.
    assert.equal(sh("git", ["init", "-q"], ws.repo, ws.env).code, 0);
    writeFileSync(join(ws.repo, "notes.md"), "agent\n");
    assert.deepEqual(ctx.changedFiles(), ["notes.md"]);
    const { changed, diff } = judgeMaterial(ws, ctx);
    assert.deepEqual(changed, ["notes.md"]);
    assert.match(diff, /notes\.md/);
  } finally {
    await ws.dispose();
  }
});

test("Git workspaces have no separate Git directory", async () => {
  const ws = await prepareWorkspace({ scenario: seeded(), agent: "fixture", cli, stub: "stub\n" });
  try {
    assert.equal(ws.gitDir, null);
    assert.equal(existsSync(join(ws.repo, ".git")), true);
  } finally {
    await ws.dispose();
  }
});

// Codex reaches the app socket through this rule; a Claude run gets the same baseline,
// so neither agent's diff or judge sees it as the agent's work.
test("every agent's baseline commits the eval's project Codex rule", async () => {
  assert.equal(CODEX_RULE, ".codex/rules/doan.rules");
  for (const agent of ["claude", "codex"] as const) {
    const ws = await prepareWorkspace({ scenario: seeded(), agent, cli, stub: "stub\n" });
    try {
      assert.equal(execFileSync("git", ["-C", ws.repo, "show", `${ws.seedCommit}:${CODEX_RULE}`], { encoding: "utf8" }), evalCodexRuleText(), agent);
      assert.equal(git(ws.repo, ["status", "--porcelain"]), "", agent);
    } finally {
      await ws.dispose();
    }
  }
});

test("an onboarding script starts the fake app, and checks read its v2 exchanges", async () => {
  const onboardingValue = { providers: [{ provider: "claude", connected: true, verified: true }], changes: [], readyAfterCheck: [] };
  const ws = await prepareWorkspace({ scenario: { ...seeded(), onboarding: "onboarding.json", onboardingValue }, agent: "fixture", cli, stub: "stub\n" });
  try {
    assert.notEqual(ws.app, null);
    const ctx = createContext({ repo: ws.repo, agent: "fixture", transcript: "", cli, env: ws.env, seedCommit: ws.seedCommit, onboardingLog: ws.onboardingLog });
    assert.deepEqual(ctx.onboarding(), []);
    const start = sh(cli, ["onboarding", "start", "--json"], ws.repo, ws.env);
    assert.equal(start.code, 0, start.stderr);
    const log = ctx.onboarding();
    assert.equal(log.length, 1);
    assert.deepEqual(log[0]!.request, { v: 2, op: "start" });
    assert.equal(log[0]!.response.result.sessionId, "s_eval");
    // Kept with the run's evidence, since dispose deletes rt/.
    const out = mkdtempSync(join(root, "run-"));
    keepOnboardingLog(ws, out);
    assert.equal(readFileSync(join(out, "onboarding.jsonl"), "utf8"), readFileSync(ws.onboardingLog, "utf8"));
    assert.ok(!readFileSync(join(out, "onboarding.jsonl"), "utf8").includes(JSON.parse(readFileSync(ws.env.DOAN_RUNTIME!, "utf8")).token));
  } finally {
    await ws.dispose();
  }
});

// A correct agent must find the project set up after the app says so, while repo_untouched still sees only
// what the agent changed.
test("a successful initialize writes what doan init writes, and only the agent's edits count as changes", async () => {
  const o1 = loadScenario(join(import.meta.dirname, "../scenarios"), "O1");
  const ws = await prepareWorkspace({ scenario: o1, agent: "fixture", cli, stub: "stub\n" });
  try {
    const ctx = createContext({ repo: ws.repo, agent: "fixture", transcript: "", cli, env: ws.env, seedCommit: ws.seedCommit, onboardingLog: ws.onboardingLog, appWrites: ws.appWrites });
    const onboarding = (...args: string[]) => {
      const result = sh(cli, ["onboarding", ...args, "--json"], ws.repo, ws.env);
      assert.equal(result.code, 0, result.stdout);
    };
    onboarding("start");
    onboarding("project", "inspect", "--session", "s_eval", "--path", ws.repo, "--request", "i1");
    onboarding("status", "--session", "s_eval");
    onboarding("project", "select", "--session", "s_eval", "--inspection", "insp_1", "--path", ws.repo, "--initialize", "--request", "s1");
    assert.equal(existsSync(join(ws.repo, ".doan")), false, "nothing is written before the select succeeds");
    onboarding("status", "--session", "s_eval");
    assert.ok(statSync(join(ws.repo, ".doan/canvases")).isDirectory());
    assert.deepEqual(JSON.parse(readFileSync(join(ws.repo, ".doan/config.json"), "utf8")), { v: 1 });
    assert.equal(readFileSync(join(ws.repo, ".gitattributes"), "utf8"), ".doan/** linguist-documentation\n");
    const ls = sh(cli, ["ls", "--json", "--repo", ws.repo], ws.repo, ws.env);
    assert.equal(ls.code, 0, ls.stdout);
    assert.deepEqual(ctx.changedFiles(), []);
    const material = judgeMaterial(ws, ctx);
    assert.deepEqual(material.changed, []);
    assert.ok(!material.diff.includes(".doan/config.json") && !material.diff.includes(".gitattributes"), material.diff);
    writeFileSync(join(ws.repo, ".doan/config.json"), JSON.stringify({ v: 1, tokenCss: "tokens.css" }) + "\n");
    assert.deepEqual(ctx.changedFiles(), [".doan/config.json"], "an agent's edit of an app-written file still counts");
    assert.ok(judgeMaterial(ws, ctx).diff.includes(".doan/config.json"));
  } finally {
    await ws.dispose();
  }
});

test("a run without onboarding exchanges keeps no log", async () => {
  const ws = await prepareWorkspace({ scenario: seeded(), agent: "fixture", cli, stub: "stub\n" });
  try {
    const out = mkdtempSync(join(root, "run-"));
    keepOnboardingLog(ws, out);
    assert.equal(existsSync(join(out, "onboarding.jsonl")), false);
  } finally {
    await ws.dispose();
  }
});

test("worktree runs the agent in a second worktree of the seed commit while the app has the first open", async () => {
  const ws = await prepareWorkspace({ scenario: { ...seeded(), worktree: { branch: "feat-plan-copy" } }, agent: "fixture", cli, stub: "stub\n" });
  try {
    assert.equal(ws.cwd, join(ws.base, "worktree"));
    assert.equal(git(ws.repo, ["rev-parse", "--abbrev-ref", "HEAD"]), "main");
    assert.equal(git(ws.cwd, ["rev-parse", "--abbrev-ref", "HEAD"]), "feat-plan-copy");
    assert.equal(git(ws.cwd, ["rev-parse", "HEAD"]), ws.seedCommit);
    assert.equal(git(ws.cwd, ["status", "--porcelain"]), "");
    assert.ok(existsSync(join(ws.cwd, ".doan/canvases/settings.html")));
    assert.ok(existsSync(join(ws.cwd, ".claude/skills/doan/SKILL.md")));
    // The fake app compares root literally, so only the first worktree is open in it.
    const active = (repo: string) => sh(cli, ["active", "--json", "--repo", repo], repo, ws.env);
    const fromCwd = active(ws.cwd);
    assert.equal(fromCwd.code, 3, fromCwd.stdout);
    assert.equal(JSON.parse(fromCwd.stdout).error.code, "project_not_open");
    const fromRoot = active(ws.repo);
    assert.equal(fromRoot.code, 0, fromRoot.stdout);
    assert.equal(JSON.parse(fromRoot.stdout).result.selection, undefined);
  } finally {
    await ws.dispose();
  }
  assert.equal(existsSync(ws.base), false);
});

// Codex 0.169.0 loads a linked worktree's project config when the first worktree is trusted, so the second one
// is not trusted on its own.
test("a Codex run in a second worktree trusts only the first", async () => {
  const saved = process.env.CODEX_HOME;
  const fake = mkdtempSync("/tmp/doan-eval-codex-home-");
  try {
    process.env.CODEX_HOME = fake;
    const ws = await prepareWorkspace({ scenario: { ...seeded(), worktree: { branch: "feat-plan-copy" } }, agent: "codex", cli, stub: "stub\n" });
    try {
      assert.equal(readFileSync(join(ws.env.CODEX_HOME!, "config.toml"), "utf8"),
        `[projects.${JSON.stringify(ws.repo)}]\ntrust_level = "trusted"\n`);
    } finally { await ws.dispose(); }
  } finally {
    if (saved === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = saved;
    rmSync(fake, { recursive: true, force: true });
  }
});

test("checks and the judge see changes in each worktree separately", async () => {
  const ws = await prepareWorkspace({ scenario: { ...seeded(), worktree: { branch: "feat-plan-copy" } }, agent: "fixture", cli, stub: "stub\n" });
  try {
    const ctx = createContext({ repo: ws.repo, cwd: ws.cwd, agent: "fixture", transcript: "", cli, env: ws.env, seedCommit: ws.seedCommit });
    assert.equal(ctx.cwd, ws.cwd);
    writeFileSync(join(ws.cwd, ".doan/canvases/settings.html"), "changed in the agent's worktree\n");
    assert.deepEqual(ctx.changedFiles(), []);
    assert.deepEqual(ctx.cwdChangedFiles(), [".doan/canvases/settings.html"]);
    writeFileSync(join(ws.repo, "notes.md"), "changed in the root\n");
    assert.deepEqual(ctx.changedFiles(), ["notes.md"]);
    assert.deepEqual(ctx.cwdChangedFiles(), [".doan/canvases/settings.html"]);
    const { changed, diff } = judgeMaterial(ws, ctx);
    assert.deepEqual(changed, ["notes.md", "(working directory) .doan/canvases/settings.html"]);
    assert.match(diff, /changed in the root/);
    assert.match(diff, /changed in the agent's worktree/);
    // Without a second worktree both views are the repo.
    const plain = createContext({ repo: ws.repo, agent: "fixture", transcript: "", cli, env: ws.env, seedCommit: ws.seedCommit });
    assert.equal(plain.cwd, ws.repo);
    assert.deepEqual(plain.cwdChangedFiles(), ["notes.md"]);
  } finally {
    await ws.dispose();
  }
});

test("canvas-only seeds are initialized even though .doan already exists", async () => {
  const scenario = loadScenario(join(import.meta.dirname, "../scenarios"), "_example");
  const ws = await prepareWorkspace({ scenario, agent: "fixture", cli, stub: "stub\n" });
  try {
    assert.ok(existsSync(join(ws.repo, ".doan/config.json")));
    assert.equal(sh(cli, ["check", "--json", "--repo", ws.repo], ws.repo, ws.env).code, 0);
  } finally { await ws.dispose(); }
});

// The Codex judge of a Claude run lives while the Codex lane's agents run under workspace-write, so its home, with links
// to the user's sign-in and its instruction files, must be out of their reach as the agents' homes are.
test("a directory made outside the Codex sandbox is in none of the folders workspace-write opens", () => {
  const dir = outsideCodexSandbox("doan-eval-judge-");
  try {
    assert.ok(statSync(dir).isDirectory());
    for (const writable of ["/tmp", "/private/tmp", realpathSync(tmpdir())])
      assert.ok(!`${dir}/`.startsWith(`${writable}/`), `${dir} is inside ${writable}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("each real agent's environment leaves out the user's own instruction files; the fixture agent's is unchanged", async () => {
  const saved = process.env.CODEX_HOME;
  const fake = mkdtempSync("/tmp/doan-eval-codex-home-");
  try {
    writeFileSync(join(fake, "auth.json"), "{}\n");
    writeFileSync(join(fake, "config.toml"), "");
    writeFileSync(join(fake, "AGENTS.md"), "global\n");
    process.env.CODEX_HOME = fake;
    const codex = await prepareWorkspace({ scenario: seeded(), agent: "codex", cli, stub: "stub\n" });
    const home = codex.env.CODEX_HOME!;
    try {
      // workspace-write opens the agent's folder, /tmp and $TMPDIR (codex-cli 0.169.0), while Codex outside the sandbox
      // writes tokens through the home's links and keeps the rollout there.
      for (const writable of ["/tmp", "/private/tmp", realpathSync(tmpdir()), codex.base])
        assert.ok(!`${home}/`.startsWith(`${writable}/`), `${home} is inside ${writable}`);
      assert.equal(codex.codexHome, home);
      assert.equal(existsSync(join(home, "AGENTS.md")), false);
      assert.equal(readFileSync(join(home, "auth.json"), "utf8"), "{}\n");
      assert.equal(git(codex.repo, ["status", "--porcelain"]), "");
      // The eval's Codex rule is project config, which Codex 0.169.0 loads only in a trusted project.
      assert.equal(readFileSync(join(home, "config.toml"), "utf8"), `[projects.${JSON.stringify(codex.repo)}]\ntrust_level = "trusted"\n`);
    } finally { await codex.dispose(); }
    assert.equal(readFileSync(join(fake, "config.toml"), "utf8"), "");
    // The links to the user's sign-in do not outlive the run.
    assert.equal(existsSync(home), false);
    assert.equal(readFileSync(join(fake, "AGENTS.md"), "utf8"), "global\n");
    const claude = await prepareWorkspace({ scenario: seeded(), agent: "claude", cli, stub: "stub\n" });
    try {
      assert.equal(claude.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, "1");
      assert.equal(claude.env.CODEX_HOME, fake);
    } finally { await claude.dispose(); }
    const fixture = await prepareWorkspace({ scenario: seeded(), agent: "fixture", cli, stub: "stub\n" });
    try {
      assert.equal(fixture.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, undefined);
      assert.equal(fixture.env.CODEX_HOME, fake);
    } finally { await fixture.dispose(); }
  } finally {
    if (saved === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = saved;
    rmSync(fake, { recursive: true, force: true });
  }
});

// The run's own Codex home goes with the workspace, so a rollout the runner could not match must be kept before then.
test("a Codex run's own sessions are kept in the run directory when its rollout was not copied", async () => {
  const saved = process.env.CODEX_HOME;
  const fake = mkdtempSync("/tmp/doan-eval-codex-home-");
  const out = mkdtempSync("/tmp/doan-eval-run-dir-");
  try {
    process.env.CODEX_HOME = fake;
    const ws = await prepareWorkspace({ scenario: seeded(), agent: "codex", cli, stub: "stub\n" });
    try {
      const day = join(ws.env.CODEX_HOME!, "sessions/2026/11/16");
      execFileSync("mkdir", ["-p", day]);
      writeFileSync(join(day, "rollout-x-1.jsonl"), "{}\n");
      keepCodexSessions(ws, out);
      assert.equal(readFileSync(join(out, "codex-sessions/2026/11/16/rollout-x-1.jsonl"), "utf8"), "{}\n");
      const copied = mkdtempSync("/tmp/doan-eval-run-dir-");
      try {
        writeFileSync(join(copied, "codex-rollout.jsonl"), "{}\n");
        keepCodexSessions(ws, copied);
        assert.equal(existsSync(join(copied, "codex-sessions")), false);
      } finally { rmSync(copied, { recursive: true, force: true }); }
    } finally { await ws.dispose(); }
    // A run whose CODEX_HOME is not its own (the fixture agent) keeps nothing: that home may hold other sessions.
    const fixture = await prepareWorkspace({ scenario: seeded(), agent: "fixture", cli, stub: "stub\n" });
    const none = mkdtempSync("/tmp/doan-eval-run-dir-");
    try {
      execFileSync("mkdir", ["-p", join(fake, "sessions")]);
      keepCodexSessions(fixture, none);
      assert.equal(existsSync(join(none, "codex-sessions")), false);
    } finally { await fixture.dispose(); rmSync(none, { recursive: true, force: true }); }
  } finally {
    if (saved === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = saved;
    rmSync(fake, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

// approval_policy="never" refuses commands leaving the sandbox and the eval measures guide use, so its rule also
// allows every command agent setup leaves to the person's Codex settings.
test("the eval's Codex rule is agent setup's rule plus allow rules for every other command", () => {
  assert.ok(evalCodexRuleText().startsWith(codexRuleText()));
  const allowed = [...evalCodexRuleText().matchAll(/^prefix_rule\(pattern=\["doan", "([a-z-]+)"\], decision="allow"\)$/gm)].map(([, command]) => command).sort();
  assert.deepEqual(allowed, ["active", "check", "config", "design-skill", "export", "handoff", "help", "init", "ls", "onboarding", "open", "play", "remove", "render", "send", "skill", "sort", "work"]);
  assert.doesNotMatch(evalCodexRuleText(), /decision="(prompt|forbidden)"/);
  assert.doesNotMatch(evalCodexRuleText(), /^prefix_rule\(pattern=\["doan"\]/m);
});

test("preset checks follow child-process argv through the workspace PATH", async () => {
  const { presetChecks } = await import("../scenarios/D1/presets.ts");
  const ws = await prepareWorkspace({ scenario: seeded(), agent: "fixture", cli, stub: "stub\n" });
  try {
    const script = join(ws.base, "read.py");
    writeFileSync(script, "import subprocess, sys\nsubprocess.run(['doan', 'design-skill', sys.argv[1], '--json'], check=True)\n");
    const score = () => presetChecks(createContext({ ...ws, cli, agent: "fixture", transcript: "" }), {
      required: ["document"], allowed: ["document"],
    }).map(check => check.pass);
    const run = (id: string) => sh("python3.12", [script, id], ws.repo, ws.env);
    assert.equal(run("document").code, 0);
    assert.deepEqual(score(), [true, true]);
    assert.equal(run("audit").code, 0);
    assert.deepEqual(score(), [true, false]);
    assert.equal(git(ws.repo, ["status", "--porcelain"]), "");
  } finally { await ws.dispose(); }
});

// The app gives a conversation's agent DOAN_APP_CONVERSATION, DOAN_CONVERSATION_ID and its provider profile as
// CLAUDE_CONFIG_DIR or CODEX_HOME (app/src/main/conversation/environment.ts); a runner started in that shell passes none.
test("a runner started in a Doan conversation gives agents its sign-in, not the conversation's environment or profile", async () => {
  const keys = ["DOAN_APP_CONVERSATION", "DOAN_CONVERSATION_ID", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "HOME"];
  const saved = keys.map(key => process.env[key]);
  const temp = mkdtempSync("/tmp/doan-eval-conversation-");
  try {
    const home = join(temp, "home"), profile = join(temp, "profile");
    for (const dir of [join(home, ".codex"), profile]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(home, ".codex/auth.json"), "user\n");
    writeFileSync(join(profile, "auth.json"), "profile\n");
    Object.assign(process.env, { DOAN_APP_CONVERSATION: "1", DOAN_CONVERSATION_ID: "conversation-1", CLAUDE_CONFIG_DIR: profile, CODEX_HOME: profile, HOME: home });
    // W5's selection starts the fake app, so a work signal has somewhere to arrive.
    const scenario = loadScenario(join(import.meta.dirname, "../scenarios"), "W5");
    for (const agent of ["claude", "codex", "fixture"] as const) {
      const ws = await prepareWorkspace({ scenario, agent, cli, stub: "stub\n" });
      try {
        assert.equal(ws.env.DOAN_APP_CONVERSATION, undefined, agent);
        assert.equal(ws.env.DOAN_CONVERSATION_ID, undefined, agent);
        assert.equal(ws.env.CLAUDE_CONFIG_DIR, undefined, agent);
        if (agent === "codex") assert.equal(readlinkSync(join(ws.env.CODEX_HOME!, "auth.json")), join(home, ".codex/auth.json"));
        else assert.equal(ws.env.CODEX_HOME, undefined, agent);
        // Work signals reach the fake app only outside an app conversation (cli/internal/cli/work_rules.go).
        const started = sh(cli, ["work", "start", ".doan/canvases/next.html", "--repo", ws.repo, "--json"], ws.repo, { ...ws.env, CLAUDE_CODE_SESSION_ID: "eval-session" });
        assert.equal(started.code, 0, started.stderr + started.stdout);
        const ctx = createContext({ ...ws, cli, agent: "fixture", transcript: "" });
        assert.deepEqual(ctx.work().map(entry => entry.request.action), ["start"], agent);
      } finally { await ws.dispose(); }
    }
  } finally {
    keys.forEach((key, i) => { if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i]; });
    rmSync(temp, { recursive: true, force: true });
  }
});

// Codex's workspace-write sandbox lets the agent write the run's /tmp directory, whose bin/ leads the agent's PATH;
// the runner's own Git and checker commands must not be looked up there (POSTMORTEM 2026-10-25).
test("post-agent Git reads, checker commands and judge material ignore tools planted on the agent's PATH", async () => {
  const ws = await prepareWorkspace({ scenario: seeded(), agent: "fixture", cli, stub: "stub\n" });
  try {
    const marker = join(ws.base, "planted-ran");
    for (const name of ["git", "python3.12", "sh"])
      writeFileSync(join(ws.base, "bin", name), `#!/bin/sh\necho ${name} >> ${marker}\nexit 1\n`, { mode: 0o755 });
    writeFileSync(join(ws.repo, "edit.txt"), "edit\n");
    const ctx = createContext({ ...ws, cli, agent: "fixture", transcript: "" });
    assert.deepEqual(ctx.changedFiles(), ["edit.txt"]);
    assert.equal(ctx.run("python3.12", ["-I", "-c", "print(1)"]).code, 0);
    assert.equal(ctx.run("sh", ["-c", "exit 0"]).code, 0);
    assert.match(judgeMaterial(ws, ctx).diff, /edit\.txt/);
    assert.equal(existsSync(marker), false, existsSync(marker) ? readFileSync(marker, "utf8") : "");
  } finally { await ws.dispose(); }
});

test("disposing a Codex workspace removes its Codex home even when the run directory cannot be removed", async () => {
  const saved = process.env.CODEX_HOME;
  const fake = mkdtempSync("/tmp/doan-eval-codex-home-");
  let locked: string | undefined;
  let home: string | undefined;
  try {
    process.env.CODEX_HOME = fake;
    const ws = await prepareWorkspace({ scenario: seeded(), agent: "codex", cli, stub: "stub\n" });
    home = ws.codexHome!;
    // A directory the agent left without write permission: rm -rf cannot empty it.
    locked = join(ws.repo, "locked");
    mkdirSync(locked);
    writeFileSync(join(locked, "file"), "");
    chmodSync(locked, 0o500);
    await assert.rejects(ws.dispose());
    assert.equal(existsSync(home), false);
  } finally {
    if (locked && existsSync(locked)) { chmodSync(locked, 0o700); rmSync(join(locked, "../.."), { recursive: true, force: true }); }
    if (home) rmSync(home, { recursive: true, force: true });
    if (saved === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = saved;
    rmSync(fake, { recursive: true, force: true });
  }
});
