import { describe, expect, it } from "vitest";
import { FIND_EMPTY_REASON, FIND_NONE_REASON, findAllowed, findHostKey, findKey, findMenuAction, findSafeArea, findStepReason, findTarget, selectionHistoryAllowed } from "./findRules";

const allowed = { canvasPage: true, covered: false, modal: false, overlay: false, picking: false, capturing: false };

describe("when ⌘F and ⌘G may act", () => {
  it("acts on a shown canvas page with nothing over it", () => {
    expect(findAllowed(allowed)).toBe(true);
  });

  it.each([
    ["off the canvas page", { canvasPage: false }],
    ["under the Overview or a problem's overlay", { covered: true }],
    ["with a modal open (Quick Open, first run, dialogs)", { modal: true }],
    ["with a menu or popover open", { overlay: true }],
    ["while picking", { picking: true }],
    ["in capture mode", { capturing: true }],
  ])("does nothing %s", (_name, over) => {
    expect(findAllowed({ ...allowed, ...over })).toBe(false);
  });
});

describe("the Edit menu's find commands", () => {
  it("Find… opens a closed bar, and focuses and selects an open one", () => {
    expect(findMenuAction("find", { allowed: true, open: false, remembered: "" })).toEqual({ kind: "open", step: 0 });
    expect(findMenuAction("find", { allowed: true, open: true, remembered: "pay" })).toEqual({ kind: "ask", step: 0 });
  });

  it("Find Next and Find Previous step in an open bar", () => {
    expect(findMenuAction("findNext", { allowed: true, open: true, remembered: "" })).toEqual({ kind: "ask", step: 1 });
    expect(findMenuAction("findPrevious", { allowed: true, open: true, remembered: "pay" })).toEqual({ kind: "ask", step: -1 });
  });

  it("with the bar closed, Find Next and Find Previous reopen it with the remembered query, and do nothing without one", () => {
    expect(findMenuAction("findNext", { allowed: true, open: false, remembered: "pay" })).toEqual({ kind: "open", step: 1 });
    expect(findMenuAction("findPrevious", { allowed: true, open: false, remembered: "pay" })).toEqual({ kind: "open", step: -1 });
    expect(findMenuAction("findNext", { allowed: true, open: false, remembered: "" })).toBeNull();
    expect(findMenuAction("findPrevious", { allowed: true, open: false, remembered: "   " })).toBeNull();
  });

  it("does nothing where find may not act (page lock, modal, pick, capture)", () => {
    for (const name of ["find", "findNext", "findPrevious"] as const) {
      expect(findMenuAction(name, { allowed: false, open: false, remembered: "pay" })).toBeNull();
      expect(findMenuAction(name, { allowed: false, open: true, remembered: "pay" })).toBeNull();
    }
  });
});

describe("which area ⌘F, ⌘G and ⇧⌘G search", () => {
  it("the document when the person last touched the documents panel and it shows a document", () => {
    expect(findTarget("document", true)).toBe("document");
  });

  it("the board when the board or anything else was touched last, or no document is shown", () => {
    expect(findTarget("canvas", true)).toBe("canvas");
    expect(findTarget("document", false)).toBe("canvas");
  });
});

describe("keys in the find field", () => {
  const key = (over: Partial<Parameters<typeof findKey>[0]>) => findKey({ key: "Enter", shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, keyCode: 13, ...over });

  it("Return goes to the next match, ⇧Return to the previous, ⌘Return selects, Esc closes", () => {
    expect(key({})).toBe("next");
    expect(key({ shiftKey: true })).toBe("previous");
    expect(key({ metaKey: true })).toBe("select");
    expect(key({ key: "Escape", keyCode: 27 })).toBe("close");
    expect(key({ key: "a", keyCode: 65 })).toBeNull();
  });

  it("ignores Return, ⇧Return, ⌘Return and Esc while an IME composes", () => {
    for (const over of [{}, { shiftKey: true }, { metaKey: true }, { key: "Escape" }]) {
      expect(key({ ...over, isComposing: true })).toBeNull();
      expect(key({ ...over, keyCode: 229 })).toBeNull();
    }
  });
});

describe("the reason Previous and Next are unavailable", () => {
  it("names an empty field, then a result with no match, and none otherwise", () => {
    expect(findStepReason("", null)).toBe(FIND_EMPTY_REASON);
    expect(findStepReason("  ", 3)).toBe(FIND_EMPTY_REASON);
    expect(findStepReason("pay", 0)).toBe(FIND_NONE_REASON);
    expect(findStepReason("pay", 3)).toBeNull();
    // Typed, not answered yet: the buttons run the find.
    expect(findStepReason("pay", null)).toBeNull();
    expect(FIND_EMPTY_REASON).toBe("Type text to find.");
    expect(FIND_NONE_REASON).toBe("No results.");
  });
});

describe("the safe area a match is brought into", () => {
  const area = { width: 800, height: 600 };

  it("is the area less the fit inset when nothing sits on the board", () => {
    expect(findSafeArea(area, { bar: null, top: null, bottom: null })).toEqual({ x: 32, y: 80, width: 736, height: 440 });
  });

  it("starts 8 px under the lowest of the bar and the top column, and ends 8 px over the tools", () => {
    const bar = { x: 424, y: 16, width: 360, height: 50 };
    expect(findSafeArea(area, { bar, top: null, bottom: null }).y).toBe(80);
    const tall = { x: 190, y: 28, width: 420, height: 96 };
    const tools = { x: 300, y: 500, width: 200, height: 40 };
    expect(findSafeArea(area, { bar, top: tall, bottom: tools })).toEqual({ x: 32, y: 132, width: 736, height: 360 });
  });

  it("falls back to the whole area when the chrome leaves no room", () => {
    const tall = { x: 0, y: 0, width: 800, height: 560 };
    expect(findSafeArea(area, { bar: null, top: tall, bottom: null })).toEqual({ x: 0, y: 0, width: 800, height: 600 });
  });
});

describe("findHostKey", () => {
  it("follows the canvas ID when the same canvas moves to another path", () => {
    const before = findHostKey({ folder: "/repo", canvas: ".doan/canvases/a.html", row: { id: "checkout" } });
    const moved = findHostKey({ folder: "/repo", canvas: ".doan/canvases/sub/b.html", row: { id: "checkout" } });
    expect(before).not.toBeNull();
    expect(moved).toBe(before);
  });

  it("changes when the ID at the shown path changes, appears or disappears", () => {
    const first = findHostKey({ folder: "/repo", canvas: ".doan/canvases/a.html", row: { id: "checkout" } });
    const otherId = findHostKey({ folder: "/repo", canvas: ".doan/canvases/a.html", row: { id: "billing" } });
    const noId = findHostKey({ folder: "/repo", canvas: ".doan/canvases/a.html", row: {} });
    expect(otherId).not.toBe(first);
    expect(noId).not.toBe(first);
    expect(otherId).not.toBe(noId);
  });

  it("falls back to the path without an ID and separates different folders", () => {
    const a = findHostKey({ folder: "/repo", canvas: ".doan/canvases/a.html", row: {} });
    const b = findHostKey({ folder: "/repo", canvas: ".doan/canvases/b.html", row: {} });
    const otherFolder = findHostKey({ folder: "/other", canvas: ".doan/canvases/a.html", row: { id: "checkout" } });
    const sameId = findHostKey({ folder: "/repo", canvas: ".doan/canvases/a.html", row: { id: "checkout" } });
    expect(a).not.toBe(b);
    expect(otherFolder).not.toBe(sameId);
    expect(findHostKey(null)).toBeNull();
  });
});

describe("when selection undo/redo may act", () => {
  const ready = {
    ...allowed,
    tool: "select" as const,
    spaceDragging: false,
    textDragging: false,
    labelDragging: false,
    selectionDragging: false,
    reanchoring: false,
    pageLocked: false,
  };

  it("acts on a shown canvas page in Select with nothing blocking it", () => {
    expect(selectionHistoryAllowed(ready)).toBe(true);
  });

  it.each([
    ["off the canvas page", { canvasPage: false }],
    ["under a problem overlay", { covered: true }],
    ["with a modal open", { modal: true }],
    ["with a menu or popover open", { overlay: true }],
    ["while picking", { picking: true }],
    ["in capture mode", { capturing: true }],
    ["in Hand tool", { tool: "hand" as const }],
    ["during a Space drag", { spaceDragging: true }],
    ["during a text drag", { textDragging: true }],
    ["during a frame label drag", { labelDragging: true }],
    ["during a selection drag", { selectionDragging: true }],
    ["while reload reanchors the selection", { reanchoring: true }],
    ["on a locked page", { pageLocked: true }],
  ])("does nothing %s", (_name, over) => {
    expect(selectionHistoryAllowed({ ...ready, ...over })).toBe(false);
  });
});
