# Select 도구 선택 요소 드래그 앤 드롭으로 컴포저 삽입 — Design

## 영향 컴포넌트
- **app (Electron + TypeScript)**
  - `app/src/main/canvasScript.ts`: Select 도구에서 현재 선택된 DOM 요소(`current()`, `selected`) 내부의 비텍스트 영역 primary press(`button === 0`, 수정키 없음, `!ctrlKey`, `pending === null`, 빈 `data-doan-frame=""` 제외) 감지 → 기존 주입 헬퍼 `lib.textDragState` + `event.screenX/Y`로 `4 px` 이동 시 `document.documentElement.setPointerCapture(pointerId)` 획득 후 `selection-drag-start` / `selection-drag-move` / `selection-drag-end` 메시지를 앱에 전송. 드래그 중 `postHover()` 억제·`contextmenu` `held` 조건 추가·iframe 내부 `Escape` 키다운 취소 처리·`(buttons & 1) === 0` 종료·종료 시 `lastHover = ""` 초기화 및 `elementFromPoint` 호버 복구·커서 동기화 명령 수신.
  - `app/src/renderer/canvasMessage.ts`: 새 iframe → 앱 메시지(`selection-drag-start`, `selection-drag-move`, `selection-drag-end`) 파싱·유한 숫자 검증 및 기존 `document` 토큰 검증.
  - `app/src/renderer/selectionDrag.ts` (신규, 순수 함수): 드래그 시작 가능 판정(`canStartSelectionDrag`), `boardToScreen` + `viewport` rect 기반 앱 뷰포트 좌표 변환(`boardPointToApp`), 컴포저 히트/드롭 판정(`pointerDropAction`).
  - `app/src/renderer/canvasChipDrag.ts`: HTML5 `DataTransfer` 드래그(`canvasDragging()`, `.board-shield` 용도)와 **분리된** 포인터 기반 칩 드래그 상태(`beginPointerChipDrag`, `movePointerChipDrag`, `dropPointerChipDrag`, `cancelPointerChipDrag`) 추가. 기존 `frameLabels.ts`의 `frameDrop`(export viewer 번들 DOM-free 유지)을 그대로 사용해 프레임·요소 `Anchor`를 공통 판정.
  - `app/src/renderer/DockedComposer.tsx` · `app/src/renderer/chipField.ts` · `app/src/renderer/ComposerParts.tsx`: `useCanvasChipDrop` / `ChipComposer`에 컴포저 컨테이너 DOM(`DockedComposer`의 `root`) 등록, 포인터 드래그 거부 상태 푸시 경로, 접힌 패널(`closest("[inert]")`) 및 모달·오버레이 가림(`document.elementFromPoint`) 판정, 대화 전환·언마운트 시 포인터 드래그 취소, 앱 뷰포트 좌표로 `ChipField.dropUnit` 캐럿 막대 갱신(`showDrop`) 및 드롭 시 `insertChip` 실행.
  - `app/src/renderer/CanvasController.ts`: `selection-drag-*` 메시지 수신, `this.pointer()`(`pointer:get`)로 실제 OS 커서 검증(보안 경계), 앱이 보유한 `this.state.selection`으로 칩 `Anchor` 생성, `.chip-drag-ghost` 렌더링·이동·제거 및 상태별 커서 전환, 드래그 중 `shortcut()`(`V`/`H`/`Space`/`⇧2`/`⇧Space` 차단)·`Following`·`refindHover()` 억제, `Esc` 소비(`PRODUCT.md:304`), `pointerOnApp` `(buttons & 1) === 0` 폴백, `releaseInput`/same-URL 리로드(`message.document !== this.pickDocument`)/`blur`/도구 전환/대화 전환 시 양쪽 문서 종료 동기화.
  - `app/src/renderer/styles.css`: 포인터 칩 드래그 고스트(`.chip-drag-ghost`, `position: fixed; pointer-events: none; box-shadow: var(--shadow-floating)`, 오프셋 `IMAGE_OFFSET(20, 23)`, `aria-hidden="true"`, 최상단 `z-index`) 및 커서 규칙.
- **CLI (Go) / skills / 공유 포맷 / `frameLabels.ts`**: 포맷 및 `frameLabels.ts` 시그니처 변경 없음(`frameDrop` 그대로 재사용).

## 순수 함수 분리 대상 (`/tdd` 진입점)
1. `canStartSelectionDrag(state)`: 도구(`select`), 선택의 `targetAnchor(selection)?.frame !== undefined` 여부, 비활성 조건(`picking`, `capturing`, `reanchor`, `markHidden`, `altHeld`, `spaceHeld`)을 받아 드래그 시작 가능 여부를 판정.
2. `boardPointToApp(point, view, viewportRect)`: 기존 `boardToScreen(view, point)`와 `viewportRect`(left, top)를 조합해 보드 좌표를 앱 뷰포트 좌표(`{ x, y }`)로 변환(`boardPointAt`의 정확한 역함수).
3. `pointerDropAction(overComposer, overText, decision)`: 포인터가 컴포저 내부(`!inert`, 모달에 가려지지 않음) 및 텍스트 영역 내부일 때의 표시 상태(`caret`, `card`, `refused`, `outside`), 커서(`copy`, `default`, `grabbing`), 드롭 실행 액션(`insertAtCaret`, `insertAtCurrent`, `none`)을 결정.
- *(참고: `4 px` 임계값 전이는 `canvasScript.ts`가 직렬화되어 주입되므로 외부 모듈을 import하지 않고 기존 `lib.textDragState` + `event.screenX/Y`를 그대로 재사용한다. 드롭 권한 판정은 기존 `frameLabels.ts`의 `frameDrop`을 그대로 재사용한다.)*

## 포맷 변경
- 없음. JSON Schema, `.doan/config.json`, `runtime.json`, app socket, `sessions.v1` 변경 없음. (iframe ↔ 앱 `postMessage` 내부 메시지 타입만 추가하며, 기존 `document` 토큰 검증을 따른다.)

## 컨벤션 영향
- 없음 (`ARCHITECTURE.md` §1 캔버스 컨벤션·`doan check` 규칙 변경 없음).

## 결정 영향
- **양방향 보안 경계 (`ARCHITECTURE.md` §3 'Canvas rendering' · 'Untrusted messages', `SECURITY.md` 'Scope')**:
  - 앱 → iframe: 절대 root 경로, 캔버스 경로, 컴포저 상태 등 어떤 앱 정보도 iframe에 전달하지 않는다. 실제 `Anchor`·`root`·`path`·드롭 수용 여부는 앱(`CanvasController` + `canvasChipDrag`)이 자신이 보유한 `state.selection`으로 계산한다.
  - iframe → 앱: 악성 캔버스 스크립트가 `selection-drag-*`와 임의 좌표를 위조해 포커스를 빼앗고 컴포저에 칩을 무단 삽입하지 못하도록, 기존 `context`·`text-range`(`CanvasController.ts:2362-2375`)와 동일하게 드래그 시작(OS 커서가 `.area` 내부)과 드롭 시점(OS 커서가 실제 컴포저 내부)에 `this.pointer()`(`pointer:get`)로 실제 OS 커서를 검증하고 `document` 토큰을 대조한다.
- **`App.tsx`의 `.board-shield` 분리**: 포인터 드래그는 iframe이 pointer capture를 유지해야 하므로 HTML5 드래그의 `canvasDragging()`을 건드리지 않아 `.board-shield`가 iframe을 가리지 않게 한다.
- **기존 텍스트 드래그 우선순위 (`docs/PRODUCT.md` §5 item 4)**: `canvasScript.ts`의 `pointerdown`에서 `textStart(event)`가 non-null이면 기존 `textDrag`를 시작하고 선택 요소 드래그는 시작하지 않는다.
- **`Esc` 우선순위 (`docs/PRODUCT.md` §5 item 2)**: 선택 요소 드래그 취소가 `Esc`를 소비해 선택 한 단계 해제나 텍스트 범위 삭제로 내려가지 않는다.

## PoC 의존성 (Task 0으로 먼저 검증)
- **미검증 가정**: macOS Electron의 sandbox iframe(OOPIF) 안에서 `document.documentElement.setPointerCapture(pointerId)`를 잡은 채 포인터를 iframe 밖(오른쪽 대화 패널 컴포저 위)으로 이동할 때:
  1. `pointermove`와 `pointerup`이 iframe 밖에서도 끊기지 않고 전달되는지(네이티브 `CGEvent` 입력 포함),
  2. OOPIF 캡처 상태에서 iframe의 `clientX/clientY`가 줌·팬 상태에서 `boardToScreen(this.view, point) + viewportRect` 변환과 일치하며 `ChipField.dropUnit`과 픽셀 오차 없이 맞는지,
  3. 드래그 중 `Esc` 키(iframe 포커스 상태와 앱 포커스 상태 모두)가 즉시 드래그를 취소하는지,
  4. iframe에 pointer capture가 걸린 상태에서 상태별 커서(`grabbing` / `copy` / `default`) 전환이 실제로 화면에 적용되는지(앱 측 커서 vs iframe 측 커서 명령).
- 이 4가지를 격리된 실앱 프로브(Task 0 PoC)로 구현 전에 먼저 검증한다.

## Postmortem 함정과 대응
- **`docs/postmortem/2026-11.md:248-255` (두 문서에 걸친 드래그의 종료 동기화)**: `pointerup`뿐 아니라 `releaseInput`·`blur`·`Esc`·도구 전환·캔버스 리로드/전환·대화 전환 등 모든 종료 경로가 하나의 함수를 통해 iframe에 `selection-drag-cancel`을 보내고 앱 상태를 정리한다.
- **`docs/postmortem/2026-11.md:187-194` (same-URL `location.reload()`)**: `CanvasController.ts:1905-1915`의 `message.document !== this.pickDocument` 분기에서도 포인터 드래그를 취소한다.
- **`docs/postmortem/2026-11.md:74-81` (다른 버튼 동시 눌림·드래그 중 컨텍스트 메뉴·네이티브 입력 검증)**: `pointermove` 및 `pointerOnApp`에서 `(event.buttons & 1) === 0`이면 즉시 드래그를 종료하고, 드래그 중 `contextmenu`를 차단한다.
- **`docs/postmortem/2026-11.md:52-54` (Ctrl-click `contextmenu` 보호)**: `event.ctrlKey`가 눌린 primary press는 선택 요소 드래그 후보로 잡지 않는다.
- **`docs/postmortem/2026-11.md:111` (드롭 후 캐럿 위치)**: 칩 삽입 후 캐럿이 칩 바로 뒤에 놓이도록 기존 `ChipField.insertChip` 경로를 사용한다.
- **`docs/postmortem/2026-10.md:804` (드래그 종료 후 호버 복구)**: 드래그 종료 시 `lastHover = ""`로 초기화하고 `elementFromPoint`로 보드 호버 아웃라인을 즉시 복구한다.
