import { crc32 } from "node:zlib";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ThumbnailFile } from "../checks.ts";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// A PNG that decodes: the signature, an IHDR with a size, chunks whose CRCs match, and IEND as the last chunk.
export function isPng(bytes: Buffer): boolean {
  if (bytes.length < SIGNATURE.length + 12 || !bytes.subarray(0, SIGNATURE.length).equals(SIGNATURE)) return false;
  let at = SIGNATURE.length;
  let first = true;
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const end = at + 12 + length;
    if (end > bytes.length) return false;
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (crc32(bytes.subarray(at + 4, at + 8 + length)) !== bytes.readUInt32BE(at + 8 + length)) return false;
    if (first) {
      if (type !== "IHDR" || length !== 13 || bytes.readUInt32BE(at + 8) === 0 || bytes.readUInt32BE(at + 12) === 0) return false;
      first = false;
    }
    if (type === "IEND") return end === bytes.length;
    at = end;
  }
  return false;
}

export const classifyThumbnail = (bytes: Buffer | null): ThumbnailFile => bytes === null ? "missing" : isPng(bytes) ? "png" : "not_png";

// The seed's `.doan/thumbnail.png` after the run (the seed is reset before each run, so a file here is this run's). An
// accepted control request is applied after its turn, so a missing file is awaited for up to waitMs; waitedMs is how long
// the file was missing, kept in the run's evidence.
export async function readThumbnail(seed: string, waitMs: number): Promise<{ thumbnail: ThumbnailFile; waitedMs: number }> {
  const startedAt = Date.now();
  const deadline = startedAt + waitMs;
  for (;;) {
    let bytes: Buffer | null = null;
    try { bytes = await readFile(join(seed, ".doan/thumbnail.png")); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (bytes !== null || Date.now() >= deadline) return { thumbnail: classifyThumbnail(bytes), waitedMs: Date.now() - startedAt };
    await new Promise(r => setTimeout(r, 250));
  }
}
