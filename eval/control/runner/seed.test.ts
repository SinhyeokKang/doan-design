import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resetSeed, seedCommit } from "./round.ts";

const git = (repo: string, ...args: string[]) => execFileSync("git", ["-C", repo, ...args], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, encoding: "utf8" });

function seedRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "doan-control-seed-"));
  git(repo, "init", "-q");
  git(repo, "config", "user.email", "seed@example.invalid");
  git(repo, "config", "user.name", "seed");
  writeFileSync(join(repo, "notes.txt"), "seed\n");
  writeFileSync(join(repo, ".gitignore"), "ignored.txt\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "seed");
  return repo;
}

// postmortem 2026-10-25: repository-configured helpers must never run under the runner.
test("resetSeed runs no repo-configured filter, fsmonitor or hook while resetting", async () => {
  const repo = seedRepo();
  const marker = join(repo, "..", `${repo.split("/").pop()}-helper-ran`);
  try {
    const helper = `sh -c 'touch ${marker}; cat'`;
    git(repo, "config", "filter.evil.smudge", helper);
    git(repo, "config", "filter.evil.clean", helper);
    git(repo, "config", "filter.evil.required", "true");
    git(repo, "config", "core.fsmonitor", `sh -c 'touch ${marker}'`);
    writeFileSync(join(repo, ".gitattributes"), "*.txt filter=evil\n");
    writeFileSync(join(repo, "notes.txt"), "changed\n");
    await resetSeed(repo, await seedCommit(repo));
    assert.equal(existsSync(marker), false, "a repo-configured helper ran");
    assert.equal(readFileSync(join(repo, "notes.txt"), "utf8"), "seed\n");
    assert.equal(existsSync(join(repo, ".gitattributes")), false);
  } finally { rmSync(repo, { recursive: true, force: true }); rmSync(marker, { force: true }); }
});

test("resetSeed resets to HEAD, so staged changes and ignored files go too", async () => {
  const repo = seedRepo();
  try {
    writeFileSync(join(repo, "notes.txt"), "staged\n");
    writeFileSync(join(repo, "new.txt"), "new\n");
    git(repo, "add", "notes.txt", "new.txt");
    writeFileSync(join(repo, "ignored.txt"), "ignored\n");
    writeFileSync(join(repo, "untracked.txt"), "untracked\n");
    await resetSeed(repo, await seedCommit(repo));
    assert.equal(readFileSync(join(repo, "notes.txt"), "utf8"), "seed\n");
    for (const name of ["new.txt", "ignored.txt", "untracked.txt"]) assert.equal(existsSync(join(repo, name)), false, name);
    assert.equal(git(repo, "status", "--porcelain", "--ignored"), "");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

// R3: HEAD is not the seed once an agent commits; the commit recorded at round start is.
test("resetSeed goes back to the recorded seed commit after an agent commit, and removes a nested repository", async () => {
  const repo = seedRepo();
  try {
    const seed = await seedCommit(repo);
    writeFileSync(join(repo, "notes.txt"), "agent\n");
    git(repo, "commit", "-qam", "agent commit");
    git(join(repo), "init", "-q", "nested");
    writeFileSync(join(repo, "nested", "inside.txt"), "x\n");
    await resetSeed(repo, seed);
    assert.equal(git(repo, "rev-parse", "HEAD").trim(), seed);
    assert.equal(readFileSync(join(repo, "notes.txt"), "utf8"), "seed\n");
    assert.equal(existsSync(join(repo, "nested")), false);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("resetSeed ignores a planted core.worktree and refuses a replaced .git gitfile", async () => {
  const repo = seedRepo();
  const outside = mkdtempSync(join(tmpdir(), "doan-control-outside-"));
  try {
    const seed = await seedCommit(repo);
    writeFileSync(join(outside, "keep.txt"), "precious\n");
    git(repo, "config", "core.worktree", outside);
    writeFileSync(join(repo, "notes.txt"), "dirty\n");
    writeFileSync(join(repo, "untracked.txt"), "junk\n");
    await resetSeed(repo, seed);
    assert.equal(readFileSync(join(outside, "keep.txt"), "utf8"), "precious\n");
    assert.equal(readFileSync(join(repo, "notes.txt"), "utf8"), "seed\n");
    assert.equal(existsSync(join(repo, "untracked.txt")), false);

    rmSync(join(repo, ".git"), { recursive: true, force: true });
    writeFileSync(join(repo, ".git"), `gitdir: ${outside}\n`);
    await assert.rejects(resetSeed(repo, seed), /\.git/);
    assert.equal(readFileSync(join(outside, "keep.txt"), "utf8"), "precious\n");
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
