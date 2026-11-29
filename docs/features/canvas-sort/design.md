# 사이드바 정렬 — design

## 영향 범위

- 앱(renderer, main), CLI, 가이드, app-socket 형식이 바뀐다. `doan ls`의 순서(경로순)는 그대로다.
- **CLI `doan sort <path> [name|edited] [--repo] --json`**(사용자 결정: 사람이 요청하면 에이전트가 바꾼다). `<path>`는 `.doan/ds`, `.doan/canvases` 또는 그 아래 폴더의 저장소 상대 경로(절대 경로는 `work`처럼 root 기준으로 바꾼다). 순서를 주면 바꾸고, 없으면 읽는다. 결과는 `{order, own}`(`own`: 그 경로가 직접 정한 값인지). 앱 연결과 실패 코드(`app_not_running`, `app_protocol_mismatch`, `project_not_open`, `busy`)는 `doan open`과 같게 읽지만(`bad_token`은 `app_not_running`, 다른 `v`의 답과 예전 앱의 v1 `bad_request`는 `app_protocol_mismatch`), `nextSteps`는 `doan remove`의 `removeFailure`처럼 자기 `sortFailure`에 둔다(`unreachableSteps("`doan sort`")`, `notOpenSteps`). `openFailure`의 문장은 `doan open`을 다시 실행하라고 하기 때문이다. `busy`는 v4–v7처럼 앱의 메시지를 `withoutSecrets`를 거쳐 그대로 쓴다(ARCHITECTURE §4 'CLI reader'). 앱을 띄우지 않는다(정렬은 보기 설정이라 앱이 없으면 바꿀 대상이 없다). 새 실패: `folder_not_found`(목록에 그 폴더가 없음), `ExitCode`(`envelope.go`)에 exit 2로 더한다(빠뜨리면 exit 1). `run.go`는 `remove`처럼 `runtimePath()`를 거쳐 부르고, 앱 대화에서도 거부하지 않는다(아래 자격 증명).
- **app-socket v9 `sort`**(새 명령은 새 `v`, ARCHITECTURE §4 '`update` stays in v3'의 규칙): 요청 `{v: 9, token, root, path, order?}`, 응답 `{v: 9, ok, order, own}` 또는 오류. 스키마 `schema/app-socket.v9.schema.json`과 fixtures `schema/fixtures/app-socket-v9/`(Go와 TS가 같이 읽는다). `path`는 canvas-folders가 정한 경로 규칙의 디렉터리판(`.`로 시작하는 세그먼트, 빈 세그먼트 거부). 예전 앱이 v9에 v1 `bad_request`로 답하는 fixture(`v1-bad-request.json`, v8과 같다)를 둔다.
  - 자격 증명: 대화 token도 받는다(v1, v3–v6, v8과 같다). 사람이 요청하면 앱 대화의 에이전트도 정렬을 바꾸기 때문이다. 받지 않으면 앱 대화의 `doan sort`가 `app_not_running`으로 읽힌다(postmortem 2026-11-18과 2026-11-19 재발: 새 소켓 버전은 대화 자격 증명과 Codex 규칙을 같은 변경에서 정한다).
  - 자동 등록은 없다(v4–v8과 같다). 등록되지 않은 worktree는 `project_not_open`이다.
- **main**(`runtime.ts`): 스키마 → token(대화 token 포함) → 등록된 root(`project_not_open`) → 준비(`openLinksReady()`가 거짓이거나 그 root를 읽는 중이면 `busy`, v7의 "Doan is still loading a project. Try again shortly.") → 폴더(그 root의 목록이 `list`가 아니면 사이드바에 그룹이 없으므로 `folder_not_found`; 그룹 디렉터리가 아닌 경로는 목록의 캔버스 중 그 폴더 아래에 있는 것이 없으면 `folder_not_found`) 순서로 판단한 뒤, 메인 창 renderer에 넘겨 메뉴 선택과 같은 경로(`chooseOrder`, `shellProjects` 저장)로 적용한다. ui-state를 main이 직접 고치지 않는다(renderer가 `shellProjects`를 저장할 때 덮어쓰므로).
  - renderer에 묻는 방식은 v4의 `openRequests`(`deepLinks.ts`)와 같다: 요청마다 id와 `expires`를 주고, main은 `OPEN_ANSWER_TIMEOUT_MS`(1 s) 안에 답이 없거나 창이 없으면 `busy`로 답한다. `expires`가 지난 요청은 renderer가 아무것도 바꾸지 않고 main은 늦은 답을 버린다. 그래야 CLI가 `busy`를 받았는데 정렬이 바뀌는 일이 없다.
  - renderer의 답: 적용한 뒤의 `{order, own}`, 또는 `busy`. ui-state를 아직 읽지 않았으면(`memoryRead` 전, 시작 복원이 취소되면 `openLinksReady()`보다 늦을 수 있다) "Doan is still starting. Try again shortly."다. 읽기 전에는 읽기 요청의 답도, '부모와 같으면 지움' 판단도 저장값 없이 나오기 때문이다. 잠긴 페이지·대화상자·첫 실행이면 v4와 같은 문장(`openBlockedMessage`)이다. 잠금 중에 메뉴가 열리지 않는 것과 같다.
  - 요청한 root가 사이드바에 보이는 worktree가 아니어도 그 프로젝트의 저장값이 바뀐다(같은 프로젝트의 worktree는 저장값 하나를 쓴다). 창을 앞으로 가져오지 않고 알림도 띄우지 않는다(v7과 같다). 결과는 에이전트가 한 줄로 알린다.
- **가이드**(`cli/internal/cli/skill.md`): 명령 목록에 `doan sort` 한 줄, 그리고 "사람이 사이드바 정렬을 바꿔 달라고 할 때만 쓴다"를 넣는다. 가이드 출력 예산(`skillOutputBudget`, 22,000 B) 안에서. 지금 가이드는 예산에 거의 닿아 있다(설치된 CLI `~/.local/bin/doan`의 `doan skill --json`이 22,004 B). 그래서 `doan sort` 줄만큼 다른 문장을 줄여야 할 수 있고, 줄일 때는 조건과 예외를 잃지 않도록 가이드 계약 테스트를 함께 지킨다(postmortem 2026-10-29와 그 후속).
- `app/src/renderer/canvasOrder.ts` `sortedCanvases`: 정렬 기준을 인자로 받는 한 곳으로 만든다. canvas-folders가 이 함수를 폴더와 캔버스를 섞는 최근 수정순으로 넓혀 두므로, 같은 함수에 정렬 기준 인자를 더하고 이름순을 두 번째 기준으로 넣는다. 인자가 없으면 최근 수정순이어서 지금 호출(`ShellSidebar.tsx`의 `sidebarGroups(sortedCanvases(...))` 자리)과 기존 테스트가 그대로 통과한다. `effectiveOrder`, `chooseOrder`도 이 파일에 둔다.
- canvas-folders의 `folderTree`(`sidebarGroups.ts`)가 폴더마다 적용할 정렬을 받아 `sortedCanvases`에 넘긴다.
- `app/src/renderer/ShellSidebar.tsx`: 그룹 머리와 폴더 행의 메뉴 버튼. 그리고 메뉴 버튼이 있는 모든 행(프로젝트 행, 캔버스 행, 그룹 머리, 폴더 행)의 `contextmenu`(우클릭, Ctrl-클릭)가 그 행의 메뉴를 포인터 자리에 연다(사용자 결정). 같은 메뉴 내용과 같은 열림 상태를 쓰고, 위치만 포인터를 기준으로 한다(Radix `DropdownMenu`에 가상 기준점을 주거나 `ContextMenu`로 같은 항목을 그리는 방식 중 하나; 포커스 복귀와 `aria-expanded`가 버튼으로 연 경우와 같아야 한다). 메뉴 버튼은 우클릭으로 연 동안에도 열린 모습이다. 잠금 중에는 열리지 않는다. 캔버스 행의 우클릭은 행을 열지 않고(press가 아니다), 끌기 시작과 겹치지 않는다.
- **공통 컨텍스트 메뉴**(사용자 결정): 우클릭 메뉴는 사이드바 전용으로 만들지 않고 앱 공통 부품 하나로 둔다. 다음 feature(보드 요소 단위 우클릭 메뉴와 요소 WebP 추출)가 같은 부품을 쓴다. 부품이 맡는 것: 메뉴 항목 정의 하나로 `…` 버튼과 포인터 자리 양쪽을 여는 것, 창 좌표의 점에 여는 것(보드는 iframe 좌표를 바꿔 넘긴다), 닫힐 때 포커스를 돌려줄 요소, 잠금 중 열지 않음, 메뉴 표면(`shell-side-menu`와 같은 불투명 compact 표면). 보드 쪽 처리(요소 판정, iframe 메시지, 추출)는 이 feature에서 만들지 않는다. 사이드바의 기존 프로젝트 행·캔버스 행 메뉴도 이 부품으로 옮겨 항목 정의가 한 곳에 있게 한다. 캔버스 행 메뉴(PRODUCT §5 item 1 'Canvas row menu')와 같은 방식이다: 포인터가 행 위에 있거나 키보드 포커스가 행 안에 있거나 메뉴가 열린 동안 상태 슬롯 자리를 차지하고(닫힌 그룹 머리와 폴더 행에서도, 사용자 결정), 슬롯의 접근성 이름은 남는다. Tab으로 행에서 버튼으로 가고, Enter·Space로 열고, Esc로 닫으면 포커스가 버튼으로 돌아온다. 잠금(page lock) 중에는 포커스 순서에 남되 사용할 수 없고 아무것도 열지 않는다. 쉬는 상태의 버튼은 시각적으로만 숨기고 `display: none`을 쓰지 않는다(postmortem 2026-11-03).
  - 메뉴 항목: "Sort by" 아래 두 radio 항목(최근 수정순, 이름순), 적용 중인 쪽이 checked. 정확한 문구와 메뉴 모양은 드래프트에서 정한다(`clarify` preset). 부모에게서 받은 정렬인지 직접 고른 정렬인지 메뉴에 드러낼지도 드래프트에서 정한다.
  - 그룹 머리의 메뉴 버튼 이름은 캔버스 행 메뉴처럼 `<그룹 이름> menu`, 폴더 행은 `<폴더 이름> menu`.
  - 빈 그룹(캔버스 없음)의 머리에도 메뉴가 있다. 고른 정렬은 캔버스가 생기면 적용된다. 목록을 읽지 못했거나 아직 읽는 프로젝트는 그룹이 없으므로 메뉴도 없다.
  - 정렬을 고르면 메뉴가 닫히고 포커스는 그 행의 메뉴 버튼으로 돌아온다. 고른 행 자체는 움직이지 않고 그 아래 행만 다시 놓인다(행의 자리는 부모의 정렬이 정한다). 다시 놓인 뒤에도 포커스된 행이 보이지 않으면 `scrollIntoView({ block: "nearest" })`로 보이는 자리에 둔다(postmortem 2026-11-29).
  - 메뉴가 열린 동안 그 폴더가 사라지면(안의 캔버스가 모두 지워지거나 옮겨짐) 메뉴가 닫히고, 포커스는 canvas-folders의 규칙대로 바로 앞 행으로 간다. 캔버스 행 메뉴의 `lostFocus`와 같은 경로다.
- `app/src/restore/uiState.ts` `ShellProject`: 폴더별 정렬을 더한다. 키는 그룹 디렉터리(`.doan/ds`, `.doan/canvases`)나 폴더의 저장소 상대 경로, 값은 이름순 또는 최근 수정순이다. 고를 때 부모의 적용 정렬(그룹 키의 부모는 기본값인 최근 수정순)과 다른 선택만 저장하고, 같으면 그 키를 지운다. 그래서 최근 수정순은 부모가 이름순인 폴더에서만 저장된다. 모르는 값은 버린다. 프로젝트(같은 Git 저장소의 worktree 묶음) 하나에 저장값 하나이므로, 같은 상대 경로의 폴더는 worktree가 달라도 같은 정렬을 쓴다. canvas-folders가 정하는 열린 폴더 경로 목록과 같은 정리 규칙(사라진 폴더는 프로젝트의 모든 worktree에 없을 때만 지운다, 사용자 결정)을 쓰며, 같은 한계가 있다: 폴더 이름이 바뀌면 그 폴더의 정렬 저장값은 사라지고 부모를 따른다. ui-state 전체가 64 KiB(`UI_STATE_MAX_BYTES`)를 넘으면 파일 전체가 버려지므로, 다른 선택만 저장하고 사라진 폴더를 정리해 저장값을 작게 둔다.
- `app/src/renderer/App.tsx`: 정렬 변경을 `shellProjects`에 저장하는 경로(그룹 닫힘 저장, `toggleShellGroup`과 같은 경로).
- `ShellProject`를 필드 목록을 손으로 적어 다시 만드는 곳이 여럿 있어서, 새 필드는 빠뜨리면 말없이 사라진다(postmortem 2026-11-01과 2026-11-26 재발). 정렬 필드를 다섯 곳 모두에서 옮긴다:
  - `parseUiState`(`uiState.ts`): 프로젝트를 필드별로 읽는다.
  - `mergeShellProjects`와 `ShellTouched`(`App.tsx`): 시작 시 ui-state 읽기 전에 사람이 고른 정렬은 키(프로젝트 키와 경로)마다 사람의 값을 지키고(지운 것 포함), 나머지 키는 읽은 값을 쓴다. 그룹 닫힘의 `shellTouched.groups`와 같은 방식이다.
  - `reconcileProjects`(`shellNavigation.ts`): 프로젝트 묶음이 다시 만들어질 때, 한 키의 저장값은 그 프로젝트로 합쳐지는 이전 프로젝트들이 모두 같은 값을 가질 때만 남긴다(값이 없는 것도 하나의 값으로 본다). 그룹 닫힘의 "모든 이전 프로젝트가 닫았을 때만" 규칙과 같은 방향이다.
  - `App.tsx`의 worktree 선택(`selectedRoot`를 바꾸는 `setShellProjects`)과 목록 정리 effect(`reconcileProjects` 뒤 `selectedRoot`를 맞추는 곳): 지금 `collapsed`, `groups`를 손으로 옮기는 자리에 정렬도 옮긴다.

## 순수 함수로 뺄 부분 (`/tdd` 대상)

- `sortedCanvases(entries, order)`(`canvasOrder.ts`): 같은 단계의 폴더와 캔버스를 최근 수정순 또는 이름순으로. 이름순은 `Intl.Collator("en", { numeric: true, sensitivity: "base" })`(지금 `canvasOrder.ts`의 `natural`)로 폴더 이름과 캔버스 stem(`canvasLabel`)을 비교하고, 같으면 경로(폴더는 폴더 경로)를 비교한다. 그래서 같은 단계의 `inputs/`와 `inputs.html`은 `.doan/ds/inputs` < `.doan/ds/inputs.html`로 폴더가 먼저다. 비교 키는 파일 이름이 아니라 stem이므로 `foo` < `foo-bar`다(postmortem 2026-10-21). 이름순은 수정 시각을 읽지 않으므로 시각이 없는 행도 이름 자리에 놓인다.
- `effectiveOrder(path, saved)`: 폴더의 적용 정렬. 자기 저장값, 없으면 가장 가까운 상위 폴더의 저장값, 없으면 그룹의 저장값, 없으면 최근 수정순.
- `chooseOrder(saved, path, order)`: 고른 정렬을 저장값에 반영. 부모의 적용 정렬과 같으면 그 폴더의 저장값을 지운다. 바뀐 폴더 아래의 저장값은 건드리지 않는다.
- `uiState`의 정렬 읽기·쓰기: 모르는 값, 그룹 디렉터리 밖 경로, `.`로 시작하는 세그먼트와 빈 세그먼트가 있는 경로를 버린다. 저장값이 없으면 필드도 없다.
- `mergeShellProjects`, `reconcileProjects`의 정렬 처리(위 '영향 범위').

- 공통 컨텍스트 메뉴의 순수 부분: 열 위치 계산(`menuAnchor(point | triggerRect)`)과 열 수 있는지 판정(잠금, 메뉴 없음). 메뉴를 그리는 React 부품 자체는 DOM 테스트 대상이다.

- Go `sortTarget(root, path)`: 그룹 또는 폴더 경로 판정과 정규화(절대 경로, 끝의 `/`, `.`로 시작하는 세그먼트 거부). `sortReply`: v9 응답 한 줄을 명령 결과나 실패로.
- TS `validateSortRequest`(스키마)와 main의 판단 순서(스키마 → token(대화 token 포함) → 등록된 root → 준비 → 폴더 존재), renderer의 답 판단(ui-state 읽기 전, 잠금, `expires` 지남).

## postmortem에서 가져온 주의점

- 2026-11-29 "The preset drawer clipped its notice and hid the focused row under a sticky header": 정렬을 바꾼 뒤 포커스된 행이 보이는 자리에 있는지 확인한다.
- 2026-11-17 "A base rule an audit called dead still coloured and positioned the sidebar rows": 그룹 머리에 메뉴 버튼을 더할 때 사이드바 행의 기본 규칙과 겹치는지 computed style로 확인한다(`/design-sync`).
- 2026-11-01 "A ui-state save sent before the startup read could replace every remembered field"와 2026-11-26 재발("sidebar memory after a cancelled startup restore"): 시작 복원이 취소된 뒤에도 정렬 저장값이 적용되고 덮어써지지 않는지, 그룹 닫힘 상태와 같은 경로(`mergeShellProjects`)로 확인한다. `ShellProject`를 다시 만드는 다섯 곳 모두에서 필드가 남는지 테스트한다.
- 2026-11-03 "A canvas row menu closed by Esc dropped focus to the page body": 쉬는 상태의 메뉴 버튼을 `display: none`으로 숨기면 Esc 뒤 포커스가 돌아올 곳이 없다. 시각적으로만 숨긴다.
- 2026-10-21 "Sorting file names does not sort the ids derived from them": 이름순은 stem으로 비교하고, 다른 이름의 접두사인 이름(`foo`, `foo-bar`)을 테스트에 넣는다.

## 형식, 규약, 결정에 미치는 영향

- PRODUCT §5 item 1: "listed newest-modified first within each group" 문장(canvas-folders가 폴더 규칙으로 바꾼 뒤의 문장)을 폴더별 정렬 규칙으로 바꾸고, 그룹 머리와 폴더 행의 메뉴를 더한다.
- ARCHITECTURE §7 ui-state의 사이드바 저장값(폴더 열림 상태 옆)에 정렬을 더한다.
- `docs/design/shell.md` 'Sidebar groups': 지금 "Hover and keyboard focus keep it (no menu takes its place)"라고 적힌 그룹 머리 슬롯 문장을 메뉴 버튼 규칙으로 바꾼다(T4 `/design-sync`).
- 새 app-socket v9(`sort`), 새 CLI 명령 `doan sort`, 가이드 한 줄. ARCHITECTURE §4(첫 문단의 앱이 필요한 명령 목록, 'App-socket credentials'의 대화 token 버전, 'Dispatch'의 버전 범위, 'CLI reader'의 `busy` 문장, 새 v9 절), §7(main ↔ renderer 정렬 요청 IPC), §11(버전 목록과 fixtures), §12(명령과 결과, `folder_not_found`의 exit), §14(eval 가짜 앱의 v9), PRODUCT §5 item 10의 CLI 명령 목록, README의 CLI 표와 "앱 없이 동작하는 명령" 문장에 더한다. `doan check`는 바뀌지 않는다. 가이드와 CLI 출력이 바뀌므로 `/agent-eval`이 필요하다.

## 읽은 design preset

- `clarify`(메뉴 문구, 버튼 이름). canvas-folders에서 읽은 `harden`의 많은 항목·긴 이름 기준도 정렬된 목록에 그대로 적용한다.

## PoC

- 없음.

## 그 밖의 결정 (사용자)

- `doan sort`는 에이전트 허용 규칙(`app/src/main/agentSetup/plan.ts`의 `CODEX_ALLOWED_COMMANDS`, `CLAUDE_ALLOW_RULES`)에 넣지 않는다. 사람이 요청할 때만 쓰므로 그때 한 번 승인받으면 되고, 규칙 문구를 바꾸면 `EARLIER_CODEX_RULES` 이전 작업까지 따라온다.
- 가이드 출력 예산이 거의 찼다(develop 기준 `doan skill --json` 21,830 B, 예산 22,000 B). canvas-folders, canvas-sort, board-context-menu가 모두 가이드에 문장을 더하므로, 더하는 만큼 다른 문장을 줄인다.

## 드래프트에서 정한 것 (사용자)

드래프트 `.doan/canvases/canvas-sort.html`(프레임 `menu`, `name-order`)을 사용자가 앱에서 확정했다. tasks T1은 끝났다.

- 그룹 머리와 폴더 행에서 메뉴 버튼이 보이는 동안(hover, 키보드 포커스, 메뉴 열림) 버튼은 상태 슬롯과 개수 칩 자리를 함께 차지한다. 둘 다 접근성 트리에는 남고 눈에만 숨는다. 기본 폭 220에서 그룹 이름이 잘리지 않게 하기 위해서다.
- 메뉴 문구: 머리 "Sort by", 항목 "Last edited"(앱이 수정 시각을 "Edited <time>"으로 보이는 것과 맞춤)와 "Name". 적용 중인 항목에 체크.
- 부모에게서 받은 정렬은 메뉴에서 따로 표시하지 않는다. 메뉴는 적용 중인 정렬에 체크만 한다. 따로 정하지 않은 폴더는 부모를 따른다.

## 드래프트 요청

`/design-draft canvas-sort`로 새 드래프트 `.doan/canvases/canvas-sort.html`(캔버스 id `canvas-sort`)을 canvas-folders 드래프트 위에 그린다. 프레임:

- `menu`: 그룹 머리와 폴더 행의 메뉴 버튼(hover, 포커스), 우클릭으로 포인터 자리에 열린 메뉴(그룹 머리 하나, 캔버스 행 하나), 상태 신호를 가진 닫힌 그룹 머리와 닫힌 폴더 행에서 메뉴 버튼이 보일 때, 열린 "Sort by" 메뉴(적용 중 표시, 부모에게서 받은 정렬의 표시 여부).
- `name-order`: #433의 숫자 접두사 이름(`000-010-signin`, `010-050a-members`, `020-010b-products-detail`)을 이름순으로 본 Design system과 Canvases. 한 폴더만 최근 수정순으로 따로 정한 모습.
