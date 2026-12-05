# 설계

## 영향 범위

- **App(`App.tsx`)**: 전체 접기의 대상 계산과 실행을 둔다. 접힘 상태는 App의 `shellProjects`(`ShellProject.expanded`·`collapsed`, `updateShellProjects`)가 갖고 ui-state에 저장된다. 사이드바를 숨기면 `ShellSidebar`가 unmount되므로 사이드바에 두면 숨김 상태에서 동작하지 않는다. ⌥L keydown 처리, 메뉴 명령 처리, 메뉴 입력 전송도 App에 둔다.
- **`ShellSidebar.tsx`**: heading 줄에 두 버튼을 그리고 App에서 받은 콜백(전체 접기, `openAddProjects`)과 표시 여부를 쓴다. 포커스 이동과 status 알림.
- **`styles.css`**: heading 줄에 새 wrapper 클래스를 둔다. `.shell-projects-heading`은 Settings 사이드바 heading도 쓰므로 flex를 이 클래스에 주지 않고, h2의 heading 의미는 그대로 둔다. 버튼은 `--size-control-xs`(24px)에 16px 아이콘이라 heading 높이 24px과 아래 4px(`docs/design/shell.md`의 측정값)가 바뀌지 않는다. `.shell-projects-heading`의 글자는 10px/16px·`.08em`에서 caption type 토큰(12px/16px, `--type-caption-letter-spacing`)으로 바꾼다. 줄 높이가 16px로 같아 heading 높이는 그대로이고, 같은 클래스를 쓰는 Settings 사이드바 heading에도 적용된다(사용자 결정). heading 아래 margin은 4px에서 `--space-2`(8px)로 넓힌다(사용자 결정, Settings heading 포함). 첫 프로젝트 블록 위치와 첫 insertion line 자리가 4px 내려가므로 `docs/design/shell.md`의 heading·간격 측정값은 design-sync에서 고친다.
- **main(`index.ts`)**: View 메뉴의 Hide Sidebar 바로 아래, 같은 묶음에 "Collapse All Projects"(단축키 표시 없음). `MenuCommand` 유니온과 `menuCommand()`의 `to`(App)에 새 명령. `MenuInputs`에 플래그 `collapsible`, `MENU_FLAGS`와 `setMenuInputs`의 같음 비교 갱신.
- **`menuState.ts`**: "Collapse All Projects" 활성.
- 형식·CLI 변경 없음.

## 동작

- **남길 경로**: 캔버스 화면은 `loadedRoot`의 프로젝트 행, 열린 캔버스가 든 group, 그 캔버스의 폴더 체인. Overview 화면은 `loadedRoot`의 프로젝트 행만. Home·Add Projects·Project Settings는 없다. 불러온 프로젝트는 `loadedRoot`가 `card.rows`에 든 프로젝트 카드(worktree 묶음 전체)다. Home·Add Projects·Project Settings에서는 대상에 넣고, 그 접힘은 지금 chevron과 같이 `collapsed`로 처리해 불러온 동안만 유지한다(`discloseProject`와 같은 경로).
- **대상**: 남길 경로 밖에서 펼쳐진 행. 프로젝트는 `projectExpanded(project, loadedRoot)`가 참이고 목록을 읽은(`listed`) 것, group과 폴더는 지금 tree 펼침 상태(device-local)가 펼침인 것. 문제·Missing·읽는 중 프로젝트는 대상이 아니고 저장값도 건드리지 않는다. 각 프로젝트 대상에 `touchFold(key)`를 불러, 복원보다 먼저 온 접기가 복원 결과에 덮이지 않게 한다. group·폴더 펼침도 같은 복원 경합이 있는지 구현 전에 확인한다.
- **버튼 표시**: 남길 경로 밖에서 화면에 보이는 펼쳐진 행이 하나 이상이면 보인다(사용자 결정). 접을 때는 접힌 부모 안에 숨어 있던 펼쳐진 group·폴더도 대상에 넣어, 다시 펼치면 안쪽이 접힌 채 나온다. 열린 캔버스 행의 대화 목록(`conversations.fold`)은 대상이 아니다(사용자 결정). hover로 숨기지 않는다. "+"가 줄 끝이라 전체 접기가 사라져도 "+"는 움직이지 않는다.
- **포커스**: 포커스가 있던 전체 접기 버튼이 사라지면(버튼·⌥L·메뉴 어느 경로든) "+"로 옮긴다. 접혀 사라지는 행에 있던 포커스는 기존 행 복구(`ownedFocus`·`recoveryKey`)가 가장 가까운 보이는 조상 행으로 옮긴다. 그 밖에는 옮기지 않는다. 접히는 프로젝트의 열린 행 메뉴는 기존 규칙대로 닫힌다.
- **알림**: 사이드바의 `role="status"`(순서 이동 알림에 쓰는 것)에 "Projects collapsed."를 넣는다.
- **⌥L**: App이 main window의 `keydown`에서 `code === "KeyL"`, `altKey`만 눌림(⌘·Ctrl·Shift 없음), `!isComposing`, `keyCode !== 229`, `!defaultPrevented`, 편집 가능한 대상이 아님(`editableTarget`), 열린 overlay 안이 아님(`inOpenOverlay`), modal·first run이 아님, Settings 페이지가 아님일 때 실행하고 `preventDefault`한다. `repeat`은 같은 결과라 허용한다. macOS에서 ⌥L의 `key`는 "¬"이므로 `code`로 판정한다. 메뉴에는 단축키를 등록하지 않는다: Electron 45.3.4의 `registerAccelerator`는 `@platform linux,win32`라 macOS에서 등록하면 입력란의 ⌥L도 메뉴가 가로챈다(PRODUCT 'Zoom controller'의 ⇧2와 같은 선례).
- **메뉴 활성**: `collapsible`(대상이 있음)이고, Settings 페이지가 아니며(Project Settings는 켜짐, `projectSettings`로 구분), modal·first run·`prototypeFocused`가 아닐 때. 메뉴 Screen 값 `home`, `workspace`, `canvas`, `addProjects`, Project Settings에서 켜질 수 있다. 사이드바 숨김·페이지 잠금은 끄지 않는다.
- **드래그 중**: ⌥L·메뉴는 진행 중인 프로젝트 드래그를 취소한 뒤 접는다(PRODUCT 'Project order'의 취소 목록에 더한다).
- **"+"**: TopBar의 `addProjects` prop이 부르는 `openAddProjects`를 그대로 부른다. 비활성은 header의 `pageLocked`(`unavailable`)와 modal 조건과 같고, 잠겨 꺼지면 tooltip이 잠금 이유이고 `aria-describedby`가 사이드바의 `lock.id`를 가리킨다. Add Projects 페이지에서는 header 탭과 같이 그 페이지에 머문다.
- **문구**: 버튼 이름 "Collapse all projects", "Add Projects". 전체 접기 tooltip은 이름 + `doan-kbd` chip "⌥L"(⌘B tooltip의 `has-key` 형식). 메뉴 "Collapse All Projects"(Hide Sidebar·Show UI와 같은 대문자 표기). "all"은 캔버스·Overview에서 불러온 프로젝트를 빼지만, 피그마의 같은 예외와 같고 Home에서는 실제로 전부라 그대로 둔다. clarify preset 기준: 동작을 동사와 대상으로 말한다. 알림 "Projects collapsed."는 개수 없이 짧게 둔다.
- **아이콘**: 전체 접기 `ChevronsDownUp`(lucide-react 1.61.0, 행의 `ChevronDown`과 구별된다), "+"는 `Plus`, 둘 다 16px(사용자 확인).

## 순수 함수 (`/tdd` 대상)

- `keepPath(screen, loadedRoot, openCanvas)`: 남길 프로젝트·group·폴더 키.
- `collapseTargets(cards, shellProjects, treeExpansion, keepPath)`: 접을 프로젝트·group·폴더 키. 숨은 펼침 포함.
- `canCollapseAll(...)`: 남길 경로 밖에서 보이는 펼쳐진 행이 있는지(버튼 표시와 메뉴 활성). App의 실행과 메뉴 입력(`collapsible`)이 같은 함수를 쓴다.
- `isCollapseShortcut(event, state)`: 위 '⌥L'의 판정.
- `menuState`: "Collapse All Projects" 활성.

## 형식

변경 없음. 접힘 저장은 지금 ui-state를 그대로 쓴다.

## 관례·결정 영향

- PRODUCT §5 item 1의 "only that chevron (or ←/→) folds or unfolds a project" 규칙과 폴더·group 접기 규칙에 전체 접기라는 두 번째 접는 길이 생긴다. 사이드바 숨김 bullet(⌘B) 옆에 ⌥L과 View 메뉴 항목을 적는다. 'Project order'의 드래그 취소 목록에 전체 접기를 더한다.
- ARCHITECTURE §7 'App menu'에 "Collapse All Projects는 메뉴에 단축키를 두지 않고 렌더러가 ⌥L을 처리한다(macOS에서 등록하면 입력란의 ⌥ 문자를 가로챈다)"를 한 줄 적는다.
- `doan check` 규칙 변경 없음.

## draft

- canvas: `.doan/canvases/00-upcoming/sidebar-projects-actions.html`, id `sidebar-projects-actions`. 구현 PR의 마지막 문서 정리에서 `01-shell/`로 옮긴다.
- frame `heading-actions` "Projects heading with both actions": 펼쳐진 프로젝트가 있어 두 버튼이 보이는 사이드바.
- frame `heading-add-only` "Projects heading, nothing to collapse": 캔버스 화면에서 열린 캔버스까지의 경로만 펼쳐져 "+"만 보이는 사이드바.
- frame `heading-focus` "Keyboard focus and tooltip": 전체 접기 버튼의 포커스 링과 tooltip(이름 + ⌥L chip).
- frame `heading-locked-narrow` "Page lock at the narrowest sidebar": 최소 폭(180px)에서 페이지 잠금으로 "+"가 꺼지고 전체 접기는 켜진 상태.
- 사이드바의 다른 부분은 출시된 화면(`01-shell/` 최신 draft와 `ShellSidebar.tsx`)을 복사한다.
- 사용자가 앱에서 확인했다(2026-12-05): 아이콘 `ChevronsDownUp`·`Plus` 16px(24px 누르는 영역), heading 레이블 caption type 12px, heading 아래 8px, 네 frame의 상태와 note.

## 회고에서 가져온 함정

- 2026-10-27 'Shell navigation shortcuts lost destination ownership and recovery access': 메뉴 활성과 App 실행이 같은 `collapseTargets`를 쓴다.
- 2026-12-03 'A dragged sidebar project row kept its hover fill and chevron under pointer capture': heading 줄 버튼이 프로젝트 행 드래그 중 hover 상태를 남기지 않는지 실제 앱에서 확인한다(jsdom은 pointer capture를 재현하지 못한다).

## PoC 의존

없다. 메뉴에 단축키를 등록하지 않으므로 macOS key equivalent에 기대지 않는다. ⌥L이 입력란에서 "¬"로 들어가는지는 실제 키 입력으로만 확인할 수 있어 runtime-test에서 native 입력으로 확인한다.

## 한계

- 피그마의 단축키(⌥L)와 메뉴는 공식 문서가 아니라 커뮤니티 자료로 확인했다.
- 전체 펼치기가 없으므로 접은 뒤에는 프로젝트별로 펼친다.
- 목록을 내리면 heading과 두 버튼도 함께 스크롤되어 사라진다. 그때는 ⌥L이나 View 메뉴로 접는다.
- 캔버스 iframe에 포커스가 있으면(⌥-click 뒤) ⌥L이 앱에 닿지 않는다. View 메뉴는 동작한다. 프로토타입 창에서도 ⌥L은 닿지 않고 메뉴는 꺼진다.
- View 메뉴 항목에는 ⌥L이 보이지 않는다.
