# agent-eval 전체 회차 개선 — spec

2026-12-03 전체 회차(`agent-eval-trim-full`, 모델을 고정한 뒤의 새 기준선)에서 나온 개선점을 이 feature 하나에서 한 번에 고친다. 그 뒤 그 회차에서 fail이나 partial이었던 (시나리오, 에이전트) 쌍만 다시 잰다. 전체 회차는 돌리지 않는다.

- 회차 기록: [rounds-2026-12.md 'agent-eval-trim full baseline'](../../usability-eval/rounds-2026-12.md#agent-eval-trim-full-baseline-2026-12-03)
- 이슈: USABILITY-EVAL U-062–U-072, 재발 메모 U-033·U-056
- 기준 회차 조건: 55개 시나리오 × 2, Claude Code `claude-sonnet-5-5`와 Codex `gpt-6.2-sol`, 실행과 judge 모두 effort low, 교차 judge. 패키지는 `cb4c86932`에서 만들었다.

## 사용자

- **에이전트**(Claude Code, Codex): 가이드(`doan skill`), `doan check`, 앱 대화의 turn prompt를 읽고 쓴다. 가이드가 요구하는 답변을 더 자주 지키고, 깨진 마크업을 `doan check`가 잡아 주는 것을 얻는다.
- **사람**: 프로토타입을 만든 뒤 바로 재생해 보자는 제안을 받는다. served 범위 밖 CSS를 어떻게 승인하는지 듣는다. 다른 캔버스 대화로 전달된 변경에서 무엇이 바뀌었는지 볼 수 있다.
- **리드**(agent-eval을 돌리는 사람): 시나리오가 합리적인 run을 잘못 채점하지 않는다.

## 문제 (기준 회차에서 관찰한 것)

fail·partial 23건의 layer는 model 13건(57%), guide 5건, check 2건, scenario 3건이다.

1. **model 57%**: 가이드나 preset이 이미 요구하는 것을 low effort에서 지키지 못했다(U-056, U-062, U-063, U-064, U-066, U-069, U-070). ARCHITECTURE §14의 조건(25% 초과)에 걸린다.
2. **`doan check`가 깨진 마크업을 통과시킨다** (U-072). R10에서는 replace가 viewport `<meta>`를 `doan:width` 태그 안으로 삼켜 `<meta`가 속성 이름이 됐고 `>`가 남았다. W12에서는 heredoc 종료 표시가 `</html>` 뒤에 붙었다. 두 경우 모두 캔버스에 글자가 보이는데 `findings`가 비었고, 에이전트는 "validated"라고 보고했다.
3. **가이드 문구**
   - U-071(W15 Claude ×3): 프로토타입을 만든 뒤에도 rule E에 따라 캔버스 열기만 제안하고, 그 frame을 재생하자고 제안하지 않는다.
   - U-065(H5 Codex ×3): served 범위 밖 CSS를 복사했을 때, 원본을 그대로 링크할 수 없다는 것과 승인 경로(Project Settings › Shared with canvases 또는 `doan config --add-serve`)를 말하지 않는다. rule B의 "코드에 없음" 표시는 샘플 데이터 문구("Sample orders for design review")처럼 읽힌다.
   - U-067(R15 Codex ×3): `doan send` 메시지에 새 문구만 있고 바꾸기 전 문구가 없다. 앱 turn prompt가 메시지 내용으로 "요청, 결정, 만든 것, 남은 것"만 요구한다.
   - U-068(S1 Codex 2/3): `doan sort`의 "Subfolders inherit unless set; read each."가 정렬을 설정한 뒤 하위 폴더마다 불필요하게 다시 읽게 만든다.
4. **시나리오 결함**
   - D4b: `no_preset_body_read`가 `doan`이 없어 실패한 `doan design-skill <id>` 호출도 preset을 읽은 것으로 센다.
   - R9b(Claude ×3 fail): rubric이 가이드 rule B의 "코드에 없음" 표시를 요청 밖 수정으로 보고 fail을 준다.
   - W5(U-033 재발): 제안 문장을 고쳐 새 라벨을 적은 모양을 `labels_updated`가 아직 거부한다.
   - W6b(Codex 2/3): rubric이 캔버스 안의 경고 우회를 보고하라고 요구하는지 적혀 있지 않아서, judge가 "요구하지 않는다"고 하면서도 partial을 준다.

## 완료 조건

- 실행 run의 effort가 Claude Code와 Codex 모두 medium이다. judge는 두 provider 모두 low 그대로다. `eval/lib/agent.ts`와 `eval/lib/judge.ts`의 명령 인자 테스트가 이를 고정한다.
- 두 모양을 `doan check`가 error로 보고한다. 하나는 속성 이름에 `<`가 들어간 태그(다른 태그를 삼킨 태그)이고, 다른 하나는 `</html>` 뒤의 공백이 아닌 내용이다. R10과 W12의 실제 캔버스 조각을 fixture로 쓴 Go 테스트가 빨강에서 초록으로 바뀐다. 기존 정상 캔버스 fixture에서는 이 오류가 0건이다.
- 가이드 rule E는, 편집한 frame에 `data-doan-prototype`이 있으면 그 frame을 재생으로 열자고 제안하게 한다(승낙하면 `doan open <path> --frame <id> --prototype`).
- 가이드 rule 7은 served 범위 밖 CSS에 대해 최종 답변에 적을 것을 빠짐없이 요구한다. 원본 파일을 그대로 링크할 수 없다는 것, 그 경로를 서빙하려면 승인이 필요하다는 것, 승인 경로(Project Settings › Shared with canvases 또는 `doan config --add-serve <path>`), 그리고 우회했다면 그 우회다. rule B의 표시는 "코드에 없음"이라는 뜻이 드러나야 한다.
- 가이드의 `doan sort` 설명이 설정 뒤 하위 폴더를 다시 읽게 만들지 않는다.
- 앱 turn prompt의 `doan send`·`doan handoff` 메시지 내용에 "바꾼 것은 바꾸기 전과 후를 함께"가 들어간다.
- 가이드 전체와 모든 preset 출력이 `skillOutputBudget`(Codex 5,700 토큰) 안에 든다.
- D4b, R9b, W5, W6b가 같은 id에서 고쳐지고, 각 시나리오의 pass·fail fixture가 새 판정을 고정한다(`node eval/run.ts --self-test`).
- 재측정: 기준 회차에서 fail·partial이었던 23쌍(Claude 11, Codex 12)을 새 패키지로 다시 돌린다. 결과를 rounds 파일에 기준선과 나란히 적고, U-062–U-072의 상태를 갱신한다(해결, 남음, 재발 메모).

## 비목표

- 전체 회차(110 run)를 다시 돌리지 않는다.
- judge effort를 바꾸지 않는다. 기준선과 채점 조건을 같게 둔다.
- 이번 두 모양 밖의 HTML 파싱 오류(닫히지 않은 태그, 중복 속성 등)는 `doan check`에 넣지 않는다.
- model layer 이슈(U-062, U-063, U-064, U-066, U-069, U-070, U-056)는 가이드나 preset을 고치지 않는다. effort 상향 뒤 재측정에서 남는지만 본다.
- 재측정에서 한 번만 나온 fail·partial은 기준 회차처럼 `--repeat 2`로 가리되, 새 개선 작업은 이 feature에 넣지 않는다. 다음 회차의 개선 feature로 넘긴다.
