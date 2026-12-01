# 스레드 메시지 액션 바 — Design

## 영향 컴포넌트
- **app (Electron + TypeScript, renderer 전용)**
  - `app/src/renderer/threadCopy.ts` (신규): 복사·인용 문자열 직렬화 및 `DockedDraft` 병합 순수 함수.
  - `app/src/renderer/CanvasConversationPanel.tsx`, `app/src/renderer/ProjectOverview.tsx`: `onCopy(text, kind?)` 대상(`"code" | "message"`, 기본 `"code"`)별 토스트 문구(`"Copied code"` / `"Copied"`) 분기, `onQuote`로 `appendQuoteToDraft`를 통해 현재 대화 draft 갱신 및 기존 `focusField()` 호출(이미 `ChipField.focus(true)`로 입력창 끝으로 이동하므로 `DockedComposer.tsx` 수정 불필요), `CanvasConversationPanel`(프로토타입 창 포함)에서 `locked` 상태와 `unavailable` 사유를 `quoteDisabled` / `quoteDisabledReason`으로 전달.
  - `app/src/renderer/ConversationThread.tsx`: `AgentMessage`(`handoffCard`의 `HandoffBubble`은 prop으로 액션 바 비활성화)·`UserMessage` 하단 액션 바 렌더링, `1.5초` `Check` 아이콘 상태(타이머 정리 포함), `CopyFailed` 컨텍스트 확장(`{ target: string; kind: "code" | "message"; seq: number } | null`), `onQuote`·`quoteDisabled` 연결.
  - `app/src/renderer/styles.css`: `.thread-item` 기준 하단 오버레이 액션 바 스타일, 숨김 시 `opacity: 0; pointer-events: none` 및 `:hover`/`:focus-within`/`[data-copied="true"]` 표시, `data-disabled=""` disabled ink 보존, `user` 버블 `.copy-failed` 우측 정렬.
- **CLI (Go) / skills / 공유 포맷 / `DockedComposer.tsx`**: 변경 없음.

## 순수 함수 분리 대상 (`/tdd` 진입점)
1. `formatAgentCopyText(text: string, canvas: Pick<ReplyCanvas, "openCanvasId" | "frames" | "rows">): string | null`
   - 공백뿐이거나 빈 문자열이면 `null`을 반환한다(액션 바 미표시 판단에도 사용).
   - `agent` 마크다운 원문에서 `doan:` 링크(`[label](doan:...)`)를 `parseReplyAnchor`로 파싱하고, 유효한 링크만 `replyChipView` 기준 보이는 이름(`label` 또는 다른 캔버스면 `label · canvasName`; 중복/누락 캔버스 ID는 `replyChipView` 폴백 그대로)으로 치환한다. 파싱 실패한 `doan:` 링크는 링크 텍스트를 유지한다.
   - `` ``` ``·`~~~` 코드 펜스와 다중 백틱 인라인 코드 안의 문자열은 건드리지 않는다. 나머지 마크다운(헤딩·리스트·일반 HTTPS 링크)은 그대로 유지한다.
2. `formatUserCopyText(entry: Pick<Extract<ThreadItem, { kind: "user" }>, "parts" | "anchors">, frames: readonly FrameName[] | undefined, rows: readonly CanvasRow[]): string | null`
   - `parts` 본문만 평문으로 직렬화한다(`entry.preset` 제목 제외).
   - 칩은 `refreshCanvasAnchor` + `chipLabel`의 `label`을 쓰고, 매칭 앵커가 없거나 범위 밖인 마커는 `{{n}}`을 유지한다. 같은 앵커를 참조하는 중복 마커와 중첩 리스트의 마커·들여쓰기·빈 줄을 유지한다.
   - 직렬화 결과가 비어 있거나 공백뿐이면 `null`을 반환한다(첨부 단독·프리셋 단독 버블의 액션 바 미표시).
3. `formatQuoteText(text: string): string`
   - `\r\n`을 `\n`으로 정규화하고 앞뒤 불필요한 개행을 정리한 뒤, 코드 블록이나 기존 `> ` 인용문이 포함된 줄을 포함해 각 줄 앞에 `> `(빈 줄은 `>`)를 붙이고 끝에 `\n\n`을 추가한다.
4. `appendQuoteToDraft(draft: DockedDraft, quote: string): DockedDraft`
   - 기존 `DockedDraft`(`dockedRules.ts`)를 변경하지 않고 새 `DockedDraft`를 반환한다.
   - `textSegments`(`anchorField.ts`)와 `normalize`(`anchorField.ts`)를 사용해 기존 `segments`가 비어 있으면 `textSegments(quote)`를 넣고, 비어 있지 않으면 끝이 `\n\n`이 되도록 구분 개행을 넣은 뒤 이어 붙여 인접 `{ kind: "text" }` 세그먼트를 정규화한다.
   - 기존 `{ kind: "chip", anchor }` 세그먼트, `attachments`, `preset`, `shape`는 그대로 보존한다.

## 포맷 변경
- 없음. JSON Schema, `.doan/config.json`, `runtime.json`, app socket, `sessions.v1`, 대화 history 포맷을 변경하지 않는다.

## 컨벤션 영향
- 없음 (`ARCHITECTURE.md` §1 캔버스 컨벤션·에이전트 규칙, `doan check` 규칙 변경 없음).

## 결정 영향
- **`docs/PRODUCT.md` §5 'Text edit menu (app-wide)'**: `"There are no extra Copy buttons for them."` 문구에 스레드 메시지 호버 액션 바(Copy, Quote) 예외를 추가한다(사용자 승인 완료, Task 5에서 갱신).
- **`ConversationThread` 메모이제이션 계약**: `ThreadEntry`의 `depsOf`와 `Actions` 컨텍스트 패턴을 유지한다. `quoteDisabled` / `quoteDisabledReason`은 `depsOf("agent")`에 포함하거나 별도 컨텍스트(`ReplyCanvasContext` 패턴)로 전달해 잠금 상태 전환 시 메모이즈된 `AgentMessage`가 갱신되게 한다. `onCopy(text: string, kind?: "code" | "message")`로 선택 인자를 두어 기존 테스트 호출부와 호환한다.
- **포커스·IME 보존**: 기존 `CodeBlock`의 `Copy code`와 동일하게 메시지 Copy 버튼에 `onMouseDown={e => e.preventDefault()}`를 걸어 포인터 클릭 시 컴포저 포커스·선택·IME 조합을 유지한다. Quote 버튼은 의도적으로 컴포저 끝으로 포커스를 옮긴다.

## PoC 의존성
- 없음. 클립보드 쓰기는 기존 `copyText`/`onCopy`, 컴포저 draft 갱신과 끝 포커스는 기존 `setDrafts` + `focusField()` 경로를 사용한다.

## Postmortem 함정과 대응
- **`docs/postmortem/2026-11.md:562-566` (sent bubble 칩 선택 복사 줄바꿈)**: 보낸 버블의 칩은 줄바꿈 없이 인라인 이름으로 복사되고, 리스트 마커·들여쓰기·빈 줄이 유지되어야 한다. `formatUserCopyText`로 규칙을 일치시키고, 액션 바는 `.bubble` 바깥 형제로 배치해 기존 드래그 선택 복사 DOM을 건드리지 않는다.
- **`docs/postmortem/2026-11.md:180-184, 965` (`ds/controls.css` disabled ink 및 hover 억제)**: `ds/controls.css`는 `:disabled, [data-disabled]`에만 `--text-disabled` 잉크와 hover/active 억제를 적용하므로, 잠긴 Quote 버튼에는 `aria-disabled="true"`와 `data-disabled=""`를 함께 설정하고 사유는 인접 `sr-only` 노드 + `aria-describedby`로 연결한다. 커스텀 `color` 규칙도 `:disabled, [data-disabled]`를 제외한다.
- **`docs/postmortem/2026-10.md:698` (Radix Tooltip `hasPointerMoveOpenedRef` 래치)**: 공유 `Tooltip`을 그대로 사용하고, 실앱 프로브에서 Escape로 툴팁을 닫은 뒤 재오픈을 확인할 때는 포인터를 버튼 밖으로 뺐다가 다시 올리는 동작을 따른다.
- **`ConversationThread.tsx:502` (reveal 전환 시 마크다운 리마운트 방지)** 및 **기존 DOM 선택자 보존**: `AgentMessage`에 새 wrapper를 추가하지 않고 기존 `.thread-item`을 호버/`focus-within` 컨테이너로 사용한다. `.chip-missing`은 `.msg-agent` 바로 뒤에 두어 `.thread-item > .msg-agent + .chip-missing`(`styles.css:1719`)과 `HandoffBubble`의 `.msg-user:has(> .from-agent)`(`styles.css:1303`)·`.msg-user[role="group"]:focus-visible > .bubble`(`styles.css:1306`) 선택자를 깨뜨리지 않는다.

## 레이아웃·상호작용 구조
- **컨테이너와 `HandoffBubble` 분리**: `HandoffBubble`은 `<AgentMessage actions={false} ... />`로 호출해 `handoffCard`에 액션 바가 절대 노출되지 않게 한다.
- **오버레이 배치**: `.thread-item`에 `position: relative`를 두고, 메시지 액션 바(`.msg-actions`)를 하단 오버레이(`position: absolute`, `top: calc(100% - var(--space-half))`, 24 px `doan-icon-button[data-ui-size="xs"]`, gap 4 px, `padding-top: var(--space-half)` 투명 브리지로 본문→버튼 이동 시 `:hover` 유지, `-4 px` 인라인 광학 정렬로 아이콘을 본문 시작/끝선에 맞춤)로 배치한다. Overview(`24 px` gap)에서는 0 px, 캔버스 패널(`20 px` gap)에서는 아래 줄 상단 리딩 안에서 처리되어 글자와 겹치지 않는다. `agent`는 좌측 정렬, `user`는 우측 정렬한다.
- **상태 노출**: 평소 `opacity: 0; pointer-events: none`으로 숨기고, `.thread-item:hover`, `.thread-item:focus-within`, 또는 `.msg-actions[data-copied="true"]`(복사 완료 `1.5초` 유지)일 때 `opacity: 1; pointer-events: auto`로 표시한다.
- **인라인 노트·오류와의 겹침 방지**: `.chip-missing`이나 `.copy-failed`가 표시된 메시지에서는 액션 바를 아래 흐름으로 내리거나(또는 오류 블록 아래에 오도록) 겹침을 방지한다. `user` 버블의 `.copy-failed`는 우측 정렬(`align-self: flex-end`)하며 수직 순서는 `.bubble` → `.msg-files` → `.chip-missing` → `.copy-failed`이다.
- **복사 완료·실패 상태**: 클릭한 버튼의 `Check` 아이콘은 `1.5초` 타이머 후 복귀하며, 언마운트·`conversationId` 전환 시 타이머와 `CopyFailed` 상태를 초기화한다. 연속 실패 시 `CopyFailed.seq`를 증가시키고 `announcedAgain` 패턴으로 스크린 리더가 오류를 다시 읽게 한다.
