# sidebar-project-order — spec

## 사용자

- **사람**: 사이드바에서 프로젝트 행을 끌거나 프로젝트 메뉴의 Move Up / Move Down으로 프로젝트 순서를 바꾼다. 바꾼 순서는 이 기기에서 유지되고, Home composer의 프로젝트 선택기 목록과 기본 프로젝트의 마지막 대안, Quick Open의 프로젝트 순서도 이를 따른다.
- **에이전트**: 바뀌는 것이 없다. CLI, 스킬, 소켓 형식은 그대로다.

## 문제 (관찰한 사실)

- 사이드바 프로젝트 순서는 등록한 순서뿐이다. userData `folders.json`(경로 `string[]`)의 순서가 그대로 사이드바 순서다(`app/src/main/shell.ts:124`, `renderer/homeCards.ts` `groupProjects`). 새 프로젝트는 항상 끝에 붙는다.
- 사람이 순서를 바꿀 방법이 없다. 프로젝트 행에는 드래그가 없고(`ShellSidebar.tsx`의 `.shell-project-row`에 `draggable`도 포인터 드래그도 없음), 메뉴에도 순서 항목이 없다. 바꾸려면 Remove from Doan 뒤 다시 추가해야 한다. Remove from Doan은 그 프로젝트의 실행 중인 대화를 멈추고, 그 프로젝트를 재생하던 프로토타입 창을 닫는다(PRODUCT §5 item 1 Remove from Doan 문단).
- PRODUCT는 프로젝트 자체의 순서를 말하지 않는다(§5 item 1 'Sorting'은 그룹과 폴더 안의 캔버스 순서만 다룬다). Home composer 선택기는 "sidebar order"를 따른다고만 적혀 있다(PRODUCT §5 Home 'Composer').

## 완료 조건

1. 프로젝트 행 본문(썸네일, 이름, 빈 공간)을 주 버튼으로 누르고 4 px 넘게 끌면 드래그가 시작되고, 다른 프로젝트 사이에 놓으면 그 자리로 옮겨진다. chevron, worktree switch, 메뉴 버튼 위에서 누르거나, 우클릭·Control-클릭이거나, 메뉴가 열려 있으면 드래그가 시작되지 않는다. 4 px 안에서 놓으면 지금처럼 행 클릭으로 동작한다(`toggleProject`: 화면에 따라 Overview 열기나 펼치기). 4 px을 넘긴 뒤에는 제자리에 놓거나 취소해도 클릭이 일어나지 않는다.
2. 옮기는 단위는 프로젝트 하나(같은 저장소의 worktree 묶음 전체)다. 목록에서 숨은 자동 등록 worktree도 함께 옮겨진다. 놓을 수 있는 자리는 프로젝트 사이뿐이고, 캔버스 행이나 폴더 행 사이에는 놓을 수 없다. 문제 상태(Missing, Not set up 등) 프로젝트도 끌 수 있고 그 앞뒤에 놓을 수 있다.
3. 드래그하는 동안:
   - 놓일 자리가 resize 핸들 바와 같은 그라디언트 삽입선으로 보인다(design '드래그 표시'). 끄는 프로젝트 바로 앞·뒤(제자리)와 사이드바 밖에서는 삽입선이 보이지 않고, 거기서 놓으면 순서가 그대로다.
   - 끄는 프로젝트 블록(프로젝트 행과 펼친 자식 행)이 흐리게 남고, 고스트가 포인터를 따라온다.
   - 다른 행의 hover 채움, chevron, 메뉴 버튼이 나타나지 않고, 접힌 프로젝트 위에 머물러도 펼쳐지지 않는다.
   - 사이드바에 스크롤이 생겨 있으면 위아래 끝에 다가갈 때 사이드바가 스크롤된다.
4. Escape는 드래그만 취소하고 페이지(Add Projects, Project Settings 등)를 떠나지 않는다. 창이 포커스를 잃거나, 포인터 캡처를 잃거나, ⌘B로 사이드바가 숨거나, 페이지 잠금이 시작되거나, 프로젝트 집합이 바뀌거나 끄는 프로젝트가 사라지면 취소된다. 캔버스 행 순서나 상태 표시가 바뀌는 것은 취소 사유가 아니다. 취소는 토스트 없이 고스트와 삽입선만 사라진다.
5. 바뀐 순서는 `folders.json`에 그 순서로 저장되어 재시작 뒤에도 유지된다. 저장에 실패하면 이번 실행에서는 바뀐 순서를 유지하고, 지금의 "Couldn’t save the project list…" 토스트와 Retry가 뜬다(PRODUCT §5 item 1 Remove from Doan 문단의 규칙). 놓은 사이 다른 이유로 목록이 바뀌었으면(터미널 `doan work start`의 자동 등록 등) 옮김은 알림 없이 취소된다.
6. Home composer 선택기의 목록, 기본 프로젝트의 마지막 대안(첫 정상 root, `defaultProject`), Quick Open의 프로젝트 순서가 바뀐 순서를 따른다. 선택기에 이미 보이는 선택은 바뀌지 않는다(사용자 결정).
7. 프로젝트 메뉴(행 메뉴 버튼과 우클릭)의 Move Up / Move Down으로 키보드와 VoiceOver에서도 순서를 바꿀 수 있다. 맨 위의 Move Up, 맨 아래의 Move Down, 프로젝트가 하나일 때 둘 다 비활성이다.
8. 옮긴 뒤:
   - 포인터로 놓았으면 포커스와 사이드바 트리의 roving 대상은 옮긴 프로젝트 행이다. 메뉴로 옮겼으면 포커스는 옮긴 행의 메뉴 버튼으로 돌아간다(지금 메뉴 닫힘 규칙). 어느 쪽도 포커스가 페이지로 떨어지지 않고, 옮긴 행은 보이는 곳까지 스크롤된다.
   - 화면에 보이지 않는 status 영역이 결과를 읽어 준다(사용자 결정, 문구는 `clarify` 프리셋으로 정한다. 예: "<project> moved to position 2 of 5").
   - 메뉴로 옮긴 경우에만 옮긴 행에 기존 강조 flash(`.shell-project-row.flash`)가 뜬다(사용자 결정).
   - 사이드바 ↑↓ 탐색 순서가 새 순서를 따르고, chevron과 hover가 남지 않는다.
9. 프로젝트 행 드래그는 캔버스 행 칩 드래그(`application/x-doan-canvas-row`), 창의 파일 드롭 거부, 사이드바 폭 조절과 섞이지 않는다. 프로젝트 행을 composer에 놓아도 아무 일도 일어나지 않는다.
10. 프로젝트가 하나이거나, 페이지 잠금 중이거나(사용자 결정), 실행 직후 아직 카드 구성이 정해지지 않은 루트(읽는 중이고 공통 Git 디렉터리를 모름)가 있으면 드래그가 시작되지 않고 Move Up / Move Down은 비활성이다. 페이지 잠금 중 막는 이유: 잠금은 목록이 바뀌는 중이라는 뜻이고, 그때 보낸 순서는 main이 집합이 달라 거부한다.
11. PRODUCT §5 item 1에 프로젝트 순서 규칙이 적히고, Home 'Composer'의 "sidebar order"와 Quick Open 항목(지금 "projects ordered by their latest conversation" 주변)이 그 순서를 가리킨다. ARCHITECTURE의 `folders.json` 항목이 사람이 순서를 바꾼다는 점을 반영한다. DESIGN.md 'Accent places'에 삽입선이 들어간다.

## 하지 않는 것

- 캔버스와 폴더 행 끌어 옮기기(캔버스 순서는 'Sorting'의 Last edited·Name 그대로, 파일 이동은 에이전트 몫, PRODUCT §3 Out of scope 7).
- 한 프로젝트 안의 worktree 순서 바꾸기.
- 프로젝트 이름순 같은 자동 정렬, 고정(pin).
- 다른 기기나 저장소와 순서 동기화(PRODUCT §3 Out of scope 5).
- CLI(`doan` 명령)로 프로젝트 순서 읽기·바꾸기.
- 단축키로 순서 바꾸기.
