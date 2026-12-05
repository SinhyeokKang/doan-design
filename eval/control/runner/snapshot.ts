import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SNAPSHOT_FILES } from "./config.ts";

export interface SnapshotManifest { files: Record<string, string | null> }
export interface RestoreResult { ok: boolean; mismatches: string[] }

const MANIFEST = "manifest.json";

async function digest(path: string): Promise<string | null> {
  try { return createHash("sha256").update(await readFile(path)).digest("hex"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}

// Written beside the target and renamed in, so a snapshot that exists is a whole one: a crash mid-copy leaves none.
export async function takeSnapshot(profile: string, snapshot: string): Promise<SnapshotManifest> {
  const partial = `${snapshot}.partial`;
  await rm(partial, { recursive: true, force: true });
  await mkdir(partial, { recursive: true });
  const files: SnapshotManifest["files"] = {};
  for (const name of SNAPSHOT_FILES) {
    files[name] = await digest(join(profile, name));
    if (files[name] !== null) await copyFile(join(profile, name), join(partial, name));
  }
  await writeFile(join(partial, MANIFEST), JSON.stringify({ files }, null, 1));
  try { await mkdir(snapshot); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") { await rm(partial, { recursive: true, force: true }); throw new Error(`leftover snapshot at ${snapshot}: restore it before a new run`); }
    throw error;
  }
  await rm(snapshot, { recursive: true });
  await rename(partial, snapshot);
  return { files };
}

// Puts every listed file back (or removes one that did not exist), checks the digests, and removes the snapshot only
// when every digest matches; a mismatch keeps it for the next preflight.
export async function restoreSnapshot(profile: string, snapshot: string): Promise<RestoreResult> {
  const { files } = JSON.parse(await readFile(join(snapshot, MANIFEST), "utf8")) as SnapshotManifest;
  for (const [name, sha] of Object.entries(files)) {
    if (sha === null) await unlink(join(profile, name)).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    else await copyFile(join(snapshot, name), join(profile, name));
  }
  const mismatches: string[] = [];
  for (const [name, sha] of Object.entries(files)) if (await digest(join(profile, name)) !== sha) mismatches.push(name);
  if (mismatches.length === 0) await rm(snapshot, { recursive: true });
  return { ok: mismatches.length === 0, mismatches };
}
