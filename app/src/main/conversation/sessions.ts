import { hostname } from "node:os";
import { insidePath, isAbsolutePath, PLATFORM, type Platform } from "../platform";
import { MINIMUM_VERSIONS } from "./minimumVersions";
import { sameCanvas } from "../../formats/canvasPath";

export { MINIMUM_VERSIONS };

export type VersionedProvider = keyof typeof MINIMUM_VERSIONS;
// Stored sessions keep the version that wrote them. A floor follows a lowered minimum but never rises with one: raising
// it would abandon the sessions the older versions made.
export const CODEX_ROLLOUT_FLOOR = "0.158.0";
export const CLAUDE_REGISTRY_FLOOR = "2.1.284";
const CLI_VERSION = /(\d+)\.(\d+)\.(\d+)((?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)/;
const STORED_VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
// Numeric per part, so 0.99.0 < 0.158.0; suffixes never take part.
function atLeast(match: RegExpExecArray, minimum: string): boolean {
  const floor = minimum.split(".").map(Number);
  for (let i = 0; i < 3; i++) { const part = Number(match[i + 1]); if (part !== floor[i]) return part > floor[i]!; }
  return true;
}
// The first x.y.z of --version output is the compared core; the installed version also keeps any SemVer suffix.
export function parseCliVersion(output: string): { core: string; installed: string } | null {
  const match = CLI_VERSION.exec(output); if (!match) return null;
  const core = `${match[1]}.${match[2]}.${match[3]}`;
  return { core, installed: core + match[4] };
}
export function versionStatus(provider: VersionedProvider, output: string): "supported" | "unsupported" | "unknown" {
  const match = CLI_VERSION.exec(output);
  return !match ? "unknown" : atLeast(match, MINIMUM_VERSIONS[provider]) ? "supported" : "unsupported";
}
// A stored field is a whole version string, not output to search.
export function storedVersionAtLeast(value: unknown, floor: string): boolean {
  const match = typeof value === "string" ? STORED_VERSION.exec(value) : null;
  return !!match && atLeast(match, floor);
}
export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
// A Claude registry record (<config>/sessions/<pid>.json) names the session one Claude process uses. Liveness is read
// first, so a crashed process's leftovers never hide a resume; only a record that may hold the target blocks.
export type RegistryVerdict = "skip" | "occupied" | "unknown";
// procStart: the process's start as ps prints it, which tells a reused pid apart. Without it the pid alone says whether
// the process is there (io.ts claudeRecordVerdict).
export interface RegistryIdentity { pid: number; procStart?: string; host: boolean }
// null when liveness cannot be asked. Claude Code writes pidDomain "darwin" on macOS and "win32:<lowercase hostname>" on
// Windows (2.1.341), so any other value is a process this host cannot see. A procStart that is there but unreadable also
// gives null, never a pid-only check: the shape is unknown.
// pidDomain names the OS whose pids the record holds; a record from another may be alive.
export function registryIdentity(name: string, raw: unknown, platform: Platform = PLATFORM, host: string = hostname()): RegistryIdentity | null {
  if (!object(raw) || typeof raw.pid !== "number" || !Number.isSafeInteger(raw.pid) || raw.pid !== Number(name.slice(0, -5))) return null;
  if (raw.procStart !== undefined && (typeof raw.procStart !== "string" || recordedStartMs(raw.procStart, platform) === null)) return null;
  if (raw.pidDomain !== undefined && typeof raw.pidDomain !== "string") return null;
  const domain = raw.pidDomain?.toLowerCase();
  return { pid: raw.pid, ...(typeof raw.procStart === "string" ? { procStart: raw.procStart } : {}),
    host: domain === undefined || domain === platform || domain === `${platform}:${host.toLowerCase()}` };
}
// FILETIME epoch (1601-01-01) to Unix epoch, in ms.
const FILETIME_UNIX_MS = 11_644_473_600_000n;
// A recorded procStart as ms since the Unix epoch: a date string, or on Windows a FILETIME (100 ns ticks since 1601,
// written as a digit string, as Claude Code does there). Elsewhere only Date.parse reads it, as before. null when unreadable.
export function recordedStartMs(value: string, platform: Platform = PLATFORM): number | null {
  if (platform === "win32" && /^[0-9]+$/.test(value)) {
    if (!/^[1-9][0-9]{0,19}$/.test(value)) return null;
    const ms = Number(BigInt(value) / 10_000n - FILETIME_UNIX_MS);
    return Number.isSafeInteger(ms) && ms > 0 ? ms : null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}
// A live record is judged by its sessionId alone, whatever its kind; one below the floor or in another shape gives no
// reason to trust that sessionId, so it may hold the target. A record from another PID domain may be alive.
export function registryRecordVerdict(raw: unknown, target: string, liveness: "live" | "dead" | "foreign"): RegistryVerdict {
  if (liveness === "dead") return "skip";
  const intact = object(raw) && typeof raw.sessionId === "string" && !!raw.sessionId && typeof raw.cwd === "string" && absolutePath(raw.cwd) &&
    storedVersionAtLeast(raw.version, CLAUDE_REGISTRY_FLOOR) && typeof raw.kind === "string";
  if (!intact) return "unknown";
  if (raw.sessionId !== target) return "skip";
  return liveness === "live" ? "occupied" : "unknown";
}
// Every record is read: "in use" is the more accurate refusal when one holds the target, and both refuse the resume.
export function mergeOccupancy(verdicts: Iterable<RegistryVerdict>): "free" | "occupied" | "unknown" {
  let unknown = false;
  for (const verdict of verdicts) { if (verdict === "occupied") return "occupied"; if (verdict === "unknown") unknown = true; }
  return unknown ? "unknown" : "free";
}
export { sameCanvas };
export function absolutePath(value: string | null): value is string {
  return value !== null && isAbsolutePath(value);
}
export function insideRoot(root: string, path: string): boolean {
  return insidePath(root, path) !== null;
}
