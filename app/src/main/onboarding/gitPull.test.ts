import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { configEntries } from "./gitConfig";
import { cloneEnv } from "./clone";
import { FETCH_TIMEOUT_MS, gitArgs, PullRunner, pullFailure, readRepoConfig, runPull, spawnGit, unsafeRepoConfig, worktreeTop, type GitSpawn, type PullOutcome } from "./gitPull";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function temp(): string { const dir = mkdtempSync(join(tmpdir(), "doan-pull-test-")); dirs.push(dir); return dir; }
const SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "protocol.ext.allow=never", "-c", "submodule.recurse=false"];
const entries = (text: string) => configEntries(text)!;

describe("gitArgs", () => {
  it("puts the three safety settings and the worktree before every step, the same on every platform", () => {
    expect(gitArgs("/r", { kind: "head" })).toEqual([...SAFE, "-C", "/r", "rev-parse", "--verify", "-q", "HEAD"]);
    expect(gitArgs("/r", { kind: "fetch", remote: "origin", ref: "refs/heads/main" })).toEqual([...SAFE, "-C", "/r", "fetch", "--no-recurse-submodules", "--", "origin", "refs/heads/main"]);
    expect(gitArgs("/r", { kind: "upstream" })).toEqual([...SAFE, "-C", "/r", "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
    expect(gitArgs("/r", { kind: "merge" })).toEqual([...SAFE, "-C", "/r", "merge", "--ff-only", "--no-autostash", "--no-stat", "@{upstream}"]);
  });

  it("counts from the commit before, or every commit on an unborn branch", () => {
    expect(gitArgs("/r", { kind: "count", before: "abc" })).toEqual([...SAFE, "-C", "/r", "rev-list", "--count", "abc..HEAD"]);
    expect(gitArgs("/r", { kind: "count", before: null })).toEqual([...SAFE, "-C", "/r", "rev-list", "--count", "HEAD"]);
  });

  it("keeps a remote that looks like an option after --, so it is never read as one", () => {
    expect(gitArgs("/r", { kind: "fetch", remote: "--upload-pack=touch x", ref: "main" }).slice(-3)).toEqual(["--", "--upload-pack=touch x", "main"]);
  });
});

describe("unsafeRepoConfig", () => {
  it("names the first key that runs a program, as written", () => {
    for (const [text, name] of [
      ["[core]\n\tsshCommand = ssh -i key", "core.sshCommand"],
      ["[core]\n\tgitProxy = proxy-cmd", "core.gitProxy"],
      ["[core]\n\taskPass = /tmp/ask", "core.askPass"],
      ["[core]\n\talternateRefsCommand = cat", "core.alternateRefsCommand"],
      ["[remote \"origin\"]\n\tuploadpack = sh -c x", "remote.origin.uploadpack"],
      ["[remote \"origin\"]\n\treceivepack = sh -c x", "remote.origin.receivepack"],
      ["[filter \"x\"]\n\tclean = sh -c x", "filter.x.clean"],
      ["[filter \"x\"]\n\tsmudge = cat", "filter.x.smudge"],
      ["[filter \"x\"]\n\tprocess = run", "filter.x.process"],
      ["[gpg]\n\tprogram = /tmp/gpg", "gpg.program"],
      ["[gpg \"ssh\"]\n\tprogram = /tmp/ssh-keygen", "gpg.ssh.program"],
      ["[credential]\n\thelper = !f() { cat; }; f", "credential.helper"],
      ["[credential]\n\thelper = /usr/local/bin/helper", "credential.helper"],
      ["[credential \"https://example.com\"]\n\thelper = ./helper", "credential.https://example.com.helper"],
      ["[credential]\n\thelper = C:\\\\tools\\\\helper.exe", "credential.helper"],
      // Only a bare helper name passes.
      ["[credential]\n\thelper = \"x; y\"", "credential.helper"],
      ["[credential]\n\thelper = \"x $(y)\"", "credential.helper"],
      ["[credential]\n\thelper = x | y", "credential.helper"],
      ["[credential]\n\thelper = cache --timeout=3600", "credential.helper"],
      ["[credential]\n\thelper = store --file=x", "credential.helper"],
      ["[remote \"origin\"]\n\tvcs = other", "remote.origin.vcs"],
      // Filters other than the standard Git LFS lines.
      ["[filter \"lfs\"]\n\tsmudge = \"git-lfs smudge -- %f; true\"", "filter.lfs.smudge"],
      ["[filter \"lfs\"]\n\tclean = git-lfs clean -- %f && true", "filter.lfs.clean"],
      ["[filter \"lfs\"]\n\tprocess = git-lfs filter-process | cat", "filter.lfs.process"],
      ["[filter \"lfs\"]\n\tprocess = git-lfs", "filter.lfs.process"],
      // Git LFS's own programs.
      ["[lfs \"customtransfer.x\"]\n\tpath = /tmp/agent", "lfs.customtransfer.x.path"],
      ["[lfs]\n\tstandalonetransferagent = x", "lfs.standalonetransferagent"],
      ["[lfs \"extension.x\"]\n\tclean = x %f", "lfs.extension.x.clean"],
      ["[lfs \"extension.x\"]\n\tsmudge = x %f", "lfs.extension.x.smudge"],
      // Where the fast-forward writes.
      ["[core]\n\tworktree = /elsewhere", "core.worktree"],
      ["[core]\n\tbare = true", "core.bare"],
    ] as const) expect(unsafeRepoConfig(entries(text)), text).toBe(name);
  });

  it("allows Git LFS filters, credential helpers by name, a helper reset and keys that run nothing", () => {
    const text = "[filter \"lfs\"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n\trequired = true\n" +
      "[filter \"lfs\"]\n\tsmudge = git-lfs smudge --skip -- %f\n\tprocess = git-lfs filter-process --skip\n[lfs]\n\turl = https://example.com/lfs\n" +
      "[credential]\n\thelper =\n\thelper = osxkeychain\n\thelper = manager-core\n[remote \"origin\"]\n\turl = git@example.com:a/b.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[core]\n\tbare = false\n";
    expect(unsafeRepoConfig(entries(text))).toBeNull();
    expect(unsafeRepoConfig([])).toBeNull();
  });

  it("reads a filter key named like an object property as a setting that runs nothing", () => {
    expect(unsafeRepoConfig(entries("[filter \"x\"]\n\tconstructor = y\n\thasOwnProperty = z"))).toBeNull();
  });

  it("refuses a filter that only starts like git-lfs", () => {
    expect(unsafeRepoConfig(entries("[filter \"lfs\"]\n\tsmudge = git-lfs-evil smudge"))).toBe("filter.lfs.smudge");
  });
});

describe("pullFailure", () => {
  // Real git 2.54 stderr under LC_ALL=C.
  const NO_UPSTREAM = "fatal: no upstream configured for branch 'lone'\n";
  const DIVERGED = "hint: Diverging branches can't be fast-forwarded, you need to either:\nhint:\nhint: \tgit merge --no-ff\nhint:\nhint: or:\nhint:\nhint: \tgit rebase\nhint:\nhint: Disable this message with \"git config set advice.diverging false\"\nfatal: Not possible to fast-forward, aborting.\n";
  const LOCAL = "error: Your local changes to the following files would be overwritten by merge:\n\tf\nPlease commit your changes or stash them before you merge.\nAborting\n";
  const UNTRACKED = "error: The following untracked working tree files would be overwritten by merge:\n\tnew\nPlease move or remove them before you merge.\nAborting\n";
  const AUTH = "remote: Invalid username or password.\nfatal: Authentication failed for 'https://github.com/acme/studio.git/'\n";
  const SSH = "ssh: Could not resolve hostname nohost.invalid: nodename nor servname provided, or not known\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n";
  const HTTPS_DOWN = "fatal: unable to access 'https://127.0.0.1:1/x.git/': Failed to connect to 127.0.0.1 port 1 after 3 ms: Couldn't connect to server\n";
  const NOT_REPO = "fatal: '../nothing.git' does not appear to be a git repository\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n";
  const NOT_FOUND = "remote: Repository not found.\nfatal: repository 'https://github.com/acme/gone.git/' not found\n";
  const GONE = "fatal: couldn't find remote ref main\n";
  const EOF = "fetch-pack: unexpected disconnect while reading sideband packet\nfatal: early EOF\nfatal: fetch-pack: invalid index-pack output\n";
  const HUNG = "fatal: the remote end hung up unexpectedly\n";
  const LOCK = "error: Unable to create '/Users/me/Studio/atlas/.git/worktrees/atlas-release/index.lock': File exists.\n\nAnother git process seems to be running in this repository, or the lock file may be stale\n";
  const REF_LOCK = "error: cannot lock ref 'refs/remotes/origin/main': Unable to create '/Users/me/Studio/atlas/.git/refs/remotes/origin/main.lock': File exists.\n";

  it("classifies the merge step's refusals", () => {
    expect(pullFailure("merge", 128, NO_UPSTREAM, false)).toEqual({ code: "no_upstream" });
    expect(pullFailure("merge", 128, DIVERGED, false)).toEqual({ code: "diverged" });
    expect(pullFailure("merge", 1, LOCAL, false)).toEqual({ code: "local_changes" });
    expect(pullFailure("merge", 1, UNTRACKED, false)).toEqual({ code: "local_changes" });
  });

  it("tells a remote it cannot reach from one that is not there or a branch that was deleted", () => {
    for (const text of [AUTH, SSH, HTTPS_DOWN, EOF, HUNG]) expect(pullFailure("fetch", 128, text, false), text).toEqual({ code: "repository_unreachable" });
    expect(pullFailure("fetch", 128, NOT_REPO, false)).toEqual({ code: "remote_missing" });
    expect(pullFailure("fetch", 128, NOT_FOUND, false)).toEqual({ code: "remote_missing" });
    expect(pullFailure("fetch", 128, GONE, false)).toEqual({ code: "upstream_gone" });
  });

  it("names the lock file git named, in either step", () => {
    expect(pullFailure("merge", 1, LOCK, false)).toEqual({ code: "locked", lock: "/Users/me/Studio/atlas/.git/worktrees/atlas-release/index.lock" });
    expect(pullFailure("fetch", 1, REF_LOCK, false)).toEqual({ code: "locked", lock: "/Users/me/Studio/atlas/.git/refs/remotes/origin/main.lock" });
  });

  it("puts a time-out before anything stderr says, a git that never started as missing, and the rest as pull_failed", () => {
    expect(pullFailure("fetch", null, HUNG, true)).toEqual({ code: "timed_out" });
    expect(pullFailure("fetch", null, "", false)).toEqual({ code: "git_missing" });
    expect(pullFailure("merge", 128, "fatal: refusing to merge unrelated histories\n", false)).toEqual({ code: "pull_failed" });
    expect(pullFailure("fetch", 128, "fatal: something new\n", false)).toEqual({ code: "pull_failed" });
  });
});

const run = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const head = (cwd: string) => run(cwd, "rev-parse", "HEAD");
const env = cloneEnv(process.env, process.env.PATH ?? "/usr/bin:/bin");
// A bare remote with one commit on main, a writer clone that pushes to it, and the worktree under test tracking main.
function repos() {
  const base = temp(), remote = join(base, "remote.git"), writer = join(base, "writer"), local = join(base, "local");
  run(base, "init", "-q", "--bare", remote);
  run(base, "clone", "-q", remote, writer);
  writeFileSync(join(writer, "a.txt"), "1\n");
  run(writer, "add", "a.txt"); run(writer, "commit", "-q", "-m", "one"); run(writer, "push", "-q", "origin", "HEAD:main");
  run(base, "clone", "-q", "-b", "main", remote, local);
  const push = (file: string, text: string) => { writeFileSync(join(writer, file), text); run(writer, "add", file); run(writer, "commit", "-q", "-m", file); run(writer, "push", "-q", "origin", "HEAD:main"); };
  return { base, remote, writer, local, push };
}
const pull = (top: string, more: Partial<Parameters<typeof runPull>[0]> = {}): Promise<PullOutcome> => runPull({ git: "git", env, top, home: temp(), ...more });

describe("readRepoConfig and worktreeTop", () => {
  it("finds the worktree top above a registered subfolder, and none outside a repository", () => {
    const { local } = repos();
    mkdirSync(join(local, "design", "app"), { recursive: true });
    expect(worktreeTop(join(local, "design", "app"))).toBe(local);
    expect(worktreeTop(local)).toBe(local);
    expect(worktreeTop(temp())).toBeNull();
  });

  it("reads the branch from HEAD and every local config file, a linked worktree's config.worktree and includes", () => {
    const { base, local } = repos();
    const linked = join(base, "linked");
    run(local, "worktree", "add", "-q", "-b", "side", linked);
    run(local, "config", "extensions.worktreeConfig", "true");
    run(linked, "config", "--worktree", "core.sshCommand", "ssh -i k");
    writeFileSync(join(base, "extra.config"), "[gpg]\n\tprogram = /tmp/gpg\n");
    run(local, "config", "include.path", join(base, "extra.config"));
    const read = readRepoConfig(linked, temp());
    expect(read).toMatchObject({ ok: true, head: { branch: "side" } });
    if (!read.ok) return;
    const names = read.entries.map(entry => entry.name);
    expect(names).toContain("core.sshCommand");
    expect(names).toContain("gpg.program");
    expect(names).toContain("branch.main.merge");
  });

  it("follows a conditional include too, and calls the config unreadable when an include cannot be read", () => {
    const { base, local } = repos();
    writeFileSync(join(base, "when.config"), "[core]\n\taskPass = /tmp/ask\n");
    run(local, "config", "includeIf.onbranch:nothing.path", join(base, "when.config"));
    const read = readRepoConfig(local, temp());
    expect(read.ok && read.entries.some(entry => entry.name === "core.askPass")).toBe(true);
    mkdirSync(join(base, "dir.config"));
    run(local, "config", "include.path", join(base, "dir.config"));
    expect(readRepoConfig(local, temp())).toEqual({ ok: false, reason: "unreadable" });
  });

  it("calls an include relative to git's install prefix unreadable, since it lies outside the repository's files", () => {
    const { local } = repos();
    run(local, "config", "include.path", "%(prefix)/etc/extra.config");
    expect(readRepoConfig(local, temp())).toEqual({ ok: false, reason: "unreadable" });
  });

  it("reads a detached HEAD as detached", () => {
    const { local } = repos();
    run(local, "checkout", "-q", "--detach");
    expect(readRepoConfig(local, temp())).toMatchObject({ ok: true, head: { detached: true } });
  });
});

describe("runPull with real git and a local bare remote", () => {
  it("fast-forwards and counts the commits it brought, then reports up to date", async () => {
    const { local, push } = repos();
    push("b.txt", "2\n"); push("c.txt", "3\n");
    expect(await pull(local)).toEqual({ kind: "pulled", count: 2, upstream: "origin/main" });
    // A global core.autocrlf (Windows runners) checks files out with CRLF.
    expect(readFileSync(join(local, "c.txt"), "utf8").replace(/\r\n/g, "\n")).toBe("3\n");
    expect(await pull(local)).toEqual({ kind: "upToDate", upstream: "origin/main" });
  });

  it("refuses a diverged branch and leaves HEAD where it was", async () => {
    const { local, push } = repos();
    push("b.txt", "2\n");
    writeFileSync(join(local, "mine.txt"), "x\n"); run(local, "add", "mine.txt"); run(local, "commit", "-q", "-m", "mine");
    const before = head(local);
    expect(await pull(local)).toMatchObject({ kind: "failed", code: "diverged", branch: "main", upstream: "origin/main" });
    expect(head(local)).toBe(before);
  });

  it("keeps uncommitted changes the pull does not touch, and refuses ones it would overwrite, tracked or untracked", async () => {
    const { local, push } = repos();
    writeFileSync(join(local, "a.txt"), "edited\n");
    push("b.txt", "2\n");
    expect(await pull(local)).toMatchObject({ kind: "pulled", count: 1 });
    expect(readFileSync(join(local, "a.txt"), "utf8")).toBe("edited\n");
    push("a.txt", "theirs\n");
    expect(await pull(local)).toMatchObject({ kind: "failed", code: "local_changes" });
    run(local, "checkout", "-q", "a.txt");
    writeFileSync(join(local, "new.txt"), "mine\n");
    push("new.txt", "theirs\n");
    const before = head(local);
    expect(await pull(local)).toMatchObject({ kind: "failed", code: "local_changes" });
    expect(head(local)).toBe(before);
    expect(readFileSync(join(local, "new.txt"), "utf8")).toBe("mine\n");
  });

  it("reports a branch without an upstream before reaching the network", async () => {
    const { local } = repos();
    run(local, "checkout", "-q", "-b", "lone");
    const calls: string[][] = [];
    const spy: GitSpawn = (command, args, environment) => { calls.push(args); return spawnGit(command, args, environment); };
    expect(await pull(local, { spawn: spy })).toMatchObject({ kind: "failed", code: "no_upstream", branch: "lone" });
    expect(calls.some(args => args.includes("fetch"))).toBe(false);
  });

  it("names a deleted remote branch and a missing remote repository", async () => {
    const { base, local } = repos();
    run(local, "config", "branch.main.merge", "refs/heads/gone");
    expect(await pull(local)).toMatchObject({ kind: "failed", code: "upstream_gone", remote: "origin", remoteBranch: "gone" });
    run(local, "config", "branch.main.merge", "refs/heads/main");
    run(local, "remote", "set-url", "origin", join(base, "nothing.git"));
    expect(await pull(local)).toMatchObject({ kind: "failed", code: "remote_missing", remote: "origin" });
  });

  it("pulls into an unborn branch whose upstream has never been fetched", async () => {
    const { base, remote, push } = repos();
    push("b.txt", "2\n");
    const fresh = join(base, "fresh");
    run(base, "init", "-q", fresh);
    run(fresh, "remote", "add", "origin", remote);
    run(fresh, "config", "branch.main.remote", "origin"); run(fresh, "config", "branch.main.merge", "refs/heads/main");
    expect(await pull(fresh)).toEqual({ kind: "pulled", count: 2, upstream: "origin/main" });
  });

  it("pulls a linked worktree made with git worktree add", async () => {
    const { base, local, push } = repos();
    const linked = join(base, "linked");
    push("b.txt", "2\n");
    run(local, "worktree", "add", "-q", "-b", "side", linked, "HEAD");
    run(linked, "branch", "-q", "-u", "origin/main");
    expect(await pull(linked)).toEqual({ kind: "pulled", count: 1, upstream: "origin/main" });
  });

  it("runs no hook, even from a tracked hooks folder the repository points at", async () => {
    const { local, push } = repos();
    mkdirSync(join(local, ".husky"));
    for (const hook of ["post-merge", "post-checkout", "reference-transaction"]) writeFileSync(join(local, ".husky", hook), `#!/bin/sh\necho ran > "${join(local, `${hook}.ran`).replaceAll("\\", "/")}"\n`, { mode: 0o755 });
    run(local, "config", "core.hooksPath", ".husky");
    push("b.txt", "2\n");
    expect(await pull(local)).toMatchObject({ kind: "pulled" });
    for (const hook of ["post-merge", "post-checkout", "reference-transaction"]) expect(existsSync(join(local, `${hook}.ran`)), hook).toBe(false);
  });

  it("refuses a repository whose config runs a program, without starting git", async () => {
    const { local, push } = repos();
    const marker = join(local, "ran").replaceAll("\\", "/");
    run(local, "config", "remote.origin.uploadpack", `sh -c 'touch "${marker}"; git-upload-pack "$@"'`);
    push("b.txt", "2\n");
    const before = head(local), calls: string[][] = [];
    const spy: GitSpawn = (command, args, environment) => { calls.push(args); return spawnGit(command, args, environment); };
    expect(await pull(local, { spawn: spy })).toEqual({ kind: "failed", code: "repository_config", key: "remote.origin.uploadpack" });
    expect(calls).toEqual([]);
    expect(existsSync(marker)).toBe(false);
    expect(head(local)).toBe(before);
  });

  it("refuses a config it cannot read completely", async () => {
    const { base, local } = repos();
    mkdirSync(join(base, "dir.config"));
    run(local, "config", "include.path", join(base, "dir.config"));
    expect(await pull(local)).toEqual({ kind: "failed", code: "repository_config" });
  });

  it("only fast-forwards under pull.rebase and merge.autoStash, and stashes nothing", async () => {
    const { local, push } = repos();
    run(local, "config", "pull.rebase", "true"); run(local, "config", "merge.autoStash", "true"); run(local, "config", "pull.ff", "false");
    writeFileSync(join(local, "a.txt"), "edited\n");
    push("b.txt", "2\n");
    expect(await pull(local)).toMatchObject({ kind: "pulled", count: 1 });
    expect(run(local, "stash", "list")).toBe("");
    expect(run(local, "rev-list", "--count", "--merges", "HEAD")).toBe("0");
    push("c.txt", "3\n");
    writeFileSync(join(local, "mine.txt"), "x\n"); run(local, "add", "mine.txt"); run(local, "commit", "-q", "-m", "mine");
    expect(await pull(local)).toMatchObject({ kind: "failed", code: "diverged" });
    expect(run(local, "stash", "list")).toBe("");
  });

  it("stops a fetch past its limit with everything it started, and leaves the worktree and HEAD as they were", async () => {
    const { local, push } = repos();
    push("b.txt", "2\n");
    const pidFile = join(temp(), "pid").replaceAll("\\", "/");
    run(local, "remote", "set-url", "origin", "ssh://doan.invalid/x.git");
    const slow = { ...env, GIT_SSH_COMMAND: `sh -c 'sleep 30 & echo $! > "${pidFile}"; wait'` };
    const before = head(local), started = Date.now();
    expect(await pull(local, { env: slow, fetchTimeoutMs: 1000 })).toMatchObject({ kind: "failed", code: "timed_out", remote: "origin" });
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(head(local)).toBe(before);
    expect(run(local, "status", "--porcelain")).toBe("");
    const pid = Number(readFileSync(pidFile, "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it("reads the config again before the fast-forward, and refuses one that changed to run a program meanwhile", async () => {
    const { local, push } = repos();
    push("b.txt", "2\n");
    const before = head(local), calls: string[][] = [];
    const spy: GitSpawn = (command, args, environment) => {
      calls.push(args);
      if (args.includes("fetch")) run(local, "config", "core.sshCommand", "ssh -i k");
      return spawnGit(command, args, environment);
    };
    expect(await pull(local, { spawn: spy })).toEqual({ kind: "failed", code: "repository_config", key: "core.sshCommand" });
    expect(calls.some(args => args.includes("merge"))).toBe(false);
    expect(head(local)).toBe(before);
  });

  it("starts neither the fetch nor the fast-forward once quit aborted it, between steps too", async () => {
    const { local, push } = repos();
    push("b.txt", "2\n");
    const aborted = new AbortController(); aborted.abort();
    const calls: string[][] = [];
    const spy: GitSpawn = (command, args, environment) => { calls.push(args); return spawnGit(command, args, environment); };
    await pull(local, { spawn: spy, signal: aborted.signal });
    expect(calls).toEqual([]);
    const late = new AbortController(), after: string[][] = [];
    const abortOnFetch: GitSpawn = (command, args, environment) => { after.push(args); const started = spawnGit(command, args, environment); if (args.includes("fetch")) void started.exit.then(() => late.abort()); return started; };
    const before = head(local);
    await pull(local, { spawn: abortOnFetch, signal: late.signal });
    expect(after.some(args => args.includes("merge"))).toBe(false);
    expect(head(local)).toBe(before);
  });

  it("runs git with only the absolute PATH entries, so nothing resolves inside the repository", async () => {
    const { local } = repos();
    const seen: string[] = [];
    const spy: GitSpawn = (command, args, environment) => { seen.push(environment.PATH ?? ""); return spawnGit(command, args, environment); };
    const absolute = (process.env.PATH ?? "/usr/bin:/bin").split(delimiter).filter(entry => isAbsolute(entry)).join(delimiter);
    await pull(local, { spawn: spy, env: { ...env, PATH: ["bin", ".", "", absolute].join(delimiter) } });
    expect(seen.length).toBeGreaterThan(0);
    for (const path of seen) expect(path).toBe(absolute);
  });

  it("calls a git that cannot start missing", async () => {
    const { local } = repos();
    expect(await pull(local, { git: join(temp(), "no-git") })).toMatchObject({ kind: "failed", code: "git_missing" });
  });

  it("limits only the fetch, to two minutes", () => {
    expect(FETCH_TIMEOUT_MS).toBe(120_000);
  });
});

describe("PullRunner", () => {
  it("runs one pull per repository: a second request for the same common directory is busy until the first ends", async () => {
    const runner = new PullRunner();
    let finish!: (outcome: PullOutcome) => void;
    const first = runner.run({ common: "/repo/.git", top: "/repo" }, () => new Promise<PullOutcome>(resolve => { finish = resolve; }));
    expect(runner.pulling()).toEqual([{ common: "/repo/.git", top: "/repo" }]);
    expect(runner.run({ common: "/repo/.git", top: "/repo-release" }, () => Promise.resolve({ kind: "upToDate", upstream: "origin/main" }))).toBe("busy");
    const other = runner.run({ common: "/other/.git", top: "/other" }, () => Promise.resolve({ kind: "upToDate", upstream: "origin/main" }));
    expect(other).not.toBe("busy");
    finish({ kind: "upToDate", upstream: "origin/main" });
    expect(await first).toEqual({ kind: "upToDate", upstream: "origin/main" });
    await other;
    expect(runner.pulling()).toEqual([]);
  });

  it("tells its listener when the running set changes", async () => {
    const seen: number[] = [];
    const runner = new PullRunner(() => seen.push(runner.pulling().length));
    await runner.run({ common: "/repo/.git", top: "/repo" }, () => Promise.resolve({ kind: "upToDate", upstream: "origin/main" }));
    expect(seen).toEqual([1, 0]);
  });

  it("on quit aborts what runs and waits for it to end", async () => {
    const runner = new PullRunner();
    let aborted = false, end!: () => void;
    const ended = new Promise<void>(resolve => { end = resolve; });
    void runner.run({ common: "/repo/.git", top: "/repo" }, signal => { signal.addEventListener("abort", () => { aborted = true; setTimeout(end, 10); }); return ended.then(() => ({ kind: "upToDate", upstream: "x" }) as const); });
    await runner.quit();
    expect(aborted).toBe(true);
    expect(runner.pulling()).toEqual([]);
  });
});
