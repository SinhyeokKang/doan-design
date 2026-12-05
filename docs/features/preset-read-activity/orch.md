# preset-read-activity — orch

- 원천: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 시작 hash: `87f46ee6f` (origin/develop과 같다)
- 통합 브랜치: `feat/preset-read-activity` (lead가 만들었다). 워커는 `--worktree new-child --base-branch feat/preset-read-activity`
- 모델 경계: Claude Code conductor → Claude 워커만. 교차 없음

## 결정 기록

- T1 완료: 사용자가 초안을 확정했다(design.md '초안 확인'). T2부터 시작한다.
- 배치 분할: main(M)과 renderer(R) 두 배치로 나누고 직렬로 둔다 — conductor 판단. 근거: renderer가 `app/src/main/conversation/types.ts`의 새 `ActivityAction` 값과 `preset` 필드를 import하므로(`overviewRun.ts` 등) 병렬이면 types.ts를 두 배치가 고친다.
- T2(순수 함수)는 파일 위치로 나눈다: `commandAction`·id 검증은 M, 말·아이콘 고르기·`collapsedSummary`는 R — conductor 판단.
- T5(`/runtime-test`·`/design-sync`)는 R 워커의 후속 Task다. design-sync는 구현 CSS를 고치므로 conductor가 하지 않는다 — conductor 판단(orchestrate '배치 코드는 conductor가 고치지 않는다').
- T5 실제 provider 확인은 control-eval eval 전용 프로필(`/Users/sinhyeok/code/doan-design/.scratch/control-eval/`)이 있으므로 그것을 쓴다. Keychain 프롬프트에는 입력하지 않고 멈춰 보고한다 — 사용자 지시.
- M 차이 수용: 메모는 `designSkills.ts`의 모듈 singleton, renderer `ACTION_WORDS`는 `Partial`로 두어 말이 없는 action은 "Ran a command" — 리뷰 결과에 따라 다시 본다.
- M 리뷰를 R과 병렬로 돌린다. M의 수정은 `app/src/main/**`만 고치므로 R과 겹치지 않는다 — conductor 판단.
- M 리뷰(`.scratch/review-M.md`, 워커 worktree `pra-review-m`): 🔴 0, 🟡 3. 🟡1(prepare가 메모 채우기를 기다림)은 리뷰가 사용자 결정으로 올렸지만 conductor가 정했다: prepare에서 채우기는 유지하되(U2, T5가 앱 시작 직후 첫 턴을 확인) 대기를 2000 ms 상한으로 묶는다. 근거: 제품 동작은 U2 그대로이고 상한은 구현 선택이다. 🟡2(Go flag `-help`·`--h`), 🟡3(주석의 U2 인용), ⚪2(readable 테스트)와 함께 M에 수정 1회차로 보냈다(`ctx_abb40949ce5d`).
- T6 리뷰는 독립 리뷰 워커, T7 `/verify`와 T8 문서는 conductor가 한다.
- `/agent-eval` 대상 아님(tasks.md: guide·`PRESET_GUIDANCE` 불변).

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| M | T2(main: `commandAction` Doan 명령·프리셋 판정, id 검증), T3 | `app/src/main/**` (types.ts 포함), 관련 fixture·테스트 | 없음 | Opus medium (셸 문자열 판정 경계와 store 거부 규칙이 틀리면 기록 형식이 깨진다) | `npm --prefix app test`, `npm --prefix app run typecheck` | 통합 `7214f792b`·`e18598927` (test 22123 PASS, typecheck·lint PASS). 독립 리뷰 중 |
| R | T2(renderer: 말·아이콘 고르기, `collapsedSummary`), T4 | `app/src/renderer/**`, `app/src/renderer` 테스트, `checks.test.ts`·`forcedColors.test.ts` | M 통합 | Opus medium (말줄임·접기 단계와 접근 이름 규칙이 판단 위주) | `npm --prefix app test`, `typecheck`, `lint` | 진행 중 (R-T5와 한 워커 `ctx_df14727a5c08`) |
| R-T5 | T5 `/runtime-test`(Claude Code·Codex), `/design-sync`, `docs/design/conversation.md` | R과 같음 + `docs/design/conversation.md` | R 통합 | Opus medium (실제 앱 확인과 측정 판단) | 스크린샷 경로, 항목 일치, real-state PASS | 대기 |
| Rev | T6 `/code-review` | 읽기만 | M 리뷰는 M 통합 직후(`ctx_dcaf0d7a5067`), R 리뷰는 R-T5 뒤 | Opus medium | 보고서 | 대기 |
| 수정 | T6 `/refactor` | 지적이 걸린 배치 소유 워커 | Rev | 소유 워커와 같음 | 🔴 0 | 대기 |
| C | T7 `/verify`, T8 문서 승격·초안 이동·폴더 삭제 | conductor | 위 전부 | — | verify PASS, `doan check` 0 errors, rg 0 | 대기 |

## 파일 겹침과 순서

- M → R → R-T5 → Rev → 수정 → C. 모두 직렬이다.
- 다른 작업과 겹침: chain-261206-1의 handoff-send-control-tools가 `conversation/types.ts`·`ConversationThread.tsx`를 고친다. 병합 순서는 lead가 정한다.
