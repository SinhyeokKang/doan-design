import { execFile } from "node:child_process";
import { win32 } from "node:path";
import { windowsPathInside } from "../windowsPath";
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
// A link is Doan's only when it points inside the install folder (Doan only ever makes junctions there).
export function isDoanJunction(observation: { kind: string; value?: string | null }, installDir: string): boolean {
  return observation.kind === "symlink" && typeof observation.value === "string" && windowsPathInside(installDir, observation.value) !== null;
}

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
// The line About gives when Doan could not write the user Path itself: the same append, keeping the value's kind.
export function userPathCommand(dir: string): string {
  return `$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment'); $p = $k.GetValue('Path', '', 'DoNotExpandEnvironmentNames'); $k.SetValue('Path', ((@($p.TrimEnd(';'), ${psString(dir)}) -ne '') -join ';'), 'ExpandString')`;
}

// Reads and writes HKCU\Environment\Path through PowerShell, never [Environment]::SetEnvironmentVariable (it turns
// REG_EXPAND_SZ into REG_SZ) or setx (1024 characters). Values cross as base64 UTF-8, so no code page touches them.
export interface UserPathIo { read(): Promise<string>; write(value: string): Promise<void> }
const READ_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')",
  "$p = if ($k) { $k.GetValue('Path', '', 'DoNotExpandEnvironmentNames') } else { '' }",
  "[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$p)))",
].join("\n");
export function writeScript(value: string): string {
  const encoded = Buffer.from(value, "utf8").toString("base64");
  return [
    "$ErrorActionPreference = 'Stop'",
    `$v = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))`,
    "$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')",
    // A value that exists keeps its kind; a new one is REG_EXPAND_SZ, as Windows makes it.
    "$kind = if ($k.GetValueNames() -contains 'Path') { $k.GetValueKind('Path') } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }",
    "$k.SetValue('Path', $v, $kind)",
    "Add-Type -Namespace Doan -Name Env -MemberDefinition '[DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern System.IntPtr SendMessageTimeout(System.IntPtr hWnd, uint Msg, System.UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out System.UIntPtr lpdwResult);'",
    "$r = [System.UIntPtr]::Zero",
    "[void][Doan.Env]::SendMessageTimeout([System.IntPtr]0xffff, 0x1A, [System.UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$r)",
  ].join("\n");
}

function powershell(script: string, env: NodeJS.ProcessEnv): Promise<string> {
  const root = Object.entries(env).find(([key]) => key.toUpperCase() === "SYSTEMROOT")?.[1] ?? "C:\\Windows";
  const exe = win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  // -EncodedCommand takes UTF-16LE, so the script needs no quoting; output is ASCII base64 or nothing.
  const encoded = Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n${script}`, "utf16le").toString("base64");
  return new Promise((resolve, reject) => {
    execFile(exe, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { windowsHide: true, timeout: 20_000, env }, (error, stdout) => {
      if (error) reject(error); else resolve(String(stdout));
    });
  });
}
export function powerShellUserPath(env: NodeJS.ProcessEnv = process.env): UserPathIo {
  return {
    read: async () => Buffer.from((await powershell(READ_SCRIPT, env)).trim(), "base64").toString("utf8"),
    write: async value => { await powershell(writeScript(value), env); },
  };
}
