# agent-render-cli — tasks

`/chain`의 링크로 `/orchestrate`가 돌린다. 하위 1 `render-infra`와 하위 2 `prototype-play-render`가 develop에 병합된 뒤 시작한다. 순서: 시작 점검과 프로브 → 스키마와 fixture → 순수 함수 → 셸(앱 디스패치) → 셸(CLI) → 허용 규칙 → 스킬과 eval → 문서 승격. `── commit ──`은 커밋 경계이고, 코드 커밋 앞에는 `node .agents/skills/verify/scripts/verify.mjs`를, 마지막에는 `--eval`을 돌린다.

## 0. 시작 점검과 프로브

1. 시작 점검: `grep -n "renderCheck\|withRenderLock" app/src/main/renderWindow.ts`와 `grep -rn "PLAY_SESSION_LIMIT" app/src/main/playSession/`가 결과를 내고, 하위 1 design.md(또는 승격된 ARCHITECTURE)에 PoC 1의 출력 위치와 타일 한도가 있다. 두 PR의 번호, 확인하지 못한 항목, 바뀐 함수 모양을 이 design.md에 옮긴다.
   - 확인: design.md에 두 PR 번호와 그 내용이 있다. 하나라도 없으면 멈추고 리드에게 알린다.
2. 실제 에이전트 프로브(`.scratch/agent-render-cli/`): 새 허용 규칙 문구를 넣은 복제 프로필로, 대체 스크립트(`doan render` 이름으로 PNG를 임시 폴더에 쓰는 스크립트)를 앱 대화의 Claude Code·Codex 네 모드와 터미널 두 에이전트에서 실행시킨다. 승인 없이 실행되는지, PNG를 이미지로 읽는지(Claude `Read`가 작업 폴더 밖에서 묻는지 포함), 명령 하나가 65 s 걸려도 도구가 끊지 않는지 본다. 로그인은 AGENTS.md 'Real agent sign-ins'대로 임시 홈의 복제본에서만 쓰고 끝나면 지운다.
   - 확인: 조합표(승인 프롬프트 0회 / 이미지 속 지정 문장을 그대로 읽음 / 65 s 통과)를 design.md '프로브 결과'에 적고, 복제본과 임시 Keychain 항목이 남아 있지 않다. 막힌 조합이 있으면 멈추고 사용자에게 묻는다.

── commit (`docs(feature): agent-render-cli carries the earlier links' results and probe`) ──

## 1. 스키마와 fixture

3. 테스트 먼저: v10 fixture를 읽는 기존 테스트 옆(Go `cli/internal/formats/validate_test.go`, TS `app/src/formats/validate.test.ts`, `app/src/main/runtime.render.test.ts`)에 v11 fixture를 읽는 테스트를 쓴다. `request|response/{valid,invalid}`를 각각 glob하고, chunk `maxLength`와 가장 긴 답이 64 KiB 줄에 들어간다는 고정 테스트, 키·길이·범위 상수를 스키마에서 읽어 코드 상수와 비교하는 테스트를 둔다.
   - 확인: `go test ./cli/internal/formats/`와 `npm --prefix app test -- validate`가 스키마와 fixture가 없어 red.
4. `schema/app-socket.v11.schema.json`과 `schema/fixtures/app-socket-v11/`(design 'app-socket v11'의 valid·invalid 목록 전부, `response/invalid/v1-bad-request.json` 포함).
   - 확인: 3의 테스트가 green, `node .agents/skills/verify/scripts/verify.mjs` 통과.

── commit (`test:`, `feat(schema):`) ──

## 2. 순수 함수

5. 테스트 먼저(`/tdd`), 함수는 빈 껍데기로 두어 기대값 불일치로 red가 되게 한다.
   - `parseRenderArgs`(`render_args_test.go`): `--frame`/`--element` 둘 다·없음, `--prototype`+`--element`, `--viewport`만, `--viewport` `0x1`·`1x1`·`8191x8191`·`8192x1`·`390x`·`x844`·`390X844`, 알 수 없는 플래그.
   - `parsePlayArgs`(`play_args_test.go`): 조작마다 인자 수, 선택자 1,000/1,001 UTF-16 단위, 텍스트 2,000/2,001(한글, 이모지), 허용 목록 밖 키(⌘ 조합 포함), `--dx`/`--dy` ±10,000/±10,001, `--` 뒤 `-`로 시작하는 선택자, `-`(stdin) 거부.
   - `renderOutputName`, `pruneRenderDirs`, `checkPNG`(`render_output_test.go`): `/`·`:`·제어 문자, 길이 자름과 surrogate, 빈 이름, 같은 이름 번호. 정리 1시간 - 1 ms·정확히·+1 ms, 링크 폴더, 이름 모양이 다른 폴더, 다른 소유자(가능하면), 격리된 `TMPDIR` 안에서만. PNG 시그니처·잘림·IHDR 크기 불일치.
   - `busyRetry`(`render_retry_test.go`): 가짜 시계로 250 ms 간격, 30 s 경계, 중간 성공, `busy`가 아닌 거부는 즉시 반환.
   - TS `parseRenderCheckRequest`, `parsePlayRequest`: fixture로 대체(3에서 이미 덮임). 변환 결과(하위 1·2 함수 인자)만 따로.
   - 확인: `go test ./cli/internal/cli/ -run 'Render|Play'`와 `npm --prefix app test -- renderCheckRequests`에서 새 케이스가 기대값 불일치로 red.

── commit (`test:`) ──

6. `renderTargetCheck`를 꺼낸다(동작 변경 없음).
   - 확인: 꺼내기 전후 `go test ./cli/internal/cli/ ./cli/internal/export/` 결과가 같고 `TestExportOutputIsPinned`가 green.

── commit (`refactor:`) ──

7. 5의 구현.
   - 확인: `go test ./...`, `go vet ./...`, `npm --prefix app test`, typecheck, lint, `node .agents/skills/verify/scripts/verify.mjs` 통과.

── commit (`feat:`) ──

## 3. 셸: 앱 디스패치

8. 테스트 먼저: `renderCheckRequests.test.ts`(하위 1·2 함수를 가짜로 주입)에 디스패치 순서(스키마 → 토큰 → root → 준비 → 캔버스), 대화 토큰 수락과 `runtime.json` 토큰 수락, 모르는 `v`, 각 op의 `requestId`와 status 전이, 여러 part의 읽기 순서와 범위 밖 `part`·조각 경계가 아닌 offset의 `bad_request`, 마지막 part를 읽은 뒤와 60 s 뒤의 `result_expired`, 조작 결과는 `done`을 한 번 알린 뒤 버림, `session_not_found`.
   - 확인: `npm --prefix app test -- renderCheckRequests`에서 새 케이스가 red.
9. 구현: `answerLine`의 v11 분기, `renderCheckRequests.ts`, 대화 토큰 버전 목록에 v11.
   - 확인: `npm --prefix app test`, typecheck, lint, `node .agents/skills/verify/scripts/verify.mjs` 통과.

── commit (`test:`, `feat:`) ──

## 4. 셸: CLI

10. 테스트 먼저(가짜 소켓, 격리된 `DOAN_RUNTIME`과 `TMPDIR`): `render_test.go`, `play_test.go`에 성공 흐름(타일 여러 장의 읽기와 파일 쓰기, 텍스트와 JSON 출력), `.doan/`과 저장소에 아무것도 쓰지 않음, `app_not_running`과 `nextSteps`(분기 포함), v1 `bad_request` → `app_protocol_mismatch`와 업데이트 안내, `busy` 재시도 뒤 exit 5, 조작은 됐는데 `--render`의 렌더만 `busy`일 때 렌더만 다시 시도, `result_expired`, PNG 검증 실패 → `internal_error`, `render_refused`·`render_too_large`·`viewport_too_large`·`not_prototype`, 프로토타입 모드에서 `doan:width` 없어도 동작, 캔버스 id 중복, 신호로 중단될 때 이번 실행 폴더 정리, `--help` 본문(조작 목록, 세션을 새로 열라는 문장, `--` 사용).
   - 확인: `go test ./cli/internal/cli/ -run 'Render|Play'`에서 새 케이스가 red.
11. 구현: `doan render`, `doan play`, 출력 쓰기와 정리, 재시도, 오류와 `nextSteps`, `--help`, 명령 목록(`doan help`).
   - 확인: `go test ./...`, `go vet ./...`, `node .agents/skills/verify/scripts/verify.mjs` 통과.
12. `/runtime-test`: `npm --prefix app run package`로 만든 앱과 CLI로, 격리된 앱(`DOAN_CLI=<abs doan> npm --prefix app run dev -- -- --user-data-dir=<tmp>`와 임시 HOME, 또는 패키징 사본)에서 프레임, 요소, 큰 프레임(타일), 프로토타입 기본 뷰포트와 `--viewport`, play 세션(클릭 → 모달, 입력과 Enter, 호버, 스크롤, 링크 두 번, 뷰포트 변경, `--render`)을 돌린다. 앱을 끈 상태도 돌린다. 에이전트 로그인은 쓰지 않는다.
   - 확인: 타일 개수와 각 PNG 크기가 기대값과 같다. 렌더 전후 `lsappinfo front`가 같다. 앱 창 목록에 `Doan render`·`Doan play`가 보이는 창으로 나타나지 않는다. 저장소 `git status --porcelain`이 비어 있다. 앱을 끈 상태는 exit 3과 `app_not_running`이다. 수치와 경로를 `.scratch/runtime-test/agent-render-cli/`에 남기고 PR 본문에 적는다.

── commit (`test:`, `feat:`) ──

## 5. 허용 규칙

13. 테스트 먼저: `plan.test.ts`(Claude 규칙 목록, Codex 규칙 문구, `EARLIER_CODEX_RULES`에 지금 문구, argv 모양 검사에 `render`·`play` 허용과 `export`·`config` 여전히 물음), `runner.test.ts`(기존 규칙 파일을 새 문구로 바꿈), `notice.test.ts`(About 문구), 프로필 허용 규칙 테스트(`agentAuth/providers.test.ts`)의 기존 단언을 새 값으로 바꾼다.
   - 확인: `npm --prefix app test -- plan runner notice providers`에서 바뀐 단언이 red.
14. 구현: `CLAUDE_ALLOW_RULES`, `codexRuleText()`, `EARLIER_CODEX_RULES`, `plan.ts`·`providers.ts` 주석, About 문구(`clarify` 프리셋을 읽고 씀).
   - 확인: `npm --prefix app test`, typecheck, lint, `node .agents/skills/verify/scripts/verify.mjs` 통과.
15. 실제 에이전트 확인: 패키징한 앱과 CLI로 2의 조합을 실제 명령으로 다시 돌린다. 로그인 규칙은 2와 같다.
   - 확인: 조합표(승인 0회, 이미지 읽음)를 PR 본문에 적고, 복제본과 임시 Keychain 항목이 남아 있지 않다. 막힌 조합은 사용자 결정 뒤에만 병합한다.

── commit (`test:`, `feat:`) ──

## 6. 스킬과 eval

16. 테스트 먼저: `skill_test.go`에 사용 시점 줄을 고정하는 케이스와, `TestSkillGuideMatchesCLIRules`가 새 오류 코드를 exit 줄에서 찾는 케이스를 더한다.
   - 확인: `go test ./cli/internal/cli/ -run Skill`에서 새 케이스가 red.
17. `cli/internal/cli/skill.md`에 사용 시점 한 줄과 exit 줄의 새 코드를 더한다. 예산을 넘으면 기존 줄의 뜻을 바꾸지 않고 문장을 줄인다.
   - 확인: `go test ./cli/internal/cli/`(예산 포함) green. 추가 전후 `go run ./cli/cmd/doan skill --json | wc -c`와 남은 여유를 PR 본문에 적고, 줄인 줄이 있으면 전후를 적는다.
18. eval: 가짜 앱의 v11 응답(`eval/lib/socket.ts`), 호출 로그(`eval/lib/call-log.ts`)의 v11 교환, 시나리오 셋(새 프레임, 프로토타입 링크, 앱 꺼짐)을 만들거나 기존 시나리오(W8·W11·W12·X2 중 맞는 것)를 늘린다. 고른 id와 바뀐 파일(`scenario.json`, `prompt.md`, `rubric.md`, `checks.ts`, `checks.test.ts`, 고정 PNG)을 design.md 'eval'에 적는다. 고정 PNG는 12의 실제 렌더에서 만든다.
   - 확인: `npm --prefix app test`(eval 테스트 포함)와 `node --test 'eval/**/*.test.ts'` 통과, `node eval/run.ts --self-test`가 `self-test PASS`.
19. `/agent-eval`: 영향받는 시나리오만 Claude와 Codex로 돌린다(`node eval/run.ts --scenarios <ids> --agents claude,codex --repeat 3`). 전체 라운드는 사용자만 시작한다.
   - 확인: 시나리오마다 두 에이전트 모두 3회 중 2회 이상 통과. 결과를 `docs/usability-eval/rounds-2026-12.md`에 기록하고, 새로 드러난 사용성 문제는 `docs/USABILITY-EVAL.md`에 적는다. PR 본문에 결과 요약을 넣는다.

── commit (`test:`, `feat(eval):`, `docs(usability-eval):`) ──

## 7. 마무리

20. `/verify --eval`.
   - 확인: `node .agents/skills/verify/scripts/verify.mjs --eval` 통과.
21. 문서 승격:
   - PRODUCT: spec 완료 조건 9의 문장 전부(§5 CLI 목록, item 0 허용 규칙 문장, item 10, item 12, 'Deferred', 사람의 Export가 렌더 자리를 함께 쓴다는 한 줄).
   - ARCHITECTURE: §4 새 절 'Rendering and play over app-socket v11'과 'App-socket credentials'의 버전 목록, §6 가이드, §7 'Agent setup'·'Claude allow rules'·'Codex rule'·'Profile allowances', §11 v11 fixture, §12 두 명령의 결과와 오류 코드.
   - BACKLOG: "An agent cannot see a frame as it plays" 항목에서 이 기능이 푼 부분을 빼고 남는 부분만 남긴다.
   - README·DIRECTORY에 바뀔 것이 있는지 본다.
   - `docs/features/agent-render-cli/`를 지운다.
   - 확인: `grep -n "doan play open" docs/PRODUCT.md`, `grep -n "Bash(doan render \*)" docs/ARCHITECTURE.md`, `grep -n "app-socket v11" docs/ARCHITECTURE.md`가 결과를 낸다. `grep -n "Ref comparison" docs/PRODUCT.md`의 줄에 셀프 체크 문구가 없다. `grep -c "An agent cannot see a frame as it plays" docs/BACKLOG.md`가 0이거나 남는 부분만 적힌 새 문장이다. `test ! -d docs/features/agent-render-cli`.

── commit (`docs(PRODUCT)`, `docs(ARCHITECTURE)`, `docs(BACKLOG)`, `docs(feature): remove agent-render-cli`) ──
