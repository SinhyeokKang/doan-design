import { describe, expect, test } from "vitest";
import type { ConversationEvent } from "../main/conversation/types";
import { threadItems, type ThreadItem } from "./threadItems";
import { reportsEveryEdit, turnChanges, type TurnEdit } from "./turnChanges";

const ROOT = "/Users/ada/code/shop";
let seq = 0;
const ev = (turnId: string, payload: Record<string, unknown>): ConversationEvent => ({ v: 1, conversationId: "c1", seq: ++seq, turnId, at: "2026-12-01T00:00:00Z", ...payload } as ConversationEvent);
const start = (turnId: string) => [ev(turnId, { type: "user.message", text: "Fix it", anchors: [] }), ev(turnId, { type: "turn.started" })];
const edit = (turnId: string, path: string | undefined, callId?: string) => ev(turnId, { type: "activity", kind: "edit", ...(path === undefined ? {} : { path }), summary: path ?? "Edited a file", ...(callId ? { callId } : {}) });
const result = (turnId: string, callId: string, path: string | undefined, added: number, removed: number) => ev(turnId, { type: "activity.result", callId, ...(path === undefined ? {} : { path }), lines: { added, removed } });
const done = (turnId: string) => ev(turnId, { type: "turn.done" });
const stopped = (turnId: string) => ev(turnId, { type: "interrupted", reason: "user" });
const card = (items: readonly ThreadItem[]) => items.filter((item): item is Extract<ThreadItem, { kind: "turnChanges" }> => item.kind === "turnChanges");
const edits = (events: readonly ConversationEvent[], source?: string): TurnEdit[] => {
  const found = card(threadItems(events, ROOT, false, undefined, undefined, source ? [{ path: source }] : undefined));
  expect(found).toHaveLength(1);
  return found[0]!.edits;
};

describe("reportsEveryEdit", () => {
  test("only Claude Code and Codex write a count for every applied edit", () => {
    expect(reportsEveryEdit("claude")).toBe(true);
    expect(reportsEveryEdit("codex")).toBe(true);
    for (const provider of ["copilot", "grok", "antigravity", "cursor"] as const) expect(reportsEveryEdit(provider)).toBe(false);
  });
});

describe("turnChanges", () => {
  test("one row per file in first-touch order, each the sum of its known counts, and the head the sum of every known count", () => {
    const view = turnChanges([
      { path: "src/a.css", lines: { added: 10, removed: 2 } },
      { path: ".doan/canvases/checkout-flow.html", lines: { added: 30, removed: 8 } },
      { path: "src/a.css", lines: { added: 2, removed: 0 } },
    ], true);
    expect(view).toEqual({
      files: [{ path: "src/a.css", canvas: false, lines: { added: 12, removed: 2 } }, { path: ".doan/canvases/checkout-flow.html", canvas: true, lines: { added: 30, removed: 8 } }],
      lines: { added: 42, removed: 10 },
    });
  });

  test("a file with only some known counts sums those; a file with none shows no numbers; zero is a known count", () => {
    const view = turnChanges([
      { path: "src/a.css", lines: { added: 3, removed: 1 } }, { path: "src/a.css", running: true },
      { path: "src/b.ts", untracked: true },
      { path: "src/c.ts", lines: { added: 0, removed: 0 } },
    ], true);
    expect(view?.files).toEqual([
      { path: "src/a.css", canvas: false, lines: { added: 3, removed: 1 } },
      { path: "src/b.ts", canvas: false },
      { path: "src/c.ts", canvas: false, lines: { added: 0, removed: 0 } },
    ]);
    expect(view?.lines).toEqual({ added: 3, removed: 1 });
  });

  test("with no known count anywhere (Grok Build, Antigravity) every edit is a row without numbers and the head has no total", () => {
    expect(turnChanges([{ path: "src/a.ts" }, { path: "src/b.ts" }, { path: "src/a.ts" }], false)).toEqual({
      files: [{ path: "src/a.ts", canvas: false }, { path: "src/b.ts", canvas: false }],
    });
  });

  test("for Claude Code and Codex an edit with no result was denied or failed and is no row; with nothing left there is no card", () => {
    expect(turnChanges([{ path: "src/a.ts" }], true)).toBeNull();
    expect(turnChanges([{ path: "src/a.ts" }, { path: "src/b.ts", lines: { added: 1, removed: 0 } }], true)?.files).toEqual([{ path: "src/b.ts", canvas: false, lines: { added: 1, removed: 0 } }]);
    expect(turnChanges([], false)).toBeNull();
  });

  test("an edit still running at Stop, or from history before counts, is a row without numbers for every provider", () => {
    expect(turnChanges([{ path: "src/a.ts", running: true }, { path: "src/b.ts", untracked: true }], true)?.files).toEqual([{ path: "src/a.ts", canvas: false }, { path: "src/b.ts", canvas: false }]);
  });

  test("a canvas row is a lower-case .html under .doan/canvases/ or .doan/ds/, as the CLI lists canvases", () => {
    const canvas = (path: string) => turnChanges([{ path, lines: { added: 1, removed: 0 } }], true)!.files[0]!.canvas;
    expect(canvas(".doan/canvases/checkout-flow.html")).toBe(true);
    expect(canvas(".doan/canvases/flows/a b (1).html")).toBe(true);
    expect(canvas(".doan/ds/tokens.html")).toBe(true);
    expect(canvas(".doan/canvases/mock.css")).toBe(false);
    expect(canvas(".doan/canvases/.drafts/a.html")).toBe(false);
    expect(canvas("src/index.html")).toBe(false);
    expect(canvas("source/.doan/canvases/a.html")).toBe(false);
    expect(canvas("/Users/ada/other/.doan/canvases/a.html")).toBe(false);
  });
});

describe("threadItems' turn edits", () => {
  test("the same file sent as absolute, relative and ./ paths is one path, so it is one row", () => {
    seq = 0;
    const list = edits([...start("t1"),
      edit("t1", `${ROOT}/src/a.css`, "e1"), result("t1", "e1", `${ROOT}/src/a.css`, 2, 1),
      edit("t1", "src/a.css", "e2"), result("t1", "e2", "src/a.css", 3, 0),
      edit("t1", "./src/../src/a.css", "e3"), result("t1", "e3", "./src/../src/a.css", 1, 1),
      done("t1")]);
    expect(list.map(item => item.path)).toEqual(["src/a.css", "src/a.css", "src/a.css"]);
    expect(turnChanges(list, true)?.files).toEqual([{ path: "src/a.css", canvas: false, lines: { added: 6, removed: 2 } }]);
  });

  test("a file outside the root stays absolute and a linked source's file reads source/…", () => {
    seq = 0;
    const list = edits([...start("t1"),
      edit("t1", "/Users/dev/shared/brand/tokens.css", "e1"), result("t1", "e1", "/Users/dev/shared/brand/tokens.css", 2, 0),
      edit("t1", "/Users/ada/code/web/src/Button.tsx", "e2"), result("t1", "e2", "/Users/ada/code/web/src/Button.tsx", 4, 4),
      done("t1")], "/Users/ada/code/web");
    expect(list.map(item => item.path)).toEqual(["/Users/dev/shared/brand/tokens.css", "source/src/Button.tsx"]);
  });

  test("a long path with spaces, unicode and brackets is kept as written", () => {
    seq = 0;
    const path = "src/components/checkout/payment/[id]/Payment Method — Selector (copy) 한글.tsx";
    const list = edits([...start("t1"), edit("t1", path, "e1"), result("t1", "e1", path, 1, 0), done("t1")]);
    expect(list).toEqual([{ path, lines: { added: 1, removed: 0 } }]);
  });

  test("an edit without a call id is history from before counts", () => {
    seq = 0;
    expect(edits([...start("t1"), edit("t1", "src/a.ts"), done("t1")])).toEqual([{ path: "src/a.ts", untracked: true }]);
  });

  test("an edit with no result after which the turn wrote nothing more was running when a Stop ended it", () => {
    seq = 0;
    const list = edits([...start("t1"),
      edit("t1", "src/denied.ts", "e1"), ev("t1", { type: "message.done", messageId: "m1", text: "That failed, retrying." }),
      edit("t1", "src/a.ts", "e2"), result("t1", "e2", "src/a.ts", 1, 0),
      edit("t1", "src/b.ts", "e3"), stopped("t1")]);
    expect(list).toEqual([{ path: "src/denied.ts" }, { path: "src/a.ts", lines: { added: 1, removed: 0 } }, { path: "src/b.ts", running: true }]);
    expect(turnChanges(list, true)?.files.map(file => file.path)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  test("a done turn has no running edit: its last edit with no result failed", () => {
    seq = 0;
    expect(edits([...start("t1"), edit("t1", "src/a.ts", "e1"), done("t1")])).toEqual([{ path: "src/a.ts" }]);
  });

  test("an edit without a path is no file, and a turn with only such edits has no card", () => {
    seq = 0;
    expect(card(threadItems([...start("t1"), edit("t1", undefined, "e1"), result("t1", "e1", undefined, 1, 0), done("t1")], ROOT, false))).toEqual([]);
  });
});
