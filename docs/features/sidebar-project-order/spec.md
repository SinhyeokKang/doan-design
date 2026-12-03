# sidebar-project-order — spec

## 사용자

- **사람**: 사이드바에서 프로젝트 행을 끌어 프로젝트 순서를 바꾼다. 바꾼 순서는 이 기기에서 유지되고, Home composer의 프로젝트 선택기와 기본 프로젝트도 같은 순서를 따른다.
- **에이전트**: 바뀌는 것이 없다. CLI, 스킬, 소켓 형식은 그대로다.

## 문제 (관찰한 사실)

- 사이드바 프로젝트 순서는 등록한 순서뿐이다. userData `folders.json`(경로 `string[]`)의 순서가 그대로 사이드바 순서다(`app/src/main/shell.ts:124`, `renderer/homeCards.ts` `groupProjects`). 새 프로젝트는 항상 끝에 붙는다.
- 사람이 순서를 바꿀 방법이 없다. 프로젝트 행에는 드래그가 없고(`ShellSidebar.tsx`의 `.shell-project-row`에 `draggable`도 포인터 드래그도 없음), 메뉴에도 순서 항목이 없다. 바꾸려면 Remove from Doan 뒤 다시 추가해야 하고, 그러면 기억된 캔버스와 펼침 상태가 사라진다.
- PRODUCT는 프로젝트 자체의 순서를 말하지 않는다(§5 item 1 'Sorting'은 그룹과 폴더 안의 캔버스 순서만 다룬다). Home composer 선택기는 "sidebar order"를 따른다고만 적혀 있다(PRODUCT §5 Home 'Composer').

## 완료 조건

1. 사이드바의 프로젝트 행을 포인터로 4 px 넘게 끌면 드래그가 시작되고, 다른 프로젝트 사이에 놓으면 그 자리로 옮겨진다. 4 px 안에서 놓으면 지금처럼 클릭으로 동작한다(그 프로젝트의 Overview를 연다).
2. 옮기는 단위는 프로젝트 하나(같은 저장소의 worktree 묶음 전체)다. 숨은 자동 등록 worktree도 함께 옮겨진다. 놓을 수 있는 자리는 프로젝트 사이뿐이고, 캔버스 행이나 폴더 행 사이에는 놓을 수 없다.
3. 드래그하는 동안 놓일 자리가 resize 핸들 바와 같은 그라디언트 삽입선으로 보이고(design '드래그 표시'), Escape나 사이드바 밖에서 놓으면 취소되어 순서가 그대로다. 사이드바가 스크롤되면 위아래 끝에 다가갈 때 사이드바가 스크롤된다.
4. 바뀐 순서는 `folders.json`에 그 순서로 저장되어 재시작 뒤에도 유지된다. 저장에 실패하면 이번 실행에서는 바뀐 순서를 유지하고, 지금의 "Couldn’t save the project list…" 토스트와 Retry가 뜬다(PRODUCT §5 item 1 Remove from Doan 문단의 규칙).
5. Home composer의 프로젝트 선택기, 기본 프로젝트 선택(`defaultProject`), Quick Open의 빈 검색 목록이 바뀐 순서를 따른다.
6. 프로젝트 메뉴(행 메뉴 버튼과 우클릭)의 Move Up / Move Down으로 키보드와 VoiceOver에서도 순서를 바꿀 수 있다. 맨 위의 Move Up과 맨 아래의 Move Down은 비활성이다. 옮긴 뒤 포커스는 옮긴 프로젝트 행에 남는다.
7. 프로젝트 행 드래그는 캔버스 행 칩 드래그(`application/x-doan-canvas-row`), 창의 파일 드롭 거부, 사이드바 폭 조절과 섞이지 않는다. 프로젝트 행을 composer에 놓아도 아무 일도 일어나지 않는다.
8. 한 프로젝트뿐이면 드래그가 시작되지 않는다. 페이지 잠금(Add Projects 진행 중 등) 중에는 드래그가 시작되지 않고, 잠금 중에도 열리는 프로젝트 메뉴(PRODUCT §5 item 1 'Right-click menus')에서 Move Up / Move Down은 비활성이다.
9. PRODUCT §5 item 1에 프로젝트 순서 규칙(등록 순서가 기본, 새 프로젝트는 끝, 사람이 끌어 바꿈, 이 기기에만 저장)이 적히고, ARCHITECTURE의 `folders.json` 항목이 순서를 사람이 바꾼다는 점을 반영한다.

## 하지 않는 것

- 캔버스와 폴더 행 끌어 옮기기(캔버스 순서는 'Sorting'의 Last edited·Name 그대로, 파일 이동은 에이전트 몫, PRODUCT §3 Out of scope 7).
- 한 프로젝트 안의 worktree 순서 바꾸기.
- 프로젝트 이름순 같은 자동 정렬, 고정(pin).
- 다른 기기나 저장소와 순서 동기화(PRODUCT §3 Out of scope 5).
- CLI(`doan` 명령)로 프로젝트 순서 읽기·바꾸기.
