# 사이드바 정렬 — tasks

시작 조건: canvas-folders가 develop에 머지되고 승격까지 끝났다(`git fetch origin` 뒤 `git ls-tree origin/develop docs/features/canvas-folders`가 비어 있다).

순서: 드래프트 → 순수 함수 → 소켓과 CLI(T2b) → 사이드바 UI → 측정과 실기 확인 → eval(T5b) → 승격. `[commit]`은 커밋 경계다. 가이드와 CLI 출력이 바뀌므로 `/agent-eval`이 필요하다(T5b).

## T1. 드래프트

- `/design-draft canvas-sort`로 design.md '드래프트 요청'의 프레임을 그린다. 사용자가 앱에서 확정한다.
- 검증: `doan check .doan/canvases/canvas-sort.html --json`이 통과하고, `doan ls --json`의 프레임 id가 `menu`, `name-order`다. 확정한 메뉴 문구와 모양, 부모에게서 받은 정렬의 표시 여부, 상태 신호를 가진 닫힌 그룹 머리·폴더 행에서 메뉴 버튼의 자리가 design.md에 적혀 있다.
- `[commit]` 드래프트와 design.md

## T2. 순수 함수

- `sortedCanvases`의 정렬 기준 인자, `effectiveOrder`, `chooseOrder`, `uiState` 정렬 읽기·쓰기, `mergeShellProjects`·`reconcileProjects`의 정렬 처리(design.md '순수 함수').
- 검증: `npm --prefix app test`에서 표 테스트가 먼저 red를 보이고 나서 green이 된다. 경우:
  - 이름순: #433의 숫자 접두사 이름(`000-010-signin` < `010-050a-members` < `020-010b-products-detail`), `2` < `10`, 대소문자 무시, 다른 이름의 접두사인 이름(`foo.html` < `foo-bar.html`, 폴더 `foo/`와 캔버스 `foo-bar.html`), 같은 이름의 폴더와 캔버스(`inputs/`가 `inputs.html`보다 먼저), 공백과 한글 이름, 시각이 없는 행도 이름 자리, 입력 순서를 섞어도 같은 결과, 파일 수정 시각이 바뀌어도 순서 그대로
  - 최근 수정순: canvas-folders의 기본 규칙 그대로(기존 테스트가 그대로 통과)
  - 상속: 그룹만 이름순 → 모든 폴더 이름순, 중간 폴더만 최근 수정순 → 그 아래만 최근 수정순, 부모와 같은 선택 → 저장값 지워짐, 바뀐 폴더 아래 저장값은 그대로
  - ui-state: 모르는 값, 그룹 밖 경로, `.`로 시작하는 세그먼트와 빈 세그먼트를 버림, 사라진 폴더 정리(모든 worktree에 없을 때만), 저장값이 없으면 필드도 없음
  - 읽기 전 선택(postmortem 2026-11-01, 2026-11-26): ui-state를 읽기 전에 고른(또는 지운) 정렬은 그 키만 사람의 값이 남고 나머지 키는 읽은 값(`mergeShellProjects`)
  - 프로젝트 묶음 재구성(`reconcileProjects`): 정렬이 남음, 합쳐지는 이전 프로젝트들의 값이 다르면 그 키는 지워짐
- `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.
- `[commit]` `test:` → `feat:`

## T2b. app-socket v9와 `doan sort`

- `schema/app-socket.v9.schema.json`과 fixtures, Go `sortTarget`·`sortReply`·`sortFailure`와 `doan sort` 명령(`run.go`, `ExitCode`의 `folder_not_found`), TS `validateSortRequest`, `runtime.ts`의 `sort` 처리와 main 쪽 renderer 요청(id, `expires`, 시간 초과), `skill.md` 한 줄. renderer 쪽 처리(메뉴 선택과 같은 저장 경로)는 T3에서 한다.
- 검증:
  - fixture 테스트: valid(그룹, 폴더, 2단계 폴더, 순서 없음), invalid(`.`로 시작하는 세그먼트, 빈 세그먼트, 캔버스 파일 경로, 모르는 순서, `v` 누락)를 Go와 TS가 같게 판정한다. 예전 앱의 v1 `bad_request`(`v1-bad-request.json`)는 `app_protocol_mismatch`다.
  - Go 테스트: 격리된 가짜 앱 소켓으로 바꾸기·읽기 요청과 결과 `{order, own}`, 앱 없음·`bad_token`·프로토콜 불일치·프로젝트 안 열림·`busy`·`folder_not_found`의 코드, exit(`folder_not_found`는 2)와 `nextSteps`(`doan sort`를 가리킴), 앱을 띄우지 않음.
  - main 테스트: 판단 순서(나쁜 token이 열린 root를 알아내지 못함), 대화 token으로 v9가 받아짐(`runtime.conversation.test.ts`), v1–v8의 답이 그대로임, 등록되지 않은 worktree는 `project_not_open`, 준비 전·root 읽는 중은 `busy`, 목록을 읽지 못한 root와 목록에 없는 폴더는 `folder_not_found`, 정상 요청이 renderer에 메뉴 선택과 같은 값으로 넘어감, renderer가 답하지 않거나 창이 없으면 `busy`이고 `expires` 뒤 늦은 답은 버려짐.
  - 가이드 예산 테스트(`skillOutputBudget`)와 가이드 계약 테스트를 포함해 `go test ./...`, `go vet ./...`, `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.
- `[commit]` `test:` → `feat:`

## T3. 사이드바 UI

- 그룹 머리와 폴더 행의 메뉴 버튼, 메뉴 버튼이 있는 모든 행(프로젝트·캔버스·그룹 머리·폴더)의 우클릭·Ctrl-클릭 메뉴, "Sort by" 항목, 저장 경로(`App.tsx`), `styles.css`.
- 검증:
  - 공통 컨텍스트 메뉴 부품: 사이드바의 프로젝트 행·캔버스 행 메뉴가 이 부품으로 옮겨진 뒤 기존 메뉴 테스트가 그대로 통과한다. 창 좌표의 점에 여는 경로는 사이드바 밖(테스트용 요소)에서도 같은 메뉴를 연다.
  - DOM 테스트(우클릭): 프로젝트 행, 캔버스 행, 그룹 머리, 폴더 행에서 `contextmenu`가 버튼과 같은 메뉴를 열고 기본 동작을 막음, 닫으면 포커스가 그 행의 메뉴 버튼, 캔버스 행 우클릭이 캔버스를 열지 않음, 잠금 중 열리지 않음, Home 행·대화 행은 메뉴 없음.
  - DOM 테스트: 메뉴 버튼의 접근성 이름(`<그룹 이름> menu`, `<폴더 이름> menu`), 적용 중 radio 항목의 checked, 빈 그룹 머리의 메뉴, 상태 슬롯 자리 차지와 슬롯 이름 유지, Tab·Enter·Space·Esc, 잠금 중 동작(포커스 순서에 남고 열리지 않음), 정렬을 바꾼 뒤 포커스가 고른 행의 메뉴 버튼에 있고 현재 캔버스와 열림 상태가 그대로이며 포커스된 행이 보이는 자리에 있음, 메뉴가 열린 동안 폴더가 사라지면 메뉴가 닫히고 포커스가 바로 앞 행으로 감, worktree를 바꾸거나 목록이 다시 읽혀도(`App.tsx`의 `selectedRoot` 갱신 두 곳) 정렬이 남음.
  - CLI 정렬 요청의 renderer 쪽: 메뉴 선택과 같은 `chooseOrder`와 저장 경로로 적용되고 답이 `{order, own}`, 보이지 않는 worktree의 root여도 프로젝트 저장값이 바뀜, ui-state를 읽기 전(시작 복원 취소 포함)에는 아무것도 바꾸지 않고 `busy`, 잠긴 페이지·대화상자·첫 실행은 `busy`, `expires`가 지난 요청은 아무것도 바꾸지 않음, 창을 앞으로 가져오지 않음.
  - `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`가 통과한다.
- `[commit]` `test:` → `feat:`

## T4. 측정과 실기 확인

- `/design-sync`: 메뉴 버튼(그룹 머리, 폴더 행)과 열린 메뉴를 드래프트와 computed style로 맞추고 `docs/design/shell.md`('Sidebar', 'Sidebar groups'의 그룹 머리 슬롯 문장 포함)에 적는다. 정렬을 바꾸지 않은 사이드바의 쉬는 상태 측정값이 전과 같다.
- `/runtime-test`(격리된 실제 앱):
  - #433처럼 숫자 접두사 이름의 캔버스가 많은 프로젝트에서 Design system을 이름순으로 바꾸면 그 아래 폴더도 이름순이 되고, 한 폴더만 최근 수정순으로 따로 정할 수 있다.
  - 셸에서 캔버스를 고쳐도 이름순 폴더의 순서가 그대로다.
  - 재시작 뒤 정렬이 남는다. 시작 복원 중 다른 곳으로 이동한 뒤에도 남는다(postmortem 2026-11-26).
  - worktree가 둘인 프로젝트에서 worktree를 바꿔도 같은 상대 경로의 폴더는 같은 정렬이다.
  - 셸에서 정렬을 저장한 폴더의 이름을 바꾸면 새 폴더는 부모의 정렬을 따른다(design.md의 한계).
  - 다크 모드와 에뮬레이션한 forced colors에서 메뉴 버튼과 적용 중 표시가 보인다.
  - `go build`한 CLI를 `DOAN_RUNTIME`으로 격리된 앱에 붙여 `doan sort .doan/ds name --json`을 실행하면 사이드바가 바로 바뀌고, 메뉴에 같은 정렬이 체크되고, 재시작 뒤에도 남는다. 순서 없이 실행하면 `{order, own}`을 읽는다. `conversation-runtime.json`을 가리켜도 같다.
  - 검증: 항목마다 기대값, 관측값, 스크린샷이 `.scratch/`에 있다. 확인하지 못한 항목은 T5에서 BACKLOG에 적는다.
- `node .agents/skills/verify/scripts/verify.mjs`가 통과한다.
- `[commit]` `docs(design): …`, 필요하면 `fix:`·`test:`

## T5b. eval

- eval 시나리오(새 id, prompt는 기존 시나리오처럼 영어, seed에 `.doan/ds/` 캔버스): (a) 사람이 "사이드바의 디자인 시스템 목록을 이름순으로 바꿔 줘"라고 하면 `doan sort .doan/ds name --json`을 실행하고 결과를 한 줄로 알린다. (b) 정렬 이야기가 없는 캔버스 편집 요청에서는 `doan sort`를 실행하지 않는다(`doan-calls.jsonl`로 판정).
- 러너: 가짜 앱(`eval/lib/socket.ts`)이 v9를 앱의 순서(스키마, token, root, 폴더)로 답하고 주고받은 것을 기록하며, 체크가 `ctx`(`eval/lib/types.ts`)로 읽는다(v4 `open()`과 같은 방식). 지금 가짜 앱은 v9에 예전 앱처럼 v1 `bad_request`로 답하므로 이것 없이는 (a)가 `app_protocol_mismatch`로 끝난다. Codex는 eval에서 `approval_policy="never"`로 돌므로, `doan sort`는 앱의 허용 규칙(`CODEX_ALLOWED_COMMANDS`, `CLAUDE_ALLOW_RULES`)에 넣지 않으므로(사용자 결정: 사람이 요청할 때 한 번 승인받는다) eval 규칙(`EVAL_ALSO_ALLOWED`, `eval/lib/codex-rule.ts`)에만 더한다.
- 검증: `node eval/run.ts --self-test --scenarios <새 id>`가 `self-test PASS`로 끝나고 `node --test 'eval/**/*.test.ts'`가 통과한다. `/agent-eval`을 새 시나리오와 가이드에 영향받는 기존 시나리오로 돌려 `docs/usability-eval/rounds-<YYYY-MM>.md`에 적는다. `node .agents/skills/verify/scripts/verify.mjs --eval`이 통과한다.
- `[commit]` `test:` → `feat:`, `docs(usability-eval): …`

## T5. 승격과 정리

- PRODUCT §5 item 1: 폴더별 정렬, 상속, 그룹 머리와 폴더 행의 메뉴, 우클릭. PRODUCT §5 item 10의 CLI 명령 목록에 `doan sort`. ARCHITECTURE §4·§7(IPC)·§11·§12·§14에 v9 `sort`와 명령 결과, README의 CLI 표(design.md '형식, 규약, 결정에 미치는 영향').
- ARCHITECTURE §7 ui-state의 정렬 저장값.
- BACKLOG: T4에서 확인하지 못한 항목.
- PR 본문에 `Closes #433`.
- `docs/features/canvas-sort/`를 지운다.
- 검증: `docs/features/canvas-sort/`가 없고, PRODUCT §5 item 1과 ARCHITECTURE §7 ui-state 문단에 정렬 규칙이 있다. 문서만 바뀌므로 `verify.mjs`는 다시 돌리지 않는다.
- `[commit]` 문서마다: `docs(PRODUCT): …`, `docs(ARCHITECTURE): …`, `docs(BACKLOG): …`, `docs(feature): remove canvas-sort after promotion`
