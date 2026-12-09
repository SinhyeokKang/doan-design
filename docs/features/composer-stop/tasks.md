# 컴포저 Stop으로 턴 중단 통일 — tasks

포맷 변경이 없어 스키마 단계는 없다. 순서는 순수 함수 → 호스트 → UI → 문서다.

## 1. 슬롯 규칙 (순수 함수)

- [ ] `composerTurn`이 끝난 턴 뒤의 `summary.background`를 백그라운드 상태로 돌려준다. 보고 턴이나 사람 턴이 돌면 running이 우선한다.
  - 확인: `npm --prefix app test -- dockedRules` 통과
- [ ] `composerAction`: 백그라운드 상태에서 보낼 내용이 없으면 `stop`, 있으면 `send`, 대기 행이 있어도 보낼 내용이 없으면 `stop`이다. 프로토타입 창처럼 호스트가 칩을 붙인 빈 필드도 `stop`이다(POSTMORTEM 2026-11-14).
  - 확인: `npm --prefix app test -- composerRules` 통과
- [ ] 슬롯 Stop 대상·표시 결정 함수: 백그라운드 작업이 있으면 `interrupt(id, background.turnId)`(holding + 대기 행 포함), 없으면 턴 Stop. 일반 Stop과 백그라운드 Stop, 이 창의 누름과 main의 `stopping`을 합친 Stopping, main의 stopping이 풀리면 이 창의 누름도 푸는 규칙.
  - 확인: `npm --prefix app test -- composerRules turnStatus` 통과

— 커밋 경계 —

## 2. 컴포저가 백그라운드 작업을 멈춘다 (호스트·UI)

- [ ] `DockedComposer`/`SendButton`: 백그라운드 Stop의 이름·툴팁("Stop background work"/"Stopping background work"), 스피너, `aria-disabled`, 누를 때 `onStopBackground(turnId)`, 실패 토스트. Stop→비활성 Send 포커스 복구가 백그라운드 경우에도 걸린다.
  - 확인: `npm --prefix app test -- DockedComposer` 통과
- [ ] `CanvasConversationPanel`, `ProjectOverview`가 백그라운드 정보와 `onStopBackground`를 컴포저로 넘긴다. main은 바꾸지 않는다.
  - 확인: `npm --prefix app test -- CanvasConversationPanel ProjectOverview` 통과

— 커밋 경계 —

## 3. 쓰레드에서 Stop 제거 (UI)

- [ ] `ConversationThread`: `.bg-stop`, `stopLine`, `stoppingTurn`, 줄 포커스 복구 제거. 줄의 문장, 작업 표시, sr-only 상태 안내는 유지한다.
  - 확인: `npm --prefix app test -- ConversationThread` 통과 (`ConversationThread.background.test.tsx` 갱신)
- [ ] `AnswerPopover`: 권한 요청·질문 버튼 줄에서 Stop을 빼고 `onStop` prop도 뺀다. 전송 중 잠금 규칙에서 Stop 예외를 지운다.
  - 확인: `npm --prefix app test -- AnswerPopover` 통과
- [ ] CSS 정리(`.bg-stop`, 줄 grid, `.ap-actions` 그룹)와 `npm --prefix app run lint`, `npm --prefix app run typecheck`.
  - 확인: 두 명령 통과

— 커밋 경계 —

## 4. 실제 앱 확인

- [ ] `/runtime-test`: 캔버스 패널, Overview, 프로토타입 창에서 권한 요청과 질문 팝오버 중 컴포저 Stop, 백그라운드 작업 줄 + 슬롯 Stop/Stopping/실패, 텍스트를 입력하면 Send, 대기 메시지가 있을 때를 확인한다. 실제 Claude Code 호출은 가장 가벼운 모델과 가장 낮은 effort로 한다.
  - 확인: 스크린샷과 probe 결과를 `/runtime-test` 보고에 남긴다
- [ ] `/design-sync`: 드래프트와 측정값을 비교하고 `docs/design/conversation.md`의 'Answer popover', 'Background work line', 'Task rows' 표를 갱신한다.
  - 확인: `/design-sync` 보고

— 커밋 경계 —

## 5. 문서 승격과 정리

- [ ] `docs/PRODUCT.md` §5를 현재 규칙으로 고친다. item 1 슬롯 규칙, item 3 'Answer popover'의 버튼 줄과 전송 중 문장, 'Background work line'의 Stop·접근성·포커스, 'Task rows'의 "only ones" 문장("작업별 Stop은 없고, 컴포저 Stop만 있다"로). 쓰레드 Stop을 설명하는 `docs/ARCHITECTURE.md` 문장이 있으면 함께 고친다(근거는 커밋 메시지에).
  - 확인: `grep -n "Stop background work\|line's Stop" docs/PRODUCT.md docs/ARCHITECTURE.md`에 남은 문장이 새 규칙과 맞는다
- [ ] 드래프트 `.doan/canvases/00-upcoming/composer-stop.html`을 `.doan/canvases/04-conversation/`로 옮기고 경로 참조를 갱신한다. 캔버스·프레임 ID는 유지한다.
  - 확인: `doan ls`, `doan check` 통과
- [ ] `docs/features/composer-stop/` 삭제.
  - 확인: `node .agents/skills/verify/scripts/verify.mjs` 통과
