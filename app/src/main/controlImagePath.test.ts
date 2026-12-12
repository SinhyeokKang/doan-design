import { describe, expect, it } from "vitest";
import withheldCases from "../../../schema/fixtures/serve-withheld/cases.json";
import { imagePathFor, judgeImagePath, judgeImageName, type ImagePathFacts } from "./controlImagePath";

const ROOT = "/Users/alex/code/acme", SOURCE = "/Users/alex/code/brand";
const roots = [{ written: ROOT, real: ROOT }, { written: SOURCE, real: SOURCE }];
const file = (real: string): ImagePathFacts => ({ real, link: false, file: true });

describe("imagePathFor", () => {
  it("reads a relative path against the request's root and keeps an absolute one", () => {
    expect(imagePathFor(ROOT, "art/cover.png", "darwin")).toBe(`${ROOT}/art/cover.png`);
    expect(imagePathFor(ROOT, "./art/../cover.png", "darwin")).toBe(`${ROOT}/cover.png`);
    expect(imagePathFor(ROOT, "../outside.png", "darwin")).toBe("/Users/alex/code/outside.png");
    expect(imagePathFor(ROOT, `${SOURCE}/logo.png`, "darwin")).toBe(`${SOURCE}/logo.png`);
  });
  it("takes Windows absolute and relative forms on Windows", () => {
    expect(imagePathFor("C:\\code\\acme", "art\\cover.png", "win32")).toBe("C:\\code\\acme\\art\\cover.png");
    expect(imagePathFor("C:\\code\\acme", "art/cover.png", "win32")).toBe("C:\\code\\acme\\art\\cover.png");
    expect(imagePathFor("C:\\code\\acme", "D:\\pictures\\cover.png", "win32")).toBe("D:\\pictures\\cover.png");
  });
});

describe("judgeImagePath", () => {
  it("accepts an image file in the project or a linked source and answers its resolved path", () => {
    expect(judgeImagePath(`${ROOT}/art/cover.png`, file(`${ROOT}/art/cover.png`), roots, "darwin")).toEqual({ ok: true, path: `${ROOT}/art/cover.png` });
    expect(judgeImagePath(`${SOURCE}/logo.JPEG`, file(`${SOURCE}/logo.JPEG`), roots, "darwin")).toEqual({ ok: true, path: `${SOURCE}/logo.JPEG` });
    for (const name of ["a.png", "a.jpg", "a.jpeg", "a.webp", "a.gif", "A.PNG"]) expect(judgeImagePath(`${ROOT}/${name}`, file(`${ROOT}/${name}`), roots, "darwin").ok).toBe(true);
  });
  it("refuses a file outside the project and its sources, also by a ../ escape", () => {
    expect(judgeImagePath("/Users/alex/Desktop/cover.png", file("/Users/alex/Desktop/cover.png"), roots, "darwin")).toEqual({ ok: false, code: "file_outside_project" });
    expect(judgeImagePath(`${ROOT}2/cover.png`, file(`${ROOT}2/cover.png`), roots, "darwin")).toEqual({ ok: false, code: "file_outside_project" });
  });
  it("refuses a file that is gone", () => {
    expect(judgeImagePath(`${ROOT}/cover.png`, { real: null, link: false, file: false }, roots, "darwin")).toEqual({ ok: false, code: "file_missing" });
  });
  it("refuses a symbolic link, wherever it points", () => {
    expect(judgeImagePath(`${ROOT}/cover.png`, { real: `${ROOT}/art/cover.png`, link: true, file: true }, roots, "darwin")).toEqual({ ok: false, code: "file_link" });
  });
  it("refuses a name that is not a PNG, JPEG, WebP or GIF file, and a folder named as one", () => {
    for (const name of ["logo.svg", "cover.heic", "cover", "cover.png.txt"]) expect(judgeImagePath(`${ROOT}/${name}`, file(`${ROOT}/${name}`), roots, "darwin")).toEqual({ ok: false, code: "image_unsupported" });
    expect(judgeImagePath(`${ROOT}/folder.png`, { real: `${ROOT}/folder.png`, link: false, file: false }, roots, "darwin")).toEqual({ ok: false, code: "image_unsupported" });
  });
  // POSTMORTEM 2026-11-26: withheld as written or as resolved.
  it("refuses a withheld name as written, even when it resolves to an allowed file", () => {
    expect(judgeImagePath(`${ROOT}/.env.d/cover.png`, file(`${ROOT}/art/cover.png`), roots, "darwin")).toEqual({ ok: false, code: "file_withheld" });
    expect(judgeImagePath(`${SOURCE}/.git/cover.png`, file(`${SOURCE}/art/cover.png`), roots, "darwin")).toEqual({ ok: false, code: "file_withheld" });
  });
  it("refuses a withheld name as resolved, even when written as an allowed one", () => {
    expect(judgeImagePath(`${ROOT}/art/cover.png`, file(`${ROOT}/.git/cover.png`), roots, "darwin")).toEqual({ ok: false, code: "file_withheld" });
  });
  it("judges a root spelled another way by its resolved form", () => {
    const aliased = [{ written: "/tmp/acme", real: "/private/tmp/acme" }];
    expect(judgeImagePath("/tmp/acme/cover.png", file("/private/tmp/acme/cover.png"), aliased, "darwin")).toEqual({ ok: true, path: "/private/tmp/acme/cover.png" });
    expect(judgeImagePath("/private/tmp/acme/.env/cover.png", file("/private/tmp/acme/x/cover.png"), aliased, "darwin")).toEqual({ ok: false, code: "file_withheld" });
  });
  it("judges Windows paths by drive and case", () => {
    const win = [{ written: "C:\\code\\acme", real: "C:\\code\\acme" }];
    expect(judgeImagePath("C:\\code\\acme\\art\\cover.png", file("C:\\code\\acme\\art\\cover.png"), win, "win32")).toEqual({ ok: true, path: "C:\\code\\acme\\art\\cover.png" });
    expect(judgeImagePath("c:\\Code\\Acme\\cover.png", file("c:\\Code\\Acme\\cover.png"), win, "win32")).toEqual({ ok: true, path: "c:\\Code\\Acme\\cover.png" });
    expect(judgeImagePath("D:\\code\\acme\\cover.png", file("D:\\code\\acme\\cover.png"), win, "win32")).toEqual({ ok: false, code: "file_outside_project" });
  });
});

// Judged before the filesystem is touched, so an unreadable or malformed withheld path still answers as withheld.
describe("judgeImageName", () => {
  it("refuses a withheld or non-image name from the path alone", () => {
    expect(judgeImageName(`${ROOT}/.git/locked/cover.png`, roots, "darwin")).toBe("file_withheld");
    expect(judgeImageName(`${ROOT}/.env\0/cover.png`, roots, "darwin")).toBe("file_withheld");
    expect(judgeImageName(`${ROOT}/logo.svg`, roots, "darwin")).toBe("image_unsupported");
    expect(judgeImageName("C:\\code\\acme\\cover.png:stream", [{ written: "C:\\code\\acme", real: "C:\\code\\acme" }], "win32")).toBe("file_withheld");
    expect(judgeImageName(`${ROOT}/art/cover.png`, roots, "darwin")).toBeNull();
  });
});

// The serve rule's cases (ARCHITECTURE §3 'Never served'), as a folder an image sits in.
describe("withheld folders, from the shared fixture", () => {
  const under = (rel: string) => rel === "" ? "cover.png" : `${rel}/cover.png`;
  for (const item of withheldCases.cases) {
    it(`${JSON.stringify(item.path)} on macOS is ${item.withheld ? "refused" : "accepted"}`, () => {
      const path = `${ROOT}/${under(item.path)}`;
      expect(judgeImagePath(path, file(path), roots, "darwin")).toEqual(item.withheld ? { ok: false, code: "file_withheld" } : { ok: true, path });
    });
  }
  const WIN = "C:\\code\\acme", win = [{ written: WIN, real: WIN }];
  for (const item of withheldCases.windows) {
    it(`${JSON.stringify(item.path)} on Windows is ${item.withheld ? "refused" : "accepted"}`, () => {
      const path = `${WIN}\\${under(item.path).replace(/\//g, "\\")}`;
      expect(judgeImagePath(path, file(path), win, "win32")).toEqual(item.withheld ? { ok: false, code: "file_withheld" } : { ok: true, path });
    });
  }
});
