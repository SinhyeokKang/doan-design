# 스레드에 프리셋 읽기 표시 — tasks

순서: 초안 → 순수 함수 → main 연결 → renderer → 실제 확인 → 문서. `---`는 commit 경계다.

## T1. `/design-draft`

- `.doan/canvases/00-upcoming/preset-read-activity.html`: 활동 줄(접힘·펼침), 실행 중 턴 표시기, 끝난 단계, 카탈로그에 없는 경우("Ran a command")를 그린다. 실제 그룹 아이콘을 액센트 색으로 칠하고(컴포저 프리셋 목록의 액센트 토큰), 나머지는 shipped 스레드 스타일을 쓴다.
- 검증: `doan check` 0 errors, 독립 리뷰 통과, 사용자 확인

---

## T2. 순수 함수: `commandAction` 확장, id 검증, 말 고르기

- 검증: `npm --prefix app test` (새 테스트 red → green)

---

## T3. main: transport·acp가 `preset`을 싣고, types와 `ACTIVITY_ACTIONS`를 고친다

- 이전 빌드가 모르는 action을 이전 말로 읽는지 테스트로 고정한다.
- 검증: `npm --prefix app test`, `npm --prefix app run typecheck`

## T4. renderer: `threadItems.ts`의 말과 아이콘, 턴 표시기

- 캔버스 패널, Overview, 프로토타입 창 스레드에 같은 규칙이 적용되는지 확인한다.
- 검증: `npm --prefix app test`, `npm --prefix app run lint`

---

## T5. 실제 확인

- `/runtime-test`: Claude Code와 Codex의 실제 앱 대화(가벼운 모델)에서 프리셋을 지정한 요청을 보낸다. 활동 줄과 턴 표시기에 "Reading preset <이름>"과 "Read preset <이름>"이 나오는지 확인한다. 이어서 앱을 다시 열어 같은 말이 유지되는지 본다.
- 프로필은 control-eval의 eval 전용 프로필이 있으면 그것을 쓰고, 없으면 AGENTS.md 'Real agent sign-ins'를 따른다.
- 검증: 스크린샷과 DOM 읽기, real-state PASS

## T6. 최종 게이트

- 검증: `node .agents/skills/verify/scripts/verify.mjs` PASS

---

## T7. 문서 승격과 정리

- PRODUCT §5 item 3 'Stages'와 ARCHITECTURE §7 활동 이벤트, 'Design preset reads'를 고친다(영어).
- 초안을 `04-conversation/`으로 옮기고, `doan ls`와 `doan check`로 확인한다.
- `docs/features/preset-read-activity/`를 지운다.
- 검증: `doan check` 0 errors, `rg -n 'preset-read-activity' docs .doan` → 0
