import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { thumbnailKey } from "./thumbnailCache";
import { createThumbnails, type ThumbnailDeps, type ThumbnailReply, type Thumbnails } from "./thumbnails";
import type { CanvasRow, FolderEntry } from "./view";

// Holds the cache directory's `mkdir` while set, to stop a cache write midway.
const mkdirGate = vi.hoisted(() => ({ dir: "", held: false, release: () => {} }));
const writeGate = vi.hoisted(() => ({ dir: "", temp: "", release: () => {} }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    writeFile: async (...args: Parameters<typeof actual.writeFile>) => {
      await actual.writeFile(...args);
      const path = String(args[0]);
      if (writeGate.dir && path.startsWith(writeGate.dir + "/") && path.endsWith(".tmp")) {
        writeGate.temp = path;
        await new Promise<void>(resolve => { writeGate.release = resolve; });
      }
    },
    mkdir: async (...args: Parameters<typeof actual.mkdir>) => {
      if (mkdirGate.dir !== "" && String(args[0]) === mkdirGate.dir) {
        mkdirGate.held = true;
        await new Promise<void>((resolve) => { mkdirGate.release = resolve; });
      }
      return actual.mkdir(...args);
    },
  };
});

const tmp = mkdtempSync(join(tmpdir(), "doan-thumbnails-"));
let count = 0;
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// Every service a test made, and the captures it left waiting, are let go at
// the end so nothing of one test runs into the next.
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  mkdirGate.dir = "";
  mkdirGate.release();
  writeGate.dir = "";
  writeGate.release();
});
function make(deps: ThumbnailDeps): Thumbnails {
  const thumbnails = createThumbnails(deps);
  cleanups.push(() => thumbnails.dispose());
  return thumbnails;
}

const PNG = (label: string) => Buffer.from(`png:${label}`);

const META = `${JSON.stringify({ mtimeMs: 1, size: 1, appVersion: "1.0.0", tokens: "t" })}\n`;

interface Fixture {
  root: string;
  dir: string;
  entries: FolderEntry[];
  captures: string[];
  changed: string[];
  // Captures wait here when set; release() lets the oldest finish and fails when none is waiting, so a release is never
  // lost to a capture that has not started yet.
  hold: boolean;
  release(result?: Buffer | null): void;
  result: (url: string) => Buffer | null;
  deps: ThumbnailDeps;
}

function fixture(canvases = [".doan/canvases/a.html", ".doan/canvases/b.html"]): Fixture {
  const base = join(tmp, `t${count++}`);
  const root = join(base, "repo");
  mkdirSync(join(root, ".doan/canvases"), { recursive: true });
  mkdirSync(join(root, ".doan/ds"), { recursive: true });
  mkdirSync(join(root, "styles"));
  writeFileSync(join(root, "styles", "tokens.css"), "a{}");
  for (const path of canvases) writeFileSync(join(root, path), `<title>${path}</title>`);
  const waiting: ((result?: Buffer | null) => void)[] = [];
  const f: Fixture = {
    root,
    dir: join(base, "thumbnails"),
    entries: [{ path: root, kind: "list", servedRev: 0, canvases: canvases.map((path) => row(path)) }],
    captures: [],
    changed: [],
    hold: false,
    release: (result) => {
      const next = waiting.shift();
      if (next === undefined) throw new Error("no capture is waiting");
      next(result);
    },
    result: (url) => PNG(url.split("/").at(-1) ?? ""),
    deps: {
      dir: join(base, "thumbnails"),
      appVersion: "1.0.0",
      entries: () => f.entries,
      scope: () => [".doan/canvases", "styles/tokens.css"],
      capturer: {
        capture: async (url) => {
          f.captures.push(url);
          if (!f.hold) return f.result(url);
          return new Promise<Buffer | null>((resolve) => waiting.push((result) => resolve(result === undefined ? f.result(url) : result)));
        },
        close: vi.fn(),
      },
      changed: (target) => f.changed.push(target.path),
    },
  };
  cleanups.push(() => { f.hold = false; for (const next of waiting.splice(0)) next(null); });
  return f;
}

function row(path: string, width: number | null = 1280): CanvasRow {
  return { path, url: `http://127.0.0.1:1/t/tok/k/${path}`, ...(width === null ? {} : { width }) };
}

function bump(f: Fixture): FolderEntry[] {
  f.entries = f.entries.map((entry) => (entry.kind === "list" ? { ...entry, servedRev: entry.servedRev + 1 } : entry));
  return f.entries;
}

function touch(path: string, content?: string): void {
  if (content !== undefined) writeFileSync(path, content);
  const later = new Date(Date.now() + 10_000 + count++ * 1000);
  utimesSync(path, later, later);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// get() answers before its job reaches the capturer, so a test waits for the
// capture to start before it releases one.
const started = (f: Fixture, count: number) => vi.waitFor(() => expect(f.captures).toHaveLength(count));
const ready = (png: Buffer): ThumbnailReply => ({ kind: "ready", png: new Uint8Array(png) });
const asBytes = (reply: ThumbnailReply) => (reply.kind === "ready" ? { kind: reply.kind, png: new Uint8Array(reply.png) } : reply);

test("a first get queues a capture, caches PNG and meta, and tells the renderer", async () => {
  const f = fixture();
  const thumbnails = make(f.deps);
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/a.html"]));
  expect(f.captures).toEqual(["http://127.0.0.1:1/t/tok/k/.doan/canvases/a.html"]);
  const key = thumbnailKey(f.root, ".doan/canvases/a.html");
  expect(readFileSync(join(f.dir, `${key}.png`))).toEqual(PNG("a.html"));
  expect(JSON.parse(readFileSync(join(f.dir, `${key}.json`), "utf8"))).toEqual({ mtimeMs: expect.any(Number), size: "<title>.doan/canvases/a.html</title>".length, appVersion: "1.0.0", tokens: expect.stringMatching(/^[0-9a-f]{64}$/) });
  expect(asBytes(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main"))).toEqual(ready(PNG("a.html")));
  expect(f.captures).toHaveLength(1);
});

test("a canvas without width, not listed, or in a folder that is not listed is unavailable and not captured", async () => {
  const f = fixture();
  f.entries = [{ path: f.root, kind: "list", servedRev: 0, canvases: [row(".doan/canvases/a.html", null)] }, { path: "/loading", kind: "loading" }];
  const thumbnails = make(f.deps);
  for (const [root, path] of [[f.root, ".doan/canvases/a.html"], [f.root, ".doan/canvases/b.html"], ["/loading", ".doan/canvases/a.html"], ["/other", ".doan/canvases/a.html"]] as const) {
    expect(await thumbnails.get(root, path, true, "main")).toEqual({ kind: "unavailable" });
  }
  expect(f.captures).toEqual([]);
});

test("a failed capture is unavailable until the canvas changes", async () => {
  const f = fixture();
  f.result = () => null;
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/a.html"]));
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "unavailable" });
  expect(existsSync(f.dir)).toBe(false);
  // A served change that leaves this canvas alone keeps the failure.
  thumbnails.entriesChanged(bump(f));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "unavailable" });
  f.result = (url) => PNG(url);
  touch(join(f.root, ".doan/canvases/a.html"), "<title>A2</title>");
  thumbnails.entriesChanged(bump(f));
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/a.html", ".doan/canvases/a.html"]));
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
  await vi.waitFor(() => expect(f.captures).toHaveLength(2));
});

test("one capture at a time, visible requests first", async () => {
  const f = fixture([".doan/canvases/a.html", ".doan/canvases/b.html", ".doan/canvases/c.html"]);
  f.hold = true;
  const thumbnails = make(f.deps);
  await thumbnails.get(f.root, ".doan/canvases/a.html", false, "main");
  await thumbnails.get(f.root, ".doan/canvases/b.html", false, "main");
  await thumbnails.get(f.root, ".doan/canvases/c.html", true, "main");
  await started(f, 1);
  expect(f.captures.map((url) => url.split("/").at(-1))).toEqual(["a.html"]);
  f.release();
  await started(f, 2);
  expect(f.captures.at(-1)?.endsWith("c.html")).toBe(true);
  f.release();
  await started(f, 3);
  f.release();
  await vi.waitFor(() => expect(f.changed).toHaveLength(3));
});

test("a later visible get moves a queued canvas ahead", async () => {
  const f = fixture([".doan/canvases/a.html", ".doan/canvases/b.html", ".doan/canvases/c.html"]);
  f.hold = true;
  const thumbnails = make(f.deps);
  for (const path of [".doan/canvases/a.html", ".doan/canvases/b.html", ".doan/canvases/c.html"]) await thumbnails.get(f.root, path, false, "main");
  expect(await thumbnails.get(f.root, ".doan/canvases/c.html", true, "main")).toEqual({ kind: "pending" });
  await started(f, 1);
  f.release();
  await started(f, 2);
  expect(f.captures.at(-1)?.endsWith("c.html")).toBe(true);
  f.release();
  await started(f, 3);
  f.release();
  await vi.waitFor(() => expect(f.changed).toHaveLength(3));
});

test("pausing lets the running capture finish and starts nothing until resumed", async () => {
  const f = fixture();
  f.hold = true;
  const thumbnails = make(f.deps);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  thumbnails.pause();
  await thumbnails.get(f.root, ".doan/canvases/b.html", true, "main");
  await started(f, 1);
  f.release();
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/a.html"]));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(f.captures).toHaveLength(1);
  thumbnails.resume();
  await started(f, 2);
  f.release();
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/a.html", ".doan/canvases/b.html"]));
});

test("a capture of a canvas edited while it ran is not cached, and a fresh one follows", async () => {
  const f = fixture();
  f.hold = true;
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await started(f, 1);
  touch(join(f.root, ".doan/canvases/a.html"), "<title>edited</title>");
  thumbnails.entriesChanged(bump(f));
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/a.html"]));
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
  f.release(PNG("old"));
  await started(f, 2);
  const key = thumbnailKey(f.root, ".doan/canvases/a.html");
  expect(existsSync(join(f.dir, `${key}.png`))).toBe(false);
  f.release(PNG("new"));
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/a.html", ".doan/canvases/a.html"]));
  expect(readFileSync(join(f.dir, `${key}.png`))).toEqual(PNG("new"));
});

test("a token CSS change makes every thumbnail of the folder stale; a canvas-only change only its own", async () => {
  const f = fixture();
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  for (const path of [".doan/canvases/a.html", ".doan/canvases/b.html"]) await thumbnails.get(f.root, path, true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(2));
  for (const path of [".doan/canvases/a.html", ".doan/canvases/b.html"]) expect((await thumbnails.get(f.root, path, true, "main")).kind).toBe("ready");
  f.changed.length = 0;
  touch(join(f.root, ".doan/canvases/b.html"), "<title>B2</title>");
  thumbnails.entriesChanged(bump(f));
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/b.html"]));
  expect((await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).kind).toBe("ready");
  expect(await thumbnails.get(f.root, ".doan/canvases/b.html", true, "main")).toEqual({ kind: "pending" });
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/b.html", ".doan/canvases/b.html"]));
  f.changed.length = 0;
  touch(join(f.root, "styles/tokens.css"), "a{color:red}");
  thumbnails.entriesChanged(bump(f));
  await vi.waitFor(() => expect(f.changed.sort()).toEqual([".doan/canvases/a.html", ".doan/canvases/b.html"]));
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
});

function bumpRow(f: Fixture, path: string): FolderEntry[] {
  f.entries = f.entries.map((entry) => (entry.kind === "list"
    ? { ...entry, canvases: entry.canvases.map((canvas) => (canvas.path === path ? { ...canvas, rev: (canvas.rev ?? 0) + 1 } : canvas)) }
    : entry));
  return f.entries;
}

// The shell moves a row's revision, not servedRev, when only that canvas file
// changed; only that canvas is checked, so an untouched one is not even looked at.
test("a row revision without a served bump re-checks only that canvas", async () => {
  const f = fixture();
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  for (const path of [".doan/canvases/a.html", ".doan/canvases/b.html"]) await thumbnails.get(f.root, path, true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(2));
  f.changed.length = 0;
  // a.html changes on disk too, but nothing reported it: it is not re-checked.
  touch(join(f.root, ".doan/canvases/a.html"), "<title>A2</title>");
  touch(join(f.root, ".doan/canvases/b.html"), "<title>B2</title>");
  thumbnails.entriesChanged(bumpRow(f, ".doan/canvases/b.html"));
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/b.html"]));
  await vi.waitFor(() => expect(f.captures).toHaveLength(2));
  await sleep(100);
  expect(f.changed).toEqual([".doan/canvases/b.html"]);
  expect(await thumbnails.get(f.root, ".doan/canvases/b.html", true, "main")).toEqual({ kind: "pending" });
  await vi.waitFor(() => expect(f.captures).toHaveLength(3));
  expect(f.captures.at(-1)).toMatch(/\.doan\/canvases\/b\.html$/);
});

test("a row revision on a canvas whose file did not change keeps its thumbnail", async () => {
  const f = fixture();
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(1));
  thumbnails.entriesChanged(bumpRow(f, ".doan/canvases/a.html"));
  await sleep(100);
  expect(f.changed).toHaveLength(1);
  expect((await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).kind).toBe("ready");
});

test("a token CSS edit or an app update while the app was closed is caught at the next get", async () => {
  const f = fixture();
  const first = make(f.deps);
  await first.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(1));
  first.dispose();
  expect((await make(f.deps).get(f.root, ".doan/canvases/a.html", true, "main")).kind).toBe("ready");
  touch(join(f.root, "styles/tokens.css"), "a{color:blue}");
  expect(await make({ ...f.deps, capturer: { capture: () => new Promise(() => {}), close: () => {} } }).get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
  const second = make(f.deps);
  await second.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(2));
  expect((await make(f.deps).get(f.root, ".doan/canvases/a.html", true, "main")).kind).toBe("ready");
  expect(await make({ ...f.deps, appVersion: "1.0.1", capturer: { capture: () => new Promise(() => {}), close: () => {} } }).get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
});

test("a change inside a served directory or to a non-canvas file under .doan/canvases/ makes every thumbnail of the folder stale", async () => {
  const f = fixture();
  mkdirSync(join(f.root, "styles", "img"));
  writeFileSync(join(f.root, "styles", "img", "logo.svg"), "<svg/>");
  mkdirSync(join(f.root, ".doan/assets"), { recursive: true });
  writeFileSync(join(f.root, ".doan/assets", "mock.css"), "b{}");
  f.deps.scope = () => [".doan/assets", ".doan/canvases", "styles"];
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  for (const path of [".doan/canvases/a.html", ".doan/canvases/b.html"]) await thumbnails.get(f.root, path, true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(2));
  for (const [file, content] of [["styles/img/logo.svg", "<svg>2</svg>"], [".doan/assets/mock.css", "b{color:red}"]] as const) {
    for (const path of [".doan/canvases/a.html", ".doan/canvases/b.html"]) await thumbnails.get(f.root, path, true, "main");
    await vi.waitFor(async () => expect((await thumbnails.get(f.root, ".doan/canvases/b.html", true, "main")).kind).toBe("ready"));
    f.changed.length = 0;
    touch(join(f.root, file), content);
    thumbnails.entriesChanged(bump(f));
    await vi.waitFor(() => expect(f.changed.slice(0, 2).sort()).toEqual([".doan/canvases/a.html", ".doan/canvases/b.html"]));
  }
});

// `.doan/ds/` is served, but its canvases are tracked by their own mtime like
// `.doan/canvases/` ones, so editing one does not restyle every other thumbnail.
test("a design-system canvas edit leaves the other thumbnails of the folder ready", async () => {
  const f = fixture([".doan/canvases/a.html", ".doan/ds/b.html"]);
  f.deps.scope = () => [".doan/canvases", ".doan/ds", "styles/tokens.css"];
  const first = make(f.deps);
  for (const path of [".doan/canvases/a.html", ".doan/ds/b.html"]) await first.get(f.root, path, true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(2));
  first.dispose();
  touch(join(f.root, ".doan/ds/b.html"), "<title>B2</title>");
  const second = make({ ...f.deps, capturer: { capture: () => new Promise(() => {}), close: () => {} } });
  expect((await second.get(f.root, ".doan/canvases/a.html", true, "main")).kind).toBe("ready");
  expect(await second.get(f.root, ".doan/ds/b.html", true, "main")).toEqual({ kind: "pending" });
});

test("a served directory edited while the app was closed is caught at the next get", async () => {
  const f = fixture();
  f.deps.scope = () => [".doan/assets", ".doan/canvases", "styles"];
  await make(f.deps).get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(1));
  expect((await make(f.deps).get(f.root, ".doan/canvases/a.html", true, "main")).kind).toBe("ready");
  touch(join(f.root, "styles/tokens.css"), "a{color:green}");
  expect(await make(f.deps).get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
});

test("the served files are read once per served revision, not per get", async () => {
  const f = fixture();
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(1));
  // Not yet reported by the watcher: the revision's signature still stands.
  touch(join(f.root, "styles/tokens.css"), "a{color:teal}");
  expect((await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).kind).toBe("ready");
  thumbnails.entriesChanged(bump(f));
  await vi.waitFor(() => expect(f.changed).toHaveLength(2));
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
});

// Walking 2001 entries can outlast waitFor's default 1 s under load. Each test waits at most twice,
// so two waits stay inside the 20 s testTimeout.
const WALK_WAIT = { timeout: 8_000 };

// Icon sets run to thousands of files: restarting must not take every thumbnail again, and an edit made while closed to
// any of them still must.
test("a folder serving thousands of files keeps its thumbnails across a restart and still catches a closed edit", async () => {
  const f = fixture([".doan/canvases/a.html"]);
  mkdirSync(join(f.root, "styles", "many"));
  for (let i = 0; i < 2100; i++) writeFileSync(join(f.root, "styles", "many", `${i}.css`), "");
  f.deps.scope = () => ["styles"];
  const first = make(f.deps);
  await first.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(1), WALK_WAIT);
  first.dispose();
  expect((await make(f.deps).get(f.root, ".doan/canvases/a.html", true, "main")).kind).toBe("ready");
  touch(join(f.root, "styles", "many", "999.css"), "a{}");
  expect(await make({ ...f.deps, capturer: { capture: () => new Promise(() => {}), close: () => {} } }).get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
});

const WALK_LIMIT = 20;

test("past the walk limit every served revision counts as changed", async () => {
  const f = fixture([".doan/canvases/a.html"]);
  mkdirSync(join(f.root, "styles", "many"));
  for (let i = 0; i <= WALK_LIMIT; i++) writeFileSync(join(f.root, "styles", "many", `${i}.css`), "");
  f.deps.scope = () => [".doan/assets", ".doan/canvases", "styles"];
  f.deps.walkLimit = WALK_LIMIT;
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(1), WALK_WAIT);
  expect((await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).kind).toBe("ready");
  thumbnails.entriesChanged(bump(f));
  await vi.waitFor(() => expect(f.changed).toHaveLength(2), WALK_WAIT);
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
});

const countsAsChangedPastLimit = async (f: ReturnType<typeof fixture>) => {
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(1), WALK_WAIT);
  expect((await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).kind).toBe("ready");
  thumbnails.entriesChanged(bump(f));
  await vi.waitFor(() => expect(f.changed).toHaveLength(2), WALK_WAIT);
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
};

test("the walk limit counts empty directories", async () => {
  const f = fixture([".doan/canvases/a.html"]);
  for (let i = 0; i <= WALK_LIMIT; i++) mkdirSync(join(f.root, "styles", String(i)));
  f.deps.scope = () => [".doan/assets", ".doan/canvases", "styles"];
  f.deps.walkLimit = WALK_LIMIT;
  await countsAsChangedPastLimit(f);
});

test("the walk limit counts canvas files", async () => {
  const names = Array.from({ length: WALK_LIMIT + 1 }, (_, i) => `.doan/canvases/c${i}.html`);
  const f = fixture([".doan/canvases/a.html", ...names]);
  f.deps.scope = () => [".doan/canvases"];
  f.deps.walkLimit = WALK_LIMIT;
  await countsAsChangedPastLimit(f);
});

test("a canvas that leaves the list is forgotten before it is captured", async () => {
  const f = fixture();
  f.hold = true;
  const thumbnails = make(f.deps);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await thumbnails.get(f.root, ".doan/canvases/b.html", true, "main");
  f.entries = [{ path: f.root, kind: "list", servedRev: 1, canvases: [row(".doan/canvases/a.html")] }];
  thumbnails.entriesChanged(f.entries);
  await started(f, 1);
  f.release();
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/a.html"]));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(f.captures).toHaveLength(1);
});

// A job that finds nothing to capture when it starts made no attempt, so it is not a failure that sticks until the
// canvas changes: the next get decides again.
test.each<[string, (f: Fixture) => void, (f: Fixture) => void]>([
  ["its width is gone", (f) => {
    f.entries = [{ path: f.root, kind: "list", servedRev: 0, canvases: [row(".doan/canvases/a.html", null), row(".doan/canvases/b.html")] }];
  }, (f) => {
    f.entries = [{ path: f.root, kind: "list", servedRev: 0, canvases: [{ ...row(".doan/canvases/a.html"), rev: 1 }, row(".doan/canvases/b.html")] }];
  }],
  ["its file cannot be read", (f) => rmSync(join(f.root, ".doan/canvases/a.html")), (f) => {
    writeFileSync(join(f.root, ".doan/canvases/a.html"), "<title>A2</title>");
    f.entries = [{ path: f.root, kind: "list", servedRev: 0, canvases: [{ ...row(".doan/canvases/a.html"), rev: 1 }, row(".doan/canvases/b.html")] }];
  }],
])("a queued canvas whose capture could not start because %s is captured once it is back", async (_label, lose, restore) => {
  const f = fixture();
  f.hold = true;
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  await thumbnails.get(f.root, ".doan/canvases/b.html", true, "main");
  await started(f, 1);
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
  lose(f);
  thumbnails.entriesChanged(f.entries);
  f.release();
  await vi.waitFor(() => expect([...f.changed].sort()).toEqual([".doan/canvases/a.html", ".doan/canvases/b.html"]));
  // The renderer asks again only when told: a card left waiting hears that its canvas changed.
  restore(f);
  thumbnails.entriesChanged(f.entries);
  await vi.waitFor(() => expect(f.changed.filter((path) => path === ".doan/canvases/a.html")).toHaveLength(2));
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
  await started(f, 2);
  expect(f.captures.at(-1)?.endsWith("a.html")).toBe(true);
});

// get() reads the cache before it queues; a removal in that gap must not leave a failure the re-added project inherits.
test("a project removed while a get reads the cache is captured when it is added back", async () => {
  const f = fixture([".doan/canvases/a.html"]);
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  const before = f.entries;
  const asked = thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  f.entries = [];
  const removal = thumbnails.removed([f.root], before);
  thumbnails.entriesChanged(f.entries);
  await asked;
  await removal;
  expect(f.captures).toEqual([]);
  f.entries = before;
  thumbnails.entriesChanged(f.entries);
  expect(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main")).toEqual({ kind: "pending" });
  await started(f, 1);
});

test("cleans orphaned cache and temp files once every root lists, keeping live and foreign files", async () => {
  const f = fixture([".doan/canvases/a.html"]);
  mkdirSync(f.dir);
  const live = thumbnailKey(f.root, ".doan/canvases/a.html");
  const orphan = thumbnailKey("/gone", ".doan/canvases/a.html");
  for (const name of [`${live}.png`, `${orphan}.png`, `${live}.png.abc.tmp`, "notes.txt"]) writeFileSync(join(f.dir, name), "x");
  for (const name of [`${live}.json`, `${orphan}.json`]) writeFileSync(join(f.dir, name), META);
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged([...f.entries, { path: "/slow", kind: "loading" }]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(readdirSync(f.dir)).toHaveLength(6);
  thumbnails.entriesChanged(f.entries);
  await vi.waitFor(() => expect(readdirSync(f.dir).sort()).toEqual([`${live}.json`, `${live}.png`, "notes.txt"].sort()));
  // Once per start: a later orphan waits for the next start.
  writeFileSync(join(f.dir, `${orphan}.png`), "x");
  thumbnails.entriesChanged([...f.entries]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(readdirSync(f.dir)).toContain(`${orphan}.png`);
});

test("removing a project deletes its cache files and drops its running capture", async () => {
  const f = fixture();
  const thumbnails = make(f.deps);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(1));
  f.hold = true;
  await thumbnails.get(f.root, ".doan/canvases/b.html", true, "main");
  await started(f, 2);
  const before = f.entries;
  f.entries = [];
  await thumbnails.removed([f.root], before);
  thumbnails.entriesChanged(f.entries);
  expect(readdirSync(f.dir)).toEqual([]);
  f.release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(readdirSync(f.dir)).toEqual([]);
  expect(f.changed).toHaveLength(1);
});

// The shell sends the new list before main calls removed (shell.ts remove/replace, then index.ts rootsLeft).
test("a missing project's cache files go on Remove or Locate although the list without it came first", async () => {
  const f = fixture([".doan/canvases/a.html"]);
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged(f.entries);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(1));
  expect(readdirSync(f.dir)).toHaveLength(2);
  f.entries = [{ path: f.root, kind: "notFound" }];
  thumbnails.entriesChanged(f.entries);
  const before = f.entries;
  f.entries = [];
  thumbnails.entriesChanged(f.entries);
  await thumbnails.removed([f.root], before);
  expect(readdirSync(f.dir)).toEqual([]);
});

test("a project removed while its cache write runs leaves no files behind", async () => {
  const f = fixture([".doan/canvases/a.html"]);
  const thumbnails = make(f.deps);
  mkdirGate.dir = f.dir;
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(mkdirGate.held).toBe(true));
  const before = f.entries;
  f.entries = [];
  const removal = thumbnails.removed([f.root], before);
  thumbnails.entriesChanged(f.entries);
  mkdirGate.dir = "";
  mkdirGate.release();
  await removal;
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(existsSync(f.dir) ? readdirSync(f.dir) : []).toEqual([]);
  expect(f.changed).toEqual([]);
});

test("dispose closes the capture window", () => {
  const f = fixture();
  make(f.deps).dispose();
  expect(f.deps.capturer.close).toHaveBeenCalledOnce();
});


test("visibility changes during cache reads determine the next capture", async () => {
  const f = fixture([".doan/canvases/a.html", ".doan/canvases/b.html", ".doan/canvases/c.html"]);
  f.hold = true;
  const thumbnails = make(f.deps);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await started(f, 1);
  const b = thumbnails.get(f.root, ".doan/canvases/b.html", true, "main");
  const c = thumbnails.get(f.root, ".doan/canvases/c.html", false, "main");
  thumbnails.visible(f.root, ".doan/canvases/b.html", false, "main");
  thumbnails.visible(f.root, ".doan/canvases/c.html", true, "main");
  await Promise.all([b, c]);
  f.release();
  await started(f, 2);
  expect(f.captures.at(-1)?.endsWith("c.html")).toBe(true);
});

test("visibility updates demote queued cards without scheduling new captures", async () => {
  const f = fixture([".doan/canvases/a.html", ".doan/canvases/b.html", ".doan/canvases/c.html"]);
  f.hold = true;
  const thumbnails = make(f.deps);
  for (const path of [".doan/canvases/a.html", ".doan/canvases/b.html", ".doan/canvases/c.html"]) await thumbnails.get(f.root, path, true, "main");
  await started(f, 1);
  thumbnails.visible(f.root, ".doan/canvases/b.html", false, "main");
  thumbnails.visible("/other", ".doan/canvases/b.html", true, "main");
  thumbnails.visible(f.root, ".doan/canvases/missing.html", true, "main");
  f.release();
  await started(f, 2);
  expect(f.captures.at(-1)?.endsWith("c.html")).toBe(true);
});

// The main window and the prototype window can both show a canvas's card: one window's card leaving the screen does
// not demote a canvas the other window still shows.
test("a canvas stays visible while any window shows it", async () => {
  const f = fixture([".doan/canvases/a.html", ".doan/canvases/b.html", ".doan/canvases/c.html"]);
  f.hold = true;
  const thumbnails = make(f.deps);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await started(f, 1);
  await thumbnails.get(f.root, ".doan/canvases/b.html", false, "main");
  await thumbnails.get(f.root, ".doan/canvases/c.html", true, "main");
  await thumbnails.get(f.root, ".doan/canvases/c.html", false, "prototype:1");
  thumbnails.visible(f.root, ".doan/canvases/c.html", false, "prototype:1");
  f.release();
  await started(f, 2);
  expect(f.captures.at(-1)?.endsWith("c.html")).toBe(true);
});

// A window that closes reports nothing more; what it showed stops counting as visible.
test("a closed window's visibility no longer counts", async () => {
  const f = fixture([".doan/canvases/a.html", ".doan/canvases/b.html", ".doan/canvases/c.html"]);
  f.hold = true;
  const thumbnails = make(f.deps);
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await started(f, 1);
  await thumbnails.get(f.root, ".doan/canvases/b.html", false, "main");
  await thumbnails.get(f.root, ".doan/canvases/c.html", false, "main");
  thumbnails.visible(f.root, ".doan/canvases/c.html", true, "prototype:1");
  thumbnails.viewerClosed("prototype:1");
  f.release();
  await started(f, 2);
  expect(f.captures.at(-1)?.endsWith("b.html")).toBe(true);
});

// A registered root that does not list yet (gone, CLI failure, uninitialized) still owns its cache: its keys are not
// knowable until it lists. What no root can reuse (a temp, an unpaired or unreadable key, another app version) goes at
// once; the rest waits for every root to list.
test.each(["notFound", "cliError", "uninitialized"] as const)("startup collection keeps the cache of a registered %s root until it lists", async (kind) => {
  const f = fixture([".doan/canvases/a.html"]);
  mkdirSync(f.dir);
  const live = thumbnailKey(f.root, ".doan/canvases/a.html");
  const unread = thumbnailKey("/unread", ".doan/canvases/a.html");
  const old = thumbnailKey("/unread", ".doan/canvases/old.html");
  const unpaired = thumbnailKey("/unread", ".doan/canvases/unpaired.html");
  const broken = thumbnailKey("/unread", ".doan/canvases/broken.html");
  for (const name of [`${live}.png`, `${unread}.png`, `${old}.png`, `${unpaired}.png`, `${broken}.png`, "old.png.abc.tmp"]) writeFileSync(join(f.dir, name), "x");
  for (const name of [`${live}.json`, `${unread}.json`]) writeFileSync(join(f.dir, name), META);
  writeFileSync(join(f.dir, `${old}.json`), META.replace("1.0.0", "0.9.0"));
  writeFileSync(join(f.dir, `${broken}.json`), "{");
  const thumbnails = make(f.deps);
  const problem: FolderEntry = kind === "cliError" ? { path: "/unread", kind, reason: "x" } : { path: "/unread", kind };
  thumbnails.entriesChanged([...f.entries, problem]);
  await vi.waitFor(() => expect(readdirSync(f.dir).sort()).toEqual([`${live}.json`, `${live}.png`, `${unread}.json`, `${unread}.png`].sort()));
  // Listing without that canvas makes its keys garbage, so the deferred collection does run.
  thumbnails.entriesChanged([...f.entries, { path: "/unread", kind: "list", servedRev: 0, canvases: [] }]);
  await vi.waitFor(() => expect(readdirSync(f.dir).sort()).toEqual([`${live}.json`, `${live}.png`].sort()));
});

test("the collection keeps the cache of a canvas listed after the update that started it", async () => {
  const f = fixture([".doan/canvases/a.html", ".doan/canvases/b.html"]);
  mkdirSync(f.dir);
  const a = thumbnailKey(f.root, ".doan/canvases/a.html");
  const b = thumbnailKey(f.root, ".doan/canvases/b.html");
  for (const key of [a, b]) { writeFileSync(join(f.dir, `${key}.png`), "x"); writeFileSync(join(f.dir, `${key}.json`), META); }
  const all = f.entries;
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged([{ path: f.root, kind: "list", servedRev: 0, canvases: [row(".doan/canvases/a.html")] }]);
  // b is listed before the collection reads the directory.
  f.entries = all;
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(readdirSync(f.dir).sort()).toEqual([`${a}.json`, `${a}.png`, `${b}.json`, `${b}.png`].sort());
});

test("startup collection leaves an active temporary write intact while removing orphan temps", async () => {
  const f = fixture([".doan/canvases/a.html"]);
  mkdirSync(f.dir);
  const orphan = join(f.dir, "old.png.abc.tmp");
  writeFileSync(orphan, "orphan");
  const thumbnails = make(f.deps);
  thumbnails.entriesChanged([...f.entries, { path: "/slow", kind: "loading" }]);
  writeGate.dir = f.dir;
  await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(writeGate.temp.startsWith(f.dir)).toBe(true));
  const temp = writeGate.temp;
  expect(existsSync(temp)).toBe(true);
  thumbnails.entriesChanged([...f.entries]);
  await vi.waitFor(() => expect(existsSync(orphan)).toBe(false));
  writeGate.dir = "";
  writeGate.release();
  await vi.waitFor(() => expect(f.changed).toEqual([".doan/canvases/a.html"]));
  expect(asBytes(await thumbnails.get(f.root, ".doan/canvases/a.html", true, "main"))).toEqual(ready(PNG("a.html")));
  expect(existsSync(temp)).toBe(false);
  expect(readdirSync(f.dir).some(name => name.endsWith(".tmp"))).toBe(false);
});

// A linked source's files are served under `.doan/sources/<name>/` and restyle canvases like the folder's own.
test("a linked source's token edit and a source that becomes linked make the folder's thumbnails stale, across restarts too", async () => {
  const f = fixture([".doan/canvases/a.html"]);
  const source = join(f.root, "..", "ds");
  mkdirSync(join(source, "tokens"), { recursive: true });
  writeFileSync(join(source, "tokens", "base.css"), "a{}");
  const list = (state: "mapped" | "not_mapped") => {
    f.entries = f.entries.map((entry) => (entry.kind === "list"
      ? { ...entry, servedRev: entry.servedRev + 1, sources: [{ name: "ds", remote: "github.com/acme/ds", state, ...(state === "mapped" ? { path: source } : {}), scope: ["tokens"] }] }
      : entry));
  };
  list("not_mapped");
  const get = async () => (await make(f.deps).get(f.root, ".doan/canvases/a.html", true, "main")).kind;
  await make(f.deps).get(f.root, ".doan/canvases/a.html", true, "main");
  await vi.waitFor(() => expect(f.changed).toHaveLength(1));
  expect(await get()).toBe("ready");
  list("mapped");
  expect(await get()).toBe("pending");
  await vi.waitFor(() => expect(f.changed).toHaveLength(2));
  expect(await get()).toBe("ready");
  touch(join(source, "tokens", "base.css"), "a{color:red}");
  list("mapped");
  expect(await get()).toBe("pending");
});
