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
