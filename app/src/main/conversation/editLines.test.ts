import { describe, expect, it } from "vitest";
import claudeEdits from "./fixtures/claude-edit-results.json";
import codexChanges from "./fixtures/codex-file-changes.json";
import copilotEdits from "./fixtures/acp-copilot-edits.json";
import { countStructuredPatch, countTextChange, countUnifiedDiff, EDIT_DISTANCE_MAX, EDIT_LINES_MAX } from "./editLines";

const lines = (n: number, tag = "line") => Array.from({ length: n }, (_, i) => `${tag} ${i}\n`).join("");

// Interleave warmed samples and use each side's fastest run so scheduler pauses do not set the budget.
function relativeTime<T>(run: () => T, baseline: () => unknown, limit: number): T {
  let best = Infinity, base = Infinity;
  let value = run();
  baseline();
  const sample = (work: () => unknown) => {
    const start = performance.now();
    for (let i = 0; i < 3; i++) work();
    return performance.now() - start;
  };
  for (let i = 0; i < 21; i++) {
    const target = () => { value = run(); };
    if (i % 2 === 0) {
      base = Math.min(base, sample(baseline));
      best = Math.min(best, sample(target));
    } else {
      best = Math.min(best, sample(target));
      base = Math.min(base, sample(baseline));
    }
  }
  const ratio = best / base;
  console.info(`Edit lines: ${ratio.toFixed(2)}x baseline (limit ${limit}x)`);
  expect(ratio).toBeLessThan(limit);
  return value;
}

describe("countUnifiedDiff", () => {
  it("counts the added and removed lines of a hunk", () => {
    expect(countUnifiedDiff("--- a/a.ts\n+++ b/a.ts\n@@ -1,3 +1,4 @@\n keep\n-old\n+new\n+more\n keep\n")).toEqual({ added: 2, removed: 1 });
  });
  it("counts every hunk of a diff with several", () => {
    const diff = "--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n-a\n+A\n x\n@@ -10,2 +10,3 @@\n y\n-b\n+B\n+C\n";
    expect(countUnifiedDiff(diff)).toEqual({ added: 3, removed: 2 });
  });
  it("counts a diff without file headers", () => {
    expect(countUnifiedDiff("@@ -1 +1 @@\n-a\n+b\n")).toEqual({ added: 1, removed: 1 });
  });
  it("counts a new file's diff as added lines only", () => {
    expect(countUnifiedDiff("diff --git a/n.ts b/n.ts\nnew file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@ -0,0 +1,3 @@\n+a\n+b\n+c\n")).toEqual({ added: 3, removed: 0 });
  });
  it("counts a deleted file's diff as removed lines only", () => {
    expect(countUnifiedDiff("--- a/d.ts\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-b\n")).toEqual({ added: 0, removed: 2 });
  });
  it("does not count the no-newline marker", () => {
    expect(countUnifiedDiff("--- a/a\n+++ b/a\n@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+a\n")).toEqual({ added: 1, removed: 1 });
  });
  // Inside a hunk, a line is a removal whatever follows its "-", even when it reads like a file header.
  it("counts removed lines that start with -- as removals, not headers", () => {
    expect(countUnifiedDiff("--- a/a.sql\n+++ b/a.sql\n@@ -1,3 +1,1 @@\n--- a comment\n-- another\n+x\n-y\n")).toEqual({ added: 1, removed: 3 });
    expect(countUnifiedDiff("--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n+++ plus\n")).toEqual({ added: 1, removed: 1 });
  });
  it("counts a diff with CRLF line ends", () => {
    expect(countUnifiedDiff("--- a/a\r\n+++ b/a\r\n@@ -1,2 +1,2 @@\r\n-a\r\n+b\r\n c\r\n")).toEqual({ added: 1, removed: 1 });
  });
  it("counts the hunks of several files in one diff", () => {
    const diff = "--- a/a\n+++ b/a\n@@ -1 +1 @@\n-a\n+b\n--- a/b\n+++ b/b\n@@ -1 +1,2 @@\n x\n+y\n";
    expect(countUnifiedDiff(diff)).toEqual({ added: 2, removed: 1 });
  });
  it.each([
    ["an empty text", ""],
    ["headers only", "--- a/e.ts\n+++ b/e.ts\n"],
    ["an empty new file's headers", "diff --git a/e b/e\nnew file mode 100644\nindex 0000000..e69de29\n"],
    ["a binary diff", "diff --git a/i.png b/i.png\nindex 1..2 100644\nBinary files a/i.png and b/i.png differ\n"],
    ["a hunk header without counts", "--- a/a\n+++ b/a\n@@\n-a\n+b\n"],
    ["a hunk shorter than its header", "@@ -1,3 +1,3 @@\n-a\n+b\n"],
    ["a hunk line without a prefix", "@@ -1,2 +1,2 @@\n-a\n+b\nzz\n"],
    ["changed lines past the hunk's counts", "@@ -1 +1 @@\n-a\n+b\n+c\n"],
  ])("is unknown for %s", (_name, text) => {
    expect(countUnifiedDiff(text)).toBeNull();
  });
});

describe("countStructuredPatch", () => {
  it("counts the + and - lines of a hunk", () => {
    expect(countStructuredPatch([{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines: [" a", "-b", "+B", " c"] }])).toEqual({ added: 1, removed: 1 });
  });
  // MultiEdit and replace_all each come as one patch with a hunk per changed place.
  it("sums the hunks of a MultiEdit or replace_all patch", () => {
    const hunks = [
      { oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, lines: ["-foo()", "+bar()"] },
      { oldStart: 9, oldLines: 3, newStart: 9, newLines: 4, lines: [" x", "-foo()", "+bar()", "+baz()", " y"] },
      { oldStart: 20, oldLines: 1, newStart: 21, newLines: 0, lines: ["-foo()"] },
    ];
    expect(countStructuredPatch(hunks)).toEqual({ added: 3, removed: 3 });
  });
  it("does not count the no-newline marker and counts -- lines as removals", () => {
    expect(countStructuredPatch([{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["--- x", "\\ No newline at end of file", "+y"] }])).toEqual({ added: 1, removed: 1 });
  });
  it("counts an empty patch as no change", () => {
    expect(countStructuredPatch([])).toEqual({ added: 0, removed: 0 });
  });
  it.each<[string, unknown]>([
    ["not a list", { lines: ["+a"] }], ["a hunk that is not an object", ["+a"]], ["a hunk without lines", [{ oldStart: 1 }]],
    ["a line that is not text", [{ lines: ["+a", 3] }]], ["a line without a prefix", [{ lines: ["a"] }]], ["an empty line", [{ lines: [""] }]],
  ])("is unknown for %s", (_name, hunks) => {
    expect(countStructuredPatch(hunks)).toBeNull();
  });
});

describe("countTextChange", () => {
  it("counts the lines one edit changed in the middle of a file", () => {
    expect(countTextChange("a\nb\nc\nd\n", "a\nB\nc\nd\nE\n")).toEqual({ added: 2, removed: 1 });
  });
  it("counts a new file as added lines and a deleted file as removed lines", () => {
    expect(countTextChange("", "a\nb\nc\n")).toEqual({ added: 3, removed: 0 });
    expect(countTextChange("a\nb\n", "")).toEqual({ added: 0, removed: 2 });
  });
  it("counts empty files and unchanged text as no change", () => {
    expect(countTextChange("", "")).toEqual({ added: 0, removed: 0 });
    expect(countTextChange("same\ntext\n", "same\ntext\n")).toEqual({ added: 0, removed: 0 });
  });
  // As git counts it: a last line that gains or loses its newline is a changed line.
  it("counts a last line without a newline", () => {
    expect(countTextChange("a\nb", "a\nb\nc")).toEqual({ added: 2, removed: 1 });
    expect(countTextChange("a", "a\n")).toEqual({ added: 1, removed: 1 });
    expect(countTextChange("", "a")).toEqual({ added: 1, removed: 0 });
  });
  it("reads CRLF and LF line ends as the same", () => {
    expect(countTextChange("a\r\nb\r\nc\r\n", "a\nb\nc\n")).toEqual({ added: 0, removed: 0 });
    expect(countTextChange("a\r\nb\nc\r\n", "a\nB\r\nc\n")).toEqual({ added: 1, removed: 1 });
  });
  it("counts the shortest change when lines repeat", () => {
    expect(countTextChange("x\na\nx\nb\nx\n", "x\nb\nx\na\nx\n")).toEqual({ added: 2, removed: 2 });
    expect(countTextChange("a\nb\nc\na\nb\nb\na\n", "c\nb\na\nb\na\nc\n")).toEqual({ added: 2, removed: 3 });
  });
  it("counts a change at exactly the distance limit", () => {
    expect(countTextChange(lines(EDIT_DISTANCE_MAX / 2, "old"), lines(EDIT_DISTANCE_MAX / 2, "new"))).toEqual({ added: EDIT_DISTANCE_MAX / 2, removed: EDIT_DISTANCE_MAX / 2 });
  });
  it("is unknown past the distance limit", () => {
    expect(countTextChange("", lines(EDIT_DISTANCE_MAX + 1))).toBeNull();
    expect(countTextChange(lines(EDIT_DISTANCE_MAX / 2 + 1, "old"), lines(EDIT_DISTANCE_MAX / 2, "new"))).toBeNull();
  });
  it("is unknown when the two texts hold more lines than the limit, however small the change", () => {
    const text = lines(EDIT_LINES_MAX / 2);
    expect(countTextChange(text, text + "x\n")).toBeNull();
    const fits = lines(EDIT_LINES_MAX / 2 - 1);
    expect(countTextChange(fits, fits + "x\n")).toEqual({ added: 1, removed: 0 });
  });
  // Both sizes exceed the distance cap: 8x more lines must not cause 64x quadratic diff work in main.
  it("bounds growth when a whole 5,000-line canvas is rewritten", () => {
    const before = lines(5_000, "old"), after = lines(5_000, "new");
    const smallBefore = lines(625, "old"), smallAfter = lines(625, "new");
    expect(countTextChange(smallBefore, smallAfter)).toBeNull();
    expect(relativeTime(() => countTextChange(before, after), () => countTextChange(smallBefore, smallAfter), 12)).toBeNull();
  });
  // Reading/interning bytes is unavoidable; repeated diff comparisons must be independent of line length.
  it("bounds long-prefix comparisons by linear interning plus a short-line diff", () => {
    const texts = (prefix: string) => [
      Array.from({ length: 9_800 }, (_, i) => `${prefix}${i}\n`).join(""),
      Array.from({ length: 9_800 }, (_, i) => i % 24 === 0 && i < 9_600 ? `${prefix}${i}!\n` : `${prefix}${i}\n`).join(""),
    ] as const;
    const [before, after] = texts("p".repeat(1_000));
    const [shortBefore, shortAfter] = texts("p");
    const baseline = () => {
      const unique = new Set<string>();
      for (const text of [before, after]) for (const row of text.split("\n")) unique.add(row);
      return { size: unique.size, counts: countTextChange(shortBefore, shortAfter) };
    };
    expect(baseline()).toEqual({ size: 10_201, counts: { added: 400, removed: 400 } });
    expect(relativeTime(() => countTextChange(before, after), baseline, 4)).toEqual({ added: 400, removed: 400 });
  });
  // Keep D = 800 at both sizes; adding unchanged repeated lines must not introduce quadratic work.
  it("bounds growth near the distance limit among repeated lines", () => {
    const texts = (n: number) => [
      Array.from({ length: n }, (_, i) => i % 3 ? "}\n" : `x${i}\n`).join(""),
      Array.from({ length: n }, (_, i) => i % 3 ? "}\n" : i < 1_200 ? `y${i}\n` : `x${i}\n`).join(""),
    ] as const;
    const [before, after] = texts(9_000), [smallBefore, smallAfter] = texts(1_200);
    expect(countTextChange(smallBefore, smallAfter)).toEqual({ added: 400, removed: 400 });
    expect(relativeTime(() => countTextChange(before, after), () => countTextChange(smallBefore, smallAfter), 12)).toEqual({ added: 400, removed: 400 });
  });
});

// Inputs from recorded edit turns (fixtures/README.md); each expected count is that turn's `git diff --numstat`.
type Recorded = Record<string, Record<string, { frames: Record<string, any>[] }>>;
const recorded = (fixture: unknown, version: string, kind: string) => (fixture as Recorded)[version]![kind]!.frames;
const change = (added: number, removed: number) => ({ added, removed });

describe("recorded Claude Code edit results", () => {
  const results = (version: string, kind: string) =>
    recorded(claudeEdits, version, kind).map(f => f.tool_use_result).filter(r => r && typeof r === "object" && Array.isArray(r.structuredPatch));
  it.each(["2.1.284", "2.1.332"])("counts %s's structuredPatch for edit, replace_all, overwrite and two parallel edits", version => {
    const count = (kind: string) => results(version, kind).map(r => countStructuredPatch(r.structuredPatch));
    expect(count("edit")).toEqual([change(1, 1)]);
    expect(count("replaceall")).toEqual([change(3, 3)]);
    expect(count("overwrite")).toEqual([change(2, 4)]);
    expect(count("parallel")).toEqual([change(1, 1), change(1, 1)]);
  });
  // A new file's Write comes with an empty patch: its lines are the content's.
  it.each(["2.1.284", "2.1.332"])("counts %s's new-file Write from its content, its patch being empty", version => {
    const [write] = results(version, "write");
    expect(write).toMatchObject({ type: "create", structuredPatch: [] });
    expect(countStructuredPatch(write.structuredPatch)).toEqual(change(0, 0));
    expect(countTextChange("", write.content)).toEqual(change(3, 0));
  });
});

describe("recorded Codex file changes", () => {
  const changes = (version: string, kind: string) => recorded(codexChanges, version, kind)
    .filter(f => f.method === "item/completed" && f.params.item.type === "fileChange" && f.params.item.status === "completed")
    .flatMap(f => f.params.item.changes as { path: string; kind: { type: string }; diff: string }[]);
  it.each(["0.158.0", "0.171.0"])("counts %s's update diffs, each path of a multi-path change on its own", version => {
    const count = (kind: string) => changes(version, kind).map(c => ({ type: c.kind.type, path: c.path, lines: countUnifiedDiff(c.diff) }));
    expect(count("edit")).toEqual([{ type: "update", path: "/repo/notes.txt", lines: change(1, 1) }]);
    expect(count("overwrite")).toEqual([{ type: "update", path: "/repo/config.txt", lines: change(2, 4) }]);
    expect(count("multipath")).toEqual([{ type: "update", path: "/repo/config.txt", lines: change(1, 1) }, { type: "update", path: "/repo/notes.txt", lines: change(1, 1) }]);
  });
  // add and delete carry the whole content, not a diff, so the normalizer must switch on the kind.
  it.each(["0.158.0", "0.171.0"])("reads %s's add and delete as whole content, not as a diff", version => {
    const [add] = changes(version, "write"), [del] = changes(version, "delete");
    expect([add!.kind.type, del!.kind.type]).toEqual(["add", "delete"]);
    expect(countUnifiedDiff(add!.diff)).toBeNull();
    expect(countUnifiedDiff(del!.diff)).toBeNull();
    expect(countTextChange("", add!.diff)).toEqual(change(3, 0));
    expect(countTextChange(del!.diff, "")).toEqual(change(0, 3));
  });
});

describe("recorded Copilot edits", () => {
  // The diff content of each completed tool call update, in recorded order.
  const diffs = (version: string, kind: string) => recorded(copilotEdits, version, kind)
    .map(f => f.params?.update).filter(u => u?.sessionUpdate === "tool_call_update" && u.status === "completed" && Array.isArray(u.content))
    .flatMap(u => (u.content as Record<string, any>[]).filter(c => c.type === "diff"))
    .map(c => ({ path: c.path as string, lines: countTextChange(c.oldText ?? "", c.newText) }));
  it("counts 1.0.89's edit, new file and overwrite", () => {
    expect(diffs("1.0.89", "edit")).toEqual([{ path: "/repo/notes.txt", lines: change(1, 1) }]);
    expect(diffs("1.0.89", "write")).toEqual([{ path: "/repo/hello.txt", lines: change(3, 0) }]);
    expect(diffs("1.0.89", "overwrite")).toEqual([{ path: "/repo/config.txt", lines: change(2, 4) }]);
  });
  it("counts 1.0.114's edit, new file, overwrite as a removal and an addition, delete and each path of a multi-path patch", () => {
    expect(diffs("1.0.114", "edit")).toEqual([{ path: "/repo/notes.txt", lines: change(1, 1) }]);
    expect(diffs("1.0.114", "write")).toEqual([{ path: "/repo/hello.txt", lines: change(3, 0) }]);
    expect(diffs("1.0.114", "overwrite")).toEqual([{ path: "/repo/config.txt", lines: change(0, 4) }, { path: "/repo/config.txt", lines: change(2, 0) }]);
    expect(diffs("1.0.114", "delete")).toEqual([{ path: "/repo/old.txt", lines: change(0, 3) }]);
    expect(diffs("1.0.114", "multipath")).toEqual([{ path: "/repo/notes.txt", lines: change(1, 1) }, { path: "/repo/config.txt", lines: change(1, 1) }]);
  });
});
