# 스레드 메시지 액션 바 — Tasks

> 각 태스크는 `/deliver`의 커밋 경계 기준이다. 순수 함수 → 호스트(I/O·상태) → UI/CSS → 검증·문서 승격 순서로 진행한다.

## Task 1. 복사·인용 순수 함수 (`/tdd` → 구현)
- `app/src/renderer/threadCopy.ts`와 `app/src/renderer/threadCopy.test.ts` 작성:
  - `formatAgentCopyText` (`doan:` 칩 링크 치환, 코드 블록/인라인 코드 보호, 마크다운 유지)
  - `formatUserCopyText` (칩 이름 치환, 리스트 마커·들여쓰기·빈 줄 유지, 첨부 전용 빈 메시지 `null`)
  - `formatQuoteText` (멀티라인·빈 줄 `> ` 인용 변환 및 끝 `\n\n`)
  - `appendQuoteToDraft` (빈 draft / 기존 텍스트 / 기존 칩·첨부·프리셋 보존)
- **검증**: `npm --prefix app test -- threadCopy` 통과.
- **커밋 경계**: `feat(thread): add pure copy and quote formatters`

## Task 2. `ConversationThread` 메시지 액션 바 UI 및 상호작용
- `app/src/renderer/ConversationThread.tsx`에 `AgentMessage`·`UserMessage` 하단 액션 바 추가:
  - 스트리밍·reveal 중 및 `sending` 중 비노출, 첨부 전용 빈 `user` 버블 비노출.
  - `Copy` 클릭 시 `onCopy(text, kind)` 호출, 성공 시 1.5초 `Check` 아이콘 피드백(타이머 정리), 실패 시 메시지별 인라인 오류(`Couldn’t copy the message. Select it and copy it yourself.`) 표시 및 이후 성공 시 해제.
  - `Quote` 클릭 시 `onQuote(formattedQuote)` 호출, `quoteDisabled`일 때 `aria-disabled="true"` 및 사유 툴팁/`aria-describedby` 표시.
  - `onMouseDown` `preventDefault`로 포인터 Copy 시 포커스·IME 보존, 마크다운 리마운트 없음, `ConversationThread.memo.test.tsx` 메모이제이션 유지.
- `app/src/renderer/styles.css`에 액션 바 스타일 추가(레이아웃 시프트 없는 호버/`focus-within` 표시, `aria-disabled` ink 보존, high-contrast/forced-colors 확인).
- 단위·DOM 테스트 추가 (`ConversationThread.copy.test.tsx`, `ConversationThread.interaction.test.tsx`, `ConversationThread.memo.test.tsx`).
- **검증**: `npm --prefix app test -- ConversationThread` 통과.
- **커밋 경계**: `feat(thread): add hover copy and quote actions on thread messages`

## Task 3. 호스트 연결 (`CanvasConversationPanel`, `ProjectOverview`)
- `CanvasConversationPanel.tsx`와 `ProjectOverview.tsx`에서:
  - `onCopy` 대상(`"code" | "message"`)에 따라 토스트 문구(`"Copied code"` / `"Copied"`) 분기.
  - `onQuote` 핸들러로 `appendQuoteToDraft`를 통해 현재 대화 draft 갱신 및 컴포저 끝 포커스 이동.
  - 컴포저 잠금 상태와 사유를 `quoteDisabled` / `quoteDisabledReason`으로 전달.
- 호스트 상호작용 테스트 추가 (`CanvasConversationPanel.test.tsx`, `ProjectOverview.test.tsx`).
- **검증**: `npm --prefix app test -- CanvasConversationPanel ProjectOverview` 통과.
- **커밋 경계**: `feat(conversation): wire message copy toast and quote-to-composer in hosts`

## Task 4. 디자인 확인 및 실앱 검증 (`/design-draft` → `/design-sync` → `/runtime-test` → `/verify`)
- UI 변경이므로 구현 전 `.doan/canvases/` 드래프트 확인(`/design-draft`), 구현 후 computed style 측정(`/design-sync`) 및 격리 실앱 프로브(`/runtime-test`)로 호버 노출·레이아웃 시프트 없음·복사·인용 포커스·잠긴 컴포저 Quote 비활성화를 확인한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 격리 실앱 프로브 통과.

## Task 5. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md` (§5 'Text edit menu (app-wide)'의 `"There are no extra Copy buttons for them."` 예외 갱신 및 스레드 메시지 Copy·Quote 규칙 반영), `docs/ARCHITECTURE.md` (해당 시), `docs/design/canvas-conversation.md` (측정값 기록)을 영어 현재 규칙으로 업데이트한다.
- `docs/features/thread-message-actions/` 디렉터리를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 `git status`로 삭제·갱신 확인.
- **커밋 경계**: `docs: promote thread-message-actions and remove feature docs`
