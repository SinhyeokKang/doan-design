import { describe, expect, test } from "vitest";
import { activeDoc, listedShownDoc, sendViewing, shownDocReport } from "./shownDoc";
import type { FolderEntry } from "./view";

const entries: FolderEntry[] = [{
  path: "/repo", kind: "list", servedRev: 0, canvases: [{ path: ".doan/canvases/a.html", url: "u", docs: [
    { path: ".doan/canvases/a.spec.md", title: "Spec", url: "d" },
    { path: ".doan/canvases/gone.md", title: "gone.md", problem: "missing" },
    { path: "/etc/x.md", title: "x.md", problem: "not_served" },
    { path: "c:x.md", title: "x.md", problem: "missing" },
  ] }],
}];
const report = (doc: string | null, root = "/repo") => ({ root, canvas: ".doan/canvases/a.html", doc });

describe("shownDocReport", () => {
  test("takes a canvas page's report or null", () => {
    expect(shownDocReport(null)).toBeNull();
    expect(shownDocReport(report("a.md"))).toEqual(report("a.md"));
    expect(shownDocReport(report(null))).toEqual(report(null));
  });

  test("refuses other shapes", () => {
    for (const value of [undefined, 1, [], { root: "/r", canvas: "c" }, { root: "/r", canvas: "c", doc: 1 }, { ...report("a"), extra: true }, report("x".repeat(9000))]) {
      expect(shownDocReport(value)).toBeUndefined();
    }
  });
});

describe("listedShownDoc", () => {
  test("takes the title from main's listing, and nothing the listing does not bind to that canvas", () => {
    expect(listedShownDoc(report(".doan/canvases/a.spec.md"), entries)).toEqual({ root: "/repo", path: ".doan/canvases/a.spec.md", title: "Spec" });
    expect(listedShownDoc(report(".doan/canvases/other.md"), entries)).toBeNull();
    expect(listedShownDoc({ root: "/repo", canvas: ".doan/canvases/b.html", doc: ".doan/canvases/a.spec.md" }, entries)).toBeNull();
    expect(listedShownDoc(report(null), entries)).toBeNull();
  });
});

describe("activeDoc", () => {
  test("is the shown document, even one with a problem whose path fits", () => {
    expect(activeDoc(report(".doan/canvases/a.spec.md"), entries, "/repo")).toEqual({ path: ".doan/canvases/a.spec.md", title: "Spec" });
    expect(activeDoc(report(".doan/canvases/gone.md"), entries, "/repo")).toEqual({ path: ".doan/canvases/gone.md", title: "gone.md" });
  });

  test("is null for a folded panel, no canvas page, or a listed path docPath refuses", () => {
    expect(activeDoc(report(null), entries, "/repo")).toBeNull();
    expect(activeDoc(null, entries, "/repo")).toBeNull();
    expect(activeDoc(report("/etc/x.md"), entries, "/repo")).toBeNull();
    expect(activeDoc(report("c:x.md"), entries, "/repo")).toBeNull();
  });

  test("is absent while another root's canvas is shown", () => {
    expect(activeDoc(report(".doan/canvases/a.spec.md", "/other"), entries, "/repo")).toBeUndefined();
  });
});

describe("sendViewing", () => {
  test("is the shown document for a send in the same project only", () => {
    expect(sendViewing(report(".doan/canvases/a.spec.md"), entries, "/repo")).toEqual({ path: ".doan/canvases/a.spec.md", title: "Spec" });
    expect(sendViewing(report(".doan/canvases/a.spec.md"), entries, "/other")).toBeUndefined();
    expect(sendViewing(report(null), entries, "/repo")).toBeUndefined();
  });
});
