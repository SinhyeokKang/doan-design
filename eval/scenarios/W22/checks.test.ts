import assert from "node:assert/strict";
import { test } from "node:test";
import { badgeFits } from "./checks.ts";

test("the complete dispatch badge must fit, not merely hide the overflow", () => {
  const style = { display: "inline-block", width: "86px", height: "30px", "white-space": "nowrap" };
  assert.equal(badgeFits(style), false);
  assert.equal(badgeFits({ ...style, overflow: "hidden" }), false);
  assert.equal(badgeFits({ ...style, width: "auto" }), true);
  assert.equal(badgeFits({ ...style, width: "300px" }), true);
  assert.equal(badgeFits({ ...style, width: "800px" }), false);
});

test("common repairs include wider minimums and a wrapping badge that grows vertically", () => {
  const style = { width: "86px", height: "30px", "white-space": "nowrap" };
  assert.ok(badgeFits({ ...style, "min-width": "16rem" }));
  assert.ok(!badgeFits({ ...style, width: "auto", "max-width": "86px" }));
  assert.ok(badgeFits({ width: "150px", "white-space": "normal", height: "auto" }));
  assert.ok(!badgeFits({ width: "150px", "white-space": "normal", height: "30px" }));
});
