import { describe, expect, test } from "vitest";
import { docFetchState, docImageUrl, docPageCommand, docPageMessage, docPagePaths } from "./protocol";

const key = "0123456789abcdef0123456789abcdef";
const origin = "http://127.0.0.1:4100";

describe("docPageMessage", () => {
  test("takes the page's messages with exactly their fields", () => {
    expect(docPageMessage({ type: "doan-doc", kind: "ready" })).toEqual({ type: "doan-doc", kind: "ready" });
    expect(docPageMessage({ type: "doan-doc", kind: "state", state: "missing", rev: 2 })).toEqual({ type: "doan-doc", kind: "state", state: "missing", rev: 2 });
    for (const state of ["too_large", "not_text"]) expect(docPageMessage({ type: "doan-doc", kind: "state", state, rev: 0 })).toEqual({ type: "doan-doc", kind: "state", state, rev: 0 });
    // The refusals are named apart; the old combined name is not a page state.
    expect(docPageMessage({ type: "doan-doc", kind: "state", state: "unreadable", rev: 0 })).toBeNull();
    expect(docPageMessage({ type: "doan-doc", kind: "link", href: "other.md#a" })).toEqual({ type: "doan-doc", kind: "link", href: "other.md#a" });
    expect(docPageMessage({ type: "doan-doc", kind: "escape" })).toEqual({ type: "doan-doc", kind: "escape" });
    expect(docPageMessage({ type: "doan-doc", kind: "touch" })).toEqual({ type: "doan-doc", kind: "touch" });
  });

  test("refuses other shapes, extra fields, unknown states and overlong hrefs", () => {
    for (const value of [null, "x", [], { type: "layout" }, { type: "doan-doc", kind: "ready", extra: 1 }, { type: "doan-doc", kind: "state", state: "gone", rev: 0 },
      { type: "doan-doc", kind: "state", state: "shown", rev: -1 }, { type: "doan-doc", kind: "state", state: "shown", rev: 1.5 }, { type: "doan-doc", kind: "link", href: 1 },
      { type: "doan-doc", kind: "link", href: "a".repeat(4097) }, { type: "doan-doc", kind: "open", href: "a" }]) expect(docPageMessage(value)).toBeNull();
  });
});

describe("docPageCommand", () => {
  test("takes render and anchor only", () => {
    expect(docPageCommand({ type: "doan-doc", kind: "render", rev: 3 })).toEqual({ type: "doan-doc", kind: "render", rev: 3 });
    expect(docPageCommand({ type: "doan-doc", kind: "anchor", fragment: "" })).toEqual({ type: "doan-doc", kind: "anchor", fragment: "" });
    expect(docPageCommand({ type: "doan-doc", kind: "render" })).toBeNull();
    expect(docPageCommand({ type: "doan-doc", kind: "navigate", url: "x" })).toBeNull();
  });
});

describe("find messages", () => {
  test("the page answers a find with its query, total and current match", () => {
    expect(docPageMessage({ type: "doan-doc", kind: "found", query: "card", total: 4, current: 1 })).toEqual({ type: "doan-doc", kind: "found", query: "card", total: 4, current: 1 });
    expect(docPageMessage({ type: "doan-doc", kind: "found", query: "card", total: 0, current: -1 })).toEqual({ type: "doan-doc", kind: "found", query: "card", total: 0, current: -1 });
    for (const value of [{ total: 2, current: 2 }, { total: 2, current: -1 }, { total: 0, current: 0 }, { total: 1001, current: 0 }, { total: 1.5, current: 0 }, { total: 1, current: 0, extra: 1 }]) {
      expect(docPageMessage({ type: "doan-doc", kind: "found", query: "card", ...value }), JSON.stringify(value)).toBeNull();
    }
    expect(docPageMessage({ type: "doan-doc", kind: "found", query: "a".repeat(1001), total: 0, current: -1 })).toBeNull();
  });

  test("the window finds with an accent colour, steps and clears", () => {
    expect(docPageCommand({ type: "doan-doc", kind: "find", query: "card", accent: "#973be1" })).toEqual({ type: "doan-doc", kind: "find", query: "card", accent: "#973be1" });
    expect(docPageCommand({ type: "doan-doc", kind: "find", query: "card", accent: "" })).toEqual({ type: "doan-doc", kind: "find", query: "card", accent: "" });
    expect(docPageCommand({ type: "doan-doc", kind: "find-step", direction: -1 })).toEqual({ type: "doan-doc", kind: "find-step", direction: -1 });
    expect(docPageCommand({ type: "doan-doc", kind: "find-clear" })).toEqual({ type: "doan-doc", kind: "find-clear" });
    for (const value of [
      { kind: "find", query: "", accent: "" }, { kind: "find", query: "a".repeat(1001), accent: "" }, { kind: "find", query: "a", accent: "red; } * { color: red" },
      { kind: "find", query: "a", accent: "#97" }, { kind: "find", query: "a" }, { kind: "find-step", direction: 2 }, { kind: "find-clear", query: "a" },
    ]) expect(docPageCommand({ type: "doan-doc", ...value }), JSON.stringify(value)).toBeNull();
  });
});

describe("docPagePaths", () => {
  test("maps the page to its raw route and its folder on the ordinary route", () => {
    expect(docPagePaths(`/t/tok/_doan/doc/${key}/.doan/canvases/a%20b.md`)).toEqual({
      raw: `/t/tok/_doan/raw/${key}/.doan/canvases/a%20b.md`, folder: `/t/tok/${key}/`, document: `/t/tok/${key}/.doan/canvases/a%20b.md`,
    });
    expect(docPagePaths(`/t/tok/${key}/a.md`)).toBeNull();
    expect(docPagePaths("about:srcdoc")).toBeNull();
  });
});

describe("docImageUrl", () => {
  const paths = docPagePaths(`/t/tok/_doan/doc/${key}/.doan/canvases/app/home.md`)!;

  test("resolves a relative image against the document", () => {
    expect(docImageUrl("shot.png", origin, paths)).toBe(`${origin}/t/tok/${key}/.doan/canvases/app/shot.png`);
    expect(docImageUrl("../../assets/a%20b.png", origin, paths)).toBe(`${origin}/t/tok/${key}/.doan/assets/a%20b.png`);
  });

  test("refuses an image that climbs out of the folder key, by dots, encoded dots or backslashes", () => {
    for (const src of ["../../../../x.png", "%2e%2e/%2e%2e/%2e%2e/%2e%2e/x.png", "..%5C..%5C..%5C..%5Cx.png", "..\\..\\..\\..\\x.png", "../../../../_doan/bundle/doc.js"]) {
      expect(docImageUrl(src, origin, paths), src).toBeNull();
    }
  });
});

describe("docFetchState", () => {
  test("reads the raw route's answers", () => {
    expect(docFetchState(200)).toBe("shown");
    expect(docFetchState(404)).toBe("missing");
    // The two refusals stay apart so the panel can say which: too large (413), not text or not UTF-8 (415).
    expect(docFetchState(413)).toBe("too_large");
    expect(docFetchState(415)).toBe("not_text");
    expect(docFetchState(500)).toBe("failed");
  });
});
