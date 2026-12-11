import { createHash, randomBytes } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { open, realpath, type FileHandle } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, win32 } from "node:path";
import type { ResponseRecord } from "../document/bindings";
import { PLATFORM } from "../platform";
import { fingerprintOf } from "../seenFingerprint";
import { sourcePrefix, type ProjectSource } from "../source";
import { sourceMetadata, withheld, inScope, parseServePath, relInside } from "./path";

export interface ServedFolder {
  root: string;
  sources?: readonly ProjectSource[];
  scope: readonly string[];
}

export interface LocalServer {
  readonly host: string;
  readonly port: number;
  readonly token: string;
  addFolder(folder: ServedFolder): string;
  updateFolder(key: string, folder: ServedFolder): void;
  removeFolder(key: string): void;
  close(): Promise<void>;
}

const HOST = "127.0.0.1";

// macOS `O_NOFOLLOW_ANY` (<sys/fcntl.h>): fail with ELOOP if any path component is a symlink. Node does not export it.
// The bit means something else to libuv on Windows, so it is macOS-only, as in seenRecords.ts.
const O_NOFOLLOW_ANY = PLATFORM === "darwin" ? 0x20000000 : 0;

// The server opens only realpath results, so a directory swapped for a link after the realpath check fails the open.
// O_NONBLOCK: a FIFO would otherwise hold a libuv thread until a writer appears.
export function openNoFollow(path: string): Promise<FileHandle> {
  return open(path, O_NOFOLLOW_ANY | constants.O_RDONLY | constants.O_NONBLOCK);
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

// From the open file's identity and times: ctime also moves when a rewrite puts the old size and mtime back.
function entityTag(stat: BigIntStats): string {
  return `"${createHash("sha256").update(`${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`).digest("hex").slice(0, 32)}"`;
}

export async function startServer(onResponse: (record: ResponseRecord) => void = () => {}): Promise<LocalServer> {
  const token = randomBytes(32).toString("hex");
  const folders = new Map<string, ServedFolder>();
  let port = 0;

  const server = createServer((req, res) => {
    handle(req, res).catch(() => fail(res));
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // The token alone does not stop DNS rebinding: a canvas script can read it
    // from `location` and hand it to a page on another name that resolves here.
    if (req.headers.host !== `${HOST}:${port}` || (req.method !== "GET" && req.method !== "HEAD")) return notFound(res);
    const parsed = parseServePath(req.url ?? "", token);
    const folder = parsed && folders.get(parsed.folderKey);
    if (!parsed || !folder) return notFound(res);

    // `fs.promises.realpath` returns the on-disk spelling (case, NFC/NFD), so the scope comparison needs no separate step.
    // The JS `fs.realpath`/`realpathSync` keep the request's spelling and must not be used.
    // With sources configured, both namespaces are theirs alone: a request there never falls through to the Doan folder.
    const virtual = !!folder.sources?.length && sourceNamespace(parsed.rel);
    const source = virtual ? folder.sources?.find(candidate => parsed.rel.startsWith(sourcePrefix(candidate))) : undefined;
    const prefix = source ? sourcePrefix(source) : "";
    const requested = parsed.rel.slice(prefix.length);
    if (virtual && (source?.state !== "mapped" || !source.path || withheld(requested) || sourceMetadata(requested))) return notFound(res);
    let realRoot: string;
    let realFile: string;
    try {
      realRoot = await realpath(source?.path ?? folder.root);
      // Windows: Go and Node may spell the same real folder in another letter case.
      if (source && (PLATFORM === "win32" ? relInside(source.path ?? "", realRoot) !== "" : realRoot !== source.path)) return notFound(res);
      realFile = await realpath(PLATFORM === "win32" ? win32.join(realRoot, requested) : `${realRoot}/${requested}`);
    } catch {
      return notFound(res);
    }
    const rel = relInside(realRoot, realFile);
    if (rel === null || (virtual && sourceMetadata(rel)) || (!virtual && !!folder.sources?.length && sourceNamespace(rel)) || !inScope(rel, source?.scope ?? folder.scope)) return notFound(res);

    // Everything after this works on the fd, so the file served is the one
    // opened here; ELOOP from a swapped link is a 404 like any other error.
    let file: FileHandle | undefined;
    try {
      file = await openNoFollow(realFile);
    } catch {
      return notFound(res);
    }
    try {
      const stat = await file.stat({ bigint: true });
      if (!stat.isFile()) return notFound(res);
      const extension = extname(realFile).toLowerCase();
      // A document is never reused: its response record needs the bytes sent. Every other file is revalidated, so a
      // reload does not resend an unchanged font or image.
      const etag = extension === ".html" ? null : entityTag(stat);
      const caching: Record<string, string> = etag === null ? { "Cache-Control": "no-store" } : { "Cache-Control": "no-cache", ETag: etag };
      if (etag !== null && req.headers["if-none-match"] === etag) {
        res.writeHead(304, { ...caching, "Access-Control-Allow-Origin": "null" });
        res.end();
        return;
      }
      const marker = randomBytes(24).toString("hex");
      const record: ResponseRecord = { marker, root: folder.root, path: virtual ? prefix + rel : rel, hash: null, complete: false, stable: false };
      const eligible = !virtual && req.method === "GET" && extension === ".html";
      const publish = () => { if (eligible) onResponse({ ...record }); };
      publish();
      res.writeHead(200, {
        "X-Doan-Response": marker,
        "Content-Type": TYPES[extension] ?? "application/octet-stream",
        "Content-Length": stat.size.toString(),
        ...caching,
        // The sandboxed iframe's origin is opaque, and Chromium fetches fonts and
        // module scripts in CORS mode, so in-scope files need this (ARCHITECTURE §3).
        "Access-Control-Allow-Origin": "null",
      });
      if (req.method === "HEAD") { res.end(); return; }
      // Only a recorded document keeps the bytes it sent, for its seen fingerprint.
      const sent: Buffer[] = [];
      const held = file;
      let finished = false;
      let checked = false;
      let closed = false;
      const close = async () => {
        if (closed) return;
        closed = true;
        try { await held.close(); } catch { record.stable = false; publish(); }
      };
      const finish = () => {
        if (!finished || !checked) return;
        record.complete = true;
        publish();
      };
      const inspect = async () => {
        try {
          const after = await held.stat({ bigint: true });
          record.stable = stat.size === after.size && stat.mtimeNs === after.mtimeNs && stat.ctimeNs === after.ctimeNs;
          record.hash = fingerprintOf(Buffer.concat(sent), rel);
          checked = true;
          finish();
        } catch { record.stable = false; publish(); }
        finally { await close(); }
      };
      res.on("finish", () => { finished = true; finish(); });
      res.on("close", () => {
        if (!res.writableFinished) { record.complete = false; record.stable = false; publish(); }
      });
      file = undefined;
      if (stat.size === 0n) { await inspect(); res.end(); return; }
      // Fingerprint exactly the bounded bytes piped to this response, not a later disk read.
      const stream = held.createReadStream({ start: 0, end: Number(stat.size) - 1, autoClose: false });
      stream.on("data", (chunk: Buffer | string) => { if (eligible) sent.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk); });
      stream.on("end", () => { void inspect(); });
      stream.on("error", () => { record.stable = false; publish(); res.destroy(); void close(); });
      res.on("close", () => { stream.destroy(); if (!res.writableFinished) void close(); });
      stream.pipe(res);
    } finally {
      await file?.close();
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, HOST, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("local server has no TCP address");
  port = address.port;

  return {
    // Read back from the socket rather than echoing HOST, so a test can tell
    // a wildcard bind apart from loopback.
    host: address.address,
    port,
    token,
    addFolder(folder) {
      const key = randomBytes(16).toString("hex");
      folders.set(key, folder);
      return key;
    },
    updateFolder(key, folder) {
      if (folders.has(key)) folders.set(key, folder);
    },
    removeFolder(key) {
      folders.delete(key);
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    },
  };
}

function sourceNamespace(rel: string): boolean {
  return rel.startsWith(".doan/source/") || rel.startsWith(".doan/sources/");
}

// One answer for every refusal, so a caller cannot tell a wrong token from a
// file outside the scope. `Content-Length: 0` keeps it from going out chunked.
function notFound(res: ServerResponse): void {
  res.writeHead(404, { "Content-Length": 0 });
  res.end();
}

function fail(res: ServerResponse): void {
  if (res.headersSent) res.destroy();
  else notFound(res);
}
