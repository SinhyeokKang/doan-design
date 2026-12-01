# 스레드 메시지 액션 바 — Design

## 영향 컴포넌트
- **app (Electron + TypeScript, renderer 전용)**
  - `app/src/renderer/threadCopy.ts` (신규): 복사·인용 문자열 직렬화 및 draft 병합 순수 함수.
  - `app/src/renderer/ConversationThread.tsx`: `AgentMessage`·`UserMessage` 하단 액션 바 렌더링, 복사 완료 아이콘 상태(타이머 정리 포함), 실패 인라인 경고, `onQuote` 콜백 연결.
  - `app/src/renderer/CanvasConversationPanel.tsx`, `app/src/renderer/ProjectOverview.tsx`: `onCopy` 대상(`"code" | "message"`)별 토스트 문구 분기, `onQuote`로 현재 대화 draft에 인용문 추가 및 컴포저 포커스, 컴포저 잠금 상태 전달.
  - `app/src/renderer/DockedComposer.tsx` (필요 시): 외부에서 draft가 갱신된 뒤 포커스할 때 캐럿을 입력창 끝으로 두는 동작 확인.
  - `app/src/renderer/styles.css`: 메시지 액션 바 레이아웃·호버/`focus-within` 표시·disabled ink 규칙.
- **CLI (Go) / skills / 공유 포맷**: 변경 없음.

## 순수 함수 분리 대상 (`/tdd` 진입점)
1. `formatAgentCopyText(text, canvas)`: `agent` 마크다운 원문에서 `doan:` 링크(`[...](doan:...)`)를 `replyChipView` 기준 보이는 이름(`label` 또는 다른 캔버스면 `label · canvasName`)으로 치환하고, 나머지 마크다운(헤딩·리스트·코드 블록·일반 HTTPS 링크)은 그대로 유지한다. 코드 펜스·인라인 코드 안의 문자열은 건드리지 않는다.
2. `formatUserCopyText(entry, frames, rows)`: `user` 메시지의 `parts`와 `anchors`를 평문으로 직렬화한다. 칩은 `refreshCanvasAnchor` + `chipLabel`의 `label`을 쓰고, 매칭 앵커가 없는 마커는 `{{n}}`을 유지한다. 리스트 마커·들여쓰기·빈 줄을 유지하며, 텍스트가 공백뿐이거나 비어 있으면 `null`을 반환한다(액션 바 미표시 판단에도 사용).
3. `formatQuoteText(text)`: 에이전트 복사 텍스트의 앞뒤 불필요한 개행을 정리한 뒤 각 줄 앞에 `> `(빈 줄은 `>`)를 붙이고 끝에 `\n\n`을 추가한다.
4. `appendQuoteToDraft(draft, quote)`: 기존 `Draft`를 변경하지 않고 새 `Draft`를 반환한다. 기존 `segments`가 비어 있으면 `[textSegment(quote)]`, 비어 있지 않으면 끝이 `\n\n`이 되도록 구분 개행을 넣은 뒤 `quote`를 이어 붙인다. 기존 칩(`anchor`), 첨부(`attachments`), 프리셋(`preset`)은 보존한다.

## 포맷 변경
- 없음. JSON Schema, `.doan/config.json`, `runtime.json`, app socket, `sessions.v1`, 대화 history 포맷을 변경하지 않는다.

## 컨벤션 영향
- 없음 (`ARCHITECTURE.md` §1 캔버스 컨벤션·에이전트 규칙, `doan check` 규칙 변경 없음).

## 결정 영향
- **`docs/PRODUCT.md` §5 'Text edit menu (app-wide)'**: 현재 `"There are no extra Copy buttons for them."`이라고 명시되어 있다. 이 피처 완료 시 스레드 메시지 호버 액션 바(Copy, Quote)를 예외로 명시하도록 `PRODUCT.md`를 갱신한다.
- **`ConversationThread` 메모이제이션 계약**: `ThreadEntry`의 `depsOf`와 `Actions` 컨텍스트 패턴을 유지해, 다른 스레드 행이나 타이머 틱이 메모이즈된 메시지 블록을 불필요하게 리렌더하지 않게 한다.
- **포커스·IME 보존**: 기존 `CodeBlock`의 `Copy code`와 동일하게 메시지 Copy 버튼에 `onMouseDown={e => e.preventDefault()}`를 걸어 포인터 클릭 시 컴포저의 포커스·선택·IME 조합을 깨뜨리지 않는다. Quote 버튼은 의도적으로 컴포저 끝으로 포커스를 옮긴다.

## PoC 의존성
- 없음. 클립보드 쓰기는 기존 `copyText`/`onCopy` 경로, 컴포저 draft 갱신과 포커스는 기존 `setDrafts` + `focusField` 경로를 사용한다.

## Postmortem 함정과 대응
- **`docs/postmortem/2026-11.md:562-566` (sent bubble 칩 선택 복사 줄바꿈)**: 보낸 버블의 칩은 줄바꿈 없이 인라인 이름으로 복사되고, 리스트 마커·들여쓰기·빈 줄이 유지되어야 한다. `formatUserCopyText`는 이 규칙을 단위 테스트로 고정하고, 액션 바 추가가 기존 `.bubble` 선택 복사 DOM 구조를 바꾸지 않도록 `.bubble` 바깥 형제로 배치한다.
- **`docs/postmortem/2026-11.md:180-184` (커스텀 `color`가 disabled ink를 덮어씀)**: `.doan-icon-button`에 `--text-subtle` 등 색을 지정할 때 `:disabled, [data-disabled], [aria-disabled="true"]`를 제외하거나 disabled ink(`--text-disabled`)를 명시해 잠긴 Quote 버튼의 대비·색이 깨지지 않게 한다.
- **`docs/postmortem/2026-10-23` (닫힌 툴팁 재호버 미노출 — `docs/design/canvas-conversation.md` 인용)**: 공유 `Tooltip` 컴포넌트를 그대로 사용해 Escape 닫기 및 재호버 동작을 유지한다.
- **`ConversationThread.tsx:502` (reveal 전환 시 마크다운 리마운트 방지)**: `AgentMessage`의 액션 바는 `.msg-agent` 내부가 아닌 같은 wrapper 아래 형제로 두어, reveal 완료 후 액션 바가 나타나더라도 `<MarkdownText>` 트리가 리마운트되지 않게 한다.

## 레이아웃·시각 구조 의도
- `agent` 응답: 메시지 wrapper 안에 `.msg-agent`(본문) → 하단 액션 바(좌측 정렬, `Copy`, `Quote` 24 px `doan-icon-button[data-ui-size="xs"]`, gap 4 px).
- `user` 버블: `.msg-user` 안에 `.bubble` → 첨부(`.msg-files`) → 하단 액션 바(우측 정렬, `Copy` 24 px `doan-icon-button[data-ui-size="xs"]`).
- 노출 규칙: `.md-code`의 기존 패턴(`opacity: 0`, wrapper `:hover` 또는 `:focus-within`일 때 `opacity: 1`)을 따라 레이아웃 시프트 없이 표시한다. (숨김 상태에서 포인터 클릭이 우연히 눌리지 않도록 하되, 키보드 Tab 진입은 가능하게 `:focus-within`을 유지한다.)
- `Copy` 성공 피드백: 클릭한 버튼의 아이콘만 1.5초 동안 `Check`로 교체하고 언마운트·대화 전환 시 타이머를 정리한다. `CopyFailed` 인라인 경고는 기존 코드 블록 실패 메시지와 같은 위치에 표시하되, 실패 원인에 따라 `"Couldn’t copy the code…"` / `"Couldn’t copy the message…"`를 구분한다.
