import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test, vi } from "vitest";
import { openProjectImageMemory, projectImageMemoryFile } from "./projectImageMemory";
import type { FolderEntry } from "./view";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-image-memory-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const file = () => join(tmp, `m${n++}.json`);
const hash = "a".repeat(64);
const available = (root: string) => ({ kind: "available" as const, root, path: join(root, ".doan", "thumbnail.png") });
const withHash = (root: string) => ({ ...available(root), hash });
const entry = (path: string, projectImage?: FolderEntry["projectImage"]): FolderEntry => ({ path, kind: "loading", ...(projectImage ? { projectImage } : {}) });

test("lives beside folders.json in userData", () => {
  expect(projectImageMemoryFile(join("/u", "folders.json"))).toBe(join("/u", "project-images.json"));
});

test("remembers what the stored folders last showed, across runs", () => {
  const path = file();
  const first = openProjectImageMemory(path, []);
  first.save([entry("/code/a", withHash("/code/a")), entry("/code/b", { kind: "unavailable", reason: "mainMissing", main: "/code/m" }), entry("/code/c")]);
  const next = openProjectImageMemory(path, ["/code/a", "/code/b", "/code/c"]);
  expect(next.get("/code/a")).toEqual(available("/code/a"));
  expect(next.get("/code/b")).toEqual({ kind: "unavailable", reason: "mainMissing", main: "/code/m" });
  // A folder that went out with no image state has nothing to remember.
  expect(next.get("/code/c")).toBeUndefined();
});

test("a remembered folder no longer stored is dropped, and the file loses it on the next save", () => {
  const path = file();
  openProjectImageMemory(path, []).save([entry("/code/a", available("/code/a")), entry("/code/gone", available("/code/gone"))]);
  const memory = openProjectImageMemory(path, ["/code/a"]);
  expect(memory.get("/code/gone")).toBeUndefined();
  memory.save([entry("/code/a", available("/code/a"))]);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ v: 1, folders: { "/code/a": available("/code/a") } });
});

test("is written only when what it holds changed, through a temporary file", () => {
  const path = file();
  const write = vi.fn((target: string, text: string) => writeFileSync(target, text));
  const memory = openProjectImageMemory(path, [], write);
  const list = [entry("/code/a", available("/code/a"))];
  memory.save(list);
  memory.save(list);
  expect(write).toHaveBeenCalledTimes(1);
  // The hash is not kept (the file is read again at launch), so a new image alone rewrites nothing.
  memory.save([entry("/code/a", withHash("/code/a"))]);
  expect(write).toHaveBeenCalledTimes(1);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ v: 1, folders: { "/code/a": available("/code/a") } });
  memory.save([entry("/code/a", { kind: "unavailable", reason: "mainMissing" })]);
  expect(write).toHaveBeenCalledTimes(2);
  // The default writer leaves no temporary file behind.
  const real = file();
  openProjectImageMemory(real, []).save(list);
  expect(readdirSync(tmp).filter(name => name.endsWith(".tmp"))).toEqual([]);
});

test("an unreadable file or entry is not remembered, and the next save replaces it", () => {
  const broken = file();
  writeFileSync(broken, "{");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const memory = openProjectImageMemory(broken, ["/code/a"]);
  expect(memory.get("/code/a")).toBeUndefined();
  expect(error).toHaveBeenCalled();
  error.mockRestore();
  memory.save([entry("/code/a", available("/code/a"))]);
  expect(openProjectImageMemory(broken, ["/code/a"]).get("/code/a")).toEqual(available("/code/a"));

  const mixed = file();
  writeFileSync(mixed, JSON.stringify({ v: 1, folders: {
    "/code/ok": available("/code/ok"),
    "/code/relative": available("code/relative"),
    "/code/elsewhere": { ...available("/code/x"), path: "/etc/passwd" },
    "/code/hash": withHash("/code/y"),
    "/code/extra": { ...available("/code/z"), bytes: "x" },
    "/code/reason": { kind: "unavailable", reason: "nope" },
    "/code/kind": { kind: "other" },
  } }));
  const read = openProjectImageMemory(mixed, ["/code/ok", "/code/relative", "/code/elsewhere", "/code/hash", "/code/extra", "/code/reason", "/code/kind"]);
  expect(read.get("/code/ok")).toEqual(available("/code/ok"));
  for (const path of ["/code/relative", "/code/elsewhere", "/code/hash", "/code/extra", "/code/reason", "/code/kind"]) expect(read.get(path)).toBeUndefined();
});

test("a later Doan's file is neither read nor overwritten", () => {
  const path = file();
  const text = JSON.stringify({ v: 2, folders: { "/code/a": available("/code/a") } });
  writeFileSync(path, text);
  const memory = openProjectImageMemory(path, ["/code/a"]);
  expect(memory.get("/code/a")).toBeUndefined();
  memory.save([entry("/code/a", { kind: "unavailable", reason: "mainMissing" })]);
  expect(readFileSync(path, "utf8")).toBe(text);
});

test("a failed write is logged and changes nothing else", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const memory = openProjectImageMemory(join(tmp, "no-such-dir", "m.json"), []);
  expect(() => memory.save([entry("/code/a", available("/code/a"))])).not.toThrow();
  expect(error).toHaveBeenCalled();
  error.mockRestore();
});
