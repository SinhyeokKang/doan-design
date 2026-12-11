import { expect, test, vi } from "vitest";
import cases from "../../../schema/fixtures/open-link/cases.json";
import { linksInArgv, parseOpenLink, openLinkQueue, resolveOpenLink, resolveOpenTarget } from "./deepLinks";
import { groupProjects } from "../renderer/homeCards";
import type { FolderEntry } from "./view";

// A case without a platform is a macOS one.
const platformOf = (item: object) => "platform" in item && item.platform === "win32" ? "win32" : "darwin";
for (const item of cases.build) test(`reads shared link: ${item.name}`, () => {
  expect(parseOpenLink(item.expected, platformOf(item))).toEqual({ root: "readRoot" in item ? item.readRoot : item.root, canvas: item.path, ...("frame" in item ? { frame: item.frame } : {}) });
});
for (const item of cases.accept) test(`reads shared accepted link: ${item.name}`, () => {
  expect(parseOpenLink(item.url, platformOf(item))).toEqual({ root: item.root, canvas: item.path, ...("frame" in item ? { frame: item.frame } : {}) });
});
for (const item of cases.refuse) test(`refuses shared link: ${item.name}`, () => {
  expect(parseOpenLink(item.url, platformOf(item))).toBeNull();
});
test("waits for readiness, keeping only the latest startup URL and consuming it once", () => {
  const deliver = vi.fn(), queue = openLinkQueue(deliver);
  queue.receive("first"); queue.receive("last");
  expect(deliver).not.toHaveBeenCalled();
  queue.ready(); queue.ready();
  expect(deliver.mock.calls).toEqual([["last"]]);
  queue.receive("next");
  expect(deliver.mock.calls).toEqual([["last"], ["next"]]);
});
test("a paused queue holds the latest URL until it is ready again", () => {
  const deliver = vi.fn(), queue = openLinkQueue(deliver);
  queue.ready(); queue.pause();
  queue.receive("first"); queue.receive("last");
  expect(deliver).not.toHaveBeenCalled();
  queue.ready();
  expect(deliver.mock.calls).toEqual([["last"]]);
});
test("navigation requires an exact registered root and listed canvas", () => {
  const url = cases.build[0]!.expected, root = cases.build[0]!.root, canvas = cases.build[0]!.path;
  expect(resolveOpenLink("bad", [])).toEqual({ kind: "malformed" });
  expect(resolveOpenLink(url, [{ path: `${root}/`, kind: "list", canvases: [{ path: canvas }] }])).toEqual({ kind: "unregistered-root" });
  expect(resolveOpenLink(url, [{ path: root, kind: "list", canvases: [] }])).toEqual({ kind: "canvas-not-listed", project: "repo" });
  expect(resolveOpenLink(url, [{ path: root, kind: "list", canvases: [{ path: canvas }] }])).toEqual({ kind: "navigate", root, canvas });
});
// The shared rules `doan open` uses too: the same root and list checks, but a root still being read is its own answer.
test("an open target needs an exact registered root and a listed canvas, and a loading root is not a list refusal", () => {
  const root = "/w/repo", canvas = ".doan/canvases/a.html", link = { root, canvas, frame: "hero" };
  expect(resolveOpenTarget(link, [])).toEqual({ kind: "unregistered-root" });
  expect(resolveOpenTarget(link, [{ path: `${root}/`, kind: "list", canvases: [{ path: canvas }] }])).toEqual({ kind: "unregistered-root" });
  expect(resolveOpenTarget(link, [{ path: root, kind: "list", canvases: [{ path: canvas }] }])).toEqual({ kind: "listed", root, canvas, frame: "hero" });
  expect(resolveOpenTarget({ root, canvas }, [{ path: root, kind: "list", canvases: [{ path: canvas }] }])).toEqual({ kind: "listed", root, canvas });
  expect(resolveOpenTarget(link, [{ path: root, kind: "list", canvases: [{ path: ".doan/canvases/b.html" }] }])).toEqual({ kind: "canvas-not-listed", project: "repo" });
  expect(resolveOpenTarget(link, [{ path: root, kind: "loading" }])).toEqual({ kind: "loading", project: "repo" });
  for (const kind of ["uninitialized", "error", "cliError", "notFound"]) expect(resolveOpenTarget(link, [{ path: root, kind }])).toEqual({ kind: "canvas-not-listed", project: "repo" });
});
test("an open target names a worktree's project by its main checkout, as the sidebar card does", () => {
  const link = { root: "/w/repo-wt", canvas: ".doan/canvases/a.html" };
  const git = { common: "/w/repo/.git", main: "/w/repo" };
  expect(resolveOpenTarget(link, [{ path: "/w/repo-wt", kind: "list", canvases: [], git }])).toEqual({ kind: "canvas-not-listed", project: "repo" });
  expect(resolveOpenTarget(link, [{ path: "/w/repo-wt", kind: "loading", lastCommon: "/w/repo/.git" }, { path: "/w/repo", kind: "list", canvases: [], git }])).toEqual({ kind: "loading", project: "repo" });
});
// The name is `groupProjects`'s, edges included: an empty `git.main` is a value there, and a root with no name segment
// is shown as spelled.
test("an open target's project name is the sidebar card's for every listed root", () => {
  const canvas = ".doan/canvases/a.html";
  const cases = [
    [{ path: "/w/repo-wt", kind: "list" as const, canvases: [], git: { common: "/w/repo/.git", main: "", worktrees: [] } }],
    [{ path: "/", kind: "list" as const, canvases: [] }],
    [{ path: "/w/repo-wt", kind: "loading" as const, lastCommon: "/w/repo/.git" }, { path: "/w/other", kind: "list" as const, canvases: [], git: { common: "/w/repo/.git", main: "", worktrees: [] } }],
  ];
  for (const entries of cases) {
    const root = entries[0]!.path;
    const card = groupProjects(entries as unknown as FolderEntry[], new Map(entries.flatMap(entry => "lastCommon" in entry ? [[entry.path, entry.lastCommon]] : [])))
      .find(candidate => candidate.rows.some(row => row.path === root))!;
    expect(resolveOpenTarget({ root, canvas }, entries)).toMatchObject({ project: card.name });
  }
});
test("a link to a root being read again is still refused as unlisted, as before the split", () => {
  const url = cases.build[0]!.expected, root = cases.build[0]!.root;
  expect(resolveOpenLink(url, [{ path: root, kind: "loading" }])).toEqual({ kind: "canvas-not-listed", project: "repo" });
});

// Links take a canvas in a subfolder like one at the top, by the listing rule (canvasKind), and keep their own refusals.
test("a link to a canvas in a subfolder is read, at any depth", () => {
  for (const canvas of [".doan/ds/inputs/bo-button.html", ".doan/canvases/web/checkout/cart.html", ".doan/ds/web/forms/inputs/select.html"]) {
    const url = `doan://open?root=%2Frepo&canvas=${encodeURIComponent(canvas)}&frame=card`;
    expect(parseOpenLink(url), canvas).toEqual({ root: "/repo", canvas, frame: "card" });
  }
});
test("a link to a subfolder path the listing leaves out, or with a control character or backslash, is malformed", () => {
  for (const canvas of [".doan/ds/.drafts/a.html", ".doan/ds/inputs/.a.html", ".doan/ds/inputs//a.html", ".doan/ds/inputs/a.HTML", ".doan/ds/inputs/../a.html",
    ".doan/ds/inputs/a\\b.html", ".doan/ds/in\u0001puts/a.html", ".doan/ds/in\u007fputs/a.html"]) {
    expect(parseOpenLink(`doan://open?root=%2Frepo&canvas=${encodeURIComponent(canvas)}`), JSON.stringify(canvas)).toBeNull();
  }
});
test("a subfolder canvas opens only when the root lists it", () => {
  const root = "/repo", canvas = ".doan/ds/inputs/bo-button.html", url = `doan://open?root=%2Frepo&canvas=${encodeURIComponent(canvas)}`;
  expect(resolveOpenLink(url, [{ path: root, kind: "list", canvases: [{ path: canvas }] }])).toEqual({ kind: "navigate", root, canvas });
  expect(resolveOpenLink(url, [{ path: root, kind: "list", canvases: [{ path: ".doan/ds/bo-button.html" }, { path: ".doan/ds/forms/bo-button.html" }] }]))
    .toEqual({ kind: "canvas-not-listed", project: "repo" });
  expect(resolveOpenTarget({ root, canvas: ".doan/ds/forms/bo-button.html" }, [{ path: root, kind: "list", canvases: [{ path: canvas }] }]))
    .toEqual({ kind: "canvas-not-listed", project: "repo" });
});

// Windows: the CLI writes the root as C:/… (work_rules.go canvasLink); stored roots use `\`.
test("on Windows reads a drive root with slashes and returns it as stored", () => {
  const link = (root: string) => `doan://open?root=${encodeURIComponent(root)}&canvas=${encodeURIComponent(".doan/canvases/a.html")}`;
  expect(parseOpenLink(link("C:/Users/한 글/repo"), "win32")).toEqual({ root: "C:\\Users\\한 글\\repo", canvas: ".doan/canvases/a.html" });
  for (const root of ["C:\\Users\\repo", "/Users/repo", "C:/Users/../repo", "\\\\server\\share", "//server/share", "C:repo"]) expect(parseOpenLink(link(root), "win32")).toBeNull();
  // The macOS rule is unchanged: a drive root is not one.
  expect(parseOpenLink(link("C:/Users/repo"), "darwin")).toBeNull();
  expect(resolveOpenLink(link("C:/Users/repo"), [{ path: "C:\\Users\\repo", kind: "list", canvases: [{ path: ".doan/canvases/a.html" }] }], "win32"))
    .toEqual({ kind: "navigate", root: "C:\\Users\\repo", canvas: ".doan/canvases/a.html" });
});

// F-LINK-1/2/4: the protocol launch's `doan://open/?…` and a drive letter in either case reach the registered root.
test("on Windows resolves a launch link to the registered root whatever the drive letter's case", () => {
  const listed = (path: string) => [{ path, kind: "list", canvases: [{ path: ".doan/canvases/a.html" }] }];
  for (const stored of ["C:\\Users\\repo", "c:\\Users\\repo"]) {
    for (const url of ["doan://open/?root=C%3A%2FUsers%2Frepo&canvas=.doan%2Fcanvases%2Fa.html", "doan://open?root=c%3A%2FUsers%2Frepo&canvas=.doan%2Fcanvases%2Fa.html"]) {
      expect(resolveOpenLink(url, listed(stored), "win32")).toEqual({ kind: "navigate", root: stored, canvas: ".doan/canvases/a.html" });
    }
    // `doan open` sends the root as given; the navigation names the stored one.
    expect(resolveOpenTarget({ root: "C:\\Users\\repo", canvas: ".doan/canvases/a.html" }, listed(stored), "win32")).toEqual({ kind: "listed", root: stored, canvas: ".doan/canvases/a.html" });
  }
  // Only the drive letter: another folder's case is another root, and macOS compares literally.
  expect(resolveOpenLink("doan://open?root=C%3A%2FUSERS%2Frepo&canvas=.doan%2Fcanvases%2Fa.html", listed("C:\\Users\\repo"), "win32")).toEqual({ kind: "unregistered-root" });
  expect(resolveOpenTarget({ root: "/Users/Repo", canvas: ".doan/canvases/a.html" }, listed("/Users/repo"), "darwin")).toEqual({ kind: "unregistered-root" });
  expect(resolveOpenLink("doan://open/?root=%2FUsers%2Frepo&canvas=.doan%2Fcanvases%2Fa.html", listed("/Users/repo"), "darwin")).toEqual({ kind: "malformed" });
});

test("finds links among a launch's arguments", () => {
  expect(linksInArgv(["C:\\Doan\\Doan.exe", "--doan-launch=background", "doan://open?root=C:%2Fr&canvas=a.html", "--flag"])).toEqual(["doan://open?root=C:%2Fr&canvas=a.html"]);
  expect(linksInArgv(["C:\\Doan\\Doan.exe"])).toEqual([]);
});
