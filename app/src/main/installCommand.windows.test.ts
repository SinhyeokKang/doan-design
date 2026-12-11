import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToolFacts } from "./agentAuth/types";
import { createInstallOpener, installChoice, powerShellScript, powerShellWindow } from "./installCommand";

const MISSING: ToolFacts = { cli: "missing", version: "unknown", tools: "ready" };
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("Windows install guidance", () => {
  it.each([
    ["claude", "irm https://claude.ai/install.ps1 | iex"],
    ["codex", "irm https://chatgpt.com/codex/install.ps1 | iex"],
    ["antigravity", "irm https://antigravity.google/cli/install.ps1 | iex"],
    ["grok", "irm https://x.ai/cli/install.ps1 | iex"],
    ["copilot", "winget install GitHub.Copilot"],
  ] as const)("installs %s with its PowerShell command", (provider, command) => {
    expect(installChoice(provider, MISSING, "win32")).toMatchObject({ kind: "terminal", action: "install", command });
  });
  it("keeps the macOS commands on macOS", () => {
    expect(installChoice("claude", MISSING, "darwin")).toMatchObject({ command: "curl -fsSL https://claude.ai/install.sh | bash" });
  });
  it("names Enter and Ctrl+C, waits before running, and quotes for PowerShell", () => {
    const script = powerShellScript({ kind: "terminal", action: "install", command: "irm https://claude.ai/install.ps1 | iex", title: "Install Claude Code", url: "https://code.claude.com/docs/en/setup" }, "O'Claude");
    const lines = script.split("\r\n");
    expect(lines[0]).toBe("Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue");
    expect(lines[1]).toBe("Set-Location -LiteralPath $HOME");
    expect(lines).toContain("Write-Host 'Press Enter to run it, or press Ctrl+C to cancel.'");
    expect(lines).toContain("Write-Host 'This command installs O''Claude:'");
    expect(lines.indexOf("$null = Read-Host")).toBeLessThan(lines.findIndex(line => line.startsWith("try { irm https://claude.ai/install.ps1 | iex;")));
    expect(script).not.toMatch(/Return|Control-C|Terminal/);
  });
  it("writes a .ps1 with a BOM and opens it in PowerShell; a window that does not start is failed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "doan-install-win-")); dirs.push(dir);
    let opened = "";
    const openPowerShell = vi.fn(async (path: string) => { opened = path; return true; });
    const open = createInstallOpener({ dir, openPath: vi.fn(), openExternal: vi.fn(), openPowerShell, platform: "win32" });
    expect(await open("codex", MISSING)).toBe("terminal");
    expect(opened).toMatch(/codex-[0-9a-f]{16}\.ps1$/);
    expect(readFileSync(opened, "utf8").startsWith("﻿Remove-Item")).toBe(true);
    const failing = createInstallOpener({ dir, openPath: vi.fn(), openExternal: vi.fn(), openPowerShell: async () => false, platform: "win32" });
    expect(await failing("codex", MISSING)).toBe("failed");
  });
  describe("powerShellWindow", () => {
    const fake = (exit: (child: EventEmitter) => void) => {
      const calls: { file: string; args: readonly string[]; options: Record<string, unknown> }[] = [];
      const run = ((file: string, args: readonly string[], options: Record<string, unknown>) => {
        calls.push({ file, args, options });
        const child = new EventEmitter();
        queueMicrotask(() => exit(child));
        return child;
      }) as unknown as Parameters<typeof powerShellWindow>[2];
      return { calls, run };
    };
    const script = "C:\\Users\\김 철수 & co\\AppData\\Roaming\\Doan\\terminal\\codex-0123456789abcdef.ps1";

    it("starts PowerShell in a new console through cmd start, with the script path only in a variable", async () => {
      const { calls, run } = fake(child => child.emit("exit", 0, null));
      expect(await powerShellWindow(script, { SystemRoot: "D:\\Win" }, run)).toBe(true);
      expect(calls).toHaveLength(1);
      const { file, args, options } = calls[0]!;
      expect(file).toBe("D:\\Win\\System32\\cmd.exe");
      expect(args).toEqual(["/d", "/v:off", "/c", 'start "" "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -ExecutionPolicy Bypass -NoExit -File "%DOAN_INSTALL_PS1%"']);
      expect(args.join(" ")).not.toMatch(/김|&|Users|codex/);
      expect(options).toEqual({ detached: true, stdio: "ignore", windowsHide: false, windowsVerbatimArguments: true, env: { SystemRoot: "D:\\Win", DOAN_INSTALL_PS1: script } });
      expect(options).not.toHaveProperty("cwd");
    });
    it("keeps a UNC (redirected) AppData path off cmd's line and cwd", async () => {
      const unc = "\\\\corp\\home$\\kim\\AppData\\Roaming\\Doan\\terminal\\codex-0123456789abcdef.ps1";
      const { calls, run } = fake(child => child.emit("exit", 0, null));
      expect(await powerShellWindow(unc, {}, run)).toBe(true);
      expect(calls[0]!.args.join(" ")).not.toContain("corp");
      expect(calls[0]!.options).toMatchObject({ env: { DOAN_INSTALL_PS1: unc } });
      expect(calls[0]!.options).not.toHaveProperty("cwd");
    });
    it("is false when start fails or cmd cannot spawn", async () => {
      expect(await powerShellWindow(script, {}, fake(child => child.emit("exit", 1, null)).run)).toBe(false);
      expect(await powerShellWindow(script, {}, fake(child => child.emit("error", new Error("ENOENT"))).run)).toBe(false);
      const throwing = (() => { throw new Error("EINVAL"); }) as unknown as Parameters<typeof powerShellWindow>[2];
      expect(await powerShellWindow(script, {}, throwing)).toBe(false);
    });
    it("is false when cmd neither exits nor fails within five seconds", async () => {
      vi.useFakeTimers();
      try {
        const opened = powerShellWindow(script, {}, fake(() => {}).run);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(await opened).toBe(false);
      } finally { vi.useRealTimers(); }
    });
  });
});
