import { existsSync, readFileSync, writeFileSync, mkdtempSync, mkdirSync, readdirSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { removeLegacyAntigravity, acceptsAcpServer, callbackAddress, signInLink, AGY_OPEN, AUTH_LINK_FILE } from "./antigravity";

const LINK = "https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=c&redirect_uri=http%3A%2F%2Flocalhost%3A64065%2Fauth%2Fcallback&scope=email&state=yhREG&code_challenge=x";
// agy opens its sign-in through `open` on PATH, in a sign-in and in a conversation alike; every other URL is the agent's.
describe("agy's open shim", () => {
  function shim() {
    const dir = mkdtempSync(join(tmpdir(), "doan-agy-open-")), path = join(dir, "open"), links = join(dir, "links");
    writeFileSync(path, AGY_OPEN.script, { mode: 0o700 });
    return { links, run: (...args: string[]) => spawnSync(path, args, { env: { PATH: "/usr/bin:/bin", [AUTH_LINK_FILE]: links }, encoding: "utf8" }), done: () => rmSync(dir, { recursive: true, force: true }) };
  }
  // Any Google OAuth link: main judges it, so a changed link shape is still never opened from a run or a check.
  it("records every Google OAuth link instead of opening it", () => {
    const s = shim();
    const odd = [LINK.replace("%2F%2F", "%2f%2f"), LINK.replace("%2Fauth%2Fcallback", "%2Fother"), "https://accounts.google.com/o/oauth2/v2/auth?client_id=c"];
    try {
      for (const link of [LINK, ...odd]) expect(s.run(link).status).toBe(0);
      expect(readFileSync(s.links, "utf8")).toBe([LINK, ...odd].map(link => `${link}\n`).join(""));
    } finally { s.done(); }
  });
  // A missing file makes /usr/bin/open fail without opening anything: the call went through unchanged.
  it("hands every other argument to the system open unchanged", () => {
    const s = shim();
    try {
      for (const args of [["/nonexistent/doan-agy-open-check"], ["-R", "/nonexistent/doan-agy-open-check"], ["/nonexistent/https://accounts.google.com/o/oauth2/auth"]]) {
        const run = s.run(...args);
        expect(run.status).not.toBe(0);
        expect(run.stderr).toContain("does not exist");
      }
      expect(existsSync(s.links)).toBe(false);
    } finally { s.done(); }
  });
});
describe("Antigravity sign-in link", () => {
  it("accepts only a Google code request returning to a loopback port, from the open shim", () => {
    expect(signInLink(LINK)).toMatchObject({ url: LINK, state: "yhREG" });
    expect(signInLink(`Open the following link to authenticate the ACP server: ${LINK}\r`)).toBeNull();
    for (const path of ["/other", "/auth/callback?q=x", "/auth/callback#fragment"]) {
      const url = new URL(LINK);
      url.searchParams.set("redirect_uri", `http://localhost:64065${path}`);
      expect(signInLink(url.href)).toBeNull();
    }
    for (const line of [`${LINK.replace("accounts.google.com", "evil.example")}`, `${LINK.replace("localhost", "example.com")}`,
      `${LINK.replace("64065", "80")}`, `${LINK.replace("response_type=code", "response_type=token")}`, `${LINK}&state=two`]) {
      expect(signInLink(line)).toBeNull();
    }
  });
  it("accepts a pasted address only for the same listener and state", () => {
    const link = signInLink(LINK)!;
    expect(callbackAddress(link, " http://localhost:64065/auth/callback?state=yhREG&code=4/0A&scope=email ")?.href).toBe("http://localhost:64065/auth/callback?state=yhREG&code=4/0A&scope=email");
    expect(callbackAddress(link, "http://localhost:64065/auth/callback?state=yhREG&error=access_denied")).not.toBeNull();
    for (const pasted of ["http://localhost:64066/auth/callback?state=yhREG&code=x", "http://localhost:64065/other?state=yhREG&code=x", "http://localhost:64065/auth/callback?state=other&code=x",
      "http://localhost:64065/auth/callback?state=yhREG", "https://localhost:64065/auth/callback?state=yhREG&code=x", "4/0Acode", "http://localhost:64065/auth/callback?state=yhREG&state=yhREG&code=x"]) {
      expect(callbackAddress(link, pasted)).toBeNull();
    }
  });
});

describe("Antigravity ACP initialize", () => {
  const expected = { agent: "Antigravity ACP Server", method: "oauth-personal" };
  const init = { agentInfo: { name: expected.agent, version: "future" }, authMethods: [{ id: expected.method }], protocolVersion: 1 };
  it("requires the agent name, protocol version and OAuth method", () => {
    expect(acceptsAcpServer(init, expected)).toBe(true);
    for (const reply of [null, { ...init, agentInfo: { name: "other" } }, { ...init, protocolVersion: 2 }, { ...init, authMethods: [] }]) {
      expect(acceptsAcpServer(reply, expected)).toBe(false);
    }
  });
});
it("removes only the obsolete runtime without traversing directory links", () => {
  const root = mkdtempSync(join(tmpdir(), "doan-agy-"));
  try {
    const runtimes = join(root, "agent-runtimes"), other = join(root, "keep"), target = join(runtimes, "antigravity-acp");
    mkdirSync(other); mkdirSync(join(other, "antigravity-acp"));
    symlinkSync(other, runtimes); removeLegacyAntigravity(root);
    expect(existsSync(join(other, "antigravity-acp"))).toBe(true);
    rmSync(runtimes); mkdirSync(runtimes); mkdirSync(join(runtimes, "other"));
    writeFileSync(join(other, "keep.txt"), "keep");
    symlinkSync(other, target); removeLegacyAntigravity(root);
    expect(readdirSync(runtimes)).toEqual(["other"]);
    mkdirSync(join(target, "1.3.0"), { recursive: true }); removeLegacyAntigravity(root);
    expect(readdirSync(runtimes)).toEqual(["other"]);
    expect(readFileSync(join(other, "keep.txt"), "utf8")).toBe("keep");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
