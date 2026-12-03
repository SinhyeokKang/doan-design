# agent-eval 전체 회차 개선 — tasks

근거는 [spec.md](./spec.md), 방법은 [design.md](./design.md)에 있다. 모든 개선을 이 feature 하나에서 한 번에 구현한다.

## A. 실행 effort

1. **PoC: medium effort 프로브**
   - Claude Code `claude -p --model claude-sonnet-5-5 --effort medium`과 Codex `codex exec -m gpt-6.2-sol -c model_reasoning_effort="medium"`을 간단한 prompt로 한 번씩 돌린다. 격리된 사본에서 돌리고 끝나면 지운다(AGENTS.md 'Real agent sign-ins').
   - 검증: 두 명령이 exit 0이고, Claude의 `modelUsage`에 `claude-sonnet-5-5`가 나온다. 결과를 design.md 'PoC 의존'에 적는다.
2. **실행과 judge 설정 분리** (`eval/lib/agent.ts`, `eval/lib/judge.ts`)
   - 실행은 medium, judge는 low. 명령 인자 테스트를 먼저 빨강으로 둔다.
   - 검증: `node --test 'eval/**/*.test.ts'` 초록.
   - — 커밋 경계 —

## B. `doan check` 깨진 마크업

3. **`MalformedMarkup` 순수 함수** (`cli/internal/canvas`)
   - R10, W12 조각, `<script>`·`<style>` 안의 `<`, 주석만 있는 `</html>` 뒤, 정상 캔버스를 테스트 케이스로 둔다.
   - 검증: `go test ./...` 초록(먼저 빨강 확인).
4. **`malformed_markup` finding** (`cli/internal/check/check.go`)
   - error, 줄 번호와 고치는 법을 message에 담는다. 가이드에 check code 목록이 있으면 함께 고친다.
   - 검증: `go test ./...`, `go vet ./...` 초록. 기존 정상 캔버스 fixture에서 `malformed_markup` 0건.
   - — 커밋 경계 —

## C. 가이드와 앱 turn prompt

5. **가이드 문구** (`cli/internal/cli/skill.md`)
   - rule E 프로토타입 재생 제안, rule 7 served 범위 밖 CSS 답변, rule B 표시의 뜻, `doan sort` 문구. 늘어난 만큼 기존 문장을 줄인다.
   - 검증: `go test ./...` 초록(`TestSkillGuideFitsToolOutputCap`, `TestSkillGuideMatchesCLIRules` 포함). 가장 큰 직렬화 guide가 5,700 토큰 이하다.
6. **send·handoff 메시지 내용** (`app/src/main/conversation/prompt.ts`)
   - "for a change, what it was before and what it is now"를 넣는다.
   - 검증: `npm --prefix app test`, `npm --prefix app run typecheck` 초록.
   - — 커밋 경계 —

## D. 시나리오 결함 (같은 id)

7. **D4b, R9b, W5, W6b**
   - D4b: 실패한 `doan design-skill` 호출은 읽기로 세지 않는다(heredoc 모양 fixture 포함). R9b·W6b: rubric. W5: `labels_updated`가 제안 문장을 고친 모양을 받아들인다(실제 run 캔버스를 pass fixture로).
   - 검증: `node --test 'eval/**/*.test.ts'` 초록, `node eval/run.ts --self-test` → `self-test PASS`, exit 0.
   - — 커밋 경계 —

## E. 게이트

8. **최종 게이트**
   - 검증: `node .agents/skills/verify/scripts/verify.mjs --eval` → `verify: PASS`.

## F. 재측정

9. **실패 쌍 재측정**
   - 전제: A–E가 들어간 HEAD에서 `npm --prefix app run package`를 실행하고 build sha를 적는다. 실제 `/Applications/Doan.app`은 끈다(real-state 검사).
   - `node eval/run.ts --round agent-eval-round-fixes-claude --scenarios D10h,D11e,D4b,H3b,O1,R8d,R9b,W15,W5,W9,X1 --agents claude`
   - `node eval/run.ts --round agent-eval-round-fixes-codex --scenarios D8,H3b,H5,O2,R10,R14,R15,S1,W12,W13,W6b,X2 --agents codex`
   - 한 번만 나온 fail·partial은 `--repeat 2`로 가린다. 'Not measured'가 생기면 요약의 명령으로 같은 패키지에서 채운다.
   - 검증: 23쌍이 모두 pass, partial, fail 가운데 하나의 판정을 갖고 `usage_limit`·`not_run`이 0건이다. 모든 하위 round의 build sha와 guide hash가 같다.
10. **기록**
    - rounds-2026-12.md에 기준선과 나란히 비교표를 적는다(조건 차이: 실행 effort medium과 이 feature의 수정). U-062–U-072의 상태를 갱신한다. 남은 개선점은 다음 개선 feature 후보로 round 메모에 적는다.
    - 검증: 비교표에 23쌍이 모두 있고, U-062–U-072 각 행에 이번 결과가 반영돼 있다.
    - — 커밋 경계 —

## G. 마무리

11. **승격과 삭제**
    - ARCHITECTURE §1 'Conventions'에 `malformed_markup` 규칙을, §14에 실행 effort medium·judge low를 현재 규칙으로 적는다. 가이드 변경은 skill.md 자체가 출처라서 따로 승격하지 않는다. `docs/features/agent-eval-round-fixes/`를 지운다.
    - 검증: `git ls-files docs/features/agent-eval-round-fixes`가 빈 결과다. `rg -n 'effort' docs/ARCHITECTURE.md`의 §14 문장이 `eval/lib/agent.ts`·`judge.ts`의 값과 같다.
