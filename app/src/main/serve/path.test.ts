import { describe, expect, test } from "vitest";
import withheldCases from "../../../../schema/fixtures/serve-withheld/cases.json";
import { inScope, parseServePath, relInside, sourceMetadata, withheld } from "./path";

const token = "a1b2c3";
const prefix = `/t/${token}/k9`;

describe("parseServePath", () => {
  test("splits a token path into folder key and repo-relative path", () => {
    expect(parseServePath(`${prefix}/.doan/canvases/a.html`, token)).toEqual({ folderKey: "k9", rel: ".doan/canvases/a.html" });
    expect(parseServePath(`${prefix}/tokens.css`, token)).toEqual({ folderKey: "k9", rel: "tokens.css" });
  });

  test("ignores the query and fragment", () => {
    expect(parseServePath(`${prefix}/.doan/canvases/a.html?x=1#y`, token)).toEqual({ folderKey: "k9", rel: ".doan/canvases/a.html" });
    expect(parseServePath(`${prefix}/.doan/canvases/a.html#/../../.env`, token)).toEqual({ folderKey: "k9", rel: ".doan/canvases/a.html" });
  });

  test("decodes each segment once", () => {
    expect(parseServePath(`${prefix}/.doan/canvases/a%20b.html`, token)).toEqual({ folderKey: "k9", rel: ".doan/canvases/a b.html" });
    expect(parseServePath(`${prefix}/.doan/canvases/%2541.html`, token)).toEqual({ folderKey: "k9", rel: ".doan/canvases/%41.html" });
  });

  test("decodes percent-encoded Korean names without normalizing them", () => {
    const nfc = "디자인.html";
    const nfd = nfc.normalize("NFD");
    expect(parseServePath(`${prefix}/.doan/canvases/${encodeURIComponent(nfc)}`, token)).toEqual({ folderKey: "k9", rel: `.doan/canvases/${nfc}` });
    expect(parseServePath(`${prefix}/.doan/canvases/${encodeURIComponent(nfd)}`, token)).toEqual({ folderKey: "k9", rel: `.doan/canvases/${nfd}` });
  });

  test("rejects a different token", () => {
    expect(parseServePath(`/t/zzzzzz/k9/.doan/canvases/a.html`, token)).toBeNull();
    expect(parseServePath(`/t/${token}0/k9/.doan/canvases/a.html`, token)).toBeNull();
    expect(parseServePath(`/t/a1b2c/k9/.doan/canvases/a.html`, token)).toBeNull();
    expect(parseServePath(`/t/%611b2c3/k9/.doan/canvases/a.html`, token)).toBeNull();
  });

  test("rejects paths outside the token prefix", () => {
    expect(parseServePath("/.env", token)).toBeNull();
    expect(parseServePath("/.doan/canvases/a.html", token)).toBeNull();
    expect(parseServePath(`/T/${token}/k9/.doan/canvases/a.html`, token)).toBeNull();
    expect(parseServePath(`t/${token}/k9/.doan/canvases/a.html`, token)).toBeNull();
    expect(parseServePath("", token)).toBeNull();
  });

  test("rejects an empty token", () => {
    expect(parseServePath("/t//k9/.doan/canvases/a.html", "")).toBeNull();
  });

  test("rejects a missing folder key or path", () => {
    expect(parseServePath(`/t/${token}`, token)).toBeNull();
    expect(parseServePath(`/t/${token}/`, token)).toBeNull();
    expect(parseServePath(`/t/${token}//.doan/canvases/a.html`, token)).toBeNull();
    expect(parseServePath(prefix, token)).toBeNull();
    expect(parseServePath(`${prefix}/`, token)).toBeNull();
  });

  test("rejects empty segments", () => {
    expect(parseServePath(`${prefix}/.doan/canvases//a.html`, token)).toBeNull();
    expect(parseServePath(`/${prefix}/.doan/canvases/a.html`, token)).toBeNull();
  });

  test("rejects a trailing slash", () => {
    expect(parseServePath(`${prefix}/.doan/canvases/`, token)).toBeNull();
  });

  test("rejects dot segments", () => {
    expect(parseServePath(`${prefix}/./.doan/canvases/a.html`, token)).toBeNull();
    expect(parseServePath(`${prefix}/.doan/canvases/../.env`, token)).toBeNull();
    expect(parseServePath(`${prefix}/..`, token)).toBeNull();
  });

  test("rejects percent-encoded dot segments", () => {
    expect(parseServePath(`${prefix}/.doan/canvases/%2e%2e/.env`, token)).toBeNull();
    expect(parseServePath(`${prefix}/.doan/canvases/%2E%2E/.env`, token)).toBeNull();
    expect(parseServePath(`${prefix}/.doan/canvases/.%2e/.env`, token)).toBeNull();
    expect(parseServePath(`${prefix}/%2e/.doan/canvases/a.html`, token)).toBeNull();
  });

  test("rejects encoded separators", () => {
    expect(parseServePath(`${prefix}/doan%2f..%2f.env`, token)).toBeNull();
    expect(parseServePath(`${prefix}/doan%2F..%2F.env`, token)).toBeNull();
    expect(parseServePath(`${prefix}/design%5c..%5c.env`, token)).toBeNull();
    expect(parseServePath(`${prefix}/design%5C..%5C.env`, token)).toBeNull();
    expect(parseServePath(`${prefix}/design\\..\\.env`, token)).toBeNull();
  });

  test("rejects NUL", () => {
    expect(parseServePath(`${prefix}/.doan/canvases/a.html%00.png`, token)).toBeNull();
    expect(parseServePath(`${prefix}/.doan/canvases/a\u0000.html`, token)).toBeNull();
  });

  test("rejects malformed percent encoding", () => {
    expect(parseServePath(`${prefix}/.doan/canvases/%`, token)).toBeNull();
    expect(parseServePath(`${prefix}/.doan/canvases/a%zz.html`, token)).toBeNull();
    expect(parseServePath(`${prefix}/.doan/canvases/a%2.html`, token)).toBeNull();
    expect(parseServePath(`${prefix}/.doan/canvases/%c3.html`, token)).toBeNull();
    expect(parseServePath(`${prefix}/.doan/canvases/%ff.html`, token)).toBeNull();
  });
});

describe("relInside", () => {
  test("returns an empty path for the root itself", () => {
    expect(relInside("/repo", "/repo")).toBe("");
  });

  test("returns the relative path under the root", () => {
    expect(relInside("/repo", "/repo/.doan/canvases/a.html")).toBe(".doan/canvases/a.html");
    expect(relInside("/repo", "/repo/tokens.css")).toBe("tokens.css");
  });

  test("compares by segment, not string prefix", () => {
    expect(relInside("/repo", "/repo2")).toBeNull();
    expect(relInside("/repo", "/repo2/.doan/canvases/a.html")).toBeNull();
    expect(relInside("/repo", "/repo-x/a")).toBeNull();
  });

  test("returns null outside the root", () => {
    expect(relInside("/repo", "/etc/passwd")).toBeNull();
    expect(relInside("/repo", "/")).toBeNull();
    expect(relInside("/a/repo", "/a")).toBeNull();
  });

  test("handles the filesystem root as the root", () => {
    expect(relInside("/", "/repo/a.html")).toBe("repo/a.html");
    expect(relInside("/", "/")).toBe("");
  });
});

describe("relInside on Windows", () => {
  const ROOT = "C:\\Users\\홍길동\\My Repo";
  test("answers with / separators", () => {
    expect(relInside(ROOT, `${ROOT}\\.doan\\canvases\\디자인 시안.html`, "win32")).toBe(".doan/canvases/디자인 시안.html");
    expect(relInside(ROOT, ROOT, "win32")).toBe("");
  });
  test("ignores drive letter and ASCII letter case", () => {
    expect(relInside(ROOT, "c:\\users\\홍길동\\my repo\\Tokens.css", "win32")).toBe("Tokens.css");
  });
  test("compares by segment and refuses another drive or a parent", () => {
    expect(relInside(ROOT, `${ROOT}2\\a.css`, "win32")).toBeNull();
    expect(relInside(ROOT, "D:\\Users\\홍길동\\My Repo\\a.css", "win32")).toBeNull();
    expect(relInside(ROOT, "C:\\Users\\홍길동", "win32")).toBeNull();
  });
  test("the macOS rule is the default here and does not change", () => {
    expect(relInside("/repo", "/Repo/a.html")).toBeNull();
    expect(relInside("/repo", "/repo/a.html", "darwin")).toBe("a.html");
  });
});

describe("inScope", () => {
  test("matches a file entry exactly", () => {
    expect(inScope("tokens.css", [".doan/canvases", "tokens.css"])).toBe(true);
    expect(inScope("tokens.css.map", ["tokens.css"])).toBe(false);
  });

  test("matches paths under a directory entry", () => {
    expect(inScope(".doan/canvases/a.html", [".doan/canvases"])).toBe(true);
    expect(inScope(".doan/canvases/sub/b.css", [".doan/canvases"])).toBe(true);
    expect(inScope("assets/fonts/x.woff2", ["assets/fonts"])).toBe(true);
  });

  test("does not treat a sibling with the same prefix as under the entry", () => {
    expect(inScope("design2/a.html", [".doan/canvases"])).toBe(false);
    expect(inScope("design-x/a.html", [".doan/canvases"])).toBe(false);
    expect(inScope("assets/fonts2/x.woff2", ["assets/fonts"])).toBe(false);
  });

  test("leaves paths outside every entry out", () => {
    expect(inScope(".env", [".doan/canvases", "tokens.css"])).toBe(false);
    expect(inScope("src/secret.ts", [".doan/canvases", "tokens.css"])).toBe(false);
    expect(inScope("assets", ["assets/fonts"])).toBe(false);
  });

  test("compares spelling exactly", () => {
    expect(inScope(".DOAN/CANVASES/a.html", [".doan/canvases"])).toBe(false);
  });

  test("an empty scope serves nothing", () => {
    expect(inScope(".doan/canvases/a.html", [])).toBe(false);
  });

  test("the root itself is never in scope", () => {
    expect(inScope("", [".doan/canvases"])).toBe(false);
  });

  test("never serves a .git directory or .env files, whatever the scope lists", () => {
    for (const rel of [".git", ".git/config", ".env", ".env.local", "web/.env", "web/.envrc", "vendor/lib/.git/HEAD", "web/.ENV", "web/.Git/config", ".env.d/key"]) {
      expect(inScope(rel, [rel, "web", "vendor", ".git", ".env.d"])).toBe(false);
    }
    expect(inScope("web/.gitignore", ["web"])).toBe(true);
    expect(inScope("web/env.css", ["web"])).toBe(true);
    expect(inScope("web/a.env", ["web"])).toBe(true);
  });
});

// The cases are shared with the CLI's repo.Withheld test, so the server and doan check cannot drift apart.
describe("withheld", () => {
  test("reads cases", () => {
    expect(withheldCases.cases.length).toBeGreaterThan(0);
  });

  for (const item of withheldCases.cases) {
    test(`${JSON.stringify(item.path)} is ${item.withheld ? "withheld" : "served"}`, () => {
      expect(withheld(item.path)).toBe(item.withheld);
    });
  }
});

// Windows reads `.git.`, `.git::$DATA` and `GIT~1` as `.git`; macOS keeps them as legal names (cases above).
describe("withheld on Windows", () => {
  for (const item of withheldCases.windows) {
    test(`${JSON.stringify(item.path)} is ${item.withheld ? "withheld" : "served"}`, () => {
      expect(withheld(item.path, "win32")).toBe(item.withheld);
    });
  }
  test("withholds everything the macOS rule withholds", () => {
    for (const item of withheldCases.cases) if (item.withheld) expect(withheld(item.path, "win32")).toBe(true);
  });
  test("the macOS rule is the default here and does not change", () => {
    for (const item of withheldCases.cases) expect(withheld(item.path, "darwin")).toBe(item.withheld);
  });
  test("inScope applies the Windows rule", () => {
    expect(inScope(".doan/canvases/a.html", [".doan/canvases"], "win32")).toBe(true);
    expect(inScope("web/GIT~1/config", ["web"], "win32")).toBe(false);
    expect(inScope("web/GIT~1/config", ["web"], "darwin")).toBe(true);
  });
});

// The same cases pin the CLI's repo.Served and repo.MetadataPath (cli/internal/repo/scope_test.go).
describe("shared scope fixtures", () => {
  for (const item of withheldCases.served) {
    test(`${JSON.stringify(item.path)} in ${JSON.stringify(item.scope)} is ${item.served ? "served" : "not served"}`, () => {
      expect(inScope(item.path, item.scope)).toBe(item.served);
    });
  }
  for (const item of withheldCases.metadata) {
    test(`${JSON.stringify(item.path)} is ${item.metadata ? "" : "not "}metadata`, () => {
      expect(sourceMetadata(item.path)).toBe(item.metadata);
    });
  }
});
