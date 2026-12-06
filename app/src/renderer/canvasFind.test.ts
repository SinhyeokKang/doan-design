import { describe, expect, it } from "vitest";
import { canSelectMatch, clampMatch, findCount, findFrameName, findQuery, findStatus, matchBounds, stepMatch } from "./canvasFind";
import { MAX_FIND_MATCHES, MAX_FIND_QUERY, type FindMatch } from "./canvasMessage";

const match = (frame: string | null): FindMatch => ({ rects: [{ x: 0, y: 0, width: 10, height: 10 }], anchor: { selector: "p" }, frame });

describe("findQuery", () => {
  it("keeps a query as typed", () => {
    expect(findQuery("Pay now")).toBe("Pay now");
    expect(findQuery(" pay ")).toBe(" pay ");
  });

  it("finds nothing for an empty or blank query", () => {
    expect(findQuery("")).toBeNull();
    expect(findQuery("   ")).toBeNull();
    expect(findQuery("\n\t ")).toBeNull();
  });

  it(`takes up to ${MAX_FIND_QUERY} characters and never leaves half of a surrogate pair`, () => {
    expect(findQuery("a".repeat(MAX_FIND_QUERY))).toHaveLength(MAX_FIND_QUERY);
    expect(findQuery("a".repeat(MAX_FIND_QUERY + 1))).toHaveLength(MAX_FIND_QUERY);
    const emoji = `${"a".repeat(MAX_FIND_QUERY - 1)}😀`;
    expect(findQuery(emoji)).toBe("a".repeat(MAX_FIND_QUERY - 1));
    expect(findQuery("👩‍💻")).toBe("👩‍💻");
  });
});

describe("stepMatch", () => {
  it("moves to the next and previous match in document order", () => {
    expect(stepMatch(0, 12, 1)).toBe(1);
    expect(stepMatch(5, 12, -1)).toBe(4);
  });

  it("wraps around at either end", () => {
    expect(stepMatch(11, 12, 1)).toBe(0);
    expect(stepMatch(0, 12, -1)).toBe(11);
  });

  it("stays on a single match", () => {
    expect(stepMatch(0, 1, 1)).toBe(0);
    expect(stepMatch(0, 1, -1)).toBe(0);
  });

  it("has nothing to move to without matches", () => {
    expect(stepMatch(-1, 0, 1)).toBe(-1);
    expect(stepMatch(-1, 0, -1)).toBe(-1);
  });

  it("starts from the first or the last when no match is current", () => {
    expect(stepMatch(-1, 3, 1)).toBe(0);
    expect(stepMatch(-1, 3, -1)).toBe(2);
  });

  it(`never goes past the ${MAX_FIND_MATCHES}th match: the last one wraps to the first`, () => {
    expect(stepMatch(MAX_FIND_MATCHES - 2, MAX_FIND_MATCHES, 1)).toBe(MAX_FIND_MATCHES - 1);
    expect(stepMatch(MAX_FIND_MATCHES - 1, MAX_FIND_MATCHES, 1)).toBe(0);
    expect(stepMatch(0, MAX_FIND_MATCHES, -1)).toBe(MAX_FIND_MATCHES - 1);
  });
});

describe("clampMatch after a re-find", () => {
  it("keeps the place when the new count still holds it", () => {
    expect(clampMatch(3, 12)).toBe(3);
  });

  it("moves to the last match when the count shrank below the place", () => {
    expect(clampMatch(9, 5)).toBe(4);
    expect(clampMatch(MAX_FIND_MATCHES - 1, 999)).toBe(998);
  });

  it("has no place without matches, and the first once matches appear", () => {
    expect(clampMatch(3, 0)).toBe(-1);
    expect(clampMatch(-1, 0)).toBe(-1);
    expect(clampMatch(-1, 4)).toBe(0);
  });
});

describe("findCount", () => {
  it("is current/total", () => {
    expect(findCount(2, 12)).toBe("3/12");
    expect(findCount(0, 1)).toBe("1/1");
  });

  it("is 0/0 without matches", () => {
    expect(findCount(-1, 0)).toBe("0/0");
  });

  it("shortens a total over 99 to 99+", () => {
    expect(findCount(98, 99)).toBe("99/99");
    expect(findCount(2, 100)).toBe("3/99+");
    expect(findCount(149, 150)).toBe("150/99+");
    expect(findCount(MAX_FIND_MATCHES - 1, MAX_FIND_MATCHES)).toBe("1000/99+");
  });
});

describe("findStatus", () => {
  it("reads the place, the total and the frame as one sentence", () => {
    expect(findStatus(2, 12, "Checkout")).toBe("3 of 12, in Checkout");
  });

  it("leaves the frame out for a match outside every frame", () => {
    expect(findStatus(2, 12, null)).toBe("3 of 12");
  });

  it("says No results without matches", () => {
    expect(findStatus(-1, 0, null)).toBe("No results");
  });

  it("says more than 99 over 99", () => {
    expect(findStatus(98, 99, "Cart")).toBe("99 of 99, in Cart");
    expect(findStatus(2, 100, "Cart")).toBe("3 of more than 99, in Cart");
  });
});

describe("findFrameName", () => {
  const frames = [{ id: "checkout", title: "Checkout", x: 0, y: 0, width: 1, height: 1 }, { id: "cart", x: 0, y: 0, width: 1, height: 1 }, { id: "blank", title: "  ", x: 0, y: 0, width: 1, height: 1 }];

  it("is the frame's title, trimmed, or its id", () => {
    expect(findFrameName(frames, "checkout")).toBe("Checkout");
    expect(findFrameName(frames, "cart")).toBe("cart");
    expect(findFrameName(frames, "blank")).toBe("blank");
  });

  it("is null outside every frame or for a frame the layout does not list", () => {
    expect(findFrameName(frames, null)).toBeNull();
    expect(findFrameName(frames, "gone")).toBeNull();
  });
});

describe("matchBounds", () => {
  it("is the box around every rect of a match", () => {
    expect(matchBounds([{ x: 10, y: 20, width: 30, height: 10 }, { x: 0, y: 32, width: 12, height: 10 }])).toEqual({ x: 0, y: 20, width: 40, height: 22 });
  });

  it("is null for no rects", () => {
    expect(matchBounds([])).toBeNull();
  });
});

describe("canSelectMatch for ⌘Return", () => {
  it("selects a match in a frame with the Select tool", () => {
    expect(canSelectMatch("select", match("checkout"))).toBe(true);
  });

  it("does nothing with the Hand tool", () => {
    expect(canSelectMatch("hand", match("checkout"))).toBe(false);
  });

  it("does nothing for a match outside every frame", () => {
    expect(canSelectMatch("select", match(null))).toBe(false);
  });

  it("does nothing without a current match", () => {
    expect(canSelectMatch("select", undefined)).toBe(false);
  });
});
