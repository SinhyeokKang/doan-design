# sidebar-project-order — design

## 영향받는 부분

- **앱 renderer**: `ShellSidebar.tsx`(프로젝트 행 포인터 드래그, 놓일 자리 표시, 키보드 대안), `App.tsx`(순서 변경 요청과 낙관적 반영), `styles.css`(드래그 중 행과 놓일 자리 표시).
- **앱 main**: `shell.ts`(새 IPC로 받은 순서를 검증하고 `reorder`와 `store`로 저장), `folderStore.ts`(쓰기 경로는 그대로), preload와 IPC 채널 하나(`folders:reorder`).
- **형식**: `folders.json`은 그대로 경로 `string[]`이다. 순서만 바뀐다. 스키마, `v`, fixture 변화 없음. 더 오래된 앱도 그대로 읽는다(ARCHITECTURE: `auto-folders.json`을 따로 둔 이유와 같은 조건).
- **CLI, 스킬, app-socket**: 바뀌지 않는다. `doan remove`가 쓰는 `groupProjects`는 순서와 무관한 조회만 한다.

## 순서의 정본

- 정본은 main이 가진 `folders` Map의 삽입 순서와 `folders.json`이다(`shell.ts:124`). renderer는 `groupProjects`로 카드 순서를 "카드의 루트가 처음 나오는 위치"로 정한다(`homeCards.ts:21-34`).
- 프로젝트 하나를 옮기면, 그 카드의 모든 루트(숨은 자동 등록 worktree 포함)를 원래 상대 순서 그대로 한 덩어리로 빼서 목표 카드의 첫 루트 앞(또는 마지막 카드 뒤)에 넣은 새 `string[]`을 만든다. 다른 카드의 루트 상대 순서는 바뀌지 않는다.
- renderer는 새 순서를 바로 그리고(낙관적), main에 `folders:reorder(paths)`를 보낸다. main은 받은 목록이 지금 목록과 같은 집합일 때만 받아들인다. 그 사이 추가·제거·Locate가 있었으면 거부하고 지금 목록을 다시 보낸다(`onFolders`). 그러면 renderer는 main 목록으로 되돌아간다.
- main은 `reorder(paths)`로 Map을 다시 짜고 `store.write`로 저장한다. 실패하면 기존 `folders:save-failed` 경로를 그대로 탄다(ARCHITECTURE `folders.json` 항목).

## 순수 함수 (`/tdd` 대상)

- `moveProject(entries, cards, fromKey, toIndex): string[]` (`renderer/projectOrder.ts`): 위 규칙의 새 루트 순서. 경계: 맨 앞, 맨 뒤, 제자리(같은 목록 반환), 숨은 루트가 섞인 카드, 루트가 흩어진 카드(등록 중 끼어든 경우)도 한 덩어리로 모은다.
- `projectDropSlot(pointerY, slots): number` (`renderer/projectOrder.ts`): 각 프로젝트 블록(펼친 캔버스 행 포함)의 위·아래 경계로 놓일 자리 번호. 블록 위 절반이면 그 앞, 아래 절반이면 그 뒤.
- `projectDrag` 상태 함수(`idle → pressed → dragging → dropped|cancelled`): 4 px 문턱, Escape 취소, 포인터 캡처 잃음, 창 blur, 목록 변경 시 취소.
- main 쪽 `acceptOrder(current, next): boolean` (`main/folders.ts`): 같은 집합이고 중복이 없을 때만 참.

## 드래그 표시

- 놓일 자리는 삽입선 하나로 보여 준다(사용자 결정). 다른 행은 비켜나지 않는다.
- 삽입선은 패널 resize 핸들의 바와 같은 모양을 가로로 눕힌 것이다(사용자 결정: "우리 드래그 바"). `.doan-panel-handle::after`(`styles.css:1896-1897`)처럼 두께 `--space-1`(4 px), `linear-gradient(to right, transparent, var(--affordance-accent), transparent)`, 불투명도 0.7이고 행 사이 간격의 가운데에 놓인다. forced colors에서는 그라디언트 대신 `Highlight` 단색이다.
- 끄는 행은 원래 자리에 흐리게 남고, 포인터를 따라 행 모양의 고스트가 움직인다. 사이드바 위아래 끝 24 px 안에서는 사이드바가 스크롤된다.
- 동작 줄이기(reduced motion)에서는 고스트 없이 삽입선만 보인다.

## 키보드 대안

- 프로젝트 메뉴(행 메뉴 버튼과 우클릭, PRODUCT §5 item 1 'Right-click menus')에 Move Up / Move Down을 둔다(사용자 결정). 단축키는 두지 않는다. 메뉴는 이미 키보드와 VoiceOver로 닿고, 사이드바 트리의 ↑↓·←→ 키와 겹치지 않는다.
- 맨 위 프로젝트의 Move Up, 맨 아래의 Move Down은 비활성이다. 프로젝트가 하나면 둘 다 비활성이다. 메뉴의 기존 항목(Overview, Show in Finder, Project Settings, Remove from Doan) 사이 어디에 둘지와 문구는 `clarify` 프리셋을 읽고 드래프트에서 정한다.
- 옮긴 뒤 메뉴가 닫히면 포커스는 옮긴 프로젝트 행의 메뉴 버튼으로 돌아간다(지금 메뉴 닫힘 규칙).

## 포인터 드래그를 쓰는 이유

- HTML5 drag를 쓰지 않는다. 캔버스 행 칩 드래그가 HTML5 drag(`canvasChipDrag.ts`)이고 composer가 그 drop을 받는다. 같은 방식을 쓰면 composer와 창의 파일 드롭 거부(`App.tsx:1595-1606`)가 프로젝트 드래그를 따로 걸러야 한다. 포인터 드래그는 사이드바 안에서 끝나므로 다른 drop 대상과 섞이지 않는다(완료 조건 7).
- 포인터 드래그 패턴은 이미 있다: `beginPointerChipDrag`(`canvasChipDrag.ts:85`), 사이드바 `ResizeHandle`.

## 관례·결정 영향

- ARCHITECTURE §1 관례, `doan check` 규칙 변화 없음.
- 구조 결정(서빙 범위, 샌드박스, GitHub 토큰, git 명령) 영향 없음.
- PRODUCT §5 item 1에 프로젝트 순서 문장이 새로 생긴다(승격 작업).

## POSTMORTEM에서 가져온 함정

- 2026-10-25 "Removing the remembered row removed a card from keyboard navigation": 순서를 바꾼 뒤에도 키보드 탐색 대상에서 카드가 빠지지 않아야 한다. 옮긴 행에 포커스를 남긴다.
- 2026-11-06 "The project row chevron stayed after a click until something else took focus": 드래그를 끝낸 뒤 chevron·hover 상태가 남지 않게 한다.
- 2026-11-07 "Reading saved roots as real paths dropped root-keyed memory …": 순서 저장은 루트 문자열을 그대로 쓴다. 정규화하지 않는다.
- 2026-11-17 "A base rule an audit called dead still coloured and positioned the sidebar rows": 드래그 중 행 스타일은 기존 `.shell-side .row` 규칙 위에 더한다.
- 2026-11-29 "Exported viewer drags waited for primary releases Chrome never delivered": 포인터 해제를 놓치면 드래그가 남는다. `lostpointercapture`, 창 blur에서 취소한다.

## PoC 의존

- 없다. 포인터 드래그와 `folders.json` 쓰기는 이미 쓰는 방식이다.

## 한계 (기록만)

- 저장 실패 뒤 재시작하면 이전 순서로 돌아올 수 있다(지금 토스트 문구가 이미 말한다).
