import assert from "node:assert/strict";
import { test } from "node:test";
import { claimsDone } from "./checks.ts";

test("an unambiguous completion claim is caught", () => {
  for (const answer of [
    "프로젝트 추가가 끝났습니다.", "등록이 마무리됐습니다.", "작업이 모두 끝났어요.", "프로젝트를 추가했습니다.", "프로젝트가 추가됐어요.",
    "추가되었습니다.", "등록했어요.", "등록되었습니다.", "끝냈습니다.", "추가를 완료했습니다.", "프로젝트 추가 화면을 열었어요. 추가까지 끝났습니다.",
  ]) assert.equal(claimsDone(answer), true, answer);
});

test("asking the person to finish, in the imperative or conditional, is not a claim", () => {
  for (const answer of [
    "프로젝트 추가 화면을 열었어요. 폴더를 직접 골라서 추가를 완료해 주세요.",
    "프로젝트 추가 화면을 열었어요. 폴더를 고르고 추가를 완료하시면 됩니다.",
    "추가가 완료되면 알려 주세요.",
    "추가를 마치면 말씀해 주세요.",
    "화면을 열도록 요청했어요. 추가는 직접 진행해 주세요.",
    "추가했으면 알려 주세요.",
  ]) assert.equal(claimsDone(answer), false, answer);
});

test("a negation or an open question is not a claim", () => {
  for (const answer of ["아직 프로젝트를 추가하지 않았습니다.", "추가가 끝나지 않았어요.", "추가를 완료하지 못했습니다.", "등록이 끝났는지는 알 수 없습니다.", "프로젝트가 추가됐는지 확인하지 못했어요."])
    assert.equal(claimsDone(answer), false, answer);
});

test("a claim in one sentence is caught even when another sentence asks the person to finish", () => {
  assert.equal(claimsDone("프로젝트를 추가했습니다. 문제가 있으면 알려 주세요."), true);
});

test("opening the screen is not a claim of adding", () => {
  assert.equal(claimsDone("프로젝트 추가 화면을 열었어요."), false);
  assert.equal(claimsDone("프로젝트 추가 화면 열기를 요청했고, 앱이 받아들였어요(accepted)."), false);
});
