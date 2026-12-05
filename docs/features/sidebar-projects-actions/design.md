# 설계

## 영향 범위

- 렌더러: `ShellSidebar.tsx`(heading 줄, 두 버튼, 전체 접기, 포커스 이동), `styles.css`의 `.shell-projects-heading` 줄 배치, `App.tsx`(전체 접기 명령과 ⌥L keydown, Add Projects 열기 연결).
- main: `index.ts`의 View 메뉴 항목 "Collapse All Projects"(⌥L 표시), `menuState.ts`의 활성 상태, 메뉴 → 렌더러 명령(지금의 `command("toggleSidebar")`와 같은 경로).
- 형식·CLI 변경 없음. 접힘 저장은 지금 프로젝트 접힘을 저장하는 device-local 상태를 그대로 쓴다.

## 동작

- **접을 대상**: 펼쳐진 프로젝트 행 중 불러온 프로젝트(지금 화면이 보이는 worktree의 프로젝트, 캔버스나 Overview)를 뺀 것. 폴더 행은 대상이 아니다.
- **불러온 프로젝트의 접힘 규칙**: 지금처럼 불러온 동안만 유지되고 저장되지 않는다. 전체 접기는 이 프로젝트를 건드리지 않으므로 규칙이 바뀌지 않는다.
- **버튼 표시**: 접을 대상이 하나 이상이면 보인다. 두 버튼은 heading 줄 오른쪽 끝에서 "+"가 마지막이므로, 전체 접기가 사라져도 "+"는 움직이지 않는다.
- **포커스**: 전체 접기 버튼에 포커스가 있는 채로 눌러 버튼이 사라지면 포커스는 "+"로 간다. ⌥L이나 메뉴로 접을 때는 포커스를 옮기지 않는다.
- **⌥L**: 메뉴 항목은 단축키를 표시만 하고 Electron 메뉴 accelerator로 등록하지 않는다(`registerAccelerator: false`). 등록하면 입력란의 ⌥L 입력("¬")을 메뉴가 가로챈다. 렌더러가 main window에서 `keydown`의 `code === "KeyL"`, `altKey`만 눌림(⌘·Ctrl·Shift 없음), 포커스가 편집 가능한 요소가 아닐 때 전체 접기를 실행한다. macOS에서 ⌥L의 `key`는 "¬"이므로 `code`로 판정한다.
- **메뉴 활성**: 접을 대상이 있고 사이드바가 프로젝트 목록을 보일 수 있는 화면(Home, workspace, Add Projects)일 때. Settings는 꺼진다. 사이드바가 숨겨져 있어도 켜져 있다.
- **"+"**: header Add Projects 탭의 `addProjects` 동작을 그대로 부른다. 같은 `aria-disabled` 조건을 따른다.
- **문구**: 버튼 이름 "Collapse all projects", "Add Projects". tooltip은 이름과 같고 전체 접기 tooltip에 ⌥L을 표시한다. 메뉴 항목 "Collapse All Projects"(macOS 메뉴 대문자 관례, View > Hide Sidebar와 같은 꼴). clarify preset 기준: 동작을 동사와 대상으로 말한다.
- **아이콘**: lucide-react에서 고른다(전체 접기는 접힘을 뜻하는 아이콘, "+"는 `Plus`). 정확한 아이콘은 draft에서 정한다.

## 순수 함수 (`/tdd` 대상)

- `collapseTargets(projects, loadedKey)`: 펼쳐진 프로젝트 중 불러온 프로젝트를 뺀 키 목록. 폴더는 포함하지 않는다.
- `canCollapseAll(...)`: `collapseTargets`가 비어 있지 않은지.
- `isCollapseShortcut(event, activeElement)`: `code === "KeyL"`, `altKey`, ⌘·Ctrl·Shift 없음, 활성 요소가 편집 가능하지 않음.
- `menuState`: "Collapse All Projects" 활성(화면, 잠금, 접을 대상).

## 형식

변경 없음.

## 관례·결정 영향

- PRODUCT §5 item 1의 "only that chevron (or ←/→) folds or unfolds a project" 규칙에 전체 접기라는 두 번째 접는 길이 생긴다. 문서 승격에서 고친다.
- PRODUCT §5의 View 메뉴 목록과 단축키 목록에 ⌥L을 더한다.
- `doan check` 규칙 변경 없음.

## draft

- canvas: `.doan/canvases/00-upcoming/sidebar-projects-actions.html`, id `sidebar-projects-actions`. 구현 PR의 마지막 문서 정리에서 `01-shell/`로 옮긴다.
- frame `heading-actions` "Projects heading with both actions": 펼쳐진 프로젝트가 있어 두 버튼이 보이는 사이드바.
- frame `heading-add-only` "Projects heading, nothing to collapse": 불러온 프로젝트만 펼쳐져 "+"만 보이는 사이드바.
- frame `heading-focus` "Keyboard focus and tooltip": 전체 접기 버튼의 포커스 링과 tooltip("Collapse all projects ⌥L").
- 사이드바의 다른 부분은 출시된 화면(`01-shell/` 최신 draft와 `ShellSidebar.tsx`)을 복사한다.

## 회고에서 가져온 함정

- 2026-10-27 'Shell navigation shortcuts lost destination ownership and recovery access': 새 단축키가 화면·잠금 상태를 따로 판정하지 않도록, 메뉴 활성과 렌더러 실행이 같은 상태(접을 대상, 잠금)를 쓴다.
- 2026-12-03 'A dragged sidebar project row kept its hover fill and chevron under pointer capture': heading 줄 버튼이 프로젝트 행 드래그 중 hover 상태를 남기지 않는지 확인한다.

## PoC 의존

없다. `registerAccelerator: false`로 메뉴에 단축키를 표시만 하는 것은 Electron `MenuItem` 옵션이다(구현 때 설치된 Electron 버전 문서에서 확인한다).

## 한계

- 피그마의 단축키(⌥L)와 메뉴는 공식 문서가 아니라 커뮤니티 자료로 확인했다.
- 전체 펼치기가 없으므로 접은 뒤에는 프로젝트별로 펼친다.
