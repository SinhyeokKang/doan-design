# handoff·send를 앱 control 도구로 통일 — tasks

선행 조건: `control-eval` 병합. 순서: baseline → 순수 함수 → 앱 진입점(I/O) → 프롬프트 → 버블 UI → eval → 제거 → 실제 확인 → 문서. `---`는 commit 경계다.
`/orchestrate`로 나눌 때: T2–T6(앱 main)과 T7–T8(초안·버블)은 병렬로 진행할 수 있다. T9(eval)는 T6 뒤에 온다. T10(제거)은 T9 뒤에 온다.

## T0. baseline 측정

- 바꾸기 전 develop에서 Claude Code와 Codex(가장 가벼운 모델, control-eval의 eval 전용 프로필)로 새 canvas handoff, 기존 canvas handoff, send를 각각 한 번씩 돌린다. 모드별(Default, Plan, 전체 허용) 승인 카드 수와 문구를 기록한다.
- 검증: `.scratch/runtime-test/handoff-control-baseline/`에 provider × 흐름 × 모드별 카드 수 기록

---

## T1. 순수 함수: 도구 인자 → 형태, 거부 결과, 빈 메시지

- 검증: `npm --prefix app test` (새 테스트 red → green)

## T2. 순수 함수: 첨부 수명, 안내 문자열, Missed 조건

- `handoffGuidanceFor`의 control 여부 × 단계 × 대화 종류, Missed 판정의 control 조건, 첨부 dispose 규칙.
- 검증: `npm --prefix app test`

---

## T3. service: canvas 형태를 handoff·send 경로로 연결

- caller 진입의 `takeRequest`, `HandoffRequest` content, `startHandoff`·`deliverSend`의 content 전달.
- 회귀 테스트: 기존 `service.handoff.test.ts`와 socket 진입 테스트(`runtime.handoff.test.ts`, `runtime.send.test.ts`)의 케이스를 control 진입으로 다시 고정한다.
  - 거부 코드 전부, settle 판정과 늦게 목록에 오르는 canvas, 카드 문구, 화면 이동·토스트
  - Queue 순서와 mixed queue, Missed, rename 거부, Stop이 pending 요청을 취소하는 경우
  - 삭제된 대상, 실행 중·쉬는 중·빈 canvas로의 send, 같은 턴의 두 요청 경합(`already_requested`)
  - 막힌 project, 첫 줄 제목, report turn 거부
  - `HELD_END_MS` 중 호출, 턴이 바뀐 뒤 호출(`caller_expired`, 카드 없음), failedPersistence 정리
- 검증: `npm --prefix app test`, `npm --prefix app run typecheck`

## T4. 도구 schema와 설명

- `controlTools.ts` 두 도구: `canvas.path`(id 없음)와 `conversationId` 중 하나, anchor·첨부, 설명(경로 출처, 결과를 기다리지 말 것, 거부 코드의 뜻). 설명은 `clarify` preset을 읽고 쓴다.
- 검증: `npm --prefix app test`, `npm --prefix app run lint`

## T5. Codex 규칙 제거와 기존 프로필 정리

- `CODEX_HANDOFF_RULE`, 프로필 준비 때 남은 `rules/doan-handoff.rules` 삭제. `providers.test.ts`, `fence.test.ts` 갱신.
- 검증: `npm --prefix app test`

---

## T6. 턴 프롬프트

- `HANDOFF_GUIDANCE`·`RECEIVED_GUIDANCE`를 도구 이름 안내로 바꾸고, control이 없는 runner에는 넣지 않는다.
- 같은 commit에 eval의 R8d·R9b·R13을 새 id(R8e, R9c, R13b)로 복사해 바뀐 프롬프트와 맞추고, `noHandoff` 체크를 뺀다. `prompt.test.ts`가 앱의 `turnPrompt`와 비교하므로 따로 두면 eval 테스트가 깨진다. 옛 디렉터리는 T9에서 지운다.
- 검증: `npm --prefix app test`, `node --test 'eval/**/*.test.ts'`

---

## T7. `/design-draft`: 받은 버블의 anchor·첨부

- `.doan/canvases/00-upcoming/received-message-attachments.html`에 받은 handoff·send 버블의 anchor chip과 첨부 표시를 그리고, 사용자가 앱에서 확인한다.
- 검증: `doan check` 0 errors, 사용자 확인

## T8. 버블 구현

- renderer의 받은 handoff·send 버블이 초안대로 anchor와 첨부를 보여 준다. `/design-sync`로 맞춘다.
- 검증: `npm --prefix app test` (DOM 테스트), `/design-sync` 측정 일치

---

## T9. eval 정리

- R10, R11, R14–R17의 판단을 `eval/control/scenarios/`로 옮긴다(control-eval 형식). 그 뒤 `/agent-eval`의 R8d, R9b, R10, R11, R13–R17 디렉터리를 지운다. 기록 행은 rounds 파일에 남는다.
- `socket.ts`의 v5·v8 fake, `workspace.ts`의 `DOAN_HANDOFF`, `scenario.ts`의 `handoff` 설정과 v5 경로 패턴, `handoff.ts`·`types.ts`·`context.ts`·`agent.ts`·`codex-rule.ts`의 handoff·send 부분과 그 테스트(`handoff.test.ts`, `handoff-canvases.test.ts`, `scenario.test.ts`, `socket-app.test.ts`)를 정리한다.
- 검증: `node --test 'eval/**/*.test.ts'`, `node eval/run.ts --self-test` → `self-test PASS`, control-eval self-test PASS

---

## T10. CLI·socket 제거

- `doan handoff`·`doan send`, `messageCommand`, `run.go`의 `DOAN_HANDOFF`, help, app-socket v5·v8 스키마·fixture·TS/Go 등록, `answerLine` v5·v8 분기와 메시지 표, `openRunner`의 키 발급, RESERVED의 `DOAN_HANDOFF`, `not_canvas_conversation`을 지운다.
- Go 테스트 helper(`testHandoffKey`, `runHandoff`)를 쓰는 테스트를 고치고, `LINE_LIMIT`↔`socketLineLimit` pin과 `HANDOFF_TEXT_LIMIT` pin을 옮긴다.
- runtime 테스트를 추가한다: v5·v8 줄에 v1 `bad_request`로 답하고 아무 대화도 시작하지 않는다.
- 검증:
  - `go test ./...`, `go vet ./...`, `npm --prefix app test`
  - `rg -n 'DOAN_HANDOFF|app-socket[.-]v[58]\b|"v[58]"|doan handoff|doan send|doan-handoff|not_canvas_conversation' app/src cli schema eval` → 0
  - `ls schema schema/fixtures | rg 'v[58]'` → 0

---

## T11. 실제 에이전트 평가

- `npm --prefix app run package`로 패키징한다. `/agent-eval`은 R8e, R9c, R13b를 Claude Code와 Codex로 돌린다(새 baseline). control-eval은 옮긴 handoff·send 시나리오를 돌린다.
- 검증: 두 회차 기록이 `docs/usability-eval/rounds-<YYYY-MM>.md`에 있다.

## T12. 실제 앱 확인

- `/runtime-test`: Claude Code와 Codex의 실제 앱 대화(가장 가벼운 모델, eval 전용 프로필)로 다음을 확인한다.
  - 새 canvas handoff, 기존 canvas handoff, send(anchor·첨부 포함)
  - Default·Plan·전체 허용 모드의 카드 수를 T0 baseline과 비교한다.
  - connector가 여러 개인 프로필에서도 도구를 찾는지 확인한다.
- 검증: provider별 세 흐름에서 받는 쪽 대화가 시작되어 응답한다. 카드 수와 문구가 기록되었다. real-state PASS다.

## T13. 최종 게이트

- 검증: `node .agents/skills/verify/scripts/verify.mjs --eval` PASS

---

## T14. 문서 승격과 정리

- design.md 'Decision 영향'의 PRODUCT, ARCHITECTURE, BACKLOG, USABILITY-EVAL 항목을 현재 규칙으로 고친다(영어). README 146–147행은 develop에서 고치고 `/publish` 대상으로 적는다.
- 구현한 초안을 `.doan/canvases/04-conversation/`으로 옮기고 `doan ls`, `doan check`로 확인한다.
- `docs/features/handoff-send-control-tools/`를 지운다.
- 검증: `rg -n 'doan handoff|doan send|DOAN_HANDOFF|app-socket v[58]|doan-handoff' docs README.md` → postmortem, rounds 기록과 남은 features 문서만 나온다.
