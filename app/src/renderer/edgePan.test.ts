import { describe, expect, it } from "vitest";
import { clampToArea, EDGE_PAN_MAX_STEP_MS, EDGE_PAN_SPEED, edgePanStep, edgePanVelocity, stepToFrame, type Edges } from "./edgePan";
import { boardRectToScreen } from "./viewport";

// The canvas area in window coordinates: right and bottom are exclusive, so the last px is 699 and 499.
const area: Edges = { left: 100, top: 50, right: 700, bottom: 500 };
const S = EDGE_PAN_SPEED;

describe("edgePanVelocity", () => {
  it.each([
    ["inside", { x: 400, y: 300 }, { dx: 0, dy: 0 }],
    ["one px inside the left edge", { x: 101, y: 300 }, { dx: 0, dy: 0 }],
    ["one px inside the right edge", { x: 698, y: 300 }, { dx: 0, dy: 0 }],
    ["the left edge's last px", { x: 100, y: 300 }, { dx: S, dy: 0 }],
    ["the right edge's last px", { x: 699, y: 300 }, { dx: -S, dy: 0 }],
    ["the top edge's last px", { x: 400, y: 50 }, { dx: 0, dy: S }],
    ["the bottom edge's last px", { x: 400, y: 499 }, { dx: 0, dy: -S }],
    ["a fraction into the right edge's last px", { x: 699.5, y: 300 }, { dx: -S, dy: 0 }],
    ["a fraction short of the right edge's last px", { x: 698.9, y: 300 }, { dx: 0, dy: 0 }],
    ["a fraction into the left edge's last px", { x: 100.5, y: 300 }, { dx: S, dy: 0 }],
    ["past the left edge (sidebar)", { x: 20, y: 300 }, { dx: S, dy: 0 }],
    ["past the right edge (conversation panel)", { x: 900, y: 300 }, { dx: -S, dy: 0 }],
    ["past the top edge (header)", { x: 400, y: 10 }, { dx: 0, dy: S }],
    ["past the bottom edge", { x: 400, y: 640 }, { dx: 0, dy: -S }],
    ["the top-left corner", { x: 100, y: 50 }, { dx: S, dy: S }],
    ["the top-right corner", { x: 699, y: 50 }, { dx: -S, dy: S }],
    ["the bottom-left corner", { x: 100, y: 499 }, { dx: S, dy: -S }],
    ["the bottom-right corner", { x: 699, y: 499 }, { dx: -S, dy: -S }],
    ["outside the window, top-left", { x: -100, y: -50 }, { dx: S, dy: S }],
    ["outside the window, bottom-right", { x: 1080, y: 740 }, { dx: -S, dy: -S }],
  ])("%s", (_, pointer, expected) => {
    expect(edgePanVelocity(pointer, area, null)).toEqual(expected);
  });

  it("is the same speed however far past the edge the pointer is", () => {
    const speeds = [700, 701, 760, 2000].map(x => edgePanVelocity({ x, y: 300 }, area, null).dx);
    expect(new Set(speeds)).toEqual(new Set([-S]));
  });

  it("is the same screen speed at every zoom", () => {
    // A frame far wider than the area at each zoom, so no end of it stops the pan.
    const frame = { x: -10_000, y: -10_000, width: 40_000, height: 40_000 };
    const at = (scale: number) => {
      const screen = boardRectToScreen({ x: area.left, y: area.top, scale }, frame);
      return edgePanVelocity({ x: 699, y: 499 }, area, { left: screen.x, top: screen.y, right: screen.x + screen.width, bottom: screen.y + screen.height });
    };
    expect([at(0.25), at(1), at(4)]).toEqual([{ dx: -S, dy: -S }, { dx: -S, dy: -S }, { dx: -S, dy: -S }]);
  });

  it("is zero without a pointer reading", () => {
    expect(edgePanVelocity(null, area, null)).toEqual({ dx: 0, dy: 0 });
  });

  it("is zero for an area with no width or no height", () => {
    expect(edgePanVelocity({ x: 100, y: 300 }, { ...area, right: area.left }, null)).toEqual({ dx: 0, dy: 0 });
    expect(edgePanVelocity({ x: 20, y: 20 }, { ...area, bottom: area.top }, null)).toEqual({ dx: 0, dy: 0 });
  });

  describe("the range's frame end inside the area stops that axis", () => {
    it.each([
      ["the right end inside, at the right edge", { x: 699, y: 300 }, { left: -500, top: -500, right: 650, bottom: 900 }, { dx: 0, dy: 0 }],
      ["the right end on the area's right side, at the right edge", { x: 699, y: 300 }, { left: -500, top: -500, right: 700, bottom: 900 }, { dx: 0, dy: 0 }],
      ["the right end past the area, at the right edge", { x: 699, y: 300 }, { left: -500, top: -500, right: 701, bottom: 900 }, { dx: -S, dy: 0 }],
      ["the left end inside, at the left edge", { x: 100, y: 300 }, { left: 120, top: -500, right: 900, bottom: 900 }, { dx: 0, dy: 0 }],
      ["the left end past the area, at the left edge", { x: 100, y: 300 }, { left: 99, top: -500, right: 900, bottom: 900 }, { dx: S, dy: 0 }],
      ["the top end inside, at the top edge", { x: 400, y: 50 }, { left: -500, top: 50, right: 900, bottom: 900 }, { dx: 0, dy: 0 }],
      ["the bottom end inside, at the bottom edge", { x: 400, y: 499 }, { left: -500, top: -500, right: 900, bottom: 480 }, { dx: 0, dy: 0 }],
      ["the bottom end past the area, at the bottom edge", { x: 400, y: 499 }, { left: -500, top: -500, right: 900, bottom: 520 }, { dx: 0, dy: -S }],
      // Only the end the board would bring in counts: the left end being inside does not stop a pan to the right.
      ["the left end inside, at the right edge", { x: 699, y: 300 }, { left: 300, top: -500, right: 900, bottom: 900 }, { dx: -S, dy: 0 }],
      ["the bottom end inside, at the bottom-right corner", { x: 699, y: 499 }, { left: -500, top: -500, right: 900, bottom: 400 }, { dx: -S, dy: 0 }],
      ["the right end inside, at the bottom-right corner", { x: 699, y: 499 }, { left: -500, top: -500, right: 600, bottom: 900 }, { dx: 0, dy: -S }],
    ])("%s", (_, pointer, frame, expected) => {
      expect(edgePanVelocity(pointer, area, frame)).toEqual(expected);
    });
  });
});

describe("clampToArea", () => {
  it.each([
    ["inside stays", { x: 400, y: 300 }, { x: 400, y: 300 }],
    ["a fraction stays", { x: 400.5, y: 300.25 }, { x: 400.5, y: 300.25 }],
    ["past the left edge", { x: 20, y: 300 }, { x: 100, y: 300 }],
    ["past the right edge, to its last px", { x: 900, y: 300 }, { x: 699, y: 300 }],
    ["past the top edge", { x: 400, y: 10 }, { x: 400, y: 50 }],
    ["past the bottom edge, to its last px", { x: 400, y: 640 }, { x: 400, y: 499 }],
    ["outside the window, top-left", { x: -100, y: -50 }, { x: 100, y: 50 }],
    ["outside the window, bottom-right", { x: 1080, y: 740 }, { x: 699, y: 499 }],
  ])("%s", (_, pointer, expected) => {
    expect(clampToArea(pointer, area)).toEqual(expected);
  });

  it("puts every point on the left or top side of an area with no width or height", () => {
    expect(clampToArea({ x: 900, y: 640 }, { left: 100, top: 50, right: 100, bottom: 50 })).toEqual({ x: 100, y: 50 });
  });
});

describe("edgePanStep", () => {
  it.each([
    ["the first frame", 0, { dx: 0, dy: 0 }],
    ["8 ms", 8, { dx: -S * 0.008, dy: S * 0.008 }],
    ["16 ms", 16, { dx: -S * 0.016, dy: S * 0.016 }],
    ["33 ms", 33, { dx: -S * 0.033, dy: S * 0.033 }],
    ["a long gap stops at the cap", 1000, { dx: -S * EDGE_PAN_MAX_STEP_MS / 1000, dy: S * EDGE_PAN_MAX_STEP_MS / 1000 }],
    ["a clock going back", -5, { dx: 0, dy: 0 }],
    ["no reading of the gap", Number.NaN, { dx: 0, dy: 0 }],
  ])("%s", (_, elapsed, expected) => {
    const step = edgePanStep({ dx: -S, dy: S }, elapsed);
    expect(step.dx).toBeCloseTo(expected.dx, 9);
    expect(step.dy).toBeCloseTo(expected.dy, 9);
  });

  it("moves nothing at zero velocity", () => {
    expect(edgePanStep({ dx: 0, dy: 0 }, 16)).toEqual({ dx: 0, dy: 0 });
  });

  it("caps at more than a 60 Hz frame and less than a tenth of a second", () => {
    expect(EDGE_PAN_MAX_STEP_MS).toBeGreaterThan(33);
    expect(EDGE_PAN_MAX_STEP_MS).toBeLessThan(100);
  });
});

describe("stepToFrame", () => {
  it.each([
    ["a step shorter than the way left stays", { dx: -9.6, dy: 0 }, { left: -500, top: -500, right: 720, bottom: 900 }, { dx: -9.6, dy: 0 }],
    ["a step past the right end stops on the area's right side", { dx: -9.6, dy: 0 }, { left: -500, top: -500, right: 705, bottom: 900 }, { dx: -5, dy: 0 }],
    ["a step past the left end stops on the area's left side", { dx: 9.6, dy: 0 }, { left: 97, top: -500, right: 900, bottom: 900 }, { dx: 3, dy: 0 }],
    ["a step past the top end stops on the area's top side", { dx: 0, dy: 30 }, { left: -500, top: 40, right: 900, bottom: 900 }, { dx: 0, dy: 10 }],
    ["a step past the bottom end stops on the area's bottom side", { dx: 0, dy: -30 }, { left: -500, top: -500, right: 900, bottom: 512.5 }, { dx: 0, dy: -12.5 }],
    ["each axis on its own, in a corner", { dx: -9.6, dy: -9.6 }, { left: -500, top: -500, right: 702, bottom: 900 }, { dx: -2, dy: -9.6 }],
  ])("%s", (_, step, frame, expected) => {
    const limited = stepToFrame(step, area, frame);
    expect(limited.dx).toBeCloseTo(expected.dx, 9);
    expect(limited.dy).toBeCloseTo(expected.dy, 9);
  });

  it("is the step itself without a frame", () => {
    expect(stepToFrame({ dx: -9.6, dy: 9.6 }, area, null)).toEqual({ dx: -9.6, dy: 9.6 });
  });

  it("moves nothing on an axis whose end is already inside", () => {
    expect(stepToFrame({ dx: -9.6, dy: 0 }, area, { left: -500, top: -500, right: 690, bottom: 900 })).toEqual({ dx: 0, dy: 0 });
  });
});
