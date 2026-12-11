import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cliFileName, envPath, INSTALL_FOLDER_NAME, insidePath, isAbsolutePath, isInstalledLocation, PLATFORM, sameRoot, slashed, spawnOptions, withPath } from "./platform";

describe("PLATFORM", () => {
  test("is darwin on this Mac, where the app's tests run", () => {
    expect(PLATFORM).toBe(process.platform === "win32" ? "win32" : "darwin");
  });
});

describe("spawnOptions", () => {
  test("macOS keeps the detached process group every agent run uses today", () => {
    expect(spawnOptions("darwin")).toEqual({ detached: true });
  });
  test("Windows hides the console window and does not detach", () => {
    expect(spawnOptions("win32")).toEqual({ detached: false, windowsHide: true });
  });
  test("a run that is not its own group adds nothing on macOS", () => {
    expect(spawnOptions("darwin", false)).toStrictEqual({});
    expect(spawnOptions("win32", false)).toEqual({ detached: false, windowsHide: true });
  });
});

describe("isInstalledLocation", () => {
  const LOCAL = "C:\\Users\\홍길동\\AppData\\Local";
  test("is true for Doan.exe in the per-user install folder", () => {
    expect(isInstalledLocation(`${LOCAL}\\Programs\\doan-app\\Doan.exe`, LOCAL)).toBe(true);
  });
  test("ignores drive letter and ASCII letter case and a trailing backslash on the folder", () => {
    expect(isInstalledLocation("c:\\users\\홍길동\\appdata\\local\\programs\\doan-app\\doan.exe", `${LOCAL}\\`)).toBe(true);
  });
  // electron-builder names the folder after package.json `name` (APP_FILENAME for a one-click per-user install), so a
  // rename of the package moves the install and must move this constant with it.
  test("the folder is package.json's name, not the product name", () => {
    expect(INSTALL_FOLDER_NAME).toBe((JSON.parse(readFileSync(join(__dirname, "../../package.json"), "utf8")) as { name: string }).name);
    expect(isInstalledLocation(`${LOCAL}\\Programs\\Doan\\Doan.exe`, LOCAL)).toBe(false);
  });
  test("is false for an unpacked build, a copy elsewhere or a nested folder", () => {
    expect(isInstalledLocation("D:\\dist\\win-unpacked\\Doan.exe", LOCAL)).toBe(false);
    expect(isInstalledLocation(`${LOCAL}\\Programs\\doan-app\\sub\\Doan.exe`, LOCAL)).toBe(false);
    expect(isInstalledLocation(`${LOCAL}\\Programs\\doan-app2\\Doan.exe`, LOCAL)).toBe(false);
    expect(isInstalledLocation(`${LOCAL}\\Programs\\doan-app\\Other.exe`, LOCAL)).toBe(false);
  });
  test("is false without an absolute LOCALAPPDATA or exe path", () => {
    expect(isInstalledLocation(`${LOCAL}\\Programs\\doan-app\\Doan.exe`, "")).toBe(false);
    expect(isInstalledLocation(`${LOCAL}\\Programs\\doan-app\\Doan.exe`, undefined)).toBe(false);
    expect(isInstalledLocation("Programs\\Doan\\Doan.exe", "Programs")).toBe(false);
  });
  test("handles spaces in the profile folder", () => {
    const local = "C:\\Users\\Ada Lovelace\\AppData\\Local";
    expect(isInstalledLocation(`${local}\\Programs\\doan-app\\Doan.exe`, local)).toBe(true);
  });
});

describe("isAbsolutePath", () => {
  test("macOS: only a path starting with /", () => {
    expect(isAbsolutePath("/Users/ada/repo", "darwin")).toBe(true);
    expect(isAbsolutePath("C:\\repo", "darwin")).toBe(false);
    expect(isAbsolutePath("repo", "darwin")).toBe(false);
    expect(isAbsolutePath("/a\0b", "darwin")).toBe(false);
  });
  test("Windows: only a drive-letter path, with either separator", () => {
    expect(isAbsolutePath("C:\\Users\\홍길동\\repo", "win32")).toBe(true);
    expect(isAbsolutePath("d:/My Project", "win32")).toBe(true);
    expect(isAbsolutePath("C:repo", "win32")).toBe(false);
    expect(isAbsolutePath("\\repo", "win32")).toBe(false);
    expect(isAbsolutePath("/repo", "win32")).toBe(false);
    expect(isAbsolutePath("\\\\server\\share", "win32")).toBe(false);
    expect(isAbsolutePath("\\\\.\\pipe\\x", "win32")).toBe(false);
    expect(isAbsolutePath("C:\\a\0b", "win32")).toBe(false);
  });
});

test("sameRoot ignores only a Windows drive letter's case", () => {
  expect(sameRoot("c:\\Users\\repo", "C:\\Users\\repo", "win32")).toBe(true);
  expect(sameRoot("C:\\Users\\repo", "C:\\users\\repo", "win32")).toBe(false);
  expect(sameRoot("C:\\repo", "D:\\repo", "win32")).toBe(false);
  expect(sameRoot("/Users/repo", "/users/repo", "darwin")).toBe(false);
  expect(sameRoot("c:/repo", "C:/repo", "darwin")).toBe(false);
});

describe("insidePath", () => {
  test("macOS compares by segment and keeps letter case", () => {
    expect(insidePath("/repo", "/repo/.doan/a.html", "darwin")).toBe(".doan/a.html");
    expect(insidePath("/repo", "/repo", "darwin")).toBe("");
    expect(insidePath("/repo", "/repo2/a.html", "darwin")).toBeNull();
    expect(insidePath("/repo", "/Repo/a.html", "darwin")).toBeNull();
    expect(insidePath("/repo", "/repo/a/../../x", "darwin")).toBeNull();
  });
  test("Windows ignores drive and letter case and answers with / separators", () => {
    expect(insidePath("C:\\Users\\홍길동\\repo", "c:\\users\\홍길동\\Repo\\.doan\\a b.html", "win32")).toBe(".doan/a b.html");
    expect(insidePath("C:\\repo", "C:\\repo2\\a.html", "win32")).toBeNull();
  });
});

describe("slashed", () => {
  test("turns Windows separators into / and leaves macOS names alone, where \\ is a legal character", () => {
    expect(slashed(".doan\\canvases\\디자인 시안.html", "win32")).toBe(".doan/canvases/디자인 시안.html");
    expect(slashed("a\\b.html", "darwin")).toBe("a\\b.html");
  });
});

describe("cliFileName", () => {
  test("is doan on macOS and doan.exe on Windows", () => {
    expect(cliFileName("darwin")).toBe("doan");
    expect(cliFileName("win32")).toBe("doan.exe");
  });
});

describe("envPath and withPath", () => {
  test("macOS reads and writes PATH as written", () => {
    expect(envPath({ PATH: "/usr/bin" }, "darwin")).toBe("/usr/bin");
    expect(envPath({ Path: "/usr/bin" }, "darwin")).toBeUndefined();
    expect(withPath({ HOME: "/Users/ada", PATH: "/usr/bin" }, "/bin", "darwin")).toEqual({ HOME: "/Users/ada", PATH: "/bin" });
  });
  test("Windows reads Path under any letter case", () => {
    expect(envPath({ Path: "C:\\Windows" }, "win32")).toBe("C:\\Windows");
    expect(envPath({ PATH: "C:\\Windows" }, "win32")).toBe("C:\\Windows");
    expect(envPath({ SystemRoot: "C:\\Windows" }, "win32")).toBeUndefined();
  });
  test("Windows writes one PATH key, dropping every other spelling", () => {
    const env = withPath({ Path: "C:\\old", path: "C:\\older", USERPROFILE: "C:\\Users\\홍길동" }, "C:\\new;C:\\Users\\홍길동\\bin", "win32");
    expect(env).toEqual({ PATH: "C:\\new;C:\\Users\\홍길동\\bin", USERPROFILE: "C:\\Users\\홍길동" });
  });
  test("does not change the object it is given", () => {
    const env = { Path: "C:\\old" };
    withPath(env, "C:\\new", "win32");
    expect(env).toEqual({ Path: "C:\\old" });
  });
});
