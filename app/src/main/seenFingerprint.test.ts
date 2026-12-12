import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { PROMPT_MS, withFifo } from "./fifo.fixture";
import { DOC_MAX_BYTES } from "./serve/docPage";
import { createFingerprints, docFingerprintOf, fingerprintOf, rawHashOf } from "./seenFingerprint";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-seen-fingerprint-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("a regular canvas fingerprints its bytes", async () => {
  writeFileSync(join(tmp, "a.html"), "<!doctype html>");
  expect(await createFingerprints().of(tmp, "a.html")).toEqual({ fingerprint: fingerprintOf(Buffer.from("<!doctype html>"), "a.html"), raw: rawHashOf(Buffer.from("<!doctype html>")) });
});

// A listed canvas replaced by a FIFO would otherwise hold a libuv thread in open(2) until a writer appears.
test("a FIFO canvas has no fingerprint and does not block", async () => {
  const read = await withFifo(join(tmp, "pipe.html"), () => createFingerprints().of(tmp, "pipe.html"));
  expect(read.value).toBeNull();
  expect(read.ms).toBeLessThan(PROMPT_MS);
});

const fp = (text: string, path: string) => fingerprintOf(Buffer.from(text, "utf8"), path);
// One canvas as written at `.doan/canvases/a.html`, its links written with `up` for each level above it.
const canvas = (up: string) => [
  `<!doctype html><link rel="stylesheet" href="${up}assets/tokens.css"><link rel=icon href=${up}assets/i.png>`,
  `<style>@font-face{src:url(${up}assets/f.woff2)} .h{background:url( '${up}assets/h.png' )} .k{mask:URL("${up}assets/k.svg")}</style>`,
  `<img src='${up}assets/a.png' srcset="${up}assets/a.png 1x, ${up}assets/a@2x.png 2x" alt="한글">`,
  `<div style="background-image:url(${up}assets/bg.png)"></div><a href="${up}b.html?x=1#top">b</a><script src="${up}lib/x.js"></script>`,
].join("\n");

test("a canvas moved one folder deeper with its relative links recalculated keeps its fingerprint", () => {
  expect(fp(canvas("../"), ".doan/canvases/G/a.html")).toBe(fp(canvas(""), ".doan/canvases/a.html"));
  expect(fp(canvas("../../"), ".doan/canvases/G/H/a.html")).toBe(fp(canvas(""), ".doan/canvases/a.html"));
  // The same move from the root's top level, where the links climb nothing.
  expect(fp(canvas("../"), "G/a.html")).toBe(fp(canvas(""), "a.html"));
});

test("a move whose links were not recalculated, or a link to another target, changes the fingerprint", () => {
  expect(fp(canvas(""), ".doan/canvases/G/a.html")).not.toBe(fp(canvas(""), ".doan/canvases/a.html"));
  expect(fp(`<link href="../a.css">`, "x/a.html")).not.toBe(fp(`<link href="../b.css">`, "x/a.html"));
  expect(fp(`<a href="b.html?x=1">`, "x/a.html")).not.toBe(fp(`<a href="b.html?x=2">`, "x/a.html"));
  expect(fp(`<a href="b.html#one">`, "x/a.html")).not.toBe(fp(`<a href="b.html#two">`, "x/a.html"));
});

test("absolute, root-relative, data, fragment and scheme URLs are left as they are", () => {
  const kept = [
    `<link href="https://cdn.example/a.css"><link href="//cdn.example/b.css"><img src="data:image/png;base64,AAAA">`,
    `<a href="#frame-2"><a href="mailto:x@example.com"><a href="/abs/c.html"><style>.a{background:url(http://h/x.png)}</style>`,
  ].join("");
  // Resolved against the canvas's folder, any of them would read differently one folder deeper.
  expect(fp(kept, "x/y/a.html")).toBe(fp(kept, "x/a.html"));
});

test("content other than a link still changes the fingerprint, byte for byte", () => {
  expect(fp(canvas(""), ".doan/canvases/a.html")).not.toBe(fp(canvas("").replace("한글", "영문"), ".doan/canvases/a.html"));
  expect(fp(`<p>a</p>`, "a.html")).not.toBe(fp(`<p>a</p>\n`, "a.html"));
  // Bytes that are not UTF-8 are compared as they are.
  expect(fingerprintOf(Buffer.from([0x3c, 0xff, 0x3e]), "a.html")).not.toBe(fingerprintOf(Buffer.from([0x3c, 0xfe, 0x3e]), "a.html"));
});

test("the fingerprints of a file carry its resolved fingerprint and the hash of its raw bytes", async () => {
  mkdirSync(join(tmp, "G"), { recursive: true });
  writeFileSync(join(tmp, "G/m.html"), canvas("../"));
  expect(await createFingerprints().of(tmp, "G/m.html")).toEqual({ fingerprint: fp(canvas(""), "m.html"), raw: rawHashOf(Buffer.from(canvas("../"))) });
  expect(rawHashOf(Buffer.from("<!doctype html>"))).toBe(`sha256:${createHash("sha256").update("<!doctype html>").digest("hex")}`);
});

// Canvas content is untrusted and fingerprinted on main, so no crafted link may take quadratic time.
test("long whitespace runs or many unclosed links fingerprint in linear time", () => {
  const run = " ".repeat(60_000);
  const many = (piece: string) => piece.repeat(240_000 / piece.length);
  for (const text of [
    `<a href="a${run}b">`, `<a href="${run}">`, `<a href${run}>`, `<style>.a{background:url(${run}x</style>`, `<style>.a{background:url(${run}"x")}</style>`,
    many("url("), many(" href=\""), many(" srcset=\",") + "\"", many(" src=a"),
  ]) {
    const started = performance.now();
    fp(text, "x/a.html");
    expect(performance.now() - started).toBeLessThan(500);
  }
});

// A document's fingerprint is the hash of its bytes as main reads them, within the size the panel shows.
test("a document fingerprints its bytes; a file over the size limit, a folder or a FIFO has none", async () => {
  writeFileSync(join(tmp, "a.md"), "# A\n");
  writeFileSync(join(tmp, "big.md"), Buffer.alloc(DOC_MAX_BYTES + 1, 0x61));
  writeFileSync(join(tmp, "edge.md"), Buffer.alloc(DOC_MAX_BYTES, 0x61));
  mkdirSync(join(tmp, "dir.md"), { recursive: true });
  const fingerprints = createFingerprints();
  expect(await fingerprints.ofDoc(join(tmp, "a.md"))).toBe(`sha256:${createHash("sha256").update("# A\n").digest("hex")}`);
  expect(docFingerprintOf(Buffer.from("# A\n"))).toBe(await fingerprints.ofDoc(join(tmp, "a.md")));
  expect(await fingerprints.ofDoc(join(tmp, "edge.md"))).not.toBeNull();
  expect(await fingerprints.ofDoc(join(tmp, "big.md"))).toBeNull();
  expect(await fingerprints.ofDoc(join(tmp, "dir.md"))).toBeNull();
  expect(await fingerprints.ofDoc(join(tmp, "gone.md"))).toBeNull();
  const read = await withFifo(join(tmp, "pipe.md"), () => fingerprints.ofDoc(join(tmp, "pipe.md")));
  expect(read.value).toBeNull();
  expect(read.ms).toBeLessThan(PROMPT_MS);
});
