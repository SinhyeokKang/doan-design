# `doan sort` 은퇴와 `doan_change_sidebar` 정비 — design

## 도구 형태

`doan_change_sidebar {root?, expanded?, folders?, slot?, sort?: {path, order}, collapseAll?: true}`. `root`는 `collapseAll`만 줄 때 생략할 수 있다.

### 판정 위치와 거부 코드

| 코드 | 어디서 | 언제 | 성격 |
|---|---|---|---|
| `bad_request` | main(zod·조합) | `collapseAll`과 `expanded`·`folders`를 함께 줌, slot이 범위 밖 | 에이전트 수정 |
| `project_not_open` | main / renderer | 등록되지 않은 root, 카드에 없는 root(숨은 auto-registered root 포함) | 에이전트 수정 |
| `not_found` | main(정렬 경로) / renderer(폴더) | 아래 '정렬 경로'와 '폴더 대상' | 에이전트 수정 |
| `not_listed` | renderer | shown worktree가 problem이라 목록이 없음(loading은 `not_ready`) | 상태 |
| `not_ready` | main / renderer | 앱 준비 전, 그 root가 loading, ui-state를 아직 읽지 않음, 카드 미확정 | 저절로 풀림 |
| `ui_busy` | renderer | Settings, modal, first run, 다른 control 흐름, Add Projects·Project Settings lock 중 정렬·slot | 사람이 끝내야 함 |
| `reorder_unavailable` | renderer | 프로젝트가 하나뿐 | 상태 |
| `nothing_to_collapse` | renderer | `canCollapseAll`이 false | 상태 |

- main이 throw하는 새 코드(`not_listed`, `not_ready` 등)는 `failureCodes`(controlTools.ts)에 넣는다. 넣지 않으면 `failed`로 바뀐다.
- renderer의 지금 게이트는 ui-state 미독(`!memoryRead.current`)도 `ui_busy`로 답한다. 이것을 `not_ready`로 나눈다(postmortem 2026-11).
- control 결과에는 메시지 필드가 없다. "무엇을 끝내야 하는지"는 `ui_busy`에 `{waitingFor: "add_projects" | "settings" | "project_settings" | "dialog" | "first_run" | "control"}`로 붙인다. 각 값의 뜻과 다음 행동은 도구 설명에 적는다. 코드·`waitingFor`와 설명 문장의 쌍을 테스트한다.

### 전부 아니면 없음

renderer는 모든 사전 조건(lock, slot 범위, 폴더, listed, 정렬 대상)을 먼저 판정한다. 하나라도 거부되면 아무것도 바꾸지 않는다. 판정은 순수 함수(`sidebarRequestPlan`)가 맡는다.

### `sort`

- **정렬 경로**: main에서 `sidebarSortPath.ts`(새 파일, socket과 무관)로 검증한다.
  - 지금 v9·v12 schema의 패턴과 `not *.html`, `sortRequests.ts`의 `GROUPS`와 `shown()`을 이 파일로 옮긴다. `sortRequests.ts`는 파일째 지운다.
  - 받는 것은 repo-relative 경로뿐이다. 앞의 `./` 하나와 끝 슬래시 하나는 지운다. 절대 경로는 `bad_request`다. 도구 인자는 `doan_get_context` `sidebar`에서 오기 때문이다.
  - 그룹이 비어 있어도 대상이다. 지금 `runtime.sort.test.ts`와 같다.
- **대상 root**: 프로젝트 단위다(사용자 결정, 지금 `doan sort`와 같음). `shown(entry, path)`는 요청한 root의 목록으로 판정한다. 순서는 카드 키와 repo-relative 경로로 저장되어 워크트리끼리 공유된다.
- **적용**: renderer는 `shellSort.ts`의 `sortRequestStep`을 control용으로 남긴다. `expires`와 `SortAsk` 의존만 빼고, 한 스냅숏에서 결정·쓰기·`{order, own}` 응답을 한다(ARCHITECTURE §7의 불변식). 사람의 Sort by 메뉴와 같은 `chooseOrder` 규칙이다. `sidebar` 섹션 빌더도 같은 `effectiveOrder`를 쓴다.

### `collapseAll`

- `collapseAllProjects`가 boolean(접었는지)을 돌려주게 바꾼다.
- 판정은 화면의 `collapsible`과 같은 식이다(`!onSettings && canCollapseAll(...)`). Settings·modal·first run이면 `ui_busy`, 그 밖에 false면 `nothing_to_collapse`다.

### `slot`

- 최종 위치 f를 삽입 지점으로 바꾼다. `f ≤ from`이면 f, `f > from`이면 f+1이다.
- 기준 목록은 보이는 카드(`cards`)다. 숨은 auto-registered worktree는 `moveProject`가 `allEntries`로 같이 옮긴다.
- `cardsSettled`는 `allEntriesRef`로 판정한다. ShellSidebar의 `reorderable`과 같다.
- `f ≥ cards.length`면 `bad_request`다.

### `expanded`와 `folders`

- 기준은 카드의 shown worktree다(`collapseAll.ts`의 `listedProjects` 규칙: 불러온 것, 아니면 `selectedRoot`, 아니면 `roots[0]`). `selectedRoot`는 renderer에만 있으므로 renderer에서 판정한다. main의 지금 `not_found` 검사는 "등록된 root인지"만 남긴다.
- **폴더 대상**: 그룹 디렉터리 자체, shown worktree가 아닌 root, 그 아래 row가 없는 경로는 `not_found`다. 상위가 닫혀 있으면 상위는 그대로 두고 그 폴더만 열림으로 기록한다.

## lock 규칙

- Add Projects lock 중에도 `expanded`, `folders`, `collapseAll`은 허용한다. 사람의 쉐브론·폴더·Collapse all 규칙과 같다(ShellSidebar 주석, PRODUCT의 Collapse all).
- Add Projects lock 중 `sort`·`slot`은 `ui_busy {waitingFor: "add_projects"}`다.
- Settings 페이지에서는 사이드바가 settings 섹션을 보여 주므로, 사람에게 프로젝트 트리가 없다. 그래서 모든 필드를 `ui_busy {waitingFor: "settings"}`로 거부한다.
- Project Settings 페이지에서는 사이드바에 프로젝트 트리와 Collapse all이 보인다(T0 확인, orch.md D8). lock이 없으면 workspace와 같이 모두 받는다. 페이지 lock(`projectSettings.locked`) 중에는 Add Projects lock과 같다: `expanded`·`folders`·`collapseAll`은 받고, `sort`·`slot`은 `ui_busy {waitingFor: "project_settings"}`다. renderer 게이트는 ShellSidebar의 `locked`(`pageLocked`)와 `onSettings`를 그대로 따른다.
- PRODUCT §5 item 1에는 이 규칙을 사람과 도구 공통으로 적는다. 지금 PRODUCT에 명시된 것은 Collapse all뿐이다.

## `doan_get_context` `sidebar` 섹션 (사용자 결정: renderer 스냅숏)

- renderer는 사이드바 상태가 바뀔 때마다 main에 스냅숏을 보낸다. 새 채널은 main-window main frame만 허용하고 `senderAllowed.ts`에 적는다. 스냅숏 형태는 섹션과 같다.
  - 보내는 때: 카드, `selectedRoot`, 펼침, 폴더, 정렬, 목록 상태, `cardsSettled`, `collapsible`이 바뀔 때
  - main은 마지막 스냅숏만 들고 있다. 창이 없거나 아직 보내지 않았으면 섹션은 `{ready: false}`다.
  - main은 renderer에서 자유 텍스트를 받지 않는다. 경로는 main의 목록에 있는 것만 남기고 나머지는 버린다.
- 섹션: 카드 순서대로 `{key, roots, selectedRoot, state, expanded, folders, sort: [{path, order, own}]}`를 넣고, 전역으로 `{reorderable, collapsible}`을 넣는다.
  - `folders`에는 지금 있는 폴더 중 열린 것만 넣는다.
  - `sort`에는 그룹, 열린 폴더, 자기 순서가 있는 폴더를 넣는다.
- `doan_get_view`의 `projects`를 지운다.
  - 읽는 곳은 App.tsx의 `read_view`뿐이고, control-eval C1–C9는 `canvas.document`만 쓴다(확인함).
  - `doan_get_view` 설명의 "sidebar folders"와 `controlTools.test.ts`의 설명 검사를 고친다.

## 제거

- **CLI**:
  - `cli/internal/cli/sort.go`, `sort_rules.go`, `sort_test.go`, `sort_rules_test.go`
  - help 줄, `run.go`의 case
  - `skill.md`의 `doan sort` 줄은 guide 한 줄로 바꾸고, `skill_test.go`의 sort 테스트를 고친다.
  - `earlierAppRefusal`은 `render_protocol.go`가 쓰므로 그쪽 파일로 옮긴다. `TestEarlierAppRefusal`은 `app-socket-v13/response/invalid/v1-bad-request.json`을 읽게 바꾼다.
  - earlier-app 재시도 테스트(`TestSortAsksAnEarlierAppOnceOverV9`)는 CLI 전용 기능이라 함께 사라진다.
- **형식**:
  - schema와 fixture: `schema/app-socket.v9.schema.json`, `app-socket.v12.schema.json`, fixture `app-socket-v9`·`app-socket-v12`
  - Go: `cli/internal/formats/validate.go`의 files 목록·targets·`ValidateSort*`, `validate_test.go`의 v9·v12 부분
  - TS: `app/src/formats/validate.ts`·`types.ts`(`SortRequest`, `SortResponse`, `SortErrorCode`)·`validate.test.ts`의 v9·v12 describe
  - 다른 버전의 isolation 테스트는 v9·v12 행만 빼고 남긴다. 버전 번호는 다시 매기지 않는다.
- **앱**:
  - main: `runtime.ts`의 v9·v12 분기, `RuntimeState.sort`, credential 목록 주석, `index.ts`의 `sortRequests` 배선
  - 테스트: `runtime.sort.test.ts`. 단 "unknown version keeps the v1 refusal" 케이스는 `runtime.test.ts`로 옮기고, v9·v12 줄에 v1 `bad_request`로 답하는지 고정한다. `index.test.ts`의 sort 부분도 고친다.
  - preload: `onSortRequest`·`answerSortRequest`와 `doan-sort:*` 채널, preload 테스트. `senderAllowed.ts` 항목도 지운다.
  - renderer: App.tsx의 `sortRequest` 구독. App.*.test.tsx의 `onSortRequest` mock도 정리한다(약 30개 파일).
  - `agentSetup/plan.test.ts`의 `"sort"`도 고친다.
- **eval**:
  - `eval/lib/socket.ts`의 v9 schema 로드·핸들러·`sortLog`·`sortFolderShown`
  - `eval/lib/sort.ts`, `sort.test.ts`
  - `types.ts`의 `SortExchange`와 `sort()`, `context.ts`의 `sortLog`와 `sort()`, `workspace.ts`의 `sortLog`
  - `run.ts`의 sort 부분, `transcript.ts`의 `DOAN_COMMANDS`에 있는 `"sort"`(Go `run.go` 목록과 비교되므로 같은 commit에서 고친다)
  - `codex-rule.ts`의 `EVAL_ALSO_ALLOWED`에 있는 `sort`, `workspace.test.ts`의 허용 목록
  - S1·S2 디렉터리
  - 이 eval 정리는 schema 삭제와 같은 commit에 둔다. `socket.ts`가 import할 때 v9 schema를 읽기 때문이다.
- ARCHITECTURE §4 앞부분의 "a v9 sort read whose order is `name-desc`, answered with the v12 reply" 예외는 함께 사라진다.

## 순수 함수로 떼어낼 부분 (`/tdd` 대상)

- `sidebarRequestPlan`: 인자·lock 종류·카드·shown worktree·목록 → 적용 계획 또는 거부 코드(`waitingFor` 포함)
- 최종 slot → 삽입 지점, 범위·하나뿐·미확정 판정
- 폴더 대상 판정
- `sidebarSortPath`: Go `TestSortTarget`의 거부 케이스(`.doan`, `.hidden`, `.doan/ds/../ds/x`, `.doan//ds`, 역슬래시, `*.html` 마지막 세그먼트, 절대 경로)와 `TestSortPathRuleMatchesTheSchema`의 케이스를 TS로 옮긴다.
- `sortRequestStep`(control용): 세 순서 × 자기·상속 → `{order, own}`
- `sidebar` 섹션 빌더와 스냅숏 정리(사라진 폴더 제거, 목록 밖 경로 버림)
- `collapseAll` 판정(Settings 포함)

## 형식 변경

- v9·v12는 제거만 하고, 새 socket 버전은 없다. 구버전 CLI의 v9·v12 요청은 v1 `bad_request`를 받는다. 구버전 CLI의 v9 재시도도 v1을 받아 `app_protocol_mismatch`로 끝난다. 앱은 아무것도 바꾸지 않는다.
- 새 IPC 채널(사이드바 스냅숏)이 하나 생긴다. 형태는 TS 내부 타입이고 schema는 없다(§11 'Device-local files'처럼 앱 소유).
- `ui-state.json` 형식은 그대로다.

## Conventions·Decision 영향

- ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.
- **PRODUCT**:
  - In scope 10
  - §5 item 1 'Sorting'(끝 문장, lock 공통 규칙)
  - §5 item 10의 `doan sort` 문단
- **ARCHITECTURE**:
  - §4: 'Sorting the sidebar over app-socket v9 and v12' 절과 앞부분 v9 예외를 지운다. 'CLI reader'의 버전 목록, credential 목록, 경계 목록을 고친다.
  - §7 'Navigation persistence and IPC': `doan sort` request를 control 요청과 스냅숏으로 바꾼다.
  - §11: schema 목록과 fixture·socket 목록의 sort를 지운다.
  - §12: `doan sort` 출력과 종료 코드 표의 sort 행을 지운다.
  - §14: 'Sort scenarios'와 'Check contract'의 `ctx.sort()`를 지운다. §14의 control 문장은 control-eval이 이미 고친 상태를 이어받는다.
- **BACKLOG**:
  - 지울 것: "Retiring `doan sort` into `doan_change_sidebar`" 항목
  - 고칠 것: Sidebar sort의 `doan sort` 검증 공백 줄
  - 추가할 것: 그룹 헤드 접기, 대화 목록 접기, 사람이 드래그하는 중의 control `slot`(Limits)
- **USABILITY-EVAL**: S1·S2 retire 줄, U-068·U-052 상태
- **README**: CLI 명령 표의 `doan sort`(`/publish` 대상)
- **DIRECTORY.md**: `eval/lib`, `cli/internal/cli` 항목의 sort 언급을 확인한다.

## Postmortem에서 가져온 함정

- 2026-11 "doan sort's refusals told the agent to wait for the user…": 위 거부 코드 표. 저절로 풀리는 상태와 사람이 끝내야 하는 상태를 나누고, 코드와 설명 쌍을 테스트한다.
- 2026-12 "App-control tools took six calls…": `sidebar`는 `doan_get_context` 한 번으로 읽는다(스냅숏). 도구 설명에 `slot` 의미와 경로 출처를 적는다.
- 2026-12 "In-app control was unreachable…": `doan_change_panels`와 `doan_change_sidebar`의 설명이 서로를 가리키게 유지한다.

## 한계

- 사람이 프로젝트를 드래그하는 중에 control `slot`이 오면, drag의 `projects` 이벤트는 key 집합만 비교한다. 그래서 drop이 이전 index 기준으로 계산될 수 있다. 드물어서 BACKLOG에 적는다.
- 숨은 auto-registered root를 `root`로 넘기면 `project_not_open`이다(지금과 같다).
- 판정 뒤 적용 단계(expanded → folders → sort → collapseAll → slot)에서 한 필드의 쓰기가 throw하면 앞서 쓴 필드는 남고 결과는 `failed`다. 판정이 같은 스냅숏에서 끝나므로 실제로는 거의 일어나지 않는다.
- Settings 페이지 위에 dialog가 열려 있으면 `waitingFor`는 `settings`다. 사람은 dialog를 먼저 닫아야 한다. 드물다.
- renderer 스냅숏 크기에는 제한이 없다. 보내는 쪽은 main-window main frame뿐이고, main은 읽을 때 정리한다.
