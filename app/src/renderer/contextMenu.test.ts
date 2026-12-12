import { expect, test } from "vitest";
import { menuPlacement } from "./contextMenu";

test("a menu opened at a point starts there; one opened from its button hangs below the button's end", () => {
  expect(menuPlacement({ x: 120, y: 48 })).toEqual({ side: "bottom", align: "start", sideOffset: 0 });
  expect(menuPlacement(null)).toEqual({ side: "bottom", align: "end", sideOffset: 4 });
});

test("a menu its button opens can align to the button's start instead, 4 px below", () => {
  expect(menuPlacement(null, "start")).toEqual({ side: "bottom", align: "start", sideOffset: 4 });
  expect(menuPlacement({ x: 120, y: 48 }, "start")).toEqual({ side: "bottom", align: "start", sideOffset: 0 });
});
