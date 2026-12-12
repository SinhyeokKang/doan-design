import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { ResponseRecord } from "../document/bindings";
import { DOC_MAX_BYTES } from "./docPage";
import { startServer, type LocalServer } from "./server";
import { PROMPT_MS, withFifo } from "../fifo.fixture";

interface Response { status: number; headers: IncomingHttpHeaders; body: string }

// Raw `http.request` keeps the path as written (server.test.ts).
function sendBytes(port: number, path: string): Promise<{ status: number; type: string | undefined; bytes: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, headers: { Host: `127.0.0.1:${port}` }, agent: false }, res => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, type: res.headers["content-type"], bytes: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}
function send(port: number, path: string, method = "GET"): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, method, headers: { Host: `127.0.0.1:${port}` }, agent: false }, res => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "doan-doc-serve-")));
const repo = join(tmp, "repo");
const outside = join(tmp, "outside");
const records: ResponseRecord[] = [];
let server: LocalServer;
let key: string;
let page: (rel: string) => string;
let raw: (rel: string) => string;
const encode = (rel: string) => rel.split("/").map(encodeURIComponent).join("/");

beforeAll(async () => {
  mkdirSync(join(repo, ".doan/canvases/app/%2e%2e"), { recursive: true });
  mkdirSync(join(repo, ".doan/canvases/app/folder.md"), { recursive: true });
  mkdirSync(join(repo, "docs/served"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(repo, ".doan/canvases/app/home.html"), "<!doctype html>");
  writeFileSync(join(repo, ".doan/canvases/app/home.spec.md"), "# Home\n\nBody 한글\n");
  writeFileSync(join(repo, ".doan/canvases/app/notes.MD"), "# upper\n");
  writeFileSync(join(repo, ".doan/canvases/app/.env.md"), "# secret\n");
  writeFileSync(join(repo, ".doan/canvases/app/%2e%2e/trap.md"), "# trap\n");
  writeFileSync(join(repo, ".doan/canvases/app/limit.md"), Buffer.alloc(DOC_MAX_BYTES, 0x61));
  writeFileSync(join(repo, ".doan/canvases/app/huge.md"), Buffer.alloc(DOC_MAX_BYTES + 1, 0x61));
  writeFileSync(join(repo, ".doan/canvases/app/binary.md"), Buffer.from([0x23, 0x20, 0x00, 0x41]));
  writeFileSync(join(repo, ".doan/canvases/app/latin1.md"), Buffer.from([0x23, 0x20, 0xe9, 0x0a]));
  writeFileSync(join(repo, "docs/served/guide.md"), "# Guide\n");
  writeFileSync(join(repo, "docs/private.md"), "# Private\n");
  writeFileSync(join(outside, "secret.md"), "# outside\n");
  symlinkSync(join(outside, "secret.md"), join(repo, ".doan/canvases/app/link-out.md"));

  server = await startServer(record => records.push(record), new Map([
    ["doc.js", { type: "text/javascript; charset=utf-8", body: "/* page */" }],
    ["doc.css", { type: "text/css; charset=utf-8", body: "main{}" }],
    ["Geist.woff2", { type: "font/woff2", body: new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0xff]) }],
  ]));
  key = server.addFolder({ root: repo, scope: [".doan/canvases", "docs/served"] });
  page = rel => `/t/${server.token}/_doan/doc/${key}/${encode(rel)}`;
  raw = rel => `/t/${server.token}/_doan/raw/${key}/${encode(rel)}`;
});

afterAll(async () => {
  await server.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe("document page", () => {
  test("serves the page with its CSP, never cached", async () => {
    const res = await send(server.port, page(".doan/canvases/app/home.spec.md"));
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["content-security-policy"]).toContain(`connect-src http://127.0.0.1:${server.port}/t/${server.token}/_doan/raw/${key}/`);
    expect(res.body).toContain(`/t/${server.token}/_doan/bundle/doc.js`);
    expect(res.body).not.toContain("Home");
  });

  test("serves a document under a configured serve path", async () => {
    expect((await send(server.port, page("docs/served/guide.md"))).status).toBe(200);
  });

  test("answers 404 out of scope, withheld, missing, not markdown, a directory and an escaping link", async () => {
    for (const rel of ["docs/private.md", ".doan/canvases/app/.env.md", ".doan/canvases/app/gone.md", ".doan/canvases/app/notes.MD", ".doan/canvases/app/home.html", ".doan/canvases/app/folder.md", ".doan/canvases/app/link-out.md"]) {
      const res = await send(server.port, page(rel));
      expect(res.status, rel).toBe(404);
      expect(res.body, rel).toBe("");
    }
  });

  test("answers 404 for a folder key that is not served and for a wrong token", async () => {
    expect((await send(server.port, `/t/${server.token}/_doan/doc/${"f".repeat(32)}/.doan/canvases/app/home.spec.md`)).status).toBe(404);
    expect((await send(server.port, `/t/${"0".repeat(64)}/_doan/doc/${key}/.doan/canvases/app/home.spec.md`)).status).toBe(404);
  });
});

describe("raw document", () => {
  test("serves the markdown as UTF-8 text, never cached, to the opaque-origin page", async () => {
    const res = await send(server.port, raw(".doan/canvases/app/home.spec.md"));
    expect(res.status).toBe(200);
    expect(res.body).toBe("# Home\n\nBody 한글\n");
    expect(res.headers["content-type"]).toBe("text/markdown; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["access-control-allow-origin"]).toBe("null");
  });

  test("keeps a literal %2e%2e folder a name", async () => {
    const res = await send(server.port, raw(".doan/canvases/app/%2e%2e/trap.md"));
    expect(res.status).toBe(200);
    expect(res.body).toBe("# trap\n");
  });

  test("serves a document at the size limit and refuses one past it", async () => {
    expect((await send(server.port, raw(".doan/canvases/app/limit.md"))).status).toBe(200);
    const res = await send(server.port, raw(".doan/canvases/app/huge.md"));
    expect(res.status).toBe(413);
    expect(res.body).toBe("");
  });

  test("refuses a binary or non-UTF-8 document", async () => {
    expect((await send(server.port, raw(".doan/canvases/app/binary.md"))).status).toBe(415);
    expect((await send(server.port, raw(".doan/canvases/app/latin1.md"))).status).toBe(415);
  });

  test("answers 404 out of scope, withheld, climbing and not markdown", async () => {
    for (const path of [raw("docs/private.md"), raw(".doan/canvases/app/.env.md"), raw(".doan/canvases/app/notes.MD"), raw(".doan/canvases/app/link-out.md"),
      `/t/${server.token}/_doan/raw/${key}/.doan/canvases/app/../../../docs/private.md`, `/t/${server.token}/_doan/raw/${key}/.doan/canvases/app/%2e%2e/%2e%2e/%2e%2e/docs/private.md`]) {
      expect((await send(server.port, path)).status, path).toBe(404);
    }
  });
});

describe("bundle", () => {
  test("serves only the fixed names", async () => {
    const script = await send(server.port, `/t/${server.token}/_doan/bundle/doc.js`);
    expect(script.status).toBe(200);
    expect(script.body).toBe("/* page */");
    expect(script.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(script.headers["cache-control"]).toBe("no-store");
    // A binary entry goes out byte for byte.
    const font = await sendBytes(server.port, `/t/${server.token}/_doan/bundle/Geist.woff2`);
    expect(font.status).toBe(200);
    expect(font.type).toBe("font/woff2");
    expect([...font.bytes]).toEqual([0x77, 0x4f, 0x46, 0x32, 0x00, 0xff]);
    for (const name of ["other.js", "..%2Fdoc.js", "%64oc.js", "doc.js%00", "constructor", "__proto__"]) {
      expect((await send(server.port, `/t/${server.token}/_doan/bundle/${name}`)).status, name).toBe(404);
    }
  });
});

describe("response records", () => {
  test("the page, raw and bundle routes never record a response, so a canvas fetching them proves nothing seen", async () => {
    records.length = 0;
    await send(server.port, page(".doan/canvases/app/home.spec.md"));
    await send(server.port, raw(".doan/canvases/app/home.spec.md"));
    await send(server.port, `/t/${server.token}/_doan/bundle/doc.js`);
    expect(records).toEqual([]);
    await send(server.port, `/t/${server.token}/${key}/.doan/canvases/app/home.html`);
    expect(records.length).toBeGreaterThan(0);
  });
});

describe("docText (main's read for the link channel)", () => {
  test("reads an in-scope document by its folder key, as the raw route does", async () => {
    expect(await server.docText(key, ".doan/canvases/app/home.spec.md")).toBe("# Home\n\nBody 한글\n");
  });

  test("reads nothing out of scope, withheld, through an escaping link, too large, binary or not .md", async () => {
    for (const rel of ["docs/private.md", ".doan/canvases/app/.env.md", ".doan/canvases/app/link-out.md", ".doan/canvases/app/huge.md", ".doan/canvases/app/binary.md", ".doan/canvases/app/notes.MD", ".doan/canvases/app/gone.md"]) {
      expect(await server.docText(key, rel), rel).toBeNull();
    }
    expect(await server.docText("f".repeat(32), ".doan/canvases/app/home.spec.md")).toBeNull();
  });

  test("a FIFO in the document's place is refused at once, never holding a thread", async () => {
    const { value, ms } = await withFifo(join(repo, ".doan/canvases/app/pipe.md"), () => server.docText(key, ".doan/canvases/app/pipe.md"));
    expect(value).toBeNull();
    expect(ms).toBeLessThan(PROMPT_MS);
  });
});
