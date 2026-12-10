import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants as fsConstants, readFileSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, isAbsolute, win32 } from "node:path";
import type { CliRun } from "../folderState";
import { launchEnv } from "../launchEnv";
import { envPath, PLATFORM, spawnOptions } from "../platform";
import { windowsLaunch, type WindowsLaunch } from "../windowsPath";
import { findOnPath, parseShellProbe, parseWindowsPathProbe, type ShellProbe } from "./states";
import { windowsSignal } from "../conversation/process";

// A login shell answers in well under 100 ms; leave room for cold startup.
export const SHELL_TIMEOUT_MS = 5000;
// A PowerShell child took 0.9–2.1 s in the Windows PoC, and a cold start (after boot, under a Defender scan) takes more.
export const WINDOWS_PROBE_TIMEOUT_MS = 15_000;
const OUTPUT_LIMIT = 1024 * 1024;
const OUTPUT_GRACE_MS = 500;

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1];
}

function runnable(path: string): boolean {
  try { accessSync(path, fsConstants.X_OK); return statSync(path).isFile(); } catch { return false; }
}

// Windows: Node cannot spawn a .cmd or .bat without a shell (CVE-2024-27980), so an npm shim runs as node with its
// script, and any other batch file through cmd.exe with quoted arguments. null: arguments cmd.exe cannot carry.
export function launchFor(command: string, args: readonly string[], env: NodeJS.ProcessEnv): WindowsLaunch | null {
  if (PLATFORM !== "win32") return { command, args: [...args], verbatim: false };
  const root = envValue(env, "SYSTEMROOT") ?? "C:\\Windows";
  return windowsLaunch(command, args, {
    read: path => { try { return readFileSync(path, "utf8"); } catch { return null; } },
    exists: runnable,
    // Only node.exe: a node.cmd would need cmd.exe again.
    node: findOnPath(envPath(env) ?? "", "node", runnable, "win32", ".EXE"),
    comspec: envValue(env, "COMSPEC") ?? win32.join(root, "System32", "cmd.exe"),
  });
}

export function runProcess(command: string, args: string[], env: NodeJS.ProcessEnv, timeout: number, nonce?: string): Promise<CliRun> {
  return new Promise(resolveRun => {
    let stdout = "", stderr = "", settled = false;
    const launch = launchFor(command, args, env);
    if (launch === null) { resolveRun({ stdout, stderr, exitCode: null, timedOut: false, spawnError: "The command line can’t be passed to cmd.exe." }); return; }
    const cwd = PLATFORM === "win32" ? envValue(env, "USERPROFILE") : env.HOME;
    const child = spawn(launch.command, launch.args, { env, cwd, stdio: ["ignore", "pipe", "pipe"], ...spawnOptions(PLATFORM, false), ...(launch.verbatim ? { windowsVerbatimArguments: true } : {}) });
    const finish = (result: Partial<CliRun>) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      child.stdout.destroy(); child.stderr.destroy(); child.unref();
      resolveRun({ stdout, stderr, exitCode: null, timedOut: false, ...result });
    };
    // Windows: a cmd.exe-wrapped batch file leaves its own children behind a plain kill, so the tree goes, and only before
    // the exit was seen (its pid may be reused after).
    const kill = () => {
      if (PLATFORM === "win32" && child.pid && exited === undefined) { void windowsSignal(envValue(env, "SYSTEMROOT") ?? "C:\\Windows")(child.pid, "SIGKILL"); return; }
      try { child.kill("SIGKILL"); } catch { /* Settlement cannot depend on kill success. */ }
    };
    // Set by the exit event: a deadline that falls in the grace below reports that exit, not a timeout.
    let exited: number | null | undefined;
    const timer = setTimeout(() => { if (exited !== undefined) finish({ exitCode: exited }); else { kill(); finish({ timedOut: true }); } }, timeout);
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", (data: string) => {
      stdout += data;
      if (stdout.length > OUTPUT_LIMIT) { kill(); finish({ spawnError: "Process output exceeded the limit." }); }
      else if (nonce && parseShellProbe(stdout, nonce).ok) { kill(); finish({ exitCode: 0 }); }
    });
    child.stderr.on("data", (data: string) => { stderr += data; if (stderr.length > OUTPUT_LIMIT) { kill(); finish({ spawnError: "Process output exceeded the limit." }); } });
    child.once("error", error => finish({ spawnError: error.message }));
    // Output still in the pipe can arrive after the exit event, so the result waits for the pipes to close. A daemon can
    // inherit a pipe and never close it: a short grace after exit keeps it from stranding the caller until the deadline.
    child.once("close", code => finish({ exitCode: code }));
    child.once("exit", code => { exited = code; setTimeout(() => finish({ exitCode: code }), OUTPUT_GRACE_MS).unref(); });
  });
}

function shellName(env: NodeJS.ProcessEnv, fallback = () => userInfo().shell): string {
  try { return env.SHELL || fallback() || ""; } catch { return ""; }
}
// Windows has no login shell: a CLI installed after Doan started is on the registry's Path, which a new session reads.
// The values come raw (DoNotExpandEnvironmentNames) so REG_EXPAND_SZ expands against this environment.
const WINDOWS_PATH_SCRIPT = (nonce: string) => [
  "$ErrorActionPreference='Stop'",
  "function Read-Path($key) { $k = Get-Item -LiteralPath $key -ErrorAction SilentlyContinue; if ($null -eq $k -or $null -eq $k.GetValue('Path')) { return $null }; @{ value = [string]$k.GetValue('Path', '', 'DoNotExpandEnvironmentNames'); kind = [string]$k.GetValueKind('Path') } }",
  "$s = (Get-Item -LiteralPath 'HKCU:\\Environment').GetValue('CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION')",
  "$o = @{ hklm = Read-Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'; hkcu = Read-Path 'HKCU:\\Environment' }",
  "if ($s) { $o.promptSuggestion = [string]$s }",
  `Write-Output 'DOAN_PROBE_${nonce}_BEGIN'`,
  "Write-Output ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($o | ConvertTo-Json -Compress -Depth 3))))",
  `Write-Output 'DOAN_PROBE_${nonce}_END'`,
].join("; ");

async function probeWindowsPath(inherited: NodeJS.ProcessEnv): Promise<ShellProbe> {
  const env = launchEnv(inherited);
  const root = envValue(env, "SYSTEMROOT");
  if (!root) return { ok: false, reason: "SystemRoot is not set." };
  const nonce = randomUUID().replaceAll("-", "");
  const powershell = win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const result = await runProcess(powershell, ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_PATH_SCRIPT(nonce)], env, WINDOWS_PROBE_TIMEOUT_MS);
  if (result.timedOut || result.spawnError || result.exitCode !== 0) return { ok: false, reason: result.spawnError ?? (result.timedOut ? "PowerShell didn’t answer in time." : "Reading Path from the registry failed.") };
  // Expanded against the app's whole environment (`%NVM_HOME%`, `%ProgramFiles%`); its own Path goes last, so a CLI only
  // it knows is still found.
  return parseWindowsPathProbe(result.stdout, nonce, inherited);
}

export async function probeShell(inherited: NodeJS.ProcessEnv, fallback?: () => string): Promise<ShellProbe> {
  if (PLATFORM === "win32") return probeWindowsPath(inherited);
  const env = launchEnv(inherited);
  const shell = shellName(env, fallback);
  if (!isAbsolute(shell)) return { ok: false, reason: "No executable login shell is available." };
  const nonce = randomUUID().replaceAll("-", "");
  const script = `printf '\\nDOAN_PROBE_${nonce}_BEGIN\\n%s\\n%s\\nDOAN_PROBE_${nonce}_END\\n' "$PATH" "$CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION"`;
  const result = await runProcess(shell, [ ["zsh", "bash"].includes(basename(shell)) ? "-lic" : "-lc", script ], env, SHELL_TIMEOUT_MS, nonce);
  if (result.timedOut || result.spawnError || result.exitCode !== 0) return { ok: false, reason: result.spawnError ?? (result.timedOut ? `Your login shell (${shell}) didn’t answer in time.` : "Login shell failed.") };
  return parseShellProbe(result.stdout, nonce);
}
