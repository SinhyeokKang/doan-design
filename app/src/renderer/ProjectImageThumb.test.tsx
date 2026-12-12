import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { FolderEntry } from "../main/view";
import { ProjectImageThumb } from "./ProjectImageThumb";
import { projectImages } from "./projectImageStore";

const ROOT = "/code/acme";
const entry = (hash?: string): FolderEntry => ({ path: ROOT, kind: "list", servedRev: 0, canvases: [], projectImage: { kind: "available", root: ROOT, path: `${ROOT}/.doan/thumbnail.png`, ...(hash ? { hash } : {}) } });
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.stubGlobal("window", { doan: { getProjectImage: vi.fn(async () => ({ hash: "h1", bytes: new Uint8Array([1]) })) } });
  vi.stubGlobal("URL", Object.assign(Object.create(URL) as typeof URL, { createObjectURL: vi.fn(() => "blob:acme"), revokeObjectURL: vi.fn() }));
});
afterEach(() => { projectImages.setFolders([]); vi.unstubAllGlobals(); });

test("no image: today's hue and initial", () => {
  projectImages.setFolders([entry()]);
  expect(renderToStaticMarkup(<ProjectImageThumb name="acme" root={ROOT} />)).toMatch(/^<span class="shell-thumbnail hue-[a-z]+" aria-hidden="true">A<\/span>$/);
});

test("an image whose bytes are on their way draws an empty tile, not the hue and initial", () => {
  projectImages.setFolders([entry("h1")]);
  expect(renderToStaticMarkup(<ProjectImageThumb name="acme" root={ROOT} />)).toBe('<span class="shell-thumbnail has-image" aria-hidden="true"></span>');
});

test("an image read: an <img alt=\"\"> inside the same .shell-thumbnail, so every size and hover rule still applies", async () => {
  projectImages.setFolders([entry("h1")]);
  await flush();
  expect(renderToStaticMarkup(<ProjectImageThumb name="acme" root={ROOT} className="extra" />)).toContain('<span class="shell-thumbnail has-image extra" aria-hidden="true"><img src="blob:acme" alt="" draggable="false"/></span>');
});
