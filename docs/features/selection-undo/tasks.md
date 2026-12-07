# 선택 undo/redo — tasks

## 1. PoC: ⌘Z가 캔버스 포커스에서 메뉴에 도착하는지

- `.scratch/`에서 앱을 격리 실행(`app/runtime/`)하고 캔버스 iframe과 canvas area에 포커스를 둔 채 ⌘Z/⇧⌘Z를 보낸다. main의 Undo click이 불리는지, Option-click으로 포커스한 캔버스 input에서 `webContents.undo()`가 그 입력을 되돌리는지 기록한다.
- 확인: probe 출력과 스크린샷을 feature 문서에 적는다. accelerator가 도착하지 않으면 멈추고 사용자에게 묻는다.

— commit 경계 없음(결과는 design.md에 반영해 docs 커밋)

## 2. 순수 함수: 선택 기록

- `selectionHistory.ts`: `recordPerson`, `undoStep`, `redoStep`, `skipLost`, `sameAnchors`, 100단계 한도.
- 확인: `npm --prefix app test` (selectionHistory.test.ts green).

## 3. 순수 함수: 사람 변경 판단과 허용 상태

- `isPersonSelection`, `selectionHistoryAllowed`.
- 확인: `npm --prefix app test` (selection.test.ts 또는 새 테스트 green).

## 4. 순수 함수: 메뉴 경로

- `editHistoryRoute` (Electron import 없음).
- 확인: `npm --prefix app test` (editMenu 계열 테스트 green).

— commit `test:` (2–4의 테스트), 이후 구현 commit

## 5. 셸: main 메뉴와 renderer 연결

- `index.ts` `editHistory`: 경로에 따라 칩 필드 / `webContents.undo()` / renderer `selection-history`.
- preload와 renderer IPC, `CanvasController`의 기록 갱신, `select-anchor` 출처 표시, 캔버스 script의 포커스 상태.
- 확인: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`.

## 6. 실앱 확인

- `/runtime-test`: Shift-click 3개 → ⌘Z 두 번 → ⇧⌘Z, 빈 곳 클릭 해제 → ⌘Z, Esc → ⌘Z, composer 안 ⌘Z가 입력만 되돌림, app control 선택 후 ⌘Z, reload 후 ⌘Z, 다른 캔버스 후 기록 없음, 메뉴 열린 상태에서 무시.
- 확인: `/runtime-test` 보고서와 스크린샷.

— commit `feat:`

## 7. 문서 승격과 정리

- `docs/PRODUCT.md` §5 item 4 'Selection'에 undo/redo 규칙(영문)을 추가한다. Figma 근거 링크를 기존 Figma 문장 옆에 둔다.
- `docs/ARCHITECTURE.md` §3 'Selection'(기록 수명, 사람 변경 판단)과 §7 App menu 'Undo/Redo'(경로)를 현재 규칙으로 고친다.
- `docs/features/selection-undo/`를 지운다.
- 확인: 변경한 절의 참조(`grep -n "Undo/Redo" docs/ARCHITECTURE.md`)와 `node .agents/skills/verify/scripts/verify.mjs`.

— commit `docs(PRODUCT): …`, `docs(ARCHITECTURE): …` (문서별)
