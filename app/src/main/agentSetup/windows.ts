import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { win32 } from "node:path";
import { codexRuleText, mergeClaudeAllow, type ClaudeAllowMerge, type PlannedTarget, type ProviderDir } from "./plan";

// Windows agent setup (ARCHITECTURE §7 'Agent setup'): the install folder's resources\bin goes on the user PATH and the
// skill is linked with directory junctions, which need no administrator rights. The NSIS uninstaller removes exactly
// what isDoanPathEntry and isDoanJunction accept, so both sides keep this one rule.

export const binDir = (installDir: string) => win32.join(installDir, "resources", "bin");
const skillDir = (installDir: string) => win32.join(installDir, "resources", "skills", "doan");

const trimmed = (entry: string) => entry.replace(/\\+$/, "").toLowerCase();
// Doan's entry is <installDir>\resources\bin, compared without case and with or without a trailing backslash.
export function isDoanPathEntry(entry: string, installDir: string): boolean {
  return entry !== "" && trimmed(entry) === trimmed(binDir(installDir));
}
// The junction half of the rule lives in plan.ts (classifyTarget uses it).
export { isDoanJunction } from "./plan";

// The raw (unexpanded) user Path: Doan's entry is appended once; every other entry stays exactly as it was.
export function addToUserPath(raw: string, dir: string): { value: string; changed: boolean } {
  const entries = raw.split(";");
  if (entries.some(entry => entry !== "" && trimmed(entry) === trimmed(dir))) return { value: raw, changed: false };
  const kept = raw.replace(/;+$/, "");
  return { value: kept === "" ? dir : `${kept};${dir}`, changed: true };
}
export function removeFromUserPath(raw: string, dir: string): { value: string; changed: boolean } {
  const entries = raw.split(";"), kept = entries.filter(entry => entry === "" || trimmed(entry) !== trimmed(dir));
  return kept.length === entries.length ? { value: raw, changed: false } : { value: kept.join(";"), changed: true };
}

// The same targets as macOS without current, skill, cli and system-cli: each skill junction points straight at the
// install folder's skill, which an update overwrites in place. `owner` is the folder a link must point inside to be
// Doan's. The rule and settings wait for "cli", which the runner records for the PATH entry.
export function windowsSetupPlan(installDir: string, userProfile: string, providerDirs: readonly ProviderDir[]): PlannedTarget[] {
  const skill = skillDir(installDir), join = (...parts: string[]) => win32.join(userProfile, ...parts);
  const link = (target: "agents-skill" | "claude-skill" | "gemini-skill", dir: string, sub: string[], providers: PlannedTarget["providers"]): PlannedTarget =>
    ({ target, path: join(dir, ...sub, "doan"), want: skill, root: dir === ".agents" ? userProfile : join(dir), providers, after: [], owner: installDir });
  return [
    link("agents-skill", ".agents", ["skills"], ["codex", "grok", "copilot"]),
    ...(providerDirs.includes("claude") ? [link("claude-skill", ".claude", ["skills"], ["claude"])] : []),
    ...(providerDirs.includes("gemini") ? [link("gemini-skill", ".gemini", ["config", "skills"], ["antigravity"])] : []),
    ...(providerDirs.includes("codex") ? [{ target: "codex-rule", path: join(".codex", "rules", "doan.rules"), want: codexRuleText(), file: true, root: join(".codex"), providers: ["codex"], after: ["cli"] } satisfies PlannedTarget] : []),
    ...(providerDirs.includes("claude") ? [{ target: "claude-allow", path: join(".claude", "settings.json"), want: (mergeClaudeAllow(null) as Extract<ClaudeAllowMerge, { kind: "write" }>).text, file: true, root: join(".claude"), providers: ["claude"], after: ["cli"] } satisfies PlannedTarget] : []),
  ];
}

const psString = (text: string) => `'${text.replaceAll("'", "''")}'`;
// The line About gives when Doan could not write the user Path itself: the same append, only when the entry is not
// there yet (case and a trailing backslash ignored, as isDoanPathEntry), keeping the value's kind.
export function userPathCommand(dir: string): string {
  const quoted = psString(dir.replace(/\\+$/, ""));
  return `$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment'); $p = [string]$k.GetValue('Path', '', 'DoNotExpandEnvironmentNames'); if (-not (($p -split ';') | Where-Object { $_.TrimEnd('\\') -ieq ${quoted} })) { $k.SetValue('Path', ((@($p.TrimEnd(';'), ${quoted}) -ne '') -join ';'), 'ExpandString') }`;
}

// Reads and writes HKCU\Environment\Path through PowerShell, never [Environment]::SetEnvironmentVariable (it turns
// REG_EXPAND_SZ into REG_SZ) or setx (1024 characters). Values cross as base64 UTF-8, so no code page touches them.
// announced: Windows was told about the change (WM_SETTINGCHANGE); a write stands even when this failed.
export interface UserPathIo { read(): Promise<string>; write(value: string): Promise<{ announced: boolean }> }

// The value is printed between nonce markers with whether it exists: output with no markers is a failed read, never an
// empty Path, so a lost answer cannot make the write drop every other entry.
export function readScript(nonce: string): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')",
    "$e = if ($k -and ($k.GetValueNames() -contains 'Path')) { '1' } else { '0' }",
    "$p = if ($e -eq '1') { [string]$k.GetValue('Path', '', 'DoNotExpandEnvironmentNames') } else { '' }",
    `[Console]::Out.Write('${nonce}:' + $e + ':' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($p)) + ':${nonce}')`,
  ].join("\n");
}
export function parseUserPathRead(stdout: string, nonce: string): string | null {
  const match = new RegExp(`${nonce}:([01]):([A-Za-z0-9+/=]*):${nonce}`).exec(stdout);
  if (!match) return null;
  return match[1] === "0" ? "" : Buffer.from(match[2]!, "base64").toString("utf8");
}

// The written marker is printed right after SetValue; the broadcast after it may fail or time out on its own.
export function writeScript(value: string, nonce: string): string {
  const encoded = Buffer.from(value, "utf8").toString("base64");
  return [
    "$ErrorActionPreference = 'Stop'",
    `$v = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))`,
    "$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')",
    // A value that exists keeps its kind; a new one is REG_EXPAND_SZ, as Windows makes it.
    "$kind = if ($k.GetValueNames() -contains 'Path') { $k.GetValueKind('Path') } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }",
    "$k.SetValue('Path', $v, $kind)",
    `[Console]::Out.Write('${nonce}:written:')`,
    "try {",
    "  Add-Type -Namespace Doan -Name Env -MemberDefinition '[DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern System.IntPtr SendMessageTimeout(System.IntPtr hWnd, uint Msg, System.UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out System.UIntPtr lpdwResult);'",
    "  $r = [System.UIntPtr]::Zero",
    "  [void][Doan.Env]::SendMessageTimeout([System.IntPtr]0xffff, 0x1A, [System.UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$r)",
    `  [Console]::Out.Write('${nonce}:announced')`,
    "} catch { }",
  ].join("\n");
}
export function parseUserPathWrite(stdout: string, nonce: string): { written: boolean; announced: boolean } {
  return { written: stdout.includes(`${nonce}:written:`), announced: stdout.includes(`${nonce}:announced`) };
}

export type PowerShellRun = (script: string) => Promise<{ stdout: string; failed: boolean }>;
function powershell(env: NodeJS.ProcessEnv): PowerShellRun {
  const root = Object.entries(env).find(([key]) => key.toUpperCase() === "SYSTEMROOT")?.[1] ?? "C:\\Windows";
  const exe = win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return script => new Promise(resolve => {
    // -EncodedCommand takes UTF-16LE, so the script needs no quoting; output is ASCII markers and base64.
    const encoded = Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n${script}`, "utf16le").toString("base64");
    execFile(exe, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { windowsHide: true, timeout: 20_000, env }, (error, stdout) => {
      resolve({ stdout: String(stdout), failed: error !== null });
    });
  });
}
// A timed-out or failed process still counts as written once its marker came out: the value is in the registry.
export function powerShellUserPath(env: NodeJS.ProcessEnv = process.env, run: PowerShellRun = powershell(env), nonce = () => randomBytes(16).toString("hex")): UserPathIo {
  return {
    read: async () => {
      const id = nonce(), out = await run(readScript(id)), value = parseUserPathRead(out.stdout, id);
      if (value === null) throw new Error(out.failed ? "the user Path could not be read" : "the user Path read gave no answer");
      return value;
    },
    write: async value => {
      const id = nonce(), out = parseUserPathWrite((await run(writeScript(value, id))).stdout, id);
      if (!out.written) throw new Error("the user Path could not be written");
      return { announced: out.announced };
    },
  };
}
