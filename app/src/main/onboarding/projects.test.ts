import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, inject, it, test, vi } from "vitest";
import type { LsTarget } from "../cli";
import { folderState, initOutcome, type FolderState } from "../folderState";
import { PROMPT_MS, withFifo } from "../fifo.fixture";
import type { ProjectInitResult } from "../shell";
import { readGitRemotes } from "./gitConfig";
import { canonicalFolder, cloneCheckout, cloneDestination, leftoverPresent, cloneProject, confirmProject, destinationState, inspectPath, inspectUrl, newFolderTarget, plannedChanges, registerClone, selectProject, separateSetupFailure, type ProjectDeps } from "./projects";

// newFolderTarget's mkdir can be intercepted to stage what happens between its lstat and mkdir; otherwise the real one.
const fsHook = vi.hoisted(() => ({ mkdir: null as null | ((path: string) => Promise<void>) }));
vi.mock("node:fs/promises", async original => {
  const real = await original<typeof import("node:fs/promises")>();
  return { ...real, mkdir: ((path: string, options?: unknown) => fsHook.mkdir && options === undefined ? fsHook.mkdir(path) : real.mkdir(path, options as never)) as typeof real.mkdir };
});
afterEach(() => { fsHook.mkdir = null; });

// Remote checks read .git/config; a git process here would run the repository's fsmonitor, hooks and filters.
vi.mock("node:child_process", () => ({ spawn: () => { throw new Error("git must not run"); }, execFile: () => { throw new Error("git must not run"); } }));

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) { try { chmodSync(dir, 0o755); } catch { /* gone */ } rmSync(dir, { recursive: true, force: true }); } });
function temp(): string { const dir = realpathSync(mkdtempSync(join(tmpdir(), "doan-projects-test-"))); dirs.push(dir); return dir; }
const root = process.getuid?.() === 0;
function repo(dir: string, options: { remote?: string; config?: string; canvases?: boolean; attributes?: string; unreadable?: boolean } = {}): string {
  mkdirSync(join(dir, ".git"), { recursive: true });
  writeFileSync(join(dir, ".git/config"), options.remote ? `[remote "origin"]\n\turl = ${options.remote}\n` : "[core]\n");
  if (options.config !== undefined) { mkdirSync(join(dir, ".doan"), { recursive: true }); writeFileSync(join(dir, ".doan/config.json"), options.config); }
  if (options.canvases) mkdirSync(join(dir, ".doan/canvases"), { recursive: true });
  if (options.attributes !== undefined) writeFileSync(join(dir, ".gitattributes"), options.attributes);
  if (options.unreadable) writeFileSync(join(dir, ".doan/unreadable"), "");
  return dir;
}

// The CLI's answers, read from the disk the way `doan ls` reads it. A `.doan/unreadable` marker stands for a failure that
// is not about the config: the CLI answers with an envelope that names no config file.
const unreadableReason = (dir: string) => `open ${dir}/.doan/canvases/sub: permission denied`;
function cliLs(target: LsTarget): FolderState {
  const read = (dir: string): FolderState | null => {
    if (!existsSync(join(dir, ".doan/config.json"))) return null;
    if (existsSync(join(dir, ".doan/unreadable"))) return { kind: "cliError", reason: unreadableReason(dir), code: "internal_error" };
    try { JSON.parse(readFileSync(join(dir, ".doan/config.json"), "utf8")); return { kind: "list", root: dir, scope: [], canvases: [] }; }
    catch { return { kind: "error", message: "Cannot read config", config: join(dir, ".doan/config.json") }; }
  };
  if ("repo" in target) return existsSync(target.repo) ? read(target.repo) ?? { kind: "uninitialized" } : { kind: "cliError", reason: "missing" };
  for (let dir = target.cwd; ; dir = dirname(dir)) { const found = read(dir); if (found) return found; if (dir === "/") return { kind: "uninitialized" }; }
}
function deps(registered: string[] = [], init: (root: string) => ProjectInitResult = r => { mkdirSync(join(r, ".doan/canvases"), { recursive: true }); writeFileSync(join(r, ".doan/config.json"), "{\"v\":1}\n"); return { kind: "success" }; }) {
  const d = {
    ls: vi.fn(async (target: LsTarget) => cliLs(target)),
    registered: () => registered,
    savedRoots: () => registered,
    add: vi.fn(async (path: string): Promise<string | null> => { if (!registered.includes(path)) registered.push(path); return path; }),
    initialize: vi.fn(async (r: string) => init(r)),
    remotes: vi.fn((r: string) => readGitRemotes(r, temp())),
    keepsLocal: vi.fn((_path: string) => false),
    saveRoot: vi.fn(async (path: string, _worktreeRoot?: string): Promise<string | null> => { if (!registered.includes(path)) registered.push(path); return path; }),
    home: () => "/Users/nobody-here",
  } satisfies ProjectDeps;
  return { deps: d, registered };
}

describe("planned changes", () => {
  it("name what doan init would create and nothing it would leave alone", async () => {
    const bare = temp();
    expect(await plannedChanges(bare, { kind: "uninitialized" })).toEqual([".doan/canvases/", ".doan/config.json", ".gitattributes"]);
    const partly = repo(temp(), { canvases: true, attributes: "*.png binary\r\n.doan/** linguist-documentation\r\n" });
    expect(await plannedChanges(partly, { kind: "uninitialized" })).toEqual([".doan/config.json"]);
    expect(await plannedChanges(partly, { kind: "list", root: partly, scope: [], canvases: [] })).toEqual([]);
  });

  it("list .gitattributes until the one attribute line is there; an old union line alone is not it", async () => {
    const unionOnly = repo(temp(), { canvases: true, attributes: "*.png binary\r\n.doan/comments/*.jsonl merge=union\r\n" });
    expect(await plannedChanges(unionOnly, { kind: "uninitialized" })).toEqual([".doan/config.json", ".gitattributes"]);
    const linguistOnly = repo(temp(), { canvases: true, attributes: "*.png binary\r\n.doan/** linguist-documentation\r\n" });
    expect(await plannedChanges(linguistOnly, { kind: "uninitialized" })).toEqual([".doan/config.json"]);
    const linguistLf = repo(temp(), { canvases: true, attributes: ".doan/** linguist-documentation\n" });
    expect(await plannedChanges(linguistLf, { kind: "uninitialized" })).toEqual([".doan/config.json"]);
    const both = repo(temp(), { canvases: true, attributes: ".doan/comments/*.jsonl merge=union\r\n.doan/** linguist-documentation\r\n" });
    expect(await plannedChanges(both, { kind: "uninitialized" })).toEqual([".doan/config.json"]);
    const neither = repo(temp(), { canvases: true, attributes: "*.png binary\n" });
    expect(await plannedChanges(neither, { kind: "uninitialized" })).toEqual([".doan/config.json", ".gitattributes"]);
    const setUp = repo(temp(), { canvases: true, config: "{\"v\":1}", attributes: ".doan/comments/*.jsonl merge=union\n" });
    expect(await plannedChanges(setUp, { kind: "list", root: setUp, scope: [], canvases: [] })).toEqual([]);
  });

  // A repository can hold a FIFO or a huge file at .gitattributes; neither may hold a libuv thread or load whole.
  it("read a FIFO or oversized .gitattributes as unreadable, listing it, without blocking", async () => {
    const fifo = repo(temp(), { canvases: true });
    const read = await withFifo(join(fifo, ".gitattributes"), () => plannedChanges(fifo, { kind: "uninitialized" }));
    expect(read.value).toEqual([".doan/config.json", ".gitattributes"]);
    expect(read.ms).toBeLessThan(PROMPT_MS);
    const big = repo(temp(), { canvases: true, attributes: ".doan/** linguist-documentation\n" });
    truncateSync(join(big, ".gitattributes"), 2 * 1024 * 1024);
    expect(await plannedChanges(big, { kind: "uninitialized" })).toEqual([".doan/config.json", ".gitattributes"]);
  });
  // The form promises the .gitattributes change doan init will make, so it reads the lines init adds, not its own idea.
  it("list .gitattributes exactly when doan init would add one of its lines", async () => {
    const source = readFileSync(new URL("../../../../cli/internal/cli/storage.go", import.meta.url), "utf8");
    const list = /func missingAttributes[\s\S]*?range \[\]string\{([^}]*)\}/.exec(source)?.[1] ?? "";
    const lines = [...list.matchAll(/"((?:\\.|[^"\\])*)"/g)].map(m => JSON.parse(`"${m[1]}"`) as string);
    expect(lines.length).toBeGreaterThan(0);
    const all = repo(temp(), { canvases: true, attributes: `*.png binary\n${lines.join("\n")}\n` });
    expect(await plannedChanges(all, { kind: "uninitialized" })).toEqual([".doan/config.json"]);
    for (const line of lines) {
      const without = repo(temp(), { canvases: true, attributes: `*.png binary\n${lines.filter(other => other !== line).join("\n")}\n` });
      expect(await plannedChanges(without, { kind: "uninitialized" }), line).toEqual([".doan/config.json", ".gitattributes"]);
    }
  });
});

// PRODUCT §5 item 0 'Doan files': the plan follows the mode. Kept out of Git, setup adds the exclude entry (by its
// fixed label) instead of the .gitattributes lines; a folder whose project already keeps them out of Git plans neither.
describe("planned changes by storage mode", () => {
  it("name the exclude entry instead of .gitattributes for local, and neither for a project already local", async () => {
    const bare = temp();
    expect(await plannedChanges(bare, { kind: "uninitialized" }, "repo")).toEqual([".doan/canvases/", ".doan/config.json", ".gitattributes"]);
    expect(await plannedChanges(bare, { kind: "uninitialized" }, "local")).toEqual([".doan/canvases/", ".doan/config.json", ".git/info/exclude"]);
    expect(await plannedChanges(bare, { kind: "uninitialized" }, "kept")).toEqual([".doan/canvases/", ".doan/config.json"]);
    const partly = repo(temp(), { canvases: true });
    expect(await plannedChanges(partly, { kind: "uninitialized" }, "local")).toEqual([".doan/config.json", ".git/info/exclude"]);
    expect(await plannedChanges(partly, { kind: "list", root: partly, scope: [], canvases: [] }, "local")).toEqual([]);
  });

  // A folder in no Git repository (ls's storageReason not_git) needs a new one to keep the files out of Git, so the
  // plan names .git/ beside the exclude entry; Include in Git and a project already kept out of Git need none.
  it("name the new repository for local outside Git, and never in the home folder or above it", async () => {
    const bare = temp();
    const outside: FolderState = { kind: "uninitialized", notGit: true };
    expect(await plannedChanges(bare, outside, "local")).toEqual([".doan/canvases/", ".doan/config.json", ".git/", ".git/info/exclude"]);
    expect(await plannedChanges(bare, outside, "repo")).toEqual([".doan/canvases/", ".doan/config.json", ".gitattributes"]);
    expect(await plannedChanges(bare, outside, "kept")).toEqual([".doan/canvases/", ".doan/config.json"]);
    for (const home of [bare, join(bare, "ada")]) expect(await plannedChanges(bare, outside, "local", home), home).toEqual([".doan/canvases/", ".doan/config.json", ".git/info/exclude"]);
    expect(await plannedChanges(bare, outside, "local", dirname(bare) + "x")).toContain(".git/");
  });

  it("inspection of a folder outside Git plans the new repository for local", async () => {
    const bare = temp();
    const d = deps();
    d.deps.ls.mockImplementation(async target => { const state = cliLs(target); return state.kind === "uninitialized" ? { kind: "uninitialized", notGit: true } : state; });
    expect(await inspectPath(bare, d.deps, null, "local")).toEqual({ ok: true, candidates: [{ path: bare, changes: [".doan/canvases/", ".doan/config.json", ".git/", ".git/info/exclude"], storage: "local" }] });
    expect(await inspectPath(bare, d.deps, null, "repo")).toEqual({ ok: true, candidates: [{ path: bare, changes: [".doan/canvases/", ".doan/config.json", ".gitattributes"] }] });
    const home = deps();
    home.deps.ls.mockImplementation(d.deps.ls);
    const homeDeps = { ...home.deps, home: () => bare };
    expect(await inspectPath(bare, homeDeps, null, "local")).toEqual({ ok: true, candidates: [{ path: bare, changes: [".doan/canvases/", ".doan/config.json", ".git/info/exclude"], storage: "local" }] });
  });

  it("inspection plans for the requested mode unless the folder's project already decided it", async () => {
    const fresh = repo(temp());
    expect(await inspectPath(fresh, deps().deps, null, "local")).toEqual({ ok: true, candidates: [{ path: fresh, changes: [".doan/canvases/", ".doan/config.json", ".git/info/exclude"], storage: "local" }] });
    expect(await inspectPath(fresh, deps().deps, null, "repo")).toEqual({ ok: true, candidates: [{ path: fresh, changes: [".doan/canvases/", ".doan/config.json", ".gitattributes"] }] });
    const kept = deps();
    kept.deps.keepsLocal.mockImplementation(path => path === fresh);
    for (const storage of ["repo", "local"] as const) {
      expect(await inspectPath(fresh, kept.deps, null, storage)).toEqual({ ok: true, candidates: [{ path: fresh, changes: [".doan/canvases/", ".doan/config.json"], storage: "local" }] });
    }
  });

  it("shows a set-up folder kept out of Git as local, whatever was requested", async () => {
    const ready = repo(temp(), { config: "{}" });
    const d = deps();
    d.deps.ls.mockImplementation(async target => { const state = cliLs(target); return state.kind === "list" ? { ...state, storage: "local" } : state; });
    expect(await inspectPath(ready, d.deps, null, "repo")).toEqual({ ok: true, candidates: [{ path: ready, changes: [], storage: "local" }] });
    const parent = temp();
    const child = repo(join(parent, "a"), { config: "{}" });
    expect(await inspectPath(parent, d.deps, null, "repo")).toEqual({ ok: true, candidates: [{ path: child, changes: [], storage: "local" }] });
    expect(await inspectUrl({ owner: "acme", repository: "studio" }, { ...d.deps, registered: () => [repo(temp(), { remote: "https://github.com/acme/studio", config: "{}" })] }, "repo"))
      .toEqual([expect.objectContaining({ changes: [], storage: "local" })]);
  });
});

describe("inspectPath", () => {
  it("answers the repo of a picked folder, set up or not", async () => {
    const ready = repo(temp(), { config: "{\"v\":1}" });
    mkdirSync(join(ready, "src"));
    expect(await inspectPath(join(ready, "src"), deps().deps)).toEqual({ ok: true, candidates: [{ path: ready, changes: [] }] });
    const fresh = repo(temp());
    expect(await inspectPath(fresh, deps().deps)).toEqual({ ok: true, candidates: [{ path: fresh, changes: [".doan/canvases/", ".doan/config.json", ".gitattributes"] }] });
  });

  it("offers the repos inside a parent folder and never the parent itself", async () => {
    const parent = temp();
    const a = repo(join(parent, "a"), { config: "{}" }), b = repo(join(parent, "b"));
    mkdirSync(join(parent, "notes"));
    const result = await inspectPath(parent, deps().deps);
    expect(result).toEqual({ ok: true, candidates: [{ path: a, changes: [] }, { path: b, changes: [".doan/canvases/", ".doan/config.json", ".gitattributes"] }] });
  });

  it("offers a plain folder itself, to be set up only on request", async () => {
    const plain = temp();
    expect(await inspectPath(plain, deps().deps)).toEqual({ ok: true, candidates: [{ path: plain, changes: [".doan/canvases/", ".doan/config.json", ".gitattributes"] }] });
  });

  it("keeps a broken config as a candidate with nothing planned over it", async () => {
    const broken = repo(temp(), { config: "{broken" });
    expect(await inspectPath(broken, deps().deps)).toEqual({ ok: true, candidates: [{ path: broken, changes: [] }] });
  });

  // `ls --repo` answered with an envelope, so Go read the folder as a root: it is offered as it is, nothing planned.
  it("keeps a configured folder the CLI cannot finish reading as a candidate with nothing planned", async () => {
    const unreadable = repo(temp(), { config: "{\"v\":1}", unreadable: true });
    expect(await inspectPath(unreadable, deps().deps)).toEqual({ ok: true, candidates: [{ path: unreadable, changes: [] }] });
    const parent = temp();
    const inside = repo(join(parent, "a"), { config: "{\"v\":1}", unreadable: true });
    expect(await inspectPath(parent, deps().deps)).toEqual({ ok: true, candidates: [{ path: inside, changes: [] }] });
  });

  // No proper answer says nothing about the folder, so it is no candidate.
  it("offers no candidate the CLI gave no answer for", async () => {
    const parent = temp();
    const a = repo(join(parent, "a"), { config: "{}" }), b = repo(join(parent, "b"), { config: "{}" });
    const d = deps();
    d.deps.ls.mockImplementation(async (target: LsTarget) => "repo" in target && target.repo === a ? { kind: "cliError", reason: "spawn doan ENOENT" } : cliLs(target));
    expect(await inspectPath(parent, d.deps)).toEqual({ ok: true, candidates: [{ path: b, changes: [] }] });
  });

  test.skipIf(root)("does not guess about a folder it cannot read", async () => {
    const parent = temp();
    chmodSync(parent, 0o000);
    expect(await inspectPath(parent, deps().deps)).toEqual({ ok: false, code: "project_unavailable" });
  });
});

describe("inspectPath for a GitHub URL", () => {
  const studio = { owner: "acme", repository: "studio" };

  it("offers a folder whose configured remote names the repository", async () => {
    const match = repo(temp(), { remote: "git@github.com:Acme/studio.git", config: "{}" });
    expect(await inspectPath(match, deps().deps, studio)).toEqual({ ok: true, candidates: [{ path: match, changes: [] }] });
  });

  it("refuses a folder of another repository or with no repository at all", async () => {
    const other = repo(temp(), { remote: "https://github.com/acme/other" });
    expect(await inspectPath(other, deps().deps, studio)).toEqual({ ok: false, code: "remote_mismatch" });
    expect(await inspectPath(temp(), deps().deps, studio)).toEqual({ ok: false, code: "remote_mismatch" });
  });

  it("keeps only the repos inside a parent folder that may be this one", async () => {
    const parent = temp();
    const match = repo(join(parent, "a"), { remote: "https://github.com/acme/studio.git" });
    repo(join(parent, "b"), { remote: "https://github.com/acme/other.git" });
    expect(await inspectPath(parent, deps().deps, studio)).toEqual({ ok: true, candidates: [{ path: match, changes: [".doan/canvases/", ".doan/config.json", ".gitattributes"] }] });
  });

  test.skipIf(root)("does not call a config it cannot read a mismatch", async () => {
    const locked = repo(temp(), { remote: "https://github.com/acme/other.git", config: "{}" });
    chmodSync(join(locked, ".git/config"), 0o000);
    try {
      expect(await inspectPath(locked, deps().deps, studio)).toEqual({ ok: true, candidates: [{ path: locked, changes: [] }] });
    } finally { chmodSync(join(locked, ".git/config"), 0o644); }
  });
});

describe("inspectUrl", () => {
  it("keeps a registered checkout the CLI cannot finish reading, and drops one it gave no answer for", async () => {
    const unreadable = repo(temp(), { remote: "git@github.com:acme/studio.git", config: "{}", unreadable: true });
    const silent = repo(temp(), { remote: "git@github.com:acme/studio.git", config: "{}" });
    const d = deps([unreadable, silent]);
    d.deps.ls.mockImplementation(async (target: LsTarget) => "repo" in target && target.repo === silent ? { kind: "cliError", reason: "spawn doan ENOENT" } : cliLs(target));
    expect(await inspectUrl({ owner: "acme", repository: "studio" }, d.deps)).toEqual([{ path: unreadable, changes: [] }]);
  });

  it("finds registered checkouts by their configured remotes, without running git", async () => {
    const https = repo(temp(), { remote: "https://x-token@github.com/Acme/Studio.git", config: "{}" });
    const ssh = repo(temp(), { remote: "git@github.com:acme/studio" });
    const other = repo(temp(), { remote: "git@github.com:acme/other.git" });
    const gone = join(temp(), "gone");
    const d = deps([https, ssh, other, gone]);
    expect(await inspectUrl({ owner: "acme", repository: "studio" }, d.deps)).toEqual([
      { path: https, changes: [] }, { path: ssh, changes: [".doan/canvases/", ".doan/config.json", ".gitattributes"] },
    ]);
  });
});

describe("selectProject", () => {
  it("registers at selection and initializes only on request", async () => {
    const fresh = repo(temp());
    const d = deps();
    expect(await selectProject(fresh, true, null, d.deps)).toEqual({ ok: true, root: fresh });
    expect(d.deps.add).toHaveBeenCalledWith(fresh);
    expect(d.deps.initialize).toHaveBeenCalledWith(fresh, null, false);
    expect(d.registered).toEqual([fresh]);
    const other = repo(temp());
    const without = deps();
    expect(await selectProject(other, false, null, without.deps)).toEqual({ ok: false, code: "project_unavailable" });
    expect(without.deps.initialize).not.toHaveBeenCalled();
  });

  it("does not register a set-up project twice", async () => {
    const ready = repo(temp(), { config: "{}" });
    const d = deps([ready]);
    expect(await selectProject(ready, false, null, d.deps)).toEqual({ ok: true, root: ready });
    expect(d.registered).toEqual([ready]);
  });

  it("never writes over a broken config", async () => {
    const broken = repo(temp(), { config: "{broken" });
    const d = deps();
    expect(await selectProject(broken, true, null, d.deps)).toEqual({ ok: false, code: "config_invalid" });
    expect(d.deps.initialize).not.toHaveBeenCalled();
    expect(readFileSync(join(broken, ".doan/config.json"), "utf8")).toBe("{broken");
  });

  // The CLI's message goes in detail (window only); the code's fixed message stays for the socket.
  it("fails a folder the CLI cannot finish reading as project_unreadable with the CLI's message, never setting it up", async () => {
    const unreadable = repo(temp(), { config: "{\"v\":1}", unreadable: true });
    const d = deps();
    expect(await selectProject(unreadable, true, null, d.deps)).toEqual({ ok: false, code: "project_unreadable", detail: unreadableReason(unreadable) });
    expect(d.deps.initialize).not.toHaveBeenCalled();
    expect(d.registered).toEqual([unreadable]);
  });

  it("fails as project_unavailable when the CLI gave no answer", async () => {
    const ready = repo(temp(), { config: "{}" });
    const d = deps();
    d.deps.ls.mockResolvedValue({ kind: "cliError", reason: "The doan command didn’t answer within 10 seconds." });
    expect(await selectProject(ready, true, null, d.deps)).toEqual({ ok: false, code: "project_unavailable" });
    expect(d.deps.initialize).not.toHaveBeenCalled();
  });

  it("refuses a folder that disappeared or now belongs to another repository", async () => {
    const gone = repo(temp());
    rmSync(gone, { recursive: true });
    expect(await selectProject(gone, true, null, deps().deps)).toEqual({ ok: false, code: "project_unavailable" });
    const moved = repo(temp(), { remote: "git@github.com:acme/other.git" });
    const d = deps();
    expect(await selectProject(moved, true, { owner: "acme", repository: "studio" }, d.deps)).toEqual({ ok: false, code: "remote_mismatch" });
    expect(d.deps.add).not.toHaveBeenCalled();
  });

  it("reports a failed setup and a store that took nothing", async () => {
    const fresh = repo(temp());
    expect(await selectProject(fresh, true, null, deps([], () => ({ kind: "error", code: "internal_error", message: "m", guidance: "g" })).deps)).toEqual({ ok: false, code: "init_failed" });
    const d = deps();
    d.deps.add.mockResolvedValueOnce(null);
    expect(await selectProject(repo(temp()), true, null, d.deps)).toEqual({ ok: false, code: "project_unavailable" });
  });

  // The init flag comes from the plan; a refused setup is told apart by the CLI's literal codes (ARCHITECTURE §12
  // 'Storage').
  it("sets up out of Git when asked and names a refused setup by its code", async () => {
    const fresh = repo(temp());
    const d = deps();
    expect(await selectProject(fresh, true, null, d.deps, "local")).toEqual({ ok: true, root: fresh });
    expect(d.deps.initialize).toHaveBeenCalledWith(fresh, "local", false);
    const refused = (code: string) => deps([], () => ({ kind: "error", code, message: "m", guidance: "g" })).deps;
    expect(await selectProject(repo(temp()), true, null, refused("local_not_git"), "local")).toEqual({ ok: false, code: "local_not_git" });
    expect(await selectProject(repo(temp()), true, null, refused("local_exclude_failed"), "local")).toEqual({ ok: false, code: "local_exclude_failed" });
    // A project already out of Git runs plain init, which can still fail on the exclude file.
    expect(await selectProject(repo(temp()), true, null, refused("local_exclude_failed"), null)).toEqual({ ok: false, code: "local_exclude_failed" });
    expect(await selectProject(repo(temp()), true, null, refused("usage_error"), "local")).toEqual({ ok: false, code: "init_failed" });
    expect(await selectProject(repo(temp()), true, null, refused("internal_error"), "local")).toEqual({ ok: false, code: "init_failed" });
    const cloned = repo(temp());
    const c = deps();
    expect(await registerClone(cloned, c.deps, "local")).toEqual({ ok: true, root: cloned });
    expect(c.deps.initialize).toHaveBeenCalledWith(cloned, "local", false);
  });

  // The consent to the shown .git/ reaches init as --git-init. A failed git init is init_failed, git_missing stays, and a .git
  // Doan could not remove is cleanup_failed; in the home folder the refusal says Doan creates no repository there.
  it("creates the repository only with the consent, and names a failed creation by the socket's codes", async () => {
    const fresh = temp();
    const d = deps();
    expect(await selectProject(fresh, true, null, d.deps, "local", true)).toEqual({ ok: true, root: fresh });
    expect(d.deps.initialize).toHaveBeenCalledWith(fresh, "local", true);
    const refused = (code: string, home = "/Users/nobody-here") => ({ ...deps([], () => ({ kind: "error", code, message: "m", guidance: "g" })).deps, home: () => home });
    expect(await selectProject(temp(), true, null, refused("git_init_failed"), "local", true)).toEqual({ ok: false, code: "init_failed" });
    expect(await selectProject(temp(), true, null, refused("git_missing"), "local", true)).toEqual({ ok: false, code: "git_missing" });
    const left = temp();
    expect(await selectProject(left, true, null, refused("cleanup_failed"), "local", true)).toEqual({ ok: false, code: "cleanup_failed",
      message: `Setup failed, and Doan couldn’t remove the Git repository it created at ${left}/.git. Remove it or keep it, then try again.` });
    const home = temp();
    expect(await selectProject(home, true, null, refused("local_not_git", home), "local")).toEqual({ ok: false, code: "local_not_git",
      message: "Doan doesn’t create a Git repository in your home folder. Choose Include in Git, or choose a folder inside it." });
    expect(await selectProject(temp(), true, null, refused("local_not_git", home), "local")).toEqual({ ok: false, code: "local_not_git" });
  });

  // The Set Up dialog shows the same refusal as a message and its guidance.
  it("words a leftover .git and a home folder refusal as the Set Up dialog does", async () => {
    for (const code of ["cleanup_failed", "local_not_git"]) {
      const folder = temp();
      const d = { ...deps([], () => ({ kind: "error", code, message: "m", guidance: "g" })).deps, home: () => folder };
      const dialog = initOutcome({ exitCode: 2, timedOut: false, stderr: "", stdout: JSON.stringify({ v: 1, ok: false, error: { code, message: "m", nextSteps: [] } }) }, { folder, home: folder });
      if (dialog.kind !== "error") throw new Error(dialog.kind);
      expect(await selectProject(folder, true, null, d, "local", true), code).toEqual({ ok: false, code, message: `${dialog.message} ${dialog.guidance}` });
    }
  });

  it("keeps the committed config of a clone when local storage was selected", async () => {
    const cloned = repo(temp(), { config: '{"v":1}' });
    const d = deps();
    expect(await registerClone(cloned, d.deps, "local")).toMatchObject({ ok: true, root: cloned });
    expect(readFileSync(join(cloned, ".doan/config.json"), "utf8")).toBe('{"v":1}');
    expect(existsSync(join(cloned, ".git/info/exclude"))).toBe(false);
    expect(d.deps.initialize).not.toHaveBeenCalled();
  });

  it("never changes the mode of a clone kept in Git, nor of a folder selected as it is", async () => {
    const d = deps([]);
    expect(await registerClone(repo(temp(), { config: "{}" }), d.deps, null)).toMatchObject({ ok: true });
    const ready = repo(temp(), { config: "{}" });
    expect(await selectProject(ready, false, null, d.deps, "local")).toEqual({ ok: true, root: ready });
    const kept = deps([]);
    kept.deps.ls.mockImplementation(async target => { const state = cliLs(target); return state.kind === "list" ? { ...state, storage: "local" } : state; });
    expect(await registerClone(repo(temp(), { config: "{}" }), kept.deps, "local")).toMatchObject({ ok: true });
  });

  it("sets up a new clone the same way", async () => {
    const cloned = repo(temp());
    const d = deps();
    expect(await registerClone(cloned, d.deps)).toEqual({ ok: true, root: cloned });
    expect(d.deps.initialize).toHaveBeenCalledWith(cloned, null, false);
  });
});

describe("confirmProject", () => {
  it("only reads: a set-up, registered root at its canonical path", async () => {
    const ready = repo(temp(), { config: "{}" });
    const d = deps([ready]);
    expect(await confirmProject(ready, d.deps)).toEqual({ ok: true, root: ready });
    expect(await confirmProject(ready, deps([]).deps)).toEqual({ ok: false, code: "project_unavailable" });
    expect(d.deps.add).not.toHaveBeenCalled();
    expect(d.deps.initialize).not.toHaveBeenCalled();
  });

  it("tells a broken config, a folder the CLI cannot finish reading and no answer apart", async () => {
    const broken = repo(temp(), { config: "{broken" });
    expect(await confirmProject(broken, deps([broken]).deps)).toEqual({ ok: false, code: "config_invalid" });
    const unreadable = repo(temp(), { config: "{}", unreadable: true });
    expect(await confirmProject(unreadable, deps([unreadable]).deps)).toEqual({ ok: false, code: "project_unreadable", detail: unreadableReason(unreadable) });
    const ready = repo(temp(), { config: "{}" });
    const silent = deps([ready]);
    silent.deps.ls.mockResolvedValue({ kind: "cliError", reason: "spawn doan ENOENT" });
    expect(await confirmProject(ready, silent.deps)).toEqual({ ok: false, code: "project_unavailable" });
  });
});

describe("paths", () => {
  it("canonicalize folders and judge a clone destination", async () => {
    const dir = temp();
    expect(await canonicalFolder(join(dir, ".", "")) ).toBe(dir);
    expect(await canonicalFolder(join(dir, "missing"))).toBeNull();
    expect(await destinationState(join(dir, "new"))).toBe("absent");
    expect(await destinationState(dir)).toBe("exists");
    expect(await destinationState(join(dir, "missing", "new"))).toBe("no_parent");
  });
});

describe("inspectUrl checkouts", () => {
  it("matches a project below its checkout's top by the checkout's remotes and names the checkout; a project at its top names none", async () => {
    const checkout = repo(temp(), { remote: "git@github.com:acme/platform.git" });
    const b2e = join(checkout, "apps/b2e");
    mkdirSync(join(b2e, ".doan"), { recursive: true });
    writeFileSync(join(b2e, ".doan/config.json"), "{}");
    const top = repo(temp(), { remote: "https://github.com/acme/platform", config: "{}" });
    const d = deps([b2e, top]);
    expect(await inspectUrl({ owner: "acme", repository: "platform" }, d.deps)).toEqual([
      { path: b2e, changes: [], worktreeRoot: checkout }, { path: top, changes: [] },
    ]);
  });

  it("selects a URL candidate below its checkout's top, checking the checkout's remotes as the inspection did", async () => {
    const checkout = repo(temp(), { remote: "git@github.com:acme/platform.git" });
    const b2e = join(checkout, "apps/b2e");
    mkdirSync(join(b2e, ".doan"), { recursive: true });
    writeFileSync(join(b2e, ".doan/config.json"), "{}");
    const d = deps([b2e]);
    const repository = { owner: "acme", repository: "platform" };
    expect(await inspectUrl(repository, d.deps)).toMatchObject([{ path: b2e }]);
    expect(await selectProject(b2e, false, repository, d.deps)).toEqual({ ok: true, root: b2e });
    expect(await selectProject(b2e, false, { owner: "acme", repository: "other" }, d.deps)).toMatchObject({ ok: false, code: "remote_mismatch" });
  });
});

describe("cloneCheckout", () => {
  const ok = { git: "/usr/bin/git", env: { PATH: "/usr/bin" } };
  it("only downloads: answers the published checkout and registers or sets up nothing", async () => {
    const destination = repo(temp());
    const d = deps();
    const commit = vi.fn(() => true);
    const run = vi.fn(async (request: { commit?: () => boolean }) => { expect(request.commit).toBe(commit); return { kind: "cloned" as const, destination }; });
    expect(await cloneCheckout("u", destination, new AbortController().signal, { git: async () => ok, run }, commit)).toEqual({ ok: true, path: destination });
    expect(d.registered).toEqual([]);
    expect(d.deps.initialize).not.toHaveBeenCalled();
    expect(d.deps.ls).not.toHaveBeenCalled();
  });
  it("hands the clone the aside directory its cleanup moves trees into", async () => {
    const run = vi.fn(async (request: { aside?: string }) => { expect(request.aside).toBe("/u/agent-auth/tmp"); return { kind: "cancelled" as const }; });
    await cloneCheckout("u", "/tmp/z", new AbortController().signal, { git: async () => ok, run, aside: "/u/agent-auth/tmp" });
    expect(run).toHaveBeenCalledOnce();
  });
  it("passes missing git, failures, leftovers and cancels through", async () => {
    const signal = new AbortController().signal;
    const run = vi.fn();
    expect(await cloneCheckout("u", "/tmp/x", signal, { git: async () => null, run })).toEqual({ ok: false, code: "git_missing" });
    expect(run).not.toHaveBeenCalled();
    expect(await cloneCheckout("u", "/tmp/y", signal, { git: async () => ok, run: async () => ({ kind: "failed", code: "repository_unreachable" }) })).toEqual({ ok: false, code: "repository_unreachable" });
    expect(await cloneCheckout("u", "/tmp/y", signal, { git: async () => ok, run: async () => ({ kind: "cancelled" }) })).toEqual({ ok: false, cancelled: true });
    expect(await cloneCheckout("u", "/tmp/y", signal, { git: async () => ok, run: async () => ({ kind: "failed", code: "cleanup_failed", leftovers: ["/tmp/.y.doan-clone-1"] }) })).toEqual({ ok: false, code: "cleanup_failed", leftovers: ["/tmp/.y.doan-clone-1"] });
  });
});

describe("cloneProject", () => {
  const ok = { git: "/usr/bin/git", env: { PATH: "/usr/bin" } };
  it("reports missing git without trying to clone", async () => {
    const run = vi.fn();
    expect(await cloneProject("https://github.com/acme/studio", "/tmp/x", new AbortController().signal, { ...deps().deps, git: async () => null, run })).toEqual({ ok: false, code: "git_missing" });
    expect(run).not.toHaveBeenCalled();
  });
  it("registers and sets up a finished clone, and passes failures and cancels through", async () => {
    const destination = repo(temp());
    const d = deps();
    expect(await cloneProject("u", destination, new AbortController().signal, { ...d.deps, git: async () => ok, run: async () => ({ kind: "cloned", destination }) })).toEqual({ ok: true, root: destination });
    expect(d.registered).toEqual([destination]);
    expect(d.deps.initialize).toHaveBeenCalledWith(destination, null, false);
    expect(await cloneProject("u", "/tmp/y", new AbortController().signal, { ...deps().deps, git: async () => ok, run: async () => ({ kind: "failed", code: "repository_unreachable" }) })).toEqual({ ok: false, code: "repository_unreachable" });
    expect(await cloneProject("u", "/tmp/y", new AbortController().signal, { ...deps().deps, git: async () => ok, run: async () => ({ kind: "cancelled" }) })).toEqual({ ok: false, cancelled: true });
    expect(await cloneProject("u", "/tmp/y", new AbortController().signal, { ...deps().deps, git: async () => ok, run: async () => ({ kind: "failed", code: "cleanup_failed", leftovers: ["/tmp/.y.doan-clone-1"] }) })).toEqual({ ok: false, code: "cleanup_failed", leftovers: ["/tmp/.y.doan-clone-1"] });
  });

  it("sets up the inspected Doan folder only after a separate clone succeeds", async () => {
    const destination = repo(temp()), root = temp(), d = deps();
    const setupSeparate = vi.fn(async () => ({ ok: true as const, root }));
    const options = { ...d.deps, git: async () => ok, setupSeparate };
    const signal = new AbortController().signal;
    await cloneProject("u", destination, signal, { ...options, run: async () => ({ kind: "cancelled" }) });
    expect(setupSeparate).not.toHaveBeenCalled();
    expect(await cloneProject("u", destination, signal, { ...options, run: async () => ({ kind: "cloned", destination }) })).toEqual({ ok: true, root });
    expect(setupSeparate).toHaveBeenCalledOnce();
    expect(d.registered).toEqual([]);
    expect(d.deps.initialize).not.toHaveBeenCalled();
  });

  it("hands the commit to the clone and registers only what it published", async () => {
    const destination = repo(temp());
    const d = deps();
    const commit = vi.fn(() => true);
    const run = vi.fn(async (request: { commit?: () => boolean }) => { expect(request.commit).toBe(commit); return { kind: "cloned" as const, destination }; });
    expect(await cloneProject("u", destination, new AbortController().signal, { ...d.deps, git: async () => ok, run }, commit)).toEqual({ ok: true, root: destination });
  });
});

describe("cloneDestination", () => {
  it("refuses a destination that would land inside a set-up project", async () => {
    const ready = repo(temp(), { config: "{}" });
    expect(await cloneDestination(join(ready, "vendor"), deps().deps)).toEqual({ state: "inside_project" });
    const parent = temp();
    expect(await cloneDestination(join(parent, "studio"), deps().deps)).toEqual({ state: "absent", path: join(parent, "studio") });
    expect(await cloneDestination(ready, deps().deps)).toEqual({ state: "exists" });
  });

  it("names the destination by its canonical parent, so a symlinked parent registers the clone it made", async () => {
    const real = temp(), alias = join(temp(), "alias");
    symlinkSync(real, alias);
    expect(await cloneDestination(join(alias, "studio"), deps().deps)).toEqual({ state: "absent", path: join(real, "studio") });
    const cloned = repo(join(real, "studio"));
    const d = deps();
    expect(await registerClone(join(real, "studio"), d.deps)).toEqual({ ok: true, root: cloned });
  });

  it("still refuses a clone that registration read as another project", async () => {
    const parent = repo(temp(), { config: "{}" });
    const cloned = repo(join(parent, "inner"));
    const d = deps();
    d.deps.add.mockResolvedValueOnce(parent);
    expect(await registerClone(cloned, d.deps)).toEqual({ ok: false, code: "project_unavailable" });
  });
});

describe("leftoverPresent", () => {
  it("counts a leftover gone only when it is confirmed absent", async () => {
    const parent = temp(), left = join(parent, ".studio.doan-clone-x");
    expect(await leftoverPresent(left)).toBe(false);
    mkdirSync(left);
    expect(await leftoverPresent(left)).toBe(true);
  });
  test.skipIf(root)("keeps a leftover it cannot look at", async () => {
    const parent = temp(), left = join(parent, ".studio.doan-clone-x");
    mkdirSync(left);
    chmodSync(parent, 0o000);
    expect(await leftoverPresent(left)).toBe(true);
  });
});

// New folder: the save panel's path, judged before anything is made (inside a set-up project, then an existing name,
// then a folder that cannot be made); a non-recursive mkdir never replaces or nests anything.
describe("newFolderTarget", () => {
  const isDir = (path: string) => { try { return readdirSync(path) !== null; } catch { return false; } };
  it("creates the empty folder at the chosen path and answers its real path", async () => {
    const real = temp(), alias = join(temp(), "alias");
    symlinkSync(real, alias);
    expect(await newFolderTarget(join(real, "landing-page"), deps().deps)).toEqual({ kind: "created", path: join(real, "landing-page") });
    expect(readdirSync(join(real, "landing-page"))).toEqual([]);
    // A location reached through a link is named by its real path, which is how the folder is checked and registered.
    expect(await newFolderTarget(join(alias, "studio"), deps().deps)).toEqual({ kind: "created", path: join(real, "studio") });
    expect(isDir(join(real, "studio"))).toBe(true);
  });

  it("never replaces an existing folder, file or broken link of that name", async () => {
    const parent = temp();
    mkdirSync(join(parent, "landing-page"));
    writeFileSync(join(parent, "landing-page/index.html"), "kept");
    expect(await newFolderTarget(join(parent, "landing-page"), deps().deps)).toEqual({ kind: "exists", path: join(parent, "landing-page"), directory: true });
    expect(readFileSync(join(parent, "landing-page/index.html"), "utf8")).toBe("kept");
    writeFileSync(join(parent, "notes"), "a file");
    expect(await newFolderTarget(join(parent, "notes"), deps().deps)).toEqual({ kind: "exists", path: join(parent, "notes"), directory: false });
    expect(readFileSync(join(parent, "notes"), "utf8")).toBe("a file");
    symlinkSync(join(parent, "missing-target"), join(parent, "dangling"));
    expect(await newFolderTarget(join(parent, "dangling"), deps().deps)).toEqual({ kind: "exists", path: join(parent, "dangling"), directory: false });
    expect(existsSync(join(parent, "missing-target"))).toBe(false);
  });

  it("reads a name that differs only in case as the existing folder where the volume ignores case", async () => {
    const parent = temp();
    mkdirSync(join(parent, "Studio"));
    const insensitive = existsSync(join(parent, "STUDIO"));
    const answer = await newFolderTarget(join(parent, "studio"), deps().deps);
    if (insensitive) expect(answer).toEqual({ kind: "exists", path: join(parent, "studio"), directory: true });
    else expect(answer).toEqual({ kind: "created", path: join(parent, "studio") });
    expect(readdirSync(parent).sort()).toEqual(insensitive ? ["Studio"] : ["Studio", "studio"]);
  });

  it("fails without creating anything where the folder cannot be made", async () => {
    const parent = temp();
    // A location that is gone, a location that is a file (ENOTDIR), a name too long for the volume, a relative path.
    expect(await newFolderTarget(join(parent, "gone", "studio"), deps().deps)).toEqual({ kind: "failed", path: join(parent, "gone", "studio") });
    writeFileSync(join(parent, "file"), "");
    expect(await newFolderTarget(join(parent, "file", "studio"), deps().deps)).toEqual({ kind: "failed", path: join(parent, "file", "studio") });
    const long = "n".repeat(300);
    expect(await newFolderTarget(join(parent, long), deps().deps)).toEqual({ kind: "failed", path: join(parent, long) });
    expect(await newFolderTarget("studio", deps().deps)).toEqual({ kind: "failed", path: "studio" });
    expect(readdirSync(parent)).toEqual(["file"]);
  });

  it.skipIf(root)("fails on a location it may not write, without creating anything", async () => {
    const parent = temp();
    chmodSync(parent, 0o555);
    expect(await newFolderTarget(join(parent, "studio"), deps().deps)).toEqual({ kind: "failed", path: join(parent, "studio") });
    chmodSync(parent, 0o755);
    expect(readdirSync(parent)).toEqual([]);
  });

  it("refuses a location inside a set-up Doan project first, registered or not, also through a link", async () => {
    const project = repo(join(temp(), "studio"), { config: "{}" });
    mkdirSync(join(project, "designs"));
    const d = deps();
    expect(await newFolderTarget(join(project, "designs", "landing-page"), d.deps)).toEqual({ kind: "inside_project", path: join(project, "designs", "landing-page"), project: "studio" });
    expect(d.deps.ls).toHaveBeenCalledWith({ cwd: join(project, "designs") });
    // The name already exists there too: the project comes first.
    expect(await newFolderTarget(join(project, "designs"), deps().deps)).toEqual({ kind: "inside_project", path: join(project, "designs"), project: "studio" });
    const alias = join(temp(), "alias");
    symlinkSync(join(project, "designs"), alias);
    expect(await newFolderTarget(join(alias, "landing-page"), deps().deps)).toEqual({ kind: "inside_project", path: join(project, "designs", "landing-page"), project: "studio" });
    expect(readdirSync(join(project, "designs"))).toEqual([]);
  });
});

describe("newFolderTarget around mkdir", () => {
  const fail = (code: string) => async () => { throw Object.assign(new Error(code), { code }); };
  it("reads a name made between its check and mkdir as existing, a folder only when it can tell", async () => {
    const parent = temp();
    fsHook.mkdir = async path => { mkdirSync(path); fsHook.mkdir = null; await fail("EEXIST")(); };
    expect(await newFolderTarget(join(parent, "raced"), deps().deps)).toEqual({ kind: "exists", path: join(parent, "raced"), directory: true });
    fsHook.mkdir = async path => { writeFileSync(path, ""); await fail("EEXIST")(); };
    expect(await newFolderTarget(join(parent, "raced-file"), deps().deps)).toEqual({ kind: "exists", path: join(parent, "raced-file"), directory: false });
    // EEXIST, but the name cannot be read again: it is not offered as a folder to use.
    fsHook.mkdir = fail("EEXIST");
    expect(await newFolderTarget(join(parent, "unreadable"), deps().deps)).toEqual({ kind: "exists", path: join(parent, "unreadable"), directory: false });
  });

  it("fails on a read-only volume or a refused mkdir, never reading it as existing", async () => {
    const parent = temp();
    for (const code of ["EROFS", "EPERM", "EACCES"]) {
      fsHook.mkdir = fail(code);
      expect(await newFolderTarget(join(parent, "studio"), deps().deps), code).toEqual({ kind: "failed", path: join(parent, "studio") });
    }
    expect(readdirSync(parent)).toEqual([]);
  });

  // The step that asked can go while the location is checked (its CLI read takes up to 10 s): nothing is made then.
  it("makes nothing once the request is no longer wanted, also when that happens while the location is read", async () => {
    const parent = temp();
    let wanted = true;
    let release: () => void = () => {};
    const d = deps();
    d.deps.ls.mockImplementationOnce(async target => { await new Promise<void>(resolve => { release = resolve; }); return cliLs(target); });
    const answer = newFolderTarget(join(parent, "studio"), d.deps, () => wanted);
    await vi.waitFor(() => expect(d.deps.ls).toHaveBeenCalledOnce());
    wanted = false;
    release();
    expect(await answer).toEqual({ kind: "cancelled" });
    expect(readdirSync(parent)).toEqual([]);
    // Still wanted: made as before.
    expect(await newFolderTarget(join(parent, "studio"), deps().deps, () => true)).toEqual({ kind: "created", path: join(parent, "studio") });
  });
});

describe("registering the roots reported by the CLI", () => {
  const cli = inject("doanCli");
  async function fixture() {
    const parent = temp(), tree = repo(join(parent, "shop"));
    const paths = ["apps/web", "pkg/web", "tools/broken"].map(rel => join(tree, rel));
    for (const path of paths) {
      mkdirSync(join(path, ".doan"), { recursive: true });
      writeFileSync(join(path, ".doan/config.json"), path === paths[2] ? "{" : '{"v":1}');
    }
    const { deps: d, registered } = deps();
    const { spawnSync } = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    d.ls.mockImplementation(async target => {
      const args = ["ls", "--json", ...("repo" in target ? ["--repo", target.repo] : []), ...(target.below ? ["--below"] : [])];
      const r = spawnSync(cli, args, { cwd: "cwd" in target ? target.cwd : tree, encoding: "utf8" });
      return folderState({ stdout: r.stdout, stderr: r.stderr, exitCode: r.status, timedOut: false });
    });
    const inspect = async (picked = tree) => {
      const result = await inspectPath(picked, d);
      if (!result.ok || !result.candidates[0]) throw new Error(JSON.stringify(result));
      return result.candidates[0];
    };
    return { tree, parent, paths, registered, d, inspect, save: d.saveRoot };
  }

  it("discovers projects within the picked nested repository and distinguishes duplicate names", async () => {
    const { parent, tree, paths, inspect, registered } = await fixture();
    repo(parent, {config:'{"v":1}'});
    registered.push(paths[1]!);
    expect(await inspect()).toEqual({path: paths[0], changes: [], worktreeRoot:tree, roots:[
      {path:paths[0], registered:false}, {path:paths[1], registered:true}, {path:paths[2], registered:false, code:"invalid_config"},
    ]});
    expect((await inspect(join(tree,"apps"))).roots?.map(r => r.path)).toEqual([paths[0]]);
  });

  it("keeps a healthy picked root first, and promotes the first healthy child of a broken root", async () => {
    const { tree, paths, inspect } = await fixture();
    mkdirSync(join(tree,".doan")); writeFileSync(join(tree,".doan/config.json"),'{"v":1}');
    expect((await inspect(join(tree,"apps"))).roots?.map(r => r.path)).toEqual([tree,...paths]);
    writeFileSync(join(tree,".doan/config.json"),"{");
    const c=await inspect();
    expect(c.path).toBe(paths[0]); expect(c.roots).toContainEqual({path:tree,registered:false,code:"invalid_config"});
  });

  it("saves only missing roots, reports the failing path and retries after partial progress", async () => {
    const { tree, paths, d, inspect, save, registered } = await fixture();
    const c=await inspect();
    const select=()=>selectProject(c.path,false,null,d,null,false,{picked:tree,candidate:c});
    save.mockImplementationOnce(d.add).mockResolvedValueOnce(null);
    expect(await select()).toMatchObject({ok:false,code:"project_save_failed",failedRoot:paths[1]});
    expect(registered).toEqual([paths[0]]);
    expect(await select()).toMatchObject({ok:true,root:paths[0],roots:paths.map(path=>expect.objectContaining({path}))});
    expect(registered).toEqual(paths);
    expect(await select()).toMatchObject({ok:true,root:paths[0]});
    expect(save.mock.calls.map(([path])=>path)).toEqual([paths[0],paths[1],paths[1],paths[2]]);
  });

  it.each(["added","removed"])("refuses a changed inspection before storing anything (%s)", async change => {
    const { tree, paths, d, inspect, save } = await fixture();
    const c=await inspect();
    if (change==="removed") rmSync(join(paths[1]!,".doan"),{recursive:true});
    else {mkdirSync(join(tree,"new/.doan"),{recursive:true});writeFileSync(join(tree,"new/.doan/config.json"),'{"v":1}');}
    expect(await selectProject(c.path,false,null,d,null,false,{picked:tree,candidate:c})).toMatchObject({ok:false,code:"inspection_stale"});
    expect(save).not.toHaveBeenCalled();
  });

  it("skips roots saved since inspection, keeping the representative when every root is already saved", async () => {
    const { tree, paths, d, inspect, registered } = await fixture();
    const candidate = await inspect();
    registered.push(paths[1]!);
    const select = () => selectProject(candidate.path, false, null, d, null, false, { picked: tree, candidate });
    expect(await select()).toMatchObject({ ok: true, root: paths[0] });
    expect(d.saveRoot.mock.calls.map(([path]) => path)).toEqual([paths[0], paths[2]]);
    expect(await select()).toMatchObject({ ok: true, root: paths[0] });
    expect(d.saveRoot).toHaveBeenCalledTimes(2);
  });

  it("registers all broken child roots, while a lone broken picked root still fails", async () => {
    const { tree, paths, d, inspect, registered } = await fixture();
    for (const path of paths) writeFileSync(join(path, ".doan/config.json"), "{");
    const candidate = await inspect();
    expect(await selectProject(candidate.path, false, null, d, null, false, { picked: tree, candidate })).toMatchObject({ ok: true, root: paths[0] });
    expect(registered).toEqual(paths);
    mkdirSync(join(paths[0]!, "src"));
    const lone = await inspect(join(paths[0]!, "src"));
    expect(await selectProject(lone.path, false, null, d, null, false, { picked: paths[0]!, candidate: lone })).toMatchObject({ ok: false, code: "config_invalid" });
  });

  it("does not initialize or register a folder after a new root appears under the setup candidate", async () => {
    const { tree, paths, d, inspect, registered } = await fixture();
    for (const path of paths) rmSync(join(path, ".doan"), { recursive: true });
    const candidate = await inspect();
    expect(candidate.changes).toContain(".doan/config.json");
    mkdirSync(join(paths[0]!, ".doan"));
    writeFileSync(join(paths[0]!, ".doan/config.json"), '{"v":1}');
    expect(await selectProject(candidate.path, true, null, d, null, false, { picked: tree, candidate })).toMatchObject({ ok: false, code: "inspection_stale" });
    expect(d.initialize).not.toHaveBeenCalled();
    expect(registered).toEqual([]);
  });

  it("sets up the selected empty worktree at its own path when its parent has a Doan root", async () => {
    const { tree, parent, paths, d, inspect, registered } = await fixture();
    for (const path of paths) rmSync(join(path, ".doan"), { recursive: true });
    repo(parent, { config: '{"v":1}' });
    const candidate = await inspect();
    expect(candidate).toMatchObject({ path: tree, changes: expect.arrayContaining([".doan/config.json"]) });
    d.add.mockResolvedValue(parent);
    expect(await selectProject(tree, true, null, d, null, false, { picked: tree, candidate })).toMatchObject({ ok: true, root: tree });
    expect(registered).toEqual([tree]);
    expect(d.saveRoot).toHaveBeenCalledWith(tree, tree);
    expect(d.initialize).toHaveBeenCalledWith(tree, null, false);
  });

  it("lists repositories cheaply and discovers roots after a repository is picked", async () => {
    const { tree,parent,paths,inspect,d }=await fixture();
    expect((await inspect(parent)).path).toBe(tree);
    expect(d.ls.mock.calls).toContainEqual([{repo:tree}]);
    expect((await inspect(tree)).roots?.map(r=>r.path)).toEqual(paths);
  });

  it("keeps a truncated empty search on its setup candidate", async () => {
    const { tree,d }=await fixture();
    d.ls.mockResolvedValue({kind:"uninitialized",worktreeRoot:tree,below:[],belowTruncated:true});
    expect(await inspectPath(tree,d)).toMatchObject({ok:true,candidates:[{path:tree,belowTruncated:true,changes:expect.arrayContaining([".doan/config.json"])}]});
  });

  it.each([false,true])("registers the configured clone roots without setup (top-level config %s)",async top=>{
    const {tree,paths,d,registered}=await fixture();
    if(top){mkdirSync(join(tree,".doan"));writeFileSync(join(tree,".doan/config.json"),'{"v":1}');}
    expect(await registerClone(tree,d,"local")).toMatchObject({ok:true,root:top?tree:paths[0]});
    expect(registered).toEqual(top?[tree,...paths]:paths);
    expect(d.initialize).not.toHaveBeenCalled();
  });
});

// A separate-folder setup's refusal keeps the CLI's code, as a plain setup does, so the agent gets its next step.
test.each(["git_missing", "local_not_git", "local_exclude_failed"])("a separate-folder setup refused with %s keeps that code", code => {
  expect(separateSetupFailure({ kind: "error", code, message: "m", guidance: "g" }, "/r/app-doan", deps().deps)).toMatchObject({ ok: false, code });
});
test("a separate-folder setup whose repository could not be removed names the leftover .git", () => {
  expect(separateSetupFailure({ kind: "error", code: "cleanup_failed", message: "m", guidance: "g" }, "/r/app-doan", deps().deps))
    .toMatchObject({ ok: false, code: "cleanup_failed", message: expect.stringContaining("/r/app-doan/.git") });
});
test("other separate-folder setup failures stay init_failed with the CLI's account as detail", () => {
  expect(separateSetupFailure({ kind: "error", code: "invalid_config", message: "bad config", guidance: "g" }, "/r/app-doan", deps().deps)).toEqual({ ok: false, code: "init_failed", detail: "bad config" });
  expect(separateSetupFailure({ kind: "cliError", reason: "timed out after 10 s" }, "/r/app-doan", deps().deps)).toEqual({ ok: false, code: "init_failed", detail: "timed out after 10 s" });
});
