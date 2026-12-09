# 컴포저 Stop으로 턴 중단 통일 — tasks

선행 조건: `/design-draft`로 `.doan/canvases/00-upcoming/composer-stop.html`을 그리고 사용자가 앱에서 확인한 뒤 시작한다. Stopping 문장과 대기 메시지 툴팁 문구는 그 드래프트에서 정한다.

포맷 변경이 없어 스키마 단계는 없다. 순서는 순수 함수 → 호스트·UI → 실제 앱 → 문서다.

## 1. 슬롯 규칙 (순수 함수)

- [ ] `composerAction`에 `background` 입력을 더한다.
  - 백그라운드이고 보낼 내용이 없으면 `stop`(대기 행이 있어도, limited여도).
  - 보낼 내용이 있으면 지금 결과(idle → send, limited → queue, holding → queue).
  - waiting이면 내용과 상관없이 `stop`.
  - `ComposerTurn`은 바꾸지 않는다(`useProjectSkills`의 `ended`가 영향을 받지 않게).
  - 확인: `npm --prefix app test -- composerRules` 통과
- [ ] `slotStop`(새 함수): 대상(`{ background: turnId }` 또는 턴), Stopping(이 창의 누름은 대화 id + turnId로 묶고, main의 `stopping`과 합치며, main의 stopping이 풀리면 이 창의 누름도 푼다), 이름·툴팁(대기 메시지 문구 포함).
  - 확인: `npm --prefix app test -- composerRules` 통과
- [ ] `backgroundText`가 Stopping 문장을 고르고, `backgroundLine`에서 `stopping` 입력을 지운다.
  - 확인: `npm --prefix app test -- turnStatus` 통과
- [ ] 타입 확인
  - 확인: `npm --prefix app run typecheck` 통과

— 커밋 경계 —

## 2. 쓰레드에서 컴포저로 옮기기 (호스트·UI, 한 커밋)

Stop이 두 개이거나 백그라운드 Stop이 없는 중간 상태가 생기지 않도록, 컴포저에 Stop을 더하는 일과 쓰레드에서 빼는 일을 한 커밋에 넣는다.

- [ ] `SendButton`: Stop의 `aria-disabled`(포커스를 유지하는 비활성), 스피너, 백그라운드 이름·툴팁·설명 prop.
  - 확인: `npm --prefix app test -- DockedComposer` 통과
- [ ] `DockedComposer`: 백그라운드 정보와 `onStopBackground(turnId)`를 받고, Stopping 상태와 실패를 처리한다. 백그라운드 Stop은 `focus({kind:"stopped"})`를 건너뛴다. Stop에서 비활성 Send로 바뀔 때의 포커스 복구가 백그라운드 경우에도 걸리고 `useActivationFocus`로 다시 시도한다. 테스트할 것:
  - 재생 중 칩 + 빈 필드 + 백그라운드에서 슬롯이 Stop이다(`DockedComposer.playing.test.tsx`).
  - 누름이 줄의 `background.turnId`를 넘긴다.
  - Stopping 중 보고 턴이 열리면 턴 Stop으로 바뀐다.
  - Stopping 중 글을 쓰면 Send가 된다.
  - 다음 메시지 제안 placeholder가 있어도 슬롯이 Stop이다.
  - 요청 대기 중 글이 있어도 Stop이다.
  - 확인: `npm --prefix app test -- DockedComposer` 통과
- [ ] `ConversationThread`: `.bg-stop`, `stopLine`, `stoppingTurn`, `mainWasStopping`, `lineFocused`, `onStopBackground` prop, `onStop` prop, `stop(requestId)`를 지운다. 줄 문장은 호스트가 넘긴 Stopping 여부로 바뀐다. sr-only 상태 안내는 유지한다.
  - 확인: `npm --prefix app test -- ConversationThread` 통과 (`ConversationThread.background.test.tsx` 갱신)
- [ ] `AnswerPopover`: 권한 요청·질문 버튼 줄에서 Stop과 `onStop` prop을 지우고, 전송 중 잠금 규칙에서 Stop 예외를 지운다.
  - 확인: `npm --prefix app test -- AnswerPopover` 통과
- [ ] `CanvasConversationPanel`, `ProjectOverview`: `onStop`·`onStopBackground`를 컴포저로 옮기고 쓰레드에는 Stopping 여부만 넘긴다. 다른 창에서 누른 Stop이 send가 들어가는 중에 처리되는지 테스트한다. main은 바꾸지 않는다.
  - 확인: `npm --prefix app test -- CanvasConversationPanel ProjectOverview PrototypeConversation` 통과
- [ ] CSS 정리(`.bg-stop`, 줄 grid, `.ap-actions` 그룹)와 정적 검사
  - 확인: `npm --prefix app run lint`, `npm --prefix app run typecheck` 통과

— 커밋 경계 —

## 3. 실제 앱 확인

- [ ] `/runtime-test`: 캔버스 패널, Overview, 프로토타입 창에서 확인한다. 실제 Claude Code 호출은 가장 가벼운 모델과 가장 낮은 effort로 한다.
  - 권한 요청·질문 팝오버 중의 컴포저 Stop(필드에 글이 있을 때 포함)
  - 백그라운드 작업 줄 + 슬롯 Stop, Stopping(줄 문장), 실패
  - 글을 쓰면 나오는 Send, 대기 메시지가 있을 때의 툴팁과 전송
  - 다음 메시지 제안과 Stop이 함께 보일 때
  - 재시작 뒤 줄이 사라지고 슬롯이 Send인지
  - 확인: 스크린샷과 probe 결과를 `/runtime-test` 보고에 남긴다
- [ ] `/design-sync`: 드래프트와 측정값을 비교하고, `docs/design/conversation.md`의 'Answer popover', 'Background work line', 'Task rows' 표를 갱신한다.
  - 확인: `/design-sync` 보고

— 커밋 경계 —

## 4. 문서 승격과 정리

- [ ] `docs/PRODUCT.md` §5를 현재 규칙으로 고친다(design.md '결정 영향'의 목록). 근거는 커밋 메시지에 적는다.
  - item 1: 슬롯 규칙과 Keyboard 경로
  - item 3 'Answer popover'
  - 'Background work line'
  - 'Task rows'
  - 확인: `grep -nE "line's Stop|Stop background work|Stop works|Stop staying live|except Stop|Stop and Skip all|only ones" docs/PRODUCT.md`에 남은 문장이 새 규칙과 맞는다
- [ ] `docs/ARCHITECTURE.md`의 'Background process groups', 'Sends while the input is open', 'Not running elsewhere'를 새 규칙으로 고친다.
  - 확인: `grep -n "line's Stop" docs/ARCHITECTURE.md`가 비어 있다
- [ ] `docs/BACKLOG.md`에 Antigravity `reply` 질문의 슬롯 Stop이 아무 일도 하지 않는 결함을 올린다.
  - 확인: `grep -n "reply" docs/BACKLOG.md`에 항목이 있다
- [ ] 드래프트 `.doan/canvases/00-upcoming/composer-stop.html`을 `.doan/canvases/04-conversation/`로 옮기고 경로 참조를 갱신한다. 캔버스·프레임 ID는 유지한다.
  - 확인: `doan ls`, `doan check` 통과
- [ ] `docs/features/composer-stop/` 삭제.
  - 확인: `node .agents/skills/verify/scripts/verify.mjs` 통과
