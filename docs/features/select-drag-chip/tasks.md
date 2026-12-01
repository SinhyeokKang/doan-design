# Select 도구 선택 요소 드래그 앤 드롭으로 컴포저 삽입 — Tasks

> 각 태스크는 `/deliver`의 커밋 경계 기준이다. PoC → 순수 함수 → iframe 스크립트 → 상태·컨트롤러(I/O) → 컴포저·UI → 실앱 검증·문서 승격 순서로 진행한다.

## Task 0. iframe → 앱 포인터 드래그 PoC
- `app/runtime/` 격리(`--user-data-dir`, 임시 `HOME`/`SHELL`, `CLAUDE_CONFIG_DIR`/`CODEX_HOME`, `DOAN_RUNTIME`)를 적용한 실앱 프로브(`.scratch/poc/select-drag-chip/probe.mjs`)로 다음 4가지를 확인한다:
  1. sandbox iframe(OOPIF) `documentElement.setPointerCapture(pointerId)`가 오른쪽 컴포저 위까지 `pointermove`/`pointerup`을 안정적으로 전달하는지(네이티브 `CGEvent` 입력 포함),
  2. 줌(50%·200%)·팬 상태에서 `boardToScreen(this.view, point) + viewportRect` 변환이 `ChipField.dropUnit`과 일치하는지,
  3. iframe 포커스 상태와 앱 포커스 상태 모두에서 `Esc` 및 `blur`가 즉시 드래그를 취소하는지,
  4. pointer capture 중 상태별 커서(`grabbing` / `copy` / `default`) 전환이 실제로 적용되는지.
- **검증**: `npm --prefix app run build` 후 `node .scratch/poc/select-drag-chip/probe.mjs` 실행 결과 4항목 PASS 확인 (실패 항목이 있으면 `design.md` 수정 후 진행).

## Task 1. 순수 함수 및 메시지 검증 (`/tdd` → 구현)
- `app/src/renderer/selectionDrag.ts`와 `app/src/renderer/selectionDrag.test.ts` 작성:
  - `canStartSelectionDrag`: `anchor?.frame !== undefined` 검사, 빈 프레임 ID·프레임 밖·비Select·`picking`·`capturing`·`reanchor`·`markHidden`·`altHeld`·`spaceHeld` 거부, 중첩 프레임 내부 요소 허용.
  - `boardPointToApp`: 줌(50%·200%) 및 팬 오프셋·viewport rect 오프셋 변환 정확성.
  - `pointerDropAction`: `caret`/`card`/`refused`/`outside` 상태, 커서(`copy`/`default`/`grabbing`), 드롭 액션 판정.
- `app/src/renderer/frameLabels.test.ts`에 `frameDrop`의 요소 `Anchor` 수용 및 캔버스 ID 누락/중복 시 현재 `open.canvas` 경로 판정 테스트 추가(`frameLabels.ts` DOM-free 유지).
- `app/src/renderer/canvasMessage.ts`와 `canvasMessage.test.ts`에 `selection-drag-start` / `selection-drag-move` / `selection-drag-end` 파싱 및 비유한 좌표·잘못된 페이로드 거부 테스트 추가.
- **검증**: `npm --prefix app test -- selectionDrag frameLabels canvasMessage` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(canvas): add pure selection-drag helpers and message parsing`

## Task 2. iframe 스크립트 선택 요소 드래그 감지 (`canvasScript.ts`)
- `app/src/main/canvasScript.ts`:
  - Select 도구에서 `current()`(`selected`) 내부 비텍스트 영역(`button === 0`, 수정키 없음, `!ctrlKey`, `pending === null`, 빈 `data-doan-frame=""` 제외) `pointerdown` → 기존 `lib.textDragState` + `screenX/Y`로 `4 px` 이동 시 `setPointerCapture` 획득 및 `selection-drag-start` / `selection-drag-move` / `selection-drag-end` 전송.
  - `4 px` 미만 이동 후 놓았을 때 `setPointerCapture`·`selection-drag-start` 미발동 및 `dragClick = false` 유지(기존 클릭·하위 진입 보존).
  - 텍스트 위 press는 기존 `textDrag` 우선; 드래그 중 `postHover()` 억제, `contextmenu` `held` 차단, 우클릭·수정키별(`Shift`/`Meta`/`Alt`/`Ctrl`) 차단, `(buttons & 1) === 0` 종료, iframe 내부 `Escape` 키다운 취소, 종료 직후 `dragClick = true` 및 `lastHover = ""` + `elementFromPoint` 호버 복구, `selection-drag-cancel`·`blur`·리로드 정리, 커서 명령 반영.
- `app/src/main/canvasScript.test.ts`에 단위 테스트 추가(위 엣지 케이스 전부 포함).
- **검증**: `npm --prefix app test -- canvasScript` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(canvas): detect selected element drag in canvas script`

## Task 3. 포인터 칩 드래그 상태 및 컨트롤러 연결 (I/O·상태)
- `app/src/renderer/canvasChipDrag.ts`:
  - HTML5 드래그(`canvasDragging()`, `.board-shield`)와 분리된 포인터 칩 드래그 상태(`beginPointerChipDrag` / `movePointerChipDrag` / `dropPointerChipDrag` / `cancelPointerChipDrag`) 추가.
  - 기존 `frameDrop`으로 수용/거부 판정, 대화 전환·언마운트 시 포인터 드래그 취소.
- `app/src/renderer/CanvasController.ts`:
  - `selection-drag-*` 처리, 시작(`.area` 안)과 드롭(컴포저 안) 시 `this.pointer()`(`pointer:get`) + `document` 토큰 검증, `this.state.selection`에서 칩 `Anchor` 생성.
  - 드래그 중 `shortcut()`(`V`/`H`/`Space`/`⇧2`/`⇧Space` 차단)·`Following`·`refindHover()` 억제, `Esc` 소비(선택 해제·텍스트 범위 삭제 방지), `pointerOnApp` `(buttons & 1) === 0` 폴백, `releaseInput`/same-URL 리로드(`message.document !== this.pickDocument`)/`blur`/도구 전환 시 양쪽 문서 종료 동기화.
- `app/src/renderer/canvasChipDrag.test.ts` 및 `app/src/renderer/CanvasController.test.ts`에 테스트 추가(`pointer:get` 위조 차단, `.board-shield` 미노출, `Esc` 우선순위, same-URL 리로드, 대화 전환 취소 포함).
- **검증**: `npm --prefix app test -- CanvasController canvasChipDrag` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(canvas): wire pointer chip drag state and controller verification`

## Task 4. 컴포저 드롭·고스트·커서 UI (`DockedComposer`, `chipField`, `styles.css`)
- `app/src/renderer/DockedComposer.tsx` · `ComposerParts.tsx` · `chipField.ts`:
  - `useCanvasChipDrop` / `ChipComposer`에 컴포저 컨테이너 DOM(`root`) 등록, 포인터 드래그 거부 상태 푸시, 접힌 패널(`closest("[inert]")`) 및 모달·오버레이 뒤(`document.elementFromPoint`) 외부 판정.
  - 앱 뷰포트 좌표로 `ChipField.dropUnit` 캐럿 막대 표시(텍스트→카드 패딩 이탈 시 즉시 해제), 드롭 시 `insertChip` + 포커스 + 칩 뒤 캐럿 + 1회 `⌘Z` undo, 거부/외부/취소 시 포커스 보존, 파일 드롭 커버(`Drop to attach`) 미발동.
- `app/src/renderer/styles.css`:
  - `.chip-drag-ghost`(`position: fixed; pointer-events: none; box-shadow: var(--shadow-floating)`, 오프셋 `IMAGE_OFFSET(20, 23)`, `aria-hidden="true"`, 최상단 `z-index`) 및 상태별 커서(`grabbing`/`copy`/`default`) 규칙 추가.
- `app/src/renderer/DockedComposer.interaction.test.tsx`에 테스트 추가(32-place limit·잠김/`unlisted`·전송 중·IME 조합 거부, 접힌 패널 `inert` 외부 판정, 텍스트→카드 패딩 캐럿 막대 해제, 파일 드롭 커버 미발동, 1회 undo).
- **검증**: `npm --prefix app test -- DockedComposer chipField` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(canvas): render chip drag ghost and composer pointer drop`

## Task 5. 실앱 프로브 및 전체 검증 (`/runtime-test` → `/verify`)
- `app/runtime/` 격리 실앱 프로브(`.scratch/runtime-test/select-drag-chip/probe.mjs`)에서 다음을 확인한다:
  - 선택 요소 드래그 → 텍스트 위·카드 가장자리 드롭 → 1회 `⌘Z` undo, `< 4 px` 클릭 하위 진입, 텍스트 위 드래그 시 텍스트 선택 우선.
  - 줌(50%·200%)·팬 상태 좌표 일치, 상태별 커서(`grabbing`/`copy`/`default`), 선택 아웃라인·사이즈 버블 유지 및 종료 후 호버 복구.
  - 거부 상태(잠김/`unlisted`·32-place limit·IME 조합) 점선 아웃라인+사유 표시 및 포커스 보존.
  - 외부 영역(접힌 패널·보드·스레드·사이드바) 사유 없이 종료 및 포커스 보존, 파일 드롭 커버 미발동.
  - `Esc`(iframe 포커스·앱 포커스, 선택 유지) 및 `⌘Tab` 취소.
- **검증**: `npm --prefix app run build`, `node .scratch/runtime-test/select-drag-chip/probe.mjs`, `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 6. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md` (§5 item 4 'Select' 및 item 6 칩 드래그 규칙), `docs/ARCHITECTURE.md` (§3 'Canvas rendering' 입력·보안 경계 및 §7 `canvasChipDrag.ts`·`chipField.ts` 계약)을 영어 현재 규칙으로 업데이트한다.
- `docs/features/select-drag-chip/` 디렉터리를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 `git status`로 삭제·갱신 확인.
- **커밋 경계**: `docs: promote select-drag-chip and remove feature docs`
