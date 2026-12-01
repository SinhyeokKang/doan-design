# Select 도구 선택 요소 드래그 앤 드롭으로 컴포저 삽입 — Design

## 영향 컴포넌트
- **app (Electron + TypeScript)**
  - `app/src/main/canvasScript.ts`: Select 도구에서 현재 선택된 DOM 요소(`selectedEl`) 내부의 비텍스트 영역 primary press 감지 → `4 px` 이동 시 `document.documentElement.setPointerCapture(pointerId)` 획득 후 `selection-drag-start` / `selection-drag-move` / `selection-drag-end` 메시지를 앱에 전송. 앱의 `selection-drag-cancel` 명령 수신 및 `blur`/리로드/도구 전환 시 종료.
  - `app/src/renderer/canvasMessage.ts`: 새 iframe → 앱 메시지 타입(`selection-drag-start`, `selection-drag-move`, `selection-drag-end`) 파싱·검증(유한 숫자 좌표만 수용, 신뢰 경계 유지).
  - `app/src/renderer/selectionDrag.ts` (신규, 순수 함수): 드래그 시작 가능 판정, `4 px` 임계값 상태 전이, iframe 뷰포트 좌표 → 앱 뷰포트 좌표 변환, 컴포저 히트/드롭 판정 헬퍼.
  - `app/src/renderer/canvasChipDrag.ts`: 기존 HTML5 `DataTransfer` 드래그와 나란히 **포인터 기반 칩 드래그**(`beginPointerChipDrag`, `movePointerChipDrag`, `dropPointerChipDrag`, `cancelPointerChipDrag`) 추가. `FrameLabelDrag`를 일반 보드 앵커 드래그(`anchor: Anchor`)로 확장해 `frameDrop`·`useCanvasChipDrop`·`chipNode` 고스트 스타일을 공유.
  - `app/src/renderer/chipField.ts` · `app/src/renderer/ComposerParts.tsx`: 포인터 드래그 중 앱 뷰포트 좌표(`clientX, clientY`)로 `dropUnit` 캐럿 막대 갱신(`showDrop`) 및 드롭 시 해당 위치에 `insertChip` 실행하는 핸들 메서드 노출.
  - `app/src/renderer/CanvasController.ts`: iframe 메시지 수신, 앱이 보유한 현재 선택(`this.state.selection`)으로 칩 `Anchor` 생성(기존 `Add to message`와 동일 경로), 칩 고스트 요소 렌더링/이동/제거, `releaseInput`/도구 전환/리로드/`Esc`/`blur` 시 양쪽 문서 종료 동기화.
  - `app/src/renderer/styles.css`: 포인터 칩 드래그 고스트(`.chip-drag-ghost`, `position: fixed; pointer-events: none; z-index`) 스타일.
- **CLI (Go) / skills / 공유 포맷**: 변경 없음.

## 순수 함수 분리 대상 (`/tdd` 진입점)
1. `canStartSelectionDrag(state)`: 도구(`select`), 선택 유무 및 프레임 내부 여부(`Anchor` 생성 가능), 비활성 조건(`picking`, `capturing`, `reanchor`, `markHidden`, `altHeld`, `spaceHeld`)을 받아 드래그 시작 가능 여부를 판정.
2. `selectionDragStep(prev, start, point, threshold)`: `press` → `drag` 전이(`4 px` 이상 이동, `textDragState`와 동일 임계값).
3. `iframePointToApp(point, iframeRect, zoom)`: iframe 뷰포트 좌표(`clientX, clientY`)를 앱 뷰포트 좌표로 변환(CSS `transform: scale(zoom)`이 iframe 조상에 걸린 경우 포함해 정확히 보정).
4. `boardChipDrop(drag, screen, composer)`: 기존 `frameDrop`(`frameLabels.ts`)을 프레임·요소 `Anchor` 공통으로 일반화해 같은 캔버스의 대화 패널에서만 수용하고 컴포저 거부 사유를 반환.
5. `pointerDropAction(overComposer, overText, decision)`: 포인터 좌표가 컴포저 내부/텍스트 내부일 때의 표시 상태(`caret`, `card`, `refused`, `outside`)와 드롭 시 실행 액션(`insertAtCaret`, `insertAtCurrent`, `none`)을 결정.

## 포맷 변경
- 없음. JSON Schema, `.doan/config.json`, `runtime.json`, app socket, `sessions.v1` 변경 없음. (iframe ↔ 앱 `postMessage` 내부 메시지 타입만 추가하며, 기존 `documentToken` 검증을 그대로 따른다.)

## 컨벤션 영향
- 없음 (`ARCHITECTURE.md` §1 캔버스 컨벤션·`doan check` 규칙 변경 없음).

## 결정 영향
- **보안 경계 (`ARCHITECTURE.md` §3 'Canvas rendering', `SECURITY.md` 'Scope')**: sandbox iframe에는 절대 root 경로, 캔버스 경로, 컴포저 상태 등 어떤 앱 정보도 전달하지 않는다. iframe은 "선택된 요소 위에서 드래그 시작/이동/종료"와 숫자 좌표만 보내고, 실제 `Anchor`·`root`·`path`·드롭 수용 여부는 앱(`CanvasController` + `canvasChipDrag`)이 자신이 보유한 `state.selection`으로 계산한다.
- **기존 텍스트 드래그 우선순위 (`docs/PRODUCT.md` §5 item 4)**: `canvasScript.ts`의 `pointerdown`에서 `textStart(event)`가 non-null이면 기존 `textDrag`를 시작하고 선택 요소 드래그는 시작하지 않는다.
- **보드 드래그 규칙 (`docs/PRODUCT.md` §5 item 6)**: 프레임 라벨·사이드바 캔버스 칩 드래그와 동일한 시각·드롭·거부·1회 undo 규칙을 따른다.

## PoC 의존성 (Task 0으로 먼저 검증)
- **미검증 가정**: macOS Electron의 sandbox iframe 안에서 `document.documentElement.setPointerCapture(pointerId)`를 잡은 채 포인터를 iframe 밖(오른쪽 대화 패널 컴포저 위)으로 이동할 때:
  1. `pointermove`와 `pointerup`이 iframe 밖에서도 끊기지 않고 전달되는지,
  2. iframe의 `clientX, clientY`(및 보드 zoom 변환)에서 계산한 앱 뷰포트 좌표가 컴포저의 `getBoundingClientRect()` 및 `ChipField.dropUnit`과 픽셀 오차 없이 일치하는지,
  3. 드래그 중 `Esc` 키(iframe 포커스 상태와 앱 포커스 상태 모두)가 즉시 드래그를 취소하는지.
- 이 세 가지를 격리된 실앱 프로브(PoC)로 구현 전에 먼저 확인한다.

## Postmortem 함정과 대응
- **`docs/postmortem/2026-11.md:248-255` (두 문서에 걸친 드래그의 종료 동기화)**: iframe과 앱 두 문서에 상태가 걸치므로, `pointerup`뿐 아니라 `releaseInput`·`blur`·`Esc`·도구 전환·캔버스 리로드/전환 등 모든 종료 경로가 하나의 함수를 통해 iframe에 `selection-drag-cancel`을 보내고 앱 상태를 정리해야 한다.
- **`docs/postmortem/2026-11.md:74-78` (다른 버튼 동시 눌림 및 드래그 중 컨텍스트 메뉴)**: `pointermove`에서 `(event.buttons & 1) === 0`이면 즉시 드래그를 종료하고, 선택 요소 드래그 중에는 `contextmenu`를 차단한다.
- **`docs/postmortem/2026-11.md:52-54` (Ctrl-click `contextmenu` 보호)**: `event.ctrlKey`가 눌린 primary press는 선택 요소 드래그 후보로 잡지 않는다.
- **`docs/postmortem/2026-11.md:111` (드롭 후 캐럿 위치)**: 칩 삽입 후 캐럿이 칩 앞이 아니라 **칩 바로 뒤**에 놓이도록 기존 `ChipField.insertChip` 경로를 그대로 사용한다.
