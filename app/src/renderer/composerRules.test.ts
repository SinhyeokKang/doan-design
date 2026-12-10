import { describe, expect, test } from "vitest";
import { backgroundStopping, composerAction, composerShape, releasedPress, slotStop, steerAllPlan, focusAfter } from "./composerRules";

describe("composerShape", () => {
  test("chips or a wrapped line make a box", () => {
    expect(composerShape("capsule", { empty: false, chips: 0, overflows: true })).toBe("box");
    expect(composerShape("capsule", { empty: true, chips: 1, overflows: false })).toBe("box");
    expect(composerShape("box", { empty: false, chips: 2, overflows: false })).toBe("box");
  });
  test("only an empty draft without chips goes back to a capsule", () => {
    expect(composerShape("box", { empty: true, chips: 0, overflows: false })).toBe("capsule");
    expect(composerShape("capsule", { empty: true, chips: 0, overflows: false })).toBe("capsule");
  });
  test("one line of text keeps the current shape, so a box never flips back while typing", () => {
    expect(composerShape("capsule", { empty: false, chips: 0, overflows: false })).toBe("capsule");
    expect(composerShape("box", { empty: false, chips: 0, overflows: false })).toBe("box");
    // Typing past the capsule width, then deleting back to one line: stays a box until the field is cleared.
    let shape = composerShape("capsule", { empty: false, chips: 0, overflows: true });
    shape = composerShape(shape, { empty: false, chips: 0, overflows: false });
    expect(shape).toBe("box");
    expect(composerShape(shape, { empty: true, chips: 0, overflows: false })).toBe("capsule");
  });
});

describe("composerAction", () => {
  test("Send while nothing runs", () => {
    expect(composerAction("idle", "", 0)).toBe("send");
    expect(composerAction("idle", "Draw it", 0)).toBe("send");
  });
  test("while a turn runs: Stop with an empty field, Queue with text; queued rows change nothing", () => {
    expect(composerAction("running", "", 0)).toBe("stop");
    expect(composerAction("running", "  \n", 0)).toBe("stop");
    expect(composerAction("running", "Also the caption", 0)).toBe("queue");
    expect(composerAction("running", "", 2)).toBe("stop");
    expect(composerAction("running", "Also the caption", 2)).toBe("queue");
  });
  // Nothing can be sent or queued while a request waits, so the slot is the answer popover's only way to stop.
  test("while a request waits: Stop whatever the field holds", () => {
    expect(composerAction("waiting", "", 0)).toBe("stop");
    expect(composerAction("waiting", "Also the caption", 0)).toBe("stop");
    expect(composerAction("waiting", "Also the caption", 2)).toBe("stop");
    expect(composerAction("waiting", "Also the caption", 0, true, true)).toBe("stop");
  });
  // The turn ended and main still works on the conversation (a judgement, a queue going out): nothing runs to stop.
  test("holding: Send (disabled by the host) with an empty field, Queue with text, Stop only while queue rows wait", () => {
    expect(composerAction("holding", "", 0)).toBe("send");
    expect(composerAction("holding", "  \n", 0)).toBe("send");
    expect(composerAction("holding", "Also the caption", 0)).toBe("queue");
    expect(composerAction("holding", "", 1)).toBe("stop");
    expect(composerAction("holding", "Also the caption", 1)).toBe("queue");
  });
  test("a chip alone is content: the composed request is not empty", () => {
    expect(composerAction("running", "Look at the attached files.", 0)).toBe("queue");
    expect(composerAction("holding", "Look at the attached files.", 0)).toBe("queue");
  });
});

describe("focusAfter", () => {
  test("after an answer: the next waiting request's first choice, else the field", () => {
    expect(focusAfter({ kind: "answered", requestId: "r1" }, { pending: ["r1", "r2"] })).toEqual({ kind: "option", requestId: "r2" });
    expect(focusAfter({ kind: "answered", requestId: "r1" }, { pending: ["r1"] })).toEqual({ kind: "field", caretAtEnd: false });
    expect(focusAfter({ kind: "answered", requestId: "r1" }, { pending: [] })).toEqual({ kind: "field", caretAtEnd: false });
  });
  test("after a question's answer: the next waiting question or permission request in arrival order, else the field", () => {
    expect(focusAfter({ kind: "answered", requestId: "q1" }, { pending: ["q1", "p1", "q2"] })).toEqual({ kind: "option", requestId: "p1" });
    expect(focusAfter({ kind: "answered", requestId: "p1" }, { pending: ["p1", "q2"] })).toEqual({ kind: "option", requestId: "q2" });
    expect(focusAfter({ kind: "answered", requestId: "q2" }, { pending: ["q2"] })).toEqual({ kind: "field", caretAtEnd: false });
  });
  test("after Stop and an accepted send: the field", () => {
    expect(focusAfter({ kind: "stopped" }, { pending: ["r1"] })).toEqual({ kind: "field", caretAtEnd: false });
    expect(focusAfter({ kind: "sent" }, { pending: [] })).toEqual({ kind: "field", caretAtEnd: false });
  });
  test("after Edit and resend and the Replace your draft? dialog: the field, caret at the end", () => {
    expect(focusAfter({ kind: "restored" }, { pending: [] })).toEqual({ kind: "field", caretAtEnd: true });
    expect(focusAfter({ kind: "draftDialog" }, { pending: [] })).toEqual({ kind: "field", caretAtEnd: true });
  });
});


describe("steerAllPlan", () => {
  test.each([0, 3])("falls back to Enter without Send now, with %i rows", rows => {
    for (const draft of [false, true]) expect(steerAllPlan({ sendNow: false, rows, draft })).toBe("enter");
  });
  test("plans rows and draft independently, and does nothing when both are empty", () => {
    expect(steerAllPlan({ sendNow: true, rows: 0, draft: false })).toBe("none");
    expect(steerAllPlan({ sendNow: true, rows: 3, draft: false })).toEqual({ rows: true, draft: false });
    expect(steerAllPlan({ sendNow: true, rows: 0, draft: true })).toEqual({ rows: false, draft: true });
    expect(steerAllPlan({ sendNow: true, rows: 3, draft: true })).toEqual({ rows: true, draft: true });
  });
});

// At the usage limit, or with rows waiting for its reset, the Send slot is Queue though no turn runs.
describe("composerAction at the usage limit", () => {
  test("idle: Queue with or without text", () => {
    expect(composerAction("idle", "Also the caption", 0, true)).toBe("queue");
    expect(composerAction("idle", "", 0, true)).toBe("queue");
    expect(composerAction("idle", "", 2, true)).toBe("queue");
  });
  test("a running turn keeps its own slot", () => {
    expect(composerAction("running", "", 0, true)).toBe("stop");
    expect(composerAction("running", "Also", 0, true)).toBe("queue");
  });
});

// Background work a done turn left running (the background line): the slot stops it when there is nothing to send.
describe("composerAction with background work", () => {
  test("nothing to send: Stop, with queued rows, while main holds and at the usage limit too", () => {
    expect(composerAction("idle", "", 0, false, true)).toBe("stop");
    expect(composerAction("idle", "  \n", 0, false, true)).toBe("stop");
    expect(composerAction("idle", "", 2, false, true)).toBe("stop");
    expect(composerAction("idle", "", 0, true, true)).toBe("stop");
    expect(composerAction("holding", "", 0, false, true)).toBe("stop");
    expect(composerAction("holding", "", 1, true, true)).toBe("stop");
  });
  test("something to send: the slot as without background work", () => {
    expect(composerAction("idle", "Also the caption", 0, false, true)).toBe("send");
    expect(composerAction("idle", "Also the caption", 2, false, true)).toBe("send");
    expect(composerAction("idle", "Also the caption", 0, true, true)).toBe("queue");
    expect(composerAction("holding", "Also the caption", 0, false, true)).toBe("queue");
    expect(composerAction("holding", "Also the caption", 1, false, true)).toBe("queue");
  });
  test("a running turn's slot is the turn's", () => {
    expect(composerAction("running", "", 0, false, true)).toBe("stop");
    expect(composerAction("running", "Also", 0, false, true)).toBe("queue");
  });
});

describe("slotStop", () => {
  const work = (stopping = false) => ({ turnId: "t1", stopping });
  test("without background work, or while a turn runs or waits: the turn's Stop", () => {
    const turnStop = { background: null, stopping: false, label: "Stop", tip: "Stop" };
    expect(slotStop("running", null, 0)).toEqual(turnStop);
    expect(slotStop("holding", null, 2)).toEqual(turnStop);
    // A report turn opened while the work's Stop was under way: the slot is the turn's Stop again.
    expect(slotStop("running", work(true), 0)).toEqual(turnStop);
    expect(slotStop("waiting", work(), 1)).toEqual(turnStop);
  });
  test("background work: stops that turn's work, named for it", () => {
    for (const turn of ["idle", "holding"] as const) {
      expect(slotStop(turn, work(), 0)).toEqual({ background: "t1", stopping: false, label: "Stop background work", tip: "Stop background work" });
    }
  });
  test("with queued messages the process can't take, the tooltip and description say they go once it stops", () => {
    expect(slotStop("idle", work(), 1)).toEqual({ background: "t1", stopping: false, label: "Stop background work",
      tip: "Stop background work — then sends the queued message", description: "Sends the queued message once the background work stops." });
    expect(slotStop("idle", work(), 3)).toMatchObject({ tip: "Stop background work — then sends the queued messages", description: "Sends the queued messages once the background work stops." });
  });
  // At the usage limit the queued rows wait for its reset whether or not the work stops, so the slot promises nothing.
  test("at the usage limit, queued messages add nothing: the slot keeps its plain name", () => {
    expect(slotStop("idle", work(), 2, true)).toEqual({ background: "t1", stopping: false, label: "Stop background work", tip: "Stop background work" });
    expect(slotStop("holding", work(), 1, true)).toEqual({ background: "t1", stopping: false, label: "Stop background work", tip: "Stop background work" });
  });
  test("stopping: named so, with no description", () => {
    expect(slotStop("idle", work(true), 0)).toEqual({ background: "t1", stopping: true, label: "Stopping background work", tip: "Stopping background work" });
    expect(slotStop("holding", work(true), 2)).toEqual({ background: "t1", stopping: true, label: "Stopping background work", tip: "Stopping background work" });
  });
});

describe("backgroundStopping", () => {
  const press = { conversationId: "c1", turnId: "t1" };
  test("main's own stopping, from a press in any window", () => {
    expect(backgroundStopping("c1", { turnId: "t1", stopping: true }, null)).toBe(true);
  });
  test("this window's press only for the shown conversation's same work", () => {
    expect(backgroundStopping("c1", { turnId: "t1" }, press)).toBe(true);
    expect(backgroundStopping("c2", { turnId: "t1" }, press)).toBe(false);
    expect(backgroundStopping("c1", { turnId: "t2" }, press)).toBe(false);
    expect(backgroundStopping("c1", { turnId: "t1" }, null)).toBe(false);
  });
  test("nothing stops without background work", () => {
    expect(backgroundStopping("c1", null, press)).toBe(false);
    expect(backgroundStopping(null, undefined, null)).toBe(false);
  });
});

// Main answers this window's Stop at once while another window's Stop of the same work is under way; should that one
// fail, main shows the work without `stopping` again, and this press must not hold Stopping while the work runs on.
describe("releasedPress", () => {
  const press = { conversationId: "c1", turnId: "t1" };
  test("goes once main's stopping of the same work ends", () => {
    expect(releasedPress(press, "c1", { turnId: "t1" }, true)).toBeNull();
  });
  test("stays while main still stops it, before main took it, or for other work", () => {
    expect(releasedPress(press, "c1", { turnId: "t1", stopping: true }, true)).toBe(press);
    expect(releasedPress(press, "c1", { turnId: "t1" }, false)).toBe(press);
    expect(releasedPress(press, "c2", { turnId: "t1" }, true)).toBe(press);
    expect(releasedPress(press, "c1", { turnId: "t2" }, true)).toBe(press);
    expect(releasedPress(null, "c1", { turnId: "t1" }, true)).toBeNull();
  });
});
