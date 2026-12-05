# `doan sort` 은퇴와 `doan_change_sidebar` 정비 — tasks

선행 조건: `control-eval`과 `handoff-send-control-tools` 병합. T1·T2(순수 함수)는 선행 병합 없이 진행할 수 있다. T3부터는 `controlTools.ts`·`runtime.ts`가 handoff 쪽 변경 위에 있어야 한다.
순서: 순수 함수 → 도구·renderer·스냅숏(I/O) → eval·제거 → 실제 확인 → 문서. `---`는 commit 경계다.

## T0. Settings 화면의 사이드바 확인

- `/runtime-test`로 Settings·Project Settings 페이지에서 사이드바에 프로젝트 트리가 보이는지 확인하고, design.md 'lock 규칙'을 확정한다.
- 검증: 스크린샷과 DOM 읽기를 `.scratch/runtime-test/sort-to-change-sidebar/`에 남긴다.

---

## T1. 순수 함수: `sidebarRequestPlan`, slot 변환, 폴더 대상, `collapseAll` 판정

- 꼭 넣을 케이스:
  - slot: 프로젝트 하나, 같은 위치, 범위 밖(음수·길이 이상), 숨은 auto-registered worktree가 있는 카드, 미확정 카드
  - lock 종류별 필드 허용표
  - 거부되는 필드가 섞이면 아무것도 바꾸지 않음
  - Settings에서 `collapseAll`
  - problem·loading의 `expanded`
  - 그룹 디렉터리·shown worktree 아닌 root의 `folders`
- 검증: `npm --prefix app test` (새 테스트 red → green)

## T2. 순수 함수: `sidebarSortPath`, control용 `sortRequestStep`, 섹션 빌더

- Go `TestSortTarget`·`TestSortPathRuleMatchesTheSchema`의 케이스와 `runtime.sort.test.ts`의 다음 케이스를 TS로 옮긴다.
  - `shown()` 판정: 빈 그룹, 사라진 폴더, 이름이 바뀐 폴더
  - 세 순서 × 자기·상속의 `{order, own}`
- 섹션 빌더 케이스: 사라진 폴더, 목록 밖 경로 버림, row 없는 자기 순서 기록
- 검증: `npm --prefix app test` (red → green)

---

## T3. 도구와 renderer 처리

- `doan_change_sidebar`의 schema·설명을 고친다(`clarify` preset을 읽고 쓴다).
- `failureCodes`에 새 코드를 넣는다.
- renderer 게이트를 나눈다(`starting`은 `not_ready`, lock 종류별 처리, `waitingFor`).
- `collapseAllProjects`가 boolean을 돌려주게 한다.
- `shellSort.dom.test.ts`가 고정하던 것을 control `sort`·`slot`·`collapseAll` 핸들러의 DOM 테스트로 옮긴다. 대상은 React 우선순위 쓰기와, 사람 메뉴와 도구가 같은 스냅숏에서 쓰는 경쟁이다.
- `runtime.sort.test.ts`가 고정하던 동시 요청과 timeout은 control operation 쪽 테스트로 옮기거나, 이미 덮인다는 근거를 적는다.
- 검증: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`

## T4. 사이드바 스냅숏과 `doan_get_context` `sidebar`, `doan_get_view` `projects` 제거

- 새 채널과 `senderAllowed.ts`, main의 마지막 스냅숏 보관, `{ready:false}`, 목록 밖 경로 버림.
- `doan_get_view`의 설명과 설명 테스트를 고친다. `sidebar` 섹션 설명에도 pin을 둔다.
- 검증: `npm --prefix app test`, `npm --prefix app run typecheck`

---

## T5. C10 시나리오

- control-eval에 C10(S1 이전)을 추가한다: `scenario.json`, `rubric.md`, `checks.ts`, self-test pass·fail fixture.
- 모든 C 시나리오에 공통 체크 "요청 없는 `doan_change_sidebar` 0회"를 넣는다(S2 대체).
- C7(사이드바 숨기기 → `doan_change_panels`)이 바뀐 도구 설명 뒤에도 유지되는지 확인한다.
- 검증: control-eval self-test(control-eval이 정한 명령) PASS

## T6. CLI·형식·앱 sort 경로·eval 제거 (한 commit)

- design.md '제거' 목록 전부를 지운다. eval lib 정리와 schema 삭제는 같은 commit에 둔다. `earlierAppRefusal`은 render 쪽으로 옮기고 v13 fixture로 테스트한다.
- `skill.md`의 sort 줄을 guide 한 줄로 바꾼다.
- 검증:
  - `go test ./...`, `go vet ./...`, `npm --prefix app test`, `node --test 'eval/**/*.test.ts'`, `node eval/run.ts --self-test` → `self-test PASS`
  - 아래 grep이 모두 0이다.
    - `rg -n 'doan sort|app-socket[.-]v(9|12)\b|"v(9|12)"|9 \| 12|sortRequestStep\(.*expires|onSortRequest|answerSortRequest|doan-sort:|validateSort|ValidateSort|SortRequest\b|SortResponse|SortExchange|sortLog' app/src cli schema eval`. 남겨 둔 control용 `sortRequestStep`은 예외다.
    - `ls schema schema/fixtures | rg 'v(9|12)\b'`

---

## T7. guide 변경에 따른 `/agent-eval`

- guide가 바뀌었으므로(AGENTS.md 'Workflow') 영향 받는 시나리오를 돌린다. 대상은 guide의 바뀐 줄 주변을 쓰는 시나리오다. id는 이 task에서 grep으로 정한다.
- 검증: `npm --prefix app run package` 뒤 `node eval/run.ts --scenarios <id> --agents claude,codex`를 돌린다. 기록이 rounds 파일에 있어야 한다.

## T8. 실제 확인

- `/runtime-test`: 실제 앱 대화에서 Claude Code·Codex로 확인한다. 조건은 control-eval의 eval 전용 프로필, 가벼운 모델이고, Keychain 프롬프트가 뜨면 멈춘다(control-eval T0 규칙).
- 흐름별 기대값:
  - 정렬 `{path: .doan/ds, order: name}` → 사람의 Sort by > Name (A–Z)와 같은 `ui-state` `sort` 값, `{order:name, own:true}`
  - `sidebar` 섹션 읽기 → 위 정렬과 지금 펼침이 보인다
  - `collapseAll` → ⌥L과 같은 `ui-state` 펼침 값, 상태 줄 "Projects collapsed."
  - `slot` 최종 위치 → 사람의 Move Up/Down과 같은 순서
  - Add Projects lock 중 `expanded` 허용, `sort`는 `ui_busy {waitingFor: add_projects}`
  - C10 1회
- 검증: 흐름별 기대값이 일치하고 real-state가 PASS다.

## T9. 최종 게이트

- 검증: `node .agents/skills/verify/scripts/verify.mjs --eval` PASS

---

## T10. 문서 승격과 정리

- design.md 'Conventions·Decision 영향'의 PRODUCT·ARCHITECTURE·BACKLOG·USABILITY-EVAL·README·DIRECTORY 항목을 고친다(영어). README는 `/publish` 대상이다.
- `docs/features/sort-to-change-sidebar/`를 지운다.
- 검증: `rg -n 'doan sort|app-socket[ .-]?v(9|12)\b|v9 and v12' docs README.md`를 돌린다. 결과는 postmortem, rounds 기록, 남은 features 문서, BACKLOG의 새 후보 줄에서만 나와야 한다.
