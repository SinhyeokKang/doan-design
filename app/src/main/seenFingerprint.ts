import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join, posix } from "node:path";
import { DOC_MAX_BYTES } from "./serve/docPage";

const sha256 = (bytes: Uint8Array): string => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

// The hash of the raw bytes, what an older Doan recorded as shown; kept only to convert those records.
export const rawHashOf = sha256;

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const SPACE = /[ \t\n\f\r]/;
// HTML whitespace around a value, split by loops: canvas content is untrusted, and a regex here backtracks quadratically.
function splitSpace(text: string): [lead: string, value: string, trail: string] {
  let start = 0, end = text.length;
  while (start < end && SPACE.test(text[start]!)) start++;
  while (end > start && SPACE.test(text[end - 1]!)) end--;
  return [text.slice(0, start), text.slice(start, end), text.slice(end)];
}

// A relative URL becomes root-relative from the canvas's folder; absolute, root-relative, scheme and fragment URLs stay.
function resolveUrl(url: string, dir: string): string {
  const [lead, value, trail] = splitSpace(url);
  if (value === "" || value.startsWith("#") || value.startsWith("/") || value.startsWith("\\") || SCHEME.test(value)) return url;
  const cut = value.search(/[?#]/);
  const path = cut < 0 ? value : value.slice(0, cut);
  if (path === "") return url;
  return `${lead}/${posix.normalize(posix.join(dir, path))}${cut < 0 ? "" : value.slice(cut)}${trail}`;
}

const ATTRIBUTE = /([ \t\n\f\r])(href|src|srcset)([ \t\n\f\r]*=[ \t\n\f\r]*)(?:"([^"]*)"|'([^']*)'|([^ \t\n\f\r"'=<>`]+))/gi;
// No `(` inside, so a scan from one `url(` stops at the next: unclosed ones cannot make it quadratic.
const CSS_URL = /url\(([^()]*)\)/gi;

// The HTML with `href`, `src`, `srcset` and CSS `url()` references resolved against `path`, so a move whose relative
// links were recalculated keeps its fingerprint. Latin-1 maps each byte to one char, so every other byte stays as it is.
function resolveLinks(bytes: Uint8Array, path: string): Buffer {
  const dir = posix.dirname(path);
  const resolve = (url: string) => resolveUrl(url, dir);
  const text = Buffer.from(bytes).toString("latin1")
    .replace(ATTRIBUTE, (_all, space: string, name: string, equals: string, double?: string, single?: string, bare?: string) => {
      const value = double ?? single ?? bare ?? "";
      const quote = double !== undefined ? '"' : single !== undefined ? "'" : "";
      const resolved = name.toLowerCase() === "srcset" ? value.replace(/(^|,)([ \t\n\f\r]*)([^ \t\n\f\r,]+)/g, (_c, comma: string, ws: string, url: string) => comma + ws + resolve(url)) : resolve(value);
      return `${space}${name}${equals}${quote}${resolved}${quote}`;
    })
    .replace(CSS_URL, (all: string, inner: string) => {
      const [lead, value, trail] = splitSpace(inner);
      const quote = value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0] ? value[0] : "";
      const url = quote ? value.slice(1, -1) : value;
      if (quote ? url.includes(quote) : /["' \t\n\f\r]/.test(url)) return all;
      return `${all.slice(0, 4)}${lead}${quote}${resolve(url)}${quote}${trail})`;
    });
  return Buffer.from(text, "latin1");
}

// `sha256:<hex>` of the canvas HTML at `path` (relative to its root) with its relative links resolved; the local server
// records the same for the bytes it sent, so a shown document and a file on disk compare as strings. Nothing else is
// normalised: a line-ending or BOM change is a change.
export const fingerprintOf = (bytes: Uint8Array, path: string): string => sha256(resolveLinks(bytes, path));

export interface HtmlFingerprint { fingerprint: string; raw: string }

// A document's fingerprint: the hash of its bytes as main reads them, never what a response recorded (a canvas can fetch
// the `.md` itself). Linear; markdown is never parsed here.
export const docFingerprintOf = sha256;

export interface Fingerprints {
  // null when the file cannot be read, or changed while it was read (the listing that follows reads it again).
  of(root: string, path: string): Promise<HtmlFingerprint | null>;
  // A document file by its absolute path; null as for `of`, and above DOC_MAX_BYTES (the panel shows no such document).
  ofDoc(file: string): Promise<string | null>;
}

// Cached by the file's identity and times, so a listing re-hashes only files that changed. The cache only saves work:
// a miss reads the file again, it never decides a verdict.
export function createFingerprints(): Fingerprints {
  const cache = new Map<string, { key: string; hash: HtmlFingerprint }>();
  const docs = new Map<string, { key: string; hash: string }>();
  const keyOf = (stat: { ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }) => `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  // Opens `file` without blocking on a FIFO, hashes a regular file whose identity held through the read.
  async function read<T>(file: string, known: Map<string, { key: string; hash: T }>, hash: (bytes: Buffer) => T, limit?: bigint): Promise<T | null> {
    let handle;
    // O_NONBLOCK so a FIFO opens at once and fails the isFile check instead of holding a libuv thread.
    try { handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK); } catch { return null; }
    try {
      const before = await handle.stat({ bigint: true });
      if (!before.isFile() || (limit !== undefined && before.size > limit)) return null;
      const key = keyOf(before);
      const cached = known.get(file);
      if (cached?.key === key) return cached.hash;
      const bytes = await handle.readFile();
      if (keyOf(await handle.stat({ bigint: true })) !== key) return null;
      const value = hash(bytes);
      known.set(file, { key, hash: value });
      return value;
    } catch {
      return null;
    } finally {
      await handle.close();
    }
  }
  return {
    of: (root, path) => read(join(root, path), cache, bytes => ({ fingerprint: fingerprintOf(bytes, path), raw: rawHashOf(bytes) })),
    ofDoc: file => read(file, docs, docFingerprintOf, BigInt(DOC_MAX_BYTES)),
  };
}
