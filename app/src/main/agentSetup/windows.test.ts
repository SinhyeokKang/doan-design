import { describe, expect, it, vi } from "vitest";
import { addToUserPath, binDir, isDoanJunction, isDoanPathEntry, removeFromUserPath, userPathCommand, windowsSetupPlan, writeScript } from "./windows";
import { classifyTarget } from "./plan";
import { swapLink, type SwapFs } from "./swap";
import { aboutNotice } from "./notice";
import { runAgentSetup, setupEligibility } from "./runner";

const INSTALL = "C:\\Users\\홍 길동\\AppData\\Local\\Programs\\Doan";
const BIN = "C:\\Users\\홍 길동\\AppData\\Local\\Programs\\Doan\\resources\\bin";
const PROFILE = "C:\\Users\\홍 길동";

describe("addToUserPath", () => {
  it("appends Doan's entry once, keeping every other entry and %variables% as they were", () => {
    expect(addToUserPath("%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\tools", BIN)).toEqual({ value: `%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\tools;${BIN}`, changed: true });
  });
  it("keeps a value that already has it, whatever its case or trailing backslash", () => {
    for (const entry of [BIN, `${BIN}\\`, BIN.toUpperCase(), `${BIN.toLowerCase()}\\\\`]) expect(addToUserPath(`C:\\a;${entry};C:\\b`, BIN)).toEqual({ value: `C:\\a;${entry};C:\\b`, changed: false });
  });
  it("writes the entry alone into an empty value and never leaves a doubled separator", () => {
    expect(addToUserPath("", BIN)).toEqual({ value: BIN, changed: true });
    expect(addToUserPath("C:\\a;", BIN)).toEqual({ value: `C:\\a;${BIN}`, changed: true });
    expect(addToUserPath(";;", BIN)).toEqual({ value: BIN, changed: true });
  });
});

describe("removeFromUserPath", () => {
  it("removes every spelling of Doan's entry and nothing else", () => {
    expect(removeFromUserPath(`C:\\a;${BIN}\\;C:\\b;${BIN.toUpperCase()}`, BIN)).toEqual({ value: "C:\\a;C:\\b", changed: true });
    expect(removeFromUserPath(BIN, BIN)).toEqual({ value: "", changed: true });
    expect(removeFromUserPath("C:\\a;;C:\\b", BIN)).toEqual({ value: "C:\\a;;C:\\b", changed: false });
    expect(removeFromUserPath("", BIN)).toEqual({ value: "", changed: false });
  });
  it("leaves an entry that only starts with Doan's folder", () => {
    expect(removeFromUserPath(`${BIN}2;${INSTALL}`, BIN).changed).toBe(false);
  });
});

describe("made by Doan (the NSIS uninstaller's rule)", () => {
  it("is the install folder's resources\\bin, without case and with or without a trailing backslash", () => {
    expect(binDir(INSTALL)).toBe(BIN);
    expect(isDoanPathEntry(`${BIN}\\`, INSTALL)).toBe(true);
    expect(isDoanPathEntry(BIN.toLowerCase(), `${INSTALL.toUpperCase()}\\`)).toBe(true);
    expect(isDoanPathEntry(`${INSTALL}\\resources`, INSTALL)).toBe(false);
    expect(isDoanPathEntry("", INSTALL)).toBe(false);
  });
  it("counts a link only when it points inside the install folder", () => {
    expect(isDoanJunction({ kind: "symlink", value: `${INSTALL}\\resources\\skills\\doan` }, INSTALL)).toBe(true);
    expect(isDoanJunction({ kind: "symlink", value: `${INSTALL.toLowerCase()}\\resources\\skills\\doan` }, INSTALL)).toBe(true);
    expect(isDoanJunction({ kind: "symlink", value: "C:\\Users\\홍 길동\\skills\\doan" }, INSTALL)).toBe(false);
    expect(isDoanJunction({ kind: "symlink", value: `${INSTALL} Old\\resources\\skills\\doan` }, INSTALL)).toBe(false);
    expect(isDoanJunction({ kind: "directory", value: null }, INSTALL)).toBe(false);
  });
});

describe("windowsSetupPlan", () => {
  it("links each agent's skill straight into the install folder, with full paths", () => {
    const targets = windowsSetupPlan(INSTALL, PROFILE, ["claude", "codex", "gemini"]);
    expect(targets.map(t => [t.target, t.path])).toEqual([
      ["agents-skill", `${PROFILE}\\.agents\\skills\\doan`],
      ["claude-skill", `${PROFILE}\\.claude\\skills\\doan`],
      ["gemini-skill", `${PROFILE}\\.gemini\\config\\skills\\doan`],
      ["codex-rule", `${PROFILE}\\.codex\\rules\\doan.rules`],
      ["claude-allow", `${PROFILE}\\.claude\\settings.json`],
    ]);
    expect(targets[0]).toMatchObject({ want: `${INSTALL}\\resources\\skills\\doan`, root: PROFILE, owner: INSTALL, after: [] });
    expect(targets[3]).toMatchObject({ file: true, after: ["cli"] });
  });
  it("plans no provider folder that does not exist", () => {
    expect(windowsSetupPlan(INSTALL, PROFILE, []).map(t => t.target)).toEqual(["agents-skill"]);
  });
  it("classifies an existing junction by the install folder rule", () => {
    const [skill] = windowsSetupPlan(INSTALL, PROFILE, []);
    expect(classifyTarget("agents-skill", PROFILE, { kind: "symlink", value: skill!.want }, skill!.owner)).toBe("ours");
    expect(classifyTarget("agents-skill", PROFILE, { kind: "symlink", value: "D:\\elsewhere" }, skill!.owner)).toBe("foreign");
    expect(classifyTarget("agents-skill", PROFILE, { kind: "directory" }, skill!.owner)).toBe("foreign");
  });
});

describe("user Path writes", () => {
  it("never uses SetEnvironmentVariable or setx, keeps the value's kind and announces the change", () => {
    const script = writeScript(`C:\\a;${BIN}`);
    expect(script).not.toMatch(/SetEnvironmentVariable|setx/i);
    expect(script).toContain("GetValueKind('Path')");
    expect(script).toContain("ExpandString");
    expect(script).toContain("SendMessageTimeout");
    // The value crosses as base64, so neither a quote nor a Korean name reaches the script text.
    expect(script).toContain(Buffer.from(`C:\\a;${BIN}`, "utf8").toString("base64"));
    expect(script).not.toContain("홍");
  });
  it("gives About a one-line PowerShell command that appends the same entry as an expandable value", () => {
    const command = userPathCommand("C:\\Users\\O'Brien\\AppData\\Local\\Programs\\Doan\\resources\\bin");
    expect(command).not.toContain("\n");
    expect(command).toContain("'C:\\Users\\O''Brien\\AppData\\Local\\Programs\\Doan\\resources\\bin'");
    expect(command).toContain("'DoNotExpandEnvironmentNames'");
    expect(command).toContain("'ExpandString'");
  });
});

describe("Windows runs", () => {
  const options = { home: PROFILE, resources: `${INSTALL}\\resources`, loginPath: null, shell: "", userData: "C:\\u", runAdmin: vi.fn(), platform: "win32" as const, localAppData: "C:\\Users\\홍 길동\\AppData\\Local" };
  it("set up only the per-user install, and say how to get it", async () => {
    expect(setupEligibility({ ...options, isPackaged: true, exePath: `${INSTALL}\\Doan.exe` })).toBe("eligible");
    expect(setupEligibility({ ...options, isPackaged: false, exePath: `${INSTALL}\\Doan.exe` })).toBe("dev");
    expect(setupEligibility({ ...options, isPackaged: true, exePath: "C:\\Users\\홍 길동\\Downloads\\Doan\\Doan.exe" })).toBe("not-installed");
    const userPath = { read: vi.fn(), write: vi.fn() };
    const result = await runAgentSetup({ ...options, isPackaged: true, exePath: "D:\\Doan\\Doan.exe", userPath, log: () => {} });
    expect(userPath.read).not.toHaveBeenCalled();
    expect(aboutNotice(result.items, result.home)?.lines[0]?.parts).toEqual([{ text: "Install Doan with the setup file, then open it from the Start menu." }]);
  });
  it("names the full Path entry and the PowerShell line when the user Path cannot be written", () => {
    const notice = aboutNotice([{ target: "cli", path: BIN, providers: ["claude", "codex", "grok", "antigravity", "copilot"], reason: "path-failed", command: userPathCommand(BIN) }], PROFILE);
    expect(notice?.lines[0]).toEqual({ agents: "All agents", parts: [{ text: "Doan couldn’t add " }, { code: BIN }, { text: " to your user PATH. Run this in PowerShell, then open a new terminal:" }], command: userPathCommand(BIN) });
  });
});

describe("swapLink on Windows", () => {
  it("makes the replacement and any restored link as a junction", () => {
    const calls: unknown[][] = [];
    const fs = {
      lstatSync: () => ({ isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false }),
      readlinkSync: () => "C:\\old",
      renameSync: () => {},
      symlinkSync: (...args: unknown[]) => { calls.push(args); },
      linkSync: () => {}, unlinkSync: () => {},
    } as unknown as SwapFs;
    expect(swapLink(fs, { path: "C:\\p\\doan", want: "C:\\new", old: "C:\\old", aside: "C:\\p\\.aside", parent: null, type: "junction" })).toEqual({ kind: "ok" });
    expect(calls).toEqual([["C:\\new", "C:\\p\\doan", "junction"]]);
  });
});
