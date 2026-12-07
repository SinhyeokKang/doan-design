# 선택 undo/redo — design

## 영향 받는 구성 요소

- **app (renderer)**: `CanvasController.ts`가 캔버스별 선택 기록을 갖는다. 사람이 만든 `select`/`clear` 응답을 기록하고, undo/redo 요청을 받으면 기록의 anchor 목록을 `select-anchor`로 보낸다.
- **app (main)**: `index.ts`의 `editHistory`가 Edit > Undo/Redo를 나눈다. 칩 필드면 지금처럼 `historyUndo`/`historyRedo` `beforeinput`을 보낸다. 포커스가 다른 편집 가능한 필드면 `webContents.undo()`/`redo()`를 부른다. 그 밖이면 renderer에 선택 기록 명령을 보낸다.
- **app (canvas script)**: undo/redo 응답이 사람 클릭과 구분되도록 `select-anchor` 응답에 출처를 붙인다. 캔버스 안 포커스가 편집 가능한 필드인지 renderer가 알 수 있어야 한다.
- **CLI·skills·formats**: 바뀌지 않는다. 선택 메시지는 내부 메시지이고 persisted schema, socket, CLI 계약에 없다(ARCHITECTURE §3 'Selection').

## 순수 함수로 뺄 부분 (`/tdd` 대상)

1. **`selectionHistory.ts`** (새 파일, renderer)
   - `type SelectionHistory = { entries: AnchorRequest[][]; index: number }`. `entries[0]`은 캔버스를 열었을 때의 선택(빈 목록 포함)이다.
   - `recordPerson(history, anchors)`: 사람이 만든 새 선택을 `index` 뒤에 붙이고 redo 단계를 버린다. 현재 단계와 같은 목록이면 바꾸지 않는다. 100단계를 넘으면 앞에서 버린다.
   - `undoStep(history)` / `redoStep(history)`: 이동할 단계와 새 `index`를 돌려준다. 없으면 `null`.
   - `skipLost(history, direction)`: 단계의 노드가 전부 사라졌다는 응답을 받았을 때 같은 방향으로 한 단계 더 간다.
   - `sameAnchors(a, b)`: 두 anchor 목록이 같은지 비교한다(순서 포함).
2. **`selectionHistoryAllowed(state)`** (renderer): ⌘Z를 선택 undo로 처리할 수 있는 상태인지 판단한다. Select 도구, 열린 메뉴·popover·dialog 없음(`canvasTool.ts` `OPEN_OVERLAY`), pick·capture·drag·reanchor 없음, 캔버스 페이지, 포커스가 편집 가능한 필드가 아님.
3. **`isPersonSelection(message, pending)`** (renderer): 받은 선택 응답이 사람의 변경인지 판단한다. 클릭과 Esc 응답은 기록하고, `answer`가 있는 응답(reanchor, app control, frame drawer pick, undo/redo 자체)과 `kept`는 기록하지 않는다. frame drawer pick과 Find ⌘Return은 사람의 동작이므로 기록 대상인지 tdd에서 응답 경로를 확인해 고정한다.
4. **`editHistoryRoute(focus)`** (main, `editMenu.ts`처럼 Electron을 import하지 않는 모듈): `"chip" | "field" | "selection"`. 포커스 판단 스크립트 결과를 받아 경로를 정한다.

## 흐름

1. 사람이 선택을 바꾼다 → 캔버스 script가 `select`/`clear`를 보낸다 → controller가 적용한 뒤 `isPersonSelection`이 참이면 `recordPerson(history, anchorRequests(selections))`.
2. ⌘Z → main 메뉴 click → `editHistoryRoute`가 `selection`이면 renderer에 `selection-history {kind}`를 보낸다 → `selectionHistoryAllowed`가 거짓이면 무시한다 → `undoStep`의 anchors로 `select-anchor`를 보낸다(응답 출처 `history`).
3. 응답의 targets가 비어 있으면 `skipLost`로 한 단계 더 간다. 일부만 찾았으면 찾은 목록을 선택으로 적용한다. 기록 단계의 anchor는 그대로 둔다(다음 reload에서 다시 찾을 수 있도록).
4. 빈 목록 단계(선택 없음)로 가는 undo는 `clear` 명령으로 처리한다.

## 기록 수명

- 캔버스별, 메모리 전용이다. ARCHITECTURE §3 'Selection lifetime'의 선택 목록과 같은 곳에서 지운다. root 전환, 다른 캔버스, 캔버스 ID가 바뀐 reload, load 실패에서 지운다. 같은 캔버스 ID의 reload와 이동에서는 유지한다.
- 에이전트의 선택 변경(`controlSelection`), Hand·pick으로 인한 해제, reanchor가 잃은 노드는 기록하지 않는다. `index`는 그대로이므로 그 뒤 ⌘Z는 `entries[index - 1]`로 간다.

## 형식 변경

없다. `select-anchor` 응답의 출처 표시는 내부 메시지(`canvasMessage.ts`)에만 추가하고 schema와 `v`는 그대로다.

## Conventions 영향

없다. ARCHITECTURE §1 'Conventions'와 `doan check` 규칙을 바꾸지 않는다.

## 결정 영향

- ARCHITECTURE §7 App menu의 'Undo/Redo' 규칙을 바꾼다. 칩 필드 → 편집 가능한 필드 → 선택 기록 순으로 나눈다. 메뉴는 여전히 click 항목이고 role이 아니다.
- PRODUCT §5 item 4 'Selection'에 undo/redo 규칙을 추가한다. "There is no marquee, ⌘A or keyboard way to select several."는 그대로 둔다(undo는 선택을 새로 만드는 방법이 아니다).
- 캔버스 iframe은 sandbox OOPIF다(ARCHITECTURE §3 'Canvas rendering'). 캔버스 안 필드에 포커스가 있는지는 renderer의 `document.activeElement`로 알 수 없다(top 문서에서는 iframe 요소다). 캔버스 script가 포커스 상태를 알려야 한다. 캔버스 script는 ⌘ 키를 renderer로 넘기지 않으므로(ARCHITECTURE §7 'Edit > Find…') ⌘Z는 메뉴 accelerator로만 들어온다.

## PoC 의존

- **캔버스 iframe에 포커스가 있을 때 Edit > Undo accelerator가 main 메뉴에 도착하는지**: Find(⌘F)는 도착한다고 기록되어 있다(ARCHITECTURE §7 'Edit > Find…'). ⌘Z도 같다고 가정하지만 확인한 기록은 없다. 첫 task에서 `.scratch/` probe로 확인한다. 도착하지 않으면 캔버스 script가 ⌘Z/⇧⌘Z를 renderer로 넘기는 경로가 필요하고, 그 결정은 사용자에게 묻는다.
- **캔버스 안 편집 가능한 필드(Option-click으로 포커스한 input)에서 ⌘Z**: 지금 `webContents.undo()`가 그 필드에 닿는지 같은 probe로 확인한다.

## 관련 postmortem

- 2026-10 "Alt or pointer exit between a frame/path pick, reload reanchor or canvas click and its selection reply…": 선택 응답과 hover의 seq를 섞으면 선택 응답을 잃는다. undo/redo 명령은 선택 seq로 보내고, 늦게 온 undo 응답이 새 클릭을 덮지 않게 한다. 같은 항목의 Recurrence(comments-ui): 보낸 명령을 응답 수락으로 보지 않는다. 기록 `index`는 응답을 적용한 뒤에 옮긴다.
- 2026-11 "a canvas that replaced its own document at the same URL… ignored clicks": 같은 URL의 새 문서 토큰은 seq를 초기화하고 reanchor한다. 이 경우 기록은 유지하되 대기 중인 undo는 버린다.
- 2026-10 "Undo of a removal stayed valid while the next removal was being saved": 대기 중인 undo가 다음 동작에 밀렸으면 그 undo는 무효다. undo 응답 전에 사람이 다른 선택을 만들면 그 응답을 버린다.

## 한계 (기록만)

- 같은 anchor가 reload 뒤 다른 노드를 가리킬 수 있다(`data-doan-id` 없이 selector만 있는 요소). reload 재anchor와 같은 한계다(ARCHITECTURE §3 'Selection lifetime').
- 사람이 연속으로 같은 노드를 Shift-click으로 넣고 빼면 단계가 두 개 생긴다. Figma와 같다.

## UI draft

새 화면이나 시각 요소가 없다. `/design-draft`는 건너뛴다. 상태 알림 문구는 기존 "N selected"를 그대로 쓴다.
