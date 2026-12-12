import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { classifyThumbnail, isPng, readThumbnail } from "./end-state.ts";

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

// A 1x1 RGB PNG.
function png(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.from([0, 0, 0, 255]))), chunk("IEND", Buffer.alloc(0))]);
}

test("a whole PNG decodes; a truncated, corrupted or renamed file does not", () => {
  const good = png();
  assert.equal(isPng(good), true);
  assert.equal(isPng(good.subarray(0, good.length - 5)), false);
  const corrupt = Buffer.from(good);
  corrupt[corrupt.length - 20] = ~corrupt[corrupt.length - 20]!;
  assert.equal(isPng(corrupt), false);
  assert.equal(isPng(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")), false);
  assert.equal(isPng(Buffer.alloc(0)), false);
});

test("the thumbnail file is missing, not a PNG, or a PNG", () => {
  assert.equal(classifyThumbnail(null), "missing");
  assert.equal(classifyThumbnail(Buffer.from("not an image")), "not_png");
  assert.equal(classifyThumbnail(png()), "png");
});

test("readThumbnail reads the seed's .doan/thumbnail.png and waits for one that is not there yet", async () => {
  const seed = mkdtempSync(join(tmpdir(), "doan-control-end-state-"));
  try {
    assert.equal((await readThumbnail(seed, 0)).thumbnail, "missing");
    mkdirSync(join(seed, ".doan"));
    const late = setTimeout(() => writeFileSync(join(seed, ".doan/thumbnail.png"), png()), 300);
    const waited = await readThumbnail(seed, 3_000);
    assert.equal(waited.thumbnail, "png");
    assert.ok(waited.waitedMs >= 250 && waited.waitedMs < 3_000);
    clearTimeout(late);
    writeFileSync(join(seed, ".doan/thumbnail.png"), "junk");
    assert.equal((await readThumbnail(seed, 0)).thumbnail, "not_png");
  } finally { rmSync(seed, { recursive: true, force: true }); }
});
