# agent-eval 정리 — spec

## 사용자

- **개발자(lead와 conductor)**: `/agent-eval` 전체 회차를 기능이나 체인마다 끝까지 돌리고, 그 결과를 믿을 수 있어야 한다.
- **에이전트(Claude Code, Codex)**: `doan skill` 가이드와 `doan design-skill` 출력이 도구 출력 상한 안에서 잘리지 않고 그대로 읽혀야 한다.

앱 사용자에게 보이는 변화는 없다. 개발 도구(eval, 테스트, 가이드 예산)만 바뀐다.

## 문제

1. **가이드 예산이 바이트로 어림한 값이다.**
   - `skillOutputBudget`은 22,000 B다(`cli/internal/cli/skill_test.go:379`). "Codex exec 도구가 출력을 6,000토큰에서 자르고, 1토큰은 약 4 B"라는 가정에서 나왔다.
   - 그런데 로컬 Codex 0.172의 모델 설정(`~/.codex/models_cache.json`)에는 출력 자르기 기준이 `{mode: tokens, limit: 10000}`으로 적혀 있다.
   - 2026-10-29 postmortem은 24,528 B 출력이 "original token count: 6178"이었다고 기록했다. 바이트를 4로 나눈 6,132와 맞지 않는다.
   - 실제 상한과 세는 방식을 측정한 적이 없다. 그래서 가이드에 남은 여유가 얼마인지 모른다(BACKLOG 'Undecided', 가이드 예산 항목).
2. **전체 회차가 너무 무겁다.**
   - 실제 시나리오는 61개다(`_example` 제외). 전체 회차 한 번은 에이전트 실행 122회와 교차 judge 122회다.
   - 2026-11-26 `check-scope-261126`은 시작 약 15분 만에 Codex 5시간 한도에 걸려 30/94에서 멈췄다(rounds-2026-11.md L29, L290).
   - `cm-f-scoped-1`과 `board-motion-final-261129`에서는 한도에 걸린 뒤의 run과 judge가 몇 초 만에 fail이나 `judge_error`로 끝났다. 이 결과가 섞여 회차가 일부 무효가 됐다(L18, L23).
   - runner에는 사용 한도를 알아보는 코드가 없다.
   - 마지막 전체 회차는 `ims-full-261122`(45개 시나리오)다. scoped `doan check` 가이드(2026-11-26)가 바뀐 뒤로는 W14와 R10 말고는 측정하지 않았다(BACKLOG 'Not verified', scoped `doan check` 항목).
3. **real-state 검사가 거짓으로 실패한다.**
   - `app/runtime/real-state.ts`는 Keychain 항목의 수정 시각(`mdat`)까지 비교한다.
   - 다른 세션이 provider 로그인 토큰을 갱신하면 runner가 exit 1로 끝난다. 최근 회차는 거의 모두 이 이유로 exit 1이었다(BACKLOG 'Known defects').

## 완료 조건

1. 가이드 예산
   - [ ] PoC로 현재 Codex가 exec 출력을 어떤 단위와 상한으로 자르는지 측정해 기록했다. Claude Code Bash 출력 상한도 함께 기록했다.
   - [ ] `TestSkillGuideFitsToolOutputCap`과 preset 출력 예산 테스트가 바이트 대신 PoC에서 확인한 단위의 토큰 수로 예산을 검사한다. 예산 값과 그 근거가 `skill_test.go` 주석과 ARCHITECTURE §6 'Output budget'에 같은 내용으로 적혀 있다.
   - [ ] 지금 가이드와 모든 preset 출력이 새 예산 테스트를 통과한다.
2. 시나리오 정리
   - [ ] 합의한 은퇴 목록의 시나리오가 `eval/scenarios/`에서 빠졌다. 기존 round 기록은 그대로 남아 있다(ARCHITECTURE §14 'Scenarios are fixed').
   - [ ] ARCHITECTURE §14, USABILITY-EVAL 이슈 표의 Scenario 열, BACKLOG의 시나리오 수 항목이 남은 시나리오와 맞다.
   - [ ] `node eval/run.ts --self-test`가 `self-test PASS`와 exit 0으로 끝난다.
3. runner
   - [ ] agent나 judge가 provider 사용 한도 메시지로 끝나면, 그 run은 fail이 아니라 '한도로 미실행'으로 기록된다. 해당 provider의 남은 run은 시작하지 않는다. 요약에는 한도로 못 돈 run을 다시 돌리는 명령이 나온다.
   - [ ] 다른 세션의 provider 토큰 갱신만으로는 real-state 검사가 실패하지 않는다.
4. 전체 회차
   - [ ] 정리한 시나리오로 패키지 빌드 하나에 대해 전체 회차를 두 에이전트 모두 끝까지 돌렸다(한도로 멈춘 run은 같은 패키지로 다시 돌려 채움). 결과는 rounds-2026-11.md 또는 12월 파일에 기록했다.
   - [ ] 회차에서 나온 doan 사용성 문제를 모두 USABILITY-EVAL에 기록했다. 새 문제는 이슈 행으로, 이미 있는 문제는 해당 행의 메모로 적었다. 행마다 layer, transcript 근거, 다음 단계(`/deliver` 또는 `/feature`)가 있다. 시나리오나 runner 결함은 이슈 행이 아니라 round 메모에 적었다.
   - 문제를 고치는 일은 이 feature의 범위가 아니다. 기록을 바탕으로 별도의 `/deliver`로 처리한다.

## 제외

- 시나리오를 합쳐 새 id를 만드는 일. 새 seed와 checker가 필요해 비용이 크다. 이번에는 은퇴만 한다.
- 핵심 세트와 전체 세트를 따로 두는 단계 구분. 세트 정의와 실행 규칙이 늘어나므로, 은퇴 뒤에도 무거우면 따로 다룬다.
- 회차 이어 돌리기(`--resume`). 한도로 못 돈 run은 기존 `--scenarios`와 `--agents`로 새 round에서 다시 돌린다.
- 전체 회차에서 나온 문제를 고치는 일. 이 feature는 기록까지 맡고, 수정은 별도의 `/deliver`가 맡는다.
- 시나리오 추가(BACKLOG의 X1 실패 경로 등).
- 실제 앱에서만 확인할 수 있는 BACKLOG 항목(U-051, 절대경로 실행 추적 등).
