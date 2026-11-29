# 사이드바 정렬 — design

## 영향 범위

- **앱(renderer)만** 바뀐다. CLI, 스킬, 가이드, app-socket 형식은 바뀌지 않는다. `doan ls`의 순서(경로순)도 그대로다.
- `app/src/renderer/canvasOrder.ts` `sortedCanvases`: 정렬 기준을 인자로 받는 한 곳으로 만든다. canvas-folders가 이 파일을 폴더와 캔버스를 섞는 최근 수정순으로 넓혀 두므로, 이름순을 같은 함수의 두 번째 기준으로 더한다.
- canvas-folders의 `folderTree`(`sidebarGroups.ts`)가 폴더마다 적용할 정렬을 받아 `sortedCanvases`에 넘긴다.
- `app/src/renderer/ShellSidebar.tsx`: 그룹 머리와 폴더 행의 메뉴 버튼과 우클릭 메뉴. 캔버스 행 메뉴(PRODUCT §5 item 1 'Canvas row menu')와 같은 방식이다: 포인터가 행 위에 있거나 키보드 포커스가 행 안에 있거나 메뉴가 열린 동안 상태 슬롯 자리를 차지하고, 슬롯의 접근성 이름은 남는다. Tab으로 행에서 버튼으로 가고, Enter·Space로 열고, Esc로 닫으면 포커스가 버튼으로 돌아온다. 잠금(page lock) 중에는 포커스 순서에 남되 사용할 수 없다.
  - 메뉴 항목: "Sort by" 아래 두 radio 항목(최근 수정순, 이름순), 적용 중인 쪽에 표시. 정확한 문구와 메뉴 모양은 드래프트에서 정한다(`clarify` preset). 부모에게서 받은 정렬인지 직접 고른 정렬인지 메뉴에 드러낼지도 드래프트에서 정한다.
  - 그룹 머리의 메뉴 버튼 이름은 캔버스 행 메뉴처럼 `<그룹 이름> menu`, 폴더 행은 `<폴더 이름> menu`.
- `app/src/restore/uiState.ts` `ShellProject`: 폴더별 정렬을 더한다. 키는 그룹 디렉터리(`.doan/ds`, `.doan/canvases`)와 폴더의 저장소 상대 경로, 값은 이름순(최근 수정순은 기본이라 저장하지 않는다; 부모가 이름순이고 자식이 최근 수정순을 고른 경우만 최근 수정순을 저장한다). 즉 부모와 다른 선택만 저장한다. 모르는 값은 버린다. canvas-folders가 정하는 열린 폴더 경로 목록과 같은 정리 규칙(사라진 폴더)을 쓰며, 같은 한계가 있다: 폴더 이름이 바뀌면 그 폴더의 정렬 저장값은 사라지고 부모를 따른다.
- `app/src/renderer/App.tsx`: 정렬 변경을 `shellProjects`에 저장하는 경로(그룹 닫힘 저장과 같은 경로).

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- `sortedEntries(entries, order)`: 같은 단계의 폴더와 캔버스를 최근 수정순 또는 이름순으로. 이름순은 `Intl.Collator("en", { numeric: true, sensitivity: "base" })`(지금 `canvasOrder.ts`의 `natural`)로 폴더 이름과 캔버스 stem을 비교하고, 같으면 경로.
- `effectiveOrder(path, saved)`: 폴더의 적용 정렬. 자기 저장값, 없으면 가장 가까운 상위 폴더의 저장값, 없으면 그룹의 저장값, 없으면 최근 수정순.
- `chooseOrder(saved, path, order)`: 고른 정렬을 저장값에 반영. 부모의 적용 정렬과 같으면 그 폴더의 저장값을 지운다. 바뀐 폴더 아래의 저장값은 건드리지 않는다.
- `uiState`의 정렬 읽기·쓰기: 모르는 값, 그룹 디렉터리 밖 경로, `.` 세그먼트 경로를 버린다. 저장값이 없으면 필드도 없다.

## postmortem에서 가져온 주의점

- 2026-11-29 "The preset drawer clipped its notice and hid the focused row under a sticky header": 정렬을 바꾼 뒤 포커스된 행이 보이는 자리에 있는지 확인한다.
- 2026-11-17 "A base rule an audit called dead still coloured and positioned the sidebar rows": 그룹 머리에 메뉴 버튼을 더할 때 사이드바 행의 기본 규칙과 겹치는지 computed style로 확인한다(`/design-sync`).
- 2026-11-26 "sidebar memory after a cancelled startup restore"(2026-11 'Recurrence' 항목): 시작 복원이 취소된 뒤에도 정렬 저장값이 적용되고 덮어써지지 않는지, 그룹 닫힘 상태와 같은 경로로 확인한다.

## 형식, 규약, 결정에 미치는 영향

- PRODUCT §5 item 1: "listed newest-modified first within each group" 문장을 폴더별 정렬 규칙으로 바꾸고, 그룹 머리와 폴더 행의 메뉴를 더한다.
- ARCHITECTURE §7 ui-state의 사이드바 저장값(폴더 열림 상태 옆)에 정렬을 더한다.
- JSON Schema, app-socket, CLI, `doan check`, 가이드는 바뀌지 않는다. `/agent-eval`은 필요 없다.

## 읽은 design preset

- `clarify`(메뉴 문구, 버튼 이름). canvas-folders에서 읽은 `harden`의 많은 항목·긴 이름 기준도 정렬된 목록에 그대로 적용한다.

## PoC

- 없음.

## 드래프트 요청

`/design-draft canvas-sort`로 새 드래프트 `.doan/canvases/canvas-sort.html`(캔버스 id `canvas-sort`)을 canvas-folders 드래프트 위에 그린다. 프레임:

- `menu`: 그룹 머리와 폴더 행의 메뉴 버튼(hover, 포커스), 열린 "Sort by" 메뉴(적용 중 표시, 부모에게서 받은 정렬의 표시 여부).
- `name-order`: #433의 숫자 접두사 이름(`000-010-signin`, `010-050a-members`, `020-010b-products-detail`)을 이름순으로 본 Design system과 Canvases. 한 폴더만 최근 수정순으로 따로 정한 모습.
