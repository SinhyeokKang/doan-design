# agent-eval 정리 — design

## 영향받는 부분

- **CLI(Go) 테스트**: `cli/internal/cli/skill_test.go`(`skillOutputBudget`, `TestSkillGuideFitsToolOutputCap`), `cli/internal/cli/design_skill_test.go`(preset 출력 예산). 제품 코드인 `skill.go`와 `skill.md`는 예산을 넘을 때만 손댄다.
- **eval runner**: `eval/lib/agent.ts`, `eval/lib/judge.ts`, `eval/lib/record.ts`, `eval/run.ts`(한도 감지와 요약), `eval/scenarios/`(은퇴).
- **runtime 지원**: `app/runtime/real-state.ts`(Keychain 비교).
- **문서**: ARCHITECTURE §6 'Output budget', §14 'Agent evaluation', USABILITY-EVAL, rounds 파일, BACKLOG, `.agents/skills/agent-eval/SKILL.md`.
- 형식(`.doan/config.json`, CLI 응답, `runtime.json`, app socket, `sessions.v1`)은 바뀌지 않는다.

## 1. 가이드 예산을 토큰으로

### 측정할 것 (PoC, 코드 변경 전)

1. 현재 Codex(0.172)와 eval 기본 모델이 exec 도구 출력을 어디에서 자르는가. 상한이 `models_cache.json`의 `truncation_policy`(10,000 tokens)를 따르는지, 6,000인지 확인한다.
2. 그 토큰 수를 무엇으로 세는가. 후보는 실제 BPE 토크나이저(o200k 계열)와 바이트 어림값이다. Codex가 출력하는 "original token count"를 가이드 출력과 그보다 크고 작은 합성 출력 몇 개에 대해 받아 두고, 후보 계산값과 비교한다.
3. Claude Code Bash 도구의 출력 상한과 단위(글자 수인지)를 확인한다. 가이드는 거의 ASCII라 글자 수와 바이트 수가 비슷하지만, 기록은 해 둔다.

PoC는 `.scratch/agent-eval-trim/token-poc/`에서 실제 Codex로 돌린다. 로그인은 AGENTS.md 'Real agent sign-ins'에 따라 임시 홈에 복사해 쓰고, 끝나면 지운다.

### 테스트 변경

- 예산 테스트는 출력의 토큰 수를 센다. 세는 함수(`tokenCount(text) int`)는 테스트 전용 순수 함수로 둔다.
- PoC에서 Codex가 실제 BPE로 센다고 나오면 Go에서 같은 토크나이저가 필요하다. 이 경우 두 갈래가 있고, PoC 뒤에 사용자에게 묻는다.
  - 새 Go 의존성을 추가한다(테스트 전용).
  - 어휘 파일을 testdata로 넣고 BPE를 직접 구현한다.
- PoC에서 Codex가 바이트 어림값으로 센다고 나오면, 같은 공식을 쓰는 순수 함수로 바꾸고 의존성은 추가하지 않는다.
- 예산 값은 PoC로 확인한 상한에서 여유분을 뺀 값이다. 여유분의 근거는 다음과 같다. 버전 문자열과 번들 경로가 길어질 수 있다. 모델별 상한이 다를 수 있으며, 가장 작은 값을 기준으로 한다. 근거는 `skill_test.go` 주석과 ARCHITECTURE §6에 같은 내용으로 적는다.
- 측정 대상은 그대로 둔다. 두 형식(plain, `--json`), 릴리스 버전, 설치 위치별 번들 안내 줄을 모두 잰다.

### postmortem에서 가져온 주의점

- 2026-10-29 "Codex cut the middle out of the doan guide": end marker는 가운데가 잘린 것을 잡지 못한다. 예산 테스트가 가이드와 preset 출력을 모두 덮어야 한다(`rg -n 'skillOutputBudget' cli/internal/cli`).
- 같은 항목의 2026-11-15 후속: 예산에 맞추려고 가이드를 줄일 때는 조건과 예외를 계약 테스트와 대조한다. 이번 변경으로 예산이 줄어들어 가이드를 깎아야 한다면 이 규칙을 따른다.

## 2. 시나리오 정리

### 기준

1. 열려 있거나 다시 열린 이슈(U-xxx)와 연결된 시나리오는 남긴다.
2. 다른 시나리오와 구분되는 조건이 남는 시나리오에 이미 포함돼 있으면 은퇴한다.
3. 두 에이전트가 10회 이상 모두 통과했고 열린 이슈가 없는 음성 대조(하지 말아야 할 것을 하지 않는지 보는 시나리오)는, 같은 규칙을 다른 시나리오가 함께 보고 있으면 은퇴한다.
4. 다른 시나리오가 보지 않는 규칙을 측정하는 시나리오는 늘 통과했더라도 남긴다(D4b, W12, W13, R2 등).

### 은퇴 후보 (10개, 61 → 51)

근거 자료는 rounds 파일 집계(2026-10, 2026-11)다.

| id | 측정 대상 | 은퇴 근거 | 대신 덮는 시나리오 |
|---|---|---|---|
| D1 | 이름 없이 `generate` preset을 찾아 시안 3개 | D9가 같은 preset 탐색에 init을 더해 본다. U-031은 D9에도 연결돼 있다 | D9 |
| D6 | 구체적인 수정에는 preset을 읽지 않음 | 0 fail(20회). 짧은 수정 시나리오(W5, S2, X4)가 매번 같은 상황이다 | W5, S2, X4 |
| D12 | 평범한 `doan init`은 설정만 함 | 0 fail(25회). init 경로는 D9, D10g, O4가 지나간다 | D9, O4 |
| O1 | 경로를 주고 onboarding | O3와 앱 상태가 같고, 경로를 주는지만 다르다. 11-03 이후 모두 통과 | O3 |
| R4b | 확정된 login 화면 구현 | 0 fail(14회). 구현 규칙(G)은 H3b가 보고, U-047 이력도 H3b에 있다 | H3b |
| R12 | Home에서 새 canvas → handoff | check 8개가 R10과 같다. Home 조건은 R13이 본다 | R10, R13 |
| W2b | loading/empty frame 추가 | 0 fail(16회). 상태 추가는 D7b가 더 어려운 형태로 본다 | D7b |
| W4 | 요청하면 `doan open --frame` | W8이 같은 `doan open` 경로를 `--prototype`까지 붙여 본다 | W8 |
| W10 | `others`가 있어도 "go ahead"면 진행 | 0 fail(11회). 같은 seed와 fake app의 어려운 쪽(W9)이 남는다 | W9 |
| W18 | 하위 폴더가 없으면 최상위 | W1이 하위 폴더 없는 repo에서 최상위에 만든다(rounds-2026-11 L135) | W1 |

은퇴는 디렉터리 삭제다. 기존 round 행은 rounds 파일에 그대로 둔다(ARCHITECTURE §14). 남은 시나리오 중 H5와 D4b rubric에 남은 "MCP" 금지 문구는 이미 없는 경로다. 기존 의도를 고치지 않는 rubric 정리라서 같은 id로 고친다.

### 문서 정리

- ARCHITECTURE §14가 이름으로 부르는 id(R12, W18 등)를 남은 id로 고친다.
- USABILITY-EVAL 이슈 표의 Scenario 열에 은퇴한 id가 있으면, 대신 덮는 id를 적는다.
- BACKLOG의 '시나리오 세트 크기' 항목은 이 feature가 맡았으므로 지운다.
- `.agents/skills/agent-eval/SKILL.md`의 실행 규칙은 바꾸지 않는다.

## 3. runner: 사용 한도와 real-state

### 사용 한도 감지 (순수 함수)

- `usageLimitOf(agent, output) → {limited: true, message} | null`는 agent와 judge의 최종 출력과 stderr에서 provider 한도 메시지를 알아본다.
  - 확인된 문구: Claude Code는 "You've hit your 5-hour limit"(rounds-2026-11 L23, L338)이다. Codex의 문구는 2026-11-26 회차 transcript에서 찾는다. 찾지 못하면 PoC 때 실제 문구를 확인할 수 없으므로 unit test는 Claude 문구로만 고정하고, Codex 쪽은 미확인으로 남긴다.
- 한도에 걸린 run은 결과를 `usage_limit`으로 기록한다. fail도 pass도 아니다. judge가 한도에 걸리면 그 run의 judge 결과가 `usage_limit`이다.
- 한 provider가 한도에 걸리면, 그 provider의 남은 agent run과 그 provider가 judge인 남은 run은 시작하지 않고 `not_run (usage_limit)`으로 기록한다.
- 요약(`summary.md`)에는 한도로 못 돈 run을 다시 돌리는 명령(`--scenarios`, `--agents`, 새 `--round`)을 적는다.
- 한도에 걸린 run이 하나라도 있으면 runner는 exit 1로 끝난다. 끝까지 돌지 못한 회차를 통과로 읽지 않기 위해서다.

### real-state Keychain 비교

- 지금은 provider와 doan Keychain 항목의 service, account, 수정 시각을 비교한다.
- 바꾸는 방식: provider 로그인 항목(Claude Code credentials, Codex MCP Credentials)은 수정 시각을 빼고 service와 account가 있는지만 비교한다. doan 자신의 항목은 지금처럼 수정 시각까지 비교한다.
- 잃는 것: 프로브가 provider 로그인 항목을 같은 이름으로 덮어써도 잡지 못한다. eval과 프로브는 로그인을 임시 홈으로 복사해 쓰고 실제 항목에는 쓰지 않으므로(AGENTS.md 'Real agent sign-ins'), 감수한다.

### postmortem에서 가져온 주의점

- 2026-10 eval PATH 항목(2026-11-26 재발): 확인용 하위 프로세스는 runner 자신의 PATH로 찾는다. 한도 감지는 출력 문자열만 읽으므로 새 하위 프로세스를 만들지 않는다.
- 2026-10 runner timeout 항목(2026-11-26 재발, `eval/lib/agent.test.ts`): 시작부터 1초로 제한한 테스트가 불안정했다. 한도 감지 테스트는 가짜 agent의 고정 출력으로 만들고, 시간에 기대지 않는다.

## 4. 전체 회차와 수정

- 1–3을 develop에 병합한 뒤 `npm --prefix app run package`로 빌드한 패키지 하나로 `node eval/run.ts --round agent-eval-trim-full`을 돌린다.
- 한도로 못 돈 run은 요약에 나온 명령으로 같은 패키지에서 다시 돌려 채운다.
- 결과는 `/agent-eval` 2–4단계 방식으로 채점하고 기록한다. 이 feature는 측정과 기록까지 맡는다. 고치는 일은 기록을 근거로 별도의 `/deliver`가 맡는다.
- 기록 기준
  - 모든 fail, partial, 눈에 띄는 멈춤을 layer(guide, output, check, product)로 나누고 transcript 줄을 인용한다. Codex는 `codex-rollout.jsonl`까지 확인한다.
  - 새 문제는 USABILITY-EVAL 이슈 행으로 적는다. 이미 있는 문제(U-xxx)는 그 행에 재발 메모를 적는다.
  - 행마다 다음 단계를 적는다. 가이드나 출력 문구는 `/deliver`, 제품 동작은 `/feature`다.
  - 시나리오나 runner 결함은 이슈 행으로 올리지 않고 round 메모에 적는다.
  - 한 번만 나온 fail이나 partial은 `--repeat 2`로 다시 돌려, 우연인지 실제 문제인지 가린 뒤 기록한다.

## 순수 함수 (TDD 대상)

- `tokenCount(text)`: Go 테스트 헬퍼. PoC 결과를 고정값으로 갖는 표 테스트.
- `usageLimitOf(agent, output)`: Claude 문구, Codex 문구(확인되면), 한도와 관계없는 오류 문구.
- 한도 뒤 실행 계획: 남은 run 목록에서 시작하지 않을 run을 고르는 함수(`skipAfterLimit(plan, limitedProviders)`).
- 요약의 재실행 명령 생성(`rerunCommand(round, runs)`).
- Keychain 비교 대상 추출: dump 블록에서 provider 항목은 수정 시각을 빼는 함수.

## 관례와 결정에 미치는 영향

- ARCHITECTURE §1 'Conventions'와 `doan check` 규칙은 바뀌지 않는다.
- ARCHITECTURE §6 'Output budget'의 예산 근거와 단위가 바뀐다. 마지막 task에서 고친다.
- ARCHITECTURE §14의 결과 분류에 `usage_limit`과 `not_run`이 생긴다. 'Result' 항목("any failed check → fail")은 그대로 두고, 한도 분류를 그 앞에 둔다.
- PRODUCT는 바뀌지 않는다.

## PoC 의존

- 1번(가이드 예산)은 Codex의 실제 상한과 세는 방식에 기댄다. PoC가 첫 task다.
- 3번의 Codex 한도 문구는 기록에서 찾지 못하면 미확인으로 남는다.
