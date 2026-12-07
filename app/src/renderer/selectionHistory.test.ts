import { describe, expect, it } from "vitest";
import type { ClearMessage, SelectMessage, SelectTarget } from "./canvasMessage";
import type { AnchorRequest } from "./selection";
import { emptySelectionHistory, historyReply, recordPerson, redoStep, sameAnchors, SELECTION_HISTORY_LIMIT, undoStep } from "./selectionHistory";

const A: AnchorRequest = { doanId: "a", selector: '[data-doan-id="a"]' };
const B: AnchorRequest = { doanId: "b", selector: '[data-doan-id="b"]' };
const C: AnchorRequest = { frame: "hero", selector: '[data-doan-frame="hero"]' };

function target(anchor: AnchorRequest): SelectTarget {
  const rect = { x: 0, y: 0, width: 40, height: 20 };
  if (anchor.doanId !== undefined) {
    return {
      rect, tag: "div", frame: { id: "hero" }, frameIndex: 0,
      element: { doanId: anchor.doanId, selector: anchor.selector ?? `[data-doan-id="${anchor.doanId}"]`, html: "<div></div>" },
      path: [{ label: anchor.doanId, selector: anchor.selector ?? `[data-doan-id="${anchor.doanId}"]`, doanId: anchor.doanId }],
    };
  }
  return {
    rect, tag: "section", ...(anchor.frame !== undefined ? { frame: { id: anchor.frame } } : {}), frameIndex: 0,
    path: [{ label: anchor.frame ?? "root", selector: anchor.selector ?? `[data-doan-frame="${anchor.frame}"]` }],
  };
}

function selectMessage(overrides: Partial<SelectMessage> = {}): SelectMessage {
  return { type: "select", href: "http://localhost/a.html", seq: 5, viewport: 150, targets: [target(A)], answer: "select-anchor", ...overrides };
}

function clearMessage(overrides: Partial<ClearMessage> = {}): ClearMessage {
  return { type: "clear", href: "http://localhost/a.html", seq: 5, viewport: 150, ...overrides };
}

describe("sameAnchors", () => {
  it("matches identical lists and distinguishes order, length or field differences", () => {
    expect(sameAnchors([], [])).toBe(true);
    expect(sameAnchors([A, B], [{ ...A }, { ...B }])).toBe(true);
    expect(sameAnchors([A, B], [B, A])).toBe(false);
    expect(sameAnchors([A], [A, B])).toBe(false);
    expect(sameAnchors([A], [{ ...A, selector: "#other" }])).toBe(false);
    expect(sameAnchors([C], [{ frame: "other", selector: '[data-doan-frame="hero"]' }])).toBe(false);
  });
});

describe("recordPerson", () => {
  it("appends distinct selections and ignores a selection identical to the current entry", () => {
    let history = emptySelectionHistory();
    expect(history).toEqual({ entries: [[]], index: 0 });
    expect(recordPerson(history, [])).toBe(history);

    history = recordPerson(history, [A]);
    expect(history).toEqual({ entries: [[], [A]], index: 1 });
    expect(recordPerson(history, [{ ...A }])).toBe(history);

    history = recordPerson(history, [A, B]);
    expect(history).toEqual({ entries: [[], [A], [A, B]], index: 2 });
    // Empty selection is recorded as a clear step.
    history = recordPerson(history, []);
    expect(history).toEqual({ entries: [[], [A], [A, B], []], index: 3 });
  });

  it("drops redo entries when a person records a new selection after undo", () => {
    let history = emptySelectionHistory();
    history = recordPerson(history, [A]);
    history = recordPerson(history, [B]);
    history = { ...history, index: 1 };

    const next = recordPerson(history, [C]);
    expect(next).toEqual({ entries: [[], [A], [C]], index: 2 });
  });

  it("caps history at 100 entries by dropping the oldest entry on the 101st", () => {
    expect(SELECTION_HISTORY_LIMIT).toBe(100);
    let history = emptySelectionHistory();
    for (let i = 1; i <= 100; i += 1) {
      history = recordPerson(history, [{ doanId: `n${i}`, selector: `#n${i}` }]);
    }
    expect(history.entries).toHaveLength(100);
    expect(history.index).toBe(99);
    // Initial empty entry was dropped; entry 0 is now n1 and entry 99 is n100.
    expect(history.entries[0]).toEqual([{ doanId: "n1", selector: "#n1" }]);
    expect(history.entries[99]).toEqual([{ doanId: "n100", selector: "#n100" }]);
  });
});

describe("undoStep", () => {
  it("returns null at the start when current already matches entries[0]", () => {
    const history = emptySelectionHistory();
    expect(undoStep(history, [])).toBeNull();
  });

  it("returns the current recorded step without moving index when current drifted via an unrecorded change", () => {
    let history = emptySelectionHistory();
    history = recordPerson(history, [A]);
    history = recordPerson(history, [B]);
    // Unrecorded change (agent or Hand) moved current selection to C or empty.
    expect(undoStep(history, [C])).toEqual({ anchors: [B], index: 2 });
    expect(undoStep(history, [])).toEqual({ anchors: [B], index: 2 });
  });

  it("steps back one entry when current matches entries[index], down to an empty entries[0]", () => {
    let history = emptySelectionHistory();
    history = recordPerson(history, [A]);
    history = recordPerson(history, [A, B]);

    const first = undoStep(history, [A, B]);
    expect(first).toEqual({ anchors: [A], index: 1 });
    const atOne = { ...history, index: first!.index };
    const second = undoStep(atOne, [A]);
    expect(second).toEqual({ anchors: [], index: 0 });
    const atZero = { ...history, index: second!.index };
    expect(undoStep(atZero, [])).toBeNull();
  });
});

describe("redoStep", () => {
  it("steps forward one entry and returns null at the end", () => {
    let history = emptySelectionHistory();
    history = recordPerson(history, [A]);
    history = recordPerson(history, [B]);
    expect(redoStep(history)).toBeNull();

    const rewound = { ...history, index: 0 };
    expect(redoStep(rewound)).toEqual({ anchors: [A], index: 1 });
    expect(redoStep({ ...history, index: 1 })).toEqual({ anchors: [B], index: 2 });
  });
});

describe("historyReply", () => {
  const pending = { seq: 5 };

  it("applies a matching select-anchor reply whose found targets differ from current", () => {
    expect(historyReply(selectMessage({ targets: [target(A)] }), pending, [B])).toBe("apply");
    expect(historyReply(selectMessage({ targets: [target(A)] }), pending, [])).toBe("apply");
  });

  it("skips when every node in the step disappeared or when the remaining nodes equal current", () => {
    expect(historyReply(selectMessage({ targets: [] }), pending, [B])).toBe("skip");
    expect(historyReply(selectMessage({ targets: [target(A)] }), pending, [A])).toBe("skip");
  });

  it("ignores replies with another seq, kept, cap refusal, clear, or non-select-anchor answers", () => {
    expect(historyReply(selectMessage({ seq: 4 }), pending, [B])).toBe("ignore");
    expect(historyReply(selectMessage({ seq: 6 }), pending, [B])).toBe("ignore");
    expect(historyReply(selectMessage({ answer: "kept" }), pending, [B])).toBe("ignore");
    expect(historyReply(selectMessage({ answer: "select-parent" }), pending, [B])).toBe("ignore");
    const clickMessage: SelectMessage = { type: "select", href: "http://localhost/a.html", seq: 5, viewport: 150, targets: [target(A)] };
    expect(historyReply(clickMessage, pending, [B])).toBe("ignore");
    expect(historyReply(selectMessage({ refused: "cap" }), pending, [B])).toBe("ignore");
    expect(historyReply(clearMessage(), pending, [B])).toBe("ignore");
    expect(historyReply(clearMessage({ answer: "kept" }), pending, [B])).toBe("ignore");
  });
});
