import { createHash } from "node:crypto";
import { lstatSync, opendirSync, readlinkSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { readRegularFileNoFollowSync } from "../../app/src/main/regularFile.ts";

function snapshot(root: string): Map<string, string> {
  const entries = new Map<string, string>();
  let remaining = 16 << 20;

  function visit(relative: string) {
    const path = join(root, relative);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) return;
    if (entries.size >= 1024) throw new Error("Source snapshot has too many entries");
    if (info.isSymbolicLink()) {
      entries.set(relative, `link:${readlinkSync(path)}`);
      return;
    }
    if (realpathSync(path) !== path) throw new Error("Source snapshot path traverses a symlink");
    if (info.isFile()) {
      const bytes = readRegularFileNoFollowSync(path, remaining);
      remaining -= bytes.length;
      const hash = createHash("sha256").update(bytes).digest("hex");
      entries.set(relative, `${info.mode}:${hash}`);
      return;
    }
    entries.set(relative, String(info.mode));
    if (!info.isDirectory()) return;
    const dir = opendirSync(path);
    try {
      for (let entry = dir.readSync(); entry; entry = dir.readSync()) visit(join(relative, entry.name));
    } finally {
      dir.closeSync();
    }
  }
  visit(".");
  return entries;
}

// Source settings may have changed during the turn. Inspect disk directly without running Git on the source.
export function trackSourceChanges(root: string): () => string[] {
  const before = snapshot(root);
  return () => {
    const after = snapshot(root);
    const paths = new Set([...before.keys(), ...after.keys()]);
    return [...paths].filter(path => before.get(path) !== after.get(path)).sort();
  };
}
