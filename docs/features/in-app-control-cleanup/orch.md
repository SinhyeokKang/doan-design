# orchestrate: in-app-control-cleanup

- 계획: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md) 1~4단계 전부
- 시작 해시: `cdf84b8b0` (origin/develop)
- 통합 브랜치: `feat/in-app-control-cleanup` (lead가 만듦), PR 하나로 develop에 낸다
- 단계는 순서대로 의존한다(1 → 2 → 3 → 4). tasks.md의 "단계마다 PR"은 `/deliver bypass` 기준이므로 여기서는 한 PR 안의 배치로 바꾸고, 각 단계의 문서 커밋은 그 단계 배치에 둔다.

## 결정 기록

- 모델 계열: Claude만 쓴다 — conductor 판단(이 세션에 계열 교차 지시 없음, AGENTS 'Runtime differences').
- 1단계 PoC(task 1)의 (1)~(4) 중 하나라도 성립하지 않으면 worker가 멈추고 conductor가 사용자에게 묻는다 — tasks.md.
- 1단계를 main(S1A)과 renderer(S1B)로 나눠 병렬로 돌린다 — conductor 판단(파일 소유가 겹치지 않음). 중단 표시는 S1A의 `by` 형식이 통합된 뒤 S1B의 후속 Task로 보낸다.
- 4단계(task 21)는 문서 승격만이라 conductor가 직접 한다 — orchestrate §5.
- 에이전트가 자기 대화의 턴을 멈추면 `by`에 자기 대화 ID를 그대로 두고, thread·strip은 '스스로 멈춤' 문구를 따로 보인다 — 사용자 결정(S1A 리뷰 🟡1).
- task 10의 실제 sign-in은 main checkout의 `.scratch/provider-profile/userData`(실제 HOME)를 재사용하고, 만료됐으면 사용자가 브라우저에서 승인한다 — 사용자 결정.
- 에이전트가 멈춘 턴에서도 Stop이 focus를 쥔 채 사라지면 Dismiss로 넘긴다; 다른 대화의 에이전트 문구는 "An agent in another conversation stopped this turn."(제목 없음) — 사용자 결정(S1B 표시 리뷰 🟡1·🟡2). design.md '표시' 줄을 고쳤다.
- task 10: Doan 커넥터는 https+OAuth만 Connect되므로 stdio 더미는 보관 프로필 설정에 직접 등록하고(바이트 단위 복원), 3번 항목은 턴 중 https 더미 Remove로 같은 커넥터 세대 증가를 일으켜 확인한다 — conductor 판단(계획과 코드의 차이, 같은 reload 경로). 확인 중 설치된 Doan.app 종료 — 사용자 허용.
- 가이드 실제 여유는 2 tokens(번들 경로 JSON 기준)라 새 절은 묶음 이름 길이로 두고, rubric이 가리키지 않는 줄의 문구를 뜻을 바꾸지 않고 줄여 자리를 만든다. `skillOutputBudget`은 그대로 — conductor 판단(spec의 가이드 절 요구와 예산 테스트를 함께 지키는 유일한 길, eval로 확인).
- 그래도 96 tokens가 넘어, rubric·Conventions·Agent rules 밖의 테스트 고정 문장도 뜻을 바꾸지 않고 줄이고 같은 커밋에서 고정 문자열을 갱신한다 — 사용자 결정.
- 그래도 약 19 tokens가 모자라 가이드에서 옛 `doan/`·`design/` 디렉터리 문장을 뺀다. 'Globs match `error.code`.'는 남긴다 — 사용자 결정.
- `doan_open_settings`·`doan_open_project_settings`·`doan_connector_action`도 '사람이 요청했을 때만' 묶음에 넣는다 — 사용자 결정(S3 리뷰 🟡2).
- 사전 질문 없음: 열린 결정은 spec '사용자 결정'과 feature-review 두 번이 이미 답했다.

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort와 이유 | 검증 게이트 | 상태 |
|---|---|---|---|---|---|---|
| S1A | tasks 1~6, 8(프롬프트 `CONTROL_GUIDANCE` 제거와 그 테스트), 9, 11 | `app/src/main/**`, `app/src/formats/**`, `app/src/preload/**`, `app/package.json`·lock, `docs/PRODUCT.md`·`docs/ARCHITECTURE.md`(1단계 줄), design.md 'PoC 의존' | 없음 | Opus `medium` — 자격 증명 수명·턴 판정은 보안·동시성 판단이 크다 | 각 task 검증, `verify.mjs --eval` | 통합 완료(`0176b676a`~`4c82b3538`, 수정 `ca24fbd80`~`23ae00702`). 리뷰 🔴0·🟡1 |
| S1B | task 7·8의 renderer 부분: Edit and resend 복원(즉시), 중단 표시(`by`, 후속) | `app/src/renderer/**`(main·formats·preload 제외) | 중단 표시만 S1A 구현 커밋 B 통합 뒤 | Sonnet `high` — `d7fa924a7` 동작으로 되돌리는 범위가 정해져 있다 | `npm --prefix app test`·typecheck·lint | Edit and resend 통합(`14a3b12d0`~`7814e08e9`, 리뷰 1라운드 🔴0·🟡3 수정), 중단 표시 통합(`dfda94b63`까지, 리뷰 🔴0·🟡2 수정) |
| S1-RT | task 10 격리 앱 확인, 결과로 design.md '한계' 갱신 | `.scratch/`, design.md '한계' | S1A·S1B 통합 | Opus `medium` — 실제 provider·real-state 판단 | real-state 전후 비교, 항목별 증거 | 1~8 통과(3은 Codex에서 Remove로, Claude는 해당 없음), real-state 통과(probe의 `doan check` 기록을 검증 뒤 되돌림). `8e9afe7f9` |
| S2 | tasks 12~15 | `app/src/**`, `cli/internal/cli/skill.md`(도구 이름만), 문서 2단계 줄 | 1단계 통합 | Sonnet `high` — 정해진 11개 도구와 고아 제거, 단계 수가 많다 | `verify.mjs`, `rg` 0건, 격리 앱 66개 | 통합(`1bf125866`까지 + 메모 수정). 리뷰 🔴0·🟡0·⚪4(3건 반영). 격리 앱 Codex·Claude 66개, real-state 통과 |
| S3 | tasks 16~20 | `cli/**`, `eval/scenarios/W21b`, `docs/usability-eval/rounds-2026-12.md`, 문서 3단계 줄 | 2단계 통합 | Opus `medium` — 가이드 크기 예산 안의 문구와 eval 판정 | `go test ./...`, `verify.mjs --eval`, `/agent-eval` | 진행 중 |
| S4 | task 21 | `docs/**`, 이 디렉터리 삭제 | 3단계 통합 | conductor | `verify.mjs`, `test ! -d` | 대기 |

리뷰: 배치마다 독립 리뷰 worker(`/code-review`, 보고만). S1A·S3은 Opus `medium`, S1B·S2는 Sonnet `high`.

## 겹침과 순서

- S1A와 S1B는 디렉터리가 나뉘어 병렬. preload·formats는 S1A 소유다. S1B가 필요하면 conductor를 거쳐 S1A에 요청한다.
- S1-RT, S2, S3, S4는 앞 단계 통합 뒤 순서대로.
- tasks.md 체크 항목 1~21은 모두 위 표의 한 배치에 속한다(7·8은 S1A·S1B로 나눔).

## 통합 검증

- 1단계 통합 HEAD(`8e9afe7f9`): `verify.mjs --eval` PASS(13단계, self-test PASS 62 scenarios). 설치된 Doan.app을 끈 상태에서 돌렸다.
- 정리: S1A·S1B worktree와 브랜치 삭제. `iacc-s1rt`는 S2가 probe 스크립트를 복사할 때까지 남긴다. handoff·리뷰·probe 증거는 이 checkout의 `.scratch/iacc/`에 복사했다.

## 리뷰 기록

- S1B 리뷰(Sonnet `high`): 🔴0 🟡3 — 승인 대기 중 입력이 덮임, postmortem Prevention 모순, handoff의 취소 서술. 1라운드에서 모두 고침(22010 통과, typecheck·lint 통과).
- S1A 리뷰(Opus `medium`): 🔴0 🟡1(자기 중단의 `by`, 사용자 결정) ⚪6. PoC는 가짜 모델 API로 진짜 Codex app-server·Claude Code를 돌렸다(sign-in 만료). verify `--eval`은 self-test PASS 뒤 real-state guard(실제 Doan.app 사용 중)로 실패 — 통합 시점에 다시 돌린다.
- S1-RT 때 design.md '한계'에 더할 줄: held end 창(`HELD_END_MS`) 동안 끝난 턴의 control 호출이 승인된다(#525 이전부터).
- S1-RT 때 design.md '한계'에 더할 줄: 새 사람 메시지나 턴 경계가 생기면 Edit and resend 복원이 표시 없이 `changed`로 끝난다(사용량 한도 재큐로 같은 요청이 두 번 나가는 것을 막는 가드).

## 4단계 BACKLOG 후보 (S1-RT 관찰)

- Codex 0.173은 커넥터 Remove 뒤 `config/mcpServer/reload`를 매번 거절한다(`invalid transport`). runner는 reload를 다음 턴마다 다시 보내고 턴은 실패하지 않는다.
- Claude의 control 도구 승인 카드가 내부 서버 이름 `__doan_control`을 보인다(Codex 활동 줄은 "Doan").
- 새 Codex runner의 첫 턴이 control 서버 준비 전에 시작되면 그 턴에는 Doan 도구가 없다(설계가 받아들인 결과).
