import { describe, expect, test } from "vitest";
import { PLAY_ANSWER_LIMIT, parseHitAnswer, parseTargetAnswer } from "./answers";

describe("parseTargetAnswer", () => {
  test("one match gives its box", () => {
    expect(parseTargetAnswer("1 10 20.5 100 40")).toEqual({ box: { x: 10, y: 20.5, width: 100, height: 40 } });
    expect(parseTargetAnswer("1 -50 -1200 390 0")).toEqual({ box: { x: -50, y: -1200, width: 390, height: 0 } });
  });

  test("no match, several matches and a selector the canvas could not parse", () => {
    expect(parseTargetAnswer("0")).toEqual({ error: "selector_not_found" });
    expect(parseTargetAnswer("2")).toEqual({ error: "selector_ambiguous" });
    expect(parseTargetAnswer("1000")).toEqual({ error: "selector_ambiguous" });
    expect(parseTargetAnswer("invalid")).toEqual({ error: "selector_invalid" });
  });

  test("a count that does not match its fields is unreadable", () => {
    for (const answer of ["1", "0 1 2 3 4", "2 1 2 3 4", "1 1 2 3", "1 1 2 3 4 5"]) expect(parseTargetAnswer(answer), answer).toBeNull();
  });

  test("a malformed count or number is unreadable", () => {
    for (const answer of ["", "-1", "01", "1.0 1 2 3 4", " 1 1 2 3 4", "1 1 2 3 4\n", "1  1 2 3 4", "1 a 2 3 4", "1 NaN 2 3 4", "1 Infinity 2 3 4", "INVALID"]) {
      expect(parseTargetAnswer(answer), JSON.stringify(answer)).toBeNull();
    }
  });

  test("numbers out of range are unreadable", () => {
    for (const answer of ["1 0 0 -1 10", "1 0 0 10 -1", "1 10000001 0 1 1", "1 0 -10000001 1 1", "1 0 0 10000001 1", "1 0 0 1 1e400"]) {
      expect(parseTargetAnswer(answer), answer).toBeNull();
    }
    expect(parseTargetAnswer("1 10000000 -10000000 10000000 0")).toEqual({ box: { x: 10_000_000, y: -10_000_000, width: 10_000_000, height: 0 } });
  });

  test("an answer longer than the limit or not a string is unreadable", () => {
    expect(parseTargetAnswer("1 1 2 3 4" + " ".repeat(PLAY_ANSWER_LIMIT))).toBeNull();
    expect(parseTargetAnswer("0".repeat(PLAY_ANSWER_LIMIT + 1))).toBeNull();
    for (const answer of [null, undefined, 1, ["1", "1"], { count: 1 }]) expect(parseTargetAnswer(answer)).toBeNull();
  });
});

describe("parseHitAnswer", () => {
  const hit = (tag: unknown, id: unknown, text: unknown) => JSON.stringify([tag, id, text]);

  test("reads one element's tag, Doan id and text", () => {
    expect(parseHitAnswer(hit("button", "cta", "Sign in"))).toEqual({ tag: "button", id: "cta", text: "Sign in" });
    expect(parseHitAnswer(hit("div", null, ""))).toEqual({ tag: "div", id: null, text: "" });
  });

  test("nothing at the point is no hit", () => {
    expect(parseHitAnswer("null")).toBeNull();
  });

  test("an answer of the wrong arity or types is no hit", () => {
    for (const answer of ["[]", JSON.stringify(["div"]), JSON.stringify(["div", null]), JSON.stringify(["div", null, "", ""]), hit(1, null, ""), hit("div", 1, ""), hit("div", null, null), hit("", null, ""), '{"tag":"div"}']) {
      expect(parseHitAnswer(answer), answer).toBeNull();
    }
  });

  test("a syntax error, a non-string or a too long answer is no hit", () => {
    for (const answer of ["[", "undefined", "", null, 1, ["div", null, ""]]) expect(parseHitAnswer(answer), JSON.stringify(answer)).toBeNull();
    const long = hit("div", null, "a".repeat(PLAY_ANSWER_LIMIT));
    expect(parseHitAnswer(long)).toBeNull();
  });

  test("tag is cut at 64 and id at 200 UTF-16 units", () => {
    expect(parseHitAnswer(hit("x".repeat(64), "i".repeat(200), ""))).toEqual({ tag: "x".repeat(64), id: "i".repeat(200), text: "" });
    expect(parseHitAnswer(hit("x".repeat(65), "i".repeat(201), ""))).toEqual({ tag: "x".repeat(64), id: "i".repeat(200), text: "" });
  });

  test("text is cut at 24 UTF-16 units without splitting a surrogate pair", () => {
    expect(parseHitAnswer(hit("p", null, "a".repeat(24)))?.text).toBe("a".repeat(24));
    expect(parseHitAnswer(hit("p", null, "a".repeat(25)))?.text).toBe("a".repeat(24));
    expect(parseHitAnswer(hit("p", null, "a".repeat(23) + "😀"))?.text).toBe("a".repeat(23));
    expect(parseHitAnswer(hit("p", null, "a".repeat(22) + "😀"))?.text).toBe("a".repeat(22) + "😀");
    expect(parseHitAnswer(hit("p", "i".repeat(199) + "😀", ""))?.id).toBe("i".repeat(199));
  });

  test("control characters are removed and line breaks and whitespace runs become one space, before the cut", () => {
    expect(parseHitAnswer(hit("p", null, "\n    Sign\r\n  in\t now  \n"))?.text).toBe("Sign in now");
    expect(parseHitAnswer(hit("p", null, "a\u0000b\u0007c\u001bd\u007fe\u0085f"))?.text).toBe("abcdef");
    expect(parseHitAnswer(hit("p", null, "line break"))?.text).toBe("line break");
    expect(parseHitAnswer(hit("p", null, " ".repeat(30) + "x".repeat(24)))?.text).toBe("x".repeat(24));
    expect(parseHitAnswer(hit("di\nv", "a\u0000b", ""))).toEqual({ tag: "div", id: "ab", text: "" });
  });
});
