# 캔버스 하위 폴더 — design

## 영향 범위

### 경로 규칙 (CLI, Go)

- 지금 캔버스를 이름으로 받는 명령은 한 단계 경로만 받는다: `workCanvasPath`(`work_rules.go`; `work`, `open`, `prototype`이 같이 쓴다)와 `handoffCanvasPath`(`handoff_rules.go`; `handoff`, `send`).
- 새 규칙은 `doan ls`의 목록 규칙(`cli/internal/repo/files.go` `canvasWalk`)과 같다: `.doan/canvases/` 또는 `.doan/ds/` 아래 어느 깊이든, 소문자 `.html`로 끝나고, `.doan` 아래 어떤 세그먼트도 `.`로 시작하지 않으며 비어 있지 않은 파일. 심볼릭 링크와 저장소 밖 해석은 지금처럼 `repo.Resolve`가 거부한다.
- 깊이 제한은 없다(사용자 결정). 제한을 두면 `ls`·`check`·사이드바와 `work`·`open`이 다시 어긋난다.
- `handoff`와 `send`는 지금처럼 `.doan/canvases/` 쪽만 받는다(`.doan/ds/`는 그대로 제외). 하위 폴더 캔버스는 받는다. 두 명령은 `workTarget`(`workCanvasPath`)을 먼저 지나고 `handoffCanvasPath`로 다시 거르므로(`handoff_rules.go` `messageCommand`) 둘 다 넓힌다.
- 오류 문구 `Expected .doan/canvases/*.html or .doan/ds/*.html`는 하위 폴더를 포함하는 문구로 바꾼다(문구는 `clarify` preset을 읽고 정한다).

### 형식

- `schema/app-socket.v3`(work), `v4`(open), `v6`(prototype)의 `path` pattern `^\.doan/(canvases|ds)/[^/]+\.html$`과 `v5`(handoff), `v8`(send)의 `^\.doan/canvases/[^/]+\.html$`을 위 규칙으로 넓힌다.
- `v`는 올리지 않는다. 선례는 ARCHITECTURE §4 '`update` stays in v3'이다: 새 앱은 예전 요청을 모두 받고, 예전 앱은 하위 폴더 경로를 스키마에서 `bad_request`로 거부한다. `work`는 이를 `delivered: false`로 보고하고(§4 'Best effort'), `open`·`prototype`·`handoff`·`send`는 `bad_request`를 그대로 보고한다. 이 판단은 사용자 확인 대상이 아니라 기존 선례 적용이다. 다만 지금 `openFailure`(`open_rules.go`)에는 `bad_request`의 안내가 없어 예전 앱의 메시지("The request is not an app-socket v4 request.")가 그대로 나간다. 하위 폴더 경로에서 `bad_request`가 오면 앱과 CLI 버전을 맞추라는 안내를 붙이고, `prototype`·`handoff`·`send`도 같은지 T3에서 확인한다.
- JSON Schema `pattern` 하나로 "`.`로 시작하는 세그먼트와 빈 세그먼트가 없음"을 표현해야 한다(예: `^\.doan/(canvases|ds)/([^/.][^/]*/)*[^/.][^/]*\.html$`). 스키마, Go 규칙, TS `canvasKind`가 같은 fixture에 같은 답을 내는 것으로 셋의 일치를 확인한다.
- fixtures: 각 버전의 `schema/fixtures/app-socket-v<N>/`에 하위 폴더 경로(2단계 이상 포함) valid와, `.` 세그먼트·빈 세그먼트·대문자 `.HTML`·`.doan/ds/` 아래 `handoff` invalid를 더한다. Go와 TS가 같은 fixture를 읽는다.
- `ui-state.json`의 `ShellProject`(`app/src/restore/uiState.ts`, 지금 `groups?: { ds?: false; canvases?: false }`)에 열린 폴더 경로 목록을 더한다. 폴더는 닫힌 채 시작하므로 열린 것만 적고, 하나도 없으면 필드가 없다. JSON Schema 파일이 아니라 main의 TS 검증(`parseGroups` 옆)이므로 `v`가 없다. 모르는 값과 캔버스 디렉터리 밖 경로는 버린다. 폴더 이름이 바뀌거나 폴더가 옮겨지면 새 경로는 닫힌 채 시작한다(현재 캔버스가 그 안에 있으면 열린다). 이것은 한계로 둔다.

### 앱 (main)

- `app/src/main/deepLinks.ts` `CANVAS_PATH`(deep link와 `runtime.ts`의 work 요청 검사가 같이 쓴다)를 같은 규칙으로 바꾼다. 가능하면 `app/src/formats/canvasPath.ts` `canvasKind`(이미 하위 폴더를 받는 목록 규칙)로 판단을 모아, main과 renderer와 CLI가 같은 규칙을 쓰게 한다.
- `CANVAS_PATH` 자리에 `canvasKind`를 써도, deep link가 따로 하는 제어 문자와 `\` 거부(`deepLinks.ts`)는 그대로 둔다.
- `open`, `prototype`, `handoff`, `send` 처리는 스키마 검사 뒤 목록에 그 경로가 있는지로 판단하므로(`deepLinks.ts` `canvas-not-listed`) 스키마 말고는 바꿀 것이 없을 것으로 본다. T3에서 각 처리 경로를 하위 폴더 경로로 확인한다.
- `doan ls`의 `unreadable_folder` 행은 지금처럼 앱이 보이지 않는다(`app/src/main/view.ts`). 읽지 못한 하위 폴더는 사이드바에 폴더 행으로 나오지 않는다.

### 앱 (renderer, 사이드바)

- `app/src/renderer/sidebarGroups.ts`: 그룹 안의 행을 평평한 `CanvasRow[]`에서 트리로 바꾼다. 폴더 노드는 캔버스 경로에서 만들고(빈 폴더는 없다), 폴더 행은 이름, 그 아래 모든 캔버스 개수(읽기 오류가 있는 캔버스 행 포함), 열림 상태를 가진다. 같은 단계에 `inputs.html`과 `inputs/`가 함께 있으면 캔버스 행과 폴더 행이 따로 나온다.
- `app/src/renderer/ShellSidebar.tsx`: 폴더 행(`role="treeitem"`, `aria-expanded`, `aria-level`: 그룹 머리가 2이므로 맨 위 폴더와 캔버스는 3, 깊이마다 1씩), 들여쓰기, 키보드(→/←, APG tree), 상태 슬롯 배치, 포커스 유지. 폴더 행을 누르면 그룹 머리처럼 열고 닫는다.
- 포커스: 포커스된 행이 닫힌 폴더 안으로 사라지면 그 폴더 행으로, 포커스된 폴더 행이 사라지면(안의 캔버스가 모두 지워지거나 옮겨짐) 바로 앞 행으로 간다. 페이지로 떨어지지 않는다.
- 닫힌 폴더가 현재 캔버스를 담고 있어도 따로 표시하지 않는다. 지금 닫힌 그룹 머리와 같은 규칙이다.
- 순서: 기본은 최근 수정순이다(사용자 결정). 지금 순서는 `app/src/renderer/canvasOrder.ts` `sortedCanvases`(최근 수정순, 같으면 `Intl.Collator` numeric 자연 순서, 그다음 경로)가 정한다. 이 함수를 폴더 노드까지 받게 넓혀 순서를 한 곳에 둔다. #433(폴더별 정렬 선택)이 이 한 곳에 정렬 방식을 넘기게 되므로, 정렬 규칙을 다른 곳에 따로 두지 않는다. 같은 단계의 폴더와 캔버스를 섞어 정렬하고, 폴더의 시각은 그 아래 캔버스 중 가장 최근 수정 시각이다. 같은 시각이면 자연 순서, 그다음 경로이고, 시각이 없는 행은 그 순서로 맨 뒤다(지금 캔버스 규칙과 같다). 그래서 폴더 안 캔버스가 바뀌면 그 폴더 행도 움직이고, 키보드 포커스와 현재 캔버스는 지금처럼 같은 행에 남는다. 정렬 선택과 폴더별 저장은 #433이다.
- 열림 상태: 폴더는 닫힌 채 시작한다(사용자 결정). 그룹과 같이 프로젝트별로 이 기기에 기억한다. 캔버스를 열거나 복원하면 그 캔버스의 그룹과 모든 상위 폴더를 연다(`groupToOpen`을 상위 폴더 목록까지 넓힌다).
- 들여쓰기는 깊이마다 24px(아이콘 16 + 간격 8)씩 늘고 상한이 없다. 행의 아이콘은 행 안쪽 `10 + 24 × 깊이`에 놓이고(깊이 1은 그룹 바로 아래, 지금 캔버스 행의 34와 같다), 자식 행의 아이콘은 부모 이름 아래에 온다. 상한을 두면 깊은 폴더의 캔버스가 그 폴더와 같은 단계로 보여 계층을 잘못 읽게 한다(드래프트 리뷰). 긴 이름은 말줄임과 툴팁(`NameTip`)으로 보이고, 깊은 트리는 사이드바를 넓혀(180–360px) 본다. 폴더 아이콘과 개수는 아래 '드래프트에서 정한 것'.
- 상태 슬롯(PRODUCT §5 item 1 '슬롯 배치'): 렌더된 가장 가까운 행에 표시한다는 지금 규칙을 그대로 쓰고, 그 후보에 닫힌 폴더 행을 더한다. 닫힌 폴더 안의 행은 렌더되지 않으므로 그 신호는 닫힌 폴더 중 가장 바깥 것(렌더된 것)에 간다. 닫힌 폴더 행은 그 아래 캔버스 신호 중 가장 강한 것을 보여 주고 표시만 한다(누르면 폴더가 열리고 닫힐 뿐이다). 지금 닫힌 그룹 머리의 슬롯은 `ShellSidebar.tsx` `groupSlot`이 정하므로, 이것을 폴더 노드까지 받게 넓힌다.
- Viewed canvas's conversations(캔버스 행 아래 대화 목록)는 폴더 안 캔버스 행에서도 같다. 대화 행은 캔버스 행보다 한 단계 더 들여쓴다.

### 스킬과 가이드

- `cli/internal/cli/skill.md`(가이드) 규칙 1과 E항: "work와 open은 하위 폴더를 거부한다"를 지우고 하위 폴더 규칙을 넣는다.
  - 기본은 `.doan/canvases/`와 `.doan/ds/` 바로 아래.
  - 사람이 요청하거나, 에이전트가 분류가 필요하다고 판단하면 하위 폴더를 쓴다. 에이전트 판단으로는 분류 폴더 1단계까지(`.doan/ds/inputs/`). 더 깊은 구조는 사람이 요청할 때만(사용자 결정). 여러 서비스를 담은 저장소의 서비스별 폴더가 분류의 한 예다.
  - 하위 폴더가 이미 있으면 새 캔버스를 맞는 폴더에 둔다.
  - 기존 캔버스는 사람이 요청할 때만 옮긴다. 필요해 보이면 제안만 한다(사용자 결정).
  - 옮긴 캔버스는 상대 링크를 다시 계산하고 캔버스 id를 바꾸지 않는다(id로 대화와 열린 캔버스가 따라간다, PRODUCT §5 'Moved and duplicate canvases').
- 가이드 예산: 가이드 출력에는 크기 예산이 있다(`cli/internal/cli/skill_test.go` `skillOutputBudget`; board-motion-guide에서 여유가 약 4 bytes였다). 지울 문장과 넣을 문장을 함께 재고, 넘치면 다른 문장을 줄인다.
- design preset(`document` 등)은 바꾸지 않는다. preset은 일반적으로 유지하고(.doan/ds 구조는 가이드가 담는다), `/agent-eval`에서 필요가 보일 때만 고친다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- Go `canvasPathRule(rel string, dirs) bool`: 목록 규칙과 같은 경로 판정. `work`·`open`·`prototype`(`canvases|ds`)과 `handoff`·`send`(`canvases`)가 같은 함수를 쓴다. `canvasWalk`가 받는 경로와 이 함수가 받는 경로가 같다는 표 테스트를 둔다.
- TS `canvasKind`(이미 있음)를 `CANVAS_PATH` 대신 쓴다. Go와 TS가 같은 fixture 목록(`schema/fixtures`)으로 같은 답을 내는지 테스트한다.
- `folderTree(rows, openFolders)`(`sidebarGroups.ts`; `canvasTree.ts`는 이미 `canvasLabel`을 내보내는 다른 파일이다): 그룹 안 트리 만들기, 폴더 개수(하위 전체, 읽기 오류가 있는 캔버스 행 포함).
- 순서: `sortedCanvases`를 폴더 노드까지 넓힌다(폴더와 캔버스를 섞은 최근 수정순, 폴더 시각은 하위의 가장 최근 시각). #433이 정렬 방식을 넘길 한 곳이다.
- `visibleItems`: 트리를 펼친 행 목록(깊이 포함). 닫힌 폴더 아래는 빠진다.
- `foldersToOpen(previous, next)`: 캔버스를 열 때 열어야 할 그룹과 상위 폴더 목록(`groupToOpen`을 넓힌다). 열린 캔버스가 id로 다른 폴더로 옮겨지면 새 경로의 상위 폴더를 연다.
- 슬롯 배치(`groupSlot`을 넓힌다): 행 → 렌더된 가장 가까운 행(캔버스 행, 닫힌 가장 바깥 폴더 행, 그룹 머리, 프로젝트 행).
- 키보드: 폴더 행의 →/←(열기, 첫 자식, 닫기, 부모). Option-클릭과 Option+→/←는 그 폴더와 하위 모든 폴더를 열고 닫는다(`withDescendants(open, folder, open)`).
- `ui-state` 폴더 상태 읽기·쓰기(모르는 값 버리기, 사라진 폴더의 상태 정리). 사라진 폴더는 프로젝트의 모든 worktree를 읽었고 그중 어디에도 그 폴더가 없을 때만 지운다(사용자 결정). 선택된 worktree 하나로 판단하면 다른 브랜치에만 있는 폴더의 상태가 worktree를 바꿀 때 사라진다.

## postmortem에서 가져온 주의점

- 2026-10-22 "Filtering root `fs.watch` events by known names loses the root's own deletion on macOS"와 2026-11-26의 재발 기록(nested served file): 하위 폴더를 지우고 다시 만들 때 목록이 다시 읽히는지(`watch.ts`가 캔버스 디렉터리 아래 모든 깊이의 변화를 보는지) T5에서 확인한다. 폴더를 통째로 옮기는 에이전트 동작(`mv inputs controls`)도 포함한다.
- 2026-11-17 "Window activation put focus on Hide sidebar after the sidebar had recovered it in the background", 2026-11-14 "A failed buddy switch dropped focus to the page body": 폴더를 닫아 포커스된 행이 사라질 때 포커스가 페이지로 떨어지지 않게, 닫힌 폴더 행으로 옮긴다.
- 2026-11-17 "A base rule an audit called dead still coloured and positioned the sidebar rows": 폴더 행 스타일을 더할 때 사이드바 행의 기본 규칙과 겹치는지 computed style로 확인한다(`/design-sync`).
- 2026-11-29 "The preset drawer clipped its notice and hid the focused row under a sticky header": 긴 트리에서 키보드로 이동한 행이 보이는 자리로 스크롤되는지 확인한다.

## 형식, 규약, 결정에 미치는 영향

- PRODUCT §5 item 1: 그룹 설명에 폴더 계층, 폴더 순서와 열림 상태, 슬롯 배치의 닫힌 폴더 행을 더한다. §3 Out of scope 7은 바뀌지 않는다(폴더는 에이전트가 만든다).
- ARCHITECTURE §1 'Conventions' E항과 가이드 문장, §4 app-socket v3/v4/v5/v6/v8의 경로 규칙과 'v를 올리지 않는 이유', §11의 fixture 목록, §7 ui-state의 폴더 상태.
- `doan check` 규칙은 바뀌지 않는다.
- 신뢰 경계: 경로 규칙을 넓혀도 저장소 밖과 심볼릭 링크 거부(`repo.Resolve`), 앱의 목록 소속 확인(`trashTarget`과 같은 방식)은 그대로다.

## PoC

- 없음. 목록, 감시, 이동 추적은 이미 하위 폴더를 다룬다. 감시 동작은 T5 실기 확인에서 본다.

## 드래프트에서 정한 것 (사용자)

드래프트 `.doan/canvases/canvas-folders.html`(프레임 `tree`, `deep`, `states`)을 사용자가 앱에서 확정했다(9b9657991). tasks T1은 끝났다.


- 폴더 아이콘: 쉴 때 폴더 아이콘(닫힘 `Folder`, 열림 `FolderOpen`)이 16px lead 자리에 있고, hover나 키보드 포커스 때 같은 자리를 chevron이 차지한다(프로젝트 행, 대화 목록이 있는 캔버스 행과 같은 방식). 고르지 않은 안: chevron을 아이콘 앞 칸에 항상 두기(Finder), chevron만 두기.
- 개수: 모든 폴더 행이 그 아래 캔버스 전체 수(하위 폴더 포함, 폴더 자체는 세지 않음)를 그룹 머리와 같은 칩으로 보인다. 고르지 않은 안: 바로 아래 행 수, 마지막 단계 폴더만.
- 그룹 머리(Design system, Canvases)는 바뀌지 않는다(chevron, 500 굵기). 폴더 행은 캔버스 행과 같은 400이다.

## 드래프트 요청

`/design-draft canvas-folders`로 새 드래프트 `.doan/canvases/canvas-folders.html`(캔버스 id `canvas-folders`)을 그린다. 프레임:

- `tree`: Design system 그룹에 #424의 구조인 폴더 4개(하나는 열림, 셋은 닫힘)와 맨 위 캔버스가 최근 수정순으로 섞인 모습, Canvases 그룹에 폴더 없음. 열린 폴더 안 캔버스 하나가 현재 캔버스.
- `deep`: 사람이 요청한 3단계 폴더, 깊은 단계의 들여쓰기, 긴 폴더 이름의 말줄임. 기본 폭과 넓힌 폭.
- `states`: 폴더 행의 기본·hover·키보드 포커스, 닫힌 폴더 행의 상태 슬롯(작업 중 spinner, 알림 점), 읽기 오류가 있는 캔버스 행을 담은 폴더의 개수, 현재 캔버스의 대화 목록이 펼쳐진 폴더 안 캔버스 행, 같은 단계의 `inputs` 캔버스와 `inputs` 폴더.


읽을 preset: `clarify`(폴더 행 이름, 개수, 접근성 이름, CLI 오류 문구), `harden`(긴 이름, 많은 폴더, 깊은 트리, 읽기 오류).
