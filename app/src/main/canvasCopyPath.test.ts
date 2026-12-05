import { expect, test, vi } from "vitest";
import { copyCanvasPath } from "./canvasCopyPath";
import type { FolderEntry } from "./view";

const entries: FolderEntry[] = [
  { path: "/work/mono/apps/web", kind: "list", servedRev: 0, git: { common: "/work/mono/.git", rel: "apps/web", worktrees: [] }, canvases: [{ path: ".doan/canvases/home.html", url: "x" }, { path: ".doan/canvases/로그인 & 50%.html", url: "y" }] },
  { path: "/plain", kind: "list", servedRev: 0, canvases: [{ path: ".doan/ds/a.html", url: "z" }] },
  { path: "/loading", kind: "loading" },
];

test("writes the canvas's path from the Git worktree's top, or the registered folder outside Git, keeping its characters", async () => {
  const write = vi.fn();
  expect(await copyCanvasPath(entries, { root: "/work/mono/apps/web", path: ".doan/canvases/home.html" }, write)).toEqual({ kind: "success" });
  expect(await copyCanvasPath(entries, { root: "/work/mono/apps/web", path: ".doan/canvases/로그인 & 50%.html" }, write)).toEqual({ kind: "success" });
  expect(await copyCanvasPath(entries, { root: "/plain", path: ".doan/ds/a.html" }, write)).toEqual({ kind: "success" });
  expect(write.mock.calls).toEqual([["apps/web/.doan/canvases/home.html"], ["apps/web/.doan/canvases/로그인 & 50%.html"], [".doan/ds/a.html"]]);
});

test("leaves the clipboard alone for a root or canvas that is not listed now, or a bad value", async () => {
  const write = vi.fn();
  for (const value of [{ root: "/gone", path: ".doan/ds/a.html" }, { root: "/plain", path: ".doan/ds/gone.html" }, { root: "/loading", path: ".doan/ds/a.html" },
    { root: "/plain", path: ".doan/ds/a.html", extra: 1 }, { root: "/plain" }, null, "x", [1]]) expect(await copyCanvasPath(entries, value, write)).toEqual({ kind: "stale" });
  expect(write).not.toHaveBeenCalled();
});

test("succeeds only after the write settles, and a rejected write is an error", async () => {
  let settle!: () => void;
  const held = copyCanvasPath(entries, { root: "/plain", path: ".doan/ds/a.html" }, () => new Promise<void>(resolve => { settle = resolve; }));
  let done = false;
  void held.then(() => { done = true; });
  await Promise.resolve(); await Promise.resolve();
  expect(done).toBe(false);
  settle();
  expect(await held).toEqual({ kind: "success" });
  expect(await copyCanvasPath(entries, { root: "/plain", path: ".doan/ds/a.html" }, () => Promise.reject(new Error("denied")))).toEqual({ kind: "error", message: "denied" });
});
