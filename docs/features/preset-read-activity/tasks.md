# 스레드에 프리셋 읽기·Doan 명령 표시 — tasks

한 feature로 `/orchestrate`에서 진행한다(사용자 결정).

순서: 초안 → 순수 함수 → main → renderer → 실제 확인 → 리뷰 → 게이트 → 문서. `---`는 commit 경계다. guide가 바뀌지 않으므로 `/agent-eval` 대상이 아니다.

## T1. `/design-draft`

- `.doan/canvases/00-upcoming/preset-read-activity.html`에 다음 상태를 그린다.
  - 펼친 활동 줄의 끝난 단계: 가장 짧은 title과 가장 긴 title(말줄임), 그룹 5종의 아이콘
  - 다른 단계와 섞인 줄과 접힌 줄 머리의 요약(U3): 프리셋 1개, 여러 개 `+N`, 편집·테스트·명령이 섞인 줄, 상한을 넘는 줄의 `N more`, 단계 하나뿐인 줄, 좁은 폭의 말줄임, 이전 기록
  - 실행 중 턴 표시기
  - renderer 카탈로그가 없을 때의 `Read preset <id>`
  - 이전 기록의 "Ran a command"
  - Doan 명령 단계(U5 표의 말과 공통 아이콘), Doan 명령이 섞인 접힌 머리
  - 실행 중 머리(표시기 말)에서 끝난 뒤 요약으로 바뀌는 상태, MCP 시작 줄이 있는 줄, 최소 패널 폭에서 가장 긴 요약, 턴 끝 canvas 카드와 함께 있는 줄
  - 캔버스 패널 기본 폭, dark, forced colours
- 아이콘은 액센트 토큰을 쓰고, 나머지는 shipped 스레드 스타일을 따른다.
- 검증: `doan check` 0 errors, 독립 리뷰 통과, 사용자 확인

---

## T2. 순수 함수: `commandAction`, id 검증, 말·아이콘 고르기, `collapsedSummary`

- design.md '순수 함수'의 케이스를 모두 넣는다.
- 검증: `npm --prefix app test` (새 테스트 red → green)

---

## T3. main: 메모(U2), transport·acp·store, types·`ACTIVITY_ACTIONS`·`TurnStage`

- `doan-*` action을 command가 아닌 kind에 붙인 append는 거부된다.

- store 테스트
  - `action: "later", preset: "x"`는 읽기 경로를 통과하고, `readable()`이 action과 preset을 떨어뜨려 "Ran a command"로 읽힌다.
  - `action: "preset"`인데 `preset`이 없거나, `preset`만 있는 append는 거부된다.
- ACP replay 테스트를 `threadItems`와 `turnStatus`에 함께 넣는다.
- 검증: `npm --prefix app test` (red → green), `npm --prefix app run typecheck`

## T4. renderer: 말, 아이콘(액센트, forced colours, `ACTION_ICONS`), 표시기, 접힌 머리 요약, 호출처 시그니처

- 접힌 머리 요약 텍스트·접근 이름·말줄임의 view 테스트, Doan 명령 단계의 말·아이콘 view 테스트, `editLinesLabel.test.ts` 갱신

- view 테스트
  - `ConversationThread`, Overview, `PrototypeConversation.view.test.tsx`에서 카탈로그가 있으면 "Read preset Clarify copy", 카탈로그가 없거나 실패하면 `Read preset clarify`, action이 없으면 "Ran a command"가 나온다.
  - `li` 텍스트가 접근 이름이고, 아이콘은 `aria-hidden`이다.
  - 실행 중 행과 표시기가 모두 "Reading preset …"이다.
- `forcedColors.test.ts`와 `checks.test.ts`의 `violetAllowed`를 고친다.
- 검증: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`

---

## T5. 실제 확인과 `/design-sync`

- `/runtime-test`
  - 대상: Claude Code와 Codex의 실제 앱 대화. AGENTS.md 'Real agent sign-ins'를 따르고(임시 홈에 복제, 가장 가벼운 모델과 최저 effort, 끝나면 삭제), control-eval의 eval 전용 프로필이 있으면 그것을 쓴다.
  - 각 provider에서 맨 `doan design-skill <id> --json` 호출을 확인한다: 실행 중에는 "Reading preset …", 끝나면 "Read preset …"이다. `doan check`·`doan ls`·`doan work update … --note "…"`가 각자 말로 읽히는지, 접힌 줄 머리 요약이 보이는지 확인한다.
  - 재시작한 뒤 DOM에서도 같은지 확인한다.
  - 앱 시작 직후 첫 턴도 확인한다(U2).
- `/design-sync`: 초안과 실제 앱의 아이콘 색, 크기, 말을 맞추고 `docs/design/conversation.md`에 기록한다.
- 검증: 스크린샷 경로가 있고, 각 확인 항목이 일치하고, real-state가 PASS다.

## T6. `/code-review` → `/refactor`

- 검증: 🔴 0

## T7. 최종 게이트

- 검증: `node .agents/skills/verify/scripts/verify.mjs` PASS

---

## T8. 문서 승격과 정리

- design.md 'Conventions·Decision 영향'의 PRODUCT·ARCHITECTURE·DESIGN 항목을 고친다(영어).
- 초안을 `04-conversation/`으로 옮기고 `doan ls`·`doan check`로 확인한다.
- `docs/features/preset-read-activity/`를 지운다.
- 검증: `doan check` 0 errors, `rg -n 'features/preset-read-activity|00-upcoming/preset-read-activity' docs .doan` → 0
