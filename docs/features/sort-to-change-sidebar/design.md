# `doan sort` 은퇴와 `doan_change_sidebar` 정비 — design

## 도구 형태

`doan_change_sidebar {root, expanded?, folders?, slot?, sort?: {path, order}, collapseAll?: true}`

- **`sort`**: main에서 경로를 검증한다. 지금 `sortRequests.ts`의 경로 규칙(`.doan/ds`, `.doan/canvases`와 그 아래, 빈 세그먼트·점으로 시작하는 세그먼트·`*.html` 마지막 세그먼트 거부)과 `shown()`(목록이 읽혔고 그룹이거나 그 아래에 row가 있는 폴더)을 쓴다.
  - renderer는 `setShellSort`와 `chooseOrder`(App.tsx의 Sort by 경로)로 적용하고 `{order, own}`을 돌려준다.
- **`collapseAll`**: renderer의 `collapseAllProjects`를 부른다. `canCollapseAll`이 false면 `nothing_to_collapse`로 거부한다.
- **`slot`**: 최종 위치를 받아 순수 함수로 삽입 지점으로 바꾼 뒤 `moveProject`에 넘긴다. 결과가 이동 없음이 될 입력(지금 위치와 같음)은 `completed {moved:false}`로 답한다. 옮길 수 없는 경우는 `reorder_unavailable`로 거부한다.
- **`expanded`**: 대상이 `listed`가 아니면 `not_listed`로 거부한다.
- **`folders`**: 다음은 `not_found`로 거부한다.
  - 그룹 디렉터리 자체
  - 카드의 `selectedRoot`가 아닌 root
  - 목록에 그 아래 row가 없는 경로
- 한 호출에 여러 필드를 주면 지금처럼 함께 적용한다. 다만 `collapseAll`과 `expanded`·`folders`를 같이 주면 `bad_request`다. 순서가 모호하기 때문이다.

## lock 규칙

renderer의 공통 게이트(`page.locked` → `ui_busy`)를 동작별로 나눈다.

- lock 중에도 허용: `expanded`, `folders`, `collapseAll`. 사람의 쉐브론, 폴더, Collapse all 규칙과 같다.
- lock 중에는 `ui_busy`: `sort`, `slot`. 지금 `doan sort`와 사람의 드래그 규칙과 같다.
- first run, modal, dialog, 다른 control 흐름이 진행 중이면 지금처럼 모두 `ui_busy`다.
- 거부 메시지와 다음 단계는 postmortem 2026-11 "doan sort's refusals told the agent to wait for the user…"를 따른다. "잠시 뒤 다시"는 저절로 풀리는 상태(`not_ready`)에만 쓰고, 사람이 끝내야 하는 상태(`ui_busy`)에는 무엇을 끝내야 하는지 적는다.

## `doan_get_context` `sidebar` 섹션

- 카드 순서대로 `{roots, selectedRoot, state, expanded, folders(지금 있는 폴더 중 열린 것), sort: [{path, order, own}], }`를 준다. `sort`에는 그룹과 열린 폴더, 그리고 자기 순서가 있는 폴더를 넣는다.
- 전역으로 `{hidden, width, reorderable, collapsible}`을 준다.
- `doan_get_view`의 `projects` 필드는 이 섹션과 겹치므로 지운다. `panels`와 `hiddenUi`는 `doan_get_view`에 남긴다. 도구 설명에서 sidebar 상태는 `doan_get_context` `sidebar`를 가리킨다.

## 제거

- **CLI**: `cli/internal/cli/sort.go`, `sort_rules.go`, `sort_test.go`, `sort_rules_test.go`, help 줄, 명령 등록.
- **형식**: `schema/app-socket.v9.schema.json`, `app-socket.v12.schema.json`, fixture `app-socket-v9`·`app-socket-v12`, TS·Go 등록.
- **앱**:
  - `runtime.ts` `answerLine`의 v9·v12 분기, `sortRequests.ts`의 socket 부분. 경로 검증은 control 도구용으로 남긴다.
  - preload의 `onSortRequest`/`answerSortRequest`와 `doan-sort:request`·`doan-sort:answer` 채널, `senderAllowed.ts`의 해당 항목.
  - App.tsx의 `sortRequest`와 `shellSort.ts`의 `sortRequestStep`. Sort by 메뉴가 쓰는 부분은 남긴다.
- **eval**: `codex-rule.ts`의 `EVAL_ALSO_ALLOWED`에서 `sort`를 뺀다. S1, S2는 control-eval의 C 시나리오로 옮기고 retire한다.
- ARCHITECTURE §4 앞부분의 "a v9 sort read whose order is `name-desc`, answered with the v12 reply" 예외는 함께 사라진다.

## 순수 함수로 떼어낼 부분 (`/tdd` 대상)

- 최종 slot → 삽입 지점 변환과 이동 가능 판정(프로젝트 하나, lock, 카드 미확정)
- 동작별 lock 판정: 어떤 필드가 lock 중에 허용되는지
- 폴더 대상 판정: 그룹 디렉터리, `selectedRoot`가 아닌 root, row 없는 경로
- 정렬 경로 검증: 지금 Go `sortTarget`과 TS 스키마 규칙을 TS 함수 하나로 옮긴다. 기존 `TestSortPathRuleMatchesTheSchema` 케이스를 TS 테스트로 옮긴다.
- `sidebar` 섹션 빌더: 카드, `ui-state`, 목록, 정렬 → 섹션. 사라진 폴더는 빼야 한다.
- 인자 조합 검증(`collapseAll`과 다른 필드)

## 형식 변경

- 제거만 한다(v9, v12). 새 버전은 없다. 다른 경로로 설치된 구버전 CLI의 v9·v12 요청은 v1 `bad_request`로 답하고, CLI는 `app_protocol_mismatch`로 읽는다. runtime 테스트로 고정한다.
- `ui-state.json` 형식은 바뀌지 않는다.

## Conventions·Decision 영향

- ARCHITECTURE §1 'Conventions'와 `doan check`는 바뀌지 않는다.
- **PRODUCT**: In scope 10("sort order는 CLI")·§5 item 1 'Sorting'("An agent reads or changes an order with `doan sort`")·§5 item 10 CLI 목록을 고치고, control 도구의 사이드바 규칙(lock, slot 의미)을 적는다.
- **ARCHITECTURE**:
  - 지울 것: §4 'Sorting the sidebar over app-socket v9 and v12' 절, 앞부분의 v9 예외
  - 고칠 것: v3–v13 credential 목록, §7 'Navigation persistence and IPC'의 `doan sort` request, §11 fixture 목록, §12 `doan sort` 출력, §4 'Built-in in-app control' 경계 목록(CLI의 sort를 control로)
- **BACKLOG**: "Retiring `doan sort` into `doan_change_sidebar`"를 지우고, 그룹 헤드 접기, 대화 목록 접기, 워크트리 선택을 control 도구 후보로 남긴다.
- **README**: CLI 명령 표의 `doan sort`를 지운다(`/publish` 대상).

## Postmortem에서 가져온 함정

- 2026-11 "doan sort's refusals told the agent to wait for the user…": 위 'lock 규칙'. 거부 코드와 메시지 쌍을 함께 테스트한다.
- 2026-12 "App-control tools took six calls…": 도구 설명에 `slot`의 의미(최종 0-기반 위치), 정렬 경로의 출처(`doan_get_context` `sidebar`), "사람이 요청할 때만"을 적는다.
- 2026-12 "In-app control was unreachable… after its prompt guidance left": 도구 설명에서 "sidebar"라는 말을 공유하는 `doan_change_panels`와 `doan_change_sidebar`가 서로 무엇을 하는지 가리켜야 한다(지금 설명 유지).

## 위험과 미지수

- `doan_get_view`에서 `projects`를 빼면, 그 필드를 읽던 에이전트 흐름이나 control-eval 시나리오가 바뀐다. control-eval의 C 시나리오 중 `doan_get_view`에 기대는 것이 있는지 확인하고, 있으면 새 id로 바꾼다.
- page lock 중 Collapse all을 허용하면, Add Projects의 등록 단계 중에 사이드바가 접힌다. 사람에게는 이미 허용된 동작이다(#529 검증에서 View 메뉴로 확인했다).
