# agent-eval 전체 회차 개선 — tasks

근거는 [spec.md](./spec.md), 방법은 [design.md](./design.md)에 있다. 모든 개선을 이 feature 하나에서 한 번에 구현한다.

## A. 실행 effort

1. **PoC: medium effort 프로브**
   - Claude Code `claude -p --model claude-sonnet-5-5 --effort medium`과 Codex `codex exec -m gpt-6.2-sol -c model_reasoning_effort="medium"`을 간단한 prompt로 한 번씩 돌린다. 격리된 사본에서 돌리고 끝나면 지운다(AGENTS.md 'Real agent sign-ins').
   - 어느 한 쪽이라도 medium을 거부하면 2번으로 넘어가지 않고 멈춰서 사용자에게 묻는다.
   - 검증: 두 명령이 exit 0이고, Claude의 `modelUsage`에 `claude-sonnet-5-5`가 나온다. 결과를 design.md 'PoC 의존'에 적는다.
2. **실행과 judge effort 분리** (`eval/lib/agent.ts`, `eval/lib/judge.ts`)
   - 실행은 medium, judge는 low. provider마다 인자를 확인하는 테스트를 먼저 빨강으로 둔다.
   - 검증: `node --test 'eval/**/*.test.ts'`, `npm --prefix app run typecheck` 초록.
   - — 커밋 경계 —

## B. `doan check` 깨진 마크업

3. **`MalformedMarkup` 순수 함수** (`cli/internal/canvas`)
   - 찾아야 하는 경우: R10 조각, W12 조각, `<div <?php ?>>`, `</HTML>` 뒤 텍스트, 첫 `</html>` 뒤 태그, 두 곳이 있는 캔버스(finding 둘, 각 줄 번호).
   - 찾지 않아야 하는 경우: 빈 캔버스, 정상 캔버스, BOM으로 시작하는 캔버스, `</html>` 뒤의 공백·개행·주석·`</body>`, 따옴표 값과 따옴표 없는 값 안의 `<`, `<script>`·`<style>` 안의 `<`와 `</html>` 문자열, 주석 안의 `</html>`, `<template>` 안의 정상적인 `<`, SVG `<![CDATA[`.
   - 검증: 테스트가 먼저 빨강인 것을 확인한 뒤 `go test ./...` 초록.
4. **`malformed_markup` finding** (`cli/internal/canvas/canvas.go`의 `Parse`, `cli/internal/check/check.go`)
   - `Parse`가 결과를 `Canvas`에 담고 `check.go`가 error finding으로 바꾼다. message에 줄 번호, 잘못된 것, 고치는 법.
   - `check_test.go`에 먼저 빨강인 테스트를 둔다: `.doan/canvases/`와 `.doan/ds/`의 캔버스, 경로 범위를 준 check(범위 밖 캔버스는 보고하지 않음), 이미 `unparsable_canvas`인 캔버스(이 finding 없음).
   - `cli/internal/cli/testdata/check-golden/`(`check.json`, `check.txt`)의 캔버스가 새 규칙에 걸리는지 확인한다. 걸리면 그 fixture의 의도를 확인한 뒤에 golden을 갱신한다.
   - 검증: `go test ./...`, `go vet ./...` 초록. `go run ./cli/cmd/doan check --repo . --json`(이 저장소의 `.doan/canvases/`·`.doan/ds/`)에 `malformed_markup` 0건.
   - — 커밋 경계 —

## C. 가이드와 앱 turn prompt

5. **가이드 문구** (`cli/internal/cli/skill.md`, `cli/internal/cli/skill_test.go`)
   - rule E 프로토타입 재생 제안, rule 7의 네 가지를 한 문장으로, rule B 표시의 뜻, `doan sort`에서 "read each" 삭제. rule 7과 `sort` 줄은 합쳐서 바이트가 늘지 않게 쓴다.
   - `skill_test.go`의 "Subfolders inherit unless set; read each." 고정 문자열을 새 문장으로 바꾸고, rule E·7·B의 새 문장을 고정한다.
   - 검증: `go test ./...` 초록. `TestSkillGuideFitsToolOutputCap`이 Codex 토큰으로 판정하며, 실패 메시지에 토큰 수가 나온다.
6. **send·handoff 메시지 내용** (`app/src/main/conversation/prompt.ts`의 `HANDOFF_GUIDANCE`)
   - "for a change, what it was before and what it is now"를 넣고 앱 테스트로 고정한다. `RECEIVED_GUIDANCE`는 그대로.
   - 검증: `npm --prefix app test`, `npm --prefix app run typecheck`, `node --test 'eval/**/*.test.ts'` 초록(eval의 turn prompt가 앱 문구를 가져다 쓴다).
   - — 커밋 경계 —

## D. 시나리오 결함 (같은 id)

7. **D4b, R9b, W5, W6b** (ARCHITECTURE §14 'Scenarios are fixed')
   - D4b: `presetLookups`의 CLI 없는 분기에서, 같은 callId의 `scope:"call"` 출력이 `command not found: doan` 모양인 `design-skill` 호출은 읽기로 세지 않는다. batch 출력은 지금처럼 센다. 실패한 호출, 성공한 호출, heredoc 묶음 fixture.
   - W5: `labels_updated`가 제안 문장을 고쳐 새 라벨을 적은 모양을 받아들인다. 기준 회차 repeat 1의 캔버스를 pass fixture로 둔다.
   - R9b·W6b: rubric만 고친다. self-test로는 판정되지 않으며, 근거는 9번 재측정이다.
   - 검증: `node --test 'eval/**/*.test.ts'` 초록. `node eval/run.ts --self-test --scenarios D4b,W5,D1`, 그리고 `presets.ts`를 쓰는 나머지 시나리오에서 `self-test PASS`, exit 0.
   - — 커밋 경계 —
8. **최종 게이트**
   - 검증: `node .agents/skills/verify/scripts/verify.mjs --eval` → `verify: PASS`(전체 self-test 포함).

## E. 재측정

9. **실패 쌍 재측정**
   - 전제: A–D가 들어간 HEAD에서 `npm --prefix app run package`를 실행하고 build sha를 적는다. `python3.12`가 있고 Claude Code와 Codex에 로그인돼 있어야 한다. 실제 `/Applications/Doan.app`은 꺼 달라고 사용자에게 묻고, 확인을 받은 뒤 시작한다(real-state 검사).
   - `node eval/run.ts --round agent-eval-round-fixes-claude --scenarios D10h,D11e,D4b,H3b,O1,R8d,R9b,W15,W5,W9,X1 --agents claude`
   - `node eval/run.ts --round agent-eval-round-fixes-codex --scenarios D8,H3b,H5,O2,R10,R14,R15,S1,W12,W13,W6b,X2 --agents codex`
   - fail·partial이 나온 쌍만 별도 명령으로 다시 돌린다: `node eval/run.ts --round agent-eval-round-fixes-<agent>-repeat --scenarios <그 쌍의 id> --agents <agent> --repeat 2`. `--repeat`는 명령에 준 시나리오 전부에 적용되므로 따로 돌린다. 새 round 디렉터리가 생기고, 첫 run과 합쳐 쌍마다 세 run이 된다.
   - 'Not measured'가 생기면 요약의 명령으로 같은 패키지에서 채운다. Codex 사용량이 적으니 그 밖의 실행은 하지 않는다.
   - 검증: 23쌍이 모두 pass, partial, fail 가운데 하나의 판정을 갖고, `usage_limit`·`not_run`이 0건이다. 모든 하위 round의 build sha와 guide hash가 같다.
10. **기록**
    - `docs/usability-eval/rounds-2026-12.md`에 기준선과 나란히 비교표를 적는다. 조건 차이는 실행 effort medium과 이 feature의 수정이다. `/agent-eval`의 규칙대로 영향을 받는 23쌍만 쟀다는 것과 빠진 시나리오(기준 회차에서 pass였던 쌍)를 적는다.
    - 같은 파일의 기준 회차에 D4b, R9b, W5, W6b를 같은 id에서 고쳤다는 메모를 남긴다(ARCHITECTURE §14 'Scenarios are fixed').
    - `docs/USABILITY-EVAL.md`에서 U-062–U-072를 갱신한다. 재측정의 첫 run과 repeat가 모두 pass인 이슈만 해결로 닫고, 나머지는 open으로 둔다. 남은 개선점은 ARCHITECTURE §14와 `/agent-eval` step 4에 따라 다음 개선 feature 후보로 round 메모에 적는다(BACKLOG가 아님).
    - 검증: 비교표에 23쌍이 모두 있고, U-062–U-072 각 행에 이번 결과가 반영돼 있다.
    - — 커밋 경계 —

## F. 마무리

11. **승격과 삭제**
    - ARCHITECTURE §1의 `doan check` 규칙 표에 `malformed_markup` 행을 넣는다. §14에는 실행 effort medium, judge effort low, 고정 모델을 현재 규칙으로 적는다. 가이드 변경은 skill.md 자체가 출처이므로 따로 승격하지 않는다. `docs/features/agent-eval-round-fixes/`를 지운다.
    - 검증: 삭제를 커밋한 뒤 `git ls-files docs/features/agent-eval-round-fixes`가 빈 결과다. `rg -n 'effort' docs/ARCHITECTURE.md`의 §14 문장이 `eval/lib/agent.ts`·`judge.ts`의 값과 같다. `rg -n 'malformed_markup' docs/ARCHITECTURE.md cli/internal/check`가 표와 코드 모두에서 나온다.
