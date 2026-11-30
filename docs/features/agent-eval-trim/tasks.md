# agent-eval 정리 — tasks

순서: PoC → 순수 함수 → 셸(I/O) → 시나리오 정리 → 전체 회차 → 문서 승격. `---`는 커밋 경계다.

## A. 가이드 예산

1. **PoC: Codex와 Claude Code의 출력 상한 측정** (`.scratch/agent-eval-trim/token-poc/`, 로그인은 임시 홈에 복사)
   - 실제 Codex 0.172와 eval 기본 모델로, 크기가 다른 합성 출력과 실제 `doan skill` 출력을 exec로 읽힌다. 잘림 경고의 "original token count"와 잘린 지점을 기록한다.
   - 후보 계산(o200k BPE, 바이트 어림값)과 비교한다. Claude Code Bash 출력 상한도 기록한다.
   - 검증: 측정값 표를 이 디렉터리의 `poc.md`에 적고, 어느 계산이 Codex 값과 일치하는지 한 줄로 결론을 낸다.
   - 결론에 따라 토크나이저 방식(새 Go 의존성인지 직접 구현인지)을 사용자에게 묻는다.

---

2. **`tokenCount` 테스트 헬퍼와 예산 테스트 전환** (`cli/internal/cli/skill_test.go`, `design_skill_test.go`)
   - `/tdd`: PoC에서 받은 고정값(텍스트 → Codex 토큰 수) 표 테스트가 red인지 확인한다. 이어서 예산 테스트를 토큰 기준으로 바꾼다.
   - 검증: `go test ./cli/internal/cli/ -run 'TestSkillGuideFitsToolOutputCap|TestDesignSkill|TestTokenCount'` green, `go vet ./...` 통과.
   - 가이드나 preset이 새 예산을 넘으면 멈추고, 줄일 문장을 사용자와 정한다(postmortem 2026-10-29 후속 규칙).

---

## B. runner

3. **한도 감지 순수 함수** (`eval/lib/`)
   - `usageLimitOf`, `skipAfterLimit`, `rerunCommand`를 만들고 unit test로 고정한다. Codex 한도 문구는 기록에서 찾은 경우에만 넣는다.
   - 검증: `node --test 'eval/**/*.test.ts'` green.
4. **runner에 연결** (`eval/run.ts`, `eval/lib/agent.ts`, `judge.ts`, `record.ts`)
   - run과 judge 결과에 `usage_limit`을 기록한다. 한도에 걸린 provider의 남은 run은 `not_run`으로 남기고 요약에 재실행 명령을 적는다. 한도가 하나라도 있으면 exit 1로 끝낸다.
   - fake agent가 한도 문구를 내는 self-test fixture를 runner 테스트에 추가한다.
   - 검증: `node --test 'eval/**/*.test.ts'` green, `node eval/run.ts --self-test` → `self-test PASS`, exit 0.

---

5. **real-state Keychain 비교** (`app/runtime/real-state.ts`)
   - provider 로그인 항목은 수정 시각을 빼고 비교한다. doan 항목은 지금처럼 비교한다. dump 블록 파싱을 순수 함수로 빼서 테스트한다.
   - 검증: `node --test 'app/runtime/*.test.ts'` green. 실제 Keychain 쓰기 테스트는 하지 않는다.

---

## C. 시나리오 정리

6. **은퇴** (`eval/scenarios/`)
   - design.md 2절에서 확정한 목록의 디렉터리를 지운다. H5와 D4b rubric의 "MCP" 문구를 정리한다.
   - 은퇴한 id를 import하거나 이름으로 부르는 테스트(`eval/scenarios/audit.test.ts`, `regression.test.ts`, `eval/lib/*.test.ts`)를 고친다.
   - 검증: `node --test 'eval/**/*.test.ts'` green, `node eval/run.ts --self-test` → `self-test PASS`, exit 0, `npm --prefix app run typecheck` 통과.

---

7. **문서 정리**
   - ARCHITECTURE §14의 시나리오 id 언급과 USABILITY-EVAL 이슈 표 Scenario 열을 고친다. BACKLOG에서는 '시나리오 세트 크기', '가이드 예산', 'real-state Keychain 거짓 실패' 항목을 지운다.
   - 검증: `rg -n '\b(D1|D6|D12|O1|R4b|R12|W2b|W4|W10|W18)\b' docs/ARCHITECTURE.md docs/USABILITY-EVAL.md docs/BACKLOG.md eval/`로 확인해, 남은 언급이 기록(history)뿐인지 본다.
   - 커밋은 문서별로 나눈다.

---

## D. 전체 회차와 수정

8. **A–C를 develop에 병합한 뒤 전체 회차**
   - `npm --prefix app run package` 다음 `node eval/run.ts --round agent-eval-trim-full`을 돌린다. 한도로 못 돈 run은 요약의 명령으로 같은 패키지에서 채운다.
   - `/agent-eval` 2–4단계로 채점, 분류, 기록한다. 이번 회차에서 scoped `doan check` 가이드 이후 측정 공백(BACKLOG)을 메운다.
   - 검증: 남은 시나리오 51개 × 두 에이전트의 결과가 rounds 파일에 한 행 이상으로 기록돼 있다. real-state 검사가 Keychain 갱신만으로 exit 1을 내지 않았다.
9. **USABILITY-EVAL 기록**
   - 한 번만 나온 fail이나 partial은 `--repeat 2`로 가린다. 그다음 문제마다 이슈 행(새 문제) 또는 재발 메모(기존 U-xxx)를 적는다. layer, transcript 근거, 다음 단계(`/deliver` 또는 `/feature`)를 함께 적는다. 시나리오나 runner 결함은 round 메모에 적는다.
   - 고치는 일은 이 feature에서 하지 않는다. 기록을 근거로 별도의 `/deliver`가 맡는다.
   - 검증: 회차의 모든 fail과 partial이 이슈 행, 재발 메모, round 메모 중 하나에 대응한다. 대응표를 round write-up에 넣는다.

---

## E. 마무리

10. **승격과 삭제**
    - ARCHITECTURE §6 'Output budget'(토큰 단위, 상한과 여유분의 근거)과 §14(한도 분류, real-state의 provider 항목 비교 규칙)를 현재 규칙으로 고친다. postmortem 2026-10-29 Prevention의 바이트 수치는 기록이므로 그대로 둔다.
    - BACKLOG의 scoped `doan check` 미측정 항목을 8번 회차 결과로 정리한다(측정했으면 지운다).
    - `docs/features/agent-eval-trim/`을 지운다.
    - 검증: `rg -n 'skillOutputBudget' cli/internal/cli docs/ARCHITECTURE.md`에서 문서와 코드의 단위와 값이 같다. 커밋은 문서별로 나눈다.
