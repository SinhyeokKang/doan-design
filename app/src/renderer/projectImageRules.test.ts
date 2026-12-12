import { describe, expect, test } from "vitest";
import type { ProjectImage } from "../main/projectImage";
import { IMAGE_MENU_ITEMS, imageDragAccepted, imageRoot, imageRow, imageDropFile, imageWellView, projectImageFailure, thumbnailView, type DragItem } from "./projectImageRules";

const HOME = "/Users/ada";
const available: ProjectImage = { kind: "available", root: "/Users/ada/code/acme-web", path: "/Users/ada/code/acme-web/.doan/thumbnail.png" };
const withImage: ProjectImage = { ...available, hash: "abc" };
const base = { image: available, readonly: false, locked: false, working: false, home: HOME };
const SAVED = "Shown for every worktree. Saved in ~/code/acme-web/.doan/thumbnail.png.";

describe("imageWellView: the well's name, tooltip, menu and why it is unavailable", () => {
  test("an empty well adds an image: its name, and the file it saves to, shortened to ~", () => {
    expect(imageWellView(base)).toEqual({ kind: "button", label: "Add project image", description: SAVED, menu: false, disabled: false, busy: false });
  });
  test("a well with an image is a menu button named Project image", () => {
    expect(imageWellView({ ...base, image: withImage })).toEqual({ kind: "button", label: "Project image", description: SAVED, menu: true, disabled: false, busy: false });
  });
  test("a path outside the home folder stays whole", () => {
    expect(imageWellView({ ...base, home: null })).toMatchObject({ description: "Shown for every worktree. Saved in /Users/ada/code/acme-web/.doan/thumbnail.png." });
  });
  test("a main checkout that is not set up: unavailable, its reason names the main checkout", () => {
    expect(imageWellView({ ...base, image: { kind: "unavailable", reason: "mainNotSetUp", main: "/Users/ada/code/acme-web" } }))
      .toEqual({ kind: "button", label: "Add project image", description: "Set up the main checkout (~/code/acme-web) to add a project image.", menu: false, disabled: true, busy: false });
  });
  test("a main checkout that is gone: unavailable with its own reason", () => {
    expect(imageWellView({ ...base, image: { kind: "unavailable", reason: "mainMissing", main: "/Users/ada/code/acme-web" } }))
      .toMatchObject({ description: "Doan can’t find the main checkout (~/code/acme-web), so you can’t add a project image.", disabled: true, menu: false });
  });
  test("Git names no main checkout: the reason has no path", () => {
    expect(imageWellView({ ...base, image: { kind: "unavailable", reason: "mainEmpty" } }))
      .toMatchObject({ description: "Doan can’t find the main checkout, so you can’t add a project image.", disabled: true });
  });
  test("a missing main checkout without a path reads as the pathless line", () => {
    expect(imageWellView({ ...base, image: { kind: "unavailable", reason: "mainMissing" } })).toMatchObject({ description: "Doan can’t find the main checkout, so you can’t add a project image." });
  });
  test("a locked page leaves the well unavailable but keeps its name, menu kind and tooltip", () => {
    expect(imageWellView({ ...base, image: withImage, locked: true })).toEqual({ kind: "button", label: "Project image", description: SAVED, menu: true, disabled: true, busy: false });
  });
  test("its own pick or write is busy and unavailable", () => {
    expect(imageWellView({ ...base, working: true })).toMatchObject({ busy: true, disabled: true });
  });
  test("a problem worktree, or one not listed yet, shows a plain thumbnail", () => {
    expect(imageWellView({ ...base, image: withImage, readonly: true })).toEqual({ kind: "static" });
    expect(imageWellView({ ...base, image: undefined })).toEqual({ kind: "static" });
  });
  test("the menu offers Change Image… then Remove Image", () => {
    expect(IMAGE_MENU_ITEMS.map(item => item.label)).toEqual(["Change Image…", "Remove Image"]);
  });
});

describe("projectImageFailure: the line a failed pick or write leaves", () => {
  test.each([
    ["image_unsupported", "Couldn’t use this image. Choose a PNG, JPEG, WebP or GIF file."],
    ["image_too_large", "Couldn’t use this image because it’s larger than 20 MB."],
    ["image_too_many_pixels", "Couldn’t use this image because it’s larger than 8192 × 8192 pixels."],
    ["image_animated", "Couldn’t use this image because it’s animated. Choose a still image."],
    ["image_unreadable", "Couldn’t read this image. Choose another file."],
  ])("the CLI's %s reads as its own line, whatever its message", (code, line) => {
    expect(projectImageFailure("set", { kind: "error", code, message: "raw" })).toBe(line);
  });
  test("any other save failure carries the CLI's reason", () => {
    expect(projectImageFailure("set", { kind: "error", code: "thumbnail_write_failed", message: "permission denied" })).toBe("Couldn’t save the project image: permission denied");
    expect(projectImageFailure("set", { kind: "error", message: "permission denied" })).toBe("Couldn’t save the project image: permission denied");
  });
  test("a remove failure says remove", () => {
    expect(projectImageFailure("clear", { kind: "error", code: "thumbnail_write_failed", message: "permission denied" })).toBe("Couldn’t remove the project image: permission denied");
  });
  test("a worktree that changed under the request asks to choose again, as the other sections do", () => {
    expect(projectImageFailure("set", { kind: "unavailable" })).toBe("This worktree changed. Choose again.");
  });
});

const file = (type: string): DragItem => ({ kind: "file", type });
describe("imageDragAccepted: what the header takes while a drag is over it, by MIME type only", () => {
  test.each(["image/png", "image/jpeg", "image/webp", "image/gif"])("one %s file is taken", type => {
    expect(imageDragAccepted([file(type)], false)).toBe(true);
  });
  test("SVG, other types and a folder (no type) are refused", () => {
    expect(imageDragAccepted([file("image/svg+xml")], false)).toBe(false);
    expect(imageDragAccepted([file("application/pdf")], false)).toBe(false);
    expect(imageDragAccepted([file("")], false)).toBe(false);
  });
  test("two or more files, or none, are refused", () => {
    expect(imageDragAccepted([file("image/png"), file("image/png")], false)).toBe(false);
    expect(imageDragAccepted([], false)).toBe(false);
  });
  test("an item that is not a file (text, a link) is refused, also beside a file", () => {
    expect(imageDragAccepted([{ kind: "string", type: "text/uri-list" }], false)).toBe(false);
    expect(imageDragAccepted([file("image/png"), { kind: "string", type: "text/plain" }], false)).toBe(false);
  });
  test("nothing is taken while the well is unavailable, locked or writing", () => {
    expect(imageDragAccepted([file("image/png")], true)).toBe(false);
  });
});

describe("imageDropFile: the one file a drop writes", () => {
  const png = { type: "image/png", isDirectory: false, path: "/Users/ada/Desktop/cover.png" };
  test("one image file gives its path", () => {
    expect(imageDropFile([png], [file("image/png")], false)).toBe("/Users/ada/Desktop/cover.png");
  });
  test("a folder, two files, a non-file item, an unsupported type or no path give nothing", () => {
    expect(imageDropFile([{ ...png, isDirectory: true }], [file("image/png")], false)).toBeNull();
    expect(imageDropFile([png, png], [file("image/png"), file("image/png")], false)).toBeNull();
    expect(imageDropFile([png], [file("image/png"), { kind: "string", type: "text/plain" }], false)).toBeNull();
    expect(imageDropFile([{ ...png, type: "image/svg+xml" }], [file("image/svg+xml")], false)).toBeNull();
    expect(imageDropFile([{ ...png, path: "" }], [file("image/png")], false)).toBeNull();
  });
  test("a drop while blocked writes nothing", () => {
    expect(imageDropFile([png], [file("image/png")], true)).toBeNull();
  });
});

describe("thumbnailView: what a thumbnail draws for a folder", () => {
  const blob = { hash: "abc", url: "blob:one" };
  test("no image, or an unavailable one: the hue and initial", () => {
    expect(thumbnailView(available, false, undefined)).toEqual({ kind: "initial" });
    expect(thumbnailView({ kind: "unavailable", reason: "mainMissing" }, false, undefined)).toEqual({ kind: "initial" });
  });
  test("an image whose bytes have not arrived is pending, never the hue and initial", () => {
    expect(thumbnailView(withImage, false, undefined)).toEqual({ kind: "pending" });
  });
  test("an image read: its URL", () => {
    expect(thumbnailView(withImage, false, blob)).toEqual({ kind: "image", url: "blob:one" });
  });
  test("a new hash keeps the previous image until the new bytes arrive", () => {
    expect(thumbnailView({ ...withImage, hash: "def" }, false, blob)).toEqual({ kind: "image", url: "blob:one" });
  });
  test("a file that could not be read draws the hue and initial", () => {
    expect(thumbnailView(withImage, false, { hash: null, url: null })).toEqual({ kind: "initial" });
  });
  test("a folder still on its first read is pending; one never listed otherwise draws the hue and initial", () => {
    expect(thumbnailView(undefined, true, undefined)).toEqual({ kind: "pending" });
    expect(thumbnailView(undefined, false, undefined)).toEqual({ kind: "initial" });
  });
});

describe("imageRow: the row a project card's thumbnail reads", () => {
  const ROW_IMAGE: ProjectImage = { ...withImage };
  test("the first row that carries an image state, since a project's worktrees share one thumbnail root", () => {
    const rows = [{ path: "/w", kind: "notFound" as const }, { path: "/m", kind: "list" as const, servedRev: 0, canvases: [], projectImage: ROW_IMAGE }];
    expect(imageRow(rows)).toBe(rows[1]);
  });
  test("no row with one: the first row, which draws the hue and initial", () => {
    const rows = [{ path: "/w", kind: "notFound" as const }, { path: "/m", kind: "loading" as const }];
    expect(imageRow(rows)).toBe(rows[0]);
    expect(imageRow([])).toBeUndefined();
  });
});

describe("imageRoot: the folder a worktree's own thumbnail reads", () => {
  test("its own row when that carries an image state, else the project's image row, else itself", () => {
    const rows = [{ path: "/w", kind: "loading" as const }, { path: "/m", kind: "list" as const, servedRev: 0, canvases: [], projectImage: withImage }];
    expect(imageRoot(rows, "/w")).toBe("/m");
    expect(imageRoot([{ ...rows[0]!, projectImage: available }, rows[1]!], "/w")).toBe("/w");
    expect(imageRoot([{ path: "/w", kind: "loading" }], "/w")).toBe("/w");
    expect(imageRoot([], "/w")).toBe("/w");
  });
});
