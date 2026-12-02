# agent-eval 정리 — spec

## 사용자

- **개발자(lead와 conductor)**: `/agent-eval` 회차를 기능이나 체인마다 돌리고, 그 결과를 믿을 수 있어야 한다. 회차의 토큰과 사용량 한도 부담도 줄어야 한다.
- **에이전트(Claude Code, Codex)**: `doan skill` 가이드와 `doan design-skill` 출력이 도구 출력 상한 안에서 잘리지 않고 그대로 읽혀야 한다. 앱 대화에서 가이드를 읽는 다른 provider(Grok Build, Antigravity, Copilot)의 출력 상한은 이번 범위가 아니다.

앱 사용자에게 보이는 변화는 없다. 가이드 문구는 `doan config`의 남은 외부 소스 플래그(`--source-remote`, `--clear-source`)를 다른 쓰기 플래그와 함께 적는 보완 외에는 새 예산을 넘을 때만 바뀐다.

## 문제

1. **가이드 예산이 바이트로 어림한 값이다.**
   - `skillOutputBudget`은 22,000 B다(`cli/internal/cli/skill_test.go`의 `skillOutputBudget`). "Codex exec 도구가 출력을 6,000토큰에서 자르고, 1토큰은 약 4 B"라는 가정에서 나왔다.
   - 2026-10-29에 6,000토큰 자르기가 관찰됐다. 당시 경고는 "original token count: 6178"이었다(postmortem 2026-10 L101).
   - 2026-12-03 기준 repo CLI의 가이드는 21,637 B(plain), 21,833 B(`--json`)로 예산까지 167 B 남았고, `document` preset은 21,625 B다.
   - 로컬 Codex 0.172의 모델 메타데이터 캐시(`~/.codex/models_cache.json`)에는 `truncation_policy {mode: tokens, limit: 10000}`이 적혀 있다. 0.172의 실제 상한과 토큰을 세는 방식(BPE인지 바이트 어림값인지, exec 출력 머리말이 포함되는지)은 측정하지 않았다.
   - 앱이 지원하는 최소 Codex 버전은 0.158.0이다(`app/src/main/conversation/minimumVersions.ts`). 그래서 상한을 최신 버전 기준으로 올리면 지원 범위 안에서 가운데 잘림이 다시 생길 수 있다.
   - Claude Code Bash 도구는 상한을 넘는 출력을 파일로 돌리고 짧은 미리보기만 보여 준다. 이 상한은 지금 예산 테스트에 없다.
2. **전체 회차가 너무 무겁다.**
   - 실제 시나리오는 63개다(`_example` 제외). 전체 회차 한 번은 에이전트 실행 126회와 교차 judge 126회다.
   - 2026-11-26 `check-scope-261126`은 시작 약 15분 만에 Codex 5시간 사용량 한도에 걸려 30/94에서 멈췄다(rounds-2026-11 L29, L290).
   - `cm-f-scoped-1`과 `board-motion-final-261129`에서는 Claude Code가 사용량 한도에 걸렸다. 그 뒤의 run과 judge는 몇 초 만에 fail이나 `judge_error`로 끝났고, 이 결과가 섞여 회차가 일부 무효가 됐다(L18, L23).
   - runner에는 사용량 한도를 알아보는 코드가 없다.
   - scoped `doan check` 가이드(2026-11-26) 이후로 부분 회차는 여러 번 돌았다. 하지만 패키지 하나로 전체 시나리오를 잰 회차는 없다(마지막 전체 회차는 `ims-full-261122`, 45개).
3. **모델이 고정돼 있지 않고 토큰이 많이 든다.**
   - 실행과 judge 모두 모델·effort를 넘기지 않아(`eval/lib/agent.ts`, `eval/lib/judge.ts`) CLI 기본값과 복사된 설정을 따른다. 회차끼리 모델이 같다는 보장이 없다.
   - 2026-12-02 preset-refresh 회차는 Codex 사용량 한도에 걸려 반복과 기준선을 못 돌렸다.
4. **real-state 검사가 거짓으로 실패한다.**
   - `app/runtime/real-state.ts`는 provider Keychain 항목의 수정 시각과 provider 인증 파일(`AUTH_FILES`)의 메타(수정 시각 포함)까지 비교한다.
   - 다른 세션이 provider 로그인 토큰을 갱신하면 runner가 exit 1로 끝난다. 최근 회차는 거의 모두 이 이유(`keychain:provider-items`, 한 번은 `.gemini/antigravity-cli:meta`, L28)로 exit 1이었다.

## 완료 조건

1. 가이드 예산
   - [ ] PoC 결과가 design.md 'PoC 결과'에 표로 남아 있다. 내용은 Codex 0.173 exec 출력의 실제 상한, 토큰을 세는 방식, 머리말 포함 여부, Claude Code Bash 도구의 상한과 넘쳤을 때의 처리 방식이다.
   - [ ] 예산 테스트가 두 가지를 모두 검사한다.
     - Codex: PoC로 확인한 Codex의 계산 방식으로 센 토큰 수를 지원 범위 안의 가장 작은 상한(관찰된 6,000토큰)과 비교한다.
     - Claude Code: PoC로 확인한 단위로 Claude Code 상한과 비교한다. 단위가 같아 하나로 덮이면 하나만 검사한다.
   - [ ] `cli/internal/cli/skill.md`의 `doan config` 설명에 `--source-remote <owner/repo>`, `--clear-source`가 다른 쓰기 플래그와 함께 적혀 있고(요청 시에만 변경 규칙 유지), 관련 BACKLOG 항목이 지워졌다.
   - [ ] 지금 가이드와 모든 preset 출력이 새 예산 테스트를 통과한다. 측정 범위는 지금과 같다(plain, `--json`, 릴리스 버전, 설치 위치별 번들 안내 줄).
2. 시나리오 정리
   - [ ] D6, D12, R4b, R12, W2b, W4, W10, W3b 8개가 `eval/scenarios/`에서 빠졌다. D2b는 같은 문구 토글의 D2c로 대체됐다. 남은 시나리오는 55개다(D1과 O1은 남긴다).
   - [ ] design.md '채점 완화'의 7개 조건이 같은 id에서 고쳐졌다. checker로 판정하는 R11·W5는 pass·fail fixture로 고정되고, 루브릭만 고친 5개는 미검증으로 표시돼 전체 회차가 처음 확인한다. 기존 round 기록은 그대로 남아 있다.
   - [ ] ARCHITECTURE §14와 USABILITY-EVAL 이슈 표의 Scenario 열에서 은퇴한 id가 남은 id로 바뀌었다. BACKLOG의 시나리오 세트 크기 항목은 수가 55로 고쳐졌고, 병합과 핵심 세트 질문은 남아 있다.
3. runner
   - [ ] agent가 provider 사용량 한도로 끝난 run은 `usage_limit`으로 기록된다. judge만 한도에 걸린 run은 자동 check가 하나라도 실패했으면 `fail`이고, 아니면 `usage_limit`이다.
   - [ ] provider 하나가 한도에 걸리면 두 agent lane 모두 다음 run을 시작하지 않는다. 남은 run은 `not_run`으로 기록된다.
   - [ ] `summary.md`에 `usage_limit`과 `not_run` run을 다시 돌리는 명령이 agent별로 나온다. 이 run들은 이슈 후보에 들어가지 않는다.
   - [ ] `usage_limit`이나 `not_run`이 하나라도 있으면 runner는 exit 1로 끝난다.
   - [ ] 정상 종료한 run의 transcript나 judge 프롬프트에 한도 문구가 들어 있어도 한도로 판정하지 않는다.
   - [ ] 실행은 Claude Code Sonnet과 Codex 최신 Sol, effort low로 명시해 고정된다. judge는 교차 채점을 유지하고 Sonnet / Sol·low로 고정된다. 전체 회차에서 lead가 fail·partial run마다 layer를 정하고, `model` layer가 그 회차 fail+partial의 25%를 넘으면 실행 effort를 medium으로 올리는 규칙이 ARCHITECTURE §14에 있다. 고정한 모델 id와 인자는 단위 테스트와 에이전트별 짧은 실제 프로브로 확인됐다.
   - [ ] 자동 check가 fail인 run은 judge를 부르지 않고 judge 칸이 `auto_fail`, layer가 빈 채로 기록된다. judge에 넘기는 transcript에서는 `doan skill`과 `doan design-skill` 본문만 앞뒤를 남기고 자른다. 교차 judge가 한도에 걸리면 judge 쪽 provider로 기록되고 두 lane이 멈춘다.
   - [ ] `app/runtime/real-state.ts`의 `AUTH_FILES`와 Keychain 필터에서 은퇴한 Cursor를 빼고 Grok Build 인증 파일(`~/.grok/auth.json`)을 넣는다.
   - [ ] provider Keychain 항목(service가 `doan`으로 시작하지 않는 항목)과 provider 인증 파일은 있는지만 비교한다. 다른 세션의 토큰 갱신으로는 real-state 검사가 실패하지 않는다. doan Keychain 항목과 Doan setup 대상은 지금처럼 자세히 비교한다.
4. 전체 회차와 결함 리포트
   - [ ] A–C가 develop에 병합된 HEAD에서 빌드한 패키지 하나로 전체 회차를 돌렸다. 55개 시나리오 × 두 에이전트 = 110 run 모두가 pass, partial, fail 중 하나의 판정을 갖고, 하위 round의 build sha, CLI 버전, guide hash가 모두 같다. 이 회차는 새 기준선으로 표시돼 있다.
   - [ ] 모든 fail과 partial이 USABILITY-EVAL 이슈 행(새 문제), 기존 이슈의 재발 메모, round 메모(시나리오나 runner 결함) 중 하나에 대응하고, layer 집계와 effort 조건 판정이 round write-up에 있다.

## 제외


- 시나리오를 합쳐 새 id를 만드는 일. 새 seed와 checker가 필요해 비용이 크다. 이번에는 은퇴만 한다.
- 핵심 세트와 전체 세트를 따로 두는 단계 구분. 은퇴 뒤에도 무거우면 BACKLOG 항목으로 따로 다룬다.
- 회차 이어 돌리기(`--resume`), judge만 다시 돌리기. 한도로 못 돈 run은 기존 `--scenarios`, `--agents`, `--repeat`로 새 round에서 다시 돌린다.
- 전체 회차에서 나온 결함을 고치는 일. 이 feature는 리포트까지 맡고, 결함마다 `/feature` 단위로 다룬다.
- 지원 최소 Codex 버전 변경, Grok Build·Antigravity·Copilot 출력 상한.
- 시나리오 추가(BACKLOG의 X1 실패 경로 등).
