import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createConfigBridge, storageWrite, THUMBNAIL_DIALOG } from "./configBridge";
import type { CliRun } from "./folderState";

const ROOT = "/repo";
const ok = (result: unknown): CliRun => ({ exitCode: 0, timedOut: false, stderr: "", stdout: JSON.stringify({ v: 1, ok: true, result }) });
const failed = (code: string, message: string): CliRun => ({ exitCode: 2, timedOut: false, stderr: "", stdout: JSON.stringify({ v: 1, ok: false, error: { code, message, nextSteps: ["Run doan config"] } }) });
const config = (serve: string[], tokenCss?: string, changed = false) => ok({ repo: ROOT, serve, changed, ...(tokenCss ? { tokenCss } : {}) });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const run = vi.fn<(root: string, args: string[], env?: { PATH?: string }) => Promise<CliRun>>();
const pick = vi.fn<(root: string, kind: "tokenCss" | "serve" | "source" | "thumbnail") => Promise<string | null>>();
const storageWritten = vi.fn<(root: string) => void>();
const thumbnailWritten = vi.fn<(root: string) => void>();
let epochs: Map<string, number>;
let bridge: ReturnType<typeof createConfigBridge>;
beforeEach(() => {
  vi.clearAllMocks();
  epochs = new Map([[ROOT, 1]]);
  run.mockResolvedValue(config(["styles"], "tokens.css"));
  pick.mockResolvedValue("/repo/tokens/new.css");
  bridge = createConfigBridge({ run, pick, epoch: root => epochs.get(root) ?? null, storageWritten, thumbnailWritten });
});

test("reads config for a stored, set-up root through the CLI", async () => {
  expect(await bridge.read({ root: ROOT })).toEqual({ kind: "config", root: ROOT, tokenCss: "tokens.css", serve: ["styles"], changed: false });
  expect(run).toHaveBeenCalledExactlyOnceWith(ROOT, []);
});

test("refuses roots that are not stored set-up projects and malformed requests", async () => {
  for (const request of [{ root: "/other" }, { root: ROOT, extra: 1 }, { root: 1 }, null, ROOT]) {
    expect(await bridge.read(request), JSON.stringify(request)).toEqual({ kind: "unavailable" });
  }
  expect(run).not.toHaveBeenCalled();
});

test("CLI failures surface the message and change nothing", async () => {
  run.mockResolvedValueOnce({ exitCode: null, timedOut: false, stdout: "", stderr: "", spawnError: "spawn doan ENOENT" });
  expect(await bridge.read({ root: ROOT })).toEqual({ kind: "error", message: "Couldn’t run doan: spawn doan ENOENT" });
  run.mockResolvedValueOnce({ exitCode: null, timedOut: true, stdout: "", stderr: "" });
  expect(await bridge.read({ root: ROOT })).toEqual({ kind: "error", message: "doan config timed out after 10 s." });
  run.mockResolvedValueOnce(failed("invalid_config", "Config at .doan/config.json is not valid JSON."));
  expect(await bridge.read({ root: ROOT })).toEqual({ kind: "error", message: "Config at .doan/config.json is not valid JSON." });
  run.mockResolvedValueOnce(failed("usage_error", "Config path is outside the repository"));
  expect(await bridge.write({ root: ROOT, op: "clearTokenCss" })).toEqual({ kind: "error", message: "Config path is outside the repository" });
  run.mockResolvedValueOnce({ exitCode: 1, timedOut: false, stdout: "not json", stderr: "panic: boom\nmore" });
  expect(await bridge.read({ root: ROOT })).toEqual({ kind: "error", message: "panic: boom" });
});

test("a chosen file goes to the CLI by an id bound to its root and epoch, once", async () => {
  const chosen = await bridge.choose({ root: ROOT, kind: "tokenCss" });
  expect(chosen).toEqual({ kind: "selected", choiceId: expect.any(String), path: "/repo/tokens/new.css" });
  if (chosen.kind !== "selected") throw new Error("not selected");
  expect(pick).toHaveBeenCalledExactlyOnceWith(ROOT, "tokenCss");
  run.mockResolvedValueOnce(config([], "tokens/new.css", true));
  expect(await bridge.write({ root: ROOT, op: "setTokenCss", choiceId: chosen.choiceId })).toEqual({ kind: "config", root: ROOT, tokenCss: "tokens/new.css", serve: [], changed: true });
  expect(run).toHaveBeenLastCalledWith(ROOT, ["--token-css", "/repo/tokens/new.css"]);
  expect(await bridge.write({ root: ROOT, op: "setTokenCss", choiceId: chosen.choiceId })).toEqual({ kind: "unavailable" });
});

test("forged, mismatched or outdated choices are refused", async () => {
  const token = await bridge.choose({ root: ROOT, kind: "tokenCss" });
  const serve = await bridge.choose({ root: ROOT, kind: "serve" });
  if (token.kind !== "selected" || serve.kind !== "selected") throw new Error("not selected");
  epochs.set("/b", 1);
  expect(await bridge.write({ root: ROOT, op: "setTokenCss", choiceId: "forged" })).toEqual({ kind: "unavailable" });
  expect(await bridge.write({ root: ROOT, op: "addServe", choiceId: token.choiceId })).toEqual({ kind: "unavailable" });
  expect(await bridge.write({ root: "/b", op: "addServe", choiceId: serve.choiceId })).toEqual({ kind: "unavailable" });
  epochs.set(ROOT, 2);
  expect(await bridge.write({ root: ROOT, op: "addServe", choiceId: serve.choiceId })).toEqual({ kind: "unavailable" });
  expect(run).not.toHaveBeenCalled();
});

test("a picker that finishes after the project changed keeps no choice", async () => {
  const later = deferred<string | null>();
  pick.mockReturnValueOnce(later.promise);
  const choosing = bridge.choose({ root: ROOT, kind: "serve" });
  epochs.set(ROOT, 2);
  later.resolve("/repo/styles");
  expect(await choosing).toEqual({ kind: "unavailable" });
  pick.mockResolvedValueOnce(null);
  expect(await bridge.choose({ root: ROOT, kind: "serve" })).toEqual({ kind: "cancelled" });
  for (const request of [{ root: ROOT, kind: "other" }, { root: "/other", kind: "serve" }, { root: ROOT }]) {
    expect(await bridge.choose(request)).toEqual({ kind: "unavailable" });
  }
});

// Where one dialog cannot pick both (Windows), the page asks for a file or a folder; only a shared path takes the pick.
test("a shared path's pick reaches the dialog; any other pick is refused before one opens", async () => {
  for (const serve of ["file", "folder"] as const) {
    expect(await bridge.choose({ root: ROOT, kind: "serve", pick: serve })).toMatchObject({ kind: "selected" });
    expect(pick).toHaveBeenLastCalledWith(ROOT, "serve", serve);
  }
  pick.mockClear();
  for (const request of [{ root: ROOT, kind: "serve", pick: "both" }, { root: ROOT, kind: "tokenCss", pick: "file" }, { root: ROOT, kind: "source", pick: "folder" }, { root: ROOT, kind: "serve", pick: undefined }]) {
    expect(await bridge.choose(request)).toEqual({ kind: "unavailable" });
  }
  expect(pick).not.toHaveBeenCalled();
});

test("adds a serve entry and clears token CSS", async () => {
  pick.mockResolvedValueOnce("/repo/assets");
  const chosen = await bridge.choose({ root: ROOT, kind: "serve" });
  if (chosen.kind !== "selected") throw new Error("not selected");
  await bridge.write({ root: ROOT, op: "addServe", choiceId: chosen.choiceId });
  expect(run).toHaveBeenLastCalledWith(ROOT, ["--add-serve", "/repo/assets"]);
  await bridge.write({ root: ROOT, op: "clearTokenCss" });
  expect(run).toHaveBeenLastCalledWith(ROOT, ["--clear-token-css"]);
  expect(await bridge.write({ root: ROOT, op: "clearTokenCss", more: 1 })).toEqual({ kind: "unavailable" });
});

// ARCHITECTURE §7 'Settings IPC': the mode is read with the settings, written at once, and a written mode makes main
// read the whole project group again.
test("reads the storage mode with the settings, and leaves it out when an older doan sent none", async () => {
  run.mockResolvedValueOnce(ok({ repo: ROOT, serve: [], changed: false, storage: "local" }));
  expect(await bridge.read({ root: ROOT })).toEqual({ kind: "config", root: ROOT, tokenCss: null, serve: [], changed: false, storage: "local" });
  run.mockResolvedValueOnce(ok({ repo: ROOT, serve: [], changed: false, storage: "repo", storageReason: "exclude_unwritable" }));
  expect(await bridge.read({ root: ROOT })).toMatchObject({ storage: "repo", storageReason: "exclude_unwritable" });
  expect(await bridge.read({ root: ROOT })).not.toHaveProperty("storage");
});

test("writes the storage mode through doan config and has the group read again only after it succeeded", async () => {
  run.mockResolvedValueOnce(ok({ repo: ROOT, serve: ["styles"], changed: true, storage: "local" }));
  expect(await bridge.write({ root: ROOT, op: "setStorage", storage: "local" })).toMatchObject({ kind: "config", storage: "local", changed: true });
  expect(run).toHaveBeenLastCalledWith(ROOT, ["--storage", "local"]);
  expect(storageWritten).toHaveBeenCalledExactlyOnceWith(ROOT);
  run.mockResolvedValueOnce(failed("internal_error", "Couldn’t update .git/info/exclude: permission denied."));
  expect(await bridge.write({ root: ROOT, op: "setStorage", storage: "repo" })).toEqual({ kind: "error", message: "Couldn’t update .git/info/exclude: permission denied." });
  expect(run).toHaveBeenLastCalledWith(ROOT, ["--storage", "repo"]);
  expect(storageWritten).toHaveBeenCalledTimes(1);
});

// ARCHITECTURE §7 'Storage writes': the CLI wrote the mode even when the page closed meanwhile, so the group still
// reads again; only the closed page gets no answer.
test("a storage write that finishes after the session ended still has the group read again", async () => {
  for (const [request, result] of [
    [{ root: ROOT, op: "setStorage", storage: "local" }, ok({ repo: ROOT, serve: [], changed: true, storage: "local" })],
    [{ root: ROOT, op: "setStorage", storage: "local", gitInit: true }, failed("cleanup_failed", "cli words")],
  ] as const) {
    storageWritten.mockClear();
    const later = deferred<CliRun>();
    run.mockReturnValueOnce(later.promise);
    const reply = bridge.write(request);
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    bridge.clear();
    later.resolve(result);
    expect(await reply, JSON.stringify(request)).toEqual({ kind: "unavailable" });
    expect(storageWritten, JSON.stringify(request)).toHaveBeenCalledExactlyOnceWith(ROOT);
    run.mockClear();
  }
});

// Only Keep out of Git carries the confirmation to create a repository, as `doan config --storage local --git-init`.
// A created repository is told by `written`.
test("a confirmed switch creates the repository through doan config and says so", async () => {
  run.mockResolvedValueOnce(ok({ repo: ROOT, serve: [], changed: true, storage: "local", written: [".git/", ".git/info/exclude", ".doan/config.json"] }));
  expect(await bridge.write({ root: ROOT, op: "setStorage", storage: "local", gitInit: true })).toEqual({ kind: "config", root: ROOT, tokenCss: null, serve: [], changed: true, storage: "local", repositoryCreated: true });
  expect(run).toHaveBeenLastCalledWith(ROOT, ["--storage", "local", "--git-init"]);
  expect(storageWritten).toHaveBeenCalledExactlyOnceWith(ROOT);
  // A repository found meanwhile is used as it is: --git-init then creates nothing, and nothing says it did.
  run.mockResolvedValueOnce(ok({ repo: ROOT, serve: [], changed: true, storage: "local", written: [".git/info/exclude"] }));
  expect(await bridge.write({ root: ROOT, op: "setStorage", storage: "local", gitInit: true })).not.toHaveProperty("repositoryCreated");
  for (const request of [{ root: ROOT, op: "setStorage", storage: "repo", gitInit: true }, { root: ROOT, op: "setStorage", storage: "local", gitInit: "yes" }, { root: ROOT, op: "setStorage", storage: "local", gitInit: false }]) {
    expect(await bridge.write(request), JSON.stringify(request)).toEqual({ kind: "unavailable" });
  }
  expect(run).toHaveBeenCalledTimes(2);
});

// The login shell is read before the project is checked: a project removed or re-rooted, or a page closed, while it is
// read gets no repository. A project still there runs with that environment.
test("a project removed while the git environment is read gets no repository", async () => {
  const env = deferred<{ PATH?: string }>();
  const gitEnv = vi.fn(() => env.promise);
  bridge = createConfigBridge({ run, pick, epoch: root => epochs.get(root) ?? null, storageWritten, gitEnv });
  const reply = bridge.write({ root: ROOT, op: "setStorage", storage: "local", gitInit: true });
  await vi.waitFor(() => expect(gitEnv).toHaveBeenCalledTimes(1));
  epochs.delete(ROOT);
  env.resolve({ PATH: "/login/bin" });
  expect(await reply).toEqual({ kind: "unavailable" });
  expect(run).not.toHaveBeenCalled();
  expect(storageWritten).not.toHaveBeenCalled();
  epochs.set(ROOT, 2);
  run.mockResolvedValueOnce(ok({ repo: ROOT, serve: [], changed: true, storage: "local", written: [".git/"] }));
  expect(await bridge.write({ root: ROOT, op: "setStorage", storage: "local", gitInit: true })).toMatchObject({ kind: "config", repositoryCreated: true });
  expect(run).toHaveBeenCalledExactlyOnceWith(ROOT, ["--storage", "local", "--git-init"], { PATH: "/login/bin" });
  // Other writes read no login shell.
  await bridge.write({ root: ROOT, op: "setStorage", storage: "repo" });
  expect(gitEnv).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenLastCalledWith(ROOT, ["--storage", "repo"]);
});

// The page's own sentences for a failed creation (one sentence for git init, naming any .git left behind), and
// the project read again: a .git left behind makes the folder a repository, so its reason goes.
test("a failed creation says why in Project Settings' words and has the project read again", async () => {
  const cases: [string, string][] = [
    ["git_missing", "Git isn’t installed, so Doan can’t create a repository here. Install the Command Line Tools with xcode-select --install, then choose Keep out of Git again."],
    ["git_init_failed", "Couldn’t create a Git repository here, so nothing changed."],
    ["cleanup_failed", `Couldn’t switch to Keep out of Git, and Doan couldn’t remove the Git repository it created at ${ROOT}/.git. Remove it or keep it, then try again.`],
  ];
  for (const [code, message] of cases) {
    storageWritten.mockClear();
    run.mockResolvedValueOnce(failed(code, "cli words"));
    expect(await bridge.write({ root: ROOT, op: "setStorage", storage: "local", gitInit: true }), code).toEqual({ kind: "error", message });
    expect(storageWritten, code).toHaveBeenCalledExactlyOnceWith(ROOT);
  }
});

test("refuses a malformed storage write without running the CLI", async () => {
  for (const request of [{ root: ROOT, op: "setStorage", storage: "unknown" }, { root: ROOT, op: "setStorage" }, { root: ROOT, op: "setStorage", storage: "local", more: 1 }, { root: "/other", op: "setStorage", storage: "local" }]) {
    expect(await bridge.write(request), JSON.stringify(request)).toEqual({ kind: "unavailable" });
  }
  expect(run).not.toHaveBeenCalled();
  expect(storageWritten).not.toHaveBeenCalled();
});

test("removes only a serve path the last read returned, as an absolute path", async () => {
  expect(await bridge.write({ root: ROOT, op: "removeServe", path: "styles" })).toEqual({ kind: "unavailable" });
  await bridge.read({ root: ROOT });
  expect(await bridge.write({ root: ROOT, op: "removeServe", path: "elsewhere" })).toEqual({ kind: "unavailable" });
  run.mockResolvedValueOnce(config([], "tokens.css", true));
  expect(await bridge.write({ root: ROOT, op: "removeServe", path: "styles" })).toMatchObject({ kind: "config", serve: [] });
  expect(run).toHaveBeenLastCalledWith(ROOT, ["--remove-serve", "/repo/styles"]);
  expect(await bridge.write({ root: ROOT, op: "removeServe", path: "styles" })).toEqual({ kind: "unavailable" });
});

test("the last read stays usable while a new read runs or fails", async () => {
  await bridge.read({ root: ROOT });
  const later = deferred<CliRun>();
  run.mockReturnValueOnce(later.promise);
  const reading = bridge.read({ root: ROOT });
  later.resolve(failed("invalid_config", "broken"));
  await reading;
  run.mockResolvedValueOnce(config([], undefined, true));
  expect(await bridge.write({ root: ROOT, op: "removeServe", path: "styles" })).toMatchObject({ kind: "config" });
});

test("writes to one root run one after another", async () => {
  const first = deferred<CliRun>();
  run.mockReturnValueOnce(first.promise);
  const a = bridge.write({ root: ROOT, op: "clearTokenCss" });
  const b = bridge.write({ root: ROOT, op: "clearTokenCss" });
  await Promise.resolve(); await Promise.resolve();
  expect(run).toHaveBeenCalledOnce();
  first.resolve(config([], undefined, true));
  await Promise.all([a, b]);
  expect(run).toHaveBeenCalledTimes(2);
});

test("clear forgets choices and reads (the Project Settings page unmounted)", async () => {
  await bridge.read({ root: ROOT });
  const chosen = await bridge.choose({ root: ROOT, kind: "serve" });
  if (chosen.kind !== "selected") throw new Error("not selected");
  bridge.clear();
  expect(await bridge.write({ root: ROOT, op: "addServe", choiceId: chosen.choiceId })).toEqual({ kind: "unavailable" });
  expect(await bridge.write({ root: ROOT, op: "removeServe", path: "styles" })).toEqual({ kind: "unavailable" });
});

test("a queued write rechecks the root epoch right before it runs", async () => {
  const slow = deferred<CliRun>();
  run.mockReturnValueOnce(slow.promise);
  const reading = bridge.read({ root: ROOT });
  const chosen = await bridge.choose({ root: ROOT, kind: "serve" });
  if (chosen.kind !== "selected") throw new Error("not selected");
  const writing = bridge.write({ root: ROOT, op: "addServe", choiceId: chosen.choiceId });
  epochs.set(ROOT, 2);
  slow.resolve(config([]));
  await reading;
  expect(await writing).toEqual({ kind: "unavailable" });
  expect(run).toHaveBeenCalledOnce();
});

test("a read that finished after its project was re-added does not fill the serve list", async () => {
  const slow = deferred<CliRun>();
  run.mockReturnValueOnce(slow.promise);
  const reading = bridge.read({ root: ROOT });
  await Promise.resolve();
  epochs.set(ROOT, 2);
  slow.resolve(config(["styles"]));
  await reading;
  expect(await bridge.write({ root: ROOT, op: "removeServe", path: "styles" })).toEqual({ kind: "unavailable" });
  expect(run).toHaveBeenCalledOnce();
});

test("a read still running when Settings closes does not refill the serve list", async () => {
  const slow = deferred<CliRun>();
  run.mockReturnValueOnce(slow.promise);
  const reading = bridge.read({ root: ROOT });
  // Let the queued read start its run before Settings closes.
  await Promise.resolve();
  expect(run).toHaveBeenCalledOnce();
  bridge.clear();
  slow.resolve(config(["styles"]));
  await reading;
  expect(await bridge.write({ root: ROOT, op: "removeServe", path: "styles" })).toEqual({ kind: "unavailable" });
  expect(run).toHaveBeenCalledOnce();
});

test("a picker sheet that finishes after Settings closes returns no choice", async () => {
  const sheet = deferred<string | null>();
  pick.mockReturnValueOnce(sheet.promise);
  const choosing = bridge.choose({ root: ROOT, kind: "serve" });
  bridge.clear();
  sheet.resolve("/repo/tokens/new.css");
  expect(await choosing).toEqual({ kind: "unavailable" });
});

test("a request queued before Settings closed does not run after it", async () => {
  const slow = deferred<CliRun>();
  run.mockReturnValueOnce(slow.promise);
  const reading = bridge.read({ root: ROOT });
  await Promise.resolve();
  const writing = bridge.write({ root: ROOT, op: "clearTokenCss" });
  bridge.clear();
  slow.resolve(config(["styles"]));
  await reading;
  expect(await writing).toEqual({ kind: "unavailable" });
  expect(run).toHaveBeenCalledOnce();
});

// `config:session-start`/`config:session-end` (and a replaced main
// renderer) call clear(); whatever an earlier dialog asked for answers unavailable.
describe("dialog session", () => {
  test("a read or choose answer that arrives after the dialog closed is dropped", async () => {
    bridge.clear();
    const reading = deferred<CliRun>();
    run.mockReturnValueOnce(reading.promise);
    const picking = deferred<string | null>();
    pick.mockReturnValueOnce(picking.promise);
    const read = bridge.read({ root: ROOT });
    const choice = bridge.choose({ root: ROOT, kind: "tokenCss" });
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
    bridge.clear();
    reading.resolve(config(["late"], "late.css"));
    picking.resolve("/repo/late.css");
    expect(await read).toEqual({ kind: "unavailable" });
    expect(await choice).toEqual({ kind: "unavailable" });
    expect(await bridge.write({ root: ROOT, op: "removeServe", path: "late" })).toEqual({ kind: "unavailable" });
  });

  test("a new dialog cannot use the previous dialog's choices or serve list", async () => {
    await bridge.read({ root: ROOT });
    const chosen = await bridge.choose({ root: ROOT, kind: "serve" });
    if (chosen.kind !== "selected") throw new Error("not selected");
    bridge.clear();
    expect(await bridge.write({ root: ROOT, op: "addServe", choiceId: chosen.choiceId })).toEqual({ kind: "unavailable" });
    expect(await bridge.write({ root: ROOT, op: "removeServe", path: "styles" })).toEqual({ kind: "unavailable" });
    expect(await bridge.read({ root: ROOT })).toMatchObject({ kind: "config", serve: ["styles"] });
  });
});

// A clone's Keep out of Git applied with `doan config --storage local` succeeds or names the CLI's code.
test("a storage write outside Project Settings answers success or the CLI's code", () => {
  expect(storageWrite(ok({ repo: ROOT, serve: [], changed: true, storage: "local" }))).toEqual({ ok: true });
  expect(storageWrite({ exitCode: 5, timedOut: false, stderr: "", stdout: JSON.stringify({ v: 1, ok: false, error: { code: "local_exclude_failed", message: "m", nextSteps: [] } }) })).toEqual({ ok: false, code: "local_exclude_failed" });
  expect(storageWrite({ exitCode: null, timedOut: true, stderr: "", stdout: "" })).toEqual({ ok: false, code: "internal_error" });
  expect(storageWrite({ exitCode: 0, timedOut: false, stderr: "", stdout: "garbage" })).toEqual({ ok: false, code: "internal_error" });
});

test("source choices are single-use, use the selected remote, and refresh the project group", async () => {
  pick.mockResolvedValue("/source");
  const choice = await bridge.choose({ root: ROOT, kind: "source" });
  if (choice.kind !== "selected") throw new Error("source sheet did not choose a folder");
  expect(await bridge.write({ root: ROOT, op: "setSource", choiceId: choice.choiceId, remote: "team/store" })).toMatchObject({ kind: "config" });
  expect(run).toHaveBeenCalledWith(ROOT, ["--source-folder", "/source", "--source-remote", "team/store"]);
  expect(await bridge.write({ root: ROOT, op: "setSource", choiceId: choice.choiceId })).toEqual({ kind: "unavailable" });
  expect(storageWritten).toHaveBeenCalledTimes(1);
});

test("canonicalizes symlinked source picks to .doan/source/ paths for tokenCss and serve", async () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-cfgbridge-")));
  try {
    const realSource = join(tmp, "real-source");
    const linkSource = join(tmp, "link-source");
    mkdirSync(join(realSource, "assets"), { recursive: true });
    writeFileSync(join(realSource, "tokens.css"), ":root{}");
    symlinkSync(realSource, linkSource);
    const linked = createConfigBridge({ run, pick, epoch: root => epochs.get(root) ?? null, sources: () => [{ path: realSource }] });
    pick.mockResolvedValueOnce(join(linkSource, "tokens.css"));
    const css = await linked.choose({ root: ROOT, kind: "tokenCss" });
    if (css.kind !== "selected") throw new Error("not selected");
    await linked.write({ root: ROOT, op: "setTokenCss", choiceId: css.choiceId });
    expect(run).toHaveBeenLastCalledWith(ROOT, ["--token-css", ".doan/source/tokens.css"]);
    pick.mockResolvedValueOnce(join(linkSource, "assets"));
    const serve = await linked.choose({ root: ROOT, kind: "serve" });
    if (serve.kind !== "selected") throw new Error("not selected");
    await linked.write({ root: ROOT, op: "addServe", choiceId: serve.choiceId });
    expect(run).toHaveBeenLastCalledWith(ROOT, ["--add-serve", ".doan/source/assets"]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

const TWO = ok({ repo: ROOT, serve: [".doan/sources/web/public"], tokenCss: ".doan/sources/web/tokens.css", changed: false,
  sources: [{ name: "web", remote: "github.com/acme/web" }, { name: "mobile", remote: "github.com/acme/mobile" }] });

test("passes on the configured sources and the CLI's guidance", async () => {
  const guidance = "Sources now have their own folders; change canvas links from ../source/ to ../sources/web/.";
  run.mockResolvedValueOnce(ok({ repo: ROOT, serve: [], changed: true, sources: [{ name: "web", remote: "github.com/acme/web" }, { name: "mobile", remote: "github.com/acme/mobile" }], guidance }));
  expect(await bridge.read({ root: ROOT })).toEqual({ kind: "config", root: ROOT, tokenCss: null, serve: [], changed: true,
    sources: [{ name: "web", remote: "github.com/acme/web" }, { name: "mobile", remote: "github.com/acme/mobile" }], guidance });
  run.mockResolvedValueOnce(ok({ repo: ROOT, serve: [], changed: false, sources: [{ remote: "github.com/acme/web" }] }));
  expect(await bridge.read({ root: ROOT })).toEqual({ kind: "config", root: ROOT, tokenCss: null, serve: [], changed: false, sources: [{ remote: "github.com/acme/web" }] });
  for (const sources of ["web", [{ name: 1, remote: "github.com/acme/web" }], [{ name: "web" }]]) {
    run.mockResolvedValueOnce(ok({ repo: ROOT, serve: [], changed: false, sources }));
    expect(await bridge.read({ root: ROOT }), JSON.stringify(sources)).toEqual({ kind: "error", message: "doan config returned an unexpected result." });
  }
});

test("adds a source from a single-use folder choice with its repository and name", async () => {
  pick.mockResolvedValue("/code/mobile");
  const choice = await bridge.choose({ root: ROOT, kind: "source" });
  if (choice.kind !== "selected") throw new Error("not selected");
  expect(await bridge.write({ root: ROOT, op: "addSource", choiceId: choice.choiceId, remote: "acme/mobile", name: "app" })).toMatchObject({ kind: "config" });
  expect(run).toHaveBeenLastCalledWith(ROOT, ["--add-source", "/code/mobile", "--source-remote", "acme/mobile", "--source-name", "app"]);
  expect(await bridge.write({ root: ROOT, op: "addSource", choiceId: choice.choiceId })).toEqual({ kind: "unavailable" });
  const plain = await bridge.choose({ root: ROOT, kind: "source" });
  if (plain.kind !== "selected") throw new Error("not selected");
  await bridge.write({ root: ROOT, op: "addSource", choiceId: plain.choiceId });
  expect(run).toHaveBeenLastCalledWith(ROOT, ["--add-source", "/code/mobile"]);
  expect(storageWritten).toHaveBeenCalledTimes(2);
  const forged = await bridge.choose({ root: ROOT, kind: "source" });
  if (forged.kind !== "selected") throw new Error("not selected");
  for (const extra of [{ remote: 1 }, { name: null }, { other: "x" }]) {
    expect(await bridge.write({ root: ROOT, op: "addSource", choiceId: forged.choiceId, ...extra }), JSON.stringify(extra)).toEqual({ kind: "unavailable" });
  }
});

test("removes a named source's serve path as the read spelled it", async () => {
  run.mockResolvedValue(TWO);
  await bridge.read({ root: ROOT });
  await bridge.write({ root: ROOT, op: "removeServe", path: ".doan/sources/web/public" });
  expect(run).toHaveBeenLastCalledWith(ROOT, ["--remove-serve", ".doan/sources/web/public"]);
});

test("writes a pick inside any linked source as that source's virtual path", async () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-cfgbridge-")));
  try {
    const web = join(tmp, "web"), mobile = join(tmp, "mobile"), v2 = join(tmp, "v2");
    for (const dir of [web, mobile, v2]) { mkdirSync(join(dir, "assets"), { recursive: true }); writeFileSync(join(dir, "tokens.css"), ":root{}"); }
    symlinkSync(mobile, join(tmp, "mobile-link"));
    const linked = createConfigBridge({ run, pick, epoch: root => epochs.get(root) ?? null, sources: () => [{ name: "web", path: web }, { name: "mobile", path: mobile }] });
    pick.mockResolvedValueOnce(join(tmp, "mobile-link", "tokens.css"));
    const css = await linked.choose({ root: ROOT, kind: "tokenCss" });
    if (css.kind !== "selected") throw new Error("not selected");
    await linked.write({ root: ROOT, op: "setTokenCss", choiceId: css.choiceId });
    expect(run).toHaveBeenLastCalledWith(ROOT, ["--token-css", ".doan/sources/mobile/tokens.css"]);
    pick.mockResolvedValueOnce(join(web, "assets"));
    const serve = await linked.choose({ root: ROOT, kind: "serve" });
    if (serve.kind !== "selected") throw new Error("not selected");
    await linked.write({ root: ROOT, op: "addServe", choiceId: serve.choiceId });
    expect(run).toHaveBeenLastCalledWith(ROOT, ["--add-serve", ".doan/sources/web/assets"]);
    pick.mockResolvedValueOnce(join(v2, "tokens.css"));
    const outside = await linked.choose({ root: ROOT, kind: "tokenCss" });
    if (outside.kind !== "selected") throw new Error("not selected");
    await linked.write({ root: ROOT, op: "setTokenCss", choiceId: outside.choiceId });
    expect(run).toHaveBeenLastCalledWith(ROOT, ["--token-css", join(v2, "tokens.css")]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// A relink or removal is pinned to a row of the last read, checked against a fresh read inside the root's queue: a name
// reused for another repository meanwhile, or a source removed meanwhile, is never the one written.
const ONE_ROW = ok({ repo: ROOT, serve: [], changed: false, sources: [{ remote: "github.com/acme/web" }] });
async function sourceChoice(path = "/code/mobile"): Promise<string> {
  pick.mockResolvedValue(path);
  const choice = await bridge.choose({ root: ROOT, kind: "source" });
  if (choice.kind !== "selected") throw new Error("not selected");
  return choice.choiceId;
}
const writes = () => run.mock.calls.filter(([, args]) => args.length > 0).map(([, args]) => args);

test("relinks a source the last read named by its confirmed repository, by name or repository", async () => {
  run.mockResolvedValue(TWO);
  expect(await bridge.write({ root: ROOT, op: "setSource", choiceId: await sourceChoice(), name: "mobile" })).toEqual({ kind: "unavailable" });
  await bridge.read({ root: ROOT });
  expect(await bridge.write({ root: ROOT, op: "setSource", choiceId: await sourceChoice(), name: "mobile" })).toMatchObject({ kind: "config" });
  expect(await bridge.write({ root: ROOT, op: "setSource", choiceId: await sourceChoice(), remote: "Acme/Mobile" })).toMatchObject({ kind: "config" });
  for (const target of [{ name: "tablet" }, { name: "web", remote: "acme/web" }, { name: 3 }]) {
    expect(await bridge.write({ root: ROOT, op: "setSource", choiceId: await sourceChoice(), ...target }), JSON.stringify(target)).toEqual({ kind: "unavailable" });
  }
  expect(writes()).toEqual([["--source-folder", "/code/mobile", "--source-remote", "acme/mobile"], ["--source-folder", "/code/mobile", "--source-remote", "acme/mobile"]]);
});

test("a relink naming a repository the last read lacks is refused in the CLI's words without a write", async () => {
  run.mockResolvedValue(ONE_ROW);
  await bridge.read({ root: ROOT });
  expect(await bridge.write({ root: ROOT, op: "setSource", choiceId: await sourceChoice("/code/fork"), remote: "someone/web" }))
    .toEqual({ kind: "error", message: "--source-remote must match a configured repository" });
  expect(writes()).toEqual([]);
});

test("a relink by a name another repository took since the last read writes nothing", async () => {
  run.mockResolvedValue(TWO);
  await bridge.read({ root: ROOT });
  run.mockResolvedValue(ok({ repo: ROOT, serve: [], changed: false, sources: [{ name: "web", remote: "github.com/acme/web" }, { name: "mobile", remote: "github.com/acme/tablet" }] }));
  expect(await bridge.write({ root: ROOT, op: "setSource", choiceId: await sourceChoice(), name: "mobile" }))
    .toEqual({ kind: "error", message: "No configured source has that name or repository" });
  expect(writes()).toEqual([]);
});

test("a relink of a source removed since the last read does not link it again as a first source", async () => {
  run.mockResolvedValue(ONE_ROW);
  await bridge.read({ root: ROOT });
  run.mockResolvedValue(config([]));
  expect(await bridge.write({ root: ROOT, op: "setSource", choiceId: await sourceChoice("/code/web"), remote: "acme/web" }))
    .toEqual({ kind: "error", message: "No configured source has that name or repository" });
  expect(await bridge.write({ root: ROOT, op: "setSource", choiceId: await sourceChoice("/code/web") })).toMatchObject({ kind: "config" });
  expect(writes()).toEqual([["--source-folder", "/code/web"]]);
});

test("removes a source the last read named by its confirmed repository, and has the group read again", async () => {
  expect(await bridge.write({ root: ROOT, op: "removeSource", source: "web" })).toEqual({ kind: "unavailable" });
  run.mockResolvedValue(TWO);
  await bridge.read({ root: ROOT });
  expect(await bridge.write({ root: ROOT, op: "removeSource", source: "mobile" })).toMatchObject({ kind: "config" });
  expect(storageWritten).toHaveBeenCalledOnce();
  run.mockResolvedValue(ONE_ROW);
  await bridge.read({ root: ROOT });
  expect(await bridge.write({ root: ROOT, op: "removeSource", source: "github.com/acme/web" })).toMatchObject({ kind: "config" });
  for (const request of [{ source: "tablet" }, { source: 1 }, { source: "web", extra: 1 }]) {
    expect(await bridge.write({ root: ROOT, op: "removeSource", ...request }), JSON.stringify(request)).toEqual({ kind: "unavailable" });
  }
  expect(writes()).toEqual([["--remove-source", "github.com/acme/mobile"], ["--remove-source", "github.com/acme/web"]]);
});

test("a removal by a name another repository took since the last read writes nothing", async () => {
  run.mockResolvedValue(TWO);
  await bridge.read({ root: ROOT });
  run.mockResolvedValue(ok({ repo: ROOT, serve: [], changed: false, sources: [{ name: "web", remote: "github.com/acme/other" }] }));
  expect(await bridge.write({ root: ROOT, op: "removeSource", source: "web" })).toEqual({ kind: "error", message: "No configured source has that name or repository" });
  expect(writes()).toEqual([]);
});

test("a first link still takes the folder's repository when the fresh read finds no source", async () => {
  run.mockResolvedValue(config([]));
  await bridge.read({ root: ROOT });
  expect(await bridge.write({ root: ROOT, op: "setSource", choiceId: await sourceChoice("/code/web"), remote: "acme/web" })).toMatchObject({ kind: "config" });
  expect(writes()).toEqual([["--source-folder", "/code/web", "--source-remote", "acme/web"]]);
});

// The project image (`doan config --thumbnail`): ImageWell's picker, a dropped file and Remove Image.
describe("project image", () => {
  const MAIN_IMAGE = "/main/.doan/thumbnail.png";
  const written = (cleared: boolean) => ok({ repo: ROOT, thumbnail: MAIN_IMAGE, cleared, changed: true, storage: "local" });
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-config-thumbnail-")));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  test("a picked image goes to the CLI by its choice id, and the written file is read again", async () => {
    pick.mockResolvedValueOnce("/Users/me/Pictures/logo.jpg");
    const chosen = await bridge.choose({ root: ROOT, kind: "thumbnail" });
    expect(chosen).toEqual({ kind: "selected", choiceId: expect.any(String), path: "/Users/me/Pictures/logo.jpg" });
    if (chosen.kind !== "selected") throw new Error("not selected");
    expect(pick).toHaveBeenLastCalledWith(ROOT, "thumbnail");
    run.mockResolvedValueOnce(written(false));
    expect(await bridge.write({ root: ROOT, op: "setThumbnail", choiceId: chosen.choiceId }))
      .toEqual({ kind: "thumbnail", root: ROOT, path: MAIN_IMAGE, cleared: false, storage: "local" });
    expect(run).toHaveBeenLastCalledWith(ROOT, ["--thumbnail", "/Users/me/Pictures/logo.jpg"]);
    expect(thumbnailWritten).toHaveBeenCalledExactlyOnceWith(ROOT);
    // A choice is used once and only for the kind it was made for.
    expect(await bridge.write({ root: ROOT, op: "setThumbnail", choiceId: chosen.choiceId })).toEqual({ kind: "unavailable" });
    const token = await bridge.choose({ root: ROOT, kind: "tokenCss" });
    if (token.kind !== "selected") throw new Error("not selected");
    expect(await bridge.write({ root: ROOT, op: "setThumbnail", choiceId: token.choiceId })).toEqual({ kind: "unavailable" });
  });

  test("a dropped file is checked again: an absolute path to a regular file, anywhere", async () => {
    const file = join(tmp, "outside.png");
    writeFileSync(file, "png");
    run.mockResolvedValueOnce(written(false));
    expect(await bridge.write({ root: ROOT, op: "setThumbnail", path: file })).toMatchObject({ kind: "thumbnail" });
    expect(run).toHaveBeenLastCalledWith(ROOT, ["--thumbnail", file]);
    const link = join(tmp, "link.png");
    symlinkSync(file, link);
    run.mockResolvedValueOnce(written(false));
    expect(await bridge.write({ root: ROOT, op: "setThumbnail", path: link })).toMatchObject({ kind: "thumbnail" });
    run.mockClear();
    mkdirSync(join(tmp, "folder.png"));
    for (const path of ["outside.png", join(tmp, "folder.png"), join(tmp, "missing.png"), `${file}\0`, 1, null]) {
      expect(await bridge.write({ root: ROOT, op: "setThumbnail", path }), String(path)).toEqual({ kind: "unavailable" });
    }
    expect(await bridge.write({ root: ROOT, op: "setThumbnail", path: file, choiceId: "x" })).toEqual({ kind: "unavailable" });
    expect(await bridge.write({ root: "/other", op: "setThumbnail", path: file })).toEqual({ kind: "unavailable" });
    expect(run).not.toHaveBeenCalled();
  });

  test("Remove Image clears through the CLI", async () => {
    run.mockResolvedValueOnce(written(true));
    expect(await bridge.write({ root: ROOT, op: "clearThumbnail" })).toEqual({ kind: "thumbnail", root: ROOT, path: MAIN_IMAGE, cleared: true, storage: "local" });
    expect(run).toHaveBeenLastCalledWith(ROOT, ["--thumbnail-clear"]);
    expect(thumbnailWritten).toHaveBeenCalledOnce();
    expect(await bridge.write({ root: ROOT, op: "clearThumbnail", path: "/x" })).toEqual({ kind: "unavailable" });
  });

  test("a refusal keeps the CLI's code and message, and reads nothing again", async () => {
    run.mockResolvedValueOnce(failed("image_animated", "The image is animated."));
    expect(await bridge.write({ root: ROOT, op: "clearThumbnail" })).toEqual({ kind: "error", code: "image_animated", message: "The image is animated." });
    run.mockResolvedValueOnce(ok({ repo: ROOT, serve: [], changed: false }));
    expect(await bridge.write({ root: ROOT, op: "clearThumbnail" })).toEqual({ kind: "error", message: "doan config returned an unexpected result." });
    run.mockResolvedValueOnce({ exitCode: null, timedOut: true, stdout: "", stderr: "" });
    expect(await bridge.write({ root: ROOT, op: "clearThumbnail" })).toEqual({ kind: "error", message: "doan config timed out after 10 s." });
    expect(thumbnailWritten).not.toHaveBeenCalled();
  });

  test("the picker asks for one image file, with options Windows honours", () => {
    expect(THUMBNAIL_DIALOG).toEqual({ title: "Choose Project Image", buttonLabel: "Choose", properties: ["openFile"], filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }] });
  });
});
