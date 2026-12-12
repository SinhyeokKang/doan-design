import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { checkProjectImage, diskFacts, hasDoanConfig, isProjectImageName, listingFacts, projectImage, projectImageRequest, readProjectImage, resolveRoot, thumbnailCandidate, PROJECT_IMAGE_MAX_BYTES, type RootFacts, type ThumbnailRoot } from "./projectImage";
import type { GitInfo } from "./view";
import { pngHeader } from "./projectImage.fixture";
import { PROMPT_MS, withFifo } from "./fifo.fixture";

// The same case table as the CLI's `TestResolveRoot` (cli/internal/thumbnail/root_test.go); keep the case names in step.
describe("resolveRoot", () => {
  const own = "/work/linked/app", main = "/work/main/app";
  const facts = (fields: Partial<RootFacts>): RootFacts => ({ root: own, git: false, mainExists: false, mainSetUp: false, ...fields });
  const cases: [string, RootFacts, ThumbnailRoot][] = [
    ["no Git uses its own root", facts({}), { kind: "root", root: own }],
    ["no Git ignores a stale main", facts({ main, mainExists: true, mainSetUp: true }), { kind: "root", root: own }],
    ["main checkout itself", facts({ root: main, git: true, main, mainExists: true, mainSetUp: true }), { kind: "root", root: main }],
    ["other worktree uses the main checkout", facts({ git: true, main, mainExists: true, mainSetUp: true }), { kind: "root", root: main }],
    ["Doan root in a subfolder uses the main checkout's same subfolder", facts({ root: "/work/linked/apps/doan", git: true, main: "/work/main/apps/doan", mainExists: true, mainSetUp: true }), { kind: "root", root: "/work/main/apps/doan" }],
    ["main empty: Git names no main checkout", facts({ git: true }), { kind: "unavailable", reason: "mainEmpty" }],
    ["main missing: the main checkout was deleted or moved", facts({ git: true, main }), { kind: "unavailable", reason: "mainMissing", main }],
    ["main not set up: no Doan root at the same place in the main checkout", facts({ git: true, main, mainExists: true }), { kind: "unavailable", reason: "mainNotSetUp", main }],
    ["main checkout itself not set up", facts({ root: main, git: true, main, mainExists: true }), { kind: "unavailable", reason: "mainNotSetUp", main }],
  ];
  test.each(cases)("%s", (_name, given, expected) => {
    expect(resolveRoot(given)).toEqual(expected);
  });
});

// As the CLI's `TestFindRootRealWorktrees`: facts read from real Git worktrees.
describe("listingFacts", () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-project-image-git-")));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  let n = 0;
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { stdio: "ignore" });
  const worktrees = () => {
    const main = join(tmp, `main${n}`), linked = join(tmp, `linked${n++}`);
    git("init", "-q", "-b", "main", main);
    git("-C", main, "commit", "-q", "--allow-empty", "-m", "fixture");
    git("-C", main, "worktree", "add", "-q", "-b", `topic${n}`, linked);
    return { main, linked };
  };
  const info = (common: string, rel = "."): GitInfo => ({ common, rel, worktrees: [] });
  // A submodule checkout (gitdir `<super>/.git/modules/mod`) and a --separate-git-dir checkout with a subfolder.
  const ownGitdirs = () => {
    const source = join(tmp, `source${n}`), sup = join(tmp, `super${n}`), separate = join(tmp, `separate${n}`), sepGit = join(tmp, `separate${n++}.git`);
    git("init", "-q", "-b", "main", source);
    git("-C", source, "commit", "-q", "--allow-empty", "-m", "fixture");
    git("init", "-q", "-b", "main", sup);
    git("-C", sup, "-c", "protocol.file.allow=always", "submodule", "add", "-q", source, "mod");
    git("init", "-q", "-b", "main", "--separate-git-dir", sepGit, separate);
    git("-C", separate, "commit", "-q", "--allow-empty", "-m", "fixture");
    mkdirSync(join(separate, "apps/doan"), { recursive: true });
    return { submodule: join(sup, "mod"), subGit: join(sup, ".git/modules/mod"), separate, sepGit };
  };

  test("no Git: the folder itself", () => {
    expect(listingFacts("/scratch/notes", undefined, "not_git")).toEqual({ root: "/scratch/notes", git: false, mainExists: false });
    expect(thumbnailCandidate({ root: "/scratch/notes", git: false, mainExists: false })).toBe("/scratch/notes");
  });

  test("another worktree: the main checkout at the root's place, whether or not that folder exists", () => {
    const { main, linked } = worktrees();
    const facts = listingFacts(join(linked, "apps/doan"), info(join(main, ".git"), "apps/doan"), undefined);
    expect(facts).toEqual({ root: join(linked, "apps/doan"), git: true, main: join(main, "apps/doan"), mainExists: true, checkout: main });
    expect(thumbnailCandidate(facts)).toBe(join(main, "apps/doan"));
  });

  test.each(["deleted", "moved"])("main missing: the main checkout was %s", change => {
    const { main, linked } = worktrees();
    if (change === "deleted") rmSync(main, { recursive: true });
    else renameSync(main, `${main}-moved`);
    // The CLI reports no git info once the linked worktree's gitdir is gone.
    const facts = listingFacts(linked, undefined, "git_unreadable");
    expect(facts).toEqual({ root: linked, git: true, main, mainExists: false });
    expect(thumbnailCandidate(facts)).toBeNull();
  });

  test("main empty: a bare repository's worktree, and Git with no readable metadata", () => {
    const bare = join(tmp, `bare${n++}.git`);
    expect(listingFacts(join(tmp, "x"), info(bare), undefined)).toEqual({ root: join(tmp, "x"), git: true, mainExists: false });
    expect(listingFacts(join(tmp, "nothing-here"), undefined, undefined)).toEqual({ root: join(tmp, "nothing-here"), git: true, mainExists: false });
  });

  // A checkout whose gitdir is the common directory itself is a main checkout, wherever that directory is.
  test("a submodule and a --separate-git-dir checkout are their own main checkout", () => {
    const { submodule, subGit, separate, sepGit } = ownGitdirs();
    expect(listingFacts(submodule, info(subGit), undefined)).toEqual({ root: submodule, git: true, main: submodule, mainExists: true, checkout: submodule });
    expect(listingFacts(join(separate, "apps/doan"), info(sepGit, "apps/doan"), undefined)).toEqual({ root: join(separate, "apps/doan"), git: true, main: join(separate, "apps/doan"), mainExists: true, checkout: separate });
  });

  test("a linked worktree of a --separate-git-dir repository names no main checkout", () => {
    const { separate, sepGit } = ownGitdirs();
    const linked = join(tmp, `seplinked${n++}`);
    git("-C", separate, "worktree", "add", "-q", "-b", `sep${n}`, linked);
    expect(listingFacts(linked, info(sepGit), undefined)).toEqual({ root: linked, git: true, mainExists: false });
  });

  test("a pruned worktree link whose main checkout still exists is not main missing", () => {
    const { main, linked } = worktrees();
    rmSync(join(main, ".git/worktrees"), { recursive: true });
    expect(listingFacts(linked, undefined, "git_unreadable")).toEqual({ root: linked, git: true, main, mainExists: true, checkout: main });
  });

  // A problem row has no listing (`doan ls` gave no git info), so the facts come from the Git metadata on disk.
  describe("diskFacts", () => {
    const home = "/nonexistent-home";

    test("a linked worktree and a Doan subfolder in it: the main checkout at the same place", () => {
      const { main, linked } = worktrees();
      expect(diskFacts(linked, home)).toEqual({ root: linked, git: true, main, mainExists: true, checkout: main });
      mkdirSync(join(linked, "apps/doan"), { recursive: true });
      expect(diskFacts(join(linked, "apps/doan"), home)).toEqual({ root: join(linked, "apps/doan"), git: true, main: join(main, "apps/doan"), mainExists: true, checkout: main });
    });

    test("the main checkout itself", () => {
      const { main } = worktrees();
      expect(diskFacts(main, home)).toEqual({ root: main, git: true, main, mainExists: true, checkout: main });
    });

    test("a linked worktree whose main checkout was deleted names where it was", () => {
      const { main, linked } = worktrees();
      rmSync(main, { recursive: true });
      expect(diskFacts(linked, home)).toEqual({ root: linked, git: true, main, mainExists: false });
    });

    test("a submodule and a --separate-git-dir checkout read from disk are their own main checkout", () => {
      const { submodule, separate } = ownGitdirs();
      expect(diskFacts(submodule, home)).toEqual({ root: submodule, git: true, main: submodule, mainExists: true, checkout: submodule });
      expect(diskFacts(join(separate, "apps/doan"), home)).toEqual({ root: join(separate, "apps/doan"), git: true, main: join(separate, "apps/doan"), mainExists: true, checkout: separate });
    });

    test("a pruned worktree link read from disk names its main checkout, which still exists", () => {
      const { main, linked } = worktrees();
      rmSync(join(main, ".git/worktrees"), { recursive: true });
      expect(diskFacts(linked, home)).toEqual({ root: linked, git: true, main, mainExists: true, checkout: main });
    });

    test("no Git: the folder itself; a repository at or above home does not count", () => {
      const plain = join(tmp, `plain${n++}`);
      mkdirSync(plain);
      expect(diskFacts(plain, home)).toEqual({ root: plain, git: false, mainExists: false });
      const user = join(tmp, `home${n++}`);
      git("init", "-q", user);
      mkdirSync(join(user, "notes"));
      expect(diskFacts(join(user, "notes"), user)).toEqual({ root: join(user, "notes"), git: false, mainExists: false });
    });

    test("a folder that is gone has no facts", () => {
      expect(diskFacts(join(tmp, "gone"), home)).toBeNull();
    });
  });
});

test("projectImage carries the file path and the hash only when there is a file", () => {
  expect(projectImage({ kind: "root", root: "/code/app" }, "abc")).toEqual({ kind: "available", root: "/code/app", path: join("/code/app", ".doan", "thumbnail.png"), hash: "abc" });
  expect(projectImage({ kind: "root", root: "/code/app" }, null)).toEqual({ kind: "available", root: "/code/app", path: join("/code/app", ".doan", "thumbnail.png") });
  expect(projectImage({ kind: "unavailable", reason: "mainNotSetUp", main: "/m" }, null)).toEqual({ kind: "unavailable", reason: "mainNotSetUp", main: "/m" });
});

test("the image's name and the CLI's temporary names are project-image names", () => {
  expect(isProjectImageName("thumbnail.png")).toBe(true);
  expect(isProjectImageName(".thumbnail-1a2b3c.tmp")).toBe(true);
  for (const name of ["config.json", "thumbnail.png.bak", ".thumbnail-.tmp", "canvases", "thumbnail.jpg"]) expect(isProjectImageName(name), name).toBe(false);
});

describe("checkProjectImage", () => {
  // The stored file, which the CLI always writes at 256 px: not the source image's 20 MiB and 8192 px.
  test("takes a PNG whose IHDR sides are 1..1024", () => {
    for (const [w, h] of [[256, 256], [1, 1], [1024, 1024], [1, 1000]]) expect(checkProjectImage(pngHeader(w!, h!)), `${w}x${h}`).toBe(true);
  });

  test("refuses another signature, a missing or odd IHDR, zero or oversized sides and a truncated header", () => {
    expect(checkProjectImage(pngHeader(1025, 10))).toBe(false);
    expect(checkProjectImage(pngHeader(10, 8192))).toBe(false);
    expect(checkProjectImage(pngHeader(0, 10))).toBe(false);
    expect(checkProjectImage(pngHeader(256, 256).subarray(0, 23))).toBe(false);
    const jpeg = pngHeader(256, 256); jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
    expect(checkProjectImage(jpeg)).toBe(false);
    const chunk = pngHeader(256, 256); chunk.set([0x49, 0x44, 0x41, 0x54], 12);
    expect(checkProjectImage(chunk)).toBe(false);
    const length = pngHeader(256, 256); new DataView(length.buffer).setUint32(8, 14);
    expect(checkProjectImage(length)).toBe(false);
  });

  test("refuses more than 1 MiB", () => {
    expect(PROJECT_IMAGE_MAX_BYTES).toBe(1024 * 1024);
    expect(checkProjectImage(pngHeader(256, 256, PROJECT_IMAGE_MAX_BYTES - 33))).toBe(true);
    expect(checkProjectImage(pngHeader(256, 256, PROJECT_IMAGE_MAX_BYTES - 32))).toBe(false);
  });
});

describe("readProjectImage", () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-project-image-")));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  let count = 0;
  const root = (build: (root: string) => void) => {
    const path = join(tmp, `r${count++}`);
    mkdirSync(path);
    build(path);
    return path;
  };

  test("reads a valid file and hashes its bytes", () => {
    const bytes = pngHeader(256, 256, 10);
    const path = root(r => { mkdirSync(join(r, ".doan")); writeFileSync(join(r, ".doan/thumbnail.png"), bytes); });
    const read = readProjectImage(path);
    expect(read?.hash).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(Buffer.from(read!.bytes).equals(Buffer.from(bytes))).toBe(true);
  });

  test("no file, an invalid file, a linked file, a linked .doan and a folder at the name read as none", () => {
    expect(readProjectImage(root(r => mkdirSync(join(r, ".doan"))))).toBeNull();
    expect(readProjectImage(root(r => { mkdirSync(join(r, ".doan")); writeFileSync(join(r, ".doan/thumbnail.png"), "not a png"); }))).toBeNull();
    const elsewhere = join(tmp, "elsewhere.png");
    writeFileSync(elsewhere, pngHeader(256, 256));
    expect(readProjectImage(root(r => { mkdirSync(join(r, ".doan")); symlinkSync(elsewhere, join(r, ".doan/thumbnail.png")); }))).toBeNull();
    const real = root(r => { mkdirSync(join(r, ".doan")); writeFileSync(join(r, ".doan/thumbnail.png"), pngHeader(256, 256)); });
    expect(readProjectImage(root(r => symlinkSync(join(real, ".doan"), join(r, ".doan"))))).toBeNull();
    expect(readProjectImage(root(r => mkdirSync(join(r, ".doan/thumbnail.png"), { recursive: true })))).toBeNull();
    expect(readProjectImage(join(tmp, "gone"))).toBeNull();
  });

  test("a file over the stored-file cap reads as none", () => {
    for (const bytes of [pngHeader(2048, 2048), pngHeader(256, 256, PROJECT_IMAGE_MAX_BYTES)]) {
      expect(readProjectImage(root(r => { mkdirSync(join(r, ".doan")); writeFileSync(join(r, ".doan/thumbnail.png"), bytes); }))).toBeNull();
    }
  });

  test("a FIFO at the name reads as none at once", async () => {
    const path = root(r => mkdirSync(join(r, ".doan")));
    const { value, ms } = await withFifo(join(path, ".doan/thumbnail.png"), () => readProjectImage(path));
    expect(value).toBeNull();
    expect(ms).toBeLessThan(PROMPT_MS);
  });

  test("hasDoanConfig needs .doan/config.json under a real .doan", () => {
    const setUp = root(r => { mkdirSync(join(r, ".doan")); writeFileSync(join(r, ".doan/config.json"), "{}"); });
    expect(hasDoanConfig(setUp)).toBe(true);
    expect(hasDoanConfig(root(r => mkdirSync(join(r, ".doan"))))).toBe(false);
    expect(hasDoanConfig(root(r => symlinkSync(join(setUp, ".doan"), join(r, ".doan"))))).toBe(false);
  });
});

test("projectImage:get takes exactly { root } with a string", () => {
  expect(projectImageRequest({ root: "/code/app" })).toBe("/code/app");
  for (const value of [null, "/code/app", ["/code/app"], { root: 1 }, { root: "/a", extra: 1 }, {}]) expect(projectImageRequest(value), JSON.stringify(value)).toBeNull();
});
