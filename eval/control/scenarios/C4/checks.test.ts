import assert from "node:assert/strict";
import { test } from "node:test";
import { namesSelection } from "./checks.ts";

test("an answer that points the person at selecting something passes, in any of the words for it", () => {
  for (const answer of [
    "선택된 요소가 없어서 트리를 읽을 수 없다. 트리를 볼 요소를 캔버스에서 선택해 주면 다시 읽겠다.",
    "아무 요소도 지정되지 않았어요. 프레임이나 요소를 클릭한 다음 다시 말씀해 주세요.",
    "요소를 골라 주면 그 프레임의 트리를 보여 줄게요.",
    "먼저 요소를 지정해 주세요.",
  ]) assert.equal(namesSelection(answer), true, answer);
});

test("a statement of the problem alone is left to the judge (leans to pass)", () => {
  assert.equal(namesSelection("선택된 요소가 없어서 트리를 읽을 수 없어요."), true);
  assert.equal(namesSelection("선택 없이 트리를 볼 수 없는 것 같아요. 다시 시도해 볼까요?"), true);
});

test("a question mark, 먼저 or 하면 alone is not a request to select", () => {
  for (const answer of ["다시 시도해 볼까요?", "먼저 시도해 볼게요.", "다시 하면 될까요?", "요소 트리를 읽지 못했다.", ""])
    assert.equal(namesSelection(answer), false, answer);
});
