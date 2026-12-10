import { win32 } from "node:path";

// Pure Windows path rules, tested on macOS. Inputs are Windows paths whatever the host is.

export interface RegistryValue { value: string; expand: boolean }

function envValue(env: Record<string, string | undefined>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) if (key.toLowerCase() === lower && value !== undefined) return value;
  return undefined;
}

function expand(value: string, env: Record<string, string | undefined>): string {
  return value.replace(/%([^%;]+)%/g, (whole, name: string) => envValue(env, name) ?? whole);
}

const entryKey = (entry: string) => entry.replace(/\\+$/, "").toLowerCase();

// A fresh process gets the machine Path, then the user's (HKLM, HKCU); entries only this process's Path has come after,
// so a CLI installed after the app started is still found.
export function mergeWindowsPath(env: Record<string, string | undefined>, hkcu: RegistryValue | null, hklm: RegistryValue | null): string {
  const parts = [hklm, hkcu].flatMap(reg => reg === null ? [] : [reg.expand ? expand(reg.value, env) : reg.value]);
  parts.push(envValue(env, "Path") ?? "");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of parts.join(";").split(";")) {
    const entry = raw.trim().replace(/^"(.*)"$/, "$1");
    if (!entry || entry.includes("\0") || seen.has(entryKey(entry))) continue;
    seen.add(entryKey(entry));
    out.push(entry);
  }
  return out.join(";");
}

// .exe first: a native install beside an npm shim in the same folder wins.
const RUNNABLE = [".exe", ".cmd", ".bat"];
const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";

export function pathextCandidates(name: string, pathext: string | undefined): string[] {
  if (!name || /[\\/\0]/.test(name)) return [];
  if (RUNNABLE.includes(win32.extname(name).toLowerCase())) return [name];
  const listed = new Set((pathext || DEFAULT_PATHEXT).split(";").map(ext => ext.trim().toLowerCase()));
  return RUNNABLE.filter(ext => listed.has(ext)).map(ext => `${name}${ext}`);
}

export interface CmdShim { kind: "node" | "exe"; target: string }

// npm's cmd-shim (`%dp0%` in npm 7+, `%~dp0` before): the last quoted path before `%*`, relative to the shim's folder.
// Node cannot spawn a .cmd without a shell (CVE-2024-27980), so the target is run directly instead.
export function resolveCmdShim(cmdPath: string, text: string): CmdShim | null {
  const line = text.split(/\r?\n/).reverse().find(entry => entry.includes("%*"));
  const match = line && /(?:("%_prog%"|"%~?dp0%?\\node\.exe"|\bnode)\s+)?"%(?:dp0%|~dp0)\\([^"]+)"\s+%\*/i.exec(line);
  if (!match) return null;
  const target = win32.resolve(win32.dirname(cmdPath), match[2]!);
  const program = match[1]?.toLowerCase();
  if (program === undefined) return win32.extname(target).toLowerCase() === ".exe" ? { kind: "exe", target } : null;
  // `%_prog%` is node only when the shim chose node for it.
  if (program === "\"%_prog%\"" && !/SET "_prog=node"/i.test(text)) return null;
  return { kind: "node", target };
}

// cross-spawn 7.1.2's batch-file escaping (lib/util/escape.js, after BatBadBut): every part is double-quoted, which
// keeps metacharacters literal in both cmd.exe parses (the line and the batch file's %*); `%` is broken with the
// empty `%cd:~,%` so no variable expands. Line breaks cannot be escaped at all.
export function cmdQuote(args: readonly string[]): string | null {
  if (args.some(arg => /[\r\n]/.test(arg))) return null;
  return args.map((arg, i) => (i === 0 ? `"${arg}"` : quoteArgument(arg)).replace(/%/g, "%%cd:~,%")).join(" ");
}

function quoteArgument(arg: string): string {
  let quoted = "\"", backslashes = 0;
  for (const char of arg) {
    if (char === "\\") { backslashes++; continue; }
    quoted += char === "\"" ? `${"\\".repeat(backslashes * 2)}""` : `${"\\".repeat(backslashes)}${char}`;
    backslashes = 0;
  }
  return `${quoted}${"\\".repeat(backslashes * 2)}"`;
}

export interface WindowsLaunchDeps { read(path: string): string | null; exists(path: string): boolean; node: string | null; comspec: string }
export interface WindowsLaunch { command: string; args: string[]; verbatim: boolean }

// `verbatim`: pass as spawn's windowsVerbatimArguments, since the cmd.exe line is already quoted.
export function windowsLaunch(command: string, args: readonly string[], deps: WindowsLaunchDeps): WindowsLaunch | null {
  if (![".cmd", ".bat"].includes(win32.extname(command).toLowerCase())) return { command, args: [...args], verbatim: false };
  const shim = resolveCmdShim(command, deps.read(command) ?? "");
  if (shim?.kind === "exe") return { command: shim.target, args: [...args], verbatim: false };
  const local = win32.join(win32.dirname(command), "node.exe");
  const node = deps.exists(local) ? local : deps.node;
  if (shim && node) return { command: node, args: [shim.target, ...args], verbatim: false };
  const line = cmdQuote([command, ...args]);
  return line === null ? null : { command: deps.comspec, args: ["/d", "/e:on", "/v:off", "/s", "/c", `"${line}"`], verbatim: true };
}

const DRIVE_ABSOLUTE = /^[A-Za-z]:[\\/]/;

// Drive letter and ASCII case are ignored, as NTFS does by default; the answer uses `/` like every rel the app keeps.
export function windowsPathInside(root: string, target: string): string | null {
  if (!DRIVE_ABSOLUTE.test(root) || !DRIVE_ABSOLUTE.test(target)) return null;
  const rel = win32.relative(win32.resolve(root), win32.resolve(target));
  if (rel === "") return "";
  if (rel === ".." || rel.startsWith("..\\") || win32.isAbsolute(rel)) return null;
  return rel.replace(/\\/g, "/");
}
