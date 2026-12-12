import { describe, expect, test } from "vitest";
import { classifyDesignChange, docChanges } from "./designChange";

const quiet = (...revPaths: string[]) => ({ bumpServed: false, revPaths });
const bump = (...revPaths: string[]) => ({ bumpServed: true, revPaths });
// Most cases are about names inside one canvas directory; the watcher reports them repo-relative.
const classify = (names: readonly string[]) => classifyDesignChange(names.map((name) => `.doan/canvases/${name}`));

describe("classifyDesignChange", () => {
  test("an unknown name set bumps with no row revisions", () => {
    expect(classifyDesignChange(null)).toEqual(bump());
  });

  test("an empty name set changes nothing", () => {
    expect(classify([])).toEqual(quiet());
  });

  test("canvas paths only bump their rows", () => {
    expect(classify(["a.html"])).toEqual(quiet(".doan/canvases/a.html"));
    expect(classify(["account/profile.html", "deep/er/x.html"])).toEqual(quiet(".doan/canvases/account/profile.html", ".doan/canvases/deep/er/x.html"));
  });

  test("only a lower-case .html is a canvas name, so another case bumps like any other file", () => {
    expect(classify(["A.HTML", "b.Html"])).toEqual(bump());
  });

  test("a name listed twice counts once", () => {
    expect(classify(["a.html", "a.html"])).toEqual(quiet(".doan/canvases/a.html"));
  });

  // A rename arrives as both names; creation and deletion as one each.
  test("create, delete and rename pairs stay row-only", () => {
    expect(classify(["old.html", "sub/new.html"])).toEqual(quiet(".doan/canvases/old.html", ".doan/canvases/sub/new.html"));
  });

  test.each([
    ["a stylesheet", "theme.css"],
    ["a script", "lib/app.js"],
    ["an image", "img/logo.png"],
    [".htm", "legacy.htm"],
    ["a directory name", "account"],
    ["a dot file", ".a.html"],
    ["a file in a dot folder", ".cache/a.html"],
    ["a dot folder deeper down", "sub/.hidden/a.html"],
    ["an empty name", ""],
  ])("%s bumps the served revision", (_name, name) => {
    expect(classify([name]).bumpServed).toBe(true);
  });

  test("canvas names still get row revisions when another name bumps", () => {
    expect(classify(["a.html", "theme.css"])).toEqual(bump(".doan/canvases/a.html"));
    expect(classify([".cache/x.html", "b.html"])).toEqual(bump(".doan/canvases/b.html"));
  });

  describe("temporary siblings of a saved canvas", () => {
    test.each([
      ["Claude Code Write/Edit", "a.html.tmp.48213.1f9c0a2b3d4e5f60"],
      ["a Node atomic write with a leading dot", ".a.html.tmp-48213"],
      ["a plain .tmp", "a.html.tmp"],
    ])("%s is left out when the canvas is in the same set", (_name, temp) => {
      expect(classify([temp, "a.html"])).toEqual(quiet(".doan/canvases/a.html"));
    });

    test("works in a subfolder", () => {
      expect(classify(["sub/b.html.tmp.1.ab", "sub/b.html"])).toEqual(quiet(".doan/canvases/sub/b.html"));
      expect(classify(["sub/.b.html.tmp-1", "sub/b.html"])).toEqual(quiet(".doan/canvases/sub/b.html"));
    });

    test("matches the temporary name without case", () => {
      expect(classify(["A.HTML.TMP", "a.html"])).toEqual(quiet(".doan/canvases/a.html"));
    });

    test("needs the canvas in the same folder", () => {
      expect(classify(["other/a.html.tmp.1.ab", "a.html"])).toEqual(bump(".doan/canvases/a.html"));
      expect(classify(["a.html.tmp.1.ab", "other/a.html"])).toEqual(bump(".doan/canvases/other/a.html"));
    });

    test("bumps when the temporary name comes alone", () => {
      expect(classify(["a.html.tmp.48213.1f9c0a2b3d4e5f60"])).toEqual(bump());
      expect(classify([".a.html.tmp-48213"])).toEqual(bump());
    });

    test("needs the canvas basename followed by .tmp", () => {
      expect(classify(["ba.html.tmp.1", "a.html"]).bumpServed).toBe(true);
      expect(classify(["a.html.bak", "a.html"]).bumpServed).toBe(true);
      expect(classify(["..a.html.tmp", "a.html"]).bumpServed).toBe(true);
    });

    test("never pairs with a name that is not a canvas", () => {
      expect(classify([".a.html.tmp-1", ".a.html"]).bumpServed).toBe(true);
      expect(classify(["a.htm.tmp.1", "a.htm"]).bumpServed).toBe(true);
    });

    test("another non-canvas name in the set still bumps", () => {
      expect(classify(["a.html.tmp.1.ab", "a.html", "theme.css"])).toEqual(bump(".doan/canvases/a.html"));
    });
  });

  describe("repo-relative paths from both canvas directories", () => {
    test(".doan/ds/ canvases bump only their rows", () => {
      expect(classifyDesignChange([".doan/ds/button.html", ".doan/ds/forms/input.html"])).toEqual(quiet(".doan/ds/button.html", ".doan/ds/forms/input.html"));
    });

    test("the same file name in the two directories is two rows", () => {
      expect(classifyDesignChange([".doan/canvases/a.html", ".doan/ds/a.html"])).toEqual(quiet(".doan/canvases/a.html", ".doan/ds/a.html"));
    });

    test.each([
      ["a .doan/ds/ stylesheet", ".doan/ds/tokens.css"],
      ["a .doan/ds/ dot file", ".doan/ds/.a.html"],
      ["the .doan/ds directory itself", ".doan/ds"],
      ["a look-alike directory", ".doan/dsx/a.html"],
    ])("%s bumps the served revision", (_label, path) => {
      expect(classifyDesignChange([path])).toEqual(bump());
    });

    test("a temporary sibling pairs only with the canvas in its own directory", () => {
      expect(classifyDesignChange([".doan/ds/a.html.tmp.1.ab", ".doan/ds/a.html"])).toEqual(quiet(".doan/ds/a.html"));
      expect(classifyDesignChange([".doan/ds/a.html.tmp.1.ab", ".doan/canvases/a.html"])).toEqual(bump(".doan/canvases/a.html"));
    });
  });
});

describe("documents", () => {
  test("a .md change never reloads a canvas: its path goes to the shell to classify", () => {
    expect(classify(["app/home.spec.md"])).toEqual({ bumpServed: false, revPaths: [] });
    expect(classifyDesignChange(["docs/guide.md", ".doan/assets/brief.md"])).toEqual({ bumpServed: false, revPaths: [] });
  });

  test("an atomic save's temp sibling pairs with the document", () => {
    expect(classify(["a.md.tmp.123.ab", "a.md"])).toEqual({ bumpServed: false, revPaths: [] });
    expect(classify([".a.md.tmp-77", "a.md"]).bumpServed).toBe(false);
    expect(classify(["a.md.tmp.123.ab"]).bumpServed).toBe(true);
  });

  test("an upper-case .MD is no document and reloads as any other file", () => {
    expect(classify(["notes.MD"])).toEqual(bump());
  });

  test("a document beside an image still reloads for the image", () => {
    expect(classify(["a.md", "logo.png"])).toEqual({ bumpServed: true, revPaths: [] });
  });
});

describe("docChanges", () => {
  const listed = [{ path: "a.md" }, { path: "b.md", problem: "missing" }, { path: "a.md" }, { path: "c.md", problem: "unreadable" }];

  test("a bound document's content change redraws it without a new listing, and one with a problem re-reads it", () => {
    expect(docChanges(["a.md"], listed, () => true)).toEqual({ revs: ["a.md"], reread: false });
    expect(docChanges(["c.md"], listed, () => true)).toEqual({ revs: ["c.md"], reread: true });
  });

  test("a bound document that came or went reads the listing again", () => {
    expect(docChanges(["a.md"], listed, () => false)).toEqual({ revs: ["a.md"], reread: true });
    expect(docChanges(["b.md"], listed, () => true)).toEqual({ revs: ["b.md"], reread: true });
  });

  test("an unbound .md changes nothing", () => {
    expect(docChanges(["other.md", "A.md"], listed, () => { throw new Error("not asked"); })).toEqual({ revs: [], reread: false });
  });

  test("two canvases binding one document give it one revision", () => {
    expect(docChanges(["a.md", "a.md"], listed, () => true)).toEqual({ revs: ["a.md"], reread: false });
  });
});

describe("docChanges sees a document through its folders and its problem", () => {
  const listed = [{ path: "docs/a.md" }, { path: "docs/sub/b.md", problem: "missing" }, { path: ".doan/canvases/app/c.md", problem: "unreadable" }, { path: "docsx/d.md" }];

  test("a changed folder above a bound document (a wiped and recreated directory) re-reads the listing", () => {
    expect(docChanges(["docs"], listed, () => true)).toEqual({ revs: ["docs/a.md", "docs/sub/b.md"], reread: true });
    expect(docChanges(["docs/sub"], listed, () => true)).toEqual({ revs: ["docs/sub/b.md"], reread: true });
    expect(docChanges(["doc"], listed, () => true)).toEqual({ revs: [], reread: false });
  });

  test("a change whose names are unknown re-reads the listing when anything is bound", () => {
    expect(docChanges(null, listed, () => true)).toEqual({ revs: ["docs/a.md", "docs/sub/b.md", ".doan/canvases/app/c.md", "docsx/d.md"], reread: true });
    expect(docChanges(null, [], () => true)).toEqual({ revs: [], reread: false });
  });

  test("a bound document with a problem other than missing that changes re-reads the listing", () => {
    expect(docChanges([".doan/canvases/app/c.md"], listed, () => true)).toEqual({ revs: [".doan/canvases/app/c.md"], reread: true });
  });

  test("a bound document's content change alone still redraws without a listing", () => {
    expect(docChanges(["docs/a.md", "logo.png"], listed, () => true)).toEqual({ revs: ["docs/a.md"], reread: false });
  });
});
