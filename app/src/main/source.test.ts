import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { folderState } from "./folderState";
import { SOURCE_NAME } from "./source";
import { folderEntry } from "./view";
import { sourceRepositories } from "./onboarding/repository";

test("passes the CLI's two serving scopes and source state to the project entry", () => {
  const source = { remote: "github.com/acme/store", state: "mapped", path: "/src", scope: ["tokens.css"] };
  const view = folderState({ exitCode: 0, timedOut: false, stderr: "", stdout: JSON.stringify({ v: 1, ok: true, result: { root: "/design", scope: [], canvases: [], source } }) });
  expect(folderEntry("/design", view, "", 0)).toMatchObject({ sources: [source] });
});

test("groups GitHub remotes by identity and keeps the first-seen order and remote names", () => {
  expect(sourceRepositories([
    { name: "origin", url: "git@github.com:acme/store.git" },
    { name: "vendor", url: "https://example.test/team/store" },
    { name: "upstream", url: "https://github.com/team/store" },
    { name: "backup", url: "https://github.com/Acme/Store" },
  ])).toEqual([{ remote: "acme/store", names: ["origin", "backup"] }, { remote: "team/store", names: ["upstream"] }]);
});

test("passes every configured source to the project entry, a v2 listing's single source included", () => {
  const web = { name: "web", remote: "github.com/acme/web", state: "mapped", path: "/code/web", scope: ["tokens.css"] };
  const mobile = { name: "mobile", remote: "github.com/acme/mobile", state: "not_mapped", scope: [] };
  const list = (result: object) => folderState({ exitCode: 0, timedOut: false, stderr: "", stdout: JSON.stringify({ v: 1, ok: true, result: { root: "/design", scope: [], canvases: [], ...result } }) });
  const many = folderEntry("/design", list({ sources: [web, mobile] }), "", 0);
  expect(many).toMatchObject({ sources: [web, mobile] });
  expect(many).not.toHaveProperty("source");
  const v2 = { remote: "github.com/acme/store", state: "mapped", path: "/src", scope: [] };
  expect(folderEntry("/design", list({ sources: [v2], source: v2 }), "", 0)).toMatchObject({ sources: [v2] });
  expect(folderEntry("/design", list({ sources: [v2], source: v2 }), "", 0)).not.toHaveProperty("source");
  expect(folderEntry("/design", list({}), "", 0)).not.toHaveProperty("sources");
});

test("refuses a listing whose sources cannot be served apart", () => {
  const list = (sources: unknown) => folderState({ exitCode: 0, timedOut: false, stderr: "", stdout: JSON.stringify({ v: 1, ok: true, result: { root: "/design", scope: [], canvases: [], sources } }) }).kind;
  const web = { name: "web", remote: "github.com/acme/web", state: "mapped", path: "/code/web", scope: [] };
  expect(list([web])).toBe("list");
  expect(list("web")).toBe("cliError");
  expect(list([web, { ...web, remote: "github.com/acme/other" }])).toBe("cliError");
  expect(list([web, { remote: "github.com/acme/v2", state: "not_mapped", scope: [] }])).toBe("cliError");
  for (const name of ["Web", "-web", "..", "a/b", "", "x".repeat(65)]) expect(list([{ ...web, name }])).toBe("cliError");
  expect(list([{ ...web, path: "relative" }])).toBe("cliError");
  // macOS takes only a /-path, as before.
  expect(list([{ ...web, path: "C:\\Users\\홍길동\\web app" }])).toBe("cliError");
});

test("reads sources leniently only for well-formed entries", async () => {
  const { projectSources, sourcePrefix } = await import("./source");
  const web = { name: "web", remote: "github.com/acme/web", state: "missing", path: "/code/web", scope: [] };
  expect(projectSources([web], "darwin")).toEqual([web]);
  expect(projectSources([], "darwin")).toEqual([]);
  expect(projectSources([{ ...web, state: "lost" }], "darwin")).toBeUndefined();
  // The CLI prints a drive path on Windows; a POSIX, drive-relative or UNC spelling is not one there.
  const windows = { ...web, path: "C:\\Users\\홍길동\\web app" };
  expect(projectSources([windows], "win32")).toEqual([windows]);
  for (const path of ["/code/web", "C:web", "\\web", "\\\\server\\share"]) expect(projectSources([{ ...web, path }], "win32")).toBeUndefined();
  expect(sourcePrefix(web)).toBe(".doan/sources/web/");
  expect(sourcePrefix({})).toBe(".doan/source/");
});

test("labels source files by the longest matching source root without changing sibling paths", async () => {
  const { sourceLabel } = await import("./source");
  expect(sourceLabel("/src/tokens.css", [{ path: "/src" }])).toBe("source/tokens.css");
  expect(sourceLabel("/src2/tokens.css", [{ path: "/src" }])).toBe("/src2/tokens.css");
  const sources = [{ name: "web", path: "/code/web" }, { name: "web-app", path: "/code/web-app" }, { name: "mobile" }];
  expect(sourceLabel("/code/web/a.css", sources)).toBe("sources/web/a.css");
  expect(sourceLabel("/code/web-app/b/c.css", sources)).toBe("sources/web-app/b/c.css");
  expect(sourceLabel("/code/mobile/x.css", sources)).toBe("/code/mobile/x.css");
  expect(sourceLabel("/code/web", sources)).toBe("/code/web");
  expect(sourceLabel("/code/web/a.css", [])).toBe("/code/web/a.css");
});

test("gives a provider every linked source directory once, sorted, under its permission policy", async () => {
  const { agentDirectories } = await import("./source");
  expect(agentDirectories("codex", "plan", ["/src"])).toEqual([]);
  expect(agentDirectories("codex", "acceptEdits", ["/src"])).toEqual(["/src"]);
  expect(agentDirectories("claude", "default", ["/code/web", "/code/mobile", "/code/web"])).toEqual(["/code/mobile", "/code/web"]);
  expect(agentDirectories("antigravity", "default", [])).toEqual([]);
  for (const provider of ["grok", "copilot"] as const) expect(agentDirectories(provider, "default", ["/src", "/b"])).toEqual([]);
});

test("picks the mapped sources a run may use, with their names", async () => {
  const { linkedSources } = await import("./source");
  expect(linkedSources([
    { name: "web", remote: "github.com/acme/web", state: "mapped", path: "/code/web", scope: [] },
    { name: "mobile", remote: "github.com/acme/mobile", state: "missing", path: "/code/mobile", scope: [] },
    { remote: "github.com/acme/v2", state: "mapped", path: "/code/v2", scope: [] },
  ])).toEqual([{ name: "web", path: "/code/web" }, { path: "/code/v2" }]);
  expect(linkedSources(undefined)).toEqual([]);
});

test("judges two runs' linked sources the same regardless of order", async () => {
  const { sameLinkedSources } = await import("./source");
  const web = { name: "web", path: "/code/web" }, mobile = { name: "mobile", path: "/code/mobile" };
  expect(sameLinkedSources([web, mobile], [mobile, web])).toBe(true);
  expect(sameLinkedSources(undefined, [])).toBe(true);
  expect(sameLinkedSources([web], [web, mobile])).toBe(false);
  expect(sameLinkedSources([web], [{ ...web, path: "/elsewhere" }])).toBe(false);
  expect(sameLinkedSources([web], [{ path: "/code/web" }])).toBe(false);
});

test("reads source names by the CLI's ValidateSourceName rule", () => {
  expect(readFileSync(join(__dirname, "../../../cli/internal/repo/source.go"), "utf8")).toContain(`sourceName = regexp.MustCompile(\`${SOURCE_NAME.source}\`)`);
  expect(SOURCE_NAME.flags).toBe("");
});
