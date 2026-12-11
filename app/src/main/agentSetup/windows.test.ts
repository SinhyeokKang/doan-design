import { describe, expect, it, vi } from "vitest";
import { addToUserPath, binDir, isDoanJunction, isDoanPathEntry, parseUserPathRead, powerShellUserPath, readScript, removeFromUserPath, userPathCommand, windowsSetupPlan, writeScript, type PowerShellRun } from "./windows";
import { classifyTarget } from "./plan";
import { swapLink, type SwapFs } from "./swap";
import { aboutNotice } from "./notice";
import { ensureUserPath, runAgentSetup, setupEligibility } from "./runner";

const INSTALL = "C:\\Users\\홍 길동\\AppData\\Local\\Programs\\doan-app";
const BIN = "C:\\Users\\홍 길동\\AppData\\Local\\Programs\\doan-app\\resources\\bin";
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
    const script = writeScript(`C:\\a;${BIN}`, "n0");
    expect(script).not.toMatch(/SetEnvironmentVariable|setx/i);
    expect(script).toContain("GetValueKind('Path')");
    expect(script).toContain("ExpandString");
    expect(script).toContain("SendMessageTimeout");
    // The value crosses as base64, so neither a quote nor a Korean name reaches the script text.
    expect(script).toContain(Buffer.from(`C:\\a;${BIN}`, "utf8").toString("base64"));
    expect(script).not.toContain("홍");
  });
  it("reads the value only between its markers; output without them is a failed read, never an empty Path", async () => {
    expect(readScript("n1")).toContain("'n1:'");
    expect(parseUserPathRead(`junk n1:1:${Buffer.from("C:\\a;홍", "utf8").toString("base64")}:n1`, "n1")).toBe("C:\\a;홍");
    expect(parseUserPathRead("n1:0::n1", "n1")).toBe("");
    expect(parseUserPathRead("n1:1::n1", "n1")).toBe("");
    expect(parseUserPathRead("", "n1")).toBeNull();
    expect(parseUserPathRead("n2:1:QQ==:n2", "n1")).toBeNull();
    const run = vi.fn<PowerShellRun>(async () => ({ stdout: "", failed: false }));
    const io = powerShellUserPath({}, run, () => "n1");
    await expect(io.read()).rejects.toThrow("no answer");
    const write = vi.fn();
    const result = await ensureUserPath({ read: io.read, write }, BIN, () => {});
    expect(write).not.toHaveBeenCalled();
    expect(result).toMatchObject({ pathAdded: false, pathItem: { reason: "path-failed" } });
  });
  it("keeps a write that landed when the broadcast after it failed or timed out", async () => {
    const run = vi.fn<PowerShellRun>(async () => ({ stdout: "n1:written:", failed: true }));
    expect(await powerShellUserPath({}, run, () => "n1").write("C:\\a")).toEqual({ announced: false });
    const gone = vi.fn<PowerShellRun>(async () => ({ stdout: "", failed: true }));
    await expect(powerShellUserPath({}, gone, () => "n1").write("C:\\a")).rejects.toThrow("could not be written");
    const log = vi.fn();
    const result = await ensureUserPath({ read: async () => "C:\\a", write: async () => ({ announced: false }) }, BIN, log);
    expect(result).toEqual({ pathAdded: true });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("not told"));
    const script = writeScript("C:\\a", "n1");
    expect(script.indexOf("'n1:written:'")).toBeGreaterThan(script.indexOf("SetValue"));
    expect(script.indexOf("'n1:written:'")).toBeLessThan(script.indexOf("try {"));
  });
  it("gives About a one-line PowerShell command that appends the same entry as an expandable value", () => {
    const command = userPathCommand("C:\\Users\\O'Brien\\AppData\\Local\\Programs\\doan-app\\resources\\bin");
    expect(command).not.toContain("\n");
    expect(command).toContain("'C:\\Users\\O''Brien\\AppData\\Local\\Programs\\doan-app\\resources\\bin'");
    expect(command).toContain("'DoNotExpandEnvironmentNames'");
    expect(command).toContain("'ExpandString'");
    // Added only when no entry already matches without case and trailing backslash.
    expect(command).toContain("if (-not (($p -split ';') | Where-Object { $_.TrimEnd('\\') -ieq 'C:\\Users\\O''Brien\\AppData\\Local\\Programs\\doan-app\\resources\\bin' }))");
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
