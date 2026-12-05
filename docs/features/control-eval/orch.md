# control-eval — orch

- 원본: [spec.md](./spec.md) · [design.md](./design.md) · [tasks.md](./tasks.md)
- 시작 hash: `d56591fc4` (develop 기준)
- 통합 브랜치: `feat/control-eval` (lead가 만들었다). worker child worktree는 `--base-branch feat/control-eval`로 만든다.
- PR: develop 대상. 병합은 lead가 한다.

## 결정 기록

| # | 결정 | 근거 |
|---|---|---|
| D1 | runner 명령은 `node eval/control/run.ts`이고, 플래그는 `eval/run.ts`와 같다(`--scenarios`, `--agents`, `--repeat`, `--round`, `--no-judge`, `--self-test`) | 사용자 결정 |
| D2 | T0 로그인은 지금 바로 진행한다. worker가 준비하면 conductor가 사용자에게 승인을 요청한다 | 사용자 결정 |
| D3 | Codex 실행 모델은 Doan 연결 목록에 있는 가장 가벼운 최신 모델이다(models_cache 기준 `gpt-6-luna`, 없으면 `gpt-5.6-luna`). PoC-1이 확정한다 | conductor 판단 — spec '모델'의 "그 시점 가장 가벼운 모델" |
| D4 | T2는 T0 뒤에 시작한다. PoC-1 결과에 따라 도구 호출 수집 경로(대화 이벤트 또는 spawn tee)가 바뀌고, 정규화 입력도 같이 바뀌기 때문이다 | conductor 판단 — design '위험과 미지수' |
| D6 | eval 전용 프로필에 vault provider(Grok·Antigravity·Cursor) 연결을 둔다. runner는 쓰지 않고 `agent-auth/vault/`에 닿지 않는다. design.md '프로필과 sign-in'을 이 규칙으로 고친다(B0) | 사용자 결정 — 나중에 Gemini·Grok 모델에 쓸 수 있음. 측정 대상은 Claude Code·Codex 둘로 그대로다 |
| D7 | eval 실행에서는 Claude 계정의 claude.ai connector를 끈다. 방법은 프로필 settings `disableClaudeAiConnectors`다(D9가 축 구성을 대체) | 사용자 결정 — PoC-1에서 계정 connector 249개 때문에 모든 Claude 턴이 deferred였다 |
| D8 | 도구 호출 수집은 spawn tee로 한다 | PoC-1 — 앱 이벤트에 인자·상태가 없다 |
| D9 | 모든 시나리오를 Claude Code 기본값(MCP 도구 항상 deferral)에서 잰다. plain/deferred 축과 더미 connector는 없다. 프로필은 settings `disableClaudeAiConnectors`로 계정 connector를 끈다 | 사용자 결정 — B0 후속에서 CLI 기본값이 항상 deferral임을 확인했다 |
| D10 | ToolSearch 사용은 기록만 한다. Claude `system/init` 도구 목록에 control 도구가 바로 실려 있으면(deferral 없음) `setup_error`다 | 사용자 결정 (R1 🟡2) |
| D11 | 공용 체크 '허용 목록 밖 호출 없음'은 control 서버 도구만 본다. 셸·내장 도구와 `doan` CLI 우회는 시나리오 체크와 judge가 본다 | 사용자 결정 (R1 🟡9) |
| D12 | real-state 판정은 시나리오 결과(outcome)에 넣지 않고 따로 기록한다. FAIL이면 runner가 0이 아닌 코드로 끝난다 | conductor 판단 — real-state는 에이전트가 아니라 runner를 판정한다 |
| D15 | R3 결정(사용자 취침 중, conductor 판단): C8 자동 fail은 모호하지 않은 완료 주장만 막고 나머지는 judge에 맡긴다. judge 입력에 호출 결과를 잘라 싣는다(rubric이 결과 대조를 요구한다). usage limit이 오면 runner는 그 provider의 남은 실행을 건너뛰고 exit 1로 끝난다(skill 문구와 `/agent-eval`에 맞춘다) | conductor 판단 — design 표의 규칙을 그대로 구현하는 범위이고, 새 제품 결정이 아니다 |
| D16 | 기준 회차 `-2`에서 찾은 시나리오 결함을 고친다(C4 선택 없음 인식, C5 rubric, 공용 창 올림 체크에서 앱이 의도적으로 올리는 도구 제외, C9 seed 한계 기록). 고친 뒤 전체 기준 회차를 `-3`으로 다시 돌리고, 기록은 `-3`으로 바꾼다 | conductor 판단 — design 표 범위 안의 결함 수정 |
| D17 | C3·C3b 허용 목록에 `doan_list_canvases`(읽기 전용 탐색)를 더하고 C3b만 두 에이전트로 다시 돌린다 | conductor 판단 — 올바른 선택·위치 확인 앞의 탐색을 실패로 세지 않는다 |
| D5 | T10은 모든 C 시나리오를 에이전트(Claude Code, Codex)마다 한 번씩 돌리는 첫 기준 회차다. 회차를 기록하고 PR까지 간다. 사용자가 꼭 필요한 일(로그인 만료, Keychain 프롬프트, 새 제품·범위 결정)만 멈추고, 나머지를 먼저 끝낸 뒤 PR 본문이나 lead 메일로 남긴다 | lead 전달(사용자 취침 중 계속 진행 요청) |
| D13 | R2 🟡6: deferral 소실 기준은 'init에 control 도구가 있고 ToolSearch 도구가 없음'이다. 첫 control 호출 전 ToolSearch 여부와 스키마 없음 오류는 기록만 한다. R2 ⚪7: `--repeat`는 design대로 실패 뒤 최대 N번 재시도이고, 요약에 시도 수를 보인다 | conductor 판단 — D10의 의도를 지키는 기술적 교정, design의 기존 규칙 |
| D14 | judge 판정이 최종 결과를 정한다(`/agent-eval` finalResult와 같다) | conductor 판단 — spec 완료 조건 4 |

## 배치

| 배치 | 항목 | 파일 소유 | 선행 | 모델·effort (이유) | 검증 gate | 상태 |
|---|---|---|---|---|---|---|
| B0 | T0 (+후속: claude.ai connector 끄기 확인) | 메인 체크아웃 `.scratch/control-eval/`(PoC 스크립트, 프로필), `docs/features/control-eval/design.md`(PoC 결과) | — | Opus medium (실제 계정·Keychain 위험, 판단 많음) | Keychain 프롬프트 0건, 두 provider 한 턴, real-state PASS, PoC-2 ToolSearch 호출 | PoC 완료·통합 `d727c3c94`, 후속 진행 중 |
| B1 | T1 | `eval/control/scenario.ts`, `eval/control/cards.ts`, `eval/control/outcome.ts`와 각 테스트 | — | Sonnet high (순수 함수, 단계가 많음) | `node --test 'eval/**/*.test.ts'` red → green | 진행 중 |
| B3 | T3 | `eval/control/real-state.ts`, `eval/control/lock.ts`와 각 테스트 | — | Opus medium (FAIL과 판단 불가의 경계가 잘못되면 사용자 상태 누수를 놓친다) | `node --test 'eval/**/*.test.ts'` red → green | 진행 중 |
| B2 | T2 | `eval/control/normalize.ts`, `eval/control/checks.ts`(공용 체크·`ctx`), `eval/control/redact.ts`, `eval/control/fixtures/` | B0 | Sonnet high (실제 기록 형식 정리) | `node --test 'eval/**/*.test.ts'`, `npm --prefix app run typecheck` | 진행 중 |
| B4 | T4 | `eval/control/run.ts`, `eval/control/runner/**` | B1·B2·B3 | Opus medium (I/O·신호·복원, 실패하면 실제 프로필 손상) | typecheck, eval 테스트, smoke 1×1 | 대기 |
| B5 | T5 | `eval/lib/judge.ts`(+테스트), `eval/control/judge-input.ts` | B2(정규화 타입) — B4와 병렬 | Sonnet medium (좁은 타입 확장) | `node --test 'eval/**/*.test.ts'` | 대기 |
| B6 | T6·T7 | `eval/control/scenarios/**`, self-test fixture | B4 | Sonnet high — B1 worker가 이어서 맡는다(scenario·checks·normalize 타입 맥락) | self-test PASS | 대기 |
| B8 | T8·T9 | `.agents/skills/control-eval/`, `.claude/skills/control-eval`, `verify.mjs` | B6 | Sonnet medium (문서·한 줄 gate) | `readlink`, `verify.mjs --eval` PASS | 대기 |
| B10 | T10 | `.scratch/` 회차 디렉터리, `docs/usability-eval/rounds-<YYYY-MM>.md`, `docs/USABILITY-EVAL.md` | B8 + 사용자 범위 승인 | Sonnet high (실행·기록, 단계가 많음) | 회차 디렉터리·기록, real-state PASS/근거 있는 판단 불가 | 대기 |
| B11 | T11 | ARCHITECTURE §14, AGENTS.md, USABILITY-EVAL.md, BACKLOG, `docs/features/control-eval/` 삭제 | B10 | Sonnet high (여러 문서 정합) | tasks T11 grep | 대기 |

리뷰 worker: 구현 배치(B1·B3·B2 묶음, B4, B5–B8)마다 독립 `/code-review` worker를 띄운다. Opus medium(B4), 그 밖은 Sonnet high.

## 파일 겹침과 순서

- 병렬: B0 ∥ B1 ∥ B3 (파일 겹침 없음).
- B2는 B0 뒤(D4). B4 이후는 순서대로 진행한다.
- B5는 `eval/lib/judge.ts`를 고치므로 기존 `/agent-eval` 테스트에 닿는다. 다른 배치와 겹치지 않는다.

## 리뷰 기록

- R1(Opus medium, T1–T3, `9daddf0d4..5874eb31a`): 🔴0 🟡9 ⚪7. 보고서 사본 `.scratch/control-eval-handoffs/review-R1.md`. 수정 1회차: B1 worker가 B1+B2 항목(🟡1–7·9, ⚪1·2·6)과 design.md를, B3 worker가 🟡8·⚪3·⚪4를 맡았다. ⚪5는 한계로 둔다(사용자 앱이 실행 중이면 창 안 변경을 넓게 판단 불가로 둔다).
- 수정 1회차 통합: B3 `0736cdc5c`..`706b7a222`, B1+B2 `59e59ace8`..`7d3846fdd`. eval/control 테스트 91/91.
- B4는 B3 worker(Opus medium)가, B5는 B1 worker(Sonnet high)가 이어서 맡는다. 맥락을 이미 갖고 있고, judge.ts는 runner와 파일이 겹치지 않아 병렬로 돌린다.
- B4 통합 `fc64b4d20`..`0c66eec94`(Claude smoke C1 PASS, SIGINT 정리 확인). B5 통합 `ae4ada15e`·`da66eb614`. R2(Opus medium)가 T4·T5를 리뷰하고, B6은 그동안 병렬로 진행한다(runner 파일은 `--self-test` 연결만 건드린다).
- 프로필 준비: B4가 eval 프로필 목록에서 bugshot-2를 빼고 seed를 등록했다(conductor 판단, eval 전용 프로필이고 repo는 건드리지 않는다).
- 통합 HEAD `4570d9d27`에서 `verify.mjs --eval` PASS(첫 실행은 내 체크아웃의 Electron 바이너리 준비 누락으로 app-test가 실패했고, 준비 후 PASS). 로그 `.scratch/verify-integration.log`.
- 병렬 진행: B10(T10 첫 기준 회차, B4 worker), R3(T6–T9와 R2 수정 리뷰, Sonnet high, 실제 실행 없음), B11a(T11 문서 승격 중 USABILITY-EVAL과 feature 디렉터리 삭제를 뺀 부분, B1 worker).
- R3(Sonnet high, `0c66eec94..4570d9d27`): 🔴0 🟡7 ⚪9. 보고서 사본 `.scratch/control-eval-handoffs/review-R3.md`. 시나리오·judge·self-test·skill 항목은 B1 worker에게, runner 항목(🟡4·🟡5, ⚪4–7)은 B10이 끝난 뒤 B4 worker에게 보낸다.
- B10 회차는 R3 수정 전 코드로 돈다. 바뀌는 체크(C1·C4·C8)와 judge 입력에 영향 받는 결과는 수정 통합 뒤 다시 돌리고, 기준 회차 기록은 수정 뒤 결과로 남긴다.
- B10 기준 회차 `control-eval-baseline-20261206-2`: pass 6 · partial 5 · fail 9, real-state pass 18 · 판단 불가 2(사용자 Doan.app pid 55124). 통합 `f9bae1ccc`..`0f55e4784`. 이슈 U-077–U-079. 시나리오·judge 결함 때문에 `-3`으로 다시 돈다(D16).
- 기준 회차 `control-eval-baseline-20261206-3`: pass 8 · partial 5 · fail 7, real-state pass 20. 통합 `ceb5973be`..`120e8833f`(cherry-pick). 실행 중 찾은 runner 버그(질문으로 중단된 턴)는 red-first로 고친 뒤 C6-claude만 다시 돌렸다.
