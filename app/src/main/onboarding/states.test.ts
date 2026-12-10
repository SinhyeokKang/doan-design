import { describe, expect, test } from "vitest";
import { parseShellProbe, parseWindowsPathProbe, findOnPath, initArgs } from "./states";

describe("shell helpers", () => {
  // PATH, then CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: a line out of place would read the wrong value.
  test("reads exactly the two probe lines between nonce markers amid noise", () => {
    expect(parseShellProbe("welcome\nDOAN_PROBE_x_BEGIN\n/bin:/home/bin\nfalse\nDOAN_PROBE_x_END\nbye", "x")).toEqual({ ok: true, path: "/bin:/home/bin", promptSuggestion: "false" });
    expect(parseShellProbe("DOAN_PROBE_x_BEGIN\r\n/bin\r\n\r\nDOAN_PROBE_x_END\r\n", "x")).toEqual({ ok: true, path: "/bin" });
    for (const stdout of ["", "noise", "DOAN_PROBE_x_BEGIN\n/bin\n\n", "DOAN_PROBE_x_BEGIN\n\n\nDOAN_PROBE_x_END", "DOAN_PROBE_y_BEGIN\n/bin\n\nDOAN_PROBE_y_END",
      // The four-line output of an earlier probe that also read the profile variables.
      "DOAN_PROBE_x_BEGIN\n/bin\n/custom/claude\n/custom/codex\nfalse\nDOAN_PROBE_x_END"]) expect(parseShellProbe(stdout, "x").ok).toBe(false);
  });
  test.each(["BEGIN", "END"])("rejects duplicate nonce %s markers", (marker) => {
    const stdout = `DOAN_PROBE_x_BEGIN\n/bin\n\nDOAN_PROBE_x_END\nDOAN_PROBE_x_${marker}`;
    expect(parseShellProbe(stdout, "x").ok).toBe(false);
  });
  test.each([0, 1])("rejects NUL in probe field %i", (index) => {
    const fields = ["/bin", "true"];
    fields[index] += "\0";
    expect(parseShellProbe(`DOAN_PROBE_x_BEGIN\n${fields.join("\n")}\nDOAN_PROBE_x_END`, "x").ok).toBe(false);
  });
  test("preserves symlink-parent PATH candidates for the executable check", () => {
    const checked: string[] = [];
    const candidate = "/probe/alias/../bin/codex";
    expect(findOnPath("/probe/alias/../bin/", "codex", (path) => {
      checked.push(path);
      return path === candidate;
    })).toBe(candidate);
    expect(checked).toEqual([candidate]);
    expect(findOnPath("///", "codex", () => true)).toBe("/codex");
  });
  test("ignores empty, relative and unexpanded PATH entries and honors order", () => {
    const checked: string[] = [];
    expect(findOnPath(":~/bin:relative:/first/:/second::", "codex", (path) => { checked.push(path); return path === "/second/codex"; })).toBe("/second/codex");
    expect(checked).toEqual(["/first/codex", "/second/codex"]);
    expect(findOnPath("", "claude", () => true)).toBeNull();
    expect(findOnPath("/bin", "../claude", () => true)).toBeNull();
  });
});

describe("findOnPath on Windows", () => {
  const HOME = "C:\\Users\\홍길동";
  test("splits Path at ; and tries .exe, .cmd, .bat in each folder in order", () => {
    const checked: string[] = [];
    const path = `${HOME}\\.local\\bin;${HOME}\\AppData\\Roaming\\npm\\`;
    expect(findOnPath(path, "codex", (candidate) => { checked.push(candidate); return candidate.endsWith("npm\\codex.cmd"); }, "win32", ".COM;.EXE;.BAT;.CMD"))
      .toBe(`${HOME}\\AppData\\Roaming\\npm\\codex.cmd`);
    expect(checked).toEqual([`${HOME}\\.local\\bin\\codex.exe`, `${HOME}\\.local\\bin\\codex.cmd`, `${HOME}\\.local\\bin\\codex.bat`,
      `${HOME}\\AppData\\Roaming\\npm\\codex.exe`, `${HOME}\\AppData\\Roaming\\npm\\codex.cmd`]);
  });
  test("Path order decides between folders: an npm shim listed first is found before a native .exe listed later", () => {
    const has = new Set([`${HOME}\\AppData\\Roaming\\npm\\claude.cmd`, `${HOME}\\.local\\bin\\claude.exe`]);
    expect(findOnPath(`${HOME}\\AppData\\Roaming\\npm;${HOME}\\.local\\bin`, "claude", c => has.has(c), "win32", undefined)).toBe(`${HOME}\\AppData\\Roaming\\npm\\claude.cmd`);
  });
  test("ignores empty, relative, drive-relative and UNC entries", () => {
    const checked: string[] = [];
    expect(findOnPath(";relative;C:tools;\\\\server\\share;\\rooted;D:\\My Tools", "git", (c) => { checked.push(c); return false; }, "win32", ".EXE")).toBeNull();
    expect(checked).toEqual(["D:\\My Tools\\git.exe"]);
  });
  test("reads a quoted Path entry, as Windows does", () => {
    expect(findOnPath("\"C:\\Program Files\\Git\\cmd\"", "git", c => c === "C:\\Program Files\\Git\\cmd\\git.exe", "win32", ".EXE")).toBe("C:\\Program Files\\Git\\cmd\\git.exe");
  });
  test("refuses a name with either separator", () => {
    expect(findOnPath("C:\\bin", "..\\git", () => true, "win32", undefined)).toBeNull();
    expect(findOnPath("C:\\bin", "a/git", () => true, "win32", undefined)).toBeNull();
  });
});

describe("parseWindowsPathProbe", () => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value), "utf8").toString("base64");
  const env = { SystemRoot: "C:\\Windows", USERPROFILE: "C:\\Users\\홍길동", Path: "C:\\Windows\\system32" };
  const out = (value: unknown) => `noise\r\nDOAN_PROBE_x_BEGIN\r\n${encode(value)}\r\nDOAN_PROBE_x_END\r\n`;
  test("merges the machine and user Path from the registry, expanding REG_EXPAND_SZ", () => {
    const probe = parseWindowsPathProbe(out({ hklm: { value: "%SystemRoot%\\system32;%SystemRoot%", kind: "ExpandString" }, hkcu: { value: "%USERPROFILE%\\.local\\bin;C:\\내 도구", kind: "ExpandString" } }), "x", env);
    expect(probe).toEqual({ ok: true, path: "C:\\Windows\\system32;C:\\Windows;C:\\Users\\홍길동\\.local\\bin;C:\\내 도구" });
  });
  test("takes a REG_SZ value as written and a missing value as none", () => {
    expect(parseWindowsPathProbe(out({ hklm: { value: "%SystemRoot%\\x", kind: "String" }, hkcu: null }), "x", env))
      .toEqual({ ok: true, path: "%SystemRoot%\\x;C:\\Windows\\system32" });
  });
  test("passes on the user's prompt suggestion setting", () => {
    expect(parseWindowsPathProbe(out({ hklm: null, hkcu: null, promptSuggestion: "false" }), "x", env)).toEqual({ ok: true, path: "C:\\Windows\\system32", promptSuggestion: "false" });
  });
  test("reads the base64 even when PowerShell wraps it over several lines, for a long Path", () => {
    const long = Array.from({ length: 200 }, (_, i) => `C:\\Users\\홍길동\\도구 ${i}\\bin`).join(";");
    expect(long.length).toBeGreaterThan(4096);
    const encoded = encode({ hklm: null, hkcu: { value: long, kind: "String" } });
    const wrapped = encoded.match(/.{1,120}/g)!.join("\r\n");
    expect(parseWindowsPathProbe(`DOAN_PROBE_x_BEGIN\r\n${wrapped}\r\nDOAN_PROBE_x_END\r\n`, "x", { Path: "" })).toEqual({ ok: true, path: long });
  });
  test("fails without its markers, on bad data or with an empty result", () => {
    expect(parseWindowsPathProbe("nothing", "x", env).ok).toBe(false);
    expect(parseWindowsPathProbe("DOAN_PROBE_x_BEGIN\nnot base64 json\nDOAN_PROBE_x_END", "x", env).ok).toBe(false);
    expect(parseWindowsPathProbe(out({ hklm: { value: 3, kind: "String" }, hkcu: null }), "x", env).ok).toBe(false);
    expect(parseWindowsPathProbe(out({ hklm: null, hkcu: null }), "x", {}).ok).toBe(false);
    expect(parseWindowsPathProbe(out({ hklm: null, hkcu: null }), "", env).ok).toBe(false);
  });
});

test("builds init argv without shell interpolation", () => {
  expect(initArgs("/tmp/project", null)).toEqual(["init", "--json", "--repo", "/tmp/project"]);
  expect(initArgs("/tmp/project", "/tmp/project/a b.css")).toEqual(["init", "--json", "--repo", "/tmp/project", "--token-css", "/tmp/project/a b.css"]);
  // Kept out of Git only when asked; otherwise init follows the root's current mode (PRODUCT §5 item 8).
  expect(initArgs("/tmp/project", null, "local")).toEqual(["init", "--json", "--repo", "/tmp/project", "--storage", "local"]);
  expect(initArgs("/tmp/project", "/tmp/project/t.css", "local")).toEqual(["init", "--json", "--repo", "/tmp/project", "--token-css", "/tmp/project/t.css", "--storage", "local"]);
  expect(initArgs("/tmp/project", null, null)).toEqual(["init", "--json", "--repo", "/tmp/project"]);
});

// --git-init is the consent to create a repository the screen showed (.git/ in the plan), and only with Keep out of Git.
test("asks init to create a repository only for a shown local plan", () => {
  expect(initArgs("/tmp/project", null, "local", true)).toEqual(["init", "--json", "--repo", "/tmp/project", "--storage", "local", "--git-init"]);
  expect(initArgs("/tmp/project", "/tmp/project/t.css", "local", true)).toEqual(["init", "--json", "--repo", "/tmp/project", "--token-css", "/tmp/project/t.css", "--storage", "local", "--git-init"]);
  expect(initArgs("/tmp/project", null, "local", false)).toEqual(["init", "--json", "--repo", "/tmp/project", "--storage", "local"]);
  expect(initArgs("/tmp/project", null, null, true)).toEqual(["init", "--json", "--repo", "/tmp/project"]);
});
