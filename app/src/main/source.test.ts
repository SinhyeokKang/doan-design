import { expect, test } from "vitest";
import { folderState } from "./folderState";
import { folderEntry } from "./view";
import { sourceRepositories } from "./onboarding/repository";

test("passes the CLI's two serving scopes and source state to the project entry", () => {
  const source = { remote: "github.com/acme/store", state: "mapped", path: "/src", scope: ["tokens.css"] };
  const view = folderState({ exitCode: 0, timedOut: false, stderr: "", stdout: JSON.stringify({ v: 1, ok: true, result: { root: "/design", scope: [], canvases: [], source } }) });
  expect(folderEntry("/design", view, "", 0)).toMatchObject({ source });
});

test("groups GitHub remotes by identity and keeps the first-seen order and remote names", () => {
  expect(sourceRepositories([
    { name: "origin", url: "git@github.com:acme/store.git" },
    { name: "vendor", url: "https://example.test/team/store" },
    { name: "upstream", url: "https://github.com/team/store" },
    { name: "backup", url: "https://github.com/Acme/Store" },
  ])).toEqual([{ remote: "acme/store", names: ["origin", "backup"] }, { remote: "team/store", names: ["upstream"] }]);
});

test("labels source files without changing sibling paths and keeps provider permissions", async () => {
  const { sourceLabel, sourceNoticeState, agentDirectories } = await import("./source");
  expect(sourceLabel("/src/tokens.css", "/src")).toBe("source/tokens.css");
  expect(sourceLabel("/src2/tokens.css", "/src")).toBe("/src2/tokens.css");
  expect(agentDirectories("codex", "plan", "/src")).toEqual([]);
  expect(agentDirectories("codex", "acceptEdits", "/src")).toEqual(["/src"]);
  for (const provider of ["cursor", "copilot"] as const) expect(agentDirectories(provider, "default", "/src")).toEqual([]);
  expect(sourceNoticeState({ remote: "github.com/demo/shop", state: "not_mapped", scope: [] })).toContain("demo/shop");
});
