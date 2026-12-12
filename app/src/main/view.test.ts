import { describe, expect, test, vi } from "vitest";
import { parseServePath } from "./serve/path";
import type { FolderState } from "./folderState";
import { canvasRows, folderEntry, openDecision, revealTarget, servingUrl, type FolderEntry } from "./view";

const base = "http://127.0.0.1:4000/t/tok/key/";

describe("canvasRows", () => {
  test("keeps path and id, drops the page title and the listing's comment counts", () => {
    const rows = canvasRows(
      [{ path: ".doan/canvases/a.html", id: "a", title: "Login", width: 1280, frames: [], comments: { open: 2, resolved: 1 } }],
      base,
    );
    expect(rows).toEqual([{ path: ".doan/canvases/a.html", id: "a", width: 1280, frames: [], url: `${base}.doan/canvases/a.html` }]);
  });

  test("drops a row that is not a canvas, such as a folder ls could not read", () => {
    const rows = canvasRows(
      [
        { path: ".doan/canvases/a.html", frames: [] },
        { path: ".doan/canvases/sub", frames: [], error: { code: "unreadable_folder", message: "Cannot read .doan/canvases/sub: permission denied" } },
        { path: ".doan/canvases", frames: [], error: { code: "unreadable_folder", message: "Cannot read .doan/canvases: permission denied" } },
        // A folder named like a canvas is still a folder: its path alone does not tell.
        { path: ".doan/canvases/x.html", frames: [], error: { code: "unreadable_folder", message: "Cannot read .doan/canvases/x.html: permission denied" } },
        { path: ".doan/ds/b.html", frames: [] },
      ],
      base,
    );
    expect(rows.map((row) => row.path)).toEqual([".doan/canvases/a.html", ".doan/ds/b.html"]);
  });

  test("omits absent and non-string ids", () => {
    const rows = canvasRows([{}, { id: 3 }, { id: null }].map((extra) => ({ path: ".doan/canvases/a.html", ...extra })), base);
    for (const row of rows) expect(row).not.toHaveProperty("id");
  });

  test("omits a width that is not a positive safe integer", () => {
    const widths = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "1280", null, undefined, {}];
    const rows = canvasRows(widths.map((width) => ({ path: ".doan/canvases/a.html", width })), base);
    expect(rows).toHaveLength(widths.length);
    for (const row of rows) expect(row).not.toHaveProperty("width");
  });

  test("keeps the largest safe integer width and the smallest positive one", () => {
    const rows = canvasRows(
      [
        { path: ".doan/canvases/a.html", width: 1 },
        { path: ".doan/canvases/b.html", width: Number.MAX_SAFE_INTEGER },
      ],
      base,
    );
    expect(rows.map((row) => row.width)).toEqual([1, Number.MAX_SAFE_INTEGER]);
  });

  test("never carries a title", () => {
    const rows = canvasRows([{ path: ".doan/canvases/b.html", title: "Page title", frames: [], comments: { open: 0, resolved: 0 } }], base);
    expect(rows).toEqual([{ path: ".doan/canvases/b.html", frames: [], url: `${base}.doan/canvases/b.html` }]);
    expect(rows[0]).not.toHaveProperty("title");
  });

  test("passes static frames in document order, empty and duplicate ids included", () => {
    const frames = [{ id: "hero", title: "Hero", implements: "x" }, { id: "" }, { id: "hero" }];
    const rows = canvasRows([{ path: ".doan/canvases/a.html", frames }], base);
    expect(rows[0]?.frames).toEqual([{ id: "hero", title: "Hero" }, { id: "" }, { id: "hero" }]);
    expect(rows[0]).not.toHaveProperty("framesTruncated");
  });

  test("caps static frames at 1,000 and marks the cut", () => {
    const frames = Array.from({ length: 1001 }, (_, index) => ({ id: `f${index}` }));
    const row = canvasRows([{ path: ".doan/canvases/a.html", frames }], base)[0];
    expect(row?.frames).toHaveLength(1000);
    expect(row?.frames?.at(-1)).toEqual({ id: "f999" });
    expect(row?.framesTruncated).toBe(true);
    const exact = canvasRows([{ path: ".doan/canvases/a.html", frames: frames.slice(0, 1000) }], base)[0];
    expect(exact?.frames).toHaveLength(1000);
    expect(exact).not.toHaveProperty("framesTruncated");
  });

  test("clips long static frame ids and titles like the rendered list", () => {
    const long = "x".repeat(250);
    expect(canvasRows([{ path: ".doan/canvases/a.html", frames: [{ id: long, title: long }] }], base)[0]?.frames).toEqual([{ id: "x".repeat(200), title: "x".repeat(200) }]);
  });

  test("passes doan ls's parent and hierarchical number", () => {
    const frames = [{ id: "guide", number: "1" }, { id: "reply", title: "응답", parent: 0, number: "1.1" }, { id: "form", parent: 1, number: "1.1.1" }, { id: "end", number: "2" }];
    expect(canvasRows([{ path: ".doan/canvases/a.html", frames }], base)[0]?.frames).toEqual(frames);
  });

  // A dropped entry shifts the frames after it, as canvasMessage.ts keptIndex maps the rendered list.
  test("maps parents to the kept list when an entry is dropped, and makes a frame whose parent was dropped top-level", () => {
    const frames = [{ id: 7 }, { id: "group", number: "2" }, { id: "screen", parent: 1, number: "2.1" }, { id: "inner", parent: 0, number: "1.1" }, { id: "bad", parent: 9 }, { id: "self", parent: 5 }, { id: "neg", parent: -1 }, { id: "frac", parent: 1.5 }];
    expect(canvasRows([{ path: ".doan/canvases/a.html", frames }], base)[0]?.frames).toEqual([
      { id: "group" }, { id: "screen", parent: 0 }, { id: "inner" }, { id: "bad" }, { id: "self" }, { id: "neg" }, { id: "frac" },
    ]);
  });

  test("leaves out a parent or number of the wrong type", () => {
    const frames = [{ id: "a" }, { id: "b", parent: "0", number: 2 }];
    expect(canvasRows([{ path: ".doan/canvases/a.html", frames }], base)[0]?.frames).toEqual([{ id: "a" }, { id: "b" }]);
  });

  test("drops malformed frame entries and a frames value that is not a list", () => {
    const rows = canvasRows([
      { path: ".doan/canvases/a.html", frames: [null, 3, {}, { id: 4 }, { id: "ok", title: 5 }] },
      { path: ".doan/canvases/b.html", frames: "hero" },
      { path: ".doan/canvases/c.html" },
    ], base);
    expect(rows[0]?.frames).toEqual([{ id: "ok" }]);
    expect(rows[1]).not.toHaveProperty("frames");
    expect(rows[2]).not.toHaveProperty("frames");
  });

  test("drops the CLI numbers of a canvas whose frames lost an entry, keeping them otherwise", () => {
    const rows = canvasRows([
      { path: ".doan/canvases/a.html", frames: [{ number: "1" }, { id: "b", number: "2" }, { id: "c", parent: 1, number: "2.1" }] },
      { path: ".doan/canvases/b.html", frames: [{ id: "a", number: "1" }, { id: "b", parent: 0, number: "1.1" }] },
    ], base);
    expect(rows[0]?.frames).toEqual([{ id: "b" }, { id: "c", parent: 0 }]);
    expect(rows[1]?.frames).toEqual([{ id: "a", number: "1" }, { id: "b", parent: 0, number: "1.1" }]);
  });

  test("keeps the CLI order", () => {
    const rows = canvasRows([{ path: ".doan/canvases/foo.html" }, { path: ".doan/canvases/foo-bar.html" }, { path: ".doan/canvases/a.html" }], base);
    expect(rows.map((row) => row.path)).toEqual([".doan/canvases/foo.html", ".doan/canvases/foo-bar.html", ".doan/canvases/a.html"]);
  });

  test("drops elements without a usable path", () => {
    const rows = canvasRows([null, ".doan/canvases/x.html", 3, [], {}, { path: 7 }, { path: "" }, { path: ".doan/canvases/ok.html" }], base);
    expect(rows.map((row) => row.path)).toEqual([".doan/canvases/ok.html"]);
  });

  test("keeps a row whatever its comment counts hold", () => {
    const rows = canvasRows(
      [
        { path: ".doan/canvases/a.html", comments: { open: -1 } },
        { path: ".doan/canvases/b.html", comments: { open: 1.5 } },
        { path: ".doan/canvases/c.html", comments: { open: "3" } },
        { path: ".doan/canvases/d.html", comments: null },
        { path: ".doan/canvases/e.html", comments: { open: Number.POSITIVE_INFINITY } },
      ],
      base,
    );
    expect(rows.map((row) => row.path)).toHaveLength(5);
    for (const row of rows) expect(row).not.toHaveProperty("open");
  });

  test("ignores a title that is not a string", () => {
    const rows = canvasRows([{ path: ".doan/canvases/a.html", title: 5 }], base);
    expect(rows[0]).not.toHaveProperty("title");
  });

  // A row ls could not read stays in the tree
  // with its error.
  test("keeps unreadable rows with their error, and ignores a comments error", () => {
    const rows = canvasRows([
      { path: ".doan/canvases/a.html", id: "a", frames: [], commentsError: { code: "unreadable_comments", message: ".doan/comments/a.jsonl: permission denied" } },
      { path: ".doan/canvases/b.html", frames: [], error: { code: "unreadable_canvas", message: ".doan/canvases/b.html: permission denied" } },
    ], base);
    expect(rows).toEqual([
      { path: ".doan/canvases/a.html", id: "a", frames: [], url: `${base}.doan/canvases/a.html` },
      { path: ".doan/canvases/b.html", frames: [], error: { code: "unreadable_canvas", message: ".doan/canvases/b.html: permission denied" }, url: `${base}.doan/canvases/b.html` },
    ]);
  });

  test("drops a malformed row error", () => {
    const bad = [null, "boom", { code: 1, message: "m" }, { code: "c" }, { message: "m" }];
    const rows = canvasRows(bad.flatMap((value) => [{ path: ".doan/canvases/a.html", error: value }, { path: ".doan/canvases/a.html", commentsError: value }]), base);
    expect(rows).toHaveLength(bad.length * 2);
    for (const row of rows) {
      expect(row).not.toHaveProperty("error");
      expect(row).not.toHaveProperty("commentsError");
    }
  });
});

describe("servingUrl", () => {
  test("joins the base and a plain path", () => {
    expect(servingUrl(base, ".doan/canvases/a.html")).toBe(`${base}.doan/canvases/a.html`);
  });

  test("encodes each segment so the server decodes it back", () => {
    const rel = ".doan/canvases/한글 #1?.html";
    const url = servingUrl(base, rel);
    expect(url).toBe(`${base}.doan/canvases/${encodeURIComponent("한글 #1?.html")}`);
    expect(parseServePath(new URL(url).pathname, "tok")).toEqual({ folderKey: "key", rel });
  });

  test("keeps a percent sign literal", () => {
    expect(servingUrl(base, ".doan/canvases/100%.html")).toBe(`${base}.doan/canvases/100%25.html`);
  });
});

describe("folderEntry", () => {
  test("marks a list that left out a folder ls could not read, so the renderer never treats it as complete", () => {
    const unreadable = { path: ".doan/ds/inputs", frames: [], error: { code: "unreadable_folder", message: "Cannot read .doan/ds/inputs: permission denied" } };
    expect(folderEntry("/repo", { kind: "list", root: "/repo", scope: [], canvases: [{ path: ".doan/ds/a.html" }, unreadable] }, base, 0)).toMatchObject({ kind: "list", unreadableFolder: true });
    expect(folderEntry("/repo", { kind: "list", root: "/repo", scope: [], canvases: [{ path: ".doan/ds/a.html", error: { code: "read_failed", message: "x" } }] }, base, 0)).not.toHaveProperty("unreadableFolder");
  });
  test("narrows a list into rows and carries the served revision", () => {
    const entry = folderEntry("/repo", { kind: "list", root: "/repo", scope: [".doan/canvases"], canvases: [{ path: ".doan/canvases/a.html" }] }, base, 3);
    expect(entry).toEqual({ path: "/repo", kind: "list", servedRev: 3, canvases: [{ path: ".doan/canvases/a.html", url: `${base}.doan/canvases/a.html` }] });
  });

  test("passes git through and adds file mtimes with the newest as changedAt", () => {
    const git = { common: "/repo/.git", main: "/repo", branch: "main", worktrees: ["/repo"] };
    const view = { kind: "list" as const, root: "/repo", scope: [".doan/canvases"], canvases: [{ path: ".doan/canvases/a.html" }, { path: ".doan/canvases/b.html" }, { path: ".doan/canvases/gone.html" }], git };
    const mtimes = new Map([[".doan/canvases/a.html", 100], [".doan/canvases/b.html", 300]]);
    const entry = folderEntry("/repo", view, base, 0, mtimes);
    expect(entry).toMatchObject({ kind: "list", git, changedAt: 300 });
    if (entry.kind !== "list") throw new Error("not a list");
    expect(entry.canvases.map((row) => row.mtimeMs)).toEqual([100, 300, undefined]);
    // A canvas deleted between `doan ls` and the stat has no key at all.
    expect(entry.canvases[2]).not.toHaveProperty("mtimeMs");
  });

  test("passes the storage mode and its reason through, and leaves both out when ls sent none", () => {
    const local = folderEntry("/repo", { kind: "list", root: "/repo", scope: [], canvases: [], storage: "local" }, base, 0);
    expect(local).toEqual({ path: "/repo", kind: "list", servedRev: 0, canvases: [], storage: "local" });
    expect(folderEntry("/repo", { kind: "list", root: "/repo", scope: [], canvases: [], storage: "repo", storageReason: "not_git" }, base, 0)).toMatchObject({ storage: "repo", storageReason: "not_git" });
    const older = folderEntry("/repo", { kind: "list", root: "/repo", scope: [], canvases: [] }, base, 0);
    expect(older).not.toHaveProperty("storage");
    expect(older).not.toHaveProperty("storageReason");
  });

  test("leaves changedAt out without canvases or mtimes", () => {
    const empty = folderEntry("/repo", { kind: "list", root: "/repo", scope: [], canvases: [] }, base, 0, new Map());
    expect(empty).not.toHaveProperty("changedAt");
    expect(empty).not.toHaveProperty("git");
    const unread = folderEntry("/repo", { kind: "list", root: "/repo", scope: [], canvases: [{ path: ".doan/canvases/a.html" }] }, base, 0);
    expect(unread).not.toHaveProperty("changedAt");
  });

  test("leaves out an older doan's orphans", () => {
    const orphans = [{ id: "old", file: ".doan/comments/old.jsonl", comments: { open: 1, resolved: 0 }, uncertain: false }];
    // The value an older CLI sends, cast past FolderState's shape on purpose.
    const state = { kind: "list", root: "/repo", scope: [], canvases: [], orphans } as FolderState;
    expect(folderEntry("/repo", state, base, 0)).toEqual({ path: "/repo", kind: "list", servedRev: 0, canvases: [] });
  });

  // Only a list is served, so only a list has a revision to reload on.
  test("passes the other states through without a served revision", () => {
    expect(folderEntry("/r", { kind: "uninitialized" }, base, 3)).toEqual({ path: "/r", kind: "uninitialized" });
    // Outside Git the setup screens show the .git/ Keep out of Git would create.
    expect(folderEntry("/r", { kind: "uninitialized", notGit: true }, base, 3)).toEqual({ path: "/r", kind: "uninitialized", notGit: true });
    expect(folderEntry("/r", { kind: "error", message: "bad config", config: "/r/.doan/config.json" }, base, 3))
      .toEqual({ path: "/r", kind: "error", message: "bad config", config: "/r/.doan/config.json" });
    // A parent's config named through the upward re-read is carried as the CLI named it.
    expect(folderEntry("/r/sub", { kind: "error", message: "bad config", config: "/r/.doan/config.json" }, base, 3))
      .toEqual({ path: "/r/sub", kind: "error", message: "bad config", config: "/r/.doan/config.json" });
    // A config in a newer format stays marked so the overlay does not call the file faulty.
    expect(folderEntry("/r", { kind: "error", message: "v 9", config: "/r/.doan/config.json", newer: true }, base, 3))
      .toEqual({ path: "/r", kind: "error", message: "v 9", config: "/r/.doan/config.json", newer: true });
    // The code tells main the CLI answered; the entry the renderer gets keeps its shape.
    expect(folderEntry("/r", { kind: "cliError", reason: "permission denied", code: "internal_error" }, base, 3))
      .toEqual({ path: "/r", kind: "cliError", reason: "permission denied" });
    expect(folderEntry("/r", { kind: "cliError", reason: "spawn doan ENOENT" }, base, 3))
      .toEqual({ path: "/r", kind: "cliError", reason: "spawn doan ENOENT" });
    expect(folderEntry("/r", { kind: "notFound" }, base, 3)).toEqual({ path: "/r", kind: "notFound" });
  });
});

describe("revealTarget", () => {
  const config = "/code/acme/.doan/config.json";
  const error: FolderEntry = { path: "/code/acme/web", kind: "error", message: "bad", config };
  test("a Config error selects the config the CLI named while something is there, else the root", () => {
    expect(revealTarget(error, path => path === config)).toBe(config);
    expect(revealTarget(error, () => false)).toBe("/code/acme/web");
  });
  test("every other state selects the root without looking", () => {
    const exists = vi.fn(() => true);
    for (const entry of [{ path: "/r", kind: "cliError", reason: "x" }, { path: "/r", kind: "uninitialized" }, { path: "/r", kind: "notFound" }, { path: "/r", kind: "loading" },
      { path: "/r", kind: "list", canvases: [], servedRev: 0 }] as FolderEntry[]) expect(revealTarget(entry, exists)).toBe("/r");
    expect(exists).not.toHaveBeenCalled();
  });
});

describe("openDecision", () => {
  const listed: FolderState = { kind: "list", root: "/broken", scope: [], canvases: [] };
  const broken: FolderState = { kind: "error", message: "bad config", config: "/broken/.doan/config.json" };
  const noRepo: FolderState = { kind: "uninitialized" };
  const noCli: FolderState = { kind: "cliError", reason: "spawn doan ENOENT" };
  // A failure that is not about a config file: Go read the folder as a root but could not finish.
  const unreadable: FolderState = { kind: "cliError", reason: "open /repo/.doan/canvases/sub: permission denied", code: "internal_error" };

  test("a listed repo is stored by its root, even when a subfolder was picked", () => {
    expect(openDecision({ kind: "list", root: "/repo", scope: [], canvases: [] }, "/repo/.doan/canvases/sub", null)).toEqual({ store: "/repo" });
  });

  test("a folder outside any repo is stored as picked", () => {
    expect(openDecision(noRepo, "/plain", null)).toEqual({ store: "/plain" });
  });

  // The second run is `doan ls --repo <picked>`: Go, not TS, says whether the
  // picked folder is itself a repo root.
  test("a failing pick is stored when the CLI reads it as a repo root", () => {
    expect(openDecision(broken, "/broken", broken)).toEqual({ store: "/broken" });
    expect(openDecision(broken, "/broken", listed)).toEqual({ store: "/broken" });
    expect(openDecision(noCli, "/repo", broken)).toEqual({ store: "/repo" });
    expect(openDecision(unreadable, "/repo", unreadable)).toEqual({ store: "/repo" });
    expect(openDecision(noCli, "/repo", unreadable)).toEqual({ store: "/repo" });
  });

  // The refusal follows the first run's kind, so a failure that is not about a config file is a CLI error.
  test("a non-config failure that is not a repo root is refused as a CLI error", () => {
    expect(openDecision(unreadable, "/repo/doan", noRepo)).toEqual({ refuse: "doan command error: open /repo/.doan/canvases/sub: permission denied" });
    expect(openDecision(unreadable, "/repo/doan", noCli)).toEqual({ refuse: "doan command error: open /repo/.doan/canvases/sub: permission denied" });
  });

  // Without a root the picked folder may be a subfolder; stored as is, it would
  // read as "not initialized" and invite a nested `doan init`.
  test("a failing pick that is not a repo root is refused with the first run's reason", () => {
    expect(openDecision(broken, "/broken/doan", noRepo)).toEqual({ refuse: "bad config" });
    expect(openDecision(noCli, "/repo/doan", noRepo)).toEqual({ refuse: "doan command error: spawn doan ENOENT" });
    expect(openDecision({ kind: "cliError", reason: "" }, "/repo/doan", noRepo)).toEqual({ refuse: "doan command error" });
  });

  test("a failing pick is refused when the CLI cannot say whether it is a root", () => {
    expect(openDecision(broken, "/broken/doan", noCli)).toEqual({ refuse: "bad config" });
    expect(openDecision(noCli, "/repo", noCli)).toEqual({ refuse: "doan command error: spawn doan ENOENT" });
  });

  test("a failing pick without a second run is refused", () => {
    expect(openDecision(broken, "/broken", null)).toEqual({ refuse: "bad config" });
  });
});

describe("canvas documents", () => {
  const folderBase = "http://127.0.0.1:4000/t/tok/0123456789abcdef0123456789abcdef/";
  const docBase = "http://127.0.0.1:4000/t/tok/_doan/doc/0123456789abcdef0123456789abcdef/";

  test("lists ls docs in meta order with a document page URL only when there is no problem", () => {
    const [row] = canvasRows([{ path: ".doan/canvases/a.html", frames: [], docs: [
      { path: ".doan/canvases/a.spec.md", title: "Spec" },
      { path: ".doan/canvases/gone.md", title: "gone.md", problem: "missing" },
      { path: ".doan/assets/docs/%2e%2e/b #1.md", title: "B" },
      { path: "/etc/passwd", title: "passwd", problem: "not_served" },
    ] }], folderBase);
    expect(row!.docs).toEqual([
      { path: ".doan/canvases/a.spec.md", title: "Spec", url: `${docBase}.doan/canvases/a.spec.md` },
      { path: ".doan/canvases/gone.md", title: "gone.md", problem: "missing" },
      { path: ".doan/assets/docs/%2e%2e/b #1.md", title: "B", url: `${docBase}.doan/assets/docs/%252e%252e/b%20%231.md` },
      { path: "/etc/passwd", title: "passwd", problem: "not_served" },
    ]);
  });

  test("an unknown problem reads as unreadable, malformed entries are dropped, and an older doan lists none", () => {
    const [row] = canvasRows([{ path: ".doan/canvases/a.html", frames: [], docs: [
      { path: ".doan/canvases/a.md", title: "A", problem: "too_new" }, { path: 1, title: "x" }, { path: "", title: "x" }, { path: "b.md" }, null,
    ] }], folderBase);
    expect(row!.docs).toEqual([{ path: ".doan/canvases/a.md", title: "A", problem: "unreadable" }]);
    expect(canvasRows([{ path: ".doan/canvases/a.html", frames: [] }], folderBase)[0]!.docs).toBeUndefined();
  });

  // The page asks the raw route, whose 413 or 415 tells the panel which of the reasons ls folds into "unreadable".
  test("an unreadable document still gets its page URL, so the page can say why", () => {
    const [row] = canvasRows([{ path: ".doan/canvases/a.html", frames: [], docs: [{ path: ".doan/canvases/log.md", title: "Log", problem: "unreadable" }] }], folderBase);
    expect(row!.docs).toEqual([{ path: ".doan/canvases/log.md", title: "Log", problem: "unreadable", url: `${docBase}.doan/canvases/log.md` }]);
  });

  test("keeps at most 32 documents, as the CLI does", () => {
    const docs = Array.from({ length: 40 }, (_, i) => ({ path: `.doan/canvases/d${i}.md`, title: `D${i}` }));
    expect(canvasRows([{ path: ".doan/canvases/a.html", frames: [], docs }], folderBase)[0]!.docs).toHaveLength(32);
  });
});
