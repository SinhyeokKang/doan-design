# 앱 control 도구 평가 루틴 — tasks

순서: PoC → 순수 함수 → runner(I/O) → judge → 시나리오 → self-test → skill 초안 → 게이트 → 첫 회차 → 문서. `---`는 commit 경계다. 이 feature는 `handoff-send-control-tools`보다 먼저 병합된다.
`/orchestrate`로 나눌 때: T1–T3(순수 함수)은 병렬로 진행할 수 있다. T4 이후는 순서대로 진행한다.

## T0. PoC-1, PoC-2

- 메인 체크아웃에서 `.scratch/`의 일회용 스크립트로 확인한다.
  - PoC-1: eval 전용 프로필(메인 체크아웃 `.scratch/control-eval/`)을 만들고 메인테이너가 Claude·Codex에 로그인한다. 격리 HOME과 Keychain 링크로 모델 목록을 읽고 Haiku 5.5·가장 가벼운 Codex 모델로 각각 한 턴을 돈다. 대화 이벤트에 도구 인자와 상태가 남는지, real-state가 PASS인지 본다.
  - PoC-2: Claude가 도구를 deferral하고 ToolSearch를 쓰는지 본다.
- Keychain 프롬프트가 뜨면 입력하지 않고 멈춘 뒤 사용자에게 묻는다.
- 검증: 두 provider에서 Keychain 프롬프트 0건, 한 턴 완료, real-state PASS. PoC-2는 transcript에 ToolSearch 호출이 있다. 결과는 design.md에 적는다.

---

## T1. 순수 함수: 시나리오 로드·검증, 카드 응답 결정, 결과 분류

- 카드 응답 결정에는 deny 케이스와 카드가 없는 경우를 포함한다. 결과 분류에는 timeout과 `setup_error`를 포함한다.
- 검증: `node --test 'eval/**/*.test.ts'` (새 테스트가 먼저 red, 구현 후 green)

## T2. 순수 함수: 턴 기록 정규화, 공용 체크, `ctx` 타입, fixture 정리

- 정규화 fixture는 probe `out/`의 실제 기록에서 가져온다(Claude `mcp____doan_control__*`, Codex `mcpToolCall`, `undefined` 이름의 셸 호출). 계정, 이메일, 토큰 형태는 지운다.
- 검증: `node --test 'eval/**/*.test.ts'` (red → green), `npm --prefix app run typecheck`

## T3. 순수 함수: real-state 판정, lock 판단

- real-state 판정은 FAIL과 근거 있는 판단 불가로 나눈다. 정상적인 token refresh, 다른 프로세스가 Keychain 항목을 만든 경우, 경로 없는 누수(FAIL로 남아야 함)를 테스트 케이스로 둔다.
- lock 판단: lock 파일과 pgrep, 남은 스냅숏.
- 검증: `node --test 'eval/**/*.test.ts'` (red → green)

---

## T4. runner

- 하는 일: 체크아웃 빌드(회차당 한 번), 메인 체크아웃 Electron, 프로필 lock·preflight(로그인, 대화 0개, 프로젝트 1개, 남은 스냅숏, Claude 프로필 `settings.json`의 `disableClaudeAiConnectors: true`와 `env.ENABLE_TOOL_SEARCH` 없음), 스냅숏·복원, seed 되돌리기(hook과 helper 끄기), 턴 구동, 카드 응답, 기록, 회차 디렉터리, `--repeat`, 시나리오 수 상한.
- 신호·크래시 정리: 앱 닫기, 복원, seed 되돌리기, real-state 비교, 128+신호로 종료. 앱이 살아 있으면 복원하지 않는다. 중간에 예외가 나도 정리가 도는지 테스트로 고정한다.
- 검증:
  - `npm --prefix app run typecheck`, `node --test 'eval/**/*.test.ts'`
  - smoke 실행: 시나리오 1개 × provider 1개, judge 없이. 기록 파일이 있고, 복원한 파일의 sha256이 같고, 남은 앱 프로세스가 없고, real-state가 PASS여야 한다.
  - 명령 이름은 이 task에서 정하고 AGENTS.md 'Commands'에 추가한다. 그 전까지는 "command undecided — needs user confirmation"이다.

## T5. judge 연결

- `eval/lib/judge.ts`의 `JudgeInput.calls`를 control 형식으로 넓히고, `Layer`에 `control`을 추가한다. 프롬프트에는 호출 요약과 최종 답변만 넣는다.
- 검증: `node --test 'eval/**/*.test.ts'`

---

## T6. 시나리오

- design.md '시나리오' 표의 C1–C9, C3b를 만든다. 각 시나리오에는 `rubric.md`와 `checks.ts`를 둔다.
- 검증: 아래 T7

## T7. self-test

- 가짜 에이전트(T2에서 정리한 기록 fixture)로 모든 시나리오의 체크와 judge 경로를 돈다. 통과 fixture와 실패 fixture를 각각 둔다. 허용 목록 밖 도구의 카드가 거부되는 fixture도 둔다.
- 검증: self-test 명령 PASS

## T8. skill 초안

- `.agents/skills/control-eval/SKILL.md`에 다음을 적는다:
  - 실행 조건
  - 사용법(`--scenarios`, `--agents`, `--repeat`)
  - 기록 형식: rounds 파일 행의 필드(날짜, 에이전트와 버전, 회차 id, 시나리오별 결과, runner 종료 코드, real-state 판정별 수)와 `control-eval` 제목 규칙
  - 로그인 만료 때 할 일
- `.claude/skills/control-eval` 링크를 만든다.
- 검증: `readlink .claude/skills/control-eval` = `../../.agents/skills/control-eval`

## T9. 최종 게이트

- 새 self-test를 `verify.mjs --eval`에 넣는다.
- 검증: `node .agents/skills/verify/scripts/verify.mjs --eval` PASS

---

## T10. 첫 실제 회차 (사용자 결정 지점)

- 사용자가 승인한 범위(시나리오, 에이전트)만 돌린다. 전체 회차는 사용자만 시작한다.
- 결과는 T8 형식으로 `docs/usability-eval/rounds-<YYYY-MM>.md`에 기록하고, 발견한 이슈는 `docs/USABILITY-EVAL.md`에 `control` layer로 올린다. 수정은 하지 않는다.
- 검증: 회차 디렉터리와 기록이 있고, 모든 실행의 real-state가 PASS 또는 근거 있는 판단 불가다.

---

## T11. 문서 승격과 정리

- ARCHITECTURE §14: control 평가 루틴 절을 추가한다. 체크아웃 빌드를 재는 이유와 패키징 차이를 재지 않는다는 점을 적고, "control tools are not evaluated" 문장을 바꾼다.
- AGENTS.md(`chore(harness)`): 'Workflow' 실행 조건, 'Commands', 'Real agent sign-ins'(eval 전용 프로필, 가벼운 모델 effort high 예외), 'Runtime differences'(judge 교차 예외), 'Verification policy', 'Documents' 표의 rounds 행을 고친다.
- USABILITY-EVAL.md: 'Loop'에 `/control-eval`을 추가하고, layer 목록에 `control`을 추가한다.
- BACKLOG "A separate evaluation routine for in-app control tools"를 지운다.
- `docs/features/control-eval/`를 지운다.
- 검증: `grep -n 'control-eval' docs/ARCHITECTURE.md AGENTS.md docs/USABILITY-EVAL.md`가 각 파일에서 1건 이상 나온다. `rg 'control tools are not evaluated' docs` → 0.
