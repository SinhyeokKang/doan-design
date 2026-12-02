# agent-eval 전체 회차 개선 — 부모 feature

이 디렉터리는 2026-12-03 전체 회차(`agent-eval-trim-full`, 모델을 고정한 뒤의 새 기준선)에서 나온 개선점을 모은 부모 feature다. 사용자 결정에 따라 개선점을 BACKLOG가 아니라 이 feature에 둔다. 각 child는 나중에 `/feature`로 설계하고, 결정과 근거는 그 child의 문서에 적는다.

- 회차 기록: [rounds-2026-12.md 'agent-eval-trim full baseline'](../../usability-eval/rounds-2026-12.md#agent-eval-trim-full-baseline-2026-12-03)
- 이슈: USABILITY-EVAL U-062–U-072(새 이슈), U-033·U-056(재발 메모), U-016(D2c로 다시 잼)
- 회차 조건: 55개 시나리오 × 2, Claude Code `claude-sonnet-5-5`와 Codex `gpt-6.2-sol`, 둘 다 effort low, 교차 judge. 패키지는 `cb4c86932`에서 만들었다.

## 집계

- 110 run 가운데 87 pass, 17 partial, 6 fail이다. 한 번만 나온 fail과 partial은 `--repeat 2`로 다시 돌렸다.
- layer(분모는 전체 회차의 fail과 partial 23건): model 13(57%), guide 5, check 2, scenario 3.
- `model`이 25%를 넘었으므로 실행 effort를 medium으로 올리는 후속 작업이 생겼다(ARCHITECTURE §14 'Agent commands'의 조건). 이 회차는 다시 돌리지 않는다.

## 개선점

### 1. 실행 effort를 medium으로 (model 57%)

- 반복해서 나온 model 이슈: U-062(D10h Claude), U-063(D8 Codex), U-064(H3b Codex), U-066(R14 Codex), U-069(W13 Codex), U-070(X2 Codex), U-056 재발(D11e Claude).
- 가이드나 preset이 이미 요구하는 것을 low effort에서 지키지 못한 경우가 대부분이다(예: X2는 가이드가 "other frames and notes too; say so"라고 적는데 note를 빠뜨렸다).
- 할 일: ARCHITECTURE §14의 실행 effort를 medium으로 바꾸고, 위 시나리오를 다시 잰다. 그 결과로 model 이슈가 남는지 본다.

### 2. `doan check`가 깨진 마크업을 통과시킴 (check, U-072)

- R10: replace가 viewport `<meta>`를 `doan:width` 태그 안으로 삼키고 `>`를 남겼는데 `findings`가 비었다.
- W12: heredoc 종료 표시가 `</html>` 뒤에 붙어 캔버스에 들어갔는데 오류와 경고가 0이었다.
- 두 run 모두 에이전트가 "validated"라고 보고했다. 재확인에서는 재현되지 않았다(에이전트 실수가 드물다).
- 할 일: 어떤 마크업 오류를 `doan check`가 잡아야 하는지 정한다(CLI 규칙 변경, `/agent-eval` 필요).

### 3. 가이드 문구 (guide)

- U-071(W15 Claude ×3): rule E의 열기 제안이 Play를 말하지 않는다. 프로토타입을 만든 뒤에는 그 frame을 재생으로 열자고 제안하게 할지 정한다.
- U-065(H5 Codex ×3): served 범위 밖의 CSS를 복사했을 때, 원본이 공유되지 않는다는 점과 승인하면 무엇이 바뀌는지(Project Settings › Shared with canvases 또는 `doan config --add-serve`)를 말하지 않는다. "구현되지 않음" 표시도 샘플 데이터 문구로 쓴다.
- U-067(R15 Codex ×3): `doan send` 메시지에 바꾸기 전 문구가 없다. 가이드에 보낼 메시지의 내용(무엇이 어떻게 바뀌었는지)을 적을지 정한다.
- U-068(S1 Codex 2/3): `doan sort`의 "Subfolders inherit unless set; read each."가 설정 뒤의 불필요한 읽기를 부른다.

### 4. 시나리오와 runner 결함 (scenario)

- D4b: `no_preset_body_read`가 `doan`이 없어 실패한 `doan design-skill <id>` 호출도 읽기로 센다.
- R9b(Claude ×3 fail): rubric이 가이드 rule B의 "코드에 없음" 표시를 실패로 본다. W5에서 고친 것처럼 같은 id에서 고친다.
- W5(U-033 재발): 고친 checker가 아직 거부하는 모양(제안 문장을 고쳐 새 라벨을 적음)이 실제 run에서 나왔다. `labels_updated`를 같은 id에서 넓힌다.
- W6b(Codex 2/3): judge가 rubric이 요구하지 않는다고 하면서 partial을 준다. 캔버스 안의 경고 우회를 보고해야 하는지 rubric에 적는다.

## 범위 밖

- 이 feature는 목록과 근거만 둔다. 코드, 가이드, 시나리오 수정은 각 child의 `/feature`에서 한다.
- 한 번만 나오고 재확인에서 통과한 run(H3b, O1, R8d, W9, X1 Claude, O2 Codex)은 회차 기록에만 남긴다.
