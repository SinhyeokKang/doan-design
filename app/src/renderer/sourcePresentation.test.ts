import { expect, test } from "vitest";
import type { ProjectSource } from "../main/source";
import { alreadyLinked, linkedRepositories, removeSourceCopy, sourceActionLabels, sourceId, sourceProviderNote, sourceRowView, sourceWriteError } from "./sourcePresentation";

const HOME = "/Users/alex";
const web: ProjectSource = { name: "web", remote: "github.com/acme/web", state: "mapped", path: "/Users/alex/code/web", scope: [] };
const mobile: ProjectSource = { name: "mobile", remote: "github.com/acme/mobile", state: "missing", path: "/Users/alex/code/mobile", scope: [] };
const v2: ProjectSource = { remote: "github.com/acme/web", state: "mapped", path: "/Users/alex/code/web", scope: [] };

test("Grok Build explains how to read the linked source in Ask first", () => {
  expect(sourceProviderNote("grok", 1, "default")).toBe("Grok Build can read files in the linked source folder by absolute path.");
  expect(sourceProviderNote("grok", 0, "default")).toBeNull();
  expect(sourceProviderNote("grok", 1, "plan")).toBeNull();
});

test("the other providers keep their linked-source guidance", () => {
  expect(sourceProviderNote("copilot", 1, "plan")).toBe("GitHub Copilot may ask for approval when accessing the linked source folder.");
  expect(sourceProviderNote("copilot", 1, "bypass")).toBeNull();
  for (const provider of ["claude", "codex", "antigravity"] as const) {
    expect(sourceProviderNote(provider, 1, "default")).toBeNull();
  }
});

test("two or more mapped sources make the provider notes plural", () => {
  expect(sourceProviderNote("grok", 2, "default")).toBe("Grok Build can read files in the linked source folders by absolute path.");
  expect(sourceProviderNote("copilot", 3, "plan")).toBe("GitHub Copilot may ask for approval when accessing the linked source folders.");
});

test("a source's identifier is its name, else its remote, as main validates it", () => {
  expect(sourceId(web)).toBe("web");
  expect(sourceId(v2)).toBe("github.com/acme/web");
});

test("a v3 row has the name, then the repository and this Mac's folder; a problem row keeps both and says the state", () => {
  expect(sourceRowView(web, HOME)).toEqual({ name: "web", line: "acme/web · ~/code/web", problem: false });
  expect(sourceRowView(mobile, HOME)).toEqual({ name: "mobile", line: "acme/mobile · Folder not found at ~/code/mobile.", problem: true });
  expect(sourceRowView({ ...web, state: "not_mapped" }, HOME)).toEqual({ name: "web", line: "acme/web · Not linked on this Mac.", problem: true });
  expect(sourceRowView({ name: "tokens", remote: "github.com/acme/tokens", state: "mismatch", path: "/Users/alex/code/tokens", scope: [] }, HOME))
    .toEqual({ name: "tokens", line: "acme/tokens · ~/code/tokens is a different repository.", problem: true });
  // Configured but not listed yet (a write's config before the next listing): the repository alone.
  expect(sourceRowView({ name: "web", remote: "github.com/acme/web" }, HOME)).toEqual({ name: "web", line: "acme/web", problem: false });
});

test("an unnamed source uses the repository basename as its title and shares named row copy", () => {
  expect(sourceRowView(v2, HOME)).toEqual({ name: "web", line: "acme/web · ~/code/web", problem: false });
  expect(sourceRowView({ ...v2, state: "missing" }, HOME)).toEqual({ name: "web", line: "acme/web · Folder not found at ~/code/web.", problem: true });
  expect(sourceRowView({ ...v2, state: "not_mapped" }, HOME)).toEqual({ name: "web", line: "acme/web · Not linked on this Mac.", problem: true });
  expect(sourceRowView({ ...v2, state: "mismatch" }, HOME)).toEqual({ name: "web", line: "acme/web · ~/code/web is a different repository.", problem: true });
});

test("row buttons name their source", () => {
  expect(sourceActionLabels(web)).toEqual({ change: "Change folder for web", locate: "Locate folder for web", remove: "Remove the web source" });
  expect(sourceActionLabels(v2)).toEqual({ change: "Change folder for acme/web", locate: "Locate folder for acme/web", remove: "Remove the acme/web source" });
});

test("the Remove confirmation names the source and its repository, and adds the paths that point into it", () => {
  const none = { tokenCss: ".doan/assets/tokens.css", serve: [".doan/sources/web/public"] };
  expect(removeSourceCopy({ name: "mobile", remote: "github.com/acme/mobile" }, none)).toEqual({
    title: "Remove the mobile source?", description: "Canvases will no longer load files from acme/mobile. The folder on disk stays.",
  });
  expect(removeSourceCopy({ remote: "github.com/acme/web" }, { tokenCss: null, serve: [] })).toEqual({
    title: "Remove the acme/web source?", description: "Canvases will no longer load files from acme/web. The folder on disk stays.",
  });
  const both = { tokenCss: ".doan/sources/mobile/tokens.css", serve: [".doan/sources/mobile/icons", ".doan/sources/web/public"] };
  expect(removeSourceCopy({ name: "mobile", remote: "github.com/acme/mobile" }, both).description)
    .toBe("Canvases will no longer load files from acme/mobile. The folder on disk stays. Token CSS and 1 shared path point into mobile; they will stop loading.");
  expect(removeSourceCopy({ name: "mobile", remote: "github.com/acme/mobile" }, { tokenCss: ".doan/sources/mobile/tokens.css", serve: [] }).description)
    .toMatch(/ Token CSS points into mobile; it will stop loading\.$/);
  expect(removeSourceCopy({ name: "mobile", remote: "github.com/acme/mobile" }, { tokenCss: null, serve: [".doan/sources/mobile/a", ".doan/sources/mobile/b"] }).description)
    .toMatch(/ 2 shared paths point into mobile; they will stop loading\.$/);
  expect(removeSourceCopy({ name: "mobile", remote: "github.com/acme/mobile" }, { tokenCss: null, serve: [".doan/sources/mobile/a"] }).description)
    .toMatch(/ 1 shared path points into mobile; it will stop loading\.$/);
  // A v2 source's paths live under .doan/source/; a v3 name that only shares a prefix does not count.
  expect(removeSourceCopy({ remote: "github.com/acme/web" }, { tokenCss: ".doan/source/tokens.css", serve: [] }).description)
    .toMatch(/ Token CSS points into acme\/web; it will stop loading\.$/);
  expect(removeSourceCopy({ name: "web", remote: "github.com/acme/web" }, { tokenCss: ".doan/sources/web-2/tokens.css", serve: [] }).description)
    .toBe("Canvases will no longer load files from acme/web. The folder on disk stays.");
});

test("a folder's repositories already in the project are found whatever the remote's spelling", () => {
  const repositories = [{ remote: "acme/web", names: ["origin"] }, { remote: "acme/web-legacy", names: ["legacy"] }];
  expect(linkedRepositories(repositories, [{ name: "web", remote: "github.com/Acme/Web" }])).toEqual(["acme/web"]);
  expect(linkedRepositories(repositories, [])).toEqual([]);
  expect(alreadyLinked({ name: "web", remote: "github.com/acme/web" })).toBe("acme/web is already linked as web. To use another folder for it, choose Change on its row.");
  expect(alreadyLinked({ remote: "github.com/acme/web" })).toBe("acme/web is already linked. To use another folder for it, choose Change on its row.");
});

test("source write refusals read as sentences, the new ones included", () => {
  expect(sourceWriteError("Source folder refused: source_overlap", "/Users/alex/code/web/app", HOME)).toBe("The source folder can’t be inside another linked source folder or contain one.");
  expect(sourceWriteError("Source folder refused: not_repository", "/Users/alex/code/x", HOME)).toBe("~/code/x isn’t the top folder of a Git repository.");
  for (const message of ["Source folder refused: missing", "Source folder cannot be resolved"]) {
    expect(sourceWriteError(message, "/Users/alex/code/x", HOME)).toBe("~/code/x no longer exists. Choose another folder.");
  }
  expect(sourceWriteError("Source folder does not match the requested GitHub repository", "/Users/alex/code/x", HOME, mobile)).toBe("~/code/x has no remote for github.com/acme/mobile. Choose a folder of that repository.");
  expect(sourceWriteError("Source repository is already linked", "/Users/alex/code/x", HOME, undefined, { name: "web", remote: "github.com/acme/web" }))
    .toBe("acme/web is already linked as web. To use another folder for it, choose Change on its row.");
  expect(sourceWriteError("Source repository is already linked", "/Users/alex/code/x", HOME)).toBe("Source repository is already linked");
  expect(sourceWriteError("A project can link at most 32 source repositories", "/x", HOME)).toBe("A project can link at most 32 source repositories");
});
