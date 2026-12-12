import { describe, expect, it } from "vitest";
import type { ConversationSummary } from "../main/conversation/summary";
import type { FolderEntry } from "../main/view";
import { conversationEntries, countMatches, detailRuns, emptyText, readingCount, readingText, groupResults, markRuns, matchPositions, missingCanvasMessage, outsideDialog, removedCanvasMessage, resultKey, resultParts, sameShownConversation, unavailableCanvasMessage, searchIndex, searchMatch, type ConversationLists, type ConversationResult, type SearchCanvas, type SearchFolder, type SearchResult } from "./quickOpen";

function canvas(path: string, extra: Partial<SearchCanvas> = {}): SearchCanvas {
  return { path, url: `http://localhost/${path}`, ...extra };
}

function folder(path: string, canvases: SearchCanvas[], common?: string): SearchFolder {
  return { path, kind: "list", canvases, servedRev: 0,
    ...(common === undefined ? {} : { git: { common, worktrees: [] } }) };
}

const commonOf = (root: string) => root === "/other" ? "/other/.git" : "/repo/.git";
const RATIO_LIMIT = 30;
const SAMPLE_RUNS = 5;

describe("quick open index", () => {
  it("indexes canvas names, filenames, paths and ids and frame titles and ids", () => {
    const index = searchIndex([folder("/repo", [canvas(".doan/canvases/settings/billing.html", {
      id: "payments", frames: [{ id: "card-declined", title: "Payment failed" }],
    })])]);
    expect(index.map((entry) => entry.label)).toEqual(["billing", "Payment failed"]);
    for (const query of ["billing", "billing.html", "settings/billing", "payments"]) {
      expect(searchMatch(index, query, null, commonOf)[0]?.kind).toBe("canvas");
    }
    for (const query of ["card-declined", "Payment failed"]) {
      expect(searchMatch(index, query, null, commonOf)[0]).toMatchObject({ kind: "frame", frameId: "card-declined", frameIndex: 0 });
    }
  });

  it("labels canvases by file name without html", () => {
    const index = searchIndex([folder("/repo", [canvas(".doan/canvases/foo.html"), canvas(".doan/canvases/foo-bar.html")])]);
    expect(index.map((entry) => entry.label)).toEqual(["foo", "foo-bar"]);
  });

  it("replaces static frames only for the exact open root and canvas, including an empty rendered list", () => {
    const rows = [canvas(".doan/canvases/a.html", { frames: [{ id: "static" }] }), canvas(".doan/canvases/b.html", { frames: [{ id: "closed" }] })];
    const entries = [folder("/repo", rows), folder("/other", rows)];
    const rendered = { root: "/repo", path: ".doan/canvases/a.html", frames: [{ id: "live", title: "Live frame" }] };
    const index = searchIndex(entries, rendered);
    expect(index.filter((entry) => entry.kind === "frame").map((entry) => entry.label)).toEqual(["Live frame", "closed", "static", "closed"]);
    expect(searchIndex(entries, { ...rendered, frames: [] }).filter((entry) => entry.kind === "frame").map((entry) => entry.label)).toEqual(["closed", "static", "closed"]);
  });

  it("excludes loading and every problem state", () => {
    const entries: SearchFolder[] = [
      { path: "/loading", kind: "loading" }, { path: "/missing", kind: "notFound" },
      { path: "/empty", kind: "uninitialized" }, { path: "/error", kind: "error", message: "bad", config: "/error/.doan/config.json" },
      { path: "/cli", kind: "cliError", reason: "bad" }, folder("/repo", [canvas(".doan/canvases/a.html")]),
    ];
    expect(searchIndex(entries).map((entry) => entry.root)).toEqual(["/repo"]);
  });

  it("caps frame lists at 1000 while preserving document indexes and duplicate or empty ids", () => {
    const frames = Array.from({ length: 1001 }, (_, index) => ({ id: index < 2 ? "" : "duplicate" }));
    const entries = [folder("/repo", [canvas(".doan/canvases/a.html", { frames })])];
    for (const index of [searchIndex(entries), searchIndex(entries, { root: "/repo", path: ".doan/canvases/a.html", frames })]) {
      expect(index).toHaveLength(1001);
      expect(index[1]).toMatchObject({ frameId: "", frameIndex: 0 });
      expect(index[1000]).toMatchObject({ frameId: "duplicate", frameIndex: 999 });
    }
  });
});

describe("quick open matching", () => {
  it("keeps file-stem and frame prefix matches within the cap without matching the design scope", () => {
    const index = searchIndex([folder("/repo", [
      ...Array.from({ length: 60 }, (_, i) => canvas(`.doan/canvases/screen-${i}.html`, {})),
      canvas(".doan/canvases/settings/declined.html", { frames: [{ id: "declined" }] }),
    ])]);
    const matches = searchMatch(index, "de", "/repo", commonOf);
    expect(matches.map((result) => result.kind)).toEqual(["canvas", "frame"]);
    expect(matches.map((result) => result.label)).toEqual(["declined", "declined"]);
    expect(searchMatch(index, "doan", "/repo", commonOf)).toEqual([]);
    expect(searchMatch(index, "settings/declined", "/repo", commonOf)[0]?.path).toBe(".doan/canvases/settings/declined.html");
  });

  it("matches NFC and NFD queries against normalized canvas and frame fields without changing targets", () => {
    const path = `.doan/canvases/${"설정/결제".normalize("NFD")}.html`;
    const frameId = "실패".normalize("NFD");
    const index = searchIndex([folder("/repo", [canvas(path, {
      id: "구독".normalize("NFD"),
      frames: [{ id: frameId, title: "거절".normalize("NFD") }],
    })])]);
    for (const query of ["설정/결제", "결제.html", "구독", "실패", "거절"]) {
      for (const form of ["NFC", "NFD"]) {
        const results = searchMatch(index, query.normalize(form), null, commonOf);
        expect(results).toHaveLength(1);
        expect(results[0]?.path).toBe(path);
        if (results[0]?.kind === "frame") expect(results[0].frameId).toBe(frameId);
      }
    }
    const composed = searchIndex([folder("/repo", [canvas(".doan/canvases/결제.html")])]);
    expect(searchMatch(composed, "결제".normalize("NFD"), null, commonOf)).toHaveLength(1);
  });

  it("omits internal fields from results for both empty and nonempty queries", () => {
    const index = searchIndex([folder("/repo", [canvas(".doan/canvases/card.html", { frames: [{ id: "card" }] })])]);
    for (const query of ["", "card"]) {
      const results = searchMatch(index, query, null, commonOf);
      expect(results.length).toBeGreaterThan(0);
      for (const result of results) expect(result).not.toHaveProperty("fields");
    }
    expect(index.every((entry) => entry.fields.length > 0)).toBe(true);
  });

  it("matches case-insensitive whitespace tokens with AND across fields", () => {
    const index = searchIndex([folder("/repo", [canvas(".doan/canvases/settings/card.html", { id: "billing-v2" })])]);
    expect(searchMatch(index, "  BILLING\tsettings\nV2 ", null, commonOf)).toHaveLength(1);
    expect(searchMatch(index, "billing missing", null, commonOf)).toEqual([]);
  });

  it("ranks prefix above word-start above substring before root proximity", () => {
    const index = searchIndex([
      folder("/repo", [canvas(".doan/canvases/discard.html", {})]),
      folder("/sibling", [canvas(".doan/canvases/payment-card.html", {})]),
      folder("/other", [canvas(".doan/canvases/card-payment.html", {})]),
    ]);
    expect(searchMatch(index, "card", "/repo", commonOf).map((entry) => entry.root)).toEqual(["/other", "/sibling", "/repo"]);
  });

  it("recognizes punctuation and Unicode word boundaries and later stronger matches", () => {
    const index = searchIndex([folder("/repo", [
      canvas(".doan/canvases/discard-card.html", {}), canvas(".doan/canvases/discard.html"),
      canvas(".doan/canvases/결제실패.html", {}), canvas(".doan/canvases/결제 실패.html"),
    ])]);
    expect(searchMatch(index, "card", null, commonOf).map((entry) => entry.path)).toEqual([".doan/canvases/discard-card.html", ".doan/canvases/discard.html"]);
    expect(searchMatch(index, "실패", null, commonOf).map((entry) => entry.path)).toEqual([".doan/canvases/결제 실패.html", ".doan/canvases/결제실패.html"]);
  });

  it("ranks a match after a supplementary letter below a word start", () => {
    const index = searchIndex([folder("/repo", [
      canvas(".doan/canvases/𠮷art.html"), canvas(".doan/canvases/x art.html"), canvas(".doan/canvases/art.html"),
    ])]);
    expect(searchMatch(index, "art", null, commonOf).map(entry => entry.label)).toEqual(["art", "x art", "𠮷art"]);
  });

  it("highlights a later word start over a substring after a supplementary letter", () => {
    expect(matchPositions("𠮷art x art", "art")).toEqual([7, 8, 9]);
  });

  it("breaks ties by current root, common repo, then other roots with stable saved order", () => {
    const index = searchIndex([folder("/other", [canvas(".doan/canvases/card.html")]), folder("/sibling", [canvas(".doan/canvases/card.html")]), folder("/repo", [canvas(".doan/canvases/card.html")])]);
    expect(searchMatch(index, "card", "/repo", commonOf).map((entry) => entry.root)).toEqual(["/repo", "/sibling", "/other"]);
    expect(searchMatch(index, "card", null, commonOf).map((entry) => entry.root)).toEqual(["/other", "/sibling", "/repo"]);
    expect(searchMatch(index, "card", "/repo", () => undefined).map((entry) => entry.root)).toEqual(["/repo", "/other", "/sibling"]);
  });

  it("shows only canvases in saved order for empty home or workspace queries and limits to 50", () => {
    const index = searchIndex([folder("/other", [canvas(".doan/canvases/z.html")]), folder("/repo", Array.from({ length: 60 }, (_, i) => canvas(`.doan/canvases/card-${i}.html`, { frames: [{ id: "card" }] })))]);
    expect(searchMatch(index, " \n ", null, commonOf)).toHaveLength(50);
    expect(searchMatch(index, "", null, commonOf)[0]?.path).toBe(".doan/canvases/z.html");
    const workspace = searchMatch(index, "", "/repo", commonOf);
    expect(workspace).toHaveLength(50);
    expect(workspace.every((entry) => entry.kind === "canvas" && entry.root === "/repo")).toBe(true);
    expect(workspace[0]?.path).toBe(".doan/canvases/card-0.html");
    expect(searchMatch(index, "card", null, commonOf)).toHaveLength(50);
    expect(searchMatch(index, "", "/missing", commonOf)).toEqual([]);
    expect(searchMatch([], "", null, commonOf)).toEqual([]);
  });

  it("searches 1000 canvases with 50 frames each within a small multiple of a linear scan", () => {
    // A ratio of the fastest interleaved samples (each repeated SAMPLE_RUNS times), so load spikes hit both alike. The
    // baseline does no scoring or sorting; RATIO_LIMIT leaves headroom for that and for load.
    const index = searchIndex([folder("/repo", Array.from({ length: 1000 }, (_, i) => canvas(`.doan/canvases/card-${i}.html`, {
      frames: Array.from({ length: 50 }, (_, j) => ({ id: `card-${j}`, title: `Card payment ${j}` })),
    })))]);
    expect(index).toHaveLength(51000);
    const scan = (query: string) => { let n = 0; for (const entry of index) if (entry.fields.some((field) => field.includes(query))) n++; return n; };
    const measure = <T>(label: string, query: string, run: () => T): T => {
      let base = Infinity, best = Infinity, value!: T;
      for (let i = 0; i < 21; i++) {
        let started = performance.now(); for (let k = 0; k < SAMPLE_RUNS; k++) scan(query); base = Math.min(base, performance.now() - started);
        started = performance.now(); for (let k = 0; k < SAMPLE_RUNS; k++) value = run(); best = Math.min(best, performance.now() - started);
      }
      const ratio = best / base;
      console.info(`Quick open: 51000 entries ${label} for ${query} in ${(best / SAMPLE_RUNS).toFixed(2)}ms (${ratio.toFixed(2)}x a linear scan)`);
      expect(ratio).toBeLessThanOrEqual(RATIO_LIMIT);
      return value;
    };
    for (const query of ["card", "ard"]) {
      expect(measure("searched", query, () => searchMatch(index, query, "/repo", commonOf))).toHaveLength(50);
    }
    for (const kind of ["canvas", "frame"] as const) {
      for (const query of ["card", "ard"]) {
        const results = measure(`searched as ${kind}`, query, () => searchMatch(index, query, "/repo", commonOf, kind));
        expect(results).toHaveLength(50);
        expect(results.every(result => result.kind === kind)).toBe(true);
        expect(measure(`counted as ${kind}`, query, () => countMatches(index, query, kind))).toBe(kind === "canvas" ? 1000 : 50000);
      }
    }
  });

  it("retains late higher scores and root priorities at the result cap with stable ties", () => {
    const index = searchIndex([
      folder("/other", Array.from({ length: 60 }, (_, i) => canvas(`.doan/canvases/discard-${i}.html`, {}))),
      folder("/sibling", Array.from({ length: 60 }, (_, i) => canvas(`.doan/canvases/discard-${i}.html`, {}))),
      folder("/repo", [canvas(".doan/canvases/discard.html", {})]),
      folder("/last", [canvas(".doan/canvases/card.html", {})]),
    ]);
    const results = searchMatch(index, "card", "/repo", commonOf);
    expect(results).toHaveLength(50);
    expect(results.slice(0, 2).map((result) => result.path)).toEqual([".doan/canvases/card.html", ".doan/canvases/discard.html"]);
    expect(results.slice(2).map((result) => [result.root, result.path])).toEqual(
      Array.from({ length: 48 }, (_, i) => ["/sibling", `.doan/canvases/discard-${i}.html`]),
    );
  });
});

it("uses the tree fallback for blank frame labels", () => {
  const index = searchIndex([{ kind: "list", path: "/repo", servedRev: 0, canvases: [{ path: ".doan/canvases/a.html", url: "u", frames: [{ id: "", title: "  " }] }] }]);
  expect(index.find(row => row.kind === "frame")?.label).toBe("(no id)");
});

it("only calls a canvas missing when its project was successfully listed", () => {
  expect(unavailableCanvasMessage({ kind: "list", path: "/p", servedRev: 0, canvases: [] }, ".doan/canvases/moved.html", "acme-web")).toBe("moved is no longer in .doan/canvases/");
  expect(unavailableCanvasMessage({ kind: "loading", path: "/p" }, ".doan/canvases/moved.html", "acme-web")).toBe("acme-web is still being read. Try again shortly.");
  expect(unavailableCanvasMessage({ kind: "cliError", path: "/p", reason: "failed" }, ".doan/canvases/moved.html", "acme-web")).toBe("acme-web isn’t available. Fix it from its menu in the sidebar.");
  expect(unavailableCanvasMessage(undefined, ".doan/canvases/moved.html", "acme-web")).toBe("acme-web isn’t available. Fix it from its menu in the sidebar.");
});

it("names the directory the missing or removed canvas was in", () => {
  expect(unavailableCanvasMessage({ kind: "list", path: "/p", servedRev: 0, canvases: [] }, ".doan/ds/button.html", "acme-web")).toBe("button is no longer in .doan/ds/");
  expect(missingCanvasMessage(".doan/ds/forms/input.html")).toBe("input is no longer in .doan/ds/");
  expect(missingCanvasMessage(".doan/canvases/sub/home.html")).toBe("home is no longer in .doan/canvases/");
  expect(removedCanvasMessage(canvas(".doan/ds/button.html"))).toBe("button was removed from .doan/ds/");
  expect(removedCanvasMessage({ ...canvas(".doan/canvases/home.html") })).toBe("home was removed from .doan/canvases/");
});

it("does not call a still-listed canvas deleted when its captured identity became stale", () => {
  expect(unavailableCanvasMessage({ kind: "list", path: "/repo", servedRev: 0, canvases: [canvas(".doan/canvases/a.html")] }, ".doan/canvases/a.html", "acme-web"))
    .toBe("Canvas changed while opening. Choose it again from the sidebar or Quick Open.");
});

describe("quick open match positions", () => {
  it("marks a prefix, then a word start, then the first substring for each token", () => {
    expect(matchPositions("Card payment", "card")).toEqual([0, 1, 2, 3]);
    expect(matchPositions("Discard card", "card")).toEqual([8, 9, 10, 11]);
    expect(matchPositions("Discard", "card")).toEqual([3, 4, 5, 6]);
    expect(matchPositions("Discarded discard", "card")).toEqual([3, 4, 5, 6]);
  });

  it("merges several and overlapping tokens case-insensitively", () => {
    expect(matchPositions("Card payment", "PAY card")).toEqual([0, 1, 2, 3, 5, 6, 7]);
    expect(matchPositions("Card payment", "card ca")).toEqual([0, 1, 2, 3]);
    expect(matchPositions("CARD", "card")).toEqual([0, 1, 2, 3]);
  });

  it("marks only the tokens found in the name when others matched the path", () => {
    const index = searchIndex([folder("/repo", [canvas(".doan/canvases/settings/card-plans.html", {})])]);
    expect(searchMatch(index, "settings card", null, commonOf)).toHaveLength(1);
    expect(matchPositions(index[0]?.label ?? "", "settings card")).toEqual([0, 1, 2, 3]);
    expect(matchPositions(index[0]?.label ?? "", "settings")).toEqual([]);
  });

  it("marks an untitled frame's id name", () => {
    const index = searchIndex([folder("/repo", [canvas(".doan/canvases/a.html", { frames: [{ id: "card-declined" }] })])]);
    const [frame] = searchMatch(index, "declined", null, commonOf);
    expect(frame?.label).toBe("card-declined");
    expect(matchPositions(frame?.label ?? "", "declined")).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("marks nothing when normalization changes the name's length", () => {
    expect(matchPositions("결제".normalize("NFD"), "결제")).toEqual([]);
    expect(matchPositions("İstanbul", "stan")).toEqual([]);
  });

  it("marks an NFC name for an NFD query", () => {
    expect(matchPositions("결제 실패", "실패".normalize("NFD"))).toEqual([3, 4]);
  });

  it("counts positions in code points around emoji", () => {
    expect(matchPositions("🎨 Card", "card")).toEqual([2, 3, 4, 5]);
    expect(matchPositions("a🎨b", "🎨b")).toEqual([1, 2]);
  });

  it("marks nothing for an empty query", () => {
    expect(matchPositions("Card", "")).toEqual([]);
    expect(matchPositions("Card", " \t ")).toEqual([]);
  });

  it("splits a name into matched and unmatched runs by code point", () => {
    expect(markRuns("Card payment", [0, 1, 2, 3, 5, 6, 7])).toEqual([
      { text: "Card", match: true }, { text: " ", match: false }, { text: "pay", match: true }, { text: "ment", match: false },
    ]);
    expect(markRuns("🎨 Card", [2, 3, 4, 5])).toEqual([{ text: "🎨 ", match: false }, { text: "Card", match: true }]);
    expect(markRuns("Card", [])).toEqual([{ text: "Card", match: false }]);
    expect(markRuns("", [])).toEqual([]);
  });
});

describe("quick open kind filter", () => {
  it("filters by kind before the cap and keeps ranking within a tab", () => {
    const index = searchIndex([folder("/repo", [
      ...Array.from({ length: 60 }, (_, i) => canvas(`.doan/canvases/card-${i}.html`)),
      canvas(".doan/canvases/z.html", { frames: [{ id: "x", title: "Discard" }, { id: "y", title: "Card declined" }] }),
    ])]);
    expect(searchMatch(index, "card", "/repo", commonOf).every(result => result.kind === "canvas")).toBe(true);
    expect(searchMatch(index, "card", "/repo", commonOf, "all")).toEqual(searchMatch(index, "card", "/repo", commonOf));
    expect(searchMatch(index, "card", "/repo", commonOf, "frame").map(result => result.label)).toEqual(["Card declined", "Discard"]);
    const canvases = searchMatch(index, "card", "/repo", commonOf, "canvas");
    expect(canvases).toHaveLength(50);
    expect(canvases.every(result => result.kind === "canvas")).toBe(true);
  });

  it("shows the scope's canvases for empty All and Canvases queries", () => {
    const index = searchIndex([folder("/repo", [canvas(".doan/canvases/a.html", { frames: [{ id: "f" }] })])]);
    expect(searchMatch(index, "", "/repo", commonOf, "canvas")).toEqual(searchMatch(index, "", "/repo", commonOf));
  });

  const rows = () => [
    canvas(".doan/canvases/a.html", { frames: [{ id: "a1" }, { id: "a2" }] }),
    canvas(".doan/canvases/b.html", { frames: [{ id: "b1" }, { id: "b2" }] }),
  ];

  it("lists workspace frames for an empty Frames query with the open canvas's rendered frames first", () => {
    const entries = [folder("/other", rows()), folder("/repo", rows())];
    const rendered = { root: "/repo", path: ".doan/canvases/b.html", frames: [{ id: "live" }] };
    const index = searchIndex(entries, rendered);
    const open = { root: rendered.root, path: rendered.path };
    expect(searchMatch(index, "", "/repo", commonOf, "frame", open).map(result => [result.root, result.label])).toEqual([
      ["/repo", "live"], ["/repo", "a1"], ["/repo", "a2"],
    ]);
    expect(searchMatch(index, "", "/repo", commonOf, "frame").map(result => result.label)).toEqual(["a1", "a2", "live"]);
    const empty = searchIndex(entries, { ...rendered, frames: [] });
    expect(searchMatch(empty, "", "/repo", commonOf, "frame", open).map(result => result.label)).toEqual(["a1", "a2"]);
  });

  it("puts the open canvas first only when its root is the current workspace", () => {
    const index = searchIndex([folder("/repo", rows()), folder("/worktree", rows())]);
    expect(searchMatch(index, "", "/repo", commonOf, "frame", { root: "/worktree", path: ".doan/canvases/b.html" }).map(result => [result.root, result.label]))
      .toEqual([["/repo", "a1"], ["/repo", "a2"], ["/repo", "b1"], ["/repo", "b2"]]);
    expect(searchMatch(index, "", "/repo", commonOf, "frame", { root: "/repo", path: ".doan/canvases/b.html" }).map(result => [result.root, result.label]))
      .toEqual([["/repo", "b1"], ["/repo", "b2"], ["/repo", "a1"], ["/repo", "a2"]]);
  });

  it("lists every project's frames in saved order on Home and ignores the open canvas", () => {
    const index = searchIndex([folder("/other", rows()), folder("/repo", rows())], { root: "/repo", path: ".doan/canvases/a.html", frames: [{ id: "live" }] });
    expect(searchMatch(index, "", null, commonOf, "frame", { root: "/repo", path: ".doan/canvases/a.html" }).map(result => [result.root, result.label])).toEqual([
      ["/other", "a1"], ["/other", "a2"], ["/other", "b1"], ["/other", "b2"], ["/repo", "live"], ["/repo", "b1"], ["/repo", "b2"],
    ]);
  });

  it("limits empty Frames queries to 50 and returns nothing outside the scope", () => {
    const index = searchIndex([folder("/repo", [canvas(".doan/canvases/a.html", { frames: Array.from({ length: 60 }, (_, i) => ({ id: `f${i}` })) })])]);
    const frames = searchMatch(index, "", "/repo", commonOf, "frame");
    expect(frames).toHaveLength(50);
    expect(frames.every(result => result.kind === "frame")).toBe(true);
    expect(frames[49]?.label).toBe("f49");
    expect(searchMatch(index, "", "/missing", commonOf, "frame")).toEqual([]);
  });

  it("counts matches of one kind without the cap", () => {
    const index = (n: number) => searchIndex([folder("/repo", [
      canvas(".doan/canvases/card.html", { frames: Array.from({ length: n }, (_, i) => ({ id: `card-${i}` })) }),
      canvas(".doan/canvases/other.html"),
    ])]);
    for (const n of [0, 1, 2, 50, 51]) expect(countMatches(index(n), "card", "frame")).toBe(n);
    expect(countMatches(index(51), "card", "canvas")).toBe(1);
    expect(countMatches(index(51), "missing", "canvas")).toBe(0);
    expect(countMatches(index(3), "card 1", "frame")).toBe(1);
  });
});

describe("quick open empty text", () => {
  const listed: FolderEntry[] = [{ path: "/repo", kind: "list", canvases: [], servedRev: 0 }];
  it("keeps the All texts and names each kind tab", () => {
    expect(emptyText("all", "card", listed, 3)).toBe("No canvases, frames or conversations match");
    expect(emptyText("canvas", "card", listed, 0)).toBe("No canvases match");
    expect(emptyText("frame", "card", listed, 0)).toBe("No frames match");
  });

  it("adds how many results of the other kinds match in All, in one form for every tab", () => {
    expect(emptyText("frame", "card", listed, 1)).toBe("No frames match. 1 other result in All.");
    expect(emptyText("frame", "card", listed, 2)).toBe("No frames match. 2 other results in All.");
    expect(emptyText("canvas", "card", listed, 1)).toBe("No canvases match. 1 other result in All.");
    expect(emptyText("canvas", "card", listed, 50)).toBe("No canvases match. 50 other results in All.");
    expect(emptyText("canvas", "card", listed, 51)).toBe("No canvases match. 50+ other results in All.");
    expect(emptyText("conversation", "card", listed, 2)).toBe("No conversations match. 2 other results in All.");
    expect(emptyText("conversation", "card", listed, 1)).toBe("No conversations match. 1 other result in All.");
  });

  it("names the Conversations texts: no match, nothing to show, and nothing while the scope's conversation list is read", () => {
    const lists = (state: readonly ConversationSummary[] | "loading" | "error"): ConversationLists => new Map([["/repo", state]]);
    expect(emptyText("conversation", "card", listed, 0, lists([]))).toBe("No conversations match");
    expect(emptyText("conversation", "", listed, 0, lists([]))).toBe("No conversations to show");
    expect(emptyText("conversation", "", listed, 0, lists("loading"))).toBeNull();
    expect(emptyText("conversation", "", [{ path: "/repo", kind: "loading" }], 0)).toBeNull();
    // A list that failed adds nothing and says nothing here; its Overview offers Retry.
    expect(emptyText("conversation", "", listed, 0, lists("error"))).toBe("No conversations to show");
    expect(emptyText("conversation", "", [], 0)).toBe("No conversations to show");
    // An unavailable project's sentence comes first on this tab too.
    expect(emptyText("conversation", "", [...listed, { path: "/gone", kind: "notFound" }], 0, lists("loading"))).toBe("Project is unavailable. Fix it from its menu in the sidebar.");
    // An empty All lists canvases only, so a conversation list still being read does not hold its text back.
    expect(emptyText("all", "", listed, 0, lists("loading"))).toBe("No canvases to show");
  });

  it("leaves a reading project to the reading row and puts unavailable projects before the empty-query texts", () => {
    const loading = [{ path: "/repo", kind: "loading" } as const];
    const broken = [{ path: "/repo", kind: "notFound" } as const];
    for (const kind of ["all", "canvas", "frame"] as const) {
      expect(emptyText(kind, "", loading, 0)).toBeNull();
      expect(emptyText(kind, "", [...loading, ...listed], 0)).toBeNull();
      expect(emptyText(kind, " ", broken, 0)).toBe("Project is unavailable. Fix it from its menu in the sidebar.");
      expect(emptyText(kind, "", [...loading, { path: "/gone", kind: "notFound" }], 0)).toBe("Project is unavailable. Fix it from its menu in the sidebar.");
    }
    // A query that matches nothing still says so beside the reading row.
    expect(emptyText("canvas", "card", loading, 0)).toBe("No canvases match");
    expect(emptyText("all", "", listed, 0)).toBe("No canvases to show");
    expect(emptyText("canvas", "", listed, 0)).toBe("No canvases to show");
    expect(emptyText("frame", "", listed, 0)).toBe("No frames to show");
    expect(emptyText("all", "", [], 0)).toBe("No canvases to show");
    expect(emptyText("frame", "", [], 0)).toBe("No frames to show");
  });
});

describe("quick open reading row", () => {
  const entries: FolderEntry[] = [
    { path: "/a", kind: "loading" },
    { path: "/b", kind: "loading" },
    { path: "/c", kind: "list", canvases: [], servedRev: 0 },
    { path: "/d", kind: "notFound" },
  ];
  const none: ConversationLists = new Map();
  it("counts the reading projects Quick Open searches: every project on Home or with a query, the workspace's own without one", () => {
    expect(readingCount(entries, none, null, "", "all")).toBe(2);
    expect(readingCount(entries, none, null, "card", "all")).toBe(2);
    expect(readingCount(entries, none, "/a", "", "all")).toBe(1);
    expect(readingCount(entries, none, "/c", "", "all")).toBe(0);
    expect(readingCount(entries, none, "/c", "card", "all")).toBe(2);
    expect(readingCount(entries, none, "/c", "  ", "all")).toBe(0);
    expect(readingCount([], none, null, "", "all")).toBe(0);
  });

  it("adds a read project whose conversation list is still loading, once, where conversations can show", () => {
    const more: FolderEntry[] = [...entries, { path: "/e", kind: "list", canvases: [], servedRev: 0 }];
    // /a's folder and list are both being read: it counts once. /e's list failed: it is not counted.
    const lists: ConversationLists = new Map<string, readonly ConversationSummary[] | "loading" | "error">([["/a", "loading"], ["/c", "loading"], ["/e", "error"]]);
    expect(readingCount(more, lists, null, "", "conversation")).toBe(3);
    expect(readingCount(more, lists, null, "card", "all")).toBe(3);
    // An empty All lists canvases only; Canvases and Frames never show conversations.
    expect(readingCount(more, lists, null, "", "all")).toBe(2);
    expect(readingCount(more, lists, null, "card", "canvas")).toBe(2);
    expect(readingCount(more, lists, null, "card", "frame")).toBe(2);
    expect(readingCount(more, lists, "/c", "", "conversation")).toBe(1);
    expect(readingCount(more, lists, "/e", "", "conversation")).toBe(0);
  });

  it("names the count, singular for one project", () => {
    expect(readingText(1)).toBe("Still reading 1 project");
    expect(readingText(2)).toBe("Still reading 2 projects");
    expect(readingText(12)).toBe("Still reading 12 projects");
  });
});

describe("quick open groups", () => {
  const names = new Map([
    ["/repo", { name: "acme-web", title: "acme-web · main" }],
    ["/sibling", { name: "acme-web", title: "acme-web · feat-billing" }],
    ["/other", { name: "brand-kit", title: "brand-kit" }],
    ["/x", { name: "brand-kit", title: "brand-kit" }],
  ]);
  const grouped = (results: readonly SearchResult[]) => groupResults(results, names).map(group => [group.root, group.rows.map(row => row.kind === "conversation" ? row.conversationId : row.path)]);

  it("orders groups by their best match, even another root's exact match before the current root", () => {
    const index = searchIndex([
      folder("/repo", [canvas(".doan/canvases/discard.html", {}), canvas(".doan/canvases/card.html")]),
      folder("/other", [canvas(".doan/canvases/card-payment.html", {})]),
    ]);
    const results = searchMatch(index, "card", "/repo", commonOf);
    expect(grouped(results)).toEqual([
      ["/repo", [".doan/canvases/card.html", ".doan/canvases/discard.html"]],
      ["/other", [".doan/canvases/card-payment.html"]],
    ]);
    const exact = searchIndex([
      folder("/repo", [canvas(".doan/canvases/discard.html", {})]),
      folder("/other", [canvas(".doan/canvases/card.html", {})]),
    ]);
    expect(grouped(searchMatch(exact, "card", "/repo", commonOf))).toEqual([["/other", [".doan/canvases/card.html"]], ["/repo", [".doan/canvases/discard.html"]]]);
  });

  it("orders equal scores by proximity, then by first appearance for two other repositories", () => {
    const index = searchIndex([
      folder("/x", [canvas(".doan/canvases/card.html", {})]),
      folder("/other", [canvas(".doan/canvases/card.html", {})]),
      folder("/sibling", [canvas(".doan/canvases/card.html", {})]),
      folder("/repo", [canvas(".doan/canvases/card.html", {})]),
    ]);
    const commons = (root: string) => ({ "/repo": "/repo/.git", "/sibling": "/repo/.git", "/other": "/other/.git", "/x": "/x/.git" })[root];
    expect(grouped(searchMatch(index, "card", "/repo", commons)).map(([root]) => root)).toEqual(["/repo", "/sibling", "/x", "/other"]);
  });

  it("groups empty queries in saved order and keeps the order inside a group", () => {
    const index = searchIndex([folder("/other", [canvas(".doan/canvases/z.html"), canvas(".doan/canvases/a.html")]), folder("/repo", [canvas(".doan/canvases/m.html")])]);
    const results = searchMatch(index, "", null, commonOf);
    const groups = groupResults(results, names);
    expect(groups.map(group => [group.root, group.name, group.title, group.rows.map(row => row.kind === "conversation" ? row.conversationId : row.path)])).toEqual([
      ["/other", "brand-kit", "brand-kit", [".doan/canvases/z.html", ".doan/canvases/a.html"]],
      ["/repo", "acme-web", "acme-web · main", [".doan/canvases/m.html"]],
    ]);
    expect(groups.flatMap(group => group.rows)).toEqual(results);
  });

  it("keeps same-named folders outside git in separate groups", () => {
    const same = new Map([["/a/design", { name: "design", title: "design" }], ["/b/design", { name: "design", title: "design" }]]);
    const index = searchIndex([folder("/a/design", [canvas(".doan/canvases/card.html")]), folder("/b/design", [canvas(".doan/canvases/card.html")])]);
    const groups = groupResults(searchMatch(index, "card", null, () => undefined), same);
    expect(groups.map(group => [group.root, group.title])).toEqual([["/a/design", "design"], ["/b/design", "design"]]);
  });

  it("gives every row a distinct key down to the frame index", () => {
    const index = searchIndex([
      folder("/repo", [canvas(".doan/canvases/a.html", { frames: [{ id: "dup" }, { id: "dup" }] }), canvas(".doan/canvases/b.html", { frames: [{ id: "dup" }] })]),
      folder("/sibling", [canvas(".doan/canvases/a.html", { frames: [{ id: "dup" }] })]),
    ]);
    const keys = index.map(entry => resultKey(entry));
    expect(new Set(keys).size).toBe(keys.length);
    const [, frame] = searchMatch(index, "", "/repo", commonOf, "frame");
    expect(resultKey(frame!)).toBe(resultKey(index[2]!));
  });
});

describe("quick open result parts", () => {
  it("names the canvas and frame detail lines and keeps the accessible name", () => {
    expect(resultParts({ kind: "frame", root: "/code/acme-web", path: ".doan/canvases/settings/billing.html", canvasLabel: "Billing & plans", label: "Card declined", frameId: "card-declined", frameIndex: 3, number: "4", ancestors: [] }, "acme-web · main"))
      .toEqual({ icon: "frame", name: "Card declined", detail: "Billing & plans › 4", accessibleName: "Card declined — Billing & plans › 4 · acme-web · main" });
    expect(resultParts({ kind: "canvas", root: "/b", path: ".doan/canvases/research/card-decline-patterns.html", canvasLabel: "Card decline patterns", label: "Card decline patterns" }, undefined))
      .toEqual({ icon: "canvas", name: "Card decline patterns", detail: "research/card-decline-patterns.html", accessibleName: "Card decline patterns — research/card-decline-patterns.html" });
  });
});

describe("quick open outside click", () => {
  const rect = { left: 100, top: 128, right: 740, bottom: 600 };
  const press = (x: number, y: number, button = 0) => ({ x, y, button });
  it("closes only for a primary press and release both outside the border box", () => {
    expect(outsideDialog(rect, press(300, 300), { x: 300, y: 300 })).toBe(false);
    for (const [x, y] of [[99, 300], [741, 300], [300, 127], [300, 601]] as const) {
      expect(outsideDialog(rect, press(x, y), { x, y })).toBe(true);
    }
    expect(outsideDialog(rect, press(300, 300), { x: 50, y: 50 })).toBe(false);
    expect(outsideDialog(rect, press(50, 50), { x: 300, y: 300 })).toBe(false);
    expect(outsideDialog(rect, press(50, 50, 2), { x: 50, y: 50 })).toBe(false);
    expect(outsideDialog(rect, press(50, 50, 1), { x: 50, y: 50 })).toBe(false);
  });

  it("treats the border line as inside", () => {
    for (const [x, y] of [[100, 300], [740, 300], [300, 128], [300, 600]] as const) {
      expect(outsideDialog(rect, press(x, y), { x, y })).toBe(false);
    }
  });

  it("never closes for a press or a release on the header strip, its no-drag controls included", () => {
    const strip = { left: 0, top: 0, right: 1238, bottom: 56 };
    // The mode capsule and the history buttons sit inside the strip; the backdrop below it still closes.
    expect(outsideDialog(rect, press(620, 28), { x: 620, y: 28 }, strip)).toBe(false);
    expect(outsideDialog(rect, press(400, 28), { x: 400, y: 400 }, strip)).toBe(false);
    expect(outsideDialog(rect, press(50, 400), { x: 50, y: 20 }, strip)).toBe(false);
    expect(outsideDialog(rect, press(50, 56), { x: 50, y: 56 }, strip)).toBe(false);
    expect(outsideDialog(rect, press(50, 57), { x: 50, y: 57 }, strip)).toBe(true);
    expect(outsideDialog(rect, press(50, 400), { x: 50, y: 400 }, strip)).toBe(true);
    expect(outsideDialog(rect, press(50, 400), { x: 50, y: 400 }, null)).toBe(true);
  });
});

const NOW = Date.parse("2026-11-13T12:00:00.000Z");
const MIN = 60_000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();
function talk(conversationId: string, patch: Partial<ConversationSummary> = {}): ConversationSummary {
  return { conversationId, title: conversationId, owner: "doan", provider: "claude", fromHome: false,
    phase: "ended", unseen: false, queued: 0, working: false, lastActivityAt: ago(MIN), preview: "", ...patch };
}
const rowsIn = (entries: readonly SearchFolder[]) => (root: string) => {
  const entry = entries.find(item => item.path === root);
  return entry?.kind === "list" ? entry.canvases : null;
};
const listsOf = (lists: Record<string, readonly ConversationSummary[] | "loading" | "error">): ConversationLists => new Map(Object.entries(lists));
const fullIndex = (entries: readonly SearchFolder[], lists: ConversationLists) => [...searchIndex(entries), ...conversationEntries(lists, rowsIn(entries))];
const conversationIds = (results: readonly SearchResult[]) => results.map(result => result.kind === "conversation" ? result.conversationId : `${result.kind}:${result.label}`);

describe("quick open conversation index", () => {
  const billing = canvas(".doan/canvases/settings/billing.html", { id: "billing" });
  const twin = canvas(".doan/canvases/copy.html", { id: "billing" });
  const plain = canvas(".doan/canvases/plain.html");

  it("indexes a canvas conversation only when its canvas is exactly one listed row, named by the file stem", () => {
    const entries = [folder("/repo", [billing, plain])];
    const index = conversationEntries(listsOf({ "/repo": [
      talk("one", { title: "Edit billing", canvas: { path: billing.path, id: "billing" }, lastActivityAt: ago(2 * MIN) }),
      talk("gone", { canvas: { path: ".doan/canvases/gone.html", id: "gone" } }),
      talk("path", { canvas: { path: plain.path } }),
    ] }), rowsIn(entries));
    expect(index.map(entry => entry.conversationId)).toEqual(["one", "path"]);
    expect(index[0]).toEqual({ kind: "conversation", root: "/repo", conversationId: "one", title: "Edit billing",
      canvas: { path: billing.path, label: "billing" }, lastActivityAt: ago(2 * MIN), fields: ["edit billing"] });
    const duplicated = conversationEntries(listsOf({ "/repo": [talk("dup", { canvas: { path: billing.path, id: "billing" } })] }), rowsIn([folder("/repo", [billing, twin])]));
    expect(duplicated).toEqual([]);
  });

  it("indexes project, canvas, legacy external and unreadable conversations alike", () => {
    const entries = [folder("/repo", [billing])];
    const index = conversationEntries(listsOf({ "/repo": [
      talk("project", { title: "Checkout flow" }),
      talk("older", { canvas: { path: billing.path, id: "billing" } }),
      talk("legacy", { owner: "legacy-external" }),
      talk("unreadable", { readError: true, lastActivityAt: "", preview: "" }),
    ] }), rowsIn(entries));
    expect(index.map(entry => entry.conversationId)).toEqual(["project", "older", "legacy", "unreadable"]);
    expect(index[0]).toEqual({ kind: "conversation", root: "/repo", conversationId: "project", title: "Checkout flow", lastActivityAt: ago(MIN), fields: ["checkout flow"] });
    expect(index[3]).toMatchObject({ lastActivityAt: "" });
  });

  it("leaves out a root whose list is not read, whose list failed, or whose folder is not a list", () => {
    const entries: SearchFolder[] = [folder("/repo", []), folder("/failed", []), { path: "/reading", kind: "loading" }, folder("/waiting", [])];
    const index = conversationEntries(listsOf({ "/repo": [talk("a")], "/failed": "error", "/reading": [talk("b")], "/waiting": "loading" }), rowsIn(entries));
    expect(index.map(entry => [entry.root, entry.conversationId])).toEqual([["/repo", "a"]]);
  });
});

describe("quick open conversation matching", () => {
  const checkout = canvas(".doan/canvases/checkout.html", { id: "checkout" });
  const billing = canvas(".doan/canvases/billing.html", { id: "billing", frames: [{ id: "summary", title: "Checkout summary" }] });

  it("matches conversation titles only, ranked by the same prefix, word start and substring scores", () => {
    const entries = [folder("/repo", [checkout])];
    const index = fullIndex(entries, listsOf({ "/repo": [
      talk("sub", { title: "Precheckout notes" }), talk("word", { title: "Tighten the checkout copy" }), talk("prefix", { title: "Checkout flow" }),
      talk("canvas-only", { title: "Header", canvas: { path: checkout.path, id: "checkout" } }),
    ] }));
    // "canvas-only" is on the checkout canvas, but its canvas name is not one of its fields.
    expect(conversationIds(searchMatch(index, "checkout", "/repo", commonOf, "conversation"))).toEqual(["prefix", "word", "sub"]);
    expect(conversationIds(searchMatch(index, "tighten copy", "/repo", commonOf, "conversation"))).toEqual(["word"]);
  });

  it("puts canvases and frames in index order before conversations of equal score and proximity", () => {
    const entries = [folder("/repo", [billing, checkout])];
    const index = fullIndex(entries, listsOf({ "/repo": [talk("talk", { title: "Checkout flow for guests" })] }));
    expect(conversationIds(searchMatch(index, "checkout", "/repo", commonOf))).toEqual(["frame:Checkout summary", "canvas:checkout", "talk"]);
  });

  it("ranks conversations by proximity: the workspace, its other worktrees, then other repositories", () => {
    const entries = [folder("/other", []), folder("/sibling", []), folder("/repo", [])];
    const lists = listsOf({ "/other": [talk("o", { title: "Checkout" })], "/sibling": [talk("s", { title: "Checkout" })], "/repo": [talk("r", { title: "Checkout" })] });
    const commons = (root: string) => ({ "/repo": "/repo/.git", "/sibling": "/repo/.git", "/other": "/other/.git" })[root];
    expect(conversationIds(searchMatch(fullIndex(entries, lists), "checkout", "/repo", commons))).toEqual(["r", "s", "o"]);
    // Home ranks by score, then index order.
    expect(conversationIds(searchMatch(fullIndex(entries, lists), "checkout", null, commons))).toEqual(["o", "s", "r"]);
  });

  it("filters to conversations on the Conversations tab and keeps them out of the Canvases and Frames tabs", () => {
    const entries = [folder("/repo", [billing, checkout])];
    const index = fullIndex(entries, listsOf({ "/repo": [talk("talk", { title: "Checkout flow" })] }));
    expect(conversationIds(searchMatch(index, "checkout", "/repo", commonOf, "conversation"))).toEqual(["talk"]);
    expect(conversationIds(searchMatch(index, "checkout", "/repo", commonOf, "canvas"))).toEqual(["canvas:checkout"]);
    expect(conversationIds(searchMatch(index, "checkout", "/repo", commonOf, "frame"))).toEqual(["frame:Checkout summary"]);
    expect(countMatches(index, "checkout", "conversation")).toBe(1);
  });

  it("lists the scope's conversations for an empty Conversations query, most recent first, unread histories last, at most 50", () => {
    const entries = [folder("/repo", [checkout]), folder("/other", [])];
    const lists = listsOf({
      "/repo": [talk("old", { lastActivityAt: ago(60 * MIN) }), talk("unread", { readError: true, lastActivityAt: "" }), talk("new", { lastActivityAt: ago(MIN) })],
      "/other": [talk("elsewhere", { lastActivityAt: ago(30 * MIN) })],
    });
    expect(conversationIds(searchMatch(fullIndex(entries, lists), "", "/repo", commonOf, "conversation"))).toEqual(["new", "old", "unread"]);
    expect(conversationIds(searchMatch(fullIndex(entries, lists), "", null, commonOf, "conversation"))).toEqual(["new", "elsewhere", "old", "unread"]);
    // All and Canvases still list canvases only.
    expect(conversationIds(searchMatch(fullIndex(entries, lists), "", "/repo", commonOf))).toEqual(["canvas:checkout"]);
    expect(conversationIds(searchMatch(fullIndex(entries, lists), "", "/repo", commonOf, "canvas"))).toEqual(["canvas:checkout"]);
    const many = listsOf({ "/repo": Array.from({ length: 60 }, (_, i) => talk(`c${i}`, { lastActivityAt: ago(i * MIN) })) });
    const shown = searchMatch(fullIndex(entries, many), "", "/repo", commonOf, "conversation");
    expect(shown).toHaveLength(50);
    expect(conversationIds(shown).at(-1)).toBe("c49");
  });

  it("breaks equal activity times by conversation id, as the Conversation menu does", () => {
    const at = ago(5 * MIN);
    const entries = [folder("/repo", [])];
    const lists = listsOf({ "/repo": [talk("m", { lastActivityAt: at }), talk("b", { lastActivityAt: at }), talk("z", { lastActivityAt: at }), talk("x", { lastActivityAt: "" }), talk("a", { lastActivityAt: "" })] });
    expect(conversationIds(searchMatch(fullIndex(entries, lists), "", "/repo", commonOf, "conversation"))).toEqual(["b", "m", "z", "a", "x"]);
  });

  it("groups an empty Conversations query by each root's most recent conversation", () => {
    const entries = [folder("/repo", []), folder("/sibling", []), folder("/other", [])];
    const lists = listsOf({
      "/repo": [talk("r1", { lastActivityAt: ago(12 * MIN) }), talk("r2", { lastActivityAt: ago(120 * MIN) })],
      "/sibling": [talk("s1", { lastActivityAt: ago(180 * MIN) })],
      "/other": [talk("o1", { lastActivityAt: ago(0) }), talk("o2", { lastActivityAt: ago(300 * MIN) })],
    });
    const groups = groupResults(searchMatch(fullIndex(entries, lists), "", null, commonOf, "conversation"), new Map());
    expect(groups.map(group => [group.root, conversationIds(group.rows)])).toEqual([
      ["/other", ["o1", "o2"]], ["/repo", ["r1", "r2"]], ["/sibling", ["s1"]],
    ]);
  });
});

describe("quick open conversation rows", () => {
  const canvasTalk: ConversationResult = { kind: "conversation", root: "/code/acme-web", conversationId: "c1", title: "Tighten the checkout copy",
    canvas: { path: ".doan/canvases/checkout.html", label: "checkout" }, lastActivityAt: ago(12 * MIN) };
  const projectTalk: ConversationResult = { kind: "conversation", root: "/code/acme-web", conversationId: "p1", title: "Checkout flow for guests", lastActivityAt: ago(25 * 60 * MIN) };

  it("names the canvas or the project, then the Conversation menu's time, spelled out in the accessible name", () => {
    expect(resultParts(canvasTalk, "acme-web · main", NOW)).toEqual({ icon: "conversation", name: "Tighten the checkout copy", detail: "checkout · 12m",
      accessibleName: "Tighten the checkout copy — checkout · 12 minutes ago · acme-web · main" });
    expect(resultParts(projectTalk, "acme-web · main", NOW)).toEqual({ icon: "conversation", name: "Checkout flow for guests", detail: "Project conversation · 1d",
      accessibleName: "Checkout flow for guests — Project conversation · 1 day ago · acme-web · main" });
  });

  it("adds no time for a conversation whose history could not be read", () => {
    expect(resultParts({ ...projectTalk, lastActivityAt: "" }, "acme-web · main", NOW)).toEqual({ icon: "conversation", name: "Checkout flow for guests", detail: "Project conversation",
      accessibleName: "Checkout flow for guests — Project conversation · acme-web · main" });
    expect(resultParts({ ...canvasTalk, lastActivityAt: "" }, undefined, NOW)).toMatchObject({ detail: "checkout", accessibleName: "Tighten the checkout copy — checkout" });
  });

  it("keys a conversation row by its id, apart from every canvas and frame key", () => {
    expect(resultKey(canvasTalk)).toBe(JSON.stringify(["conversation", "c1"]));
    expect(resultKey({ ...canvasTalk, title: "Renamed", lastActivityAt: ago(0) })).toBe(resultKey(canvasTalk));
    expect(resultKey(projectTalk)).not.toBe(resultKey(canvasTalk));
  });
});

describe("quick open shown conversation", () => {
  const canvasTalk: ConversationResult = { kind: "conversation", root: "/repo", conversationId: "c1", title: "t", canvas: { path: ".doan/canvases/a.html", label: "a" }, lastActivityAt: "" };
  const projectTalk: ConversationResult = { kind: "conversation", root: "/repo", conversationId: "p1", title: "t", lastActivityAt: "" };

  it("is the Overview's conversation for a project conversation of the same root", () => {
    expect(sameShownConversation(projectTalk, { kind: "overview", root: "/repo", conversationId: "p1" })).toBe(true);
    expect(sameShownConversation(projectTalk, { kind: "overview", root: "/repo", conversationId: "other" })).toBe(false);
    expect(sameShownConversation(projectTalk, { kind: "overview", root: "/repo", conversationId: null })).toBe(false);
    expect(sameShownConversation(projectTalk, { kind: "overview", root: "/sibling", conversationId: "p1" })).toBe(false);
    expect(sameShownConversation(projectTalk, { kind: "canvas", root: "/repo", path: ".doan/canvases/a.html", conversationId: "p1" })).toBe(false);
  });

  it("is the open canvas panel's conversation for a canvas conversation of that canvas", () => {
    expect(sameShownConversation(canvasTalk, { kind: "canvas", root: "/repo", path: ".doan/canvases/a.html", conversationId: "c1" })).toBe(true);
    expect(sameShownConversation(canvasTalk, { kind: "canvas", root: "/repo", path: ".doan/canvases/b.html", conversationId: "c1" })).toBe(false);
    expect(sameShownConversation(canvasTalk, { kind: "canvas", root: "/repo", path: ".doan/canvases/a.html", conversationId: null })).toBe(false);
    expect(sameShownConversation(canvasTalk, { kind: "canvas", root: "/other", path: ".doan/canvases/a.html", conversationId: "c1" })).toBe(false);
    expect(sameShownConversation(canvasTalk, { kind: "overview", root: "/repo", conversationId: "c1" })).toBe(false);
  });

  it("is never shown on Home or another page", () => {
    expect(sameShownConversation(projectTalk, null)).toBe(false);
    expect(sameShownConversation(canvasTalk, null)).toBe(false);
  });
});

// frame-hierarchy: a nested frame's detail line names its enclosing frames, and their names find it below own matches.
describe("quick open nested frames", () => {
  const nested = [
    { id: "journey", title: "사용자 여정 지도" },
    { id: "template-guide", title: "설문조사" },
    { id: "reply", title: "응답", parent: 1 },
    { id: "info", title: "설문 정보", parent: 2 },
    { id: "form", title: "설문 폼", parent: 2 },
    { id: "", parent: 1 },
    { id: "toolbar", title: "Editor toolbar", parent: 5 },
    { id: "layout", title: "레이아웃 가이드" },
  ];
  const row = (frames = nested) => canvas(".doan/canvases/platform-survey-guide.html", { frames });
  const parts = (result: SearchResult) => resultParts(result, "skillflo-b2e · main");

  it("carries each frame's hierarchical number and its enclosing frames' names, outermost first", () => {
    const frames = searchIndex([folder("/repo", [row()])]).filter(entry => entry.kind === "frame");
    expect(frames.map(entry => entry.kind === "frame" ? [entry.number, entry.ancestors] : null)).toEqual([
      ["1", []], ["2", []], ["2.1", ["설문조사"]], ["2.1.1", ["설문조사", "응답"]], ["2.1.2", ["설문조사", "응답"]], ["2.2", ["설문조사"]], ["2.2.1", ["설문조사", "(no id)"]], ["3", []],
    ]);
  });

  it("writes the detail line as canvas › enclosing names › number, and a top-level frame's as before", () => {
    const [direct, info, , , toolbar] = searchMatch(searchIndex([folder("/repo", [row()])]), "", "/repo", commonOf, "frame").slice(2);
    expect(parts(direct!)).toMatchObject({ detail: "platform-survey-guide › 설문조사 › 2.1", accessibleName: "응답 — platform-survey-guide › 설문조사 › 2.1 · skillflo-b2e · main" });
    expect(parts(info!).detail).toBe("platform-survey-guide › 설문조사 › 응답 › 2.1.1");
    expect(parts(toolbar!).detail).toBe("platform-survey-guide › 설문조사 › (no id) › 2.2.1");
    const top = searchMatch(searchIndex([folder("/repo", [row()])]), "", "/repo", commonOf, "frame")[7]!;
    expect(parts(top).detail).toBe("platform-survey-guide › 3");
  });

  it("finds frames by an enclosing frame's name, below every frame found by its own title or id", () => {
    const index = searchIndex([folder("/repo", [row(), canvas(".doan/canvases/other.html", { frames: [{ id: "응답-archive" }] })])]);
    expect(searchMatch(index, "응답", "/repo", commonOf).map(result => result.label)).toEqual(["응답", "응답-archive", "설문 정보", "설문 폼"]);
    expect(countMatches(index, "응답", "frame")).toBe(4);
    // Every token must still match, in the frame's own fields or its enclosing ones.
    expect(searchMatch(index, "응답 폼", "/repo", commonOf).map(result => result.label)).toEqual(["설문 폼"]);
    expect(searchMatch(index, "template-guide", "/repo", commonOf, "frame").map(result => result.label)).toEqual(["설문조사", "응답", "설문 정보", "설문 폼", "(no id)", "Editor toolbar"]);
  });

  it("finds a canvas that is not open from doan ls's parents, and the open one from its rendered frames", () => {
    const rendered = { root: "/repo", path: ".doan/canvases/platform-survey-guide.html", frames: [{ id: "reply", title: "응답" }, { id: "info", title: "설문 정보", parent: 0 }] };
    expect(searchMatch(searchIndex([folder("/repo", [row()])], rendered), "응답", "/repo", commonOf).map(result => parts(result).detail)).toEqual([
      "platform-survey-guide › 1", "platform-survey-guide › 응답 › 1.1",
    ]);
  });

  it("underlines the enclosing name that found the frame, and none when the frame's own name matched", () => {
    const [direct, info] = searchMatch(searchIndex([folder("/repo", [row()])]), "응답", "/repo", commonOf);
    expect(detailRuns(direct!, parts(direct!).detail, "응답").filter(run => run.match)).toEqual([]);
    expect(detailRuns(info!, parts(info!).detail, "응답")).toEqual([
      { text: "platform-survey-guide › ", match: false }, { text: "설문조사", match: false }, { text: " › ", match: false },
      { text: "응답", match: true }, { text: " › ", match: false }, { text: "2.1.1", match: false },
    ]);
    expect(detailRuns(info!, parts(info!).detail, "응답").map(run => run.text).join("")).toBe(parts(info!).detail);
    const top = { kind: "frame" as const, root: "/r", path: "a.html", canvasLabel: "a", label: "b", frameId: "b", frameIndex: 0, number: "1", ancestors: [] };
    expect(detailRuns(top, "a › 1", "b")).toEqual([{ text: "a › 1", match: false }]);
    const byId = { kind: "frame" as const, root: "/r", path: "a.html", canvasLabel: "a", label: "Details", frameId: "sheet", frameIndex: 1, number: "1.1", ancestors: ["sheet list"] };
    expect(detailRuns(byId, "a › sheet list › 1.1", "sheet").filter(run => run.match)).toEqual([]);
  });

  it("leaves a flat canvas's frames exactly as before: numbered by place, found by their own fields only", () => {
    const flat = [{ id: "cart", title: "Cart" }, { id: "pay", title: "Payment" }, { id: "done" }];
    const index = searchIndex([folder("/repo", [canvas(".doan/canvases/checkout.html", { frames: flat })])]);
    expect(index.filter(entry => entry.kind === "frame").map(entry => [parts(entry).detail, entry.inherited !== undefined])).toEqual([
      ["checkout › 1", false], ["checkout › 2", false], ["checkout › 3", false],
    ]);
  });
});
