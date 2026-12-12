import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  watch as fsWatch,
  writeFileSync,
  type FSWatcher,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { classifyDesignChange, docChanges } from "./designChange";
import { createRefresher, watchFolder, type Change, type FolderWatch } from "./watch";

// Pass-through spy: shows which paths got a watcher of their own, counts raw events so a test can wait until they
// stop, and can drop events to stand in for one FSEvents never delivered. `replay` paths are reported again to the open
// watchers on every watcher open or close, as libuv's recreated FSEvents stream can.
const raw = vi.hoisted(() => ({
  events: 0,
  drop: undefined as ((path: string, filename: string | null) => boolean) | undefined,
  replay: undefined as string[] | undefined,
}));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const listening = new Set<{ path: string; recursive: boolean; deliver: (filename: string) => void }>();
  const replay = () => {
    for (const target of listening) {
      for (const entry of raw.replay ?? []) {
        // As libuv names them: the watched path itself by its basename, anything below it relative to it.
        const name = entry === target.path ? entry.slice(entry.lastIndexOf("/") + 1)
          : entry.startsWith(target.path + "/") ? entry.slice(target.path.length + 1) : undefined;
        if (name === undefined || (!target.recursive && name.includes("/"))) continue;
        setImmediate(() => listening.has(target) && target.deliver(name));
      }
    }
  };
  const watch = (path: string, options: { recursive: boolean }, listener: (event: string, filename: string | null) => void) => {
    const pass = (event: string, filename: string | null) => {
      if (raw.drop?.(path, filename)) return;
      raw.events++;
      listener(event, filename);
    };
    const watcher = fs.watch(path, options, pass);
    const target = { path, recursive: options.recursive, deliver: (name: string) => pass("rename", name) };
    listening.add(target);
    replay();
    const close = watcher.close.bind(watcher);
    watcher.close = () => {
      close();
      if (listening.delete(target)) replay();
    };
    return watcher;
  };
  return { ...fs, watch: vi.fn(watch) };
});

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-watch-")));
let count = 0;
let open: FolderWatch | undefined;
let recording: FSWatcher | undefined;

afterEach(() => {
  raw.drop = undefined;
  raw.replay = undefined;
  recording?.close();
  recording = undefined;
  open?.close();
  open = undefined;
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Waits until neither a raw event nor a call has arrived for 300 ms (bounded): a late FSEvents batch from setup can
// slip into the next step, and a raw event shows up before the debounced call it causes.
async function settle(calls: () => number): Promise<void> {
  const activity = () => raw.events + calls();
  const deadline = Date.now() + 3_000;
  let seen = activity();
  let since = Date.now();
  while (Date.now() < deadline && Date.now() - since < 300) {
    await sleep(10);
    if (activity() !== seen) {
      seen = activity();
      since = Date.now();
    }
  }
}

async function within(ms: number, done: () => boolean): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (done()) return true;
    await sleep(10);
  }
  return done();
}

// Built in a staging directory (`build` adds the test's files) and renamed into place, so no setup event has a path under
// the root that a recreated stream could report again; the root sits below the renamed directory, away from its event.
function repo(parts: { design?: boolean; ds?: boolean; doan?: boolean } = {}, build?: (root: string) => void): string {
  const stage = join(tmp, `s${count}`);
  const moved = join(tmp, `r${count++}`);
  const root = join(stage, "repo");
  mkdirSync(root, { recursive: true });
  if (parts.design ?? true) {
    mkdirSync(join(root, ".doan/canvases"), { recursive: true });
    writeFileSync(join(root, ".doan/canvases", "a.html"), "<!doctype html>");
  }
  if (parts.ds ?? false) {
    mkdirSync(join(root, ".doan/ds"), { recursive: true });
    writeFileSync(join(root, ".doan/ds", "button.html"), "<!doctype html>");
  }
  if (parts.doan ?? true) {
    mkdirSync(join(root, ".doan"), { recursive: true });
    writeFileSync(join(root, ".doan", "config.json"), '{"v":1}');
  }
  build?.(root);
  renameSync(stage, moved);
  return join(moved, "repo");
}

// Starts watching, waits out the startup events, then counts re-reads.
async function watch(root: string): Promise<{ reads: () => number; reset: () => void }> {
  let reads = 0;
  open = watchFolder(root, async () => {
    reads++;
  });
  // A late setup event would count as the re-read a test expects.
  await drainSetup(root, () => reads, () => (reads = 0));
  return { reads: () => reads, reset: () => (reads = 0) };
}

async function expectReread(w: { reads: () => number; reset: () => void }, change: () => void): Promise<void> {
  w.reset();
  change();
  expect(await within(1_000, () => w.reads() >= 1)).toBe(true);
  // Let the debounce window pass so the next step starts clean.
  await settle(w.reads);
}

describe("watchFolder re-reads within a second", () => {
  test.each<[string, (root: string) => void]>([
    ["a canvas is added", (root) => writeFileSync(join(root, ".doan/canvases", "b.html"), "")],
    ["a nested canvas is added", (root) => {
      mkdirSync(join(root, ".doan/canvases", "sub"), { recursive: true });
      writeFileSync(join(root, ".doan/canvases", "sub", "c.html"), "");
    }],
    ["a canvas is deleted", (root) => unlinkSync(join(root, ".doan/canvases", "a.html"))],
    ["a canvas is renamed", (root) => renameSync(join(root, ".doan/canvases", "a.html"), join(root, ".doan/canvases", "b.html"))],
    ["a canvas changes", (root) => appendFileSync(join(root, ".doan/canvases", "a.html"), "<title>x</title>")],
    ["config.json changes", (root) => writeFileSync(join(root, ".doan", "config.json"), '{"v":1,"serve":[]}')],
    ["a design-system canvas is added", (root) => writeFileSync(join(root, ".doan/ds", "card.html"), "")],
    ["a design-system canvas changes", (root) => appendFileSync(join(root, ".doan/ds", "button.html"), "<title>x</title>")],
    ["a design-system canvas is deleted", (root) => unlinkSync(join(root, ".doan/ds", "button.html"))],
  ])("when %s", async (_label, change) => {
    const root = repo({ ds: true });
    await expectReread(await watch(root), () => change(root));
  });

  test("when .doan/canvases/ appears later, and then inside it", async () => {
    const root = repo({ design: false });
    const w = await watch(root);
    await expectReread(w, () => mkdirSync(join(root, ".doan/canvases"), { recursive: true }));
    await expectReread(w, () => writeFileSync(join(root, ".doan/canvases", "a.html"), ""));
  });

  test("when .doan/canvases/ is deleted and created again, and then inside it", async () => {
    const root = repo();
    const w = await watch(root);
    await expectReread(w, () => rmSync(join(root, ".doan/canvases"), { recursive: true }));
    await expectReread(w, () => mkdirSync(join(root, ".doan/canvases"), { recursive: true }));
    await expectReread(w, () => writeFileSync(join(root, ".doan/canvases", "b.html"), ""));
  });

  test("when .doan/ds/ appears later, and then inside it", async () => {
    const root = repo();
    const w = await watch(root);
    await expectReread(w, () => mkdirSync(join(root, ".doan/ds"), { recursive: true }));
    await expectReread(w, () => writeFileSync(join(root, ".doan/ds", "a.html"), ""));
  });

  test("when .doan/ds/ is deleted and created again, and then inside it", async () => {
    const root = repo({ ds: true });
    const w = await watch(root);
    await expectReread(w, () => rmSync(join(root, ".doan/ds"), { recursive: true }));
    await expectReread(w, () => mkdirSync(join(root, ".doan/ds"), { recursive: true }));
    await expectReread(w, () => writeFileSync(join(root, ".doan/ds", "b.html"), ""));
  });

  test("when .doan/ appears later and then config.json changes", async () => {
    const root = repo({ doan: false });
    const w = await watch(root);
    await expectReread(w, () => {
      mkdirSync(join(root, ".doan"), { recursive: true });
      writeFileSync(join(root, ".doan", "config.json"), '{"v":1}');
    });
    await expectReread(w, () => writeFileSync(join(root, ".doan", "config.json"), '{"v":1,"serve":[]}'));
  });

  test("when an entry appears directly in .doan/", async () => {
    const root = repo();
    await expectReread(await watch(root), () => writeFileSync(join(root, ".doan", "notes.txt"), ""));
  });

  // projectImageWatch.ts reads the image; `doan ls` does not.
  test("not when the project image or its temporary file is written, replaced or removed", async () => {
    const root = repo();
    const w = await watch(root);
    writeFileSync(join(root, ".doan", ".thumbnail-1a2b.tmp"), "png");
    renameSync(join(root, ".doan", ".thumbnail-1a2b.tmp"), join(root, ".doan", "thumbnail.png"));
    writeFileSync(join(root, ".doan", "thumbnail.png"), "png2");
    unlinkSync(join(root, ".doan", "thumbnail.png"));
    await sleep(600);
    expect(w.reads()).toBe(0);
    await expectReread(w, () => writeFileSync(join(root, ".doan", "notes.txt"), ""));
  });
});

// `doan ls` does not read `.doan/comments/`; a repo may still hold a leftover `.doan/comments/`, which Doan ignores.
describe("watchFolder ignores a leftover .doan/comments/", () => {
  test("gives it no watcher, and a file in it changing re-reads nothing", async () => {
    const root = repo();
    mkdirSync(join(root, ".doan", "comments"));
    writeFileSync(join(root, ".doan", "comments", "a.jsonl"), "{}\n");
    vi.mocked(fsWatch).mockClear();
    const w = await watch(root);
    expect(watchedPaths()).not.toContain(join(root, ".doan", "comments"));
    appendFileSync(join(root, ".doan", "comments", "a.jsonl"), "{}\n");
    writeFileSync(join(root, ".doan", "comments", "b.jsonl"), "{}\n");
    await sleep(800);
    expect(w.reads()).toBe(0);
  });
});

describe("watchFolder", () => {
  test("merges a burst of events into one re-read", async () => {
    const root = repo();
    const w = await watch(root);
    for (let i = 0; i < 10; i++) writeFileSync(join(root, ".doan/canvases", `b${i}.html`), "");
    await sleep(800);
    expect(w.reads()).toBe(1);
  });

  test("stops after close", async () => {
    const root = repo();
    const w = await watch(root);
    open?.close();
    writeFileSync(join(root, ".doan/canvases", "b.html"), "");
    await sleep(500);
    expect(w.reads()).toBe(0);
  });
});

const REREAD: Change = { reread: true, served: false };
const SERVED: Change = { reread: false, served: true };
const BOTH: Change = { reread: true, served: true };

interface Recorder {
  calls: () => Change[];
  merged: () => Change;
  reset: () => void;
}

// Starts watching with a serving scope as `doan ls` reports it, waits out the
// startup events, then records what each re-read was asked to do.
async function watchScope(root: string, scope: string[]): Promise<Recorder> {
  let calls: Change[] = [];
  open = watchFolder(root, async (change) => {
    calls.push(change);
  });
  open.setScope(scope);
  const recorder: Recorder = {
    calls: () => calls,
    merged: () => {
      const names = mergedNames(calls);
      return { reread: calls.some((call) => call.reread), served: calls.some((call) => call.served), ...(names === undefined ? {} : { names }) };
    },
    reset: () => (calls = []),
  };
  // Quiet alone can let a late FSEvents batch from setup reach a loaded shard's first assertion; a marker written after
  // setup arrives after that batch.
  await drainSetup(root, () => calls.length, recorder.reset);
  return recorder;
}

// Like the refresher: a union, unknown once any call had an unknown name, and
// absent when no call carried names. Sorted, so a test can compare it.
function mergedNames(calls: readonly Change[]): string[] | null | undefined {
  if (calls.some((call) => call.names === null)) return null;
  const names = calls.flatMap((call) => call.names ?? []);
  return calls.some((call) => call.names !== undefined) ? [...new Set(names)].sort() : undefined;
}

async function expectChange(w: Recorder, change: () => void, expected: Change): Promise<void> {
  w.reset();
  change();
  expect(await within(1_000, () => w.calls().length >= 1)).toBe(true);
  // Wait for the expected flags, not only a quiet spell: a backlogged fseventsd can split one burst more than 300 ms
  // apart. Settling afterwards keeps an unexpected late flag a failure.
  await vi.waitFor(() => expect(w.merged()).toEqual(expected), { timeout: 5_000, interval: 20 });
  await settle(() => w.calls().length);
  expect(w.merged()).toEqual(expected);
}

// Waits for a marker written after the setup to reach the root watcher: one stream delivers events in order, and a
// quiet interval cannot tell a backlogged fseventsd from a finished one. The marker reaches no watcher's listener.
async function drainSetup(root: string, calls: () => number, reset: () => void): Promise<void> {
  const prefix = `.drain-${count++}-`;
  let seen = false;
  raw.drop = (path, filename) => {
    if (path !== root || !filename?.startsWith(prefix)) return false;
    seen = true;
    return true;
  };
  // A stream that FSEvents has not started yet never reports a write made before it, so
  // a marker that went unseen is written again under a new name.
  const deadline = Date.now() + 3_000;
  for (let i = 0; !seen && Date.now() < deadline; i++) {
    writeFileSync(join(root, `${prefix}${i}`), "");
    await within(500, () => seen);
  }
  expect(seen).toBe(true);
  // Kept for the rest of the test, so a retried marker's late event never reaches it.
  await settle(calls);
  reset();
}

// Records every path FSEvents reports under the temporary directory from now on, for `raw.replay`. Waits for a marker
// so the recording's stream has started before the test writes anything.
async function recordEvents(): Promise<string[]> {
  const recorded: string[] = [];
  const fs = await vi.importActual<typeof import("node:fs")>("node:fs");
  recording = fs.watch(tmp, { recursive: true }, (_event, filename) => {
    if (filename !== null) recorded.push(join(tmp, filename));
  });
  const marker = join(tmp, `.record-${count++}-`);
  const started = () => recorded.some((path) => path.startsWith(marker));
  for (let i = 0; i < 6 && !started(); i++) {
    writeFileSync(`${marker}${i}`, "");
    await within(500, started);
  }
  expect(started()).toBe(true);
  return recorded;
}

async function expectQuiet(w: Recorder, change: () => void): Promise<void> {
  await settle(() => w.calls().length);
  w.reset();
  change();
  await sleep(600);
  expect(w.calls()).toEqual([]);
}

// Editors save by writing a temporary file and renaming it over the target.
function atomicSave(path: string, content: string): void {
  writeFileSync(`${path}.tmp-save`, content);
  renameSync(`${path}.tmp-save`, path);
}

function watchedPaths(): string[] {
  return vi.mocked(fsWatch).mock.calls.map(([path]) => String(path));
}

function recursivePaths(): string[] {
  return vi.mocked(fsWatch).mock.calls.flatMap((call: unknown[]) => {
    const [path, options] = call;
    const recursive = typeof options === "object" && options !== null && "recursive" in options && options.recursive === true;
    return recursive ? [String(path)] : [];
  });
}

describe("watchFolder classifies changes", () => {
  // Whether a .doan/canvases/ change is served is the shell's call, made from the names.
  test("a .doan/canvases/ change needs a re-read and carries its names", async () => {
    const root = repo();
    const w = await watchScope(root, [".doan/canvases"]);
    await expectChange(w, () => writeFileSync(join(root, ".doan/canvases", "b.html"), ""), { ...REREAD, names: [".doan/canvases/b.html"] });
    await expectChange(w, () => {
      mkdirSync(join(root, ".doan/canvases", "sub"), { recursive: true });
      writeFileSync(join(root, ".doan/canvases", "sub", "c.html"), "");
    }, { ...REREAD, names: [".doan/canvases/sub", ".doan/canvases/sub/c.html"] });
  });

  // Claude Code saves through `<name>.tmp.<pid>.<hex>` renamed over the file;
  // both names arrive within one debounce, so one save must still read as one change of that canvas.
  test("a save through a temporary sibling carries both names in one call", async () => {
    const root = repo();
    const w = await watchScope(root, [".doan/canvases"]);
    w.reset();
    writeFileSync(join(root, ".doan/canvases", "a.html.tmp.4242.0123456789ab"), "<!doctype html><title>x</title>");
    renameSync(join(root, ".doan/canvases", "a.html.tmp.4242.0123456789ab"), join(root, ".doan/canvases", "a.html"));
    expect(await within(1_000, () => w.calls().length >= 1)).toBe(true);
    await sleep(400);
    expect(w.calls()).toHaveLength(1);
    expect(w.merged()).toEqual({ ...REREAD, names: [".doan/canvases/a.html", ".doan/canvases/a.html.tmp.4242.0123456789ab"] });
  });

  // A dead .doan/canvases/ watcher reports no name, so the shell cannot tell what changed.
  test("an error on the .doan/canvases/ watcher re-reads with unknown names", async () => {
    const root = repo();
    vi.mocked(fsWatch).mockClear();
    const w = await watchScope(root, [".doan/canvases"]);
    const index = watchedPaths().indexOf(join(root, ".doan/canvases"));
    const watcher = vi.mocked(fsWatch).mock.results[index]?.value as FSWatcher | undefined;
    expect(watcher).toBeDefined();
    await expectChange(w, () => watcher?.emit("error", new Error("gone")), { ...REREAD, names: null });
  });

  // The root watcher sees .doan/canvases/ itself go and come back; that is served
  // whatever the .doan/canvases/ watcher reported, since every file in it changed.
  test(".doan/canvases/ deleted and created again is a served change", async () => {
    const root = repo();
    const w = await watchScope(root, [".doan/canvases"]);
    w.reset();
    rmSync(join(root, ".doan/canvases"), { recursive: true });
    mkdirSync(join(root, ".doan/canvases"), { recursive: true });
    writeFileSync(join(root, ".doan/canvases", "a.html"), "<!doctype html>");
    expect(await within(1_000, () => w.calls().length >= 1)).toBe(true);
    await settle(() => w.calls().length);
    expect(w.merged()).toMatchObject(BOTH);
  });

  test("a .doan/ds/ change needs a re-read and carries its repo-relative names", async () => {
    const root = repo({ ds: true });
    const w = await watchScope(root, [".doan/canvases", ".doan/ds"]);
    await expectChange(w, () => writeFileSync(join(root, ".doan/ds", "card.html"), ""), { ...REREAD, names: [".doan/ds/card.html"] });
    await expectChange(w, () => writeFileSync(join(root, ".doan/ds", "tokens.css"), "a{}"), { ...REREAD, names: [".doan/ds/tokens.css"] });
  });

  // Names relative to each directory would merge both into one `a.html`.
  test("the same file name in the two directories becomes two row revisions", async () => {
    const root = repo({ ds: true });
    writeFileSync(join(root, ".doan/ds", "a.html"), "<!doctype html>");
    const w = await watchScope(root, [".doan/canvases", ".doan/ds"]);
    await expectChange(w, () => {
      appendFileSync(join(root, ".doan/canvases", "a.html"), "<title>x</title>");
      appendFileSync(join(root, ".doan/ds", "a.html"), "<title>x</title>");
    }, { ...REREAD, names: [".doan/canvases/a.html", ".doan/ds/a.html"] });
    const names = w.merged().names;
    expect(names).toBeDefined();
    expect(classifyDesignChange(names ?? null)).toEqual({ bumpServed: false, revPaths: [".doan/canvases/a.html", ".doan/ds/a.html"] });
  });

  // A new watch target gets a delete-and-recreate test. The `.doan` watcher sees `ds` itself go and come back, so every
  // open canvas reloads.
  test(".doan/ds/ deleted and created again is a served change, and is watched again", async () => {
    const root = repo({ ds: true });
    const w = await watchScope(root, [".doan/canvases", ".doan/ds"]);
    w.reset();
    rmSync(join(root, ".doan/ds"), { recursive: true });
    mkdirSync(join(root, ".doan/ds"), { recursive: true });
    writeFileSync(join(root, ".doan/ds", "button.html"), "<!doctype html>");
    expect(await within(1_000, () => w.calls().length >= 1)).toBe(true);
    await settle(() => w.calls().length);
    expect(w.merged()).toMatchObject({ reread: true, served: true });
    await expectChange(w, () => writeFileSync(join(root, ".doan/ds", "card.html"), ""), { ...REREAD, names: [".doan/ds/card.html"] });
  });

  test("a .doan/ change only needs a re-read", async () => {
    const root = repo();
    const w = await watchScope(root, [".doan/canvases"]);
    await expectChange(w, () => writeFileSync(join(root, ".doan", "notes.txt"), ""), REREAD);
    await expectChange(w, () => writeFileSync(join(root, ".doan", "config.json"), '{"v":1,"serve":[]}'), REREAD);
  });

  // The read state's git signal: HEAD, FETCH_HEAD and ORIG_HEAD in the gitdir, which git replaces by rename.
  test("a gitdir HEAD, FETCH_HEAD or ORIG_HEAD change only reads the git signal again; other gitdir files are ignored", async () => {
    const root = repo();
    mkdirSync(join(root, ".git"));
    writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    vi.mocked(fsWatch).mockClear();
    const w = await watchScope(root, [".doan/canvases"]);
    expect(watchedPaths()).toContain(join(root, ".git"));
    expect(recursivePaths()).not.toContain(join(root, ".git"));
    writeFileSync(join(root, ".git", "index"), "x");
    writeFileSync(join(root, ".git", "HEAD.lock"), "ref: refs/heads/other\n");
    expect(await within(1_000, () => raw.events > 0)).toBe(true);
    await settle(() => w.calls().length);
    expect(w.calls().filter(call => call.git)).toEqual([]);
    for (const name of ["HEAD", "FETCH_HEAD", "ORIG_HEAD"]) {
      w.reset();
      if (name === "HEAD") renameSync(join(root, ".git", "HEAD.lock"), join(root, ".git", "HEAD"));
      else writeFileSync(join(root, ".git", name), `${name}\n`);
      expect(await within(1_000, () => w.calls().some(call => call.git)), name).toBe(true);
      await settle(() => w.calls().length);
      for (const call of w.calls()) expect(call, name).toEqual({ reread: false, served: false, git: true });
    }
  });

  test("a linked worktree's gitdir outside the root is watched, and again once the .git link names another", async () => {
    const root = repo();
    const first = join(tmp, `gitdir${count++}`), second = join(tmp, `gitdir${count++}`);
    for (const dir of [first, second]) { mkdirSync(dir); writeFileSync(join(dir, "HEAD"), "ref: refs/heads/main\n"); }
    writeFileSync(join(root, ".git"), `gitdir: ${first}\n`);
    vi.mocked(fsWatch).mockClear();
    const w = await watchScope(root, [".doan/canvases"]);
    expect(watchedPaths()).toContain(first);
    w.reset();
    writeFileSync(join(first, "ORIG_HEAD"), "x\n");
    expect(await within(1_000, () => w.calls().some(call => call.git))).toBe(true);
    await settle(() => w.calls().length);
    writeFileSync(join(root, ".git"), `gitdir: ${second}\n`);
    expect(await within(1_000, () => watchedPaths().includes(second))).toBe(true);
    await settle(() => w.calls().length);
    w.reset();
    writeFileSync(join(second, "FETCH_HEAD"), "x\n");
    expect(await within(1_000, () => w.calls().some(call => call.git))).toBe(true);
  });

  // A `.doan/` change must not reload the canvas, even when `serve` points into `.doan`.
  test("a .doan/ change is never served, even with .doan in scope", async () => {
    const root = repo();
    vi.mocked(fsWatch).mockClear();
    const w = await watchScope(root, [".doan", ".doan/config.json", ".doan/canvases"]);
    expect(recursivePaths().filter((path) => path.startsWith(join(root, ".doan")))).toEqual([join(root, ".doan/canvases")]);
    await expectChange(w, () => writeFileSync(join(root, ".doan", "notes.txt"), ""), REREAD);
    await expectChange(w, () => writeFileSync(join(root, ".doan", "config.json"), '{"v":1,"serve":[".doan"]}'), REREAD);
  });

  test("an atomic save of a tokenCss file is served without a re-read, every time", async () => {
    const root = repo();
    mkdirSync(join(root, "styles"));
    writeFileSync(join(root, "styles", "tokens.css"), "a{}");
    const w = await watchScope(root, [".doan/canvases", "styles/tokens.css"]);
    await expectChange(w, () => atomicSave(join(root, "styles", "tokens.css"), "b{}"), SERVED);
    await expectChange(w, () => atomicSave(join(root, "styles", "tokens.css"), "c{}"), SERVED);
  });

  // The temporary file of an atomic save at the root is an unknown root name,
  // which re-reads like any other root event (the root's own deletion is one).
  test("a tokenCss file at the repo root is served", async () => {
    const root = repo();
    writeFileSync(join(root, "tokens.css"), "a{}");
    const w = await watchScope(root, [".doan/canvases", "tokens.css"]);
    await expectChange(w, () => writeFileSync(join(root, "tokens.css"), "b{}"), SERVED);
    await expectChange(w, () => atomicSave(join(root, "tokens.css"), "c{}"), BOTH);
  });

  test("a sibling of a served file is ignored", async () => {
    const root = repo();
    mkdirSync(join(root, "styles"));
    writeFileSync(join(root, "styles", "tokens.css"), "a{}");
    const w = await watchScope(root, [".doan/canvases", "styles/tokens.css"]);
    await expectQuiet(w, () => writeFileSync(join(root, "styles", "other.css"), "x{}"));
  });

  test("a served directory is watched recursively", async () => {
    const root = repo();
    mkdirSync(join(root, "assets", "img"), { recursive: true });
    const w = await watchScope(root, ["assets", ".doan/canvases"]);
    await expectChange(w, () => writeFileSync(join(root, "assets", "img", "x.svg"), "<svg/>"), SERVED);
  });

  // A build step that wipes its output directory replaces it in one burst.
  test("a served directory at the root that is replaced is a served change", async () => {
    const root = repo();
    mkdirSync(join(root, "dist"));
    writeFileSync(join(root, "dist", "a.css"), "a{}");
    const w = await watchScope(root, [".doan/canvases", "dist"]);
    await expectChange(w, () => {
      rmSync(join(root, "dist"), { recursive: true });
      mkdirSync(join(root, "dist"));
      writeFileSync(join(root, "dist", "a.css"), "b{}");
    }, BOTH);
  });

  // Closing the deleted directory's watcher recreates the stream, which can report the setup's events again; replaying
  // every recorded event on each open and close makes that happen every run.
  test("a nested served directory deleted and created again is watched again", async () => {
    const recorded = await recordEvents();
    const root = repo({}, (dir) => {
      mkdirSync(join(dir, "web", "dist"), { recursive: true });
      writeFileSync(join(dir, "web", "dist", "a.css"), "a{}");
    });
    await vi.waitFor(() => expect(recorded.some((path) => path.endsWith("/web/dist/a.css"))).toBe(true), { timeout: 5_000, interval: 20 });
    raw.replay = recorded;
    const w = await watchScope(root, [".doan/canvases", "web/dist"]);
    await expectChange(w, () => rmSync(join(root, "web", "dist"), { recursive: true }), SERVED);
    await expectChange(w, () => {
      mkdirSync(join(root, "web", "dist"));
      writeFileSync(join(root, "web", "dist", "a.css"), "b{}");
    }, SERVED);
    await expectChange(w, () => writeFileSync(join(root, "web", "dist", "a.css"), "c{}"), SERVED);
  });

  // A build tool's clean step wipes an intermediate directory of a served file while the levels above it stay.
  test("a served file whose intermediate directory is deleted and created again is watched again", async () => {
    const root = repo();
    mkdirSync(join(root, "src", "styles"), { recursive: true });
    writeFileSync(join(root, "src", "styles", "tokens.css"), "a{}");
    const w = await watchScope(root, [".doan/canvases", "src/styles/tokens.css"]);
    await expectChange(w, () => rmSync(join(root, "src", "styles"), { recursive: true }), SERVED);
    await expectChange(w, () => {
      mkdirSync(join(root, "src", "styles"));
      writeFileSync(join(root, "src", "styles", "tokens.css"), "b{}");
    }, SERVED);
    await expectChange(w, () => atomicSave(join(root, "src", "styles", "tokens.css"), "c{}"), SERVED);
  });

  test("a sibling of a served file or of its ancestors is ignored", async () => {
    const root = repo();
    mkdirSync(join(root, "src", "styles"), { recursive: true });
    writeFileSync(join(root, "src", "styles", "tokens.css"), "a{}");
    const w = await watchScope(root, [".doan/canvases", "src/styles/tokens.css"]);
    await expectQuiet(w, () => {
      writeFileSync(join(root, "src", "main.ts"), "x");
      mkdirSync(join(root, "src", "other"));
      writeFileSync(join(root, "src", "styles", "other.css"), "x{}");
    });
  });

  test("an included source remote triggers a listing and canvas refresh after atomic replacement", async () => {
    const root = repo(), source = repo({}, s => {
      mkdirSync(join(s, ".git"));
      writeFileSync(join(s, ".git", "config"), "[include]\npath=remotes.inc");
      writeFileSync(join(s, ".git", "remotes.inc"), '[remote "origin"]\nurl=https://github.com/acme/demo');
    });
    const included = join(source, ".git", "remotes.inc");
    const w = await watchScope(root, []);
    open!.setScope([], [{ path: source, remote: "github.com/acme/demo", state: "mapped", scope: [] }]);
    await settle(() => w.calls().length);
    await expectChange(w, () => atomicSave(included, '[remote "origin"]\nurl=https://github.com/acme/other'), BOTH);
    open!.setScope([]);
    await expectQuiet(w, () => atomicSave(included, ""));
  });

  test("a linked include observes target recreation after refreshing the unavailable source", async () => {
    const remote = '[remote "origin"]\nurl=https://github.com/acme/demo';
    const root = repo(), target = join(repo({}, d => writeFileSync(join(d, "remote.inc"), remote)), "remote.inc");
    const source = repo({}, s => {
      mkdirSync(join(s, ".git"));
      writeFileSync(join(s, ".git", "config"), "[include]\npath=remote.inc");
      symlinkSync(target, join(s, ".git", "remote.inc"));
    });
    const mapped = { path: source, remote: "github.com/acme/demo", state: "mapped" as const, scope: [] };
    const w = await watchScope(root, []);
    open!.setScope([], [mapped]);
    await settle(() => w.calls().length);
    await expectChange(w, () => unlinkSync(target), BOTH);
    open!.setScope([], [{ ...mapped, state: "not_mapped" }]);
    await settle(() => w.calls().length);
    await expectChange(w, () => writeFileSync(target, remote), BOTH);
  });

  test("a known not_mapped path observes config repair without serving its assets", async () => {
    const root = repo(), source = repo({}, s => {
      mkdirSync(join(s, ".git"));
      writeFileSync(join(s, ".git", "config"), "[incomplete");
      writeFileSync(join(s, "tokens.css"), "a{}");
    });
    const config = join(source, ".git/config"), asset = join(source, "tokens.css");
    const w = await watchScope(root, []);
    const unavailable = { remote: "github.com/acme/demo", state: "not_mapped" as const, scope: [] };
    open!.setScope([], [{ ...unavailable, path: source, configured: ["tokens.css"] }]);
    await settle(() => w.calls().length);
    await expectQuiet(w, () => atomicSave(asset, "b{}"));
    await expectChange(w, () => atomicSave(config, '[remote "origin"]\nurl=https://github.com/acme/demo'), BOTH);
    open!.setScope([], [{ ...unavailable, configured: ["tokens.css"] }]);
    await expectQuiet(w, () => atomicSave(config, "[incomplete"));
  });

  test("an overlapping source directory and token keep deep edits and token restoration observable", async () => {
    const root = repo(), source = repo({}, s => {
      mkdirSync(join(s, "theme/icons/nested"), { recursive: true });
      writeFileSync(join(s, "theme/icons/nested/asset.css"), "a{}");
      writeFileSync(join(s, "theme/tokens.css"), "a{}");
    });
    const asset = join(source, "theme/icons/nested/asset.css"), token = join(source, "theme/tokens.css");
    const configured = ["theme", "theme/tokens.css"];
    const mapped = { path: source, remote: "github.com/acme/demo", state: "mapped" as const, scope: configured };
    const w = await watchScope(root, []);
    open!.setScope([], [{ ...mapped, configured }]);
    await settle(() => w.calls().length);
    await expectChange(w, () => writeFileSync(asset, "b{}"), SERVED);
    await expectChange(w, () => rmSync(token), BOTH);
    open!.setScope([], [{ ...mapped, scope: ["theme"], configured }]);
    await expectChange(w, () => writeFileSync(token, "b{}"), BOTH);
    open!.setScope([], [{ ...mapped, scope: ["theme"], configured: ["theme"] }]);
    await expectChange(w, () => writeFileSync(token, "c{}"), SERVED);
    open!.setScope([]);
    await expectQuiet(w, () => writeFileSync(asset, "c{}"));
  });

  test.each(["tokens.css", "theme/css/tokens.css"])("re-reads a restored source file %s after it leaves the serving scope", async rel => {
    const root = repo(), source = repo({}, s => {
      mkdirSync(dirname(join(s, rel)), { recursive: true });
      writeFileSync(join(s, rel), "a{}");
    });
    const path = join(source, rel);
    const mapped = { path: source, remote: "github.com/acme/demo", state: "mapped" as const, scope: [rel] };
    const w = await watchScope(root, []);
    open!.setScope([], [{ ...mapped, configured: [rel] }]);
    await settle(() => w.calls().length);
    await expectChange(w, () => rmSync(path), BOTH);
    open!.setScope([], [{ ...mapped, scope: [], configured: [rel] }]);
    await expectChange(w, () => writeFileSync(path, "b{}"), BOTH);
    open!.setScope([], [{ ...mapped, scope: [], configured: [] }]);
    await expectQuiet(w, () => writeFileSync(path, "c{}"));
  });

  // Two sources side by side, as checkouts usually are (`~/code/web`, `~/code/mobile`): each one's entries in the
  // shared parent must stay observable, not only the first source's.
  function siblingSources(build: (parent: string) => void): { web: string; mobile: string } {
    const parent = repo({ design: false, doan: false }, build);
    return { web: join(parent, "web"), mobile: join(parent, "mobile") };
  }

  test("two mapped sources in one parent each serve their own token edits", async () => {
    const root = repo();
    const { web, mobile } = siblingSources(p => {
      for (const name of ["web", "mobile"]) { mkdirSync(join(p, name)); writeFileSync(join(p, name, "tokens.css"), "a{}"); }
    });
    const w = await watchScope(root, []);
    open!.setScope([], [
      { name: "web", path: web, remote: "github.com/acme/web", state: "mapped", scope: ["tokens.css"], configured: ["tokens.css"] },
      { name: "mobile", path: mobile, remote: "github.com/acme/mobile", state: "mapped", scope: ["tokens.css"], configured: ["tokens.css"] },
    ]);
    await settle(() => w.calls().length);
    // A file at a source's root goes through its root entry, which also re-reads, as with one source.
    await expectChange(w, () => atomicSave(join(web, "tokens.css"), "b{}"), BOTH);
    await expectChange(w, () => atomicSave(join(mobile, "tokens.css"), "b{}"), BOTH);
  });

  test("the second of two sibling sources coming back re-reads the listing", async () => {
    const root = repo();
    const { web, mobile } = siblingSources(p => { mkdirSync(join(p, "web")); mkdirSync(join(p, "mobile")); });
    const away = `${mobile}-away`;
    const sources = [
      { name: "web", path: web, remote: "github.com/acme/web", state: "mapped" as const, scope: [] },
      { name: "mobile", path: mobile, remote: "github.com/acme/mobile", state: "missing" as const, scope: [] },
    ];
    renameSync(mobile, away);
    const w = await watchScope(root, []);
    open!.setScope([], sources);
    await settle(() => w.calls().length);
    await expectChange(w, () => renameSync(away, mobile), BOTH);
  });

  test("sibling sources including files from one directory keep both includes observable", async () => {
    const remote = (name: string) => `[remote "origin"]\nurl=https://github.com/acme/${name}`;
    const root = repo();
    const { web, mobile } = siblingSources(p => {
      for (const name of ["web", "mobile"]) {
        mkdirSync(join(p, name, ".git"), { recursive: true });
        writeFileSync(join(p, name, ".git", "config"), `[include]\npath=../../${name}.inc`);
        writeFileSync(join(p, `${name}.inc`), remote(name));
      }
    });
    const w = await watchScope(root, []);
    open!.setScope([], [
      { name: "web", path: web, remote: "github.com/acme/web", state: "not_mapped", scope: [] },
      { name: "mobile", path: mobile, remote: "github.com/acme/mobile", state: "not_mapped", scope: [] },
    ]);
    await settle(() => w.calls().length);
    await expectChange(w, () => atomicSave(join(web, "..", "web.inc"), remote("other")), BOTH);
    await expectChange(w, () => atomicSave(join(mobile, "..", "mobile.inc"), remote("other")), BOTH);
  });

  test("an asset edit in an unavailable source stays quiet while another source serves", async () => {
    const root = repo();
    const { web, mobile } = siblingSources(p => {
      for (const name of ["web", "mobile"]) { mkdirSync(join(p, name)); writeFileSync(join(p, name, "tokens.css"), "a{}"); }
    });
    const w = await watchScope(root, []);
    open!.setScope([], [
      { name: "web", path: web, remote: "github.com/acme/web", state: "mapped", scope: ["tokens.css"], configured: ["tokens.css"] },
      { name: "mobile", path: mobile, remote: "github.com/acme/mobile", state: "mismatch", scope: [], configured: ["tokens.css"] },
    ]);
    await settle(() => w.calls().length);
    await expectQuiet(w, () => atomicSave(join(mobile, "tokens.css"), "b{}"));
    await expectChange(w, () => atomicSave(join(web, "tokens.css"), "b{}"), BOTH);
  });

  test("a path that leaves the scope is no longer watched", async () => {
    const root = repo();
    mkdirSync(join(root, "assets"));
    mkdirSync(join(root, "styles"));
    writeFileSync(join(root, "styles", "tokens.css"), "a{}");
    const w = await watchScope(root, ["assets", ".doan/canvases", "styles/tokens.css"]);
    open?.setScope([".doan/canvases"]);
    await expectQuiet(w, () => {
      writeFileSync(join(root, "assets", "x.css"), "x{}");
      atomicSave(join(root, "styles", "tokens.css"), "b{}");
    });
  });

  test("a path that joins the scope on a later read is watched from then on", async () => {
    const root = repo();
    mkdirSync(join(root, "assets"));
    const w = await watchScope(root, [".doan/canvases"]);
    await expectQuiet(w, () => writeFileSync(join(root, "assets", "x.css"), "x{}"));
    open?.setScope(["assets", ".doan/canvases"]);
    await settle(() => w.calls().length);
    await expectChange(w, () => writeFileSync(join(root, "assets", "y.css"), "y{}"), SERVED);
  });

  test("a serve path inside .doan/canvases/ gets no watcher of its own", async () => {
    const root = repo();
    mkdirSync(join(root, ".doan/canvases", "assets"), { recursive: true });
    vi.mocked(fsWatch).mockClear();
    const w = await watchScope(root, [".doan/canvases", ".doan/canvases/assets"]);
    expect(watchedPaths()).not.toContain(join(root, ".doan/canvases", "assets"));
    await expectChange(w, () => writeFileSync(join(root, ".doan/canvases", "assets", "x.css"), "x{}"), { ...REREAD, names: [".doan/canvases/assets/x.css"] });
  });

  // `doan ls` reports a symlinked `doan` by its real path, and the root
  // watcher skips the symlink itself.
  test("a symlinked .doan/canvases/ is watched recursively through its real path", async () => {
    const root = repo({ design: false });
    mkdirSync(join(root, "docs", ".doan/canvases", "sub"), { recursive: true });
    symlinkSync(join("..", "docs", ".doan/canvases"), join(root, ".doan/canvases"));
    vi.mocked(fsWatch).mockClear();
    const w = await watchScope(root, ["docs/.doan/canvases"]);
    expect(watchedPaths()).not.toContain(join(root, ".doan/canvases"));
    await expectChange(w, () => writeFileSync(join(root, "docs", ".doan/canvases", "sub", "a.html"), ""), SERVED);
  });

  test(".doan/canvases/ and a served file changing together make one call with both flags and the names", async () => {
    const root = repo();
    mkdirSync(join(root, "assets"));
    const w = await watchScope(root, ["assets", ".doan/canvases"]);
    w.reset();
    writeFileSync(join(root, ".doan/canvases", "b.html"), "");
    writeFileSync(join(root, "assets", "x.css"), "x{}");
    expect(await within(1_000, () => w.calls().length >= 1)).toBe(true);
    await sleep(400);
    expect(w.calls()).toEqual([{ ...BOTH, names: [".doan/canvases/b.html"], servedNames: ["assets/x.css"] }]);
  });

  test("changes less than 200 ms apart make one call", async () => {
    const root = repo();
    mkdirSync(join(root, "assets"));
    const w = await watchScope(root, ["assets", ".doan/canvases"]);
    w.reset();
    for (let i = 0; i < 4; i++) {
      writeFileSync(join(root, "assets", `x${i}.css`), "x{}");
      await sleep(40);
    }
    expect(await within(1_000, () => w.calls().length >= 1)).toBe(true);
    await sleep(400);
    expect(w.calls()).toHaveLength(1);
    expect({ ...w.calls()[0], servedNames: [...w.calls()[0]!.servedNames ?? []].sort() }).toEqual({ ...SERVED, servedNames: ["assets/x0.css", "assets/x1.css", "assets/x2.css", "assets/x3.css"] });
  });
});

describe("createRefresher", () => {
  test("debounces triggers into one run", async () => {
    let runs = 0;
    const refresher = createRefresher(async () => {
      runs++;
    }, 50);
    refresher.trigger(REREAD);
    await sleep(20);
    refresher.trigger(REREAD);
    await sleep(20);
    refresher.trigger(REREAD);
    expect(runs).toBe(0);
    await sleep(120);
    expect(runs).toBe(1);
    refresher.close();
  });

  test("runs once more when triggered during a run, never two at a time", async () => {
    let runs = 0;
    let active = 0;
    let overlapped = false;
    const refresher = createRefresher(async () => {
      runs++;
      active++;
      if (active > 1) overlapped = true;
      await sleep(150);
      active--;
    }, 20);
    refresher.trigger(REREAD);
    await sleep(60);
    refresher.trigger(REREAD);
    refresher.trigger(REREAD);
    await sleep(500);
    expect(runs).toBe(2);
    expect(overlapped).toBe(false);
    refresher.close();
  });

  test("keeps going after a run fails", async () => {
    let runs = 0;
    const refresher = createRefresher(async () => {
      runs++;
      throw new Error("boom");
    }, 20);
    refresher.trigger(REREAD);
    await sleep(80);
    refresher.trigger(REREAD);
    await sleep(80);
    expect(runs).toBe(2);
    refresher.close();
  });

  test("close drops a pending run", async () => {
    let runs = 0;
    const refresher = createRefresher(async () => {
      runs++;
    }, 50);
    refresher.trigger(REREAD);
    refresher.close();
    await sleep(120);
    expect(runs).toBe(0);
  });

  test("merges the flags of triggers within one debounce", async () => {
    const runs: Change[] = [];
    const refresher = createRefresher(async (change) => {
      runs.push(change);
    }, 50);
    refresher.trigger(REREAD);
    await sleep(20);
    refresher.trigger(SERVED);
    await sleep(120);
    expect(runs).toEqual([BOTH]);
    refresher.close();
  });

  test("unions design names across triggers within one debounce", async () => {
    const runs: Change[] = [];
    const refresher = createRefresher(async (change) => {
      runs.push(change);
    }, 50);
    refresher.trigger({ reread: true, served: false, names: ["a.html"] });
    await sleep(20);
    refresher.trigger({ reread: true, served: false, names: ["sub/b.html", "a.html"] });
    await sleep(120);
    expect(runs).toEqual([{ reread: true, served: false, names: ["a.html", "sub/b.html"] }]);
    refresher.close();
  });

  test("leaves names out of a run no design event reached", async () => {
    const runs: Change[] = [];
    const refresher = createRefresher(async (change) => {
      runs.push(change);
    }, 20);
    refresher.trigger(REREAD);
    refresher.trigger(SERVED);
    await sleep(80);
    expect(runs).toHaveLength(1);
    expect(runs[0]).not.toHaveProperty("names");
    refresher.close();
  });

  test("a trigger without names keeps the names gathered so far", async () => {
    const runs: Change[] = [];
    const refresher = createRefresher(async (change) => {
      runs.push(change);
    }, 50);
    refresher.trigger({ reread: true, served: false, names: ["a.html"] });
    refresher.trigger(SERVED);
    refresher.trigger(REREAD);
    await sleep(120);
    expect(runs).toEqual([{ reread: true, served: true, names: ["a.html"] }]);
    refresher.close();
  });

  test("an unknown name sticks until a run takes it", async () => {
    const runs: Change[] = [];
    const refresher = createRefresher(async (change) => {
      runs.push(change);
    }, 50);
    refresher.trigger({ reread: true, served: false, names: ["a.html"] });
    refresher.trigger({ reread: true, served: false, names: null });
    refresher.trigger({ reread: true, served: false, names: ["b.html"] });
    await sleep(120);
    refresher.trigger({ reread: true, served: false, names: ["c.html"] });
    await sleep(120);
    expect(runs).toEqual([
      { reread: true, served: false, names: null },
      { reread: true, served: false, names: ["c.html"] },
    ]);
    refresher.close();
  });

  test("names arriving during a run reach the run after it, not the running one", async () => {
    const runs: Change[] = [];
    const seen: (readonly string[] | null | undefined)[] = [];
    const refresher = createRefresher(async (change) => {
      runs.push(change);
      seen.push(change.names === null || change.names === undefined ? change.names : [...change.names]);
      await sleep(150);
    }, 20);
    refresher.trigger({ reread: true, served: false, names: ["a.html"] });
    await sleep(60);
    refresher.trigger({ reread: true, served: false, names: ["b.html"] });
    refresher.trigger({ reread: true, served: false, names: null });
    await sleep(500);
    expect(seen).toEqual([["a.html"], null]);
    // The running change was not mutated by the later triggers.
    expect(runs[0]).toEqual({ reread: true, served: false, names: ["a.html"] });
    refresher.close();
  });

  test("carries a change made during a run into the run after it", async () => {
    const runs: Change[] = [];
    const refresher = createRefresher(async (change) => {
      runs.push(change);
      await sleep(150);
    }, 20);
    refresher.trigger(REREAD);
    await sleep(60);
    refresher.trigger(SERVED);
    await sleep(500);
    expect(runs).toEqual([REREAD, SERVED]);
    refresher.close();
  });
});

test("canvas assets reload after creation, editing and directory replacement", async () => {
  const root = repo();
  const w = await watchScope(root, [".doan/canvases"]);
  const assets = join(root, ".doan/assets");
  await expectChange(w, () => mkdirSync(assets), BOTH);
  await expectChange(w, () => writeFileSync(join(assets, "style.css"), "a{}"), SERVED);
  await expectChange(w, () => {
    rmSync(assets, { recursive: true });
    mkdirSync(assets);
    writeFileSync(join(assets, "style.css"), "b{}");
  }, BOTH);
  await expectChange(w, () => writeFileSync(join(assets, "style.css"), "c{}"), SERVED);
});

// libuv recreates its shared FSEvents stream from "now" whenever a watcher opens or closes, so `.doan`'s own event for
// the replaced directory can be lost during the re-arm; the replacement alone must count.
test("a replaced canvas assets directory reloads even when .doan's event for it is lost", async () => {
  const root = repo();
  const assets = join(root, ".doan/assets");
  mkdirSync(assets);
  writeFileSync(join(assets, "style.css"), "a{}");
  const w = await watchScope(root, [".doan/canvases"]);
  raw.drop = (path, filename) => path === join(root, ".doan") && filename === "assets";
  await expectChange(w, () => {
    rmSync(assets, { recursive: true });
    mkdirSync(assets);
    writeFileSync(join(assets, "style.css"), "b{}");
  }, BOTH);
});

// `doan ls` does not list a symlinked `.doan/ds`, and its scope names the real path.
test("a symlinked .doan/ds/ gets no watcher of its own and is served through its real path", async () => {
  const root = repo();
  mkdirSync(join(root, "docs", "ds"), { recursive: true });
  symlinkSync(join("..", "docs", "ds"), join(root, ".doan/ds"));
  vi.mocked(fsWatch).mockClear();
  const w = await watchScope(root, [".doan/canvases", "docs/ds"]);
  expect(watchedPaths()).not.toContain(join(root, ".doan/ds"));
  await expectChange(w, () => writeFileSync(join(root, "docs", "ds", "a.html"), ""), SERVED);
});

test("fixed watchers never follow a symlinked .doan directory", async () => {
  const root = repo({ design: false, doan: false });
  const outside = repo();
  symlinkSync(join(outside, ".doan"), join(root, ".doan"));
  vi.mocked(fsWatch).mockClear();
  await watchScope(root, []);
  expect(watchedPaths().filter(path => path.startsWith(join(root, ".doan")))).toEqual([]);
});

describe("watchFolder names served changes for documents", () => {
  test("a served document's change carries its repo-relative name, and an asset's", async () => {
    const root = repo();
    mkdirSync(join(root, "docs/served"), { recursive: true });
    mkdirSync(join(root, ".doan/assets/docs"), { recursive: true });
    writeFileSync(join(root, "docs/served/guide.md"), "# a");
    writeFileSync(join(root, ".doan/assets/docs/brief.md"), "# a");
    const w = await watchScope(root, ["docs/served", ".doan/assets"]);
    w.reset();
    writeFileSync(join(root, "docs/served/guide.md"), "# b");
    await vi.waitFor(() => expect(w.calls().flatMap(call => call.servedNames ?? [])).toContain("docs/served/guide.md"), { timeout: 5_000, interval: 20 });
    w.reset();
    writeFileSync(join(root, ".doan/assets/docs/brief.md"), "# b");
    await vi.waitFor(() => expect(w.calls().flatMap(call => call.servedNames ?? [])).toContain(".doan/assets/docs/brief.md"), { timeout: 5_000, interval: 20 });
    expect(w.calls().every(call => call.served && call.servedNames !== undefined)).toBe(true);
  });
});

describe("createRefresher served names", () => {
  test("unions served names, and one served trigger without names makes them unknown", async () => {
    const runs: Change[] = [];
    const refresher = createRefresher(async change => { runs.push(change); }, 10);
    refresher.trigger({ reread: false, served: true, servedNames: ["a.md"] });
    refresher.trigger({ reread: false, served: true, servedNames: ["b.md", "a.md"] });
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    expect(runs[0]).toEqual({ reread: false, served: true, servedNames: ["a.md", "b.md"] });
    refresher.trigger({ reread: false, served: true, servedNames: ["a.md"] });
    refresher.trigger(SERVED);
    refresher.trigger({ reread: false, served: true, servedNames: ["c.md"] });
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    expect(runs[1]).toEqual(SERVED);
    refresher.close();
  });
});

describe("watchFolder and a bound document's folder wiped and recreated", () => {
  // The recreated folder's own file events can arrive before its new watcher: the folder's name above the document must
  // still re-read the listing, so a document listed missing by the wipe shows again.
  test("the changes after the recreate re-read the listing for the bound document", async () => {
    const root = repo();
    mkdirSync(join(root, "docs/served"), { recursive: true });
    writeFileSync(join(root, "docs/served/guide.md"), "# a");
    const w = await watchScope(root, ["docs/served"]);
    const listed = [{ path: "docs/served/guide.md", problem: "missing" }];
    w.reset();
    rmSync(join(root, "docs/served"), { recursive: true });
    mkdirSync(join(root, "docs/served"));
    writeFileSync(join(root, "docs/served/guide.md"), "# b");
    // As shell.ts reads a change: a served one without its names is unknown.
    const rereads = () => w.calls().some(call => call.reread ||
      docChanges(call.served && call.servedNames === undefined ? null : [...call.names ?? [], ...call.servedNames ?? []], listed, path => existsSync(join(root, path))).reread);
    await vi.waitFor(() => expect(rereads()).toBe(true), { timeout: 5_000, interval: 20 });
  });
});
