import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync, readdirSync, statSync, type Stats } from "node:fs";
import { join, dirname, win32 } from "node:path";
import { PLATFORM, type Platform } from "../platform";
import { isOwnedProcess } from "./process";
import { execFile } from "node:child_process";
import { absolutePath, CODEX_ROLLOUT_FLOOR, mergeOccupancy, object, recordedStartMs, registryIdentity, registryRecordVerdict, type RegistryVerdict, storedVersionAtLeast } from "./sessions";

export const CONVERSATION_HISTORY_BYTES = 256 * 1024 * 1024;

export function canonicalDirectory(path: string): string {
  if (!absolutePath(path)) throw new Error("session_unavailable");
  const canonical = realpathSync.native(path);
  if (!statSync(canonical).isDirectory()) throw new Error("session_unavailable");
  return canonical;
}
// Identity checks precede reads/writes; opening a FIFO must never block main.
export function openRegular(path: string, flags = constants.O_RDONLY): number {
  const parent = canonicalDirectory(dirname(path));
  if (parent !== dirname(path)) throw new Error("Linked parent refused");
  const parentBefore = lstatSync(parent);
  const fd = openSync(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const opened = fstatSync(fd), named = lstatSync(path), parentAfter = lstatSync(parent);
    if (!opened.isFile() || !named.isFile() || opened.ino !== named.ino || opened.dev !== named.dev ||
        parentBefore.ino !== parentAfter.ino || parentBefore.dev !== parentAfter.dev || canonicalDirectory(parent) !== parent) throw new Error("File identity changed");
    return fd;
  } catch (error) { closeSync(fd); throw error; }
}
export function readRegular(path: string, limit = 16 * 1024 * 1024): string {
  const fd = openRegular(path);
  try {
    return readDescriptor(fd, limit);
  } finally { closeSync(fd); }
}
export function readDescriptor(fd: number, limit: number, prefixSize?: number): string {
  const actualSize = fstatSync(fd).size, size = prefixSize ?? actualSize;
  if (!Number.isSafeInteger(size) || size < 0 || size > actualSize) throw new Error("Invalid read size");
  if (size > limit) throw new Error("File exceeds limit");
  const bytes = Buffer.alloc(size); let offset = 0;
  while (offset < size) { const count = readSync(fd, bytes, offset, size - offset, offset); if (!count) throw new Error("Incomplete conversation read"); offset += count; }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function processStart(pid: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    execFile("/bin/ps", ["-p", String(pid), "-o", "lstart="], { env: { ...process.env, TZ: "UTC" }, timeout: 2000, maxBuffer: 4096 }, (error, stdout) => {
      if (!error) { const value = stdout.trim(); value ? resolve(value) : reject(new Error("Missing process identity")); }
      else if (error.code === 1 && !stdout.trim()) resolve(null);
      else reject(error);
    });
  });
}
// Windows: one CIM query lists every process's creation time (PoC 2: about 1 s, too slow per pid), as UTF-8 with the
// progress stream off so no CLIXML reaches stderr.
const WINDOWS_STARTS = "$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " +
  "Get-CimInstance Win32_Process | ForEach-Object { if ($_.CreationDate) { 'DOAN_START ' + $_.ProcessId + ' ' + $_.CreationDate.ToUniversalTime().ToString('o') } }";

export function parseProcessStarts(stdout: string): Map<number, string> {
  const starts = new Map<number, string>();
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^DOAN_START ([1-9][0-9]*) (\S+)$/.exec(line.trim());
    if (match && Number.isFinite(Date.parse(match[2]!))) starts.set(Number(match[1]), match[2]!);
  }
  return starts;
}

function runWindowsStarts(): Promise<string> {
  const powershell = win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return new Promise((resolve, reject) => {
    execFile(powershell, ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_STARTS], { windowsHide: true, timeout: 10_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => { if (error) reject(error); else resolve(stdout); });
  });
}

// One query per inspector, made at the first pid asked: an occupancy check lists the records first, so every process a
// listed record names had started by then.
export function windowsStartInspector(run: () => Promise<string> = runWindowsStarts): (pid: number) => Promise<string | null> {
  let table: Promise<Map<number, string>> | undefined;
  // A failure stays "unknown" (the resume is refused), so the log says why.
  return async pid => (await (table ??= run().then(parseProcessStarts, (error: unknown) => {
    console.error("doan: could not read process creation times for the Claude session check", error); throw error;
  }))).get(pid) ?? null;
}

// macOS compares ps's lstart text as written; Windows compares times, since the record's spelling is Claude Code's.
export function sameProcessStart(actual: string, recorded: string, platform: Platform = PLATFORM): boolean {
  if (platform !== "win32") return actual.replace(/\s+/g, " ").trim() === recorded.replace(/\s+/g, " ").trim();
  // A reused pid's process was created after the record was written; the CLI may record a time after its own creation.
  const a = Date.parse(actual), b = recordedStartMs(recorded, platform);
  return Number.isFinite(a) && b !== null && a <= b + 1000;
}

// owned: a pid that is Doan's own running child (Windows only) is live without the creation-time query.
export async function claudeOccupancy(config: string, sessionId: string, inspect = PLATFORM === "win32" ? windowsStartInspector() : processStart,
  owned: (pid: number) => boolean = PLATFORM === "win32" ? isOwnedProcess : () => false): Promise<"free" | "occupied" | "unknown"> {
  let directory: string, listed: Stats, names: string[];
  try {
    directory = join(canonicalDirectory(config), "sessions");
    if (canonicalDirectory(directory) !== directory) return "unknown";
    listed = lstatSync(directory);
    names = readdirSync(directory); if (names.length > 4096) return "unknown";
  } catch { return "unknown"; }
  const verdicts: RegistryVerdict[] = [];
  for (const name of names) verdicts.push(await claudeRecordVerdict(directory, listed, name, sessionId, inspect, owned));
  return mergeOccupancy(verdicts);
}
async function claudeRecordVerdict(directory: string, listed: Stats, name: string, sessionId: string, inspect: typeof processStart, owned: (pid: number) => boolean): Promise<RegistryVerdict> {
  // Claude Code keeps a per-process <pid>.<sha256>.key beside each record; it is not a registry record and is never read.
  if (/^[1-9][0-9]*\.[0-9a-f]{64}\.key$/.test(name)) return "skip";
  // An unknown name may be a new record format that holds the target, so it is not skipped.
  if (!/^[1-9][0-9]*\.json$/.test(name)) return "unknown";
  const path = join(directory, name);
  try {
    let text: string;
    // Claude Code deletes its record when the process ends, so a record ENOENT is an ended process, but only while the
    // listed sessions directory is unchanged (same dev/ino); otherwise the record is unreadable.
    try { text = readRegular(path, 65536); }
    catch (error) {
      if (!object(error) || error.code !== "ENOENT" || error.path !== path) throw error;
      const now = lstatSync(directory);
      if (!now.isDirectory() || now.dev !== listed.dev || now.ino !== listed.ino) return "unknown";
      return "skip";
    }
    const raw: unknown = JSON.parse(text);
    const identity = registryIdentity(name, raw); if (!identity) return "unknown";
    if (!identity.host) return registryRecordVerdict(raw, sessionId, "foreign");
    if (owned(identity.pid)) return registryRecordVerdict(raw, sessionId, "live");
    const actual = await inspect(identity.pid);
    // Without procStart a reused pid cannot be told apart: a live one is judged by its sessionId, which only refuses the
    // resume of the session it names.
    const live = actual !== null && (identity.procStart === undefined || sameProcessStart(actual, identity.procStart));
    return registryRecordVerdict(raw, sessionId, live ? "live" : "dead");
  } catch { return "unknown"; }
}

// The rollout's first line must end within this. Codex writes its whole base instructions into that line (tens of
// KiB), so the bound leaves room for them to grow many times over.
export const CODEX_HEADER_BYTES = 1024 * 1024;
// The rollout header's cli_version is the version that created the session and a resume never rewrites it, so it is
// checked against a fixed floor, never against the installed version.
export function codexSessionExists(config: string, id: string, cwd: string): boolean {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) return false;
  try {
    const matches: string[] = []; let remaining = 65536;
    const visit = (directory: string, depth: number): void => {
      if (canonicalDirectory(directory) !== directory) throw new Error("Linked session directory");
      const names = readdirSync(directory);
      remaining -= names.length; if (remaining < 0) throw new Error("Session scan limit");
      for (const name of names) {
        if (depth < 3) {
          if ((depth === 0 ? /^\d{4}$/ : /^\d{2}$/).test(name)) visit(join(directory, name), depth + 1);
        } else if (name.startsWith("rollout-") && name.endsWith(`-${id}.jsonl`)) matches.push(join(directory, name));
      }
    };
    visit(join(config, "sessions"), 0);
    const path = matches.length === 1 ? matches[0] : undefined; if (!path) return false;
    const fd = openRegular(path);
    try {
      const bytes = Buffer.alloc(CODEX_HEADER_BYTES); const count = readSync(fd, bytes, 0, bytes.length, 0);
      const end = bytes.subarray(0, count).indexOf(10); if (end < 0) return false;
      const raw: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, end)));
      return object(raw) && raw.type === "session_meta" && object(raw.payload) && raw.payload.id === id &&
        typeof raw.payload.cwd === "string" && canonicalDirectory(raw.payload.cwd) === cwd &&
        storedVersionAtLeast(raw.payload.cli_version, CODEX_ROLLOUT_FLOOR);
    } finally { closeSync(fd); }
  } catch { return false; }
}

// The asked client uuids a Claude transcript holds, in asked order. The CLI writes a uuid when it takes the message off
// its queue (a user line's uuid, or a folded steer's queued_command source_uuid), so an unread message is not found.
export function readInTranscript(appended: string, uuids: readonly string[]): string[] {
  const found = new Set<string>();
  for (const line of appended.split("\n")) {
    if (!line) continue;
    let record: unknown; try { record = JSON.parse(line); } catch { continue; }
    if (!object(record)) continue;
    if (record.type === "user" && typeof record.uuid === "string") found.add(record.uuid);
    if (record.type === "attachment" && object(record.attachment) && record.attachment.type === "queued_command" && typeof record.attachment.source_uuid === "string") found.add(record.attachment.source_uuid);
  }
  return uuids.filter((uuid, index) => found.has(uuid) && uuids.indexOf(uuid) === index);
}
// The first <project>/<id>.jsonl under the profile's projects/ that `held` accepts; null when none. A plain file (.DS_Store)
// or a name gone since the listing is no project; a link fails the whole lookup.
export function claudeProjectFind(config: string, id: string, held: (path: string) => boolean): string | null {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return null;
  try {
    const base = join(config, "projects"), names = readdirSync(base); if (names.length > 4096) return null;
    for (const name of names) {
      const dir = join(base, name); let entry: Stats;
      try { entry = lstatSync(dir); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (canonicalDirectory(dir) !== dir) return null;
      const path = join(dir, `${id}.jsonl`);
      if (held(path)) return path;
    }
  } catch { return null; }
  return null;
}
// The session's transcript under any project directory of the profile, as claudeSessionExists finds it; null when none.
export function claudeTranscript(config: string, id: string): string | null {
  return claudeProjectFind(config, id, path => { try { return lstatSync(path).isFile(); } catch { return false; } });
}
// The cwds a Claude session transcript's own lines name (each user, assistant and system line carries its sessionId and
// cwd); broken lines and other sessions' lines are skipped.
export function transcriptCwds(text: string, sessionId: string): string[] {
  const cwds: string[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    let record: unknown; try { record = JSON.parse(line); } catch { continue; }
    if (object(record) && record.sessionId === sessionId && typeof record.cwd === "string") cwds.push(record.cwd);
  }
  return cwds;
}
// The session a person's /clear moved a conversation to, proved by its own transcript in the current session's project
// folder naming only the conversation's cwd. Read whole and small: a new session's file holds only its /clear lines yet.
const CLEARED_TRANSCRIPT_BYTES = 8 * 1024 * 1024;
export function claudeClearedSession(config: string, previous: string, next: string, cwd: string): boolean {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(next) || next.startsWith("-")) return false;
  const held = claudeTranscript(config, previous); if (!held) return false;
  try {
    const cwds = transcriptCwds(readRegular(join(dirname(held), `${next}.jsonl`), CLEARED_TRANSCRIPT_BYTES), next);
    return cwds.length > 0 && cwds.every(named => canonicalDirectory(named) === cwd);
  } catch { return false; }
}
// The transcript's size now, 0 when it does not exist yet (a new session writes it with its first turn).
export function transcriptSize(config: string, id: string): number {
  const path = claudeTranscript(config, id); if (!path) return 0;
  try { return lstatSync(path).size; } catch { return 0; }
}
const TRANSCRIPT_READ_BYTES = 64 * 1024 * 1024;
// The bytes written after from, or from the start when the file is shorter now (rewritten). A turn's own lines are what
// is looked for, so only the last TRANSCRIPT_READ_BYTES are read; a line cut by that is skipped by readInTranscript.
export function readTranscriptFrom(config: string, id: string, from: number): string | null {
  const path = claudeTranscript(config, id); if (!path) return null;
  try {
    const fd = openRegular(path);
    try {
      const size = fstatSync(fd).size;
      let start = from >= 0 && from <= size ? from : 0;
      start = Math.max(start, size - TRANSCRIPT_READ_BYTES);
      const bytes = Buffer.alloc(size - start); let offset = 0;
      while (offset < bytes.length) { const count = readSync(fd, bytes, offset, bytes.length - offset, start + offset); if (!count) break; offset += count; }
      return new TextDecoder("utf-8").decode(bytes.subarray(0, offset));
    } finally { closeSync(fd); }
  } catch { return null; }
}
