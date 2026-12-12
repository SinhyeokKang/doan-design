import { describe, expect, test, vi } from "vitest";
import type { ProjectImageFile } from "../main/projectImage";
import type { FolderEntry } from "../main/view";
import { createProjectImageStore } from "./projectImageStore";

const ROOT = "/code/acme";
const listed = (path: string, hash?: string): FolderEntry => ({ path, kind: "list", servedRev: 0, canvases: [], projectImage: { kind: "available", root: ROOT, path: `${ROOT}/.doan/thumbnail.png`, ...(hash ? { hash } : {}) } });
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

function setup() {
  const replies = new Map<string, (file: ProjectImageFile | null) => void>();
  let made = 0;
  const deps = {
    get: vi.fn((root: string) => new Promise<ProjectImageFile | null>(resolve => { replies.set(root, resolve); })),
    createUrl: vi.fn(() => `blob:${++made}`),
    revokeUrl: vi.fn(),
  };
  const store = createProjectImageStore(deps);
  const answer = async (hash: string | null) => { replies.get(ROOT)!(hash === null ? null : { hash, bytes: new Uint8Array([1]) }); await flush(); };
  return { store, deps, answer };
}

describe("the shared project image store", () => {
  test("worktrees of one project share one read and one Blob URL", async () => {
    const { store, deps, answer } = setup();
    store.setFolders([listed("/code/acme", "h1"), listed("/code/acme-login", "h1")]);
    expect(store.view("/code/acme")).toEqual({ kind: "pending" });
    await answer("h1");
    expect(deps.get).toHaveBeenCalledTimes(1);
    expect(deps.createUrl).toHaveBeenCalledTimes(1);
    expect(store.view("/code/acme")).toEqual({ kind: "image", url: "blob:1" });
    expect(store.view("/code/acme-login")).toBe(store.view("/code/acme"));
  });

  test("a view is the same object until something changes, for useSyncExternalStore", async () => {
    const { store, answer } = setup();
    store.setFolders([listed("/code/acme", "h1")]);
    expect(store.view("/code/acme")).toBe(store.view("/code/acme"));
    await answer("h1");
    expect(store.view("/code/acme")).toBe(store.view("/code/acme"));
  });

  test("a new hash reads again, keeps the old image meanwhile, and revokes the old URL once the new one is made", async () => {
    const { store, deps, answer } = setup();
    store.setFolders([listed("/code/acme", "h1")]);
    await answer("h1");
    store.setFolders([listed("/code/acme", "h2")]);
    expect(deps.get).toHaveBeenCalledTimes(2);
    expect(store.view("/code/acme")).toEqual({ kind: "image", url: "blob:1" });
    await answer("h2");
    expect(store.view("/code/acme")).toEqual({ kind: "image", url: "blob:2" });
    expect(deps.revokeUrl).toHaveBeenCalledWith("blob:1");
  });

  test("the same hash listed again reads nothing", async () => {
    const { store, deps, answer } = setup();
    store.setFolders([listed("/code/acme", "h1")]);
    store.setFolders([listed("/code/acme", "h1")]);
    await answer("h1");
    store.setFolders([listed("/code/acme", "h1")]);
    expect(deps.get).toHaveBeenCalledTimes(1);
  });

  test("a removed image draws the hue and initial at once and revokes its URL", async () => {
    const { store, deps, answer } = setup();
    store.setFolders([listed("/code/acme", "h1")]);
    await answer("h1");
    store.setFolders([listed("/code/acme")]);
    expect(store.view("/code/acme")).toEqual({ kind: "initial" });
    expect(deps.revokeUrl).toHaveBeenCalledWith("blob:1");
  });

  test("a file main could not read draws the hue and initial", async () => {
    const { store, answer } = setup();
    store.setFolders([listed("/code/acme", "h1")]);
    await answer(null);
    expect(store.view("/code/acme")).toEqual({ kind: "initial" });
  });

  test("a reply for a root no folder shows any more is dropped", async () => {
    const { store, deps, answer } = setup();
    store.setFolders([listed("/code/acme", "h1")]);
    store.setFolders([]);
    await answer("h1");
    expect(deps.createUrl).not.toHaveBeenCalled();
  });

  test("a folder on its first read is pending; an unknown folder draws the hue and initial", () => {
    const { store } = setup();
    store.setFolders([{ path: "/code/acme", kind: "loading" }]);
    expect(store.view("/code/acme")).toEqual({ kind: "pending" });
    expect(store.view("/elsewhere")).toEqual({ kind: "initial" });
    expect(store.view(undefined)).toEqual({ kind: "initial" });
  });

  test("subscribers hear about a change", async () => {
    const { store, answer } = setup();
    const heard = vi.fn();
    const stop = store.subscribe(heard);
    store.setFolders([listed("/code/acme", "h1")]);
    await answer("h1");
    expect(heard).toHaveBeenCalled();
    stop();
  });
});
