import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { turnPrompt } from "../../lib/turn-prompt.ts";

// prompt.md is what the app sends for turn.json: a canvas conversation's turn started by the person, which carries the
// handoff guidance for a step-0 turn (the same construction as R10).
test("R14 prompt.md is the app's turnPrompt output for turn.json", { skip: "retired: the turn prompt names the control tools now; batch E removes this scenario" }, () => {
  const dir = import.meta.dirname;
  const turn = JSON.parse(readFileSync(join(dir, "turn.json"), "utf8"));
  const sent = turnPrompt(turn.anchors, turn.text, { root: "{{repo}}", canvas: turn.canvas }, { handoff: "person" });
  assert.notEqual(sent, null, "turnPrompt refused turn.json");
  assert.equal(readFileSync(join(dir, "prompt.md"), "utf8"), sent);
});
