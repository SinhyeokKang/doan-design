import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { pngHeader } from "./projectImage.fixture";
import { createProjectImages, type ProjectImages } from "./projectImageWatch";

// Pass-through spy: lets a drain marker through to no listener, so a test knows the watchers' FSEvents stream has
// started (a stream that has not started never reports a write made before it).
const raw = vi.hoisted(() => ({ drop: undefined as ((path: string, filename: string | null) => boolean) | undefined }));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const watch = (path: string, options: { recursive: boolean }, listener: (event: string, filename: string | null) => void) =>
    fs.watch(path, options, (event, filename) => { if (!raw.drop?.(path, filename)) listener(event, filename); });
  return { ...fs, watch: vi.fn(watch) };
});

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-project-image-watch-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let open: ProjectImages | undefined;
afterEach(() => { open?.close(); open = undefined; raw.drop = undefined; });
let count = 0;

const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// Built in a staging directory and renamed into place, so no setup event names a path under the candidate (postmortem
// 2026-11-29); the candidate sits one level below the renamed directory.
function candidate(build?: (root: string) => void): string {
  const stage = join(tmp, `s${count}`);
  const moved = join(tmp, `r${count++}`);
  const root = join(stage, "main");
  mkdirSync(join(root, ".doan"), { recursive: true });
  writeFileSync(join(root, ".doan/config.json"), "{}");
  build?.(root);
  renameSync(stage, moved);
  return join(moved, "main");
}

// Writes a marker beside the candidate until the parent's watcher reports it: from then on the stream is live.
async function drain(root: string): Promise<void> {
  const parent = dirname(root);
  const prefix = `.drain-${count++}-`;
  let seen = false;
  raw.drop = (path, filename) => {
    if (path !== parent || !filename?.startsWith(prefix)) return false;
    seen = true;
    return true;
  };
  for (let i = 0; !seen && i < 6; i++) {
    writeFileSync(join(parent, `${prefix}${i}`), "");
    await vi.waitFor(() => { if (!seen) throw new Error("not yet"); }, { timeout: 500, interval: 10 }).catch(() => undefined);
  }
  expect(seen).toBe(true);
}

async function track(root: string, delayMs = 50) {
  const changed = vi.fn<(candidate: string) => void>();
  open = createProjectImages(changed, delayMs);
  open.track("/stored/a", root);
  await drain(root);
  return { images: open, changed };
}

const expectHash = (images: ProjectImages, root: string, value: string | null) =>
  vi.waitFor(() => expect(images.state(root).hash).toBe(value), { timeout: 5_000, interval: 20 });

test("a file there before the first track is read at once (written while the app was off)", async () => {
  const bytes = pngHeader(256, 256);
  const root = candidate(r => writeFileSync(join(r, ".doan/thumbnail.png"), bytes));
  const { images, changed } = await track(root);
  expect(images.state(root)).toEqual({ exists: true, setUp: true, hash: hash(bytes) });
  expect(Buffer.from(images.read(root)!.bytes).equals(Buffer.from(bytes))).toBe(true);
  expect(changed).not.toHaveBeenCalled();
});

test("writing, replacing through a temporary file and deleting the image each report the candidate", async () => {
  const root = candidate();
  const { images, changed } = await track(root);
  expect(images.state(root)).toEqual({ exists: true, setUp: true, hash: null });

  const first = pngHeader(256, 256, 1);
  writeFileSync(join(root, ".doan/thumbnail.png"), first);
  await expectHash(images, root, hash(first));
  expect(changed).toHaveBeenLastCalledWith(root);

  const second = pngHeader(256, 256, 2);
  writeFileSync(join(root, ".doan/.thumbnail-abc123.tmp"), second);
  renameSync(join(root, ".doan/.thumbnail-abc123.tmp"), join(root, ".doan/thumbnail.png"));
  await expectHash(images, root, hash(second));

  unlinkSync(join(root, ".doan/thumbnail.png"));
  await expectHash(images, root, null);
});

test("an invalid file reads as none, and other .doan entries do not report", async () => {
  const root = candidate();
  const { images, changed } = await track(root);
  writeFileSync(join(root, ".doan/notes.txt"), "x");
  mkdirSync(join(root, ".doan/canvases"));
  await new Promise(resolve => setTimeout(resolve, 400));
  expect(changed).not.toHaveBeenCalled();
  writeFileSync(join(root, ".doan/thumbnail.png"), "not a png");
  await new Promise(resolve => setTimeout(resolve, 400));
  expect(images.state(root).hash).toBeNull();
  expect(changed).not.toHaveBeenCalled();
});

test("the main checkout getting set up or losing its config reports the candidate", async () => {
  const root = candidate(r => unlinkSync(join(r, ".doan/config.json")));
  const { images } = await track(root);
  expect(images.state(root).setUp).toBe(false);
  writeFileSync(join(root, ".doan/config.json"), "{}");
  await vi.waitFor(() => expect(images.state(root).setUp).toBe(true), { timeout: 5_000, interval: 20 });
  unlinkSync(join(root, ".doan/config.json"));
  await vi.waitFor(() => expect(images.state(root).setUp).toBe(false), { timeout: 5_000, interval: 20 });
});

test(".doan deleted and created again is still watched", async () => {
  const bytes = pngHeader(256, 256);
  const root = candidate(r => writeFileSync(join(r, ".doan/thumbnail.png"), bytes));
  const { images } = await track(root);
  rmSync(join(root, ".doan"), { recursive: true });
  await vi.waitFor(() => expect(images.state(root)).toEqual({ exists: true, setUp: false, hash: null }), { timeout: 5_000, interval: 20 });
  // The re-arm closed watchers, which restarts the stream.
  await drain(root);
  mkdirSync(join(root, ".doan"));
  writeFileSync(join(root, ".doan/config.json"), "{}");
  await vi.waitFor(() => expect(images.state(root).setUp).toBe(true), { timeout: 5_000, interval: 20 });
  await drain(root);
  const next = pngHeader(128, 128);
  writeFileSync(join(root, ".doan/thumbnail.png"), next);
  await expectHash(images, root, hash(next));
});

test("the candidate folder itself deleted and created again is still watched", async () => {
  const root = candidate(r => writeFileSync(join(r, ".doan/thumbnail.png"), pngHeader(256, 256)));
  const { images } = await track(root);
  rmSync(root, { recursive: true });
  await vi.waitFor(() => expect(images.state(root)).toEqual({ exists: false, setUp: false, hash: null }), { timeout: 5_000, interval: 20 });
  // The re-arm closed watchers, which restarts the stream.
  await drain(root);
  mkdirSync(join(root, ".doan"), { recursive: true });
  writeFileSync(join(root, ".doan/config.json"), "{}");
  await vi.waitFor(() => expect(images.state(root).setUp).toBe(true), { timeout: 5_000, interval: 20 });
  await drain(root);
  const next = pngHeader(64, 64);
  writeFileSync(join(root, ".doan/thumbnail.png"), next);
  await expectHash(images, root, hash(next));
});

test("worktrees share one candidate; it stops being watched or read once no owner names it", async () => {
  const root = candidate();
  const { images, changed } = await track(root);
  images.track("/stored/b", root);
  images.track("/stored/a", null);
  writeFileSync(join(root, ".doan/thumbnail.png"), pngHeader(256, 256));
  await vi.waitFor(() => expect(changed).toHaveBeenCalledWith(root), { timeout: 5_000, interval: 20 });
  images.track("/stored/b", join(tmp, "elsewhere"));
  expect(images.read(root)).toBeNull();
  changed.mockClear();
  unlinkSync(join(root, ".doan/thumbnail.png"));
  await new Promise(resolve => setTimeout(resolve, 400));
  expect(changed).not.toHaveBeenCalled();
});

test("recheck reads at once after Doan's own write, without waiting for the watcher", async () => {
  const root = candidate();
  const { images, changed } = await track(root, 60_000);
  const bytes = pngHeader(256, 256);
  writeFileSync(join(root, ".doan/thumbnail.png"), bytes);
  images.recheck(root);
  expect(images.state(root).hash).toBe(hash(bytes));
  expect(changed).toHaveBeenCalledExactlyOnceWith(root);
  images.recheck(root);
  expect(changed).toHaveBeenCalledOnce();
});
