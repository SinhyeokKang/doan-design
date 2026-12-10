import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToolFacts } from "./agentAuth/types";
import { createInstallOpener, installChoice, powerShellScript } from "./installCommand";

const MISSING: ToolFacts = { cli: "missing", version: "unknown", tools: "ready" };
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("Windows install guidance", () => {
  it.each([
    ["claude", "irm https://claude.ai/install.ps1 | iex"],
    ["codex", "irm https://chatgpt.com/codex/install.ps1 | iex"],
    ["antigravity", "irm https://antigravity.google/cli/install.ps1 | iex"],
    ["grok", "irm https://x.ai/cli/unified/install.ps1 | iex"],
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
});
