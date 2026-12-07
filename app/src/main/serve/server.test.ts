import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PROMPT_MS, withFifo } from "../fifo.fixture";
import { openNoFollow, startServer, type LocalServer } from "./server";

interface Response {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

// Raw `http.request` keeps `..`, `%2e%2e` and `\` in the path exactly as written;
// `fetch`/`new URL()` would normalize them before they reach the server.
function send(port: number, path: string, options: { method?: string; host?: string; headers?: Record<string, string> } = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, path, method: options.method ?? "GET", headers: { Host: options.host ?? `127.0.0.1:${port}`, ...options.headers }, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString() }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function corsHeaders(headers: IncomingHttpHeaders): string[] {
  return Object.keys(headers).filter((name) => name.startsWith("access-control-"));
}

function expectNotFound(res: Response): void {
  expect(res.status).toBe(404);
  expect(res.body).toBe("");
  expect(res.headers["content-length"]).toBe("0");
  expect(res.headers["transfer-encoding"]).toBeUndefined();
  expect(corsHeaders(res.headers)).toEqual([]);
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-serve-")));
const repo = join(tmp, "repo");
const dotRepo = join(tmp, "dot-repo");
const outside = join(tmp, "outside");
const nfc = "한글.html";
const caseInsensitive = (() => {
  mkdirSync(join(tmp, "probe"));
  return existsSync(join(tmp, "PROBE"));
})();
const normalizationInsensitive = (() => {
  writeFileSync(join(tmp, nfc), "");
  return existsSync(join(tmp, nfc.normalize("NFD")));
})();
const isRoot = process.getuid?.() === 0;
const lanAddress = Object.values(networkInterfaces())
  .flat()
  .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address;

function refused(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    socket.on("connect", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => resolve(true));
  });
}

let server: LocalServer;
let key: string;
let dotKey: string;
let base: string;

beforeAll(async () => {
  mkdirSync(join(repo, ".doan/canvases", "sub"), { recursive: true });
  mkdirSync(join(repo, "design-x"));
  mkdirSync(join(repo, "src"));
  mkdirSync(outside);
  writeFileSync(join(repo, ".doan/canvases", "a.html"), "<!doctype html><title>A</title>");
  writeFileSync(join(repo, ".doan/canvases", "a.css"), "body{}");
  writeFileSync(join(repo, ".doan/canvases", "sub", "b.css"), "p{}");
  writeFileSync(join(repo, ".doan/canvases", nfc), "nfc");
  writeFileSync(join(repo, ".doan/canvases", "locked.css"), "locked");
  chmodSync(join(repo, ".doan/canvases", "locked.css"), 0o000);
  writeFileSync(join(repo, ".doan/canvases", "big.bin"), Buffer.alloc(8 * 1024 * 1024, 1));
  writeFileSync(join(repo, ".doan/canvases", "short.bin"), Buffer.alloc(8 * 1024 * 1024, 1));
  writeFileSync(join(repo, ".doan/canvases", "grow.bin"), Buffer.alloc(16 * 1024 * 1024, 1));
  writeFileSync(join(repo, ".doan/canvases", "empty.css"), "");
  mkdirSync(join(repo, ".doan/canvases", "real-dir"), { recursive: true });
  writeFileSync(join(repo, ".doan/canvases", "real-dir", "s.txt"), "inside");
  mkdirSync(join(outside, "real-dir"));
  writeFileSync(join(outside, "real-dir", "s.txt"), "outside");
  symlinkSync(outside, join(repo, ".doan/canvases", "swapped"));
  writeFileSync(join(repo, "design-x", "a.css"), "x{}");
  writeFileSync(join(repo, "tokens.css"), ":root{}");
  writeFileSync(join(repo, ".env"), "SECRET=1");
  mkdirSync(join(repo, "web", ".git"), { recursive: true });
  writeFileSync(join(repo, "web", ".git", "config"), "[remote]");
  writeFileSync(join(repo, "web", ".env.local"), "SECRET=1");
  writeFileSync(join(repo, "web", "page.css"), "p{}");
  writeFileSync(join(repo, "src", "secret.ts"), "export const secret = 1;");
  writeFileSync(join(outside, "secret.txt"), "outside");
  symlinkSync(join(outside, "secret.txt"), join(repo, ".doan/canvases", "link-out"));
  symlinkSync("missing.css", join(repo, ".doan/canvases", "dangling.css"));
  symlinkSync("loop", join(repo, ".doan/canvases", "loop"));

  mkdirSync(dotRepo);
  mkdirSync(join(dotRepo, ".doan"));
  symlinkSync("../..", join(dotRepo, ".doan/canvases"));
  writeFileSync(join(dotRepo, ".env"), "SECRET=1");
  writeFileSync(join(dotRepo, "a.html"), "<!doctype html>");

  server = await startServer();
  // `web`, `.env` and `.git`-holding entries stand for a config that lists them: the server still holds them back.
  key = server.addFolder({ root: repo, scope: [".doan/canvases", "tokens.css", "web", ".env", "web/.git"] });
  // Even if `doan -> .` reached the scope, realpath must turn `.doan/canvases/.env` back into `.env`.
  dotKey = server.addFolder({ root: dotRepo, scope: [".doan/canvases"] });
  base = `/t/${server.token}/${key}`;
});

afterAll(async () => {
  await server.close();
  chmodSync(join(repo, ".doan/canvases", "locked.css"), 0o644);
  rmSync(tmp, { recursive: true, force: true });
});

describe("in-scope files", () => {
  test("serve 200 with type, no-store and only the null-origin CORS header", async () => {
    const res = await send(server.port, `${base}/.doan/canvases/a.html`);
    expect(res.status).toBe(200);
    expect(res.body).toBe("<!doctype html><title>A</title>");
    expect(res.headers["content-type"]).toMatch(/^text\/html/);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-length"]).toBe(String(res.body.length));
    expect(res.headers["access-control-allow-origin"]).toBe("null");
    expect(corsHeaders(res.headers)).toEqual(["access-control-allow-origin"]);
  });

  test("a configured directory still serves its other files", async () => {
    expect((await send(server.port, `${base}/web/page.css`)).status).toBe(200);
  });

  test("serve the token CSS and nested files with their content type", async () => {
    const tokens = await send(server.port, `${base}/tokens.css`);
    expect(tokens.status).toBe(200);
    expect(tokens.headers["content-type"]).toMatch(/^text\/css/);
    const nested = await send(server.port, `${base}/.doan/canvases/sub/b.css`);
    expect(nested.status).toBe(200);
    expect(nested.body).toBe("p{}");
  });

  test("ignore the query string", async () => {
    expect((await send(server.port, `${base}/.doan/canvases/a.html?x=1`)).status).toBe(200);
  });

  test("an empty file is 200 with an empty body", async () => {
    const res = await send(server.port, `${base}/.doan/canvases/empty.css`);
    expect(res.status).toBe(200);
    expect(res.headers["content-length"]).toBe("0");
    expect(res.body).toBe("");
  });

  test("HEAD is 200 with the same headers and no body", async () => {
    const res = await send(server.port, `${base}/.doan/canvases/a.html`, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.body).toBe("");
    expect(res.headers["content-length"]).toBe("31");
    expect(res.headers["access-control-allow-origin"]).toBe("null");
  });

  test.skipIf(!caseInsensitive)(".DOAN/CANVASES/A.CSS serves .doan/canvases/a.css", async () => {
    const res = await send(server.port, `${base}/.DOAN/CANVASES/A.CSS`);
    expect(res.status).toBe(200);
    expect(res.body).toBe("body{}");
  });

  test.skipIf(!normalizationInsensitive)("an NFC name requested in NFD is served", async () => {
    const res = await send(server.port, `${base}/.doan/canvases/${encodeURIComponent(nfc.normalize("NFD"))}`);
    expect(res.status).toBe(200);
    expect(res.body).toBe("nfc");
  });
});

describe("everything else is the same bodiless 404", () => {
  test.each([
    [".env"],
    ["web/.env.local"],
    ["web/.git/config"],
    ["src/secret.ts"],
    ["design-x/a.css"],
    [".doan/canvases"],
    [".doan/canvases/sub"],
    [".doan/canvases/link-out"],
    [".doan/canvases/dangling.css"],
    [".doan/canvases/loop"],
    [".doan/canvases/missing.html"],
    ["tokens.css/x.css"],
    [`.doan/canvases/${"a".repeat(300)}.html`],
  ])("%s", async (rel) => {
    expectNotFound(await send(server.port, `${base}/${rel}`));
  });

  test.skipIf(isRoot)("a file the app cannot read (EACCES)", async () => {
    expectNotFound(await send(server.port, `${base}/.doan/canvases/locked.css`));
  });

  test.each([
    [".doan/canvases/../.env"],
    [".doan/canvases/%2e%2e/.env"],
    [".doan/canvases/%2E%2E/.env"],
    ["doan%2f..%2f.env"],
    ["design%5c..%5c.env"],
    ["design\\..\\.env"],
    [".doan/canvases/a.html%00"],
    [".doan/canvases/%zz"],
  ])("raw path %s", async (rel) => {
    expectNotFound(await send(server.port, `${base}/${rel}`));
  });

  test("paths outside the token prefix", async () => {
    expectNotFound(await send(server.port, "/.env"));
    expectNotFound(await send(server.port, "/.doan/canvases/a.html"));
    expectNotFound(await send(server.port, `/t/${server.token}`));
  });

  test("a different token", async () => {
    const other = server.token.replace(/^./, (c) => (c === "0" ? "1" : "0"));
    expectNotFound(await send(server.port, `/t/${other}/${key}/.doan/canvases/a.html`));
  });

  test("an unknown folder key", async () => {
    expectNotFound(await send(server.port, `/t/${server.token}/${"0".repeat(32)}/.doan/canvases/a.html`));
  });

  test("a closed folder's key", async () => {
    const closed = server.addFolder({ root: repo, scope: [".doan/canvases"] });
    expect((await send(server.port, `/t/${server.token}/${closed}/.doan/canvases/a.html`)).status).toBe(200);
    server.removeFolder(closed);
    expectNotFound(await send(server.port, `/t/${server.token}/${closed}/.doan/canvases/a.html`));
  });

  test("a different Host header", async () => {
    for (const host of [`localhost:${server.port}`, `evil.test:${server.port}`, "127.0.0.1", `127.0.0.1:${server.port + 1}`]) {
      expectNotFound(await send(server.port, `${base}/.doan/canvases/a.html`, { host }));
    }
  });

  test("methods other than GET and HEAD", async () => {
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
      expectNotFound(await send(server.port, `${base}/.doan/canvases/a.html`, { method }));
    }
  });

  test("a `doan -> .` repo does not expose the repo root", async () => {
    expectNotFound(await send(server.port, `/t/${server.token}/${dotKey}/.doan/canvases/.env`));
    expectNotFound(await send(server.port, `/t/${server.token}/${dotKey}/.doan/canvases/a.html`));
  });
});

describe("the server", () => {
  test("reports the address it is bound to, which is 127.0.0.1", () => {
    expect(server.host).toBe("127.0.0.1");
  });

  test("refuses IPv6 loopback", async () => {
    expect(await refused("::1", server.port)).toBe(true);
  });

  test.skipIf(lanAddress === undefined)("refuses a non-loopback IPv4 address", async () => {
    expect(await refused(lanAddress ?? "", server.port)).toBe(true);
  });

  test("uses a new random token on every start", async () => {
    const other = await startServer();
    try {
      expect(server.token).toMatch(/^[0-9a-f]{64}$/);
      expect(other.token).toMatch(/^[0-9a-f]{64}$/);
      expect(other.token).not.toBe(server.token);
    } finally {
      await other.close();
    }
  });

  test("gives every opened folder a new random key", () => {
    const a = server.addFolder({ root: repo, scope: [] });
    const b = server.addFolder({ root: repo, scope: [] });
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(b).not.toBe(a);
    server.removeFolder(a);
    server.removeFolder(b);
  });

  test("serves the scope it was last given", async () => {
    const k = server.addFolder({ root: repo, scope: [".doan/canvases"] });
    expect((await send(server.port, `/t/${server.token}/${k}/tokens.css`)).status).toBe(404);
    server.updateFolder(k, { root: repo, scope: [".doan/canvases", "tokens.css"] });
    expect((await send(server.port, `/t/${server.token}/${k}/tokens.css`)).status).toBe(200);
    server.removeFolder(k);
  });

  test.each([
    ["deleted", (file: string) => unlinkSync(file), "big.bin"],
    ["truncated", (file: string) => writeFileSync(file, ""), "short.bin"],
  ])("survives a file %s while it is being sent", async (_label, change, name) => {
    const file = join(repo, ".doan/canvases", name);
    await new Promise<void>((resolve) => {
      const req = httpRequest(
        { host: "127.0.0.1", port: server.port, path: `${base}/.doan/canvases/${name}`, agent: false },
        (res) => {
          change(file);
          res.on("data", () => {});
          res.on("end", resolve);
          res.on("error", () => resolve());
          res.on("aborted", resolve);
        },
      );
      req.on("error", () => resolve());
      req.end();
    });
    expect((await send(server.port, `${base}/.doan/canvases/a.html`)).status).toBe(200);
  });

  test("never sends more than Content-Length when the file grows mid-transfer", async () => {
    const file = join(repo, ".doan/canvases", "grow.bin");
    // A raw socket sees every byte on the wire; an HTTP client would stop at
    // Content-Length and hide the overflow.
    const raw = await new Promise<Buffer>((resolve, reject) => {
      const socket = connect({ host: "127.0.0.1", port: server.port }, () => {
        socket.write(`GET ${base}/.doan/canvases/grow.bin HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nConnection: close\r\n\r\n`);
      });
      const chunks: Buffer[] = [];
      let grown = false;
      socket.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
        if (!grown) {
          grown = true;
          socket.pause();
          appendFileSync(file, Buffer.alloc(4 * 1024 * 1024, 2));
          socket.resume();
        }
      });
      socket.on("end", () => resolve(Buffer.concat(chunks)));
      socket.on("error", reject);
    });
    const split = raw.indexOf("\r\n\r\n");
    const head = raw.subarray(0, split).toString();
    expect(head).toMatch(/^HTTP\/1\.1 200/);
    expect(head).toMatch(/content-length: 16777216/i);
    expect(raw.length - split - 4).toBe(16 * 1024 * 1024);
  });
});

// A canvas can name a FIFO as an asset; an open that waits for a writer would hold one of the four libuv threads that
// every folder's serving, thumbnails and seen writes share.
describe("special files", () => {
  test("a FIFO in scope is 404 at once", async () => {
    const res = await withFifo(join(repo, ".doan/canvases", "pipe.png"), () => send(server.port, `${base}/.doan/canvases/pipe.png`));
    expectNotFound(res.value);
    expect(res.ms).toBeLessThan(PROMPT_MS);
  });
});

describe("openNoFollow", () => {
  test("opens a path without links", async () => {
    const file = await openNoFollow(join(repo, ".doan/canvases", "real-dir", "s.txt"));
    try {
      expect((await file.readFile()).toString()).toBe("inside");
    } finally {
      await file.close();
    }
  });

  // Stands in for a directory swapped for a link after the realpath step: the
  // path the server checked now runs through a link, and must not open.
  test("refuses a path with a link in any component", async () => {
    await expect(openNoFollow(join(repo, ".doan/canvases", "swapped", "real-dir", "s.txt"))).rejects.toMatchObject({ code: "ELOOP" });
    await expect(openNoFollow(join(repo, ".doan/canvases", "link-out"))).rejects.toMatchObject({ code: "ELOOP" });
  });
});

test("serves only the mapped source scope under its virtual prefix", async () => {
  const root = join(tmp, "source");
  mkdirSync(root);
  writeFileSync(join(root, "tokens.css"), "body{}");
  mkdirSync(join(root, "styles", ".git"), { recursive: true });
  writeFileSync(join(root, "styles", ".git", "config"), "synthetic");
  writeFileSync(join(root, "styles", ".env"), "synthetic");
  symlinkSync(join(repo, ".doan/canvases/a.html"), join(root, "styles", "other.html"));
  const source = { path: root, state: "mapped" as const, remote: "github.com/acme/store", scope: ["tokens.css", "styles"] };
  const folder = server.addFolder({ root: repo, scope: [], sources: [source] });
  const url = `/t/${server.token}/${folder}/.doan/source/`;
  expect((await send(server.port, url + "tokens.css")).body).toBe("body{}");
  for (const path of ["styles/.git/config", "styles/.env", "styles/other.html", "outside.css"]) expectNotFound(await send(server.port, url + path));
  server.updateFolder(folder, { root: repo, scope: [] });
  expectNotFound(await send(server.port, url + "tokens.css"));
  server.removeFolder(folder);
});

test("serves each named source from its own root and scope, and nothing for an unavailable one", async () => {
  const web = join(tmp, "multi-web"), mobile = join(tmp, "multi-mobile");
  for (const dir of [web, mobile]) mkdirSync(join(dir, "public"), { recursive: true });
  writeFileSync(join(web, "tokens.css"), "web{}");
  writeFileSync(join(web, "public", "logo.svg"), "<svg/>");
  writeFileSync(join(web, ".env"), "synthetic");
  mkdirSync(join(web, ".doan"), { recursive: true });
  writeFileSync(join(web, ".doan", "config.json"), "{}");
  writeFileSync(join(mobile, "tokens.css"), "mobile{}");
  // A link out of one source into another reaches the other's files only through that other's own prefix.
  symlinkSync(join(mobile, "tokens.css"), join(web, "public", "mobile.css"));
  const sources = [
    { name: "web", path: web, state: "mapped" as const, remote: "github.com/acme/web", scope: ["tokens.css", "public", ".env", ".doan"] },
    { name: "mobile", path: mobile, state: "mapped" as const, remote: "github.com/acme/mobile", scope: ["tokens.css"] },
  ];
  const folder = server.addFolder({ root: repo, scope: [".doan/canvases"], sources });
  const base = `/t/${server.token}/${folder}/`;
  expect((await send(server.port, base + ".doan/sources/web/tokens.css")).body).toBe("web{}");
  expect((await send(server.port, base + ".doan/sources/web/public/logo.svg")).body).toBe("<svg/>");
  expect((await send(server.port, base + ".doan/sources/mobile/tokens.css")).body).toBe("mobile{}");
  for (const path of [
    ".doan/sources/web/.env", ".doan/sources/web/.doan/config.json", ".doan/sources/web/public/mobile.css",
    ".doan/sources/mobile/public/logo.svg", ".doan/sources/other/tokens.css", ".doan/sources/Web/tokens.css",
    ".doan/source/tokens.css", ".doan/sources/web", ".doan/sources/",
  ]) expectNotFound(await send(server.port, base + path));
  server.updateFolder(folder, { root: repo, scope: [".doan/canvases"], sources: [sources[0]!, { ...sources[1]!, state: "missing" }] });
  expect((await send(server.port, base + ".doan/sources/web/tokens.css")).body).toBe("web{}");
  expectNotFound(await send(server.port, base + ".doan/sources/mobile/tokens.css"));
  symlinkSync(web, join(tmp, "multi-web-link"));
  server.updateFolder(folder, { root: repo, scope: [".doan/canvases"], sources: [{ ...sources[0]!, path: join(tmp, "multi-web-link") }] });
  // A source whose recorded root is not its real path serves nothing.
  expectNotFound(await send(server.port, base + ".doan/sources/web/tokens.css"));
  server.removeFolder(folder);
});

test("keeps the Doan folder's own files out of a source namespace", async () => {
  const web = join(tmp, "alias-web");
  mkdirSync(web);
  writeFileSync(join(web, "tokens.css"), "web{}");
  mkdirSync(join(repo, ".doan", "sources", "web"), { recursive: true });
  writeFileSync(join(repo, ".doan", "sources", "web", "tokens.css"), "doan{}");
  symlinkSync(join(repo, ".doan", "sources", "web", "tokens.css"), join(repo, ".doan", "canvases", "alias.css"));
  const source = { name: "web", path: web, state: "mapped" as const, remote: "github.com/acme/web", scope: ["tokens.css"] };
  const folder = server.addFolder({ root: repo, scope: [".doan/canvases", ".doan/sources"], sources: [source] });
  const base = `/t/${server.token}/${folder}/`;
  expect((await send(server.port, base + ".doan/sources/web/tokens.css")).body).toBe("web{}");
  expectNotFound(await send(server.port, base + ".doan/canvases/alias.css"));
  server.removeFolder(folder);
  rmSync(join(repo, ".doan", "sources"), { recursive: true });
  unlinkSync(join(repo, ".doan", "canvases", "alias.css"));
});

// A canvas reload asks again for every font and image; a validator lets an unchanged one answer without its bytes.
describe("revalidation", () => {
  const revalidate = (path: string, etag: string, method = "GET") => send(server.port, `${base}/${path}`, { method, headers: { "If-None-Match": etag } });
  async function validator(path: string): Promise<string> {
    const res = await send(server.port, `${base}/${path}`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-cache");
    return res.headers.etag!;
  }

  test.each(["GET", "HEAD"])("an unchanged file answers %s with a bodiless 304 and the same CORS header", async (method) => {
    const etag = await validator("tokens.css");
    expect(etag).toMatch(/^"[^"]+"$/);
    const res = await revalidate("tokens.css", etag, method);
    expect(res.status).toBe(304);
    expect(res.body).toBe("");
    expect(res.headers.etag).toBe(etag);
    expect(res.headers["cache-control"]).toBe("no-cache");
    expect(res.headers["access-control-allow-origin"]).toBe("null");
  });

  test("a same-size rewrite that restores the old modification time is served again", async () => {
    const file = join(repo, ".doan/canvases", "revalidate.css");
    writeFileSync(file, "a{}");
    const etag = await validator(".doan/canvases/revalidate.css");
    const { atime, mtime } = statSync(file);
    writeFileSync(file, "b{}");
    utimesSync(file, atime, mtime);
    const res = await revalidate(".doan/canvases/revalidate.css", etag);
    expect(res.status).toBe(200);
    expect(res.body).toBe("b{}");
    expect(res.headers.etag).not.toBe(etag);
  });

  test("another file's validator is not this file's", async () => {
    const res = await revalidate(".doan/canvases/a.css", await validator("tokens.css"));
    expect(res.status).toBe(200);
  });

  test("a canvas document carries no validator and is never answered 304", async () => {
    const first = await send(server.port, `${base}/.doan/canvases/a.html`);
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(first.headers.etag).toBeUndefined();
    expect((await revalidate(".doan/canvases/a.html", "*")).status).toBe(200);
  });

  test("a path outside the scope stays a bare 404 whatever validator it brings", async () => {
    expectNotFound(await revalidate("src/secret.ts", await validator("tokens.css")));
  });
});
