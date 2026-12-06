import { expect, test } from "vitest";
import { sidebarSection } from "./sidebarSnapshot";
import type { FolderEntry } from "./view";

const list = (path: string, canvases: string[], common?: string): FolderEntry => ({ path, kind: "list", servedRev: 0, canvases: canvases.map(path => ({ path, url: `u-${path}` })), ...(common ? { git: { common, rel: "" } as never } : {}) });
const entries: FolderEntry[] = [
  list("/w/app", [".doan/ds/inputs/b.html", ".doan/canvases/flows/a.html"], "/w/app/.git"),
  list("/w/app-feature", [".doan/ds/inputs/b.html", ".doan/canvases/extra/x.html"], "/w/app/.git"),
  { path: "/w/reading", kind: "loading" },
  { path: "/w/broken", kind: "notFound" },
];
const card = (patch: object = {}) => ({ key: "/w/app/.git//", roots: ["/w/app", "/w/app-feature"], selectedRoot: "/w/app", state: "listed", expanded: true,
  folders: [".doan/canvases/flows"], sort: [{ path: ".doan/ds", order: "name", own: true }], ...patch });
const snapshot = (cards: unknown[], patch: object = {}) => ({ cards, reorderable: true, collapsible: false, ...patch });

test("no snapshot yet is not ready", () => {
  expect(sidebarSection(null, entries)).toEqual({ ready: false });
});

test("a well-formed snapshot is returned in card order with its state read from main's list", () => {
  expect(sidebarSection(snapshot([card(), card({ key: "/w/reading", roots: ["/w/reading"], selectedRoot: "/w/reading", state: "listed", folders: [], sort: [] })]), entries)).toEqual({
    ready: true, reorderable: true, collapsible: false,
    cards: [card(), { key: "/w/reading", roots: ["/w/reading"], selectedRoot: "/w/reading", state: "loading", expanded: true, folders: [], sort: [] }],
  });
  expect(sidebarSection(snapshot([card({ key: "/w/broken", roots: ["/w/broken"], selectedRoot: "/w/broken", folders: [], sort: [] })]), entries))
    .toMatchObject({ cards: [{ state: "problem" }] });
});

test("paths main's list does not show for the card's shown worktree are dropped, and unregistered roots with them", () => {
  const section = sidebarSection(snapshot([card({
    roots: ["/w/app", "/w/app-feature", "/w/elsewhere"],
    folders: [".doan/canvases/flows", ".doan/canvases/extra", ".doan/ds", "../../etc", ".doan/canvases/flows/a.html"],
    sort: [{ path: ".doan/ds", order: "name", own: true }, { path: ".doan/canvases/extra", order: "name", own: true }, { path: "/abs", order: "name", own: true }, { path: ".doan/ds/inputs", order: "sideways", own: true }],
  })]), entries);
  expect(section).toMatchObject({ cards: [{ roots: ["/w/app", "/w/app-feature"], folders: [".doan/canvases/flows"], sort: [{ path: ".doan/ds", order: "name", own: true }] }] });
});

test("a card with no registered root, a key main cannot derive, or a malformed card is dropped; a malformed snapshot is not ready", () => {
  expect(sidebarSection(snapshot([card({ roots: ["/w/elsewhere"], selectedRoot: "/w/elsewhere" })]), entries)).toMatchObject({ cards: [] });
  expect(sidebarSection(snapshot([card({ key: "free text" })]), entries)).toMatchObject({ cards: [] });
  expect(sidebarSection(snapshot([card({ expanded: "yes" })]), entries)).toMatchObject({ cards: [] });
  // A shown worktree outside the card's roots falls back to its first root.
  expect(sidebarSection(snapshot([card({ selectedRoot: "/w/other" })]), entries)).toMatchObject({ cards: [{ selectedRoot: "/w/app" }] });
  expect(sidebarSection({ cards: "x", reorderable: true, collapsible: true }, entries)).toEqual({ ready: false });
  expect(sidebarSection(snapshot([], { reorderable: 1 }), entries)).toEqual({ ready: false });
});
