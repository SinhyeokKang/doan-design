# agent-eval 정리 — tasks

순서: PoC → 순수 함수 → 셸(I/O) → 시나리오 정리 → 전체 회차와 결함 리포트 → 정리. `---`는 커밋 경계다. 전달 단위는 design.md '전달 단위'를 따른다(A: `/deliver bypass`, B·C: `/orchestrate`, D·E: lead).

## A. 가이드 예산 (`/deliver bypass`)

1. **PoC: Codex와 Claude Code의 출력 상한과 세는 방식** (design.md 1절 'PoC')
   - Codex 0.173(`codex --version`으로 확인한 지금 버전) 소스에서 출력 자르기 코드를 읽고, 실제 Codex로 5개 이상의 표본을 확인한다(plain, `--json`, 비ASCII, 상한 근처 합성). Claude Code(2.1.334) Bash 출력 처리도 기록한다.
   - 로그인은 임시 홈, 임시 `CODEX_HOME`, 임시 Keychain 항목으로 격리하고, 실패해도 모두 지운다.
   - 검증: design.md 'PoC 결과'에 표본별로 Codex 값과 재현값이 있고, 모든 표본에서 일치한다는 결론이 한 줄 있다. 일치하지 않으면 멈추고 보고한다.
   - BPE로 확인되면 토크나이저 방식(새 Go 의존성 또는 직접 구현)을 사용자에게 묻는다.

---

2. **예산 테스트 전환과 `doan config` 가이드 보완** (`cli/internal/cli/skill_test.go`, `design_skill_test.go`, `skill.md`)
   - `/tdd`: `codexTokens` 표 테스트(PoC 표본과 값)를 먼저 red로 확인한다. 이어서 예산 테스트를 Codex 토큰(상한 6,000에서 여유분을 뺀 값)과 Claude 단위로 바꾼다.
   - `cli/internal/cli/skill.md`의 `doan config` 줄에 남은 `--source-remote <owner/repo>`, `--clear-source`를 다른 쓰기 플래그와 함께 추가하고(`skill_test.go`에 계약 테스트 포함), BACKLOG의 해당 가이드 누락 항목을 지운다.
   - ARCHITECTURE §6 'Output budget'을 새 규칙(단위, 상한 기준, 여유분 근거, 값은 코드를 가리킴)으로 고친다. BACKLOG의 가이드 예산 항목은 지운다.
   - 가이드나 preset이 새 예산을 넘으면 멈추고, 줄일 문장을 사용자와 정한다(postmortem 2026-10-29 후속 규칙).
   - 검증: `go test ./...` green, `go vet ./...` 통과, `node .agents/skills/verify/scripts/verify.mjs` → `verify: PASS`.

---

## B. runner (`/orchestrate` 배치 1·2)

3. **순수 함수** (`eval/lib/usage-limit.ts`, `judge.ts`, `record.ts`, `agent.ts`)
   - 앱의 한도 판정을 export하고(`usageLimit.ts`, `transport.ts`) eval에서 import한다.
   - `usageLimitOf`, `finalResult` 확장, `rerunCommand`, `judgeNeeded`, `trimGuideBodies`를 만들고 design.md '순수 함수'의 경우들로 고정한다. 정상 종료한 run에 든 한도 문구(음성), result 이벤트 없이 끝나거나 시간 초과된 Claude run, 비었거나 잘린 Codex stderr, `--no-judge`, 교차 judge의 한도(judge 쪽 provider로 기록)를 포함한다.
   - 실행·judge 명령의 모델·effort 인자(Claude `--model`·`--effort`, Codex `-m`·`-c model_reasoning_effort=...`)를 `agentCommand`와 judge 명령 단위 테스트로 고정한다.
   - 검증: `node --test 'eval/**/*.test.ts'` green, `npm --prefix app test` green, `node .agents/skills/verify/scripts/verify.mjs` → `verify: PASS`(앱 코드의 typecheck·lint 포함).
4. **runner에 연결** (`eval/run.ts`)
   - `runLanes`로 lane 루프를 빼고 공유 `limited` 집합을 둔다. 반복을 시작할 때와 judge를 부르기 직전에 확인한다. judge의 한도는 judge 쪽 provider로 기록하고, 어느 provider든 한도에 걸리면 두 lane이 모두 멈춘다. judge에 stderr 마지막 오류 줄을 넘긴다(`judge()` 시그니처 변경 포함).
   - 실행과 judge의 모델·effort를 design.md 4절대로 연결한다. 자동 check가 fail이면 judge를 부르지 않고 judge 칸을 `auto_fail`로, layer를 비워 기록한다. judge 입력에서는 `doan skill`과 `doan design-skill` 본문만 앞뒤를 남기고 자른다.
   - 짧은 실제 프로브를 에이전트마다 한 번 돌려 고정한 모델 id와 effort 인자가 실제로 받아들여지는지 확인한다(격리 로그인, 실패해도 정리). 계정에서 그 모델을 쓸 수 없거나 인자가 거부되면 멈추고 보고한다.
   - 요약에 'Not measured' 절과 agent별 재실행 명령을 넣고, `usage_limit`과 `not_run`은 'Issue candidates'에서 뺀다. 둘 중 하나라도 있으면 exit 1로 끝낸다.
   - ARCHITECTURE §14 'Agent commands', 'Judge', 'Result'에 모델·effort, effort를 올리는 조건, judge 생략(`auto_fail`)과 입력 자르기, 결과 값과 lane 정지 규칙을 적는다. `.agents/skills/agent-eval/SKILL.md`의 judge·결과·exit code·분류 문구(lead가 `auto_fail` run과 `model` layer를 분류)도 함께 고친다.
   - 검증: `node --test 'eval/**/*.test.ts'` green(`runLanes` 테스트 포함), `node eval/run.ts --self-test` → `self-test PASS`, exit 0, `node .agents/skills/verify/scripts/verify.mjs --eval` → `verify: PASS`. 프로브 결과(모델 id, 수락 여부)가 PR 본문에 있다.

---

5. **real-state** (`app/runtime/real-state.ts`)
   - `AUTH_FILES`에서 Cursor 경로를 빼고 Grok Build 인증 파일(`~/.grok/auth.json`; `GROK_HOME`이 설정돼 있으면 그 아래)을 넣는다. Keychain 필터 정규식(75행 부근)에서도 Cursor를 뺀다.
   - `keychainItems` 순수 함수를 만든다. provider Keychain 항목은 service와 account만 비교하고, `AUTH_FILES`는 있는지와 종류만 비교한다. doan 항목과 setup 대상은 지금처럼 비교한다. design.md 3절의 표 테스트를 만든다.
   - ARCHITECTURE §14 'Isolation'의 real-state 설명을 고치고, BACKLOG의 Keychain 거짓 실패 항목을 지운다. `/postmortem`을 실행한다.
   - 검증: `node --test 'app/runtime/*.test.ts'` green, `node .agents/skills/verify/scripts/verify.mjs` → `verify: PASS`. 실제 Keychain에 쓰는 테스트는 하지 않는다.

---

## C. 시나리오 정리 (`/orchestrate` 배치 3, 4)

6. **은퇴와 문서** (배치 3)
   - 먼저 `W5/rubric.md:9`의 "W3b가 잰다"를 W7·W11로 고친다.
   - 은퇴 id를 쓰는 테스트와 코드를 대체 시나리오로 바꾼다: `eval/lib/fixture.test.ts`(W3b → W5 또는 W7), `eval/lib/workspace.test.ts`(R12 → R13, W3b → W5, D2b는 7번에서 D2c로), `eval/lib/scenario.test.ts:134`(실제 id 반복문의 R12 → R13), `eval/scenarios/audit.test.ts`와 `regression.test.ts`의 공용 id 목록(R4b, W2b 제거), `D1/presets.ts:5` 주석의 "D1–D12". `W4/checks.ts`가 `W3b/checks.ts`를 import하지만 둘 다 은퇴하므로 그대로 지운다.
   - D6, D12, R4b, R12, W2b, W4, W10, W3b 디렉터리를 지운다. H5와 D4b rubric의 "MCP" 문구를 정리한다.
   - ARCHITECTURE §14(id와 범위 표기, 'Scenarios are fixed'의 은퇴 규칙), USABILITY-EVAL 이슈 표의 Scenario 열, BACKLOG(시나리오 수, W10 언급)를 고친다. 커밋은 문서별로 나눈다.
   - 검증
     - `node eval/run.ts --self-test` → `self-test PASS`, exit 0. `node --test 'eval/**/*.test.ts'` green. `node .agents/skills/verify/scripts/verify.mjs --eval` → `verify: PASS`.
     - `rg -n '\b(D6|D12|R4b|R12|W2b|W4|W10|W3b)\b' docs/ARCHITECTURE.md docs/BACKLOG.md docs/PRODUCT.md docs/DIRECTORY.md eval .agents/skills`가 0건이다. 테스트 데이터로 남긴 `record.test.ts`, `scenario.test.ts`의 문자열만 예외다.
     - `rg -n '[A-Z][0-9]+[a-z]?[–-][A-Z]?[0-9]+' docs/ARCHITECTURE.md`의 범위 표기에 은퇴 id가 들어가지 않는다.
     - USABILITY-EVAL에서는 Scenario 열에 은퇴 id가 0건이다. Found와 Evidence 열은 기록이라 그대로 둔다.

---

7. **채점 완화와 D2c** (배치 4, 6번 병합 뒤)
   - design.md '채점 완화'의 7개를 같은 id에서 고친다.
     - checker로 판정하는 2개(R11, W5)는 pass fixture와 fail fixture를 하나씩 만든다. R11은 넓은 보드에 390 프레임이 든 pass, W5는 규칙 B 표시가 붙은 pass와 그 밖의 변경이 있는 fail이다. W5의 판정은 S2의 것을 가져온다.
     - 루브릭만 고치는 5개(D11d, D11e, R16·R17, R5, O3b 2곳)는 가짜 judge로 고정할 수 없으므로 diff 리뷰로 확인하고, PR 본문과 round 메모에 "실제 회차로는 미검증"이라고 적는다(9번 전체 회차가 처음 확인한다).
     - 고친 내용을 USABILITY-EVAL의 해당 이슈(U-033, U-038, U-056 등)에 메모로 남긴다.
   - D2c를 만든다: D2b 디렉터리를 복사하고(`scenario.json`, prompt, rubric, `checks.ts`, `base.ts`, seed, fixtures) id와 두 토글 문구를 같게 고친다. pass fixture는 묻지 않고 적용한 run, fail fixture는 같은 문구인데도 확인을 묻는 run이다. D2b를 지우고 U-016의 Scenario 열을 D2c로 바꾸고 ARCHITECTURE §14에 D2c를 적는다.
   - 검증: `node eval/run.ts --self-test` → `self-test PASS`, exit 0(시나리오 55개, D2c와 R11·W5 fixture 판정 포함), `node --test 'eval/**/*.test.ts'` green, `node .agents/skills/verify/scripts/verify.mjs --eval` → `verify: PASS`, `rg -n '\bD2b\b' docs/ARCHITECTURE.md docs/BACKLOG.md eval .agents/skills`가 0건(USABILITY-EVAL의 Found·Evidence 열 제외).

---

## D. 전체 회차와 결함 리포트 (lead, develop)

8. **전체 회차**
   - 전제: A, B, C의 PR이 모두 develop에 병합됐다. develop의 그 HEAD에서 `npm --prefix app run package`를 실행하고 build sha를 적는다.
   - `node eval/run.ts --round agent-eval-trim-full`(실행 Sonnet / Sol·low, judge 교차 Sonnet / Sol·low)을 돌린다. 'Not measured'가 있으면 요약의 명령으로 같은 패키지에서 채운다.
   - 이 회차는 모델을 고정한 뒤의 새 기준선이다. rounds 파일에 그렇게 표시한다.
   - 검증
     - 110 run(55 × 2)이 모두 pass, partial, fail 중 하나의 판정을 갖고, `usage_limit`과 `not_run`이 0건이다.
     - 모든 하위 round의 build sha, CLI 버전, guide hash가 같다.
     - real-state 검사가 provider 토큰 갱신으로 실패하지 않는다. 실패하면 원인을 round 메모에 적는다.
9. **결함 리포트**
   - 한 번만 나온 fail이나 partial은 `--repeat 2`로 가린다. lead가 fail·partial마다 layer(guide, output, check, product, model)를 정한다. `auto_fail` run도 실패한 check와 transcript로 layer를 정한다.
   - 결과를 회차를 돌린 달의 rounds 파일에 적는다. 문제마다 USABILITY-EVAL 이슈 행(새 문제) 또는 재발 메모(기존 U-xxx)를 적고 layer, transcript 근거, 다음 단계(부모 feature의 child 항목)를 함께 적는다. 시나리오나 runner 결함은 round 메모에 적는다.
   - effort를 올리는 조건을 판정한다: 분모는 이 회차의 fail+partial run, `model` layer가 25%를 넘으면 ARCHITECTURE §14의 실행 effort를 medium으로 바꾸는 후속 작업을 아래 부모 feature에 적는다(이 회차를 다시 돌리지는 않는다).
   - 회차에서 나온 개선점은 BACKLOG가 아니라 부모 feature `docs/features/agent-eval-round-fixes/`에 정리한다(사용자 결정). 개선점마다 layer, transcript 근거, 관련 U-xxx를 적고, `tasks.md`에 child feature 후보로 나열한다. 각 child는 나중에 `/feature`로 설계한다.
   - 결함을 고치는 일은 이 feature에서 하지 않는다.
   - 검증: round write-up에 "fail/partial → 이슈 행, 재발 메모, round 메모" 대응표와 layer 집계(effort 조건 판정 포함)가 있고, 대응이 없는 fail이나 partial이 0건이다. `docs/features/agent-eval-round-fixes/`가 있고, 모든 개선점이 그 `tasks.md`의 child 항목에 대응한다.

---

## E. 마무리 (lead, develop)

10. **정리와 삭제**
    - BACKLOG의 scoped `doan check` 미측정 항목을 8번 회차 결과로 정리한다(측정했으면 지운다). 시나리오 세트 크기 항목의 수가 55인지 확인한다.
    - `docs/features/agent-eval-trim/`을 지운다. `docs/features/agent-eval-round-fixes/`는 남긴다. PoC 결과 가운데 확정된 사실(상한, 세는 방식)은 2번에서 이미 ARCHITECTURE §6에 들어갔는지 확인한다.
    - 검증: `git ls-files docs/features/agent-eval-trim`이 빈 결과다. `rg -n 'skillOutputBudget|codexTokens' cli/internal/cli docs/ARCHITECTURE.md`에서 문서가 가리키는 이름과 단위가 코드와 같다. `rg -n 'Keychain false|keychain:provider-items' docs/BACKLOG.md`가 0건이다.
