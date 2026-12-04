import { describe, expect, test } from "vitest";
import { PLAY_KEYS, inputPoint, parsePlayAction } from "./actions";

const bad = { error: "bad_action" };
const invalid = { error: "selector_invalid" };

describe("parsePlayAction", () => {
  test("takes each action kind in its exact shape", () => {
    for (const action of [
      { kind: "click", selector: "#go" },
      { kind: "type", selector: "input", text: "hi" },
      { kind: "key", key: "Enter" },
      { kind: "hover", selector: ".tip" },
      { kind: "scroll", selector: ".list", dx: 0, dy: 300 },
      { kind: "scroll", dx: -20, dy: 0 },
      { kind: "viewport", width: 768, height: 1024 },
    ]) expect(parsePlayAction(action), action.kind).toEqual({ action });
  });

  test("a selector is 1 to 1,000 UTF-16 units; empty or longer is selector_invalid", () => {
    expect(parsePlayAction({ kind: "click", selector: "a".repeat(1000) })).toEqual({ action: { kind: "click", selector: "a".repeat(1000) } });
    expect(parsePlayAction({ kind: "click", selector: "a".repeat(1001) })).toEqual(invalid);
    expect(parsePlayAction({ kind: "hover", selector: "" })).toEqual(invalid);
    expect(parsePlayAction({ kind: "type", selector: "😀".repeat(501), text: "" })).toEqual(invalid);
    expect(parsePlayAction({ kind: "scroll", selector: "", dx: 0, dy: 1 })).toEqual(invalid);
  });

  test("text is at most 2,000 UTF-16 units, Korean and emoji counted as String.length does", () => {
    const korean = "가".repeat(2000);
    expect(parsePlayAction({ kind: "type", selector: "input", text: korean })).toEqual({ action: { kind: "type", selector: "input", text: korean } });
    expect(parsePlayAction({ kind: "type", selector: "input", text: korean + "가" })).toEqual(bad);
    const emoji = "😀".repeat(1000);
    expect(parsePlayAction({ kind: "type", selector: "input", text: emoji })).toEqual({ action: { kind: "type", selector: "input", text: emoji } });
    expect(parsePlayAction({ kind: "type", selector: "input", text: emoji + "a" })).toEqual(bad);
  });

  test("only the listed keys pass; chords and other keys are bad_action", () => {
    for (const key of PLAY_KEYS) expect(parsePlayAction({ kind: "key", key }), key).toEqual({ action: { kind: "key", key } });
    for (const key of ["Meta+a", "Cmd+Q", "Control+c", "Ctrl+Tab", "Shift+Enter", "a", "enter", "F5", "Delete", " ", ""]) {
      expect(parsePlayAction({ kind: "key", key }), key).toEqual(bad);
    }
  });

  test("scroll deltas are integers within ±10,000", () => {
    for (const d of [10_000, -10_000]) {
      expect(parsePlayAction({ kind: "scroll", dx: d, dy: d })).toEqual({ action: { kind: "scroll", dx: d, dy: d } });
    }
    for (const d of [10_001, -10_001, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(parsePlayAction({ kind: "scroll", dx: d, dy: 0 }), `dx ${d}`).toEqual(bad);
      expect(parsePlayAction({ kind: "scroll", dx: 0, dy: d }), `dy ${d}`).toEqual(bad);
    }
    expect(parsePlayAction({ kind: "scroll", dy: 10 })).toEqual(bad);
  });

  test("a viewport side is an integer from 1 to 8,191", () => {
    for (const side of [1, 8191]) {
      expect(parsePlayAction({ kind: "viewport", width: side, height: side })).toEqual({ action: { kind: "viewport", width: side, height: side } });
    }
    for (const side of [0, 8192, -1, 390.5]) {
      expect(parsePlayAction({ kind: "viewport", width: side, height: 844 }), `width ${side}`).toEqual(bad);
      expect(parsePlayAction({ kind: "viewport", width: 390, height: side }), `height ${side}`).toEqual(bad);
    }
  });

  test("an unknown kind, a missing or extra field or a wrong type is bad_action", () => {
    for (const value of [
      null, "click", [], { kind: "drag", selector: "a" }, { selector: "a" },
      { kind: "click" }, { kind: "click", selector: 1 }, { kind: "click", selector: "a", text: "x" },
      { kind: "type", selector: "a" }, { kind: "type", selector: "a", text: 1 },
      { kind: "key" }, { kind: "key", key: "Enter", selector: "a" },
      { kind: "scroll", selector: 1, dx: 0, dy: 0 }, { kind: "scroll", dx: "1", dy: 0 },
      { kind: "viewport", width: 390 }, { kind: "viewport", width: "390", height: 844 },
    ]) expect(parsePlayAction(value), JSON.stringify(value)).toEqual(bad);
  });
});

describe("inputPoint", () => {
  const viewport = { width: 390, height: 844 };

  test("a box inside the viewport is hit at its centre", () => {
    expect(inputPoint({ x: 10, y: 20, width: 100, height: 40 }, viewport)).toEqual({ x: 60, y: 40 });
  });

  test("a partly visible box is hit at the centre of its visible part", () => {
    expect(inputPoint({ x: -100, y: 800, width: 200, height: 100 }, viewport)).toEqual({ x: 50, y: 822 });
  });

  test("a box across the whole viewport is hit at the viewport's centre", () => {
    expect(inputPoint({ x: -10, y: -10, width: 1000, height: 2000 }, viewport)).toEqual({ x: 195, y: 422 });
  });

  test("a box with no area, or none inside the viewport, is target_hidden", () => {
    expect(inputPoint({ x: 10, y: 10, width: 0, height: 40 }, viewport)).toBe("target_hidden");
    expect(inputPoint({ x: 10, y: 10, width: 40, height: 0 }, viewport)).toBe("target_hidden");
    expect(inputPoint({ x: 0, y: 900, width: 100, height: 40 }, viewport)).toBe("target_hidden");
    expect(inputPoint({ x: -100, y: 0, width: 100, height: 40 }, viewport)).toBe("target_hidden");
  });

  test("a box touching the viewport's edge from outside is target_hidden; one pixel in is hit", () => {
    expect(inputPoint({ x: 390, y: 0, width: 50, height: 40 }, viewport)).toBe("target_hidden");
    expect(inputPoint({ x: 0, y: 844, width: 50, height: 40 }, viewport)).toBe("target_hidden");
    expect(inputPoint({ x: 389, y: 0, width: 50, height: 40 }, viewport)).toEqual({ x: 389.5, y: 20 });
  });
});
