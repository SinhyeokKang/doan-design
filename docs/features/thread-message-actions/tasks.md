# 스레드 메시지 액션 바 — Tasks

> 각 태스크는 `/deliver`의 커밋 경계 기준이다. `/design-draft` → 순수 함수 → 호스트(I/O·상태) → UI/CSS → `/design-sync`·`/runtime-test`·`/verify` → 문서 승격·삭제 순서로 진행한다.

## Task 0. UI 드래프트 작성 (`/design-draft`, 구현 전)
- `.doan/canvases/`에 스레드 메시지 액션 바 드래프트(호버 노출, `agent` Copy+Quote, `user` Copy, `Check` 피드백, 잠긴 Quote, 실패 오류, 280 px 좁은 패널 상태)를 작성하고 사용자 확인을 받는다.
- **검증**: `doan check <edited canvas path> --json` 및 `doan ls --json` 통과.
- **커밋 경계**: `docs(design): add thread-message-actions draft canvas`

## Task 1. 복사·인용 순수 함수 (`/tdd` → 구현)
- `app/src/renderer/threadCopy.ts`와 `app/src/renderer/threadCopy.test.ts` 작성:
  - `formatAgentCopyText`: 유효한 `doan:` 링크 치환(같은 캔버스 / 다른 캔버스 / 중복·누락 캔버스 ID 폴백), 파싱 실패한 `doan:` 링크 텍스트 유지, `` ``` ``·`~~~` 코드 펜스 및 다중 백틱 인라인 코드 보호, 공백 응답 `null`.
  - `formatUserCopyText`: 본문(`parts`)만 직렬화(프리셋 제목 제외), 프레임·캔버스 칩 치환, 매칭 없는/범위 밖 `{{n}}` 마커 유지, 중복 마커·중첩 리스트·들여쓰기·빈 줄 보존, 첨부 단독·프리셋 단독 빈 버블 `null`.
  - `formatQuoteText`: `\r\n` 정규화, 멀티라인·빈 줄·코드 블록·기존 `> ` 인용문 포함 `> ` 접두 및 끝 `\n\n`.
  - `appendQuoteToDraft`: 빈 `DockedDraft` / 기존 텍스트(줄바꿈 유무) / 기존 칩·첨부·프리셋·`shape` 보존 및 `normalize` 결과 검증.
- **검증**: `npm --prefix app test -- threadCopy` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(thread): add pure copy and quote formatters`

## Task 2. 호스트 연결 (`CanvasConversationPanel`, `ProjectOverview`, 프로토타입 창)
- `ConversationThreadProps`에 선택 prop `onQuote?(text: string): void`, `quoteDisabled?: boolean`, `quoteDisabledReason?: string | null` 추가 및 `onCopy(text: string, kind?: "code" | "message"): Promise<boolean>` 비파괴적 확장.
- `CanvasConversationPanel.tsx`와 `ProjectOverview.tsx`에서:
  - `onCopy`의 `kind === "message"`일 때 `"Copied"`, 그 외(기본 `"code"`)는 `"Copied code"` 토스트 출력.
  - `onQuote` 핸들러로 `appendQuoteToDraft`를 통해 현재 대화 `DockedDraft`를 갱신하고 `focusField()`로 입력창 끝으로 포커스 이동.
  - `CanvasConversationPanel`(프로토타입 창 공유)에서 `locked` 상태와 `unavailable` 사유를 `quoteDisabled` / `quoteDisabledReason`으로 전달.
- 호스트 테스트 추가 및 기존 `"Copied code"` 단언 호환 확인 (`CanvasConversationPanel.test.tsx`, `CanvasConversationPanel.headless.test.tsx`, `ProjectOverview.test.tsx`, `ProjectOverview.fast.test.tsx`, `app/src/renderer/prototype/PrototypeWindow.test.tsx`).
- **검증**: `npm --prefix app test -- CanvasConversationPanel ProjectOverview PrototypeWindow` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(conversation): wire message copy toast and quote-to-composer in hosts`

## Task 3. `ConversationThread` 메시지 액션 바 UI 및 CSS
- `app/src/renderer/ConversationThread.tsx`에 `AgentMessage`(`actions !== false`, `HandoffBubble`은 `actions={false}`)·`UserMessage` 하단 액션 바 추가:
  - 스트리밍·reveal 중, 공백 `agent` 응답, `sending` 중 `user` 버블, 첨부·프리셋 단독 빈 `user` 버블, `handoffCard` 및 모든 비메시지 행 비노출; 중단·실패 부분 `agent` 응답 노출.
  - `Copy` (`aria-label="Copy message"`, 툴팁 `Copy`): `onMouseDown` `preventDefault`, 성공 시 `1.5초` `Check` 아이콘 + `data-copied="true"`(타이머·`CopyFailed` 대화 전환/언마운트 정리, A→B 연속 복사 전환), 실패 시 `CopyFailed` 확장으로 메시지별 인라인 `role="alert"`(`Couldn’t copy the message. Select it and copy it yourself.`, 연속 실패 `announcedAgain`).
  - `Quote` (`aria-label="Quote in message"`, 툴팁 `Quote in message`): `quoteDisabled` 시 `aria-disabled="true"`, `data-disabled=""`, 인접 `sr-only` 사유 + `aria-describedby`.
  - 새 wrapper 없이 `.thread-item` 컨테이너 유지(마크다운 리마운트 없음, 기존 CSS 선택자·메모이제이션 유지).
- `app/src/renderer/styles.css`에 `.msg-actions` 하단 오버레이 스타일 추가(`opacity: 0; pointer-events: none` → `:hover`/`:focus-within`/`[data-copied="true"]` 표시, `.chip-missing`/`.copy-failed` 겹침 방지, `user` `.copy-failed` 우측 정렬, `data-disabled` ink 보존, forced-colors 확인).
- 단위·DOM 테스트 추가 (`ConversationThread.copy.test.tsx`, `ConversationThread.interaction.test.tsx`, `ConversationThread.memo.test.tsx` — 기존 `.bubble` 선택 복사 비회귀, `handoffCard`/비메시지 행 비노출, `sending`→히스토리 전환, 연속 복사·타이머 정리, `aria-disabled`/`data-disabled`/`sr-only` 포함).
- **검증**: `npm --prefix app test -- ConversationThread` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(thread): add hover copy and quote actions on thread messages`

## Task 4. 디자인 동기화·실앱 프로브·전체 검증 (`/design-sync` → `/runtime-test` → `/verify`)
- `/design-sync`: 드래프트 대비 실제 앱 computed style 측정(오버레이 배치·20 px 간격 유지·`data-disabled` ink·280 px 좁은 패널).
- `/runtime-test`: 격리된 실앱에서 호버 노출·레이아웃 시프트 없음·포인터 Copy 시 포커스/IME 보존·`1.5초` `Check` 유지·긴 인용문 삽입 시 컴포저 끝 스크롤·잠긴 컴포저 Quote 비활성화·프로토타입 창 동작 확인.
- **검증**: `node .scratch/design-sync/thread-message-actions/measure.mjs`, 격리 실앱 프로브(경로: `.scratch/runtime-test/thread-message-actions/`), `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 5. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md` (§5 'Text edit menu (app-wide)'의 `"There are no extra Copy buttons for them."` 예외 추가 및 스레드 메시지 Copy·Quote 규칙 반영), `docs/ARCHITECTURE.md` (해당 시), `docs/design/canvas-conversation.md` (측정값 기록)을 영어 현재 규칙으로 업데이트한다.
- `docs/features/thread-message-actions/` 디렉터리를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 `git status`로 삭제·갱신 확인.
- **커밋 경계**: `docs: promote thread-message-actions and remove feature docs`
