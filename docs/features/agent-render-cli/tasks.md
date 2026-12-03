# agent-render-cli — tasks

하위 1 `render-infra`와 하위 2 `prototype-play-render`가 develop에 병합된 뒤 시작한다. 순서: 스키마와 fixture → 순수 함수 → 셸 → 허용 규칙 → 스킬과 eval → 문서 승격. `── commit ──`은 커밋 경계다.

## 0. 준비

1. postmortem을 다시 grep해 design.md '함정'을 채우고, 하위 1·2의 PR 본문에서 확인하지 못한 항목과 바뀐 함수 모양을 design.md에 옮긴다.
   - 확인: design.md에 두 하위의 PR 번호와 그 내용이 있다.

── commit (`docs(feature): agent-render-cli carries the earlier links' results`) ──

## 1. 스키마와 fixture

2. `schema/app-socket.v11.schema.json`과 `schema/fixtures/app-socket-v11/{valid,invalid}`.
   - 확인: `go test ./...`와 `npm --prefix app test`가 v11 fixture를 읽고 통과한다.

── commit (`test:`) ──

## 2. 순수 함수

3. Go `parseRenderArgs`, `parsePlayArgs`, `renderOutputName`, `pruneRenderDirs`, `busyRetry`, `checkPNG`와 TS `parseRenderCheckRequest`, `parsePlayRequest`의 테스트를 먼저 쓴다(`/tdd`).
   - 확인: `go test ./cli/...`와 `npm --prefix app test`가 새 테스트에서 red.
4. Go `renderTargetCheck`: export 판정을 함께 쓰는 함수로 꺼낸다.
   - 확인: 기존 export 테스트(`TestExportOutputIsPinned` 포함) green.

── commit (`test:`, `refactor:`) ──

5. 3의 구현.
   - 확인: `go test ./...`, `go vet ./...`, `npm --prefix app test`, `npm --prefix app run typecheck`, `npm --prefix app run lint` 통과.

── commit (`feat:`) ──

## 3. 셸

6. 앱: v11 디스패치(스키마 → 토큰 → root → 준비 → 하위 1·2 함수), 결과 보관과 조각 읽기(v10과 같은 수명 규칙).
   - 확인: 단위 테스트 green.
7. CLI: `doan render`, `doan play`, 출력 쓰기와 정리, `busy` 재시도, `app_not_running`과 `nextSteps`, `app_protocol_mismatch`, `--help` 본문.
   - 확인: `go test ./...`. 격리된 `DOAN_RUNTIME`으로 `go run ./cli/cmd/doan render … --repo <tmp> --json`과 `play` 흐름을 앱을 켠 상태와 끈 상태에서 돌린다.
8. `/runtime-test`: 패키징한 앱과 CLI로 프레임, 요소, 키 큰 프레임, 프로토타입 뷰포트 두 개, play 세션(클릭 → 모달, 입력과 Enter, 호버, 스크롤, 링크 두 번, 뷰포트 변경)을 돌린다. 사람 화면에 창이 뜨지 않는지 본다.
   - 확인: 단계별 PNG 기록.

── commit (`feat:`) ──

## 4. 허용 규칙

9. `CLAUDE_ALLOW_RULES`, `codexRuleText()`, `plan.ts` 주석, About 링크 안내 문구.
   - 확인: `plan.test.ts`, `runner.test.ts`, 프로필 허용 규칙 테스트 green.
10. 실제 에이전트 확인: 앱 대화의 Claude Code(Ask first, Plan)와 Codex(Ask first, Plan), 터미널 두 에이전트에서 승인 없이 `doan render`가 실행되고 결과 이미지를 읽는지. 로그인은 AGENTS.md 'Real agent sign-ins'대로 복제본에서만 쓴다.
   - 확인: 조합별 결과 기록.

── commit (`feat:`) ──

## 5. 스킬과 eval

11. `cli/internal/cli/skill.md`에 사용 시점 줄을 더한다. 예산을 넘으면 멈추고 사용자에게 줄일 후보를 묻는다.
   - 확인: `go test ./cli/internal/cli/` (`skill_test.go`, 예산 포함) green.
12. eval 시나리오: 새 프레임 시나리오에서 보고 전 렌더와 결함 수정, 프로토타입 링크 시나리오에서 `doan play`로 링크 따라가기.
   - 확인: `node eval/run.ts --self-test`가 `self-test PASS`. `/agent-eval`로 영향받는 시나리오를 실제로 돌린다(`node eval/run.ts --scenarios <ids>`).

── commit (`feat(eval):`, `docs(usability-eval):`) ──

## 6. 마무리

13. `/verify --eval`.
   - 확인: `node .agents/skills/verify/scripts/verify.mjs --eval` 통과.
14. PRODUCT(§5 CLI 항목에 두 명령, 'Deferred' 정리), ARCHITECTURE(§4 v11, §6 가이드, §7 허용 규칙, §11 fixture, §12 결과와 코드), BACKLOG("An agent cannot see a frame as it plays" 정리)를 현재 규칙으로 고치고 `docs/features/agent-render-cli/`를 지운다.
   - 확인: `grep -n "doan render" docs/PRODUCT.md`가 새 항목을 찾고, `grep -c "An agent cannot see a frame as it plays" docs/BACKLOG.md`가 0, `test ! -d docs/features/agent-render-cli`.

── commit (`docs(PRODUCT)`, `docs(ARCHITECTURE)`, `docs(BACKLOG)`, `docs(feature): remove agent-render-cli`) ──
