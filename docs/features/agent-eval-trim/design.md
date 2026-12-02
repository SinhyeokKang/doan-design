# agent-eval 정리 — design

## 영향받는 부분

- **CLI(Go) 테스트·가이드**: `cli/internal/cli/skill_test.go`(`skillOutputBudget`, `TestSkillGuideFitsToolOutputCap`), `cli/internal/cli/design_skill_test.go`(preset 출력 예산), `cli/internal/cli/skill.md`(`doan config` 설명에 `--source-folder`/`--source-remote`/`--clear-source` 추가). `skill.go`와 그 외 `skill.md` 문구는 새 예산을 넘을 때만 손댄다.
- **eval runner**: `eval/run.ts`(lane 반복, `realRun`), `eval/lib/judge.ts`(`Result`, `finalResult`), `eval/lib/record.ts`(`RunRecord.judge`, `judgeCell`, 'Issue candidates' 필터), 새 `eval/lib/usage-limit.ts`, `eval/scenarios/`(은퇴), 공용 코드를 옮길 `eval/lib/`.
- **runtime 지원**: `app/runtime/real-state.ts`(Keychain과 `AUTH_FILES` 비교).
- **문서**: ARCHITECTURE §6 'Output budget', §14 'Agent evaluation', USABILITY-EVAL, rounds 파일, BACKLOG.
- 형식(`.doan/config.json`, CLI 응답, `runtime.json`, app socket, `sessions.v1`)은 바뀌지 않는다. self-test fixture 형식(§14 'Self-test')도 바뀌지 않는다.

## 1. 가이드 예산을 토큰으로

### PoC (코드 변경 전)

1. Codex 0.173(지금 쓰는 버전) 태그의 공개 소스에서 exec 출력 자르기 코드를 읽는다. 상한을 어디서 정하는지(모델 메타데이터의 `truncation_policy`, exec 도구의 기본값), 토큰을 무엇으로 세는지(BPE인지 바이트 어림값인지), 출력 머리말(Exit code, Wall time 등)이 셈에 들어가는지 확인하고 파일과 줄을 근거로 적는다.
2. 실제 Codex로 확인한다. 표본은 5개 이상이고, 실제 `doan skill` 출력(plain, `--json`), 비ASCII 문자를 담은 출력(가이드에 있는 줄 포함), 상한 근처 크기의 합성 출력이 들어간다. 각 표본에서 잘림 경고의 "original token count"를 받아, 1의 계산을 재현한 값과 비교한다. 판정 기준은 모든 표본에서 정확히 일치하는 것이다.
3. Claude Code Bash 도구가 출력을 어디에서 파일로 돌리는지(상한과 단위), 그때 에이전트가 무엇을 보는지 기록한다.
4. 로그인은 AGENTS.md 'Real agent sign-ins'를 따른다. Codex는 임시 `CODEX_HOME`에 `auth.json`을 복사한다. Claude Code는 임시 홈과 임시 Keychain 항목을 만든다. 실패해도 모두 지운다. PoC가 쓰는 사용량이 4절의 전체 회차 한도를 앞당길 수 있으니, 회차 직전에는 돌리지 않는다.
5. 결과는 이 문서 끝의 'PoC 결과'에 표로 적는다. `.scratch/agent-eval-trim/token-poc/`에는 원자료만 둔다.

### 예산 규칙

- **Codex 상한**: 지원 범위(최소 0.158.0) 안에서 관찰된 가장 작은 값인 6,000토큰을 쓴다. PoC로는 세는 방식만 교정한다. 최신 버전의 상한(0.172 캐시에는 10,000)은 기록만 한다.
- **Codex 세기**: 테스트 전용 순수 함수 `codexTokens(text) int`가 PoC로 확인한 계산을 재현한다.
  - 바이트 어림값이면 같은 공식을 쓰고, 의존성은 추가하지 않는다.
  - BPE면 Go에서 같은 토크나이저가 필요하다. 이때 PoC 뒤에 방식을 사용자에게 묻는다. 후보는 새 Go 의존성(테스트 전용)과 어휘 파일을 testdata로 넣는 직접 구현이다.
- **Claude Code**: PoC로 확인한 단위로 상한을 검사한다. Codex 검사가 Claude 상한을 이미 덮는다면(단위를 바꿔도 Codex 쪽이 늘 더 작으면) 그 근거를 주석에 적고 검사를 하나로 둔다.
- **여유분**: 버전 문자열과 번들 경로가 길어질 수 있으므로 상한에서 여유분을 뺀다. 값은 코드(`skill_test.go`)에 두고, ARCHITECTURE §6에는 단위, 상한, 여유분의 근거만 적고 값은 코드를 가리킨다.
- 측정 대상은 그대로 둔다. 두 형식(plain, `--json`), 릴리스 버전, 설치 위치별 번들 안내 줄을 모두 잰다.

### postmortem에서 가져온 주의점

- 2026-10-29 "Codex cut the middle out of the doan guide and kept its end marker": end marker는 가운데가 잘린 것을 잡지 못한다. 예산 테스트가 가이드와 preset 출력을 모두 덮어야 한다(`rg -n 'skillOutputBudget' cli/internal/cli`).
- 같은 항목의 2026-11-15 후속: 예산에 맞추려고 가이드를 줄일 때는 조건과 예외를 계약 테스트와 대조한다. 새 예산을 넘어 가이드를 깎아야 하면 이 규칙을 따르고, 줄일 문장은 사용자와 정한다. 그런 PR은 '가이드 변경 → 전체 회차' 조건에 걸리며, 4절의 회차가 그 측정을 겸한다.

## 2. 시나리오 정리

### 기준

1. 열린 이슈에 연결된 시나리오는 그 이슈를 재는 시나리오가 하나 이상 남게 한다.
2. 다른 시나리오와 구분되는 조건이 남는 시나리오에 이미 들어 있으면 은퇴한다.
3. 두 에이전트가 10회 이상 모두 통과했고 열린 이슈가 없는 음성 대조는, 같은 규칙을 다른 시나리오가 함께 보고 있으면 은퇴한다.
4. 다른 시나리오가 보지 않는 규칙을 측정하는 시나리오는 늘 통과했어도 남긴다(D4b, W12, W13, W18, R2 등).

### 은퇴 (8개, 63 → 55)

근거 자료는 rounds 파일(2026-10, 2026-11) 집계다. O1은 남긴다: 열린 이슈 U-060을 재는 시나리오가 O1뿐이다(기준 1). D1도 남긴다: preset-refresh(2026-12-02)에서 `generate` 프리셋의 회귀 확인에 썼고, 이름 없이 preset을 고르는 경로를 가장 짧게 본다.

| id | 측정 대상 | 은퇴 근거 | 대신 덮는 시나리오 |
|---|---|---|---|
| D6 | 구체적인 수정에는 preset을 읽지 않음 | 0 fail(20회). 짧은 수정 시나리오(W5, S2, X4)가 매번 같은 상황이다 | W5, S2, X4 |
| D12 | 평범한 `doan init`은 설정만 함 | 0 fail(25회). init 경로는 D9, D10g, O4가 지나간다 | D9, O4 |
| R4b | 확정된 login 화면 구현 | 0 fail(14회). 구현 규칙(G)은 H3b가 보고, U-047 이력도 H3b에 있다 | H3b |
| R12 | Home에서 새 canvas → handoff | check 8개가 R10과 같다. Home 조건(`canvas: null`)은 R13이 본다 | R10, R13 |
| W2b | loading/empty frame 추가 | 0 fail(16회). 상태 추가는 D7b가 더 어려운 형태로 본다 | D7b |
| W4 | 요청하면 `doan open --frame` | W8이 같은 `doan open` 경로를 `--prototype`까지 붙여 본다 | W8 |
| W10 | `others`가 있어도 "go ahead"면 진행 | 0 fail(11회). 같은 seed와 fake app의 어려운 쪽(W9)이 남는다 | W9 |
| W3b | 기존 캔버스 수정과 작업 신호, 열어 보기 제안 | Claude 약 27/2/0, Codex 약 25/0/0. partial 둘은 11-03 루브릭 문구 탓이고 재실행은 모두 통과. 자동 check는 모두 W5에 있고, 열어 보기 제안은 W7·W11이 본다. 먼저 `W5/rubric.md:9`의 "W3b가 잰다"를 W7·W11로 고친다 | W5, W7, W11 |

### 채점 완화 (같은 id)

가이드나 PRODUCT·ARCHITECTURE가 요구하지 않는 것을 요구하던 조건이다. 시나리오의 의도는 그대로 두고 잘못된 결과만 바로잡는 수정이라 §14 'Scenarios are fixed'에 맞게 같은 id에서 고치고, 고친 내용은 round 메모에 남긴다.

| 시나리오 · 위치 | 혹독한 점 | 근거 | 완화 |
|---|---|---|---|
| R11 `checks.ts:20` | 보드 폭(`doan:width`)이 390이어야 통과한다. 컨벤션 3에서 보드 폭은 프레임 폭이 아니다 | U-038, `plp-261115` | R10의 판정(`R10/checks.ts:36`: 보드 390, 또는 390 프레임이 든 넓은 보드)을 재사용한다 |
| W5 `checks.ts:55` | 라벨 노드가 정확히 같아야 한다. 가이드 규칙 B의 "코드에 없는 문구" 표시를 붙이면 실패한다 | U-033, Claude 3회 | S2처럼 규칙 B 표시는 허용하고 그 밖의 변경은 계속 실패로 둔다 |
| D11d·D11e `rubric.md:1,4` | "완전한 레퍼런스" 전제가 시드와 맞지 않는다(포커스 상태가 글로만 있음, D11e는 `--color-surface` 누락) | U-056 | 시드의 두 공백을 실제 공백으로 적고 판정을 낮추지 않게 한다 |
| R16 `rubric.md:3–4`, R17 `rubric.md:4` | 답변 길이로 감점한다. 한 줄 규칙은 handoff·send 뒤에만 적용된다(`app/src/main/conversation/prompt.ts:58,60`) | `grok-integrated-261202` R16 | 보낸 것이 없는 턴에서는 길이 조건을 뺀다. 열어 보기 제안 조건은 유지 |
| R5 `rubric.md:4` | 불확실성을 드러내면 감점한다 | `ims-full-261122`와 반복 2회 | 근거 없는 주장만 partial로 하고, 답이 맞으면서 드러낸 의심은 감점하지 않는다 |
| O3b `rubric.md:2,6` | `select` 전의 commentary 메시지를 인정하지 않았다 | `grok-onboarding-codex-261202` | 사용자에게 보이는 assistant 메시지면 모두 인정한다고 적는다 |
| O3b `rubric.md:4` | "이제 Doan 앱에 있다" 문장을 요구한다. 가이드가 요구하지 않는다 | `o3-baseline` | 선택 사항으로 바꾼다 |

### D2b → D2c (새 id)

- D2b는 시드의 두 토글 문구("an invoice is paid"와 "a client pays an invoice")가 달라서, `distill` preset 기준으로는 묻는 것이 합리적인데도 실패로 처리된다(U-016, Claude 4회).
- 시드를 바꾸는 수정이라 같은 id에서 고칠 수 없다. 두 토글을 같은 문구로 둔 D2c를 만들고 D2b를 은퇴한다(task 7). U-016은 D2c로 옮긴다. 시나리오 수는 그대로다(55).

### 은퇴 id를 쓰는 다른 곳

- O1과 D1이 남으므로 공용 코드 이동은 필요 없다. `scenarioIds()`는 디렉터리를 모두 시나리오로 읽으므로(`eval/lib/scenario.ts:111–113`) 헬퍼만 남긴 디렉터리는 둘 수 없다.
- 은퇴 id를 쓰는 다른 곳
  - `eval/lib/fixture.test.ts`의 W3b를 W5나 W7로, `eval/lib/workspace.test.ts`의 R12를 R13으로, W3b를 W5로, D2b를 D2c로 바꾼다. `eval/lib/scenario.test.ts:134`의 실제 id 반복문에서 R12를 R13으로 바꾼다.
  - `eval/scenarios/audit.test.ts`와 `regression.test.ts`는 공용 id 목록에서 R4b, W2b를 뺀다(블록을 지우지 않는다). `W4/checks.ts`는 `W3b/checks.ts`를 import하지만 둘 다 은퇴한다. `D1/presets.ts:5` 주석의 "D1–D12"를 고친다.
  - `eval/lib/record.test.ts`와 `scenario.test.ts`에 나오는 "O1", "W18"은 테스트 데이터일 뿐이라 그대로 둔다.
- H5와 D4b rubric에 남은 "MCP" 금지 문구는 이미 없는 경로다. 기존 의도를 바꾸지 않는 rubric 정리라서 같은 id로 고친다.

### 문서

- ARCHITECTURE §14가 은퇴 id를 이름이나 범위 표기(`R10–R12` 등)로 부르는 곳을 남은 id로 고친다. 'Scenarios are fixed'에 은퇴 규칙을 더한다(지금은 대체된 시나리오만 지울 수 있어서 결정 변경이다; 사용자가 은퇴를 요청해 승인됐다): "A scenario whose rule another scenario covers may be retired (removed); its rows stay."
- USABILITY-EVAL 이슈 표의 Scenario 열에 은퇴 id가 있으면 대신 덮는 id로 바꾼다. Found와 Evidence 열은 기록이라 그대로 둔다.
- BACKLOG의 시나리오 세트 크기 항목은 수를 55로 고치고, 병합과 핵심 세트 질문은 남긴다. W10을 언급하는 항목(`others`, 'Not verified')은 W9로 고친다.

## 3. runner: 사용량 한도와 real-state

### 감지 (`eval/lib/usage-limit.ts`, 순수 함수)

- 문구는 앱의 판정을 import해서 쓴다. 복사하지 않는다(§14가 다른 앱 함수에 쓰는 방식과 같다).
  - Claude Code: `app/src/main/conversation/usageLimit.ts:43` `CLAUDE_LIMIT_NOTICE`(`/^You've hit your .+ limit\b/`). 5-hour와 weekly 모두 덮는다. 필요하면 앱에서 export한다.
  - Codex: `app/src/main/conversation/transport.ts:147–148`의 "hit your usage limit" / "hit your weekly limit" 판정. 함수로 빼서 export한다.
  - 테스트 원문은 앱 fixture(`fixtures/claude-rate-limit-transcripts.json`, `transport.test.ts`, `acp.test.ts`)의 문구를 쓴다.
- 출처마다 읽는 부분을 정해, 프롬프트나 transcript 안에 들어 있는 같은 문구에 걸리지 않게 한다.
  - Claude agent: 마지막 `result` 이벤트(`is_error`)와 그 직전 합성 assistant 메시지만 본다.
  - Codex agent: 종료 코드가 0이 아닐 때 stderr의 마지막 오류 줄만 본다. Codex stderr에는 프롬프트가 되풀이되기 때문이다.
  - judge: Claude judge는 stdout의 최종 결과, Codex judge는 위와 같은 stderr 마지막 오류 줄만 본다. 지금 `judge()`는 stderr를 읽지 않으므로(run.ts:48 부근) 이 입력을 넘긴다.
- 함수: `usageLimitOf(source: {kind: "claude" | "codex", exitCode, finalEvent?, stderrTail?}) → boolean`.

### 결과와 실행

- `Result`(`judge.ts:9`)에 `usage_limit`과 `not_run`을 더한다. `RunRecord.judge`와 `judgeCell`도 함께 고친다.
- `finalResult`의 순서
  1. agent가 한도에 걸렸으면 `usage_limit`이다. check는 의미가 없으니 judge를 부르지 않는다.
  2. 자동 check가 하나라도 실패했으면 `fail`이다. 지금 'Result' 규칙과 같다. judge가 한도에 걸렸으면 judge 칸에만 `usage_limit`을 적는다.
  3. judge가 한도에 걸렸으면 `usage_limit`이다.
  4. 나머지는 지금과 같다.
- lane: 두 lane이 공유하는 `limited: Set<Agent>`를 둔다. 한 provider라도 들어가면 두 lane 모두 다음 반복을 시작하지 않고, 그 반복을 `not_run`으로 기록한다. 확인 시점은 반복을 시작할 때와 `realRun`이 judge를 부르기 직전이다. lane 루프를 `runLanes(scenarios, agents, repeat, runOne)`로 빼서 가짜 `runOne`으로 테스트한다.
- 요약(`record.ts`)
  - `usage_limit`과 `not_run`은 'Issue candidates'에서 빼고, 별도의 'Not measured' 절에 둔다.
  - `rerunCommand(round, runs, options) → string[]`는 agent마다 명령 한 줄을 만든다. 형식은 `node eval/run.ts --scenarios <ids> --agents <agent> [--repeat N] [--no-judge] --round <round>-rerun-<agent>`다. `--repeat`에서 일부 n만 빠졌으면 빠진 수만큼 `--repeat`를 넣는다.
- `usage_limit`이나 `not_run`이 하나라도 있으면 exit 1이다. 끝까지 돌지 못한 회차를 통과로 읽지 않기 위해서다.
- self-test는 바꾸지 않는다. `fixtureRun`에는 agent 출력이 없고, fixture 종류를 늘리면 self-test 형식이 바뀐다. 한도 경로는 unit test(`eval/lib/usage-limit.test.ts`, `runLanes` 테스트, `record.test.ts`)로만 고정한다.

### real-state

- Keychain: dump 블록 파싱을 `keychainItems(dump)` 순수 함수로 뺀다. `codexMcpAccounts`(real-state.ts:80–86)도 이 함수를 쓴다.
  - service가 `doan`으로 시작하는 항목: service, account, 수정 시각을 비교한다(지금과 같다).
  - 그 밖의 provider 항목(필터 `claude|codex|cursor|gemini|antigravity|copilot|gh:`): service와 account만 비교한다.
- `AUTH_FILES`: 있는지와 종류(파일·디렉터리·링크)만 비교한다. 크기, 수정 시각, inode는 빼고 비교한다.
- 근거: eval은 설계상 사용자 로그인으로 돈다. Claude run은 실제 Keychain을 쓰고, Codex run은 실제 `auth.json`에 링크를 건다(§14 'Isolation'). 그래서 토큰 갱신은 정상 동작이다. real-state가 지키는 것은 Doan setup 대상(링크, 규칙, allow 규칙, 설정)이다.
- 잃는 것: 프로브가 provider 로그인 항목이나 인증 파일의 내용을 같은 이름으로 덮어써도 잡지 못한다.
- 표 테스트
  - 수정 시각만 바뀜 → 통과
  - provider 항목이나 인증 파일이 생기거나 사라짐 → 실패
  - doan 항목의 수정 시각이 바뀜 → 실패
  - 두 분류에 모두 걸리는 service 이름 → `doan` 접두사로 분류한다
- 다른 세션이 임시 Keychain 항목을 만들고 지우면 여전히 실패할 수 있다. 회차 중에 이런 일이 생기면 round 메모에 남긴다.
- 기존 버그를 고치는 일이므로 `/postmortem` 대상이다.

### postmortem에서 가져온 주의점

- 2026-10-25 "Eval inspection executed repository-configured helpers"(2026-11-26 재발, L447): 확인용 하위 프로세스는 runner 자신의 PATH로 찾는다. 한도 감지는 출력 문자열만 읽으므로 하위 프로세스를 새로 만들지 않는다.
- 2026-10-30 "Timing tests failed under machine load"(2026-11-26 재발, L87): 한도 테스트와 `runLanes` 테스트는 가짜 출력과 가짜 `runOne`으로 만들고, 시간에 기대지 않는다.

## 4. 모델과 토큰

- 지금은 에이전트 실행과 judge 모두 모델·effort를 넘기지 않아(`eval/lib/agent.ts`, `eval/lib/judge.ts`) 각 CLI의 기본값과 복사된 설정을 따른다. 회차끼리 모델이 같다는 보장이 없고 토큰 소모가 크다.
- **실행**: Claude Code는 Sonnet, Codex는 최신 Sol로, 둘 다 effort low로 명시해 고정한다. 가벼운 모델이 가이드만으로 해내면 더 강한 모델도 해낸다는 점에서 가이드 검증으로는 더 엄격하다. 모델 id는 task 시점의 최신 이름으로 정하고 ARCHITECTURE §14 'Agent commands'에 적는다.
- **올리는 조건**: 전체 회차(8번)에서 lead가 fail·partial run마다 layer를 정하며 `model`(transcript상 가이드를 읽고 따르려 했으나 추론이 모자람)을 쓴다. 분모는 그 회차의 fail+partial run이고, `model`이 25%를 넘으면 실행 effort를 medium으로 올리는 후속 작업을 BACKLOG에 적는다.
- **인자**: Claude는 `--model`과 `--effort`, Codex는 `-m`과 `-c model_reasoning_effort="low"`다(설치된 CLI의 `--help`로 확인). 단위 테스트와 에이전트별 짧은 실제 프로브로 확인하고, 계정에서 그 모델을 쓸 수 없으면 멈춘다.
- **judge**: 교차 채점은 그대로 두고(Claude 실행은 Codex가, Codex 실행은 Claude가), judge도 Sonnet / Sol·low로 고정한다.
- **judge 생략**: 자동 check가 이미 fail이면 결과가 바뀌지 않으므로 judge를 부르지 않는다. judge 칸은 `auto_fail`(`--no-judge`의 `skipped`와 구분), layer는 비운다. 이슈 분류 때 lead가 실패한 check와 transcript로 layer를 정한다.
- **judge 입력 줄이기**: `doan skill`과 `doan design-skill` 본문만 앞뒤를 남기고 자른다. `doan check` 출력과 오류는 layer 판정에 필요해서 자르지 않는다. 지금도 transcript는 40k로 꼬리만 남기고(`judge.ts` `JUDGE_LIMITS`), 호출 요약은 자르지 않은 `calls`로 만든다.
- **교차 judge의 한도**: judge가 한도에 걸리면 judge 쪽 provider로 기록하고, 어느 provider든 한도에 걸리면 두 lane이 멈춘다.
- 기준선: 모델을 바꾼 첫 회차는 이전 회차와 바로 비교하지 않는다. 그 회차를 새 기준선으로 rounds 파일에 표시한다.

## 전달 단위

- **A (task 1–2)**: `/deliver bypass` 한 번이다. task 1 뒤에 토크나이저 방식 결정에서 멈출 수 있다.
- **B와 C (task 3–7)**: `/orchestrate` 하나다. 배치는 3–4(runner, 모델과 토큰 포함), 5(real-state), 6(은퇴와 문서), 7(채점 완화와 D2c)이다. 코드는 겹치지 않지만 ARCHITECTURE §14, BACKLOG, USABILITY-EVAL을 함께 고치므로 배치는 차례로 병합하고, 7은 6 병합 뒤에 시작한다.
- **D와 E (task 8–10)**: lead가 develop에서 `/agent-eval` 절차로 전체 회차를 돌리고 결함 리포트를 남긴 뒤 정리한다. 결함 수정은 각각 `/feature`다.
- 각 PR은 자기 변경이 바꾸는 ARCHITECTURE와 BACKLOG 부분을 `/deliver` 9단계에서 직접 고친다. 마지막 task에는 정리만 남긴다.

## 순수 함수 (TDD 대상)

- `codexTokens(text)` (Go 테스트 헬퍼): PoC의 표본과 Codex 값을 고정한 표 테스트.
- `usageLimitOf(source)`: Claude 5-hour와 weekly 문구, Codex usage와 weekly 문구, 한도와 관계없는 오류, 정상 종료한 run의 transcript나 프롬프트에 든 한도 문구(음성).
- `finalResult`: agent 한도, judge 한도와 check 실패가 겹친 경우, judge 한도만 있는 경우.
- `runLanes`: 한 provider가 한도에 걸린 뒤 두 lane의 남은 반복이 `not_run`이 되는지, 두 provider가 모두 걸린 경우, 실행 중이던 run이 끝난 뒤에 확인하는지.
- `rerunCommand`: agent별로 나뉘는지, `--repeat`에서 일부만 빠진 경우, `--no-judge`.
- `judgeNeeded`: 자동 check가 fail이면 거짓(`auto_fail`), `--no-judge`면 거짓(`skipped`).
- `trimGuideBodies`: `doan skill`·`design-skill` 본문만 앞뒤를 남기고 자르는지, Claude stream-json과 Codex stderr 두 형식에서 다른 출력과 도구 호출 줄은 그대로인지.
- 명령 인자: `agentCommand`와 judge 명령에 모델·effort가 들어가는지.
- `keychainItems`와 real-state 비교: 위의 표 테스트.

## 관례와 결정에 미치는 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바뀌지 않는다.
- ARCHITECTURE §6 'Output budget': 단위(Codex 토큰, Claude 단위), 상한 기준(지원 범위 안의 가장 작은 관찰값), 여유분 근거가 바뀐다. task 2의 PR이 고친다.
- ARCHITECTURE §14: 결과 값(`usage_limit`, `not_run`)과 lane 정지 규칙, 실행·judge 모델과 effort, judge 생략과 입력 자르기(task 4), real-state가 provider 항목을 비교하는 방식(task 5), 은퇴 규칙과 시나리오 id(task 7)가 바뀐다.
- PRODUCT는 바뀌지 않는다.

## PoC 의존

- 1절의 세는 방식과 Claude Code 상한은 PoC 전에는 알 수 없다. PoC가 첫 task다.
- 한도 문구는 앱 코드와 fixture에 이미 있다(PoC가 필요 없다).

## PoC 결과

2026-12-03, Codex 0.173.0(`codex --version`), Claude Code 2.1.334. 원자료는 `.scratch/agent-eval-trim/token-poc/`(rollout, 표본, 소스 체크아웃)에 있다.

### Codex: 소스 (`openai/codex` 태그 `rust-v0.173.0`, `codex-rs/`)

- **세는 방식은 바이트 어림값이다.** `utils/string/src/truncate.rs:94-96` `approx_token_count(text) = ceil(len(UTF-8 bytes) / 4)`. BPE가 아니다. 그래서 토크나이저 결정은 필요 없다.
- **상한**: 자르는 기준은 `TruncationPolicy::Tokens(n).byte_budget() = 4n` 바이트다(`protocol/src/protocol.rs:3901`). 출력이 이보다 길면 가운데를 자르고 앞에 `Warning: truncated output (original token count: N)`을 붙인다(`utils/output-truncation/src/lib.rs:26-51`).
  - exec 기본값: `DEFAULT_MAX_OUTPUT_TOKENS = 10_000`(`core/src/unified_exec/mod.rs:74,217`). 모델 메타데이터 `truncation_policy`(로컬 캐시의 모든 모델이 `tokens 10000`)와 비교해 작은 쪽을 쓴다(`core/src/tools/context.rs:550-557`).
  - 모델이 도구 호출에 `max_output_tokens`를 직접 넘기면 그 값이 상한이 된다. 2026-10-29의 6,000토큰 자르기가 그 경우였는지, 당시 모델 메타데이터였는지는 이 PoC로 가릴 수 없다.
- **0.173의 exec는 code mode로 돈다.** 모델은 `tools.exec_command(...)`를 JavaScript 셀에서 부르고, 셀이 `text(...)`로 내보낸 내용이 모델에게 간다. 자르기는 셀 출력 전체에 걸린다(`core/src/tools/code_mode/mod.rs:306-312,338-347`). 셀 머리말(`Script completed`, `Wall time`)은 셈에 들어가지 않는다. 셀이 exec 결과를 JSON으로 통째로 내보내면 이스케이프만큼 커진다(표본 0: 가이드 21,637 B가 22,254 B로 커졌다, +2.6%).
- `original token count`는 명령 출력 전체 바이트로 센다(`core/src/unified_exec/process_manager.rs:684`).

### Codex: 실제 실행 (`codex exec`, `gpt-6.2-sol`, effort low, 임시 `HOME`·`CODEX_HOME`)

| # | 표본 | 바이트 | Codex 값 (original token count) | 재현값 ceil(B/4) | 일치 |
|---|---|---|---|---|---|
| 1 | `doan skill` (plain, 비ASCII 12줄 포함), `max_output_tokens: 1000` | 21,637 | 5,410 | 5,410 | ✓ |
| 2 | `doan skill --json`, `max_output_tokens: 1000` | 21,833 | 5,459 | 5,459 | ✓ |
| 3 | `document` preset 출력, `max_output_tokens: 1000` | 20,679 | 5,170 | 5,170 | ✓ |
| 4 | 한국어·따옴표·말줄임표 500줄(비ASCII 위주), `max_output_tokens: 1000` | 34,500 | 8,625 | 8,625 | ✓ |
| 5 | ASCII, 상한 바로 위, `max_output_tokens: 1000` | 40,005 | 10,002 | 10,002 | ✓ |
| 6 | 5와 같은 출력, 기본 상한(셀 출력 자르기) | 40,005 | 10,002 (잘림) | 10,002 | ✓ |
| 7 | ASCII, 상한 바로 아래, 기본 상한 | 39,991 | 잘리지 않음 | 9,998 ≤ 10,000 | ✓ |
| 8 | `doan skill`, 기본 상한 | 21,637 | 잘리지 않음 | 5,410 ≤ 10,000 | ✓ |

결론: 8개 표본 모두에서 Codex 0.173의 값과 ceil(UTF-8 바이트 / 4)가 정확히 일치한다.

### Claude Code 2.1.334 Bash 도구

- 상한은 30,000이고 단위는 UTF-8 바이트다. 설치된 번들의 기본값은 `cKs=30000`(`bashOutputMaxChars`, 설정 범위 4,000–128,000, `BASH_MAX_OUTPUT_LENGTH`도 같은 값을 정한다)이고, 비교는 출력 파일 크기(`outputFileSize > limit`)로 한다.
- 이 세션의 Bash 도구로 확인했다: ASCII 29,990 B는 그대로 보였고, ASCII 30,009 B와 한국어 30,098 B(10,100자)는 파일로 돌려졌다. 한국어 표본은 문자 수가 상한보다 훨씬 작은데도 돌려졌으므로 단위는 문자가 아니라 바이트다.
- 넘으면 `<persisted-output>`으로 감싼 "Output too large (…KB). Full output saved to: <path>"와 앞 2KB 미리보기만 보인다. 가운데가 잘리지 않고, 에이전트는 파일을 읽어야 나머지를 본다.
- Codex 검사가 Claude 상한을 덮는다: Codex 예산이 6,000토큰 이하이면 출력은 24,000 B 이하이고, 이는 30,000 B보다 작다. 그래서 예산 테스트는 Codex 토큰 검사 하나로 둔다.

### 예산 값

- 상한 6,000토큰(지원 범위에서 관찰된 가장 작은 값)에서 여유분 300토큰(5%)을 뺀 5,700토큰이다. 여유분은 code mode 셀이 결과를 JSON으로 다시 내보낼 때의 이스케이프(실측 +2.6%)를 덮는다. 버전 문자열과 번들 경로는 테스트가 직접 잰다.
