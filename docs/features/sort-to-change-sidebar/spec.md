# `doan sort` 은퇴와 `doan_change_sidebar` 정비 — spec

선행 feature: `control-eval`(정렬 측정을 옮길 곳), `handoff-send-control-tools`(같은 파일 `controlTools.ts`, `runtime.ts`, ARCHITECTURE §4를 고치므로 그 뒤에 직렬로 진행한다).

## 사용자

- **에이전트**(Doan 앱 대화): 사람이 요청할 때 control 도구로 사이드바의 정렬을 읽고 바꾸며, Collapse all projects를 실행한다. 프로젝트 펼침, 폴더 열기, 순서 이동이 사람의 사이드바 규칙과 같게 동작한다.
- **터미널 에이전트**: `doan sort`(정렬 읽기와 바꾸기)를 잃는다. 사이드바 순서는 앱의 표시 상태라 터미널에는 필요 없다고 본다(사용자 결정). 대신 guide에 한 줄을 남긴다: 사이드바 순서는 앱의 Sort by 메뉴나 Doan 대화에서 바꾸고, 파일 이름은 바꾸지 않는다(사용자 결정). 다른 경로로 설치된 구버전 CLI는 `app_protocol_mismatch`를 받는다. 업데이트하면 명령 자체가 없다. `doan remove`는 CLI에 남는다.
- **사람**: 화면은 바뀌지 않는다. 에이전트에게 사이드바 정리를 맡기면 사람이 직접 하는 것과 같은 결과가 나온다.

## 문제 (관찰된 사실)

- 사이드바 정렬은 앱의 표시 상태인데 CLI(`doan sort`, app-socket v9·v12)에만 있다. control 도구로는 정렬을 읽지도 바꾸지도 못한다(PRODUCT In scope 10은 정렬을 CLI 전용으로 적는다).
- `doan_change_sidebar`는 사람의 사이드바와 어긋난다(조사 결과).
  - Collapse all projects에 대응하는 도구가 없다.
  - `slot`은 이동할 위치가 아니라 이동 전 목록의 삽입 지점이다. 그래서 0번을 2번 자리로 옮기려면 3을 넘겨야 하고, 2를 넘기면 1번 자리로 간다. 옮길 수 없는 경우도 거부되지 않고 `completed {moved:false}`로 끝난다.
  - page lock 중에는 사람은 접고 펼칠 수 있지만, 도구는 `ui_busy`로 막힌다.
  - 사람에게는 쉐브론이 없는 problem·loading 프로젝트도 도구로는 펼치고 접힌다.
  - 그룹 디렉터리(`.doan/canvases`, `.doan/ds`)를 폴더로 받는다. 선택되지 않은 워크트리의 root를 넘기면 화면에 없는 폴더도 통과한다.
- 읽기 쪽에서는 정렬 순서(자기 순서인지 상속인지)를 알 수 없다. `doan_get_view`의 `projects`는 저장된 원시값이라 사라진 폴더가 섞인다.

## 완료 조건

1. `doan_change_sidebar`가 다음을 한다.
   - 정렬(사용자 결정)
     - 대상은 그룹이나 폴더 경로(`.doan/ds`, `.doan/canvases`와 그 아래), 값은 `name`, `name-desc`, `edited`다.
     - 결과는 `{order, own}`이다.
     - 대상 root는 지금 `doan sort`처럼 프로젝트 단위다(사용자 결정). 선택되지 않은 워크트리에만 있는 폴더도 받는다. 순서는 워크트리끼리 repo-relative 경로로 공유된다.
     - 상속받을 값을 고르면 그 폴더의 자기 순서를 지운다. Sort by 메뉴의 규칙(`chooseOrder`)과 같다.
   - Collapse all projects(사용자 결정)
     - 사람의 버튼·메뉴·⌥L과 같은 `collapseAllProjects`를 쓴다.
     - 접을 것이 없으면 `nothing_to_collapse`로 거부한다. Settings 페이지, modal, first run에서는 사람의 버튼이 꺼지므로 `ui_busy`로 거부한다.
     - `collapseAll`만 줄 때는 `root`를 생략할 수 있다.
     - 상태 줄("Projects collapsed.")과 포커스 이동은 사람이 실행할 때와 같다.
2. `slot`은 옮긴 뒤의 0부터 세는 최종 위치다(사용자 결정). 거부는 다음과 같이 나눈다.
   - 프로젝트가 하나뿐이면 `reorder_unavailable`이다.
   - lock 중이면 `ui_busy`다. 이때 사람이 끝내야 할 것을 알린다.
   - 카드가 아직 정해지지 않았으면 `not_ready`다. 저절로 풀린다.
   - 범위 밖이면 `bad_request`다.
   - 지금 위치와 같으면 `completed {moved:false}`다.
3. lock 규칙은 사람과 같다(사용자 결정). Add Projects·Project Settings 페이지 lock 중에도 프로젝트 펼침, 폴더 열기·닫기, Collapse all은 받는다. 정렬과 순서 이동은 막는다. lock이 없는 Project Settings 페이지에서는 사이드바에 프로젝트 트리가 보이므로 모두 받는다. 다음 경우에는 사람에게 프로젝트 트리가 보이지 않거나 쓸 수 없으므로 모두 `ui_busy`다: Settings 페이지, modal, first run, 다른 control 흐름이 진행 중일 때. 한 호출에 거부되는 필드가 하나라도 있으면 아무것도 바꾸지 않는다.
4. `expanded`는 shown worktree(불러온 것, 아니면 선택된 것, 아니면 첫 root)의 목록을 읽은 프로젝트에만 받는다. 아직 읽는 중이면 `not_ready`(저절로 풀림), problem이면 `not_listed`다.
5. 폴더 열기는 그룹 디렉터리 자체와 shown worktree가 아닌 root를 거부한다(사용자 결정). 상위 폴더가 닫혀 있으면 상위는 그대로 두고, 그 폴더만 열림으로 기록한다.
6. `doan_get_context`에 `sidebar` 섹션이 생긴다(사용자 결정). 카드 순서대로 다음을 준다.
   - roots와 `selectedRoot`
   - 상태(listed, problem, loading)
   - 펼침
   - 지금 있는 폴더 중 열린 것
   - 그룹·폴더별 적용 순서 `{order, own}`
   - 순서 이동과 Collapse all이 가능한지
   - sidebar 숨김과 너비는 넣지 않는다. 이미 `doan_get_view`의 `panels`에 있다.
   - 값은 renderer가 바뀔 때마다 main에 보내는 스냅숏에서 읽는다(사용자 결정). 그래서 `doan_get_context`는 지금처럼 한 번의 호출로 답한다.
   - `doan_get_view`의 `projects` 필드는 지운다. 도구 출력 계약이 바뀐다.
7. `doan sort`, app-socket v9·v12, renderer의 sort 요청 경로가 제거되고, 남은 참조 grep이 0이다. 구버전 CLI의 v9·v12 요청에는 v1 `bad_request`로 답하고 아무것도 바꾸지 않는다.
8. `/agent-eval`의 S1은 control-eval C10으로 옮긴다. 시나리오를 새로 만드는 것이 아니라 옮기는 것이므로 control-eval의 "회귀가 있을 때만 추가" 규칙의 예외다. C10의 체크는 다음과 같다.
   - `doan_change_sidebar` `sort {path: .doan/ds, order: name}` 1회
   - 다른 경로 정렬 0
   - 파일 변경 0
   - 결과 `{order: name, own: true}`

   S2는 모든 C 시나리오의 공통 체크("요청 없는 `doan_change_sidebar` 0회")로 대신하고 retire한다(사용자 결정). S1에 묶인 USABILITY-EVAL U-068은 C10의 첫 회차 결과로 닫거나 다시 연다.
9. Claude Code와 Codex의 실제 앱 대화에서 다음이 사람의 동작과 같다: 정렬 바꾸기와 읽기, Collapse all, 순서 이동, lock 중 접기.

## 바뀌는 결정 (메인테이너 승인)

- PRODUCT In scope 10: 정렬은 CLI가 아니라 control 도구가 맡는다. sidebar 상태 읽기를 추가한다.
- PRODUCT §5 item 1 'Sorting'의 끝 문장(`doan sort`)과 item 10의 `doan sort` 문단을 바꾼다. 사람과 도구가 함께 따르는 lock 규칙을 적는다.
- ARCHITECTURE §4 경계: CLI 목록에서 sort를 control 목록으로 옮긴다.
- guide(`cli/internal/cli/skill.md`)의 `doan sort` 줄을 위 한 줄로 바꾼다. 영향 받는 `/agent-eval` 시나리오를 돌린다(AGENTS.md 'Workflow').
- `doan_get_view` 출력에서 `projects`를 뺀다.

## 비목표

- 그룹 헤드 접기와 대화 목록 접기는 이번에 넣지 않는다(사용자 결정). BACKLOG에 남긴다.
- 워크트리 선택은 control 도구에 넣지 않는다. 그 워크트리의 canvas를 여는 `doan open`(CLI)이 이미 그 워크트리를 고른다. canvas 없이 워크트리만 바꾸는 명령은 없다.
- Mark all as read는 `doan_mark_read`로 따로 둔다.
- 프로젝트의 Show in Finder, 캔버스의 Add to message처럼 도구가 없는 메뉴 항목은 다루지 않는다.
- 사람이 보는 사이드바 UI는 바꾸지 않는다.
