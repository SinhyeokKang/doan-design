# Select 도구 선택 요소 드래그 앤 드롭으로 컴포저 삽입 — Tasks

> 각 태스크는 `/deliver`의 커밋 경계 기준이다. PoC → 순수 함수 → iframe/컨트롤러/드래그 상태(I/O) → 컴포저·UI → 실앱 검증·문서 승격 순서로 진행한다.

## Task 0. iframe → 앱 포인터 드래그 PoC
- 격리된 실앱 프로브(`.scratch/poc/select-drag-chip/`)에서 sandbox iframe의 `document.documentElement.setPointerCapture(pointerId)`가 오른쪽 컴포저 패널 위까지 `pointermove`/`pointerup`을 안정적으로 전달하는지, zoom 상태에서 좌표 변환이 `ChipField.dropUnit`과 일치하는지, `Esc`·`blur` 취소가 동작하는지 검증한다.
- **검증**: `npm --prefix app run build` 후 격리 실앱 프로브 실행 결과 PASS 확인 (실패 시 대안 경로로 `design.md` 수정 후 진행).

## Task 1. 순수 함수 및 메시지 검증 (`/tdd` → 구현)
- `app/src/renderer/selectionDrag.ts`와 `app/src/renderer/selectionDrag.test.ts` 작성:
  - `canStartSelectionDrag`, `selectionDragStep`, `iframePointToApp`, `pointerDropAction`.
- `app/src/renderer/frameLabels.ts`의 `frameDrop`(또는 일반화된 `boardChipDrop`)에 요소 `Anchor` 수용 테스트 추가.
- `app/src/renderer/canvasMessage.ts`와 `canvasMessage.test.ts`에 `selection-drag-start` / `selection-drag-move` / `selection-drag-end` 파싱 및 비유한 좌표 거부 테스트 추가.
- **검증**: `npm --prefix app test -- selectionDrag frameLabels canvasMessage` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(canvas): add pure selection-drag helpers and message parsing`

## Task 2. iframe 스크립트 선택 요소 드래그 감지 (`canvasScript.ts`)
- `app/src/main/canvasScript.ts`:
  - Select 도구에서 현재 선택된 요소 내부의 비텍스트 영역(수정키 없음, `button === 0`, `!ctrlKey`)에서 `pointerdown` → `4 px` 이동 시 `setPointerCapture` 획득 및 `selection-drag-start` / `selection-drag-move` / `selection-drag-end` 전송.
  - 텍스트 위 press는 기존 `textDrag` 우선, 드래그 중 `contextmenu` 차단, `(buttons & 1) === 0` 종료, 종료 직후 `dragClick = true`로 재선택 차단, `selection-drag-cancel`·`blur`·리로드 시 정리.
- `app/src/main/canvasScript.test.ts`에 단위 테스트 추가.
- **검증**: `npm --prefix app test -- canvasScript` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(canvas): detect selected element drag in canvas script`

## Task 3. 포인터 칩 드래그 상태·컴포저 드롭·컨트롤러 연결
- `app/src/renderer/canvasChipDrag.ts`, `chipField.ts`, `ComposerParts.tsx`:
  - 포인터 기반 칩 드래그(`beginPointerChipDrag` / `movePointerChipDrag` / `dropPointerChipDrag` / `cancelPointerChipDrag`) 추가.
  - 컴포저 위 호버 시 `dropUnit` 캐럿 막대 표시 및 거부 시 기존 점선 아웃라인 + 사유 표시, 드롭 시 `insertChip` + 포커스 + 칩 뒤 캐럿 + 1회 undo 유지.
- `app/src/renderer/CanvasController.ts`, `app/src/renderer/styles.css`:
  - `selection-drag-*` 메시지 처리, 현재 선택에서 칩 `Anchor` 생성, `.chip-drag-ghost` 렌더링 및 이동, 호버/측정 억제, `releaseInput`/`Esc`/`blur`/리로드/도구 전환 시 양쪽 문서 종료.
- `CanvasController.test.ts`, `canvasChipDrag.test.ts`, `DockedComposer.interaction.test.tsx`에 테스트 추가.
- **검증**: `npm --prefix app test -- CanvasController canvasChipDrag DockedComposer` 및 `npm --prefix app run typecheck` 통과.
- **커밋 경계**: `feat(canvas): drop selected element onto composer as chip`

## Task 4. 실앱 프로브 및 전체 검증 (`/runtime-test` → `/verify`)
- 격리된 실앱에서 실제 선택 요소 드래그 → 텍스트 위/카드 가장자리 드롭 → 1회 undo, 텍스트 위 드래그 시 텍스트 선택 우선, 줌(50%·200%) 좌표 일치, 거부 상태(잠김·32-place limit·접힌 패널), `Esc`·`⌘Tab` 취소 확인.
- **검증**: 격리 실앱 프로브(`.scratch/runtime-test/select-drag-chip/`) 및 `node .agents/skills/verify/scripts/verify.mjs` 통과.

## Task 5. 문서 승격 및 피처 디렉터리 삭제 (마지막 태스크)
- `docs/PRODUCT.md` (§5 item 4 'Select' 및 item 6 'Canvas chips' / 칩 드래그 규칙), `docs/ARCHITECTURE.md` (§3 'Canvas rendering' 입력/드래그 경계)을 영어 현재 규칙으로 업데이트한다.
- `docs/features/select-drag-chip/` 디렉터리를 삭제한다.
- **검증**: `node .agents/skills/verify/scripts/verify.mjs` 통과 및 `git status`로 삭제·갱신 확인.
- **커밋 경계**: `docs: promote select-drag-chip and remove feature docs`
