# 사이드바 Projects 줄의 전체 접기와 Add Projects

## 사용자

사람. 프로젝트와 worktree가 많아 사이드바가 길어진 사람이 한 번에 접고 싶을 때, 그리고 사이드바에서 바로 프로젝트를 더하고 싶을 때 쓴다. 피그마의 Layers 패널에 익숙한 사람은 같은 버튼과 단축키(⌥L)를 기대한다. 에이전트는 관련이 없다.

## 문제

- 사이드바의 프로젝트는 각 프로젝트 행의 chevron(또는 ←/→)으로만 접는다(PRODUCT §5 item 1). 프로젝트가 많으면 하나씩 접어야 한다.
- 사이드바의 "Projects" heading 줄에는 동작이 없다. 프로젝트를 더하려면 header의 Add Projects 탭이나 File > Add Projects…(⌘O)로 가야 한다.

## 피그마 참조 (2026-12-05 확인)

- 공식(Figma Help Center 'Select layers and objects', 'Explore the navigation bar and left sidebar'): Layers 패널 오른쪽 위의 "Collapse layers"는 레이어를 펼치면 나타나고, 펼쳐진 레이어를 모두 접되 선택이 든 트리는 접지 않는다. 단축키·메뉴·전체 펼치기는 적혀 있지 않다.
- 커뮤니티(Figma Community Forum, 튜토리얼): 단축키는 ⌥L(Windows Alt+L), 메뉴는 Object > Collapse Layers. 전체 펼치기는 없다.
- 직접 확인(2026-12-05, 사용자가 Figma 앱에서): 두 최상위 프레임의 모든 깊이를 펼친 뒤 선택 없이 접으면 모든 깊이가 접힌다. A 안의 요소를 선택하고 접으면 B는 모든 깊이가 접히고, A는 선택 요소까지의 경로만 펼친 채 나머지가 접힌다.

## 사용자 결정 (2026-12-05)

- 전체 접기만 둔다. 전체 펼치기는 없다(피그마와 같다).
- 피그마와 같이 모든 깊이(프로젝트, Design system·Canvases group, 폴더)를 접고, 선택에 해당하는 경로만 펼친 채 둔다.
  - 캔버스 화면: 열린 캔버스까지의 경로(불러온 프로젝트 → group → 폴더 체인)만 펼친 채 둔다. 같은 프로젝트 안의 다른 group과 폴더도 접는다.
  - Overview 화면: 불러온 프로젝트 행만 펼친 채 두고 그 안의 group과 폴더는 접는다.
  - Home, Add Projects, Project Settings: 선택이 없으므로 불러온 프로젝트까지 모든 깊이를 접는다.
- 전체 접기 버튼은 접을 프로젝트가 있을 때만 보인다(피그마와 같다).
- 단축키는 ⌥L이다. macOS 메뉴에 단축키를 표시만 할 수 없으므로(Electron `registerAccelerator`는 Linux·Windows 전용), View 메뉴 항목에는 단축키를 표시하지 않고 ⌥L은 렌더러가 입력란 밖에서 처리한다. ⌥L은 버튼 tooltip에 보인다(줌 ⇧2와 같은 선례).
- "+" 버튼은 Add Projects 페이지를 연다.
- heading은 지금처럼 목록과 함께 스크롤된다.
- heading 레이블("Projects", Settings 사이드바의 "Settings")을 10px에서 caption type(12px/16px, `--type-caption-*`)으로 키운다. 두 버튼 아이콘은 16px이다.

## 완료 조건

- 사이드바 "Projects" heading 줄 오른쪽에 두 아이콘 버튼이 있다: 전체 접기(왼쪽), "+" Add Projects(오른쪽 끝). 두 버튼은 hover로 숨지 않는다.
- 전체 접기는 위 규칙대로 모든 깊이를 접는다. 대상은 목록을 읽은 프로젝트와 그 안의 group·폴더이고, 접기는 프로젝트(worktree 묶음) 단위로 판정한다. 접힘은 지금 chevron으로 접을 때와 같은 규칙으로 저장된다(불러온 프로젝트 행의 접힘은 불러온 동안만, group·폴더 접힘은 지금처럼 저장).
- 전체 접기 버튼은 남길 경로 밖에서 화면에 보이는 펼쳐진 행(프로젝트·group·폴더)이 하나라도 있을 때만 보인다. 누르면 접힌 부모 안에 숨어 있던 펼쳐진 group·폴더도 함께 접는다. 열린 캔버스 행의 대화 목록은 접기 대상이 아니다. 버튼이 사라져도 "+"의 자리는 바뀌지 않는다. 포커스가 있던 전체 접기 버튼이 사라지면 어떤 경로든 포커스는 "+"로 간다. 접혀 사라지는 행에 있던 포커스는 가장 가까운 보이는 조상 행으로 간다.
- 접고 나면 사이드바의 status가 "Projects collapsed."를 읽는다.
- ⌥L과 View > Collapse All Projects가 같은 동작을 한다. ⌥L은 입력란(편집 가능한 요소), IME 조합 중, 열린 메뉴·대화상자·popover, modal·first run에서는 동작하지 않고 입력란에서는 평소처럼 "¬"가 들어간다. 메뉴 항목은 접을 프로젝트가 없거나, Settings 페이지이거나, modal·first run·프로토타입 창 포커스일 때 꺼진다. 캔버스 화면과 Project Settings에서는 켜진다.
- 페이지 잠금 중에도 전체 접기(버튼·⌥L·메뉴)는 동작한다(지금 프로젝트 접기와 같다).
- 프로젝트 행을 드래그하는 중에 ⌥L이나 메뉴가 오면 드래그를 취소하고 접는다(⌘B와 같다).
- "+"는 header Add Projects 탭과 같은 동작(`openAddProjects`)이고 같은 조건(페이지 잠금, modal)에서 꺼진다. 잠겨 꺼지면 tooltip과 `aria-describedby`가 잠금 이유를 보인다.
- "Projects"와 "Settings" heading 레이블은 `--type-caption-size`·`--type-caption-line-height`·`--type-caption-letter-spacing`을 쓴다. heading 줄 높이 24px은 그대로이고, heading과 첫 프로젝트 사이 간격은 4px에서 8px로 넓힌다(Settings 사이드바의 heading과 첫 행 사이도 같다).
- 두 버튼의 이름은 "Collapse all projects", "Add Projects"다. tooltip은 이름이고, 전체 접기 tooltip에는 ⌥L이 `doan-kbd` chip으로 붙는다(⌘B tooltip과 같은 형식). 접근 이름에는 단축키를 넣지 않는다. Tab 순서는 검색 → Home → 두 버튼 → tree다.
- 사이드바를 숨긴 상태에서도 ⌥L·메뉴는 동작하고, 다시 보이면 접힌 상태다.

## 범위 밖

- 전체 펼치기, ⌥클릭으로 하위 전체 펼치기.
- heading 고정(sticky).
- 캔버스 iframe에 포커스가 있을 때 ⌥L 전달.
- Add Projects 페이지 자체의 변경.
