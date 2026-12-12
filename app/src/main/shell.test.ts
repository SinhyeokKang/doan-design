import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, inject, onTestFinished, test, vi } from "vitest";
import { projectKey } from "../renderer/homeCards";
import { canvasMtimes, startShell, type FolderFocus, type Shell, type ShellHooks } from "./shell";
import type { FolderState } from "./folderState";
import type { FolderEntry } from "./view";
import { pngHeader } from "./projectImage.fixture";

const cli = inject("doanCli");
// A row keeps its last listing's project image while not a list: its own root outside Git, and no main checkout for the
// fake CLI's `/c/.git`, which is no directory.
const ownImage = (root: string) => ({ kind: "available", root, path: join(root, ".doan", "thumbnail.png") });
const NO_MAIN = { kind: "unavailable", reason: "mainEmpty" };
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-shell-test-")));
let count = 0;
const shells: Shell[] = [];

afterEach(async () => {
  await Promise.all(shells.splice(0).map((shell) => shell.dispose()));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function dir(): string {
  const path = join(tmp, `d${count++}`);
  mkdirSync(path);
  return path;
}

function writeRepo(root: string, config = '{"v":1}'): string {
  mkdirSync(join(root, ".doan"), { recursive: true });
  writeFileSync(join(root, ".doan", "config.json"), config);
  mkdirSync(join(root, ".doan/canvases"), { recursive: true });
  writeFileSync(join(root, ".doan/canvases", "a.html"), "<!doctype html><title>A</title>");
  return root;
}

interface Started {
  shell: Shell;
  changes: FolderEntry[][];
  foldersFile: string;
}

async function start(cliPath = cli, onEntries?: (entries: FolderEntry[]) => void, hooks?: ShellHooks): Promise<Started> {
  const foldersFile = join(dir(), "folders.json");
  const changes: FolderEntry[][] = [];
  const shell = await startShell(foldersFile, cliPath, (entries) => {
    changes.push(entries);
    onEntries?.(entries);
  }, hooks);
  shells.push(shell);
  return { shell, changes, foldersFile };
}

function saved(foldersFile: string): unknown {
  try {
    return JSON.parse(readFileSync(foldersFile, "utf8"));
  } catch {
    return [];
  }
}

describe("opening a picked folder", () => {
  test("a subfolder of a broken repo is refused with the CLI's message", async () => {
    const root = writeRepo(dir(), "{");
    const { shell, foldersFile } = await start();
    const opened = await shell.open(join(root, ".doan/canvases"));
    expect(opened).toEqual({ refused: expect.stringContaining("Cannot read config") });
    expect(shell.entries()).toEqual([]);
    expect(saved(foldersFile)).toEqual([]);
  });

  // `.doan/` without config.json is not a repo marker for the CLI (ARCHITECTURE §13).
  test("a subfolder with only .doan/ inside a broken repo is refused", async () => {
    const root = writeRepo(dir(), "{");
    const sub = join(root, "sub");
    mkdirSync(join(sub, ".doan"), { recursive: true });
    const { shell } = await start();
    expect(await shell.open(sub)).toEqual({ refused: expect.stringContaining("Cannot read config") });
    expect(shell.entries()).toEqual([]);
  });

  test("the root of a broken repo is stored and shows its error", async () => {
    const root = writeRepo(dir(), "{");
    const { shell, foldersFile } = await start();
    expect(await shell.open(root)).toEqual({ root });
    expect(shell.entries()).toEqual([expect.objectContaining({ path: root })]);
    expect(saved(foldersFile)).toEqual([root]);
  });

  test("a missing CLI refuses the pick instead of storing it", async () => {
    const root = writeRepo(dir());
    const { shell } = await start(join(tmp, "no-such-doan"));
    expect(await shell.open(root)).toEqual({ refused: expect.stringMatching(/^doan command error/) });
    expect(shell.entries()).toEqual([]);
  });

  test("a folder that is gone after the dialog is reported, not opened", async () => {
    const { shell } = await start();
    const gone = join(tmp, "gone");
    expect(await shell.open(gone)).toEqual({ refused: `Project not found: ${gone}` });
    const file = join(dir(), "file.txt");
    writeFileSync(file, "x");
    expect(await shell.open(file)).toEqual({ refused: `Project not found: ${file}` });
    expect(shell.entries()).toEqual([]);
  });
});

const until = { timeout: 5000, interval: 20 };

function latest(changes: FolderEntry[][]): FolderEntry[] {
  return changes.at(-1) ?? [];
}

// Wraps the real CLI so `--repo` reads (the shell's re-reads, not the
// cwd run of `open`) wait until `gate` exists, then mark `done`.
function gatedCli(): { path: string; gate: string; done: string } {
  const base = dir();
  const gate = join(base, "gate");
  const done = join(base, "done");
  const path = join(base, "doan");
  writeFileSync(
    path,
    `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = "--repo" ]; then
    while [ ! -e '${gate}' ]; do sleep 0.02; done
    '${cli}' "$@"; status=$?
    touch '${done}'
    exit $status
  fi
done
exec '${cli}' "$@"
`,
  );
  chmodSync(path, 0o755);
  return { path, gate, done };
}

describe("shell races", () => {
  test("the same root opened twice at once is one folder", async () => {
    const root = writeRepo(dir());
    const { shell, foldersFile } = await start();
    expect(await Promise.all([shell.open(root), shell.open(join(root, ".doan/canvases"))])).toEqual([{ root }, { root }]);
    expect(shell.entries().map((entry) => entry.path)).toEqual([root]);
    expect(saved(foldersFile)).toEqual([root]);
  });


  test("a read that finishes after its folder was removed changes nothing", async () => {
    const root = writeRepo(dir());
    const other = writeRepo(dir());
    const gated = gatedCli();
    const { shell, changes } = await start(gated.path);
    await shell.open(root);
    expect(shell.entries()).toEqual([{ path: root, kind: "loading", projectImage: ownImage(root) }]);
    await shell.remove([root]);
    const afterRemove = changes.length;
    writeFileSync(gated.gate, "");
    await vi.waitFor(() => expect(existsSync(gated.done)).toBe(true), until);
    // Opening another folder spawns new CLI runs only after the late read's
    // process has exited, so its result is handled before these changes.
    await shell.open(other);
    await vi.waitFor(() => expect(latest(changes)).toEqual([expect.objectContaining({ path: other, kind: "list" })]), until);
    for (const entries of changes.slice(afterRemove)) {
      expect(entries.map((entry) => entry.path)).toEqual([other]);
    }
  });

  test("re-opening a folder that came back watches it again", async () => {
    const root = writeRepo(dir());
    const { shell, changes } = await start();
    await shell.open(root);
    await vi.waitFor(() => expect(latest(changes)).toEqual([expect.objectContaining({ path: root, kind: "list" })]), until);
    rmSync(root, { recursive: true, force: true });
    await vi.waitFor(() => expect(latest(changes)).toEqual([{ path: root, kind: "notFound", projectImage: ownImage(root) }]), until);
    writeRepo(root);
    // An already stored folder still resolves to its root, so a caller can show it.
    expect(await shell.open(root)).toEqual({ root });
    await vi.waitFor(() => expect(latest(changes)).toEqual([expect.objectContaining({ path: root, kind: "list" })]), until);
    writeFileSync(join(root, ".doan/canvases", "b.html"), "<!doctype html><title>B</title>");
    await vi.waitFor(() => {
      const [entry] = latest(changes);
      expect(entry?.kind === "list" && entry.canvases.map((canvas) => canvas.path)).toEqual([".doan/canvases/a.html", ".doan/canvases/b.html"]);
    }, until);
  });
});

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type ListEntry = Extract<FolderEntry, { kind: "list" }>;

function listed(entries: FolderEntry[], root: string): ListEntry | undefined {
  const entry = entries.find((candidate) => candidate.path === root);
  return entry?.kind === "list" ? entry : undefined;
}

function rev(changes: FolderEntry[][], root: string): number | undefined {
  return listed(latest(changes), root)?.servedRev;
}

function has(entry: ListEntry | undefined, path: string): boolean {
  return entry?.canvases.some((canvas) => canvas.path === path) ?? false;
}

function rowRev(changes: FolderEntry[][], root: string, path: string): number | undefined {
  return listed(latest(changes), root)?.canvases.find((canvas) => canvas.path === path)?.rev;
}

// Wraps the real CLI so each `--repo` read (the shell's re-reads) is counted
// and waits while `hold` exists.
function countingCli(): { path: string; hold: string; reads: () => number } {
  const base = dir();
  const hold = join(base, "hold");
  const log = join(base, "log");
  const path = join(base, "doan");
  writeFileSync(
    path,
    `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = "--repo" ]; then
    echo x >> '${log}'
    while [ -e '${hold}' ]; do sleep 0.02; done
    exec '${cli}' "$@"
  fi
done
exec '${cli}' "$@"
`,
  );
  chmodSync(path, 0o755);
  const reads = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").length - 1 : 0);
  return { path, hold, reads };
}

// Holds every `doan ls` of one folder until `release()`, so the test decides when that folder's first list lands.
function holdingCli(held: string): { path: string; release: () => void } {
  const base = dir();
  const hold = join(base, "hold");
  const path = join(base, "doan");
  writeFileSync(hold, "");
  writeFileSync(
    path,
    `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = '${held}' ]; then
    while [ -e '${hold}' ]; do sleep 0.02; done
  fi
done
exec '${cli}' "$@"
`,
  );
  chmodSync(path, 0o755);
  return { path, release: () => rmSync(hold, { force: true }) };
}

function servedRepo(config: object): string {
  const root = writeRepo(dir(), JSON.stringify({ v: 1, ...config }));
  mkdirSync(join(root, "styles"));
  writeFileSync(join(root, "styles", "tokens.css"), "a{}");
  mkdirSync(join(root, "assets"));
  writeFileSync(join(root, "assets", "x.css"), "x{}");
  return root;
}

function atomicSave(path: string, content: string): void {
  writeFileSync(`${path}.tmp-save`, content);
  renameSync(`${path}.tmp-save`, path);
}

// Opens the folder, waits for its first list and lets the watcher settle.
async function opened(root: string, cliPath = cli, onEntries?: (entries: FolderEntry[]) => void): Promise<Started & { rev0: number }> {
  const started = await start(cliPath, onEntries);
  await started.shell.open(root);
  await vi.waitFor(() => expect(listed(latest(started.changes), root)).toBeDefined(), until);
  // Until nothing is published for 400 ms (bounded): a fixed sleep let a late
  // startup run land after `rev0` and fail a test expecting no bump.
  const deadline = Date.now() + 3_000;
  let seen = started.changes.length;
  let since = Date.now();
  while (Date.now() < deadline && Date.now() - since < 400) {
    await sleep(10);
    if (started.changes.length !== seen) {
      seen = started.changes.length;
      since = Date.now();
    }
  }
  const rev0 = rev(started.changes, root);
  if (rev0 === undefined) throw new Error("folder is not listed");
  return { ...started, rev0 };
}

describe("served revision", () => {
  test("a non-canvas .doan/canvases/ change publishes the new list together with the bump", async () => {
    const root = servedRepo({});
    const { changes, rev0 } = await opened(root);
    writeFileSync(join(root, ".doan/canvases", "b.html"), "<!doctype html><title>B</title>");
    writeFileSync(join(root, ".doan/canvases", "b.css"), "b{}");
    await vi.waitFor(() => expect(has(listed(latest(changes), root), ".doan/canvases/b.html")).toBe(true), until);
    const first = changes.map((entries) => listed(entries, root)).find((entry) => has(entry, ".doan/canvases/b.html"));
    expect(first?.servedRev).toBe(rev0 + 1);
    await sleep(500);
    expect(rev(changes, root)).toBe(rev0 + 1);
  });

  test("scope is the listed serving scope, and empty for a root that is not open", async () => {
    const root = servedRepo({ tokenCss: "styles/tokens.css", serve: ["assets"] });
    const { shell } = await opened(root);
    expect(shell.scope(root)).toEqual([".doan/canvases", "assets", "styles/tokens.css"]);
    expect(shell.scope(join(root, "nope"))).toEqual([]);
  });

  test("a git HEAD change tells the read state and runs no doan ls, publishes nothing and bumps nothing", async () => {
    const counting = countingCli();
    const root = servedRepo({});
    mkdirSync(join(root, ".git"));
    writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    const changes: FolderEntry[][] = [], git: string[] = [];
    const shell = await startShell(join(dir(), "folders.json"), counting.path, entries => { changes.push(entries); }, { git: at => { git.push(at); } });
    shells.push(shell);
    await shell.open(root);
    await vi.waitFor(() => expect(listed(latest(changes), root)).toBeDefined(), until);
    await sleep(600);
    const reads = counting.reads(), published = changes.length;
    writeFileSync(join(root, ".git", "HEAD.lock"), "ref: refs/heads/other\n");
    renameSync(join(root, ".git", "HEAD.lock"), join(root, ".git", "HEAD"));
    await vi.waitFor(() => expect(git).toContain(root), until);
    await sleep(500);
    expect(counting.reads()).toBe(reads);
    expect(changes.length).toBe(published);
  });

  test("an atomic tokenCss save bumps without running doan ls", async () => {
    const counting = countingCli();
    const root = servedRepo({ tokenCss: "styles/tokens.css" });
    const { changes, rev0 } = await opened(root, counting.path);
    const reads = counting.reads();
    atomicSave(join(root, "styles", "tokens.css"), "b{}");
    await vi.waitFor(() => expect(rev(changes, root)).toBe(rev0 + 1), until);
    await sleep(500);
    expect(rev(changes, root)).toBe(rev0 + 1);
    expect(counting.reads()).toBe(reads);
  });

  test("a serve file change bumps without running doan ls", async () => {
    const counting = countingCli();
    const root = servedRepo({ serve: ["assets"] });
    const { changes, rev0 } = await opened(root, counting.path);
    const reads = counting.reads();
    writeFileSync(join(root, "assets", "x.css"), "y{}");
    await vi.waitFor(() => expect(rev(changes, root)).toBe(rev0 + 1), until);
    await sleep(500);
    expect(counting.reads()).toBe(reads);
  });

  // `doan ls` reports the same scope afterwards, so only the watcher can tell.
  test("a serve directory at the root that is replaced bumps", async () => {
    const root = servedRepo({ serve: ["dist"] });
    mkdirSync(join(root, "dist"));
    writeFileSync(join(root, "dist", "a.css"), "a{}");
    const { changes, rev0 } = await opened(root);
    rmSync(join(root, "dist"), { recursive: true });
    mkdirSync(join(root, "dist"));
    writeFileSync(join(root, "dist", "a.css"), "b{}");
    await vi.waitFor(() => expect(rev(changes, root)).toBeGreaterThan(rev0), until);
  });

  test.each<[string, object]>([
    ["no serve", {}],
    ["serve pointing at .doan", { serve: [".doan"] }],
  ])("a .doan/ change re-reads without a bump (%s)", async (_label, config) => {
    const counting = countingCli();
    const root = servedRepo(config);
    const { changes, rev0 } = await opened(root, counting.path);
    const reads = counting.reads();
    const published = changes.length;
    writeFileSync(join(root, ".doan", "notes.txt"), "");
    await vi.waitFor(() => expect(changes.length).toBeGreaterThan(published), until);
    await sleep(500);
    expect(counting.reads()).toBeGreaterThan(reads);
    expect(rev(changes, root)).toBe(rev0);
  });

  // The bump must not reach the renderer before the server serves the new scope.
  test("a serve entry added to config bumps once the server serves it", async () => {
    const root = servedRepo({});
    const fetched: Promise<number>[] = [];
    let last: number | undefined;
    const { changes, rev0 } = await opened(root, cli, (entries) => {
      const entry = listed(entries, root);
      if (entry === undefined || entry.servedRev === last) return;
      last = entry.servedRev;
      const url = entry.canvases[0]?.url.replace(/\.doan\/canvases\/a\.html$/, "assets/x.css");
      if (url) fetched.push(fetch(url).then((response) => response.status));
    });
    fetched.length = 0;
    writeFileSync(join(root, ".doan", "config.json"), JSON.stringify({ v: 1, serve: ["assets"] }));
    await vi.waitFor(() => expect(rev(changes, root)).toBe(rev0 + 1), until);
    expect(await Promise.all(fetched)).toEqual([200]);
  });

  test("changes less than 200 ms apart end in one bump", async () => {
    const root = servedRepo({ serve: ["assets"] });
    const { changes, rev0 } = await opened(root);
    for (let i = 0; i < 4; i++) {
      writeFileSync(join(root, ".doan/canvases", `b${i}.html`), "<!doctype html>");
      writeFileSync(join(root, ".doan/canvases", `b${i}.css`), "b{}");
      await sleep(40);
    }
    await vi.waitFor(() => expect(has(listed(latest(changes), root), ".doan/canvases/b3.html")).toBe(true), until);
    await sleep(500);
    expect(rev(changes, root)).toBe(rev0 + 1);
  });

  test(".doan/canvases/ and a serve file changing together end in one read and one bump", async () => {
    const counting = countingCli();
    const root = servedRepo({ serve: ["assets"] });
    const { changes, rev0 } = await opened(root, counting.path);
    const reads = counting.reads();
    writeFileSync(join(root, ".doan/canvases", "b.html"), "<!doctype html>");
    writeFileSync(join(root, "assets", "x.css"), "y{}");
    await vi.waitFor(() => expect(has(listed(latest(changes), root), ".doan/canvases/b.html")).toBe(true), until);
    await sleep(500);
    expect(rev(changes, root)).toBe(rev0 + 1);
    expect(counting.reads()).toBe(reads + 1);
  });

  test("a serve change while a .doan/canvases/ read is running keeps its bump", async () => {
    const counting = countingCli();
    const root = servedRepo({ serve: ["assets"] });
    const { changes, rev0 } = await opened(root, counting.path);
    const reads = counting.reads();
    writeFileSync(counting.hold, "");
    writeFileSync(join(root, ".doan/canvases", "b.html"), "<!doctype html>");
    writeFileSync(join(root, ".doan/canvases", "b.css"), "b{}");
    await vi.waitFor(() => expect(counting.reads()).toBe(reads + 1), until);
    writeFileSync(join(root, "assets", "x.css"), "y{}");
    // Past the debounce, so the serve change is queued behind the running read.
    await sleep(400);
    unlinkSync(counting.hold);
    await vi.waitFor(() => expect(rev(changes, root)).toBe(rev0 + 2), until);
    const first = changes.map((entries) => listed(entries, root)).find((entry) => has(entry, ".doan/canvases/b.html"));
    expect(first?.servedRev).toBe(rev0 + 1);
  });

  test("a discarded stale read keeps its bump and its row revisions", async () => {
    const counting = countingCli();
    const root = servedRepo({});
    const { shell, changes, rev0 } = await opened(root, counting.path);
    const reads = counting.reads();
    writeFileSync(counting.hold, "");
    writeFileSync(join(root, ".doan/canvases", "b.html"), "<!doctype html>");
    writeFileSync(join(root, ".doan/canvases", "b.css"), "b{}");
    await vi.waitFor(() => expect(counting.reads()).toBe(reads + 1), until);
    // Re-opening starts a newer read, so the watcher's read is discarded.
    await shell.open(root);
    await vi.waitFor(() => expect(counting.reads()).toBe(reads + 2), until);
    unlinkSync(counting.hold);
    await vi.waitFor(() => expect(has(listed(latest(changes), root), ".doan/canvases/b.html")).toBe(true), until);
    await sleep(500);
    expect(rev(changes, root)).toBe(rev0 + 1);
    // Only the discarded watcher read saw the name; the re-open read had none.
    expect(rowRev(changes, root, ".doan/canvases/b.html")).toBeGreaterThanOrEqual(1);
  });

  // Another canvas's save must not reload the open one: a reload would drop its view and selection for nothing.
  test.each<[string, (root: string) => void]>([
    ["a plain write", (root) => writeFileSync(join(root, ".doan/canvases", "b.html"), "<!doctype html><title>B2</title>")],
    ["a save through a temporary sibling", (root) => {
      writeFileSync(join(root, ".doan/canvases", "b.html.tmp.4242.0123456789ab"), "<!doctype html><title>B2</title>");
      renameSync(join(root, ".doan/canvases", "b.html.tmp.4242.0123456789ab"), join(root, ".doan/canvases", "b.html"));
    }],
  ])("a canvas change by %s moves only that row's revision", async (_label, change) => {
    const root = servedRepo({});
    writeFileSync(join(root, ".doan/canvases", "b.html"), "<!doctype html><title>B</title>");
    const { changes, rev0 } = await opened(root);
    const a = rowRev(changes, root, ".doan/canvases/a.html");
    const b = rowRev(changes, root, ".doan/canvases/b.html") ?? 0;
    change(root);
    await vi.waitFor(() => expect(rowRev(changes, root, ".doan/canvases/b.html")).toBeGreaterThan(b), until);
    await sleep(500);
    expect(rev(changes, root)).toBe(rev0);
    expect(rowRev(changes, root, ".doan/canvases/a.html")).toBe(a);
  });

  test("a non-canvas file under .doan/canvases/ bumps", async () => {
    const root = servedRepo({});
    const { changes, rev0 } = await opened(root);
    const a = rowRev(changes, root, ".doan/canvases/a.html");
    writeFileSync(join(root, ".doan/canvases", "style.css"), "a{}");
    await vi.waitFor(() => expect(rev(changes, root)).toBe(rev0 + 1), until);
    expect(rowRev(changes, root, ".doan/canvases/a.html")).toBe(a);
  });

  // The served path's own watcher dies with it; the re-arm reports the change.
  test("a nested serve directory deleted bumps", async () => {
    const root = servedRepo({ serve: ["web/dist"] });
    mkdirSync(join(root, "web", "dist"), { recursive: true });
    writeFileSync(join(root, "web", "dist", "a.css"), "a{}");
    const { changes, rev0 } = await opened(root);
    rmSync(join(root, "web", "dist"), { recursive: true });
    await vi.waitFor(() => expect(rev(changes, root)).toBeGreaterThan(rev0), until);
  });
});


describe("reopening stored folders", () => {
  test.each(["restored", "missing", "uninitialized"])("publishes loading then the CLI state when %s", async (state) => {
    const root = writeRepo(dir());
    const { shell, changes } = await opened(root);
    rmSync(root, { recursive: true, force: true });
    await vi.waitFor(() => expect(shell.entries()).toEqual([{ path: root, kind: "notFound", projectImage: ownImage(root) }]), until);
    if (state === "restored") writeRepo(root);
    if (state === "uninitialized") mkdirSync(root);
    const checkpoint = changes.length;
    await shell.reopen(root);
    expect(changes[checkpoint]).toEqual([{ path: root, kind: "loading", projectImage: ownImage(root) }]);
    const kind = state === "restored" ? "list" : state === "missing" ? "notFound" : "uninitialized";
    await vi.waitFor(() => expect(shell.entries()[0]?.kind).toBe(kind), until);
    if (state === "restored") {
      writeFileSync(join(root, ".doan/canvases", "b.html"), "<!doctype html>");
      await vi.waitFor(() => expect(has(listed(latest(changes), root), ".doan/canvases/b.html")).toBe(true), until);
    }
  });

  test("reopens CLI errors using the saved path", async () => {
    const root = writeRepo(dir());
    const executable = join(dir(), "doan");
    const foldersFile = join(dir(), "folders.json");
    writeFileSync(foldersFile, JSON.stringify([root]));
    const changes: FolderEntry[][] = [];
    const shell = await startShell(foldersFile, executable, (entries) => changes.push(entries));
    shells.push(shell);
    await vi.waitFor(() => expect(shell.entries()[0]?.kind).toBe("cliError"), until);
    writeFileSync(executable, `#!/bin/sh\nexec '${cli}' "$@"\n`);
    chmodSync(executable, 0o755);
    const checkpoint = changes.length;
    await shell.reopen(root);
    expect(changes[checkpoint]).toEqual([{ path: root, kind: "loading", projectImage: ownImage(root) }]);
    await vi.waitFor(() => expect(shell.entries()[0]?.kind).toBe("list"), until);
    expect(saved(foldersFile)).toEqual([root]);
  });

  test("ignores paths that are not open", async () => {
    const { shell, changes } = await start();
    await shell.reopen("/not-open");
    expect(shell.entries()).toEqual([]);
    expect(changes).toEqual([]);
  });

  test("two consecutive reopens leave only one active watcher", async () => {
    const counting = countingCli();
    const root = writeRepo(dir());
    const { shell, changes } = await opened(root, counting.path);
    await shell.reopen(root);
    await shell.reopen(root);
    await vi.waitFor(() => expect(shell.entries()[0]?.kind).toBe("list"), until);
    await sleep(500);
    const reads = counting.reads();
    writeFileSync(join(root, ".doan/canvases", "b.html"), "<!doctype html>");
    await vi.waitFor(() => expect(has(listed(latest(changes), root), ".doan/canvases/b.html")).toBe(true), until);
    await sleep(500);
    expect(counting.reads()).toBe(reads + 1);
  });
});

async function uninitialized(root: string, cliPath = cli, hooks?: ShellHooks) {
  const started = await start(cliPath, undefined, hooks);
  await started.shell.open(root);
  await vi.waitFor(() => expect(started.shell.entries()[0]?.kind).toBe("uninitialized"), until);
  return started;
}

// The stores keyed by root (canvas-seen.json, ui-state.json) move a symlink root's memory in the startup
// step before any folder is listed; when that step fails the shell lists the saved spelling for the run.
test("runs the startup step before the first list goes out, and lists the saved spelling when it fails", async () => {
  const real = realpathSync(writeRepo(dir())), link = join(dir(), "repo"); symlinkSync(real, link);
  const file = join(dir(), "folders.json"); writeFileSync(file, JSON.stringify([link]));
  const order: string[] = [];
  const shell = await startShell(file, cli, () => order.push("change"), { migrate: async aliases => { order.push(`migrate ${JSON.stringify([...aliases])}`); return true; } }); shells.push(shell);
  await vi.waitFor(() => expect(listed(shell.entries(), real)).toBeDefined(), until);
  expect(order[0]).toBe(`migrate ${JSON.stringify([[link, real]])}`);
  const kept = join(dir(), "folders.json"); writeFileSync(kept, JSON.stringify([link]));
  const failed = await startShell(kept, cli, () => {}, { migrate: async () => false }); shells.push(failed);
  await vi.waitFor(() => expect(listed(failed.entries(), link)).toBeDefined(), until);
  expect([...failed.spellings()]).toEqual([[real, link]]);
});

describe("project setup and upward refresh", () => {
  test("re-roots in place, saves order, forwards focus and serves and watches the parent", async () => {
    const root = dir(); const sub = join(root, "web"); mkdirSync(sub);
    const other = writeRepo(dir());
    const file = join(dir(), "folders.json");
    writeFileSync(file, JSON.stringify([sub, other]));
    const changes = vi.fn();
    const shell = await startShell(file, cli, changes); shells.push(shell);
    await vi.waitFor(() => expect(shell.entries()[0]?.kind).toBe("uninitialized"), until);
    writeRepo(root);
    await shell.reopen(sub);
    await vi.waitFor(() => expect(shell.entries().map(e => e.path)).toEqual([root, other]), until);
    await vi.waitFor(() => expect(saved(file)).toEqual([root, other]), until);
    expect(changes).toHaveBeenCalledWith(expect.any(Array), { from: sub, root });
    await vi.waitFor(() => expect(listed(shell.entries(), root)).toBeDefined(), until);
    const entry = listed(shell.entries(), root);
    expect(await fetch(entry?.canvases[0]?.url ?? "").then(r => r.status)).toBe(200);
    writeFileSync(join(root, ".doan/canvases", "b.html"), "<!doctype html><title>B</title>");
    await vi.waitFor(() => expect(has(listed(shell.entries(), root), ".doan/canvases/b.html")).toBe(true), until);
    expect(shell.epoch(sub)).toBeNull();
  });

  // A re-root drops the stored root, so main runs the old root's clean-up before the list goes out, on a re-read and
  // right before Set Up.
  test.each(["re-read", "setup"])("a re-root reports the old root as left before the list goes out (%s)", async (site) => {
    const root = dir(); const sub = join(root, "web"); mkdirSync(sub);
    let published = -1;
    const left = vi.fn(() => { published = changes.length; });
    const { shell, changes } = await uninitialized(sub, cli, { left });
    writeRepo(root);
    if (site === "setup") expect(await shell.initialize(sub, null)).toMatchObject({ kind: "rerooted", root });
    else await shell.reopen(sub);
    await vi.waitFor(() => expect(shell.entries().map(e => e.path)).toEqual([root]), until);
    expect(left).toHaveBeenCalledTimes(1);
    expect(left).toHaveBeenCalledWith([sub], [expect.objectContaining({ path: sub })]);
    // No list without the old root had gone out yet.
    expect(changes.slice(0, published).every(entries => entries.some(e => e.path === sub))).toBe(true);
  });

  test("startup merges two stale children with an existing root without losing order", async () => {
    const root = writeRepo(dir()); const other = writeRepo(dir());
    const a = join(root, "a"); const b = join(root, "b"); mkdirSync(a); mkdirSync(b);
    const file = join(dir(), "folders.json"); writeFileSync(file, JSON.stringify([a, other, b, root]));
    const shell = await startShell(file, cli, () => {}); shells.push(shell);
    await vi.waitFor(() => expect(shell.entries().map(e => e.path)).toEqual([root, other]), until);
    await vi.waitFor(() => expect(saved(file)).toEqual([root, other]), until);
  });

  test("a broken ancestor becomes an error on the old row and never initializes", async () => {
    const root = dir(); const sub = join(root, "web"); mkdirSync(sub);
    const { shell, foldersFile } = await uninitialized(sub);
    writeRepo(root, "{");
    expect(await shell.initialize(sub, null)).toMatchObject({ kind: "unavailable" });
    // The CLI names the parent's config, the file to fix; the row stays the subfolder.
    expect(shell.entries()).toEqual([{ path: sub, kind: "error", message: expect.stringContaining("Cannot read config"), config: join(root, ".doan/config.json"), projectImage: ownImage(sub) }]);
    expect(saved(foldersFile)).toEqual([sub]);
    expect(existsSync(join(sub, ".doan"))).toBe(false);
  });

  test("init re-asks upward and reports re-root without creating a nested repo", async () => {
    const root = dir(); const sub = join(root, "web"); mkdirSync(sub);
    const { shell } = await uninitialized(sub); writeRepo(root);
    expect(await shell.initialize(sub, null)).toMatchObject({ kind: "rerooted", root });
    expect(existsSync(join(sub, ".doan"))).toBe(false);
  });

  // A re-root's notice says the target project's mode from the CLI's listing, nothing more outside Git, with an unknown
  // mode or from an older CLI. The temp folders are no Git repositories, so the other modes are rewritten in.
  const keep = (storage: string) => ` | sed -e 's/"storage":"[a-z]*"/"storage":"${storage}"/' -e 's/,"storageReason":"[a-z_]*"//'`;
  const drop = ` | sed -e 's/,"storageReason":"[a-z_]*"//' -e 's/"storageReason":"[a-z_]*",//' -e 's/,"storage":"[a-z]*"//' -e 's/"storage":"[a-z]*",//'`;
  test.each([
    ["local", keep("local"), "This folder is inside ROOT, which is already set up and keeps its Doan files out of Git."],
    ["repo", keep("repo"), "This folder is inside ROOT, which is already set up and includes its Doan files in Git."],
    ["outside Git", "", "This folder is inside ROOT, which is already set up."],
    ["unknown", keep("unknown"), "This folder is inside ROOT, which is already set up."],
    ["an older CLI", drop, "This folder is inside ROOT, which is already set up."],
  ])("a re-root says the target project's mode (%s)", async (label, filter, message) => {
    const root = dir(); const sub = join(root, "web"); mkdirSync(sub);
    const wrapper = join(dir(), "doan");
    writeFileSync(wrapper, `#!/bin/sh\nif [ "$1" = ls ]; then out=$('${cli}' "$@"); code=$?; printf '%s\\n' "$out"${filter}; exit $code; fi\nexec '${cli}' "$@"\n`); chmodSync(wrapper, 0o755);
    const { shell } = await uninitialized(sub, wrapper); writeRepo(root);
    expect(await shell.initialize(sub, null, label === "local" ? null : "local")).toEqual({ kind: "rerooted", root, message: message.replace("ROOT", root) });
  });

  test("initializes once for simultaneous requests, uses selected CSS and re-reads stored spelling", async () => {
    const root = dir(); const token = join(root, "tokens.css"); writeFileSync(token, ":root{}");
    const log = join(dir(), "calls"); const wrapper = join(dir(), "doan");
    writeFileSync(wrapper, `#!/bin/sh\nif [ "$1" = init ]; then echo x >> '${log}'; sleep 0.1; fi\nexec '${cli}' "$@"\n`); chmodSync(wrapper, 0o755);
    const { shell, foldersFile } = await uninitialized(root, wrapper);
    const results = await Promise.all([shell.initialize(root, token), shell.initialize(root, token)]);
    expect(results).toEqual([{ kind: "success" }, { kind: "success" }]);
    expect(readFileSync(log, "utf8")).toBe("x\n");
    expect(shell.entries()[0]?.kind).toBe("list");
    expect(saved(foldersFile)).toEqual([root]);
    expect(JSON.parse(readFileSync(join(root, ".doan/config.json"), "utf8")).tokenCss).toBe("tokens.css");
  });

  test("initializes a folder stored a moment ago, while its first read is still loading", async () => {
    const root = dir();
    const started = await start(cli);
    await started.shell.store([root]);
    expect(started.shell.entries()[0]?.kind).toBe("loading");
    expect(await started.shell.initialize(root, null)).toEqual({ kind: "success" });
    expect(started.shell.entries()[0]?.kind).toBe("list");
  });

  // A newer read of the same folder (the watcher, or a re-read on window focus) can start after setup's own read
  // before init and drop it as stale; setup then refused a folder that was still there and still uninitialized.
  test("setup is not refused when a newer read overtakes its read before init", async () => {
    const root = dir(); const { shell } = await uninitialized(root);
    const setup = shell.initialize(root, null);
    shell.rereadAll();
    expect(await setup).toEqual({ kind: "success" });
    expect(shell.entries()[0]).toMatchObject({ path: root, kind: "list" });
  });

  test("does not initialize closed, missing or already initialized folders", async () => {
    const root = dir(); const { shell } = await uninitialized(root);
    rmSync(root, { recursive: true });
    expect(await shell.initialize(root, null)).toMatchObject({ kind: "unavailable" });
    expect(shell.entries()[0]?.kind).toBe("notFound");
    expect(await shell.initialize(dir(), null)).toMatchObject({ kind: "unavailable" });
    const ready = writeRepo(dir()); await shell.open(ready);
    await vi.waitFor(() => expect(listed(shell.entries(), ready)).toBeDefined(), until);
    expect(await shell.initialize(ready, null)).toMatchObject({ kind: "unavailable" });
  });

  test("init failures retain the CLI error and app guidance", async () => {
    const root = dir(); const wrapper = join(dir(), "doan");
    writeFileSync(wrapper, `#!/bin/sh\nif [ "$1" = init ]; then echo '{"v":1,"ok":false,"error":{"code":"invalid_config","message":"bad config","nextSteps":["do not show"]}}'; exit 2; fi\nexec '${cli}' "$@"\n`); chmodSync(wrapper, 0o755);
    const { shell } = await uninitialized(root, wrapper);
    expect(await shell.initialize(root, null)).toEqual({ kind: "error", code: "invalid_config", message: "bad config", guidance: "Fix the project configuration, then try again." });
  });

  test("a local setup runs init --storage local and a refused one keeps the CLI's code and says what to do", async () => {
    const root = dir(); const wrapper = join(dir(), "doan"); const args = join(dir(), "args");
    writeFileSync(wrapper, `#!/bin/sh\nif [ "$1" = init ]; then echo "$@" > '${args}'; echo '{"v":1,"ok":false,"error":{"code":"local_not_git","message":"Not a Git repository.","nextSteps":[]}}'; exit 5; fi\nexec '${cli}' "$@"\n`); chmodSync(wrapper, 0o755);
    const { shell } = await uninitialized(root, wrapper);
    expect(await shell.initialize(root, null, "local")).toEqual({ kind: "error", code: "local_not_git", message: "This folder isn’t a Git repository, so Doan can’t keep its files out of Git.", guidance: "Choose Include in Git, or run git init here first." });
    expect(readFileSync(args, "utf8").trim()).toBe(`init --json --repo ${root} --storage local`);
  });

  // The watcher's read of init's own writes can overtake the post-init read and drop it as stale, so the post-init read
  // is repeated (a bounded number of times) until it is the newest.
  test("setup answers only once the row is listed, even when the watcher's read overtakes the post-init read", async () => {
    const root = dir(); const wrapper = join(dir(), "doan"); const marker = join(dir(), "inited"); const count = join(dir(), "count");
    writeFileSync(wrapper, `#!/bin/sh\nif [ "$1" = init ]; then '${cli}' "$@"; code=$?; : > '${marker}'; exit $code; fi\nif [ "$1" = ls ] && [ -f '${marker}' ]; then n=$(cat '${count}' 2>/dev/null || echo 0); n=$((n+1)); echo $n > '${count}'; if [ $n = 1 ]; then sleep 0.5; elif [ $n = 2 ]; then sleep 1.2; fi; fi\nexec '${cli}' "$@"\n`); chmodSync(wrapper, 0o755);
    const { shell } = await uninitialized(root, wrapper);
    expect(await shell.initialize(root, null)).toEqual({ kind: "success" });
    expect(shell.entries()[0]).toMatchObject({ path: root, kind: "list" });
  });

  // A CLI that answers ls from a marker: outside Git until the marker exists (a .git/ the setup left behind), and
  // records each init's arguments and the PATH and DEVELOPER_DIR it ran with.
  function gitInitCli(init: string): { path: string; args: string; env: string } {
    const base = dir(), path = join(base, "doan"), args = join(base, "args"), env = join(base, "env");
    writeFileSync(path, `#!/bin/sh
if [ "$1" = ls ]; then
  for last; do :; done
  [ "$last" = --json ] && last="$PWD"
  if [ -e "$last/.git" ]; then echo '{"v":1,"ok":false,"error":{"code":"repo_not_found","message":"No config","nextSteps":[]}}'; exit 2; fi
  echo '{"v":1,"ok":false,"error":{"code":"repo_not_found","message":"No config","nextSteps":[],"storageReason":"not_git"}}'; exit 2
fi
if [ "$1" = init ]; then printf '%s\\n' "$@" > '${args}'; printf '%s\\n%s\\n' "$PATH" "$DEVELOPER_DIR" > '${env}'; ${init}; fi
exit 9
`);
    chmodSync(path, 0o755);
    return { path, args, env };
  }

  test("a folder outside Git reads as not set up with notGit, except the home folder and above it", async () => {
    const root = dir(); const fake = gitInitCli("exit 9");
    const { shell } = await uninitialized(root, fake.path);
    await vi.waitFor(() => expect(shell.entries()).toEqual([{ path: root, kind: "uninitialized", notGit: true, projectImage: ownImage(root) }]), until);
    // Doan never creates a repository in the home folder or above it, so nothing plans one there.
    for (const home of [root, join(root, "ada")]) {
      const other = await uninitialized(root, fake.path, { home });
      await vi.waitFor(() => expect(other.shell.entries()).toEqual([{ path: root, kind: "uninitialized", projectImage: ownImage(root) }]), until);
    }
  });

  // The consent to create the repository the form showed reaches init as --git-init; the CLI runs git with the login
  // shell's PATH and clone's DEVELOPER_DIR (the same git clone would find).
  test("a setup that creates a repository passes --git-init and the git environment", async () => {
    const root = dir();
    const fake = gitInitCli(`mkdir '${root}/.git'; echo '{"v":1,"ok":true,"result":{"initialized":true,"repo":"${root}","created":[".git/"]}}'; exit 0`);
    const { shell } = await uninitialized(root, fake.path, { cliEnv: async () => ({ PATH: "/login/bin:/usr/bin", DEVELOPER_DIR: "/Dev" }) });
    await shell.initialize(root, null, "local", true);
    expect(readFileSync(fake.args, "utf8").trim().split("\n")).toEqual(["init", "--json", "--repo", root, "--storage", "local", "--git-init"]);
    expect(readFileSync(fake.env, "utf8").trim().split("\n")).toEqual(["/login/bin:/usr/bin", "/Dev"]);
  });

  // A failed setup that left a .git/ makes the folder read as inside Git: the form's .git/ line goes with notGit.
  test("a failed repository creation reads the folder again and names the .git it left", async () => {
    const root = dir();
    const fake = gitInitCli(`mkdir '${root}/.git'; echo '{"v":1,"ok":false,"error":{"code":"cleanup_failed","message":"Cannot remove ${root}/.git","nextSteps":[]}}'; exit 2`);
    const { shell } = await uninitialized(root, fake.path);
    expect(await shell.initialize(root, null, "local", true)).toEqual({ kind: "error", code: "cleanup_failed",
      message: `Setup failed, and Doan couldn’t remove the Git repository it created at ${root}/.git.`, guidance: "Remove it or keep it, then try again." });
    // The .git/ it left makes the folder its own main checkout, not set up.
    expect(shell.entries()).toEqual([{ path: root, kind: "uninitialized", projectImage: { kind: "unavailable", reason: "mainNotSetUp", main: root } }]);
  });

  test("a local setup refused in the home folder says Doan creates no repository there", async () => {
    const root = dir();
    const fake = gitInitCli(`echo '{"v":1,"ok":false,"error":{"code":"local_not_git","message":"Doan does not create a Git repository in your home folder","nextSteps":[]}}'; exit 5`);
    const { shell } = await uninitialized(root, fake.path, { home: root });
    expect(await shell.initialize(root, null, "local")).toEqual({ kind: "error", code: "local_not_git",
      message: "Doan doesn’t create a Git repository in your home folder.", guidance: "Choose Include in Git, or choose a folder inside it." });
  });

  // A later Set Up of the folder a Keep-out-of-Git setup made a repository of plans no .git/ and leaves it as it is. git
  // runs under a temporary HOME so the developer's own Git configuration plays no part.
  test("setting up the same folder again keeps the repository the first setup created", async () => {
    const root = dir();
    const home = process.env.HOME;
    process.env.HOME = dir();
    onTestFinished(() => { process.env.HOME = home; });
    const { shell } = await uninitialized(root);
    await vi.waitFor(() => expect(shell.entries()[0]).toEqual({ path: root, kind: "uninitialized", notGit: true, projectImage: ownImage(root) }), until);
    expect(await shell.initialize(root, null, "local", true)).toEqual({ kind: "success" });
    expect(shell.entries()[0]).toMatchObject({ path: root, kind: "list", storage: "local" });
    const head = statSync(join(root, ".git", "HEAD")).ino;
    expect(readFileSync(join(root, ".git", "info", "exclude"), "utf8")).toContain(".doan/");
    rmSync(join(root, ".doan", "config.json"));
    await shell.reopen(root);
    // Now inside its own repository (the row keeps the last Git common directory it saw), so nothing plans a new one.
    await vi.waitFor(() => expect(shell.entries()[0]).toMatchObject({ path: root, kind: "uninitialized" }), until);
    expect(shell.entries()[0]).not.toHaveProperty("notGit");
    expect(await shell.initialize(root, null, "local", true)).toEqual({ kind: "success" });
    expect(statSync(join(root, ".git", "HEAD")).ino).toBe(head);
  });

  test("init result.repo cannot replace the stored identity", async () => {
    const root = dir(); const wrapper = join(dir(), "doan");
    writeFileSync(wrapper, `#!/bin/sh\nif [ "$1" = init ]; then '${cli}' "$@" >/dev/null; echo '{"v":1,"ok":true,"result":{"initialized":false,"repo":"/forged","created":[]}}'; exit 0; fi\nexec '${cli}' "$@"\n`); chmodSync(wrapper, 0o755);
    const { shell, foldersFile } = await uninitialized(root, wrapper);
    expect(await shell.initialize(root, null)).toEqual({ kind: "success" });
    expect(shell.entries()[0]).toMatchObject({ path: root, kind: "list" });
    expect(saved(foldersFile)).toEqual([root]);
  });
});

describe("canvas mtimes", () => {
  test("a canvas deleted between doan ls and the stat has no value", async () => {
    const root = writeRepo(dir());
    const mtimes = await canvasMtimes(root, [".doan/canvases/a.html", ".doan/canvases/gone.html"]);
    expect(mtimes.get(".doan/canvases/a.html")).toBeTypeOf("number");
    expect(mtimes.has(".doan/canvases/gone.html")).toBe(false);
  });

  test("list entries carry each canvas mtime and the newest as changedAt", async () => {
    const root = writeRepo(dir());
    writeFileSync(join(root, ".doan/canvases", "b.html"), "<!doctype html><title>B</title>");
    const { shell } = await opened(root);
    const entry = listed(shell.entries(), root);
    const times = entry?.canvases.map((canvas) => canvas.mtimeMs) ?? [];
    expect(times).toHaveLength(2);
    for (const time of times) expect(time).toBeTypeOf("number");
    expect(entry?.changedAt).toBe(Math.max(...times.map(Number)));
  });
});

// Answers every `--repo` read from a mode file: `git` lists with a git field, `unreadable` fails without a `config`,
// anything else fails with a config error naming the folder's config.
function gitCli(): { path: string; mode: (value: string) => void } {
  const base = dir();
  const modeFile = join(base, "mode");
  const path = join(base, "doan");
  writeFileSync(modeFile, "git");
  writeFileSync(path, `#!/bin/sh
if [ "$(cat '${modeFile}')" = git ]; then
  printf '{"v":1,"ok":true,"result":{"root":"%s","scope":[".doan/canvases"],"canvases":[],"git":{"common":"/c/.git","branch":"main","worktrees":["%s"]}}}\\n' "$4" "$4"
  exit 0
fi
if [ "$(cat '${modeFile}')" = rel ]; then
  printf '{"v":1,"ok":true,"result":{"root":"%s","scope":[".doan/canvases"],"canvases":[],"git":{"common":"/c/.git","rel":"apps/a","worktrees":["%s"]}}}\\n' "$4" "$4"
  exit 0
fi
if [ "$(cat '${modeFile}')" = unreadable ]; then
  echo '{"v":1,"ok":false,"error":{"code":"internal_error","message":"canvases unreadable","nextSteps":[]}}'
  exit 1
fi
printf '{"v":1,"ok":false,"error":{"code":"invalid_config","message":"bad config","nextSteps":[],"config":"%s/.doan/config.json"}}\\n' "$4"
exit 2
`);
  chmodSync(path, 0o755);
  return { path, mode: (value) => writeFileSync(modeFile, value) };
}

describe("storing, removing and restoring", () => {
  test("store appends only new folders, saves once and returns them", async () => {
    const a = writeRepo(dir());
    const b = writeRepo(dir());
    const { shell, foldersFile } = await start();
    expect(await shell.store([a])).toEqual([a]);
    expect(await shell.store([a, b, b])).toEqual([b]);
    expect(shell.entries().map((entry) => entry.path)).toEqual([a, b]);
    expect(saved(foldersFile)).toEqual([a, b]);
    await vi.waitFor(() => expect(listed(shell.entries(), b)).toBeDefined(), until);
  });

  test("a folder without a repo is stored as is and reads as not set up", async () => {
    const plain = dir();
    const { shell } = await start();
    expect(await shell.store([plain])).toEqual([plain]);
    // The temp folder belongs to no Git repository, so ls says Keep out of Git would need a new one.
    await vi.waitFor(() => expect(shell.entries()).toEqual([{ path: plain, kind: "uninitialized", notGit: true, projectImage: ownImage(plain) }]), until);
  });

  test("remove reports the stored paths it removed and saves the rest", async () => {
    const [a, b, c, d] = [writeRepo(dir()), writeRepo(dir()), writeRepo(dir()), writeRepo(dir())];
    const { shell, foldersFile } = await start();
    await shell.store([a, b, c, d]);
    expect(await shell.remove([b, d, "/not/stored"])).toEqual({ paths: [b, d] });
    expect(shell.entries().map((entry) => entry.path)).toEqual([a, c]);
    expect(saved(foldersFile)).toEqual([a, c]);
  });

  // A failed folders.json write is told to the window (ARCHITECTURE §7), and saveAgain writes the list main holds now.
  test("a failed list write calls saveFailed; saveAgain writes the current list and says whether it was saved", async () => {
    const [a, b] = [writeRepo(dir()), writeRepo(dir())];
    const saveFailed = vi.fn();
    const { shell, foldersFile } = await start(cli, undefined, { saveFailed });
    await shell.store([a, b]);
    expect(saveFailed).not.toHaveBeenCalled();
    const folder = join(foldersFile, "..");
    chmodSync(folder, 0o555);
    onTestFinished(() => chmodSync(folder, 0o755));
    expect(await shell.remove([b])).toEqual({ paths: [b] });
    expect(shell.entries().map((entry) => entry.path)).toEqual([a]);
    expect(saved(foldersFile)).toEqual([a, b]);
    expect(saveFailed).toHaveBeenCalledTimes(1);
    // Still read-only: not saved, and saveFailed is not called again for the Retry's own answer.
    expect(await shell.saveAgain()).toBe(false);
    expect(saveFailed).toHaveBeenCalledTimes(1);
    chmodSync(folder, 0o755);
    expect(await shell.saveAgain()).toBe(true);
    expect(saved(foldersFile)).toEqual([a]);
  });

  // PRODUCT §5 item 1: the person orders projects; a reorder holds exactly the stored roots or changes nothing.
  test("reorder publishes and saves the new order of the same roots", async () => {
    const [a, b, c] = [writeRepo(dir()), writeRepo(dir()), writeRepo(dir())];
    const { shell, changes, foldersFile } = await start();
    await shell.store([a, b, c]);
    await vi.waitFor(() => expect(shell.entries().every(entry => entry.kind === "list")).toBe(true), until);
    const epochs = [a, b, c].map(path => shell.epoch(path));
    const checkpoint = changes.length;
    expect(await shell.reorder([c, a, b])).toBe(true);
    expect(changes[checkpoint]?.map(entry => entry.path)).toEqual([c, a, b]);
    expect(shell.entries().map(entry => entry.path)).toEqual([c, a, b]);
    expect(saved(foldersFile)).toEqual([c, a, b]);
    expect([c, a, b].map(path => shell.epoch(path))).toEqual([epochs[2], epochs[0], epochs[1]]);
  });

  test("reorder refuses another set of roots and leaves the list, its folders and folders.json as they were", async () => {
    const [a, b, c] = [writeRepo(dir()), writeRepo(dir()), writeRepo(dir())];
    const { shell, changes, foldersFile } = await start();
    await shell.store([a, b, c]);
    await vi.waitFor(() => expect(shell.entries().every(entry => entry.kind === "list")).toBe(true), until);
    const epochs = [a, b, c].map(path => shell.epoch(path));
    const checkpoint = changes.length;
    for (const bad of [[c, a], [c, a, b, "/not/stored"], [c, a, "/not/stored"], [c, a, a]]) expect(await shell.reorder(bad), JSON.stringify(bad)).toBe(false);
    expect(changes.length).toBe(checkpoint);
    expect(shell.entries().map(entry => entry.path)).toEqual([a, b, c]);
    expect(saved(foldersFile)).toEqual([a, b, c]);
    expect([a, b, c].map(path => shell.epoch(path))).toEqual(epochs);
    // The refused lists did not detach anything: every folder still answers.
    expect(await shell.reorder([b, c, a])).toBe(true);
    expect(shell.entries().map(entry => entry.path)).toEqual([b, c, a]);
  });

  test("a failed reorder write keeps the new order in memory, calls saveFailed, and Retry saves it", async () => {
    const [a, b] = [writeRepo(dir()), writeRepo(dir())];
    const saveFailed = vi.fn();
    const { shell, foldersFile } = await start(cli, undefined, { saveFailed });
    await shell.store([a, b]);
    const folder = join(foldersFile, "..");
    chmodSync(folder, 0o555);
    onTestFinished(() => chmodSync(folder, 0o755));
    expect(await shell.reorder([b, a])).toBe(true);
    expect(shell.entries().map(entry => entry.path)).toEqual([b, a]);
    expect(saved(foldersFile)).toEqual([a, b]);
    expect(saveFailed).toHaveBeenCalledTimes(1);
    chmodSync(folder, 0o755);
    expect(await shell.saveAgain()).toBe(true);
    expect(saved(foldersFile)).toEqual([b, a]);
  });

  test("replace swaps a folder in place, or only drops it when the new one is stored elsewhere", async () => {
    const [a, b, c, moved] = [writeRepo(dir()), writeRepo(dir()), writeRepo(dir()), writeRepo(dir())];
    const { shell, foldersFile } = await start();
    await shell.store([a, b, c]);
    await shell.replace(b, moved);
    expect(shell.entries().map((entry) => entry.path)).toEqual([a, moved, c]);
    expect(saved(foldersFile)).toEqual([a, moved, c]);
    await vi.waitFor(() => expect(listed(shell.entries(), moved)).toBeDefined(), until);
    await shell.replace(moved, c);
    expect(shell.entries().map((entry) => entry.path)).toEqual([a, c]);
    expect(saved(foldersFile)).toEqual([a, c]);
  });

  // The Project Settings page and a loaded workspace follow a located project only through this focus; without it the
  // old root just vanishes from the list.
  test("replace reports the move as a re-root focus, and only a real move", async () => {
    const [a, b, moved] = [writeRepo(dir()), writeRepo(dir()), writeRepo(dir())];
    const file = join(dir(), "folders.json");
    // The second root's first list is held until the focus event has gone out and is awaited before the asserts, so the
    // last call is a focus-less list by the order of these steps, as it can be on a loaded machine, not by timing.
    const held = holdingCli(b);
    const changes = vi.fn();
    const shell = await startShell(file, held.path, changes); shells.push(shell);
    await shell.store([a, b]);
    changes.mockClear();
    // Lists published around a replace carry no focus and may come in any order, so only the focus calls are compared.
    const focuses = () => changes.mock.calls.flatMap(([, focus]) => (focus ? [focus] : []));
    await shell.replace(a, a);
    expect(focuses()).toEqual([]);
    const replacing = shell.replace(a, moved);
    expect(focuses()).toEqual([{ from: a, root: moved }]);
    held.release();
    await vi.waitFor(() => expect(listed(shell.entries(), b)).toBeDefined(), until);
    await replacing;
    expect(changes.mock.lastCall?.[1]).toBeUndefined();
    // Locate to a root already in the list drops the old row and still reports the move.
    await shell.replace(moved, b);
    expect(shell.entries().map(entry => entry.path)).toEqual([b]);
    expect(focuses()).toEqual([{ from: a, root: moved }, { from: moved, root: b }]);
    changes.mockClear();
    await shell.replace("/not/stored", moved);
    expect(focuses()).toEqual([]);
  });

  test("rereadAll reads every folder again without a loading state", async () => {
    const counting = countingCli();
    const [a, b] = [writeRepo(dir()), writeRepo(dir())];
    const { shell, changes } = await start(counting.path);
    await shell.store([a, b]);
    await vi.waitFor(() => expect(listed(shell.entries(), a) && listed(shell.entries(), b)).toBeTruthy(), until);
    await sleep(500);
    const reads = counting.reads();
    const checkpoint = changes.length;
    shell.rereadAll();
    await vi.waitFor(() => expect(counting.reads()).toBe(reads + 2), until);
    await sleep(300);
    for (const entries of changes.slice(checkpoint)) expect(entries.every((entry) => entry.kind === "list")).toBe(true);
  });

  test("reread reads only the given stored folders again, without a loading state", async () => {
    const counting = countingCli();
    const [a, b] = [writeRepo(dir()), writeRepo(dir())];
    const { shell, changes } = await start(counting.path);
    await shell.store([a, b]);
    await vi.waitFor(() => expect(listed(shell.entries(), a) && listed(shell.entries(), b)).toBeTruthy(), until);
    await sleep(500);
    const reads = counting.reads();
    const checkpoint = changes.length;
    shell.reread([a, a, "/not/stored"]);
    await vi.waitFor(() => expect(counting.reads()).toBe(reads + 1), until);
    await sleep(300);
    expect(counting.reads()).toBe(reads + 1);
    for (const entries of changes.slice(checkpoint)) expect(entries.every((entry) => entry.kind === "list")).toBe(true);
  });

  test("a folder keeps its last git common dir when it stops listing", async () => {
    const git = gitCli();
    const root = dir();
    const { shell } = await start(git.path);
    await shell.store([root]);
    await vi.waitFor(() => expect(shell.entries()[0]).toMatchObject({ kind: "list", git: { common: "/c/.git", branch: "main" }, lastCommon: "/c/.git" }), until);
    git.mode("error");
    shell.rereadAll();
    await vi.waitFor(() => expect(shell.entries()[0]).toEqual({ path: root, kind: "error", message: "bad config", config: join(root, ".doan/config.json"), lastCommon: "/c/.git", projectImage: NO_MAIN }), until);
  });

  // PRODUCT §5 item 1: the group is the common dir and the Doan root's path inside the repository, so a failing row
  // stays in its own subfolder's project.
  test("a folder that stops listing keeps its last project key, path inside the repository included", async () => {
    const git = gitCli();
    git.mode("rel");
    const root = dir();
    const { shell } = await start(git.path);
    await shell.store([root]);
    const key = projectKey({ common: "/c/.git", rel: "apps/a" });
    await vi.waitFor(() => expect(shell.entries()[0]).toMatchObject({ kind: "list", lastCommon: key }), until);
    git.mode("error");
    shell.rereadAll();
    await vi.waitFor(() => expect(shell.entries()[0]).toMatchObject({ kind: "error", lastCommon: key }), until);
  });

  // A failure that names no config file is a CLI error, not a Config error.
  test("a folder that fails for another reason is a CLI error and keeps its last git common dir", async () => {
    const git = gitCli();
    const root = dir();
    const { shell } = await start(git.path);
    await shell.store([root]);
    await vi.waitFor(() => expect(shell.entries()[0]).toMatchObject({ kind: "list", lastCommon: "/c/.git" }), until);
    git.mode("unreadable");
    shell.rereadAll();
    await vi.waitFor(() => expect(shell.entries()[0]).toEqual({ path: root, kind: "cliError", reason: "canvases unreadable", lastCommon: "/c/.git", projectImage: NO_MAIN }), until);
  });
});

// Auto-registration: a worktree the app registered on its own for a terminal agent's `doan work start`.
describe("auto-registered worktrees", () => {
  type Change = { entries: FolderEntry[]; focus: FolderFocus | undefined };
  const autoSaved = (foldersFile: string): unknown => saved(join(foldersFile, "..", "auto-folders.json"));
  const view = (root: string, worktrees: string[]): Extract<FolderState, { kind: "list" }> =>
    ({ kind: "list", root, scope: [".doan/canvases"], canvases: [{ path: ".doan/canvases/a.html", id: "a" }], git: { common: "/c/.git", branch: "w1", worktrees } });

  // Like gitCli, but a cwd run (`open`) reports the working directory as its root. With `only`, the mode applies to
  // that root alone and every other root answers as in "git" mode: a stored root's watcher can re-read it at any time.
  function autoCli(): { path: string; mode: (value: string, only?: string) => void } {
    const base = dir();
    const modeFile = join(base, "mode");
    const onlyFile = join(base, "only");
    const path = join(base, "doan");
    writeFileSync(modeFile, "git");
    writeFileSync(path, `#!/bin/sh
root="$4"; [ -n "$root" ] || root="$(pwd -P)"
mode="$(cat '${modeFile}')"; only="$(cat '${onlyFile}' 2>/dev/null)"
[ -z "$only" ] || [ "$only" = "$root" ] || mode=git
if [ "$mode" = git ]; then
  printf '{"v":1,"ok":true,"result":{"root":"%s","scope":[".doan/canvases"],"canvases":[],"git":{"common":"/c/.git","branch":"main","worktrees":["%s"]}}}\\n' "$root" "$root"
  exit 0
fi
if [ "$mode" = up ] && [ -z "$4" ]; then
  printf '{"v":1,"ok":true,"result":{"root":"%s","scope":[".doan/canvases"],"canvases":[],"git":{"common":"/c/.git","branch":"main","worktrees":[]}}}\\n' "$(dirname "$(pwd -P)")"
  exit 0
fi
if [ "$mode" = uninit ] || [ "$mode" = up ]; then
  echo '{"v":1,"ok":false,"error":{"code":"repo_not_found","message":"not found","nextSteps":[]}}'
  exit 3
fi
if [ "$mode" = unreadable ]; then
  echo '{"v":1,"ok":false,"error":{"code":"internal_error","message":"canvases unreadable","nextSteps":[]}}'
  exit 1
fi
printf '{"v":1,"ok":false,"error":{"code":"invalid_config","message":"bad config","nextSteps":[],"config":"%s/.doan/config.json"}}\\n' "$root"
exit 2
`);
    chmodSync(path, 0o755);
    return {
      path,
      mode: (value, only = "") => {
        writeFileSync(onlyFile, only);
        writeFileSync(modeFile, value);
      },
    };
  }

  async function withMain(file = join(dir(), "folders.json")) {
    const git = autoCli();
    const main = dir();
    const changes: Change[] = [];
    const removed = vi.fn();
    const shell = await startShell(file, git.path, (entries, focus) => changes.push({ entries, focus }), { left: removed });
    shells.push(shell);
    await shell.store([main]);
    await vi.waitFor(() => expect(listed(shell.entries(), main)).toBeDefined(), until);
    return { shell, changes, removed, main, file, git };
  }

  async function adopted() {
    const started = await withMain();
    const w = dir();
    const checkpoint = started.changes.length;
    expect(started.shell.adopt(w, view(w, [started.main, w]))).toBe(true);
    await vi.waitFor(() => expect(autoSaved(started.file)).toEqual([w]), until);
    return { ...started, w, checkpoint };
  }

  test("adopt lists the worktree at once, in the repository's group, with the auto flag", async () => {
    const { shell, changes, main, w, file, checkpoint } = await adopted();
    // Published synchronously: a work start applied right after adopt finds the root open.
    const first = changes[checkpoint];
    expect(first?.entries.map(entry => entry.path)).toEqual([main, w]);
    expect(first?.entries[1]).toMatchObject({ path: w, kind: "list", autoRegistered: true, lastCommon: "/c/.git", git: { common: "/c/.git" } });
    expect(first?.entries[0]?.lastCommon).toBe("/c/.git");
    expect(first?.entries[0]).not.toHaveProperty("autoRegistered");
    await vi.waitFor(() => expect(saved(file)).toEqual([main, w]), until);
    await sleep(300);
    for (const change of changes.slice(checkpoint)) {
      expect(change.focus).toBeUndefined();
      expect(change.entries.find(entry => entry.path === w)).toMatchObject({ kind: "list", autoRegistered: true });
    }
    expect(shell.adopt(w, view(w, [main, w]))).toBe(false);
    expect(shell.entries().map(entry => entry.path)).toEqual([main, w]);
    await shell.reopen(w);
    expect(shell.entries()[1]).toEqual({ path: w, kind: "loading", autoRegistered: true, lastCommon: "/c/.git", projectImage: NO_MAIN });
  });

  test("a reorder keeps the auto-registered mark", async () => {
    const { shell, main, w, file } = await adopted();
    await vi.waitFor(() => expect(saved(file)).toEqual([main, w]), until);
    expect(await shell.reorder([w, main])).toBe(true);
    expect(saved(file)).toEqual([w, main]);
    expect(autoSaved(file)).toEqual([w]);
    expect(shell.entries()[0]).toMatchObject({ path: w, autoRegistered: true });
  });

  test("the auto flag survives a restart", async () => {
    const { main, w, file, git } = await adopted();
    // The mark is saved before the folder list; dispose does not await that pending write.
    await vi.waitFor(() => expect(saved(file)).toEqual([main, w]), until);
    await Promise.all(shells.splice(0).map((shell) => shell.dispose()));
    const shell = await startShell(file, git.path, () => {}); shells.push(shell);
    // Each row is read from disk before its listing (the fake CLI's Git is not on disk: the folder's own root).
    expect(shell.entries()).toEqual([{ path: main, kind: "loading", projectImage: ownImage(main) }, { path: w, kind: "loading", autoRegistered: true, projectImage: ownImage(w) }]);
    await vi.waitFor(() => expect(listed(shell.entries(), w)).toMatchObject({ autoRegistered: true }), until);
  });

  // No Missing row ever shows for a vanished auto-registered root, from the watcher or a re-read alike, and the same
  // clean-up as Remove runs.
  test("a vanished worktree leaves the list without ever being missing", async () => {
    const { shell, changes, removed, main, w, file, checkpoint } = await adopted();
    rmSync(w, { recursive: true, force: true });
    await vi.waitFor(() => expect(shell.entries().map(entry => entry.path)).toEqual([main]), until);
    shell.rereadAll();
    await sleep(300);
    for (const change of changes.slice(checkpoint)) {
      expect(change.focus).toBeUndefined();
      expect(change.entries.find(entry => entry.path === w && entry.kind !== "list")).toBeUndefined();
    }
    expect(removed).toHaveBeenCalledExactlyOnceWith([w], expect.arrayContaining([expect.objectContaining({ path: w })]));
    await vi.waitFor(() => expect(saved(file)).toEqual([main]), until);
    await vi.waitFor(() => expect(autoSaved(file)).toEqual([]), until);
    expect(shell.epoch(w)).toBeNull();
  });

  test("a vanished hand-added root still shows as missing", async () => {
    const { shell, removed, main, w } = await adopted();
    rmSync(main, { recursive: true, force: true });
    await vi.waitFor(() => expect(shell.entries()[0]).toEqual({ path: main, kind: "notFound", lastCommon: "/c/.git", projectImage: NO_MAIN }), until);
    expect(shell.entries().map(entry => entry.path)).toEqual([main, w]);
    expect(removed).not.toHaveBeenCalled();
  });

  test.skipIf(process.getuid?.() === 0)("a worktree that cannot be checked stays registered", async () => {
    const parent = dir();
    const started = await withMain();
    const w = join(parent, "w");
    mkdirSync(w);
    started.shell.adopt(w, view(w, [started.main, w]));
    chmodSync(parent, 0o000);
    try {
      started.shell.rereadAll();
      await vi.waitFor(() => expect(started.shell.entries()[1]).toEqual({ path: w, kind: "notFound", autoRegistered: true, lastCommon: "/c/.git", projectImage: NO_MAIN }), until);
    } finally {
      chmodSync(parent, 0o755);
    }
    expect(started.removed).not.toHaveBeenCalled();
    started.shell.rereadAll();
    await vi.waitFor(() => expect(listed(started.shell.entries(), w)).toMatchObject({ autoRegistered: true }), until);
  });

  test("a worktree whose listing fails stays registered", async () => {
    const { shell, removed, w, git } = await adopted();
    git.mode("error", w);
    shell.rereadAll();
    await vi.waitFor(() => expect(shell.entries()[1]).toMatchObject({ path: w, kind: "error", config: join(w, ".doan/config.json"), autoRegistered: true }), until);
    expect(removed).not.toHaveBeenCalled();
  });

  test("a worktree whose listing fails for a reason other than its config stays registered as a CLI error", async () => {
    const { shell, removed, main, w, git } = await adopted();
    git.mode("unreadable", w);
    shell.rereadAll();
    await vi.waitFor(() => expect(shell.entries()[1]).toMatchObject({ path: w, kind: "cliError", reason: "canvases unreadable", autoRegistered: true }), until);
    expect(shell.entries()[0]).toMatchObject({ path: main, kind: "list" });
    expect(removed).not.toHaveBeenCalled();
  });

  test("an uninitialized worktree stays registered", async () => {
    const { shell, removed, w, git } = await adopted();
    git.mode("uninit");
    shell.rereadAll();
    await vi.waitFor(() => expect(shell.entries()[1]).toEqual({ path: w, kind: "uninitialized", autoRegistered: true, lastCommon: "/c/.git", projectImage: NO_MAIN }), until);
    expect(removed).not.toHaveBeenCalled();
  });

  // An uninitialized auto-registered root never takes the upward re-root, so a parent the person never added does not
  // become hand-added and no focus moves to it.
  test("an uninitialized worktree is not re-rooted upward", async () => {
    const { shell, changes, removed, main, w, file, git, checkpoint } = await adopted();
    // Only W is in this mode: the hand-added main would itself take the upward re-root, and its watcher can re-read it.
    git.mode("up", w);
    void shell.reopen(w);
    await vi.waitFor(() => expect(shell.entries()[1]).toEqual({ path: w, kind: "uninitialized", autoRegistered: true, lastCommon: "/c/.git", projectImage: NO_MAIN }), until);
    await sleep(300);
    expect(shell.entries().map(entry => entry.path)).toEqual([main, w]);
    for (const change of changes.slice(checkpoint)) expect(change.focus).toBeUndefined();
    expect(saved(file)).toEqual([main, w]);
    expect(autoSaved(file)).toEqual([w]);
    expect(removed).not.toHaveBeenCalled();
  });

  test.each(["open", "store", "locate", "locate in place"] as const)("adding the worktree by hand clears its flag: %s", async (how) => {
    const { shell, main, w, file } = await adopted();
    if (how === "open") {
      expect(await shell.open(w)).toEqual({ root: w });
    } else if (how === "store") {
      expect(await shell.store([w])).toEqual([]);
    } else if (how === "locate") {
      await shell.replace(main, w);
    } else {
      await shell.replace(w, w);
    }
    expect(shell.entries().find(entry => entry.path === w)).not.toHaveProperty("autoRegistered");
    await vi.waitFor(() => expect(autoSaved(file)).toEqual([]), until);
    await sleep(300);
    expect(shell.entries().find(entry => entry.path === w)).not.toHaveProperty("autoRegistered");
  });

  test("Locate away from a worktree stores the new root as hand-added", async () => {
    const { shell, main, w, file } = await adopted();
    const moved = dir();
    await shell.replace(w, moved);
    expect(shell.entries().map(entry => entry.path)).toEqual([main, moved]);
    expect(shell.entries()[1]).not.toHaveProperty("autoRegistered");
    await vi.waitFor(() => expect(autoSaved(file)).toEqual([]), until);
  });

  test("Remove from Doan drops the marks of the removed roots", async () => {
    const { shell, main, w, file } = await adopted();
    expect(await shell.remove([main, w])).toEqual({ paths: [main, w] });
    expect(saved(file)).toEqual([]);
    expect(autoSaved(file)).toEqual([]);
  });
});

test("restoring a token with a dot-prefixed config path updates the live source scope", async () => {
  const remote = "github.com/acme/studio", source = dir();
  const root = writeRepo(dir(), JSON.stringify({ v: 2, sources: [{ remote }], tokenCss: "./.doan/source/tokens.css" }));
  mkdirSync(join(source, ".git"));
  writeFileSync(join(source, ".git/config"), '[remote "origin"]\nurl=https://github.com/acme/studio\n');
  mkdirSync(join(root, ".git/info"), { recursive: true });
  writeFileSync(join(root, ".git/config"), "[core]\nrepositoryformatversion=0\n");
  writeFileSync(join(root, ".git/info/doan-source"), JSON.stringify({ v: 1, remote, path: source }));
  const token = join(source, "tokens.css");
  writeFileSync(token, "a{}");
  const { shell } = await start();
  await shell.open(root);
  const scope = () => {
    const entry = shell.entries()[0];
    return entry?.kind === "list" ? entry.sources?.[0]?.scope : undefined;
  };
  await vi.waitFor(() => expect(scope()).toEqual(["tokens.css"]), until);
  unlinkSync(token);
  await vi.waitFor(() => expect(scope()).toEqual([]), until);
  writeFileSync(token, "b{}");
  await vi.waitFor(() => expect(scope()).toEqual(["tokens.css"]), until);
}, 20_000);

test("restoring a token in the second of two named sources updates that source's live scope", async () => {
  const web = dir(), mobile = dir();
  const sources = [{ name: "web", remote: "github.com/acme/web" }, { name: "mobile", remote: "github.com/acme/mobile" }];
  const root = writeRepo(dir(), JSON.stringify({ v: 3, sources, tokenCss: ".doan/sources/web/tokens.css", serve: [".doan/sources/mobile/tokens.css"] }));
  for (const [path, remote] of [[web, "acme/web"], [mobile, "acme/mobile"]] as const) {
    mkdirSync(join(path, ".git"));
    writeFileSync(join(path, ".git/config"), `[remote "origin"]\nurl=https://github.com/${remote}\n`);
    writeFileSync(join(path, "tokens.css"), "a{}");
  }
  mkdirSync(join(root, ".git/info"), { recursive: true });
  writeFileSync(join(root, ".git/config"), "[core]\nrepositoryformatversion=0\n");
  writeFileSync(join(root, ".git/info/doan-source"), JSON.stringify({ v: 2, sources: [{ remote: sources[0]!.remote, path: web }, { remote: sources[1]!.remote, path: mobile }] }));
  const { shell } = await start();
  await shell.open(root);
  const scopes = () => {
    const entry = shell.entries()[0];
    return entry?.kind === "list" ? entry.sources?.map(source => [source.name, source.state, source.scope]) : undefined;
  };
  await vi.waitFor(() => expect(scopes()).toEqual([["web", "mapped", ["tokens.css"]], ["mobile", "mapped", ["tokens.css"]]]), until);
  unlinkSync(join(mobile, "tokens.css"));
  await vi.waitFor(() => expect(scopes()).toEqual([["web", "mapped", ["tokens.css"]], ["mobile", "mapped", []]]), until);
  writeFileSync(join(mobile, "tokens.css"), "b{}");
  await vi.waitFor(() => expect(scopes()).toEqual([["web", "mapped", ["tokens.css"]], ["mobile", "mapped", ["tokens.css"]]]), until);
}, 20_000);

test("a project whose list write failed is saved by Retry even when already visible", async () => {
  const a=writeRepo(dir()), b=writeRepo(dir());
  const {shell,foldersFile}=await start();
  await shell.store([a]);
  const folder=join(foldersFile,"..");
  chmodSync(folder,0o555);
  onTestFinished(()=>chmodSync(folder,0o755));
  expect(await shell.saveProjectRoot(b)).toBeNull();
  expect(shell.entries().some(entry=>entry.path===b)).toBe(true);
  expect(shell.savedRoots()).toEqual([a]);
  chmodSync(folder,0o755);
  expect(await shell.saveProjectRoot(b)).toBe(b);
  expect(shell.savedRoots()).toEqual([a,b]);
  expect(saved(foldersFile)).toEqual([a,b]);
});

test("setup of a discovered nested worktree keeps its own folder when the outer repository is configured", async () => {
  const outer = writeRepo(dir());
  const nested = join(outer, "nested");
  mkdirSync(join(nested, ".git"), { recursive: true });
  writeFileSync(join(nested, ".git/config"), "[core]\n");
  const { shell, foldersFile } = await start();

  expect(await shell.saveProjectRoot(nested, nested)).toBe(nested);
  expect(await shell.initialize(nested, null)).toMatchObject({ kind: "success" });
  expect(saved(foldersFile)).toEqual([nested]);
  expect(existsSync(join(nested, ".doan/config.json"))).toBe(true);
});

// The project image (projectImage.ts): the main checkout's `.doan/thumbnail.png`, shared by every worktree.
describe("project image", () => {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd, stdio: "ignore" });
  const image = (side: number) => pngHeader(side, side);
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const imageOf = (entries: FolderEntry[], root: string) => entries.find(entry => entry.path === root)?.projectImage;
  // A write repeated more often than the watcher's 200 ms debounce would keep putting its read off.
  const slowRetry = { timeout: 8_000, interval: 400 };

  // A main checkout (set up or not) and a linked worktree set up on its own.
  function project(mainSetUp = true): { main: string; worktree: string } {
    const main = dir();
    git(main, "init", "-q", "-b", "main");
    git(main, "commit", "-q", "--allow-empty", "-m", "init");
    const worktree = join(tmp, `w${count++}`);
    git(main, "worktree", "add", "-q", "-b", `b${count}`, worktree);
    if (mainSetUp) writeRepo(main);
    writeRepo(worktree);
    return { main, worktree };
  }

  test("an image there at launch goes out with the first listing of every worktree", async () => {
    const { main, worktree } = project();
    const bytes = image(256);
    writeFileSync(join(main, ".doan/thumbnail.png"), bytes);
    const { shell, changes } = await start();
    await shell.store([main, worktree]);
    const expected = { kind: "available", root: main, path: join(main, ".doan", "thumbnail.png"), hash: sha(bytes) };
    await vi.waitFor(() => {
      expect(imageOf(shell.entries(), main)).toEqual(expected);
      expect(imageOf(shell.entries(), worktree)).toEqual(expected);
    }, until);
    // No listing ever went out without the image, so the renderer never draws the letter first.
    for (const entry of changes.flat().filter(entry => entry.kind === "list")) expect(entry.projectImage).toEqual(expected);
    expect(Buffer.from(shell.projectImage(main)!.bytes).equals(Buffer.from(bytes))).toBe(true);
    // Only a thumbnail root a stored folder shows is read.
    expect(shell.projectImage(worktree)).toBeNull();
    expect(shell.projectImage(join(tmp, "elsewhere"))).toBeNull();
  });

  test("a change made in the main checkout reaches a worktree whose main checkout is not stored", async () => {
    const { main, worktree } = project();
    const { shell } = await start();
    await shell.store([worktree]);
    await vi.waitFor(() => expect(imageOf(shell.entries(), worktree)).toEqual({ kind: "available", root: main, path: join(main, ".doan", "thumbnail.png") }), until);
    const bytes = image(128);
    // Repeated until seen: the image watcher just opened, and a stream that has not started misses a write.
    await vi.waitFor(() => {
      writeFileSync(join(main, ".doan/.thumbnail-x1.tmp"), bytes);
      renameSync(join(main, ".doan/.thumbnail-x1.tmp"), join(main, ".doan/thumbnail.png"));
      expect(imageOf(shell.entries(), worktree)).toMatchObject({ hash: sha(bytes) });
    }, slowRetry);
    rmSync(join(main, ".doan/thumbnail.png"));
    await vi.waitFor(() => expect(imageOf(shell.entries(), worktree)).not.toHaveProperty("hash"), until);
  });

  test("a main checkout that is not set up leaves the image unavailable until it is", async () => {
    const { main, worktree } = project(false);
    const { shell } = await start();
    await shell.store([worktree]);
    await vi.waitFor(() => expect(imageOf(shell.entries(), worktree)).toEqual({ kind: "unavailable", reason: "mainNotSetUp", main }), until);
    // Watched as the candidate, but no stored folder shows it: its file is not served.
    mkdirSync(join(main, ".doan"));
    writeFileSync(join(main, ".doan/thumbnail.png"), image(256));
    expect(shell.projectImage(main)).toBeNull();
    await vi.waitFor(() => {
      writeRepo(main);
      expect(imageOf(shell.entries(), worktree)).toMatchObject({ kind: "available", root: main });
    }, slowRetry);
  });

  test("a deleted main checkout reads as missing", async () => {
    const { main, worktree } = project();
    rmSync(main, { recursive: true, force: true });
    const { shell } = await start();
    await shell.store([worktree]);
    await vi.waitFor(() => expect(imageOf(shell.entries(), worktree)).toEqual({ kind: "unavailable", reason: "mainMissing", main }), until);
  });

  // The worktree's own `doan ls` does not run again: the image watcher's republish has to tell missing from not set up.
  test("a main checkout deleted while its worktree is stored reads as missing", async () => {
    const { main, worktree } = project();
    writeFileSync(join(main, ".doan/thumbnail.png"), image(256));
    const { shell } = await start();
    await shell.store([worktree]);
    await vi.waitFor(() => expect(imageOf(shell.entries(), worktree)).toMatchObject({ kind: "available", root: main, hash: expect.any(String) }), until);
    rmSync(main, { recursive: true, force: true });
    await vi.waitFor(() => expect(imageOf(shell.entries(), worktree)).toEqual({ kind: "unavailable", reason: "mainMissing", main }), slowRetry);
  });

  test("a main checkout without the worktree's Doan subfolder reads as not set up", async () => {
    const { main, worktree } = project(false);
    const sub = writeRepo(join(worktree, "web"));
    rmSync(join(worktree, ".doan"), { recursive: true, force: true });
    const { shell } = await start();
    await shell.store([sub]);
    await vi.waitFor(() => expect(imageOf(shell.entries(), sub)).toEqual({ kind: "unavailable", reason: "mainNotSetUp", main: join(main, "web") }), until);
  });

  test("Doan's own write is read again at once, without waiting for the watcher", async () => {
    const { main, worktree } = project();
    const { shell } = await start();
    await shell.store([worktree]);
    await vi.waitFor(() => expect(imageOf(shell.entries(), worktree)).toMatchObject({ kind: "available" }), until);
    const bytes = image(64);
    writeFileSync(join(main, ".doan/thumbnail.png"), bytes);
    shell.projectImageWritten(worktree);
    expect(imageOf(shell.entries(), worktree)).toMatchObject({ hash: sha(bytes) });
  });

  // A problem row has no git info from `doan ls`: its thumbnail root comes from the Git metadata on disk.
  test("a Config error worktree of a project with an image shows the image", async () => {
    const { main, worktree } = project();
    const bytes = image(256);
    writeFileSync(join(main, ".doan/thumbnail.png"), bytes);
    writeFileSync(join(worktree, ".doan/config.json"), "{");
    const { shell } = await start();
    await shell.store([worktree]);
    await vi.waitFor(() => expect(shell.entries()[0]).toMatchObject({ kind: "error", projectImage: { kind: "available", root: main, hash: sha(bytes) } }), until);
    expect(Buffer.from(shell.projectImage(main)!.bytes).equals(Buffer.from(bytes))).toBe(true);
  });

  test("a worktree not set up shows the project's image", async () => {
    const { main, worktree } = project();
    const bytes = image(256);
    writeFileSync(join(main, ".doan/thumbnail.png"), bytes);
    rmSync(join(worktree, ".doan"), { recursive: true, force: true });
    const { shell } = await start();
    await shell.store([worktree]);
    await vi.waitFor(() => expect(shell.entries()[0]).toMatchObject({ kind: "uninitialized", projectImage: { kind: "available", root: main, hash: sha(bytes) } }), until);
  });

  // The launch's first paint: <userData>/project-images.json says what each folder showed last time.
  describe("remembered at launch", () => {
    function launch(folders: string[], remembered: Record<string, unknown>): Promise<Shell> & { foldersFile: string } {
      const foldersFile = join(dir(), "folders.json");
      writeFileSync(foldersFile, JSON.stringify(folders));
      writeFileSync(join(foldersFile, "..", "project-images.json"), JSON.stringify({ v: 1, folders: remembered }));
      const started = startShell(foldersFile, cli, () => {}).then(shell => { shells.push(shell); return shell; });
      return Object.assign(started, { foldersFile });
    }
    const memoryOf = (foldersFile: string) => JSON.parse(readFileSync(join(foldersFile, "..", "project-images.json"), "utf8")) as { folders: Record<string, unknown> };

    // The memory is only for a folder that is gone: a folder that is there is read from disk, so an image added while
    // Doan was off is never first drawn as the hue and initial.
    test("a folder that is there is read from disk, not from what was remembered", async () => {
      const { main, worktree } = project();
      const bytes = image(256);
      writeFileSync(join(main, ".doan/thumbnail.png"), bytes);
      const noImage = dir();
      const path = join(main, ".doan", "thumbnail.png");
      const started = launch([worktree, noImage], {
        // Last run the main checkout was not set up; it got set up and an image while Doan was off.
        [worktree]: { kind: "unavailable", reason: "mainNotSetUp", main },
        [noImage]: { kind: "available", root: "/elsewhere", path: "/elsewhere/.doan/thumbnail.png" },
        "/not/stored": { kind: "available", root: "/not/stored", path: "/not/stored/.doan/thumbnail.png" },
      });
      const shell = await started;
      expect(shell.entries()).toEqual([
        { path: worktree, kind: "loading", projectImage: { kind: "available", root: main, path, hash: sha(bytes) } },
        { path: noImage, kind: "loading", projectImage: { kind: "available", root: noImage, path: join(noImage, ".doan", "thumbnail.png") } },
      ]);
      // The bytes are served before the first listing, so the tile goes from empty to the photo.
      expect(Buffer.from(shell.projectImage(main)!.bytes).equals(Buffer.from(bytes))).toBe(true);
      // The file follows what went out, without the hash, and drops a folder no longer stored.
      await vi.waitFor(() => expect(shell.entries().map(entry => entry.kind)).toEqual(["list", "uninitialized"]), until);
      await vi.waitFor(() => expect(memoryOf(started.foldersFile).folders).toEqual({
        [worktree]: { kind: "available", root: main, path },
        [noImage]: { kind: "available", root: noImage, path: join(noImage, ".doan", "thumbnail.png") },
      }), until);
    });

    test("a missing worktree keeps the remembered image, read now", async () => {
      const { main, worktree } = project();
      const bytes = image(256);
      writeFileSync(join(main, ".doan/thumbnail.png"), bytes);
      const path = join(main, ".doan", "thumbnail.png");
      rmSync(worktree, { recursive: true, force: true });
      const shell = await launch([worktree], { [worktree]: { kind: "available", root: main, path } });
      expect(shell.entries()).toEqual([{ path: worktree, kind: "loading", projectImage: { kind: "available", root: main, path, hash: sha(bytes) } }]);
      await vi.waitFor(() => expect(shell.entries()).toEqual([{ path: worktree, kind: "notFound", projectImage: { kind: "available", root: main, path, hash: sha(bytes) } }]), until);
    });

    test("a missing worktree keeps a remembered unavailable state", async () => {
      const gone = join(dir(), "gone");
      const shell = await launch([gone], { [gone]: { kind: "unavailable", reason: "mainMissing", main: "/gone/main" } });
      await vi.waitFor(() => expect(shell.entries()).toEqual([{ path: gone, kind: "notFound", projectImage: { kind: "unavailable", reason: "mainMissing", main: "/gone/main" } }]), until);
    });

    test("with nothing remembered, a loading worktree reads its project's image from disk", async () => {
      const { main, worktree } = project();
      const bytes = image(256);
      writeFileSync(join(main, ".doan/thumbnail.png"), bytes);
      const shell = await launch([worktree], {});
      expect(shell.entries()).toEqual([{ path: worktree, kind: "loading", projectImage: { kind: "available", root: main, path: join(main, ".doan", "thumbnail.png"), hash: sha(bytes) } }]);
    });
  });
});
