import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { defaultDoanFolder, previewSeparate, selectSeparate } from "./separate";
import type { ProjectDeps } from "./projects";

let root: string, source: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "doan-separate-")));
  source = join(root, "app");
  mkdirSync(join(source, ".git"), { recursive: true });
  writeFileSync(join(source, ".git/config"), '[remote "origin"]\nurl=git@github.com:me/store.git\n[remote "upstream"]\nurl=https://github.com/team/design');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const ls: ProjectDeps["ls"] = () => Promise.resolve({ kind: "uninitialized", notGit: true });
const deps = { ls, home: () => join(root, "home") };

test("planning shows the first repository's default without selecting it or making a folder", async () => {
  const first = await previewSeparate(source, undefined, undefined, deps);
  expect(first.plan).toMatchObject({ remote: null, doanFolder: join(root, "store-doan"), newFolder: true });
  expect(existsSync(join(root, "store-doan"))).toBe(false);
  const selected = await previewSeparate(source, undefined, "team/design", deps);
  expect(selected.plan).toMatchObject({ remote: "team/design", doanFolder: join(root, "design-doan") });
  expect(selected.plan?.changes).toContain(".git/");
});

test("numbers an unrelated existing folder and reuses a project with matching identity", async () => {
  const folder = join(root, "store-doan");
  mkdirSync(folder);
  expect(await defaultDoanFolder(source, "me/store", deps)).toBe(folder + "-2");
  const matching: ProjectDeps["ls"] = () => Promise.resolve({ kind: "list", root: folder, scope: [], canvases: [], sources: [{ remote: "github.com/me/store", state: "not_mapped", scope: [] }] });
  expect((await previewSeparate(source, undefined, "me/store", { ...deps, ls: matching })).plan).toMatchObject({ doanFolder: folder, newFolder: false, changes: [".git/info/doan-source"] });
});

test("reuses a multi-source project whose second source is the selected repository, and names every source when none is", async () => {
  const folder = join(root, "design-doan");
  mkdirSync(folder);
  const listing = (remotes: string[]): ProjectDeps["ls"] => () => Promise.resolve({ kind: "list", root: folder, scope: [], canvases: [],
    sources: remotes.map((remote, i) => ({ name: `s${i}`, remote: `github.com/${remote}`, state: "not_mapped" as const, scope: [] })) });
  const matching = listing(["acme/web", "team/design"]);
  expect(await defaultDoanFolder(source, "team/design", { ...deps, ls: matching })).toBe(folder);
  expect((await previewSeparate(source, folder, "team/design", { ...deps, ls: matching })).plan).toMatchObject({ doanFolder: folder, newFolder: false });
  const unrelated = await previewSeparate(source, folder, "team/design", { ...deps, ls: listing(["acme/web", "acme/mobile"]) });
  expect(unrelated.plan).toBeUndefined();
  expect(unrelated.error).toBe(`${folder} already has Doan files, linked to acme/web, acme/mobile. Choose a folder without Doan files.`);
});

test("an inspection cannot create after the destination or selected remote changes", async () => {
  const { plan } = await previewSeparate(source, undefined, "team/design", deps);
  expect(plan).toBeDefined();
  const initialize = vi.fn();
  const full: ProjectDeps = { ...deps, add: vi.fn(), registered: () => [], savedRoots: () => [], initialize: vi.fn(), remotes: vi.fn(), keepsLocal: () => false, saveRoot: vi.fn() };
  mkdirSync(plan!.doanFolder);
  expect(await selectSeparate(plan!, full, initialize)).toMatchObject({ ok: false });
  rmSync(plan!.doanFolder, { recursive: true });
  writeFileSync(join(source, ".git/config"), '[remote "origin"]\nurl=https://github.com/another/repo');
  expect(await selectSeparate(plan!, full, initialize)).toMatchObject({ ok: false });
  expect(initialize).not.toHaveBeenCalled();
  expect(existsSync(plan!.doanFolder)).toBe(false);
});

test("a local folder chosen from a URL must still contain that repository at setup", async () => {
  const { plan } = await previewSeparate(source, undefined, "me/store", deps);
  writeFileSync(join(source, ".git/config"), '[remote "origin"]\nurl=https://github.com/me/store');
  const initialize = vi.fn();
  const full: ProjectDeps = { ...deps, add: vi.fn(), registered: () => [], savedRoots: () => [], initialize: vi.fn(), remotes: vi.fn(), keepsLocal: () => false, saveRoot: vi.fn() };
  expect(await selectSeparate(plan!, full, initialize, "team/design")).toMatchObject({ ok: false, code: "remote_mismatch" });
  expect(initialize).not.toHaveBeenCalled();
  expect(existsSync(plan!.doanFolder)).toBe(false);
});

test.each(["me/store", "another/repo"])("implicit identity rechecks a new remote pointing to %s", async second => {
  const config = join(source, ".git/config");
  const origin = '[remote "origin"]\nurl=https://github.com/me/store\n';
  writeFileSync(config, origin);
  const { plan } = await previewSeparate(source, undefined, undefined, deps);
  writeFileSync(config, origin + '[remote "upstream"]\nurl=https://github.com/' + second);
  const initialize = vi.fn(async () => ({ ok: false as const, code: "init_failed" as const }));
  const full: ProjectDeps = { ...deps, add: vi.fn(), registered: () => [], savedRoots: () => [], initialize: vi.fn(), remotes: vi.fn(), keepsLocal: () => false, saveRoot: vi.fn() };
  await selectSeparate(plan!, full, initialize);
  expect(initialize).toHaveBeenCalledTimes(second === "me/store" ? 1 : 0);
  expect(existsSync(plan!.doanFolder)).toBe(false);
});

test.each([1, 2])("incomplete discovery keeps %i known candidates and requires a choice", async count => {
  const names = ["store", "design"].slice(0, count);
  const remotes = names.map(name => `[remote "${name}"]\nurl=https://github.com/team/${name}\n`).join("");
  writeFileSync(join(source, ".git/config"), remotes + '[includeIf "onbranch:main"]\npath=extra');
  const preview = await previewSeparate(source, undefined, undefined, deps);
  expect(preview.repositories.map(r => r.remote)).toEqual(names.map(name => "team/" + name));
  expect(preview.plan?.remote).toBeNull();
  expect((await previewSeparate(source, undefined, "team/store", deps)).plan?.remote).toBe("team/store");
});

test("rejects source or doan folder inside symlinked userData", async () => {
  const realUserData = join(root, "real-userdata");
  const linkUserData = join(root, "link-userdata");
  mkdirSync(realUserData);
  symlinkSync(realUserData, linkUserData);
  const insideSource = join(realUserData, "app");
  mkdirSync(join(insideSource, ".git"), { recursive: true });
  writeFileSync(join(insideSource, ".git/config"), '[remote "origin"]\nurl=https://github.com/me/store');
  const linkedDeps = { ...deps, userData: linkUserData };
  expect((await previewSeparate(insideSource, undefined, undefined, linkedDeps)).plan).toBeUndefined();
  expect((await previewSeparate(insideSource, undefined, undefined, linkedDeps)).error).toContain("app data");
  expect((await previewSeparate(source, join(realUserData, "store-doan"), "me/store", linkedDeps)).plan).toBeUndefined();
});
