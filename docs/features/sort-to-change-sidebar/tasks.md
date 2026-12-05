# `doan sort` 은퇴와 `doan_change_sidebar` 정비 — tasks

선행 조건: `control-eval`과 `handoff-send-control-tools` 병합. 순서: 순수 함수 → 도구·renderer(I/O) → eval → 제거 → 실제 확인 → 문서. `---`는 commit 경계다.

## T1. 순수 함수: slot 변환, lock 판정, 폴더 대상, 인자 조합

- 검증: `npm --prefix app test` (새 테스트 red → green)

## T2. 순수 함수: 정렬 경로 검증(TS로 이전), `sidebar` 섹션 빌더

- Go `TestSortPathRuleMatchesTheSchema`의 케이스를 TS 테스트로 옮긴다. 섹션 빌더에는 사라진 폴더를 빼는 케이스를 둔다.
- 검증: `npm --prefix app test` (red → green)

---

## T3. `doan_change_sidebar`와 renderer 처리

- `sort`, `collapseAll`, 최종 `slot`, `expanded` 거부, 폴더 검증, 동작별 lock을 넣는다. 거부 코드와 메시지 쌍을 같이 테스트한다.
- 검증: `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint`

## T4. `doan_get_context` `sidebar` 섹션, `doan_get_view` `projects` 제거

- 도구 설명은 `clarify` preset을 읽고 쓴다.
- 검증: `npm --prefix app test`

---

## T5. eval

- S1, S2의 판단을 control-eval C 시나리오로 옮긴다. 둘이 재던 판단은 "사람이 요청하면 정렬한다"와 "요청이 없으면 정렬을 건드리지 않는다"이다. 옮긴 뒤 `/agent-eval`의 S1, S2를 지우고, `codex-rule.ts`에서 `sort`를 뺀다. `doan_get_view`에 기대던 C 시나리오가 있으면 새 id로 바꾼다.
- 검증: `node --test 'eval/**/*.test.ts'`, `node eval/run.ts --self-test` → `self-test PASS`, control-eval self-test PASS

---

## T6. CLI·socket·renderer sort 요청 경로 제거

- design.md '제거' 목록을 지운다. 구버전 v9·v12 요청에 v1 `bad_request`로 답하는지 runtime 테스트로 확인한다.
- 검증:
  - `go test ./...`, `go vet ./...`, `npm --prefix app test`
  - `rg -n 'doan sort|app-socket[.-]v(9|12)\b|"v(9|12)"|sortRequestStep|onSortRequest|doan-sort:' app/src cli schema eval` → 0
  - `ls schema schema/fixtures | rg 'v(9|12)\b'` → 0

---

## T7. 실제 확인

- `/runtime-test`: Claude Code와 Codex의 실제 앱 대화(control-eval의 eval 전용 프로필, 가벼운 모델)에서 확인한다.
  - 정렬 바꾸기와 `sidebar` 섹션 읽기
  - Collapse all
  - 최종 위치로 순서 이동
  - lock 중 펼침은 허용되고 정렬은 거부되는지
  - control-eval의 옮긴 C 시나리오
- 검증: 각 흐름의 결과가 사람의 메뉴 조작 결과와 같다(같은 `ui-state` 값). real-state PASS.

## T8. 최종 게이트

- 검증: `node .agents/skills/verify/scripts/verify.mjs --eval` PASS

---

## T9. 문서 승격과 정리

- design.md 'Conventions·Decision 영향'의 PRODUCT, ARCHITECTURE, BACKLOG, README 항목을 현재 규칙으로 고친다(영어). README는 `/publish` 대상으로 적는다.
- `docs/features/sort-to-change-sidebar/`를 지운다.
- 검증: `rg -n 'doan sort|app-socket v(9|12)\b' docs README.md`를 돌리면 postmortem, rounds 기록, 남은 features 문서에서만 나온다.
