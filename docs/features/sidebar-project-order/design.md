# sidebar-project-order — design

## 영향받는 부분

- **앱 renderer**: `ShellSidebar.tsx`(프로젝트 행 포인터 드래그, 삽입선, 고스트, 메뉴 항목, status 알림, 포커스), `App.tsx`(순서 변경 요청, 전역 Escape가 드래그 중에는 페이지를 떠나지 않음), `styles.css`(흐린 블록, 고스트, 삽입선, 드래그 덮개).
- **앱 main**: `shell.ts`에 순서를 바꾸는 메서드 하나(Electron 없이, `remove`와 같은 순서로 동작). IPC 검증은 `index.ts`의 `handle(...)`(`fromWindow`, 문자열 배열, 중복 없음; `folders:remove`와 같은 방식), `senderAllowed.ts`의 `mainOnly`에 `folders:reorder` 추가, preload에 메서드 하나.
- **디자인 문서**: DESIGN.md 'Accent places' 표와 `app/src/renderer/ds/checks.test.ts`의 `violetAllowed`에 삽입선 선택자를 더한다. 사이드바의 첫 accent 자리다(지금 규칙: "Sidebar selection and hover use neutral").
- **형식**: `folders.json`은 그대로 경로 `string[]`이다. 순서만 바뀐다. 스키마, `v`, fixture 변화 없음. 더 오래된 앱도 그대로 읽는다. `auto-folders.json`은 순서를 `folders`에서 가져오고 표시는 그대로라서 다시 쓰이지 않는다(`writeMarks`의 같은 텍스트 생략).
- **CLI, 스킬, app-socket**: 바뀌지 않는다.

## 순서의 정본과 흐름

- 정본은 main이 가진 `folders` Map의 삽입 순서와 `folders.json`이다(`shell.ts:124`). renderer는 `groupProjects`로 카드 순서를 "카드의 루트가 처음 나오는 위치"로 정한다(`homeCards.ts:21-34`).
- 사이드바 `cards`는 `shownFolders`가 거른 `entries`로 만든다(`App.tsx:1073`, `shellNavigation.ts:38`). 목록에서 숨은 자동 등록 루트(읽는 중, 초기화 안 됨, 찾을 수 없음)는 여기 없다. 그래서 새 순서는 반드시 숨은 루트까지 담은 `allEntries`와 `groupProjects(allEntries, lastCommon)`로 만든다. 카드는 key로 찾는다(`App.tsx:1098` 패턴). 놓은 시점의 `allEntriesRef`를 쓴다.
- 놓을 자리는 화면에 보이는 카드 기준이다. 목표가 "보이는 카드 i의 앞"이면, 옮기는 카드의 모든 루트(숨은 루트 포함)를 원래 상대 순서 그대로 한 덩어리로 빼서 보이는 카드 i의 첫 루트 바로 앞에 넣는다(끝이면 맨 뒤). 다른 카드의 루트 상대 순서는 바뀌지 않는다. 전부 숨은 카드가 사이에 있어도 Move Up이 화면에서 항상 한 칸 움직인다.
- renderer는 화면을 먼저 바꾸지 않는다. `folders:reorder(paths)`를 보내고 main의 push(`onFolders`)를 기다린다. main은 동기로 `acceptOrder` → `reorder` → `onChange(entries())`를 한 뒤 `store.replace`를 await한다(`remove`와 같은 순서). 집합이 다르면 아무것도 하지 않고 거부한다. 그러면 드롭은 아무 일도 없던 것이 된다(완료 조건 5, 한계).
- `acceptOrder` 검사는 shell 메서드 안에도 둔다. 기존 `reorder`(`shell.ts:319`)는 목록에 없는 폴더를 detach 없이 Map에서 빼므로, 다른 집합을 그대로 넘기면 watcher가 샌다.
- `onChange`에 순서만 바뀐 목록이 와도 부작용이 없는지 확인한다(`index.ts:910-935`의 `folderRefreshes`, 썸네일, 프로토타입).
- 저장 실패는 기존 `folders:save-failed` 경로를 그대로 탄다. Retry(`saveAgain`)는 `store.list()`를 쓰므로 바뀐 순서를 쓴다.
- Quick Open은 카드가 아니라 루트 순서(`entries`)를 따른다. 루트가 흩어진 다른 카드가 있으면 두 순서가 다를 수 있다(한계). 옮긴 카드의 루트는 한 덩어리로 모이므로 옮긴 프로젝트 자체는 맞는다.

## 순수 함수 (`/tdd` 대상, 모두 `renderer/projectOrder.ts`와 `projectOrder.test.ts`, `acceptOrder`만 main)

- `moveProject(allEntries, cards, visibleKeys, fromKey, toVisibleIndex): string[]`: 위 규칙의 새 루트 순서. 경계: 맨 앞, 맨 뒤, 제자리(같은 목록), 숨은 루트가 섞인 카드, `reconcileProjects`가 뺀 숨은 루트, 루트가 흩어진 카드도 한 덩어리로 모음, 전부 숨은 카드가 사이에 있음.
- `projectDropSlot(pointerY, blocks, viewport): number | null`: 각 프로젝트 블록(펼친 자식 행 포함)의 보이는 경계로 놓일 자리 번호. 블록 위 절반이면 앞, 아래 절반이면 뒤. 펼친 큰 블록은 보이는 경계만 후보로 삼고, 둘 다 안 보이면 `null`(선 숨김, 자동 스크롤에 맡김). 사이드바 안 Search·Home 행·Projects 제목 위는 첫 자리, 마지막 블록 아래 여백은 끝 자리, 제자리(끄는 블록 바로 앞·뒤)는 `null`, 사이드바 열 밖은 `null`.
- `projectDrag` 상태 함수(`idle → pressed → dragging → dropped | cancelled`): 4 px 문턱, 시작 금지 조건(주 버튼 아님, 컨트롤 위, 메뉴 열림, 프로젝트 하나, 잠금, 카드 구성 미정), Escape, `lostpointercapture`, 창 blur, 같은 포인터의 다음 press, `buttons & 1 === 0`인 move, ⌘B, 잠금 시작, 프로젝트 집합 변경과 끄는 프로젝트 사라짐에서 취소. 레이아웃 변화는 취소가 아니라 슬롯만 다시 계산. 드래그 뒤 따라오는 click 억제 여부를 결과로 낸다.
- `cardsSettled(allEntries)`: 읽는 중이고 `lastCommon`이 없는 루트가 있으면 거짓(`groupRoots`가 `null`을 내는 조건과 같음).
- `acceptOrder(current, next): boolean` (`main/folders.ts`): 같은 집합이고 중복이 없을 때만 참.

## 드래그 표시

- 놓일 자리는 삽입선 하나로 보여 준다(사용자 결정). 다른 행은 비켜나지 않는다.
- 삽입선은 패널 resize 핸들의 바를 가로로 눕힌 모양이다(사용자 결정: "우리 드래그 바"). `.doan-panel-handle::after`(`styles.css:1896-1897`)처럼 두께 `--space-1`(4 px), `linear-gradient(to right, transparent, var(--affordance-accent), transparent)`, 불투명도 0.7이고 행 사이 간격의 가운데에 놓인다. 첫 자리 위 간격은 4 px뿐이라 양 끝 위치는 드래프트에서 정한다. forced colors에서는 그라디언트 대신 `Highlight` 단색이다.
- 끄는 프로젝트 블록 전체(프로젝트 행과 펼친 자식 행)가 원래 자리에 흐리게 남는다(불투명도 0.4). 고스트는 누른 프로젝트 행의 원래 폭 그대로이고, 칩 재질이 아니라 사이드바 행 자체의 모습(사이드바 바탕 위 hover 채움, 같은 썸네일과 이름 잉크, 32 px, 8 px 모서리)이다. 썸네일과 이름만 보이고 worktree switch와 메뉴 버튼은 빠진다. 다른 행 위에 떠 보이도록 `--shadow-floating`을 쓰고, 채움은 불투명한 행 채움(`--bg-app` 위 `--affordance-backdrop-hover`)이며 고스트 전체가 불투명도 0.8이다(블러 PoC 실패에 따른 사용자 결정 대체안). `prefers-reduced-transparency: reduce`와 forced colors에서는 불투명도 1이다. 누른 지점은 가로·세로 모두 포인터 아래에 남는다. forced colors에서는 1 px `CanvasText` 테두리를 가진다.
- 블러 PoC 결과(tasks 2): 격리한 dev 앱(Electron 45, 창 1100×720, 네이티브 `screencapture -l`과 `capturePage` 둘 다)에서 80% 흰 채움 + `backdrop-filter: blur(var(--blur-sm))`(계산값 `blur(8px)`) 고스트를 프로젝트 행 위에 띄웠다. (a) 사이드바 안(`.shell-side`의 absolute 자식): 아래 행 글자가 선명했다(블러 없음, 사이드바 폭에서 잘림). (b) 창 루트의 고정 레이어(`body`의 fixed 자식): 역시 선명했다. 둘 다 안 되므로 위 대체안으로 정했고 드래프트 고스트를 그에 맞게 고쳤다. 스크린샷: `.scratch/sidebar-project-order/blur/{inside,root}-native.png`(커밋하지 않음), probe `.scratch/sidebar-project-order/blur-poc.ts`.
- 드래그 중에는 다른 행의 hover 채움, chevron, 메뉴 버튼이 나타나지 않고, 접힌 프로젝트를 펼치는 spring-loading도 없다. 캔버스 iframe 위로 지나가도 포인터를 잃지 않게 resize와 같은 덮개(`.doan-resize-cover` 방식)를 두고, 커서는 `default` 그대로 둔다(not-allowed나 Finder식 'poof'는 쓰지 않는다: Remove로 읽히면 안 된다).
- 고스트는 동작 줄이기에서도 남는다. 포인터를 따라가는 것은 직접 조작이다. 놓거나 취소할 때 날아가거나 돌아오는 애니메이션은 두지 않는다.
- 자동 스크롤은 사이드바 위아래 끝 24 px 안에서 끝에 가까울수록 빠르고, 포인터가 끝을 넘어도 계속된다. pointermove가 멈춰도 돌도록 rAF 루프로 한다.
- 전역 Escape 핸들러(`App.tsx` ~1588)는 `defaultPrevented`만 보고 Add Projects·Project Settings를 떠난다. 드래그 중 Escape는 capture 단계 keydown에서 `preventDefault`한다. 드래그 중 `contextmenu`도 막는다.

## 메뉴와 알림

- 프로젝트 메뉴(행 메뉴 버튼과 우클릭, PRODUCT §5 item 1 'Right-click menus')에 Move Up / Move Down을 둔다(사용자 결정, 라벨 확정, Title Case). 단축키는 두지 않는다. 위치는 드래프트에서 정하되, Move Down이 Remove from Doan에 붙지 않게 separator로 묶는다(권장: Project Settings와 Remove from Doan 사이).
- 비활성: 맨 위의 Move Up, 맨 아래의 Move Down, 프로젝트 하나일 때 둘 다, 페이지 잠금 중(메뉴 자체는 지금처럼 열린다), 카드 구성이 정해지지 않았을 때.
- 알림(사용자 결정): 사이드바에 화면에 보이지 않는 `role="status"`를 두고 결과를 읽어 준다(문구는 `clarify` 프리셋을 읽고 쓴다). 메뉴로 옮긴 경우에만 기존 `.shell-project-row.flash`(2.4 s, Add Projects 강조)를 옮긴 행에 띄운다. 포인터로 놓은 경우는 결과가 눈앞에 있어 flash가 없다.

## 포커스

- React가 포커스된 행의 DOM을 옮기면 포커스가 body로 떨어진다(`ShellSidebar.tsx:480` 주석 "Moving a focused row in the DOM drops its focus"). 기존 `sortKey` 복원 effect의 key에 `cards.map(c => c.key)`를 넣어 그 경로를 재사용한다.
- 포인터로 놓으면 옮긴 프로젝트 행이 포커스와 roving 대상이 된다. 메뉴로 옮기면 메뉴 닫힘 규칙대로 옮긴 행의 메뉴 버튼으로 돌아간다. 옮긴 행은 `scrollIntoView({ block: "nearest" })`로 보이게 한다.
- jsdom은 DOM 이동 중 포커스 동작을 보장하지 못하므로, 위·아래 양방향 이동 뒤 `document.activeElement`는 `/runtime-test`에서 본다.

## 포인터 드래그를 쓰는 이유

- HTML5 drag를 쓰지 않는다. 캔버스 행 칩 드래그가 HTML5 drag(`canvasChipDrag.ts`)이고 composer가 그 drop을 받는다. 같은 방식을 쓰면 composer와 창의 파일 드롭 거부(`App.tsx:1595-1606`)가 프로젝트 드래그를 따로 걸러야 한다. 포인터 드래그는 사이드바 안에서 끝나므로 다른 drop 대상과 섞이지 않는다.
- 포인터 드래그 패턴은 이미 있다: `beginPointerChipDrag`(`canvasChipDrag.ts:85`), 사이드바 `ResizeHandle`.

## 관례·결정 영향

- ARCHITECTURE §1 관례, `doan check` 규칙 변화 없음.
- 구조 결정(서빙 범위, 샌드박스, GitHub 토큰, git 명령) 영향 없음.
- PRODUCT §5 item 1에 프로젝트 순서 문장이 새로 생기고, DESIGN.md에 사이드바 accent 자리가 생긴다(승격 작업).

## POSTMORTEM에서 가져온 함정

- 2026-10-25 "Removing the remembered row removed a card from keyboard navigation": 옮긴 뒤에도 키보드 탐색에서 카드가 빠지지 않아야 한다.
- 2026-11-06 "The project row chevron stayed after a click until something else took focus": 드래그를 끝낸 뒤 chevron·hover 상태가 남지 않게 한다.
- 2026-11-07 "Reading saved roots as real paths dropped root-keyed memory …": 순서 저장은 루트 문자열을 그대로 쓴다. 정규화하지 않는다.
- 2026-11-17 "Removing a project or trashing a canvas left state keyed by it behind": 숨은 루트를 빠뜨린 목록으로 계산하면 안 된다. `allEntries`로 계산한다.
- 2026-11-17 "A base rule an audit called dead still coloured and positioned the sidebar rows": 드래그 중 행 스타일은 기존 `.shell-side .row` 규칙 위에 더한다.
- 2026-11-29 "Exported viewer drags waited for primary releases Chrome never delivered": 포인터 해제를 놓치면 드래그가 남는다. 다음 press, 버튼이 떨어진 move, `lostpointercapture`, blur에서 끝내고 드래그 중 `contextmenu`를 막는다. 혼합 버튼 동작은 CDP로 재현되지 않으므로 native 입력으로 본다.

## PoC 의존

- 고스트의 배경 블러는 PoC에서 사이드바 열 위에서 효과가 없었다('드래그 표시'의 PoC 결과). 대체안으로 구현한다. 포인터 드래그와 `folders.json` 쓰기는 이미 쓰는 방식이라 PoC가 필요 없다.

## 한계 (기록만)

- 놓은 사이 목록이 바뀌어 main이 거부하면 드롭이 설명 없이 되돌아간다(드문 경합).
- 메뉴로 여러 칸 옮기려면 메뉴를 여러 번 열어야 한다.
- 저장 실패 뒤 재시작하면 이전 순서로 돌아올 수 있다(지금 토스트 문구가 이미 말한다).
- Quick Open은 루트 순서를 따르므로, 루트가 흩어진 카드가 있으면 사이드바 카드 순서와 다를 수 있다.

## 드래프트 요청

- 캔버스 `.doan/canvases/sidebar-project-order.html`, id `sidebar-project-order`. 새 파일이다. 사이드바는 출시된 화면이므로 `docs/design/shell.md`와 `ShellSidebar.tsx`·`styles.css`대로 베끼고, 새로 그리는 것은 아래 상태뿐이다. 그리는 범위는 사이드바와 옆 본문 가장자리 정도면 된다(Home 화면 기준).
- 프레임(모두 프로젝트 넷 이상, 하나는 펼친 상태와 worktree switch, 하나는 문제 행):
  1. `drag-between`: 접힌 프로젝트를 두 프로젝트 사이로 끄는 중. 흐린 원래 블록, 고스트(썸네일과 이름만), 삽입선, 다른 행에 hover·chevron·메뉴 버튼이 없음.
  2. `drag-slots`: 놓일 자리의 위치 타일. 펼친 프로젝트 블록 앞·뒤의 삽입선, 첫 자리(Projects 제목 아래 첫 프로젝트 위, 간격 4 px뿐), 끝 자리(마지막 블록 아래), 제자리와 사이드바 밖에서는 삽입선 없음, 펼친 블록 전체가 흐려진 모습, forced colors의 `Highlight` 단색 삽입선.
  3. `menu-move`: 프로젝트 메뉴의 Move Up / Move Down과 separator 위치. 일반, 맨 위 프로젝트(Move Up 비활성), 맨 아래(Move Down 비활성), 페이지 잠금 중(둘 다 비활성, 메뉴는 열림) 타일.
  4. `moved`: 메뉴로 옮긴 직후. 옮긴 행의 flash와 메뉴 버튼의 포커스 링, status 알림 문장(화면에는 안 보이므로 주석으로 문구 표기). 포인터로 놓은 직후(flash 없음, 행 포커스)도 타일로.
- 제약: 삽입선은 design '드래그 표시'의 값(4 px, `transparent → --affordance-accent → transparent`, 0.7). 고스트·흐린 블록의 불투명도와 그림자는 기존 토큰에서 고르고, 맞는 토큰이 없으면 리포트에 상수로 적는다. status 알림 문구는 `clarify` 프리셋을 읽고 쓴다.
- 확정: 사용자가 2026-12-03 드래프트 `7e55130d8`(`.doan/canvases/sidebar-project-order.html`)을 확정했다. 리뷰를 거쳐 바뀐 점: 고스트는 누른 행의 폭과 행 모습 그대로, `--shadow-floating`, 약 80% 반투명 채움 + `--blur-sm` 유리(내용 0.8), 블러가 안 되면 불투명 행 채움 + 전체 0.8. 흐린 원래 블록 0.4, 삽입선 0.7은 컴포넌트 상수. Move Up / Move Down은 Project Settings와 Remove from Doan 사이에 양쪽 separator와 ArrowUp/ArrowDown 아이콘. 알림 문장은 "<project> moved to position <n> of <total>."
