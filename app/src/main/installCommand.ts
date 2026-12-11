import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join, win32 } from "node:path";
import { PLATFORM, VISIBLE_CONSOLE_OPTIONS, type Platform } from "./platform";
import { PROVIDER_NAMES } from "../renderer/agentAuthView";
import type { Provider, ToolFacts } from "./agentAuth/types";
import { storedVersionAtLeast } from "./conversation/sessions";
import { INSTALL_URLS } from "./settings";

export type TerminalChoice = { kind: "terminal"; action: "install" | "update"; command: string; title: string; url: string };
export type InstallChoice = TerminalChoice | { kind: "page" };

// Each provider's install page command (Copilot's needs no Node or Homebrew). No Copilot
// update: `copilot update` also replaces a cached package that Doan's Copilot (HOME=<profileDir>) never selects.
const COMMANDS: Record<Provider, { install: string; update: { command: string; floor: string } | null }> = {
  claude: { install: "curl -fsSL https://claude.ai/install.sh | bash", update: { command: "claude update", floor: "2.0.67" } },
  codex: { install: "curl -fsSL https://chatgpt.com/codex/install.sh | sh", update: { command: "codex update", floor: "0.126.0" } },
  grok: { install: "curl -fsSL https://x.ai/cli/install.sh | bash", update: { command: "grok update", floor: "1.0.98" } },
  antigravity: { install: "curl -fsSL https://antigravity.google/cli/install.sh | bash", update: { command: "agy update", floor: "1.5.0" } },
  copilot: { install: "curl -fsSL https://gh.io/copilot-install | bash", update: null },
};

// Windows: the providers' PowerShell installers and the winget package (Copilot); updates are the same subcommands.
const WINDOWS_INSTALL: Record<Provider, string> = {
  claude: "irm https://claude.ai/install.ps1 | iex",
  codex: "irm https://chatgpt.com/codex/install.ps1 | iex",
  grok: "irm https://x.ai/cli/install.ps1 | iex",
  antigravity: "irm https://antigravity.google/cli/install.ps1 | iex",
  copilot: "winget install GitHub.Copilot",
};

// The floor is the first version with an update subcommand: an older CLI takes "update" as a prompt and may start a
// conversation. A version the floor cannot place (a +build suffix, none read) goes to the install page.
export function installChoice(provider: Provider, facts: ToolFacts | null, platform: Platform = PLATFORM): InstallChoice {
  if (facts === null) return { kind: "page" };
  const fixed = COMMANDS[provider], name = PROVIDER_NAMES[provider], url = INSTALL_URLS[provider];
  if (facts.cli === "missing") return { kind: "terminal", action: "install", command: platform === "win32" ? WINDOWS_INSTALL[provider] : fixed.install, title: `Install ${name}`, url };
  if (fixed.update && facts.version === "unsupported" && storedVersionAtLeast(facts.installed, fixed.update.floor)) {
    return { kind: "terminal", action: "update", command: fixed.update.command, title: `Update ${name}`, url };
  }
  return { kind: "page" };
}

function quoted(text: string): string { return `'${text.replaceAll("'", "'\\''")}'`; }

// A .command Terminal runs in the person's login shell. It waits for Return so nothing runs before the person has
// read the command. Closing a waiting window asks to terminate sh, so the prompt names Control-C instead.
export function terminalScript(choice: TerminalChoice, name: string): string {
  const verb = choice.action === "install" ? "install" : "update";
  const say = (line: string) => `printf '%s\\n' ${quoted(line)}`;
  return [
    "#!/bin/sh",
    // openPath resolves before Terminal's shell reads the file, so Doan cannot know when removing it is safe. The
    // running sh already has it open; removing it here leaves no script once a window started it.
    'rm -f -- "$0"',
    say(choice.title),
    say(`This command ${verb}s ${name}:`),
    say(""),
    say(`  ${choice.command}`),
    say(""),
    say("Press Return to run it, or press Control-C to cancel."),
    "read -r _ || exit 0",
    // curl | bash exits with bash's status, 0 on an empty download. A shell without pipefail keeps that status.
    "set -o pipefail 2>/dev/null",
    choice.command,
    "if [ $? -eq 0 ]; then",
    `  ${say("Finished. Go back to Doan to continue.")}`,
    "else",
    `  ${say("The command failed. See the output above.")}`,
    `  ${say(`To ${verb} ${name} another way, open ${choice.url}`)}`,
    "fi",
    "",
  ].join("\n");
}

function psQuoted(text: string): string { return `'${text.replaceAll("'", "''")}'`; }

// The Windows counterpart, run by powershell.exe -NoExit in its own window: it waits for Enter, and the window stays
// open afterwards for the output. PowerShell reads the whole file first, so it can remove itself at once.
export function powerShellScript(choice: TerminalChoice, name: string): string {
  const verb = choice.action === "install" ? "install" : "update";
  const say = (line: string) => `Write-Host ${psQuoted(line)}`;
  return [
    "Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue",
    // The window starts in Doan's working folder; the shell left open belongs in the person's home.
    "Set-Location -LiteralPath $HOME",
    say(choice.title),
    say(`This command ${verb}s ${name}:`),
    say(""),
    say(`  ${choice.command}`),
    say(""),
    say("Press Enter to run it, or press Ctrl+C to cancel."),
    "$null = Read-Host",
    "$global:LASTEXITCODE = 0",
    `try { ${choice.command}; $ok = $? -and $global:LASTEXITCODE -eq 0 } catch { Write-Host $_; $ok = $false }`,
    "if ($ok) {",
    `  ${say("Finished. Go back to Doan to continue.")}`,
    "} else {",
    `  ${say("The command failed. See the output above.")}`,
    `  ${say(`To ${verb} ${name} another way, open ${choice.url}`)}`,
    "}",
    "",
  ].join("\r\n");
}

// powershell.exe in a console window of its own, through `cmd /c start`; true once start launched it. The script path
// reaches cmd only as a variable expanded inside quotes, so spaces, non-ASCII or cmd metacharacters in the user folder
// stay literal; a UNC (redirected) AppData works too, which cmd refuses as a cwd.
export function powerShellWindow(script: string, env: NodeJS.ProcessEnv = process.env, run: typeof spawn = spawn): Promise<boolean> {
  const root = Object.entries(env).find(([key]) => key.toUpperCase() === "SYSTEMROOT")?.[1] ?? "C:\\Windows";
  const cmd = win32.join(root, "System32", "cmd.exe");
  const exe = win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const line = `start "" "${exe}" -NoProfile -ExecutionPolicy Bypass -NoExit -File "%DOAN_INSTALL_PS1%"`;
  return new Promise(resolve => {
    // start returns at once; a cmd that hangs (an error dialog) is a failed open rather than a wait without end.
    const timer = setTimeout(() => resolve(false), 5_000);
    const settle = (ok: boolean) => { clearTimeout(timer); resolve(ok); };
    try {
      const child = run(cmd, ["/d", "/v:off", "/c", line], { ...VISIBLE_CONSOLE_OPTIONS, env: { ...env, DOAN_INSTALL_PS1: script } });
      // start sets cmd's exit code: 0 once the window's process started.
      child.once("exit", code => settle(code === 0));
      child.once("error", () => settle(false));
    } catch { settle(false); }
  });
}

// pageFailed: no command applied and the install page did not open either.
export type InstallResult = "terminal" | "page" | "failed" | "pageFailed";
export interface InstallOpenerDeps {
  dir: string;
  // Electron's shell.openPath: it answers an error string rather than rejecting.
  openPath(path: string): Promise<string>;
  openExternal(url: string): Promise<void>;
  // Windows only: opens the .ps1 in a PowerShell window, true once it started (powerShellWindow).
  openPowerShell?(path: string): Promise<boolean>;
  platform?: Platform;
}

// Scripts remove themselves once a window starts them, so an open never removes another script. Only the first open
// of an app session clears what earlier sessions left: scripts no window started.
export function createInstallOpener(deps: InstallOpenerDeps): (provider: Provider, facts: ToolFacts | null) => Promise<InstallResult> {
  let cleared: Promise<void> | undefined;
  // A leftover that cannot be removed is harmless: no window opens it again.
  const clear = async () => { for (const entry of await readdir(deps.dir)) await rm(join(deps.dir, entry), { recursive: true, force: true }); };
  return async (provider, facts) => {
    const platform = deps.platform ?? PLATFORM;
    const choice = installChoice(provider, facts, platform);
    if (choice.kind === "page") {
      try { await deps.openExternal(INSTALL_URLS[provider]); return "page"; } catch { return "pageFailed"; }
    }
    try {
      await mkdir(deps.dir, { recursive: true, mode: 0o700 });
      // Concurrent first opens wait for the same clear, which ends before any of them writes.
      await (cleared ??= clear().catch(() => {}));
      // A new random name per open: nothing reads the file before openPath, so it is written in place.
      const name = `${provider}-${randomBytes(8).toString("hex")}`;
      if (platform === "win32") {
        const path = join(deps.dir, `${name}.ps1`);
        // The BOM makes Windows PowerShell 5.1 read the file as UTF-8 rather than the ANSI code page.
        await writeFile(path, `\ufeff${powerShellScript(choice, PROVIDER_NAMES[provider])}`, { flag: "wx" });
        return await (deps.openPowerShell ?? powerShellWindow)(path) ? "terminal" : "failed";
      }
      const path = join(deps.dir, `${name}.command`);
      await writeFile(path, terminalScript(choice, PROVIDER_NAMES[provider]), { mode: 0o700, flag: "wx" });
      return await deps.openPath(path) === "" ? "terminal" : "failed";
    } catch { return "failed"; }
  };
}
