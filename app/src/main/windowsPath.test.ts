import { describe, expect, test } from "vitest";
import { cmdQuote, mergeWindowsPath, pathextCandidates, resolveCmdShim, windowsLaunch, windowsPathInside } from "./windowsPath";

const HOME = "C:\\Users\\홍길동";
const ENV = { SystemRoot: "C:\\Windows", USERPROFILE: HOME, LOCALAPPDATA: `${HOME}\\AppData\\Local`, APPDATA: `${HOME}\\AppData\\Roaming` };

describe("mergeWindowsPath", () => {
  test("puts the machine Path, then the user Path, then entries only the environment has", () => {
    const hklm = { value: "C:\\Windows\\system32;C:\\Windows", expand: false };
    const hkcu = { value: `${HOME}\\AppData\\Roaming\\npm`, expand: false };
    expect(mergeWindowsPath({ ...ENV, Path: "C:\\Windows\\system32;D:\\tools" }, hkcu, hklm))
      .toBe(`C:\\Windows\\system32;C:\\Windows;${HOME}\\AppData\\Roaming\\npm;D:\\tools`);
  });
  test("expands REG_EXPAND_SZ values from the environment, ignoring the variable's letter case", () => {
    const hklm = { value: "%SystemRoot%\\system32;%systemroot%", expand: true };
    const hkcu = { value: "%USERPROFILE%\\.local\\bin;%LOCALAPPDATA%\\Programs\\doan-app\\resources\\bin", expand: true };
    expect(mergeWindowsPath(ENV, hkcu, hklm))
      .toBe(`C:\\Windows\\system32;C:\\Windows;${HOME}\\.local\\bin;${HOME}\\AppData\\Local\\Programs\\doan-app\\resources\\bin`);
  });
  test("leaves a REG_SZ value and an unknown variable as written", () => {
    expect(mergeWindowsPath(ENV, { value: "%NOPE%\\bin;%USERPROFILE%\\x", expand: false }, null)).toBe("%NOPE%\\bin;%USERPROFILE%\\x");
    expect(mergeWindowsPath(ENV, { value: "%NOPE%\\bin", expand: true }, null)).toBe("%NOPE%\\bin");
  });
  test("drops duplicates whatever their letter case or trailing backslash, keeping the first spelling", () => {
    const hklm = { value: "C:\\Windows\\System32\\;c:\\windows", expand: false };
    expect(mergeWindowsPath({ ...ENV, PATH: "C:\\WINDOWS\\system32;C:\\Windows\\" }, null, hklm)).toBe("C:\\Windows\\System32\\;c:\\windows");
  });
  test("reads the environment's Path under any letter case", () => {
    expect(mergeWindowsPath({ path: "C:\\a" }, null, null)).toBe("C:\\a");
    expect(mergeWindowsPath({ PATH: "C:\\a" }, null, null)).toBe("C:\\a");
  });
  test("drops empty entries, entries with NUL and quotes around an entry", () => {
    expect(mergeWindowsPath({ Path: ";;\"C:\\Program Files\\Git\\cmd\";C:\\b\0;" }, null, { value: "", expand: false })).toBe("C:\\Program Files\\Git\\cmd");
  });
  test("keeps Korean and spaced directories intact", () => {
    expect(mergeWindowsPath({}, { value: `${HOME}\\내 도구;C:\\Program Files\\nodejs`, expand: false }, null)).toBe(`${HOME}\\내 도구;C:\\Program Files\\nodejs`);
  });
  test("is empty with nothing to merge", () => {
    expect(mergeWindowsPath({}, null, null)).toBe("");
  });
});

describe("pathextCandidates", () => {
  test("tries .exe, then .cmd, then .bat", () => {
    expect(pathextCandidates("codex", ".COM;.EXE;.BAT;.CMD;.VBS;.JS")).toEqual(["codex.exe", "codex.cmd", "codex.bat"]);
  });
  test("tries only the kinds PATHEXT lists, ignoring letter case", () => {
    expect(pathextCandidates("claude", ".exe;.cmd")).toEqual(["claude.exe", "claude.cmd"]);
  });
  test("falls back to Windows' default PATHEXT when the variable is missing or empty", () => {
    expect(pathextCandidates("git", undefined)).toEqual(["git.exe", "git.cmd", "git.bat"]);
    expect(pathextCandidates("git", "")).toEqual(["git.exe", "git.cmd", "git.bat"]);
  });
  test("a name that already ends in a runnable extension is tried as it is", () => {
    expect(pathextCandidates("doan.exe", undefined)).toEqual(["doan.exe"]);
    expect(pathextCandidates("Copilot.CMD", undefined)).toEqual(["Copilot.CMD"]);
  });
  test("a name with a path or NUL gives no candidates", () => {
    expect(pathextCandidates("bin\\codex", undefined)).toEqual([]);
    expect(pathextCandidates("bin/codex", undefined)).toEqual([]);
    expect(pathextCandidates("co\0dex", undefined)).toEqual([]);
    expect(pathextCandidates("", undefined)).toEqual([]);
  });
});

// npm's cmd-shim output for a global install (npm 10), and the older shape npm 6 wrote.
const SHIM = [
  "@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0", "",
  "IF EXIST \"%dp0%\\node.exe\" (", "  SET \"_prog=%dp0%\\node.exe\"", ") ELSE (", "  SET \"_prog=node\"", "  SET PATHEXT=%PATHEXT:;.JS;=;%", ")", "",
  "endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js\" %*", "",
].join("\r\n");
const OLD_SHIM = [
  "@IF EXIST \"%~dp0\\node.exe\" (", "  \"%~dp0\\node.exe\"  \"%~dp0\\node_modules\\@github\\copilot\\index.js\" %*", ") ELSE (",
  "  @SETLOCAL", "  @SET PATHEXT=%PATHEXT:;.JS;=;%", "  node  \"%~dp0\\node_modules\\@github\\copilot\\index.js\" %*", ")",
].join("\r\n");
const EXE_SHIM = "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\"%dp0%\\node_modules\\tool\\bin\\tool.exe\"   %*\r\n";
const NPM = `${HOME}\\AppData\\Roaming\\npm`;

describe("resolveCmdShim", () => {
  test("finds the script an npm shim runs with node, beside the shim", () => {
    expect(resolveCmdShim(`${NPM}\\codex.cmd`, SHIM)).toEqual({ kind: "node", target: `${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js` });
  });
  test("reads the older npm shim shape", () => {
    expect(resolveCmdShim(`${NPM}\\copilot.cmd`, OLD_SHIM)).toEqual({ kind: "node", target: `${NPM}\\node_modules\\@github\\copilot\\index.js` });
  });
  test("finds an executable a shim runs directly", () => {
    expect(resolveCmdShim("D:\\My Tools\\tool.cmd", EXE_SHIM)).toEqual({ kind: "exe", target: "D:\\My Tools\\node_modules\\tool\\bin\\tool.exe" });
  });
  test("resolves .. in the shim's target", () => {
    const text = SHIM.replace("node_modules\\@openai\\codex\\bin\\codex.js", "..\\lib\\codex.js");
    expect(resolveCmdShim(`${NPM}\\codex.cmd`, text)).toEqual({ kind: "node", target: `${HOME}\\AppData\\Roaming\\lib\\codex.js` });
  });
  test("refuses a batch file that is not an npm shim", () => {
    expect(resolveCmdShim("C:\\x\\a.cmd", "@echo off\r\necho hello\r\n")).toBeNull();
    expect(resolveCmdShim("C:\\x\\a.cmd", "")).toBeNull();
    // A shim for another interpreter (sh, pwsh) is not run with node.
    expect(resolveCmdShim("C:\\x\\a.cmd", SHIM.replace("SET \"_prog=node\"", "SET \"_prog=sh\"").replace("\\node.exe\"", "\\sh.exe\""))).toBeNull();
    // A target outside the shim's own folder variable is not a shim's.
    expect(resolveCmdShim("C:\\x\\a.cmd", "\"C:\\evil\\x.exe\" %*\r\n")).toBeNull();
  });
});

describe("cmdQuote", () => {
  test("quotes the batch file and each argument so both cmd.exe parses keep them literal", () => {
    expect(cmdQuote(["C:\\Program Files\\nodejs\\npx.cmd", "--version"])).toBe("\"C:\\Program Files\\nodejs\\npx.cmd\" \"--version\"");
  });
  test("doubles an argument's quotes and the backslashes before them", () => {
    expect(cmdQuote(["a.cmd", "say \"hi\""])).toBe("\"a.cmd\" \"say \"\"hi\"\"\"");
    expect(cmdQuote(["a.cmd", "C:\\dir\\"])).toBe("\"a.cmd\" \"C:\\dir\\\\\"");
    expect(cmdQuote(["a.cmd", "a\\\"b"])).toBe("\"a.cmd\" \"a\\\\\"\"b\"");
  });
  test("keeps cmd.exe metacharacters inside quotes and breaks %VAR% expansion", () => {
    expect(cmdQuote(["a.cmd", "a&b|c<d>e^f"])).toBe("\"a.cmd\" \"a&b|c<d>e^f\"");
    expect(cmdQuote(["a.cmd", "%PATH%"])).toBe("\"a.cmd\" \"%%cd:~,%PATH%%cd:~,%\"");
    expect(cmdQuote([`${HOME}\\100%.cmd`])).toBe(`"${HOME}\\100%%cd:~,%.cmd"`);
  });
  test("keeps Korean, spaces and empty arguments", () => {
    expect(cmdQuote([`${HOME}\\npm\\codex.cmd`, "디자인 시안", ""])).toBe(`"${HOME}\\npm\\codex.cmd" "디자인 시안" ""`);
  });
  test("refuses a line break, which cmd.exe cannot escape", () => {
    expect(cmdQuote(["a.cmd", "x\ny"])).toBeNull();
    expect(cmdQuote(["a\r.cmd"])).toBeNull();
  });
});

describe("windowsLaunch", () => {
  const files: Record<string, string> = { [`${NPM}\\codex.cmd`]: SHIM, [`${NPM}\\copilot.cmd`]: OLD_SHIM, "C:\\x\\plain.cmd": "@echo off\r\n" };
  const deps = (has: string[] = [], node: string | null = "C:\\Program Files\\nodejs\\node.exe") => ({
    read: (path: string) => files[path] ?? null, exists: (path: string) => has.includes(path), node, comspec: "C:\\Windows\\system32\\cmd.exe",
  });
  test("runs an .exe as it is", () => {
    expect(windowsLaunch(`${HOME}\\.local\\bin\\claude.exe`, ["-p"], deps())).toEqual({ command: `${HOME}\\.local\\bin\\claude.exe`, args: ["-p"], verbatim: false });
  });
  test("runs an npm shim's script with the node beside it, else the node found on Path", () => {
    expect(windowsLaunch(`${NPM}\\codex.cmd`, ["app-server"], deps([`${NPM}\\node.exe`])))
      .toEqual({ command: `${NPM}\\node.exe`, args: [`${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`, "app-server"], verbatim: false });
    expect(windowsLaunch(`${NPM}\\copilot.cmd`, ["--version"], deps()))
      .toEqual({ command: "C:\\Program Files\\nodejs\\node.exe", args: [`${NPM}\\node_modules\\@github\\copilot\\index.js`, "--version"], verbatim: false });
  });
  test("wraps any other batch file in cmd.exe with the arguments escaped", () => {
    expect(windowsLaunch("C:\\x\\plain.cmd", ["a b"], deps())).toEqual({
      command: "C:\\Windows\\system32\\cmd.exe", args: ["/d", "/e:on", "/v:off", "/s", "/c", "\"\"C:\\x\\plain.cmd\" \"a b\"\""], verbatim: true,
    });
  });
  test("wraps an npm shim in cmd.exe when no node is found", () => {
    expect(windowsLaunch(`${NPM}\\codex.cmd`, [], deps([], null))?.command).toBe("C:\\Windows\\system32\\cmd.exe");
  });
  test("gives null for a batch file whose arguments cmd.exe cannot carry", () => {
    expect(windowsLaunch("C:\\x\\plain.cmd", ["a\nb"], deps())).toBeNull();
  });
});

describe("windowsPathInside", () => {
  test("gives the relative path with / separators", () => {
    expect(windowsPathInside(`${HOME}\\repo`, `${HOME}\\repo\\.doan\\canvases\\a.html`)).toBe(".doan/canvases/a.html");
    expect(windowsPathInside("C:\\My Project", "C:\\My Project\\디자인 시안\\a b.html")).toBe("디자인 시안/a b.html");
  });
  test("the root itself is inside, as an empty path", () => {
    expect(windowsPathInside(`${HOME}\\repo`, `${HOME}\\repo`)).toBe("");
    expect(windowsPathInside(`${HOME}\\repo\\`, `${HOME}\\repo`)).toBe("");
  });
  test("ignores drive letter and ASCII letter case", () => {
    expect(windowsPathInside("c:\\users\\ada\\Repo", "C:\\Users\\Ada\\repo\\A.html")).toBe("A.html");
  });
  test("compares by segment, so a sibling with the same prefix is outside", () => {
    expect(windowsPathInside("C:\\repo", "C:\\repo2\\a.html")).toBeNull();
    expect(windowsPathInside("C:\\repo", "C:\\re")).toBeNull();
  });
  test("a parent, another drive, a UNC path or a relative path is outside", () => {
    expect(windowsPathInside("C:\\repo", "C:\\")).toBeNull();
    expect(windowsPathInside("C:\\repo", "D:\\repo\\a.html")).toBeNull();
    expect(windowsPathInside("C:\\repo", "\\\\server\\share\\repo\\a.html")).toBeNull();
    expect(windowsPathInside("C:\\repo", "repo\\a.html")).toBeNull();
    expect(windowsPathInside("repo", "repo\\a.html")).toBeNull();
  });
  test("resolves .. before comparing", () => {
    expect(windowsPathInside("C:\\repo", "C:\\repo\\a\\..\\..\\secret")).toBeNull();
    expect(windowsPathInside("C:\\repo", "C:\\repo\\a\\..\\b.html")).toBe("b.html");
  });
  test("refuses a \\\\?\\ long-path spelling (fails closed)", () => {
    expect(windowsPathInside("C:\\repo", "\\\\?\\C:\\repo\\a.html")).toBeNull();
    expect(windowsPathInside("\\\\?\\C:\\repo", "C:\\repo\\a.html")).toBeNull();
  });
  test("accepts / separators in either path", () => {
    expect(windowsPathInside("C:/repo", "C:/repo/a/b.html")).toBe("a/b.html");
  });
});
