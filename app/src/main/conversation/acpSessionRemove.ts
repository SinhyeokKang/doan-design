import { lstat, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { canonicalDirectory } from "./io";

// A provider session id Doan accepts as one path segment inside the sessions directory.
export const ACP_SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
// Removes the one session folder <profileDir>/<sessions>/[<workspace folder>/]<id> (acpSessionExists's layout). The
// sessions directory must be canonical (no link on the way), and a link at the id or workspace level is never followed
// or removed. Resolves whether a folder was removed; rejects on a filesystem error.
export async function removeAcpSession(profileDir: string, sessions: string, id: string): Promise<boolean> {
  if (!ACP_SESSION_ID.test(id)) return false;
  const dir = join(profileDir, sessions);
  try { if (canonicalDirectory(dir) !== dir) return false; } catch { return false; }
  const candidates = [join(dir, id), ...(await readdir(dir, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => join(dir, entry.name, id))];
  for (const path of candidates) {
    const stat = await lstat(path).catch(() => null);
    if (!stat?.isDirectory()) continue;
    await rm(path, { recursive: true });
    return true;
  }
  return false;
}
