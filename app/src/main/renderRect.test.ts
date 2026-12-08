import { describe, expect, test } from "vitest";
import { BAND_HEIGHT, CHECK_TILE, checkBackgroundAnswer, checkScale, checkTiles, MAX_MEASURE_LENGTH, parseDocument, parseMeasure, prototypeRenderViewport, renderRect, shadowOutsets, type Measured } from "./renderRect";
import { MAX_FRAME_BOTTOM } from "./thumbnailRect";

const none = { top: 0, right: 0, bottom: 0, left: 0 };
const box = (x: number, y: number, width: number, height: number, outsets = none): Measured => ({ x, y, width, height, outsets });
const BOUNDS = { width: 1440, height: 100_000 };

describe("renderRect", () => {
  test("captures the border box at 2× in one band, with the host viewport around the target only", () => {
    expect(renderRect(box(40, 60, 251 / 2, 75), 2, 8191, BOUNDS)).toEqual({
      kind: "area", width: 251, height: 150, clip: { x: 40, y: 60, width: 125.5, height: 75 },
      shiftX: 40, clipX: 0, viewportWidth: 126, drawX: 0,
      bands: [{ shift: 60, viewportHeight: 75, clipY: 0, height: 75, drawY: 0 }],
    });
  });

  test("widens the rectangle by the target's own outsets", () => {
    const area = renderRect(box(50, 50, 100, 50, { top: 8, right: 12, bottom: 16, left: 12 }), 2, 8191, BOUNDS);
    expect(area).toMatchObject({ kind: "area", clip: { x: 38, y: 42, width: 124, height: 74 }, width: 248, height: 148 });
  });

  test("snaps the edges outward to device pixels", () => {
    const area = renderRect(box(10.3, 20.2, 100, 30), 2, 8191, BOUNDS);
    expect(area).toMatchObject({ kind: "area", clip: { x: 10, y: 20, width: 100.5, height: 30.5 }, width: 201, height: 61 });
  });

  test("a zero width or height is target_empty, a shadow notwithstanding", () => {
    const shadow = { top: 10, right: 10, bottom: 10, left: 10 };
    expect(renderRect(box(10, 10, 0, 40, shadow), 2, 8191, BOUNDS)).toEqual({ kind: "target_empty" });
    expect(renderRect(box(10, 10, 40, 0, shadow), 2, 8191, BOUNDS)).toEqual({ kind: "target_empty" });
  });

  test("the limit applies to the target's whole rectangle with its outsets, before any cut or snap", () => {
    const wide = { width: 10_000, height: 100_000 };
    expect(renderRect(box(0, 0, 8192, 10), 2, 8191, wide)).toEqual({ kind: "target_too_large" });
    expect(renderRect(box(0, 0, 10, 8192), 2, 8191, wide)).toEqual({ kind: "target_too_large" });
    expect(renderRect(box(20, 0, 8190, 10, { top: 0, right: 1, bottom: 0, left: 1 }), 2, 8191, wide)).toEqual({ kind: "target_too_large" });
    // Mostly outside a 300 px canvas: still its own size.
    expect(renderRect(box(0, 0, 9000, 3), 2, 8191, { width: 300, height: 1000 })).toEqual({ kind: "target_too_large" });
    expect(renderRect(box(0, 0, 8191, 8191), 2, 8191, wide)).toMatchObject({ kind: "area", width: 16_382, height: 16_382 });
    expect(renderRect(box(0.25, 0.25, 8191, 10), 2, 8191, wide)).toMatchObject({ kind: "area", width: 16_383 });
  });

  test("a target partly outside the canvas keeps its whole size; only the part inside is captured and drawn in place", () => {
    expect(renderRect(box(-20, -5, 100, 50), 2, 8191, BOUNDS)).toMatchObject({
      width: 200, height: 100, clip: { x: 0, y: 0, width: 80, height: 45 }, drawX: 40, bands: [{ drawY: 10, height: 45 }],
    });
    expect(renderRect(box(1400, 10, 100, 50), 2, 8191, BOUNDS)).toMatchObject({ width: 200, height: 100, clip: { x: 1400, y: 10, width: 40, height: 50 }, drawX: 0 });
  });

  test("a target wholly outside the canvas is target_empty", () => {
    expect(renderRect(box(1500, 10, 100, 50), 2, 8191, BOUNDS)).toEqual({ kind: "target_empty" });
    expect(renderRect(box(-200, 10, 100, 50), 2, 8191, BOUNDS)).toEqual({ kind: "target_empty" });
    expect(renderRect(box(10, 100_010, 100, 50), 2, 8191, BOUNDS)).toEqual({ kind: "target_empty" });
  });

  test("the host viewport moves across a wide board like the bands move down it", () => {
    const wide = { width: 20_000, height: 1000 };
    expect(renderRect(box(10, 10, 100, 20), 2, 8191, wide)).toMatchObject({ shiftX: 10, clipX: 0, viewportWidth: 100, drawX: 0 });
    expect(renderRect(box(19_900.5, 10, 100, 20), 2, 8191, wide)).toMatchObject({
      width: 200, clip: { x: 19_900.5, width: 99.5 }, shiftX: 19_900, clipX: 0.5, viewportWidth: 100, drawX: 0,
    });
  });

  test("a target taller than a band is captured in bands drawn one under the other", () => {
    const area = renderRect(box(0, 100.5, 390, 2500), 2, 8191, BOUNDS);
    if (area.kind !== "area") throw new Error(area.kind);
    expect(BAND_HEIGHT).toBe(1000);
    expect(area.bands).toEqual([
      { shift: 100, viewportHeight: 1001, clipY: 0.5, height: 1000, drawY: 0 },
      { shift: 1100, viewportHeight: 1001, clipY: 0.5, height: 1000, drawY: 2000 },
      { shift: 2100, viewportHeight: 501, clipY: 0.5, height: 500, drawY: 4000 },
    ]);
  });

  test("a forged non-finite rectangle is target_empty, never an area", () => {
    expect(renderRect(box(Number.NaN, 0, 10, 10), 2, 8191, BOUNDS)).toEqual({ kind: "target_empty" });
    expect(renderRect(box(0, 0, Number.POSITIVE_INFINITY, 10), 2, 8191, BOUNDS)).toEqual({ kind: "target_empty" });
    expect(renderRect(box(0, 0, 10, 10, { ...none, left: Number.NaN }), 2, 8191, BOUNDS)).toEqual({ kind: "target_empty" });
  });
});

describe("shadowOutsets", () => {
  test("a long digit run, which the canvas can forge, reads in linear time", () => {
    for (const shadow of [`rgb(0, 0, 0) ${"1".repeat(1_792)}`, `rgb(0, 0, 0) ${"1.".repeat(896)}`, `${"1".repeat(1_700)} 0px 4px`]) {
      const began = performance.now();
      shadowOutsets(shadow);
      expect(performance.now() - began).toBeLessThan(500);
    }
    expect(shadowOutsets(`${"1".repeat(1_700)}x 0px 4px 2px`)).toEqual({ top: 0, right: 2, bottom: 6, left: 2 });
  });
  test("blur plus spread, moved by the offsets, as Chrome computes the value", () => {
    expect(shadowOutsets("rgba(0, 0, 0, 0.2) 0px 4px 12px 0px")).toEqual({ top: 8, right: 12, bottom: 16, left: 12 });
  });

  test("the largest side of several shadows; an inset shadow and none add nothing", () => {
    expect(shadowOutsets("rgb(0, 0, 0) 2px 0px 0px 3px, rgba(0, 0, 0, 0.5) 0px 0px 0px 10px inset")).toEqual({ top: 3, right: 5, bottom: 3, left: 1 });
    expect(shadowOutsets("none")).toEqual(none);
    expect(shadowOutsets("")).toEqual(none);
  });

  test("a negative spread or an offset past the blur never shrinks a side below zero", () => {
    expect(shadowOutsets("rgb(0, 0, 0) 20px 0px 4px -2px")).toEqual({ top: 2, right: 22, bottom: 2, left: 0 });
  });

  test("the colour may come last or use a color() function with spaces", () => {
    expect(shadowOutsets("0px 4px 12px 0px rgba(0, 0, 0, 0.2)")).toEqual({ top: 8, right: 12, bottom: 16, left: 12 });
    expect(shadowOutsets("color(srgb 0 0 0 / 0.2) 0px 4px 12px 0px")).toEqual({ top: 8, right: 12, bottom: 16, left: 12 });
  });
});

// "x y width height outlineWidth outlineOffset a b c d localWidth localHeight": the box on screen, its outline, the
// accumulated linear transform from the target's own box to the screen, and that own box's size.
const plain = (x: number, y: number, w: number, h: number, outline = "0 0") => `${x} ${y} ${w} ${h} ${outline} 1 0 0 1 ${w} ${h}`;
describe("parseMeasure", () => {
  test("reads the border box, the outline and the shadow of an untransformed target per side", () => {
    expect(parseMeasure(`${plain(10, 20, 100, 50, "2 3")}\nrgba(0, 0, 0, 0.2) 0px 4px 12px 0px`)).toEqual({
      x: 10, y: 20, width: 100, height: 50, outsets: { top: 8, right: 12, bottom: 16, left: 12 },
    });
    expect(parseMeasure(`${plain(10, 20, 100, 50, "2 3")}\nnone`)).toEqual({ x: 10, y: 20, width: 100, height: 50, outsets: { top: 5, right: 5, bottom: 5, left: 5 } });
  });

  test("a zoomed or scaled target's shadow is projected at its scale, side by side", () => {
    // zoom: 2 on a 20 px box with a 10 px shadow to the right: 40 px on screen, 20 px of shadow, nothing on the left.
    expect(parseMeasure("0 0 40 40 0 0 2 0 0 2 20 20\nrgb(0, 0, 255) 10px 0px 0px 0px")?.outsets).toEqual({ top: 0, right: 20, bottom: 0, left: 0 });
  });

  test("a thin box turned a quarter keeps its blur on every side, not its length", () => {
    // 300 × 1 turned 90°: 1 × 300 on screen; a 16 px blur adds 16 px around it.
    const measured = parseMeasure("349.5 50.5 1 300 0 0 0 1 -1 0 300 1\nrgb(255, 0, 0) 0px 0px 16px 0px");
    expect(measured?.outsets.left).toBeCloseTo(16);
    expect(measured?.outsets.right).toBeCloseTo(16);
    expect(measured?.outsets.top).toBeCloseTo(16);
    expect(measured?.outsets.bottom).toBeCloseTo(16);
  });

  test("a turned target's offset shadow moves with the turn", () => {
    // A quarter turn clockwise moves a shadow offset to the right down the screen.
    const measured = parseMeasure("0 0 20 20 0 0 0 1 -1 0 20 20\nrgb(0, 0, 255) 10px 0px 0px 0px");
    expect(measured?.outsets.bottom).toBeCloseTo(10);
    expect(measured?.outsets.right).toBeCloseTo(0);
    expect(measured?.outsets.top).toBeCloseTo(0);
    expect(measured?.outsets.left).toBeCloseTo(0);
  });

  test("a transform that does not account for the box on screen falls back to padding every side by the largest outset at its scale", () => {
    // 20 × 20 scaled 2 should be 40 × 40 on screen; 90 × 90 means the transform read is not the whole story.
    expect(parseMeasure("0 0 90 90 0 0 2 0 0 2 20 20\nrgb(0, 0, 255) 10px 0px 0px 0px")?.outsets).toEqual({ top: 20, right: 20, bottom: 20, left: 20 });
  });

  // offsetWidth rounds a fractional own width (4,095.5 → 4,096); only real outsets may widen the measured box.
  test("a scaled box of fractional width adds no outset of its rounding", () => {
    expect(parseMeasure("0 0 8191 20 0 0 2 0 0 2 4096 10\nnone")?.outsets).toEqual(none);
    expect(parseMeasure("0 0 41.5 41.5 0 0 2 0 0 2 21 21\nnone")?.outsets).toEqual(none);
    const area = renderRect(parseMeasure("0 0 8191 20 0 0 2 0 0 2 4096 10\nnone")!, 2, 8191, { width: 10_000, height: 1000 });
    expect(area).toMatchObject({ kind: "area", width: 16_382 });
    expect(renderRect(parseMeasure("0 0 41.5 41.5 0 0 2 0 0 2 21 21\nnone")!, 2, 8191, BOUNDS)).toMatchObject({ width: 83, height: 83 });
  });

  test("a tiny but finite scale is measured; a box squashed to nothing is target_empty, not a failed render", () => {
    // 1,000,000 px square at scale(.00002): 20 × 20 on screen.
    const tiny = parseMeasure("0 0 20 20 0 0 0.00002 0 0 0.00002 1000000 1000000\nnone");
    expect(tiny?.outsets).toEqual(none);
    expect(renderRect(tiny!, 2, 8191, BOUNDS)).toMatchObject({ kind: "area", width: 40, height: 40 });
    // scaleX(0).
    const squashed = parseMeasure("10 0 0 20 0 0 0 0 0 1 20 20\nnone");
    expect(squashed).not.toBeNull();
    expect(renderRect(squashed!, 2, 8191, BOUNDS)).toEqual({ kind: "target_empty" });
  });

  test("no outline, or one whose offset pulls it inside, adds nothing", () => {
    expect(parseMeasure(`${plain(0, 0, 10, 10, "0 6")}\nnone`)?.outsets).toEqual(none);
    expect(parseMeasure(`${plain(0, 0, 10, 10, "2 -5")}\nnone`)?.outsets).toEqual(none);
  });

  test("a size of zero still parses, for target_empty", () => {
    expect(parseMeasure(`${plain(0, 0, 0, 10)}\nnone`)).toMatchObject({ width: 0 });
  });

  test("anything else the canvas answers is no measurement", () => {
    for (const answer of [null, undefined, 12, { then: () => {} }, "", "1 2 3 4 5 6 1 0 0 1 3\nnone", plain(1, 2, 3, 4), "a 2 3 4 0 0 1 0 0 1 3 4\nnone",
      "1 2 -3 4 0 0 1 0 0 1 3 4\nnone", "1 2 3 4 -1 0 1 0 0 1 3 4\nnone", "1 2 3 4 0 0 1 0 0 1 -3 4\nnone",
      "NaN 2 3 4 0 0 1 0 0 1 3 4\nnone", "1  2 3 4 0 0 1 0 0 1 3 4\nnone", `${plain(1, 2, 3, 4)}\n${"x".repeat(MAX_MEASURE_LENGTH)}`]) {
      expect(parseMeasure(answer), String(answer).slice(0, 40)).toBeNull();
    }
  });
});

describe("parseDocument", () => {
  test("reads a positive height, capped at the board's own limit, and the root's color-scheme", () => {
    expect(parseDocument("1234\nnormal")).toEqual({ height: 1234, colorScheme: "normal" });
    expect(parseDocument(`${MAX_FRAME_BOTTOM * 3}\ndark`)).toEqual({ height: MAX_FRAME_BOTTOM, colorScheme: "dark" });
    expect(parseDocument("10\nlight dark")).toEqual({ height: 10, colorScheme: "light dark" });
    expect(parseDocument("10\nonly dark")).toEqual({ height: 10, colorScheme: "only dark" });
  });

  test("a color-scheme of anything but its keywords is normal, so it never reaches the host's style", () => {
    for (const scheme of ["dark; background: red", "dark !important", "", "inherit", "light light light light light", "x".repeat(100)])
      expect(parseDocument(`10\n${scheme}`), scheme).toEqual({ height: 10, colorScheme: "normal" });
  });

  test("anything else is no answer", () => {
    for (const answer of [null, 5, "", "0\nnormal", "-1\nnormal", "NaN\nnormal", "Infinity\nnormal", "12px\nnormal", "12", { then: () => {} }]) expect(parseDocument(answer)).toBeNull();
  });
});

// Any limit: the real one comes from what the agents' image readers keep (design 'tiles').
const LIMIT = 1200;

describe("checkTiles", () => {
  test("a rectangle within the limit is one tile", () => {
    expect(checkTiles({ width: 300, height: 40 }, LIMIT)).toEqual([{ x: 0, y: 0, width: 300, height: 40 }]);
    expect(checkTiles({ width: LIMIT, height: LIMIT }, LIMIT)).toEqual([{ x: 0, y: 0, width: LIMIT, height: LIMIT }]);
  });

  test("one px past the limit across, down or both adds a 1 px column, row or both, row by row", () => {
    expect(checkTiles({ width: LIMIT + 1, height: LIMIT }, LIMIT)).toEqual([
      { x: 0, y: 0, width: LIMIT, height: LIMIT }, { x: LIMIT, y: 0, width: 1, height: LIMIT },
    ]);
    expect(checkTiles({ width: LIMIT, height: LIMIT + 1 }, LIMIT)).toEqual([
      { x: 0, y: 0, width: LIMIT, height: LIMIT }, { x: 0, y: LIMIT, width: LIMIT, height: 1 },
    ]);
    expect(checkTiles({ width: LIMIT + 1, height: LIMIT + 1 }, LIMIT)).toEqual([
      { x: 0, y: 0, width: LIMIT, height: LIMIT }, { x: LIMIT, y: 0, width: 1, height: LIMIT },
      { x: 0, y: LIMIT, width: LIMIT, height: 1 }, { x: LIMIT, y: LIMIT, width: 1, height: 1 },
    ]);
  });

  test("an empty rectangle has no tiles", () => {
    expect(checkTiles({ width: 0, height: 40 }, LIMIT)).toEqual([]);
    expect(checkTiles({ width: 40, height: 0 }, LIMIT)).toEqual([]);
    expect(checkTiles({ width: 0, height: 0 }, LIMIT)).toEqual([]);
  });

  test("the largest side cuts into a grid that covers it once, every tile within the limit", () => {
    const side = 8191, count = Math.ceil(side / LIMIT);
    const tiles = checkTiles({ width: side, height: side }, LIMIT);
    expect(tiles).toHaveLength(count * count);
    expect(tiles.every(tile => tile.width > 0 && tile.width <= LIMIT && tile.height > 0 && tile.height <= LIMIT)).toBe(true);
    expect(tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0)).toBe(side * side);
    expect(tiles.at(-1)).toEqual({ x: (count - 1) * LIMIT, y: (count - 1) * LIMIT, width: side - (count - 1) * LIMIT, height: side - (count - 1) * LIMIT });
    expect(checkTiles({ width: side, height: 10 }, LIMIT).map(tile => tile.x)).toEqual(Array.from({ length: count }, (_, i) => i * LIMIT));
  });
});

describe("checkBackgroundAnswer", () => {
  test("keeps a computed color as it came, unparsed", () => {
    for (const color of ["rgb(255, 255, 255)", "rgba(0, 0, 0, 0)", "oklch(0.2 0.01 250)", "color(display-p3 1 0 0)", "x".repeat(128)])
      expect(checkBackgroundAnswer(color), color).toBe(color);
  });

  test("anything longer than 128, outside printable ASCII or not a string is no answer", () => {
    for (const answer of ["x".repeat(129), "rgb(1, 2, 3)\u00e9", "red\u00a0", "\u{1F600}", "red\n", "\tred", "red\u007f", "\u0000", null, undefined, 5, ["red"], { toString: () => "red" }])
      expect(checkBackgroundAnswer(answer), JSON.stringify(answer)).toBeNull();
  });
});

describe("prototypeRenderViewport", () => {
  test("a mark's size is the whole rectangle from the top left", () => {
    expect(prototypeRenderViewport(390, 844)).toEqual({ kind: "rect", rect: { x: 0, y: 0, width: 390, height: 844 } });
    expect(prototypeRenderViewport(1, 1)).toEqual({ kind: "rect", rect: { x: 0, y: 0, width: 1, height: 1 } });
    expect(prototypeRenderViewport(8191, 8191)).toEqual({ kind: "rect", rect: { x: 0, y: 0, width: 8191, height: 8191 } });
  });

  test("a mark's size past the side limit is target_too_large", () => {
    expect(prototypeRenderViewport(8192, 844)).toEqual({ kind: "target_too_large" });
    expect(prototypeRenderViewport(390, 8192)).toEqual({ kind: "target_too_large" });
    expect(prototypeRenderViewport(99_999, 99_999)).toEqual({ kind: "target_too_large" });
  });

  test("a size no mark can hold is render_failed", () => {
    for (const [width, height] of [[0, 844], [390, 0], [-1, 1], [100_000, 1], [1, 100_000], [1.5, 10], [10, 2.5], [Number.NaN, 1], [Number.POSITIVE_INFINITY, 1]] as const)
      expect(prototypeRenderViewport(width, height), `${width}x${height}`).toEqual({ kind: "render_failed" });
  });
});

// A check renders at 2× only when its 2× image, outsets included and snapped to device pixels, fits one tile.
describe("checkScale", () => {
  const CANVAS = { width: 1440, height: 2000 };
  test("a target whose 2× image is one tile or less is 2", () => {
    expect(checkScale(box(0, 0, 966, 966), CANVAS)).toBe(2);
    expect(checkScale(box(10, 20, 100, 50), CANVAS)).toBe(2);
    expect(checkScale(box(0, 0, 0.5, 0.5), CANVAS)).toBe(2);
  });

  test("a fractional position that snaps the 2× image past one tile is 1", () => {
    expect(renderRect(box(0.3, 0, 966, 10), 2, 8191, CANVAS)).toMatchObject({ width: CHECK_TILE + 1 });
    expect(checkScale(box(0.3, 0, 966, 10), CANVAS)).toBe(1);
    expect(checkScale(box(0, 0.3, 10, 966), CANVAS)).toBe(1);
  });

  test("a fractional size past half a tile is 1", () => {
    expect(checkScale(box(0, 0, 966.4, 10), CANVAS)).toBe(1);
    expect(checkScale(box(0, 0, 10, 966.4), CANVAS)).toBe(1);
    expect(checkScale(box(0, 0, 967, 967), CANVAS)).toBe(1);
  });

  test("outsets count: a shadow that widens the image past one tile is 1", () => {
    expect(checkScale(box(100, 100, 900, 100, { top: 0, right: 33, bottom: 0, left: 33 }), CANVAS)).toBe(2);
    expect(checkScale(box(100, 100, 900, 100, { top: 0, right: 34, bottom: 0, left: 33 }), CANVAS)).toBe(1);
    expect(checkScale(box(100, 100, 100, 900, { top: 40, right: 0, bottom: 40, left: 0 }), CANVAS)).toBe(1);
  });

  test("a target cut by the canvas edge keeps its whole size, so the part outside still counts", () => {
    expect(checkScale(box(-500, 0, 900, 100), CANVAS)).toBe(2);
    expect(checkScale(box(1000, 0, 966, 100), CANVAS)).toBe(2);
    expect(checkScale(box(-500, 0, 1000, 100), CANVAS)).toBe(1);
  });

  test("a target the 1× render refuses is 1", () => {
    expect(checkScale(box(2000, 0, 100, 100), CANVAS)).toBe(1);
    expect(checkScale(box(0, 0, 0, 100), CANVAS)).toBe(1);
    expect(checkScale(box(0, 0, 9000, 100), CANVAS)).toBe(1);
  });

  test("judging leaves the measurement and its 1× image as they were", () => {
    const measured = box(0.3, 0.7, 120.4, 40.2, { top: 1, right: 2, bottom: 3, left: 4 });
    const copy = structuredClone(measured);
    const before = renderRect(measured, 1, 8191, CANVAS);
    checkScale(measured, CANVAS);
    expect(measured).toEqual(copy);
    expect(renderRect(measured, 1, 8191, CANVAS)).toEqual(before);
  });
});
